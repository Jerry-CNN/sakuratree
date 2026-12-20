import * as THREE from 'three';
import { SUN } from './meadowSun.js';
import { openHand } from './hand.js';

// Where the skirt turns from her hips onto the ground, the baked relief holds a
// broad dark ring and a few blotches, and from behind they read as stains. Low on
// the skirt keep only what is narrow (the pleat lines) and drop the broad part.
// `passes` sets the width that counts as broad, in steps along the mesh.
function pressSkirt(p, dye, body, count, passes) {
  const ridge = new Float32Array(count), wide = new Float32Array(count);
  const sum = new Float32Array(count), ties = new Uint16Array(count);
  for (let i = 0; i < count; ++i) wide[i] = ridge[i] = dye[4*i+2]/255;
  const tri = new Uint32Array(body.length);
  let end = 0;
  for (let j = 0; j < body.length; j += 3) {
    const a = body[j], b = body[j+1], c = body[j+2];
    if (dye[4*a] !== 2 || dye[4*b] !== 2 || dye[4*c] !== 2) continue;
    tri[end++] = a; tri[end++] = b; tri[end++] = c;
    ties[a] += 2; ties[b] += 2; ties[c] += 2;
  }
  for (let k = 0; k < passes; ++k) {
    sum.fill(0);
    for (let j = 0; j < end; j += 3) {
      const a = tri[j], b = tri[j+1], c = tri[j+2], va = wide[a], vb = wide[b], vc = wide[c];
      sum[a] += vb+vc; sum[b] += va+vc; sum[c] += va+vb;
    }
    for (let i = 0; i < count; ++i) if (ties[i]) wide[i] = .5*wide[i] + .5*sum[i]/ties[i];
  }
  for (let i = 0; i < count; ++i) {
    if (!ties[i]) continue;
    const low = 1 - THREE.MathUtils.smoothstep(p[3*i+1], .1, .2);
    ridge[i] -= low*(wide[i]-.5);
  }
  return ridge;
}

