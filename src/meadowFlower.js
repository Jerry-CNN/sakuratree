import * as THREE from 'three';
import { noise2, mulberry32 } from './noise.js';

// Paint in petal coordinates. The first few veins fork and then fan out
// into finer striations. Mipmaps integrate them on the smaller blooms.
export function petalSkin() {
  const size = 512, bytes = new Uint8Array(size * size * 4);
  const rand = mulberry32(797);
  const veins = [];
  function branch(u, slope, start, width) {
    const bend = (rand() - 0.5) * 0.16;
    veins.push({ u, slope, start, width, bend });
    if (width < 0.0035) return;
    for (let j = 0; j < 3; j++) {
      const d = (1 - start) * (0.08 + 0.27 * j + 0.12 * rand());
      branch(u + slope * d + bend * d*d, slope + (rand() - 0.5) * 0.49, start + d, width * 0.54);
    }
  }
  for (let k = -6; k <= 6; k++) branch(k * 0.14, k * 0.054 + (rand() - 0.5) * 0.14, 0, 0.009);
  for (let y = 0; y < size; y++) {
    const t = y / size, row = new Float32Array(size);
    for (const v of veins) {
      const d = t - v.start;
      if (d < 0) continue;
      const u = v.u + v.slope * d + v.bend * d*d;
      const x = (0.5 + 0.5 * u) * size;
      const w = 0.57 + v.width * (1 - 0.7 * t) * size * 0.4;
      for (let i = Math.max(0, Math.floor(x - 4*w)); i <= Math.min(size - 1, x + 4*w); i++) {
        const q = (i - x) / w;
        row[i] = Math.max(row[i], Math.exp(-q*q) * (0.42 + v.width * 52));
      }
    }
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = noise2(u * 169 + 5 * u*t, t * 15) * 0.55 + noise2(u * 77 - 6 * t, t * 6) * 0.45;
      const i = 4 * (x + y * size);
      bytes[i] = 255 * row[x];
      bytes[i+1] = 255 * grain;
      bytes[i+2] = 255 * (noise2(u * 13, t * 5) * 0.7 + rand() * 0.3);
      bytes[i+3] = 255;
    }
  }
  const tex = new THREE.DataTexture(bytes, size, size);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export const PETAL = /* glsl */ `
uniform sampler2D uSkin;
vec3 tissue(float u, float t, float seed) {
  float q = u * (1.19 - 0.32 * t) + 0.036 * sin(6.0 * t + 2.0 * u + seed * 23.0);
  return texture2D(uSkin, vec2(0.5 + 0.45 * q, t)).rgb;
}
float fringe(float u, float t) {
  float f = max(abs(u), t);
  float w = clamp(fwidth(f), 0.008, 0.52);
  return (1.0 - smoothstep(0.0, 0.014 + 0.75 * w, 1.0 - f)) * min(1.0, 0.056 / w);
}
`;

