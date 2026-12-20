import * as THREE from 'three';
import { NOISE } from './noise.js';
import { ATLAS_INSET } from './blossomAtlas.js';
import { PRE_GAP } from './film.js';

// Evening air: a little cool mist with distance, a warm veil toward the sun.
export const HAZE = /* glsl */ `
vec3 applyHaze(vec3 c, vec3 wpos, vec3 camPos, vec3 sunDir) {
  vec3 v = wpos - camPos;
  float dist = length(v);
  float sd = max(dot(v / dist, sunDir), 0.0);
  vec3 hz = mix(vec3(0.055, 0.05, 0.125), vec3(1.15, 0.3, 0.13), pow(sd, 9.0));
  // nothing within a few strides of the eye is veiled: the figure and the
  // foreground stay as dark as they are
  float far = max(dist - 9.0, 0.0);
  float f = (1.0 - exp(-far * 0.0085)) * (1.0 + 1.6 * pow(sd, 8.0));
  return mix(c, hz, min(f, 0.5));
}
`;

// One wind for the whole scene, so the tree, grass, flowers and hair all move
// together: slow swells roll across the hill along the wind direction, with a
// quicker sway riding on top. `flex` is how far (in metres) a point can travel.
// A gust can be sent across the hill on top of that (the film does): GUST.value is
// (strength, where its front has reached along the wind in metres, how much of the
// air is rising, the strength of the breath that runs ahead of it). Everything behind
// the front leans hard and flutters.
export const GUST = { value: new THREE.Vector4(0, -1000, 0, 0) };
export const WIND_DIR = [0.86, 0.51];
export const WIND = /* glsl */ `
const vec2 WIND_DIR = vec2(0.86, 0.51);
uniform vec4 uGust;
float gustAt(vec3 p) {
  float a = dot(p.xz, WIND_DIR), fp = uGust.y + ${PRE_GAP.toFixed(1)};
  return uGust.x * (1.0 - smoothstep(uGust.y - 5.0, uGust.y + 3.0, a))
       + uGust.w * (1.0 - smoothstep(fp - 5.0, fp + 3.0, a)) * smoothstep(fp - 30.0, fp - 14.0, a);
}
float windSwell(vec3 p, float t) {
  float ph = dot(p.xz, WIND_DIR);
  return 0.5 + 0.32 * sin(t * 0.5 - ph * 0.16) + 0.18 * sin(t * 0.83 - ph * 0.31 + 1.7) + 1.6 * gustAt(p);
}
vec3 windSway(vec3 p, float flex, float t) {
  float ph = dot(p.xz, WIND_DIR);
  float swell = windSwell(p, t);
  float g = gustAt(p);
  float osc = sin(t * 1.25 - ph * 0.45 + p.y * 0.2) * 0.6 + sin(t * 2.6 - ph * 0.9 + p.y * 0.5) * 0.25;
  // in a gust the boughs are held over and shake quickly about that
  osc += g * (0.5 * sin(t * 6.3 - ph * 1.5 + p.y * 0.9) + 0.3 * sin(t * 9.1 - ph * 2.3 + p.y * 1.7 + 1.0));
  float along = swell * 0.75 + osc * (0.25 + 0.35 * min(swell, 1.4)) + g * 1.1;
  float cross = sin(t * 0.9 - ph * 0.3 + p.y * 0.35 + 2.0) * 0.3 * (0.4 + 0.6 * swell);
  return vec3(WIND_DIR.x * along - WIND_DIR.y * cross, -0.18 * min(along * along, 2.2) + 0.5 * uGust.z * g,
              WIND_DIR.y * along + WIND_DIR.x * cross) * flex;
}
`;

// Keep the wallpaper shader separate. Even a change to an unlit part
// of the film can otherwise change rounding in a few wallpaper pixels.
const STILL_PATCH = /* glsl */ `
float lightPatch(vec2 p) {
  return 0.5 + 0.5 * sin(p.x * 0.31 + 1.7 * sin(p.y * 0.23 + 0.6)) * sin(p.y * 0.37 + 1.3 * sin(p.x * 0.19 + 2.1));
}
`;

