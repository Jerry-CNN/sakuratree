import * as THREE from 'three';
import { HAZE } from './materials.js';
import { FOX_LIGHT, foxFigure } from './cast.js';

// The fox's eyes (the film only). The sculpt has them as two dark patches, and with the
// fur of its face lying over them they read as shut: when it looks back at whoever comes
// up behind it, and up at the girl at the end, it looked with its eyes closed. Each eye
// here is a small domed patch set just proud of the coat where the sculpt has its own
// (foxModel.js measures where), drawn as the eye of a fox at dusk: an almond opening
// with a black rim, slanting up toward the ear; an amber iris that nearly fills it; a
// wide pupil; and the wet of it, which holds a small light from the sky. It turns with
// the head by the same pose as the coat and the fur (cast.js), and the fur is kept off it
// (foxFur.js).
export function createFoxEyes(model, { sunDir, rig }) {
  const COLS = 20, ROWS = 14, REACH = 1.34; // the patch runs past the opening: the rim fades out on it
  const position = [], normal = [], across = [], eye = [], part = [], index = [];
  const p = new THREE.Vector3();
  for (const e of model.eyes) {
    const base = position.length / 3;
    for (let j = 0; j <= ROWS; j++) {
      for (let i = 0; i <= COLS; i++) {
        const u = (2 * i / COLS - 1) * REACH, v = (2 * j / ROWS - 1) * REACH;
        // domed like the ball behind it, and lifted clear of the tufts of the coat
        const dome = e.lift + e.dome * Math.max(0, 1 - 0.55 * (u * u + v * v));
        p.copy(e.at).addScaledVector(e.across, u * e.half[0]).addScaledVector(e.up, v * e.half[1]).addScaledVector(e.out, dome);
        position.push(p.x, p.y, p.z);
        normal.push(e.out.x, e.out.y, e.out.z);
        across.push(e.across.x, e.across.y, e.across.z, e.side);
        eye.push(u, v, e.half[0], e.half[1]);
        part.push(1, 1, 0, 0);
      }
    }
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < COLS; i++) {
        const a = base + j * (COLS + 1) + i, b = a + COLS + 1;
        index.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aAcross', new THREE.Float32BufferAttribute(across, 4));
  g.setAttribute('aEye', new THREE.Float32BufferAttribute(eye, 4));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 4));
  g.setIndex(index);

  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaToCoverage: true,
    uniforms: {
      ...rig,
      uSunDir: { value: sunDir }, uSunCol: { value: new THREE.Vector3(2.5, 0.78, 0.3) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aAcross, aEye, aPart;
      varying vec4 vEye, vAcross;
      varying vec3 vOut, vW;
      ${foxFigure('aPart')}
      void main() {
        vec3 p = position, n = normal, t = aAcross.xyz;
        figure(p, n, t);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vOut = normalize(mat3(modelMatrix) * n);
        vAcross = vec4(normalize(mat3(modelMatrix) * t), aAcross.w);
        vW = wp.xyz;
        vEye = aEye;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uSunDir, uSunCol;
      varying vec4 vEye, vAcross;
      varying vec3 vOut, vW;
      ${HAZE}
      ${FOX_LIGHT}
      void main() {
        // across the eye (-1 its inner corner, 1 the outer) and up it, in half-widths and half-heights
        float x = vEye.x, y = vEye.y;
        float span = max(1.0 - x * x, 0.0);
        // the opening: the upper lid arched, the lower nearly straight, both closing to the corners
        float upper = 0.95 * pow(span, 0.7), lower = -0.6 * pow(span, 0.9);
        float edge = max(y - upper, lower - y) + (abs(x) > 1.0 ? abs(x) - 1.0 : 0.0);
        float px = max(fwidth(y), 1e-4);
        float inside = 1.0 - smoothstep(-px, px, edge);
        // the black skin round it, fading out into the fur
        float rim = 1.0 - smoothstep(0.02, 0.3, edge);
        float alpha = max(inside, rim);
        if (alpha < 0.03) discard;

        // (its right eye is the mirror of its left: across runs the other way, up does not)
        vec3 N = normalize(vOut), T = normalize(vAcross.xyz - N * dot(vAcross.xyz, N)), B = cross(N, T) * vAcross.w;
        vec3 v = normalize(cameraPosition - vW);
        // the ball behind the opening
        vec2 m = vec2(x * vEye.z, y * vEye.w);
        const float BALL = 0.0145, IRIS = 0.0069;
        vec3 ln = normalize(vec3(m, sqrt(max(BALL * BALL - dot(m, m), 1e-8))));
        vec3 n = normalize(T * ln.x + B * ln.y + N * ln.z);
        // the iris sits a little high in it and nearly fills it; the pupil is wide at dusk
        vec2 c = m - vec2(0.0, 0.1 * vEye.w);
        float d = length(c) / IRIS;
        float iris = 1.0 - smoothstep(0.94, 1.03, d);
        float pupil = 1.0 - smoothstep(0.43, 0.5, length(c * vec2(1.22, 1.0)) / IRIS);
        vec3 amber = mix(vec3(0.66, 0.3, 0.04), vec3(0.3, 0.1, 0.016), smoothstep(0.35, 1.0, d));
        amber *= 1.0 - 0.6 * smoothstep(0.8, 1.0, d); // the dark ring round the iris
        vec3 alb = mix(vec3(0.04, 0.024, 0.02), amber, iris);
        alb = mix(alb, vec3(0.004), pupil);

        // lit as the coat is, with the brow's shade over the top of it
        float sunward = dot(N, uSunDir);
        float body = smoothstep(-0.1, 0.3, sunward);
        float brow = mix(0.42, 1.0, smoothstep(-0.15, 0.6, upper - y));
        vec3 light = uSunCol * max(dot(n, uSunDir), 0.0) * body + duskLight(n, 0.85);
        vec3 col = alb * light * brow;
        // the wet of the eye: the sun where it faces it, else a small light from the sky above
        vec3 r = reflect(-v, n);
        float fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
        float glint = pow(max(dot(r, uSunDir), 0.0), 260.0) * body;
        float catchlight = pow(max(dot(r, normalize(vec3(0.0, 0.92, 0.0) + 0.38 * v)), 0.0), 70.0);
        col += (uSunCol * 2.2 * glint + vec3(0.42, 0.37, 0.5) * catchlight + vec3(0.13, 0.1, 0.16) * fres * smoothstep(-0.2, 0.6, r.y)) * brow * inside;
        // the rim itself
        col = mix(vec3(0.011, 0.007, 0.008) * (duskLight(N, 0.7) + uSunCol * max(sunward, 0.0) * 0.5), col, inside);
        gl_FragColor = vec4(applyHaze(max(col, vec3(0.0)), vW, cameraPosition, uSunDir), alpha);
      }`,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.name = 'fox eyes';
  return mesh;
}
