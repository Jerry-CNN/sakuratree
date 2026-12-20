import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The fox that keeps the girl company in the film: sculpted with Tripo, sitting on its
// haunches with its brush laid out to its left. Like her it is one static mesh with no
// bones, so the parts that move are found by where they are in the sculpt (measured
// once, as fractions of its height) and turned in the vertex shader:
//   aPart  x: head (0 below the ruff, 1 above it)   y: spine (0 at the haunches, 1 at the shoulders)
//          z: tail (0 at the root, 1 at the tip)    w: ears (+ its left one, - its right)
//   aBroad the lie of the body under the fur (the normal with the tufts smoothed out of it)
// An ear is a tall leaf standing on a slanting line up the side of the skull, from low
// and outside to high and inside; it turns to a sound about that line.
//
// Its colour comes as an atlas of thousands of scraps a few texels across, red coat next
// to white bib next to black stocking. No mip level can hold that: seen from across the
// hill every pixel averaged whatever scraps lay side by side, and the coat sparkled. The
// sculpt is fine enough to carry the colour itself (a vertex every couple of millimetres),
// so the atlas is read once into aColor and the fox is drawn without it. (What that
// loses is finer than the film ever sees: the irises of its eyes. The atlas is still in
// the file should a shot ever come close enough to want them.)

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Vertices that share a place are one point of the animal, whichever scrap of the atlas
// each belongs to: `place` numbers the places.
function weld(geometry) {
  const p = geometry.attributes.position, n = p.count;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox, grid = 131071 / Math.max(max.x - min.x, max.y - min.y, max.z - min.z, 1e-9);
  const place = new Uint32Array(n), places = new Map();
  for (let i = 0; i < n; i++) {
    const key = (Math.round((p.getX(i) - min.x) * grid) * 131072 + Math.round((p.getY(i) - min.y) * grid)) * 131072 + Math.round((p.getZ(i) - min.z) * grid);
    let j = places.get(key);
    if (j === undefined) { j = places.size; places.set(key, j); }
    place[i] = j;
  }
  return { place, count: places.size };
}

// The atlas read into the vertices, in linear light, so the colour runs smoothly over
// the seams. It paints the coat a vermilion no fox is, and one the dusk turns to the red
// of the flowers round it: `rust` takes the strong colours (not the bib, nor the
// stockings) toward the tawny orange of the animal, 0 for as painted. Called while the
// sculpt still stands as it came, y up from the ground it sits on.
function vertexColour(geometry, map, { place, count }, rust) {
  const image = map.image, w = image.width, h = image.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data;
  const linear = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; linear[i] = c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }

  const p = geometry.attributes.position, uv = geometry.attributes.uv, index = geometry.index.array, n = uv.count;
  const sum = new Float32Array(count * 4);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    const mu = (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3, mv = (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3;
    for (const i of [a, b, c]) {
      // taken a little inside its own triangle, clear of the next scrap (v runs down the image, as glTF has it)
      const u = uv.getX(i) * 0.65 + mu * 0.35, v = uv.getY(i) * 0.65 + mv * 0.35;
      const x = Math.min(w - 1, Math.floor((u - Math.floor(u)) * w)), y = Math.min(h - 1, Math.floor((v - Math.floor(v)) * h));
      const o = (y * w + x) * 4, s = place[i] * 4;
      sum[s] += linear[px[o]];
      sum[s + 1] += linear[px[o + 1]];
      sum[s + 2] += linear[px[o + 2]];
      sum[s + 3] += 1;
    }
  }
  const colour = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const s = place[i] * 4, k = 1 / Math.max(1, sum[s + 3]);
    const r = sum[s] * k, g = sum[s + 1] * k, b = sum[s + 2] * k;
    const top = Math.max(r, g, b, 1e-6), w = rust * smooth(0.35, 0.8, (top - Math.min(r, g, b)) / top);
    // less of the sky reaches it low down, where it sits on the stone
    const open = 0.7 + 0.3 * smooth(0, 0.3, p.getY(i));
    colour[i * 3] = open * r * (1 - 0.2 * w);
    colour[i * 3 + 1] = open * (g + 0.1 * w * r);
    colour[i * 3 + 2] = open * (b + 0.022 * w * r);
  }
  return new THREE.BufferAttribute(colour, 3);
}