// The last light does not lie evenly on the hill (the film): it comes in broad patches,
// brighter here and duller there, the same for the grass and for the flowers in it.
export const PATCH = /* glsl */ `
float lightPatch(vec2 p) {
  // The light comes through gaps in long, broken shafts down the slope.
  float across = dot(p, vec2(0.85, 0.53));
  float along = dot(p, vec2(0.53, -0.85));
  float wave = sin(3.6 * across + 1.75 * sin(along * 1.4))
             + 0.64 * sin(across * 7.8 - along * 2.3 + sin(p.x * 4.0))
             + 0.4 * sin(p.x * 13.5 + p.y * 7.7);
  return smoothstep(-1.3, 1.45, wave);
}
`;

// Everything solid in the scene is a backlit silhouette: a dark body, a little
// dusk-sky fill, and a warm rim where the low sun grazes it. One small shader
// covers bark, ground and the figure. Per-vertex inputs:
//   aColor  albedo            aLight  baked sun visibility (0..1)
//   aSway   how far the vertex can travel in the wind (boughs, hair)
const litVertex = (motion) => /* glsl */ `
attribute vec3 aColor;
attribute float aLight;
attribute float aSway;
uniform float uTime;
varying vec3 vColor;
varying vec3 vN;
varying vec3 vWPos;
varying vec3 vRest;
varying float vLight;
varying vec2 vUv;
${motion?.shader ?? WIND}
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // surface grain is looked up where the point rests, so it does not swim as it sways
  vRest = wp.xyz;
  ${motion ? `vec4 bend;
  float load;
  wp.xyz = posedWood(wp.xyz, aJoint, bend, load);` : 'wp.xyz += windSway(wp.xyz, aSway, uTime);'}
  vWPos = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  ${motion ? 'vN = turnWood(vN, bend);' : ''}
  vColor = aColor;
  vLight = aLight;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const litFragment = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uSkyCol;
uniform vec3 uBounceCol;
uniform vec3 uFill;
uniform float uRim;
uniform float uMute;
uniform float uBump;
uniform vec3 uBumpScale;
varying vec3 vColor;
varying vec3 vN;
varying vec3 vWPos;
varying vec3 vRest;
varying float vLight;
varying vec2 vUv;
#ifdef USE_MAP
uniform sampler2D uMap;
uniform vec3 uMapGain;
#endif
#ifdef USE_NORMALMAP
uniform sampler2D uNormalMap;
uniform float uNormalScale;
// tangent frame from screen-space derivatives, so the mesh needs no tangents
vec3 detailNormal(vec3 n, vec3 p, vec2 uv, vec3 m) {
  vec3 q0 = dFdx(p), q1 = dFdy(p);
  vec2 st0 = dFdx(uv), st1 = dFdy(uv);
  vec3 q1p = cross(q1, n), q0p = cross(n, q0);
  vec3 T = q1p * st0.x + q0p * st1.x;
  vec3 B = q1p * st0.y + q0p * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float sc = det == 0.0 ? 0.0 : inversesqrt(det);
  return normalize(T * (m.x * sc) + B * (m.y * sc) + n * m.z);
}
#endif
${NOISE}
${HAZE}
float surf(vec3 p) {
  vec3 q = p * uBumpScale;
  return vnoise3(q) * 0.6 + vnoise3(q * 2.7 + 5.0) * 0.3 + vnoise3(q * 6.1 + 9.0) * 0.1;
}
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(cameraPosition - vWPos);
  float hgt = surf(vRest);
  if (uBump > 0.0) {
    const float e = 0.012;
    vec3 g = vec3(surf(vRest + vec3(e, 0.0, 0.0)), surf(vRest + vec3(0.0, e, 0.0)), surf(vRest + vec3(0.0, 0.0, e)));
    g = (g - hgt) / e;
    g -= n * dot(g, n);
    n = normalize(n - uBump * g);
  }
#ifdef USE_NORMALMAP
  vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
  mapN.xy *= uNormalScale;
  n = detailNormal(n, vWPos, vUv, mapN);
#endif
#ifdef USE_MAP
  vec3 alb = vColor * texture2D(uMap, vUv).rgb * uMapGain * (0.8 + 0.4 * hgt);
#else
  vec3 alb = vColor * (0.65 + 0.7 * hgt);
#endif
  // dusk takes the colour out of cloth
  alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.59, 0.11))) * vec3(1.0, 0.92, 1.12), uMute);
  float ndl = max(dot(n, uSunDir), 0.0);
  float wrap = max(dot(n, uSunDir) * 0.5 + 0.5, 0.0);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 c = alb * (uSunCol * ndl * vLight + uSkyCol * (n.y * 0.5 + 0.5) + uBounceCol * (0.5 - n.y * 0.5) + uFill);
  c += uSunCol * fres * wrap * wrap * vLight * uRim * (0.2 + alb * 2.5);
  gl_FragColor = vec4(applyHaze(c, vWPos, cameraPosition, uSunDir), 1.0);
}
`;