// Across each upper arm the blouse is sculpted with a hard step, as if a stiff
// panel lay over the sleeve, and the low sun picks its edge out as a box. Relax
// the cloth there into a soft fold: its surface, the way it faces and the light
// baked into it, on the outside of the arm only. The gathers at her collar and
// the cuffs stay as they are, and so does the crease where the arm meets her side.
function easeSleeves(p, normals, dye, ridge, body, count, passes) {
  const S = (x, a, b) => THREE.MathUtils.smoothstep(x, a, b);
  const w = new Float32Array(count);
  for (let i = 0; i < count; ++i) {
    if (dye[4*i] !== 0) continue;
    const x = p[3*i], y = p[3*i+1], out = normals[3*i]/32767*Math.sign(x);
    w[i] = S(Math.abs(x), .085, .115) * S(y, .40, .44) * (1 - S(y, .56, .60)) * S(out, -.6, -.1);
  }
  const tri = [];
  const ties = new Uint16Array(count);
  for (let j = 0; j < body.length; j += 3) {
    const a = body[j], b = body[j+1], c = body[j+2];
    if (w[a] + w[b] + w[c] === 0) continue;
    tri.push(a, b, c);
    ties[a] += 2; ties[b] += 2; ties[c] += 2;
  }
  // position (3), baked light, relief: five numbers a vertex
  const at = new Float32Array(count*5), sum = new Float32Array(count*5);
  for (let i = 0; i < count; ++i) {
    at[5*i] = p[3*i]; at[5*i+1] = p[3*i+1]; at[5*i+2] = p[3*i+2];
    at[5*i+3] = dye[4*i+1]/255; at[5*i+4] = ridge[i];
  }
  for (let k = 0; k < passes; ++k) {
    sum.fill(0);
    for (let j = 0; j < tri.length; j += 3) {
      const a = 5*tri[j], b = 5*tri[j+1], c = 5*tri[j+2];
      for (let m = 0; m < 5; ++m) {
        const va = at[a+m], vb = at[b+m], vc = at[c+m];
        sum[a+m] += vb+vc; sum[b+m] += va+vc; sum[c+m] += va+vb;
      }
    }
    for (let i = 0; i < count; ++i) {
      // (the live page draws a lighter list of triangles, which leaves some points out)
      if (w[i] === 0 || !ties[i]) continue;
      const t = .5*w[i];
      for (let m = 0; m < 5; ++m) at[5*i+m] += t*(sum[5*i+m]/ties[i]-at[5*i+m]);
    }
  }
  // the way the relaxed surface faces
  const face = new Float32Array(count*3);
  for (let j = 0; j < tri.length; j += 3) {
    const a = 5*tri[j], b = 5*tri[j+1], c = 5*tri[j+2];
    const ux = at[b]-at[a], uy = at[b+1]-at[a+1], uz = at[b+2]-at[a+2];
    const vx = at[c]-at[a], vy = at[c+1]-at[a+1], vz = at[c+2]-at[a+2];
    const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
    for (const i of [tri[j], tri[j+1], tri[j+2]]) { face[3*i] += nx; face[3*i+1] += ny; face[3*i+2] += nz; }
  }
  const nor = new Float32Array(count*3);
  for (let i = 0; i < count; ++i) {
    let x = normals[3*i]/32767, y = normals[3*i+1]/32767, z = normals[3*i+2]/32767;
    if (w[i] > 0) {
      let fx = face[3*i], fy = face[3*i+1], fz = face[3*i+2];
      const l = Math.hypot(fx, fy, fz) * Math.sign(fx*x+fy*y+fz*z);
      if (l !== 0) {
        x += w[i]*(fx/l-x); y += w[i]*(fy/l-y); z += w[i]*(fz/l-z);
        const d = Math.hypot(x, y, z) || 1;
        x /= d; y /= d; z /= d;
      }
    }
    nor[3*i] = x; nor[3*i+1] = y; nor[3*i+2] = z;
  }
  return { at, nor };
}

