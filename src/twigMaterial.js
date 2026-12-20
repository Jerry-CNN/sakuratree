import * as THREE from 'three';
import { GUST, HAZE, WIND } from './materials.js';

// The centre line lives in the tree, in metres. Only the soft footprint
// around it is built in pixels, after the wind has moved both endpoints.
export function createTwigMaterial(sunDir, time, scale, motion = null) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { ...motion?.uniforms, uSunDir: { value: sunDir }, uTime: time, uGust: GUST, uScale: scale },
    vertexShader: /* glsl */ `
      attribute vec3 aOther;
      attribute float aSway, aEndSway, aRadius, aLight;
      uniform float uTime, uScale;
      uniform vec3 uSunDir;
      varying vec3 vBark;
      varying vec4 vLine;
      varying float vOpacity;
      ${motion ? motion.shader + 'attribute float aEndJoint;' : WIND}
      ${HAZE}
      void main() {
        ${motion ? `vec4 bend;
        float load;
        vec3 p = posedWood(position, aJoint, bend, load);
        vec3 q = posedWood(aOther, aEndJoint, bend, load);` :
        `vec3 p = position + windSway(position, aSway, uTime);
        vec3 q = aOther + windSway(aOther, aEndSway, uTime);`}
        vec3 a = (viewMatrix * vec4(p, 1.)).xyz;
        vec3 b = (viewMatrix * vec4(q, 1.)).xyz;
        vec2 d = (b.xy / max(.01, -b.z) - a.xy / max(.01, -a.z)) * uScale;
        float len = max(.0001, length(d));
        vec2 axis = d / len;
        float r = abs(aRadius) * uScale / max(.01, -a.z);
        float pad = r + 1.42;
        // The fine flowering stems catch more light than the dark wood.
        // Keep a soft silhouette even when a spray is close to the lens.
        vOpacity = mix(.32, .96, smoothstep(.0025,.0055,abs(aRadius)));
        float side = sign(aRadius);
        a.xy += (vec2(-axis.y, axis.x) * side - axis) * (pad * -a.z / uScale);
        gl_Position = projectionMatrix * vec4(a, 1.);
        // The two ends face each other. Reverse the local axes at the far
        // end. Cancel perspective interpolation for the pixel distances.
        bool start = (gl_VertexID & 2) == 0;
        vec2 ends = vec2(-pad, len + pad);
        vLine = vec4(start ? ends : ends.yx, start ? side*pad : -side*pad, r) * gl_Position.w;

        vec3 tangent = (q - p) / max(.00001, length(q - p));
        vec3 view = normalize(cameraPosition - p);
        vec3 n = normalize(view - dot(view, tangent)*tangent + vec3(.0001));
        float sun = max(0., dot(n,uSunDir));
        vec3 albedo = vec3(.076,.032,.044);
        vec3 sky = mix(vec3(.06,.012,.025), vec3(.055,.08,.16), .5+.5*n.y);
        vec3 c = albedo * (sky + vec3(2.5,.78,.3)*sun*aLight);
        c += vec3(.024,.018,.031)*(.62+.38*n.y) + vec3(.09,.027,.01)*aLight;
        vBark = applyHaze(c, p, cameraPosition, uSunDir);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vBark;
      varying vec4 vLine;
      varying float vOpacity;
      void main() {
        vec4 line = vLine * gl_FragCoord.w;
        float r = line.w;
        float d = length(vec2(min(0., min(line.x,line.y)), line.z));
        // Convolve both edges with the same footprint: even when the
        // diameter drops below one pixel the coverage falls continuously.
        float coverage = smoothstep(-1.4,1.4,d+r) - smoothstep(-1.4,1.4,d-r);
        float alpha = coverage * mix(.64, vOpacity, smoothstep(.08,.51,r));
        gl_FragColor = vec4(vBark, alpha);
      }`,
  });
}
