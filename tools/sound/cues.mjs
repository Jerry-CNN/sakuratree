// What the film's sound is made from: the film's own numbers, read out of src/film.js
// (and the skeins out of src/cast.js) and written as one JSON file, so the soundtrack
// (tools/sound/ambience.py) follows the picture and not a hand-made list of times.
//
//   node tools/sound/cues.mjs [--out renders/sound/cues.json]
//
// Angles are degrees right of the way the camera is looking (- is left); distances are
// metres; every track has one value each 1/RATE second of film time.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FILM, FADE_OUT, PRE_GAP, STAND, VORTEX, SHED_END, RETURN_T, RISE_T, RISE_START, TURN_T, RELEASE_T,
  frontArrival, preArrival, windAt, viewerAt, cameraAt, fadeAt,
} from '../../src/film.js';
import { SKEINS, foxLooksUp, sheTurns, foxCocksHead, foxCalls } from '../../src/cast.js';
import { crownStir } from '../../src/crownWind.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const out = path.resolve(root, arg('out', 'renders/sound/cues.json'));

const RATE = 200;
const DEG = Math.PI / 180;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// materials.js: the wind blows this way over the hill, and `along` is distance that way
const WIND_DIR = [0.86, 0.51];
const along = (x, z) => x * WIND_DIR[0] + z * WIND_DIR[1];
// materials.js gustAt(): how hard it is blowing at a place (the gust behind its front, and the breath ahead of it)
function gustAt(a, w) {
  const fp = w.front + PRE_GAP;
  return w.strength * (1 - smoothstep(w.front - 5, w.front + 3, a))
    + w.pre * (1 - smoothstep(fp - 5, fp + 3, a)) * smoothstep(fp - 30, fp - 14, a);
}
// the same over a stretch of the hill: the mean of what is blowing, and of how hard (whichever way)
function gustOver(a0, a1, w, n = 24) {
  let sum = 0, mag = 0;
  for (let k = 0; k < n; k++) { const g = gustAt(a0 + ((k + 0.5) / n) * (a1 - a0), w); sum += g; mag += Math.abs(g); }
  return [sum / n, mag / n];
}

// where things are (terrain.js TREE_XZ, main.js GIRL and FOX)
const TREE = { x: -5.1, z: -9.4 };
const GIRL = { x: 4.0, z: 2.4 };
const FOX = { x: 2.12, z: 1.15 };
// the crown reaches from the tree's left edge to a little past the bole (film.js: -19 and -9 along the wind)
const CROWN = [-19, 1];

const n = Math.round(FILM.duration * RATE) + 1;
const track = () => new Array(n);
const tracks = {
  crossing: track(), back: track(), pre: track(), lift: track(), vortex: track(), speed: track(), strength: track(), front: track(),
  rush: track(), // 0 to 1: how hard the air is rising after the gust that comes back (film.js rushAt)
  // what that rising air, and the air that turns with the spiral after it, put on the crown: a share of the full
  // gust, the mean over the crown (crownWind.js crownStir, which moves the boughs by the same numbers)
  stir: track(),
  gustView: track(), gustTree: track(), gustTreeAbs: track(), gustHill: track(), gustHillAbs: track(),
  x: track(), z: track(), yaw: track(), pitch: track(), hfov: track(), fade: track(),
  walk: track(), // metres a second over the ground
  treeAz: track(), treeDist: track(), windAz: track(), vortexAz: track(), vortexDist: track(),
  girlAz: track(), girlDist: track(), foxAz: track(), foxDist: track(),
};
const wrap = (a) => ((a + 180) % 360 + 360) % 360 - 180;
const azTo = (p, cam) => wrap(Math.atan2(p.x - cam.x, -(p.z - cam.z)) / DEG - cam.yaw / DEG);
const flat = { heightAt: () => 0 };
const cam = {}, place = {}, before = {}, after = {}, stirred = {};
const round = (v, d = 4) => +v.toFixed(d);

