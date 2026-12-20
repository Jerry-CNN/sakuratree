// The short film (?film): someone walks slowly up over the hilltop, their eyes going
// from the tree to where they are headed, and stops beside the girl at the brink to
// look down on the sea of clouds. A breath of wind crosses the hill, and they turn to
// where it came from: the gust behind it is coming through the tree, and then it is in
// their face, tearing the blossom away past them and lifting the petals out of the
// grass and off the flowers. It sets them back a few steps, and they go on backing
// away up their own path to take it all in: the flight crossing the sea; the wind
// dying, and a gust coming back the other way off the sea, which turns the petals
// still in the air and throws them up. They float free, lift together for a moment
// and start to curl toward the sun. The current winds into a single widening spiral beside
// the tree, over the girl. Strands come loose at different times and
// drift over the brink; they wander back down toward her, and a few late petals are
// left against the sunset.
//
// Everything here is a pure function of film time T (seconds), so any frame can be
// rendered on its own and the same film comes out every time.

const DEG = Math.PI / 180;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// The last half second of the return gust eases out before the open climb.
// Keep the time to unfurl the spiral and the quiet ending when the climb changes.
export const RETURN_T = 28.6;
// Propagation of the return front across the sea and through the crown (m/s).
export const RETURN_SPEED = 45;
export const RISE_T = 30.75;
export const RISE_START = RISE_T + 0.55;
export const TURN_T = RISE_START + 3.5;
export const RELEASE_T = TURN_T + 9.95;
// The rising air begins to turn here, a second into the climb, and slowly: it is a long
// time coming to the pace it has when the spiral stands (TURN_T is where it used to begin,
// all at once, and is still where the ribbon is taken up).
export const SPIN_T = RISE_START + 1.0;
// The walk back and the looks are anchored to the wind. The extra second is
// spent together after the turn, without sliding any of the earlier cues.
export const HOME_T = RELEASE_T + 10.75;
const HOLD = 1;
export const FILM = {
  // The whole of what is written here: the walk home and, after it, the fox and the girl looking
  // at each other. Everything that is laid out over the film (the light, the tables) spans this.
  duration: HOME_T + 7 + HOLD,
  // Where the film ends: a second and a half after they are home, as the music's last chord dies.
  // It used to run on to `duration`; main.js ?end=63.5 shows that ending again.
  end: HOME_T + 1.5,
  fps: 60,
  t0: 40.5, // scene time at T = 0
};
export const FADE_OUT = [FILM.end - 0.9, FILM.end - 0.05];
// End the film somewhere else (seconds, no later than what is written): the fade out goes with it.
export function endFilmAt(T) {
  FILM.end = Math.min(FILM.duration, Math.max(2, T));
  FADE_OUT[0] = FILM.end - 0.9; FADE_OUT[1] = FILM.end - 0.05;
}

// ---- the wind ---------------------------------------------------------------------
// The gust is a front that crosses the hill along the wind (materials.js WIND_DIR):
// `along` is distance in that direction. The tree's left edge is near -19, its bole
// -9, the viewer and the girl +3 to +5.
const FRONT_T = 20.4, FRONT_FROM = -42, FRONT_SPEED = 20;
// a breath runs ahead of it, this many metres in front (some three seconds), and is gone again
export const PRE_GAP = 64;
// where the viewer ends up: a few paces behind the girl, off her left shoulder
export const STAND = { x: 1.8, z: 3.6 };
// The spiral rises well out past the brink. Its streamline (storm.js `centreline`) is drawn in
// metres across and offshore of STAND; SPIRAL_SIDE stands the whole of it that far to the right
// of where it was drawn, SPIRAL_WIDTH draws its loops in across, and SPIRAL_GAZE is how far to
// the right of straight ahead they look while it stands (degrees).
export const SPIRAL_SIDE = 8.5;
export const SPIRAL_WIDTH = 0.9;
export const SPIRAL_GAZE = 15.5;
// the middle of its loops: what rises round the outside of it turns about this
const AXIS = 7.26 * SPIRAL_WIDTH + SPIRAL_SIDE, AXIS_OUT = 27.07;
export const VORTEX = { x: STAND.x + 0.9877 * AXIS + 0.1564 * AXIS_OUT, z: STAND.z + 0.1564 * AXIS - 0.9877 * AXIS_OUT };
// the tree goes on shedding until here
export const SHED_END = 27.6;
// Peak and resting speeds of the rising current, in metres per second.
export const RISE_SPEED = 9;
export const RISE_FROM = 4.6;