// The lie of the body under the fur: each normal averaged with its neighbours', round
// after round, until the tufts (a centimetre or so across) are gone from it and only the
// animal's own shape is left. The coat is lit by this where the tufts are too fine to see.
function broadNormal(geometry, { place, count }, rounds = 40) {
  const normal = geometry.attributes.normal, index = geometry.index.array, n = normal.count;
  let a = new Float32Array(count * 3), b = new Float32Array(count * 3);
  for (let i = 0; i < n; i++) {
    const s = place[i] * 3;
    a[s] += normal.getX(i);
    a[s + 1] += normal.getY(i);
    a[s + 2] += normal.getZ(i);
  }
  const unit = (v) => {
    for (let s = 0; s < v.length; s += 3) {
      const l = Math.hypot(v[s], v[s + 1], v[s + 2]) || 1;
      v[s] /= l;
      v[s + 1] /= l;
      v[s + 2] /= l;
    }
  };
  const corner = new Uint32Array(index.length);
  for (let t = 0; t < index.length; t++) corner[t] = place[index[t]] * 3;
  for (let round = 0; round < rounds; round++) {
    unit(a);
    b.set(a);
    for (let t = 0; t < corner.length; t += 3) {
      const i = corner[t], j = corner[t + 1], k = corner[t + 2];
      const ix = a[i], iy = a[i + 1], iz = a[i + 2], jx = a[j], jy = a[j + 1], jz = a[j + 2], kx = a[k], ky = a[k + 1], kz = a[k + 2];
      b[i] += jx + kx; b[i + 1] += jy + ky; b[i + 2] += jz + kz;
      b[j] += ix + kx; b[j + 1] += iy + ky; b[j + 2] += iz + kz;
      b[k] += ix + jx; b[k + 1] += iy + jy; b[k + 2] += iz + jz;
    }
    [a, b] = [b, a];
  }
  unit(a);
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const s = place[i] * 3;
    out[i * 3] = a[s];
    out[i * 3 + 1] = a[s + 1];
    out[i * 3 + 2] = a[s + 2];
  }
  return new THREE.BufferAttribute(out, 3);
}

