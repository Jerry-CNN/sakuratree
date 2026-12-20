import * as THREE from 'three';
import { NOISE, fbm2, noise2 } from './noise.js';
import { FILM, frontArrival, windTravel } from './film.js';

// All taps are displacements from the same wind integral. The leading
// edge reaches the cliff first. The rest streams past for another two
// seconds as the gust dies away. No history or dependence on frame rate.
// x: banks, y: fine folds, z: lift (metres), w: high stream, mist: cliff.
// Split the first tap on the plateau between the breath and the gust.
// Only the breath reaches the mist earlier, with a stronger response.
const breathEnd = frontArrival(0) - 1;
const breathDistance = windTravel(breathEnd, [])[0];
const breath = [], front = [], fast = [], slow = [], wake = [], tail = [];
export function cloudFlow(time, flow) {
  const T = time - FILM.t0;
  windTravel(Math.min(T + 0.17, breathEnd), breath);
  windTravel(T - 0.13, front);
  windTravel(T - 0.52, fast);
  windTravel(T - 1.04, slow);
  windTravel(T - 1.85, wake);
  windTravel(T - 2.68, tail);
  const calm = T - 16.5;
  flow.set(calm + 0.07 * fast[0] + 0.135 * slow[0],
           calm + 0.235 * fast[0], fast[1],
           calm + 0.076 * fast[0] + 0.055 * slow[0] + 0.085 * wake[0] + 0.062 * tail[0]);
  const gust = Math.max(0, front[0] - breathDistance);
  return calm + 0.50 * breath[0] + 0.24 * gust + 0.073 * slow[0] + 0.085 * wake[0] + 0.061 * tail[0]
    - 0.21 * front[3] - 0.075 * fast[3];
}

// Film only. Work in a frame looking into the sun, z away from the eye.
// One unit in the bake spans 5.8 m nearby, 10 m in the far ranks. The tower has its own frame, seen broadside.
// Bake the big shapes first, then the light reaching each point in them.
// Leave the smaller curls to the ray marcher so they can move through the banks.
const common = /* glsl */ `
precision highp sampler3D;
const vec3 seaSize = vec3(960., 232., 960.);
const vec3 seaOrigin = vec3(-480., -136., -64.);
const vec3 towerSize = vec3(560., 340., 200.);
const vec3 seaLight = vec3(0., .145, .989);
const vec3 towerLight = vec3(-.65, -.24, .72);
uniform sampler3D uCurl;
`;

const curls = /* glsl */ `
${NOISE}
// Rounded, overlapping cells with varying radii. The second octave breaks up
// the saddles between adjacent domes. Two independent fields bend the edges.
float bubbles(vec3 p, float period) {
  vec3 f = fract(p), cell = floor(p);
  float d = -1.;
  for (int k = -1; k <= 1; k++)
    for (int j = -1; j <= 1; j++)
      for (int i = -1; i <= 1; i++) {
        vec3 g = vec3(float(i),float(j),float(k));
        vec3 id = mod(cell+g, period);
        vec3 r = f - g - (.08 + .84 * hash33(id+7.3));
        float v = .93 + .26 * (hash13(id + 39.) - .5) - length(r);
        float h = max(.14-abs(v-d), 0.);
        d = max(d,v) + h*h / .56;
      }
  return d;
}
float wave(vec3 p, float n, float seed) {
  vec3 i = floor(p);
  vec3 f = smoothstep(0.,1.,fract(p));
  vec2 c = vec2(0.,1.);
  return mix(mix(mix(hash13(mod(i+c.xxx,n)+seed),hash13(mod(i+c.yxx,n)+seed),f.x),
                 mix(hash13(mod(i+c.xyx,n)+seed),hash13(mod(i+c.yyx,n)+seed),f.x),f.y),
             mix(mix(hash13(mod(i+c.xxy,n)+seed),hash13(mod(i+c.yxy,n)+seed),f.x),
                 mix(hash13(mod(i+c.xyy,n)+seed),hash13(mod(i+c.yyy,n)+seed),f.x),f.y),f.z);
}
vec4 bake(vec3 uv) {
  float a = wave(uv*6.,6.,26.);
  float b = wave(uv*11.,11.,11.);
  float c = wave(uv*24.,24.,73.);
  vec3 p = uv + .023 * (vec3(a,b,c*.42+a*.58)-.5);
  return vec4(bubbles(p*7.,7.), bubbles(p*17.+3.5,17.), .64*a+.36*b, .7*b+.3*c);
}`;

