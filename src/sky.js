import * as THREE from 'three';
import { NOISE } from './noise.js';

// The film's default clouds are in cloudVolume.js. They share the dome,
// sun, gradient and noise atlas with the wallpaper.
//
// The painted backdrop. A dome shader lays down the dusk
// gradient, stars, the sun and its flattened glow, then a stack of art-directed
// cloud layers: each one is a mask that says where that kind of cloud lives in
// the composition, a domain-warped noise that gives it its torn brush edge, and
// a rim-light ramp from dark bodies through crimson and coral to gold. Layers
// drift at their own speeds. All noise comes from one small tileable texture
// baked at start-up, so a layer costs a handful of texture fetches.
// The composition was made for one fixed camera. Where another camera looks
// past that picture's edges the layers are finished off rather than left to run
// on: the dusk deepens to the zenith under a little high cirrus, the fire
// cirrus feathers out, a cumulus bank stands beyond the left edge and the tower
// on the right gets a foot. All of that is gated to leave the picture untouched.
// All output is linear HDR; tone mapping happens in the final post pass.

// ---- noise atlas ------------------------------------------------------------
// R, G: two fbm fields (6 octaves from 4 cells per tile)   B: billow (inverted
// Worley, cauliflower tops)   A: fine fbm (5 octaves from 12 cells per tile)
const noiseFragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
${NOISE}