// Her arms. The sculpt is one skin with no bones: her upper arms are part of her sides, her
// forearms lie along her lap and her hands are folded in it. To let her lift one, each
// point of her blouse and hands is told how much it belongs to an arm (`a`, by which the
// whole arm turns at the shoulder) and how much to the forearm and hand (by which it bends
// at the elbow). Up her side, from her waist to her armpit, the sleeve leaves the trunk along
// a line (`SIDE`: there the slice through her narrows from the trunk's depth to the sleeve's);
// an arm is cut free along it, and from whatever else it only rests against: her skirt,
// her lap, the other hand. The cut is held shut by its own triangles for as long as both
// arms are at rest. When a sleeve lifts, the underside and the side of the blouse
// have separate panels tucked into that seam.
// Returns per point [side (-1 her right, 1 her left), arm, forearm], the triangles that
// are always drawn and those drawn at rest only, and for each arm its shoulder, elbow and
// the middle of its hand (the sculpt's own measure; x is to her left, z the way she faces).
const smoothstep = THREE.MathUtils.smoothstep;
const SIDE = [.094, .118]; // her right, her left: she does not sit quite square
function rigArms(p, dye, body, count) {
  const arm = new Float32Array(count * 3), a = new Float32Array(count);
  const mean = (test) => {
    const m = new THREE.Vector3(); let n = 0;
    for (let i = 0; i < count; i++) if (test(p[3*i], p[3*i+1], p[3*i+2], i)) { m.x += p[3*i]; m.y += p[3*i+1]; m.z += p[3*i+2]; n++; }
    return m.multiplyScalar(1 / Math.max(n, 1));
  };
  const joints = [-1, 1].map((side) => ({
    shoulder: mean((x, y, z, i) => dye[4*i] === 0 && x * side > .105 && y > .585 && y < .615),
    elbow: mean((x, y, z, i) => dye[4*i] === 0 && x * side > .11 && y > .355 && y < .395),
    hand: mean((x, y, z, i) => dye[4*i+3] > 128 && x * side >= 0 && y < .5),
  }));
  const v = new THREE.Vector3();
  const along = (i, from, dir) => (p[3*i] - from.x) * dir.x + (p[3*i+1] - from.y) * dir.y + (p[3*i+2] - from.z) * dir.z;
  // A thin section of bare skin just beyond her right cuff. Read the wrist
  // from the same rest positions for either triangle budget.
  const right = joints[0], axis = right.hand.clone().sub(right.elbow).normalize();
  right.wrist = mean((x, y, z, i) => {
    if (x >= 0 || y >= .5 || dye[4*i+3] <= 128) return false;
    const s = along(i, right.elbow, axis);
    return s > .195 && s < .209;
  });
  for (let i = 0; i < count; i++) {
    if (dye[4*i] === 2) continue;
    const x = p[3*i], y = p[3*i+1];
    if (y > .66) continue; // her neck
    if (y < .355) { a[i] = 1; continue; } // below the blouse there are only sleeves and hands
    const k = x < 0 ? 0 : 1, j = joints[k];
    // up her side the sleeve leaves the trunk at a line, and is all arm beyond it; from
    // the armpit up that widens into the shoulder, which turns by degrees, and not its cap
    const h = .02 * smoothstep(y, .525, .565);
    if (h > 0) a[i] = smoothstep(Math.abs(x), SIDE[k] - .5 * h, SIDE[k] + 1.5 * h) * smoothstep(along(i, j.shoulder, v.subVectors(j.elbow, j.shoulder).normalize()), -.02, .07);
    else a[i] = Math.abs(x) > SIDE[k] ? 1 : 0;
  }
  // what that line leaves on the wrong side of itself goes back: a fold of sleeve that
  // dips inside it is still sleeve, a crumb of the trunk outside it still trunk
  const kind = (i) => dye[4*i] === 2 ? 0 : a[i] < .5 ? 1 : p[3*i] < 0 ? 2 : 3;
  const parent = new Int32Array(count).map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let t = 0; t < body.length; t += 3) {
    for (let c = 0; c < 3; c++) {
      const i = body[t + c], j = body[t + (c + 1) % 3];
      if (kind(i) === kind(j)) { const ri = find(i), rj = find(j); if (ri !== rj) parent[ri] = rj; }
    }
  }
  const size = new Int32Array(count), most = [0, -1, -1, -1];
  for (let i = 0; i < count; i++) size[find(i)]++;
  for (let i = 0; i < count; i++) { const k = kind(i), r = find(i); if (k && (most[k] < 0 || size[r] > size[most[k]])) most[k] = r; }
  const stray = [];
  for (let i = 0; i < count; i++) { const k = kind(i); if (k && find(i) !== most[k]) stray.push(i); }
  for (const i of stray) {
    const y = p[3*i+1];
    if (a[i] < .5) { if (y < .45) a[i] = 1; } else if (y > .3 && y < .525) a[i] = 0;
  }
  for (let i = 0; i < count; i++) {
    if (a[i] <= 0) continue;
    const j = joints[p[3*i] < 0 ? 0 : 1];
    // (the bend is where the sleeve turns from the upper arm into the forearm)
    const down = v.subVectors(j.elbow, j.shoulder).normalize();
    const fore = new THREE.Vector3().subVectors(j.hand, j.elbow).normalize().add(down).normalize();
    arm[3*i] = p[3*i] < 0 ? -1 : 1; arm[3*i+1] = a[i]; arm[3*i+2] = a[i] * smoothstep(along(i, j.elbow, fore), -.045, .045);
  }
  // The triangles that hold an arm to what it rests against: her side below the armpit,
  // her skirt, her other hand. They are drawn only while both arms are at rest.
  const kept = [], held = [], folded = [];
  for (let t = 0; t < body.length; t += 3) {
    let skirt = false, still = false, right = false, left = false, low = true, palm = false;
    for (let c = 0; c < 3; c++) {
      const i = body[t + c];
      if (dye[4*i] === 2) skirt = true;
      else if (a[i] < .5) still = true;
      else if (p[3*i] < 0) {
        right = true;
        const s = along(i, joints[0].wrist, axis);
        if (s > 0 || (s > -.008 && dye[4*i+3] > 128)) palm = true;
      } else left = true;
      if (p[3*i+1] >= .525) low = false;
    }
    const lifted = right || left;
    const seam = (lifted && skirt) || (right && left) || (lifted && still && low);
    (seam ? held : palm ? folded : kept).push(body[t], body[t+1], body[t+2]);
  }
  return { arm, kept, held, folded, joints };
}

