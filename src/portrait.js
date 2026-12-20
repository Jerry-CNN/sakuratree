import * as THREE from 'three';
import { clothLight } from './costume.js';
import { SILK } from './hair.js';
import { mulberry32 } from './noise.js';

// Coordinates on this sculpt, in millimetres at the default 0.95 m seated
// height. Its head is already turned relative to the line of the shoulders.
// The same frame is used for fitting the eyelids, the ink and the fringe.
const yaw = -29 * Math.PI / 180;
const cs = Math.cos(yaw), sn = Math.sin(yaw);

function paintFace() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const c = canvas.getContext('2d');
  c.setTransform(10, 0, 0, -10, 1024, 8800);
  c.fillStyle = '#ffd9c0';
  c.fillRect(-103, 675, 206, 206);
  const ink = (d, colour) => {
    c.fillStyle = colour;
    c.fill(new Path2D(d));
  };
  const oval = (x, y, a, b, colour) => {
    c.fillStyle = colour;
    c.beginPath();
    c.ellipse(x, y, a, b, 0, 0, Math.PI * 2);
    c.fill();
  };
  function wash(x, y, w, h, colour) {
    c.save();
    c.translate(x, y);
    c.scale(w, h);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, colour);
    g.addColorStop(1, colour.slice(0, 7) + '00');
    oval(0, 0, 1, 1, g);
    c.restore();
  }
  const fade = (y0, y1, stops) => {
    const g = c.createLinearGradient(0, y0, 0, y1);
    for (const [t, colour] of stops) g.addColorStop(t, colour);
    return g;
  };

  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    if (side < 0) c.translate(-1.1, 1.1);
    wash(46, 778, 31, 15, '#ff776975');
    wash(48, 782, 19, 6, '#ff99835d');
    wash(44, 802, 30, 18, '#bc534e55');
    wash(44, 788, 21, 6, '#d270625b');

    // Sclera in the shadow of the lid. Leave a little reflected sky along
    // the lower edge. The irises share one, slightly off-centre, gaze.
    const opening = new Path2D('M25 794 Q31 805 43 805 Q54 805 60 798 Q54 786 42 787 Q32 787 25 794Z');
    c.save();
    c.clip(opening);
    c.fillStyle = fade(787, 805, [[0, '#ffefe2'], [.48, '#fff8ef'], [.81, '#d3b9c2'], [1, '#95757f']]);
    c.fillRect(20, 785, 45, 22);
    const x = 42 + side * 2.3;
    oval(x, 798, 11.6, 12.1, '#2a1723');
    oval(x, 798.4, 10.4, 11.3, fade(787, 805, [
      [0, '#e59e59'], [.22, '#c07345'], [.54, '#78413a'], [.82, '#422436'], [1, '#211727'],
    ]));
    ink(`M${x-9} 793 Q${x} 786 ${x+9} 793 Q${x} 783 ${x-9} 793`, '#ffc174ac');
    oval(x, 798.9, 5.7, 7.7, '#281825');
    oval(x, 800, 4.5, 5.8, '#17121f');
    oval(x, 802, 8.5, 2.2, '#90899956');
    oval(x + side * 4.4, 800, 2.35, 1.96, '#fffffc');
    oval(x - side * 5.5, 792, 1.25, 1.1, '#ffedbc');
    oval(x + side * 7.2, 797.6, .66, .63, '#fff4db');
    c.restore();

    // Broken lower line. One tapered upper brush stroke and a few lashes,
    // heavier at the outer corner, with a finer fold above it.
    ink('M27 792 Q35 786 42 787 Q32 785 27 792 M47 787 Q56 789 60 799 L61 799 Q58 789 47 787', '#873d3cc5');
    ink('M24 793 C29 809 49 814 60 802 Q62 800 66 804 Q63 797 58 796 C52 806 34 808 24 793', '#301b26');
    ink('M53 804 Q59 805 62 810 Q61 805 58 803 L59 802 Q63 802 65 807 Q64 802 61 800 L57 799Z', '#331a23');
    ink('M26 803 Q38 816 52 809 Q39 814 26 803 M56 791 L60 792 L57 792Z', '#a75246a0');
    ink('M17 819 C27 826 47 828 60 819 Q48 824 34 822 C26 822 21 818 17 819', '#653233');
    ink('M19 819 Q25 824 35 824 Q26 823 19 819', '#8d443b');
    c.restore();
  }
  wash(2, 765, 15, 8, '#ff857369');
  wash(1, 772, 4, 9, '#fff5db6a');
  ink('M-8 760 Q-5 762 -3 759 Q-5 760 -8 760 M6 759 Q8 762 11 761 Q8 761 6 759', '#ab5341ad');
  wash(-2, 740, 23, 7, '#ef756e9c');
  ink('M-21 741 Q-15 740 -6 742 L-2 741 L2 742 Q9 740 16 741 Q4 737 -2 739 Q-14 738 -21 741', '#cb6058b8');
  ink('M-21 741 Q-13 740 -5 740.4 Q2 740 16 741 Q9 738.9 -4 739 Q-15 739 -21 741', '#812f38');
  ink('M-14 738 Q-3 731 10 738 Q-1 735 -14 738', '#feaaa0');
  oval(-1, 736.8, 3.3, .6, '#ffe2cc');
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