const shapes = /* glsl */ `
float lobe(vec3 p, vec3 centre, vec3 radii) {
  return (1. - length((p-centre)/radii)) * min(radii.x,min(radii.y,radii.z));
}
float joinCloud(float a, float b) {
  float h = max(6.-abs(a-b),0.);
  return max(a,b) + h*h/24.;
}

float sea(vec3 uv) {
  vec3 p = uv*seaSize+seaOrigin;
  vec4 bank = texture(uCurl, uv * vec3(1.,.305,2.) + .173) - .5;
  vec3 q = uv + vec3(bank.ba * .052, bank.r * .034);
  vec4 rolls = texture(uCurl, q*vec3(1.,.797,3.)+.325) - .5;
  float h = -72. + 57.*bank.b + 24.*bank.r + 47.*rolls.r + 19.*rolls.g;
  float path = exp(-p.x*p.x/6900.)*smoothstep(170.,355.,p.z);
  float v = mix(h, -76.+(h+72.)*.46, path)-p.y;
#ifndef DISTANT
  // A long, broken escarpment sweeps away to the right. The high
  // shoulder sits behind the tree in the wide shot. A second, much
  // lower bank crosses in front of it, separated by a trough of mist.
  v = joinCloud(v,lobe(p,vec3(-261.,-49.,337.),vec3(187.,61.,69.)));
  v = joinCloud(v,lobe(p,vec3(-332.,-16.,309.),vec3( 97.,35.,62.)));
  v = joinCloud(v,lobe(p,vec3(-268., -4.,341.),vec3( 84.,38.,55.)));
  v = joinCloud(v,lobe(p,vec3(-228., 18.,357.),vec3( 31.,24.,34.)));
  v = joinCloud(v,lobe(p,vec3(-215.,  6.,342.),vec3( 36.,25.,29.)));
  v = joinCloud(v,lobe(p,vec3(-199.,-11.,323.),vec3( 47.,26.,32.)));
  v = joinCloud(v,lobe(p,vec3(-154.,-19.,366.),vec3( 49.,28.,43.)));
  v = joinCloud(v,lobe(p,vec3(-147., -1.,382.),vec3( 20.,18.,22.)));
  v = joinCloud(v,lobe(p,vec3(-121.,-13.,389.),vec3( 32.,20.,27.)));
  v = joinCloud(v,lobe(p,vec3(-102.,-36.,412.),vec3( 60.,31.,41.)));
  v = joinCloud(v,lobe(p,vec3( -89.,-27.,421.),vec3( 29.,21.,32.)));
  v = joinCloud(v,lobe(p,vec3( -69.,-39.,438.),vec3( 29.,18.,23.)));
  v = joinCloud(v,lobe(p,vec3(-193.,-28.,211.),vec3( 86.,31.,50.)));
  v = joinCloud(v,lobe(p,vec3(-150.,-18.,209.),vec3( 36.,26.,34.)));
  v = joinCloud(v,lobe(p,vec3(-121.,-29.,211.),vec3( 32.,24.,26.)));
  v = joinCloud(v,lobe(p,vec3(-106.,-39.,231.),vec3( 54.,25.,28.)));
  v = joinCloud(v,lobe(p,vec3( -76.,-44.,280.),vec3( 33.,15.,24.)));
  v = joinCloud(v,lobe(p,vec3(-84.,-45.,131.),vec3( 46.,27.,39.)));
  v = joinCloud(v,lobe(p,vec3( -68.,-53.,129.),vec3( 41.,18.,27.)));
  v = joinCloud(v,lobe(p,vec3(-110.,-58.,385.),vec3( 92.,32.,60.)));
  v = joinCloud(v,lobe(p,vec3( -67.,-50.,345.),vec3( 41.,18.,37.)));
  v = joinCloud(v,lobe(p,vec3( -48.,-57.,354.),vec3( 33.,14.,26.)));
  v = joinCloud(v,lobe(p,vec3(-188.,-54.,287.),vec3(103.,38.,60.)));
  // The other bank approaches the eye on a diagonal, falling away
  // below the horizon before it reaches the sun.
  v = joinCloud(v,lobe(p,vec3(294.,-52.,345.),vec3(132.,59.,57.)));
  v = joinCloud(v,lobe(p,vec3(303., -9.,316.),vec3( 60.,47.,58.)));
  v = joinCloud(v,lobe(p,vec3(248.,-14.,312.),vec3( 49.,36.,45.)));
  v = joinCloud(v,lobe(p,vec3(202.,-37.,324.),vec3( 65.,37.,55.)));
  v = joinCloud(v,lobe(p,vec3(150.,-50.,343.),vec3( 62.,27.,38.)));
  v = joinCloud(v,lobe(p,vec3(145.,-43.,245.),vec3( 51.,29.,45.)));
  v = joinCloud(v,lobe(p,vec3(111.,-45.,226.),vec3( 45.,27.,38.)));
  v = joinCloud(v,lobe(p,vec3( 87.,-37.,203.),vec3( 28.,22.,31.)));
  v = joinCloud(v,lobe(p,vec3( 74.,-54.,167.),vec3( 47.,28.,35.)));
  // Rolls below the spur. Leave the notch down the middle open to the sun.
  v = joinCloud(v,lobe(p,vec3(-53.,-37., 91.),vec3(31.,19.,24.)));
  v = joinCloud(v,lobe(p,vec3(-27.,-42.,105.),vec3(23.,15.,27.)));
  v = joinCloud(v,lobe(p,vec3( 48.,-32., 86.),vec3(27.,19.,27.)));
  v = joinCloud(v,lobe(p,vec3( 25.,-39., 83.),vec3(19.,14.,17.)));
  v = joinCloud(v,lobe(p,vec3( -8.,-39., 64.),vec3(32.,17.,18.)));
  v = joinCloud(v,lobe(p,vec3( 47.,-67.,179.),vec3( 39.,17.,19.)));
  v = joinCloud(v,lobe(p,vec3( 19.,-71.,157.),vec3( 37.,14.,24.)));
#endif
  return v;
}

float tower(vec3 p) {
  float v = lobe(p,vec3( 34.,-55.,22.),vec3(142.,46.,47.));
  v = joinCloud(v,lobe(p,vec3(103.,-40., 18.),vec3(88.,52.,41.)));
  v = joinCloud(v,lobe(p,vec3(172.,-47., 17.),vec3(68.,31.,32.)));
  v = joinCloud(v,lobe(p,vec3( 63., 15., 35.),vec3(79.,55.,39.)));
  v = joinCloud(v,lobe(p,vec3( 39., 62., 21.),vec3(66.,44.,32.)));
  v = joinCloud(v,lobe(p,vec3( 20., 78., 17.),vec3(37.,35.,37.)));
  v = joinCloud(v,lobe(p,vec3(  4., 32., 10.),vec3(41.,45.,35.)));
  v = joinCloud(v,lobe(p,vec3(-18., 15.,-12.),vec3(36.,31.,31.)));
  v = joinCloud(v,lobe(p,vec3(-42., 32.,  3.),vec3(31.,26.,27.)));
  v = joinCloud(v,lobe(p,vec3(-50., 41., 13.),vec3(19.,17.,21.)));
  v = joinCloud(v,lobe(p,vec3(-29.,-24.,-12.),vec3(50.,32.,43.)));
  v = joinCloud(v,lobe(p,vec3(-68.,-18.,  3.),vec3(31.,31.,31.)));
  v = joinCloud(v,lobe(p,vec3(-81.,-42.,-26.),vec3(35.,25.,22.)));
  v = joinCloud(v,lobe(p,vec3(-115.,-55.,-7.),vec3(30.,17.,18.)));
  v = joinCloud(v,lobe(p,vec3(-124.,-95.,9.),vec3(62.,39.,36.)));
  v = joinCloud(v,lobe(p,vec3(-36.,-98.,0.),vec3(103.,47.,40.)));
  v = joinCloud(v,lobe(p,vec3(70.,-105.,2.),vec3(129.,46.,51.)));
  v = joinCloud(v,lobe(p,vec3( 38.,-31.,-24.),vec3(43.,41.,39.)));
  v = joinCloud(v,lobe(p,vec3( 78.,-66.,-30.),vec3(73.,25.,39.)));
  return v;
}

vec4 bake(vec3 uv) {
#ifdef TOWER
  vec3 p = (uv-.5)*towerSize;
  vec4 a = texture(uCurl,p/364.+.53)-.5;
  p += vec3(a.ba,a.g)*24.;
  float v = tower(p) + 23.*a.r + 11.*a.g;
  vec4 b = texture(uCurl,p/145.+.261)-.5;
#else
  float v = sea(uv);
  vec4 b = texture(uCurl,uv*vec3(7.,1.71,7.)+.261)-.5;
#endif
  v += 13.*b.r + 6.3*b.g + 3.3*b.a;
  return vec4(.5 + v/64., 0., 0., 1.);
}`;

const lighting = /* glsl */ `
uniform sampler3D uShape;
float depthAt(vec3 p) {
  return smoothstep(.44,.59,texture(uShape,p).r);
}
vec4 bake(vec3 uv) {
#ifdef TOWER
  vec3 size = towerSize, sun = towerLight;
#else
  vec3 size = seaSize, sun = seaLight;
#endif
  float v = texture(uShape,uv).r;
  // Follow the light through and past the next bank. Keep both the local
  // thickness and the long shadow: the latter is filled in by scattered light.
  float tau = 0., beyond = 0.;
  for (int i=0; i<16; i++) {
    float t = float(i)+.5;
    float dist = 2.4*t + .61*t*t;
    float weight = 2.4 + 1.22*t;
    float occlusion = depthAt(uv+sun*dist/size);
    tau += occlusion * weight * exp(-dist*.051);
    beyond += occlusion * weight * smoothstep(10.,40.,dist);
  }
  float sky = 0.;
  for (int i=0; i<6; i++) {
    float t = float(i)+.5;
    float a = 2.4*t;
    sky += depthAt(uv+vec3(cos(a),1.5,sin(a))*(3.+t*4.)/size);
  }
  return vec4(v,exp(-tau*.149),exp(-beyond*.040),1.-sky/6.);
}`;

