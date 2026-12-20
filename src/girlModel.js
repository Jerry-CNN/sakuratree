import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The watcher: a seated figure sculpted with Tripo. The model is one static
// mesh, so her hair is found by its colour in the texture and given a little
// freedom to move in the wind, more toward its ends.

function floatAttribute(attr, itemSize) {
  const out = new Float32Array(attr.count * itemSize);
  for (let i = 0; i < attr.count; i++) {
    out[i * itemSize] = attr.getX(i);
    out[i * itemSize + 1] = attr.getY(i);
    if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
  }
  return new THREE.BufferAttribute(out, itemSize);
}

// Reads the base colour under every vertex.
function vertexColours(map, uv) {
  const img = map.image;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const px = ctx.getImageData(0, 0, size, size).data;
  const out = new Float32Array((uv.length / 2) * 3);
  for (let i = 0; i < uv.length / 2; i++) {
    const u = ((uv[i * 2] % 1) + 1) % 1, v = ((uv[i * 2 + 1] % 1) + 1) % 1;
    const k = (Math.min(size - 1, Math.floor(v * size)) * size + Math.min(size - 1, Math.floor(u * size))) * 4;
    out[i * 3] = px[k] / 255; out[i * 3 + 1] = px[k + 1] / 255; out[i * 3 + 2] = px[k + 2] / 255;
  }
  return out;
}

// The generator sometimes leaves a blob floating beside the figure. Anything
// not connected to her, and small, goes.
function dropStrayShells(geometry, keep = 0.05) {
  const pos = geometry.attributes.position.array, index = geometry.index.array;
  const n = pos.length / 3;
  const weld = new Int32Array(n), seen = new Map();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos[i * 3] * 2e4)},${Math.round(pos[i * 3 + 1] * 2e4)},${Math.round(pos[i * 3 + 2] * 2e4)}`;
    let w = seen.get(key);
    if (w === undefined) { w = seen.size; seen.set(key, w); }
    weld[i] = w;
  }
  const parent = new Int32Array(seen.size).map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let i = 0; i < index.length; i += 3) {
    const a = find(weld[index[i]]);
    parent[find(weld[index[i + 1]])] = a;
    parent[find(weld[index[i + 2]])] = a;
  }
  const size = new Map();
  for (let i = 0; i < index.length; i += 3) { const r = find(weld[index[i]]); size.set(r, (size.get(r) || 0) + 1); }
  const kept = [];
  for (let i = 0; i < index.length; i += 3) {
    if (size.get(find(weld[index[i]])) >= (keep * index.length) / 3) kept.push(index[i], index[i + 1], index[i + 2]);
  }
  geometry.setIndex(kept);
}

// `face` says roughly which way the sculpt looks (radians from +z towards +x); the
// line of her shoulders then settles it exactly, and she is turned to look along +z
export async function loadGirl(url, { height = 0.95, hairSway = 0.05, face = null } = {}) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  let map = null, normalMap = null;
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.geometry;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', floatAttribute(src.attributes.position, 3));
    // a sculpt may come without normals, UVs or an index: make do
    const count = src.attributes.position.count;
    g.setAttribute('normal', src.attributes.normal ? floatAttribute(src.attributes.normal, 3) : new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('uv', src.attributes.uv ? floatAttribute(src.attributes.uv, 2) : new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    g.setIndex(src.index ? Array.from(src.index.array) : [...Array(count).keys()]);
    g.applyMatrix4(o.matrixWorld);
    if (!src.attributes.normal) g.computeVertexNormals();
    parts.push(g);
    if (!map && o.material.map) map = o.material.map;
    if (!normalMap && o.material.normalMap) normalMap = o.material.normalMap;
  });
  const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
  dropStrayShells(geometry);

  if (face !== null) {
    const p = geometry.attributes.position, used = new Set(geometry.index.array);
    let y0 = Infinity, y1 = -Infinity;
    for (const i of used) { y0 = Math.min(y0, p.getY(i)); y1 = Math.max(y1, p.getY(i)); }
    // her shoulders and upper chest: wider across than deep
    let mx = 0, mz = 0, m = 0;
    for (const i of used) {
      const t = (p.getY(i) - y0) / (y1 - y0);
      if (t > 0.62 && t < 0.8) { mx += p.getX(i); mz += p.getZ(i); m++; }
    }
    mx /= m; mz /= m;
    let xx = 0, xz = 0, zz = 0;
    for (const i of used) {
      const t = (p.getY(i) - y0) / (y1 - y0);
      if (t > 0.62 && t < 0.8) { const x = p.getX(i) - mx, z = p.getZ(i) - mz; xx += x * x; xz += x * z; zz += z * z; }
    }
    const across = 0.5 * Math.atan2(2 * xz, xx - zz); // angle of the shoulder line from +x towards +z
    let fx = -Math.sin(across), fz = Math.cos(across);
    if (fx * Math.sin(face) + fz * Math.cos(face) < 0) { fx = -fx; fz = -fz; }
    geometry.applyMatrix4(new THREE.Matrix4().makeRotationY(-Math.atan2(fx, fz)));
  }

  // seat her on y = 0, centred, at the asked height
  const bb = new THREE.Box3();
  {
    const p = geometry.attributes.position, v = new THREE.Vector3();
    for (const i of geometry.index.array) bb.expandByPoint(v.fromBufferAttribute(p, i));
  }
  const s = height / (bb.max.y - bb.min.y);
  geometry.applyMatrix4(
    new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2)),
  );

  const n = geometry.attributes.position.count;
  const pos = geometry.attributes.position.array;
  const sway = new Float32Array(n);
  if (map) {
    const col = vertexColours(map, geometry.attributes.uv.array);
    for (let i = 0; i < n; i++) {
      const r = col[i * 3], g = col[i * 3 + 1], b = col[i * 3 + 2];
      const lum = 0.3 * r + 0.59 * g + 0.11 * b;
      // dark and not strongly red: hair, not blouse, skin or skirt
      const hair = (1 - Math.min(1, Math.max(0, (lum - 0.2) / 0.14))) * (1 - Math.min(1, Math.max(0, (r - g - 0.18) / 0.12)));
      const y = pos[i * 3 + 1] / height;
      // rooted at the crown of the head, freest at the ends near her waist
      const loose = Math.min(1, Math.max(0, (0.84 - y) / 0.4));
      sway[i] = hairSway * hair * loose * loose * (y > 0.3 ? 1 : 0);
    }
  }
  geometry.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  return { geometry, map, normalMap };
}