export function createLitMaterial({
  sunDir,
  time,
  rim = 0.5,
  bump = 0,
  bumpScale = [1, 1, 1],
  sky = [0.05, 0.055, 0.11],
  bounce = [0.06, 0.012, 0.025],
  fill = [0, 0, 0],
  side = THREE.FrontSide,
  map = null,
  mapGain = [1, 1, 1],
  mute = 0,
  normalMap = null,
  normalScale = 1,
  motion = null,
}) {
  const defines = {};
  if (map) defines.USE_MAP = 1;
  if (normalMap) defines.USE_NORMALMAP = 1;
  return new THREE.ShaderMaterial({
    side,
    defines,
    uniforms: {
      ...motion?.uniforms,
      uMap: { value: map },
      uMapGain: { value: new THREE.Vector3(...mapGain) },
      uNormalMap: { value: normalMap },
      uNormalScale: { value: normalScale },
      uSunDir: { value: sunDir },
      uTime: time,
      uGust: GUST,
      uSunCol: { value: new THREE.Vector3(2.5, 0.78, 0.3) },
      uSkyCol: { value: new THREE.Vector3(...sky) },
      uBounceCol: { value: new THREE.Vector3(...bounce) },
      uFill: { value: new THREE.Vector3(...fill) },
      uRim: { value: rim },
      uMute: { value: mute },
      uBump: { value: bump },
      uBumpScale: { value: new THREE.Vector3(...bumpScale) },
    },
    vertexShader: litVertex(motion),
    fragmentShader: litFragment,
  });
}

// Blossom colour by how much light it gets: plum shade, through deep rose, to
// petals burning gold where the sun comes straight through them.
export const RAMP = /* glsl */ `
vec3 ramp(float L) {
  vec3 c0 = vec3(0.028, 0.02, 0.046);
  vec3 c1 = vec3(0.095, 0.034, 0.07);
  vec3 c2 = vec3(0.95, 0.032, 0.08);
  vec3 c3 = vec3(2.5, 0.42, 0.34);
  vec3 c4 = vec3(4.3, 2.1, 1.15);
  L = clamp(L, 0.0, 1.0);
  if (L < 0.25) return mix(c0, c1, L * 4.0);
  if (L < 0.5) return mix(c1, c2, (L - 0.25) * 4.0);
  if (L < 0.75) return mix(c2, c3, (L - 0.5) * 4.0);
  return mix(c3, c4, (L - 0.75) * 4.0);
}
`;

// The flower and its stem ride one hinge. Only a few millimetres of
// independent motion remain at the attachment of the individual flower.
export function blossomPose(motion) {
  return motion ? /* glsl */ `
        vec4 bend;
        float load;
        p = posedWood(p, aJoint, bend, load);
        p += vec3(sin(5.3*uTime + ph), .56*sin(7.1*uTime + 1.7*ph),
                  cos(4.9*uTime + .7*ph)) * (.0025 + .006 * load);` : /* glsl */ `
        float gust = 0.35 + 0.9 * windSwell(p, uTime);
        p += windSway(p, aFlex, uTime);
        p += vec3(sin(uTime * 2.3 + ph + p.y * 0.5), 0.35 * sin(uTime * 3.1 + ph * 1.7),
                  cos(uTime * 1.9 + ph * 0.7 + p.x * 0.4)) * 0.035 * gust;`;
}