for (let i = 0; i < n; i++) {
  const T = i / RATE, w = windAt(T);
  cameraAt(T, flat, cam);
  viewerAt(T, place);
  tracks.crossing[i] = round(w.crossing); tracks.back[i] = round(w.back); tracks.pre[i] = round(w.pre);
  tracks.lift[i] = round(w.lift); tracks.vortex[i] = round(w.vortex); tracks.speed[i] = round(w.speed); tracks.strength[i] = round(w.strength);
  tracks.front[i] = round(w.front, 3);
  tracks.rush[i] = round(w.rush);
  {
    let sum = 0, count = 0;
    for (let a = CROWN[0]; a <= CROWN[1]; a += 2, count++) { crownStir(T, a, stirred); sum += stirred.column * (1 + 0.5 * stirred.lean) + stirred.round; }
    tracks.stir[i] = round(sum / count);
  }
  tracks.gustView[i] = round(gustAt(along(place.x, place.z), w));
  const [tree, treeAbs] = gustOver(CROWN[0], CROWN[1], w), [hill, hillAbs] = gustOver(-30, 16, w, 46);
  tracks.gustTree[i] = round(tree); tracks.gustTreeAbs[i] = round(treeAbs);
  tracks.gustHill[i] = round(hill); tracks.gustHillAbs[i] = round(hillAbs);
  tracks.x[i] = round(cam.x); tracks.z[i] = round(cam.z);
  tracks.yaw[i] = round(cam.yaw / DEG, 3); tracks.pitch[i] = round(cam.pitch / DEG, 3); tracks.hfov[i] = round(cam.hfov, 3);
  tracks.fade[i] = round(fadeAt(T));
  viewerAt(Math.max(0, T - 0.5 / RATE), before); viewerAt(Math.min(FILM.duration, T + 0.5 / RATE), after);
  tracks.walk[i] = round(Math.hypot(after.x - before.x, after.z - before.z) * RATE, 4);
  tracks.treeAz[i] = round(azTo(TREE, cam), 2); tracks.treeDist[i] = round(Math.hypot(TREE.x - cam.x, TREE.z - cam.z), 2);
  // where the wind is coming from: against WIND_DIR while it crosses, with it when the gust comes back
  tracks.windAz[i] = round(wrap(Math.atan2(-WIND_DIR[0], WIND_DIR[1]) / DEG - cam.yaw / DEG), 2);
  tracks.vortexAz[i] = round(azTo(VORTEX, cam), 2); tracks.vortexDist[i] = round(Math.hypot(VORTEX.x - cam.x, VORTEX.z - cam.z), 2);
  tracks.girlAz[i] = round(azTo(GIRL, cam), 2); tracks.girlDist[i] = round(Math.hypot(GIRL.x - cam.x, GIRL.z - cam.z), 2);
  tracks.foxAz[i] = round(azTo(FOX, cam), 2); tracks.foxDist[i] = round(Math.hypot(FOX.x - cam.x, FOX.z - cam.z), 2);
}

// Footfalls. film.js cameraAt(): the head is lowest, and crossing from one side to the
// other, each time `phase` passes a whole number of half turns; phase runs with the
// ground covered, one step every PATH / STEPS metres, on the way up, backing off and
// walking down again alike. So: walk the film in milliseconds, add up the ground
// covered, and put a foot down each time another step's length has gone by. The heel
// lands just before the head is at its lowest (LEAD metres of travel before): which
// also gives the last step of the walk, as they come to a stand, a moment to land in.
const WALK = 14.0, STEPS = 17;
const START = { x: -0.9, z: 14.1 };
const PATH = Math.hypot(STAND.x - START.x, STAND.z - START.z);
const STRIDE = PATH / STEPS, LEAD = 0.03;
const steps = [];
{
  const fine = 1000;
  let covered = 0, k = 0;
  const a = {}, b = {};
  viewerAt(0, a);
  for (let i = 1; i <= FILM.duration * fine; i++) {
    const T = i / fine;
    viewerAt(T, b);
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    // which way along their own path: + is on up toward the brink, - is backing away
    const dir = Math.sign((b.x - a.x) * (STAND.x - START.x) + (b.z - a.z) * (STAND.z - START.z));
    covered += d;
    while (covered >= (k + 1) * STRIDE - LEAD) {
      k++;
      steps.push({ t: round(T, 3), speed: round(d * fine, 3), foot: k % 2 ? 'L' : 'R', way: dir >= 0 ? 'on' : 'back' });
    }
    a.x = b.x; a.z = b.z;
  }
}