// The seam is a strip with two long rims. Sew each rim back to its own
// piece of cloth, joining the two panels only at the top of the armpit.
// Use the surviving edges of the actual cut for both levels of detail.
function underarms(p, { held, arm }, count) {
  const rims = new Map();
  for (let t = 0; t < held.length; t += 3) {
    for (let c = 0; c < 3; c++) {
      const i = held[t+c], j = held[t+(c+1)%3];
      if (Math.min(p[3*i+1], p[3*j+1]) < .33) continue;
      const key = Math.min(i,j)*count + Math.max(i,j);
      if (!rims.delete(key)) rims.set(key, [i,j]);
    }
  }
  const points = [], triangles = [];
  for (let k = 0; k < 2; ++k) {
    const side = k ? 1 : -1;
    // Two curved ridges. Keep the folds short and transverse, especially
    // at the waist, where one long triangle would stretch across the hem.
    const inner = count + points.length, rows = 9;
    for (const sleeve of [0,1]) {
      for (let j = 0; j < rows; ++j) {
        const u = j/(rows-1), swell = Math.sin(Math.PI*u);
        const fold = (sleeve ? -.013 : .009)*swell - .005*(1-u);
        points.push([side*(SIDE[k]+fold), .359+.155*u, .069-.031*u,
          sleeve ? -side : side, sleeve]);
      }
    }
    const top = count + points.length;
    points.push([side*SIDE[k], .537, .044, side, .38]);
    const patch = (i) => inner + (arm[3*i+1] >= .5 ? rows : 0)
      + Math.round((rows-1)*THREE.MathUtils.clamp((p[3*i+1]-.359)/.155,0,1));
    for (const [i,j] of rims.values()) {
      if (p[3*i]*side < 0) continue;
      const a = patch(i), b = patch(j);
      if ((arm[3*i+1] >= .5) !== (arm[3*j+1] >= .5)) {
        triangles.push(i,j,top, i,top,a, top,j,b);
      } else {
        triangles.push(i,j,b);
        for (let n = b; n !== a; n += Math.sign(a-b)) triangles.push(i,n,n+Math.sign(a-b));
      }
    }
  }
  return { points, triangles };
}

// The head as sculpted is large for the body the film gives her. Draw it in about
// the top of her collar, easing in up the neck so that the neck still meets the
// cloth. Whatever is measured from the head afterwards follows by itself: the roots
// of her hair, her skull, the point her neck turns about. The face is still painted
// in the sculpt's own measurements, so those are kept (`sculpt`), with the way from
// one to the other (`about`, `by`).
function slimHead(g, ring, size, by) {
  const pos = g.attributes.position, sculpt = pos.array.slice();
  const y0 = .6795*size, y1 = .716*size;
  let cx = 0, cz = 0, n = 0;
  for (const i of ring) { cx += pos.getX(i); cz += pos.getZ(i); n++; }
  cx /= n; cz /= n;
  for (let i = 0; i < pos.count; ++i) {
    const y = pos.getY(i);
    if (y <= y0) continue;
    const f = 1 - (1-by)*THREE.MathUtils.smoothstep(y, y0, y1);
    pos.setXYZ(i, cx + (pos.getX(i)-cx)*f, y0 + (y-y0)*f, cz + (pos.getZ(i)-cz)*f);
  }
  g.userData.head = { sculpt, about: new THREE.Vector3(cx, y0, cz), by };
}

