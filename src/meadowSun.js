import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { BARK, BARK_SHADE, barkVertex } from './bark.js';

// A fixed projection keeps the shadow texels still as the camera walks.
// The broad band of sky above the sun lights the shelf even where the
// disc itself has already sunk behind the lip of the hill.
export function meadowSun(group, wood, girl, sunDir, render, others = []) {
  const w = render ? 8192 : 4096, h = w * 3 / 8;
  const depth = new THREE.DepthTexture(w, h);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  const target = new THREE.WebGLRenderTarget(w, h, { depthTexture: depth, format: THREE.RedFormat });
  const scene = new THREE.Scene();
  const eye = new THREE.OrthographicCamera(-10, 10, 3.75, -3.75, 0.1, 55);
  const center = new THREE.Vector3(0.2, 1.65, 3.8);
  const ray = new THREE.Vector3(sunDir.x, 0.185, sunDir.z).normalize();
  eye.position.copy(center).addScaledVector(ray, 28);
  eye.lookAt(center);
  eye.updateMatrixWorld();
  const uniforms = group.getObjectByName('earth').material.uniforms;
  uniforms.uLightVP.value = new THREE.Matrix4().multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
  uniforms.uBeam.value = ray;
  uniforms.uDepth.value = depth;

  // Reuse the exact wind and shedding code in the depth pass. The compiler
  // drops all the colour work since the fragment shader reads no varyings.
  const casters = new Map();
  for (const part of group.children) {
    if (part.isPoints || part.name === 'coarse' || part.name === 'shade') continue;
    // (a part drawn with several materials casts as one: they share their vertex shader)
    const mat = Array.isArray(part.material) ? part.material[0] : part.material;
    if (!casters.has(mat)) {
      casters.set(mat, new THREE.ShaderMaterial({
        uniforms, vertexShader: mat.vertexShader, defines: { ...mat.defines, SUN_DEPTH: 1 },
        fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
        colorWrite: false, side: THREE.DoubleSide,
      }));
    }
    const mesh = new THREE.Mesh(part.geometry, casters.get(mat));
    mesh.frustumCulled = part.frustumCulled;
    scene.add(mesh);
  }
  for (const part of wood.children) rootLight(part.material, uniforms);
  // The costume also receives this light. Keep the procedural alternative
  // on its original shading path when there is no sculpt.
  const dressed = girl.material.defines.FILM_DRESS;
  if (dressed) {
    girl.material.defines.CLOTH_SHADOW = 1;
    for (const key of ['uLightVP', 'uBeam', 'uDepth']) girl.material.uniforms[key] = uniforms[key];
  } else {
    // At a grazing angle a thin fold can cover less than one pixel.
    // Soften the cloth rim near the ground, leaving the hairline alone.
    girl.material.uniforms.uSeat = { value: girl.position };
    girl.material.fragmentShader = 'uniform vec3 uSeat;\n#ifdef HAIR_CONTACT\nuniform vec3 uLocks[20];\n#endif\n' + girl.material.fragmentShader.replace('c += uSunCol * fres', `
      float shirt = smoothstep(0.37,0.61,vRest.y - uSeat.y);
      float cloth = 1.0 - smoothstep(0.93,1.14,vRest.y - uSeat.y);
      float side = smoothstep(-0.41,0.21,dot(n,uSunDir));
      float sheen = pow(1.0 - clamp(dot(n,v),0.0,1.0),1.8);
      c += vec3(0.09,0.015,0.014) * (1.0-shirt) * (0.18+0.82*wrap) * (0.62+0.38*n.y);
      vec3 local = vRest - uSeat;
      float across = dot(local.xz,vec2(.848,.53));
      // Creases gather above the waist, softening toward the shoulder.
      float waist = shirt*(1.-smoothstep(.69,.99,local.y));
      float fold = vnoise(vec2(23.*across+5.*local.y,6.*local.y+3.*across));
      c *= 1. + waist*(.51*(fold-.5)+.19*n.y);
      c += vec3(1.14,.323,.078) * side * sheen * mix(.075,1.05,shirt) * cloth;
      c += vec3(.28,.076,.026)*shirt*cloth*smoothstep(.24,.91,n.y)*(.16+.84*side);
      // Fold highlights narrower than a pixel must lose energy, even
      // where the normal map turns the tangent away from the camera.
      float skirt = 1.-shirt;
      float grazing = clamp(fwidth(dot(n,v)),0.,1.);
      float clothFilter = 1./(1.+8.*grazing);
      c *= 1.-skirt*.58*smoothstep(.23,1.6,c.r)*(1.-clothFilter);
      fres *= mix(.064*clothFilter,1.,shirt);
      #ifdef HAIR_CONTACT
      if (waist > 0.) {
        float occ = 0.;
        for (int j=0;j<10;j++) {
          vec3 a = uLocks[j*2], ab = uLocks[j*2+1]-a;
          vec3 q = vWPos-a;
          q -= ab*clamp(dot(q,ab)/max(.0001,dot(ab,ab)),0.,1.);
          occ += 1.-smoothstep(.0004,.010,dot(q,q));
        }
        c *= 1.-.23*waist*(1.-exp(-.57*occ));
      }
      #endif
      c += uSunCol * fres`);
  }
  const solid = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  for (const part of [...wood.children, girl, ...others]) {
    // The branches, girl and fox all cast shadows from their current pose.
    const posed = !!part.material.uniforms?.uCrownPose || (part === girl && dressed) || (others.includes(part) && part.material.isShaderMaterial);
    const depthMaterial = posed ? new THREE.ShaderMaterial({
      uniforms: part.material.uniforms, vertexShader: part.material.vertexShader,
      fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
      colorWrite: false, side: THREE.DoubleSide,
    }) : solid;
    // The shadow pass needs the same joint attributes as the colour pass.
    if (posed && part !== girl) depthMaterial.defines = part.material.defines;
    if (part === girl && part.material.defines.ARMS) depthMaterial.defines.ARMS = 1;
    const mesh = new THREE.Mesh(part.geometry, depthMaterial);
    mesh.position.copy(part.position);
    mesh.quaternion.copy(part.quaternion);
    mesh.scale.copy(part.scale);
    scene.add(mesh);
  }
  return (renderer, camera) => {
    uniforms.uEye.value.copy(camera.position);
    const saved = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, eye);
    renderer.setRenderTarget(saved);
  };
}

