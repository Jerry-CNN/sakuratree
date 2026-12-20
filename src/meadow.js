import * as THREE from 'three';
import { fbm2, mulberry32, smoothstep } from './noise.js';
import { buildGrass, buildRocks, heightAt, nearPath, bareGround, TREE_XZ, summitRim } from './terrain.js';
import { START, STAND, FILM, RETURN_T, SETTLE_END, EYE, frontArrival, viewerAt, settleAt } from './film.js';
import { foliage, wildflower } from './meadowPlants.js';
import { earth, slate, surfaces, cliffRocks } from './meadowFloor.js';
import { meadowMaterials } from './meadowLight.js';
export { meadowFocus, meadowSun } from './meadowSun.js';

// The film's ground. Place everything first, then look along the sun ray over
// the tops of the plants. A blade, a stone and a flower share the same horizon.
const N = 512, STEP = 1 / 16, EDGE = N * STEP / 2;
const clamp = (x) => Math.min(1, Math.max(0, x));
const path = [[START.x, START.z], [STAND.x, STAND.z]];
const tau = Math.PI * 2;
const vec = (x, y, z) => new THREE.Vector3(x, y, z);

function groundMap(sunDir, girl, fox) {
  const floor = new Float32Array(N * N), crop = new Float32Array(N * N);
  const solid = new Float32Array(N * N);
  const top = new Float32Array(N * N), bed = new Float32Array(N * N);
  const at = (x, z) => Math.floor((z + EDGE) / STEP) * N + Math.floor((x + EDGE) / STEP);
  const inside = (x, z) => Math.max(Math.abs(x), Math.abs(z)) < EDGE - STEP;
  const trail = [path[0], [0.72, 8.25], [0.63, 6.2], [1.8, 3.75], [2.15, 2.2],
    [2.22, 1.1], [1.71, 0.06], [-0.48, -1.06], [-1.36, -2.74], [-3.74, -4.69]];
  const wear = nearPath(trail, 0.098, 0.442);
  const verge = nearPath(trail, 0.01, 0.61);
  for (let i = 0; i < floor.length; i++) {
    const x = (i % N + 0.5) * STEP - EDGE, z = ((i / N | 0) + 0.5) * STEP - EDGE;
    floor[i] = heightAt(x, z);
    const clumps = fbm2(x * 1.9 + 1, z * 1.9);
    const edge = smoothstep(0.1, 0.68, floor[i] - heightAt(x + 0.31, z - 0.58));
    const track = wear(x + 0.078 * Math.sin(3.3 * z) + 0.3 * (clumps - 0.5), z);
    const worn = Math.max(track * (1.08 - clumps * 0.27), edge * 0.72, bareGround(x, z) * 0.25);
    crop[i] = (0.54 + smoothstep(0.24, 0.76, clumps) * 0.47) * (1 - clamp(1.09 * worn));
  }

  // A soft footprint for each spray, stone and tuft. The dense part of a
  // tuft blocks light below its tips, the scattered leaves above let it in.
  function cast(x, z, h, radius, flowers = false, stone = false) {
    if (!inside(x, z)) return;
    const dx = (x + EDGE) / STEP - 0.5, dz = (z + EDGE) / STEP - 0.5;
    const r = radius / STEP;
    for (let j = Math.max(0, Math.ceil(dz - r)); j <= Math.min(N - 1, dz + r); j++) {
      for (let k = Math.max(0, Math.ceil(dx - r)); k <= Math.min(N - 1, dx + r); k++) {
        const f = 1 - ((j - dz) ** 2 + (k - dx) ** 2) / (r * r);
        if (f <= 0) continue;
        const i = j * N + k;
        top[i] = Math.max(top[i], h * Math.sqrt(f));
        if (stone) solid[i] = Math.max(solid[i], f * h);
        if (flowers) bed[i] = Math.max(bed[i], f);
      }
    }
  }
  cast(girl.x, girl.z, 0.92, 0.34);
  cast(girl.x, girl.z, 0.26, 0.76);
  if (fox) {
    cast(fox.x, fox.z, 0.5, 0.2);
    cast(fox.x, fox.z, 0.13, 0.46);
  }

  function bake() {
    const data = new Uint8Array(N * N * 4);
    const rays = [];
    for (let d = 0.11; d < 4; d += 0.055 + d * 0.07) {
      rays.push([Math.round(d * sunDir.x / STEP), Math.round(d * sunDir.z / STEP), d]);
    }
    for (let i = 0; i < top.length; i++) {
      const x = i % N, z = i / N | 0;
      let horizon = 0;
      // The wider, softer light immediately above the sun still gets over a
      // distant tussock. Slope the ray up a little to account for this.
      for (const [dx, dz, d] of rays) {
        if (x + dx >= N || z + dz < 0) break;
        const j = i + dx + dz * N;
        horizon = Math.max(horizon, top[j] + floor[j] - floor[i] - d * 0.105);
      }
      data[4 * i] = 255 * clamp(horizon);
      data[4 * i + 1] = 255 * clamp(top[i]);
      data[4 * i + 2] = 255 * bed[i];
      data[4 * i + 3] = 255 * clamp(crop[i]);
    }
    const tex = new THREE.DataTexture(data, N, N);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }
  return { cast, bake, verge, solid: (x, z) => inside(x, z) ? solid[at(x, z)] : 0,
    growth: (x, z) => inside(x, z) ? crop[at(x, z)] : 0.8,
  };
}