float vnoiseP(vec2 p, float per, float seed) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash12(mod(i, per) + seed);
  float b = hash12(mod(i + vec2(1.0, 0.0), per) + seed);
  float c = hash12(mod(i + vec2(0.0, 1.0), per) + seed);
  float d = hash12(mod(i + vec2(1.0, 1.0), per) + seed);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbmP(vec2 uv, float per, float seed, float gain) {
  float a = 0.5, s = 0.0, n = 0.0;
  for (int i = 0; i < 6; i++) {
    s += a * vnoiseP(uv * per + seed * 0.37, per, seed + float(i) * 19.1);
    n += a; per *= 2.0; a *= gain;
  }
  return s / n;
}
float worleyP(vec2 p, float per, float seed) {
  vec2 i = floor(p), f = fract(p);
  float d = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 c = mod(i + g, per) + seed;
    vec2 o = vec2(hash12(c), hash12(c + 53.7));
    vec2 r = g + o - f;
    d = min(d, dot(r, r));
  }
  return sqrt(d);
}
float billowP(vec2 uv, float per, float seed) {
  float a = 0.5, s = 0.0, n = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * (1.0 - min(worleyP(uv * per, per, seed + float(i) * 7.7), 1.0));
    n += a; per *= 2.0; a *= 0.5;
  }
  return s / n;
}
void main() {
  gl_FragColor = vec4(
    fbmP(vUv, 4.0, 3.0, 0.5),
    fbmP(vUv, 4.0, 131.0, 0.5),
    billowP(vUv, 5.0, 11.0),
    fbmP(vUv, 12.0, 257.0, 0.55));
}
`;

// ---- dome -------------------------------------------------------------------
const domeFragment = (clouds) => /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform float uTime;
uniform sampler2D uNoise;
#ifdef DUSK
// The film's evening moves on while it plays (film.js duskAt): 0 the sky as painted, 1 the last of
// the sun going under. The sun itself sinks with uSunDir; this draws the band of colour down
// toward the horizon after it, cools its gold to ember red and lets the stars through.
uniform float uDusk;
#endif
#ifdef CLOUD_SEA
uniform float uVeil;
#endif
uniform vec4 uDeck;      // on, the height of its tops (world y), relief (m), size of one noise tile (m)
uniform vec4 uDeckLook;  // rows (how far the tops are drawn out across the line to the sun), billow (0 smooth swells .. 1 cauliflower), haze distance (m), heads (the great heads by the hill and the ranks far out: 0 none .. 1)
varying vec3 vDir;
${NOISE}

// The painting is composed on a frame: the gnomonic projection of the sky about
// a fixed world axis (straight ahead, pitched up 16.6 degrees). Frame units run
// x 0..100 left to right and y 0..54.5 top to bottom, the horizon lies at 44.7.
// Being a function of world direction only, the picture stays put when the
// camera looks around.
const float TX = 0.85408;
const vec3 AXF = vec3(0.0, 0.28569, -0.95832);
const vec3 AXU = vec3(0.0, 0.95832, 0.28569);
const float HORIZON_Y = 44.70;

vec2 toFrame(vec3 d) {
  float w = max(dot(d, AXF), 0.12);
  return vec2((d.x / (w * TX) + 1.0) * 50.0, (0.545 - dot(d, AXU) / (w * TX)) * 50.0);
}

vec4 nz(vec2 p) { return texture2D(uNoise, p); }

// Warped cloud field. x: broad shape, y: fine tearing, z: billow.
vec3 field(vec2 p, float warp, vec2 evolve) {
  vec4 w = nz(p * 0.41 + vec2(0.13, 0.71) + evolve);
  vec2 q = p + (w.rg - 0.5) * warp;
  vec4 a = nz(q);
  vec4 b = nz(q * 3.7 + vec2(0.29, 0.53));
  return vec3(a.r, b.a, a.b * 0.72 + b.b * 0.28);
}

#ifdef FILM_CLOUDS
${clouds?.cloudMarch ?? ''}
#else
// ---- the cloud deck below the hill (film only) --------------------------------
// The sea of clouds seen from above: a height field on a level some way below the
// summit, found by walking the ray down through it, so the tops stand in front of
// one another and slide past as the viewer moves. 0 in the hollows, 1 on the tops;
// a few great heads near the hill stand higher than that. On the cotton sea
// we walk on a little way into the cloud, through smaller and smaller billows.
const float DECK_MAX = 1.9;
float deckH(vec2 xz, float lod) {
  vec2 s = normalize(uSunDir.xz);
  float across = dot(xz, vec2(-s.y, s.x)), along = dot(xz, s);
  vec2 q = vec2(across / uDeckLook.x, along) / uDeck.w + uTime * vec2(0.0011, 0.0003);
  vec4 w = textureLod(uNoise, q * 0.31 + vec2(0.21, 0.67), max(lod - 1.7, 0.0));
  q += (w.rg - 0.5) * 0.10;
  vec4 a = textureLod(uNoise, q, lod);
  vec4 b = textureLod(uNoise, q * 2.63 + vec2(0.31, 0.11), lod + 1.4);
  float fine = textureLod(uNoise, q * 6.9 + vec2(0.57, 0.83), lod + 2.8).b;
  float raw = mix(a.r * 0.72 + b.a * 0.28, a.b * 0.64 + b.b * 0.27 + fine * 0.09, uDeckLook.y);
  // banks and hollows a few hundred metres across
  raw += (w.g - 0.5) * 0.30;
  // farther out it lies in long banks across the way to the sun, rank behind rank
  float far = smoothstep(250.0, 1100.0, length(xz));
  float rank = textureLod(uNoise, vec2(across / 3.4, along) / (uDeck.w * 1.3) + vec2(0.43, 0.19) + uTime * vec2(0.0004, 0.0002), max(lod - 0.4, 0.0)).r;
  raw += (rank - 0.5) * 0.55 * far * uDeckLook.w;
  float x = clamp((raw - 0.24) / 0.60, 0.0, 1.0);
  // billows are domes with creases between them; mist lies in smooth swells
  float h = mix(x * x * (3.0 - 2.0 * x), 1.0 - (1.0 - x) * (1.0 - x), uDeckLook.y);
  // the great heads: three of them off the brink, each a heap of billows on billows
  if (uDeckLook.w > 0.0) {
#ifdef CLOUD_SEA
    float heap = a.b * 0.25 + b.b * 0.49 + fine * 0.26;
#else
    float heap = a.b * 0.55 + b.b * 0.33 + fine * 0.12;
#endif
    vec3 head = vec3(exp(-dot(xz - vec2(62.0, -128.0), xz - vec2(62.0, -128.0)) / 3400.0),
                     exp(-dot(xz - vec2(176.0, -196.0), xz - vec2(176.0, -196.0)) / 7600.0),
                     exp(-dot(xz - vec2(-6.0, -318.0), xz - vec2(-6.0, -318.0)) / 10500.0));
    float m = dot(head, vec3(1.0, 0.85, 1.0));
#ifdef CLOUD_SEA
    h = mix(h, 0.52 + 0.40 * h, 0.66 * m);
    h += uDeckLook.w * m * (0.32 + 0.53 * smoothstep(0.18, 0.80, heap));
#else
    h += uDeckLook.w * m * (0.25 + 1.25 * smoothstep(0.18, 0.80, heap)) * 0.62;
#endif
  }
  return h;
}

#ifdef CLOUD_SEA
// Smaller rolls on the sides as well as the tops. The two slanting cuts
// through the noise keep a puff round even on a steep face.
float cotton(vec3 p, float lod) {
  vec2 s = normalize(uSunDir.xz);
  vec2 q = vec2(dot(p.xz, vec2(-s.y, s.x)), dot(p.xz, s)) + uTime * vec2(0.44, 0.13);
  vec4 w = textureLod(uNoise, q / 97.0, lod + 2.3);
  q += (w.rg - 0.5) * 3.4;
  vec4 a = textureLod(uNoise, (q + vec2(0.31, -0.83) * p.y) / 62.0, lod + 3.0);
  vec4 b = textureLod(uNoise, (q + vec2(-0.54, 0.66) * p.y) / 26.0, lod + 4.1);
  vec4 c = textureLod(uNoise, (q + vec2(0.24, -0.77) * p.y) / 11.0, lod + 5.4);
  vec3 puffs = smoothstep(vec3(0.15), vec3(0.88), vec3(a.b, b.b, c.b));
  return dot(puffs - 0.57, vec3(0.125, 0.072, 0.032)) + (w.a - 0.5) * 0.085;
}

float surface(vec3 p, float lod) {
  float h = deckH(p.xz, lod);
  if (uDeckLook.w > 0.0) h += cotton(p, lod) * (1.0 - smoothstep(330.0, 950.0, length(p.xz)));
  return h;
}

#endif
vec3 deck(vec3 hz, vec3 d, float dn, float warm, float lane, float t) {
  vec3 o = cameraPosition;
  float top = uDeck.y, relief = uDeck.z;
  float t0 = (top + relief * (DECK_MAX - 1.0) * step(0.001, uDeckLook.w) - o.y) / d.y, t1 = (top - relief - o.y) / d.y;
  float texel = 1024.0 / uDeck.w * 0.0011;          // noise texels per metre, times the width of a pixel
  // walk down the ray, each stride as long as the clearance over the cloud allows,
  // so the tops keep a clean outline however shallowly the ray grazes them
  float fall = -d.y, run = sqrt(1.0 - d.y * d.y);
  float ta = t0, tb = t1, tc = t0;
#ifdef CLOUD_SEA
  float veil = 0.0, wisps = 0.0;
  #define STEPS 84
  #define SURFACE(p, lod) surface(p, lod)
#else
  #define STEPS 72
  #define SURFACE(p, lod) deckH(p.xz, lod)
#endif
  for (int i = 0; i < STEPS; i++) {
    vec3 p = o + d * tc;
    float c = p.y - (top - relief + relief * SURFACE(p, log2(max(tc * texel, 1.0))));
#ifdef CLOUD_SEA
    // Keep some light from the thin outermost folds, even on a grazing ray.
    if (uDeckLook.w > 0.0 && c > 0.0 && c < 2.0) {
      float f = (1.0 - veil) * 0.24 * (1.0 - smoothstep(0.0, 2.0, c));
      wisps += tc * f;
      veil += f;
    }
#endif
    if (c < 0.0) { tb = tc; break; }
    ta = tc;
#ifdef CLOUD_SEA
    tc += max(c / (fall + 1.65 * run), 0.17 + tc * 0.0018);
#else
    tc += max(c / (fall + 1.3 * run), 0.3 + tc * 0.004);
#endif
    if (tc >= t1) { tb = t1; break; }
    tb = tc;
  }
  for (int i = 0; i < 6; i++) {
    float tm = 0.5 * (ta + tb);
    vec3 p = o + d * tm;
    if (p.y < top - relief + relief * SURFACE(p, log2(max(tm * texel, 1.0)))) tb = tm; else ta = tm;
  }
  vec3 p = o + d * tb;
  float lod = log2(max(tb * texel, 1.0)) + 0.5;
  float h = deckH(p.xz, lod);
  // the sun is on the horizon: a top is lit where nothing toward the sun stands higher
  vec2 s = normalize(uSunDir.xz);
  float e1 = uDeck.w * 0.03;
  float h1 = deckH(p.xz + s * e1, lod), h2 = deckH(p.xz + s * e1 * 3.2, lod + 1.0);
  float brush = textureLod(uNoise, p.xz / uDeck.w * 5.3 + 0.4, lod + 1.5).a;
  float lit = smoothstep(-0.02, 0.13, h - h1 + (brush - 0.5) * 0.06) * smoothstep(-0.30, -0.02, h - h2);
  // (and a great head throws its shadow a long way)
  lit *= smoothstep(-0.50, -0.08, h - deckH(p.xz + s * e1 * 9.0, lod + 2.2));
  // how deep in among its neighbours this spot lies: the valleys are in their shade
  float hb = deckH(p.xz, lod + 3.2);
  float open = smoothstep(-0.30, 0.12, h - hb);

  vec3 hollow = mix(vec3(0.050, 0.050, 0.150), vec3(0.110, 0.060, 0.170), warm);
  vec3 shade = mix(vec3(0.210, 0.135, 0.350), vec3(0.360, 0.150, 0.340), warm);
  vec3 sunlit = mix(vec3(1.200, 0.400, 0.600), vec3(2.050, 0.600, 0.780), warm);
  sunlit = mix(sunlit, vec3(3.600, 1.500, 0.800), lane * lane * 0.75);
  vec3 c = mix(hollow, shade, smoothstep(0.0, 0.70, h) * (0.35 + 0.65 * open));
  c = mix(c, sunlit, lit * (0.25 + 0.75 * smoothstep(0.15, 0.85, h)) * (0.55 + 0.45 * open));
  // and the crests glow against the light even on their shadowed side
  c = mix(c, sunlit, smoothstep(0.70, 1.0, h) * smoothstep(0.0, 0.22, h - hb) * (0.18 + 0.45 * lane));
  // the edge of each top that faces the sun is caught by it: a broken line of gold
  float edge = smoothstep(0.0, 0.05, h - h1) * (1.0 - smoothstep(0.05, 0.22, h - h1)) * smoothstep(0.42, 0.62, brush) * smoothstep(0.35, 0.9, h);
  c = mix(c, vec3(4.200, 2.050, 0.900), edge * (0.25 + 0.75 * lane) * 0.85);
  // thin mist lies in the bottoms
  c = mix(c, mix(vec3(0.200, 0.150, 0.330), vec3(0.380, 0.170, 0.330), warm), (1.0 - smoothstep(0.0, 0.32, h)) * 0.55);
  c *= 0.90 + 0.20 * brush;

#ifdef CLOUD_SEA
  if (uDeckLook.w > 0.0) {
    // Sample the light through the outer folds. A high neighbour can take
    // away the direct sun and still leave a rosy glow on the small puffs.
    vec3 total = vec3(0.0);
    float weight = 0.0;
    vec3 lightDir = vec3(s.x, 0.0, s.y);
    for (int i = 0; i < 5; i++) {
      float r = float(i);
      float dist = i == 0 ? max(tb - 5.0, wisps / max(veil, 0.0001)) : tb + (r - 1.0) * (0.47 + 0.0014 * tb);
      vec3 q = o + d * dist;
      float level = (q.y - top) / relief + 1.0;
      float skin = surface(q, lod);
      float opacity = i == 0 ? veil : (i == 4 ? 1.0 : 0.19 + 0.46 * smoothstep(-0.015, 0.09, skin - level));
      float small = surface(q + lightDir * 2.1, lod);
      float mid = surface(q + lightDir * 7.2, lod + 0.4);
      float crown = deckH(q.xz, lod + 3.6);
      vec2 face = vec2(dot(q.xz, vec2(-s.y, s.x)), q.y - 0.24 * dot(q.xz, s));
      vec4 fold = textureLod(uNoise, face * 0.042 + vec2(0.4, 0.25) + uTime * vec2(0.013, 0.0), lod + 3.5);
      float soft = smoothstep(-0.20, 0.16, skin - crown + (fold.b - 0.56) * 0.42);
      float local = smoothstep(-0.105, 0.079, skin - small);
      float slope = smoothstep(-0.28, 0.15, skin - mid);
      float clear = smoothstep(-0.42, 0.11, level - h1) * smoothstep(-0.48, 0.05, level - h2);
      float glow = (0.08 + 0.92 * clear) * (0.12 + 0.88 * slope) * (0.19 + 0.81 * local);
      vec3 violet = mix(vec3(0.075, 0.070, 0.18), vec3(0.38, 0.18, 0.40), 0.16 + 0.5 * soft + 0.34 * local);
      vec3 rose = mix(vec3(1.12, 0.23, 0.34), vec3(2.86, 0.79, 0.57), lane * 0.72 + local * 0.24);
      vec3 puff = mix(violet, rose, min(1.0, glow * 1.16 + soft * (0.06 + 0.14 * clear)));
      puff += vec3(1.6, 0.73, 0.15) * smoothstep(0.56, 1.0, glow) * lane * brush;
      puff *= 0.72 + fold.b * 0.38 + fold.a * 0.13;
      float f = (1.0 - weight) * opacity;
      total += puff * f;
      weight += f;
    }
    c = mix(total * (0.86 + 0.28 * brush), c, smoothstep(460.0, 1520.0, tb));
  }
#endif
  // distance takes it into the glow along the horizon
  vec3 haze = mix(vec3(0.700, 0.300, 0.450), vec3(1.900, 0.520, 0.450), warm);
  haze = mix(haze, vec3(3.400, 1.450, 0.600), lane * lane * 0.6);
  float fog = 1.0 - exp(-tb / uDeckLook.z);
  c = mix(c, haze, fog);
  return mix(c, mix(haze, hz, 0.9), exp(-dn * 0.6));
}

#endif

// ---- palette (linear, chosen so the post pass lands on the painting) --------
const vec3 INK = vec3(0.070, 0.072, 0.125);     // darkest cloud body, blue-black
const vec3 PLUM = vec3(0.150, 0.105, 0.180);    // purple-grey body
const vec3 WINE = vec3(0.330, 0.115, 0.165);    // dark red-purple body
const vec3 ROSE = vec3(0.970, 0.180, 0.200);    // crimson half-light
const vec3 AMBER = vec3(3.900, 1.350, 0.330);   // orange-gold
const vec3 GOLD = vec3(4.600, 2.450, 0.620);    // molten gold
const vec3 LEMON = vec3(4.300, 3.300, 1.250);   // hottest rim

// ---- base gradient ----------------------------------------------------------
vec3 gradient(float e, float warm, float dusk) {
  // right (sun side) and left stops by elevation in degrees
  vec3 c = mix(mix(vec3(0.24, 0.16, 0.22), vec3(0.80, 0.16, 0.20), dusk), vec3(2.55, 0.29, 0.29), warm);
  c = mix(c, mix(mix(vec3(0.22, 0.16, 0.22), vec3(0.70, 0.145, 0.185), dusk), vec3(2.10, 0.28, 0.31), warm), smoothstep(0.0, 2.5, e));
  c = mix(c, mix(mix(vec3(0.19, 0.155, 0.21), vec3(0.36, 0.150, 0.200), dusk), vec3(1.25, 0.34, 0.37), warm), smoothstep(2.0, 6.0, e));
  c = mix(c, mix(vec3(0.177, 0.150, 0.199), vec3(0.54, 0.344, 0.423), warm), smoothstep(4.5, 10.0, e));
  c = mix(c, mix(vec3(0.105, 0.115, 0.180), vec3(0.205, 0.190, 0.293), warm), smoothstep(8.0, 17.5, e));
  c = mix(c, mix(vec3(0.076, 0.111, 0.175), vec3(0.096, 0.136, 0.214), warm), smoothstep(18.0, 32.0, e));
  c = mix(c, vec3(0.040, 0.084, 0.146), smoothstep(28.0, 41.0, e));
  return mix(c, vec3(0.030, 0.062, 0.118), smoothstep(40.0, 75.0, e));
}

#if defined(FILM_CLOUDS) && defined(CLOUD_FINE)
vec3 backdrop(vec3 d) {
#else
void main() {
  vec3 d = normalize(vDir);
#endif
  float e = asin(clamp(d.y, -1.0, 1.0)) * 57.29578;          // elevation, degrees
  vec2 sxz = normalize(uSunDir.xz);
  vec2 dxz = normalize(d.xz + vec2(1e-6, 0.0));
  float cosAz = dot(dxz, sxz);
  float daz = atan(dxz.x * sxz.y - dxz.y * sxz.x, cosAz) * 57.29578;  // signed, + = right of the sun
  float sunEl = asin(uSunDir.y) * 57.29578;
  float sd = dot(d, uSunDir);
  float warm = smoothstep(0.15, 0.86, cosAz);
  float dusk = smoothstep(0.38, 0.66, cosAz);

  vec2 p = toFrame(d);
  vec2 S = toFrame(uSunDir);
  float inFrame = smoothstep(0.2, 0.5, dot(d, AXF));
  float t = uTime;
  // The painting was composed for one camera, which sees frame x 0..100 and
  // y -0.9..55.4 (elevation up to 42.3 degrees). These measure how far a
  // direction lies beyond that picture, in frame units; everything that uses
  // them is exactly neutral inside it.
  float oL = max(-p.x, 0.0);
  float oR = max(p.x - 100.0, 0.0);
  float oT = max(-1.0 - p.y, 0.0);
  float shelfA = 0.0;

  // closeness to the sun in the frame, squashed so it reaches further sideways
  vec2 ds = (p - S) * vec2(1.0, 1.6);
  float near = exp(-dot(ds, ds) / 2200.0);

  vec3 col;
  float ee = max(e, 0.0);
#ifdef DUSK
  // the colour drains downward: what stood at seven degrees now stands at five
  ee *= 1.0 + 0.48 * uDusk;
#endif
  col = gradient(ee, warm, dusk);
  // above the painted frame the dusk keeps deepening, to indigo at the zenith
  float zen = smoothstep(42.5, 86.0, e);
  col = mix(col, mix(vec3(0.024, 0.031, 0.094), vec3(0.036, 0.031, 0.092), warm * smoothstep(80.0, 58.0, e)), zen);

  // flattened glow: wide along the horizon, narrow in height
  float de = e - sunEl;
  float g1 = exp(-(daz * daz) / 200.0 - (de * de) / 8.0);
  float g2 = exp(-(daz * daz) / 190.0 - (de * de) / 1.6);
  float g3 = exp(-(daz * daz) / 46.0 - (de * de) / 0.7);
#ifdef DUSK
  col = mix(col, vec3(2.8, 0.36, 0.26), g1 * 0.5);
  col = mix(col, mix(vec3(3.8, 1.75, 0.42), vec3(3.5, 1.02, 0.30), uDusk), g2 * (0.85 - 0.10 * uDusk));
  col = mix(col, mix(vec3(4.9, 3.9, 1.7), vec3(4.6, 2.3, 0.75), uDusk), g3 * (0.85 - 0.22 * uDusk));
  vec3 starlight = vec3(0.0);
#else
  col = mix(col, vec3(2.8, 0.36, 0.26), g1 * 0.5);
  col = mix(col, vec3(3.8, 1.75, 0.42), g2 * 0.85);
  col = mix(col, vec3(4.9, 3.9, 1.7), g3 * 0.85);
#endif

  if (e >= 0.0) {
    // ---- stars: pin points, behind everything -------------------------------
    vec3 sp = d * 190.0;
    vec3 id = floor(sp);
    vec3 rnd = hash33(id);
    float px = length(fwidth(sp)) * 0.6;
    float sdist = length(fract(sp) - 0.5 - (rnd - 0.5) * 0.7);
    float rad = max(0.04, px * 1.3);
    float star = step(0.945, rnd.z) * smoothstep(rad, rad * 0.35, sdist);
    float mag = hash13(id + 7.7);
    star *= (0.15 + 0.85 * mag * mag) * min(1.0, 0.04 / rad * 3.0);
    star *= 0.78 + 0.22 * sin(t * (1.3 + rnd.x * 2.6) + rnd.y * 40.0);
    col += mix(vec3(1.7, 1.5, 1.15), vec3(1.3, 1.45, 1.8), rnd.x) * star * smoothstep(12.0, 24.0, e) * (1.0 - smoothstep(0.80, 0.96, sd));
#ifdef DUSK
    // (the film's deep blue is laid over these below; the ones the dusk brings out go on top of it,
    // the brightest first and lower down the sky as it darkens)
    starlight = mix(vec3(1.7, 1.5, 1.15), vec3(1.3, 1.45, 1.8), rnd.x) * star
      * smoothstep(1.0 - uDusk, 1.35 - uDusk, mag) * uDusk
      * smoothstep(mix(16.0, 7.0, uDusk), mix(28.0, 19.0, uDusk), e) * (1.0 - smoothstep(0.86, 0.97, sd));
#endif

    // ---- high cirrus over the top of the painting: a few soft feathered wisps
    {
      float hm = smoothstep(42.5, 51.0, e);
      if (hm > 0.0) {
        // a flat high layer seen from below, combed along the wind
        vec2 hp = d.xz / (d.y + 0.30);
        vec2 wd = vec2(0.86, 0.51);
        vec2 u = vec2(dot(hp, wd) * 0.38 + t * 0.0012, dot(hp, vec2(-wd.y, wd.x)) * 2.3 + 0.23);
        vec4 w = nz(u * 0.37 + vec2(0.37, 0.11));
        u += (w.rg - 0.5) * vec2(0.06, 0.30);
        vec4 A = nz(u), B = nz(u * vec2(2.1, 2.9) + 0.31);
        float n = A.g * 0.68 + B.a * 0.32;
        float clump = smoothstep(0.40, 0.70, nz(hp * 0.55 + vec2(0.52, 0.20 + t * 0.0004)).r);
        float a = smoothstep(0.50, 0.72, n + (clump - 0.5) * 0.24) * smoothstep(0.25, 0.65, clump) * hm;
        float sunny = smoothstep(0.1, 0.9, cosAz) * smoothstep(78.0, 46.0, e);
        col = mix(col, mix(vec3(0.105, 0.140, 0.235), vec3(0.27, 0.150, 0.240), sunny), a * 0.5);
      }
    }

    // the horizon itself melts into the glow
    col = mix(col, gradient(0.0, warm, dusk), exp(-e * 2.2) * 0.6);

#ifdef FILM_CLOUDS
    // Deeper blue behind the upper currents. Leave the sunset at the horizon.
    float night = smoothstep(.95,10.7,e);
    col = mix(col,vec3(.024,.042,.112)+.065*col,night);
    col = mix(col,vec3(.019,.032,.079)+col*.17,smoothstep(13.,27.,e)*.81);
#ifdef DUSK
    col = mix(col, col * vec3(0.80, 0.84, 0.93), uDusk * smoothstep(1.5, 9.0, e));
    col += starlight * 0.8;
#endif
    col = lowClouds(col, -daz, e, warm);
#else
    if (inFrame > 0.0) {
      // ---- horizon streaks: fine, sharp, horizontal, red and gold ------------
      {
        float band = smoothstep(9.0, 6.0, e) * smoothstep(0.1, 0.7, e);
        float nearSun = smoothstep(0.42, 0.85, near);
        vec2 u = vec2(p.x / 150.0 + t * 0.0009, (p.y - HORIZON_Y) / 19.0);
        vec4 w = nz(u * 0.7 + vec2(0.0, 0.17));
        u.y += (w.r - 0.5) * 0.035;
        vec4 A = nz(u), B = nz(u * 2.1 + 0.37);
        float n = A.a * 0.52 + A.r * 0.20 + B.a * 0.28;
        float n2 = nz(u + vec2(0.0, -0.007)).a * 0.52 + A.r * 0.20 + nz((u + vec2(0.0, -0.007)) * 2.1 + 0.37).a * 0.28;
        float cov = mix(0.57, 0.485, warm) + smoothstep(3.0, 9.0, e) * 0.04;
        float a = smoothstep(cov, cov + 0.014, n) * band;
        float top = smoothstep(0.0, 0.03, n - n2);          // upper edge of a streak
        float core = smoothstep(cov + 0.005, cov + 0.075, n);
        vec3 body = mix(mix(WINE, ROSE, 0.2 + 0.5 * warm), vec3(1.05, 0.13, 0.18), warm * smoothstep(7.0, 1.5, e));
        vec3 lit = mix(vec3(2.6, 0.33, 0.30), mix(vec3(2.9, 0.48, 0.28), AMBER, w.g), nearSun * smoothstep(0.50, 0.66, w.g + nearSun * 0.15));
        lit = mix(vec3(0.70, 0.19, 0.25), lit, dusk);
        vec3 c = mix(lit, body, core * (1.0 - 0.8 * top * (1.0 - core * 0.6)));
        // in the lane of the sun the streaks carry a thin molten rim
        float lane = smoothstep(0.34, 0.70, near);
        float rim = (1.0 - smoothstep(cov + 0.003, cov + 0.016, n)) * lane * smoothstep(0.40, 0.55, B.r + lane * 0.15);
        c = mix(c, mix(AMBER, GOLD, smoothstep(0.5, 0.9, near)), rim);
        col = mix(col, c, a * inFrame);

        // and a few free gold slivers
        vec2 v = vec2(p.x / 48.0 - t * 0.0024, (p.y - HORIZON_Y) / 6.0 + 0.4);
        v.y += (w.g - 0.5) * 0.12;
        float m = nz(v).a * 0.62 + nz(v * vec2(2.3, 2.0) + 0.61).a * 0.38;
        float gthr = 0.655 - 0.055 * lane;
        float ga = smoothstep(gthr, gthr + 0.01, m) * smoothstep(7.5, 4.0, e) * smoothstep(0.3, 0.8, e) * lane;
        col = mix(col, mix(AMBER, GOLD, smoothstep(0.55, 0.9, near) * smoothstep(gthr, gthr + 0.04, m)), ga * inFrame);
      }
    }

#endif
    // ---- sun: a small hard disc, its lower half lost in the horizon cloud ---
    float ang = length(d - uSunDir) * 57.29578;
    float cut = sunEl + 0.02 + (nz(vec2(daz * 0.035 + t * 0.0006, 0.31)).a - 0.5) * 0.10;
    float disc = smoothstep(0.80, 0.74, ang) * smoothstep(cut - 0.01, cut + 0.03, e);
    // a tight halo, then the disc
#ifdef DUSK
    col = mix(col, mix(vec3(4.0, 2.9, 0.85), vec3(4.0, 1.9, 0.52), uDusk), smoothstep(2.3, 0.8, ang) * smoothstep(cut - 0.5, cut + 0.1, e) * 0.55);
    col = mix(col, mix(vec3(7.2, 6.6, 5.4), vec3(7.2, 4.3, 2.3), uDusk), disc);
#else
    col = mix(col, vec3(4.0, 2.9, 0.85), smoothstep(2.3, 0.8, ang) * smoothstep(cut - 0.5, cut + 0.1, e) * 0.55);
    col = mix(col, vec3(7.2, 6.6, 5.4), disc);
#endif

#ifndef FILM_CLOUDS
    // ---- far peaks on the horizon ----------------------------------------------
    {
      float az = atan(d.x, -d.z) * 57.29578;
      float ridge = (nz(vec2(az * 0.011 + 0.2, 0.63)).r - 0.44) * 1.6 + (nz(vec2(az * 0.05, 0.11)).a - 0.5) * 0.3;
      // a low range between the figure and the sun: one main summit with
      // shoulders falling away to either side, its crest catching the light
      float pk = az - 24.2;
      float rough = (nz(vec2(az * 0.16, 0.4)).a - 0.5) * 0.34 + (nz(vec2(az * 0.47, 0.77)).r - 0.5) * 0.14;
      float range = 0.86 * exp(-pk * pk / 1.3) + 0.42 * exp(-(pk - 2.2) * (pk - 2.2) / 3.0) + 0.36 * exp(-(pk + 1.9) * (pk + 1.9) / 2.2) + rough * 0.7 - 0.12;
      ridge = max(ridge, range);
      float m = smoothstep(ridge + 0.03, ridge - 0.03, e) * step(0.0, ridge);
      vec3 mc = mix(vec3(0.36, 0.11, 0.17), vec3(0.95, 0.17, 0.20), warm);
      mc = mix(mc, vec3(1.9, 0.5, 0.3), g2 * 0.6);
      mc = mix(mc, vec3(4.2, 2.4, 0.7), smoothstep(ridge - 0.07, ridge - 0.01, e) * smoothstep(0.1, 0.5, g2) * smoothstep(0.35, 0.6, nz(vec2(az * 0.6, 0.23)).g) * 0.7);
      col = mix(col, mc, m * 0.92);
    }
#endif

#ifdef FILM_CLOUDS
    float az = atan(d.x, -d.z) * 57.29578;
    col = cirrus(col, az, e);
#else
    // ---- beyond the left edge: a cumulus bank ----------------------------------
    // The purple masses at the picture's left edge turn out to be the loose
    // sunward fringe of this: a few big soft lobes stacked back to front, each
    // shadowed plum, turning rose toward the sun and edged warm where it faces it.
    // Laid out in azimuth and elevation, which do not stretch away from the frame.
    if (d.x < 0.0 && p.x < 1.0) {
      vec2 g = vec2(atan(d.x, -d.z) * 57.29578, e);
      vec2 um = vec2(g.x / 27.0 + t * 0.0011 + 0.37, -g.y / 21.0 + t * 0.0002 + 0.61);
      vec4 w = nz(um * 0.45 + vec2(0.71, 0.13 + t * 0.0005));
      vec2 uq = um + (w.rg - 0.5) * 0.10;
      vec4 n1 = nz(uq), n2 = nz(uq * 2.7 + 0.19);
      float nd = (n1.b - 0.52) * 0.50 + (n2.b - 0.5) * 0.20 + (n2.a - 0.5) * 0.07;   // billowed outline
      float sf = n1.r * 0.6 + n2.g * 0.4;                                             // soft brushwork
      vec2 Ls = vec2(0.970, -0.243);                                                  // toward the sun, a little from below
      float low = smoothstep(26.0, 4.0, e);
      vec3 shadow = mix(mix(PLUM, vec3(0.22, 0.10, 0.16), 0.3 + 0.5 * w.b), vec3(0.36, 0.125, 0.195), low * 0.75);
      vec3 mid = mix(vec3(0.46, 0.130, 0.175), vec3(0.62, 0.195, 0.240), low);
      vec3 rimc = mix(vec3(1.00, 0.245, 0.240), vec3(1.55, 0.38, 0.26), smoothstep(0.42, 0.60, sf));
      vec3 cb = vec3(0.0);
      float ab = 0.0;
      for (int i = 0; i < 4; i++) {
        vec4 lb = i == 0 ? vec4(-74.0, 19.0, 13.0, 15.0) : i == 1 ? vec4(-64.0, 27.0, 11.0, 11.0) : i == 2 ? vec4(-56.0, 21.0, 10.0, 11.5) : vec4(-66.0, 8.0, 21.0, 11.0);
        vec2 v = (g - lb.xy) / lb.zw;
        float lv = length(v);
        float hi = 1.0 - lv + nd;
        float ins = smoothstep(0.0, 0.10 + 0.10 * low, hi);
        float lit = dot(v, Ls) + (sf - 0.5) * 1.5;
        vec3 c = mix(shadow, mid, smoothstep(-0.15, 0.80, lit) * (0.55 + 0.45 * smoothstep(0.0, 0.5, hi)));
        c = mix(c, vec3(0.115, 0.105, 0.185), smoothstep(0.2, 1.0, v.y - v.x * 0.4) * 0.35);      // cool where it turns to the open sky
        float rim = (1.0 - smoothstep(0.03, 0.24, hi)) * smoothstep(0.05, 0.75, dot(v, Ls) / max(lv, 0.25));
        c = mix(c, rimc, rim * 0.85);
        cb = mix(cb, c, ins);
        ab = ins + ab * (1.0 - ins);
      }
      // the lobes were laid over one another premultiplied; back to a plain colour and a coverage
      cb /= max(ab, 1e-3);
      ab *= smoothstep(0.8, -8.0, p.x + (w.a - 0.5) * 7.0);            // nothing of it inside the picture
      ab *= smoothstep(0.3, 6.5, e);
      col = mix(col, cb, ab);
    }

    if (inFrame > 0.0) {
      // ---- faint high wisps in the open blue --------------------------------
      {
        vec2 r = (p - vec2(49.0, 5.0)) / vec2(13.0, 9.0);
        float m = smoothstep(1.0, 0.2, dot(r, r));
        if (m > 0.0) {
          vec2 u = vec2((p.x - p.y * 0.7) / 40.0 + t * 0.0015, (p.y + p.x * 0.7) / 90.0);
          vec4 A = nz(u), B = nz(u * 2.7 + 0.31);
          float n = A.g * 0.6 + B.a * 0.4;
          col = mix(col, vec3(0.12, 0.16, 0.24), smoothstep(0.50, 0.66, n) * m * 0.4);
        }
      }

      // ---- fire cirrus: torn diagonal streaks climbing to the upper right ----
      {
        vec2 dir = vec2(0.875, -0.485);
        vec2 r = p - vec2(80.0, 16.0);
        float s = dot(r, dir);
        // the streak bends like a parabola inside the picture and runs on straight beyond it
        float sc = min(s, 25.8);
        float q = dot(r, vec2(-dir.y, dir.x)) + 0.0065 * sc * (2.0 * s - sc);    // + = below the main streak
        // beyond the picture the whole bundle thins, softens and feathers out
        float ex = max(oT, oR);
        float fe = smoothstep(0.0, 10.0, ex);
        float fo = 1.0 - smoothstep(1.0, 14.0, ex);
        float along = smoothstep(-26.0, -14.0, s) * smoothstep(56.0, 36.0, s);
        if (along > 0.0 && q > -28.0 && q < 16.0) {
          // dark mottled field above, with ember-lit undersides
          {
            float upM = smoothstep(-27.0, -18.0, q) * smoothstep(-1.5, -5.5 - 12.0 * fe, q) * smoothstep(-20.0, -4.0, s) * (0.25 + 0.75 * smoothstep(63.0, 75.0, p.x)) * smoothstep(54.0, 62.0, p.x);
            vec2 uu = vec2(s / 30.0 - t * 0.0026, q / 17.0);
            vec3 fu = field(uu, 0.20, vec2(0.0, t * 0.0007));
            float nu = fu.z * 0.5 + fu.x * 0.3 + fu.y * 0.2;
            float corner = smoothstep(4.0, 30.0, s);
            float thrU = 0.555 - 0.075 * corner + 0.15 * fe;
            float au = smoothstep(thrU, thrU + 0.04 + 0.16 * fe, nu) * upM * along * fo;
            float nuL = nz(uu + vec2(0.006, 0.03)).b * 0.5 + fu.x * 0.3 + fu.y * 0.2;
            float under = smoothstep(0.0, 0.035 + 0.06 * fe, nu - nuL) * (1.0 - 0.6 * fe);
            float depth = smoothstep(thrU + 0.02, thrU + 0.14, nu);
            vec3 bodyU = mix(mix(INK, PLUM, 0.45), WINE, 0.1 + 0.6 * corner);
            vec3 litU = mix(mix(vec3(0.62, 0.15, 0.19), vec3(1.15, 0.27, 0.25), smoothstep(0.35, 0.65, fu.y)), vec3(2.0, 0.48, 0.28), corner * 0.7);
            col = mix(col, mix(bodyU, litU, under * (1.0 - depth) * smoothstep(0.38, 0.62, fu.y + corner * 0.2)), au * (0.85 + 0.15 * corner));
          }

          vec2 u = vec2(s / 84.0 - t * 0.0026, q / 9.0 + t * 0.0003);
          vec3 f = field(u, 0.10, vec2(t * 0.0009, 0.0));
          float n = f.x * 0.64 + f.y * 0.36;

          // a slate-dark body lies along the upper flank of the fire
          float slateM = smoothstep(-13.0, -5.0, q) * smoothstep(1.5, -1.5, q) * smoothstep(-30.0, -16.0, s) * smoothstep(16.0, 0.0, s);
          vec4 sl = nz(vec2(s / 52.0 - t * 0.0022, q / 17.0) + (f.xy - 0.5) * 0.05);
          float slate = smoothstep(0.50, 0.56, sl.g * 0.6 + f.x * 0.4 + slateM * 0.12) * slateM;
          col = mix(col, mix(INK, PLUM, 0.3 + 0.5 * f.y), slate * 0.88 * fo);

          // violet-red haze the fire burns in
          float run = smoothstep(-24.0, -12.0, s) * smoothstep(26.0, 8.0, s);
          float haze = exp(-(q - 2.0) * (q - 2.0) / 55.0) * run * smoothstep(0.30, 0.62, f.x) * 0.5;
          col = mix(col, vec3(0.50, 0.17, 0.27), haze * fo);

          // the fire itself: a bundle of torn red strands with a thin molten core
          float env = exp(-q * q / 13.0) * run;
          float coreRun = smoothstep(-16.0, -8.0, s) * smoothstep(8.0, 0.0, s);
          float coreEnv = exp(-(q - 0.3) * (q - 0.3) / 0.42) * coreRun;
          float thr = 0.70 - 0.28 * env - 0.14 * coreEnv;
          float a = smoothstep(thr, thr + 0.035, n) * along;
          float depth = smoothstep(thr, thr + 0.16, n);
          float hot = coreEnv * smoothstep(0.33, 0.54, n) * (0.5 + 0.5 * smoothstep(0.34, 0.58, f.y));
          vec3 rc = mix(vec3(1.05, 0.19, 0.22), vec3(1.75, 0.36, 0.33), depth);
          rc = mix(rc, vec3(2.35, 0.50, 0.37), smoothstep(0.3, 0.85, env) * depth);
          rc = mix(rc, AMBER, smoothstep(0.12, 0.45, hot));
          rc = mix(rc, GOLD, smoothstep(0.40, 0.85, hot));
          col = mix(col, rc, a * fo);

          // thinner red streaks under it
          float lowM = smoothstep(4.0, 6.5, q) * smoothstep(13.0, 8.5, q) * smoothstep(-26.0, -12.0, s) * smoothstep(20.0, 2.0, s);
          float lowS = smoothstep(0.585, 0.615, n) * lowM;
          col = mix(col, mix(vec3(0.75, 0.16, 0.22), vec3(1.6, 0.33, 0.30), smoothstep(0.6, 0.70, n)), lowS * fo);
        }
      }

      // ---- left cumulus: heavy purple masses with coral faces ---------------
      {
        float m1 = smoothstep(14.0, 2.0, p.x) * smoothstep(36.0, 26.0, p.y);                     // left edge column
        float dq = (p.y + 3.0) - (p.x - 4.0) * 0.48;                                               // diagonal bank from the corner
        float m2 = exp(-dq * dq / 26.0) * smoothstep(34.0, 20.0, p.x);
        float m3 = smoothstep(26.0, 31.0, p.y) * smoothstep(43.5, 38.0, p.y) * smoothstep(40.0, 18.0, p.x); // low pink bank
        float m = max(max(m1, m2), m3 * 0.9);

        // beyond the picture these are the loose fringe of the bank painted above; over the top they feather out
        float ol = smoothstep(0.0, 12.0, oL);
        float lf = smoothstep(0.0, 10.0, oT);
        m *= (1.0 - ol) * (1.0 - lf);

        if (m > 0.01) {
          vec2 u = vec2(p.x / 46.0 + t * 0.0013, p.y / 34.0 + t * 0.0002);
          vec3 f = field(u, 0.14, vec2(0.0, t * 0.0006));
          float n = f.z * 0.62 + f.x * 0.26 + f.y * 0.12;
          float thr = 0.72 - m * 0.30;
          float soft = max(ol, lf);
          float a = smoothstep(thr - 0.03 * soft, thr + 0.08 + 0.16 * soft, n);
          vec2 L = normalize(S - p) * 0.03;
          float nl = nz(u + L).b * 0.62 + f.x * 0.26 + f.y * 0.12;
          float face = clamp((n - nl) * 10.0 + 0.3, 0.0, 1.0);
          float depth = smoothstep(thr, thr + 0.22, n);
          vec3 shadow = mix(PLUM, vec3(0.22, 0.10, 0.16), 0.3 + 0.5 * f.x);
          vec3 mid = mix(vec3(0.46, 0.13, 0.16), vec3(0.50, 0.19, 0.24), m3);
          vec3 hi = mix(vec3(1.55, 0.30, 0.22), vec3(0.95, 0.24, 0.28), m3);
          vec3 c = mix(shadow, mid, smoothstep(0.15 - 0.10 * soft, 0.6 + 0.15 * soft, face));
          c = mix(c, hi, smoothstep(0.55 - 0.15 * soft, 0.95, face) * (1.0 - 0.7 * depth) * (0.5 + 0.5 * smoothstep(0.3, 0.6, f.y)) * (1.0 - 0.35 * ol));
          col = mix(col, c, a * min(1.0, m * 3.0) * (1.0 - lf) * inFrame);
        }
      }

      // ---- middle right: layered wine-dark shelves, lit red from below -----
      {
        float right = smoothstep(66.0, 84.0, p.x);
        float my = smoothstep(24.5, 29.0, p.y) * smoothstep(mix(41.0, 40.5, right), mix(37.0, 37.3, right), p.y);
        float mx = smoothstep(46.0, 64.0, p.x);
        float m = my * mx;
        if (m > 0.01) {
          vec2 rr = vec2(p.x + p.y * 0.16, p.y - p.x * 0.10);
          vec2 u = vec2(rr.x / 60.0 - t * 0.0019, rr.y / 17.0);
          vec3 f = field(u, 0.16, vec2(t * 0.0006, 0.0));
          float n = f.x * 0.55 + f.z * 0.22 + f.y * 0.23;
          float thr = 0.595 - 0.11 * m - 0.075 * right * m;
          float a = smoothstep(thr, thr + 0.07, n);
          float nt = nz(u + vec2(0.004, -0.04)).r * 0.55 + f.z * 0.22 + f.y * 0.23;
          float top = smoothstep(0.0, 0.04, n - nt);
          vec2 L = normalize(S - p);
          float nl = nz(u + vec2(L.x / 60.0, L.y / 17.0) * 0.8).r * 0.55 + f.z * 0.22 + f.y * 0.23;
          float under = clamp((n - nl) * 20.0 + 0.12, 0.0, 1.0);       // faces the sun
          float depth = smoothstep(thr, thr + 0.12, n);
          vec3 core = mix(vec3(0.56, 0.14, 0.20), vec3(0.48, 0.10, 0.15), right);
          core = mix(core, vec3(0.27, 0.125, 0.21), smoothstep(0.42, 0.66, f.x) * 0.6);
          vec3 glowc = mix(vec3(1.95, 0.55, 0.46), vec3(1.85, 0.27, 0.25), right);
          float tex = 0.45 + 0.55 * smoothstep(0.30, 0.62, f.y);
          vec3 c = mix(core, glowc, under * tex * mix(0.45 + 0.55 * (1.0 - depth), 0.25 + 0.5 * (1.0 - depth), right));
          c = mix(c, glowc * 0.8, (1.0 - depth) * mix(0.35, 0.2, right));
          // a thin hot line along the top edge of a shelf
          float rim = top * (1.0 - smoothstep(0.0, 0.25, depth)) * smoothstep(0.47, 0.58, f.y + near * 0.2) * (0.6 + 0.4 * right);
          c = mix(c, mix(mix(vec3(3.3, 1.9, 0.8), AMBER, right), GOLD, smoothstep(0.5, 0.8, f.y)), rim);
          shelfA = a * min(1.0, m * 2.5) * inFrame;
          col = mix(col, c, shelfA);
        }
      }

      // ---- far right: the cumulus tower -----------------------------------
      {
        vec2 r = (p - vec2(105.0, 22.5)) / vec2(13.5, 15.5);
        float base = 1.0 - length(r);
        // beyond the picture's right edge it stands on a broad foot that sinks
        // into the shelves, and its far side is soft
        float oRt = smoothstep(100.0, 110.0, p.x);
        float foot = 1.0 - length((p - vec2(115.0, 35.5)) / vec2(22.0, 10.5));
        float sm = max(0.35 - abs(base - foot), 0.0);
        base = mix(base, max(base, foot) + sm * sm * 0.7, oRt);
        if (base > -0.6) {
          vec2 u = vec2(p.x / 34.0 + t * 0.0004, p.y / 34.0 + t * 0.0011);
          vec3 f = field(u, 0.08, vec2(0.0, t * 0.0005));
          float bl = nz(u * 2.6 + 0.19).b;
          float n = base + (f.z - 0.52) * 0.75 + (bl - 0.5) * 0.30 + (f.y - 0.5) * 0.12;
          float fea = oRt * smoothstep(-0.9, 0.3, r.y + r.x * 0.5);        // the crown stays crisper than the far flank
          float a = smoothstep(-0.02 - 0.16 * fea, 0.09 + 0.10 * fea, n);
          a *= mix(1.0, smoothstep(44.0, 36.0, p.y) * (1.0 - 0.85 * shelfA * smoothstep(26.0, 36.0, p.y)), oRt) * inFrame;
          float rim = 1.0 - smoothstep(0.03, 0.13, n);
          float halo = 1.0 - smoothstep(0.03, 0.34, n);
          float nl = nz(u + vec2(-0.016, -0.012)).b;
          float lobe = clamp((f.z - nl) * 8.0 + 0.45, 0.0, 1.0);
          float deep = smoothstep(0.2, 0.9, n);
          // out there the body is shaded by its broad form and big billows, not by every crease
          deep = mix(deep, smoothstep(-0.15, 0.55, base), oRt);
          lobe = mix(lobe, 0.5 + (lobe - 0.5) * 0.35, oRt);
          vec2 ub = u * 0.55 + 0.4;
          float big = clamp((nz(ub).r - nz(ub + vec2(-0.030, 0.018)).r) * 9.0 + 0.5, 0.0, 1.0);
          float low = smoothstep(17.0, 29.0, p.y);
          vec3 body = mix(vec3(1.2, 0.27, 0.25), vec3(0.44, 0.11, 0.16), max(max(deep, smoothstep(-0.95, -0.35, r.x)), low) * 0.95);
          body *= mix(0.84, 1.18, lobe) * mix(1.0, mix(0.82, 1.30, smoothstep(0.15, 0.85, big)), oRt);
          float facing = smoothstep(0.45, -0.3, r.x * 0.7 - r.y * 0.3 + 0.35) * (1.0 - low);
          vec3 c = mix(body, vec3(2.3, 0.62, 0.36), halo * facing * (0.5 + 0.5 * lobe));
          c = mix(c, mix(AMBER, LEMON, smoothstep(0.3, 0.8, f.y + rim * 0.3)), rim * facing * 0.6);
          col = mix(col, c, a);
        }
      }
    }
#endif
  } else {
#ifdef FILM_CLOUDS
    col = gradient(0., warm, dusk);
#else
    // ---- sea of clouds ---------------------------------------------------------
    // Painted as ranks of cloud tops, each rank larger and nearer than the one
    // behind it and sliding at its own speed.
    float dn = -e;
    float azd = atan(d.x, -d.z) * 57.29578;       // its seam is straight behind the composition
    float back = smoothstep(-0.2, 0.3, dot(d, AXF));
    float lane = exp(-daz * daz / 260.0);
    vec3 hz = gradient(0.0, warm, dusk);
    hz = mix(hz, vec3(3.5, 1.5, 0.36), g2 * 0.8);

    // far haze: long flat bars of red and rose
    vec4 bn = nz(vec2(azd * 0.012 + t * 0.0008, dn * 0.11));
    vec3 sea = mix(mix(vec3(0.40, 0.16, 0.24), vec3(1.75, 0.25, 0.28), warm),
                   mix(vec3(0.70, 0.22, 0.30), vec3(2.5, 0.50, 0.40), warm), smoothstep(0.47, 0.52, bn.a) * back);
    sea = mix(sea, vec3(3.6, 1.7, 0.5), smoothstep(0.52, 0.56, bn.g) * lane * exp(-dn * 0.9) * 0.85 * back);

    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float base = 0.75 + fi * 0.95 + fi * fi * 0.45;        // 0.75, 2.15, 4.45 degrees down
      float amp = 0.50 + fi * 0.42 + fi * fi * 0.10;
      vec2 u = vec2(azd * (0.095 - fi * 0.026) + fi * 0.37 + t * (0.0007 + fi * 0.0006), dn * (0.26 - fi * 0.07) + fi * 0.21);
      vec4 A = nz(u), B = nz(u * 2.9 + 0.4);
      float prof = A.b * 0.68 + B.b * 0.32;
      float hgt = (dn - base) / amp + (prof - 0.55) * 2.8 * back;     // > 0 inside the rank
      float a = smoothstep(0.0, 0.07, hgt);
      float crest = 1.0 - smoothstep(0.0, 0.55 + 0.5 * A.a, hgt);
      vec3 lit = mix(vec3(0.85, 0.30, 0.40), vec3(1.75, 0.46, 0.45), warm);
      lit = mix(lit, mix(vec3(2.6, 0.70, 0.45), vec3(3.9, 2.2, 0.75), lane * lane * (1.0 - fi * 0.35)), lane * (0.8 - fi * 0.22));
      vec3 shadow = mix(vec3(0.22, 0.15, 0.27), mix(vec3(0.62, 0.19, 0.26), vec3(0.38, 0.24, 0.38), fi * 0.5), warm);
      vec3 mist = mix(shadow, lit, 0.32);
      vec3 c = mix(shadow, lit, crest * (0.45 + 0.55 * smoothstep(0.3, 0.6, B.a)));
      c = mix(c, mist, smoothstep(0.9, 2.6, hgt) * 0.8);
      sea = mix(sea, c, a);
    }
    sea *= mix(1.0, 0.7, smoothstep(5.0, 16.0, dn));
    col = mix(sea, hz, exp(-dn * 3.2) * 0.85);
    if (uDeck.x > 0.5) col = deck(hz, d, dn, warm, lane, t);
#endif
  }

#ifdef CLOUD_SEA
#ifdef FILM_CLOUDS
  if (abs(e)<2.6) col = horizonClouds(col, -daz, e, warm, g2);
  float bearing = atan(d.x, -d.z) * 57.29578;
  if (bearing > 42. || bearing < -15.) col = cumulus(col, bearing, e, bearing < 0.);
  if (e < 15.) col = ocean(col, d, -e, daz, warm);
#else
  // Both sides of the horizon pass through the same band of glowing mist.
  if (uDeck.x > 0.5 && abs(e) < 2.4) {
    vec2 uv = vec2(daz * 0.022 + t * 0.0008, e * 0.22);
    vec4 w = nz(uv * 0.47 + 0.33);
    vec4 n = nz(uv + (w.rg - 0.5) * 0.1);
    float band = 1.0 - smoothstep(0.12, 1.55 + 0.78 * w.r, abs(e));
    vec3 mist = mix(vec3(0.48, 0.18, 0.27), vec3(2.1, 0.39, 0.34), warm);
    mist *= 0.81 + 0.38 * n.r + (n.a - 0.5) * 0.30;
    mist = mix(mist, vec3(3.85, 1.52, 0.47), g2 * 0.86);
    col = mix(col, mist, band * (1.0 - smoothstep(0.24, 0.55, e) * g3));
  }
#endif
  // The low light dies out of the high cirrus as the petals rise against it.
  if (uVeil > 0.0) {
    float veil = uVeil * smoothstep(3.0, 17.0, e) * smoothstep(0.45, 0.90, cosAz);
    vec3 cool = vec3(0.046, 0.049, 0.120) + col / (1.0 + 3.0 * col) * vec3(0.42, 0.28, 0.56);
#ifdef FILM_CLOUDS
    col = mix(col, cool, veil * 0.29);
#else
    col = mix(col, cool, veil * 0.96);
#endif
  }
#endif
#if defined(FILM_CLOUDS) && defined(CLOUD_FINE)
  return col;
}

// Resolve thin silver linings in the frame where they occur. A rotated
// pattern covers four different heights along the receding ranks.
void main() {
  vec3 ray = normalize(vDir);
  vec3 dx = dFdx(ray), dy = dFdy(ray);
  vec3 col = vec3(0.);
  for (int i=0; i<4; i++) {
    vec2 off = i == 0 ? vec2(-.16,-.48) : i == 1 ? vec2(.48,-.16)
             : i == 2 ? vec2(-.48,.16) : vec2(.16,.48);
    // Slightly wider reconstruction on the lower cloud banks only.
    off *= 1.+.28*smoothstep(.04,.22,-ray.y);
    col += backdrop(normalize(ray+off.x*dx+off.y*dy));
  }
  gl_FragColor = vec4(col*.25,1.);
#else
  gl_FragColor = vec4(col, 1.0);
#endif
}
`;

