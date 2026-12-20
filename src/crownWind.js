import * as THREE from 'three';
import { FILM, PRE_GAP, RETURN_SPEED, VORTEX, windAt, backAt, liftAt, rushAt, frontArrival } from './film.js';
import { WIND_DIR } from './materials.js';
import { smoothstep } from './noise.js';
import { TREE_XZ } from './terrain.js';

// The crown is a tree of hinges. A hinge turns the whole fork it carries,
// including the stems hidden in the blossom. Only the youngest shoots
// respond to the short eddies. Old wood takes longer to bend and unload.
// [free frequency in Hz, damping ratio] from scaffold to flowering spray.
const MODES = [[.49,.43], [.73,.44], [1.08,.41], [1.58,.38], [2.24,.36]];
const [wx, wz] = WIND_DIR;
const MIN = -29, BINS = 41, STRIDE = BINS * MODES.length * 3;
const WIDTH = 256; // hinges per row, two RGBA texels each
// The air that turns about the place the spiral stands passes the tree this way (storm.js: it
// goes round with the far side coming toward the hill), out of the seaward side of the crown.
const [sx, sz] = (() => {
  const ax = TREE_XZ.x - VORTEX.x, az = TREE_XZ.z - VORTEX.z, d = Math.hypot(ax, az);
  return [az / d, -ax / d];
})();
// From here on the flowers tremble with all of what their spray is doing, not only its lean down the wind.
const STIR_FROM = 29, STIR_FULL = 30.5;

// What the air does to the crown once the gust that came back has passed, at film time T and
// `a` metres along the wind, as shares of the full gust (the soundtrack reads the same numbers:
// tools/sound/cues.mjs).
// `column`: what the gust leaves behind it is rising air, and the crown is in it with the
// petals. It is borne up in the surge they climb in, and the column sways as it goes (`lean`,
// `veer`: -1 to 1), so the boughs ride up and the hanging sprays swing out and shake. (A spray
// that hangs straight down gives nothing to a lift along its own length: the sway moves it.)
// `round`: then that air begins to turn, and for as long as the spiral winds a wind goes round
// with it and through the tree: not steady, but in slow pulls that cross the crown one after
// another (`pull`: 0 to 1), no two alike, each letting the boughs come back before the next.
// It dies as the ribbon comes apart (`whirl`: 0 to 1).
export function crownStir(T, a, out = {}) {
  const local = T + (a - 5) / RETURN_SPEED, lift = liftAt(local), t = T + FILM.t0;
  // (the seaward half of the crown stands in the open and is no heavier than the rest:
  // without this it is the sunlit side alone that goes up)
  const open = 1 + .75*(1 - smoothstep(-13, -3, a));
  out.column = lift * (.08 + .37*lift*rushAt(local)) * open;
  out.lean = Math.sin(2.9*t - .15*a + .6*Math.sin(.7*t) + 2);
  out.veer = Math.sin(2.3*t - .11*a + 2.1);
  const wind = windAt(T);
  out.whirl = lift > 0 ? wind.vortex * wind.speed : 0;
  out.pull = .5 + .5*Math.sin(2.35*t - .19*a + .9*Math.sin(.53*t));
  out.round = out.whirl * (.07 + .42*out.pull*out.pull*(.76 + .24*Math.sin(1.07*t - .05*a + .4))) * open;
  return out;
}

