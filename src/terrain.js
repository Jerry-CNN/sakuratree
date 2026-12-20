import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm2, mulberry32, smoothstep } from './noise.js';

// The hill: a flowered shelf in the foreground with a mound rising behind it
// for the tree, both falling away into the sea of clouds.

export const TREE_XZ = { x: -5.1, z: -9.4 };
// the camera the picture is composed for (main.js places it), and the line of the
// hill in the painting's own pixels (2000 x 1090): [x, y] from the tree to the right
const CAM = { x: 0, y: 2.0, z: 12 }, COS_P = Math.cos(16.6 * Math.PI / 180), SIN_P = Math.sin(16.6 * Math.PI / 180);
const FOCAL = 1000 / Math.tan(40.5 * Math.PI / 180);
const CREST = [[830, 862], [900, 882], [1000, 906], [1100, 934], [1200, 958], [1300, 980], [1400, 1002], [1500, 1028], [1600, 1044], [2600, 1052]];
// how far from that camera the hill reaches the line, by picture column: [x, metres]
const BRINK = [[830, 23], [880, 22], [1000, 19], [1100, 16.75], [1200, 14.85], [1300, 13.75], [1400, 12.7], [1500, 12.15], [1600, 11.7], [1800, 12.3], [2000, 13.1], [2200, 14.3], [2400, 16.1], [2600, 17], [3400, 21]];

function shape(x, z, fall) {
  const dx = x - TREE_XZ.x, dz = z - TREE_XZ.z;
  const sx = dx < 0 ? 13 : 6.5;
  const g = Math.exp(-((dx * dx) / (2 * sx * sx) + (dz * dz) / (2 * 6.5 * 6.5)));
  const bulge = Math.exp(-(dx * dx + dz * dz) / (2 * 2.4 * 2.4));
  const ex = dx < 0 ? dx / 2.2 : dx;
  const rr = Math.sqrt(ex * ex + dz * dz);
  const mound = 0.8 + 1.5 * g + 0.3 * bulge - 30 * smoothstep(13, 30, rr);

  const edgeZ = -5 + Math.sin(x * 0.17) * 1.4 + Math.sin(x * 0.06 + 1.3) * 1.2;
  let shelf = 0.8 - 30 * smoothstep(0, 16, edgeZ - z);
  shelf -= 30 * smoothstep(0, 16, x - 18 - Math.sin(z * 0.2) * 1.5);

  let h = 0.5 * (mound + shelf + Math.sqrt((mound - shelf) * (mound - shelf) + 0.04));
  h += (fbm2(x * 0.11, z * 0.11) - 0.5) * 0.55 + (fbm2(x * 0.45 + 9, z * 0.45) - 0.5) * 0.14;
  // The brink. In the painting the hill runs down from the foot of the tree to
  // the figure, with the sea of clouds behind that line. Seen from the camera the
  // scene is composed for, no ground may show above it: whatever would is the far
  // side of the hill, and falls away.
  const depth = (CAM.z - z) * COS_P - (CAM.y - 1.0) * SIN_P;
  if (depth > 1) {
    const px = 1000 + (FOCAL * (x - CAM.x)) / depth;
    if (px > 790) {
      let py = CREST[CREST.length - 1][1];
      for (let i = 1; i < CREST.length; i++) {
        if (px < CREST[i][0]) {
          const a = CREST[i - 1], b = CREST[i];
          py = a[1] + ((b[1] - a[1]) * Math.max(px - a[0], 0)) / (b[0] - a[0]);
          break;
        }
      }
      // height at which a point this far away would sit exactly on that line
      const sx = (px - 1000) / FOCAL, sy = -(py - 545) / FOCAL;
      const slope = (sy * COS_P + SIN_P) / Math.hypot(sx, sy * SIN_P - COS_P);
      const allowed = CAM.y + slope * Math.hypot(x - CAM.x, z - CAM.z);
      const gate = smoothstep(790, 850, px);
      const over = (h - allowed) * gate;
      if (over > 0) h -= over * (1 + 5 * smoothstep(0, 0.5, over));
      // ... for good, in the film: past the brink it only goes down, so that someone who
      // walks up to the edge looks out over the clouds and not onto a far bank
      let d0 = BRINK[BRINK.length - 1][1];
      for (let i = 1; i < BRINK.length; i++) {
        if (px < BRINK[i][0]) {
          const a = BRINK[i - 1], b = BRINK[i];
          d0 = a[1] + ((b[1] - a[1]) * Math.max(px - a[0], 0)) / (b[0] - a[0]);
          break;
        }
      }
      const past = Math.hypot(x - CAM.x, z - CAM.z) - d0 - 1.0;
      if (fall && past > 0) h -= Math.max(h - (allowed - 1.0 * past * smoothstep(0, 3, past)), 0) * gate;
    }
  }
  // The walk arrives on a rock shelf. Keep the seat and the tree's
  // footing intact. Cut a gully between the two projecting shoulders.
  if (fall && summit && x > -3 && z < 4) {
    const rim = summitRim(x);
    const d = Math.max(0, rim - z);
    const cliff = smoothstep(0.45, 2.32, x);
    h -= smoothstep(-2.9, 0.7, x) * d * (0.16 + cliff * (0.28 + 2.55 * smoothstep(0, 1.85, d)));
  }
  return h;
}