// Use the same vertices and UVs throughout. The old raised, faceted lashes
// and the inset eyes would break the drawn lines in profile. Fit that small
// area to a continuous, rounded lid, blending back into the brow and cheek.
// Keep the measurements used by the hair simulation and the meadow shadow
// caster untouched. Only the visible mesh receives these attributes.
function fitHead(mesh, height) {
  const g = mesh.geometry, k = 950 / height;
  // (where her head has been made smaller, the face is still measured on the sculpt)
  const slim = g.userData.head;
  const p = slim ? new THREE.BufferAttribute(slim.sculpt, 3) : g.attributes.position;
  const data = new Float32Array(4 * g.attributes.position.count);
  const smooth = (lo, hi, t) => THREE.MathUtils.smoothstep(t, lo, hi);
  const gauss = x => Math.exp(-x * x);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) * k;
    if (y < 615) continue;
    const x = (cs * p.getX(i) - sn * p.getZ(i)) * k - 31;
    const z = (sn * p.getX(i) + cs * p.getZ(i)) * k;
    const a = Math.abs(x);
    const orbit = smooth(10, 26, a) * (1 - smooth(59, 70, a)) *
      smooth(776, 788, y) * (1 - smooth(809, 818, y)) * smooth(89, 105, z);
    const lid = 131 - .0057 * a * a + 5.4 * gauss((a - 39) / 15) * gauss((y - 798) / 10);
    const lip = gauss((x + 2) / 12) * smooth(115, 128, z) *
      (1.6 * gauss((y - 742) / 2.3) + 1.3 * gauss((y - 737) / 2.1));
    const j = 4 * i;
    data[j] = x; data[j + 1] = y; data[j + 2] = z;
    data[j + 3] = ((lid - z) * orbit + lip) / k * (slim ? slim.by : 1);
  }
  g.setAttribute('aFace', new THREE.BufferAttribute(data, 4));
}