// Draw only the tiles the camera can see. Near the walk a blade has two
// faces meeting in a shallow V. Elsewhere the crease is just in the shading.
function grassTiles(group, map, materials, lightAt, fineWhere, blades, girl, leaves) {
  const rand = mulberry32(581);
  const tiles = new Map();
  const near = nearPath(path, 4.2, 6.4);
  const nearest = nearPath(path, 3.1, 3.3);
  function foldedBlade(segments) {
    const blade = new THREE.BufferGeometry(), pos = [], idx = [];
    for (let j = 0; j < segments; j++) {
      for (let b = -1; b <= 1; b++) {
        const i = pos.length / 3;
        pos.push(b, j / segments, 0);
        if (j && b > -1) idx.push(i - 4, i - 3, i, i - 4, i, i - 1);
      }
    }
    const tip = pos.length / 3;
    pos.push(0, 1, 0);
    idx.push(tip - 3, tip - 2, tip, tip - 2, tip - 1, tip);
    blade.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    blade.setIndex(idx);
    return blade;
  }
  const long = foldedBlade(19), folded = foldedBlade(9);
  const simple = new THREE.BufferGeometry();
  simple.setAttribute('position', new THREE.Float32BufferAttribute([-1,0,0, 1,0,0, -1,0.33,0, 1,0.33,0, -1,0.67,0, 1,0.67,0, 0,1,0], 3));
  simple.setIndex([0,1,2, 1,3,2, 2,3,4, 4,3,5, 4,5,6]);

  function tileAt(x, z, detail) {
    const key = Math.floor(x / 4) * 100 + Math.floor(z / 4) + detail * 10000;
    if (!tiles.has(key)) tiles.set(key, { detail, data: [], box: new THREE.Box3() });
    return tiles.get(key);
  }

  // A continuous sward between the fans. The short blades spread over
  // the path shoulders. The taller grass flows one way in each hollow.
  const turf = mulberry32(874);
  for (let i = 0; i < blades * 0.86; i++) {
    const x = turf() * 21 - 11.5, z = turf() * 19 - 9;
    const crop = map.growth(x, z), dg = Math.hypot(x - girl.x, z - girl.z);
    if (crop < 0.09 || dg < 0.22 || map.solid(x,z) > 0.055) continue;
    if (Math.hypot(x - TREE_XZ.x, z - TREE_XZ.z) < 2.1 || turf() > 0.22 + 0.78 * fineWhere(x,z)) continue;
    const y = heightAt(x,z);
    if (y < 0.15 || turf() > smoothstep(0.09, 0.43, crop)) continue;
    const t = fbm2(1.7 * x, 1.7 * z + 71);
    const cover = smoothstep(0.11, 0.71, crop) * (0.48 + 0.52 * smoothstep(0.33, 0.92, dg));
    const tall = turf() < 0.65 * cover;
    const h = tall ? (0.128 + 0.215 * turf()) * cover * (0.41 + 0.84 * t) : 0.037 + turf() * 0.083;
    const a = 5.4 * t + (turf() - 0.5) * (tall ? 4.7 : tau);
    const droop = 0.08 + 0.87 * turf(), spread = droop * 0.93 + 0.19;
    // The sward is not one even pile: it grows thick in some places and in others
    // thin and short, where the moss and the earth show between the tussocks.
    const thick = smoothstep(0.36, 0.58, fbm2(0.55 * x + 31, 0.55 * z + 7) + 0.3 * (fbm2(2.3 * x + 5, 2.3 * z + 91) - 0.5));
    const row = [x, y - 0.014, z, h * (0.62 + 0.38 * thick), a + 1.57 + turf() - 0.5, turf(), lightAt(x,z),
      spread * Math.cos(a), spread * Math.sin(a), t, turf() < 0.045 ? 0.5 : 0, 0.26 + 0.45 * turf(), droop];
    if ((i * 0.6180339887) % 1 > 0.2 + 0.8 * thick) continue;
    const tile = tileAt(x,z,nearest(x,z) ? 1 : 0);
    tile.box.expandByPoint(vec(x,y,z));
    tile.data.push(...row);
    if (i % 6 === 0) map.cast(x,z,row[3] * 0.51,0.09);
  }

  // Mats of round plantain and narrower, climbing leaves. A negative
  // species code distinguishes them from the folded sedge in the shader.
  function rosette(x,z,r,kind) {
    const tile = tileAt(x,z,near(x,z) ? 1 : 0);
    const y = heightAt(x,z), light = lightAt(x,z), tint = turf();
    tile.box.expandByPoint(vec(x,y,z));
    const n = 6 + Math.floor(turf() * 7);
    for (let j = 0; j < n; j++) {
      const a = j * 2.4 + x + tint, f = j / n;
      tile.data.push(x, y - 0.008, z, r * (0.54 + 0.61 * turf()), a + 1.57, turf(), light,
        Math.cos(a) * (0.46 + f), Math.sin(a) * (0.46 + f), tint, -kind, (1.71 + 1.8 * turf()) / kind, 0.34 + 0.61 * f);
    }
    map.cast(x,z,r * 0.41,r);
  }
  for (let i = 0; i < blades / 107; i++) {
    const x = turf() * 15 - 7.5, z = turf() * 15 - 6;
    if (map.growth(x,z) < 0.22 || map.solid(x,z) > 0.025 || heightAt(x,z) < 0.5 || Math.hypot(x-girl.x,z-girl.z) < 0.34) continue;
    if (fbm2(x * 1.6,z * 1.6 + 21) > 0.45) rosette(x,z,0.063 + turf() * 0.108, turf() < 0.6 ? 1 : 2);
  }

  // Older tussocks carry the long leaves arching out of the short grass.
  for (let i = 0; i < blades / 13.7; i++) {
    const x = rand() * 33 - 16, z = rand() * 29 - 15;
    const y = heightAt(x, z), dg = Math.hypot(x - girl.x, z - girl.z);
    if (y < 0.1 || dg < 0.34 || rand() > fineWhere(x, z)) continue;
    if (Math.hypot(x - TREE_XZ.x, z - TREE_XZ.z) < 2.58) continue;
    const crop = map.growth(x, z);
    if (rand() > smoothstep(0.17, 0.73, crop) || map.solid(x, z) > 0.032) continue;
    const detailed = rand() < near(x, z);
    const tint = fbm2(x * 1.3 + 11, z * 1.3) * 0.82 + rand() * 0.18;
    const size = (0.102 + 0.332 * rand() ** 1.66) * crop * (0.39 + 0.61 * smoothstep(0.43, 1.25, dg));
    const detail = detailed ? (size > 0.18 && nearest(x, z) ? 2 : 1) : 0;
    const { data, box } = tileAt(x,z,detail);
    const light = lightAt(x, z), count = 9 + Math.round(49 * size + rand() * 9);
    const lean = 4.4 * fbm2(x * 0.9 + 51, z * 0.9) - 1.6;
    if (size > 0.215 && rand() < 0.087 && dg > 1.05) {
      const plumes = 1 + Math.floor(rand() * 3);
      for (let j = 0; j < plumes; j++) {
        leaves.plume(vec(x, y - 0.01, z), 0.44 + size * (0.57 + rand() * 0.57), lean + (rand() - 0.5) * 1.7, rand, near(x, z) > 0.05);
      }
    }
    box.expandByPoint(vec(x, y, z));
    map.cast(x, z, size * 0.66, size * 0.62 + 0.04);
    for (let j = 0; j < count; j++) {
      const a = j * 2.4 + 0.6 * rand() + lean, f = rand(), r = size * (0.038 + 0.36 * f);
      const h = size * (0.51 + rand() * 0.74) * (rand() < 0.067 ? 1.58 : 1);
      const droop = Math.min(1, f * 0.92 + 0.15 * rand());
      // (one leaf in eight of a large tussock near the path is a broad ribbon, folded along its rib)
      const ribbon = detail === 2 && (j * 5 + count) % 8 === 0 ? 1.75 : 1;
      const wide = (0.32 + rand() * 0.67) * (0.42 + 0.58 * smoothstep(0.0, 0.21, h)) * ribbon;
      const u = x + Math.cos(a) * r, v = z + Math.sin(a) * r;
      data.push(u, heightAt(u,v) - 0.018, v, h, a + 1.57 + 0.8 * (rand() - 0.5), rand(), light,
        Math.cos(a) * (0.14 + 1.04 * droop) + 0.16 * Math.cos(lean), Math.sin(a) * (0.14 + 1.04 * droop) + 0.16 * Math.sin(lean),
        tint, rand() < 0.064 ? 0.5 : 0, wide, droop);
    }
  }
  // A few larger fans at the turns in the path, where the long blades
  // reach out over the stones.
  const banks = [[1.5,1.1],[1.35,1.63],[1.78,1.47],[2.59,1.13],[2.61,1.93],[2.82,1.77],[2.73,2.42],
    [1.02,2.24],[1.14,3.58],[1.67,4.96],[0.32,4.58],[0.52,3.08],[-0.38,3.44],[3.14,3.29],[4.92,2.99]];
  for (const [x,z] of banks) {
    if (z < summitRim(x)) continue;
    const y = heightAt(x,z), light = lightAt(x,z), h = 0.254 + 0.196 * rand();
    const tile = tileAt(x,z,2);
    map.cast(x, z, h * 0.45, 0.13);
    tile.box.expandByPoint(vec(x,y,z));
    for (let j = 0; j < 29; j++) {
      const a = j * 2.4 + 0.41 * rand(), f = 0.15 + 0.82 * rand();
      tile.data.push(x + 0.027 * Math.cos(a), y - 0.012, z + 0.027 * Math.sin(a),
        h * (0.6 + 0.85 * rand()), a + 1.57, rand(), light,
        (0.14 + 1.04 * f) * Math.cos(a), (0.14 + 1.04 * f) * Math.sin(a), rand(), 0, 0.41 + rand() * 0.64, f);
    }
  }
  // Taller panicles grow at the border of the turf and in small groups
  // on the skyline. Each has its own bend, including in still air.
  for (const [x,z,h] of [[1.27,1.33,0.61], [-0.63,-1.56,0.75], [2.64,1.01,0.58],
    [2.93,2.23,0.48], [0.62,3.86,0.57], [0.37,4.92,0.73], [1.6,4.38,0.52],
    [0.1,0.19,0.61], [-1.6,-2.33,0.71], [4.79,2.94,0.61], [-7.6,-5.5,0.89],
    [-9.1,-5.3,0.79], [3.19,0.72,0.63], [0.91,-0.74,0.64], [5.63,1.98,0.75]]) {
    if (z < summitRim(x)) continue;
    for (let k = 0; k < 4; k++) {
      leaves.plume(vec(x, heightAt(x,z), z), h * (0.95 + rand() * 0.45), rand() * 2.1 - 1.5, rand, near(x, z) > 0.05);
    }
  }
  function finish() {
    for (const { detail, data, box } of tiles.values()) {
      const g = new THREE.InstancedBufferGeometry(), blade = [simple, folded, long][detail];
      g.setAttribute('position', blade.attributes.position);
      g.index = blade.index;
      const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(data), 13);
      for (const [name, n, offset] of [['aBase', 3, 0], ['aRand', 4, 3], ['aTuft', 4, 7], ['aShape', 2, 11]]) {
        g.setAttribute(name, new THREE.InterleavedBufferAttribute(buf, n, offset));
      }
      g.instanceCount = buf.count;
      g.boundingSphere = box.expandByScalar(1.1).getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(g, detail ? materials.folded : materials.simple);
      mesh.name = ['simple', 'folded', 'long'][detail];
      group.add(mesh);
    }
  }
  return { rosette, finish };
}