export function summitRim(x) {
  return 1.33 - 0.58 * Math.exp(-((x - 4) ** 2) / 1.1)
    - 0.81 * Math.max(0, 2.7 - x) ** 2 + 0.12 * Math.sin(4.2 * x) + 0.045 * Math.sin(13 * x);
}

// The film walks up to the brink, so for it the far side falls away (fallAway(true),
// before anything is built). What grows where is always settled on the hill as it
// was painted, so both have the same flowers in the same places.
let falling = false, summit = false;
export function fallAway(on, film = on) { falling = on; summit = film; }
export const heightAt = (x, z) => shape(x, z, falling);
const paintedHeight = (x, z) => shape(x, z, false);

// Soft shadow cast by the terrain itself along the (very low) sun ray.
export function terrainLight(px, py, pz, sunDir) {
  let pen = 0;
  for (let i = 1; i <= 48; i++) {
    const s = i * 0.8;
    const y = py + sunDir.y * s;
    const d = heightAt(px + sunDir.x * s, pz + sunDir.z * s) - y;
    if (d > 0) pen = Math.max(pen, d);
  }
  return 1 - smoothstep(0.02, 0.5, pen);
}

// `under(x, z)` (0..1), when given, is where the fine grass grows (the film): there the
// soil between the tufts is not left bare but has its own low cover of moss and litter.
export function buildTerrain({ sunDir, canopyLight, under = null }) {
  const X0 = -62, X1 = 36, Z0 = -46, Z1 = 15;
  const NX = 245, NZ = 152;
  const g = new THREE.PlaneGeometry(X1 - X0, Z1 - Z0, NX, NZ);
  g.rotateX(-Math.PI / 2);
  g.translate((X0 + X1) / 2, 0, (Z0 + Z1) / 2);
  const pos = g.attributes.position.array;
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3), light = new Float32Array(n), sway = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], z = pos[i * 3 + 2];
    const y = heightAt(x, z);
    pos[i * 3 + 1] = y;
    // fallen-petal carpet over dark soil
    const dTree = Math.hypot(x - TREE_XZ.x, z - TREE_XZ.z);
    const carpet = smoothstep(0.42, 0.75, fbm2(x * 0.35 + 3, z * 0.35 + 8)) * (0.45 + 0.55 * smoothstep(24, 4, dTree));
    col[i * 3] = 0.022 + 0.2 * carpet;
    col[i * 3 + 1] = 0.014 + 0.012 * carpet;
    col[i * 3 + 2] = 0.022 + 0.04 * carpet;
    if (under) {
      const u = under(x, z) * (1 - bareGround(x, z)), moss = fbm2(x * 0.9 + 31, z * 0.9 + 7);
      col[i * 3] += u * (0.016 + 0.030 * moss);
      col[i * 3 + 1] += u * (0.012 + 0.014 * moss);
      col[i * 3 + 2] += u * (0.022 + 0.022 * (1 - moss));
    }
    light[i] = y < -2 ? 0 : terrainLight(x, y + 0.15, z, sunDir) * canopyLight(x, y + 0.15, z, 0.6, 110);
  }
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aLight', new THREE.BufferAttribute(light, 1));
  g.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
  g.computeVertexNormals();

  // bilinear lookup of the baked ground light, for anything scattered on the hill
  const vx = NX + 1;
  function lightAt(x, z) {
    const fx = Math.min(NX - 1e-4, Math.max(0, ((x - X0) / (X1 - X0)) * NX));
    const fz = Math.min(NZ - 1e-4, Math.max(0, ((z - Z0) / (Z1 - Z0)) * NZ));
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const a = light[iz * vx + ix], b = light[iz * vx + ix + 1];
    const c = light[(iz + 1) * vx + ix], d = light[(iz + 1) * vx + ix + 1];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  }
  return { geometry: g, lightAt };
}

// The bare ground in the left foreground of the painting: dark soil and stone
// where little grows. 1 at its heart, 0 outside.
export function bareGround(x, z) {
  const d = ((x + 4.6) / 2.7) ** 2 + ((z - 1.6) / 3.4) ** 2;
  return Math.exp(-d * 0.9) * smoothstep(0.25, 0.55, fbm2(x * 0.3 + 17, z * 0.3 + 3) + 0.25 * Math.exp(-d));
}