// Blossoms are point sprites cut from a sheet of painted cherry flowers (see
// blossomAtlas.js). Lighting is worked out per sprite in the vertex stage from
// what was baked into it; the fragment stage turns, tilts and cuts the flower.
//   aLight   how much sun reaches it through the crown (0..1)
//   aShade   how open it is to the sky: deep inside a mass of blossom it is dark
//   aNormal  which way the spray it sits on faces
//   aRand    x: world size  y: phase  z: tint  w: highlight
//   aFlex    wind travel of the twig it grows on
//   ground   1 for the flowers on the hill: they burn pink-white, not gold
//   leave    (the film) { value: film time }: each blossom then has an aLeave, the
//            moment the wind takes it, and is gone from the tree after that
//   patch    (the film) 1: the light lies on them in patches, as on the grass they grow in
export function createBlossomMaterial({ sunDir, time, scale, atlas, maxSize = 0.03, ground = 0, glow = 0.68, leave = null, patch = 0, motion = null }) {
  return new THREE.ShaderMaterial({
    alphaToCoverage: true,
    defines: { ...(leave && { LEAVE: 1 }), ...(patch && { SHAFTS: 1 }) },
    uniforms: { ...motion?.uniforms, uSunDir: { value: sunDir }, uTime: time, uGust: GUST, uScale: scale, uMaxSize: { value: maxSize }, uAtlas: { value: atlas }, uGround: { value: ground }, uGlow: { value: glow }, uLeaveT: leave ?? { value: 0 }, uPatch: { value: patch } },
    vertexShader: /* glsl */ `
      attribute float aLight;
      attribute float aShade;
      attribute float aGlow;
      attribute vec3 aNormal;
      attribute vec4 aRand;
      attribute float aFlex;
      #ifdef LEAVE
      attribute float aLeave;
      attribute float aShoulder;
      uniform float uLeaveT;
      #endif
      uniform float uTime;
      uniform float uScale;
      uniform float uMaxSize;
      uniform float uGlow;
      uniform float uGround;
      uniform float uPatch;
      uniform vec3 uSunDir;
      varying vec3 vCol;
      varying float vPh;
      varying vec3 vTilt;
      varying float vSize;
      varying vec2 vCell;
      ${HAZE}
      ${motion?.shader ?? WIND}
      ${RAMP}
      ${patch ? PATCH : STILL_PATCH}
      void main() {
        vec3 p = position;
        float ph = aRand.y * 6.2831;
        ${blossomPose(motion)}
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        vec3 V = normalize(cameraPosition - p);
        float ndl = dot(aNormal, uSunDir) * 0.5 + 0.5;
        // thin petals pass the low sun through when it is behind them
        float back = pow(max(dot(-V, uSunDir), 0.0), 3.0);
        float L = aLight * (0.42 + 0.58 * ndl) + aLight * back * 0.22;
        // looking toward the sun, the crown itself glows: light that has come through
        // a few layers of petals still reaches the eye
        L += pow(aLight + 1e-4, 0.12) * back * back * 1.25;
        // and deeper in, the light that soaks through from the sun's side
        L += aGlow * uGlow * (0.7 + 0.3 * ndl) * (1.0 - smoothstep(0.3, 0.85, L));
        // what the dusk sky gives the parts the sun cannot reach
        L += aShade * 0.13 * (0.55 + 0.45 * ndl);
        // tops of each spray catch the sky, undersides sink into shade
        L *= 0.72 + 0.4 * aNormal.y;
        L *= 0.85 + 0.3 * aRand.z;
        #ifndef SHAFTS
        L *= mix(1.0, 0.60 + 0.66 * lightPatch(position.xz), uPatch);
        #endif
        // one flower in ten stands out: red embers in the shade, sparks in the light
        L += aRand.w * (0.3 + 0.15 * aLight) * (0.4 + 0.6 * max(aShade, aLight));
        // and whole sprays of them, here and there, glow a deeper red than their neighbours
        L += smoothstep(0.7, 0.84, aRand.z) * 0.24 * (0.35 + 0.65 * aShade);
        L *= 1.0 + 0.07 * sin(uTime * 2.1 + ph * 9.0);
        #ifdef SHAFTS
        // Keep the backlit flowers from all hitting the same pink ceiling.
        if (uPatch > 0.0) {
          float beam = lightPatch(position.xz);
          L = min(L, 0.84) * (0.43 + 0.65 * beam) + 0.06 * beam * aNormal.y;
        }
        #endif
        #ifdef LEAVE
        // The larger flower masses have a cool underside even where
        // the low sun is shining through individual petals.
        float layer = smoothstep(.12,.84,aShoulder+.08*aShade);
        L *= mix(.48,1.075,layer);
        L -= .064*aRand.w*(1.-aShade)*(1.-layer);
        // Keep colour in the crowded sunlit sprays.
        L -= 0.23 * max(0.0, L - 0.57);
        L = min(L, 0.932 + 0.046 * aRand.w);
        #endif
        vec3 c = ramp(L);
        // the flowers on the hill run from hot red to pink, never to gold
        L = mix(L, min(L, 0.76), uGround);
        c = mix(c, ramp(L) * vec3(1.0, 0.55 + 0.45 * smoothstep(0.55, 0.9, L), 1.0 + 0.7 * smoothstep(0.45, 0.9, L)), uGround);
        // some trees' worth of variety: paler, pinker, deeper
        c.g *= 0.85 + 0.35 * aRand.z;
        c.b *= 0.75 + 0.4 * fract(aRand.z * 7.3);
        c += vec3(0.012, 0.007, 0.022) * (aNormal.y * 0.5 + 0.5) * max(aShade, 0.3);
        vCol = applyHaze(c, p, cameraPosition, uSunDir);
        vPh = ph;
        // a flower turned away from the eye is seen foreshortened
        vec3 nv = mat3(viewMatrix) * aNormal;
        vTilt = vec3(normalize(nv.xy + vec2(1e-4, 0.0)), mix(0.42, 1.0, abs(nv.z)));
        vCell = vec2(floor(fract(aRand.y * 13.7) * 4.0), floor(fract(aRand.z * 5.3 + aRand.y) * 2.0));
        vSize = min(aRand.x * uScale / -mv.z, uScale * uMaxSize);
        #ifdef LEAVE
        // it works loose, and is gone
        float stay = 1.0 - smoothstep(aLeave - 0.05, aLeave + 0.08, uLeaveT);
        vSize *= stay;
        if (stay <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        #endif
        gl_PointSize = vSize;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uAtlas;
      varying vec3 vCol;
      varying float vPh;
      varying vec3 vTilt;
      varying float vSize;
      varying vec2 vCell;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        q.y = -q.y;
        // foreshorten along the direction the flower leans, then turn it its own way
        q += vTilt.xy * dot(q, vTilt.xy) * (1.0 / vTilt.z - 1.0);
        float cs = cos(vPh), sn = sin(vPh);
        q = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
        if (max(abs(q.x), abs(q.y)) > 0.985) discard;
        vec3 tex = texture2D(uAtlas, (vCell + q * ${(0.5 * ATLAS_INSET).toFixed(3)} + 0.5) * vec2(0.25, 0.5)).rgb;
        // too small to draw petals: an uneven soft dab of the same weight
        float r = length(q) + 0.14 * sin(atan(q.y, q.x) * 3.0 + vPh * 5.0);
        float dab = 1.0 - smoothstep(0.5, 0.86, r);
        float detail = smoothstep(3.0, 7.0, vSize);
        float a = mix(dab, smoothstep(0.3, 0.62, tex.r), detail);
        if (a < 0.05) discard;
        float pale = mix(1.0 - 0.3 * r, 0.58 + 0.8 * tex.g, detail);
        vec3 c = vCol * pale;
        // deeper and redder in the throat of each flower
        c = mix(c, c * vec3(0.85, 0.4, 0.55), tex.b * 0.75 * detail);
        gl_FragColor = vec4(c, a);
      }`,
  });
}

