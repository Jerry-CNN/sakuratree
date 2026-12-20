// The film walks up to the tree, so its wood is given a bark (the wallpaper keeps the plain
// lit wood: nothing here reaches it). meadowSun.js sets both chunks into the lit material of
// the sculpted bole and of the grown limbs.
//
// Old bark is a braid of ridges. Between the ridges lie furrows: dark lenses that run with
// the grain, each wandering a little and opening and closing along its length, so the ridges
// part and join again round them and nothing is evenly spaced. Where a stem thickens (the
// bole spreading into its roots, a limb toward its fork) new furrows open between the old
// ones; where it thins they close. The grain is laid by two numbers:
//   turn   the way round the stem, 0..1
//   along  the way along it
// On a grown limb they are its own (uv), with its thickness from aBark (tree.js). The
// sculpted bole has no such thing, so they are taken round its axis: the furrows run down
// the bole and on out along the roots.

// Per vertex of a grown limb: x its radius there, y a number of its own, z its radius at the butt.
export function barkVertex(material) {
  material.vertexShader = material.vertexShader
    .replace('varying vec2 vUv;', 'varying vec2 vUv;\nattribute vec3 aBark;\nvarying vec3 vBark;')
    .replace('vUv = uv;', 'vUv = uv;\n  vBark = aBark;');
}

export const BARK = /* glsl */ `
#define BARK_SPACING 0.15
#ifndef USE_MAP
varying vec3 vBark;
#endif
// x: how deep in a furrow (0 on a ridge, 1 at its bottom)
// y: the soft hollow about each furrow, which is what rounds the ridges into ropes
vec2 barkFurrows(float turn, float want, float along, float seed, float shy) {
  want = max(want, 4.0);
  float lod = log2(want), k = floor(lod);
  // the furrows in between the old ones: how far they have opened here
  float fresh = smoothstep(0.15, 0.85, lod - k);
  float n = exp2(k + 1.0);
  float span = n / want;
  float x = fract(turn) * n, j0 = floor(x);
  vec2 deep = vec2(0.0);
  for (int a = -1; a <= 2; a++) {
    float j = j0 + float(a), jj = mod(j, n);
    // a number that stays with the furrow however many there are round the stem
    float own = jj / n * 613.7 + seed;
    float open = mix(1.0, fresh, mod(jj, 2.0)) * smoothstep(shy, shy + 0.26, vnoise(vec2(own * 3.1 + 3.3, along * 0.8 + own)));
    float wander = (vnoise(vec2(own, along * 0.55)) - 0.5) * 1.5 + (vnoise(vec2(own + 7.7, along * 2.1)) - 0.5) * 0.3;
    float d = abs(x - j - wander * 0.5 * span) / span;
    deep.x = max(deep.x, open * (1.0 - smoothstep(0.0, 0.08 + 0.2 * open, d)));
    deep.y = max(deep.y, open * (1.0 - smoothstep(0.0, 0.55, d)));
  }
  return deep;
}
// a place on the stem for noise that must close up round it: the stem as a cylinder,
// \`fine\` grains round it per furrow
vec3 barkRound(vec3 grain, float fine, float stretch) {
  float a = 6.2831853 * grain.x, r = grain.z * fine * 0.15915;
  return vec3(cos(a) * r, sin(a) * r, grain.y * stretch);
}
// the bands that run round a cherry's stem (its lenticels): raised, pale, and broken
float barkBands(vec3 grain, float seed) {
  return smoothstep(0.56, 0.74, vnoise3(barkRound(grain, 0.42, 11.0) + seed + 20.0));
}
// The bark's height at one place, in furrow spacings. grain: turn, along, how many furrows
// fit round the stem there. shy: how seldom a furrow opens. bands: how much the bands stand out.
float barkHeight(vec3 grain, float seed, float shy, float fine, float bands) {
  vec2 big = barkFurrows(grain.x, grain.z, grain.y, seed, shy);
  // the ropes are lumpy, and fibrous along their length
  float lump = vnoise3(barkRound(grain, 1.7, 5.0) + seed);
  float fibre = vnoise3(barkRound(grain, 7.0, 2.6) + seed);
  return -0.22 * big.x - 0.26 * big.y
    + (0.2 * (lump - 0.5) + 0.08 * fine * (fibre - 0.5) + bands * fine * barkBands(grain, seed)) * (1.0 - big.x);
}
#ifdef USE_MAP
// the sculpted bole and its roots, round the bole's axis
vec3 barkGrain(vec3 p) {
  vec2 ax = p.xz - vec2(-5.1, -9.4);
  float rho = max(length(ax), 0.05);
  float along = p.y - 0.8 * rho;
  float want = 6.2831853 * rho / BARK_SPACING;
  float turn = atan(ax.y, ax.x) / 6.2831853 + 0.5 + 0.025 * along;
  // the grain wanders as a whole, too
  turn += (vnoise3(p * vec3(0.9, 0.6, 0.9)) - 0.5) * 1.3 / want;
  return vec3(turn, along, want);
}
#endif
`;