// How much of the evening sky each point of the animal sees. With the sun behind it the
// fox is lit by the sky alone, and under one even light it was a flat shape: the hollow
// between a haunch and the belly, under the chin, where the brush lies against the
// flank, round its feet on the stone, all see less. Worked out once in a grid of cells
// under a centimetre across: the cells the coat passes through, the body inside them
// (whatever cannot be reached from outside), and the ground it sits on. Then, finer
// than the grid can tell, how deep a point lies between the tufts round it.
// Returns (open to the sky 0..1, among the tufts 0 deep .. 1 proud) for each vertex.
function shading(geometry, { place, count }, broad) {
  const p = geometry.attributes.position, normal = geometry.attributes.normal, index = geometry.index.array, n = p.count;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const cell = 0.0085, pad = 5;
  const nx = Math.ceil((max.x - min.x) / cell) + 2 * pad, ny = Math.ceil((max.y - min.y) / cell) + 2 * pad, nz = Math.ceil((max.z - min.z) / cell) + 2 * pad;
  const solid = new Uint8Array(nx * ny * nz);
  const cellAt = (x, y, z) => {
    const i = Math.floor((x - min.x) / cell) + pad, j = Math.floor((y - min.y) / cell) + pad, k = Math.floor((z - min.z) / cell) + pad;
    return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : (k * ny + j) * nx + i;
  };
  // the coat (its triangles are a few millimetres across: corners, edges and middle find every cell)
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    for (const [u, v, w] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [1 / 3, 1 / 3, 1 / 3]]) {
      const id = cellAt(p.getX(a) * u + p.getX(b) * v + p.getX(c) * w, p.getY(a) * u + p.getY(b) * v + p.getY(c) * w, p.getZ(a) * u + p.getZ(b) * v + p.getZ(c) * w);
      if (id >= 0) solid[id] = 1;
    }
  }
  // the stone under it
  const floor = pad + Math.floor(-min.y / cell);
  for (let k = 0; k < nz; k++) for (let j = 0; j < floor; j++) solid.fill(1, (k * ny + j) * nx, (k * ny + j) * nx + nx);
  // the air round it, from one top corner; what that cannot reach is the animal itself
  const air = new Uint8Array(solid.length), stack = [solid.length - 1];
  air[solid.length - 1] = 1;
  while (stack.length) {
    const id = stack.pop(), i = id % nx, j = Math.floor(id / nx) % ny, k = Math.floor(id / (nx * ny));
    for (const [di, dj, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const a = i + di, b = j + dj, c = k + dk;
      if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
      const next = (c * ny + b) * nx + a;
      if (solid[next] || air[next]) continue;
      air[next] = 1;
      stack.push(next);
    }
  }
  for (let id = 0; id < solid.length; id++) if (!air[id]) solid[id] = 1;

  // a fan of directions about the lie of the body there, looked along for a hand's breadth
  const fan = [];
  for (let k = 0; k < 28; k++) {
    const z = 0.42 + 0.58 * ((k + 0.5) / 28), r = Math.sqrt(1 - z * z), a = k * 2.39996;
    fan.push([r * Math.cos(a), r * Math.sin(a), z]);
  }
  const reach = [0.021, 0.031, 0.044, 0.062, 0.085];
  const open = new Float32Array(count), seen = new Uint8Array(count);
  for (let i = 0; i < n; i++) {
    const s = place[i];
    if (seen[s]) continue;
    seen[s] = 1;
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const bx = broad.getX(i), by = broad.getY(i), bz = broad.getZ(i);
    // any two directions square to it
    let ux = by, uy = -bx, uz = 0;
    if (Math.abs(bz) > 0.9) { ux = 0; uy = bz; uz = -by; }
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const vx = by * uz - bz * uy, vy = bz * ux - bx * uz, vz = bx * uy - by * ux;
    let shut = 0;
    for (const [fu, fv, fn] of fan) {
      const dx = ux * fu + vx * fv + bx * fn, dy = uy * fu + vy * fv + by * fn, dz = uz * fu + vz * fv + bz * fn;
      for (let k = 0; k < reach.length; k++) {
        const id = cellAt(x + dx * reach[k], y + dy * reach[k], z + dz * reach[k]);
        if (id >= 0 && solid[id]) { shut += 1 - 0.55 * (k / (reach.length - 1)); break; }
      }
    }
    open[s] = 1 - shut / fan.length;
  }

  // neighbours in the coat, to even out the grid's steps and to find the tufts
  const corner = new Uint32Array(index.length);
  for (let t = 0; t < index.length; t++) corner[t] = place[index[t]];
  const degree = new Float32Array(count).fill(1);
  for (let t = 0; t < corner.length; t += 3) { degree[corner[t]] += 2; degree[corner[t + 1]] += 2; degree[corner[t + 2]] += 2; }
  const even = (values, size, rounds) => {
    let a = values, b = new Float32Array(values.length);
    for (let round = 0; round < rounds; round++) {
      b.set(a);
      for (let t = 0; t < corner.length; t += 3) {
        const i = corner[t] * size, j = corner[t + 1] * size, k = corner[t + 2] * size;
        for (let c = 0; c < size; c++) {
          const x = a[i + c], y = a[j + c], z = a[k + c];
          b[i + c] += y + z; b[j + c] += x + z; b[k + c] += x + y;
        }
      }
      for (let s = 0; s < count; s++) for (let c = 0; c < size; c++) b[s * size + c] /= degree[s];
      [a, b] = [b, a];
    }
    return a;
  };
  const sky = even(open, 1, 4);
  const at = new Float32Array(count * 3);
  for (let i = 0; i < n; i++) { const s = place[i] * 3; at[s] = p.getX(i); at[s + 1] = p.getY(i); at[s + 2] = p.getZ(i); }
  const smoothed = even(at.slice(), 3, 7);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const s = place[i] * 3;
    // the evened coat lies above a point in a hollow, below one on a tuft
    const depth = (smoothed[s] - p.getX(i)) * broad.getX(i) + (smoothed[s + 1] - p.getY(i)) * broad.getY(i) + (smoothed[s + 2] - p.getZ(i)) * broad.getZ(i);
    out[i * 2] = sky[place[i]];
    out[i * 2 + 1] = Math.min(1, Math.max(0, 0.5 - depth / 0.0026));
  }
  return new THREE.BufferAttribute(out, 2);
}