// Keep the original vertex order for the skull measurements and portrait.
// Only indices above the neck survive. The last ring of the new cloth mesh
// coincides with the cut and takes the same normals and pose as the head.
// `head` below 1 makes her head that much smaller (slimHead).
export async function fitCostume(g, height, full, head = 1) {
  const response = await fetch(new URL('../assets/girl-film.bin', import.meta.url));
  if (!response.ok) throw new Error('Film costume unavailable');
  const buf = await response.arrayBuffer();
  const [count, hi, lo, seam] = new Uint32Array(buf, 0, 4);
  const p = new Float32Array(buf, 16, count * 3);
  const normals = new Int16Array(buf, 16 + count * 12, count * 3);
  const dye = new Uint8Array(buf, 16 + count * 18, count * 4);
  const offset = Math.ceil((16 + count * 22) / 4) * 4;
  const body = new Uint32Array(buf, offset + (full ? 0 : hi * 4), full ? hi : lo);
  const src = g.attributes.position, start = src.count, size = height / .95;
  const index = g.index.array, kept = [];
  for (let j = 0; j < index.length; j += 3) {
    if (Math.min(src.getY(index[j]), src.getY(index[j+1]), src.getY(index[j+2])) >= .6795 * size) {
      kept.push(index[j], index[j+1], index[j+2]);
    }
  }
  if (head < 1) {
    const ring = new Set();
    for (const i of kept) if (src.getY(i) < .6855 * size) ring.add(i);
    slimHead(g, ring, size, head);
  }
  const arms = rigArms(p, dye, body, count);
  const lining = underarms(p, arms, count);
  const hand = openHand(arms.joints[0], full);
  arms.joints[0].tip = hand.tip;
  // Three contiguous draw ranges share the same head and cloth. Change hands
  // only in her lap, behind the body, never in the middle of a gesture.
  for (const i of arms.kept) kept.push(start + i);
  const opening = hand.count + lining.triangles.length;
  const reaching = opening + kept.length;
  for (const i of arms.folded) kept.push(start + i);
  const free = lining.triangles.length + kept.length;
  for (const i of arms.held) kept.push(start + i);
  const palmStart = start + count + lining.points.length;
  const vertices = palmStart + hand.count;
  const extend = (key) => {
    const prev = g.attributes[key];
    const values = new Float32Array(vertices * prev.itemSize);
    values.set(prev.array);
    g.setAttribute(key, new THREE.BufferAttribute(values, prev.itemSize));
    return g.attributes[key];
  };
  const pos = extend('position'), normal = extend('normal'), uv = extend('uv');
  const color = extend('aColor'), light = extend('aLight');
  extend('aSway');
  const ridge = pressSkirt(p, dye, body, count, full ? 24 : 4);
  const { at, nor } = easeSleeves(p, normals, dye, ridge, body, count, full ? 36 : 8);
  for (let i = 0; i < count; ++i) {
    const j = start+i, k = i*3, m = i*5;
    pos.setXYZ(j, at[m]*size, at[m+1]*size, at[m+2]*size);
    normal.setXYZ(j, nor[k], nor[k+1], nor[k+2]);
    const cotton = dye[4*i] === 0 || (dye[4*i] === 1 && p[k+1] > .245);
    color.setXYZ(j, 0, cotton ? 1 : 0, dye[4*i+3]/255);
    light.setX(j, at[m+3]);
    uv.setXY(j, at[m+4], 0);
  }
  for (let i = start+count-seam; i < start+count; ++i) {
    let best = Infinity, k = 0;
    for (let j = 0; j < start; j++) {
      if (Math.abs(pos.getY(j)-pos.getY(i)) > .002) continue;
      const d = (pos.getX(j)-pos.getX(i))**2 + (pos.getY(j)-pos.getY(i))**2 + (pos.getZ(j)-pos.getZ(i))**2;
      if (d < best) { best = d; k = j; }
    }
    pos.copyAt(i, pos, k);
    normal.copyAt(i, normal, k);
  }
  const armed = new Float32Array(vertices * 3);
  armed.set(arms.arm, start * 3);
  for (let i = start+count-seam; i < start+count; ++i) armed[3*i+1] = armed[3*i+2] = 0;
  const indices = new Uint32Array(opening + kept.length);
  for (let i = 0; i < lining.points.length; i++) {
    const [x,y,z,n,w] = lining.points[i], j = start + count + i;
    pos.setXYZ(j, x*size, y*size, z*size);
    normal.setXYZ(j, n, 0, 0);
    color.setXYZ(j, 0, 1, 0);
    light.setX(j, w === 0 ? .59 : .46);
    uv.setXY(j, .5, 0);
    armed[3*j] = Math.sign(x); armed[3*j+1] = w;
  }
  for (let i = 0; i < lining.triangles.length; i++) indices[hand.count+i] = start + lining.triangles[i];
  for (let i = 0; i < hand.count; i++) {
    const j = palmStart + i;
    indices[i] = j;
    pos.setXYZ(j, hand.position.getX(i)*size, hand.position.getY(i)*size, hand.position.getZ(i)*size);
    normal.copyAt(j, hand.normal, i);
    color.setXYZ(j, 0, 0, 1);
    light.setX(j, .79);
    uv.setXY(j, .5, 0);
    armed[3*j] = -1; armed[3*j+1] = armed[3*j+2] = 1;
  }
  g.setAttribute('aArm', new THREE.BufferAttribute(armed, 3));
  g.userData.armRanges = {
    right: [0, reaching],
    left: [hand.count, free],
    rest: [opening, kept.length],
  };
  g.userData.arms = arms.joints;
  for (const joints of arms.joints) for (const joint of Object.values(joints)) joint.multiplyScalar(size);
  indices.set(kept, opening);
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.setDrawRange(...g.userData.armRanges.rest);
  return start;
}