// A slice at a time on the GPU. Only the four finished RGBA8 textures
// survive start-up. No history buffers, even when seeking mid-shot.
// The two ridges are static height fields in the sun-facing coordinate
// frame. Pack each height into two channels so bilinear filtering works
// even on devices without floating point linear filtering.
function mountainRelief() {
  const width = 768, height = 384;
  const data = new Uint8Array(width*height*4);
  const bell = x => Math.exp(-x*x);
  for (let side = 0; side < 2; side++) {
    const k = 37*side;
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const x = (i+.5)/width-.13, z = .76*(j+.5)/height-.53;
      const rough = fbm2(22*x+k,14*z,5)-.5;
      const grain = fbm2(64*x,41*z+k,4)-.5;
      const axis = x + (side ? -.23 : .34)*z + .032*rough;
      const crest = side
        ? -.333+.24*axis+.086*bell((axis-.257)/.112)+.067*bell((axis-.37)/.067)
        : -.364+.305*axis+.122*bell((axis-.311)/.126)-.046*bell((axis-.52)/.094);
      const back = z+.11*(noise2(9*axis,k+.65)-.5)+.058*rough;
      const face = Math.abs(back);
      // Separate the foreground buttresses in depth. A continuous
      // vertical wall here would catch the sun all the way to its foot.
      const u = (axis-.28)/(1.+face*1.61) + .049*rough;
      const ribs = Math.abs(2*fbm2(21*u+k,13*z+.28,4)-1);
      const slope = Math.min(-.129,crest) - (.73+.19*ribs)*face;
      const root = -.275 + .062*bell((x-.159+.28*z)/.064) + .036*bell((x-.27-.16*z)/.062)
        - .77*Math.abs(z+.209+.34*(x-.18)+.073*rough);
      const y = Math.max(slope,root) + .056*rough+.028*grain-.021*ribs+.006;
      const packed = Math.round(65535*Math.max(0,Math.min(1,1+y)));
      const o = (j*width+i)*4+side*2;
      data[o] = packed >> 8;
      data[o+1] = packed & 255;
    }
  }
  const map = new THREE.DataTexture(data,width,height);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// The same two ridges at the detail a near shot asks of them. The broad shape above
// stays as it is; a second pass on the GPU cuts the gullies that run down its faces
// and splay as they descend, steps the rock where its beds crop out, and roughens
// what is left. A third works out, for every point of it, whether the light that
// models the massif reaches it and how much of the sky it sees.
const reliefShape = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uBase;
${NOISE}
vec4 cubic(float v) {
  vec4 n = vec4(1.,2.,3.,4.)-v, c = n*n*n;
  float x = c.x, y = c.y-4.*c.x, z = c.z-4.*c.y+6.*c.x;
  return vec4(x,y,z,6.-x-y-z)/6.;
}
// (a smooth read of the coarse map: a straight one would leave its grid in the light)
vec4 broad(vec2 uv) {
  vec2 size = vec2(768.,384.), st = uv*size-.5, f = fract(st);
  st -= f;
  vec4 xc = cubic(f.x), yc = cubic(f.y);
  vec4 c = st.xxyy+vec2(-.5,1.5).xyxy;
  vec4 w = vec4(xc.xz+xc.yw,yc.xz+yc.yw);
  vec4 o = (c+vec4(xc.yw,yc.yw)/w)/size.xxyy;
  float sx = w.x/(w.x+w.y), sy = w.z/(w.z+w.w);
  return mix(mix(textureLod(uBase,o.yw,0.),textureLod(uBase,o.xw,0.),sx),mix(textureLod(uBase,o.yz,0.),textureLod(uBase,o.xz,0.),sx),sy);
}
// Ridges within ridges: each octave is sharpest where the one before stood highest,
// so an arete carries its own teeth and the hollows between stay plain.
float aretes(vec2 p) {
  float sum = 0., amp = .5, weight = 1.;
  for (int i=0;i<4;i++) {
    float n = (1.-abs(2.*vnoise(p)-1.))*weight;
    sum += n*amp;
    weight = clamp(1.5*n,0.,1.);
    p = mat2(1.62,1.21,-1.21,1.62)*p+vec2(19.7,7.3);
    amp *= .52;
  }
  return sum;
}
float cut(float y, float x, float z, float side) {
  float k = 37.*side, face = abs(z);
  float axis = x + (side > .5 ? -.23 : .34)*z;
  float sway = vnoise(vec2(14.*x+k,9.*z))-.5;
  // (a frame that splays down the face, as the buttresses do: what is cut into it
  // runs with the fall of the ground without being ruled down it)
  float u = (axis-.28)/(1.+face*1.61) + .03*sway;
  vec2 q = vec2(37.*u+k,23.*z) + 1.3*vec2(vnoise(vec2(9.*x,11.*z+k)),vnoise(vec2(11.*x+k,8.*z)));
  // the far ridge is three times as far off: less of this reaches the eye, and less is cut
  float much = side > .5 ? .55 : 1.;
  // (its faces are the steeper, and a pattern laid out in plan stretches down a steep
  // face into flutes: there the count runs with the height as well, and coarser)
  if (side > .5) q = vec2(26.*u+k,11.*z+15.*y) + 1.1*vec2(vnoise(vec2(9.*x,11.*z+k)),vnoise(vec2(11.*x+k,8.*z)));
  y += .021*much*(aretes(q)-.55)*(.13+.87*smoothstep(.01,.1,face))*(1.-.75*smoothstep(.2,.36,face));
  // the beds crop out as steps down the faces: bands of cliff in places, scree
  // between, and none of it on the crest, which stays an edge
  float dip = side > .5 ? -.16 : .21;
  float cliff = smoothstep(.3,.62,vnoise(vec2(5.*x+k,4.*z+2.)))*smoothstep(.015,.07,face);
  float patchy = .25+.75*smoothstep(.35,.6,vnoise(vec2(23.*x+k,17.*z)));
  // (no two beds the same thickness: the count of them runs unevenly up the face)
  float t = y+dip*x;
  float a = t*58. + 1.2*vnoise(vec2(7.*x+k,5.*z)) + 1.7*vnoise(vec2(t*11.+k,3.));
  y += .26*much*cliff*(smoothstep(.3,.7,fract(a))-fract(a))/58.;
  t = y+dip*x;
  a = t*163. + .9*vnoise(vec2(19.*x,13.*z+k)) + 2.4*vnoise(vec2(t*31.+k,7.));
  y += .3*much*(.3+.7*cliff)*patchy*(smoothstep(.25,.75,fract(a))-fract(a))/163.;
  y += much*(.0013*(vnoise(vec2(263.*x+k,251.*z))-.5) + .0007*(vnoise(vec2(541.*x,523.*z+k))-.5));
  return y;
}
vec2 pack(float y) {
  float v = clamp(1.+y,0.,1.)*65535., hi = floor(v/256.);
  return vec2(hi,v-hi*256.)/255.;
}
void main() {
  vec4 b = broad(vUv);
  float x = vUv.x-.13, z = .76*vUv.y-.53;
  gl_FragColor = vec4(pack(cut(dot(b.rg,vec2(256.,1.)/257.)-1.,x,z,0.)),
                      pack(cut(dot(b.ba,vec2(256.,1.)/257.)-1.,x,z,1.)));
}`;
const reliefLight = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uRelief;
float high(vec2 uv, float side) {
  vec4 h = textureLod(uRelief,uv,0.);
  return dot(side > .5 ? h.ba : h.rg,vec2(256.,1.)/257.)-1.;
}
vec2 lightAt(float side) {
  float y = high(vUv,side);
  // the light that models the massif, from high on the left: does it clear the ground on its way?
  vec2 toward = normalize(vec2(-.56,.38))*vec2(1.,1./.76);
  float reach = 1.;
  for (int i=1;i<=28;i++) {
    float d = .0009*float(i)*(1.+.08*float(i));
    float over = high(vUv+toward*d,side)-(y+1.093*d);
    reach = min(reach,smoothstep(0.,1.,.5-over/(.25*d+.0006)));
  }
  // and how much of the sky: the horizon six ways round
  float open = 0.;
  for (int k=0;k<6;k++) {
    float a = 1.0472*(float(k)+.37);
    vec2 way = vec2(cos(a),sin(a))*vec2(1.,1./.76);
    float rim = 0.;
    for (int i=1;i<=6;i++) {
      float d = .0008+.0011*float(i*i);
      rim = max(rim,(high(vUv+way*d,side)-y)/d);
    }
    open += 1.-rim*inversesqrt(1.+rim*rim);
  }
  return vec2(reach,open/6.);
}
void main() { gl_FragColor = vec4(lightAt(0.),lightAt(1.)); }`;
function ridgeRelief(renderer, camera, plane) {
  const base = mountainRelief();
  const pass = (fragmentShader, uniforms) => {
    const target = new THREE.WebGLRenderTarget(2048, 1024, { depthBuffer: false });
    const material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, uniforms, fragmentShader,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    });
    const quad = new THREE.Mesh(plane, material);
    quad.frustumCulled = false;
    renderer.setRenderTarget(target);
    renderer.render(quad, camera);
    material.dispose();
    return target.texture;
  };
  const uRelief = { value: pass(reliefShape, { uBase: { value: base } }) };
  const uReliefLight = { value: pass(reliefLight, { uRelief }) };
  base.dispose();
  return { uRelief, uReliefLight };
}

