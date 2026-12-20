import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';

// The cupped hand and its wrist bend share the same transverse axis.
export function palmAcross(fore, frame) {
  const n = new THREE.Vector3(.69, .69, .16);
  if (frame) n.transformDirection(frame);
  return n.cross(fore).normalize();
}

// Her fingers were sculpted interlocked. Separating that mesh leaves half
// fingers and an open edge. Make a single closed hand for the reach, starting
// inside the same cuff. At rest the original interlocked hands are untouched.
// Distances below are millimetres, +z along the forearm, +y out of the palm.
export function openHand({ wrist, elbow }, full) {
  const n = full ? 76 : 50;
  const surface = new MarchingCubes(n, undefined, false, false, 48000);
  const span = new THREE.Vector3(86, 68, 146);
  const origin = new THREE.Vector3(0, 3, 64);
  const step = span.clone().multiplyScalar(2 / n);
  const base = origin.clone().sub(span);
  surface.isolation = 0;
  surface.field.fill(-1000);

  // Smooth union of tapered, elliptical segments. Only sample the box
  // enclosing each section, including a margin for the surface normals.
  function part([x, y, z, r], [x1, y1, z1, r1], blend, flat = 1) {
    const dx = x1 - x, dy = y1 - y, dz = z1 - z;
    const inv = 1 / (dx*dx + dy*dy + dz*dz);
    const pad = Math.max(r, r1) + blend + 8;
    const lo = (a, b, u, s) => Math.max(0, Math.floor((Math.min(a,b) - pad - u) / s));
    const hi = (a, b, u, s) => Math.min(n, Math.ceil((Math.max(a,b) + pad - u) / s));
    const l = lo(x,x1,base.x,step.x), h = hi(x,x1,base.x,step.x);
    const b = lo(y,y1,base.y,step.y), t = hi(y,y1,base.y,step.y);
    const a = lo(z,z1,base.z,step.z), f = hi(z,z1,base.z,step.z);
    for (let k = a; k < f; k++) for (let j = b; j < t; j++) {
      const v = base.y + j * step.y - y, w = base.z + k * step.z - z;
      for (let i = l; i < h; i++) {
        const u = base.x + i * step.x - x;
        const s = Math.max(0, Math.min(1, (u*dx + v*dy + w*dz) * inv));
        const field = r + s*(r1-r) - Math.sqrt((u-dx*s)**2 + ((v-dy*s)/flat)**2 + (w-dz*s)**2);
        const index = (k * n + j) * n + i, prev = surface.field[index];
        const overlap = Math.max(0, blend - Math.abs(prev - field));
        surface.field[index] = Math.max(prev, field) + .25 * overlap * overlap / blend;
      }
    }
  }
  // Carpus, palm and the pad under the thumb.
  part([0,0,-40,25.5], [0,0,18,25], 6, .86);
  part([0,0,23,28], [0,-1,65,40], 10, .48);
  part([-25,0,43,17], [-31,9,62,15], 9, .94);
  const digits = [
    [[-29, 8, 49,14], [-48,18, 71,11], [-56,29, 91,9.5], [-55,38,108,8.1]],
    [[-26, 1, 77,12], [-30,-1,122,10], [-35, 2,151,8.3], [-36, 9,174,7.2]],
    [[ -9, 0, 81,12], [-10,-5,127,10], [-11,-4,161,8.6], [-10, 2,184,7.4]],
    [[ 10, 0, 80,11], [ 12,-4,123, 9], [ 15, 0,151,8.0], [ 16, 8,171,7.0]],
    [[ 27, 2, 73,10], [ 32, 1,107, 8], [ 37, 7,130,7.2], [ 38,15,147,6.2]],
  ];
  for (const digit of digits) for (let j = 1; j < digit.length; j++) {
    part(digit[j - 1], digit[j], j === 1 ? 7 : 2.5, .94);
  }
  surface.update();
  const { position, normal } = surface.geometry.attributes;
  const fore = wrist.clone().sub(elbow).normalize();
  const across = palmAcross(fore);
  const palm = fore.clone().cross(across);
  const basis = new THREE.Matrix4().makeBasis(across, palm, fore);
  const point = new THREE.Vector3(), tip = new THREE.Vector3();
  let last = -Infinity;
  for (let i = 0; i < surface.count; i++) {
    point.fromBufferAttribute(position, i).multiply(span).add(origin);
    const along = point.z;
    point.multiplyScalar(1 / 1400).applyMatrix4(basis).add(wrist);
    if (along > last) { last = along; tip.copy(point); }
    position.setXYZ(i, point.x, point.y, point.z);
    point.fromBufferAttribute(normal, i).divide(span).transformDirection(basis);
    normal.setXYZ(i, point.x, point.y, point.z);
  }
  return { count: surface.count, position, normal, tip };
}