// ---- the evening --------------------------------------------------------------------
// The sun is going down while all this happens: 0 as the film opens (the sky as it was
// painted), 1 as it ends. It moves a little faster through the middle of the film.
export function duskAt(T) {
  // The extra time belongs to the last look. Keep the light on the
  // walk, rise and spiral exactly where it was.
  const u = clamp01((T - HOLD*smooth(HOME_T, FILM.duration, T)) / (FILM.duration - HOLD));
  return 0.5 * (u + u * u * (3 - 2 * u));
}
// How much of the sun's light the petals in the air throw back down on the hill: all of it while
// the flight crosses and while they rise, a part of it under the spiral, none once it has gone.
export function roseAt(T) {
  const full = smooth(22.9, 25.2, T) * (1 - smooth(TURN_T + 0.4, TURN_T + 3.2, T));
  const under = smooth(TURN_T + 0.4, TURN_T + 3.2, T) * (1 - smooth(RELEASE_T, RELEASE_T + 5, T));
  return full + 0.35 * under;
}
// How far the sun sinks from first frame to last, in degrees: from half clear of the
// sea of clouds to a last bright edge of it.
export const SUN_SINKS = 0.72;

export function frontArrival(along) {
  return FRONT_T + (along - FRONT_FROM) / FRONT_SPEED;
}

export function preArrival(along) {
  return frontArrival(along) - PRE_GAP / FRONT_SPEED;
}

// The gust that comes back, as it is at the middle of the hill (it crosses from the lee
// side, so a place further down the wind has it a moment sooner: storm.js): there within
// half a second of the lull, at full strength for less than a second, and gone.
export function backAt(T) {
  return smooth(RETURN_T + 0.35, RETURN_T + 0.95, T) * (1 - smooth(RISE_T - 0.55, RISE_START, T));
}
// How much of the air is rising: it comes up with that gust, and stays.
export function liftAt(T) {
  return smooth(RETURN_T + 0.5, RETURN_T + 1.6, T) * (1 - smooth(RELEASE_T, RELEASE_T + 4, T));
}
// A light start, one short crest, then give way to the curl. Hair and sound
// follow the same envelope. The air still carries the petals when this is zero.
export function rushAt(T) {
  return smooth(RISE_START, RISE_START + 1.65, T) * (1 - smooth(TURN_T - 1.5, TURN_T + 0.65, T));
}
// How far the turn has come to the pace the spiral winds at, 0 to 1 (windAt's `vortex`).
export function spinAt(T) {
  return Math.pow(smooth(SPIN_T, TURN_T + 1.75, T), 1.5);
}
// How much the whole of the rising air goes round as it climbs, 0 to 1: from soon after it
// begins to rise, so that what goes up goes up in a slow turn, and half of it let go again
// once the ribbon has been taken up out of it.
export function swirlAt(T) {
  return smooth(RISE_START + 0.4, TURN_T + 0.6, T) * (1 - 0.5 * smooth(TURN_T + 1, TURN_T + 4, T));
}
// (metres a second)
export function riseAt(T) {
  return RISE_FROM + (RISE_SPEED - RISE_FROM) * rushAt(T);
}

export function windAt(T) {
  const front = T < FRONT_T - 6 ? -1000 : FRONT_FROM + (T - FRONT_T) * FRONT_SPEED;
  const pre = 0.34 * smooth(FRONT_T - 5.5, FRONT_T - 5.0, T) * (1 - smooth(FRONT_T + 3.5, FRONT_T + 4.0, T));
  const crossing = T < FRONT_T ? 0 : 1 - smooth(RETURN_T - 1.35, RETURN_T + 0.65, T);
  const back = backAt(T);
  const strength = crossing - 0.85 * back;
  const lift = liftAt(T);
  const vortex = spinAt(T) * (1 - smooth(RELEASE_T + 1.2, RELEASE_T + 5.3, T));
  const speed = mix(1, 0.47, smooth(RELEASE_T - 2.3, RELEASE_T + 2.5, T));
  return { strength, crossing, back, pre, front, lift, vortex, speed, rush: lift * rushAt(T) };
}

