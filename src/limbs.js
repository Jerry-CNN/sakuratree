import * as THREE from 'three';

// The main limbs of the tree, traced from the painting. Each limb is a centre
// line in the painting's own pixels (2000 x 1090) with the width it has there.
// Seen from the camera the scene was composed for, a traced point lands on the
// same pixel again; only its depth is invented: `z` is how far, in metres, the
// limb ends in front of (+) or behind (-) the bole.
const REF_W = 2000, REF_H = 1090;
const LIMBS = [
  { name: 'L1', w: [39, 9], z: 1.6, pts: [[668, 618], [575, 582], [490, 560], [405, 536], [325, 502], [245, 472], [170, 452]] },
  { name: 'L1a', parent: 'L1', w: [18, 6], z: 0.4, pts: [[440, 546], [410, 490], [372, 442], [332, 402], [292, 372]] },
  { name: 'L1b', parent: 'L1', w: [13, 5], z: 2.6, pts: [[330, 504], [292, 452], [252, 422]] },
  { name: 'L2', w: [23, 6], z: 3.2, pts: [[672, 655], [570, 642], [485, 646], [410, 650], [340, 640], [272, 612]] },
  { name: 'C1', w: [32, 8], z: 2.4, pts: [[650, 610], [590, 560], [562, 500], [545, 445], [520, 395], [490, 348], [460, 300]] },
  { name: 'C2', w: [29, 8], z: -2.8, pts: [[680, 604], [628, 540], [606, 480], [608, 420], [626, 360], [640, 300], [632, 240]] },
  { name: 'C3', w: [40, 9], z: 0.6, pts: [[706, 612], [716, 530], [708, 450], [722, 370], [746, 296], [762, 226], [772, 156]] },
  { name: 'C3a', parent: 'C3', w: [16, 6], z: 2.4, pts: [[718, 368], [684, 308], [652, 256]] },
  { name: 'R1', w: [34, 8], z: -2.2, pts: [[742, 606], [798, 528], [836, 462], [862, 400], [882, 340], [912, 282]] },
  { name: 'R1a', parent: 'R1', w: [16, 6], z: -0.6, pts: [[838, 458], [892, 440], [942, 412], [992, 382]] },
  { name: 'R2', w: [37, 9], z: 2.2, pts: [[756, 622], [850, 568], [912, 532], [972, 502], [1032, 472], [1092, 442]] },
  { name: 'R2a', parent: 'R2', w: [14, 6], z: 3.6, pts: [[912, 532], [952, 560], [1002, 572]] },
  { name: 'R3', w: [22, 5], z: -1.4, pts: [[758, 664], [868, 646], [930, 632], [990, 612], [1050, 600], [1112, 580]] },
  { name: 'R3a', parent: 'R3', w: [9, 4], z: -0.4, pts: [[930, 632], [958, 598], [1000, 572]] },
  { name: 'R3b', parent: 'R3', w: [7, 3], z: -2.2, pts: [[1012, 606], [1044, 634], [1078, 642]] },
  { name: 'R4', w: [15, 4], z: 3.0, pts: [[752, 700], [840, 700], [900, 690], [950, 666]] },
  { name: 'R4a', parent: 'R4', w: [7, 3], z: 3.8, pts: [[880, 694], [906, 660], [928, 628]] },
  // not in the painting: limbs that reach toward and away from the viewer, so the
  // crown has depth. They are buried in blossom from where the painting looks.
  { name: 'B1', w: [32, 8], z: -6.0, pts: [[690, 606], [660, 520], [640, 440], [610, 370]] },
  { name: 'B2', w: [32, 8], z: -6.4, pts: [[726, 606], [770, 520], [800, 440], [840, 360]] },
  { name: 'F1', w: [29, 8], z: 5.2, pts: [[700, 612], [690, 540], [672, 470], [650, 400]] },
  { name: 'F2', w: [25, 8], z: 5.0, pts: [[730, 616], [780, 556], [830, 500], [880, 450]] },
];

// The outline of the whole crown in the painting, clockwise from its left tip.
const CROWN = [
  [60, 478], [110, 400], [200, 292], [330, 200], [480, 112], [600, 80], [760, 50], [860, 118], [950, 170], [1050, 250],
  [1190, 400], [1232, 560], [1196, 664], [1106, 738], [976, 770], [866, 766], [806, 720], [760, 690], [660, 690],
  [610, 708], [530, 722], [430, 705], [310, 680], [210, 625], [110, 560],
];

