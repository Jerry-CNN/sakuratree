import * as THREE from 'three';
import { fbm2, mulberry32, smoothstep } from './noise.js';
import { heightAt } from './terrain.js';

// Keep the same hill profile. Space the vertices a few centimetres apart
// along the walk so pebbles and litter can sit in small hollows in the soil.
export function earth(lightAt) {
  function axis(min, a, b, max) {
    const out = [];
    for (const [start, end, step] of [[min,a,0.4], [a,b,0.052], [b,max,0.4]]) {
      const count = Math.ceil((end - start) / step);
      for (let i = 0; i < count; i++) out.push(start + (end - start) * i / count);
    }
    out.push(max);
    return out;
  }
  const xs = axis(-62, -4, 7, 36), zs = axis(-46, -6, 9, 15);
  const g = new THREE.PlaneGeometry(1, 1, xs.length - 1, zs.length - 1);
  const pos = g.attributes.position, light = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = xs[i % xs.length], z = zs[Math.floor(i / xs.length)];
    const bank = 0.055 * (fbm2(x * 4.3, z * 4.3) - 0.5) + 0.017 * (fbm2(x * 13, z * 13) - 0.5);
    const y = heightAt(x,z) + bank;
    // Undercut the exposed wall between the projecting ribs, leaving
    // the upper surface (including the grass roots) unchanged.
    const cut = (1-smoothstep(-.28,.34,y))*smoothstep(-10,-8.75,z)*(1-smoothstep(-7.2,-6.2,z));
    const seam = .2*fbm2(3.1*z,1.9*y)+.17*Math.sin(3.8*y+.7*z);
    pos.setXYZ(i, x-cut*(.24+seam)*smoothstep(-.35,.5,x), y, z);
    light[i] = lightAt(x,z);
  }
  g.setAttribute('aLight', new THREE.BufferAttribute(light, 1));
  g.computeVertexNormals();
  return g;
}