export function cloudVolumes(renderer) {
  const prev = renderer.getRenderTarget();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const plane = new THREE.PlaneGeometry(2, 2);
  function volume([width, height, depth], shader, uniforms, tower = false, shape = false, distant = false) {
    const repeat = THREE.RepeatWrapping;
    const clamp = THREE.ClampToEdgeWrapping;
    const target = new THREE.WebGL3DRenderTarget(width, height, depth, {
      depthBuffer: false, format: shape ? THREE.RedFormat : THREE.RGBAFormat,
      wrapS: tower ? clamp : repeat, wrapT: shader === curls ? repeat : clamp, magFilter: THREE.LinearFilter,
    });
    target.texture.wrapR = tower ? clamp : repeat;
    const material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      defines: tower ? { TOWER: 1 } : distant ? { DISTANT: 1 } : {},
      uniforms: { slice: { value: 0 }, ...uniforms },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float slice;
        ${common}
        ${shader}
        void main() { gl_FragColor = bake(vec3(vUv,slice)); }`,
    });
    const quad = new THREE.Mesh(plane, material);
    quad.frustumCulled = false;
    for (let z = 0; z < depth; z++) {
      material.uniforms.slice.value = (z + 0.5) / depth;
      renderer.setRenderTarget(target, z);
      renderer.render(quad, camera);
    }
    renderer.setRenderTarget(prev);
    material.dispose();
    return target;
  }
  const uCurl = { value: volume([128, 128, 128], curls, {}).texture };
  function bank(size, tower, distant = false) {
    const field = volume(size, shapes, { uCurl }, tower, true, distant);
    const lit = volume(size, lighting, { uShape: { value: field.texture } }, tower);
    field.dispose();
    return { value: lit.texture };
  }
  const uSea = bank([448, 120, 448], false);
  const uRanks = bank([288, 72, 288], false, true);
  const uTower = bank([288, 176, 104], true);
  const ridges = ridgeRelief(renderer, camera, plane);
  renderer.setRenderTarget(prev);
  plane.dispose();
  return { uCurl, uSea, uTower, uRanks, ...ridges, uMist: { value: 0 }, uFlow: { value: new THREE.Vector4() } };
}

// March a soft boundary, including empty gaps and detached curls. The shadow
// in the volume is for the whole bank. Test the smaller, moving folds again
// along the light so that the thin ones can glow against the dark body.
export const cloudMarch = /* glsl */ `
${common}
uniform vec4 uFlow;
uniform float uMist;
uniform sampler3D uSea, uTower, uRanks;

float filaments(vec3 p, float t, float footprint) {
  // Move small folds in the same coordinates used by all shadow taps.
  p.x -= t * .163;
  vec4 a = textureLod(uCurl, p/53. + vec3(.13,-t*.00054,.79),0.) - .5;
  vec3 q = p + vec3(a.b,a.a,a.g)*1.6;
  vec4 b = textureLod(uCurl,q/16.1 + vec3(.38,-t*.0015,.12),0.)-.5;
  float h = dot(a,vec4(5.14,2.26,.96,1.29));
  h += dot(b,vec4(2.34,1.03,.45,.56)) * (1.-smoothstep(.5,2.5,footprint));
#ifdef CLOUD_FINE
  vec4 c = textureLod(uCurl,(q+b.bag*.56)/5.3 + vec3(.56,-t*.0045,.07),0.)-.5;
  h += dot(c,vec4(.91,.41,.15,.25)) * (1.-smoothstep(.17,.8,footprint));
#endif
  return h;
}

vec3 scatter(sampler3D field3, vec3 uv, vec3 stepSun, vec3 p, vec3 light, float t,
             float px, float h, vec4 bank, float lane, float glow, bool high) {
  vec4 a = textureLod(field3,uv+stepSun*2.6,0.);
  float height = (a.r-.5)*64. + filaments(p+light*2.6,t,px);
  vec3 up = high ? vec3(-2.9,.72,-.55) : vec3(-2.33*clamp(p.x/58.,-1.,1.),1.87,-.05);
  vec3 span = high ? towerSize : seaSize;
  float upper = textureLod(field3,uv+up/span,0.).r;
  float rise = (upper-.5)*64. + filaments(p+up,t,px);
  float facing = smoothstep(-2.6,2.9,h-rise);
  float turn = smoothstep(-1.3,2.8,h-height);
  float surface = 1.-smoothstep(-2.,3.,height);
  float exposure = bank.g * (.22+.78*bank.b);
  // Skylight wraps over the broad billow. Reserve the fine normal for
  // direct sunlight so a shadowed curl doesn't grow a white rim.
  float shoulder = smoothstep(-.042,.048,bank.r-upper);
  float shade = 1.-smoothstep(.10,.59,exposure);
  float skyFace = mix(facing,shoulder,.32*shade);
  float ambient = bank.a * (.48+.52*skyFace);
  // Light wraps around the broad folds but catches a much smaller part of
  // each curl. Keep the change in direction visible inside the shadows too.
  vec3 edgeLight = up*.61 + light*.32;
  float edge = (textureLod(field3,uv+edgeLight/span,0.).r-.5)*64. + filaments(p+edgeLight,t,px);
  float curl = smoothstep(.22,1.73,h-edge);
  float flare = smoothstep(.32,1.,bank.g+.29*turn)*curl*curl*bank.b;
  float lit = mix(.04,1.,surface)*(.15+.85*turn)*exposure*(.08+.92*facing);
  float rim = smoothstep(.64,.98,facing)*smoothstep(.18,.83,bank.g)*(.27+.73*bank.b);
  float fringe = smoothstep(1.25,2.99,h-rise)*smoothstep(.43,.98,bank.g+.19*turn);
  lit *= .31+.48*fringe+.22*curl;
  // Peach light scattered back from the next crest.
  float flash = smoothstep(.58,.97,curl)*smoothstep(.38,.91,bank.a)*smoothstep(.22,.86,bank.g);
  float bounce = (.15+.85*ambient)*(.17+.83*bank.g)*(.41+.59*bank.b);
  vec3 dark = vec3(.018,.027,.073);
  vec3 violet = vec3(.096,.122,.231);
  vec3 col = mix(dark,violet,(.19+.81*ambient)*(.44+.56*skyFace));
  // Warm transmission persists into partial shadow. Reserve yellow for
  // the thin, directly illuminated lip, leaving orange on its underside.
  float wrap = (.23+.77*facing)*bounce;
  col += vec3(.35,.042,.014)*wrap + vec3(.20,.034,.009)*glow*(.08+.92*bounce);
  col += mix(vec3(2.38,.32,.054),vec3(3.04,.57,.091),lane)*lit;
  col += vec3(1.02,.64,.16)*lit*lit*lit*(.38+.62*lane);
  col += vec3(.77,.097,.014)*rim*rim + vec3(1.19,.29,.07)*flare*fringe*mix(1.,.17,smoothstep(.44,1.51,px));
  col += vec3(.83,.141,.026)*flash*flash*(1.-smoothstep(.36,1.03,px));
  // A fold seen nearly edge-on can carry a line of gold inside the cloud.
  // Check the thickness just behind it before putting light on the edge.
  vec3 view = high ? vec3(0.,0.,1.) : normalize(p);
  vec3 graze = view*1.52 + up*.24;
  float behind = (textureLod(field3,uv+graze/span,0.).r-.5)*64. + filaments(p+graze,t,px);
  float roll = smoothstep(-.34,.57,h-behind);
  float seam = smoothstep(.54,1.85,h-edge);
  float litSide = smoothstep(.105,.64,bank.g+.13*turn+.075*facing);
  float sparkle = (.23+.77*bank.a)*litSide*seam*(.34+.66*bank.b);
  vec3 cooler = mix(dark,violet,(.23+.77*ambient)*(.57+.43*skyFace));
  cooler += vec3(.159,.022,.014)*bounce + vec3(.065,.018,.011)*glow;
  vec3 glint = vec3(2.46,.467,.052)*sparkle*roll*(.53+.47*turn);
  float limit = high ? .36 : 1.-smoothstep(.37,.91,px);
  // Soft knee on the brightest grazing facets in the near bank.
  if (!high) glint /= 1.+.31*sparkle*roll*limit;
  col = mix(col,mix(cooler,col,.20+.80*roll)+glint,limit);
  col += vec3(.234,.036,.013)*smoothstep(.07,.68,bank.g)*(.11+.89*bank.b)*(.18+.82*curl)*(.2+.8*facing);
  col *= 1. + shade*limit*(.19*shoulder + .14*bank.a - .205);
  return col;
}

float bell(float x) { return exp(-x*x); }
vec4 paint(vec2 uv) { return textureLod(uNoise,uv,0.); }

// Broad spill over the two shoulders to the left of the sun. The
// transmittance through the banks below resolves the gaps in the light.
float shafts(float az, float dn) {
  float a = atan(az,dn+.45) + .0039*uFlow.x;
  return bell((a-1.09)*5.95) + .68*bell((a-.62)*6.1);
}

// Torn films at two depths. Advect the entire density field through
// the moist layer, so new strands rise from below as the tops dissolve.
// Distances in the plane are normalised by depth, not screen coordinates.
float streamer(vec2 p, float seed, float pull, float sunward) {
  vec4 w = paint(p/vec2(1.18,.56)+seed)-.5;
  p.y += .129*w.r+.053*w.g+.027*w.a;
  vec4 a = paint(p/vec2(.77,.192)+seed+.23)-.5;
  p.y += .046*a.g+.021*a.a;
  vec4 b = paint(p/vec2(.69,.097)+seed)-.5;
  vec4 c = paint((p-vec2(pull,0.))/vec2(.29,.056)+seed+.35)-.5;
  float body = .71*a.r+.56*b.g+.23*b.a+.235*c.r+.163*c.a;
  return smoothstep(.029-.065*sunward,.28+.08*sunward,body)*smoothstep(-.17,.19,w.g+.54*a.b);
}

vec3 brink(vec3 col, vec3 ray, vec3 eye, float lane) {
  if (ray.z < .4 || ray.y > .055 || ray.y < -.6) return col;
  vec2 dir = ray.xy/ray.z;
  vec2 a = (eye.xy + dir*(3.9-eye.z))/3.9;
  vec2 b = (eye.xy + dir*(8.7-eye.z))/8.7;
  a -= vec2(.0161*uMist,.00625*uFlow.z);
  b -= vec2(.0118*uMist,.00435*uFlow.z);
  float sunward = smoothstep(.015,.37,lane);
  float f = streamer(a,.218,.0018*uMist,sunward);
  float g = streamer(b,.718,.0011*uMist,sunward);
  float edge = smoothstep(.4,.72,ray.z)*smoothstep(-.055,.045+.04*lane,-ray.y);
  float nearBand = bell((ray.y+.124)/.098);
  float farBand = bell((ray.y+.059)/.064);
  // Keep the warm edge visible on the shaded wall. Over the bright
  // valley, let the transmitted light of each crest show through.
  float bright = smoothstep(.18,1.32,dot(col,vec3(.36,.53,.11)));
  float veil = edge*(1.-smoothstep(.21,.31,-ray.y))*(1.-.56*sunward)*(1.-.53*bright);
  vec2 depth = veil*vec2(.48*f*nearBand,.38*g*farBand);
  vec3 light = mix(vec3(1.46,.39,.215),vec3(2.08,.685,.324),lane);
  float top = smoothstep(-.19,-.035,ray.y);
  vec3 tint = mix(vec3(.47,.44,.78),vec3(1.08,1.16,1.08),top);
  // Another frayed edge spills up the cliff face, close enough to show
  // the observer's last step. Keep moving vertically as the wind backs.
  vec2 curl = (eye.xy + dir*(2.65-eye.z))/2.65;
  curl -= vec2(.018*uMist,.005*uFlow.z+.005*uFlow.x);
  float spill = streamer(curl*vec2(.81,.67),.487,.0018*uMist,sunward);
  depth.x += .41*spill*edge*bell((ray.y+.322)/.127)*(1.-.72*bright);
  return col*(1.-.72*(depth.x+depth.y)) + light*tint*(depth.x+.83*depth.y);
}

// Cut a section across the shoulder of a lower peak. x runs along
// the crest, z is distance back from its near face. The gullies splay
// apart as they descend, so walking changes the overlap of the flanks.
uniform sampler2D uRelief, uReliefLight;
float spurHeight(vec2 p, bool nearSide) {
  vec4 h = textureLod(uRelief,vec2(p.x+.13,(p.y-.47)/.76),0.);
  return dot(nearSide ? h.rg : h.ba,vec2(256.,1.)/257.)-1.;
}
vec3 spur(vec3 col, vec3 ray, vec3 eye, bool nearSide) {
  float hand = nearSide ? -1. : 1.;
  float depth = nearSide ? 4.65 : 13.4;
  float slope = hand * (nearSide ? .78 : .36);
  float along = ray.z + slope*ray.x;
  if (along < .23 || ray.y > -.081) return col;
  vec3 delta = vec3(hand*ray.x,ray.y,along)/along;
  vec3 start = vec3(hand*eye.x,eye.y,eye.z+slope*eye.x)/depth;
  vec3 at = start + delta*(1.-start.z);
  if (at.x < -.08 || at.x > .84 || at.y > -.095 || at.y < -.65) return col;
  // First intersection of the ray with a solid height field: long steps in the
  // open, shorter as the ground comes up, so that a gully a few pixels wide is
  // not stepped over. Refine in depth, then read the slopes of the same surface.
  float lo = .49, hi = lo;
  float gap = -1.;
  for(int i=0;i<128;i++) {
    vec3 p = at + delta*(hi-1.);
    gap = spurHeight(p.xz,nearSide)-p.y;
    if (gap >= 0. || hi > 1.13) break;
    lo = hi;
    hi += clamp(-.25*gap,.0016,.025);
  }
  if (gap < 0.) return col;
  for(int j=0;j<8;j++) {
    float mid = (lo+hi)*.5;
    vec3 p = at+delta*(mid-1.);
    if (spurHeight(p.xz,nearSide)>p.y) hi = mid;
    else lo = mid;
  }
  vec3 p = at+delta*((lo+hi)*.5-1.);
#ifdef CLOUD_FINE
  vec2 e = vec2(.0006,0.);
#else
  vec2 e = vec2(.001,0.);
#endif
  vec4 round = vec4(spurHeight(p.xz+e,nearSide),spurHeight(p.xz-e,nearSide),
                    spurHeight(p.xz+e.yx,nearSide),spurHeight(p.xz-e.yx,nearSide));
  vec2 grad = (round.xz-round.yw)/(2.*e.x);
  vec3 n = normalize(vec3(-grad.x,1.,-grad.y));
  // an edge of rock stands in the light of the sky, a gully holds the shade
  float arete = (4.*spurHeight(p.xz,nearSide)-dot(round,vec4(1.)))/e.x*smoothstep(.62,.8,p.z);
  // (whether the modelling light reaches this point, and how much sky it sees)
  vec4 baked = textureLod(uReliefLight,vec2(p.x+.13,(p.z-.47)/.76),0.);
  vec2 lit = nearSide ? baked.rg : baked.ba;
  float shoulder = smoothstep(.84,1.02,p.z);
  float key = nearSide ? .258 : .674;
  // Oblique beds intersect the folded face. Break up direct light
  // with the cross-bedding and keep warm facets mostly near the crest.
  vec2 q = vec2(p.x+.22*(p.z-1.)-.38*p.y,p.y+.43*p.x-.19*p.z);
  float block = vnoise(q*vec2(48.,66.) + key);
  float seam = vnoise(q*vec2(82.,201.) + 1.68*block);
  float chip = vnoise(q*vec2(241.,346.) + seam);
  float bed = smoothstep(.32,.68,.53*block+.32*seam+.15*chip);
  float light = dot(n,normalize(vec3(-.56,.74,.38)));
  float sun = smoothstep(.30,.86,light+.18*bed-.1)*lit.x;
  float sky = smoothstep(.2,.75,lit.y);
  vec3 base = nearSide ? vec3(.056,.044,.116) : vec3(.114,.074,.16);
  vec3 rock = base*(.26+.3*n.y+.2*n.x+.26*bed+.13*chip)*(.42+.9*sky)*(1.+clamp(.2*arete,-.3,.4));
  // the bright cloud to the left lights whatever is turned to it, a pale violet
  rock += base*1.2*vec3(1.,.93,1.12)*smoothstep(.15,.95,light)*(.3+.7*lit.x)*(.7+.3*bed);
  rock += vec3(.196,.059,.037)*sun*(.19+.81*shoulder)*(.5+.6*seam);
  rock += vec3(.071,.024,.026)*shoulder*(.26+.64*bed)*(.4+.6*sky);
  vec2 fogUV = p.xy*vec2(.63,1.3)-vec2(.006*uMist,.003*uFlow.z);
  float veil = dot(paint(fogUV+key)-.5,vec4(.095,.045,.021,.009));
  float edge = smoothstep(.47,.78,p.z+veil)*smoothstep(-.031,.118,at.x)*(1.-smoothstep(.40,.70,at.x));
  float air = smoothstep(.17,.43,-at.y+1.28*veil);
  edge *= 1.-smoothstep(.259,.491,-at.y+veil);
  vec3 mist = mix(vec3(.135,.087,.19),col,.54);
  // (each buttress stands a little clearer of the air than the one behind it)
  rock = mix(rock,mist,.3*smoothstep(.82,1.1,p.z));
  rock = mix(rock,mist,air*(.24+.42*smoothstep(-.02,.044,veil)));
  return mix(col,rock,edge*(nearSide ? .90 : .71));
}


vec3 ocean(vec3 sky, vec3 d, float dn, float daz, float warm) {
  float t = uFlow.y;
  vec2 z = normalize(uSunDir.xz), x = vec2(-z.y,z.x);
  vec3 ray = vec3(dot(x,d.xz),d.y,dot(z,d.xz));
  vec3 eye = vec3(dot(x,cameraPosition.xz),cameraPosition.y,dot(z,cameraPosition.xz))*.10;
  float lane = exp(-daz*daz/173.);
  float glow = exp(-daz*daz/81.-dn*dn/24.);
  float beam = shafts(daz,dn)*smoothstep(1.8,6.2,dn);
  float road = bell(daz/6.7);
  float valley = smoothstep(1.4,5.1,dn)*(1.-smoothstep(12.,24.,dn))*warm;
  vec3 lightAir = vec3(.202,.085,.144) + vec3(.57,.168,.042)*road;
  vec3 fog = mix(vec3(.25,.16,.27),vec3(1.17,.232,.195),warm) + vec3(2.16,.92,.13)*glow;
  float below = smoothstep(.25,2.6,dn);
  vec3 sum = vec3(0.);
  float tr = 1.;
  float dist = 28.;
  float end = dn>0. ? min(6200.,(eye.y+125.)/-ray.y) : 510.;
#ifdef CLOUD_FINE
  const int budget = 530;
  const float stride = .30;
#else
  const int budget = 205;
  const float stride = .91;
#endif
  for (int i=0; i<budget; i++) {
    if (dist>end || tr<.003) break;
    // March in the original optical units to preserve the softness
    // and thickness of a fold. Map the eye back into that space, with
    // no change to the horizon. Slow the closest, now larger, rolls.
    float scale = mix(.58,1.,smoothstep(355.,650.,dist));
    vec3 p = eye/scale + ray*dist;
    float drift = (.188+.216*smoothstep(140.,335.,dist)+.272*smoothstep(-56.,24.,p.y))*uFlow.x;
    drift *= mix(.71,1.,smoothstep(75.,350.,dist));
    p.xz -= drift*vec2(1.,.075);
    // Beyond the high clouds only the uninterrupted rolls continue.
    bool farBank = dist>530.;
    if (farBank) {
      if (p.y>-20.) {
        dist = max(dist+2.,(eye.y+20.)/-ray.y);
        continue;
      }
      float stretch = smoothstep(530.,1320.,dist);
      p.x *= 1.-stretch*.59;
      p.y = (p.y+63.)*(1.+stretch*.67)-63.;
    }
    vec3 uv = (p-seaOrigin)/seaSize;
    vec4 bank = farBank ? textureLod(uRanks,uv,0.) : textureLod(uSea,uv,0.);
    float h = (bank.r-.5)*64.;
    float px = dist*.00088;
    float stepSize = stride*(.58+px*1.38);
    float emptyStep = max(stepSize,(-h-4.)*.55);
    // Integrate once per empty interval, not once per fine sample.
    // The light texture gives the shadow of the *next* bank in the air.
    // Front-to-back transmission cuts the shafts off at the first ridge.
    if (dist<515. && valley>0. && h<0.) {
      float mid = dist + .5*emptyStep;
      float layer = smoothstep(65.,219.,mid)*(1.-smoothstep(312.,515.,mid));
      float mass = valley*layer*emptyStep;
      float haze = (.39+.61*bank.b)*(.33+.67*bank.g)*(.00019+.00024*road);
      float spill = .00203*beam*bank.b*bank.g;
      sum += tr*mass*(haze*lightAir + spill*vec3(2.34,.608,.236));
      tr *= 1.-mass*(haze+spill);
    }
    if (h < -5.) {
      dist += emptyStep;
      continue;
    }
    h += filaments(p,t,px);
    float density = smoothstep(-.36-px*.43,1.+px*.86,h);
    if (density>.0001) {
      float opacity = 1.-exp(-density*stepSize*1.24);
      vec3 c = farBank ? scatter(uRanks,uv,seaLight/seaSize,p,seaLight,t,px,h,bank,lane,glow,false)
                       : scatter(uSea,uv,seaLight/seaSize,p,seaLight,t,px,h,bank,lane,glow,false);
      c *= mix(vec3(1.),vec3(.51,.51,.58),smoothstep(395.,1680.,dist));
      float hollow = 1.-smoothstep(-69.,-28.,p.y);
      float toe = smoothstep(270.,434.,dist)*(1.-smoothstep(-54.,4.,p.y));
      c += vec3(.36,.069,.062)*toe*warm*(.12+.88*lane)*(.15+.85*bank.a);
      float mist = 1.-exp(-max(0.,dist-430.)*.000174);
      c = mix(c,fog,mist);
      c += vec3(.018,.022,.046)*hollow;
      float distant = smoothstep(330.,820.,dist);
      c += vec3(.79,.19,.046)*glow*(.27+.73*bank.a)*distant;
      c += vec3(.58,.147,.025)*road*hollow*(.12+.88*bank.a)*smoothstep(200.,590.,dist);
      c += vec3(.082,.016,.012)*hollow*bank.a*warm;
      // The valley walls shield the hollows while the upper faces
      // still catch the sun. Keep a narrow path of gold on the floor.
      float shade = valley*(1.-smoothstep(.19,.85,bank.g*bank.b))*(1.-.63*road);
      c = mix(c, c*vec3(.18,.26,.51)+vec3(.023,.032,.078), shade);
      c = mix(c,sky,(1.-below)*distant);
      sum += tr*opacity*c;
      tr *= 1.-opacity;
    }
    dist += stepSize;
  }
  vec3 col = sum + tr*mix(sky,fog,below);
  col = spur(col,ray,eye,false);
  col = spur(col,ray,eye,true);
  return brink(col,ray,eye,lane);
}
vec3 cumulus(vec3 sky, float az, float el, bool left) {
  float t = uFlow.y;
  vec2 angle = vec2(az-.062*uFlow.x,el-.003*uFlow.z);
  vec2 xy = left ? vec2(-angle.x-49.,angle.y-11.)*vec2(8.5,9.3)
                 : (angle-vec2(73.,4.))*vec2(10.,12.);
  if (!left) xy.x -= min(.20*xy.y,0.);
  if (abs(xy.x)>270. || abs(xy.y)>162.) return sky;
  vec3 sum = vec3(0.);
  float tr = 1.;
  float dist = -96.;
#ifdef CLOUD_FINE
  const float stride = .55;
  const int budget = 230;
#else
  const float stride = 1.4;
  const int budget = 110;
#endif
  for (int i=0; i<budget; i++) {
    if (tr<.003 || dist>96.) break;
    vec3 p = vec3(xy,dist);
    if (left) p.x += 10.*sin(p.y*.026+.3);
    vec3 uv = p/towerSize+.5;
    vec4 bank = textureLod(uTower,uv,0.);
    float h = (bank.r-.5)*64.;
    if (h < -5.) {
      dist += max(stride,(-h-4.)*.57);
      continue;
    }
    h += filaments(p,t,.45);
    float density = smoothstep(-1.36,2.5,h);
    if (density>.0001) {
      float opacity = 1.-exp(-density*stride*(left ? .64 : .32));
      vec3 c = scatter(uTower,uv,towerLight/towerSize,p,towerLight,t,.45,h,bank,.58,.0,true);
      sum += tr*opacity*c;
      tr *= 1.-opacity;
    }
    dist += stride;
  }
  float low = 1.-smoothstep(-3.,14.,el);
  vec3 air = mix(vec3(.111,.082,.158), vec3(.382,.084,.125),low);
  vec3 c = mix(sum,air*(1.-tr),.06+.22*low);
  if (left) {
    // The west face is in the shadow of the tree-side tower. Only
    // the eastern rim catches orange light, including in the wide shot.
    float face = smoothstep(-50.,-31.,angle.x);
    vec3 shadow = sum*vec3(.38,.51,.75) + vec3(.019,.034,.075)*(1.-tr);
    c = mix(shadow,mix(sum,vec3(.124,.075,.126)*(1.-tr),.08*low),face);
  }
  float fade = smoothstep(-6.,-2.,el)*(1.-smoothstep(148.,162.,abs(xy.y)));
  fade *= left ? smoothstep(15.,22.,-az) : smoothstep(42.,47.,az);
  if (left) fade *= 1.-smoothstep(66.,114.,xy.x)*smoothstep(8.,56.,xy.y);
  else fade *= smoothstep(.025,.46,1.-tr);
  return mix(sky,c+sky*tr,fade);
}

// Broken, nearly horizontal lights at the waterline. Mix both sides of
// zero elevation into the same irregular bank before drawing the sea.
vec3 horizonClouds(vec3 sky, float az, float e, float warm, float halo) {
  float x = az-.022*uFlow.x;
  vec4 a = paint(vec2(x*.029,.41))-.5;
  vec4 b = paint(vec2(x*.093,.23))-.5;
  float edge = .059+.47*a.b+.27*b.b+.21*b.a;
  float y = e-edge;
  vec4 r = paint(vec2(x/26.,y/3.15)+.19)-.5;
  vec3 haze = mix(vec3(.32,.112,.23),vec3(1.76,.315,.225),warm);
  haze += vec3(1.94,1.32,.34)*halo;
  haze *= 1.+.18*r.g+.24*r.a;
  haze += vec3(.48,.19,.057)*bell(y/.116)*warm*smoothstep(-.07,.135,b.r);
  float mask = (1.-smoothstep(.0,.45,y))*(1.-smoothstep(.48,2.56,-e));
  return mix(sky,haze,mask*(1.-.86*smoothstep(.29,.5,e)*halo));
}

vec3 lowClouds(vec3 sky, float az, float e, float warm) {
  if (e > 10.) return sky;
  float lane = bell(az/14.);
  vec2 p = vec2(az-.057*uFlow.x,e);
  vec4 w = paint(p/vec2(77.,28.)+.19)-.5;
  p.y -= .45*w.g+.27*w.r+.063*sin(.41*p.x);
  vec4 a = paint(p/vec2(34.,3.4)+.21)-.5;
  vec2 uv = (p+vec2(0.,a.r*.36))/vec2(25.,1.96);
  vec4 b = paint(uv+.083)-.5;
  float edge = b.r*.56+a.b*.19+a.a*.25;
  float hot = smoothstep(.00,.15,b.r-paint(uv+vec2(.083,.113)).r+.5);
  float cover = smoothstep(.051,.143,edge+.1*w.b);
  float band = smoothstep(.56,1.6,e)*(1.-smoothstep(3.1,6.6,e+1.3*w.r));
  vec3 body = mix(vec3(.16,.067,.116),vec3(.96,.091,.091),warm);
  body = mix(body,vec3(.16,.051,.101),smoothstep(2.4,6.4,e)*.76);
  sky = mix(sky,body,cover*band*.67);
  sky += vec3(2.98,.52,.076)*hot*cover*band*warm*(.26+.74*lane);
  float line = paint(vec2(p.x/49.,p.y/2.64)+.48).g;
  return sky + vec3(1.76,.46,.076)*warm*band*smoothstep(.55,.74,line)*(.13+.87*lane);
}

// Comb fine threads along a broad, curved wind line. The tips run
// slightly ahead of the clumps they came from. Stretch in the material
// frame, so adjacent fibres separate without wrinkling the whole plume.
float feather(vec2 p, float width, float seed) {
  vec4 a = paint(p/vec2(68.,21.)+seed)-.5;
  vec4 b = paint(p/vec2(33.,11.)+seed)-.5;
  vec4 c = paint(p/vec2(14.,6.3)+seed+.71)-.5;
  float q = p.y+1.19*a.g+.85*b.r+.38*b.a+.58*c.g+.23*c.a;
  q += .16*p.y*b.g+.071*sin(.83*p.x+3.*c.r+.7*p.y);
  // Fine breaks in a single filament are shorter than the arc and
  // follow its tangent. Let a wisp split, thinning towards the tips.
  vec4 wisps = paint(vec2(p.x-.035*uFlow.w,q)/vec2(12.,3.65)+seed)-.5;
  q += .48*wisps.g+.22*wisps.a;
  float pull = uFlow.w*(.027+.016*clamp(q/width,-1.,1.));
  vec2 uv = vec2((p.x-pull)/29.,q/2.14)+seed;
  vec4 r = paint(uv)-.5;
  vec4 f = paint(uv*vec2(1.61,2.12)+vec2(.37-pull*.026,.37))-.5;
  float group = smoothstep(-.14,.137,a.r+.64*b.b+.41*c.r);
  float v = .43*r.r+.20*r.a+.28*f.g+.17*f.a+.18*b.g+.18*c.a+.25*wisps.r;
  float strands = smoothstep(-.052,.254,v+.037*group);
  float thickness = width*(1.+.87*b.g+.5*c.r);
  float spine = bell(q/thickness);
  float fray = bell((q-1.1*width)/(2.33*width));
  float veil = bell((q-.31*width)/(2.64*width))*smoothstep(-.29,.25,b.r+.63*c.g+wisps.r);
  return (.13+.87*group)*(.148*veil+spine*(.037+.72*strands)+fray*.41*strands*strands);
}

vec3 cirrus(vec3 sky, float az, float e) {
  if (e<3. || e>48.) return sky;
  float y = e-.132*uFlow.z;
  float s = az-29.-.253*uFlow.w;
  float fire = feather(vec2(s,y-7.9-.135*s-.0033*s*max(s,0.)),.70,.37)*bell((s-4.)/24.);
  float j = az-29.-.306*uFlow.w;
  fire += .61*feather(vec2(j,y-9.7-.18*j-.0044*j*max(j,0.)),.53,.62)*bell((j-10.)/19.);
  fire *= smoothstep(-24.,-8.,s);
  float h = az-14.-.334*uFlow.w;
  float plume = feather(vec2(h,y-20.-.42*h+.0029*h*h),.94,.13)*bell((h-8.)/18.);
  float v = az-14.-.387*uFlow.w;
  float silk = feather(vec2(v,y-24.+.13*v-.0021*v*v),.85,.48)*bell((v-17.)/26.);
  float x = az-.29*uFlow.w;
  float left = feather(vec2(x,y-14.+.23*x),1.19,.78)*bell((x+44.)/18.);
  // The spray climbs off the shoulder and disperses before the main band.
  float k = az-.342*uFlow.w;
  float spray = feather(vec2(k,e-.063*uFlow.z-6.72-.188*k),.69,.94)*bell((k+1.)/6.9);
  vec3 c = vec3(1.33,.106,.041)*(fire+.47*left);
  c += vec3(1.53,.222,.064)*plume + vec3(.31,.056,.041)*silk;
  c += vec3(.99,.241,.078)*spray;
  return sky + c*smoothstep(3.,5.,e)*(1.-smoothstep(37.,48.,e));
}
`;
