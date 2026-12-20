import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { HAZE } from './materials.js';
import { FILM, RELEASE_T } from './film.js';

// Things in the air: drifting petals, glowing motes, far-off birds.

// One petal: broad, cupped along its length, with the notched tip of a cherry.
export function petalGeometry(wSeg = 4, hSeg = 6) {
  const base = new THREE.PlaneGeometry(1, 1.5, wSeg, hSeg);
  const p = base.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const v = Math.min(0.985, Math.max(0.015, (y + 0.75) / 1.5));
    const w = Math.pow(Math.sin(Math.PI * Math.pow(v, 0.72)), 0.6);
    const nx = x * w * 1.15;
    // the notch: the middle of the tip is drawn back
    const notch = 0.2 * Math.max(0, 1 - Math.abs(x) / 0.3) * Math.max(0, (v - 0.72) / 0.28) ** 2;
    p.setXYZ(i, nx, y - notch, nx * nx * 1.1 + (v - 0.45) * (v - 0.45) * 0.55);
  }
  base.computeVertexNormals();
  return base;
}

export function createPetals({ sunDir, time, film = false, count = 2400, seed = 3, source = new THREE.Vector3() }) {
  const rand = mulberry32(seed);
  // (a few dozen triangles: at this size on screen more are only cost)
  const base = petalGeometry(4, 6);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  g.setAttribute('normal', base.attributes.normal);
  const off = new Float32Array(count * 3), rnd = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    off[i * 3] = rand(); off[i * 3 + 1] = rand(); off[i * 3 + 2] = rand();
    rnd[i * 4] = rand(); rnd[i * 4 + 1] = rand(); rnd[i * 4 + 2] = rand(); rnd[i * 4 + 3] = rand();
  }
  g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 3));
  g.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd, 4));
  g.instanceCount = count;

  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uSunDir: { value: sunDir },
      uTime: time,
      uBoxMin: { value: new THREE.Vector3(-36, 0.2, -28) },
      uBoxSize: { value: new THREE.Vector3(66, 22, 44) },
      uWind: { value: new THREE.Vector3(0.95, -0.3, 0.3) },
      uSource: { value: source },
      // how far a gust has carried them all, on top of the steady drift (the film sets it)
      uShift: { value: new THREE.Vector3() },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec4 aRand;
      uniform float uTime;
      uniform vec3 uBoxMin, uBoxSize, uWind, uSunDir, uSource, uShift;
      varying vec3 vN;
      varying vec3 vWPos;
      varying vec4 vRand;
      varying vec2 vLocal;
      mat3 rotAxis(vec3 a, float ang) {
        float s = sin(ang), c = cos(ang), o = 1.0 - c;
        return mat3(o * a.x * a.x + c, o * a.x * a.y + a.z * s, o * a.z * a.x - a.y * s,
                    o * a.x * a.y - a.z * s, o * a.y * a.y + c, o * a.y * a.z + a.x * s,
                    o * a.z * a.x + a.y * s, o * a.y * a.z - a.x * s, o * a.z * a.z + c);
      }
      void main() {
        float t = ${film ? `min(uTime, ${FILM.t0 + RELEASE_T})` : 'uTime'} * (0.55 + aRand.x * 0.8);
        vec3 c = mod(aOffset * uBoxSize + uWind * t + uShift * (0.7 + 0.6 * aRand.y), uBoxSize);
        vec3 edge = min(c, uBoxSize - c);
        float fade = smoothstep(0.0, 2.5, min(edge.x, min(edge.y, edge.z)));
        c += uBoxMin;
        float ph = aRand.y * 6.2831;
        c.x += sin(t * 0.7 + ph) * 0.7 + sin(t * 1.9 + ph * 2.0) * 0.2;
        c.y += sin(t * 0.9 + ph * 1.7) * 0.4;
        c.z += cos(t * 0.6 + ph * 1.3) * 0.7;
        vec3 axis = normalize(vec3(aRand.z - 0.5, aRand.w - 0.5, aRand.x - 0.5) + 0.001);
        mat3 R = rotAxis(axis, t * (1.4 + aRand.z * 2.4) + ph);
        // petals about to brush the lens shrink away instead of filling the frame
        fade *= smoothstep(1.5, 4.0, distance(c, cameraPosition));
        // they come off the tree: thick around the crown and downwind of it, few far away
        vec3 rel = c - uSource;
        float away = length(vec3(rel.x - max(rel.x, 0.0) * 0.55, rel.y * 1.3, rel.z));
        fade *= mix(1.0, step(aRand.x, 0.22), smoothstep(10.0, 21.0, away));
        // most are small; one in a dozen is a big one tumbling close by
        float s = (mix(0.04, 0.09, aRand.w * aRand.w) + 0.07 * step(0.92, aRand.z)) * fade;
        ${film ? `s = min(s, .020 * distance(c, cameraPosition));
        // No wrapping at the end of the film. Keep the ambient petals
        // in their last box and advect them freely over the cliff.
        float age = max(0.,uTime - ${FILM.t0 + RELEASE_T});
        float run = age - .8*(1.-exp(-age*1.25));
        c += vec3(-.79-1.7*aRand.z, -.34-.48*aRand.x, (-.8-aRand.w)*(1.-2.*smoothstep(.1,3.3,c.z)))*run;
        c.y += .23*sin(age*2.2 + ph)*smoothstep(0.,1.,age);
        // (one carried past the lens on the way shrinks away there too: by where it now is, not where it was let go)
        if (age > 0.) { float now = distance(c, cameraPosition); s = min(s, .020*now) * mix(1., smoothstep(1.5, 4.0, now), smoothstep(0., 1.5, age)); }
        R = rotAxis(axis, (t + age) * (1.4 + aRand.z * 2.4) + ph);` : ''}
        vLocal = position.xy;
        vec3 wp = c + R * (position * s);
        vN = R * normal;
        vWPos = wp;
        vRand = aRand;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uSunDir;
      varying vec3 vN;
      varying vec3 vWPos;
      varying vec4 vRand;
      varying vec2 vLocal;
      ${HAZE}
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(cameraPosition - vWPos);
        float facing = abs(dot(n, uSunDir));
        // thin petals glow when the sun is behind them
        float through = pow(max(dot(-v, uSunDir), 0.0), 2.0);
        float L = 0.22 + 0.6 * facing + 0.5 * through * (1.0 - facing * 0.5);
        vec3 deep = vec3(0.42, 0.04, 0.09);
        vec3 hot = vec3(1.9, 0.2, 0.27);
        vec3 gold = vec3(3.2, 1.3, 0.45);
        vec3 c = mix(deep, hot, smoothstep(0.2, 0.85, L));
        c = mix(c, gold, smoothstep(0.75, 1.25, L) * step(0.55, vRand.z));
        c *= 0.75 + 0.5 * vRand.y;
        // deeper at the claw where it was attached, pale toward the rim, a faint crease
        float along = clamp(vLocal.y / 1.5 + 0.5, 0.0, 1.0);
        c *= mix(vec3(0.62, 0.42, 0.5), vec3(1.12, 1.18, 1.15), smoothstep(0.0, 0.75, along));
        c *= 1.0 - 0.14 * exp(-abs(vLocal.x) * 22.0) * (1.0 - along);
        gl_FragColor = vec4(applyHaze(c, vWPos, cameraPosition, uSunDir), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  return mesh;
}

export function createMotes({ time, scale, film = false, count = 800, seed = 11 }) {
  const rand = mulberry32(seed);
  const pos = new Float32Array(count * 3), rnd = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = rand(); pos[i * 3 + 1] = rand(); pos[i * 3 + 2] = rand();
    rnd[i * 3] = rand(); rnd[i * 3 + 1] = rand(); rnd[i * 3 + 2] = rand();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: time,
      uScale: scale,
      uBoxMin: { value: new THREE.Vector3(-30, 0.5, -24) },
      uBoxSize: { value: new THREE.Vector3(52, 20, 34) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aRand;
      uniform float uTime, uScale;
      uniform vec3 uBoxMin, uBoxSize;
      varying float vA;
      void main() {
        float t = uTime * (0.3 + aRand.x * 0.5);
        vec3 c = mod(position * uBoxSize + vec3(0.35, 0.22, 0.1) * t, uBoxSize);
        vec3 edge = min(c, uBoxSize - c);
        float fade = smoothstep(0.0, 2.0, min(edge.x, min(edge.y, edge.z)));
        c += uBoxMin;
        c += vec3(sin(t + aRand.y * 6.28), cos(t * 0.8 + aRand.z * 6.28), sin(t * 0.6 + aRand.x * 6.28)) * 0.5;
        vec4 mv = viewMatrix * vec4(c, 1.0);
        gl_Position = projectionMatrix * mv;
        float tw = 0.5 + 0.5 * sin(uTime * (1.0 + aRand.y * 3.0) + aRand.z * 30.0);
        vA = fade * tw * tw;
        gl_PointSize = max(1.2, (0.02 + 0.03 * aRand.z) * uScale / -mv.z);${film ? `
        vA *= smoothstep(1.8, 5.0, -mv.z);
        gl_PointSize = min(gl_PointSize, 0.009 * uScale);` : ''}
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying float vA;
      void main() {
        float r = length(gl_PointCoord * 2.0 - 1.0);
        float a = smoothstep(1.0, 0.0, r);
        gl_FragColor = vec4(vec3(1.6, 0.7, 0.6) * a * a * vA, 1.0);
      }`,
  });
  const points = new THREE.Points(g, material);
  points.frustumCulled = false;
  return points;
}

export function createBirds({ sunDir, seed = 9 }) {
  const rand = mulberry32(seed);
  const group = new THREE.Group();
  // dark shapes a long way off: the evening air between lifts them toward the sky
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uSunDir: { value: sunDir } },
    vertexShader: /* glsl */ `
      varying vec3 vWPos;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWPos = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uSunDir;
      varying vec3 vWPos;
      ${HAZE}
      void main() { gl_FragColor = vec4(applyHaze(vec3(0.01, 0.007, 0.014), vWPos, cameraPosition, uSunDir), 1.0); }`,
  });
  const wing = new THREE.BufferGeometry();
  // root at origin, swept tip along +X
  wing.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0, 0, 0.32, 0, 0, -0.3, 1.1, 0, -0.05,
    1.1, 0, -0.05, 0, 0, -0.3, 1.15, 0, -0.5,
    1.1, 0, -0.05, 1.15, 0, -0.5, 2.3, 0, -0.75,
  ]), 3));
  const birds = [];
  // [centre azimuth (rad, 0 = straight ahead), elevation, distance]
  const spots = [[0.58, 0.5, 190], [0.66, 0.47, 205], [0.8, 0.3, 240], [0.86, 0.33, 250], [0.2, 0.62, 260], [-0.5, 0.4, 280]];
  for (const [az, el, dist] of spots) {
    const bird = new THREE.Group();
    const l = new THREE.Mesh(wing, material), r = new THREE.Mesh(wing, material);
    r.scale.x = -1;
    bird.add(l, r);
    bird.scale.setScalar(0.9 + rand() * 0.5);
    group.add(bird);
    birds.push({ bird, l, r, az, el, dist, phase: rand() * 6.28, speed: 0.012 + rand() * 0.01, flap: 2.2 + rand() });
  }
  function update(t) {
    for (const b of birds) {
      // slow lazy circle around its spot in the sky
      const a = b.phase + t * b.speed * 4.0;
      const az = b.az + Math.cos(a) * 0.05, el = b.el + Math.sin(a * 0.7) * 0.02;
      const d = b.dist;
      b.bird.position.set(Math.sin(az) * Math.cos(el) * d, Math.sin(el) * d, -Math.cos(az) * Math.cos(el) * d);
      b.bird.rotation.set(0, -az - Math.sin(a) * 0.9 + 1.2, Math.sin(a) * 0.25);
      // mostly gliding, with the odd lazy beat
      const beat = Math.sin(t * b.flap + b.phase);
      const w = 0.18 + 0.42 * beat * (0.35 + 0.65 * Math.max(0, Math.sin(t * 0.21 + b.phase)));
      b.l.rotation.z = w;
      b.r.rotation.z = -w;
    }
  }
  return { group, update };
}