// Where things are in the sculpt as it comes: it faces +x, its right is +z, and it is
// 0.981 tall to the tips of its ears.
const SCULPT = {
  height: 0.981,
  axis: [0.0, 0.27], // the upright line through its body (x, z)
  neck: [0.03, 0.65, 0.28],
  crown: 0.285, // z of the middle of its head, between the ears
  earRoot: [[0.14, 0.8], [0.225, 0.905]], // the line its left ear stands on, as (z, y); the right mirrors it
  earX: 0.085,
  tailRoot: [-0.1, 0.1, -0.04],
};

// Its eyes, in the frame it is returned in and at the height they were measured (0.72):
// the middle of the dark patch the sculpt has for each, either side of the line down its
// face (`mid`), the way the face lies there, half the width and the height of the opening,
// and how far the outer corner is lifted toward the ear (degrees).
const EYES = { height: 0.72, mid: -0.012, at: [0.037, 0.5646, 0.1334], out: [0.57, 0.15, 0.8], half: [0.0118, 0.0074], slant: 16 };

// Its mouth. The sculpt's is shut: a crease under the nose, and a chin a centimetre deep
// below it. Measured as the eyes were: the line down the middle of its muzzle (which is
// not the middle of its head), the height of the crease, and how far back the jaw turns,
// under the cheek.
const JAW = { height: 0.72, mid: -0.017, hinge: [0.497, 0.105] };

function floatAttribute(attr, itemSize) {
  const out = new Float32Array(attr.count * itemSize);
  for (let i = 0; i < attr.count; i++) {
    out[i * itemSize] = attr.getX(i);
    out[i * itemSize + 1] = attr.getY(i);
    if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
  }
  return new THREE.BufferAttribute(out, itemSize);
}