// Long beds follow the lip of the hill, with gaps between them. Each line is
// a spine, not a row of plants: [width, mature height, ...points on the hill].
const drifts = [
  [0.39, 0.33, [2.4,1.83], [3.12,1.97], [3.32,2.44], [3.27,3.04]],
  [0.46, 0.38, [3.94,3.22], [4.66,2.94], [5.17,2.22]],
  [0.52, 0.41, [0.16,2.34], [1.1,1.64], [1.34,1.17], [1.67,0.74]],
  [0.5, 0.39, [-1.46,0.93], [0.31,0.64], [0.98,0.97]],
  [0.61, 0.44, [-4.3,1.45], [-3.71,1.04], [-2.54,1.41], [-1.41,1.68]],
  [0.87, 0.45, [-10.75,-6.7], [-8.59,-6.16], [-6.68,-5.64], [-4.3,-6.39]],
  [0.92, 0.47, [-12, -8], [-8, -6.3], [-5, -5.9], [-2.4, -5.7], [-0.2, -4.6]],
  [0.64, 0.39, [-5.1, -4.1], [-2.2, -3.7], [-1.6, -2.4], [0.6, -2.0]],
  [0.66, 0.41, [-1.4, -5.8], [0.5, -4.4], [1.8, -2.25], [2.5, -1.23], [3.8, 0.18]],
  [0.41, 0.29, [0.32, -1.36], [1.15, -0.63], [2.3, 0.07], [2.86, 0.76]],
  [0.55, 0.36, [2.95, 1.51], [3.38, 1.05], [4.2, 1.24], [5.14, 1.59], [5.85, 1.58]],
  [0.67, 0.4, [4.87, 2.7], [5.1, 2.28], [6.0, 2.1], [7.9, 1.2], [11, 0.4]],
  [0.44, 0.28, [4.78, 3.36], [5.46, 3.28], [6.22, 3.64], [7.55, 3.07]],
  [0.36, 0.26, [0.34, 1.35], [0.98, 1.88], [1.68, 1.79], [1.82, 2.33]],
  [0.31, 0.2, [2.97, 2.42], [2.85, 2.85], [3.52, 3.53], [3.94, 3.55]],
  [0.92, 0.44, [-6.8, 3.15], [-3.5, 3.45], [-1.45, 3.81], [0.0, 4.2], [0.6, 5.3]],
  [0.57, 0.36, [1.74, 4.51], [2.7, 4.15], [4, 4.78], [5.8, 5.32]],
  [0.91, 0.47, [-9, 4.93], [-5.2, 5.83], [-3.4, 6.3], [-2.2, 6.14], [0.28, 7.3]],
  [0.74, 0.42, [1.41, 6.78], [2.92, 6.34], [4.23, 6.57], [6.1, 7.1]],
  [0.83, 0.42, [-14, -1.42], [-10.85, 0.53], [-9, 2.3], [-7.21, 2.9]],
  [0.86, 0.5, [-15.5, -6.56], [-13.5, -4.4], [-10.34, -4.83], [-8.5, -3.88]],
];