const portrait = /* glsl */ `
varying vec3 vFace;
varying vec3 vAxis;
uniform sampler2D uPortrait;
uniform vec3 uHead;
uniform float uR;
${SILK}
float bell(vec2 x) { return exp(-dot(x,x)); }
vec3 portrait(vec3 c, vec3 v, vec3 alb) {
  vec3 p = vFace;
  float a = abs(p.x);
  vec3 N = normalize(vN);
  vec3 F = normalize(vAxis);
  vec3 R = normalize(cross(vec3(0,1,0), F));
  vec3 U = cross(F,R);
  float eye = bell(vec2((a-42.)/24.,(p.y-798.)/13.));
  // Cover *all* the painted features, including the original eyebrows on
  // adjacent islands. Outside the face the dark cap follows the sculpt.
  float front = smoothstep(67.,98.,p.z) * (1.-smoothstep(60.,73.,a));
  float browZ = 139. - .0049*a*a + clamp((p.y-820.)*.28,-2.,8.);
  float fringe = smoothstep(809.,815.,p.y) * smoothstep(browZ-1.,browZ+3.,p.z);
  float face = front * (1.-fringe) * (1.-smoothstep(827.,848.,p.y));
  float scalp = smoothstep(760.,818.,p.y) * (1.-smoothstep(.035,.28,alb.r));
  scalp = max(scalp, smoothstep(851.,886.,p.y));
  scalp *= 1.-face;
  float skin = max(face, smoothstep(.31,.59,alb.r)) * (1.-scalp);
  vec3 paint = texture2D(uPortrait, (p.xy-vec2(0.,777.6))/204.8+.5).rgb;
  vec3 pigment = mix(vec3(.96,.615,.478),paint,face);
  vec3 broad = normalize(F + R * (.010*p.x) + U * (.012*(p.y-794.)));
  float socket = smoothstep(.02,.44,eye);
  vec3 normal = normalize(mix(N,broad,face*(.40+.60*socket)));
  float day = dot(normal,uSunDir);
  day = mix(day,dot(broad,uSunDir),.35*face);
  float sky = .5+.5*normal.y;
  float glow = smoothstep(-.48,1.25,day);
  float bounce = smoothstep(-.8,.5,dot(F,uSunDir));
  float cheek = bell(vec2((a-38.)/26.,(p.y-772.)/18.));
  float shade = smoothstep(790.,831.,p.y);
  float under = smoothstep(688.,736.,p.y);
  float rim = pow(1.-clamp(dot(normal,v),0.,1.),2.4);
  float softShadow = .14*bell(vec2((a-36.)/41.,(p.y-812.)/12.)) + .12*shade;
  vec3 light = vec3(.186,.109,.136) + vec3(.155,.146,.205)*sky;
  light += vec3(.22,.076,.044) * (bounce*.46+cheek*.29);
  light += vec3(1.19,.539,.294)*glow + vec3(.51,.27,.17)*max(day,0.);
  light *= (1.-.34*shade-.10*eye-softShadow) * (.73+.27*under);
  light += vec3(1.13,.31,.095)*rim*smoothstep(-.26,.62,day)*(1.-.78*socket);
  vec3 complexion = pigment*light;
  // The ivory of the eye and the small reflection of sky in the pupil.
  float white = smoothstep(.56,.83,paint.b) * face;
  complexion += vec3(.30,.25,.27)*white;
  complexion += vec3(2.12,1.68,1.18)*smoothstep(.90,.98,paint.b)*face;
  c = mix(c,complexion,skin*smoothstep(642.,696.,p.y));
  vec3 r = (vWPos-uHead)/uR;
  vec3 capN = normalize(r);
  vec3 T = normalize(capN*capN.y-vec3(0.,1.,0.));
  float strand = p.x - .18*(p.y-819.) + .002*p.x*(p.y-832.);
  float streak = .87+.12*sin(strand*.53)+.05*sin(strand*2.12);
  vec3 cap = silk(r,T,v,uSunDir,.4*sin(strand*.29),.55,.5,0.,.17,
                  smoothstep(-.36,.24,dot(capN,uSunDir)),0.);
  return mix(c, cap*streak, scalp);
}
`;