export const flowerVertex = /* glsl */ `
attribute vec3 iAxis;
attribute vec4 iBud; // diameter, phase, local colour, still closed
attribute vec4 iLight; // flex, level in the spray, height above ground, light
attribute float iLeave;
uniform float uTime, uFilm, uScale;
centroid varying vec4 vFlower;
centroid varying vec3 vP;
#ifdef MESH
attribute vec3 iPos;
attribute vec4 aPetal;
centroid varying vec3 vN;
centroid varying vec4 vPetal;
#else
varying vec2 vDab;
varying vec3 vCol;
#endif
void main() {
  #ifdef MESH
  vec3 root = iPos;
  #else
  vec3 root = position;
  #endif
  vec3 bend = nod(iLight.x, 0., uTime);
  vec3 p = root + bend;
  float ph = iBud.y * 6.283;
  float level = iLight.y, bud = iBud.w;
  vec4 m = meadow(p.xz);
  float sky = smoothstep(-0.13, 0.125, iLight.z + bend.y - m.g);
  // A little more space to open in the heart of each drift.
  float drift = sin(root.x*3.4+1.4*sin(root.z*2.4))+0.72*sin(root.z*5.1-root.x*1.3);
  float cluster = smoothstep(-0.89,0.66,drift + 0.61*m.b);
  float spread = mix(0.69,1.26,cluster);
  float light = (0.45 + 0.55 * iLight.w) * (0.48 + 0.52 * visibility(m, iLight.z + bend.y));
  // Soft broken light from the wider arc of sunset enters from the side
  // of a bed as well. Leave the bases and the folded buds in shadow.
  light *= (0.43 + 0.85 * lightPatch(root.xz)) * (0.66 + 0.51*cluster);
  light *= (0.67 + 0.68 * sunPatch(root.xz)) * (0.86 + 0.45 * sunWave(root.xz,uTime));
  light += 0.21 * sky * level * smoothstep(4.5,12.0,length(root-cameraPosition));
  float ambient = (0.23 + 0.77 * sky) * (0.35 + 0.65 * level) * (0.62 + 0.7 * iBud.z);
  float stay = 1.0 - smoothstep(iLeave - 0.04, iLeave + 0.14, uFilm);
  #ifdef MESH
  float beat = sin(ph + uTime*(4.2 + 4.1*iBud.y)) * (.084 + .16*abs(gustAt(root)));
  vec3 Y = normalize(iAxis + bend*(.97/max(.19,aPlant.z)) + vec3(.31,1.,-.43)*beat);
  vec3 X = normalize(cross(vec3(0.0, 1.0, 0.0), Y));
  vec3 Z = cross(X, Y);
  mat2 turn = mat2(cos(ph), sin(ph), -sin(ph), cos(ph));
  vec2 r = turn * position.xz;
  vec2 d = turn * normal.xz;
  float t = aPetal.x, part = aPetal.z;
  vec3 local = X * r.x + Z * r.y;
  float size = iBud.x * 0.5 * spread;
  float seed = fract(iBud.y * 9.73 + aPetal.w * 0.382);
  float cup = 0.57 + 0.65 * fract(iBud.y * 5.78) + 0.24 * seed;
  vec3 n = X * d.x + Z * d.y + Y * normal.y;
  if (part == 0.0) {
    float close = mix(1.0, 1.36 - 1.29 * t*t, bud);
    float h = mix(position.y * cup + (seed - 0.5) * 0.28 * t, 1.49 * t, bud);
    p += size * stay * (local * close * (0.88 + 0.24 * seed) + Y * h);
    vec3 outer = normalize(local + 0.0001);
    n = mix(X * d.x + Z * d.y + Y * normal.y / cup, outer + Y * (t - 0.41) * 1.6, bud);
  } else if (part == 1.0) {
    p += size * (local * (0.95 + bud * 0.48) + Y * (position.y + 0.79 * t * bud));
  } else {
    p += size * (1.0 - bud) * (local + Y * position.y);
  }
  vN = normalize(n);
  vFlower = vec4(ambient, light, bud, stay);
  vPetal = vec4(aPetal.xyz, seed);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  #else
  vec3 V = normalize(cameraPosition - p);
  float back = pow(max(dot(-V, uSunDir), 0.0), 3.0);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = max(1.25, iBud.x * spread * uScale / max(-mv.z, 0.1));
  gl_PointSize = max(1.0, size * stay);
  if (stay <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vDab = vec2(ph, smoothstep(3.0, 8.0, size));
  vFlower = vec4(bud, light, 0.53 + 0.47 * abs(dot(iAxis, V)), stay);
  float l = light * (0.26 + back) * (0.12 + iBud.y * iBud.y * 1.9);
  vec3 c = vec3(0.13, 0.006, 0.02) + ambient * vec3(0.54, 0.026, 0.081);
  c += vec3(1.43, 0.056, 0.062) * l + vec3(0.33, 0.133, 0.028) * l * l;
  vCol = applyHaze(c * (1.0 - 0.61 * bud), p, cameraPosition, uSunDir);
  #endif
  vP = p;
}
`;