// Weathered stones: on the bare ground, along the spur, and about the roots.
export function buildRocks({ lightAt, girl, seed = 51 }) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();
  const rocks = [];
  const place = (x, z, r) => { if (paintedHeight(x, z) > 0.3 && Math.hypot(x - girl.x, z - girl.z) > 3.2) rocks.push({ x, z, r }); };
  for (let i = 0; i < 900 && rocks.length < 15; i++) {
    const x = rr(-9, 0), z = rr(-3.5, 6.5);
    if (rand() < bareGround(x, z)) place(x, z, rr(0.14, 0.42) * (rand() < 0.2 ? 1.6 : 1));
  }
  for (let i = 0; i < 8; i++) { const t = rand(); place(-3.6 + 7.2 * t + rr(-0.9, 0.9), -7.2 + 8.6 * t + rr(-1.1, 1.1), rr(0.16, 0.5)); }
  for (let i = 0; i < 5; i++) { const a = rr(0, Math.PI * 2), d = rr(2.6, 4.4); place(TREE_XZ.x + Math.cos(a) * d, TREE_XZ.z + Math.sin(a) * d * 0.8, rr(0.3, 0.85)); }
  const parts = rocks.map((k, ri) => {
    let g = new THREE.IcosahedronGeometry(1, 3);
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    g = mergeVertices(g, 1e-4);
    const p = g.attributes.position;
    const squash = rr(0.3, 0.58), sx = rr(0.8, 1.35), sz = rr(0.8, 1.35), yaw = rr(0, Math.PI * 2);
    const cy = Math.cos(yaw), sy = Math.sin(yaw), o = ri * 7.3;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      // broad facets and a rough skin
      const n = fbm2(x * 1.3 + y * 0.9 + o, z * 1.3 - y * 0.7 + o) - 0.5, n2 = fbm2(x * 4 + o, (y + z) * 4 - o) - 0.5;
      const s = (1 + 0.85 * n + 0.16 * n2) * k.r;
      x *= s * sx; y *= s * squash; z *= s * sz;
      const wx = k.x + x * cy - z * sy, wz = k.z + x * sy + z * cy;
      p.setXYZ(i, wx, heightAt(k.x, k.z) + y + k.r * squash * 0.25, wz);
    }
    g.computeVertexNormals();
    const count = p.count, col = new Float32Array(count * 3), light = new Float32Array(count);
    const li = lightAt(k.x, k.z), tone = rr(0.8, 1.2);
    for (let i = 0; i < count; i++) {
      col[i * 3] = 0.05 * tone; col[i * 3 + 1] = 0.044 * tone; col[i * 3 + 2] = 0.062 * tone;
      light[i] = li;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aLight', new THREE.BufferAttribute(light, 1));
    g.setAttribute('aSway', new THREE.BufferAttribute(new Float32Array(count), 1));
    return g;
  });
  return mergeGeometries(parts, false);
}

// Tufts of grass: mostly silhouette, the tips catching the last light.
// `thin(x, z)` (0..1), when given, is how much of it to leave out there: where the fine
// grass below takes over.
export function buildGrass({ lightAt, camera, girl, count = 170000, seed = 33, thin = null }) {
  const rand = mulberry32(seed), rand2 = mulberry32(seed + 1000);
  const rr = (a, b) => a + (b - a) * rand();
  const base = new Float32Array(count * 3), rnd = new Float32Array(count * 4);
  let n = 0;
  for (let i = 0; i < count * 3 && n < count; i++) {
    // denser toward the viewer, where individual blades can be seen
    const near = rand() < 0.55;
    const x = near ? rr(-22, 20) : rr(-46, 24), z = near ? rr(-6, 13.5) : rr(-26, 13.5);
    if (paintedHeight(x, z) < 0.1) continue;
    const y = heightAt(x, z);
    if (Math.hypot(x - TREE_XZ.x, z - TREE_XZ.z) < 2.6) continue;
    if (Math.hypot(x - camera.x, z - camera.z) < 1.6) continue;
    // a mown hollow around the figure, and a clear line of sight to her
    const dg = Math.hypot(x - girl.x, z - girl.z);
    const ax = camera.x - girl.x, az = camera.z - girl.z, al = Math.hypot(ax, az);
    const along = ((x - girl.x) * ax + (z - girl.z) * az) / al;
    const off = Math.abs((x - girl.x) * az - (z - girl.z) * ax) / al;
    const calm = Math.min(smoothstep(0.55, 1.5, dg), along > 0 && along < 4 ? smoothstep(0.35, 1.0, off) : 1);
    if (calm < 0.05) continue;
    // little grows on the bare ground, and what does is short
    const bare = bareGround(x, z);
    if (rand() < bare * 0.75) continue;
    const out = thin ? rand2() < thin(x, z) : false;
    base[n * 3] = x; base[n * 3 + 1] = y - 0.02; base[n * 3 + 2] = z;
    rnd[n * 4] = rr(0.14, 0.42) * (0.6 + 0.8 * fbm2(x * 0.3 + 70, z * 0.3 + 5)) * (0.3 + 0.7 * calm) * (1 - 0.55 * bare)
      // she sits among flowers, not in long grass
      * (0.5 + 0.5 * smoothstep(1.5, 5.5, dg));
    rnd[n * 4 + 1] = rand();
    rnd[n * 4 + 2] = rand();
    rnd[n * 4 + 3] = lightAt(x, z);
    if (!out) n++;
  }
  const g = new THREE.InstancedBufferGeometry();
  // one tapered blade: x = side, y = 0..1 along the blade
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -0.55, 0.5, 0, 0.55, 0.5, 0, 0, 1, 0]), 3));
  g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  g.setAttribute('aBase', new THREE.InstancedBufferAttribute(base.subarray(0, n * 3), 3));
  g.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd.subarray(0, n * 4), 4));
  g.instanceCount = n;
  return g;
}

