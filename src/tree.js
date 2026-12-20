import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, noise2, smoothstep } from './noise.js';
import { crownWood } from './crownWood.js';

// Ancient cherry. The bole, roots and main limbs are either a sculpted mesh
// (see trunkModel.js) or grown here: a lobed, twisting trunk, sprawling surface
// roots and gnarled limbs. Either way the finer boughs and twigs are grown
// recursively, blossom clumps are seeded along them, and a voxel density grid
// of those clumps is ray-marched toward the sun so every blossom knows how much
// light actually reaches it.

const UP = new THREE.Vector3(0, 1, 0);

function tubeGeometry(points, radii, radial, lobeFn, flex, wind) {
  const n = points.length;
  const ring = radial + 1;
  const pos = new Float32Array(n * ring * 3);
  const uv = new Float32Array(n * ring * 2);
  const sway = new Float32Array(n * ring);
  const idx = [];
  const T = new THREE.Vector3(), prevT = new THREE.Vector3();
  const N = new THREE.Vector3(), B = new THREE.Vector3(), axis = new THREE.Vector3();
  let along = 0;
  for (let i = 0; i < n; i++) {
    T.subVectors(points[Math.min(i + 1, n - 1)], points[Math.max(i - 1, 0)]).normalize();
    if (i === 0) {
      N.set(1, 0, 0);
      if (Math.abs(T.x) > 0.9) N.set(0, 0, 1);
    } else {
      axis.crossVectors(prevT, T);
      const s = axis.length();
      if (s > 1e-6) N.applyAxisAngle(axis.multiplyScalar(1 / s), Math.atan2(s, prevT.dot(T)));
      along += points[i].distanceTo(points[i - 1]);
    }
    N.addScaledVector(T, -N.dot(T)).normalize();
    B.crossVectors(T, N);
    const t = i / (n - 1);
    for (let j = 0; j <= radial; j++) {
      const ang = ((j % radial) / radial) * Math.PI * 2;
      const r = radii[i] * (lobeFn ? lobeFn(ang, t) : 1);
      const c = Math.cos(ang) * r, s = Math.sin(ang) * r;
      const k = (i * ring + j) * 3;
      pos[k] = points[i].x + N.x * c + B.x * s;
      pos[k + 1] = points[i].y + N.y * c + B.y * s;
      pos[k + 2] = points[i].z + N.z * c + B.z * s;
      const u = (i * ring + j) * 2;
      uv[u] = j / radial;
      uv[u + 1] = along;
      if (flex) sway[i * ring + j] = flex[i];
    }
    prevT.copy(T);
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * ring + j, b = a + ring;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
  if (wind) {
    const joint = new Float32Array(n * ring);
    for (let i = 0; i < n; i++) joint.fill(wind.index(points[i]), i*ring, (i+1)*ring);
    g.setAttribute('aJoint', new THREE.BufferAttribute(joint, 1));
  }
  g.setIndex(idx);
  g.userData.radial = radial;
  g.computeVertexNormals();
  // weld the seam normals
  const nor = g.attributes.normal.array;
  for (let i = 0; i < n; i++) {
    const a = i * ring * 3, b = (i * ring + radial) * 3;
    for (let c = 0; c < 3; c++) {
      const m = (nor[a + c] + nor[b + c]) * 0.5;
      nor[a + c] = m;
      nor[b + c] = m;
    }
  }
  return g;
}

// The sculpted bole is cut across where the traced branches take over.
// The film sees down into the forks. Carry each cut on in two bent boughs,
// curling back into the blossom, with a knuckle where the two part.
function carryStumps(tubes, trunk, origin, wind) {
  const tips = trunk.nodes.filter((n) => n.tip && n.p.y > origin.y + 2.6 && n.r > 0.08);
  tips.forEach(({ p, dir, r }, i) => {
    const out = dir.clone().setY(0).normalize();
    const side = new THREE.Vector3().crossVectors(UP, out);
    const bend = (i % 2 ? -1 : 1) * (0.7 + 0.25 * Math.sin(4.7 * i));
    const length = 2.0 + 5.1 * r + 0.42 * Math.sin(i * 2.1);
    const at = (x, y, z) => p.clone().addScaledVector(out, length * x)
      .addScaledVector(UP, y * length).addScaledVector(side, length * z * bend);
    const bough = (path, radii, baseFlex = 0, attachment = null) => {
      const curve = new THREE.CatmullRomCurve3(path);
      const pts = curve.getPoints((path.length - 1) * 5);
      const rad = pts.map((_, j) => {
        const k = Math.min(path.length - 2, Math.floor(j / 5));
        return r * THREE.MathUtils.lerp(radii[k], radii[k + 1], j / 5 - k);
      });
      const lobes = (a, t) => 1 + 0.09 * Math.sin(4 * a + t * 7) + 0.055 * Math.sin(3 * a - t * 9);
      const flex = pts.map((_, j) => THREE.MathUtils.lerp(baseFlex, .06, (j / pts.length) ** 2));
      wind?.branch(pts, rad, attachment);
      tubes.push({ geometry: tubeGeometry(pts, rad, 16, lobes, flex, wind), tint: 0.15 });
      return { flex, pts };
    };
    const fork = at(0.19, 0.29, -0.055);
    const main = bough([p.clone().addScaledVector(dir, -0.43).addScaledVector(UP, -0.24), p, at(0.12, 0.13, 0.03),
      fork, at(0.32, 0.40, -0.16), at(0.32, 0.59, -0.24), at(0.25, 0.74, -0.43), at(0.12, 0.94, -0.5)],
    [1.08, 1.15, 0.82, 0.78, 0.54, 0.35, 0.22, 0.035]);
    bough([fork, at(0.23, 0.4, 0.07), at(0.18, 0.48, 0.25), at(0.11, 0.64, 0.31),
      at(-0.03, 0.73, 0.49)], [0.52, 0.38, 0.28, 0.14, 0.03], main.flex[3 * 5], main.pts[3 * 5]);
  });
}

export function buildTree({ origin, film = false, heightAt, sunDir, seed = 7, blossomTarget = 1000000, trunk = null, limbs = null, fill = null, eye = null, glowThin = 0.05, debug = false, wind = null }) {
  // roots and crown draw from separate streams so tuning one leaves the other alone
  let rand = mulberry32(seed * 7919 + 13);
  const rr = (a, b) => a + (b - a) * rand();
  const randUnit = () => {
    const z = rr(-1, 1), a = rr(0, Math.PI * 2), s = Math.sqrt(1 - z * z);
    return new THREE.Vector3(Math.cos(a) * s, z, Math.sin(a) * s);
  };

  const tubes = []; // { geometry, tint }
  const clusters = []; // { x, y, z, r }
  const shoots = film && trunk && limbs ? crownWood(seed, line => {
    const points = line.map(q => q.p), radii = line.map(q => q.r), flex = line.map(q => q.flex);
    tubes.push({ geometry: tubeGeometry(points, radii, 6, null, flex, wind), tint: .55 });
  }, wind) : null;

  // ---- trunk ----------------------------------------------------------
  const TRUNK_H = 5.4;
  const trunkAxis = (t) =>
    new THREE.Vector3(
      origin.x + Math.sin(t * 2.2) * 0.55 - 0.25 * t,
      origin.y + t * TRUNK_H,
      origin.z + Math.sin(t * 1.7 + 1.0) * 0.35 - 0.3,
    );
  if (!trunk) {
    const trunkPts = [], trunkRad = [];
    const TN = 30;
    const trunkRadius = (t) => 1.12 + 0.95 * Math.exp(-Math.max(t, -0.04) * 4.5) + 0.3 * Math.exp(-((t - 1) ** 2) * 18);
    for (let i = 0; i <= TN; i++) {
      const t = -0.16 + (i / TN) * 1.2;
      trunkPts.push(trunkAxis(t));
      trunkRad.push(trunkRadius(t) * (t > 1 ? 1 - (t - 1) * 3.2 : 1));
    }
    const trunkLobes = (a, t) => {
      const flare = Math.exp(-t * 5.0);
      return (
        1 +
        (0.14 + 0.3 * flare) * Math.sin(5 * (a + 2.4 * t)) +
        0.07 * Math.sin(9 * (a - 1.5 * t) + 1.7) +
        0.045 * Math.sin(14 * a + 6 * t + 0.6) +
        0.03 * Math.sin(23 * a - 9 * t)
      );
    };
    tubes.push({ geometry: tubeGeometry(trunkPts, trunkRad, 56, trunkLobes), tint: 0 });

    // ---- roots ----------------------------------------------------------
    const ROOTS = 14;
    for (let i = 0; i < ROOTS; i++) {
      const a = (i / ROOTS) * Math.PI * 2 + rr(-0.22, 0.22);
      const len = rr(4.5, 9.5);
      const r0 = rr(0.34, 0.7);
      const pts = [], rad = [];
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const side = new THREE.Vector3(-dir.z, 0, dir.x);
      const wob = rr(0, 6.28), wobAmp = rr(0.5, 1.1);
      const SEG = 14;
      for (let s = 0; s <= SEG; s++) {
        const t = s / SEG;
        const d = 1.0 + t * len;
        const w = (Math.sin(t * 5.0 + wob) * wobAmp + Math.sin(t * 13.0 + wob * 2.0) * 0.22) * Math.min(1, t * 3);
        const x = origin.x + dir.x * d + side.x * w;
        const z = origin.z + dir.z * d + side.z * w;
        const r = r0 * (1 - t) ** 1.6 + 0.035;
        // rises out of the trunk flare, then rides the ground and sinks in
        const lift = 0.75 * Math.exp(-t * 8.0) + r * 0.42 - 0.5 * t * t;
        pts.push(new THREE.Vector3(x, heightAt(x, z) + lift, z));
        rad.push(r);
      }
      const lobes = (ang, t) => 1 + 0.12 * Math.sin(3 * ang + t * 7 + i) + 0.06 * Math.sin(7 * ang - t * 5);
      tubes.push({ geometry: tubeGeometry(pts, rad, 9, lobes), tint: 0 });
    }
  }

  // ---- surface roots --------------------------------------------------
  // Old roots run out from the foot of a sculpted bole and down the hill, half
  // buried, most of them along the spur that leads toward the figure.
  if (trunk) {
    const ROOTS = [[0.55, 9.5, 0.34], [0.15, 7.5, 0.3], [0.95, 8.0, 0.3], [1.5, 5.5, 0.24], [-0.4, 5.0, 0.24], [2.5, 5.5, 0.26], [3.3, 6.5, 0.26], [4.2, 4.5, 0.2]];
    ROOTS.forEach(([ang, len, r0], ri) => {
      const pts = [], rad = [];
      let a = ang + rr(-0.12, 0.12);
      const p = new THREE.Vector3(origin.x + Math.cos(a) * 1.3, 0, origin.z + Math.sin(a) * 1.3);
      const N = Math.round(len / 0.45);
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const r = r0 * (1 - t) ** 1.25 + 0.03;
        // riding the ground, surfacing and diving as it goes
        const y = heightAt(p.x, p.z) + r * (0.35 + 0.5 * Math.sin(t * 9 + ri * 1.7)) - 0.05 - 0.25 * t * t;
        pts.push(new THREE.Vector3(p.x, i === 0 ? y + 0.5 : y, p.z));
        rad.push(r);
        a += rr(-0.32, 0.32);
        p.x += Math.cos(a) * 0.45; p.z += Math.sin(a) * 0.45;
      }
      const lobes = (an, t) => 1 + 0.14 * Math.sin(3 * an + t * 11 + ri) + 0.07 * Math.sin(7 * an - t * 5);
      tubes.push({ geometry: tubeGeometry(pts, rad, 8, lobes), tint: 0 });
    });
  }

  // ---- limbs ----------------------------------------------------------
  rand = mulberry32(seed);
  const crown = new THREE.Vector3(origin.x - 0.4, origin.y + 9.0, origin.z - 1.2);
  const crownR = new THREE.Vector3(12.0, 5.6, 7.6);
  const minY = origin.y + 4.0;
  const MAX_DEPTH = 4;
  const WANDER = [0.2, 0.28, 0.36, 0.42, 0.48];
  const TROPISM = [0.09, 0.05, 0.0, -0.05, -0.1];
  const SEGS = [10, 8, 6, 5, 4];
  // (the film comes close enough to count the sides of a bough)
  const RADIAL = film ? [16, 12, 9, 4, 3] : [10, 7, 5, 4, 3];
  const KIDS = [4, 3, 2, 0, 0];
  // metres of wind travel each branch order adds from its root to its tip
  const FLEX = [0.03, 0.05, 0.07, 0.09, 0.11];
  const tmp = new THREE.Vector3();
  // boughs hung on a sculpted trunk meander less: its limbs already do the twisting
  const wanderK = trunk ? 0.5 : 1;
  // the open heart of a sculpted tree: blossom and thin shoots are kept out of it
  const inHollow = (q) => {
    const up = (q.y - minY) / HOLLOW_H;
    // with traced limbs the heart is wider across the picture than it is deep
    // ... and only its near half is kept clear: blossom on the far side is the dark
    // ground the limbs are read against
    if (limbs && q.z < origin.z - 0.8) return false;
    return up < 1 && Math.hypot((q.x - origin.x) / (limbs ? 1.45 : 1), q.z - origin.z) < HOLLOW_R * (1 - up * up);
  };
  const HOLLOW_R = limbs ? 4.0 : 6.2, HOLLOW_H = limbs ? 4.6 : 7.0;
  // a sculpted tree carries more twigs, so more of them are left unflowered
  const HOLE_TWIG = trunk ? 0.27 : 0.14, HOLE_BOUGH = trunk ? 0.42 : 0.33;

  function grow(start, dir, len, r0, depth, flex0) {
    let segs = SEGS[depth];
    const steps = segs;
    const pts = [start.clone()], rad = [r0], dirs = [dir.clone()], flex = [flex0];
    const d = dir.clone();
    const p = start.clone();
    const endTaper = depth >= MAX_DEPTH ? 0.12 : depth <= 1 ? 0.36 : 0.45;
    for (let i = 1; i <= segs; i++) {
      d.addScaledVector(randUnit(), WANDER[depth] * wanderK);
      d.y += TROPISM[depth];
      tmp.subVectors(p, crown).divide(crownR);
      const e = tmp.length();
      if (e > 0.82) d.addScaledVector(tmp.subVectors(crown, p).normalize(), (e - 0.82) * 2.2);
      if (p.y < minY) d.y += 0.3;
      d.normalize();
      p.addScaledVector(d, len / steps);
      pts.push(p.clone());
      dirs.push(d.clone());
      rad.push(r0 * (1 - (1 - endTaper) * (i / steps)));
      flex.push(flex0 + FLEX[depth] * (i / steps) ** 1.6);
      // on a sculpted tree a bough that reaches the edge of the crown ends there,
      // rather than hooking back along it
      if (trunk && i >= 2 && tmp.subVectors(p, crown).divide(crownR).length() > 1.0) { segs = i; break; }
    }
    // Keep the original walk for all random choices, including the positions
    // of children. Only the rendered skeleton follows the corrected forks.
    const branch = shoots?.branch(start, pts, flex, depth, rad);
    // how far along this branch still carries blossom, itself or through a child;
    // wood beyond that point is bare and is pruned away
    let live = -1;

    // blossom pads: sparse on the boughs, thick toward the twig ends
    {
      // boughs hung on a sculpted tree flower along their outer half, which also hides them
      const from = depth <= 1 ? (trunk ? Math.ceil(segs * 0.5) : segs - 1) : Math.min(2, segs);
      for (let i = from; i <= segs; i += depth === 4 ? 2 : 1) {
        if (depth === 3 && rand() < 0.4) continue;
        if (pts[i].y < minY - 0.6) continue;
        // carve irregular windows of sky through the crown; twig ends always flower
        const hole = noise2(pts[i].x * 0.33 + pts[i].y * 0.71, pts[i].z * 0.33 - pts[i].y * 0.43);
        if (hole < (depth === 4 ? HOLE_TWIG : HOLE_BOUGH)) continue;
        // keep the heart of a sculpted tree open, so its limbs show against the far blossom
        if (trunk && inHollow(pts[i])) continue;
        live = i;
        clusters.push({
          x: pts[i].x + rr(-0.3, 0.3),
          y: pts[i].y + rr(-0.05, 0.3),
          z: pts[i].z + rr(-0.3, 0.3),
          r: rr(0.55, 1.25),
          flex: flex[i],
        });
        if (shoots) shoots.spur(branch[i], clusters.at(-1));
      }
    }
    const finish = () => {
      if (live < 0) return false;
      const end = Math.max(live, 1) + 1;
      if (!trunk) {
        tubes.push({
          geometry: tubeGeometry(pts.slice(0, end), rad.slice(0, end), RADIAL[depth], null, flex.slice(0, end)),
          tint: depth / MAX_DEPTH,
        });
        return true;
      }
      // The wallpaper buries the fine twigs. The wind uncovers them in the film.
      if (depth >= 3) {
        if (shoots) shoots.twig(branch.slice(0, end), rad, depth);
        return true;
      }
      // a bough is drawn as one sweeping curve that thins to nothing in the blossom
      const path = branch ? branch.slice(0, end).map(q => q.p) : pts.slice(0, end);
      const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
      const SUB = 4, n = (end - 1) * SUB;
      const cp = [], cr = [], cf = [];
      const join = film && limbs;
      const taper = join && depth < 2 && live === segs ? 0.16 : 0.8;
      // Carry the required joint radius back along its parent so that a
      // tip with two live daughters cannot bulge wider than its neck.
      const floor = [];
      if (branch) for (let i = end - 1; i >= 0; i--) {
        floor[i] = Math.max(floor[i+1] || 0, branch[i].forkRadius || 0);
      }
      for (let i = 0; i <= n; i++) {
        const u = i / n, f = u * (end - 1), a = Math.min(Math.floor(f), end - 2), w = f - a;
        cp.push(curve.getPoint(u));
        wind?.follow(cp[i], path[Math.ceil(i / SUB)]);
        const taperAt = shoots && depth === 2 ? u ** 1.45 : u ** 3;
        const r = (rad[a] + (rad[a + 1] - rad[a]) * w) * (1 - taper * taperAt);
        cr.push(branch ? Math.max(r, THREE.MathUtils.lerp(floor[a], floor[a+1], w)) : r);
        cf.push(branch ? THREE.MathUtils.lerp(branch[a].flex, branch[a+1].flex, w) : flex[a] + (flex[a + 1] - flex[a]) * w);
        if (shoots && i && i % (SUB * 2) === 0) shoots.bud(branch[i / SUB], cr[i], branch[i / SUB - 1]);
      }
      // Sink the first ring inside its parent so a bend cannot open a gap.
      if (join) {
        const axis = cp[1].clone().sub(cp[0]).normalize();
        cp.unshift(cp[0].clone().addScaledVector(axis, -cr[0] * 0.85));
        wind?.follow(cp[0], path[0]);
        cr.unshift(cr[0] * 0.85);
        cf.unshift(cf[0]);
      }
      tubes.push({ geometry: tubeGeometry(cp, cr, RADIAL[depth], null, cf, wind), tint: depth / MAX_DEPTH });
      return true;
    };
    if (depth >= MAX_DEPTH) return finish();

    const spawn = (k, angMin, angMax, lenF, radF) => {
      // a thin shoot starting in the open heart would only draw a line across it
      if (trunk && depth >= 1 && inHollow(pts[k])) return;
      const pd = dirs[k];
      const perp = tmp.crossVectors(pd, randUnit()).normalize().clone();
      const cd = pd.clone().applyAxisAngle(perp, rr(angMin, angMax));
      if (depth >= 1) cd.y *= 0.72;
      cd.y += 0.05;
      cd.normalize();
      if (grow(pts[k], cd, len * lenF, Math.max(rad[k] * radF, 0.018), depth + 1, flex[k])) live = Math.max(live, k);
    };
    for (let c = 0; c < KIDS[depth]; c++) {
      const k = Math.max(1, Math.min(segs - 1, Math.round(segs * rr(0.28, 0.95))));
      spawn(k, 0.6, 1.3, rr(0.55, 0.78), rr(0.55, 0.75));
    }
    // the tip forks rather than just ending
    spawn(segs, 0.25, 0.6, rr(0.6, 0.8), 0.85);
    spawn(segs, 0.3, 0.8, rr(0.5, 0.75), 0.75);
    return finish();
  }

  // Limbs traced from the painting take over from a sculpted bole: they are wood
  // like any other bough, and the crown grows from them.
  let nodes = trunk ? trunk.nodes : null;
  if (trunk && limbs) {
    nodes = [];
    for (const L of limbs) {
      const lobes = (ang, t) => 1 + 0.1 * Math.sin(3 * ang + t * 9 + L.pts[0].x) + 0.05 * Math.sin(5 * ang - t * 6);
      // The tracings meet in the painting. Up close their separate kinks
      // can pull a fork apart. Let the first few rings follow the parent.
      const pts = L.pts.slice(), flex = L.flex.slice();
      const rad = L.rad.map((r, i) => r * (1 - (film ? 0.16 : 0.75) * (i / (L.rad.length - 1)) ** 6));
      if (film && L.name === 'R4') {
        // Sweep the lower bough up over the old branch scar. Leave the
        // tracing, its daughter twigs and all their flower seeds intact.
        for (let j = 0; j < 9; j++) {
          const collar = 1 - smoothstep(3, 9, j);
          pts[j] = pts[j].clone();
          pts[j].y += .37*collar;
          pts[j].z += .14*collar;
          rad[j] += (.21-.015*j)*collar;
        }
      }
      if (shoots) shoots.limb(L, pts, flex, rad);
      tubes.push({ geometry: tubeGeometry(pts, rad, film ? 20 : 10, lobes, flex, wind), tint: 0.15 });
      const last = L.pts.length - 1;
      for (let i = 2; i <= last; i += 2) {
        const k = i + 2 > last ? last : i;
        nodes.push({
          p: L.pts[k], dir: tmp.subVectors(L.pts[k], L.pts[k - 1]).normalize().clone(),
          r: L.rad[k], flex: L.flex[k], tip: k === last,
        });
        if (k === last) break;
      }
    }
  }
  if (trunk) {
    // fit the crown to the limbs, with room for the twigs they carry
    const box = new THREE.Box3();
    for (const N of nodes) if (N.p.y > minY && N.r < 1.0) box.expandByPoint(N.p);
    box.getCenter(crown);
    box.getSize(crownR).multiplyScalar(0.5).add(limbs ? tmp.set(1.6, 1.45, 1.6) : tmp.set(3.2, 1.4, 1.4));
    crownR.z = Math.min(crownR.z, limbs ? 6.2 : 7.4);
    // keep the top of the crown inside the picture
    if (!limbs) crownR.y = Math.min(crownR.y, origin.y + 13.6 - crown.y);

    // Carry the limbs on: every ring of the skeleton that reaches the crown may
    // throw a side shoot outward, and each limb end forks into boughs.
    const out = new THREE.Vector3();
    for (const N of nodes) {
      if (N.p.y < minY - 0.5 || N.r > 1.0) continue;
      out.set(N.p.x - origin.x, 0, N.p.z - origin.z).normalize();
      if (N.tip) {
        const depth = N.r > 0.12 ? 1 : 2;
        const d = N.dir.clone().addScaledVector(out, 0.35);
        d.y = d.y * 0.6 + 0.1;
        grow(N.p, d.normalize(), (depth === 1 ? rr(3.0, 4.2) : rr(2.2, 3.4)) * (limbs ? 0.8 : 1), Math.min(Math.max(N.r * 0.8, 0.035), 0.16), depth, N.flex);
        continue;
      }
      if (rand() > 0.3 || inHollow(N.p)) continue;
      const d = N.dir.clone().multiplyScalar(0.5).addScaledVector(out, 0.6).addScaledVector(randUnit(), 0.55);
      d.y = d.y * 0.7 + 0.12;
      grow(N.p, d.normalize(), rr(2.2, 3.6) * (limbs ? 0.8 : 1), Math.min(Math.max(N.r * 0.45, 0.03), 0.1), 2, N.flex);
    }
  } else {
    const LIMBS = 7;
    const top = trunkAxis(0.9);
    for (let i = 0; i < LIMBS; i++) {
      const a = (i / LIMBS) * Math.PI * 2 + rr(-0.3, 0.3);
      const elev = rr(0.16, 0.68);
      const dir = new THREE.Vector3(Math.cos(a) * Math.cos(elev), Math.sin(elev), Math.sin(a) * Math.cos(elev));
      const t = rr(0.72, 0.98);
      const start = trunkAxis(t).add(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.45));
      grow(start, dir, rr(6.6, 8.6), rr(0.58, 0.84), 0, 0);
    }
    // central leader
    grow(top, new THREE.Vector3(0.08, 1, -0.05).normalize(), 5.2, 0.62, 0, 0);
  }

  // ---- fill: the crown of the painting is one unbroken cloud ---------------------
  // What the boughs leave empty inside the painted outline is filled in: the far
  // side so the limbs are read against blossom, not sky, and the underside so the
  // crown hangs down around the bole. In the film these get their own forks.
  const grown = clusters.length;
  if (fill) {
    const GAP = 0.95;
    const taken = new Map();
    const key = (x, y, z) => `${Math.floor(x / GAP)},${Math.floor(y / GAP)},${Math.floor(z / GAP)}`;
    const crowded = (q) => {
      const cx = Math.floor(q.x / GAP), cy = Math.floor(q.y / GAP), cz = Math.floor(q.z / GAP);
      for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++) {
        const cell = taken.get(`${x},${y},${z}`);
        if (cell) for (const c of cell) if ((c.x - q.x) ** 2 + (c.y - q.y) ** 2 + (c.z - q.z) ** 2 < GAP * GAP) return true;
      }
      return false;
    };
    const take = (c) => { const k = key(c.x, c.y, c.z); if (!taken.has(k)) taken.set(k, []); taken.get(k).push(c); };
    for (const c of clusters) take(c);
    const top = new THREE.Vector3(origin.x, origin.y + 4.6, origin.z);
    // the limbs traced from the painting are meant to be seen: little is hung in front of them
    const shown = [];
    if (limbs && eye) for (const L of limbs) {
      if (/^[BF]/.test(L.name)) continue;
      L.pts.forEach((lp, i) => { if (L.rad[i] > 0.05) shown.push({ dir: lp.clone().sub(eye).normalize(), far: lp.distanceTo(eye), r: L.rad[i] }); });
    }
    const veils = (q) => {
      const dx = q.x - eye.x, dy = q.y - eye.y, dz = q.z - eye.z;
      for (const S of shown) {
        const along = dx * S.dir.x + dy * S.dir.y + dz * S.dir.z;
        if (along < S.far - 0.2 && dx * dx + dy * dy + dz * dz - along * along < (0.75 + S.r) ** 2) return true;
      }
      return false;
    };
    for (const F of fill) {
      const q = F.p;
      // a few windows of sky stay open near the rim, none deep inside
      const hole = noise2(q.x * 0.33 + q.y * 0.71, q.z * 0.33 - q.y * 0.43);
      if (hole < 0.42 - F.edge * 0.2) continue;
      // the near side of the heart stays mostly clear so the limbs still show
      if (inHollow(q) && rand() > 0.08) continue;
      if (shown.length && veils(q) && rand() > 0.2) continue;
      if (crowded(q)) continue;
      const c = { x: q.x, y: q.y, z: q.z, r: rr(0.6, 1.2), flex: 0.26 * Math.pow(Math.min(1, q.distanceTo(top) / 13), 1.5) };
      clusters.push(c);
      take(c);
    }
  }
  if (debug) console.log('crown', JSON.stringify({ grown, filled: clusters.length - grown }));
  if (shoots) shoots.fill(clusters.slice(grown));

  // ---- blossoms: where they grow ------------------------------------------------
  // Cherry blossom is not a ball of confetti around a twig: it sleeves the
  // twiglets. Each clump throws a few flowering sprays that leave the bough,
  // arc outward and droop under their load, thick with flowers along their length.
  let weight = 0;
  for (const c of clusters) weight += c.r * c.r;
  const perWeight = blossomTarget / weight;
  const counts = clusters.map((c) => Math.max(6, Math.round(c.r * c.r * perWeight * rr(0.6, 1.4))));
  const total = counts.reduce((a, b) => a + b, 0);
  const bPos = new Float32Array(total * 3), bNor = new Float32Array(total * 3);
  const bRand = new Float32Array(total * 4), bFlex = new Float32Array(total);
  const bJoint = wind && new Float32Array(total);
  const shoulder = film ? new Uint8Array(total) : null;
  // (the film) which way its pad faces at each flower and how far out it sits there; a number
  // for its spray and how far along it: bloom.js lights and draws the blossom by these
  const pad = film ? new Int8Array(total * 4) : null, along = film ? new Uint8Array(total * 2) : null;
  let sprays = 0;
  {
    let o = 0;
    clusters.forEach((c, ci) => {
      // Adjacent sprays sit under the same overhang. Use their actual
      // positions to carry the dark pockets across cluster boundaries.
      const bank = film ? noise2(.48*c.x+.17*c.z, .83*c.y-.22*c.x+.14*c.z) - .5 : 0;
      const tint = rand();
      let left = counts[ci];
      while (left > 0) {
        const dir = randUnit();
        dir.y = dir.y * 0.55 + 0.12;
        dir.normalize();
        const len = c.r * rr(0.55, 1.1);
        const sx = c.x + rr(-0.25, 0.25) * c.r, sy = c.y + rr(-0.15, 0.15) * c.r, sz = c.z + rr(-0.25, 0.25) * c.r;
        const girth = rr(0.08, 0.17);
        const sprayTint = tint * 0.6 + rand() * 0.4;
        const n = Math.min(left, Math.max(6, Math.round(len * rr(60, 100))));
        const joint = shoots?.spray(c, sx, sy, sz, dir, len);
        if (wind) bJoint.fill(joint, o, o+n);
        const mark = Math.imul(++sprays, 0x9e3779b1) >>> 24;
        for (let i = 0; i < n; i++, o++) {
          const t = Math.pow(rand(), 0.8);
          const u = randUnit();
          // fullest around the middle of the spray, tapering to its tip
          const rad = girth * (0.4 + 0.8 * Math.sin(Math.PI * Math.min(1, t * 1.08))) * Math.sqrt(rand());
          bPos[o * 3] = sx + dir.x * len * t + u.x * rad;
          bPos[o * 3 + 1] = sy + dir.y * len * t - 0.3 * len * t * t + u.y * rad;
          bPos[o * 3 + 2] = sz + dir.z * len * t + u.z * rad;
          u.addScaledVector(dir, 0.5 * t);
          u.y += 0.3;
          u.normalize();
          bNor[o * 3] = u.x; bNor[o * 3 + 1] = u.y; bNor[o * 3 + 2] = u.z;
          bRand[o * 4] = 0.055 + 0.1 * rand() ** 2.0;
          bRand[o * 4 + 1] = rand();
          bRand[o * 4 + 2] = sprayTint * 0.65 + rand() * 0.35;
          bRand[o * 4 + 3] = rand() < 0.1 ? rr(0.5, 1) : 0;
          bFlex[o] = c.flex + 0.05 * t * len;
          if (shoulder) {
            // Upper sprays share light with nearby clusters on the same limb.
            const rise = (bPos[o*3+1] - c.y) / c.r;
            shoulder[o] = 255 * Math.min(1, Math.max(0, .53 + .41*rise + 1.37*bank + .09*t));
            const px = (bPos[o*3] - c.x) / c.r, py = (bPos[o*3+1] - c.y) / c.r, pz = (bPos[o*3+2] - c.z) / c.r;
            const far = Math.hypot(px, py, pz), k = 127 / Math.max(1e-4, Math.hypot(px, py + .25, pz));
            pad[o*4] = px * k; pad[o*4+1] = (py + .25) * k; pad[o*4+2] = pz * k;
            pad[o*4+3] = 127 * Math.min(1, far / 1.15);
            along[o*2] = mark; along[o*2+1] = 255 * t;
          }
        }
        left -= n;
      }
    });
  }

  // ---- density grid + light through the crown -------------------------------------
  const CELL = 0.35;
  const bmin = new THREE.Vector3(Infinity, Infinity, Infinity);
  const bmax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < total; i++) {
    bmin.x = Math.min(bmin.x, bPos[i * 3]); bmin.y = Math.min(bmin.y, bPos[i * 3 + 1]); bmin.z = Math.min(bmin.z, bPos[i * 3 + 2]);
    bmax.x = Math.max(bmax.x, bPos[i * 3]); bmax.y = Math.max(bmax.y, bPos[i * 3 + 1]); bmax.z = Math.max(bmax.z, bPos[i * 3 + 2]);
  }
  bmin.addScalar(-CELL); bmax.addScalar(CELL);
  const gx = Math.ceil((bmax.x - bmin.x) / CELL), gy = Math.ceil((bmax.y - bmin.y) / CELL), gz = Math.ceil((bmax.z - bmin.z) / CELL);
  const grid = new Float32Array(gx * gy * gz);
  for (let i = 0; i < total; i++) {
    const x = Math.floor((bPos[i * 3] - bmin.x) / CELL), y = Math.floor((bPos[i * 3 + 1] - bmin.y) / CELL), z = Math.floor((bPos[i * 3 + 2] - bmin.z) / CELL);
    grid[x + gx * (y + gy * z)] += 1;
  }
  // scale so a typical flowering cell dims the light by the same factor however many flowers there are
  let sum = 0, sumSq = 0;
  for (let i = 0; i < grid.length; i++) { sum += grid[i]; sumSq += grid[i] * grid[i]; }
  const extinction = 1.15 / (sumSq / Math.max(sum, 1));
  // The bole and the heavy limbs are solid: no light gets through them. Without
  // this the low sun shone straight through the trunk onto the blossom behind it.
  const solid = new Uint8Array(gx * gy * gz);
  if (trunk) {
    for (const N of (limbs ? trunk.nodes.concat(nodes) : trunk.nodes)) {
      if (N.r < 0.2) continue;
      const R = Math.max(N.r, 0.3);
      const x0 = Math.floor((N.p.x - R - bmin.x) / CELL), x1 = Math.floor((N.p.x + R - bmin.x) / CELL);
      const y0 = Math.floor((N.p.y - R - bmin.y) / CELL), y1 = Math.floor((N.p.y + R - bmin.y) / CELL);
      const z0 = Math.floor((N.p.z - R - bmin.z) / CELL), z1 = Math.floor((N.p.z + R - bmin.z) / CELL);
      for (let z = Math.max(z0, 0); z <= Math.min(z1, gz - 1); z++) for (let y = Math.max(y0, 0); y <= Math.min(y1, gy - 1); y++) {
        for (let x = Math.max(x0, 0); x <= Math.min(x1, gx - 1); x++) {
          const cx = bmin.x + (x + 0.5) * CELL - N.p.x, cy = bmin.y + (y + 0.5) * CELL - N.p.y, cz = bmin.z + (z + 0.5) * CELL - N.p.z;
          if (cx * cx + cy * cy + cz * cz < R * R) solid[x + gx * (y + gy * z)] = 1;
        }
      }
    }
  }

  // Fraction of light arriving at a point from direction (dx, dy, dz) through the blossom.
  // Solid wood only counts from `solidFrom` steps out, so a point on a limb is not
  // shadowed by the limb it sits on.
  function transmit(px, py, pz, dx, dy, dz, step, maxSteps, solidFrom = 2, thin = 1) {
    let acc = 0, entered = false;
    for (let i = 1; i <= maxSteps; i++) {
      const x = Math.floor((px + dx * step * i - bmin.x) / CELL);
      const y = Math.floor((py + dy * step * i - bmin.y) / CELL);
      const z = Math.floor((pz + dz * step * i - bmin.z) / CELL);
      if (x < 0 || y < 0 || z < 0 || x >= gx || y >= gy || z >= gz) {
        // the grid is a box: a ray that has left it does not come back
        if (entered) break;
        continue;
      }
      entered = true;
      const k = x + gx * (y + gy * z);
      if (i >= solidFrom && solid[k]) return 0;
      acc += grid[k];
    }
    return Math.exp(-extinction * thin * acc * step);
  }
  // Fraction of sunlight reaching a world point through the canopy.
  const canopyLight = (px, py, pz, step = CELL, maxSteps = 100, solidFrom = 2) => transmit(px, py, pz, sunDir.x, sunDir.y, sunDir.z, step, maxSteps, solidFrom);
  // How much open sky a point sees: near 1 on the skin of the crown, near 0 buried in it.
  const SKY = [[0, 1, 0], [0.64, 0.77, 0], [-0.64, 0.77, 0], [0, 0.77, 0.64], [0, 0.77, -0.64], [0.9, 0.3, 0.3], [-0.9, 0.3, -0.3]];
  function skyOpen(px, py, pz) {
    let s = 0;
    for (const d of SKY) s += transmit(px, py, pz, d[0], d[1], d[2], 0.45, 12);
    return s / SKY.length;
  }

  if (film && trunk && limbs) carryStumps(tubes, trunk, origin, wind);

  // ---- wood mesh -----------------------------------------------------------
  let limbCount = 0;
  for (const t of tubes) {
    const g = t.geometry;
    const n = g.attributes.position.count;
    // The roots use the identity transform.
    if (wind && !g.attributes.aJoint) g.setAttribute('aJoint', new THREE.BufferAttribute(new Float32Array(n), 1));
    const pos = g.attributes.position.array, nor = g.attributes.normal.array;
    const col = new Float32Array(n * 3), light = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      col[i * 3] = 0.05 + 0.03 * t.tint;
      col[i * 3 + 1] = 0.028 + 0.004 * t.tint;
      col[i * 3 + 2] = 0.04 + 0.004 * t.tint;
      light[i] = canopyLight(pos[i * 3] + nor[i * 3] * 0.2, pos[i * 3 + 1] + nor[i * 3 + 1] * 0.2, pos[i * 3 + 2] + nor[i * 3 + 2] * 0.2);
    }
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aLight', new THREE.BufferAttribute(light, 1));
    if (film) {
      // (the film) how thick the limb is at each ring, a number of its own, and how thick it
      // is at its butt: bark.js lays the furrows of its bark by these
      const radial = g.userData.radial, ring = radial + 1, rings = n / ring, bark = new Float32Array(n * 3);
      const own = (Math.imul(++limbCount, 0x9e3779b1) >>> 8) / 16777216;
      let butt = 0;
      for (let i = 0; i < rings; i++) {
        let cx = 0, cy = 0, cz = 0, r = 0;
        for (let j = 0; j < radial; j++) { const k = (i * ring + j) * 3; cx += pos[k]; cy += pos[k + 1]; cz += pos[k + 2]; }
        cx /= radial; cy /= radial; cz /= radial;
        for (let j = 0; j < radial; j++) { const k = (i * ring + j) * 3; r += Math.hypot(pos[k] - cx, pos[k + 1] - cy, pos[k + 2] - cz); }
        r /= radial;
        butt = Math.max(butt, r);
        for (let j = 0; j < ring; j++) { bark[(i * ring + j) * 3] = r; bark[(i * ring + j) * 3 + 1] = own; }
      }
      for (let i = 0; i < n; i++) bark[i * 3 + 2] = butt;
      g.setAttribute('aBark', new THREE.BufferAttribute(bark, 3));
    }
  }
  const wood = mergeGeometries(tubes.map((t) => t.geometry), false);
  tubes.forEach((t) => t.geometry.dispose());
  if (trunk) {
    const g = trunk.geometry;
    const n = g.attributes.position.count;
    const pos = g.attributes.position.array, nor = g.attributes.normal.array;
    const col = new Float32Array(n * 3).fill(1), light = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      light[i] = canopyLight(pos[i * 3] + nor[i * 3] * 0.2, pos[i * 3 + 1] + nor[i * 3 + 1] * 0.2, pos[i * 3 + 2] + nor[i * 3 + 2] * 0.2, CELL, 100, 4);
    }
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aLight', new THREE.BufferAttribute(light, 1));
  }

  // ---- blossoms: light --------------------------------------------------------------
  // aGlow: the same sun, but as it soaks through the crown rather than as it
  // strikes it. Petals pass light on, so the side of the crown toward the sun
  // glows rose a long way in before the shade takes over.
  // It is laid across the crown the way the painting lays it: from the side the
  // sun stands on, as the eye sees it, fading out past the bole.
  const bLight = new Float32Array(total), bShade = new Float32Array(total), bGlow = new Float32Array(total);
  const across = new THREE.Vector3(1, 0, 0);
  if (eye) across.set(origin.x - eye.x, 0, origin.z - eye.z).normalize().cross(UP);
  if (across.dot(sunDir) < 0) across.negate();
  for (let i = 0; i < total; i++) {
    const x = bPos[i * 3], y = bPos[i * 3 + 1], z = bPos[i * 3 + 2];
    bLight[i] = canopyLight(x, y, z);
    bShade[i] = skyOpen(x, y, z);
    const side = (x - origin.x) * across.x + (z - origin.z) * across.z;
    const t = Math.min(1, Math.max(0, (side + 2.2) / 8.5));
    bGlow[i] = t === 0 ? 0 : t * t * (3 - 2 * t) * transmit(x, y, z, sunDir.x, sunDir.y, sunDir.z, CELL * 2, 50, 1e9, glowThin);
  }
  const blossoms = new THREE.BufferGeometry();
  blossoms.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
  blossoms.setAttribute('aNormal', new THREE.BufferAttribute(bNor, 3));
  blossoms.setAttribute('aRand', new THREE.BufferAttribute(bRand, 4));
  blossoms.setAttribute('aLight', new THREE.BufferAttribute(bLight, 1));
  blossoms.setAttribute('aShade', new THREE.BufferAttribute(bShade, 1));
  if (shoulder) blossoms.setAttribute('aShoulder', new THREE.BufferAttribute(shoulder, 1, true));
  if (pad) {
    blossoms.setAttribute('aPad', new THREE.BufferAttribute(pad, 4, true));
    blossoms.setAttribute('aSpray', new THREE.BufferAttribute(along, 2, true));
  }
  blossoms.setAttribute('aGlow', new THREE.BufferAttribute(bGlow, 1));
  blossoms.setAttribute('aFlex', new THREE.BufferAttribute(bFlex, 1));
  if (wind) blossoms.setAttribute('aJoint', new THREE.BufferAttribute(bJoint, 1));

  const twigs = shoots?.geometry(canopyLight, debug);
  return { wood, twigs, blossoms, canopyLight, clusters, bounds: { min: bmin, max: bmax }, crown, motion: wind?.finish() };
}