// The petals that come down on the hilltop round the place they stand (meadow.js `settling`)
// keep a clock of their own, and each its moment on it to touch the ground. It runs with the
// film while the wind crosses. When the gust that comes back reaches them it runs backward,
// and fast: what was on its way down goes back up the way it came, what had landed lifts off
// again, and by the time the gust is spent every one of them is back in the sky it fell out
// of. There the clock stands while the air goes on rising (none of them is to be seen coming
// down through that). As the air begins to turn it runs on again, faster than the film, to
// SETTLE_END a moment before the film ends.
// [from, to, the rate it comes to]
export const SETTLE_END = 59;
const SETTLE_FROM = RETURN_T + 0.15;
const SETTLE = [[SETTLE_FROM, RETURN_T + 0.65, -3.2], [RISE_T + 0.18, RISE_T + 0.98, 0], [TURN_T - 0.9, TURN_T + 1.1, 0]];
const eased = (u) => u * u * u * (1 - u / 2); // how far a rate eased in from nothing has brought it
function settleWith(T, last) {
  if (T <= SETTLE_FROM) return T;
  let t = SETTLE_FROM, at = SETTLE_FROM, rate = 1;
  for (let k = 0; k < SETTLE.length; k++) {
    const a = SETTLE[k][0], b = SETTLE[k][1], r = k < SETTLE.length - 1 ? SETTLE[k][2] : last;
    if (T <= a) return t + rate * (T - at);
    t += rate * (a - at);
    if (T <= b) return t + rate * (T - a) + (r - rate) * (b - a) * eased((T - a) / (b - a));
    t += 0.5 * (rate + r) * (b - a);
    at = b; rate = r;
  }
  return t + rate * (T - at);
}
// The last petals are down before the extra hold on the two figures.
const SETTLE_RATE = (() => {
  const end = HOME_T + 5.8, behind = SETTLE_END - 1.2 - settleWith(end, 0);
  const ramp = SETTLE[SETTLE.length - 1];
  return behind / (end - 0.5 * (ramp[0] + ramp[1]));
})();
export function settleAt(T) {
  return settleWith(T, SETTLE_RATE);
}

// How far the gust has carried the petals that were already adrift (they are placed
// by a formula, so they need the distance, not the speed).
const SHIFT_STEP = 1 / 60;
const shiftTable = (() => {
  const n = Math.ceil(FILM.duration / SHIFT_STEP) + 2;
  const table = new Float32Array(n * 4);
  const mid = frontArrival(0); // when it reaches the middle of the hill
  let x = 0, y = 0, z = 0, back = 0;
  for (let i = 1; i < n; i++) {
    const T = i * SHIFT_STEP, w = windAt(T);
    const pm = mid - PRE_GAP / FRONT_SPEED;
    const g = w.crossing * smooth(mid - 0.4, mid + 0.3, T) + w.pre * smooth(pm - 0.3, pm + 0.2, T) * (1 - smooth(pm + 0.8, pm + 1.7, T));
    x += (10.5 * g * (1 - 0.55 * w.lift)) * SHIFT_STEP;
    y += (0.5 * g + 1.24 * riseAt(T) * w.lift * w.speed) * SHIFT_STEP;
    z += (1.6 * g) * SHIFT_STEP;
    back += 9.8 * w.back * SHIFT_STEP;
    table[i * 4] = x; table[i * 4 + 1] = y; table[i * 4 + 2] = z; table[i * 4 + 3] = back;
  }
  return table;
})();
// Keep the higher air moving forward. Only petals and the low mist
// sample the return current (fourth channel).
export function windTravel(T, out) {
  const f = clamp01(T / FILM.duration) * (shiftTable.length / 4 - 2);
  const i = Math.floor(f), t = f - i;
  for (let c = 0; c < 4; c++) out[c] = mix(shiftTable[i * 4 + c], shiftTable[i * 4 + 4 + c], t);
  return out;
}

export function petalShift(T, out) {
  windTravel(T, out);
  out[0] -= out[3];
  out[2] -= out[3] * 0.48;
  return out;
}

// ---- the viewer ---------------------------------------------------------------------
const WALK = 14.0; // seconds on the move: a slow walk
const STEPS = 17;
export const START = { x: -0.9, z: 14.1 };
export const EYE = 1.72;
const PATH = Math.hypot(STAND.x - START.x, STAND.z - START.z);
const PATH_X = (STAND.x - START.x) / PATH, PATH_Z = (STAND.z - START.z) / PATH;