// How much of the grass is the fine kind: all of it within `full` metres of a path
// (a list of [x, z]), none beyond `none`.
export function nearPath(path, full = 6, none = 15) {
  return (x, z) => {
    let d = 1e9;
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, az] = path[i], [bx, bz] = path[i + 1];
      const ux = bx - ax, uz = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz + 1e-9)));
      d = Math.min(d, Math.hypot(x - ax - ux * t, z - az - uz * t));
    }
    return 1 - smoothstep(full, none, d);
  };
}

// Grass for close up: where someone walks through it (the film), it is drawn blade by
// blade. It grows in tufts of several kinds: fans of blades arching out all round;
// stiff upright clumps; long blades laid over all one way; a few thin wisps. Under
// and between them are short leaves, with single longer blades threading through
// the gaps close to the path.
// Seed stalks stand out of it here and there, a few together, nodding at the top.
// `density(x, z)` (0..1) says where.
export function buildFineGrass({ lightAt, girl, density, bounds, blades = 560000, seed = 77 }) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();
  const base = new Float32Array(blades * 3), rnd = new Float32Array(blades * 4), tuft = new Float32Array(blades * 4), shape = new Float32Array(blades * 2);
  let n = 0;
  // h: length  yaw: which way its face is turned  (ax, az): which way it arches over, and how far
  // tint: colour  kind: 0 blade, 0.5 dry blade, 1 seed stalk  wide: how broad  knee: how far up it bends (0.55 an even arch, more: straight and then over)
  const put = (x, y, z, h, yaw, light, ax, az, tint, kind, wide = 1, knee = 0.55) => {
    if (n >= blades) return;
    base[n * 3] = x; base[n * 3 + 1] = y; base[n * 3 + 2] = z;
    rnd[n * 4] = h; rnd[n * 4 + 1] = yaw; rnd[n * 4 + 2] = rand(); rnd[n * 4 + 3] = light;
    tuft[n * 4] = ax; tuft[n * 4 + 1] = az; tuft[n * 4 + 2] = tint; tuft[n * 4 + 3] = kind;
    shape[n * 2] = wide; shape[n * 2 + 1] = knee;
    n++;
  };
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  // what grows at a spot, if anything: its height there, the light, the patch colour
  const spot = (x, z) => {
    if (rand() > density(x, z)) return null;
    if (paintedHeight(x, z) < 0.1) return null;
    if (Math.hypot(x - TREE_XZ.x, z - TREE_XZ.z) < 2.6) return null;
    const dg = Math.hypot(x - girl.x, z - girl.z);
    const calm = smoothstep(0.55, 1.5, dg);
    if (calm < 0.05) return null;
    const bare = bareGround(x, z);
    if (rand() < bare * 0.75) return null;
    return {
      y: heightAt(x, z) - 0.02, light: lightAt(x, z), dg, bare,
      // as tall as the coarse grass it stands in for, so the field keeps its outline
      H: (0.6 + 0.8 * fbm2(x * 0.3 + 70, z * 0.3 + 5)) * (0.3 + 0.7 * calm) * (1 - 0.55 * bare) * (0.5 + 0.5 * smoothstep(1.5, 5.5, dg)),
      // tufts differ a little in colour, in patches
      tint: clamp01(fbm2(x * 0.55 + 11, z * 0.55 + 40) * 1.5 - 0.25),
    };
  };
  const tufts = Math.round(blades * 0.55), cover = Math.round(blades * 0.79), close = blades - 2500;
  for (let i = 0; i < blades * 3 && n < tufts; i++) {
    const x = rr(bounds[0], bounds[1]), z = rr(bounds[2], bounds[3]);
    const s = spot(x, z);
    if (!s) continue;
    const { y, light } = s, H = s.H * rr(0.16, 0.42), tint = clamp01(s.tint + rr(-0.12, 0.12));
    const dry = () => (rand() < 0.05 ? 0.5 : 0), tintOf = () => clamp01(tint + rr(-0.1, 0.1));
    // which kind grows here runs in patches too, so the field is not the same all over
    const kind = clamp01(fbm2(x * 0.4 + 90, z * 0.4 + 23) * 1.6 - 0.3) * 0.6 + rand() * 0.4;
    if (kind < 0.34) {
      // a fan: the ones in the middle stand tallest and straightest
      const k = 4 + Math.floor(rand() * 5), yaw0 = rr(0, 6.2832);
      for (let j = 0; j < k; j++) {
        const a = yaw0 + (j / k) * 6.2832 + rr(-0.5, 0.5), r = rr(0, 0.04);
        const droop = rr(0.10, 0.34) + 0.30 * (r / 0.04) * rand();
        put(x + Math.cos(a) * r, y, z + Math.sin(a) * r, H * rr(0.6, 1.0) * (1.2 - 0.35 * (r / 0.04)), a + rr(-0.6, 0.6), light,
          Math.cos(a) * droop, Math.sin(a) * droop, tintOf(), dry(), rr(0.85, 1.2), rr(0.45, 0.65));
      }
    } else if (kind < 0.54) {
      // an upright clump: many narrow blades close together, leaning a little all one way
      const k = 4 + Math.floor(rand() * 5), lean = rr(0, 6.2832), lx = Math.cos(lean) * rr(0.02, 0.12), lz = Math.sin(lean) * rr(0.02, 0.12);
      for (let j = 0; j < k; j++) {
        const a = rr(0, 6.2832), r = rr(0, 0.065), d = rr(0.04, 0.34);
        put(x + Math.cos(a) * r, y, z + Math.sin(a) * r, H * rr(0.75, 1.3), rr(0, 6.2832), light,
          lx + Math.cos(a) * d, lz + Math.sin(a) * d, tintOf(), dry(), rr(0.55, 0.8), rr(0.7, 0.9));
      }
    } else if (kind < 0.86) {
      // laid over: a few long broad blades that go up a little way and then right over, all to one side
      const k = 3 + Math.floor(rand() * 4), lean = rr(0, 6.2832);
      for (let j = 0; j < k; j++) {
        const a = lean + rr(-0.7, 0.7), r = rr(0, 0.03), d = rr(0.5, 0.86);
        put(x + Math.cos(a) * r, y, z + Math.sin(a) * r, H * rr(1.0, 1.55), a + 1.57 + rr(-0.5, 0.5), light,
          Math.cos(a) * d, Math.sin(a) * d, tintOf(), dry(), rr(1.15, 1.6), rr(0.3, 0.5));
      }
    } else {
      // a wisp: two or three thin tall blades
      const k = 2 + Math.floor(rand() * 2);
      for (let j = 0; j < k; j++) {
        const a = rr(0, 6.2832), d = rr(0.08, 0.4);
        put(x + rr(-0.015, 0.015), y, z + rr(-0.015, 0.015), H * rr(1.1, 1.6), rr(0, 6.2832), light,
          Math.cos(a) * d, Math.sin(a) * d, tintOf(), rand() < 0.3 ? 0.5 : 0, rr(0.4, 0.6), rr(0.75, 0.92));
      }
    }
  }
  // the low cover: rosettes of short leaves lying outward
  for (let i = 0; i < blades * 3 && n < cover; i++) {
    const x = rr(bounds[0], bounds[1]), z = rr(bounds[2], bounds[3]);
    const s = spot(x, z);
    if (!s) continue;
    const k = 3 + Math.floor(rand() * 4), yaw0 = rr(0, 6.2832), tint = clamp01(s.tint * 0.7 + rr(0.0, 0.25));
    for (let j = 0; j < k; j++) {
      const a = yaw0 + (j / k) * 6.2832 + rr(-0.5, 0.5), d = rr(0.45, 0.9);
      put(x + Math.cos(a) * 0.01, s.y, z + Math.sin(a) * 0.01, rr(0.05, 0.12) * (0.6 + 0.6 * s.H), a + 1.57 + rr(-0.6, 0.6), s.light,
        Math.cos(a) * d, Math.sin(a) * d, tint, rand() < 0.12 ? 0.5 : 0, rr(1.3, 2.0), rr(0.35, 0.55));
    }
  }
  // Singles scattered between the fans where we can look right down
  // into them. Some lie across their neighbours, some curl back up.
  for (let i = 0; i < blades * 2 && n < close; i++) {
    const x = rr(girl.x - 6.4, girl.x + 2.7), z = rr(girl.z - 3.5, girl.z + 8);
    const s = spot(x, z);
    if (!s || rand() > 1 - smoothstep(2.6, 4.9, Math.abs(x - 1.5))) continue;
    const lean = 5.1 * fbm2(x * 1.1 + 7, z * 1.1) - 2.2;
    const a = lean + rr(-2.4, 2.4), d = rr(0.16, 0.77);
    const h = s.H * rr(0.11, 0.32) * (1.1 - 0.4 * s.bare);
    put(x, s.y, z, h, a + 1.57 + rr(-1, 1), s.light,
      Math.cos(a) * d, Math.sin(a) * d, s.tint, 0, rr(0.68, 1.48), rr(0.42, 0.87));
  }
  // seed stalks, in stands: thin, straight most of the way, nodding over at the ear; some forked
  for (let i = 0; i < blades && n < blades - 4; i++) {
    const x = rr(bounds[0], bounds[1]), z = rr(bounds[2], bounds[3]);
    if (rand() > 0.012 + 0.5 * smoothstep(0.6, 0.78, fbm2(x * 0.22 + 55, z * 0.22 + 61))) continue;
    const s = spot(x, z);
    if (!s || s.dg < 2.2 || s.bare > 0.3 || s.H < 0.5) continue;
    const a = rr(0, 6.2832), d = rr(0.22, 0.5), H = Math.min(s.H * rr(0.5, 0.78), 0.72);
    put(x, s.y, z, H, a, s.light, Math.cos(a) * d, Math.sin(a) * d, s.tint, 1, 1, rr(0.86, 0.95));
    if (rand() < 0.35) {
      const b = a + rr(1.2, 2.6), e = rr(0.2, 0.45);
      put(x, s.y, z, H * rr(0.7, 0.9), b, s.light, Math.cos(b) * e, Math.sin(b) * e, s.tint, 1, 1, rr(0.86, 0.95));
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  // one blade: x = side (-1, 1), y = 0..1 along it, in six lengths and a point
  const levels = [0, 0.14, 0.3, 0.48, 0.66, 0.84], pos = [], idx = [];
  for (const t of levels) pos.push(-1, t, 0, 1, t, 0);
  pos.push(0, 1, 0);
  for (let l = 0; l < levels.length - 1; l++) idx.push(l * 2, l * 2 + 1, l * 2 + 2, l * 2 + 2, l * 2 + 1, l * 2 + 3);
  idx.push(levels.length * 2 - 2, levels.length * 2 - 1, levels.length * 2);
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.setAttribute('aBase', new THREE.InstancedBufferAttribute(base.subarray(0, n * 3), 3));
  g.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd.subarray(0, n * 4), 4));
  g.setAttribute('aTuft', new THREE.InstancedBufferAttribute(tuft.subarray(0, n * 4), 4));
  g.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape.subarray(0, n * 2), 2));
  g.instanceCount = n;
  return g;
}

