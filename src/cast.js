import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { HAZE } from './materials.js';
import { palmAcross } from './hand.js';
import { FILM, TURN_T, RELEASE_T, HOME_T } from './film.js';

// Who else is on the hill in the film, and what they do through it: the girl, the fox
// sitting on the lip of the brink a little to her left, and the birds going home over
// the sea of clouds. Neither sculpt has bones, so each pose is a few turns about fixed
// places in the figure (neck, hips, the root of an ear or the tail), made in the vertex
// shader. Like everything else in the film a pose is a pure function of film time T.

const DEG = Math.PI / 180;
// Time the glances from the last footfall, independently of the fade.
export const foxLooksUp = [HOME_T + 1.3, HOME_T + 2.4];
export const sheTurns = [HOME_T + 1.9, HOME_T + 4.1];
export const foxCocksHead = [sheTurns[1] + .16, sheTurns[1] + .78];
const away = RELEASE_T;
const UP = new THREE.Vector3(0, 1, 0);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// [when, value] pairs, eased from each to the next; held before the first and after the last
function track(keys) {
  return (T) => {
    if (T <= keys[0][0]) return keys[0][1];
    for (let k = 1; k < keys.length; k++) {
      if (T < keys[k][0]) {
        const a = keys[k - 1], b = keys[k], u = (T - a[0]) / (b[0] - a[0]);
        return a[1] + (b[1] - a[1]) * u * u * (3 - 2 * u);
      }
    }
    return keys[keys.length - 1][1];
  };
}
// The same pairs summed: how much of track(keys) has gone by at T. (A wave that runs
// faster for a while is so far along; its rate times T would race while the rate changed.)
function gone(keys) {
  const sum = [0];
  for (let k = 1; k < keys.length; k++) sum.push(sum[k - 1] + ((keys[k][0] - keys[k - 1][0]) * (keys[k - 1][1] + keys[k][1])) / 2);
  return (T) => {
    if (T <= keys[0][0]) return (T - keys[0][0]) * keys[0][1];
    for (let k = 1; k < keys.length; k++) {
      if (T < keys[k][0]) {
        const a = keys[k - 1], b = keys[k], d = b[0] - a[0], u = (T - a[0]) / d;
        return sum[k - 1] + d * (a[1] * u + (b[1] - a[1]) * u * u * u * (1 - u / 2));
      }
    }
    const last = keys.length - 1;
    return sum[last] + (T - keys[last][0]) * keys[last][1];
  };
}
// a quick there-and-back (an ear turning to a sound, the tip of a tail): 0 outside [t0, t0 + length]
const flick = (T, t0, length) => { const u = (T - t0) / length; return u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2; };

const TURN = /* glsl */ `
vec3 turn(vec3 v, vec3 k, float a) {
  float c = cos(a), s = sin(a);
  return v * c + cross(k, v) * s + k * (dot(k, v) * (1.0 - c));
}
`;

// ---- the girl ---------------------------------------------------------------------------
// Degrees. Turning: + is to her left (where the viewer comes from, where the tree is, and
// where the fox sits). Looking: + is up. Leaning: + is back. As she was sculpted her head
// is already turned some 40 to her right of her shoulders, toward the sun: the fox, at
// her left hand, is 118 round from there, and the head and the shoulders share that.
const girlTurn = track([
  [10.9, 0], [12.2, 60], [13.4, 60], [15.4, 0], // someone is coming up behind her: a look over her shoulder
  [19.2, 0], [20.4, 22], [21.6, 40], [22.7, 40], // the breath of wind, and what is coming through the tree after it
  [23.4, 10], [25.5, -34], [28.6, -34], // the flight goes by her and out over the sea
  [29.3, -30], [30.7, 6], [32.4, 4], // the gust that comes back takes it past her again, the other way: her head goes with it
  [33.65, -5], [TURN_T + 0.1, 2], [TURN_T + 1.6, 0], // a glance across the lift, then after the first curl
  // Follow the loose petal down to her right, then back up past the sun.
  [away - 5.4, 4], [away - 3.4, -5], [away - 2.1, -2], [away - .18, -12],
  [away + .82, -19], [away + 2.2, -9], [HOME_T - 6, -12], [HOME_T - 1, 0],
  [sheTurns[0], 0], [sheTurns[1] - .3, 84], [sheTurns[1] + 1.65, 82],
]);
const girlLook = track([
  [10.9, 0], [12.2, -3], [13.4, -3], [15.4, 0],
  [19.2, 0], [20.2, 6], [22.6, 6], [22.95, -14], [25.2, -11], // she ducks her head as the gust hits, and keeps it down
  [26.9, 8], [28.6, 8], [29.4, 6], [30.8, 13], [32.85, 22], [TURN_T, 26], // up with them as they rise,
  [TURN_T + 3.2, 28], [away - 5.65, 27], [away - 2.8, 13], [away - .2, 3],
  [away + .16, 3], [away + 1.6, 19], [HOME_T - 5, 10], [HOME_T, 2],
  [sheTurns[0], 2], [sheTurns[1] - .3, -4], [foxCocksHead[1], -4], [HOME_T + 5.86, -7], [HOME_T + 6.86, -5.8],
]);
const girlLean = track([
  [22.6, 0], [22.95, -6], [25.2, -5], [27.2, -1], [28.6, 0],
  [29.4, 0], [29.9, -3], [31.2, -1], // (it is at her back)
  [33.45, 3], [TURN_T + 3.7, 7], [away - 3, 2.5], [away - .06, -3.1],
  [away + .31, -3.5], [away + 2.6, 3.2], [HOME_T - 4, 1.5], [HOME_T, 0],
  [sheTurns[1], 1.2], [HOME_T + 6, -1.1],
]);
const girlTwist = track([
  [10.9, 0], [12.2, 22], [13.4, 22], [15.4, 0],
  [20.4, 0], [21.6, 10], [23.4, 0], [25.5, -8], [28.6, -8], [30.9, 2], [32.6, 0],
  [TURN_T + 2.9, 0], [away - 4.2, -3.5], [away - .08, 5], [away + .37, 5.5], [away + 3.6, 0],
  [sheTurns[0] + 0.2, 0], [sheTurns[1], 34], [HOME_T + 6.2, 32],
]);
// A breath in before the turn, released in answer to the fox. This shifts the
// nape with the blouse, including the guide roots and collision surface of the hair.
const shoulders = track([[sheTurns[0], 0], [sheTurns[1], .007], [foxCocksHead[1] - .14, .006], [HOME_T + 6.3, -.012]]);