// Integrate a unit load once per metre along the wind. A light shoot and
// its much heavier parent sample the same air with different inertia.
// Keeping the response in film time makes seeking and replay stateless.
// `stir`: the crown goes up with the rising air and sways while the spiral winds (false leaves it
// in the light air from the moment the gust that comes back has passed, as it was until cut 39).
function responses(stir) {
  const fps = FILM.fps, frames = Math.ceil(FILM.duration * fps) + 2;
  const field = new Float32Array(frames * STRIDE);
  const x = new Float64Array(STRIDE), v = new Float64Array(STRIDE);
  const modes = MODES.map(([hz, damping]) => {
    const w = 2 * Math.PI * hz;
    return { spring: w*w / fps, drag: Math.exp(-2*damping*w / fps) };
  });
  const force = new Float64Array(3), now = {};
  // Start before the fade so the opening breeze is already in motion.
  for (let i = -6 * fps; i < frames; i++) {
    const T = i / fps, t = T + FILM.t0;
    const wind = windAt(T), fp = wind.front + PRE_GAP;
    for (let j = 0; j < BINS; j++) {
      const a = MIN + j;
      const pre = wind.pre * (1 - smoothstep(fp - 5, fp + 3, a)) * smoothstep(fp - 30, fp - 14, a);
      const push = wind.crossing * (1 - smoothstep(wind.front - 5, wind.front + 3, a));
      const local = T + (a - 5) / RETURN_SPEED;
      const back = backAt(local);
      // Two long swells shared with the meadow. A quieter interval between
      // them lets a weighted tip finish its arc before the next breath.
      const swell = .5 + .32*Math.sin(.5*t - .16*a) + .18*Math.sin(.83*t - .31*a + 1.7);
      const drift = t - a*.27, run = t - a*.096, eddy = t - a*.18;
      const slow = Math.sin(1.34*drift + .47*Math.sin(.9*t)) + .42*Math.sin(2.23*drift + 1.1);
      const roll = Math.sin(3.04*run + .61*Math.sin(1.7*run)) + .53*Math.sin(5.1*run + 2.4);
      const fine = Math.sin(7.3*eddy + .82*Math.sin(2.65*t)) + .48*Math.cos(11.3*eddy + .9);
      // The leading edge catches the canopy from below. Briefly unload
      // behind it, then a longer, softer push as the petals stream out.
      const age = T - frontArrival(a);
      const crest = 1 - smoothstep(.23,.84,age);
      const wake = smoothstep(.91,1.77,age) * (1 - smoothstep(2.17,3.36,age));
      const load = pre + push*(.68 + .76*crest + .31*wake) - .82*back;
      const strength = pre + push + .82*back;
      const breeze = (.045 + .37*swell*swell + (.064 + .081*swell)*slow) * (1 - .65*strength);
      const along = breeze + load*(1 + .135*roll + .06*fine);
      const side = .11*Math.sin(.97*drift + 2.4) + .04*slow
                 + strength*(.15*Math.sin(2.6*run + 1.4) + .072*roll + .045*fine) - .27*push*crest;
      let up = .076*slow + .072*swell*Math.cos(1.84*drift)
             + (push + pre)*(.03 + .159*roll + .055*fine) + .54*push*crest + back*(.34 + .1*roll);
      force[0] = wx*along - wz*side;
      force[2] = wz*along + wx*side;
      if (!stir) up += liftAt(local)*(.042 + .075*wind.rush);
      else {
        const { column, lean, veer, round, whirl, pull } = crownStir(T, a, now);
        if (column > 0) {
          up += column * (1 + .5*lean + .3*roll + .12*fine);
          force[0] += column * (.5*veer + .14*roll);
          force[2] += column * (.42*lean - .1*fine);
        }
        if (round > 0) {
          const push = round * (1 + .135*roll + .06*fine);
          force[0] += sx*push;
          force[2] += sz*push;
          up += whirl * (.02 + .07*pull) * (1 + .2*roll);
        }
      }
      force[1] = up;
      for (let m = 0; m < modes.length; m++) {
        const { spring, drag } = modes[m];
        const base = 3 * (m * BINS + j);
        for (let axis = 0; axis < 3; axis++) {
          const k = base + axis;
          v[k] = drag * v[k] + (force[axis] - x[k]) * spring;
          x[k] += v[k] / fps;
        }
      }
    }
    if (i >= 0) field.set(x, i * STRIDE);
  }
  return field;
}