export const SUN = /* glsl */ `
uniform highp sampler2DShadow uDepth;
uniform mat4 uLightVP;
uniform vec3 uBeam;
float sunlight(vec3 p, vec3 n, float fallback) {
  vec2 dx = 1.0 / vec2(textureSize(uDepth, 0));
  float ndl = dot(n, uBeam);
  // Move the receiver beyond the filter footprint. Offset it
  // farther along the normal at grazing incidence.
  p += (uBeam * 1.63 + n * sign(ndl) * (2.94 - 2.41 * abs(ndl))) * (20.0 * dx.x);
  vec3 q = (uLightVP * vec4(p, 1.0)).xyz * 0.5 + 0.5;
  float edge = smoothstep(0.42, 0.5, max(abs(q.x - 0.5), abs(q.y - 0.5)));
  if (edge >= 1.0) return fallback;
  vec2 a = dx * vec2(0.78, 0.29), b = dx * vec2(-0.29, 0.78);
  float v = 2.0 * texture(uDepth, q);
  v += texture(uDepth, q + vec3(a, 0.0)) + texture(uDepth, q - vec3(a, 0.0));
  v += texture(uDepth, q + vec3(b, 0.0)) + texture(uDepth, q - vec3(b, 0.0));
  vec2 c = dx * vec2(1.43, -0.83), d = dx * vec2(0.83, 1.43);
  v += texture(uDepth, q + vec3(c, 0.0)) + texture(uDepth, q - vec3(c, 0.0));
  v += texture(uDepth, q + vec3(d, 0.0)) + texture(uDepth, q - vec3(d, 0.0));
  return mix(v * 0.1, fallback, edge);
}
`;

// Keep the carved and grown wood under the same sky, and give it its bark (bark.js).
function rootLight(material, uniforms) {
  for (const key of ['uLightVP', 'uBeam', 'uDepth']) material.uniforms[key] = uniforms[key];
  if (!material.defines.USE_MAP) barkVertex(material);
  material.fragmentShader = material.fragmentShader.replace('void main() {', SUN + BARK + '\nvoid main() {')
    .replace('gl_FragColor = vec4(applyHaze', BARK_SHADE + '\n      gl_FragColor = vec4(applyHaze');
}