// Grow short locks over the carved fringe. Each column is a slightly
// different length, following a bowed section over the forehead. The longer
// locks turn down beside the ears. Their points are rigid in the head frame.
function fringe(girl, hair, height) {
  const rand = mulberry32(2791);
  const points = [], shape = [], indices = [];
  const p = new THREE.Vector3();
  const k = height / 950, rows = 26;
  const slim = girl.geometry.userData.head;
  const locks = [
    // centre at the cut, half width, tip height, sweep from the parting
    [-93, 10, 764, 16], [-83, 9, 773, 11], [-73, 8, 788, 8],
    [-62, 8, 810, 12], [-50, 8, 821, 13], [-36, 9, 816, 10],
    [-24, 7, 813, 15], [-12, 10, 811, 18], [2, 9, 812, 20],
    [15, 8, 818, 17], [24, 5, 824, 12], [46, 7, 817, -6],
    [56, 7, 818, -5], [67, 7, 813, -4], [75, 7, 789, -4],
    [85, 10, 768, -8], [97, 10, 761, -12],
  ];
  for (const [cx, w, end, sweep] of locks) {
    const shade = rand() * 2 - 1;
    const count = Math.ceil(w * 5);
    for (let j = 0; j < count; j++) {
      const off = 2 * ((j + rand()) / count) - 1;
      const long = end < 800;
      const stray = rand() < .09;
      const yEnd = end + off * off * (long ? 15 : 5) + (rand() - .5) * (long ? 12 : 3.2) - (stray ? 6 : 0);
      const lift = 1.6 * rand() + (stray ? 3 : 0) + 2.1 * (1 - off * off);
      const width = (stray ? .38 : .82) * (.78 + .5 * rand());
      const tone = .62 * shade + .38 * Math.cos(off * 2.7) + .23 * (rand() - .5);
      for (let i = 0; i <= rows; i++) {
        const u = i / rows, back = 1 - u;
        const y = yEnd + (928 - yEnd) * back;
        const x = (cx + sweep * Math.sin(back * 1.72) + off * w * (1.08 - .4 * u ** 5)) *
          (1 - .40 * back ** 3);
        const h = (Math.max(808, y) - 853) / 103;
        const z = 36 + 126 * Math.sqrt(Math.max(.03, 1 - (x / 116) ** 2 - h * h)) +
          lift - .50 * Math.max(0, 812 - y) - 6 * back ** 3
          - 12 * THREE.MathUtils.smoothstep(Math.abs(x), 58, 81) * (1 - back);
        const b = points.length / 3;
        const half = width * (1 - u ** 6) * Math.min(1, u * 8);
        for (const side of [-1, 1]) {
          const a = x + side * half, d = z - .015 * x * side * half;
          p.set(cs * (a + 31) + sn * d, y, -sn * (a + 31) + cs * d).multiplyScalar(k);
          if (slim) p.sub(slim.about).multiplyScalar(slim.by).add(slim.about);
          p.applyMatrix4(girl.matrixWorld);
          points.push(p.x, p.y, p.z);
          shape.push(u, side, tone, stray ? .8 : .1);
        }
        if (i) indices.push(b - 2, b - 1, b, b - 1, b + 1, b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute('aSilk', new THREE.Float32BufferAttribute(shape, 4));
  g.setIndex(indices);
  const longHair = hair.mesh.material;
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, alphaToCoverage: true, defines: longHair.defines,
    uniforms: { ...longHair.uniforms, uPoseMatrix: { value: hair.headPose } },
    vertexShader: /* glsl */ `
      attribute vec4 aSilk;
      uniform mat4 uPoseMatrix;
      uniform vec3 uHead, uSunDir;
      uniform float uR;
      varying vec3 vT, vW, vOut;
      varying vec2 vSilk;
      varying vec4 vRnd;
      varying float vU, vLit, vEdge, vFore;
      void main() {
        vec4 world = uPoseMatrix*vec4(position,1.);
        vec3 r = (world.xyz-uHead)/uR;
        vec3 N = normalize(r);
        vT = normalize(N*N.y-vec3(0.,1.,0.));
        vW = world.xyz;
        vOut = r;
        vSilk = vec2(aSilk.z, 1.);
        vRnd = vec4(1.,.68,.5+.4*aSilk.z,aSilk.w);
        vU = aSilk.x*.32;
        vEdge = aSilk.y;
        vLit = smoothstep(-.36,.24,dot(N,uSunDir));
        vFore = 0.;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: longHair.fragmentShader,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  hair.mesh.add(mesh);
}

export function dressPortrait(mesh, hair, height) {
  mesh.updateMatrixWorld(true);
  if (hair) fringe(mesh, hair, height);
  fitHead(mesh, height);
  const m = mesh.material;
  m.uniforms.uSeat = { value: mesh.position };
  m.uniforms.uHead = hair?.mesh.material.uniforms.uHead ?? { value: new THREE.Vector3(.009,.818,.05).applyMatrix4(mesh.matrixWorld) };
  m.uniforms.uR = hair?.mesh.material.uniforms.uR ?? { value: .197 };
  m.uniforms.uPortrait = { value: paintFace() };
  m.uniforms.uFaceAxis = { value: new THREE.Vector3(sn, 0, cs) };
  // Rotate the forward axis by exactly the same pose as the mesh itself.
  // With ?cast=still the entire head stays in its original frame.
  m.uniforms.uFaceTurn = hair?.mesh.material.uniforms.uTurn ?? { value: new THREE.Matrix3() };
  m.vertexShader = `attribute vec4 aFace;
uniform vec3 uFaceAxis;
uniform mat3 uFaceTurn;
varying vec3 vFace;
varying vec3 vAxis;
` + m.vertexShader.replace('vec4 wp = modelMatrix * vec4(position, 1.0);', `
  vFace = aFace.xyz;
  vec4 wp = modelMatrix * vec4(position + uFaceAxis * aFace.w, 1.0);
  vAxis = uFaceTurn * (mat3(modelMatrix) * uFaceAxis);`);
  m.fragmentShader = 'uniform vec3 uSeat;\n' + m.fragmentShader
    .replace('void main() {', portrait + clothLight + '\nvoid main() {')
    .replace('gl_FragColor = vec4(applyHaze', `
  vec3 dressed = cloth(v);
  if (vColor.r > .5) {
    c = mix(dressed, portrait(c,v,alb), smoothstep(681.,705.,vFace.y));
  } else c = dressed;
  gl_FragColor = vec4(applyHaze`);
}