// The same flowers as real geometry, for the shrubs near the camera: one small
// mesh per flower (see flowerGeometry in terrain.js), turned to face the way its
// stalk points. Shaded to match the blossom points it takes over from, but the
// petals are thin: lit from behind they glow as brightly as from the front.
//   iPos, iNormal  where the flower sits and which way it opens
//   iRand          x: size  y: phase  z: tint  w: highlight
//   iLight, iFlex  as aLight and aFlex on the points
export function createFlowerMaterial({ sunDir, time, patch = 0 }) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uSunDir: { value: sunDir }, uTime: time, uGust: GUST, uPatch: { value: patch } },
    vertexShader: /* glsl */ `
      attribute vec2 aPetal;
      attribute vec3 iPos;
      attribute vec3 iNormal;
      attribute vec4 iRand;
      attribute float iLight;
      attribute float iFlex;
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vWPos;
      varying vec3 vAxis;
      varying vec2 vPetal;
      varying vec4 vRand;
      varying float vLight;
      ${WIND}
      void main() {
        float ph = iRand.y * 6.2831;
        vec3 Y = normalize(iNormal);
        vec3 X = normalize(cross(abs(Y.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), Y));
        vec3 Z = cross(X, Y);
        // some flowers lie open and flat, others are still cupped
        float cup = 0.35 + 1.5 * fract(iRand.y * 7.31);
        float cs = cos(ph), sn = sin(ph);
        vec3 lp = vec3(position.x * cs - position.z * sn, position.y * cup, position.x * sn + position.z * cs);
        vec3 ln = vec3(normal.x * cs - normal.z * sn, normal.y / cup, normal.x * sn + normal.z * cs);
        vec3 o = iPos;
        float gust = 0.35 + 0.9 * windSwell(o, uTime);
        o += windSway(o, iFlex, uTime);
        o += vec3(sin(uTime * 2.3 + ph + o.y * 0.5), 0.35 * sin(uTime * 3.1 + ph * 1.7),
                  cos(uTime * 1.9 + ph * 0.7 + o.x * 0.4)) * 0.012 * gust;
        vec3 p = o + (X * lp.x + Y * lp.y + Z * lp.z) * iRand.x * 0.5;
        vN = normalize(X * ln.x + Y * ln.y + Z * ln.z);
        vWPos = p;
        vAxis = Y;
        vPetal = aPetal;
        vRand = iRand;
        vLight = iLight;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uPatch;
      varying vec3 vN;
      varying vec3 vWPos;
      varying vec3 vAxis;
      varying vec2 vPetal;
      varying vec4 vRand;
      varying float vLight;
      ${HAZE}
      ${RAMP}
      ${patch ? PATCH : STILL_PATCH}
      void main() {
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        float d = dot(n, uSunDir);
        // the side toward the sun, or the sun shining through from behind
        float lit = d > 0.0 ? 0.2 + 0.8 * d : 0.12 + 0.74 * -d;
        float L = vLight * (0.42 + 0.58 * lit);
        L *= 0.72 + 0.4 * vAxis.y;
        L *= 0.85 + 0.3 * vRand.z;
        L *= mix(1.0, ${patch ? '0.55 + 0.86' : '0.60 + 0.66'} * lightPatch(vWPos.xz), uPatch);
        L += vRand.w * (0.2 + 0.2 * vLight) * (0.35 + 0.65 * vLight);
        L *= 1.0 + 0.07 * sin(uTime * 2.1 + vRand.y * 56.5);
        bool eye = vPetal.x < 0.0;
        if (eye) L = L * 1.1 + 0.08;
        L = min(L, 0.82);
        vec3 c = ramp(L) * vec3(1.0, 0.55 + 0.45 * smoothstep(0.55, 0.9, L), 1.0 + 0.7 * smoothstep(0.45, 0.9, L));
        c.g *= 0.85 + 0.35 * vRand.z;
        c.b *= 0.75 + 0.4 * fract(vRand.z * 7.3);
        if (eye) {
          c *= vec3(1.0, 1.25, 0.5);
        } else {
          // pale at the rim, deep and red in the throat, a faint crease down the midrib
          c *= 0.62 + 0.44 * vPetal.x;
          c = mix(c, c * vec3(0.85, 0.4, 0.55), 0.75 * smoothstep(0.55, 0.15, vPetal.x));
          c *= 0.9 + 0.1 * smoothstep(0.0, 0.5, vPetal.y);
        }
        gl_FragColor = vec4(applyHaze(c, vWPos, cameraPosition, uSunDir), 1.0);
      }`,
  });
}

