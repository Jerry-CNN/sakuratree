import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { paint } from './materials.js';
import { mulberry32 } from './noise.js';

// The watcher: a small seated figure seen from behind, long hair moving in
// the wind. Built in local space facing -Z, sitting on y = 0.

const SHIRT = [0.74, 0.68, 0.66];
const SKIRT = [0.5, 0.035, 0.06];
const SKIN = [0.78, 0.5, 0.42];
const HAIR = [0.04, 0.02, 0.024];

function strand(points, radii, sway) {
  const curve = new THREE.CatmullRomCurve3(points);
  const SEG = 12, RAD = 6;
  const g = new THREE.TubeGeometry(curve, SEG, 1, RAD, false);
  // TubeGeometry has a fixed radius; rescale each ring and weight the sway
  const pos = g.attributes.position;
  const n = pos.count;
  const sw = new Float32Array(n);
  const c = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i <= SEG; i++) {
    const t = i / SEG;
    curve.getPointAt(t, c);
    const f = t * (radii.length - 1), k = Math.min(Math.floor(f), radii.length - 2);
    const r = radii[k] + (radii[k + 1] - radii[k]) * (f - k);
    for (let j = 0; j <= RAD; j++) {
      const idx = i * (RAD + 1) + j;
      v.fromBufferAttribute(pos, idx).sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(idx, v.x, v.y, v.z);
      sw[idx] = sway * t * t;
    }
  }
  g.computeVertexNormals();
  paint(g, HAIR, 0);
  g.setAttribute('aSway', new THREE.BufferAttribute(sw, 1));
  return g;
}

export function buildGirl(seed = 5) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();
  const parts = [];
  const V2 = (x, y) => new THREE.Vector2(x, y);
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

  // skirt pooled on the ground, with pleats
  const skirt = new THREE.LatheGeometry(
    [V2(0.001, 0.25), V2(0.13, 0.255), V2(0.22, 0.2), V2(0.31, 0.1), V2(0.37, 0.025), V2(0.39, 0.0)], 40);
  {
    const p = skirt.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const a = Math.atan2(z, x);
      const flare = 1 - y / 0.25;
      const k = 1 + flare * (0.07 * Math.sin(a * 13) + 0.04 * Math.sin(a * 5 + 1));
      p.setXYZ(i, x * k, y, z * k * 1.18 - 0.05);
    }
    skirt.computeVertexNormals();
  }
  parts.push(paint(skirt, SKIRT));

  // torso
  const torso = new THREE.LatheGeometry(
    [V2(0.11, 0.2), V2(0.118, 0.32), V2(0.145, 0.46), V2(0.162, 0.555), V2(0.13, 0.605), V2(0.05, 0.63), V2(0.001, 0.635)], 24);
  torso.scale(1.12, 1, 0.7);
  parts.push(paint(torso, SHIRT));

  // arms resting toward the lap
  for (const s of [-1, 1]) {
    const arm = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([V3(0.175 * s, 0.565, 0), V3(0.225 * s, 0.4, -0.02), V3(0.17 * s, 0.27, -0.15), V3(0.08 * s, 0.25, -0.24)]),
      10, 0.043, 7, false);
    parts.push(paint(arm, SHIRT));
  }

  // neck + head
  const neck = new THREE.CylinderGeometry(0.036, 0.042, 0.1, 10);
  neck.translate(0, 0.66, 0);
  parts.push(paint(neck, SKIN));
  const head = new THREE.SphereGeometry(0.104, 20, 14);
  head.scale(0.95, 1.05, 1);
  head.translate(0, 0.775, -0.012);
  parts.push(paint(head, SKIN));

  // hair: a cap over the skull, then long locks down the back
  const cap = new THREE.SphereGeometry(0.117, 20, 14);
  cap.scale(1.0, 1.04, 1.03);
  cap.translate(0, 0.79, 0.012);
  parts.push(paint(cap, HAIR));

  const LOCKS = 15;
  for (let i = 0; i < LOCKS; i++) {
    const phi = (-1.7 + (3.4 * i) / (LOCKS - 1)) + rr(-0.06, 0.06);
    const sx = Math.sin(phi), cz = Math.cos(phi);
    const back = Math.max(cz, 0);
    const len = 0.3 + 0.2 * back + rr(-0.03, 0.05);
    parts.push(strand(
      [
        V3(sx * 0.085, 0.845, cz * 0.085 + 0.01),
        V3(sx * 0.125, 0.72, cz * 0.115 + 0.02),
        V3(sx * 0.135, 0.56, cz * 0.125 + 0.05 * back),
        V3(sx * 0.135 + rr(-0.015, 0.015), 0.84 - len - 0.12, cz * 0.14 + 0.08 * back),
        V3(sx * 0.12 + rr(-0.02, 0.02), 0.84 - len - 0.28, cz * 0.13 + 0.11 * back + 0.03),
      ],
      [0.05, 0.054, 0.046, 0.034, 0.006],
      0.07,
    ));
  }
  // two wind-caught tufts at the crown
  for (const s of [-1, 1]) {
    parts.push(strand(
      [V3(0.05 * s, 0.875, 0.0), V3(0.085 * s, 0.91, 0.015), V3(0.125 * s, 0.905, 0.04)],
      [0.028, 0.018, 0.004],
      0.012,
    ));
  }

  // every part needs the same attribute set to merge
  const clean = parts.map((g) => {
    const out = g.index ? g : g.toNonIndexed();
    for (const name of Object.keys(out.attributes)) {
      if (!['position', 'normal', 'uv', 'aColor', 'aSway', 'aLight'].includes(name)) out.deleteAttribute(name);
    }
    return out;
  });
  return mergeGeometries(clean, false);
}