function flowers(map, lightAt, near, girl, leaves, grass) {
  const rand = mulberry32(129), rr = (a, b) => a + rand() * (b - a);
  const close = nearPath(path, near - 1.5, near + 1);
  const mesh = [], hero = [], points = [], distant = [];
  const detailZone = nearPath(path, 1.65, 3.0);
  // Keep the full seed population through the litter match, including
  // hidden heads. The same neighbours must win the same takeoffs. Cull
  // whole sprays for the colour and shadow passes only, once at startup.
  const planted = [], hidden = new Map(), batches = [];
  const headStride = 19;
  const thin = mulberry32(5739);
  function clearGaps() {
    for (const [g, skip] of batches) {
      const buf = g.attributes.iBud.data;
      const { array, stride } = buf;
      let n = 0;
      for (let i = 0; i < buf.count; i++) {
        if (skip.has(i)) continue;
        if (n !== i) array.copyWithin(n * stride, i * stride, (i + 1) * stride);
        n++;
      }
      buf.array = array.subarray(0, n * stride);
      buf.count = n;
      if (g.isInstancedBufferGeometry) g.instanceCount = n;
    }
  }
  function spray(x, z, height, fullness) {
    const dg = Math.hypot(x - girl.x, z - girl.z);
    if (dg < 0.45 || Math.hypot(x - TREE_XZ.x, z - TREE_XZ.z) < 2.24) return;
    const y = heightAt(x, z);
    if (y < 0.49 || map.growth(x, z) < 0.24 || map.solid(x, z) > 0.043) return;
    planted.push([x, z]);
    // Broad hollows cut across several overlapping beds. Break the
    // outline at the scale of a few plants, leaving the tall path
    // specimens and the centres of the dense colonies in bloom.
    const sweep = fbm2(.52*x + .17*z + 27, .74*z - .12*x + 5);
    const patch = .72*sweep + .28*fbm2(1.73*x + 7, 1.9*z + 61);
    const chance = smoothstep(.458, .585, patch + .134*(fullness-.6));
    const flowered = fullness === 1 || thin() < chance;
    const detail = near > 0 && rand() < close(x, z);
    const fine = detail && rand() < detailZone(x, z);
    if (detail) grass.rosette(x,z,0.143 + 0.18 * height,1);
    const a = rr(0, tau), lean = height * rr(0.11, 0.59);
    const h = height * (0.48 + 0.52 * smoothstep(0.52, 1.1, dg));
    const plant = leaves.begin(x, z, h);
    const root = vec(x, y - 0.014, z);
    const tip = vec(x + Math.cos(a) * lean, y + h, z + Math.sin(a) * lean);
    const mid = root.clone().lerp(tip, 0.54);
    mid.x -= 0.21 * lean;
    const flex = 0.118 * h, light = lightAt(x, z);
    const tint = fbm2(x * 1.44 + 50, z * 1.44) * 0.84 + rand() * 0.16;
    if (flowered) map.cast(tip.x, tip.z, h * 0.79, 0.057 + h * 0.26, true);
    if (detail) {
      if (flowered) {
        leaves.stem(root, mid, 0, flex * 0.29, 0.00285);
        leaves.stem(mid, tip, flex * 0.29, flex, 0.002);
      }
      for (let j = 0; j < 6; j++) {
        const s = 0.18 + 0.13 * j;
        const node = s < 0.54 ? root.clone().lerp(mid, s / 0.54) : mid.clone().lerp(tip, (s - 0.54) / 0.46);
        const length = rr(0.067, 0.158) * (1.14 - 0.61 * s), slope = rr(-0.16, 0.7);
        if (flowered) leaves.leaf(node, flex * (s < .54 ? .29*s/.54 : .29+.71*(s-.54)/.46), a + j * 2.58, length, slope);
      }
    }
    if (flowered && !detail) leaves.stem(root, tip, 0, flex, 0.0027);
    const count = 3 + Math.round(fullness + rand() * 1.65);
    function head(q, az, f, bud) {
      const axis = vec(Math.cos(az), rr(0.27, 1.68) + 0.77 * bud, Math.sin(az)).normalize();
      const size = bud ? rr(0.013, 0.024) : rr(0.033, 0.055) * (fine ? 1.07 : 1);
      const level = clamp((q.y - y) / h);
      const arrival = frontArrival(q.x * 0.86 + q.z * 0.51);
      const shed = !bud && rand() < 0.27 + level * 0.36 ? arrival + 0.05 + 3.5 * rand() ** 2 : 99;
      const batch = near <= 0 ? points : fine && !bud ? hero : detail && (!bud || fine) ? mesh : distant;
      if (!flowered) {
        if (!hidden.has(batch)) hidden.set(batch, new Set());
        hidden.get(batch).add(batch.length / headStride);
      }
      batch.push(q.x, q.y, q.z, axis.x, axis.y, axis.z, size, rand(), tint, bud,
        f, level, q.y - y, light, shed, ...plant);
    }
    head(tip, a, flex, rand() < 0.16 ? 1 : 0);
    for (let j = 1; j < count; j++) {
      const az = a + j * 2.4 + rr(-0.43, 0.43);
      const s = 1 - 0.96 * j / count;
      const node = mid.clone().lerp(tip, s), q = node.clone();
      const r = rr(0.055, 0.132) * (0.46 + h * 1.4);
      q.x += Math.cos(az) * r;
      q.z += Math.sin(az) * r;
      q.y += r * rr(0.45, 1.29);
      const f = flex * (0.29 + 0.71 * s), g = f + 0.124 * r;
      const fork = node.clone().lerp(q, 0.57);
      fork.y -= r * 0.105;
      if (flowered && detail) {
        leaves.stem(node, fork, f, (f + g) / 2, 0.00185);
        leaves.stem(fork, q, (f + g) / 2, g, 0.00144);
      }
      if (flowered && !detail) leaves.stem(root.clone().lerp(tip, 0.55), q, flex * 0.55, g, 0.0025);
      head(q, az, g, rand() < 0.37 ? rr(0.44, 1) : 0);
      if (rand() < 0.74 && detail) {
        const b = az + rr(0.51, 1.72);
        const side = fork.clone().add(vec(Math.cos(b) * 0.034, rr(0.024, 0.082), Math.sin(b) * 0.034));
        if (flowered) {
          leaves.stem(fork, side, (f + g) / 2, g, 0.00116);
          leaves.leaf(fork, (f + g) / 2, b - 1.94, 0.058, 0.22);
        }
        head(side, b, g, 1);
      }
    }
  }
  // A few tall stems reach over the path.
  for (const [x, z, h] of [[1.48,1.67,0.47], [1.14,1.92,0.34], [2.83,1.98,0.32],
    [1.64,0.28,0.51], [0.41,3.25,0.54], [-0.2,4.48,0.48], [1.45,5.17,0.49],
    [2.83,4.33,0.46], [0.04,6.21,0.56], [3.1,3.43,0.42], [5.18,3.08,0.49]]) {
    spray(x, z, h, 1);
  }
  for (const [width, height, ...line] of drifts) {
    for (let k = 1; k < line.length; k++) {
      const [ax, az] = line[k - 1], dx = line[k][0] - ax, dz = line[k][1] - az;
      const length = Math.hypot(dx, dz);
      for (let i = 0; i < 61 * length * width; i++) {
        const t = rand(), offset = rand() + rand() - 1;
        const u = ax + dx * t, v = az + dz * t;
        const w = width * (offset + 0.48 * (fbm2(u + 9, v) - 0.5));
        const x = u - w * dz / length, z = v + w * dx / length;
        const cloud = fbm2(x * 1.16 + 11, z * 1.16 + 6);
        const end = Math.min(k - 1 + t, line.length - k - t);
        const mass = smoothstep(0.24, 0.64, cloud) * (1 - offset * offset) * smoothstep(0, 0.35, end);
        if (rand() < mass * 0.98 + 0.036) spray(x, z, height * (0.53 + 0.73 * mass) * rr(0.66, 1.31), mass);
      }
    }
  }
  // Outliers, mostly in small families at the edges of the beds.
  for (let i = 0; i < 805; i++) {
    const x = rr(-32, 19), z = rr(-19, 11);
    if (heightAt(x, z) < 0.67 || rand() < bareGround(x, z) || fbm2(x * 0.36, z * 0.36) < 0.53) continue;
    const h = rr(0.15, 0.37), count = rr(1, 6);
    for (let j = 0; j < count; j++) spray(x + rr(-0.44, 0.44), z + rr(-0.21, 0.21), h * rr(0.67, 1.06), 0.28);
  }

  // Just below the crest the short flowers grow in drifts, broken up
  // by larger clumps and stretches of dark grass between the rocks.
  for (const [x,z,w,h] of [[-6.2,-5.4,1.1,0.48], [-3.5,-4.5,1.26,0.53], [-2.4,-2.1,0.74,0.44],
    [-0.67,-2.85,0.85,0.43], [0.41,-1.98,0.52,0.4], [1.22,-0.65,0.52,0.36], [3.07,1.25,0.53,0.35],
    [5.62,2.39,0.84,0.41], [-2.58,3.01,1.32,0.46], [-7.9,-0.78,1.7,0.47], [1.39,6.95,0.46,0.4],
    [3.21,1.72,0.48,0.37], [4.74,2.72,0.56,0.35], [1.17,1.46,0.49,0.42],
    [0.64,3.92,0.52,0.47], [-2.95,0.72,0.86,0.39], [2.38,4.27,0.6,0.42]]) {
    for (let k = 0; k < w * 63; k++) {
      const a = rr(0,tau), r = rr(0,w);
      spray(x + r * Math.cos(a), z + r * Math.sin(a) * 0.52, h * rr(0.55,1.23), 0.86);
    }
  }

  // On the open banks a plant can branch sideways into the light.
  // These older specimens have a woody foot and a crown of unequal forks.
  function bank(x, z, height, azimuth) {
    const y = heightAt(x, z), root = vec(x, y - 0.018, z);
    if (y < 0.35) return;
    const plant = leaves.begin(x, z, height);
    const side = vec(Math.cos(azimuth), 0, Math.sin(azimuth));
    const across = vec(-side.z, 0, side.x);
    const tint = rr(0.24, 0.83), light = lightAt(x, z);
    planted.push([x,z]);
    function node(u, h, w) {
      const p = root.clone().addScaledVector(side, u * height).addScaledVector(across, w * height);
      p.y += h * height;
      return { p, flex: height * h * h * 0.094 };
    }
    function branch(a, b, w) {
      const bend = a.p.clone().lerp(b.p, 0.51);
      bend.y -= a.p.distanceTo(b.p) * 0.048;
      bend.addScaledVector(across, w * 2.1 * Math.sin(a.p.y * 45));
      const flex = (a.flex + b.flex) * 0.5;
      leaves.stem(a.p, bend, a.flex, flex, w);
      leaves.stem(bend, b.p, flex, b.flex, 0.81 * w);
      const a0 = rr(0,tau);
      leaves.leaf(a.p, a.flex, a0, w * rr(29,45), rr(-0.12,0.74));
      if (w > 0.002) leaves.leaf(bend, flex, a0 + 2.4, w * 31, 0.29);
    }
    function flower({ p, flex }, az, size, bud) {
      const axis = vec(Math.cos(az), rr(0.39,1.05) + bud, Math.sin(az)).normalize();
      const start = frontArrival(p.x * 0.86 + p.z * 0.51);
      const leave = !bud && rand() < 0.63 ? start + 0.07 + 3 * rand() ** 2 : 99;
      (bud ? mesh : hero).push(p.x,p.y,p.z, axis.x,axis.y,axis.z, size,rand(),tint,bud,
        flex,clamp((p.y - y) / height),p.y - y,light,leave,...plant);
      map.cast(p.x, p.z, (p.y - y) * 0.63, 0.113, true);
    }
    const foot = node(0,0,0), fork = node(-0.025,0.32,-0.021), elbow = node(0.045,0.61,0.01);
    branch(foot,fork,0.0044);
    branch(fork,elbow,0.0034);
    for (const [u, h, w, angle] of [[0.081,0.87,0.13,1.38], [0.36,1.04,-0.025,0.38],
      [-0.335,0.94,0.02,2.14], [0.35,0.62,0.15,1.53], [-0.108,0.56,0.14,1.16]]) {
      const a = u > 0 && h > 0.8 ? elbow : fork;
      const dx = u + rr(-0.064,0.064), top = h + rr(-0.087,0.087);
      const b = node(dx * 0.59, Math.max(0.4, top - 0.18), w * 0.49);
      const c = node(dx, top, w);
      branch(a,b,0.00255);
      branch(b,c,0.00184);
      flower(c, angle + azimuth + rr(-0.35,0.35), rr(0.052,0.072), 0);
      const d = node(dx * 0.83 - 0.099, top - 0.087, w - 0.062);
      branch(b,d,0.00136);
      for (let k = 0; k < 2; k++) {
        const bud = node(dx * 0.83 - 0.16 + k * 0.077, top + 0.051 * k, w - 0.083);
        branch(d,bud,0.00102);
        flower(bud, angle + 0.94 * k, rr(0.017,0.026), rr(0.64,1.0));
      }
    }
  }
  if (near > 0) {
    for (const args of [[1.76,1.68,0.486,0.21], [2.66,1.86,0.374,-0.21], [0.73,2.12,0.43,0.71],
      [1.02,0.11,0.39,-0.17], [1.98,0.06,0.47,0.21], [0.62,4.09,0.54,0.08],
      [-0.62,4.68,0.57,0.77], [1.61,5.47,0.55,-0.17], [2.26,4.08,0.39,1.33],
      [2.78,2.94,0.286,0.92], [2.85,3.38,0.35,0.2], [0.29,6.28,0.54,0.68],
      [1.35,6.51,0.59,0.24], [3.64,4.28,0.57,1.02], [5.42,2.82,0.46,0.27]]) {
      bank(...args);
    }
  }


  function populate(g, data, instanced) {
    const buf = instanced ? new THREE.InstancedInterleavedBuffer(new Float32Array(data), headStride)
      : new THREE.InterleavedBuffer(new Float32Array(data), headStride);
    const set = (name, size, offset) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(buf, size, offset));
    set(instanced ? 'iPos' : 'position', 3, 0);
    set('iAxis', 3, 3);
    set('iBud', 4, 6);
    set('iLight', 4, 10);
    set('iLeave', 1, 14);
    set('aPlant', 4, 15);
    if (instanced) g.instanceCount = buf.count;
    if (hidden.has(data)) batches.push([g, hidden.get(data)]);
    return g;
  }
  return { planted, clearGaps, hero: populate(wildflower(true), hero, true),
    close: populate(wildflower(), mesh, true), distant: populate(wildflower(false, true), distant, true),
    far: populate(new THREE.BufferGeometry(), points, false),
    stems: leaves.geometry() };
}

