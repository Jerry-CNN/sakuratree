import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { HAZE } from './materials.js';
import { PRE_GAP, FILM, windAt as filmWind } from './film.js';

// Her hair. The sculpted figure has it cropped short; the long hair is grown
// here, strand by strand, and blown about by the same wind as the hill.
//
//   guides   a hundred or so chains of points rooted on the scalp, simulated on
//            the CPU every frame: gravity, wind drag, fixed segment lengths, and
//            the head and body to rest against
//   strands  thousands of thin ribbons, each riding between its three nearest
//            guides; the vertex shader reads the guides from a texture, the
//            fragment shader lights a fibre (Kajiya-Kay: light on a hair depends
//            on the angle to its length, not to a surface normal)
//
// Everything is in world space. On the wallpaper the figure does not move; in the film
// she turns her head and leans (cast.js), and the hair goes with her: its roots ride on
// her head, and it is kept out of her where she then is.

// The shell, fringe and long hair meet on the same dome. A highlight from
// the sky follows that volume and breaks gently across the locks. Use the
// fibre tangent for the two smaller reflections and the transmission.
export const SILK = /* glsl */ `
float silkLobe(vec3 T, vec3 L, vec3 V, float shift, float power) {
  float tl = dot(T,L) + shift, tv = dot(T,V);
  float c = sqrt(max(1.-tl*tl,0.)*max(1.-tv*tv,0.)) - tl*tv;
  return pow(clamp(c,0.,1.),power);
}
vec3 silk(vec3 r, vec3 T, vec3 V, vec3 L, float group, float layer, float tint,
          float fly, float u, float lit, float fore) {
  vec3 cap = normalize(vec3(r.x,max(.055,r.y+.09),r.z));
  float facing = clamp(dot(cap,V),0.,1.);
  float bend = r.y + .23*facing + .035*group - .69;
  float satin = .63+.30*group+.20*tint;
  float fiber = .64+.22*tint+.25*layer+.25*group;
  vec3 c = vec3(.031,.0185,.0225)*fiber*(.91+.28*u);
  // The dense crown reflects a narrow strip of sky. Break it along
  // the locks and taper it before the grazing edge of the forehead.
  // Keep the diffuse sky on the loose lengths lifted clear of the head.
  float crown = 1.-smoothstep(1.11,1.55,length(r));
  float sky = silkLobe(T,vec3(0.,1.,0.),V,-.07,mix(16.,24.,crown));
  float band = exp(-bend*bend*196.)*smoothstep(.11,.68,facing);
  float soft = .65*exp(-bend*bend*35.)+.35*exp(-bend*bend*7.);
  vec3 sheen = vec3(.040,.022,.026)*band*(.58+.76*sky) + vec3(.009,.005,.006)*sky;
  c.b *= 1.-.08*crown*smoothstep(-.12,.44,r.y);
  // Off the head the sky's sheen stays on the warm side of grey: a
  // violet cast over the whole length reads as ash, not as dark hair.
  c += satin*mix(vec3(.050,.032,.042)*soft+vec3(.021,.014,.018)*sky,sheen,crown);

  float through = pow(max(dot(-V,L),0.),5.);
  float direct = dot(cap,L);
  float sunlit = smoothstep(-.29,.86,direct);
  float vis = clamp(lit,0.,1.);
  float warm = smoothstep(-.21+.14*crown*smoothstep(.08,.45,r.y),.51,direct)*through;
  float side = (1.-facing)*(1.-facing);
  vec3 sun = vec3(.19,.046,.025)*sunlit*(.28+.72*vis);
  sun *= .68+.26*group+.15*tint;
  sun += vec3(.95,.22,.055)*warm*(.38+.62*vis)*(.78+.74*side+.40*fly);
  sun += vec3(.083,.028,.024)*sunlit*vis*silkLobe(T,L,V,-.085,24.);
  // At oblique angles the sun still catches the exposed rim of the cap.
  // Ease out before the loose ends, which get their own transmission.
  float edge = side*smoothstep(-.15,.38,direct)*vis*smoothstep(-.94,-.44,r.y);
  sun += vec3(.48,.14,.023)*edge*crown*(.68+.26*group+.32*layer);
  // Through sparse ends even on the shadow side, the low sun picks out
  // fine hairs. Keep the close, dense lock below the chin in shadow.
  float veil = smoothstep(.36,.90,u)*(.25+.70*layer+.67*fly);
  sun += vec3(.69,.153,.043)*vis*through*(.08+.74*veil);
  // Looked at against the sunset, the hair along her outline is lit from
  // behind on both sides, over the crown and down the loose length.
  float graze = 1.-abs(dot(cap,V));
  float halo = graze*graze*graze*through*(.52+.48*vis);
  sun += vec3(1.6,.44,.11)*halo*(.62+.30*layer+.42*fly)*(1.-.45*crown*smoothstep(.55,.95,r.y));
  return (c + sun*(1.-.98*fore)) * (1.-.2*fore);
}
`;

const NP = 20; // points per guide
const STEP = 1 / 60; // simulation step, seconds
const WIND_X = 0.86, WIND_Z = 0.51; // as WIND_DIR in materials.js
const UPDRAFT = 2.4; // metres a second of the film's rising air that her hair feels (film.js `rushAt`)

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Horizontal outline of the figure, slice by slice up her height: an ellipse per
// slice. Enough for hair to drape over and for telling what the low sun reaches.
function sliceBody(pos, minY, maxY, n = 56) {
  const lo = Array.from({ length: n }, () => [Infinity, Infinity]);
  const hi = Array.from({ length: n }, () => [-Infinity, -Infinity]);
  for (let i = 0; i < pos.length; i += 3) {
    const f = ((pos[i + 1] - minY) / (maxY - minY)) * n;
    for (const k of [Math.floor(f - 0.5), Math.floor(f + 0.5)]) {
      if (k < 0 || k >= n) continue;
      lo[k][0] = Math.min(lo[k][0], pos[i]); hi[k][0] = Math.max(hi[k][0], pos[i]);
      lo[k][1] = Math.min(lo[k][1], pos[i + 2]); hi[k][1] = Math.max(hi[k][1], pos[i + 2]);
    }
  }
  const s = new Float32Array(n * 4); // cx, cz, rx, rz
  for (let k = 0; k < n; k++) {
    if (lo[k][0] > hi[k][0]) continue;
    s[k * 4] = (lo[k][0] + hi[k][0]) / 2; s[k * 4 + 1] = (lo[k][1] + hi[k][1]) / 2;
    s[k * 4 + 2] = (hi[k][0] - lo[k][0]) / 2; s[k * 4 + 3] = (hi[k][1] - lo[k][1]) / 2;
  }
  return s;
}

