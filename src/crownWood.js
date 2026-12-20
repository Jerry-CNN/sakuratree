import * as THREE from 'three';
import { mulberry32, smoothstep } from './noise.js';

const V = THREE.Vector3;
const lerp = THREE.MathUtils.lerp;

// A second skeleton for the film. Original point identities are the keys:
// the growth walk and the grid of sun blockers still see the untouched trace.
export function crownWood(seed, addBough, wind) {
  const rand = mulberry32(seed * 157 + 31);
  const joints = new Map(), limbs = new Map(), buds = [], paths = [];
  const pads = new Map();
  const count = { third: 0, fourth: 0, spurs: 0, leaders: 0, tips: 0, sprays: 0 };
  const knot = (p, flex, r) => ({ p, flex, r });

  function limb(L, pts, flex, rad) {
    // On the painting a kink can double back in a single sample. Fair the
    // affected stretch in 3D from both sides, keeping the old, slower bends.
    const last = pts.length - 1;
    for (let pass = 0; pass < 3; pass++) {
      const src = pts.slice();
      for (let i = 1; i < last; i++) {
        const a = src[i].clone().sub(src[i-1]), b = src[i+1].clone().sub(src[i]);
        const turn = a.clone().normalize().dot(b.clone().normalize());
        const w = .8 * (1 - smoothstep(.35, .94, turn));
        if (w) pts[i] = src[i].clone().addScaledVector(b.sub(a), .5 * w);
      }
      // At the cut end the old lateral offset can be longer than the
      // last internode. Continue the preceding tangent through the bend.
      const tip = src[last].clone().sub(src[last-1]);
      const lead = src[last-1].clone().sub(src[last-3]).multiplyScalar(.5);
      const d = lead.clone().normalize().dot(tip.clone().normalize());
      if (d < .6) pts[last] = src[last-1].clone().add(lead.lerp(tip, .25));
    }
    let attachment = null;
    if (L.child) {
      const parent = limbs.get(L.name.slice(0, -1));
      const root = parent.reduce((a, b) => b.p.distanceToSquared(pts[0]) < a.p.distanceToSquared(pts[0]) ? b : a);
      attachment = root.p;
      const offset = root.p.clone().sub(pts[0]);
      for (let i = 0; i < 5; i++) {
        const w = 1 - smoothstep(0, 5, i);
        pts[i] = pts[i].clone().addScaledVector(offset, w);
        flex[i] += w * (root.flex - L.flex[0]);
      }
    }
    let bend;
    // The old F1 tracing ends just where its continuation turns outwards.
    // Carry the turn back into the last five rings on the near side.
    if (L.name === 'F1') {
      const start = pts[last-5];
      bend = new THREE.CubicBezierCurve3(start,
        start.clone().add(new V(-.21,.38,.35)),
        pts[last].clone().add(new V(-.23,-.25,-.05)),
        pts[last].clone().add(new V(.36,.07,-.1)));
    }
    // R4's cut used to turn straight up in the gap below the canopy.
    // Let it run out and back into the neighbouring spray instead.
    if (L.name === 'R4') {
      const start = pts[last-5];
      bend = new THREE.CubicBezierCurve3(start,
        start.clone().add(new V(.42,-.07,.33)), start.clone().add(new V(.57,.27,.38)),
        start.clone().add(new V(.92,.38,.14)));
      for (let i = 1; i <= 5; i++) rad[last-5+i] = lerp(rad[last-5], .016, i/5);
    }
    if (bend) for (let i = 1; i <= 5; i++) pts[last-5+i] = bend.getPointAt(i/5);
    const line = pts.map((p, i) => {
      const q = knot(p, flex[i], rad[i]);
      joints.set(L.pts[i], q);
      return q;
    });
    limbs.set(L.name, line);
    for (let i = 5; i < last; i += 5) bud(line[i], rad[i], line[i-2]);
    bud(line[last], rad[last], line[last-2], L.name === 'R4');
    // Intermediate rings belong only to the bark mesh. The original knots
    // above still serve as exact sites for growing the daughter branches.
    if (bend) for (let i = last; i > last-5; i--) {
      pts.splice(i, 0, bend.getPointAt((i-last+4.5)/5));
      rad.splice(i, 0, (rad[i-1]+rad[i])*.5);
      flex.splice(i, 0, (flex[i-1]+flex[i])*.5);
    }
    wind?.branch(pts, rad, attachment);
  }

  function branch(start, pts, flex, depth, rad) {
    const root = joints.get(start);
    const delta = root.p.clone().sub(start);
    // The growth walk is attracted back towards the middle at the crown
    // boundary. Ease an exposed U-turn into the pad behind it, letting the
    // finer shoots come forward to the pad instead of looping back in front.
    const last = pts.length - 1;
    const lead = pts[1].clone().sub(start).normalize();
    const end = pts[last].clone().sub(pts[last-1]).normalize();
    const curl = depth === 2 ? 1 - smoothstep(.1, .8, lead.dot(end)) : 0;
    const line = pts.map((p, i) => {
      if (!i) return root;
      const w = 1 - smoothstep(0, 3, i);
      const q = knot(p.clone().addScaledVector(delta, w), flex[i] + (root.flex - flex[0])*w);
      if (curl) {
        const t = i / last;
        q.p.lerp(root.p.clone().lerp(pts[last], t), .53 * curl);
        q.p.z -= .7 * curl * Math.sin(Math.PI * t);
      }
      joints.set(p, q);
      return q;
    });
    for (let i = 1; i <= last; i++) {
      line[i].dir = line[i].p.clone().sub(line[i-1].p).normalize();
    }
    wind?.branch(line.map(q => q.p), rad);
    return line;
  }

  function bud(q, r, prev, fine = false) {
    if (r >= .035 || fine) buds.push({ ...q, r, dir: q.p.clone().sub(prev.p).normalize(), children: [] });
  }

  function twig(line, rad, depth) {
    const r = Math.min(depth === 3 ? .022 : .01, rad[0] * (depth === 3 ? .72 : .48));
    const end = depth === 3 ? .0115 : .0045;
    // Keep every attachment as an actual sample of the interpolating spline.
    const curve = new THREE.CatmullRomCurve3(line.map(q => q.p), false, 'centripetal');
    const last = line.length - 1, path = [];
    for (let i = 0; i <= last; i++) {
      const q = line[i], radius = lerp(r, end, i/last);
      if (i && i < last && depth === 3 && i % 2 === 0) bud(q, radius, line[i-1], true);
      path.push(knot(q.p, q.flex, radius));
      if (i === last) break;
      for (let j = 1; j < 3; j++) {
        const t = (i + j/3) / last;
        const p = curve.getPoint(t);
        wind?.follow(p, line[i+1].p);
        path.push(knot(p, lerp(q.flex, line[i+1].flex, j/3), lerp(r, end, t)));
      }
    }
    paths.push(path);
    // Children finish first. Preserve enough wood where a tapered parent
    // carries a pair of daughters, even if that was its last live point.
    line[0].forkRadius = Math.max(line[0].forkRadius || 0, 1.18 * r);
    if (depth === 3) count.third++;
    else count.fourth++;
  }

  // Depart along the mother branch, then let the load pull the shoot down.
  // The bend is normal to the chord even on nearly vertical pendants.
  function shoot(a, b, radius) {
    const axis = b.p.clone().sub(a.p), length = axis.length();
    axis.normalize();
    const parent = a.dir || axis;
    const outward = parent.clone().addScaledVector(axis, -parent.dot(axis));
    const side = Math.abs(axis.y) > .84 ? new V(1, -axis.x/axis.y, 0) : new V(-axis.z, 0, axis.x);
    side.normalize();
    const bow = (side.dot(outward) < 0 ? -1 : 1) * (.105 + rand()*.12);
    const rise = new V(0,1,0).addScaledVector(axis, -axis.y);
    const takeoff = axis.clone().multiplyScalar(.52).addScaledVector(outward, 1.2).normalize();
    const p1 = a.p.clone().addScaledVector(takeoff, length*.43);
    const p2 = b.p.clone().addScaledVector(axis, -length*.36)
      .addScaledVector(side, length*bow).addScaledVector(rise, length*(.14 + .16*rand()));
    // The heavier low forks grow past their load before turning back
    // underneath it. Leave room for the shorter lateral on the inside.
    const sweep = smoothstep(.018,.025,b.r) * (1 - smoothstep(5.2,5.85,b.p.y));
    p1.y -= length*.09*sweep;
    p2.addScaledVector(parent, length*.32*sweep);
    const curve = new THREE.CubicBezierCurve3(a.p, p1, p2, b.p);
    const n = Math.max(5, Math.ceil(length*11));
    const line = [knot(a.p, a.flex, radius)];
    for (let i = 1; i < n; i++) {
      const t = i / n, h = Math.sin(Math.PI*t)**2 * length;
      const p = curve.getPoint(t).addScaledVector(side, .028*h*Math.sin(6*t + 10*bow));
      p.addScaledVector(rise, .015*h*Math.sin(9*t + 2));
      line.push(knot(p, lerp(a.flex, b.flex, t), lerp(radius, b.r, t)));
    }
    line.push(b);
    b.dir = b.p.clone().sub(line[n-1].p).normalize();
    wind?.shoot(line);
    // Keep full bark, relief and depth on broad shared limbs. Only switch
    // to filtered strokes as the forks get down to a few pixels across.
    if (b.r >= .024 && length > .18) addBough(line);
    else paths.push(line);
  }

  function pad(c, r) {
    const tip = knot(new V(c.x,c.y,c.z), c.flex, r);
    pads.set(c, { tip, stems: [] });
    return tip;
  }

  function spur(q, c) {
    // The flower pad was jittered off its growth node by up to 30 cm.
    shoot(q, pad(c, .004), .007);
    count.spurs++;
  }

  // Assign the loose pads to live boughs in space. Prefer similar wind
  // travel so the stem need not stretch when the gust crosses a fork.
  function fill(clusters) {
    const ray = new V();
    for (const c of clusters) {
      const tip = pad(c, .006);
      let best, score = Infinity;
      for (const b of buds) {
        ray.subVectors(tip.p, b.p);
        const distance = ray.lengthSq(), wind = 48*(b.flex - c.flex)**2;
        if (distance + wind >= score) continue;
        const forward = ray.normalize().dot(b.dir);
        const turn = Math.max(0, .68 - forward);
        // Prefer a shelf of low wood to a long drop from the tier above.
        const drop = Math.max(0, b.p.y - c.y - .6) * (1 - smoothstep(5.3, 6.3, c.y));
        const d = distance*(1 + .92*turn*turn + .59*ray.y**6) + wind + 1.5*drop*drop;
        if (d < score) { best = b; score = d; }
      }
      best.children.push(tip);
    }
    for (const b of buds) if (b.children.length) fork(b, b.children);
  }

  // A group shares a leader until its two most divergent shoots part.
  // Splitting by direction keeps nearby pads on the same side of the fork.
  function fork(base, tips) {
    if (tips.length === 1) {
      const r = Math.min(.72 * base.r, .014 + .003*smoothstep(.5, 1.6, base.p.distanceTo(tips[0].p)));
      tips[0].r = Math.min(tips[0].r, r*.8);
      shoot(base, tips[0], r);
      count.tips++;
      return;
    }
    const r = Math.min(.86 * base.r, .017 * Math.sqrt(tips.length));
    const rays = tips.map(t => t.p.clone().sub(base.p).normalize());
    let a = 0, b = 1, dot = 2;
    for (let i = 0; i < tips.length; i++) for (let j = i+1; j < tips.length; j++) {
      const d = rays[i].dot(rays[j]);
      if (d < dot) { dot = d; a = i; b = j; }
    }
    const left = [], right = [], centre = new V();
    let f = 0;
    tips.forEach((tip, i) => {
      const nearerA = i === a || (i !== b && rays[i].dot(rays[a]) > rays[i].dot(rays[b]));
      (nearerA ? left : right).push(tip);
      centre.add(tip.p);
      f += tip.flex;
    });
    let joint = base;
    if (dot > -.25) {
      const t = .24 + .25 * smoothstep(-.25, 1, dot);
      joint = knot(base.p.clone().lerp(centre.multiplyScalar(1/tips.length), t),
        lerp(base.flex, f/tips.length, t), r * .84);
      // Keep the first crotch of a weeping pair out beyond the collar.
      const load = smoothstep(.25,.8,base.p.y-centre.y) * (1-smoothstep(5.45,6.1,centre.y));
      joint.p.addScaledVector(base.dir, .09*load);
      joint.p.y -= .08*load;
      shoot(base, joint, r);
      count.leaders++;
    }
    fork(joint, left);
    fork(joint, right);
  }

  function spray(c, x, y, z, dir, len) {
    const { tip, stems } = pads.get(c), base = new V(x,y,z);
    const joint = wind?.spray(tip.p, base, dir, len);
    stems.push({ base, dir, len, joint });
    count.sprays++;
    return joint;
  }

  // A short flowering branch has alternate buds. Start with long sprays
  // following the shoot, then use spare buds along their curved bases.
  // All of these inner forks travel with the pad. Only the flower-bearing
  // part gains flex, following the original parabola from its very first bud.
  function flowerWood({ tip, stems }) {
    const sites = [tip], delta = new V();
    const low = 1 - smoothstep(5.55, 6.15, tip.p.y);
    for (const stem of stems) {
      const reach = delta.subVectors(stem.base, tip.p).normalize();
      stem.priority = .7*stem.len + .2*reach.dot(tip.dir) + .35*reach.dot(stem.dir);
    }
    stems.sort((a,b) => b.priority - a.priority);
    let order = 0;
    for (const { base, dir, len, joint } of stems) {
      let best = 0, score = Infinity;
      for (let i = 0; i < sites.length; i++) {
        const q = sites[i];
        delta.subVectors(base, q.p);
        const d = delta.length();
        delta.normalize();
        const cost = d + .09*(1-delta.dot(q.dir)) + .18*(1-delta.dot(dir));
        if (cost < score) { best = i; score = cost; }
      }
      const [a] = sites.splice(best, 1);
      const reach = delta.subVectors(base, a.p).length();
      delta.normalize();
      const p1 = a.p.clone().addScaledVector(a.dir, .23*reach).addScaledVector(delta,.14*reach);
      const p2 = base.clone().addScaledVector(dir, -.28*reach).addScaledVector(delta,-.08*reach);
      const curve = new THREE.CubicBezierCurve3(a.p, p1, p2, base);
      const pendant = low * smoothstep(.61, .84, len) * (1 - smoothstep(-.18, .07, dir.y));
      const main = order++ < 4;
      const width = lerp(main ? .0031 : .00235, .0056, pendant);
      const line = [knot(a.p, a.flex, main ? .00225 : .00125)];
      const n = main ? 5 : 3;
      for (let j = 1; j < n; j++) {
        const t = j/n, q = knot(curve.getPoint(t), tip.flex, line[0].r);
        wind?.follow(q.p, tip.p);
        q.dir = curve.getTangent(t);
        sites.push(q);
        line.push(q);
      }
      for (let i = 0; i <= 4; i++) {
        const t = i/4, s = len*t;
        const p = base.clone().addScaledVector(dir, s);
        p.y -= .3*s*t;
        line.push({ p, flex: tip.flex + .05*s, r: lerp(width, .00125 + .001*pendant, t), joint });
      }
      paths.push(line);
    }
  }

  function geometry(canopyLight, debug) {
    for (const pad of pads.values()) flowerWood(pad);
    // Each segment has its own pair of end caps. Projection along a shoot
    // can then neither invert a join nor pull neighbouring segments apart.
    const n = paths.reduce((s, path) => s + path.length - 1, 0);
    const pos = new Float32Array(n*12), other = new Float32Array(n*12);
    const sway = new Float32Array(n*4), endSway = new Float32Array(n*4);
    const joint = wind && new Float32Array(n*4), endJoint = wind && new Float32Array(n*4);
    const radius = new Float32Array(n*4), light = new Float32Array(n*4);
    const index = new Uint32Array(n*6);
    let v = 0, k = 0;
    function pair(a, b) {
      const first = a.joint ?? wind?.index(a.p), last = b.joint ?? wind?.index(b.p);
      for (let side = -1; side <= 1; side += 2, v++) {
        pos[v*3] = a.p.x; pos[v*3+1] = a.p.y; pos[v*3+2] = a.p.z;
        other[v*3] = b.p.x; other[v*3+1] = b.p.y; other[v*3+2] = b.p.z;
        sway[v] = a.flex; endSway[v] = b.flex;
        if (wind) { joint[v] = first; endJoint[v] = last; }
        radius[v] = side * a.r; light[v] = a.light;
      }
    }
    for (const path of paths) {
      for (const q of path) q.light = canopyLight(q.p.x, q.p.y, q.p.z);
      for (let i = 1; i < path.length; i++) {
        index[k++] = v; index[k++] = v+1; index[k++] = v+2;
        index[k++] = v+2; index[k++] = v+3; index[k++] = v;
        pair(path[i-1], path[i]);
        pair(path[i], path[i-1]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aOther', new THREE.BufferAttribute(other, 3));
    g.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
    g.setAttribute('aEndSway', new THREE.BufferAttribute(endSway, 1));
    if (wind) {
      g.setAttribute('aJoint', new THREE.BufferAttribute(joint, 1));
      g.setAttribute('aEndJoint', new THREE.BufferAttribute(endJoint, 1));
    }
    g.setAttribute('aRadius', new THREE.BufferAttribute(radius, 1));
    g.setAttribute('aLight', new THREE.BufferAttribute(light, 1));
    if (debug) console.log('crown wood', JSON.stringify({ ...count, triangles: n*2 }));
    return g;
  }

  return { limb, branch, bud, twig, spur, fill, spray, geometry };
}