function fallen({ origin, lift, airborne, pigment }, girl, surface, flowers, verge) {
  // Fallen cherry lies thickest under the tree and in its lee. In a flower
  // bed the local sprays are the stronger source. Colour never uses the
  // air simulation's random stream.
  const beds = new Set();
  const key = (x, z) => Math.floor(x * 3) + 1024 * Math.floor(z * 3);
  for (const [x, z] of flowers.planted) {
    for (const offset of [0, -1, 1, -1024, 1024]) beds.add(key(x, z) + offset);
  }
  // Tie the shedding of close heads to nearby takeoffs. The air has
  // already chosen all its paths and start times, including the height
  // of its first sample. Never move a particle to fit a flower.
  const field = new Map(), picked = new Set();
  for (let i = 0; i < lift.length; i++) {
    if (lift[i] < 21 || lift[i] > RETURN_T) continue;
    if (verge(origin[3*i],origin[3*i+2]) > 0.24) continue;
    const id = key(origin[3*i], origin[3*i+2]);
    if (!field.has(id)) field.set(id, []);
    field.get(id).push(i);
  }
  for (const g of [flowers.hero, flowers.close]) {
    const { iPos, iLeave } = g.attributes;
    for (let j = 0; j < g.instanceCount; j++) {
      const time = iLeave.getX(j);
      if (time > FILM.duration) continue;
      const x = iPos.getX(j), z = iPos.getZ(j);
      let best = -1, score = 0.097;
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
        for (const i of field.get(key(x,z) + u + 1024*v) ?? []) {
          if (picked.has(i)) continue;
          const cost = (origin[3*i] - x) ** 2 + (origin[3*i+2] - z) ** 2 + 0.32 * (lift[i] - time) ** 2;
          if (cost < score) { best = i; score = cost; }
        }
      }
      if (best !== -1) {
        picked.add(best);
        iLeave.setX(j, lift[best]);
        pigment[airborne[best]] = 1;
      }
    }
  }
  const dye = mulberry32(458);
  const rand = mulberry32(824), eddy = mulberry32(649), data = [];
  for (let i = 0; i < lift.length; i++) {
    let x = origin[3 * i], z = origin[3 * i + 2];
    // Some litter settles in the hollow of the track. In the first
    // breath it skitters across the lip to its original takeoff point.
    const path = verge(x,z);
    let u = 0, v = 0;
    if (path > 0.19 && path < 0.76) {
      u = verge(x+0.01,z) - verge(x-0.01,z);
      v = verge(x,z+0.01) - verge(x,z-0.01);
      const slide = (0.12 + 0.109 * eddy()) / Math.max(0.001, Math.hypot(u,v));
      u *= slide;
      v *= slide;
      x += u;
      z += v;
    }
    const dx = x - TREE_XZ.x, dz = z - TREE_XZ.z;
    const lee = Math.hypot(dx - 0.86 * Math.max(0, 0.86 * dx + 0.51 * dz - 5),
      dz - 0.51 * Math.max(0, 0.86 * dx + 0.51 * dz - 5));
    const cherry = 1 - smoothstep(4, 10, lee);
    const wild = dye() < (path > 0.19 ? 0.43 : beds.has(key(x,z)) ? 0.94 - 0.44 * cherry : 0.31 - 0.29 * cherry) ? 1 : 0;
    if (picked.has(i)) continue;
    pigment[airborne[i]] = wild;
    if (lift[i] > FILM.duration || Math.abs(x) > 16 || Math.abs(z) > 14 || Math.hypot(x - girl.x, z - girl.z) < 0.85) continue;
    const y = heightAt(x, z);
    if (y < 0.35 || Math.abs(y - origin[3 * i + 1]) > 0.14) continue;
    const drift = smoothstep(0.4, 0.73, fbm2(x * 1.4, z * 1.7 + 63));
    if (rand() > 0.145 + 0.48 * drift + 0.32 * path) continue;
    const hit = surface(x, z);
    if (hit.y < 0.1 || hit.y - y > 0.65 || Math.hypot(hit.dx, hit.dz) > 0.84) continue;
    const size = 0.026 + 0.028 * rand() + 0.009 * path;
    // Test across the footprint. A pebble can support one edge, but a
    // tip surrounded by air cannot support the middle of a petal.
    const r = 0.46 * size;
    const left = surface(x-r,z).y, right = surface(x+r,z).y;
    const back = surface(x,z-r).y, front = surface(x,z+r).y;
    const mean = 0.25 * (left + right + back + front);
    if (Math.abs(hit.y - mean) > 0.004) continue;
    const sx = (right - left) / (2*r), sz = (front - back) / (2*r);
    if (Math.hypot(sx,sz) > 0.66) continue;
    const seed = rand();
    if (Math.max(left + right, back + front) * 0.5 - hit.y > 0.002) continue;
    // Catch oblique edges of the slate between the four samples.
    let clipped = false;
    for (let k = 0; k < 4; k++) {
      const px = (k & 1 ? -0.78 : 0.78) * r, pz = (k & 2 ? -0.78 : 0.78) * r;
      if (surface(x + px, z + pz).y > hit.y + sx * px + sz * pz + 0.003) clipped = true;
    }
    if (clipped) continue;
    // Wear breaks up the centre of the path. Sheltered pockets keep
    // larger petals. Their full footprint has already passed the tests.
    const tread = smoothstep(.29,.88,verge(x,z));
    const hollow = smoothstep(.0002,.0019,mean-hit.y);
    const patch = fbm2(x*2.3+4.7,z*2.9);
    const rest = 1 - tread*(1-.6*hollow)*(.24+.69*smoothstep(.31,.73,patch+.45*(seed-.5)));
    data.push(origin[3*i], hit.y + 0.0018, origin[3*i+2], lift[i], seed, size, rest, wild, sx, sz, u, v);
  }
  const g = new THREE.InstancedBufferGeometry(), base = new THREE.PlaneGeometry(2, 1, 6, 8);
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(data), 12);
  g.setAttribute('iPos', new THREE.InterleavedBufferAttribute(buf, 4, 0));
  g.setAttribute('iPetal', new THREE.InterleavedBufferAttribute(buf, 4, 4));
  g.setAttribute('iSlope', new THREE.InterleavedBufferAttribute(buf, 4, 8));
  g.instanceCount = buf.count;
  return g;
}