export function createHair({ girl, costume = null, film = false, pose = null, sunDir, time, scale, strands = 7000, guides = 120, seed = 17, length = 2.4, dome = false, debug = false }) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();

  // ---- the figure, in world space --------------------------------------------
  girl.updateMatrixWorld(true);
  const src = girl.geometry.attributes.position;
  const pos = new Float32Array(src.count * 3);
  const v = new THREE.Vector3();
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < src.count; i++) {
    v.fromBufferAttribute(src, i).applyMatrix4(girl.matrixWorld);
    pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
  }
  const H = maxY - minY;
  // which way she faces (+z of the model), and her right: the outline is taken
  // across and along her, whichever way she has been turned
  const front = new THREE.Vector3(0, 0, 1).transformDirection(girl.matrixWorld);
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), front).normalize();
  const ox = girl.position.x, oz = girl.position.z;
  const own = new Float32Array(pos.length); // x: across her, y: up, z: the way she faces
  for (let i = 0; i < pos.length; i += 3) {
    const dx = pos[i] - ox, dz = pos[i + 2] - oz;
    own[i] = dx * right.x + dz * right.z; own[i + 1] = pos[i + 1]; own[i + 2] = dx * front.x + dz * front.z;
  }
  const NSL = 56;
  // The neck pivot, crown and roots still come from the original sculpt.
  // Replace only the slices that the new shoulders and sleeves occupy.
  const slices = sliceBody(costume ? own.subarray(0, costume.start*3) : own, minY, maxY, NSL);
  if (costume) {
    const sleeves = sliceBody(own.subarray(costume.start*3), minY, maxY, NSL);
    slices.set(sleeves.subarray(0, 39*4));
  }
  const sliceAt = (y, out) => {
    const f = Math.min(NSL - 1.001, Math.max(0, ((y - minY) / H) * NSL - 0.5));
    const k = Math.floor(f), t = f - k;
    for (let c = 0; c < 4; c++) out[c] = slices[k * 4 + c] * (1 - t) + slices[(k + 1) * 4 + c] * t;
    return out;
  };

  // ---- her head: walk down from the crown to the widest slice, then on to the neck
  let eq = NSL - 1;
  for (let k = NSL - 2; k > NSL * 0.55; k--) {
    if (slices[k * 4 + 2] > slices[eq * 4 + 2] * 1.02) eq = k; else if (k < eq - 3) break;
  }
  let neck = eq;
  for (let k = eq - 1; k > NSL * 0.4; k--) {
    if (slices[k * 4 + 2] < slices[neck * 4 + 2]) neck = k;
    else if (slices[k * 4 + 2] > slices[eq * 4 + 2] * 1.1) break;
  }
  const yOf = (k) => minY + ((k + 0.5) / NSL) * H;
  // the top of her skull, not of any tuft standing up from it
  let top = NSL - 1;
  while (top > eq && slices[top * 4 + 2] < 0.5 * slices[eq * 4 + 2]) top--;
  const topY = Math.min(maxY, yOf(top) + (0.5 * H) / NSL);
  const R = Math.min(Math.max((topY - yOf(neck)) / 2, 0.075 * H), 0.14 * H);
  const head = new THREE.Vector3(ox + slices[eq * 4] * right.x + slices[eq * 4 + 1] * front.x, topY - R, oz + slices[eq * 4] * right.z + slices[eq * 4 + 1] * front.z);
  // half-widths: across, up, front to back. The sculpt wears a cap of cropped hair;
  // the skull under it is a little smaller
  const skull = [slices[eq * 4 + 2] * 0.92, R, slices[eq * 4 + 3] * 0.92];

  // how far the head reaches in each direction from its centre (a small lat-long table)
  const GA = 48, GB = 24;
  const reach = new Float32Array(GA * GB);
  for (let i = 0, end = costume ? costume.start*3 : pos.length; i < end; i += 3) {
    const dx = pos[i] - head.x, dy = pos[i + 1] - head.y, dz = pos[i + 2] - head.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > R * 1.6 || dy < -R * 0.9) continue;
    const a = Math.floor(((Math.atan2(dz, dx) / (2 * Math.PI) + 1) % 1) * GA) % GA;
    const b = Math.min(GB - 1, Math.floor((Math.acos(Math.min(1, Math.max(-1, dy / d))) / Math.PI) * GB));
    reach[b * GA + a] = Math.max(reach[b * GA + a], d);
  }
  const reachAt = (d) => {
    const a = Math.floor(((Math.atan2(d.z, d.x) / (2 * Math.PI) + 1) % 1) * GA) % GA;
    const b = Math.min(GB - 1, Math.floor((Math.acos(Math.min(1, Math.max(-1, d.y))) / Math.PI) * GB));
    // never far from a plain egg of a skull: tufts and ears do not push the hair out
    const egg = 1 / Math.hypot(d.dot(right) / skull[0], d.y / skull[1], d.dot(front) / skull[2]);
    const m = reach[b * GA + a];
    return Math.min(Math.max(m, egg * 0.92), egg * 1.05);
  };
  if (debug) console.log('hair', JSON.stringify({ H: +H.toFixed(3), R: +R.toFixed(3), eq, neck, head: head.toArray().map((x) => +x.toFixed(3)), front: front.toArray().map((x) => +x.toFixed(2)) }));

  // what the film turns her by: the middle of her neck, a point under it at her hips,
  // and the way she faces
  const nape = new THREE.Vector3(ox + slices[neck * 4] * right.x + slices[neck * 4 + 1] * front.x, yOf(neck), oz + slices[neck * 4] * right.z + slices[neck * 4 + 1] * front.z);
  const hip = new THREE.Vector3(nape.x, minY + 0.2 * H, nape.z);
  const body = { nape, hip, front, band: [0.45 * (nape.y - hip.y), nape.y - hip.y - 0.12] };
  const rig = pose ? pose(body) : null;

  // ---- roots: the scalp, down to the nape at the back, up to the hairline in front
  const scalpDir = () => {
    for (;;) {
      const u = rr(-0.5, 1), a = rr(0, Math.PI * 2), s = Math.sqrt(1 - u * u);
      v.set(Math.cos(a) * s, u, Math.sin(a) * s);
      const f = v.dot(front);
      if (u > -0.45 + smooth(-0.5, 0.8, f)) return v.clone();
    }
  };
  const rootOf = (d) => head.clone().addScaledVector(d, reachAt(d) + 0.004);

  // guides: spread evenly (each new one is the candidate farthest from those chosen)
  const cand = Array.from({ length: guides * 12 }, scalpDir);
  const gDir = [cand[0]];
  const far = cand.map((c) => c.distanceToSquared(cand[0]));
  while (gDir.length < guides) {
    let best = 0;
    for (let i = 1; i < cand.length; i++) if (far[i] > far[best]) best = i;
    gDir.push(cand[best]);
    for (let i = 0; i < cand.length; i++) far[i] = Math.min(far[i], cand[i].distanceToSquared(cand[best]));
  }
  const G = gDir.length;
  const gRoot = gDir.map(rootOf);

  // ---- simulation state ----------------------------------------------------------
  const P = new Float32Array(G * NP * 3), Q = new Float32Array(G * NP * 3), REST = new Float32Array(G * NP * 3);
  const seg = new Float32Array(G), margin = new Float32Array(G), phase = new Float32Array(G), catchW = new Float32Array(G);
  const tipY = head.y - R * length; // where the longest of it ends, down the middle of her back
  const sl = [0, 0, 0, 0];
  const cn = new THREE.Vector3();
  const collide = (i, m, slip) => {
    if (dome && P[i + 1] > head.y - R * 0.3) {
      // over the top of her head it lies on the skull itself. (Seen from across the
      // hill the slices below do as well; from beside her, as in the film, they
      // would leave the crown of her head cut off flat.)
      cn.set(P[i] - head.x, P[i + 1] - head.y, P[i + 2] - head.z);
      const len = cn.length();
      if (len > 1e-5) {
        cn.multiplyScalar(1 / len);
        const need = reachAt(cn) + m;
        if (len < need) {
          P[i] = head.x + cn.x * need; P[i + 1] = head.y + cn.y * need; P[i + 2] = head.z + cn.z * need;
          Q[i] += (P[i] - Q[i]) * slip; Q[i + 1] += (P[i + 1] - Q[i + 1]) * slip; Q[i + 2] += (P[i + 2] - Q[i + 2]) * slip;
        }
      }
      if (P[i + 1] > head.y) return;
    }
    const y = P[i + 1];
    if (y < minY + 0.02) P[i + 1] = minY + 0.02;
    sliceAt(y, sl);
    // The dropped seam and round outer sleeves stand proud of an ellipse
    // by up to eight millimetres. Ease this clearance out below the nape.
    if (costume) m += .012 * smooth(1.023, .932, y-minY);
    const rx = sl[2] + m, rz = sl[3] + m;
    if (rx <= m || rz <= m) return;
    const dx = P[i] - ox, dz = P[i + 2] - oz;
    const ex = (dx * right.x + dz * right.z - sl[0]) / rx, ez = (dx * front.x + dz * front.z - sl[1]) / rz;
    const e = Math.hypot(ex, ez);
    if (e >= 1) return;
    // out to the edge of the slice, the short way; from dead centre, out of her back
    const a = sl[0] + (e > 1e-4 ? ex / e : 0) * rx, b = sl[1] + (e > 1e-4 ? ez / e : -1) * rz;
    P[i] = ox + a * right.x + b * front.x; P[i + 2] = oz + a * right.z + b * front.z;
    // rubbing against her takes the speed out of it
    Q[i] += (P[i] - Q[i]) * slip; Q[i + 1] += (P[i + 1] - Q[i + 1]) * slip; Q[i + 2] += (P[i + 2] - Q[i + 2]) * slip;
  };
  // When she has moved, the same is done where the point would be were she at rest,
  // and what it was pushed by is carried back to where she is.
  const at = new Float32Array(3), push = [0, 0, 0];
  const collideTurned = (i, m, slip) => {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    // During the last turn an outer sleeve lies in front of the rotated
    // face. Here the obstacle is still on the chest, not on the skull.
    let w = 0;
    if (costume && y < nape.y-.035) rig.bodyRest(x, y, z, at);
    else w = rig.toRest(x, y, z, at);
    P[i] = at[0]; P[i + 1] = at[1]; P[i + 2] = at[2];
    collide(i, m, 0);
    const dx = P[i] - at[0], dy = P[i + 1] - at[1], dz = P[i + 2] - at[2];
    P[i] = x; P[i + 1] = y; P[i + 2] = z;
    if (dx === 0 && dy === 0 && dz === 0) return;
    rig.fromRest(dx, dy, dz, w, push);
    P[i] += push[0]; P[i + 1] += push[1]; P[i + 2] += push[2];
    Q[i] += (P[i] - Q[i]) * slip; Q[i + 1] += (P[i + 1] - Q[i + 1]) * slip; Q[i + 2] += (P[i + 2] - Q[i + 2]) * slip;
  };
  const down = new THREE.Vector3(0, -1, 0), dir = new THREE.Vector3(), n = new THREE.Vector3(), flow = new THREE.Vector3();
  for (let g = 0; g < G; g++) {
    const root = gRoot[g], d = gDir[g];
    // cut in a soft curve: shorter toward the sides, and no two locks quite alike
    const across = Math.abs(d.dot(right));
    const fwd = Math.max(d.dot(front), 0); // hair from the front has the crown to cross first
    const len = Math.max(R * 1.6, (root.y - tipY - R * 0.55 * across * across) * 1.12 + R * (0.5 + 1.2 * fwd)) * rr(0.84, 1.05);
    seg[g] = len / (NP - 1);
    margin[g] = rr(0.003, 0.018);
    phase[g] = root.x * 5 + root.z * 3.5 + rr(0, 2.4);
    // no two locks take the wind alike: the outer ones, and the finer ones, more
    catchW[g] = rr(0.7, 1.3) * (1 + 14 * margin[g]);
    // laid back over the scalp, parted down the middle, then hanging
    const f = fwd, side = Math.sign(d.dot(right)) || 1;
    v.copy(root);
    for (let k = 0; k < NP; k++) {
      const i = (g * NP + k) * 3;
      P[i] = v.x; P[i + 1] = v.y; P[i + 2] = v.z;
      n.subVectors(v, head);
      const off = n.length() / R;
      n.normalize();
      // swept back off her brow and over the crown, the way this wind would leave it
      flow.copy(down).addScaledVector(front, -0.55 - 1.3 * Math.max(f, 0)).addScaledVector(right, side * 0.3 * Math.max(f, 0));
      flow.addScaledVector(n, -flow.dot(n)).normalize();
      dir.copy(flow).lerp(down, smooth(1.05, 1.6, off) * 0.9 + (v.y < head.y - R * 0.6 ? 0.5 : 0)).normalize();
      v.addScaledVector(dir, seg[g]);
      // stay outside the skull while it is being laid
      n.subVectors(v, head);
      const reachHere = reachAt(dir.copy(n).normalize()) + 0.004;
      if (v.y > head.y - R * 0.8 && n.length() < reachHere) v.copy(head).addScaledVector(dir, reachHere);
    }
  }
  Q.set(P);
  REST.set(P);
  // how firmly the first few points hold their place: hair leaves the scalp the way it grows
  const HOLD = [1, 0.75, 0.4, 0.16, 0.05];
  // ...and that goes where her head goes: the roots with it, the rest of each guide after them
  const held = rig ? new Float32Array(G * HOLD.length * 3) : null;
  function ride() {
    for (let g = 0; g < G; g++) for (let k = 0; k < HOLD.length; k++) {
      const i = (g * NP + k) * 3, o = (g * HOLD.length + k) * 3;
      v.set(REST[i], REST[i + 1], REST[i + 2]).applyMatrix4(rig.head);
      held[o] = v.x; held[o + 1] = v.y; held[o + 2] = v.z;
      if (k === 0) {
        Q[i] = P[i]; Q[i + 1] = P[i + 1]; Q[i + 2] = P[i + 2];
        P[i] = v.x; P[i + 1] = v.y; P[i + 2] = v.z;
      }
    }
  }

  const wind = [0, 0, 0];
  const gust = [0, -1000, 0, 0, 0]; // strength, front, lift, the breath ahead of it, the film's rush of rising air
  const windAt = (x, y, z, t, ph) => {
    const along = x * WIND_X + z * WIND_Z;
    const swell = 0.5 + 0.32 * Math.sin(t * 0.5 - along * 0.16) + 0.18 * Math.sin(t * 0.83 - along * 0.31 + 1.7);
    let speed = 0.6 + 3.7 * Math.pow(Math.max(swell, 0), 1.3);
    // a gust sent across the hill (as GUST in materials.js)
    const fp = gust[1] + PRE_GAP;
    const g = gust[0] * smooth(gust[1] + 3, gust[1] - 5, along) + gust[3] * smooth(fp + 3, fp - 5, along) * smooth(fp - 30, fp - 14, along);
    // The long swell on the wallpaper should not read as a second
    // gust just before the breath sweeps through the meadow.
    if (film) speed *= .32 + .18*smooth(18.5,19.45,t-FILM.t0);
    speed += (film ? 7.1 : 8.5) * g;
    speed *= 1 + 0.3 * Math.sin(t * 2.3 + ph) * Math.sin(t * 1.1 + ph * 2.0);
    const cross = (Math.sin(t * 1.7 + ph * 2.2 + y * 3.0) * 0.9 + Math.sin(t * 3.3 + ph * 4.1) * 0.55 + Math.sin(t * 5.9 + ph * 7.3 + y * 9.0) * 0.25) * (0.4 + 0.3 * speed);
    wind[0] = WIND_X * speed - WIND_Z * cross;
    // (rising air lifts it whichever way the gust blows: the film's comes back the other way)
    wind[1] = 0.16 * speed + (0.45 * Math.sin(t * 1.9 + ph * 3.3) + 0.3 * Math.sin(t * 4.3 + ph * 5.7)) * (0.5 + 0.2 * speed) + 3.2 * gust[2] * Math.abs(g);
    // (and in the film, after that gust, the air goes up past her fast enough to take most of
    // the weight off the ends of her hair: they float, and the light air there is carries them
    // out to the side, more as it swells and less as it slackens. Not the whole of that air:
    // all of it would stand her hair on end.)
    if (film) wind[1] += UPDRAFT * gust[4] * (1 + 0.16 * Math.sin(t * 1.7) + 0.08 * Math.sin(t * 3.1 + ph * 4.7));
    wind[2] = WIND_Z * speed + WIND_X * cross;
  };

  const GRAVITY = 9.8, GATHER = 15;
  function step(t) {
    const h = STEP, damp = 0.99;
    for (let g = 0; g < G; g++) {
      const ph = phase[g];
      for (let k = 1; k < NP; k++) {
        const i = (g * NP + k) * 3;
        const u = k / (NP - 1);
        const vx = (P[i] - Q[i]) * damp, vy = (P[i + 1] - Q[i + 1]) * damp, vz = (P[i + 2] - Q[i + 2]) * damp;
        windAt(P[i], P[i + 1], P[i + 2], t, ph);
        // the ends are lighter and catch more of the wind
        const cd = (0.9 + 1.5 * u) * catchW[g];
        let ax = cd * (wind[0] - vx / h), ay = cd * (wind[1] - vy / h) - GRAVITY, az = cd * (wind[2] - vz / h);
        // long hair is worn down the back: below the chin it is drawn in behind her
        // shoulders rather than draped over them
        // (behind where her shoulders are now, if she has leaned or turned them)
        let px = P[i], py = P[i + 1], pz = P[i + 2];
        if (rig) { rig.bodyRest(px, py, pz, at); px = at[0]; py = at[1]; pz = at[2]; }
        if (py < head.y - R * 0.6) {
          const off = (px - head.x) * right.x + (pz - head.z) * right.z;
          const fwd = (px - head.x) * front.x + (pz - head.z) * front.z;
          // (the ends are left freer, to fly)
          const pull = -GATHER * (1 - 0.55 * u) * off, back = -GATHER * 0.6 * Math.max(fwd + R * 0.5, 0);
          const fx = pull * right.x + back * front.x, fz = pull * right.z + back * front.z;
          if (rig) { rig.fromRest(fx, 0, fz, 0, push); ax += push[0]; ay += push[1]; az += push[2]; }
          else { ax += fx; az += fz; }
        }
        Q[i] = P[i]; Q[i + 1] = P[i + 1]; Q[i + 2] = P[i + 2];
        P[i] += vx + ax * h * h; P[i + 1] += vy + ay * h * h; P[i + 2] += vz + az * h * h;
        if (k < HOLD.length) {
          const s = HOLD[k];
          if (held) {
            const o = (g * HOLD.length + k) * 3;
            P[i] += (held[o] - P[i]) * s; P[i + 1] += (held[o + 1] - P[i + 1]) * s; P[i + 2] += (held[o + 2] - P[i + 2]) * s;
          } else {
            P[i] += (REST[i] - P[i]) * s; P[i + 1] += (REST[i + 1] - P[i + 1]) * s; P[i + 2] += (REST[i + 2] - P[i + 2]) * s;
          }
        }
      }
      for (let it = 0; it < 3; it++) {
        for (let k = 1; k < NP; k++) {
          const i = (g * NP + k) * 3, j = i - 3;
          let dx = P[i] - P[j], dy = P[i + 1] - P[j + 1], dz = P[i + 2] - P[j + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6, s = seg[g] / d;
          P[i] = P[j] + dx * s; P[i + 1] = P[j + 1] + dy * s; P[i + 2] = P[j + 2] + dz * s;
          if (k >= 2) (rig ? collideTurned : collide)(i, margin[g], 0.12);
        }
        // a hair does not kink: ease each point toward the line between its neighbours
        for (let k = 2; k < NP - 1; k++) {
          const i = (g * NP + k) * 3;
          for (let c = 0; c < 3; c++) P[i + c] += ((P[i - 3 + c] + P[i + 3 + c]) / 2 - P[i + c]) * 0.1;
        }
      }
    }
  }

  // ---- the guides as a texture: xyz relative to her head, w = how much sun gets there
  const data = new Float32Array(G * NP * 4);
  const tex = new THREE.DataTexture(data, NP, G, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  const headRx = slices[eq * 4 + 2] * 1.05, headRz = slices[eq * 4 + 3] * 1.05;
  const sx = sunDir.x * right.x + sunDir.z * right.z, sz = sunDir.x * front.x + sunDir.z * front.z;
  // `ahead` (0..1) is how far the frame is past the last step: the hair is carried
  // on at its own speed, so it moves smoothly at any frame rate
  // the middle of her head, where it is now: the strands are drawn from there
  const centre = rig ? head.clone() : head;
  function upload(ahead) {
    if (rig) centre.copy(head).applyMatrix4(rig.head);
    for (let g = 0; g < G; g++) for (let k = 0; k < NP; k++) {
      const i = (g * NP + k) * 3, o = (g * NP + k) * 4;
      data[o] = P[i] + (P[i] - Q[i]) * ahead - centre.x; data[o + 1] = P[i + 1] + (P[i + 1] - Q[i + 1]) * ahead - centre.y; data[o + 2] = P[i + 2] + (P[i + 2] - Q[i + 2]) * ahead - centre.z;
      // the sun is on the horizon: its ray stays in this slice of her. How close
      // does it pass to the middle of the slice on its way out?
      sliceAt(P[i + 1], sl);
      // the hair is in the sun's way as much as she is: where it hangs, the
      // shadow is at least as wide as her head
      if (P[i + 1] < head.y && P[i + 1] > tipY) { sl[2] = Math.max(sl[2], headRx); sl[3] = Math.max(sl[3], headRz); }
      let lit = 1;
      if (sl[2] > 1e-3 && sl[3] > 1e-3) {
        const px = P[i] - ox, pz = P[i + 2] - oz;
        const ex = (px * right.x + pz * right.z - sl[0]) / sl[2], ez = (px * front.x + pz * front.z - sl[1]) / sl[3];
        const dx = sx / sl[2], dz = sz / sl[3];
        const tc = -(ex * dx + ez * dz) / (dx * dx + dz * dz);
        if (tc > 0) lit = smooth(1.0, 1.7, Math.hypot(ex + dx * tc, ez + dz * tc));
      }
      data[o + 3] = lit;
    }
    if (costume) costume.shade(data, NP);
    tex.needsUpdate = true;
  }

  // ---- strands ---------------------------------------------------------------------
  const M = film ? (strands > 10000 ? 38 : 18) : 22; // points drawn along a strand
  const base = new THREE.BufferGeometry();
  {
    const p = new Float32Array(M * 2 * 3), idx = [];
    for (let j = 0; j < M; j++) {
      p[j * 6] = j / (M - 1); p[j * 6 + 1] = -1;
      p[j * 6 + 3] = j / (M - 1); p[j * 6 + 4] = 1;
      if (j < M - 1) idx.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2);
    }
    base.setAttribute('position', new THREE.BufferAttribute(p, 3)); // x: along the strand, y: which edge
    base.setIndex(idx);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute('position', base.attributes.position);
  const iG = new Float32Array(strands * 3), iW = new Float32Array(strands * 3), iOff = new Float32Array(strands * 3), iLock = new Float32Array(strands * 4), iRnd = new Float32Array(strands * 4);
  for (let s = 0; s < strands; s++) {
    const d = scalpDir(), root = rootOf(d);
    // the three guides rooted nearest
    const near = [[-1, Infinity], [-1, Infinity], [-1, Infinity]];
    for (let g = 0; g < G; g++) {
      const q = root.distanceToSquared(gRoot[g]);
      if (q < near[2][1]) {
        near[2] = [g, q];
        near.sort((a, b) => a[1] - b[1]);
      }
    }
    // strands gather toward their nearest guide by differing amounts: locks, not a sheet
    const gather = rr(1, 2.6);
    let sum = 0;
    const w = near.map(([, q]) => { const x = Math.pow(1 / (q + 1e-5), gather); sum += x; return x; });
    v.set(0, 0, 0);
    for (let k = 0; k < 3; k++) {
      iG[s * 3 + k] = near[k][0];
      iW[s * 3 + k] = w[k] / sum;
      v.addScaledVector(gRoot[near[k][0]], w[k] / sum);
    }
    iOff[s * 3] = root.x - v.x; iOff[s * 3 + 1] = root.y - v.y; iOff[s * 3 + 2] = root.z - v.z;
    // where it sits within the lock of its nearest guide, and how tightly that lock gathers it
    const lock = gRoot[near[0][0]];
    iLock[s * 4] = root.x - lock.x; iLock[s * 4 + 1] = root.y - lock.y; iLock[s * 4 + 2] = root.z - lock.z;
    iLock[s * 4 + 3] = rr(0.2, 0.8);
    iRnd[s * 4] = rand() < 0.22 ? rr(0.5, 0.84) : rr(0.84, 1); // length: mostly one length, a good few shorter so the hem is soft
    iRnd[s * 4 + 1] = rand(); // which layer it lies in, inside to outside
    iRnd[s * 4 + 2] = rand(); // phase
    iRnd[s * 4 + 3] = rand() < 0.08 ? rr(0.5, 1) : rand() * 0.2;
    if (film) {
      // Give each guide its own cut. Keep most of the fibres together
      // through the middle, branching into fine uneven points at the end.
      const id = near[0][0], drift = .5 + .5 * Math.sin(3.76*id + .92*Math.sin(id));
      const tip = iRnd[s*4];
      if (tip > .7) iRnd[s*4] = .862 + .138*drift - .72*(1-tip);
    } // how far it strays from its lock
  }
  geometry.setAttribute('iG', new THREE.InstancedBufferAttribute(iG, 3));
  geometry.setAttribute('iW', new THREE.InstancedBufferAttribute(iW, 3));
  geometry.setAttribute('iOff', new THREE.InstancedBufferAttribute(iOff, 3));
  geometry.setAttribute('iLock', new THREE.InstancedBufferAttribute(iLock, 4));
  geometry.setAttribute('iRnd', new THREE.InstancedBufferAttribute(iRnd, 4));
  geometry.instanceCount = strands;

  const material = new THREE.ShaderMaterial({
    alphaToCoverage: film,
    defines: film ? { FILM_HAIR: 1 } : {},
    side: THREE.DoubleSide,
    uniforms: {
      uGuides: { value: tex },
      ...(costume ? { uLocks: girl.material.uniforms.uLocks } : {}),
      uHead: { value: centre },
      uFace: { value: new THREE.Vector3(-Math.sin(29 * Math.PI / 180), 0, Math.cos(29 * Math.PI / 180)).transformDirection(girl.matrixWorld) },
      uTurn: { value: rig ? rig.turned : new THREE.Matrix3() },
      uChest: { value: rig ? rig.chest : front },
      uR: { value: R },
      uSunDir: { value: sunDir },
      uTime: time,
      uScale: scale,
      uGust: { value: 0.5 },
    },
    vertexShader: /* glsl */ `
      precision highp float;
      precision highp sampler2D;
      attribute vec3 iG;
      attribute vec3 iW;
      attribute vec3 iOff;
      attribute vec4 iLock;
      attribute vec4 iRnd;
      uniform sampler2D uGuides;
      uniform vec3 uHead;
      uniform float uR;
      uniform float uScale;
      uniform float uTime;
      uniform float uGust;
      #ifdef FILM_HAIR
      uniform highp sampler3D uLocks;
      uniform vec3 uFace;
      uniform mat3 uTurn; // how her head is turned from where it rests
      uniform vec3 uChest; // and the way her chest faces
      varying float vFore;
      varying vec2 vSilk; // lock tone and subpixel coverage
      #endif
      varying vec3 vT;
      varying vec3 vW;
      varying vec3 vOut;
      varying vec4 vRnd;
      varying float vU;
      varying float vLit;
      varying float vEdge;
      const float NPf = ${NP}.0;
      // a guide, read smoothly between its points
      vec4 guide(float g, float s) {
        float i = clamp(floor(s), 0.0, NPf - 2.0), f = clamp(s - i, 0.0, 1.0);
        int gi = int(g + 0.5), k = int(i);
        vec4 p0 = texelFetch(uGuides, ivec2(max(k - 1, 0), gi), 0);
        vec4 p1 = texelFetch(uGuides, ivec2(k, gi), 0);
        vec4 p2 = texelFetch(uGuides, ivec2(k + 1, gi), 0);
        vec4 p3 = texelFetch(uGuides, ivec2(min(k + 2, ${NP - 1}), gi), 0);
        vec4 a = 2.0 * p1, b = p2 - p0, c = 2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3, d = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
        return 0.5 * (a + b * f + c * f * f + d * f * f * f);
      }
      vec4 strand(float u) {
        float s = u * iRnd.x * (NPf - 1.0);
        vec4 near = guide(iG.x, s);
        vec4 p = near * iW.x + guide(iG.y, s) * iW.y + guide(iG.z, s) * iW.z;
        #ifdef FILM_HAIR
        p.xyz += uTurn * iOff;
        #else
        p.xyz += iOff;
        #endif
        // toward the ends hair gathers into locks: each strand closes on its nearest guide
        // and each lock draws in to a point at its tip
        float tip = smoothstep(0.45, 1.0, u);
        #ifdef FILM_HAIR
        float settle = 1. - smoothstep(.31,1.14,uGust);
        float curl = smoothstep(.62,1.,u) * settle;
        // Continue the guide's tangent a little past the last knot in
        // still air. At full wind the measured guide is the entire lock.
        vec3 last = texelFetch(uGuides,ivec2(${NP-1},int(iG.x)),0).xyz;
        vec3 before = texelFetch(uGuides,ivec2(${NP-2},int(iG.x)),0).xyz;
        near.xyz += (last-before)*curl*(.93+1.17*sin(iG.x*1.67));
        near.xyz += uTurn * iLock.xyz * (1.-.19*u) * (1.-.84*smoothstep(.67,1.,u));
        #else
        near.xyz += iLock.xyz * (1.0 - 0.3 * u) * (1.0 - 0.82 * tip);
        #endif
        p = mix(p, near, mix(iLock.w, 0.92, tip * (1.0 - step(0.5, iRnd.w))) * smoothstep(0.12, 0.9, u));
        #ifdef FILM_HAIR
        p.xyz = mix(p.xyz,near.xyz, .58*curl*(1.-smoothstep(.24,.68,iRnd.w)));
        #endif
        float ph = iRnd.z * 6.2831;
        // out from her, roughly: away from the axis of her head and neck
        vec3 o = normalize(vec3(p.x, 0.15 * uR, p.z) + 1e-4);
        vec3 side = normalize(cross(o, vec3(0.0, 1.0, 0.0)));
        // layers: some strands lie on top of the rest
        p.xyz += o * (iRnd.y * iRnd.y) * 0.011 * smoothstep(0.02, 0.3, u);
        // no two hairs run quite parallel; a few stray well clear of their lock
        float stray = iRnd.w * u * u;
        #ifdef FILM_HAIR
        // A small number of flyaways leave the surface in a shallow arc.
        float loose = smoothstep(.78,1.,iRnd.w);
        // Each lock has a raised centre. Fine outliers arch just above
        // the crown and return to the same lock as they pass the ears.
        float core = 1.-smoothstep(.002,.034,length(iLock.xyz));
        float roll = .009*core + .005*sin(iG.x*2.399);
        vec3 radial = normalize(p.xyz+vec3(0.,.003,0.));
        p.xyz += mix(radial,o,smoothstep(.15,.50,u))*roll*smoothstep(0.,.25,u)*(1.-.8*tip);
        p.xyz += radial * smoothstep(.905,1.,iRnd.w)*(.014+.005*sin(ph+u*12.))
                     *smoothstep(0.,.105,u)*(1.-smoothstep(.13,.46,u));
        stray *= 1.-.61*curl*(1.-loose);
        p.xyz += o * loose * (.014+.007*sin(ph+u*8.)) * sin(3.14159*u);
        #endif
        p.xyz += (side * sin(u * 7.0 + ph) + o * (0.6 + 0.4 * cos(u * 5.0 + ph * 1.7))) * (0.004 + 0.05 * stray);
        // each lock hangs in its own slow wave
        float lk = iG.x * 2.399;
        p.xyz += (side * sin(u * 4.6 + lk) + o * 0.5 * cos(u * 3.7 + lk * 1.3)) * 0.011 * u * iLock.w;
        // and the loose ends shiver when it blows
        p.xyz += (side * sin(u * 23.0 + ph * 3.1 + uTime * 6.0) + o * cos(u * 17.0 + ph * 2.3 + uTime * 4.7)) * u * u * (0.002 + (0.004 + 0.02 * iRnd.w) * uGust);
        #ifdef FILM_HAIR
        // Some interpolated paths take a shortcut between guides on opposite
        // sides of the face. Comb these around the temples in the head frame.
        vec3 local = p.xyz * uTurn;
        vec3 right = vec3(uFace.z,0.,-uFace.x);
        float across = dot(local,right);
        float fwd = dot(local,uFace);
        float brow = smoothstep(.18,.65,fwd/uR)
                   * (1.-smoothstep(.08,.44,local.y/uR)) * smoothstep(-1.40,-.84,local.y/uR);
        // When the gust lifts the ends to eye level they are already clear
        // of her face. Leave their direction to the simulated guides.
        brow *= 1. - smoothstep(1.04,1.60,length(local.xz)/uR);
        float sweep = max(0., fwd-.34*uR)*brow;
        float rx = sqrt(max(0.,across*across+sweep*(2.*fwd-sweep)));
        float part = 2.*smoothstep(-.17,.17,across/uR)-1.;
        // The guide itself may clear the ear while its interpolation with
        // two neighbours cuts inside the cheek. Give the interpolated fibre
        // the same clearance, easing off below the jaw and above the temple.
        float along = fwd-sweep;
        float comb = mix(across,part*rx,brow);
        float ear = smoothstep(-1.32,-.80,local.y/uR) * (1.-smoothstep(.02,.36,local.y/uR));
        ear *= smoothstep(-.42,-.05,along/uR) * smoothstep(.12,.43,abs(comb)/uR);
        float boundary = (.765+.032*iRnd.y)*uR;
        float margin = max(0.,boundary-length(vec2(comb,along)));
        comb += sign(comb)*ear*margin;
        // Carry the temple locks outside the lower cheek until the jaw
        // has cleared them. A smooth bend avoids bristles at the chin.
        float jaw = smoothstep(-1.46,-.94,local.y/uR)*(1.-smoothstep(-.73,-.30,local.y/uR));
        jaw *= smoothstep(-.04,.36,along/uR)*smoothstep(.035,.20,abs(comb)/uR);
        comb += sign(comb)*max(0.,(.66+.065*iRnd.y)*uR-abs(comb))*jaw;
        p.xyz += uTurn * (right*(comb-across) - uFace*sweep);
        #endif
        return p;
      }
      void main() {
        float u = position.x;
        // the last stretch looks back along itself: there is nothing past the tip
        float du = u > 0.9 ? -0.03 : 0.03;
        vec4 a = strand(u), b = strand(u + du);
        vec3 p = a.xyz + uHead;
        vec3 T = normalize((b.xyz - a.xyz) * sign(du));
        vec3 V = normalize(cameraPosition - p);
        vec3 across = normalize(cross(T, V));
        vec4 mv = viewMatrix * vec4(p, 1.0);
        // never thinner than about a pixel, so a strand does not break into dashes
        float px = uScale / -mv.z;
        float width = max(0.0032 * (1.0 - 0.6 * smoothstep(0.8, 1.0, u)), 1.05 / px);
        #ifdef FILM_HAIR
        float fly = smoothstep(.27,.79,iRnd.w);
        float gauge = mix(.00164,.00057,fly)*(.78+.40*iRnd.z);
        gauge *= .62+.38*smoothstep(0.,.12,u);
        float taper = 1.-.96*smoothstep(mix(.72,.60,smoothstep(.43,1.21,uGust)),1.,u);
        gauge *= 1.+.25*smoothstep(.31,.81,u)*(1.-fly);
        float pixels = gauge*px*taper;
        // MSAA alpha-to-coverage keeps a fine line continuous when the
        // camera retreats. Let its coverage fall away all the way to zero.
        float cover = mix(.90+.37*iRnd.y,.42,fly)*(1.-.92*smoothstep(.816,1.,u));
        width = max(.94,pixels+.18)/px;
        float core = 1.-smoothstep(.002,.032,length(iLock.xyz));
        float tone = sin(iG.x*2.399);
        // Fresnel falloff across a curved lock. Deeper fibres pick up
        // less sky than the raised spine and the unoccluded outer layer.
        float recess = texture(uLocks,a.xyz+vec3(.5,.76,.5)+vec3(.0,.037,.0)+V*.038).r;
        float fullness = mix(tone, .84*tone + .89*(core-.5) - .56*recess, smoothstep(.09,.4,u));
        vSilk = vec2(fullness, clamp(max(cover,pixels/(width*px)),0.,1.));
        #endif
        p += across * position.y * width * 0.5;
        vT = T;
        vW = p;
        #ifdef FILM_HAIR
        vOut = a.xyz/uR;
        #else
        vOut = normalize(vec3(a.x, 0.15 * uR, a.z) + 1e-4);
        #endif
        vRnd = iRnd;
        vU = u;
        vLit = a.w;
        vEdge = position.y;
        #ifdef FILM_HAIR
        // The locks that hang in front of her, under her chin, against her neck and
        // collar, where the viewer sees them past her neck and within the outline of
        // her head (she has turned it far round), not at the rim of her hair.
        vec2 on = normalize(uHead.xz - cameraPosition.xz);
        vFore = smoothstep(0.03 * uR, 0.30 * uR, dot(a.xz, uChest.xz)) * (1.0 - smoothstep(-0.78 * uR, -0.45 * uR, a.y))
          * (1.0 - smoothstep(1.20 * uR, 1.65 * uR, length(a.xz)))
          * smoothstep(-0.1 * uR, 0.15 * uR, dot(a.xz, on)) * (1.0 - smoothstep(0.88 * uR, 1.17 * uR, abs(a.x * on.y - a.z * on.x)));
        #endif
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uSunDir;
      varying vec3 vT;
      varying vec3 vW;
      varying vec3 vOut;
      varying vec4 vRnd;
      varying float vU;
      varying float vLit;
      varying float vEdge;
      #ifdef FILM_HAIR
      varying float vFore;
      varying vec2 vSilk; // lock tone and subpixel coverage
      #endif
      ${HAZE}
      ${film ? SILK : ''}
      // light off a fibre: brightest where the eye sits on the cone of reflection
      // around it. 'shift' slides the cone toward the root or the tip.
      float lobe(vec3 T, vec3 L, vec3 V, float shift, float power) {
        float tl = dot(T, L) + shift, tv = dot(T, V);
        float c = sqrt(max(1.0 - tl * tl, 0.0)) * sqrt(max(1.0 - tv * tv, 0.0)) - tl * tv;
        return pow(max(c, 0.0), power);
      }
      void main() {
        vec3 T = normalize(vT);
        vec3 V = normalize(cameraPosition - vW);
        vec3 L = uSunDir;
        #ifdef FILM_HAIR
        vec3 c = silk(vOut,T,V,L,vSilk.x,vRnd.y,vRnd.z,smoothstep(.32,.95,vRnd.w),clamp(vU,0.,1.),vLit,clamp(vFore,0.,1.));
        float lengthwise = smoothstep(.14,.57,vU) * (1.-.73*vFore) * (1.-.63*smoothstep(1.47,2.8,length(vOut.xz)));
        float roll = smoothstep(-.98,1.18,vSilk.x);
        float glint = exp(-pow(abs(vOut.y+1.19+.18*vSilk.x),2.)*1.23);
        // Down the loose length each lock is a ridge with a dark gap beside it;
        // without that depth the hair hangs as one flat curtain.
        c *= mix(1.,.40+1.34*roll,lengthwise);
        c += vec3(.047,.026,.026)*glint*roll*roll*lengthwise*(.63+.43*vRnd.y);
        c *= 1.-.04*min(vEdge*vEdge,1.);
        float alpha = clamp(vSilk.y,0.,1.) * (1. - .80*smoothstep(.93,1.,vU));
        gl_FragColor = vec4(applyHaze(c, vW, cameraPosition, uSunDir), alpha);
        #else
        // each strand its own shade of dark brown, a touch lighter toward the ends
        vec3 base = vec3(0.034, 0.02, 0.023) * (0.55 + 0.9 * vRnd.z) * (0.8 + 0.5 * vU);
        // buried strands, and those near the scalp, see less of everything
        float open = (0.35 + 0.65 * vRnd.y) * (0.45 + 0.55 * smoothstep(0.0, 0.35, vU));
        float tl = dot(T, L);
        float sinTL = sqrt(max(1.0 - tl * tl, 0.0));
        // the sun reaches the outside of the hair; what lies under is in its shade
        vec3 sun = vec3(2.5, 0.78, 0.3) * vLit * (0.12 + 0.88 * vRnd.y * vRnd.y);
        vec3 c = base * sun * sinTL * 2.2 * open;
        // two highlights: a white one off the surface, a coloured one from inside the fibre
        float wob = 0.06 * (vRnd.z - 0.5);
        c += sun * (0.1 * lobe(T, L, V, -0.1 + wob, 70.0) + base * 3.4 * lobe(T, L, V, 0.14 + wob, 14.0)) * open;
        // the sun behind a veil of hair: it comes through red-gold
        float through = pow(max(dot(-V, L), 0.0), 5.0);
        c += sun * vec3(1.0, 0.5, 0.25) * through * (0.03 + 0.13 * sinTL);
        // the dusk sky: a soft band of sheen from overhead, and the glow behind the viewer
        vec3 skyUp = vec3(0.1, 0.1, 0.18), skyBack = vec3(0.22, 0.1, 0.09);
        c += base * (skyUp * (0.6 + 0.4 * vOut.y) + skyBack) * 2.2 * open;
        c += skyUp * 0.35 * lobe(T, vec3(0.0, 1.0, 0.0), V, -0.08 + wob, 28.0) * open;
        c += skyBack * 0.2 * lobe(T, normalize(vec3(-uSunDir.x, 0.5, -uSunDir.z)), V, 0.1 + wob, 12.0) * open;
        // round the ribbon off a little so it reads as a fibre
        c *= 0.8 + 0.2 * (1.0 - vEdge * vEdge);
        gl_FragColor = vec4(applyHaze(c, vW, cameraPosition, uSunDir), 1.0);
        #endif
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;

  // ---- time -------------------------------------------------------------------------
  let simT = null;
  function settle(t) {
    P.set(REST);
    if (rig) {
      // as she is when the film opens
      rig.at(0);
      for (let i = 0; i < P.length; i += 3) {
        v.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(rig.head);
        P[i] = v.x; P[i + 1] = v.y; P[i + 2] = v.z;
      }
      ride();
    }
    Q.set(P);
    // let it fall into place and take up the wind before anyone sees it
    for (let i = 240; i > 0; i--) step(t - i * STEP);
    simT = t;
  }
  let shownT = null;
  // The film always steps from the same settled pose. Sample the wind
  // at the integration step, even when display frames skip or repeat.
  let tick = -1;
  function update(t) {
    if (t === shownT) return; // time is frozen: nothing has moved
    shownT = t;
    if (film) {
      const target = Math.floor((t - FILM.t0 + 1e-6) * FILM.fps);
      if (tick < 0 || target < tick) {
        setGust(0, -1000, 0);
        settle(FILM.t0);
        tick = 0;
      }
      while (tick < target) {
        const T = ++tick / FILM.fps;
        const w = filmWind(T);
        setGust(w.strength, w.front, w.lift, w.pre, w.rush);
        simT = FILM.t0 + T;
        if (rig) { rig.at(T); ride(); }
        step(simT);
      }
    } else {
      if (simT === null || t < simT || t - simT > 0.5) settle(t);
      let n = 0;
      while (simT + STEP <= t && n++ < 4) { simT += STEP; step(simT); }
      if (t - simT > STEP * 4) simT = t; // fell behind: let it go rather than spiral
    }
    windAt(head.x, head.y, head.z, t, 0);
    material.uniforms.uGust.value = Math.hypot(wind[0], wind[2]) / 5;
    upload(Math.min(1, Math.max(0, (t - simT) / STEP)));
  }
  const setGust = (strength, front, lift, pre = 0, rush = 0) => { gust[0] = strength; gust[1] = front; gust[2] = lift; gust[3] = pre; gust[4] = rush; };
  return { mesh, update, setGust, body, headPose: rig?.head ?? new THREE.Matrix4(), counts: { guides: G, strands } };
}