// After that they give ground: [when, metres a second back up their own path]. The gust
// sets them back a few quick steps; they go on backing away, unhurried, while the sky
// fills; stand to watch it all go up; and back away again as the spiral winds up, to stop
// well back where the whole of it can be seen beside the tree. As it comes apart they wander half of the way down toward her again:
// near enough to see which way she turns her head at the end.
const GIVE_ON = 0.4623;
const GIVE = [
  [22.6, 0], [23.0, 1.0], [24.0, 1.0], [25.0, 0.47], [32.0, 0.47], [33.0, 0],
  [TURN_T - 1.0, 0], [TURN_T + 0.3, GIVE_ON], [TURN_T + 1.7, GIVE_ON], [TURN_T + 3.7, 0],
  [HOME_T - 7.2, 0], [HOME_T - 6.2, -0.58], [HOME_T - 1, -0.58], [HOME_T, 0],
];
const giveSpeed = (T) => {
  if (T <= GIVE[0][0] || T >= GIVE[GIVE.length - 1][0]) return 0;
  let k = 0;
  while (T >= GIVE[k + 1][0]) k++;
  const a = GIVE[k], b = GIVE[k + 1];
  return mix(a[1], b[1], (T - a[0]) / (b[0] - a[0]));
};
// [metres back from where they stood, metres walked since then], every sixtieth of a second
const giveTable = (() => {
  const n = Math.ceil(FILM.duration * 60) + 2;
  const table = new Float32Array(n * 2);
  let back = 0, walked = 0;
  for (let i = 1; i < n; i++) {
    const v = giveSpeed((i - 0.5) / 60);
    back += v / 60; walked += Math.abs(v) / 60;
    table[i * 2] = back; table[i * 2 + 1] = walked;
  }
  return table;
})();
function giveAt(T, c) {
  const f = clamp01(T / FILM.duration) * (giveTable.length / 2 - 2);
  const i = Math.floor(f), t = f - i;
  return mix(giveTable[i * 2 + c], giveTable[i * 2 + 2 + c], t);
}

// Where they are standing (no footfall, no breathing): the petals that pass right by
// the lens are placed from here.
export function viewerAt(T, out) {
  const u = clamp01(T / WALK);
  const s = (u < 0.82 ? u : 0.82 + (u - 0.82) - ((u - 0.82) * (u - 0.82)) / 0.36) / 0.91;
  const along = s * PATH - giveAt(T, 0);
  out.x = START.x + PATH_X * along; out.z = START.z + PATH_Z * along;
  out.s = s;
  return out;
}

// What they look at: points in the world, so the gaze holds its subject as they walk.
// `far` is a direction from where they end up: degrees right of straight ahead (the
// sun is at 32), degrees above the horizon.
const far = (az, el) => [STAND.x + 300 * Math.sin(az * DEG), 2.4 + 300 * Math.tan(el * DEG), STAND.z - 300 * Math.cos(az * DEG)];
const TREE = [-2.8, 6.8, -9.4];
// [when, what, how they turn to it]: 1 is quick to start and slow to arrive (a glance),
// 0 an even, unhurried drift
const HEAD = [
  [0.0, TREE, 0],
  [1.2, TREE, 0],
  [14.6, far(36, -17.6), 0], // all the way up: from the tree, round and down to the clouds below the brink
  [19.8, far(36, -9.6), 0], // they stand there, looking out over them; the breath of wind goes by
  [22.4, far(-10, 14), 0], // round to where it came from: the tree to the left, open sky for the petals to its right
  [24.2, far(-10, 14), 0],
  [27.25, far(13, 9), 0], // follow the crossing flight, then let it leave the frame
  [30.3, far(13, 9), 0], // let the reversal read against a steady horizon
  [TURN_T + 2.3, far(SPIRAL_GAZE, 15), 0], // up with the rising petals, to the whole spiral: the tree to its left and the girl beneath it
  [HOME_T - 8.8, far(SPIRAL_GAZE + 0.4, 15.5), 0],
  [HOME_T, far(23.5, 4.8), 0], // down with the loosening ribbon: the fox, the sun, and her
  [99, far(23.5, 4.8), 0],
];