export function createGrassMaterial({ sunDir, time }) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uSunDir: { value: sunDir }, uTime: time, uGust: GUST },
    vertexShader: /* glsl */ `
      attribute vec3 aBase;
      attribute vec4 aRand; // x: height  y: yaw  z: phase  w: baked light
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec3 vCol;
      ${HAZE}
      ${WIND}
      void main() {
        float yaw = aRand.y * 6.2831;
        vec2 side = vec2(cos(yaw), sin(yaw));
        float h = aRand.x;
        float t = position.y;
        // swells sweep over the field as visible waves; each blade shivers within them
        float swell = windSwell(aBase, uTime);
        float shiver = sin(uTime * 2.4 + aBase.x * 0.9 + aBase.z * 0.7 + aRand.z * 6.0);
        vec2 lean = (WIND_DIR * min(0.1 + 0.55 * swell + 0.12 * shiver * (0.3 + min(swell, 1.5)), 1.25)
                     + side.yx * (aRand.z - 0.5) * 0.6) * h * t * t;
        vec3 p = aBase + vec3(side.x * position.x * 0.016, t * h, side.y * position.x * 0.016);
        p.xz += lean;
        p.y -= min(dot(lean, lean) * 0.6, h * t * 0.8);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        vec3 V = normalize(cameraPosition - p);
        float through = 0.35 + 0.65 * pow(max(dot(-V, uSunDir), 0.0), 2.0);
        vec3 root = vec3(0.024, 0.015, 0.027);
        vec3 tip = mix(vec3(0.056, 0.035, 0.068), vec3(0.24, 0.05, 0.075) * through, aRand.w);
        // blades laid over by the front of a gust show their pale undersides: a crest that runs with it
        float crest = uGust.x * exp(-pow((dot(aBase.xz, WIND_DIR) - uGust.y + 2.0) / 2.6, 2.0));
        tip += vec3(0.1, 0.04, 0.06) * crest * (0.4 + 0.6 * aRand.w);
        vCol = applyHaze(mix(root, tip, t * t), p, cameraPosition, uSunDir);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vCol;
      void main() { gl_FragColor = vec4(vCol, 1.0); }`,
  });
}