// the skeins: where the leader is, from where the viewer stands and looks
const birds = SKEINS.map((s) => {
  const a = s.heading * DEG, fx = Math.sin(a), fz = -Math.cos(a);
  const az = track(), dist = track(), below = track();
  for (let i = 0; i < n; i++) {
    const T = i / RATE;
    cameraAt(T, flat, cam);
    const age = T - s.t0;
    const p = { x: s.from[0] + fx * s.speed * age, y: s.from[1] + s.climb * age, z: s.from[2] + fz * s.speed * age };
    az[i] = round(azTo(p, cam), 2);
    dist[i] = round(Math.hypot(p.x - cam.x, p.z - cam.z), 1);
    below[i] = round(p.y, 1);
  }
  return { t0: s.t0, t1: s.t1, n: s.n, span: s.span, speed: s.speed, az, dist, height: below };
});

// The hill as the film has it (its far side fallen away), on a coarse grid: the grass
// that is heard grows on the summit, not over the brink. terrain.js is only read here;
// should it ever stop loading outside a browser, the soundtrack falls back to a round meadow.
let ground = null;
try {
  const terrain = await import('../../src/terrain.js');
  terrain.fallAway(true, true);
  const x0 = -26, z0 = -24, step = 2, nx = 25, nz = 23, h = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h.push(round(terrain.heightAt(x0 + i * step, z0 + j * step), 2));
  ground = { x0, z0, step, nx, nz, h };
} catch (error) {
  console.warn(`cues: no terrain (${error.message}); the grass will be placed on a round meadow`);
}

const viewerAlong = along(STAND.x, STAND.z);
const data = {
  about: 'the film (src/film.js) as numbers for its soundtrack; made by tools/sound/cues.mjs',
  // the length of the film as it is cut (the tracks run on over all that is written, to FILM.duration)
  duration: FILM.end, fps: FILM.fps, rate: RATE, t0: FILM.t0,
  windDir: WIND_DIR, preGap: PRE_GAP, tree: TREE, crown: CROWN, girl: GIRL, fox: FOX, vortex: VORTEX, stand: STAND, start: START,
  times: {
    walkEnd: WALK,
    breathAtTree: [round(preArrival(CROWN[0]), 3), round(preArrival(CROWN[1]), 3)],
    breathAtViewer: round(preArrival(viewerAlong), 3),
    gustAtTree: [round(frontArrival(CROWN[0]), 3), round(frontArrival(CROWN[1]), 3)],
    gustAtViewer: round(frontArrival(viewerAlong), 3),
    shedEnd: SHED_END, returnT: RETURN_T, riseT: RISE_T, riseStart: RISE_START, turnT: TURN_T, releaseT: RELEASE_T,
    // src/cast.js, the two figures: her glance back, her ducking into the gust, the fox looking up, her turning to it
    glance: [10.9, 12.2, 13.4, 15.4], duck: 22.95, foxLooksUp, sheTurns, foxCocksHead, foxCalls,
    fadeOut: FADE_OUT,
  },
  stride: round(STRIDE, 4),
  steps, birds, ground, tracks,
};
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(data));
console.log(`cues: ${path.relative(root, out)}  ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
console.log(`  steps ${steps.length}: ${steps.map((s) => s.t.toFixed(2)).join(' ')}`);
console.log(`  breath at tree ${data.times.breathAtTree.join('-')} s, at viewer ${data.times.breathAtViewer} s; gust at tree ${data.times.gustAtTree.join('-')} s, at viewer ${data.times.gustAtViewer} s`);