// One flower as a small mesh, for the shrubs close enough to be seen as such:
// five notched petals around a raised eye. Unit radius, +y up the flower's axis.
// aPetal.x runs 0..1 from the claw of a petal to its rim (-1 marks the eye),
// aPetal.y is how far a point sits from the petal's midrib.
function flowerGeometry() {
  const pos = [], petal = [], idx = [];
  const add = (x, y, z, v, u) => { pos.push(x, y, z); petal.push(v, u); return pos.length / 3 - 1; };
  for (let k = 0; k < 5; k++) {
    const th = (k / 5) * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th);
    // r: out along the petal, t: across it; the petal cups up and its edges curl
    const at = (r, t, v, u) => add(c * r - sn * t, 0.34 * r * r + 0.9 * t * t, sn * r + c * t, v, u);
    const C = at(0.12, 0, 0.12, 0);
    const L1 = at(0.52, -0.3, 0.5, 1), M1 = at(0.55, 0, 0.5, 0), R1 = at(0.52, 0.3, 0.5, 1);
    const L2 = at(0.84, -0.36, 0.85, 1), M2 = at(0.88, 0, 0.85, 0), R2 = at(0.84, 0.36, 0.85, 1);
    const L3 = at(1.0, -0.17, 1, 0.5), N = at(0.9, 0, 0.95, 0), R3 = at(1.0, 0.17, 1, 0.5);
    idx.push(C, M1, L1, C, R1, M1, L1, M2, L2, L1, M1, M2, M1, R2, M2, M1, R1, R2, L2, N, L3, L2, M2, N, M2, R3, N, M2, R2, R3);
  }
  const hub = add(0, 0.11, 0, -1, 0);
  const rim = [];
  for (let k = 0; k < 5; k++) {
    const th = ((k + 0.5) / 5) * Math.PI * 2;
    rim.push(add(Math.cos(th) * 0.15, 0.05, Math.sin(th) * 0.15, -1, 1));
  }
  for (let k = 0; k < 5; k++) idx.push(hub, rim[(k + 1) % 5], rim[k]);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aPetal', new THREE.BufferAttribute(new Float32Array(petal), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Flowering shrubs that carpet the hill. Each is a clump of stems that rise from