// `width` and `frozen` belonged to the old volumetric bake; they are accepted
// and ignored so callers need not change.
// `deck`, when given, puts a sea of clouds below the hill: { top, relief, tile, rows, billow, haze, heads }.
export const DECKS = {
  a: { top: -34, relief: 30, tile: 560, rows: 1.0, billow: 1.0, haze: 1500, heads: 1 },  // cotton: packed cumulus tops, great heads by the hill, long ranks far out
  b: { top: -40, relief: 9, tile: 900, rows: 2.2, billow: 0.0, haze: 1300 },   // a smooth sea of mist
  c: { top: -22, relief: 62, tile: 720, rows: 1.0, billow: 1.0, haze: 1700 }, // towers and canyons
  d: { top: -36, relief: 22, tile: 520, rows: 2.4, billow: 0.75, haze: 1500 }, // rolling rows, like waves
};
export function createSky(sunDir, renderer, { startTime = 0, deck = null, clouds = null, fine = false, dusk = false } = {}) {
  // bake the noise atlas once
  const SIZE = Math.min(1024, renderer.capabilities.maxTextureSize);
  const noiseTarget = new THREE.WebGLRenderTarget(SIZE, SIZE, {
    type: THREE.HalfFloatType,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
  });
  noiseTarget.texture.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  {
    const bakeMaterial = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: noiseFragment,
    });
    const bakeScene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMaterial);
    quad.frustumCulled = false;
    bakeScene.add(quad);
    const bakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(noiseTarget);
    renderer.render(bakeScene, bakeCamera);
    renderer.setRenderTarget(prev);
    quad.geometry.dispose();
    bakeMaterial.dispose();
  }

  const defines = deck ? { CLOUD_SEA: 1 } : {};
  if (clouds) {
    defines.FILM_CLOUDS = 1;
    if (fine) defines.CLOUD_FINE = 1;
  }
  if (dusk) defines.DUSK = 1;
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    defines,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      ...(clouds ? clouds.cloudVolumes(renderer) : {}),
      uSunDir: { value: sunDir },
      uTime: { value: startTime },
      uNoise: { value: noiseTarget.texture },
      uVeil: { value: 0 },
      ...(dusk ? { uDusk: { value: 0 } } : {}),
      uDeck: { value: deck ? new THREE.Vector4(1, deck.top, deck.relief, deck.tile) : new THREE.Vector4(0, -30, 20, 500) },
      uDeckLook: { value: deck ? new THREE.Vector4(deck.rows, deck.billow, deck.haze, deck.heads ?? 0) : new THREE.Vector4(1, 1, 900, 0) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: domeFragment(clouds),
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(600, 48, 24), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  function update(t) {
    material.uniforms.uTime.value = t;
    if (clouds) material.uniforms.uMist.value = clouds.cloudFlow(t, material.uniforms.uFlow.value);
  }

  return { mesh, update };
}