// Petals the gust carried up come down again while the viewer stands looking at the
// tree, and lie where they land: along the edges of the worn track, in its hollows and
// on the stones, in drifts with bare earth between. Each has its resting place, tested
// as the old litter's is, and the moment it touches down; the way down to it is drawn
// in meadowLight.js, and `fallPath` here is the same path, so that none is chosen that
// would pass through the girl or sweep past the lens, and so that those which would
// pass through the fox can be taken out once it sits there (`avoid`). The air's own
// petals are not touched. The moments are on a clock of their own (film.js settleAt),
// which the gust that comes back turns round for a while: then they go back up the same
// paths, and come down them again after.
const fr = (v) => v - Math.floor(v);
function fallPath(seed, air, out) {
  const a = seed * 6.283, low = smoothstep(0, 0.8, air);
  const sink = 0.5 + 0.4 * fr(seed * 5.31), glide = 0.7 + 0.9 * fr(seed * 9.17);
  const side = 0.17 * Math.sin(2.3 * air + a * 5) * low + 0.35 * (fr(seed * 17.3) - 0.5) * air;
  out.x = -0.86 * glide * air - 0.51 * side;
  out.y = sink * air + 0.045 * (1 - Math.cos(4.6 * air + a * 10)) * low;
  out.z = -0.51 * glide * air + 0.86 * side;
  return out;
}
function settling(girl, fox, surface, verge, count = 4200) {
  const rand = mulberry32(9127), rows = [], off = {}, eye = {};
  // (their clock and the eye, at every moment from the one the clock leaves the film's)
  const later = [];
  for (let T = RETURN_T; T < FILM.duration; T += 0.03) {
    viewerAt(T, eye);
    later.push([settleAt(T), eye.x, heightAt(eye.x, eye.z) + EYE, eye.z]);
  }
  // The girl's pose is made in her shader, so here she is a shape turned about her own
  // axis, measured from her as she is drawn (slices seen from above, through the film,
  // and a hand's breadth to spare): her skirt, spread wide on the ground where she sits,
  // and above it a column that holds her arms and her head. Her hair is left to the air.
  const inGirl = (px, py, pz) => {
    const up = py - girl.y;
    return up > -0.05 && up < 1.62 && Math.hypot(px - girl.x, pz - girl.z) < 0.44 + 0.3 * (1 - smoothstep(0.3, 0.5, up));
  };
  for (let tries = 0; tries < count * 120 && rows.length < count; tries++) {
    const x = STAND.x - 0.4 + (rand() * 2 - 1) * 7.5, z = STAND.z - 1.2 + (rand() * 2 - 1) * 7.5;
    const keep = rand(), big = rand(), when = rand(), seed = Math.fround(rand()), stack = rand();
    // The shader takes its fractions of the seed in single precision: on the brink of a
    // whole number it could fall another way there than `fallPath` says.
    if ([5.31, 9.17, 17.3, 7.13].some((k) => Math.abs(fr(seed * k) - 0.5) > 0.4999)) continue;
    if (Math.hypot(x - girl.x, z - girl.z) < 0.85 || (fox && Math.hypot(x - fox.x, z - fox.z) < 0.36)) continue;
    const y = heightAt(x, z);
    if (y < 0.35) continue;
    const hit = surface(x, z);
    if (hit.y < 0.1 || hit.y - y > 0.65 || Math.hypot(hit.dx, hit.dz) > 0.84) continue;
    // Under the grass they are lost, so most are given to open ground: fewer down the
    // trodden middle of the track than along its edges, and in drifts.
    const path = verge(x, z), stone = hit.y - y > 0.012 ? 1 : 0;
    const open = Math.max(smoothstep(0.12, 0.5, path), stone);
    const tread = smoothstep(0.45, 0.9, path) * (1 - stone);
    const drift = smoothstep(0.3, 0.68, fbm2(x * 1.9 + 31, z * 2.3 + 7));
    if (keep > (0.05 + 0.95 * open) * (1 - 0.45 * tread) * (0.25 + 0.75 * drift)) continue;
    // most are small; a few are as large as the largest of the old litter
    const size = 0.017 + 0.03 * big ** 2, r = 0.46 * size;
    const left = surface(x - r, z).y, right = surface(x + r, z).y;
    const back = surface(x, z - r).y, front = surface(x, z + r).y;
    const mean = 0.25 * (left + right + back + front);
    if (Math.abs(hit.y - mean) > 0.004) continue;
    const sx = (right - left) / (2 * r), sz = (front - back) / (2 * r);
    if (Math.hypot(sx, sz) > 0.66) continue;
    if (Math.max(left + right, back + front) * 0.5 - hit.y > 0.002) continue;
    let clipped = false;
    for (let k = 0; k < 4; k++) {
      const px = (k & 1 ? -0.78 : 0.78) * r, pz = (k & 2 ? -0.78 : 0.78) * r;
      if (surface(x + px, z + pz).y > hit.y + sx * px + sz * pz + 0.003) clipped = true;
    }
    if (clipped) continue;
    // the first come down as the gust passes over, the last near the end
    const land = RETURN_T - 2.4 + (SETTLE_END - RETURN_T + 1.2) * when ** 1.35;
    const span = 2.6 + 2.0 * fr(seed * 7.13), rest = hit.y + 0.003 + 0.0014 * stack;
    let clear = true;
    for (let air = 0.015; air < span && clear; air += 0.03) {
      fallPath(seed, air, off);
      const px = x + off.x, py = rest + off.y, pz = z + off.z;
      if (inGirl(px, py, pz)) clear = false;
      viewerAt(Math.max(0, land - air), eye);
      if (Math.hypot(px - eye.x, py - heightAt(eye.x, eye.z) - EYE, pz - eye.z) < 1.7) clear = false;
    }
    // (that was its way down as the film's own clock would have it; and as theirs does,
    // up again and down a second time, with the viewer somewhere else by then)
    for (let k = 0; k < later.length && clear; k++) {
      const air = land - later[k][0];
      if (air <= 0 || air >= span) continue;
      fallPath(seed, air, off);
      if (Math.hypot(x + off.x - later[k][1], rest + off.y - later[k][2], z + off.z - later[k][3]) < 1.7) clear = false;
    }
    if (!clear) continue;
    rows.push([land - span, x, rest, z, land, seed, size, 1, 0, sx, sz, 0, 0]);
  }
  // In the order they come into the air, so that those not yet there need not be drawn.
  rows.sort((p, q) => p[0] - q[0]);
  const data = new Float32Array(rows.length * 12), enter = rows.map((row) => row[0]);
  rows.forEach((row, k) => data.set(row.slice(1), k * 12));
  const g = new THREE.InstancedBufferGeometry(), base = new THREE.PlaneGeometry(2, 1, 6, 8);
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  const buf = new THREE.InstancedInterleavedBuffer(data, 12);
  g.setAttribute('iPos', new THREE.InterleavedBufferAttribute(buf, 4, 0));
  g.setAttribute('iPetal', new THREE.InterleavedBufferAttribute(buf, 4, 4));
  g.setAttribute('iSlope', new THREE.InterleavedBufferAttribute(buf, 4, 8));
  g.instanceCount = rows.length;
  // how many of them are in the picture at film time T
  g.userData.shown = (T) => {
    let lo = 0, hi = enter.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (enter[mid] <= T) lo = mid + 1; else hi = mid; }
    return lo;
  };
  // The fox as it sits there, point by point: a petal whose way down would come within
  // `margin` of it is taken out (no size, so neither it nor its shadow is drawn). The
  // margin is the petal's own reach and the little the fox moves.
  g.userData.avoid = (figure, margin = 0.1) => {
    figure.updateMatrixWorld(true);
    const at = figure.geometry.attributes.position, pts = new Float32Array(at.count * 3), v = new THREE.Vector3();
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], cells = new Map();
    const key = (i, j, k) => i + 512 + 1024 * (j + 512 + 1024 * (k + 512));
    const cell = (x) => Math.floor(x / margin);
    for (let i = 0; i < at.count; i++) {
      v.fromBufferAttribute(at, i).applyMatrix4(figure.matrixWorld).toArray(pts, i * 3);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pts[i * 3 + k]); hi[k] = Math.max(hi[k], pts[i * 3 + k]); }
      const home = key(cell(v.x), cell(v.y), cell(v.z));
      if (!cells.has(home)) cells.set(home, []);
      cells.get(home).push(i * 3);
    }
    const touches = (x, y, z) => {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const held = cells.get(key(cell(x) + i, cell(y) + j, cell(z) + k));
        if (held) for (const n of held) if (Math.hypot(pts[n] - x, pts[n + 1] - y, pts[n + 2] - z) < margin) return true;
      }
      return false;
    };
    let gone = 0;
    for (let k = 0; k < rows.length; k++) {
      const o = k * 12, seed = data[o + 4], span = 2.6 + 2.0 * fr(seed * 7.13);
      for (let air = 0.01; air < span; air += 0.02) {
        fallPath(seed, air, off);
        const x = data[o] + off.x, y = data[o + 1] + off.y, z = data[o + 2] + off.z;
        if (x < lo[0] - margin || x > hi[0] + margin || y < lo[1] - margin || y > hi[1] + margin || z < lo[2] - margin || z > hi[2] + margin) continue;
        if (touches(x, y, z)) { data[o + 5] = 0; gone++; break; }
      }
    }
    buf.needsUpdate = true;
    return gone;
  };
  return g;
}