// Small outcrops of the same bed of slate. Broad irregular plates, chipped
// in layers, with the split running across the hillside.
//
// `worn` (the film's): a plate the size of a hand or more is not left as the prism it is
// laid out as, twenty-odd straight sides and a top of flat wedges. Its outline and its
// profile are drawn again as curves through the same corners, several points to each
// side, and the whole is lumped a little, as weather leaves a stone. aStone tells the
// shading which these are (x: 1), where an edge stands proud or a hollow lies in it
// (y: + an edge, - a hollow), and how far each point is above the turf (z, metres).
// ?stones=old is the prisms of the cuts before 36.
const WORN_FROM = 0.03;
export function slate(lightAt, worn = false) {
  const pos = [], light = [], idx = [], stone = [], rand = mulberry32(857);
  const turf = (x, z) => heightAt(x, z) + 0.055 * (fbm2(x * 4.3, z * 4.3) - 0.5) + 0.017 * (fbm2(x * 13, z * 13) - 0.5);
  // (the corners of one plate, ring by ring from its buried foot to the point of its top)
  function wear(ctrl, sides, x, y, z, r, h, li) {
    const K = r > 0.092 ? 4 : 3, S = sides * K, rings = ctrl.length - 1, apex = ctrl[rings];
    // round the outline: a closed curve near the corners of each ring, not through them
    const round = ctrl.slice(0, rings).map((ring) => {
      const out = new Float32Array(S * 3);
      for (let i = 0; i < sides; i++) for (let k = 0; k < K; k++) {
        const t = k / K, t2 = t * t, t3 = t2 * t;
        const w = [(1 - 3 * t + 3 * t2 - t3) / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6];
        for (let c = 0; c < 3; c++) {
          let v = 0;
          for (let q = 0; q < 4; q++) v += w[q] * ring[((i + q - 1 + sides) % sides) * 3 + c];
          out[(i * K + k) * 3 + c] = v;
        }
      }
      return out;
    });
    // up each side from ring to ring: through the rings, turning the corner at each over a
    // third of the way to the next (more steps where there is further to go)
    const steps = round.map((_, j) => j === rings - 1 ? (K > 3 ? 7 : 4) : j === 0 ? 2 : K > 3 ? 3 : 2);
    const rows = steps.reduce((a, b) => a + b, 0), G = new Float32Array((rows * S + 1) * 3);
    const P = [0, 0, 0, 0].map(() => [0, 0, 0]);
    for (let i = 0; i < S; i++) {
      let row = 0;
      for (let j = 0; j < rings; j++) {
        for (let c = 0; c < 3; c++) {
          P[1][c] = round[j][i * 3 + c];
          P[2][c] = j + 1 < rings ? round[j + 1][i * 3 + c] : apex[c];
          P[0][c] = j ? round[j - 1][i * 3 + c] : 2 * P[1][c] - P[2][c];
          // (beyond the point of the top is the other side of it)
          P[3][c] = j + 2 < rings ? round[j + 2][i * 3 + c] : j + 2 === rings ? apex[c] : 2 * apex[c] - P[1][c];
        }
        const d0 = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]) + 1e-6;
        const d1 = Math.hypot(P[2][0] - P[1][0], P[2][1] - P[1][1], P[2][2] - P[1][2]) + 1e-6;
        const d2 = Math.hypot(P[3][0] - P[2][0], P[3][1] - P[2][1], P[3][2] - P[2][2]) + 1e-6;
        for (let k = 0; k < steps[j]; k++, row++) {
          const t = k / steps[j], t2 = t * t, t3 = t2 * t;
          const a = 2 * t3 - 3 * t2 + 1, b = t3 - 2 * t2 + t, e = -2 * t3 + 3 * t2, f = t3 - t2;
          for (let c = 0; c < 3; c++) {
            const m1 = 0.7 * d1 * ((P[1][c] - P[0][c]) / d0 * d1 + (P[2][c] - P[1][c]) / d1 * d0) / (d0 + d1);
            const m2 = 0.7 * d1 * ((P[2][c] - P[1][c]) / d1 * d2 + (P[3][c] - P[2][c]) / d2 * d1) / (d1 + d2);
            G[(row * S + i) * 3 + c] = a * P[1][c] + b * m1 + e * P[2][c] + f * m2;
          }
        }
      }
    }
    G.set(apex, rows * S * 3);
    // lumps: out from the middle of it, broad ones and a rougher skin
    const cy = y + r * h * 0.25, o = x * 3.7 + z * 5.3;
    for (let v = 0; v <= rows * S; v++) {
      const px = G[v * 3], py = G[v * 3 + 1], pz = G[v * 3 + 2];
      let ox = px - x, oy = (py - cy) * 1.6, oz = pz - z;
      const l = Math.hypot(ox, oy, oz) + 1e-6;
      const n = fbm2(px * 8 + py * 5 + o, pz * 8 - py * 6 - o) - 0.5, n2 = fbm2(px * 29 - py * 17 + o, pz * 29 + py * 23) - 0.5;
      const d = r * (0.075 * n + 0.016 * n2) / l;
      G[v * 3] += ox * d; G[v * 3 + 1] += oy * d / 1.6; G[v * 3 + 2] += oz * d;
    }
    // where an edge stands proud of its neighbours, and where a hollow lies between them
    const start = pos.length / 3, at = (row, i) => (row * S + (i + S) % S) * 3;
    for (let row = 0; row < rows; row++) for (let i = 0; i < S; i++) {
      const v = at(row, i), e = at(row, i + 1), w = at(row, i - 1), dn = row ? at(row - 1, i) : v, up = row + 1 < rows ? at(row + 1, i) : rows * S * 3;
      const ax = G[e] - G[w], ay = G[e + 1] - G[w + 1], az = G[e + 2] - G[w + 2];
      const bx = G[up] - G[dn], by = G[up + 1] - G[dn + 1], bz = G[up + 2] - G[dn + 2];
      let nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax;
      const nl = Math.hypot(nx, ny, nz) + 1e-12;
      const mx = (G[e] + G[w] + G[up] + G[dn]) / 4 - G[v], my = (G[e + 1] + G[w + 1] + G[up + 1] + G[dn + 1]) / 4 - G[v + 1], mz = (G[e + 2] + G[w + 2] + G[up + 2] + G[dn + 2]) / 4 - G[v + 2];
      const span = (Math.hypot(ax, ay, az) + Math.hypot(bx, by, bz)) / 4 + 1e-6;
      const proud = -(mx * nx + my * ny + mz * nz) / nl / span;
      pos.push(G[v], G[v + 1], G[v + 2]);
      light.push(li);
      stone.push(1, Math.max(-1, Math.min(1, proud * 4)), G[v + 1] - turf(G[v], G[v + 2]));
      if (row) {
        const k = start + row * S + i, n = start + row * S + (i + 1) % S;
        idx.push(k - S, k, n, k - S, n, n - S);
      }
    }
    const top = rows * S * 3;
    pos.push(G[top], G[top + 1], G[top + 2]);
    light.push(li);
    stone.push(1, 0.2, G[top + 1] - turf(G[top], G[top + 2]));
    for (let i = 0; i < S; i++) idx.push(start + (rows - 1) * S + i, start + rows * S, start + (rows - 1) * S + (i + 1) % S);
  }
  function place(x, z, r) {
    const big = r > 0.092, sides = big ? 23 : 9 + Math.floor(rand() * 5);
    const y = heightAt(x,z) - r * (big ? 0.025 : 0.088), li = lightAt(x,z);
    const yaw = rand() * 2.1 - 0.56, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const sx = 0.88 + 0.61 * rand(), sz = 0.44 + 0.34 * rand(), h = 0.204 + rand() * 0.23;
    // Most of the thickness is one fracture. A second, partial split
    // breaks away on one side, at a different height in each outcrop.
    const tilt = (rand() - 0.5) * 0.23, cleft = 0.22 + rand() * 0.42;
    const outline = Array.from({ length: sides }, (_, i) => {
      const a = (i + 0.55 * rand()) * 6.2832 / sides;
      const w = (0.79 + 0.25 * rand()) / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)), 0.78);
      return { a, w, lip: 0.5 + 0.5 * Math.cos(2 * a + yaw), chip: rand() };
    });
    const rings = big ? [[-0.97,0.92], [cleft,1], [cleft+0.075,0.99], [0.82,0.95], [1,0.79], [1.03,0.54]]
      : [[-0.75,0.94], [0.52,1], [1,0.58]];
    const start = pos.length / 3, fine = worn && r > WORN_FROM, ctrl = [];
    for (const [j, [level, wide]] of rings.entries()) {
      const ring = [];
      for (let i = 0; i < sides; i++) {
        const { a, w: span, lip, chip } = outline[i];
        const bite = big && j === 2 ? lip * (0.04 + 0.17 * chip) : 0;
        const w = span * (wide + 0.11 * (rand() - 0.5) - bite);
        const u = w * sx * Math.cos(a), v = w * sz * Math.sin(a);
        const dy = h * level + tilt * u - 0.077 * v + 0.048 * chip + 0.026 * rand();
        const px = x + r * (u * cs - v * sn), py = y + r * dy, pz = z + r * (v * cs + u * sn);
        if (fine) { ring.push(px, py, pz); continue; }
        pos.push(px, py, pz);
        light.push(li);
        stone.push(0, 0, 0);
        const k = start + j * sides + i, n = start + j * sides + (i + 1) % sides;
        if (j) idx.push(k - sides, k, n, k - sides, n, n - sides);
        if (j === rings.length - 1) idx.push(k, start + sides * rings.length, n);
      }
      ctrl.push(ring);
    }
    if (fine) {
      ctrl.push([x, y + r * (h + 0.052), z]);
      wear(ctrl, sides, x, y, z, r, h, li);
      return;
    }
    pos.push(x, y + r * (h + 0.052), z);
    light.push(li);
    stone.push(0, 0, 0);
  }
  for (const [x,z,r] of [[2.81,1.52,0.402], [2.9,1.41,0.13], [1.04,0.65,0.441],
    [0.33,3.74,0.435], [1.92,5.71,0.26], [-1.9,2.18,0.48], [-0.47,-2.67,0.48],
    [-3.9,-4.6,0.58], [5.68,2.81,0.31], [3.2,3.53,0.12], [-1.56,5.83,0.43],
    [1.18,-1.05,0.22], [-1.58,-3.56,0.48], [0.74,1.42,0.27], [4.2,0.92,0.19],
    [1.33,2.53,0.24], [2.66,0.28,0.32], [-1.04,-0.82,0.33], [-2.71,3.55,0.61],
    [0.35,5.97,0.29], [-3.8,-3.65,0.42], [2.09,4.51,0.27], [0.46,-1.77,0.37]]) {
    place(x, z, r);
    for (let j = 0; j < 25; j++) {
      const a = rand() * 6.28, d = r * (0.81 + 2.46 * rand());
      place(x + Math.cos(a) * d, z + Math.sin(a) * d * 0.62, r * (0.038 + 0.37 * rand() ** 3));
    }
  }
  for (let i = 0; i < 4800; i++) {
    place(-2.1 + rand() * 7, rand() * 9 - 1.5, 0.003 + 0.024 * rand() ** 3);
  }
  // A broken ledge on each bend, projecting out of the turf.
  place(2.72,1.49,0.25);
  place(3.16,1.61,0.32);
  place(2.31,1.47,0.31);
  place(5.16,1.52,0.39);
  place(1.85,0.98,0.47);
  place(1.34,1.32,0.26);
  place(0.22,4.16,0.46);
  place(2.41,4.09,0.47);
  place(0.11,6.24,0.37);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aLight', new THREE.Float32BufferAttribute(light, 1));
  g.setAttribute('aStone', new THREE.Float32BufferAttribute(stone, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Below the turf, thick fractured ribs project into the gully. They
// stay outside the support mesh sampled by plants and settled petals.
//
// Each rib is a stack of beds of the same slate: a hand to a forearm thick, all
// dipping the same way into the hill, each broken off along its own straight
// breaks. So a bed stands a little proud of the one above or back from it, a
// corner is gone here and a sliver there, and a break may run down through
// several beds before the next one stops it. aRock is, for the shading: which
// bed (0..1, its own tone), how far down the bed's broken face (0 at its upper
// edge, 1 where it sits on the next), and how much the bed above covers it.
const RIBS = [
  // Centre, height of the buried shoulder, two radii and outward lean.
  [.06,-8.69, .83,.65,1.05,.17], [.18,-7.68,.62,.54,.73,.22],
  [.32,-6.94, .45,.53,.48,.11], [.46,-8.29,.12,.57,.82,.22],
  [.61,-7.71,-.38,.49,.54,.18], [.63,-9.21,-.52,.66,.82,.22],
  [.51,-6.98,-.97,.76,.65,.38], [1.02,-8.65,-1.43,.65,.68,.3],
  [1.04,-7.79,-1.75,.88,.75,.32], [1.34,-8.28,-2.26,.73,.73,.28],
  [.35,-6.25,.52,.43,.66,.12], [.44,-6.52,-.03,.53,.49,.23],
  [.32,-7.36,.89,.43,.57,.19,.73], [.49,-6.55,.82,.38,.55,.21,.71],
  [.58,-5.95,.69,.39,.53,.15,.58], [.65,-5.51,.48,.34,.38,.12,.72],
  [.57,-5.14,.67,.31,.42,.24,.87], [.64,-4.68,.53,.34,.55,.14,.86],
  [.71,-4.56,.21,.42,.41,.21,.91], [.83,-5.32,-.08,.39,.51,.22,1.16],
  [.41,-6.98,.99,.29,.46,.09,.58], [.53,-6.24,.93,.27,.41,.11,.45],
  [.61,-5.39,.83,.24,.61,.11,.51], [.66,-4.43,.78,.31,.67,.06,.72],
  [.72,-3.73,.85,.28,.47,.09,.69], [.85,-3.63,.46,.34,.52,.09,.82],
];
export function cliffRocks() {
  const pos = [], rock = [], idx = [], rand = mulberry32(1747);
  // what is left of a convex outline on the near side of a straight break (nx u + ny v <= c)
  const clip = (poly, nx, ny, c) => {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i+1) % poly.length];
      const da = nx*a[0] + ny*a[1] - c, db = nx*b[0] + ny*b[1] - c;
      if (da <= 0) out.push(a);
      if (da * db < 0) { const t = da / (da-db); out.push([a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t]); }
    }
    return out;
  };
  const within = (poly, u, v) => {
    if (!poly) return false;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i+1) % poly.length];
      if ((b[0]-a[0]) * (v-a[1]) - (b[1]-a[1]) * (u-a[0]) < -1e-6) return false;
    }
    return true;
  };
  const reach = (poly, nx, ny) => poly.reduce((m, p) => Math.max(m, nx*p[0] + ny*p[1]), -1e9);
  for (const [x,z,y,rx,rz,lean,thickness] of RIBS) {
    // the block the rib was before it weathered: a square cut by five to seven breaks
    let block = [[-1.3,-1.3], [1.3,-1.3], [1.3,1.3], [-1.3,1.3]];
    const breaks = 5 + Math.floor(rand() * 3), turn = rand() * 6.283;
    for (let k = 0; k < breaks; k++) {
      const a = turn + (k + .7*rand()) * 6.283 / breaks;
      block = clip(block, Math.cos(a), Math.sin(a), .8 + .28*rand());
    }
    // how wide it is at each depth below its top: a shoulder, a waist where it has
    // split, and the long body below (the thin ones are wedges that taper away)
    const split = .33 + .76*rand();
    const profile = thickness
      ? [[0,.54], [.08,.83], [thickness*.36,1], [thickness*.67,.91], [thickness,.69], [thickness*1.8,.28]]
      : [[0,.75], [.15,1], [split-.058,.97], [split,.75], [split+.24,.87], [4,.94]];
    const wide = (d) => {
      let k = 0;
      while (k < profile.length-2 && d > profile[k+1][0]) k++;
      const a = profile[k], b = profile[k+1];
      return a[1] + (b[1]-a[1]) * Math.min(1, Math.max(0, (d-a[0]) / (b[0]-a[0])));
    };
    const foot = profile[profile.length-1][0];
    // the whole rib has settled a little out of the dip of the hill, and no two of
    // its beds part along quite the same plane
    const dipX = .24 + .09*(rand()-.5), dipZ = .13 + .09*(rand()-.5);
    let chips = [], above = null, tiltX = 0, tiltZ = 0;
    for (let d = 0; d < foot - .02;) {
      // thin beds and a massive one now and then (coarser far down, where the cloud has it)
      let th = .04 + .2 * rand() ** 2.4;
      if (rand() < .14) th = .28 + .27*rand();
      const deep = d > 2.3;
      if (deep) th *= 3;
      const d1 = Math.min(foot, d + th), tone = rand();
      const give = Math.min(1, Math.max(0, (d1-d-.014) / .05));
      const nextX = .034*(rand()-.5)*give, nextZ = .034*(rand()-.5)*give;
      // the breaks this bed keeps from the one above, and its own; now and then half of it is gone
      chips = chips.filter(() => rand() < .55);
      for (let k = rand() < .5 ? 1 : rand() < .3 ? 2 : 0; k > 0; k--) chips.push([rand() * 6.283, .6 + .32*rand()]);
      if (rand() < .1) chips.push([rand() * 6.283, .2 + .3*rand()]);
      let bed = block;
      for (const [a, keep] of chips) {
        const nx = Math.cos(a), ny = Math.sin(a);
        bed = clip(bed, nx, ny, keep * reach(block, nx, ny));
      }
      if (bed.length < 3) { d = d1; tiltX = nextX; tiltZ = nextZ; continue; }
      // it has slipped a little on the one below, and turned, and may stand back
      let s = wide((d+d1) / 2) * (1 + .08*(rand()-.5));
      if (rand() < .26) s *= .79 + .11*rand();
      const spin = .13 * (rand()-.5), cs = Math.cos(spin), sn = Math.sin(spin);
      const du = .07*(rand()-.5), dv = .07*(rand()-.5);
      bed = bed.map(([u,v]) => [s*(u*cs - v*sn) + du, s*(u*sn + v*cs) + dv]);
      const cu = bed.reduce((m,p) => m + p[0], 0) / bed.length, cv = bed.reduce((m,p) => m + p[1], 0) / bed.length;
      // a break is not one ruled line: it follows the joints, so it runs straight for a
      // hand or an arm's length, then steps back the width of a finger or stands proud,
      // and the foot of the bed is not quite under its edge
      const rim = [], base = [], grain = deep ? 3 : 1, swell = Math.min(.075, .16*Math.min(rx, rz));
      for (let i = 0; i < bed.length; i++) {
        const a = bed[i], b = bed[(i+1) % bed.length];
        const eu = (b[0]-a[0]) * rx, ev = (b[1]-a[1]) * rz, run = Math.hypot(eu, ev);
        const ou = run > 0 ? ev / run / rx : 0, ov = run > 0 ? -eu / run / rz : 0;
        // (nor is a face one plane: over an arm's length it bellies out and falls back by
        // the width of a hand, much as the bed above it does, and it leans as it goes down)
        const at = (t, out, under) => {
          const u = a[0] + (b[0]-a[0])*t, v = a[1] + (b[1]-a[1])*t;
          const mx = rx*u, mz = rz*v, k = 3*x + 5*z;
          out += swell * (.6*Math.sin(5.6*mx + 4.1*mz + 9*d + k) + .4*Math.sin(12.9*mx - 9.3*mz + 14*d + 2.3*k));
          under += Math.min(swell, .35*(d1-d)) * Math.sin(4.3*mx - 6.7*mz + 7*d1 + 1.7*k);
          rim.push([u + ou*out, v + ov*out]);
          base.push([u + ou*(out+under), v + ov*(out+under)]);
        };
        at(0, 0, -.003);
        const gap = .004 / Math.max(run, .02);
        for (let t = 0; t < 1 - 3*gap;) {
          const t1 = Math.min(1, t + grain * (.07 + .4 * rand() ** 1.5) / Math.max(run, .02));
          const kind = rand();
          const out = kind < .5 ? .005*(rand()-.5) : kind < .86 ? -.006 - .03*rand() : .004 + .012*rand();
          const under = .012*(rand()-.5) - .003;
          if (t1 - t > 3*gap) { at(t + gap, out, under); at(t1 - gap, out, under); }
          t = t1;
        }
      }
      const start = pos.length / 3, n = rim.length;
      const put = (u, v, depth, slopeX, slopeZ, seam, cover) => {
        const px = rx*u, pz = rz*v;
        pos.push(x + px + lean*depth, y - depth - (dipX+slopeX)*px + (dipZ+slopeZ)*pz, z + pz + .084*depth);
        rock.push(tone, seam, cover);
      };
      // its upper face, the worn edge of that, and the broken face below
      put(cu, cv, d, tiltX, tiltZ, 0, above ? 1 : 0);
      const bevel = Math.min(.011, .3 * (d1-d));
      for (const [u,v] of rim) put(cu + .972*(u-cu), cv + .972*(v-cv), d, tiltX, tiltZ, 0, within(above, cu + .93*(u-cu), cv + .93*(v-cv)) ? 1 : 0);
      for (const [u,v] of rim) put(u, v, d + bevel, tiltX, tiltZ, .08, within(above, u, v) ? 1 : 0);
      for (const [u,v] of base) put(u, v, d1, nextX, nextZ, 1, within(above, u, v) ? .6 : .25);
      for (let i = 0; i < n; i++) {
        const j = (i+1) % n, a = start+1+i, b = start+1+j;
        idx.push(start, b, a, a, b, b+n, a, b+n, a+n, a+n, b+n, b+2*n, a+n, b+2*n, a+2*n);
      }
      above = bed;
      d = d1; tiltX = nextX; tiltZ = nextZ;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(pos.length/3).fill(.51),1));
  g.setAttribute('aRock', new THREE.Float32BufferAttribute(rock,3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}


// Bin the upward faces of the ground, stones and existing roots. A fallen
// petal rests on the actual triangle, even on the far side of a stone.
export function surfaces(geometries, map) {
  const bins = new Map(), rand = mulberry32(7112), moss = [];
  const key = (x, z) => Math.floor(x * 4) + Math.floor(z * 4) * 1024;
  for (const g of geometries) {
    if (!g) continue;
    const pos = g.attributes.position.array, index = g.index.array;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i] * 3, b = index[i+1] * 3, c = index[i+2] * 3;
      const x = pos[a], y = pos[a+1], z = pos[a+2];
      if (y > 3.37 || y < -0.6 || Math.abs(x) > 17 || Math.abs(z) > 16) continue;
      const u = pos[b] - x, v = pos[b+2] - z, m = pos[c] - x, n = pos[c+2] - z, d = u * n - v * m;
      if (Math.abs(d) < 1e-7) continue;
      const p = pos[b+1] - y, q = pos[c+1] - y;
      const face = { x, y, z, u, v, m, n, d, dx: (n*p - v*q) / d, dz: (u*q - m*p) / d };
      const x0 = Math.floor(4 * (x + Math.min(0,u,m))), x1 = Math.floor(4 * (x + Math.max(0,u,m)));
      const z0 = Math.floor(4 * (z + Math.min(0,v,n))), z1 = Math.floor(4 * (z + Math.max(0,v,n)));
      for (let j = z0; j <= z1; j++) for (let k = x0; k <= x1; k++) {
        const id = j * 1024 + k;
        if (!bins.has(id)) bins.set(id, []);
        bins.get(id).push(face);
      }
    }
  }
  function surface(x, z) {
    let y = -100, dx = 0, dz = 0;
    for (const f of bins.get(key(x, z)) ?? []) {
      const a = x - f.x, b = z - f.z;
      const u = (a * f.n - b * f.m) / f.d, v = (b * f.u - a * f.v) / f.d;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const h = f.y + a * f.dx + b * f.dz;
      if (h > y) { y = h; dx = f.dx; dz = f.dz; }
    }
    return { y, dx, dz };
  }
  // Root caps and the seams between stones carry overlapping cushions.
  // Sample the actual surface around each one so the edge disappears
  // into the rock. Tiny tapered shoots break up the skyline of the mat.
  const index = [];
  function cushion(x,z,y,slope,depth,r,shade) {
    const sides = 13, start = moss.length / 6;
    const rise = r * (0.11 + 0.15 * shade), turn = rand() * 6.28;
    const spread = 0.6 + rand() * 0.48;
    function place(u,v,crown) {
      const py = y + u * slope + v * depth;
      const ground = surface(x+u,z+v).y;
      const top = Math.min(py + rise * crown, ground + rise * (0.44 + crown));
      return Math.max(py - 0.36 * r, top);
    }
    moss.push(x,y + rise,z,shade,1,0);
    for (let j = 0; j < sides; j++) {
      const a = turn + 6.283 * j / sides, w = r * (0.81 + 0.39 * rand());
      const u = w * Math.cos(a), v = w * spread * Math.sin(a);
      const i = start + 1 + 2 * j, n = start + 1 + 2 * ((j+1) % sides);
      moss.push(x + u*0.71,place(u*0.71,v*0.71,0.72),z + v*0.71,shade,0.64,0,
        x+u,place(u,v,-0.38),z+v,shade,0,0);
      index.push(start,n,i, i,n,n+1, i,n+1,i+1);
    }
    if (z < -5.7 || x < -4.8) return;
    for (let j = 0; j < 142; j++) {
      const a = rand() * 6.283, d = 0.94 * Math.sqrt(rand());
      const u = Math.cos(a) * r * d, v = Math.sin(a) * r * d * spread;
      const crown = 1 - d*d, h = place(u,v,crown), k = moss.length / 6;
      const l = 0.003 + rand() * 0.009, w = 0.0016;
      const s = Math.sin(13*a)*w, c = Math.cos(13*a)*w;
      moss.push(x+u-s,h-0.006,z+v-c,shade,crown,0, x+u+s,h-0.006,z+v+c,shade,crown,0,
        x+u+l*0.36,h+l,z+v+l*0.14,shade,crown,rand());
      index.push(k,k+1,k+2);
    }
  }
  for (let j = 0; j < 86000; j++) {
    const x = rand() * 17 - 10, z = rand() * 20 - 12;
    const h = heightAt(x,z), { y, dx, dz } = surface(x,z);
    if (h < 0.45 || y-h > 0.95 || y-h < -0.04 || dx*dx + dz*dz > 1.79) continue;
    const raised = y-h > 0.029, crop = map.growth(x,z);
    if (raised) map.cast(x,z,y-h,0.088,false,true);
    const m = fbm2(x * 4.5, z * 4.5 + 8) + 0.4 * fbm2(x,z);
    const grow = raised ? (z < -4 ? 0.43 : 0.296) : crop > 0.24 && crop < 0.56 ? 0.28 : 0.027;
    if ((crop < 0.12 && !raised) || rand() > grow * smoothstep(0.55,0.84,m)) continue;
    cushion(x,z,y,dx,dz,0.027 + rand() * (raised ? 0.094 : 0.073),m);
  }
  const geometry = new THREE.BufferGeometry(), buf = new THREE.InterleavedBuffer(new Float32Array(moss), 6);
  geometry.setIndex(index);
  geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(buf, 3, 0));
  geometry.setAttribute('aMoss', new THREE.InterleavedBufferAttribute(buf, 3, 3));
  geometry.computeVertexNormals();
  return { surface, geometry };
}