export function girlPoseAt(T, out) {
  // never quite still
  out.turn = (girlTurn(T) + 1.5 * Math.sin(T * 0.43 + 1.0) + 0.8 * Math.sin(T * 0.97)) * DEG;
  out.look = (girlLook(T) + 1.0 * Math.sin(T * 0.31 + 2.0) + 0.5 * Math.sin(T * 0.77)) * DEG;
  out.lean = (girlLean(T) + 0.35 * Math.sin(T * 0.23 + 0.5)) * DEG;
  out.twist = girlTwist(T) * DEG;
  out.lift = .0035 * (0.5 + 0.5 * Math.sin(T * 1.75 - 0.4)) + shoulders(T);
  return out;
}

// The same pose for what hangs from her and rests against her: her hair (hair.js).
// `body` is measured there: nape (the middle of her neck), hip (under it), front (the
// way she faces), band (how far above her hips the waist has finished bending, and the
// shoulders twisting).
export function createGirlRig(body) {
  const { nape, hip, front, band } = body;
  const right = new THREE.Vector3().crossVectors(front, UP).normalize();
  const pose = {}, v = new THREE.Vector3(), b = new THREE.Vector3();
  const head = new THREE.Matrix4(), headInv = new THREE.Matrix4(), turned = new THREE.Matrix3(), chestFront = front.clone();
  const m = new THREE.Matrix4(), r = new THREE.Matrix4();
  const about = (pivot, k, angle) => {
    m.makeTranslation(pivot.x, pivot.y, pivot.z).multiply(r.makeRotationAxis(k, angle)).multiply(r.makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    head.premultiply(m);
  };
  let lean = 0, twist = 0, lift = 0, chest = 0, waist = 0;
  // where a point against her body below the neck would be were she at rest
  const bodyRest = (x, y, z, out) => {
    const h = y - hip.y;
    chest = smooth(0, band[1], h); waist = smooth(0, band[0], h);
    out.set(x - hip.x, h - lift * chest, z - hip.z).applyAxisAngle(right, -lean * waist).applyAxisAngle(UP, -twist * chest).add(hip);
  };
  return {
    head, // where her head has gone from where it rests
    turned, // and only how it has turned
    chest: chestFront, // the way her chest faces now
    at(T) {
      girlPoseAt(T, pose);
      head.identity();
      about(nape, right, pose.look);
      about(nape, UP, pose.turn);
      about(hip, UP, pose.twist);
      about(hip, right, pose.lean);
      head.premultiply(m.makeTranslation(0, pose.lift, 0));
      headInv.copy(head).invert();
      turned.setFromMatrix4(head);
      chestFront.copy(front).applyAxisAngle(UP, pose.twist);
      lean = pose.lean; twist = pose.twist; lift = pose.lift;
    },
    // Where a point in the world would be were she at rest; returns how much of that
    // is her head's doing (the rule the shader below turns her head by).
    toRest(x, y, z, out) {
      v.set(x, y, z).applyMatrix4(headInv);
      const w = smooth(-0.03, 0.05, v.y - nape.y + 0.6 * Math.max((v.x - nape.x) * front.x + (v.z - nape.z) * front.z, 0));
      if (w < 1) { bodyRest(x, y, z, b); v.lerpVectors(b, v, w); }
      out[0] = v.x; out[1] = v.y; out[2] = v.z;
      return w;
    },
    // a small move made there (or a push), as it is in the world
    fromRest(dx, dy, dz, w, out) {
      v.set(dx, dy, dz).applyMatrix3(turned);
      if (w < 1) {
        b.set(dx, dy, dz).applyAxisAngle(UP, twist * chest).applyAxisAngle(right, lean * waist);
        v.lerpVectors(b, v, w);
      }
      out[0] = v.x; out[1] = v.y; out[2] = v.z;
    },
    bodyRest(x, y, z, out) { bodyRest(x, y, z, v); out[0] = v.x; out[1] = v.y; out[2] = v.z; },
  };
}

// ---- her arms ---------------------------------------------------------------------------
// Two things she does with them (costume.js `rigArms` gives each a shoulder and an elbow):
// in the gust her left hand goes up to hold her hair back at her temple, on the side the wind
// comes from, and comes down as it dies; and when the spiral has wound itself up over her she
// holds her right hand out and up toward it, and lets it sink again as the ribbon loosens.
const shield = track([[22.85, 0], [23.75, 1], [25.54, .94], [25.99, 1], [26.7, .98], [28.3, 0]]);

// Right wrist, elbow pole (x to her left, y up, z forward), forearm roll,
// wrist extension and curl of the fingers. Times relative to the gust that
// takes the petal away. She hesitates as it drifts across her, reaches again,
// follows its first flutter up and only then lets her arm grow heavy.
const REACH = [
  [-7.05],
  [-6.35, [-.124, .300, .265], [-.26, -1,  .16],  0,  3, 12],
  [-5.53, [-.217, .436, .297], [-.54, -1,  .03],  6, 12, 18],
  [-4.30, [-.278, .605, .267], [-.52, -1, -.06], 18, 26, 21],
  [-3.10, [-.305, .669, .294], [-.47, -1, -.15], 38, 38, 18],
  [-2.24, [-.312, .660, .307], [-.42, -1, -.19], 45, 46, 13],
  [-1.05, [-.353, .713, .310], [-.33, -1, -.24], 42, 48, 10],
  [ 0.00, [-.381, .768, .307], [-.29, -1, -.25], 38, 44,  7],
  [ 0.38, [-.388, .795, .307], [-.29, -1, -.25], 34, 32, 13],
  [ 1.02, [-.370, .767, .304], [-.34, -1, -.22], 29, 26, 23],
  [ 2.05, [-.315, .613, .288], [-.52, -1, -.13], 15, 24, 26],
  [ 3.27, [-.172, .355, .270], [-.42, -1,  .11],  4, 16, 13],
  [ 4.32],
];
// The turn at the shoulder (an axis times an angle) and the bend at the elbow that put the
// middle of the hand at `target`, with the elbow as near `pole` (a direction from the
// shoulder) as the arm allows. All in the world, as she sits.
function reach({ shoulder, elbow, hand }, target, pole) {
  const upper = elbow.clone().sub(shoulder), fore = hand.clone().sub(elbow);
  const l1 = upper.length(), l2 = fore.length();
  const hinge = upper.clone().cross(fore).normalize();
  const to = target.clone().sub(shoulder);
  const d = Math.min(Math.max(to.length(), Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
  to.normalize();
  // the angle inside the elbow now, and the one that brings the hand to that distance
  const inside = Math.PI - upper.angleTo(fore), wanted = Math.acos((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2));
  const bend = inside - wanted;
  const reached = upper.clone().add(fore.clone().applyAxisAngle(hinge, bend));
  const q = new THREE.Quaternion().setFromUnitVectors(reached.normalize(), to);
  // round the line from shoulder to hand, until the elbow lies toward the pole
  const flat = (v) => v.clone().addScaledVector(to, -v.dot(to));
  const now = flat(upper.clone().applyQuaternion(q)), want = flat(pole);
  if (now.lengthSq() > 1e-8 && want.lengthSq() > 1e-8) {
    const roll = Math.atan2(now.clone().cross(want).dot(to), now.dot(want));
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(to, roll));
  }
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const half = Math.acos(Math.min(1, q.w)), s = Math.sin(half);
  const turn = s < 1e-6 ? new THREE.Vector3() : new THREE.Vector3(q.x, q.y, q.z).multiplyScalar((2 * half) / s);
  return { turn, bend, hinge };
}

// Solve the bones once per key. Interpolate *joint rotations*, so the path
// between two keys cannot stretch the arm or flip the elbow inside out.
function reachPath({ joints, frame }) {
  const [right, left] = joints;
  const folded = reach(left, new THREE.Vector3(.118, .795, .105).applyMatrix4(frame),
    new THREE.Vector3(.75, -.55, .5).transformDirection(frame));
  const fore = right.wrist.clone().sub(right.elbow).normalize();
  const across = palmAcross(fore, frame);
  const knuckle = right.wrist.clone().lerp(right.tip, .54);
  const samples = [];
  let hinge;
  for (const [, target, pole, roll, open, curl] of REACH) {
    if (!target) { samples.push(0, 0, 0, 0, 0, 0, 0); continue; }
    const g = reach({ ...right, hand: right.wrist }, new THREE.Vector3(...target).applyMatrix4(frame),
      new THREE.Vector3(...pole).transformDirection(frame));
    hinge = g.hinge;
    samples.push(...g.turn.toArray(), g.bend, roll * DEG, open * DEG, curl * DEG);
  }
  const curve = new THREE.CubicInterpolant(REACH.map(([t]) => away + t), samples, 7);
  curve.settings = { endingStart: THREE.ZeroSlopeEnding, endingEnd: THREE.ZeroSlopeEnding };
  return { curve, right, folded, hinge, across, fore, knuckle };
}

// The same rigid transforms as the full-weight fingertip in the shader. The
// petal gets this one point in space, never a moving parent on the hand.
function fingertip(T, body, { curve, right, hinge, across, fore, knuckle }) {
  const [x, y, z, bend, roll, open, curl] = curve.evaluate(T);
  const { hip, front } = body, pose = girlPoseAt(T, {});
  const axis = new THREE.Vector3(x, y, z);
  const p = right.tip.clone();
  const turn = (pivot, k, a) => p.sub(pivot).applyAxisAngle(k, a).add(pivot);
  turn(knuckle, across, -curl);
  turn(right.wrist, across, open);
  turn(right.wrist, fore, roll);
  turn(right.elbow, hinge, bend);
  turn(right.shoulder, axis.clone().normalize(), axis.length());
  turn(hip, UP, pose.twist);
  turn(hip, new THREE.Vector3().crossVectors(front, UP).normalize(), pose.lean);
  p.y += pose.lift;
  return p;
}

// Give her material the pose. (The wallpaper's is not touched: this rewrites the shader
// text of the film's own copy.) `arms`: her arms' joints in the world and the matrix that
// takes her own measure there (main.js); `hold` ("0,1": which arm, how far) keeps a gesture for study.
export function animateGirl(material, body, arms = null, hold = null) {
  const u = material.uniforms, pose = {};
  const path = arms ? reachPath(arms) : null;
  if (arms) {
    u.uShoulder = { value: arms.joints.map((j) => j.shoulder) }; u.uElbow = { value: arms.joints.map((j) => j.elbow) };
    u.uHinge = { value: [path.hinge, path.folded.hinge] };
    u.uWrist = { value: path.right.wrist }; u.uFore = { value: path.fore };
    u.uKnuckle = { value: path.knuckle }; u.uAcross = { value: path.across };
    u.uPalm = { value: new THREE.Vector3() };
    u.uArm = { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] };
    material.defines.ARMS = 1;
  }
  const held = hold ? hold.split(',').map(Number) : null;
  u.uNape = { value: body.nape }; u.uHip = { value: body.hip }; u.uFront = { value: body.front };
  u.uPose = { value: new THREE.Vector4() }; u.uLift = { value: 0 };
  u.uBand = { value: new THREE.Vector2(body.band[0], body.band[1]) };
  material.vertexShader = material.vertexShader
    .replace('void main() {', /* glsl */ `
uniform vec3 uNape, uHip, uFront;
uniform vec4 uPose; // head turn, head look, torso lean, torso twist
uniform float uLift;
uniform vec2 uBand;
${TURN}
#ifdef ARMS
attribute vec3 aArm; // which arm, how much of the arm it is, how much of the forearm
uniform vec3 uShoulder[2], uElbow[2], uHinge[2];
uniform vec4 uArm[2]; // the turn at the shoulder (axis times angle), the bend at the elbow
uniform vec3 uWrist, uFore, uKnuckle, uAcross, uPalm;
void arms(inout vec3 p, inout vec3 n) {
  if (aArm.y <= 0.0) return;
  int k = aArm.x > 0.0 ? 1 : 0;
  if (k == 0 && aArm.z > 0.0) {
    // Let the twist travel down the forearm and the cuff. The wrist bends
    // beyond it, and the tips uncurl a little later than the palm opens.
    float s = dot(p - uWrist, uFore);
    float curl = -uPalm.z * smoothstep(-.024, .024, dot(p - uKnuckle, uFore));
    float open = uPalm.y * smoothstep(-.026, .026, s);
    float roll = uPalm.x * smoothstep(-.22, -.008, s);
    p = uKnuckle + turn(p - uKnuckle, uAcross, curl); n = turn(n, uAcross, curl);
    p = turn(p - uWrist, uAcross, open); n = turn(n, uAcross, open);
    p = uWrist + turn(p, uFore, roll); n = turn(n, uFore, roll);
  }
  float bend = uArm[k].w * aArm.z, angle = length(uArm[k].xyz);
  if (abs(bend) > 1e-5) {
    p = uElbow[k] + turn(p - uElbow[k], uHinge[k], bend); n = turn(n, uHinge[k], bend);
  }
  if (angle > 1e-5) {
    vec3 axis = uArm[k].xyz / angle;
    p = uShoulder[k] + turn(p - uShoulder[k], axis, angle * aArm.y); n = turn(n, axis, angle * aArm.y);
  }
}
#endif
void figure(inout vec3 p, inout vec3 n) {
  const vec3 up = vec3(0.0, 1.0, 0.0);
  // Always measure the neck in the sculpt. A hand held above her eyes must
  // not acquire the head's rotation when she looks down at it.
  float head = smoothstep(-0.03, 0.05, p.y - uNape.y + 0.6 * max(dot(p - uNape, uFront), 0.0));
  #ifdef ARMS
  arms(p, n);
  #endif
  vec3 right = normalize(cross(uFront, up));
  float h = p.y - uHip.y;
  float waist = smoothstep(0.0, uBand.x, h), chest = smoothstep(0.0, uBand.y, h);
  vec3 q = p - uNape;
  q = turn(q, right, uPose.y * head); n = turn(n, right, uPose.y * head);
  q = turn(q, up, uPose.x * head); n = turn(n, up, uPose.x * head);
  p = uNape + q;
  q = p - uHip;
  q = turn(q, up, uPose.w * chest); n = turn(n, up, uPose.w * chest);
  q = turn(q, right, uPose.z * waist); n = turn(n, right, uPose.z * waist);
  p = uHip + q;
  p.y += uLift * chest;
}
void main() {`)
    .replace('wp.xyz += windSway(wp.xyz, aSway, uTime);', 'vec3 fn = mat3(modelMatrix) * normal;\n  figure(wp.xyz, fn);\n  wp.xyz += windSway(wp.xyz, aSway, uTime);')
    .replace('vN = normalize(mat3(modelMatrix) * normal);', 'vN = normalize(fn);');
  material.needsUpdate = true;
  function update(T) {
    girlPoseAt(T, pose);
    u.uPose.value.set(pose.turn, pose.look, pose.lean, pose.twist);
    u.uLift.value = pose.lift;
    if (!path) return null;
    const t = held ? away + REACH[0][0] * (1 - (held[0] === 0 ? held[1] : 0)) : T;
    const angles = path.curve.evaluate(t);
    u.uArm.value[0].fromArray(angles);
    u.uPalm.value.fromArray(angles, 4);
    const by = held ? (held[0] === 1 ? held[1] : 0) : shield(T);
    const { turn, bend } = path.folded;
    u.uArm.value[1].set(turn.x * by, turn.y * by, turn.z * by, bend * by);
    return by > 0 ? 'left' : u.uArm.value[0].lengthSq() > 0 ? 'right' : null;
  }
  return { update, tip: path && !held ? fingertip(away, body, path) : null };
}

// ---- the fox ----------------------------------------------------------------------------
// Degrees; + is to its left, and up. The viewer comes up behind it, a little to its
// right; the tree is ahead to its left, the girl beside it to its right.
const foxTurn = track([
  [8.7, 0], [9.6, -108], [12.3, -108], [13.5, -6], // it hears them first, and looks back over its shoulder
  [19.2, -6], [19.9, 30], [20.5, 30], [21.4, 58], [22.6, 58], // the breath of wind: what is that, over by the tree?
  [23.3, 20], [25.6, -46], [28.6, -46], // the flight goes by
  [29.25, -46], [29.65, -60], [30.9, -8], // what was that, behind it? and round after them as they are blown back
  [32.75, 4], [TURN_T - 0.45, -6], [TURN_T + 1.3, 2],
  [TURN_T + 3.2, 6], [HOME_T - 14.4, -6], [HOME_T - 11.2, 4], [HOME_T - 5, -18], [HOME_T - .5, 0],
  [foxLooksUp[0], 0], [foxLooksUp[1], -82], // a look up at her, when it is all over
]);
const foxSpine = track([
  [8.7, 0], [9.6, -32], [12.3, -32], [13.5, 0],
  [foxLooksUp[0], 0], [foxLooksUp[1], -20],
]);
const foxLook = track([
  [8.7, 0], [9.6, 10], [12.3, 10], [13.5, -9], [19.2, -4], // the birds going by below them
  [19.8, 12], [20.6, 6], [22.6, 6], [22.9, -16], [24.8, -11], // head down into the gust
  [26.4, 10], [28.6, 10], [29.3, 10], [29.7, 3], [31.0, 14], [33.0, 26], [TURN_T + 0.15, 32], // up after them
  [TURN_T + 3.2, 36], [HOME_T - 10, 36], [HOME_T - 5, 12], [HOME_T, 2],
  [foxLooksUp[0], 2], [foxLooksUp[1], 8], [foxCocksHead[0], 8], [foxCocksHead[1], 12], [HOME_T + 5.75, 10],
]);
const foxTilt = track([
  [10.2, 0], [10.7, -13], [11.9, -13], [12.4, 0], // who are you?
  [foxCocksHead[0], 0], [foxCocksHead[1], 13], [HOME_T + 5.8, 8.5],
]);
const foxEars = track([[22.55, 0], [22.8, 1], [27.5, 0.85], [29.0, 0.2], [29.6, 0.35], [30.8, 0.25], [31.8, 0]]); // laid back in the gust
const BRUSH = [[22.6, 0], [23.2, 1], [28.0, 0.8], [29.3, 0]]; // the wind in its brush
// (the gust that comes back is behind it, at its right: it lifts the brush off the flank instead)
const foxBrushOut = track([[29.3, 0], [29.8, 1], [30.6, 0.8], [31.7, 0]]);
const foxBrush = track(BRUSH), foxBrushGone = gone(BRUSH);
// How far its ears lie back. Further, and from beside it the hollow of the near ear opens
// to the viewer: a pale ring on its head, at the size it is in the film.
const EARS_BACK = 36;
// The gust comes at it from its left, where its brush lies: it is pressed in along the
// flank, this far, and streams there.
const BRUSH_IN = 24;
// It calls once, when it has looked round at whoever is coming: one short bark (the sound is
// laid on this moment: tools/sound/cues.mjs). Its muzzle goes up with it, its flanks heave
// and its mouth opens: the sculpt has no jaw, so one is cut out of its muzzle in the pose
// itself (foxFigure below). The mouth is open a little before the sound and for as long
// as the sound is loud.
export const foxCalls = [10.0];
const BARK_UP = 13, JAW_OPEN = 30;
const bark = (T) => foxCalls.reduce((sum, t) => sum + (T > t - 0.09 && T < t + 0.5 ? smooth(t - 0.09, t + 0.02, T) * (1 - smooth(t + 0.1, t + 0.5, T)) : 0), 0);
const gape = (T) => foxCalls.reduce((sum, t) => sum + (T > t - 0.12 && T < t + 0.6 ? smooth(t - 0.12, t + 0.0, T) * (1 - 0.3 * smooth(t + 0.06, t + 0.2, T)) * (1 - smooth(t + 0.3, t + 0.56, T)) : 0), 0);

export function foxPoseAt(T, out) {
  const call = bark(T);
  out.turn = (foxTurn(T) + 1.4 * Math.sin(T * 0.51 + 0.4) + 0.7 * Math.sin(T * 1.13)) * DEG;
  out.look = (foxLook(T) + 1.2 * Math.sin(T * 0.37 + 1.2) + BARK_UP * call) * DEG;
  out.tilt = foxTilt(T) * DEG;
  out.spine = foxSpine(T) * DEG;
  // one ear, then the other, turns to a sound
  out.earL = 24 * (flick(T, 7.7, 0.42) + flick(T, 8.25, 0.3) + flick(T, 16.6, 0.34) + flick(T, 19.25, 0.4) + flick(T, HOME_T - 6.8, 0.36)) * DEG;
  out.earR = 24 * (flick(T, 8.0, 0.3) + flick(T, 17.9, 0.34) + flick(T, 19.45, 0.4) + flick(T, 29.3, 0.32) + flick(T, HOME_T - 3.4, 0.36) + flick(T, HOME_T + .7, 0.4)) * DEG;
  // and both lie back in the wind, trembling there
  const back = foxEars(T) * EARS_BACK, tremble = back * 0.035 * Math.sin(T * 21);
  out.laidL = (back + tremble) * DEG;
  out.laidR = (back - tremble) * DEG;
  // the brush lies still but for its tip (+ is out and back, away from its flank), until the wind is in it
  const wind = foxBrush(T), behind = foxBrushOut(T);
  out.swing = (5 * Math.sin(T * 0.6 + 1.0) + 16 * (flick(T, 5.2, 1.1) + flick(T, 15.3, 1.2) + flick(T, HOME_T - 5.5, 1.3) + flick(T, HOME_T - .1, 1.1)) - BRUSH_IN * wind + 11 * behind) * DEG;
  out.lift = 0.02 * flick(T, 15.3, 1.2) + 0.025 * wind + 0.018 * behind;
  out.wave = 2.2 * T + 9 * foxBrushGone(T);
  out.ripple = (2.5 + 9 * wind + 6 * behind) * DEG;
  out.breath = 0.5 + 0.5 * Math.sin(T * 2.6) + 2 * call;
  out.jaw = JAW_OPEN * gape(T) * DEG;
  return out;
}

// Rewrites one passage of a shader, and says so if the passage is no longer there.
function swap(source, from, to) {
  if (!source.includes(from)) throw new Error(`cast: no "${from}" to rewrite`);
  return source.replace(from, () => to);
}

// Its coat. The sculpt is rough with tufts a centimetre across, and each of them lit for
// itself glitters: on the side turned from the sun, where the body's own shadow lies,
// and from across the hill, where one pixel holds dozens of them. So the body under the
// fur (aBroad) says where the sun reaches at all; the coat is lit as that body wherever
// its tufts are too fine to see; and the rim light follows the body, the tufts only
// breaking it up.
//
// With the sun behind it, it is lit by the sky, and the evening sky is not one colour
// all round: a bright band lies over the sunset and reaches round its flanks, the sky
// behind the viewer is dusk, overhead it is dim and violet, and the hill under it is
// dark. That, and how much of the sky each part of it sees at all (aShade, foxModel.js),
// is what gives it a body in the shade. Its fur (foxFur.js) is lit the same way.
export const FOX_LIGHT = /* glsl */ `
vec3 duskLight(vec3 n, float open) {
  float toward = dot(n.xz, normalize(uSunDir.xz)), up = n.y;
  vec3 level = mix(vec3(0.215, 0.135, 0.19), vec3(0.6, 0.235, 0.14), smoothstep(-0.6, 0.95, toward));
  vec3 steep = up > 0.0 ? vec3(0.27, 0.2, 0.3) : vec3(0.27, 0.09, 0.075);
  return mix(level, steep, up * up) * (0.36 + 0.74 * open);
}
`;

export function foxCoat(material) {
  let vs = material.vertexShader, fs = material.fragmentShader;
  // taken where the fragment is: not carried out past the edge of a triangle smaller than a pixel
  for (const name of ['vColor', 'vN']) {
    vs = swap(vs, `varying vec3 ${name};`, `centroid varying vec3 ${name};`);
    fs = swap(fs, `varying vec3 ${name};`, `centroid varying vec3 ${name};`);
  }
  vs = swap(vs, 'void main() {', 'attribute vec3 aBroad;\nattribute vec2 aShade;\ncentroid varying vec3 vBroad;\ncentroid varying vec2 vShade;\nvoid main() {');
  vs = swap(vs, 'vN = normalize(mat3(modelMatrix) * normal);', 'vN = normalize(mat3(modelMatrix) * normal);\n  vBroad = normalize(mat3(modelMatrix) * aBroad);\n  vShade = aShade;');
  fs = swap(fs, 'void main() {', `centroid varying vec3 vBroad;\ncentroid varying vec2 vShade;\n${FOX_LIGHT}\nvoid main() {`);
  fs = swap(fs, 'float ndl = max(dot(n, uSunDir), 0.0);', /* glsl */ `
  vec3 broad = normalize(vBroad), tuft = n;
  // how much of the animal one pixel covers here, whichever way the surface lies to us
  vec3 dx = dFdx(vWPos), dy = dFdy(vWPos);
  float spread = dot(dx, dx) + dot(dy, dy), area = length(cross(dx, dy));
  float pixel = sqrt(max(0.5 * (spread - sqrt(max(spread * spread - 4.0 * area * area, 0.0))), 0.0));
  float far = smoothstep(0.0015, 0.006, pixel);
  n = normalize(mix(tuft, broad, far));
  float body = smoothstep(-0.1, 0.3, dot(broad, uSunDir));
  float ndl = max(dot(n, uSunDir), 0.0) * body;`);
  // the sky's light in place of one even fill; the hollows between the tufts a little
  // darker and their tops a little lighter, for as long as a tuft can be seen at all
  fs = swap(fs, 'vec3 c = alb * (uSunCol * ndl * vLight + uSkyCol * (n.y * 0.5 + 0.5) + uBounceCol * (0.5 - n.y * 0.5) + uFill);', /* glsl */ `
  float nap = mix(0.66 + 0.68 * vShade.y, 1.0, far);
  vec3 c = alb * nap * (uSunCol * ndl * vLight + duskLight(normalize(mix(n, broad, 0.5)), vShade.x));`);
  fs = swap(fs, 'c += uSunCol * fres', /* glsl */ `
  float soft = pow(1.0 - max(dot(broad, v), 0.0), 3.0);
  float hairs = pow(1.0 - max(dot(tuft, v), 0.0), 3.0);
  fres = soft + 0.3 * (1.0 - far) * body * (hairs - soft);
  c += uSunCol * fres`);
  material.vertexShader = vs;
  material.fragmentShader = fs;
  material.needsUpdate = true;
}

// What its pose is made of: the places it turns about and how far it has turned. One
// set, so that its coat and its fur (foxFur.js) move as one.
export function foxRig(fox) {
  return {
    uNeck: { value: fox.neck }, uEarL: { value: fox.earL }, uEarR: { value: fox.earR }, uBrush: { value: fox.tailRoot },
    uEarAxis: { value: fox.earAxis },
    // where its jaw turns (on the line down its muzzle, at the height of its mouth), and the model's size against the one that was measured
    uJawAt: { value: new THREE.Vector4(fox.jaw.at.x, fox.jaw.at.y, fox.jaw.at.z, fox.jaw.size) }, uJaw: { value: 0 },
    // at rest until a pose is set: a Vector4 would begin with 1 in its last place, which is a twist of the spine and a ripple of the brush
    uHead: { value: new THREE.Vector4(0, 0, 0, 0) }, uEars: { value: new THREE.Vector3() }, uLaid: { value: new THREE.Vector2() }, uTail: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
}

// The pose itself, for a vertex shader: `part` names the attribute that says how much
// of each moving part a point is (head, spine, tail, ears: + left, - right).
export const foxFigure = (part) => /* glsl */ `
uniform vec3 uNeck, uEarL, uEarR, uBrush, uEarAxis;
uniform vec4 uHead; // turn, look, tilt, twist of the spine
uniform vec3 uEars; // left turned to a sound, right turned, breath
uniform vec2 uLaid; // left laid back, right laid back
uniform vec4 uTail; // swing, lift, wave, ripple
uniform vec4 uJawAt; // where the jaw turns, and the size of the model against the measured one
uniform float uJaw; // how far its mouth is open
// what figure() found the point to be: under the line of the mouth (1) or over it (0),
// and how much of the jaw it would be if it were under it
float foxBelow, foxJaw;
${TURN}
// a point (from what it turns about), its normal and the body's under it, turned together
void turn3(inout vec3 q, inout vec3 n, inout vec3 b, vec3 k, float a) {
  q = turn(q, k, a); n = turn(n, k, a); b = turn(b, k, a);
}
// in its own frame: it looks along +z, its left is +x
void figure(inout vec3 p, inout vec3 n, inout vec3 b) {
  const vec3 up = vec3(0.0, 1.0, 0.0), left = vec3(1.0, 0.0, 0.0), ahead = vec3(0.0, 0.0, 1.0);
  // Its lower jaw: what lies under the line of its mouth, as wide as its chin, from the
  // hinge under the cheek forward. The line is a clean cut (the triangles across it are
  // drawn out into the inside of the mouth: see animateFox); to the sides, back toward
  // the hinge and down into the throat it gives way gradually, so the lips close at
  // the corners and the ruff under the chin stays where it is.
  vec3 jd = (p - uJawAt.xyz) / uJawAt.w;
  foxBelow = step(jd.y, 0.0);
  foxJaw = aPart.x * (1.0 - smoothstep(0.024, 0.044, abs(jd.x))) * smoothstep(0.0, 0.035, jd.z) * (1.0 - smoothstep(0.022, 0.05, -jd.y));
  if (uJaw > 0.0 && foxBelow * foxJaw > 0.0) {
    p -= uJawAt.xyz;
    turn3(p, n, b, left, uJaw * foxJaw);
    p += uJawAt.xyz;
  }
  float ear = abs(aPart.w);
  if (ear > 0.0) {
    // An ear turns to a sound about the slanting line it stands on (the right one's is
    // the mirror of the left's): back, and opening outward. In the wind it lies straight
    // back along the skull instead, and keeps its dark back to whoever is behind it.
    bool mine = aPart.w > 0.0;
    vec3 base = mine ? uEarL : uEarR;
    vec3 k = mine ? uEarAxis : vec3(uEarAxis.x, -uEarAxis.y, 0.0);
    p -= base;
    turn3(p, n, b, k, (mine ? uEars.x : uEars.y) * ear);
    turn3(p, n, b, left, -(mine ? uLaid.x : uLaid.y) * ear);
    p += base;
  }
  float head = aPart.x;
  if (head > 0.0) {
    p -= uNeck;
    turn3(p, n, b, ahead, uHead.z * head);
    turn3(p, n, b, left, -uHead.y * head);
    turn3(p, n, b, up, uHead.x * head);
    p += uNeck;
  }
  float tail = aPart.z;
  if (tail > 0.0) {
    p -= uBrush;
    turn3(p, n, b, up, uTail.x * tail * tail + uTail.w * tail * sin(uTail.z - 5.0 * tail));
    p.y += uTail.y * tail * tail;
    p += uBrush;
  }
  // its flanks, breathing
  p.xz *= 1.0 + 0.016 * uEars.z * aPart.y * (1.0 - aPart.x);
  turn3(p, n, b, up, uHead.w * aPart.y);
}
`.replaceAll('aPart', part);

export function animateFox(material, fox, rig = foxRig(fox)) {
  const pose = {};
  Object.assign(material.uniforms, rig);
  let vs = swap(material.vertexShader, 'void main() {', `attribute vec4 aPart;\n${foxFigure('aPart')}\nvoid main() {`);
  vs = swap(vs, 'vec4 wp = modelMatrix * vec4(position, 1.0);', 'vec3 fp = position, fn = normal, fb = aBroad;\n  figure(fp, fn, fb);\n  vec4 wp = modelMatrix * vec4(fp, 1.0);');
  vs = swap(vs, 'vRest = wp.xyz;', 'vRest = (modelMatrix * vec4(position, 1.0)).xyz;\n  vMouth = vec2(foxBelow, foxJaw * smoothstep(0.0, 0.08, uJaw));');
  vs = swap(vs, 'attribute vec4 aPart;', 'attribute vec4 aPart;\nvarying vec2 vMouth;');
  // The inside of its mouth: the strip of coat that crossed the line of the mouth, drawn
  // out between the lips as the jaw drops. Dark, the tongue in the lower half of it.
  let fs = swap(material.fragmentShader, 'void main() {', 'varying vec2 vMouth;\nvoid main() {');
  fs = swap(fs, 'gl_FragColor = vec4(applyHaze(c, vWPos, cameraPosition, uSunDir), 1.0);', /* glsl */ `
  float inside = smoothstep(0.04, 0.16, vMouth.x) * (1.0 - smoothstep(0.84, 0.96, vMouth.x)) * smoothstep(0.03, 0.2, vMouth.y);
  vec3 maw = mix(vec3(0.022, 0.008, 0.01), vec3(0.2, 0.062, 0.065), smoothstep(0.5, 0.72, vMouth.x) * (1.0 - smoothstep(0.86, 0.95, vMouth.x)));
  c = mix(c, maw, inside);
  gl_FragColor = vec4(applyHaze(c, vWPos, cameraPosition, uSunDir), 1.0);`);
  material.fragmentShader = fs;
  vs = swap(vs, 'vN = normalize(mat3(modelMatrix) * normal);', 'vN = normalize(mat3(modelMatrix) * fn);');
  vs = swap(vs, 'vBroad = normalize(mat3(modelMatrix) * aBroad);', 'vBroad = normalize(mat3(modelMatrix) * fb);');
  material.vertexShader = vs;
  material.needsUpdate = true;
  return (T) => {
    foxPoseAt(T, pose);
    rig.uHead.value.set(pose.turn, pose.look, pose.tilt, pose.spine);
    rig.uEars.value.set(pose.earL, pose.earR, pose.breath);
    rig.uJaw.value = pose.jaw;
    rig.uLaid.value.set(pose.laidL, pose.laidR);
    rig.uTail.value.set(pose.swing, pose.lift, pose.wave, pose.ripple);
  };
}

// ---- the birds ----------------------------------------------------------------------------
// Two skeins going home. One comes out from behind the flank of the hill as the viewer
// reaches the brink and crosses below where they stand, over the clouds. The other
// crosses the glow, low and further out, at the end. Dark shapes against the light.
export const SKEINS = [
  // from, heading (degrees right of straight ahead), metres a second, climb, between which film times, how many, wingspan
  { from: [-48.8, -20.2, -56.1], heading: 87.5, speed: 13.2, climb: 0.3, t0: 9, t1: 30, n: 11, span: 2.3 },
  { from: [-80.4, -0.2, -79.2], heading: 92, speed: 12.5, climb: 0.1, t0: HOME_T - 8, t1: FILM.duration + 1, n: 9, span: 2.7 },
];
export function createSkeins({ sunDir, seed = 23 }) {
  const rand = mulberry32(seed);
  const count = SKEINS.reduce((s, k) => s + k.n, 0);
  // One wing: its root along the body, its tip out along +x and a little back. The
  // body: neck out in front (-z), tail behind.
  const wing = [
    0, 0, -0.28, 0, 0, 0.26, 0.5, 0, -0.2,
    0.5, 0, -0.2, 0, 0, 0.26, 0.5, 0, 0.18,
    0.5, 0, -0.2, 0.5, 0, 0.18, 1, 0, 0.08,
  ];
  const body = [0, 0, -0.62, -0.06, 0, -0.05, 0.06, 0, -0.05, -0.06, 0, -0.05, 0, 0, 0.42, 0.06, 0, -0.05];
  const pos = [], side = [];
  for (let k = 0; k < wing.length; k += 3) { pos.push(wing[k], wing[k + 1], wing[k + 2]); side.push(1); }
  for (let k = 0; k < wing.length; k += 3) { pos.push(-wing[k], wing[k + 1], wing[k + 2]); side.push(1); }
  for (let k = 0; k < body.length; k += 3) { pos.push(body[k], body[k + 1], body[k + 2]); side.push(0); }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(side, 1));
  const place = new Float32Array(count * 4), way = new Float32Array(count * 4), beat = new Float32Array(count * 4);
  let i = 0;
  for (const s of SKEINS) {
    const a = s.heading * DEG, fx = Math.sin(a), fz = -Math.cos(a);
    for (let k = 0; k < s.n; k++, i++) {
      // a loose, lopsided V behind the leader
      const arm = k === 0 ? 0 : (k % 2 ? 1 : -0.8), back = Math.ceil(k / 2) * (3.1 + rand() * 1.5);
      const across = arm * back * 0.62 + (rand() - 0.5) * 1.6;
      place[i * 4] = s.from[0] - fx * back - fz * across;
      place[i * 4 + 1] = s.from[1] + (rand() - 0.5) * 1.8 - 0.12 * back;
      place[i * 4 + 2] = s.from[2] - fz * back + fx * across;
      place[i * 4 + 3] = (s.span * (0.86 + 0.28 * rand())) / 2;
      way[i * 4] = fx * s.speed; way[i * 4 + 1] = s.climb; way[i * 4 + 2] = fz * s.speed; way[i * 4 + 3] = s.t0;
      beat[i * 4] = rand() * 6.28; beat[i * 4 + 1] = 13 + rand() * 4; beat[i * 4 + 2] = s.t1; beat[i * 4 + 3] = rand();
    }
  }
  g.setAttribute('iPlace', new THREE.InstancedBufferAttribute(place, 4));
  g.setAttribute('iWay', new THREE.InstancedBufferAttribute(way, 4));
  g.setAttribute('iBeat', new THREE.InstancedBufferAttribute(beat, 4));
  g.instanceCount = count;
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uSunDir: { value: sunDir }, uT: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aWing;
      attribute vec4 iPlace, iWay, iBeat;
      uniform float uT;
      varying vec3 vWPos;
      varying vec3 vN;
      void main() {
        float age = uT - iWay.w;
        // mostly beating, easing into a glide now and then
        float glide = smoothstep(0.55, 0.9, sin(uT * 0.37 + iBeat.w * 17.0));
        float flap = sin(uT * iBeat.y + iBeat.x) * (1.0 - 0.8 * glide) + 0.25 * glide;
        vec3 p = position;
        float reach = abs(p.x) * aWing;
        // the wing hinges at the body and again half way out
        float lift = flap * (0.35 * reach + 0.4 * max(reach - 0.5, 0.0)) - 0.08 * reach * reach;
        vec3 local = vec3(p.x * (1.0 - 0.13 * flap * flap * aWing), p.y + lift, p.z * 0.8) * iPlace.w;
        // the body rides up as the wings come down
        local.y -= 0.07 * iPlace.w * cos(uT * iBeat.y + iBeat.x) * (1.0 - glide);
        vec3 f = normalize(vec3(iWay.x, 0.0, iWay.z)), r = vec3(-f.z, 0.0, f.x);
        // a slow weave within the skein
        vec3 drift = r * sin(uT * 0.41 + iBeat.x) * 0.9 + vec3(0.0, 0.5 * sin(uT * 0.53 + iBeat.x * 2.0), 0.0);
        vec3 w = iPlace.xyz + iWay.xyz * age + drift + r * local.x + vec3(0.0, local.y, 0.0) - f * local.z;
        // not there before they set out, nor after they are gone
        if (age < 0.0 || uT > iBeat.z) w = vec3(0.0, -9999.0, 0.0);
        vWPos = w;
        vN = normalize(vec3(0.0, 1.0, 0.0) - r * (sign(p.x) * flap * 0.6 * aWing));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uSunDir;
      varying vec3 vWPos;
      varying vec3 vN;
      ${HAZE}
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(cameraPosition - vWPos);
        if (dot(n, v) < 0.0) n = -n;
        // dark against the bright cloud; the sky on their backs, the last sun on a wing turned to it
        vec3 c = vec3(0.016, 0.013, 0.022) + vec3(0.012, 0.012, 0.022) * max(n.y, 0.0) + vec3(0.35, 0.11, 0.045) * pow(max(dot(n, uSunDir), 0.0), 2.0);
        // (less of the evening air between than the far hills get: they are to be seen)
        gl_FragColor = vec4(mix(c, applyHaze(c, vWPos, cameraPosition, uSunDir), 0.3), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  return { mesh, update: (T) => { material.uniforms.uT.value = T; } };
}