// In main(), in place of the plain colour c. In scope: c, alb, n, v, hgt and the varyings.
export const BARK_SHADE = /* glsl */ `
      vec3 broad = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
      vec3 barkN = normalize(mix(broad, n, .69));
      // about one pixel, in metres
      float pix = 0.7 * length(fwidth(vWPos));
      float reach = max(0.004, 0.8 * pix);
      // how far down among the roots: the carved ones, and the grown ones that lie on them
      float flare = 1.0 - smoothstep(2.9, 3.97, vRest.y);
      float neck = 0.0, crease = 0.0;
      #ifdef USE_MAP
        float spacing = BARK_SPACING, seed = 0.0, stout = 1.0, shy = 0.36, bands = 0.05, depth = 1.0;
        vec3 T1 = normalize(cross(barkN, abs(barkN.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        vec3 T2 = cross(barkN, T1);
        vec3 grain = barkGrain(vRest);
        vec3 grain1 = barkGrain(vRest + reach * T1), grain2 = barkGrain(vRest + reach * T2);
      #else
        float girth = max(vBark.x, 0.004), seed = vBark.y * 91.7;
        float around = 6.2831853 * girth, pace = 2.0 * inversesqrt(max(vBark.z, 0.01));
        vec3 grain = vec3(vUv.x + 0.07 * vUv.y, vUv.y * pace, 23.0 * sqrt(around));
        float spacing = around / max(grain.z, 4.0);
        // twigs are smooth; a bough is smoother than the bole, and banded; the butt of a great
        // limb is as rough as the bole it leaves
        float old = smoothstep(0.1, 0.36, girth);
        float stout = smoothstep(0.012, 0.06, girth), shy = mix(0.47, 0.38, old), bands = mix(0.2, 0.07, old), depth = mix(0.8, 1.0, old);
        // Where a limb leaves its parent its furrows do not simply begin: the bark is drawn
        // up into a collar, wrinkled across the grain, and the angle between the two limbs
        // holds the shade. (Counted in its own butt radii along it: the first two or three
        // are still inside the parent.) Wrinkles too fine for the picture are left out.
        float from = vUv.y / max(vBark.z, 0.004);
        neck = (1.0 - smoothstep(2.5, 7.0, from)) * stout;
        float fold = sin(6.2831853 * (1.3 * from + 0.4 * vnoise(vec2(3.0 * cos(6.2831853 * vUv.x) + seed, 3.0 * sin(6.2831853 * vUv.x) + 0.8 * from))));
        crease = neck * smoothstep(0.5, 0.95, fold) * (1.0 - smoothstep(0.12 * vBark.z, 0.4 * vBark.z, pix));
        // which way the limb runs: where the way round it does not change
        float flip = dFdx(vUv.y) * dFdy(vUv.x) - dFdy(vUv.y) * dFdx(vUv.x);
        vec3 run = dFdx(vRest) * dFdy(vUv.x) - dFdy(vRest) * dFdx(vUv.x);
        run = dot(run, run) > 0.0 ? normalize(run) * sign(flip) : vec3(0.0, 1.0, 0.0);
        vec3 T1 = normalize(cross(barkN, run) + vec3(1e-5, 0.0, 0.0));
        vec3 T2 = cross(T1, barkN);
        vec3 grain1 = grain + vec3(reach / around, 0.0, 0.0);
        vec3 grain2 = grain + vec3(0.07 * reach, reach * pace, 0.0);
      #endif
      // what is too small for the picture is left out before it can crawl
      float body = stout * (1.0 - smoothstep(0.2 * spacing, 0.9 * spacing, pix));
      float fine = stout * (1.0 - smoothstep(0.04 * spacing, 0.16 * spacing, pix));
      float h0 = barkHeight(grain, seed, shy, fine, bands);
      vec3 slope = ((barkHeight(grain1, seed, shy, fine, bands) - h0) * T1 + (barkHeight(grain2, seed, shy, fine, bands) - h0) * T2) * (depth * spacing / reach);
      slope *= inversesqrt(1.0 + 0.35 * dot(slope, slope));
      vec2 big = barkFurrows(grain.x, grain.z, grain.y, seed, shy);
      // on the ropes: finer cracks along them, the breaks across them, and a fibrous grain
      float ridge = 1.0 - big.x;
      vec2 small = barkFurrows(grain.x, grain.z * 2.3, grain.y * 1.9 + 9.0, seed + 41.0, 0.44);
      float fibre = 0.6 * vnoise3(barkRound(grain, 7.0, 2.6) + seed) + 0.4 * vnoise3(barkRound(grain, 17.0, 6.0) + 3.0);
      float lump = vnoise3(barkRound(grain, 1.7, 5.0) + seed);
      float crack = small.x * 0.5 * ridge * fine;
      float band = barkBands(grain, seed) * ridge * fine;
      float pit = mix(0.16, max(big.x, crack), body);
      float hollow = mix(0.3, big.y, body);
      pit = max(pit, 0.75 * crease);
      fibre = mix(0.5, fibre, fine);
      vec3 bn = normalize(barkN - slope * body);
      // what it is made of: grey where it has weathered, and the red of the inner bark down in the furrows
      float stain = vnoise3(vRest * vec3(2.1, 0.7, 2.1) + 3.0);
      vec3 skin = alb * (0.66 + 0.5 * fibre + 0.24 * mix(0.5, lump, body)) * (0.8 + 0.4 * stain);
      skin = mix(skin, skin * vec3(0.82, 0.67, 0.46) * 0.9, flare);
      skin *= 1.0 + bands * 5.0 * band * vec3(1.0, 0.86, 0.74);
      skin = mix(skin, skin * vec3(0.66, 0.45, 0.4), pit);
      // how much of the sky a place down in a furrow still sees
      float shut = mix(1.0, 0.26, pit) * (1.0 - 0.3 * hollow) * (1.0 - 0.42 * neck * neck);
      float sunB = max(dot(bn, uSunDir), 0.0), wrapB = max(dot(bn, uSunDir) * 0.5 + 0.5, 0.0);
      float fresB = pow(1.0 - max(dot(bn, v), 0.0), 3.0);
      c = skin * (uSunCol * sunB * vLight * (1.0 - pit) + (uSkyCol * (bn.y * 0.5 + 0.5) + uBounceCol * (0.5 - bn.y * 0.5) + uFill) * shut);
      // the low sun along the edge of the wood: on the ropes, not as one smooth band
      c += uSunCol * fresB * wrapB * wrapB * vLight * uRim * (0.11 * (0.2 + 1.6 * fibre * fibre) + skin * 2.5) * shut * ridge;
      // the open side of the sky, and the glow that comes back off the lit cloud
      float vault = smoothstep(-.38, .93, dot(bn, vec3(-.70, .59, .40)));
      float aperture = .63 + .37 * smoothstep(-.6, .58, broad.y);
      float reflected = smoothstep(.21, .94, dot(bn, normalize(uSunDir + vec3(.24, .21, .68))));
      float tooth = 0.3 + 1.2 * fibre * (0.6 + 0.8 * mix(0.5, lump, body));
      vec3 fillLight = vec3(.044, .049, .078) * vault * aperture + vec3(.068, .023, .017) * reflected * (.37 + .63 * vLight);
      c += fillLight * tooth * shut * (1. - flare) * (1. - .64 * smoothstep(8., 16., vRest.y));
      float lip = max(0., dot(bn, vec3(-.68, .62, .38)) - .18 * vault);
      float warm = max(0., dot(bn, uBeam));
      c += vec3(.083, .079, .107) * lip * lip * tooth * shut * (1. - flare);
      c += vec3(.14, .051, .02) * warm * warm * (.13 + reflected) * tooth * ridge * (1. - flare) * 1.7;
      if (flare > 0.0) {
        // down among the roots the last sun still reaches in under the crown
        float key = sunlight(vWPos, bn, vLight);
        float facing = max(0.0, dot(bn, uBeam));
        float sky = clamp(0.52 + 0.5 * bn.y, 0.0, 1.0);
        vec3 root = vec3(0.062, 0.056, 0.069) * (0.24 + sky * 0.93) * shut;
        root += vec3(0.64, 0.14, 0.048) * (0.082 + key) * facing * facing * ridge;
        c += root * tooth * 0.7 * flare;
        // moss: soft cushions on what faces up, creeping along the furrows
        float bed = 0.6 * vnoise3(vRest * 2.6) + 0.4 * vnoise3(vRest * 7.3 + 2.0);
        float pile = 0.6 * vnoise3(vRest * 34.0) + 0.4 * vnoise3(vRest * 81.0);
        float moss = flare * smoothstep(0.05, 0.7, barkN.y) * smoothstep(0.43, 0.6, bed + 0.16 * hollow + 0.08 * (pile - 0.5));
        vec3 soft = normalize(mix(bn, barkN, 0.6));
        float mkey = max(0.0, dot(soft, uBeam));
        vec3 green = vec3(0.030, 0.044, 0.019) * (0.45 + 1.1 * pile) * (0.3 + 0.8 * clamp(0.52 + 0.5 * soft.y, 0.0, 1.0));
        green += vec3(0.27, 0.15, 0.04) * (0.06 + key) * mkey * (0.35 + 0.65 * pile);
        c = mix(c, green, moss);
      }
`;