export const flowerFragment = /* glsl */ `
centroid varying vec4 vFlower;
centroid varying vec3 vP;
#ifdef MESH
centroid varying vec3 vN;
centroid varying vec4 vPetal;
${PETAL}
#else
varying vec2 vDab;
varying vec3 vCol;
#endif
void main() {
  #ifdef MESH
  float t = vPetal.x, u = vPetal.y, part = vPetal.z, seed = vPetal.w;
  float sky = vFlower.x, bud = vFlower.z;
  vec3 V = normalize(cameraPosition - vP);
  vec3 n = normalize(vN);
  if (dot(n,V) < 0.0) n = -n;
  float sun = dot(n, uBeam);
  float direct = mix(sunlight(vP, n, vFlower.y), vFlower.y, 0.58) * (0.31 + 0.69 * vFlower.y);
  float back = pow(max(dot(-V, uBeam), 0.0), 3.0);
  float facing = max(dot(n,V), 0.0);
  vec3 c;
  if (part < 0.5) {
    vec3 skin = tissue(u, t, seed);
    float rim = fringe(u, t);
    float throat = smoothstep(0.0, 0.47, t);
    float film = (0.54 + 0.96 * skin.g - 0.78 * skin.r) * (0.74 + 0.52 * skin.b);
    float scatter = (0.22 + 0.78 * smoothstep(0.04, 0.8, -sun)) * (0.39 + 0.61 * back);
    float thin = (0.3 + 0.8 * t) * (0.5 + 0.75 * seed) * (1.0 - 0.49 * bud);
    float l = direct * thin * (0.41 * max(sun, 0.0) + 1.49 * scatter + 0.18 * back);
    float fill = (0.28 + 0.72 * sky) * (0.55 + 0.55 * seed) * (0.48 + 0.52 * abs(n.y));
    c = vec3(0.059, 0.004, 0.016) + vec3(0.67, 0.017, 0.064) * fill;
    c *= 1.0 - 0.4 * bud;
    float excess = max(0.,l-.56);
    l -= excess*excess/(excess+.71);
    c += vec3(2.13, 0.041, 0.082) * l + vec3(1.24, 0.301, 0.065) * l * l;
    c *= mix(vec3(0.19, 0.14, 0.19), vec3(1.0), throat) * film;
    // The cup deepens toward its heart, and the petals shade one another where they
    // overlap at the foot: from across the path it is a bowl, not a disc of one red.
    float bowl = smoothstep(0.2, 0.96, t);
    float lap = smoothstep(0.42, 1.0, abs(u)) * (1.0 - smoothstep(0.1, 0.74, t));
    c *= mix(1.0, (0.46 + 0.7 * bowl) * (1.0 - 0.5 * lap), 1.0 - bud);
    // A soft reflection of the sky on the waxy surface and a narrow
    // line of transmitted light where the tissue rolls over.
    float sheen = pow(1.0 - min(facing, 1.0), 3.0);
    c += vec3(0.196, 0.112, 0.17) * sheen * sky * skin.g;
    c += vec3(1.53, 0.46, 0.22) * rim * (0.084 + 1.09 * direct) * (0.34 + 0.66 * t);
    // (the lip is the thinnest of it: the sky alone shows through there)
    c += vec3(0.36, 0.088, 0.115) * rim * sky * (0.3 + 0.7 * t) * (1.0 - 0.6 * bud);
  } else if (part < 1.5) {
    float vein = exp(-abs(u) * 10.0);
    c = vec3(0.027, 0.012, 0.014) * (0.46 + sky + vein);
    c += vec3(0.73, 0.147, 0.041) * (0.053 + direct) * (0.17 + 0.83 * abs(u)) * (0.32 + t);
  } else if (part < 2.5) {
    c = mix(vec3(0.143, 0.024, 0.017), vec3(0.42, 0.105, 0.045), t);
    c += vec3(0.65, 0.176, 0.043) * direct * (0.22 + t) * (0.17 + abs(sun));
  } else {
    // Anthers, heavy with pollen: gold in any light, the one warm yellow on the hill.
    c = vec3(0.2, 0.094, 0.016) * (0.3 + 0.7 * sky) * (0.55 + 0.45 * t);
    c += vec3(2.0, 0.95, 0.13) * direct * (0.3 + 0.7 * t) * (0.4 + 0.6 * abs(sun));
    c *= 0.28 + 0.72 * vFlower.w;
    // too small to draw, they are a duller gold: a point of it must not wink as the flower sways
    c *= 1.0 - 0.6 * smoothstep(0.0012, 0.0045, length(fwidth(vP)));
  }
  c = min(c, vec3(5.1, 1.05, 0.42));
  gl_FragColor = vec4(applyHaze(c, vP, cameraPosition, uSunDir), 2.0);
  #else
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  q.y /= vFlower.z;
  float a = atan(q.y, q.x) + vDab.x;
  float r = length(q) + 0.13 * cos(a * 5.0) + 0.043 * sin(a * 3.0);
  float alpha = 1.0 - smoothstep(0.27 + vDab.y * 0.29, 0.93, r);
  if (alpha < 0.08) discard;
  vec3 c = vCol * (0.74 - 0.35 * q.y + 0.25 * r);
  gl_FragColor = vec4(c, alpha);
  #endif
}
`;