function headAt(T, x, y, z) {
  let k = 0;
  while (k < HEAD.length - 2 && T >= HEAD[k + 1][0]) k++;
  const a = HEAD[k], b = HEAD[k + 1];
  const u = clamp01((T - a[0]) / (b[0] - a[0]));
  const sm = u * u * (3 - 2 * u);
  const e = b[2] ? 1 - Math.pow(1 - sm, 1.6) : sm;
  const yawOf = (p) => Math.atan2(p[0] - x, -(p[2] - z)) / DEG;
  const pitchOf = (p) => Math.atan2(p[1] - y, Math.hypot(p[0] - x, p[2] - z)) / DEG;
  return [mix(yawOf(a[1]), yawOf(b[1]), e), mix(pitchOf(a[1]), pitchOf(b[1]), e)];
}

const place = { x: 0, z: 0, s: 0 };
export function cameraAt(T, { heightAt }, out) {
  // the walk: steady, slowing over the last few paces; later the steps back and down again
  const u = clamp01(T / WALK);
  viewerAt(T, place);
  const pace = Math.max(u < 0.82 ? 1 : (1 - u) / 0.18, Math.min(1, Math.abs(giveSpeed(T)) / 0.77));
  let x = place.x, z = place.z;
  const phase = (place.s + giveAt(T, 1) / PATH) * STEPS * Math.PI;
  const bob = -(0.5 + 0.5 * Math.cos(2 * phase)) * 0.02 * pace;
  const sway = Math.sin(phase) * 0.012 * pace;
  let y = heightAt(x, z) + EYE + bob;
  x += sway * 0.96; z += sway * 0.27;

  let [yaw, pitch] = headAt(T, x, y, z);
  let roll = Math.sin(phase) * 0.28 * pace;

  // breathing, and never quite still
  y += Math.sin(T * 1.35) * 0.004;
  pitch += Math.sin(T * 1.35 + 0.6) * 0.14 + Math.sin(T * 0.53 + 2.0) * 0.1;
  yaw += Math.sin(T * 0.81 + 1.0) * 0.12 + Math.sin(T * 0.37) * 0.1;

  // the gust reaching them: a small step back, then the buffeting
  const since = T - frontArrival(STAND.x * 0.86 + STAND.z * 0.51);
  if (since > 0) {
    const w = windAt(T);
    const jolt = Math.exp(-since * 3.2) * Math.sin(Math.min(since * 9, Math.PI));
    x += 0.04 * jolt; z += 0.024 * jolt;
    yaw += 0.8 * jolt; roll += 0.5 * jolt; pitch += 0.3 * jolt;
    const buffet = Math.abs(w.strength) * (1 - 0.6 * w.lift) * smooth(0, 0.3, since);
    yaw += (Math.sin(T * 7.3) * 0.07 + Math.sin(T * 11.9 + 1.0) * 0.04) * buffet;
    pitch += (Math.sin(T * 8.7 + 2.0) * 0.06 + Math.sin(T * 13.3) * 0.03) * buffet;
    roll += Math.sin(T * 5.1 + 0.5) * 0.09 * buffet;
    // the one that comes back catches them from behind, at the right shoulder: less of a push
    const again = T - RETURN_T - 0.6;
    if (again > 0) {
      const shove = Math.exp(-again * 3.2) * Math.sin(Math.min(again * 9, Math.PI));
      x -= 0.022 * shove; z -= 0.013 * shove;
      yaw -= 0.5 * shove; roll -= 0.3 * shove; pitch += 0.2 * shove;
    }
  }

  // The high cirrus dims as the petals rise against it.
  out.wide = (0.25 * smooth(24.2, 27.25, T) + 0.75 * smooth(31.2, TURN_T + 2.3, T)) * (1 - smooth(HOME_T - 8.8, HOME_T, T));
  // The eye opens to it as they turn to the tree, takes in the whole spiral from where
  // they have backed away to, and settles again (degrees across the frame).
  out.hfov = 81 + 7 * smooth(19.8, 23.0, T) + 2 * smooth(TURN_T - 1.0, TURN_T + 3.7, T) - 5 * smooth(HOME_T - 8, HOME_T, T);
  out.x = x; out.y = y; out.z = z;
  out.yaw = yaw * DEG; out.pitch = pitch * DEG; out.roll = roll * DEG;
  return out;
}

// up from black, and out to it
export function fadeAt(T) {
  return smooth(0, 1.1, T) * (1 - smooth(FADE_OUT[0], FADE_OUT[1], T));
}