// Points filling the painted crown: each lies somewhere inside its outline as the
// composition camera sees it, deeper into the picture (and further out of it) the
// further it is from the outline's edge. `edge` is that distance in metres.
export function traceCrown({ cam, pitch, hfov, planeZ, rand, count = 9000 }) {
  const f = REF_W / 2 / Math.tan(hfov / 2);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const q of CROWN) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
  const out = [];
  for (let i = 0; i < count; i++) {
    const px = x0 + (x1 - x0) * rand(), py = y0 + (y1 - y0) * rand();
    let inside = false, d = Infinity;
    for (let a = 0, b = CROWN.length - 1; a < CROWN.length; b = a++) {
      const ax = CROWN[a][0], ay = CROWN[a][1], bx = CROWN[b][0], by = CROWN[b][1];
      if ((ay > py) !== (by > py) && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
      const t = Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
      d = Math.min(d, Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)));
    }
    if (!inside) continue;
    const depth0 = (planeZ - cam.z) / ((-(py - REF_H / 2) / f) * sp - cp);
    const edge = (d * depth0) / f;
    const half = Math.min(5.6, 0.9 + edge * 1.15);
    // more of the crown stands behind the bole than in front of it
    const z = planeZ + half * (rand() * 1.75 - 1);
    const x = (px - REF_W / 2) / f, y = -(py - REF_H / 2) / f;
    const t = (z - cam.z) / (y * sp - cp);
    out.push({ p: new THREE.Vector3(cam.x + x * t, cam.y + (y * cp + sp) * t, z), edge });
  }
  return out;
}

export function traceLimbs({ cam, pitch, hfov, planeZ, sway = 0.26 }) {
  const f = REF_W / 2 / Math.tan(hfov / 2);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  // the point on the ray through painting pixel (px, py) that lies at world depth z
  const unproject = (px, py, z) => {
    const x = (px - REF_W / 2) / f, y = -(py - REF_H / 2) / f;
    const t = (z - cam.z) / (y * sp - cp);
    return { p: new THREE.Vector3(cam.x + x * t, cam.y + (y * cp + sp) * t, z), depth: t };
  };
  const done = new Map();
  const out = [];
  for (const L of LIMBS) {
    const parent = L.parent ? done.get(L.parent) : null;
    // where on its parent this limb leaves: the parent sample nearest its first point
    let z0 = 0, s0 = 0;
    if (parent) {
      let best = Infinity;
      for (const q of parent.samples) {
        const d = Math.hypot(q.px - L.pts[0][0], q.py - L.pts[0][1]);
        if (d < best) { best = d; z0 = q.z; s0 = q.s; }
      }
    }
    const curve2 = new THREE.CatmullRomCurve3(L.pts.map((q) => new THREE.Vector3(q[0], q[1], 0)), false, 'centripetal');
    const N = Math.max(8, Math.round(curve2.getLength() / 9));
    const samples = [];
    let s = s0;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const q = curve2.getPoint(u);
      const z = z0 + (L.z - z0) * u * u * (3 - 2 * u);
      const { p, depth } = unproject(q.x, q.y, planeZ + z);
      if (i) s += p.distanceTo(samples[i - 1].p);
      // thick where it leaves the bole, slimming fast, then a long slow taper
      const w = L.w[1] + (L.w[0] - L.w[1]) * Math.pow(1 - u, 1.7);
      samples.push({ p, px: q.x, py: q.y, z, s, r: (0.5 * w * depth) / f });
    }
    done.set(L.name, { samples });
    out.push({ name: L.name, child: !!parent, samples });
  }
  // Old wood does not run in clean arcs: each limb wanders off its traced line
  // in slow bends and quicker kinks, more the further out it gets.
  out.forEach((l, li) => {
    const n = l.samples.length;
    const ph = [1.7 + li * 2.3, 4.1 + li * 1.3, 0.6 + li * 3.1, 2.9 + li * 0.7];
    const side = new THREE.Vector3(), up = new THREE.Vector3(), dir = new THREE.Vector3();
    for (let i = 1; i < n; i++) {
      const q = l.samples[i], u = i / (n - 1);
      dir.subVectors(l.samples[Math.min(i + 1, n - 1)].p, l.samples[i - 1].p).normalize();
      side.set(-dir.y, dir.x, 0).normalize();
      up.set(0, 0, 1);
      const amp = (0.1 + 0.3 * u) * Math.min(1, i / 3);
      const a = Math.sin(q.s * 1.1 + ph[0]) * 0.6 + Math.sin(q.s * 2.7 + ph[1]) * 0.4;
      const b = Math.sin(q.s * 0.9 + ph[2]) * 0.6 + Math.sin(q.s * 2.3 + ph[3]) * 0.4;
      q.p.addScaledVector(side, a * amp).addScaledVector(up, b * amp);
      q.r *= 1 + 0.12 * Math.sin(q.s * 3.3 + ph[1]) * (1 - u);
    }
  });
  const far = Math.max(...out.map((l) => l.samples[l.samples.length - 1].s));
  return out.map((l) => ({
    name: l.name,
    child: l.child,
    pts: l.samples.map((q) => q.p),
    rad: l.samples.map((q) => q.r),
    flex: l.samples.map((q) => sway * Math.pow(q.s / far, 1.5)),
  }));
}