// Addresses are shared by the rings of a limb, the two ends of each
// subpixel stroke, the flowers on a spray, and the sun's depth pass.
export function crownWind({ stir = true } = {}) {
  const owners = new WeakMap();
  const parent = [0], pivot = [0,0,0], lever = [0,0,0], bin = [0], weight = [0], travel = [0];
  function index(point) {
    const id = owners.get(point);
    if (id === undefined) throw new Error('Unbound fork in the crown');
    return id;
  }
  function hinge(id, base, end, mode, bend) {
    const x = end.x-base.x, y = end.y-base.y, z = end.z-base.z;
    const d = Math.hypot(x,y,z);
    if (d < 1e-6) return id;
    // The upper rim is exposed, the heart sheltered. Air is deflected
    // around the crown, so a front reaches different tiers in succession.
    const side = wx*end.z - wz*end.x;
    const h = end.y - 10;
    const a = end.x*wx + end.z*wz - .30*h + .77*Math.sin(.5*side + .34*h);
    const sample = Math.max(0, Math.min(BINS - 1.001, a - MIN));
    // The hanging fringe is free to swing. Long leaders are already
    // carrying the deflection of many joints, and stiffen under tension.
    const fringe = 1 - smoothstep(7.1, 13.7, end.y);
    const edge = smoothstep(-8.5, -2, end.x*wx + end.z*wz);
    const exposure = .87 + .55*fringe + .38*edge + .115*Math.cos(.66*side - .38*h);
    const length = travel[id] + d;
    travel.push(length);
    const limit = mode === 4 ? .84 : 1 / (1 + (length / 13.7)**4);
    const k = .5 * bend * exposure * limit / d;
    pivot.push(base.x, base.y, base.z);
    lever.push(k*x, k*y, k*z);
    bin.push(3 * (mode*BINS + Math.floor(sample)));
    weight.push(sample - Math.floor(sample));
    return parent.push(id) - 1;
  }

  // A tight curve through a fork may have many more rings than hinges.
  // Carry intermediate rings on the segment whose end follows them.
  function branch(points, radii, root = points[0]) {
    let joint = root ? index(root) : 0;
    owners.set(points[0], joint);
    for (let i = 1; i < points.length; i++) {
      const base = points[i-1], tip = points[i];
      const radius = (radii[i-1] + radii[i]) * .5;
      const mode = radius > .16 ? 0 : radius > .068 ? 1 : radius > .024 ? 2 : 3;
      const bend = .004 + .013 / (1 + (radius/.125)**3) + .067 / (1 + (radius/.035)**2);
      joint = hinge(joint, base, tip, mode, base.distanceTo(tip)*bend);
      owners.set(tip, joint);
    }
  }
  function shoot(line) {
    let joint = index(line[0].p), start = 0;
    for (let i = 1; i < line.length; i++) {
      const base = line[start].p, tip = line[i].p, length = base.distanceTo(tip);
      if (length < .48 && i < line.length-1) continue;
      const r = line[start].r;
      const bend = (.034 + .084 / (1 + (r/.018)**2)) * length;
      joint = hinge(joint, base, tip, r > .022 ? 2 : 3, bend);
      for (let j = start+1; j <= i; j++) owners.set(line[j].p, joint);
      start = i;
    }
  }
  function spray(tip, base, dir, len) {
    const end = base.clone().addScaledVector(dir,len);
    end.y -= .30*len;
    // A long, hanging spray catches more air than a short upright bud.
    return hinge(index(tip), base, end, 4, (.053 + .086*len) * (1 - .28*dir.y));
  }
  function follow(point, target) { owners.set(point, index(target)); }

  function finish() {
    // The fork supporting a long curtain of bloom behaves like a heavier
    // bough, even where the visible section is narrow. Measure the longest
    // path beyond each pivot before assigning its final bending stiffness.
    const span = Float32Array.from(travel);
    for (let i = parent.length-1; i > 0; i--) {
      const p = parent[i];
      span[p] = Math.max(span[p], span[i]);
      const beyond = span[i] - travel[p];
      if (bin[i] < 2*BINS*3 || beyond < 2) continue;
      const support = 1 / (1 + ((beyond - 2) / 2.55)**2);
      for (let j = 3*i; j < 3*i+3; j++) lever[j] *= support;
    }
    return animate(Int32Array.from(parent), Float32Array.from(pivot), Float32Array.from(lever),
      Uint16Array.from(bin), Float32Array.from(weight), stir);
  }
  return { index, branch, shoot, spray, follow, finish };
}