// A soft volume of the hanging locks. Updated from the very same guide
// positions as the ribbons, including interpolated playback frames.
export function lockVolume(material) {
  const N = 36, layer = N*N;
  const volume = new Uint8Array(N*layer);
  const tex = new THREE.Data3DTexture(volume, N,N,N);
  tex.format = THREE.RedFormat;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  material.defines.HAIR_CONTACT = 1;
  material.uniforms.uLocks = { value: tex };
  return (data, points) => {
    volume.fill(0);
    for (let j = 0; j < data.length; j += 4) {
      const k = (j/4) % points;
      if (k < 4) continue;
      const x = (data[j]+.5)*N-.5, y = (data[j+1]+.76)*N-.5, z = (data[j+2]+.5)*N-.5;
      const a = Math.round(x), b = Math.round(y), c = Math.round(z);
      if (Math.min(a,b,c) < 2 || Math.max(a,b,c) >= N-2) continue;
      const density = 53 * Math.min(1, (points-k)*.28);
      for (let l = c-2; l <= c+2; ++l) for (let m = b-2; m <= b+2; ++m) {
        const r = 1 - .19*((l-z)**2 + (m-y)**2);
        if (r <= 0) continue;
        for (let h = a-2; h <= a+2; ++h) {
          const s = Math.max(0, r - .19*(h-x)**2);
          const i = l*layer + m*N + h;
          volume[i] = Math.min(255, volume[i]+Math.round(density*s*s));
        }
      }
    }
    tex.needsUpdate = true;
  };
}