// Use the resolved scene depth before bloom. Only meadow materials mark
// their pixels in alpha. For a ground-level study the whole lens focuses
// close, including the distant tree visible through gaps in the grass.
export function meadowFocus(camera, query, render, hill) {
  // For the 1080p export, shade four positions per pixel as well as
  // sampling coverage. Keep the original scene at object boundaries.
  const fine = render && !query.has('quick') ? new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, samples: 4,
  }) : null;
  const pass = new ShaderPass({
    defines: { SAMPLES: render ? 32 : 14 },
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: null },
      tFine: { value: null }, uFine: { value: false },
      uLens: { value: new THREE.Vector3() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse, tDepth, tFine;
      uniform bool uFine;
      uniform vec3 uLens;
      varying vec2 vUv;
      float distanceAt(vec2 uv) {
        return 0.1 / (1.0 - texture2D(tDepth, uv).r * 0.99995);
      }
      // One pixel that is not a number, or has no end, would be spread by the bloom
      // over the whole frame (a flash to black). Here it is read as black instead.
      // (Told by its bits: a compiler may take isnan() for needless and drop it.)
      bool sound(float v) { return (floatBitsToUint(v) & 0x7f800000u) != 0x7f800000u; }
      vec4 seen(vec2 uv) {
        vec4 v = texture2D(tDiffuse, uv);
        return sound(v.r + v.g + v.b) ? v : vec4(0.0, 0.0, 0.0, sound(v.a) ? v.a : 1.0);
      }
      void main() {
        vec4 c = seen(vUv);
        vec2 res = vec2(textureSize(tDiffuse, 0));
        vec2 px = vec2(res.y / res.x, 1.0) / 1080.0;
        float d = distanceAt(vUv);
        bool study = uLens.y > 0.5;
        float hill = smoothstep(1.02, 1.84, c.a);
        if (study || hill > 0.0) {
          float coc = abs(1.0 / d - 1.0 / uLens.x);
          float radius = study ? min(9.5, 0.16 + 5.8 * max(coc - 0.09, 0.0))
                               : 0.36;
          vec3 sum = c.rgb;
          float weight = 1.0;
          vec2 off = vec2(1.0, 0.0);
          int taps = radius < 1.25 ? 6 : SAMPLES;
          for (int i = 0; i < SAMPLES; i++) {
            if (i >= taps) break;
            off = mat2(-0.73737, 0.67549, -0.67549, -0.73737) * off;
            vec2 uv = vUv + px * off * (radius * sqrt((float(i) + 0.5) / float(taps)));
            float z = distanceAt(uv);
            float w = study ? 1.0 - smoothstep(0.02, 0.2, (d - z) / d) * (1.0 - smoothstep(uLens.x, uLens.x * 2.2, z))
                            : 1.0 - smoothstep(0.05, 0.21, (d - z) / d);
            sum += w * seen(uv).rgb;
            weight += w;
          }
          c.rgb = mix(c.rgb, sum / weight, study ? 1.0 : hill);
          if (uFine && c.a > 1.98) {
            vec4 detail = texture2D(tFine, vUv);
            if (sound(detail.r + detail.g + detail.b + detail.a)) c.rgb = mix(c.rgb, detail.rgb, 0.82 * smoothstep(1.95,2.0,detail.a));
          }
          // Light scattered from the bright sky just beyond the grass.
          // Only the near side of the depth break receives the halo.
          if (hill > 0.0 && d < 24.0) {
            vec3 glow = vec3(0.0);
            for (int j = 0; j < 12; j++) {
              off = mat2(-0.73737,0.67549,-0.67549,-0.73737) * off;
              vec2 uv = vUv + px * off * (3.0 + 2.9 * float(j));
              float gap = smoothstep(5.0,28.0,distanceAt(uv) - d);
              glow += gap * min(seen(uv).rgb,vec3(1.8,0.87,0.52));
            }
            c.rgb += glow * vec3(0.038,0.027,0.014) * hill;
          }
          // Paired taps cancel on a sloping surface. Short, one-sided
          // differences are where a leaf or a pebble meets its neighbour.
          if (hill > 0.0 && d < 9.0) {
            float occ = 0.0;
            for (int j = 0; j < 8; j++) {
              off = mat2(0.362, 0.932, -0.932, 0.362) * off;
              float r = 0.006 + 0.011 * float(j);
              vec2 du = off * px * clamp(uLens.z * r / d, 1.3, 37.0);
              vec2 dz = (d - vec2(distanceAt(vUv + du), distanceAt(vUv - du))) / r;
              vec2 pair = clamp(dz * 1.57, -1.0, 1.0) * (1.0 - smoothstep(1.1, 3.5, abs(dz)));
              occ += clamp(pair.x + pair.y - 0.14, 0.0, 1.4);
            }
            c.rgb *= 1.0 - 0.071 * hill * occ * (1.0 - smoothstep(5.0, 9.0, d));
          }
        }
        gl_FragColor = vec4(c.rgb, 1.0);
      }
    `,
  });
  const draw = pass.render.bind(pass);
  pass.render = (renderer, output, input, dt, mask) => {
    pass.uniforms.tDepth.value = input.depthTexture;
    const low = query.has('cam') && Number(query.get('cam').split(',')[1]) < 0.75;
    const focus = Number(query.get('focus')) || 0.8;
    const refine = fine && !low && input.width <= 1920 && input.height <= 1080;
    pass.uniforms.uFine.value = !!refine;
    if (refine) {
      fine.setSize(input.width * 2, input.height * 2);
      renderer.setRenderTarget(fine);
      renderer.render(hill, camera);
      pass.uniforms.tFine.value = fine.texture;
    }
    pass.uniforms.uLens.value.set(focus, low ? 1 : 0, 540 * camera.projectionMatrix.elements[5]);
    draw(renderer, output, input, dt, mask);
  };
  const dispose = pass.dispose.bind(pass);
  pass.dispose = () => { fine?.dispose(); dispose(); };
  return pass;
}
