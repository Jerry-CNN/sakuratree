import * as THREE from 'three';
import { mulberry32 } from './noise.js';

const tau = Math.PI * 2;
const vec = (x, y, z) => new THREE.Vector3(x, y, z);

// The petals open out along five separate rays. Keep the gaps between
// them in all three meshes, even when a whole flower spans a few pixels.
export function wildflower(fine = false, distant = false) {
  const pos = [], info = [], index = [];
  function add(a, r, y, w, t, u, part, k) {
    pos.push(Math.cos(a) * r - Math.sin(a) * w, y, Math.sin(a) * r + Math.cos(a) * w);
    info.push(t, u, part, k);
    return pos.length / 3 - 1;
  }
  function quad(i, j) {
    index.push(i-j-1, i-j, i, i-j-1, i, i-1);
  }
  for (let k = 0; k < 5; k++) {
    const a = k * tau / 5 + 0.046 * Math.sin(17 * k);
    const rows = fine ? 10 : distant ? 3 : 5, cols = fine ? 10 : distant ? 2 : 4;
    for (let j = 0; j <= rows; j++) {
      const t = Math.sin(Math.PI * 0.5 * j / rows);
      const w = 0.026 + 0.337 * Math.sin(t ** 1.34 * 3.10) ** 0.59;
      for (let b = 0; b <= cols; b++) {
        const u = b / cols * 2 - 1;
        const edge = t ** 4 * (0.018 * Math.sin(u * 9 + 3 * k) + 0.012 * Math.sin(u * 18 + k));
        const shoulder = 0.083 * u * u * t * (1.0 - t**7) + edge * 0.63 + 0.04 * Math.sin(k * 4.1);
        const len = 0.014 + t * (1 - shoulder - 0.031 * Math.exp(-u*u*17) * t**5);
        const curl = 0.077 * u*u + 0.074 * u + 0.045 * Math.sin(u * 4 + k * 2.7 + t * 2) + 0.052 * Math.sin(k * 8);
        const y = 0.16 * t + 0.41 * t*t - 0.267 * t**5 + curl * t * (1 - 0.67 * t**8) + edge * 0.67;
        const i = add(a, len, y, u * w + t*t * 0.047 * Math.sin(5 * k), t, u, 0, k);
        if (j && b) quad(i, cols + 1);
      }
    }
    // Roll the thin lip back on itself so it still catches light edge on.
    if (fine) {
      const first = pos.length / 3 - (rows + 1) * (cols + 1);
      const border = [];
      for (let j = 1; j <= rows; j++) border.push(first + j * (cols + 1));
      for (let b = 1; b <= cols; b++) border.push(first + rows * (cols + 1) + b);
      for (let j = rows - 1; j > 0; j--) border.push(first + j * (cols + 1) + cols);
      for (let j = 0; j < border.length; j++) {
        const i = border[j], n = pos.length / 3;
        pos.push(pos[3*i] * 0.996, pos[3*i+1] - 0.008, pos[3*i+2] * 0.996);
        info.push(info[4*i], info[4*i+1], 0, k);
        if (j) index.push(border[j-1], i, n, border[j-1], n, n-1);
      }
    }
    if (distant) continue;
    // Five ridged sepals sweeping up the outside of the cup.
    for (let j = 0; j <= 5; j++) {
      const t = j / 5, w = 0.014 + 0.147 * Math.sin(t * Math.PI);
      for (let b = -1; b <= 1; b++) {
        const i = add(a + 0.56, 0.066 + 0.46 * t - 0.058 * Math.abs(b) * Math.sin(t * Math.PI),
          -0.255 + 0.39 * t + 0.035 * t * Math.sin(k * 2.4), w * b, t, b, 1, k);
        if (j && b > -1) quad(i, 3);
      }
    }
  }
  const sides = fine ? 5 : 3;
  for (let k = 0; k < (fine ? 15 : distant ? 0 : 9); k++) {
    const a = k * 2.39996, h = 0.51 + 0.245 * Math.sin(k * 3.72) ** 2;
    const r = 0.083 + 0.276 * ((k * 0.38197) % 1);
    const tilt = Math.sin(k * 8.72) * 0.072;
    // Tapered, gently bowed filaments and oval, tipped anthers.
    for (const tip of [false, true]) {
      const rows = tip ? 3 : fine ? 4 : 1;
      for (let j = 0; j <= rows; j++) {
        const t = j / rows, s = tip ? 1 : t;
        // (anthers large enough that the heart of a flower is still gold from across the path)
        const radius = tip ? [0.012, 0.05, 0.046, 0.01][j] : 0.013 - 0.005 * t;
        for (let b = 0; b < sides; b++) {
          const th = b * tau / sides;
          const x = r * (0.24 + 0.76 * s*s) + (tip ? (t - 0.35) * 0.063 : 0);
          const y = h * s + (tip ? (t - 0.2) * 0.1 : 0);
          const i = add(a, x + radius * Math.cos(th), y, s * tilt + radius * Math.sin(th), t, Math.cos(th), tip ? 3 : 2, k);
          const n = b === 0 ? i + sides - 1 : i - 1;
          if (j) index.push(n-sides, i-sides, i, n-sides, i, n);
        }
      }
    }
  }
  if (distant) {
    // From far off the stamens are one gold boss in the heart of the flower.
    const top = add(0, 0, 0.5, 0, 1, 0, 3, 0);
    for (let b = 0; b < 5; b++) add(b * tau / 5 + 0.3, 0.2, 0.27, 0, 0.55, 1, 3, 0);
    for (let b = 0; b < 5; b++) index.push(top, top + 1 + b, top + 1 + (b + 1) % 5);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aPetal', new THREE.Float32BufferAttribute(info, 4));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

// Flex is shared by a node and everything growing from it.
export function foliage() {
  const vertices = [], indices = [], sides = [];
  // All forks, leaves and flower heads on a stem share the same root,
  // height and phase. Keep this random stream independent of planting.
  const toss = mulberry32(379);
  let plant;
  function begin(x, z, h) {
    plant = [x, z, h, toss()];
    return plant;
  }
  function put(p, flex, t, u, type) {
    vertices.push(p.x, p.y, p.z, flex, t, u, type, ...plant);
    sides.push(0, 0, 0, 0);
    return vertices.length / 11 - 1;
  }
  // One point of a strip (the fine parts of a plume): it lies on the strip's own
  // axis, and the vertex shader moves it out to the side u, toward the eye's left
  // or right, by half the width or by a pixel's share of it, whichever is more.
  function fibre(p, axis, half, flex, t, u, type) {
    vertices.push(p.x, p.y, p.z, flex, t, u, type, ...plant);
    sides.push(axis.x, axis.y, axis.z, half);
    return vertices.length / 11 - 1;
  }
  function stem(p, q, f, g, w, type = 0) {
    const axis = q.clone().sub(p).normalize();
    const a = vec(-axis.z, 0, axis.x);
    if (a.lengthSq() < 1e-6) a.set(1, 0, 0);
    a.normalize().multiplyScalar(w);
    const b = axis.clone().cross(a);
    const sides = type === 0 ? 4 : 3;
    const rings = type === 0 && w > 0.0028 ? [[0, 1.18], [0.055, 1.31], [0.12, 1], [1, 0.72]] : [[0, 1], [1, 0.62]];
    for (const [t, radius] of rings) {
      const node = p.clone().lerp(q, t);
      for (let j = 0; j < sides; j++) {
        const u = j * tau / sides;
        const pt = node.clone().addScaledVector(a, Math.cos(u) * radius).addScaledVector(b, Math.sin(u) * radius);
        const i = put(pt, f + t * (g - f), t, Math.cos(u), type);
        const n = j ? i - 1 : i + sides - 1;
        if (t) indices.push(n-sides, i-sides, i, n-sides, i, n);
      }
    }
  }
  function leaf(p, f, a, len, slope) {
    const along = vec(Math.cos(a), slope, Math.sin(a)).multiplyScalar(len);
    const side = vec(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(len);
    const curl = 0.27 + 0.29 * Math.sin(23 * a);
    for (let k = 0; k <= 6; k++) {
      const t = k / 6, q = p.clone().addScaledVector(along, t);
      q.y += len * t * (0.51 - t * (0.32 + curl));
      const width = 0.007 + Math.sin(Math.PI * t) ** 0.86 * (0.206 + 0.049 * Math.sin(a * 17));
      for (let b = -2; b <= 2; b++) {
        const u = b / 2, w = width * u;
        const r = q.clone().addScaledVector(side, w + curl * 0.41 * t*t);
        r.y += len * (Math.abs(w) * (0.22 + curl) + w * (Math.sin(6.3 * a + t * 3) * 0.74 + 0.13 * Math.sin(18 * t)));
        const i = put(r, f + 0.006 * t, t, u, 1);
        if (k && b > -2) indices.push(i-6, i-5, i, i-6, i, i-1);
      }
    }
  }
  // The flowering head of a tall grass, a feather. The culm arcs over and goes on as
  // the rachis. Short branchlets leave it forward, upward and to both sides, droop at
  // their ends, and carry small spikelets, each with a few silky hairs at its foot.
  // The planting's random stream gives 145 numbers to each plume, as it always has:
  // the first two still shape the culm, and the feather has a stream of its own.
  function plume(p, h, a, rand, fine = true) {
    begin(p.x, p.z, h);
    const drawn = [];
    for (let k = 0; k < 145; k++) drawn.push(rand());
    const own = mulberry32(1 + Math.floor(drawn[2] * 4294967295));
    const dx = Math.cos(a), dz = Math.sin(a);
    const sweep = 0.26 + 0.39 * drawn[0], bend = 0.19 + 0.24 * drawn[1];
    const at = (t) => p.clone().add(vec(dx * sweep * t*t, t * (1.29 - bend * t), dz * sweep * t*t).multiplyScalar(h));
    const flex = (t) => h * t * t * 0.17;
    for (let j = 0; j < 10; j++) {
      const t = j / 10, s = (j + 1) / 10;
      stem(at(t), at(s), flex(t), flex(s), 0.0023 * (1.25 - 0.92 * t), 2);
    }
    const lee = vec(dx, 0, dz), wing = vec(-dz, 0, dx);
    const sag = vec(0.42 * dx, -0.78, 0.42 * dz);
    const barbs = fine ? 28 : 14, seeds = fine ? 7 : 4, hairs = fine ? 3 : 1, joints = fine ? 3 : 2;
    for (let j = 0; j < barbs; j++) {
      const s = (j + 0.25 + 0.5 * own()) / barbs, t = 0.6 + 0.4 * s ** 0.9;
      const node = at(t), along = at(Math.min(1, t + 0.02)).sub(at(t - 0.02)).normalize();
      const out = vec(0, 0, 0).crossVectors(wing, along);
      if (out.y < 0) out.negate();
      out.normalize();
      // to one side and the other in turn, more up than down; closer to the rachis toward its tip
      const turn = (j % 2 ? 1 : -1) * (0.45 + 1.0 * own()), open = 0.46 + 0.36 * (1 - s) + 0.22 * (own() - 0.5);
      const dir = along.clone().multiplyScalar(Math.cos(open))
        .addScaledVector(out, Math.sin(open) * Math.cos(turn)).addScaledVector(wing, Math.sin(open) * Math.sin(turn));
      const length = h * 0.082 * (0.27 + 0.73 * Math.sin(Math.PI * s ** 0.6)) * (0.78 + 0.44 * own());
      const droop = 0.3 + 0.3 * own();
      const where = (v) => node.clone().addScaledVector(dir, length * v).addScaledVector(sag, length * droop * v * v);
      const heading = (v) => dir.clone().addScaledVector(sag, 2 * droop * v).normalize();
      const give = (v) => flex(t) + 0.42 * length * v;
      let last = -1;
      for (let k = 0; k <= joints; k++) {
        const v = k / joints, q = where(v), d = heading(v), half = 0.00042 * (1 - 0.5 * v);
        const i = fibre(q, d, half, give(v), v, -1, 5);
        fibre(q, d, half, give(v), v, 1, 5);
        if (last >= 0) indices.push(last, last + 1, i, last + 1, i + 1, i);
        last = i;
      }
      for (let k = 0; k < seeds; k++) {
        const v = Math.min(1, 0.14 + 0.86 * (k + 0.6 * own()) / (seeds - 0.4));
        const foot = where(v), d = heading(v), f = give(v);
        const aside = vec(0, 0, 0).crossVectors(d, out).normalize();
        // it lies close along its branchlet, to one side and the other in turn
        const axis = d.clone().addScaledVector(aside, (k % 2 ? 1 : -1) * (0.12 + 0.3 * own()))
          .addScaledVector(out, 0.3 * (own() - 0.4)).normalize();
        const size = (0.0078 + 0.0044 * own()) * (fine ? 1 : 1.3), half = (0.00112 + 0.0005 * own()) * (fine ? 1 : 1.3);
        const i = fibre(foot, axis, half, f, 0, 0, 3);
        const waist = foot.clone().addScaledVector(axis, 0.4 * size);
        fibre(waist, axis, half, f, 0.4, -1, 3);
        fibre(waist, axis, half, f, 0.4, 1, 3);
        fibre(foot.clone().addScaledVector(axis, size), axis, half, f, 1, 0, 3);
        indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
        for (let n = 0; n < hairs; n++) {
          const stray = axis.clone().addScaledVector(aside, 0.8 * (own() - 0.5)).addScaledVector(out, 0.6 * (own() - 0.35)).normalize();
          const reach = size * (0.7 + 0.5 * own());
          const m = fibre(foot, stray, 0.0001, f, 0, -1, 4);
          fibre(foot, stray, 0.0001, f, 0, 1, 4);
          fibre(foot.clone().addScaledVector(stray, reach), stray, 0.0001, f, 1, 0, 4);
          indices.push(m, m + 1, m + 2);
        }
      }
    }
  }
  function geometry() {
    const g = new THREE.BufferGeometry(), buf = new THREE.InterleavedBuffer(new Float32Array(vertices), 11);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(buf, 3, 0));
    g.setAttribute('aLeaf', new THREE.InterleavedBufferAttribute(buf, 4, 3));
    g.setAttribute('aPlant', new THREE.InterleavedBufferAttribute(buf, 4, 7));
    // The strips of the plumes come last and as a group of their own: they are drawn
    // with their own material (meadowLight.js `strands`). Drawn with one material, as
    // for the sun's shadows, the groups are not looked at and it is one batch.
    const solid = [], strips = [];
    for (let k = 0; k < indices.length; k += 3) {
      (sides[indices[k] * 4 + 3] > 0 ? strips : solid).push(indices[k], indices[k + 1], indices[k + 2]);
    }
    g.setIndex(solid.concat(strips));
    g.addGroup(0, solid.length, 0);
    g.addGroup(solid.length, strips.length, 1);
    g.computeVertexNormals();
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(sides, 4));
    return g;
  }
  return { begin, stem, leaf, plume, geometry };
}