export function buildMeadow({ terrain, sunDir, time, scale, camera, girl, fox = null, storm, fineWhere, blades, near, debug, roots, worn = true }) {
  const group = new THREE.Group(), { lightAt } = terrain;
  const map = groundMap(sunDir, girl, fox);
  const settle = { value: 0 };
  const materials = meadowMaterials({ sunDir, time, scale, film: storm.leaveTime, settle, extent: EDGE });
  const add = (name, geometry, Kind = THREE.Mesh, material = materials[name]) => {
    const part = new Kind(geometry, material);
    part.name = name;
    part.frustumCulled = false;
    group.add(part);
  };
  const soil = earth(lightAt);
  add('earth', soil);
  const rocks = buildRocks({ lightAt, girl }), slabs = slate(lightAt, worn);
  rocks.setAttribute('aStone', new THREE.BufferAttribute(new Float32Array(rocks.attributes.position.count * 3), 3));
  const floor = surfaces([soil, rocks, slabs, ...roots], map);
  add('stone', rocks);
  add('stone', slabs);
  add('cliff', cliffRocks());
  add('moss', floor.geometry);
  add('coarse', buildGrass({ lightAt, camera, girl, thin: fineWhere }));
  const leaves = foliage();
  const grass = grassTiles(group, map, materials, lightAt, fineWhere, blades, girl, leaves);
  const beds = flowers(map, lightAt, near, girl, leaves, grass);
  grass.finish();
  add('stems', beds.stems, THREE.Mesh, [materials.stems, materials.strands]);
  // after the ground and the grass it stands in: its strips leave their alpha as they find it
  group.children[group.children.length - 1].renderOrder = 1;
  add('close', beds.close);
  add('hero', beds.hero);
  if (near > 0) add('distant', beds.distant);
  else add('far', beds.far, THREE.Points);
  const petals = fallen(storm.litter, girl, floor.surface, beds, map.verge);
  beds.clearGaps();
  add('shade', petals);
  add('fallen', petals);
  const drops = settling(girl, fox, floor.surface, map.verge);
  add('shade', drops, THREE.Mesh, materials.settlingShade);
  add('settling', drops);
  // each frame of the film: only the petals that have come into the air by then (their
  // clock is never ahead of the film's), and what their clock says
  group.userData.tick = (T) => { drops.instanceCount = drops.userData.shown(T); settle.value = settleAt(T); };
  group.userData.avoid = drops.userData.avoid;
  materials.earth.uniforms.uHill.value = map.bake();

  if (debug) {
    const counts = {};
    for (const { name, geometry: g } of group.children) {
      const c = counts[name] ??= { batches: 0, copies: 0, vertices: 0, triangles: 0 };
      const n = g.instanceCount ?? 1;
      c.batches++;
      c.copies += n;
      c.vertices += n * g.attributes.position.count;
      c.triangles += n * (g.index?.count ?? 0) / 3;
    }
    console.log('meadow', JSON.stringify(counts));
  }
  return group;
}
