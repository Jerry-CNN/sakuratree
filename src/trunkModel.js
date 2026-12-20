import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A sculpted trunk (bare wood: roots, bole and main limbs) loaded from a GLB;
// the asset is generated with Tripo and tidied by tools/clean-trunk.mjs.
// The mesh arrives as a plain triangle soup, so its branch structure is read
// back out of it: distance along the surface from the base is flooded through
// the mesh, and each band of equal distance splits into one ring per branch.
// Those rings are the skeleton that twigs and blossoms later grow from, and
// the same distance drives how far each vertex may travel in the wind.

function floatAttribute(attr, itemSize) {
  const out = new Float32Array(attr.count * itemSize);
  for (let i = 0; i < attr.count; i++) {
    out[i * itemSize] = attr.getX(i);
    out[i * itemSize + 1] = attr.getY(i);
    if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
  }
  return new THREE.BufferAttribute(out, itemSize);
}

// Binary heap keyed by distance, enough for one Dijkstra flood.
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v;
    const top = [k[0], v[0]];
    const key = k.pop(), val = v.pop();
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = key; v[i] = val;
    }
    return top;
  }
}

export async function loadTrunk(url, { origin, height = 12, girth = 1, spread = 1, yaw = 0, sink = 0.3, band = 0.55, heightAt = null, crop = null } = {}) {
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
    g.setAttribute('normal', src.attributes.normal ? floatAttribute(src.attributes.normal, 3) : new THREE.BufferAttribute(new Float32Array(src.attributes.position.count * 3), 3));
    g.setAttribute('uv', src.attributes.uv ? floatAttribute(src.attributes.uv, 2) : new THREE.BufferAttribute(new Float32Array(src.attributes.position.count * 2), 2));
    g.setIndex(src.index ? Array.from(src.index.array) : [...Array(src.attributes.position.count).keys()]);
    g.applyMatrix4(o.matrixWorld);
    if (!src.attributes.normal) g.computeVertexNormals();
    parts.push(g);
    if (!map && o.material.map) map = o.material.map;
    if (!normalMap && o.material.normalMap) normalMap = o.material.normalMap;
  });
  const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);

  // stand it on the hill: bottom-centre of the bole at the origin, scaled to height
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  const scale = height / (bb.max.y - bb.min.y);
  let pos = geometry.attributes.position.array;
  let n = geometry.attributes.position.count;
  // the bole's centre, not the crown's: average the lowest slice of the mesh
  let cx = 0, cz = 0, cn = 0;
  const lowY = bb.min.y + (bb.max.y - bb.min.y) * 0.22, lowY0 = bb.min.y + (bb.max.y - bb.min.y) * 0.1;
  for (let i = 0; i < n; i++) {
    if (pos[i * 3 + 1] > lowY0 && pos[i * 3 + 1] < lowY) { cx += pos[i * 3]; cz += pos[i * 3 + 2]; cn++; }
  }
  cx /= Math.max(cn, 1); cz /= Math.max(cn, 1);
  // `girth` thickens or slims the tree without changing how tall it stands
  const m = new THREE.Matrix4()
    .makeTranslation(origin.x, origin.y - sink, origin.z)
    .multiply(new THREE.Matrix4().makeRotationY(yaw))
    .multiply(new THREE.Matrix4().makeScale(scale * girth, scale, scale * girth))
    .multiply(new THREE.Matrix4().makeTranslation(-cx, -bb.min.y, -cz));
  geometry.applyMatrix4(m);
  // `spread` reaches the limbs further out to either side, leaving the bole as it is
  if (spread !== 1) {
    for (let i = 0; i < n; i++) {
      const t = Math.min(1, Math.max(0, ((pos[i * 3 + 1] - (origin.y - sink)) / height - 0.3) / 0.3));
      const f = 1 + (spread - 1) * t * t * (3 - 2 * t);
      pos[i * 3] = origin.x + (pos[i * 3] - origin.x) * f;
    }
  }
  // the sculpt stands on a flat base; drape its root flare over the hillside
  if (heightAt) {
    const drape = height * 0.3;
    for (let i = 0; i < n; i++) {
      const t = Math.min(1, Math.max(0, 1 - (pos[i * 3 + 1] - (origin.y - sink)) / drape));
      pos[i * 3 + 1] += (heightAt(pos[i * 3], pos[i * 3 + 2]) - origin.y) * t * t * (3 - 2 * t);
    }
  }

  // `crop` keeps only the bole: everything above crop.height, and anything
  // reaching further than crop.radius from the axis above crop.low, is cut away
  // (the scene then carries its own limbs on from there)
  if (crop) {
    const src = geometry.index.array, keep = [];
    const base = origin.y - sink;
    for (let i = 0; i < src.length; i += 3) {
      let ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        const v = src[i + k], h = pos[v * 3 + 1] - base;
        if (h > crop.height) ok = false;
        else if (h > crop.low && Math.hypot(pos[v * 3] - origin.x, pos[v * 3 + 2] - origin.z) > crop.radius) ok = false;
      }
      if (ok) keep.push(src[i], src[i + 1], src[i + 2]);
    }
    const remap = new Int32Array(n).fill(-1);
    let m2 = 0;
    for (const v of keep) if (remap[v] < 0) remap[v] = m2++;
    for (const name of ['position', 'normal', 'uv']) {
      const a = geometry.attributes[name], size = a.itemSize, out = new Float32Array(m2 * size);
      for (let v = 0; v < n; v++) if (remap[v] >= 0) for (let k = 0; k < size; k++) out[remap[v] * size + k] = a.array[v * size + k];
      geometry.setAttribute(name, new THREE.BufferAttribute(out, size));
    }
    geometry.setIndex(keep.map((v) => remap[v]));
    pos = geometry.attributes.position.array;
    n = m2;
  }

  // ---- weld by position so the flood crosses UV seams -----------------------
  const WELD = 1e-3 * height;
  const weldOf = new Int32Array(n);
  const keyToWeld = new Map();
  const wPos = [];
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos[i * 3] / WELD)},${Math.round(pos[i * 3 + 1] / WELD)},${Math.round(pos[i * 3 + 2] / WELD)}`;
    let w = keyToWeld.get(key);
    if (w === undefined) {
      w = wPos.length / 3;
      keyToWeld.set(key, w);
      wPos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    }
    weldOf[i] = w;
  }
  const wn = wPos.length / 3;
  const adj = Array.from({ length: wn }, () => []);
  const index = geometry.index.array;
  // every inner edge belongs to two triangles: link it once
  const linked = new Set();
  const link = (a, b) => {
    if (a === b) return;
    const key = a < b ? a * wn + b : b * wn + a;
    if (linked.has(key)) return;
    linked.add(key);
    const d = Math.hypot(wPos[a * 3] - wPos[b * 3], wPos[a * 3 + 1] - wPos[b * 3 + 1], wPos[a * 3 + 2] - wPos[b * 3 + 2]);
    adj[a].push(b, d);
    adj[b].push(a, d);
  };
  for (let i = 0; i < index.length; i += 3) {
    const a = weldOf[index[i]], b = weldOf[index[i + 1]], c = weldOf[index[i + 2]];
    link(a, b); link(b, c); link(c, a);
  }

  // ---- flood distance-along-the-wood up from the base of the bole --------------
  const BASE_Y = origin.y - sink + height * 0.16;
  const geo = new Float64Array(wn).fill(Infinity); // doubles: a rounded store would re-queue forever
  const heap = new Heap();
  for (let w = 0; w < wn; w++) {
    const dx = wPos[w * 3] - origin.x, dz = wPos[w * 3 + 2] - origin.z;
    if (wPos[w * 3 + 1] < BASE_Y && dx * dx + dz * dz < (height * 0.22) ** 2) { geo[w] = 0; heap.push(0, w); }
  }
  const flood = () => {
    while (heap.size) {
      const [d, w] = heap.pop();
      if (d > geo[w]) continue;
      const a = adj[w];
      for (let j = 0; j < a.length; j += 2) {
        const nd = d + a[j + 1];
        if (nd < geo[a[j]]) { geo[a[j]] = nd; heap.push(nd, a[j]); }
      }
    }
  };
  flood();
  // loose shells (the mesh is not always one piece): bridge each from its
  // nearest already-reached vertex and keep flooding
  for (let pass = 0; pass < 40; pass++) {
    let best = -1, bestD = Infinity, bestFrom = -1;
    const reached = [];
    for (let w = 0; w < wn; w++) if (geo[w] < Infinity) reached.push(w);
    if (reached.length === wn) break;
    const stride = Math.max(1, Math.floor(reached.length / 4000));
    for (let w = 0; w < wn; w++) {
      if (geo[w] < Infinity) continue;
      for (let r = 0; r < reached.length; r += stride) {
        const q = reached[r];
        const d = (wPos[w * 3] - wPos[q * 3]) ** 2 + (wPos[w * 3 + 1] - wPos[q * 3 + 1]) ** 2 + (wPos[w * 3 + 2] - wPos[q * 3 + 2]) ** 2;
        if (d < bestD) { bestD = d; best = w; bestFrom = q; }
      }
    }
    if (best < 0) break;
    geo[best] = geo[bestFrom] + Math.sqrt(bestD);
    heap.push(geo[best], best);
    flood();
  }

  // ---- rings: connected pieces of each distance band = one per branch ---------
  const bandOf = new Int32Array(wn);
  let maxBand = 0;
  for (let w = 0; w < wn; w++) { bandOf[w] = Math.floor(geo[w] / band); maxBand = Math.max(maxBand, bandOf[w]); }
  const parent = new Int32Array(wn);
  for (let w = 0; w < wn; w++) parent[w] = w;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let w = 0; w < wn; w++) {
    const a = adj[w];
    for (let j = 0; j < a.length; j += 2) if (bandOf[a[j]] === bandOf[w]) parent[find(w)] = find(a[j]);
  }
  const ringOf = new Map();
  const rings = [];
  for (let w = 0; w < wn; w++) {
    const root = find(w);
    let r = ringOf.get(root);
    if (r === undefined) {
      r = rings.length;
      ringOf.set(root, r);
      rings.push({ p: new THREE.Vector3(), verts: [], geo: 0, below: -1, above: 0 });
    }
    const R = rings[r];
    R.p.x += wPos[w * 3]; R.p.y += wPos[w * 3 + 1]; R.p.z += wPos[w * 3 + 2];
    R.geo += geo[w];
    R.verts.push(w);
  }
  for (const R of rings) { R.p.multiplyScalar(1 / R.verts.length); R.geo /= R.verts.length; }
  for (let w = 0; w < wn; w++) {
    const R = rings[ringOf.get(find(w))];
    const a = adj[w];
    for (let j = 0; j < a.length; j += 2) {
      if (bandOf[a[j]] === bandOf[w] - 1) R.below = ringOf.get(find(a[j]));
    }
  }
  for (const R of rings) if (R.below >= 0) rings[R.below].above++;
  const nodes = rings
    .filter((R) => R.below >= 0 && R.verts.length >= 3)
    .map((R) => {
      const dir = R.p.clone().sub(rings[R.below].p);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      dir.normalize();
      // radius across the branch, not along it
      let r = 0;
      for (const w of R.verts) {
        const x = wPos[w * 3] - R.p.x, y = wPos[w * 3 + 1] - R.p.y, z = wPos[w * 3 + 2] - R.p.z;
        const along = x * dir.x + y * dir.y + z * dir.z;
        r += Math.sqrt(Math.max(0, x * x + y * y + z * z - along * along));
      }
      return { p: R.p, dir, r: r / R.verts.length, geo: R.geo, tip: R.above === 0 };
    });

  // ---- wind travel per vertex -----------------------------------------------------
  let far = 0;
  for (let w = 0; w < wn; w++) far = Math.max(far, geo[w]);
  const free = height * 0.42; // the bole and the first reach of each limb stay put
  const flexAt = (g) => (crop ? 0 : 0.24) * Math.pow(Math.min(1, Math.max(0, (g - free) / Math.max(far - free, 1e-3))), 1.5);
  const sway = new Float32Array(n);
  for (let i = 0; i < n; i++) sway[i] = flexAt(geo[weldOf[i]]);
  geometry.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
  for (const N of nodes) N.flex = flexAt(N.geo);

  geometry.computeBoundingBox();
  return { geometry, map, normalMap, nodes, far, flexAt };
}