// The grass seen close: narrow arching blades, drawn one by one. Each has a fold down
// its middle (one half a little darker), goes from near black at the root to its own
// colour, and where the low sun is behind it the upper part and the edges glow. It
// moves with the same wind as the coarse grass around it.
export function createFineGrassMaterial({ sunDir, time }) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uSunDir: { value: sunDir }, uTime: time, uGust: GUST },
    vertexShader: /* glsl */ `
      attribute vec3 aBase;
      attribute vec4 aRand; // x: height  y: yaw  z: phase  w: baked light
      attribute vec4 aTuft; // xy: which way it arches out of the tuft, and how far over  z: tint  w: 0 blade, 0.5 dry blade, 1 seed stalk
      attribute vec2 aShape; // x: how broad  y: how far up it bends
      uniform float uTime;
      varying vec2 vUT;
      varying vec4 vInfo;   // baked light, tint, kind, sheen
      varying vec3 vWPos;
      varying vec2 vCrest;  // the crest of a gust, the patch of light it stands in
      ${WIND}
      ${PATCH}
      void main() {
        float t = position.y, h = aRand.x;
        float stalk = step(0.75, aTuft.w);
        // the same swells and shiver as the coarse grass, and a flutter of its own
        float swell = windSwell(aBase, uTime);
        float shiver = sin(uTime * 2.4 + aBase.x * 0.9 + aBase.z * 0.7 + aRand.z * 6.0);
        vec2 wind = WIND_DIR * min(0.1 + 0.55 * swell + 0.12 * shiver * (0.3 + min(swell, 1.5)), 1.25);
        wind += vec2(-WIND_DIR.y, WIND_DIR.x) * sin(uTime * 5.3 + aRand.z * 31.0 + aBase.x * 2.1) * 0.05 * (0.4 + swell);
        float stiffness = mix(0.32 + 0.55 * aRand.z, 1.0, smoothstep(0.75, 1.5, swell));
        vec2 over = (aTuft.xy + wind * (1.0 - 0.35 * stalk) * stiffness) * h;
        float ol = min(length(over) / h, 0.93);
        over *= ol * h / max(length(over), 1e-5);
        // it leaves the root straight up and goes over toward its tip, keeping its length
        float bow = mix(-0.17, 0.44, fract(aRand.z * 11.3));
        vec3 P1 = vec3(over.x * bow, h * aShape.y, over.y * bow);
        vec3 P2 = vec3(over.x, h * sqrt(1.0 - ol * ol * 0.85), over.y);
        vec3 c = 2.0 * t * (1.0 - t) * P1 + t * t * P2;
        vec3 tang = normalize(2.0 * (1.0 - 2.0 * t) * P1 + 2.0 * t * P2);
        vec3 p = aBase + c;
        // widest a quarter of the way up; a seed stalk is a thread with an ear at the top
        float w = mix(0.5, 1.0, smoothstep(0.0, 0.25, t)) * (1.0 - 0.75 * smoothstep(0.3, 1.0, t));
        w = mix(w, 0.2 + 1.25 * smoothstep(0.56, 0.72, t) * (1.0 - smoothstep(0.78, 1.0, t)), stalk);
        vec3 toCam = cameraPosition - p;
        float dist = length(toCam);
        float hw = mix((0.0062 + 0.0045 * fract(aRand.z * 7.3)) * (0.75 + h * 1.1) * aShape.x, 0.0085, stalk);
        // (never thinner than a pixel or so, or it sparkles)
        hw = max(hw * w, dist * 0.00055 * (0.4 + 0.6 * w));
        // turned part of the way to face the eye, so none is seen exactly edge on
        vec3 own = vec3(cos(aRand.y), 0.0, sin(aRand.y));
        vec3 facing = normalize(cross(tang, toCam / dist));
        if (dot(facing, own) < 0.0) facing = -facing;
        p += normalize(mix(own, facing, 0.6)) * position.x * hw;
        vUT = vec2(position.x, t);
        vInfo = vec4(aRand.w, aTuft.z, aTuft.w, smoothstep(0.75, 1.5, swell));
        vWPos = p;
        vCrest = vec2(uGust.x * exp(-pow((dot(aBase.xz, WIND_DIR) - uGust.y + 2.0) / 2.6, 2.0)), lightPatch(aBase.xz));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uSunDir;
      varying vec2 vUT;
      varying vec4 vInfo;
      varying vec3 vWPos;
      varying vec2 vCrest;
      ${HAZE}
      void main() {
        float u = vUT.x, t = vUT.y, light = vInfo.x, tint = vInfo.y;
        float dry = step(0.25, vInfo.z) * (1.0 - step(0.75, vInfo.z)), stalk = step(0.75, vInfo.z);
        vec3 V = normalize(cameraPosition - vWPos);
        float through = pow(max(dot(-V, uSunDir), 0.0), 2.0);
        float glade = vCrest.y;
        vec3 root = vec3(0.036, 0.022, 0.051);
        // dusk violet to wine, patch by patch; now and then a dry, paler blade
        vec3 body = mix(vec3(0.036, 0.032, 0.083), vec3(0.074, 0.029, 0.064), tint);
        body = mix(body, vec3(0.120, 0.064, 0.072), dry);
        // out of the sun, under the tree, it is the colder and the darker
        body = mix(body, vec3(0.030, 0.027, 0.060), (1.0 - light) * 0.55);
        body *= 1.05 + 0.32 * glade;
        vec3 c = mix(root, body, smoothstep(0.0, 0.55, t));
        // the fold down the middle: one half turned a little from the light, and a dark line between
        c *= mix(0.80, 1.12, smoothstep(-0.2, 0.2, u)) * (1.0 - 0.22 * (1.0 - smoothstep(0.0, 0.16, abs(u))) * (1.0 - stalk));
        // the last light: the upper part takes it, and the thin edges let it through.
        // It comes in patches: rose gold where it lies, dull where it does not.
        float sun = light * (0.095 + 1.03 * glade * glade * glade);
        vec3 warm = mix(vec3(0.250, 0.052, 0.078), vec3(0.340, 0.130, 0.110), dry);
        warm = mix(warm, vec3(0.520, 0.100, 0.132), smoothstep(0.55, 1.0, glade) * 0.6);
        float up = smoothstep(0.2, 1.0, t);
        c = mix(c, warm * (0.35 + 0.65 * through), min(sun, 1.0) * up * up * 0.9);
        c += vec3(0.40, 0.094, 0.112) * max(sun, 0.085) * through * smoothstep(0.5, 1.0, abs(u)) * up * 1.0;
        // the ear of a seed stalk is downy, and the light comes through it: peach, and gold against the sun
        float ear = stalk * smoothstep(0.56, 0.70, t);
        vec3 down = vec3(0.150, 0.070, 0.082) + vec3(0.95, 0.33, 0.17) * max(sun, 0.12) * (0.12 + 0.88 * through);
        down *= 0.72 + 0.28 * sin(t * 70.0 + u * 2.0);
        c = mix(c, down, ear * (0.55 + 0.45 * abs(u)));
        // bent over by a swell, the blades show the sky on their backs: the waves can be seen crossing the field
        c += vec3(0.030, 0.024, 0.046) * vInfo.w * up;
        c += vec3(0.1, 0.04, 0.06) * vCrest.x * (0.4 + 0.6 * light) * up;
        gl_FragColor = vec4(applyHaze(c, vWPos, cameraPosition, uSunDir), 1.0);
      }`,
  });
}

export function paint(geometry, color, sway = 0, light = 1) {
  const n = geometry.attributes.position.count;
  const col = new Float32Array(n * 3);
  const sw = new Float32Array(n).fill(sway);
  const li = new Float32Array(n).fill(light);
  for (let i = 0; i < n; i++) {
    col[i * 3] = color[0];
    col[i * 3 + 1] = color[1];
    col[i * 3 + 2] = color[2];
  }
  geometry.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('aSway', new THREE.BufferAttribute(sw, 1));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(li, 1));
  return geometry;
}