// Returns it sitting on y = 0 over the origin, looking along +z (its left is then +x),
// `height` tall, with the places it turns about in that frame.
export async function loadFox(url, { height = 0.72, rust = 1, debug = false } = {}) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  let map = null;
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.geometry, g = new THREE.BufferGeometry();
    g.setAttribute('position', floatAttribute(src.attributes.position, 3));
    g.setAttribute('normal', floatAttribute(src.attributes.normal, 3));
    g.setAttribute('uv', floatAttribute(src.attributes.uv, 2));
    g.setIndex(Array.from(src.index.array));
    g.applyMatrix4(o.matrixWorld);
    parts.push(g);
    if (!map && o.material.map) map = o.material.map;
  });
  const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
  geometry.normalizeNormals();
  const places = weld(geometry);
  const colour = vertexColour(geometry, map, places, rust);
  if (debug) console.log('fox mesh', geometry.attributes.position.count, 'vertices at', places.count, 'places,', geometry.index.count / 3, 'triangles');
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const texture of [o.material.map, o.material.normalMap, o.material.metalnessMap, o.material.roughnessMap]) {
      texture?.dispose();
      texture?.image?.close?.();
    }
  });

  const p = geometry.attributes.position, n = p.count;
  const part = new Float32Array(n * 4);
  const S = SCULPT;
  const [[ez0, ey0], [ez1, ey1]] = S.earRoot, el = Math.hypot(ez1 - ez0, ey1 - ey0);
  const ez = (ez1 - ez0) / el, ey = (ey1 - ey0) / el;
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const tail = y < 0.215 && z < -0.02 ? smooth(-0.02, -0.44, z) : 0;
    // the muzzle hangs lower than the back of the skull: it is all head
    const head = smooth(0.615, 0.7, y + 0.35 * Math.max(0, x - 0.1));
    // how far up its ear, from the line the ear stands on (either ear, as if it were the left)
    const zl = z < S.crown ? z : 2 * S.crown - z;
    const ear = smooth(0, 0.035, (y - ey0) * ez - (zl - ez0) * ey) * smooth(0.79, 0.82, y) * smooth(0.2, 0.16, x);
    part[i * 4] = head;
    part[i * 4 + 1] = tail > 0 ? 0 : smooth(0.26, 0.6, y);
    part[i * 4 + 2] = tail;
    part[i * 4 + 3] = z < S.crown ? ear : -ear;
  }
  geometry.setAttribute('aPart', new THREE.BufferAttribute(part, 4));

  // turn it to look along +z, stand it over the origin, and bring it to size
  const k = height / S.height;
  const frame = new THREE.Matrix4().makeScale(k, k, k)
    .multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2))
    .multiply(new THREE.Matrix4().makeTranslation(-S.axis[0], 0, -S.axis[1]));
  geometry.applyMatrix4(frame);
  const at = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(frame);
  const earMid = [(ez0 + ez1) / 2, (ey0 + ey1) / 2];

  geometry.setAttribute('aSway', new THREE.BufferAttribute(new Float32Array(n), 1));
  geometry.setAttribute('aColor', colour);
  geometry.setAttribute('aBroad', broadNormal(geometry, places));
  geometry.setAttribute('aShade', shading(geometry, places, geometry.attributes.aBroad));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const big = height / EYES.height, slant = EYES.slant * Math.PI / 180;
  const eyes = [1, -1].map((side) => {
    const out = new THREE.Vector3(side * EYES.out[0], EYES.out[1], EYES.out[2]).normalize();
    // toward the outer corner, and up the face
    const level = new THREE.Vector3(0, 1, 0).cross(out).normalize().multiplyScalar(side);
    const rise = new THREE.Vector3(0, 1, 0).addScaledVector(out, -out.y).normalize();
    return {
      side, out,
      at: new THREE.Vector3(EYES.mid + side * EYES.at[0], EYES.at[1], EYES.at[2]).multiplyScalar(big),
      across: level.clone().multiplyScalar(Math.cos(slant)).addScaledVector(rise, Math.sin(slant)),
      up: rise.clone().multiplyScalar(Math.cos(slant)).addScaledVector(level, -Math.sin(slant)),
      half: [EYES.half[0] * big, EYES.half[1] * big], lift: 0.0017 * big, dome: 0.0021 * big,
    };
  });
  return {
    geometry, height, eyes,
    jaw: { at: new THREE.Vector3(JAW.mid, JAW.hinge[0], JAW.hinge[1]).multiplyScalar(height / JAW.height), size: height / JAW.height },
    neck: at(...S.neck), tailRoot: at(...S.tailRoot),
    earL: at(S.earX, earMid[1], earMid[0]), earR: at(S.earX, earMid[1], 2 * S.crown - earMid[0]),
    // the line its left ear stands on, in this frame (the right ear's is its mirror in x):
    // turning about it swings the ear back and outward
    earAxis: new THREE.Vector3(-ez, ey, 0),
  };
}
