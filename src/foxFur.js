import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { HAZE, WIND, GUST } from './materials.js';
import { FOX_LIGHT, foxFigure } from './cast.js';

// The fox's fur (the film only). The sculpt carries its coat as a rough surface with
// a smooth edge. This grows hair out of it: a hundred and fifty thousand locks, each a
// tapering strip rooted in the coat, leaving it at a slant and curving over to lie the
// way fur lies: down the body, back from the nose, out along the brush. Short on its
// face and legs, long on its ruff and longest on its brush. They take the colour of the
// coat where they stand and its light (cast.js), they break up its outline, and with
// the sun behind it the light comes through the ones that stand clear of it.
//
// A lock is turned to the eye and is never drawn narrower than a pixel: what it lacks in
// width it gives up in coverage, so the coat does not sparkle from across the hill.

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createFoxFur(model, { sunDir, time, scale, rig, locks = 150000, mute = 0.12, seed = 41, still = false }) {
  const coat = model.geometry, index = coat.index.array;
  const { position: at, aBroad: broad, aColor: colour, aPart: part, aShade: shade } = coat.attributes;
  const rand = mulberry32(seed);
  const tris = index.length / 3;
  // roots are scattered evenly over the coat, whatever the size of its triangles
  const area = new Float32Array(tris), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let total = 0;
  for (let t = 0; t < tris; t++) {
    a.fromBufferAttribute(at, index[t * 3]); b.fromBufferAttribute(at, index[t * 3 + 1]); c.fromBufferAttribute(at, index[t * 3 + 2]);
    total += b.sub(a).cross(c.sub(a)).length() / 2;
    area[t] = total;
  }
  // where the nose is: fur on the head lies back from it
  const nose = new THREE.Vector3(0, 0, -Infinity);
  for (let i = 0; i < at.count; i++) if (part.getX(i) > 0.9 && at.getZ(i) > nose.z) nose.fromBufferAttribute(at, i);
  const tall = model.height, brush = model.tailRoot;

  const root = new Float32Array(locks * 3), dir = new Float32Array(locks * 4), bend = new Float32Array(locks * 3);
  const tint = new Float32Array(locks * 3), body = new Float32Array(locks * 3), parts = new Float32Array(locks * 4), rnd = new Float32Array(locks * 4);
  const p = new THREE.Vector3(), n = new THREE.Vector3(), lie = new THREE.Vector3(), v = new THREE.Vector3();
  const mixed = (attr, i, j, k, u, w, comp) => attr.getComponent(i, comp) * (1 - u - w) + attr.getComponent(j, comp) * u + attr.getComponent(k, comp) * w;
  let made = 0;
  for (let tries = 0; made < locks && tries < locks * 3; tries++) {
    // a triangle by its share of the coat, and a point in it
    const pick = rand() * total;
    let lo = 0, hi = tris - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (area[mid] < pick) lo = mid + 1; else hi = mid; }
    const i = index[lo * 3], j = index[lo * 3 + 1], k = index[lo * 3 + 2];
    let u = rand(), w = rand();
    if (u + w > 1) { u = 1 - u; w = 1 - w; }
    const r1 = rand(), r2 = rand(), r3 = rand(), r4 = rand();
    p.set(mixed(at, i, j, k, u, w, 0), mixed(at, i, j, k, u, w, 1), mixed(at, i, j, k, u, w, 2));
    n.set(mixed(broad, i, j, k, u, w, 0), mixed(broad, i, j, k, u, w, 1), mixed(broad, i, j, k, u, w, 2)).normalize();
    const red = mixed(colour, i, j, k, u, w, 0), green = mixed(colour, i, j, k, u, w, 1), blue = mixed(colour, i, j, k, u, w, 2);
    const head = mixed(part, i, j, k, u, w, 0), spine = mixed(part, i, j, k, u, w, 1), tail = mixed(part, i, j, k, u, w, 2), ear = mixed(part, i, j, k, u, w, 3);
    const dark = 1 - smooth(0.012, 0.05, 0.3 * red + 0.59 * green + 0.11 * blue);
    // none on its eyes, its nose and the black rims of its mouth
    if (head > 0.5 && dark > 0.6 && Math.abs(ear) < 0.05) continue;
    // nor over the eyes it is given (foxEyes.js): a lock rooted in one, or just ahead of it where
    // it would lie back across it, is kept as a lock of no length, so every other lock stays the same
    let bare = false;
    for (const e of model.eyes ?? []) {
      v.copy(p).sub(e.at);
      const x = v.dot(e.across) / e.half[0], y = v.dot(e.up) / e.half[1];
      if (Math.abs(v.dot(e.out)) < 0.012 && x * x + y * y < 1.9) bare = true;
    }
    // the way the fur lies here
    lie.set(0, -1, -0.32);
    if (head > 0) lie.lerp(v.copy(p).sub(nose).normalize(), head);
    if (tail > 0) lie.lerp(v.copy(p).sub(brush).normalize(), Math.min(1, tail * 3));
    if (Math.abs(ear) > 0) lie.lerp(v.set(0, 1, -0.2), Math.min(1, Math.abs(ear) * 2));
    lie.addScaledVector(n, -lie.dot(n));
    if (lie.lengthSq() < 1e-4) lie.set(n.y, -n.x, 0);
    lie.normalize();
    // it does not all lie one way: it parts and swirls a little from place to place
    const swirl = 0.34 * Math.sin(p.x * 37 + p.y * 19) * Math.cos(p.z * 29 - p.y * 13) + 0.3 * (rand() - 0.5);
    lie.addScaledVector(v.crossVectors(n, lie), swirl).normalize();
    // how long: by where it grows
    const height = p.y / tall;
    const ruff = smooth(0.42, 0.6, height) * (1 - head) * (1 - smooth(0.74, 0.9, height));
    let length = 0.017 + 0.011 * ruff + 0.006 * smooth(0.1, 0.3, height);
    length = length + (0.0048 - length) * head;
    length = length + (0.036 * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, tail * 1.1))) - length) * smooth(0, 0.12, tail);
    length *= 1 - 0.55 * dark * (1 - smooth(0, 0.12, tail));
    length *= 1 - 0.6 * smooth(0.02, 0.3, Math.abs(ear));
    if (tail === 0 && height < 0.12) length *= 0.45 + 0.55 * smooth(0, 0.12, height);
    length *= 0.72 + 0.56 * r1;
    if (bare) length = 0;
    // it leaves the coat at a slant and curves over to lie along it
    const lift = 0.5 + 0.25 * r2 + 0.2 * smooth(0, 0.12, tail);
    v.copy(lie).multiplyScalar(1 - lift).addScaledVector(n, lift).normalize();
    dir.set([v.x, v.y, v.z, length], made * 4);
    v.copy(lie).addScaledVector(n, 0.16 + 0.22 * r3).normalize();
    v.x += 0.3 * (rand() - 0.5); v.y += 0.3 * (rand() - 0.5) - 0.1; v.z += 0.3 * (rand() - 0.5);
    v.normalize();
    bend.set([v.x, v.y, v.z], made * 3);
    root.set([p.x, p.y, p.z], made * 3);
    tint.set([red, green, blue], made * 3);
    body.set([n.x, n.y, n.z], made * 3);
    parts.set([head, spine, tail, ear], made * 4);
    // lighter or darker than the next, half its width, its own time, how much sky it sees
    rnd.set([r4, (0.00042 + 0.0004 * r2) * (1 - 0.45 * head), rand(), mixed(shade, i, j, k, u, w, 0)], made * 4);
    made++;
  }

  // one lock: three lengths of strip, two points across, drawn out to a point
  const g = new THREE.InstancedBufferGeometry();
  const strip = [], faces = [];
  for (let k = 0; k <= 3; k++) strip.push(-1, k / 3, 0, 1, k / 3, 0);
  for (let k = 0; k < 3; k++) faces.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 1, 2 * k + 3, 2 * k + 2);
  g.setAttribute('position', new THREE.Float32BufferAttribute(strip, 3));
  g.setIndex(faces);
  for (const [name, array, size] of [['iRoot', root, 3], ['iDir', dir, 4], ['iBend', bend, 3], ['iColor', tint, 3], ['iBroad', body, 3], ['iPart', parts, 4], ['iRnd', rnd, 4]]) {
    g.setAttribute(name, new THREE.InstancedBufferAttribute(array, size));
  }
  g.instanceCount = made;

  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaToCoverage: true,
    defines: still ? { STILL: 1 } : {},
    uniforms: {
      ...rig,
      uSunDir: { value: sunDir }, uSunCol: { value: new THREE.Vector3(2.5, 0.78, 0.3) }, uMute: { value: mute },
      uScale: scale, uTime: time, uGust: GUST,
    },
    vertexShader: /* glsl */ `
      attribute vec3 iRoot, iBend, iColor, iBroad;
      attribute vec4 iDir, iPart, iRnd;
      uniform vec3 uSunDir, uSunCol;
      uniform float uScale, uTime, uMute;
      // taken inside the lock: carried out past the edge of a strip thinner than a pixel
      // they would run on to colours that do not exist
      centroid varying vec3 vColor;
      centroid varying float vCover;
      ${WIND}
      ${HAZE}
      ${FOX_LIGHT}
      ${foxFigure('iPart')}
      void main() {
        float t = position.y;
        // it moves with the coat it grows from
        vec3 root = iRoot, lean = iDir.xyz, broad = iBroad;
        figure(root, lean, broad);
        vec3 again = iRoot, over = iBend, unused = iBroad;
        figure(again, over, unused);
        mat3 M = mat3(modelMatrix);
        vec3 wr = (modelMatrix * vec4(root, 1.0)).xyz;
        vec3 d0 = M * lean, d1 = M * over, nb = normalize(M * broad);
        // the gust lays it over, and it shivers there
        #ifdef STILL
        float g = 0.0;
        #else
        float g = gustAt(wr);
        #endif
        float shiver = sin(uTime * (15.0 + 9.0 * iRnd.z) + iRnd.z * 40.0);
        d1 = normalize(d1 + vec3(WIND_DIR.x, 0.0, WIND_DIR.y) * g * (0.8 + 0.3 * shiver));
        vec3 p = wr + iDir.w * (d0 * t + (d1 - d0) * (0.5 * t * t));
        vec3 along = normalize(d0 + (d1 - d0) * t);
        vec3 eye = cameraPosition - p;
        float dist = length(eye);
        vec3 v = eye / dist;
        float thick = iRnd.y * pow(1.0 - t, 0.7);
        float want = max(thick, 0.5 * dist / uScale);
        // (a lock seen exactly end on has no side to widen to)
        vec3 flank = cross(along, eye);
        float turn = dot(flank, flank);
        if (turn > 1e-10) p += flank * inversesqrt(turn) * position.x * want;
        vCover = thick / want;

        // deep in the coat it is darker; its tip is a little paler than the rest of it
        // (its face and its white fur are even: the grizzle belongs to the red coat)
        float plain = max(iPart.x, smoothstep(0.2, 0.5, dot(iColor, vec3(0.3, 0.59, 0.11))));
        vec3 alb = iColor * mix(0.85 + 0.3 * iRnd.x, 0.96 + 0.08 * iRnd.x, plain) * mix(0.5, 1.1, smoothstep(0.0, 0.75, t));
        // some hairs end pale and some end dark: the grizzle of its coat
        float kind = fract(iRnd.z * 7.31 + iRnd.x * 3.17);
        alb *= mix(1.0, kind < 0.22 ? 1.55 : (kind > 0.85 ? 0.5 : 1.0), smoothstep(0.6, 0.95, t) * (1.0 - plain));
        alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.59, 0.11))) * vec3(1.0, 0.92, 1.12), uMute);
        float sunward = dot(nb, uSunDir);
        float ndl = max(sunward, 0.0) * smoothstep(-0.1, 0.3, sunward);
        vec3 c = alb * (uSunCol * ndl + duskLight(nb, iRnd.w * mix(0.82, 1.0, t)));
        // The low sun comes through the hair that stands clear of its outline: not on
        // the side of it turned from the sun, which its own body shades.
        float clear = pow(1.0 - abs(dot(nb, v)), 3.0);
        float through = pow(max(dot(-v, uSunDir), 0.0), 3.0);
        c += uSunCol * (0.16 + 1.5 * alb) * clear * t * (0.2 + 0.8 * through) * smoothstep(-0.5, 0.2, sunward);
        // Seen against the sunset itself, the outer half of every hair along its outline is alight:
        // a rim of ember right round it, the far side of its back and brush included.
        // (the short fur of its face and ears takes less of it: a hair there is a speck of light)
        float halo = pow(1.0 - abs(dot(nb, v)), 2.0) * smoothstep(0.2, 0.95, t) * through * through;
        c += uSunCol * (0.30 + 1.6 * alb) * halo * 2.2 * (1.0 - 0.65 * iPart.x) * smoothstep(-0.8, -0.05, sunward);
        vColor = applyHaze(c, p, cameraPosition, uSunDir);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      centroid varying vec3 vColor;
      centroid varying float vCover;
      void main() {
        gl_FragColor = vec4(max(vColor, vec3(0.0)), vCover < 0.985 ? max(vCover, 0.0) : 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.name = 'fox fur';
  return mesh;
}