export const clothLight = /* glsl */ `
#ifdef CLOTH_SHADOW
${SUN}
#endif
#ifdef HAIR_CONTACT
uniform highp sampler3D uLocks;
float lockShade(vec3 p, vec3 n) {
  vec3 q = p - uHead + vec3(.5,.76,.5);
  vec3 sky = vec3(.0,.083,.0);
  float contact = texture(uLocks,q+n*.024).r;
  float shelter = texture(uLocks,q+n*.055+sky*.45).r;
  float penumbra = texture(uLocks,q+n*.014+sky).r;
  return .46*contact+.36*shelter+.18*penumbra;
}
#endif

vec3 cloth(vec3 v) {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 local = vRest-uSeat;
  float skin = smoothstep(.39,.61,vColor.b);
  float white = smoothstep(.25,.75,vColor.g)*(1.-skin);
  float skirt = 1.-white-skin;
  // (both are 0 to 1 at every vertex. Held to that here: at the edge of a triangle thinner than a
  // pixel the antialiasing reads them from outside it, many times over, and the fold it stood for
  // came out as one white-hot pixel with a bloom round it, for a single frame.)
  float relief = (clamp(vUv.x,0.,1.)-.5)*2.*(1.-clamp(vColor.r,0.,1.));
  float occlusion = clamp(vLight,0.,1.);
  float high = smoothstep(.0,.18,local.y);
  float sun = dot(n,uSunDir);
  float grazing = 1.-clamp(dot(n,v),0.,1.);
  float direct = 1.;
  #ifdef CLOTH_SHADOW
    direct = sunlight(vWPos,n,1.);
  #endif
  float hair = 0.;
  #ifdef HAIR_CONTACT
    if (local.y > .38) hair = lockShade(vWPos,n);
  #endif
  // The blue upper sky, sunset reflected by the sea of clouds, and
  // the red slope form three large light sources even in deep shadow.
  float zenith = smoothstep(-.66,1.,dot(n,vec3(.39,.84,.37)));
  float rose = smoothstep(-.46,.96,dot(n,vec3(-.81,.27,-.52)));
  float warm = smoothstep(-.94,.95,sun);
  vec3 sky = vec3(.097,.049,.061) + vec3(.177,.162,.236)*zenith
           + vec3(.164,.079,.073)*rose + vec3(.159,.079,.043)*warm
           + vec3(.077,.014,.014)*max(-n.y,0.);
  float valley = .23+.77*occlusion;
  float form = valley * (1.+(.28+.37*skirt)*relief) * (.41+.59*high);
  float light = smoothstep(-.04,1.04,sun) * (.11+.89*direct);
  float edge = smoothstep(.015,.49,sun) * pow(grazing,2.25) * direct;
  edge *= smoothstep(.54,.95,occlusion)/(1.+5.*fwidth(dot(n,v)));
  float grain = vnoise3(local*vec3(56.,118.,56.))-.5;
  vec3 cotton = vec3(.98,.89,.85)*(sky + vec3(1.74,.673,.31)*light);
  cotton += vec3(1.58,.473,.112)*edge;
  // Thick, dark dye with a very broad satin reflection along the high folds.
  vec3 red = vec3(.312,.046,.062)*(sky + vec3(1.86,.57,.19)*light);
  red += vec3(.052,.013,.016)*(.22+.78*zenith)*(.53+.83*relief)
       + vec3(.35,.076,.025)*edge;
  vec3 fabric = (white*cotton+skirt*red)*form*(1.+.079*grain);
  float day = smoothstep(-.48,1.25,sun);
  vec3 bounce = vec3(.186,.109,.136)+vec3(.155,.146,.205)*(.5+.5*n.y);
  vec3 flesh = vec3(.96,.615,.478)*(bounce+vec3(.09,.029,.019)
             +(vec3(1.19,.539,.294)*day+vec3(.51,.27,.17)*max(sun,0.))*(.79+.21*direct)
             +vec3(.82,.28,.105)*edge);
  flesh *= (.34+.66*occlusion)*mix(1.,.76,smoothstep(.79,.99,local.y));
  return (fabric+skin*flesh)*(1.-.59*hair);
}
`;