// the grass, lean outward and carry their flowers toward the tips. Within `near`
// metres of the camera a shrub is built for real: stems, leaves and a small mesh
// per flower. Farther off, where a flower is a few pixels, it is blossom points.
export function buildFlowers({ sunDir, canopyLight, camera, girl, seed = 21, near = 7 }) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();
  const bushes = [];
  for (let i = 0; i < 26000 && bushes.length < 1700; i++) {
    const x = rr(-44, 24), z = rr(-26, 13.5);
    if (paintedHeight(x, z) < 0.1) continue;
    const y = heightAt(x, z);
    const dTree = Math.hypot(x - TREE_XZ.x, z - TREE_XZ.z);
    if (dTree < 3.6) continue;
    if (Math.hypot(x - camera.x, z - camera.z) < 2.6) continue;
    if (Math.hypot(x - girl.x, z - girl.z) < 0.85) continue;
    const patch = fbm2(x * 0.16 + 40, z * 0.16 + 13);
    const r = rr(0.22, 0.55) * (0.75 + 0.5 * patch);
    {
      // keep the line of sight to the figure clear, by more for a bigger shrub
      const ax = camera.x - girl.x, az = camera.z - girl.z, al = Math.hypot(ax, az);
      const t = ((x - girl.x) * ax + (z - girl.z) * az) / al;
      const off = Math.abs((x - girl.x) * az - (z - girl.z) * ax) / al;
      if (t > -0.3 && t < 5 && off < 0.45 + 1.1 * r) continue;
    }
    let p = smoothstep(0.42, 0.66, patch) * 0.8 + 0.04;
    p *= 0.4 + 0.6 * smoothstep(2.5, 9, dTree); // sparser in the deep shade under the crown
    p += 0.1 * smoothstep(-2, 8, z) * smoothstep(0.4, 0.62, patch); // lush foreground
    p *= 1 - 0.96 * smoothstep(0.05, 0.4, bareGround(x, z));
    if (rand() > p) continue;
    bushes.push({ x, y, z, r, dist: Math.hypot(x - camera.x, z - camera.z) });
  }

  const per = 230;
  const counts = bushes.map((b) => Math.round(per * (b.r / 0.4) ** 2 * rr(0.6, 1.3)));
  const sets = [0, 1].map((k) => {
    const total = bushes.reduce((a, b, i) => a + ((b.dist < near) === (k === 1) ? counts[i] : 0), 0);
    return {
      n: 0,
      pos: new Float32Array(total * 3), nor: new Float32Array(total * 3), rnd: new Float32Array(total * 4),
      light: new Float32Array(total), flex: new Float32Array(total),
    };
  });
  // stems and leaves, as one mesh for the lit material
  const sPos = [], sNor = [], sCol = [], sLight = [], sSway = [], sIdx = [];
  const vert = (p, n, col, light, sway) => {
    sPos.push(p.x, p.y, p.z); sNor.push(n.x, n.y, n.z); sCol.push(col[0], col[1], col[2]);
    sLight.push(light); sSway.push(sway);
    return sPos.length / 3 - 1;
  };
  const STEM = [0.045, 0.024, 0.028], LEAF = [0.05, 0.04, 0.026];
  const u = new THREE.Vector3(), q = new THREE.Vector3(), out = new THREE.Vector3();
  const side = new THREE.Vector3(), nrm = new THREE.Vector3(), tan = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  bushes.forEach((b, bi) => {
    const set = sets[b.dist < near ? 1 : 0];
    const sun = terrainLight(b.x, b.y + b.r, b.z, sunDir) * canopyLight(b.x, b.y + b.r, b.z, 0.6, 110);
    // even shaded shrubs keep a red glow of their own, like in the painting
    const base = 0.3 + 0.38 * sun + rr(-0.07, 0.07);
    if (b.dist >= near + 2.5) {
      // too far to tell a stem from a stalk: a rounded mass of flowers reads better
      for (let i = 0; i < counts[bi]; i++) {
        const zc = rand(), a = rr(0, Math.PI * 2), sq = Math.sqrt(1 - zc * zc);
        u.set(Math.cos(a) * sq, zc, Math.sin(a) * sq);
        const rho = b.r * Math.pow(rand(), 0.4);
        const o = set.n++;
        set.pos[o * 3] = b.x + u.x * rho * 1.25;
        set.pos[o * 3 + 1] = b.y + u.y * rho * 0.8 + 0.03;
        set.pos[o * 3 + 2] = b.z + u.z * rho * 1.25;
        set.nor[o * 3] = u.x; set.nor[o * 3 + 1] = u.y; set.nor[o * 3 + 2] = u.z;
        set.rnd[o * 4] = 0.03 + 0.05 * rand() ** 1.8;
        set.rnd[o * 4 + 1] = rand();
        set.rnd[o * 4 + 2] = rand();
        set.rnd[o * 4 + 3] = rand() < 0.08 ? rr(0.5, 1) : 0;
        set.light[o] = base * (0.72 + 0.28 * u.y);
        set.flex[o] = 0.015 + 0.09 * u.y * rho; // shrub tops nod, the base stays put
      }
      return;
    }
    const stems = Math.max(5, Math.round(counts[bi] / 9));
    let left = counts[bi];
    for (let si = 0; si < stems && left > 0; si++) {
      const a = rr(0, Math.PI * 2), rad = b.r * Math.sqrt(rand()) * 0.6;
      const bx = b.x + Math.cos(a) * rad, bz = b.z + Math.sin(a) * rad, by = heightAt(bx, bz) - 0.02;
      // stems on the outside of the clump lean out of it
      const lean = rr(0.12, 0.5) + 0.55 * (rad / b.r);
      const oa = a + rr(-0.7, 0.7);
      out.set(Math.cos(oa), 0, Math.sin(oa));
      const len = (0.14 + b.r * rr(0.55, 1.0)) * (1 - 0.2 * lean);
      const at = (s, v) => v.set(
        bx + out.x * len * lean * s * (0.3 + 0.7 * s),
        by + len * s * (1 - 0.28 * lean * s),
        bz + out.z * len * lean * s * (0.3 + 0.7 * s),
      );
      const flexAt = (s) => 0.012 + 0.11 * len * s * s;
      const mine = si === stems - 1 ? left : Math.min(left, Math.round((counts[bi] / stems) * rr(0.5, 1.5)));
      left -= mine;
      for (let i = 0; i < mine; i++) {
        // flowers crowd toward the tip, each on its own short stalk
        const s = 1 - 0.62 * rand() ** 1.5;
        at(s, q);
        const zc = rr(-0.35, 1), az = rr(0, Math.PI * 2), sq = Math.sqrt(1 - zc * zc);
        u.set(Math.cos(az) * sq, zc, Math.sin(az) * sq);
        const stalk = rr(0.015, 0.065) * (0.6 + 0.9 * b.r);
        const o = set.n++;
        set.pos[o * 3] = q.x + u.x * stalk;
        set.pos[o * 3 + 1] = q.y + u.y * stalk * 0.8 + 0.01;
        set.pos[o * 3 + 2] = q.z + u.z * stalk;
        u.x += out.x * lean * 0.6; u.y += 0.55; u.z += out.z * lean * 0.6;
        u.normalize();
        set.nor[o * 3] = u.x; set.nor[o * 3 + 1] = u.y; set.nor[o * 3 + 2] = u.z;
        set.rnd[o * 4] = 0.03 + 0.05 * rand() ** 1.8;
        set.rnd[o * 4 + 1] = rand();
        set.rnd[o * 4 + 2] = rand();
        set.rnd[o * 4 + 3] = rand() < 0.08 ? rr(0.5, 1) : 0;
        // the heart of the clump is in its own shade
        set.light[o] = base * (0.58 + 0.42 * s) * (0.88 + 0.12 * u.y);
        set.flex[o] = flexAt(s);
      }
      // the stem: a thin three-sided tube
      const RINGS = 5;
      let prev = -1;
      for (let k = 0; k < RINGS; k++) {
        const s = k / (RINGS - 1);
        at(s, q);
        at(Math.min(s + 0.05, 1.05), tan).sub(q).normalize();
        side.crossVectors(tan, UP);
        if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
        side.normalize();
        const w = 0.006 * (1 - 0.6 * s);
        const first = sPos.length / 3;
        for (let j = 0; j < 3; j++) {
          const ang = (j / 3) * Math.PI * 2;
          nrm.copy(side).applyAxisAngle(tan, ang);
          vert(u.copy(q).addScaledVector(nrm, w), nrm, STEM, sun * (0.35 + 0.65 * s), flexAt(s));
        }
        if (prev >= 0) for (let j = 0; j < 3; j++) {
          const j1 = (j + 1) % 3;
          sIdx.push(prev + j, first + j, prev + j1, prev + j1, first + j, first + j1);
        }
        prev = first;
      }
      // a few leaves low on the stem give the clump a dark body under its flowers
      for (let k = 0; k < 3; k++) {
        const s = rr(0.12, 0.72);
        at(s, q);
        const la = rr(0, Math.PI * 2);
        tan.set(Math.cos(la), rr(0.1, 0.7), Math.sin(la)).normalize();
        side.crossVectors(tan, UP).normalize();
        nrm.crossVectors(side, tan).normalize();
        const ll = rr(0.035, 0.075) * (0.7 + 0.8 * b.r), lw = ll * rr(0.2, 0.3);
        const li = sun * (0.35 + 0.65 * s), sw = flexAt(s);
        const v0 = vert(q, nrm, LEAF, li, sw);
        const v1 = vert(u.copy(q).addScaledVector(tan, ll * 0.45).addScaledVector(side, lw), nrm, LEAF, li, sw);
        const v2 = vert(u.copy(q).addScaledVector(tan, ll * 0.45).addScaledVector(side, -lw), nrm, LEAF, li, sw);
        const v3 = vert(u.copy(q).addScaledVector(tan, ll).addScaledVector(nrm, -ll * 0.18), nrm, LEAF, li, sw * 1.15);
        sIdx.push(v0, v1, v2, v1, v3, v2);
      }
    }
  });

  const [far, close] = sets;
  const points = new THREE.BufferGeometry();
  points.setAttribute('position', new THREE.BufferAttribute(far.pos.subarray(0, far.n * 3), 3));
  points.setAttribute('aNormal', new THREE.BufferAttribute(far.nor.subarray(0, far.n * 3), 3));
  points.setAttribute('aRand', new THREE.BufferAttribute(far.rnd.subarray(0, far.n * 4), 4));
  points.setAttribute('aLight', new THREE.BufferAttribute(far.light.subarray(0, far.n), 1));
  // the shrubs' own glow is already in aLight; no separate sky term
  points.setAttribute('aShade', new THREE.BufferAttribute(new Float32Array(far.n), 1));
  points.setAttribute('aFlex', new THREE.BufferAttribute(far.flex.subarray(0, far.n), 1));

  const meshes = flowerGeometry();
  meshes.setAttribute('iPos', new THREE.InstancedBufferAttribute(close.pos.subarray(0, close.n * 3), 3));
  meshes.setAttribute('iNormal', new THREE.InstancedBufferAttribute(close.nor.subarray(0, close.n * 3), 3));
  meshes.setAttribute('iRand', new THREE.InstancedBufferAttribute(close.rnd.subarray(0, close.n * 4), 4));
  meshes.setAttribute('iLight', new THREE.InstancedBufferAttribute(close.light.subarray(0, close.n), 1));
  meshes.setAttribute('iFlex', new THREE.InstancedBufferAttribute(close.flex.subarray(0, close.n), 1));
  meshes.instanceCount = close.n;

  const stems = new THREE.BufferGeometry();
  stems.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sPos), 3));
  stems.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(sNor), 3));
  stems.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((sPos.length / 3) * 2), 2));
  stems.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(sCol), 3));
  stems.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(sLight), 1));
  stems.setAttribute('aSway', new THREE.BufferAttribute(new Float32Array(sSway), 1));
  stems.setIndex(sIdx);
  return { points, meshes, stems, counts: { points: far.n, meshes: close.n, stemVerts: sPos.length / 3 } };
}