function animate(parent, pivot, lever, bin, weight, stir) {
  const field = responses(stir), air = new Float32Array(STRIDE);
  const rows = Math.ceil(parent.length / WIDTH);
  const data = new Float32Array(rows * WIDTH * 8);
  data[3] = 1; // identity, for the roots and the bole
  const texture = new THREE.DataTexture(data, 2 * WIDTH, rows, THREE.RGBAFormat, THREE.FloatType);
  const base = new THREE.Vector3(), delta = new THREE.Vector3();
  const prev = new THREE.Quaternion(), q = new THREE.Quaternion();
  let time;
  function pose(T) {
    if (time === T) return;
    time = T;
    const t = Math.max(0, Math.min(FILM.duration,T)) * FILM.fps;
    const frame = Math.floor(t), k = frame * STRIDE, f = t - frame;
    const whole = stir ? smoothstep(STIR_FROM, STIR_FULL, T) : 0;
    for (let i = 0; i < STRIDE; i++) air[i] = field[k+i] + f * (field[k+i+STRIDE] - field[k+i]);
    for (let id = 1; id < parent.length; id++) {
      const a = bin[id], u = weight[id], j = 3*id;
      const x = air[a]   + u*(air[a+3]-air[a]);
      const y = air[a+1] + u*(air[a+4]-air[a+1]);
      const z = air[a+2] + u*(air[a+5]-air[a+2]);
      // Torque about the attachment. Wind along a branch cannot stretch
      // it. Compose the rotation with the parent about their shared knot.
      const ax = lever[j], ay = lever[j+1], az = lever[j+2];
      const p = 8 * parent[id], o = 8 * id;
      prev.fromArray(data,p);
      q.set(ay*z-az*y, az*x-ax*z, ax*y-ay*x, 1).premultiply(prev).normalize();
      base.fromArray(pivot,j);
      delta.copy(base).applyQuaternion(prev).sub(base.applyQuaternion(q));
      q.toArray(data,o);
      data[o+4] = data[p+4] + delta.x;
      data[o+5] = data[p+5] + delta.y;
      data[o+6] = data[p+6] + delta.z;
      const down = Math.abs(wx*x+wz*z);
      data[o+7] = whole > 0 ? down + whole*(Math.hypot(x,y,z) - down) : down;
    }
    texture.needsUpdate = true;
  }
  // The air solver follows the existing paths from the resting tree.
  // Sample the actual position and velocity of each departing flower on
  // its first visible frame, in time order, once per pose.
  function releases(times, positions, order, joints) {
    const previous = new Float32Array(data.length);
    const offsets = new Float32Array(6 * times.length);
    const start = new THREE.Vector3(), end = new THREE.Vector3();
    const point = (out, buf, i) => out.copy(base).applyQuaternion(q.fromArray(buf,i)).add(delta.fromArray(buf,i+4));
    let frame;
    for (let i = 0; i < times.length; i++) {
      if (order[i] >= joints.length) continue;
      const f = Math.ceil(times[i] * FILM.fps);
      if (f !== frame) {
        if (f !== frame+1) pose((f-1)/FILM.fps);
        previous.set(data);
        pose(f/FILM.fps);
        frame = f;
      }
      const j = 8 * joints[order[i]];
      base.fromArray(positions,3*i);
      point(start,previous,j);
      point(end,data,j);
      start.subVectors(end,start).multiplyScalar(FILM.fps).toArray(offsets,6*i+3);
      end.sub(base).toArray(offsets,6*i);
    }
    return offsets;
  }
  return { pose, releases, texture, count: parent.length, shader: CROWN, uniforms: { uCrownPose: { value: texture } } };
}

// Read a single rigid transform. The fourth component of the translation
// holds the local load for the light tremble at the base of each flower.
export const CROWN = /* glsl */ `
uniform highp sampler2D uCrownPose;
attribute float aJoint;
vec3 turnWood(vec3 v, vec4 q) {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
vec3 posedWood(vec3 p, float index, out vec4 q, out float load) {
  int joint = int(index);
  ivec2 uv = ivec2((joint % ${WIDTH}) * 2, joint / ${WIDTH});
  q = texelFetch(uCrownPose, uv, 0);
  vec4 shift = texelFetch(uCrownPose, uv + ivec2(1, 0), 0);
  load = shift.w;
  return turnWood(p, q) + shift.xyz;
}
`;
