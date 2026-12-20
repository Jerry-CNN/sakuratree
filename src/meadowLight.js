import * as THREE from 'three';
import { WIND, GUST, HAZE, PATCH } from './materials.js';
import { SUN } from './meadowSun.js';
import { PETAL, petalSkin, flowerVertex, flowerFragment } from './meadowFlower.js';
import { PRE_GAP } from './film.js';
import { NOISE } from './noise.js';

// Film only. The red channel is the height a leaf must reach to see over
// its neighbours toward sunset. Green is local cover, blue the flower beds,
// alpha how much grass the soil carries.
const HILL = /* glsl */ `
uniform vec3 uSunDir;
uniform sampler2D uHill;
uniform float uExtent;
vec4 meadow(vec2 p) {
  vec2 uv = p / (2.0 * uExtent) + 0.5;
  float edge = smoothstep(0.42, 0.49, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  return mix(texture2D(uHill, uv), vec4(0.17, 0.18, 0.0, 0.8), edge);
}
// Bent leaves flash together under moving gaps in the cloud cover.
float sunWave(vec2 p, float time) {
  float along = dot(p,vec2(.86,.51)), crosswind = dot(p,vec2(-.51,.86));
  float phase = along*1.84 - time*1.18 + .85*sin(crosswind*1.36);
  float wave = sin(phase) + .55*sin(phase*1.64 + crosswind*.86);
  return smoothstep(-.44,1.17,wave);
}
// Broad pools of light, fixed on the slope underneath the travelling
// glints. Share the same penumbra between a flower and its leaves.
float sunPatch(vec2 p) {
  float a = dot(p, vec2(1.63,.72)) + 1.06*sin(p.y*1.68-p.x*.83);
  return smoothstep(-.79,1.09,sin(a)+.59*sin(2.26*p.y-.61*p.x));
}
float visibility(vec4 m, float h) {
  return smoothstep(m.r - 0.095, m.r + 0.065, h);
}
${HAZE}
`;

// Sample a travelling patch of pressure, then a lighter ripple across
// it. The offsets are in metres along the wind. A slow stem sees the
// front and the change of direction later than the turf at its feet.
const slopeWind = WIND + /* glsl */ `
uniform float uLaggedWind;
vec3 pressure(vec2 root, float seed, float slow, float t) {
  float a = dot(root, WIND_DIR), b = dot(root, vec2(-.51,.86));
  float lag = .025 + .28*slow + .09*seed;
  float front = a + 20.*lag + 1.34*sin(1.62*b + .69*a);
  float g = gustAt(vec3(front*WIND_DIR.x,0.,front*WIND_DIR.y));
  // The leading breath fans out over the exposed lip. Let it reach
  // the flower heads while the viewer is still looking down the slope.
  float lead = uGust.y + ${PRE_GAP.toFixed(1)} - a - 11.*lag;
  // A low ripple reaches the exposed grass before the stronger breath
  // catches the hair above it. Keep the main front and rebound intact.
  float rippleFront = lead + 2.75*sin(b*1.22+.48*a);
  g += uGust.w*.81*smoothstep(-28.,-16.,rippleFront)*(1.-smoothstep(-12.,-.5,rippleFront));
  g += uGust.w*1.04*smoothstep(-12.,-2.,lead)*(1.-smoothstep(4.,19.,lead));
  g += (uLaggedWind-uGust.x)*lag*2.1 * (1.-smoothstep(uGust.y-5.,uGust.y+3.,front));
  float side = sin(b*1.76 + .43*a - 1.92*t);
  float phase = (t-lag)*4.17 - a*1.29*clamp(3.*g,-1.,1.) + .85*side;
  float packet = .64*sin(phase) + .36*sin(phase*1.71 + b*.68 + t*.97);
  float crest = mix(smoothstep(-.56,.67,packet), .5+.43*sin(phase), slow*slow*.83);
  float ripple = sin((8.1 + 5.9*seed - 3.8*slow)*t + seed*32.7 + a);
  float breeze = .16 + .13*sin(t*1.43 - a*.57 + seed*4.) + .09*side;
  ripple *= 1.-.66*slow*slow;
  float along = breeze + g*(.42 + .64*crest + .116*ripple);
  float lateral = along*(.21*side + .43*(seed-.5)) + (.043+.084*abs(g))*ripple;
  return vec3(WIND_DIR*along + vec2(-.51,.86)*lateral, abs(g)*crest);
}
`;

const sway = slopeWind + /* glsl */ `
attribute vec4 aPlant;
vec3 nod(float flex, float plume, float t) {
  float seed = aPlant.w, tall = smoothstep(.19,.72,aPlant.z);
  float slow = .18 + .4*tall + .39*plume;
  vec3 w = pressure(aPlant.xy, seed, slow, t);
  float spring = sin(t*(5.1 + 3.2*seed - 2.4*plume) + 21.*seed);
  float give = (.61 + .56*fract(seed*7.31)) * (.73+.27*tall);
  vec2 d = w.xy * give * (4.65-.56*plume) + vec2(.29,.19)*spring*(.6+w.z);
  float drop = min(.119*dot(d,d),3.2);
  return vec3(d.x,-drop,d.y)*flex;
}
`;

const grassVertex = /* glsl */ `
attribute vec3 aBase;
attribute vec4 aRand;
#ifndef COARSE
attribute vec4 aTuft;
attribute vec2 aShape;
#endif
uniform float uTime;
uniform vec3 uEye;
centroid varying vec3 vShade, vSun, vP, vN;
centroid varying vec4 vBlade;
${slopeWind}
${HILL}
void main() {
  float t = position.y, h = aRand.x, seed = aRand.z;
  #ifdef COARSE
  float yaw = 6.283 * aRand.y;
  vec4 tuft = vec4(sin(yaw) * 0.28, cos(yaw) * 0.28, seed, 0.0);
  vec2 shape = vec2(1.65, 0.57);
  #else
  float yaw = aRand.y;
  vec4 tuft = aTuft;
  vec2 shape = aShape;
  #endif

  float herb = 1.0 - step(-0.5, tuft.w);
  float reed = smoothstep(.075,.42,h) * (1.-.65*herb);
  vec3 wind = pressure(aBase.xz, seed, reed, uTime);
  float shiver = sin(uTime*(6.3+6.7*seed+4.1*herb) + seed*23. + yaw);
  float give = (.15+.82*reed+.13*herb) * (.49+.56*fract(seed*5.27));
  vec2 bend = wind.xy*give + vec2(-.51,.86)*(.015 + .073*herb)*shiver*(.32+wind.z);
  float gust = min(1.1, length(bend));
  vec2 lean = tuft.xy*(1.-.33*gust) + bend;
  float fall = shape.y;
  // A high shoulder and a descending tip, most pronounced on the outer
  // leaves. The gust flattens the shoulder as it carries the tip across.
  vec3 knee = vec3(lean.x * 0.19, 0.94 + 0.19 * fall - 0.32 * gust, lean.y * 0.19);
  vec3 end = vec3(lean.x, (1.02 - 0.87 * fall) * (1.0 - 0.52 * gust), lean.y);
  vec3 c = h * (2.0 * t * (1.0 - t) * knee + t * t * end);
  c.y *= 1.0 - 0.21 * herb;
  vec3 tangent = normalize((1.0 - 2.0 * t) * knee + t * end);
  vec3 p = aBase + c;
  vec3 V = uEye - p;
  float dist = length(V);
  V /= dist;
  // The fold turns with the blade. Its two faces light up at different
  // times as the blade twists in the wind.
  float a = yaw + (seed - 0.5) * 1.36 * t + (.09+.42*herb) * t * shiver * (.36+wind.z);
  vec3 across = vec3(cos(a), 0.0, sin(a));
  across = normalize(across - tangent * dot(across, tangent));
  vec3 n = cross(across, tangent);
  float wide = (0.52 + 0.48 * smoothstep(0.0, 0.24, t)) * (1.0 - 0.75 * smoothstep(0.27, 1.0, t));
  wide = mix(wide, 0.071 + sin(3.14159 * t) * (0.83 + 0.17 * sin(17.0 * t + seed * 9.1)), herb);
  float w = (0.0047 + 0.0041 * fract(seed * 7.3)) * shape.x;
  w = max(w * wide, dist * 0.00042 * (0.45 + 0.55 * wide));
  p += across * position.x * w;
  #ifdef FOLDED
  p += n * abs(position.x) * w * 0.38;
  #endif
  vec4 m = meadow(aBase.xz + c.xz * 0.67);
  float exposed = visibility(m, c.y - 0.012);
  float sky = smoothstep(-0.075, 0.11, c.y - 0.66 * m.g);
  float toward = max(dot(-V, uSunDir), 0.0);
  float through = pow(toward, 3.0);
  float dry = step(0.25, tuft.w);
  vec3 body = mix(vec3(0.009, 0.027, 0.031), vec3(0.026, 0.057, 0.029), tuft.z);
  // (no two blades the same green: some bluer, some gone to olive and to straw at the tip)
  float hue = fract(seed * 13.7);
  body = mix(body, vec3(0.034, 0.047, 0.016), 0.7 * smoothstep(0.62, 0.9, hue));
  body = mix(body, vec3(0.008, 0.031, 0.04), 0.6 * (1.0 - smoothstep(0.1, 0.3, hue)));
  body = mix(body, vec3(0.055, 0.039, 0.025), 0.45 * dry);
  body = mix(body, vec3(0.062, 0.05, 0.022), 0.5 * smoothstep(0.55, 1.0, t) * smoothstep(0.45, 0.95, fract(seed * 29.3)));
  // dark where the blades stand together at the root, its own colour where it comes clear of them
  body *= (0.18 + 1.04 * sky) * (0.27 + 1.08 * t) * (0.58 + seed * 0.76);
  body += vec3(0.003, 0.002, 0.005) + vec3(0.011, 0.0, 0.003) * m.b * sky;
  body += vec3(0.012, 0.009, 0.006) * gust * t;
  float wave = (dot(aBase.xz, WIND_DIR) - uGust.y + 2.0) / 2.6;
  body += vec3(0.095, 0.034, 0.023) * uGust.x * exp(-wave * wave) * t;
  float tip = smoothstep(0.02, 0.44, t);
  vec3 warm = mix(vec3(1.04, 0.311, 0.102), vec3(1.24, 0.571, 0.14), 0.39 * tuft.z + 0.56 * dry);
  // Grazing reflection off the long fibres. The highlight travels across
  // the shoulder as the tangent of the blade turns through the light.
  float face = dot(n, uSunDir);
  float folded = dot(across, uSunDir) * sign(face);
  vec3 H = normalize(V + uSunDir + vec3(0.0, 0.073, 0.0));
  float spec = dot(H, tangent);
  float glint = exp(-42.0 * spec * spec) * (0.36 + 0.64 * abs(dot(n, H)));
  float shoulder = pow(abs(n.y), 3.0);
  float edge = 0.79 + 0.32 * through + 0.25 * abs(face);
  float lit = (0.59 + 0.41 * aRand.w) * (0.19 + 0.81 * tip) * (0.44 + 0.56 * sky);
  vSun = warm * lit * edge * (0.55 + 0.68 * seed);
  vBlade = vec4(position.x, exposed, folded, glint + 0.39 * shoulder);
  float patchLight = sunPatch(aBase.xz);
  body *= mix(vec3(.55,.75,.77),vec3(1.04,1.05,1.),patchLight);
  vShade = applyHaze(body, p, cameraPosition, uSunDir);
  vSun *= (0.64 + 0.52 * smoothstep(0.32,0.72,tuft.z)) * (1.0 - 0.62 * herb);
  // A few blades have their whole bent spine in the light.
  float openLeaf = smoothstep(.68,.91,seed);
  float spine = openLeaf * smoothstep(.16,.33,h) * sky * tip;
  float windowLight = sky * (.26+.74*exposed);
  float sweep = sunWave(aBase.xz,uTime);
  vSun *= (.47+.98*patchLight)*(.72+.92*sweep)*(.24+.34*openLeaf+.24*windowLight);
  vSun *= 1. + spine*(1.79+.98*shoulder);
  vShade += vec3(.083,.041,.011)*spine*(.28+.72*patchLight)*(.33+.67*shoulder);
  vShade += vec3(.085,.037,.018)*(.25+.92*patchLight)*sweep*through*windowLight*tip*(.28+.72*openLeaf);
  vShade += vec3(.018,.011,.009)*through*exposed*sky*tip;
  vP = p;
  vN = n;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const grassFragment = /* glsl */ `
centroid varying vec3 vShade, vSun, vP, vN;
centroid varying vec4 vBlade;
${SUN}
void main() {
  float u = vBlade.x, x = abs(u);
  float side = smoothstep(-0.12, 0.12, u) * 2.0 - 1.0;
  float fold = 1.0 - 0.76 * vBlade.z * side;
  float du = max(fwidth(u), 0.001);
  float thin = smoothstep(0.18, 1.05, du);
  // Integrate the narrow shiny lip over the pixel footprint. A threshold
  // on u alone breaks up into dots as a thin blade moves past the lens.
  float span = clamp(du * 0.65, 0.041, 0.92);
  float edge = mix((1.0 - smoothstep(0.0, span + 0.084, 1.0 - x)) * (0.149 / (span + 0.084)), 0.061, thin);
  float vein = mix(1.0 - smoothstep(0.0, 0.089, x), 0.037, thin);
  float ribs = (0.52 * sin(u * 18.0) + 0.33 * sin(u * 39.0) + 0.15 * sin(u * 62.0)) * (1.0 - smoothstep(0.02, 0.138, du));
  float lit = sunlight(vP, normalize(vN), vBlade.y);
  float spec = vBlade.w;
  vec3 c = vShade * (0.48 + 0.52 * fold - 0.24 * vein + 0.15 * ribs);
  c += vec3(0.043, 0.046, 0.062) * spec * fold * (0.54 + 0.46 * ribs);
  c += vSun * (0.026 + 0.21 * vBlade.y + 0.72 * lit) *
    (fold * (0.042 + (0.27 + 0.25 * ribs) * spec) + edge * (1.86 + spec * 2.33) + vein * 0.19 + 0.021 * ribs);
  gl_FragColor = vec4(min(c, mix(vec3(2.8), vec3(0.58,0.28,0.14), thin)), 2.0);
}
`;


const groundVertex = /* glsl */ `
attribute float aLight;
varying vec3 vP, vN;
varying float vLight;
#ifdef CLIFF
attribute vec3 aRock;
varying vec3 vRock;
#endif
#ifdef STONE
attribute vec3 aStone;
varying vec3 vStone;
#endif
void main() {
  vP = position;
  vN = normal;
  vLight = aLight;
  #ifdef CLIFF
  vRock = aRock;
  #endif
  #ifdef STONE
  vStone = aStone;
  #endif
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const groundFragment = /* glsl */ `
varying vec3 vP, vN;
varying float vLight;
#ifdef STONE
varying vec3 vStone;
#endif
#ifdef CLIFF
varying vec3 vRock;
#endif
${HILL}
${NOISE}
${SUN}
// Small stones pressed into the earth of the track, a few to a hand's breadth.
// x: how far inside one, 0 at its rim and 1 at its crown. y: which one.
vec2 pebble(vec2 p) {
  vec2 g = floor(p), f = p - g, best = vec2(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(float(i), float(j));
    vec2 h = fract(sin(vec2(dot(g + o, vec2(127.1, 311.7)), dot(g + o, vec2(269.5, 183.3)))) * 43758.5453);
    float r = (0.1 + 0.34 * fract(h.x * 31.7)) * step(0.73, fract(h.y * 17.3));
    vec2 d = f - o - 0.2 - 0.6 * h;
    float turn = 6.283 * fract(h.x * 9.7);
    d = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * d;
    d.x *= 0.62 + 0.3 * fract(h.y * 5.3);
    float k = 1.0 - dot(d, d) / max(r * r, 1e-4);
    if (k > best.x) best = vec2(k, h.y);
  }
  return best;
}
// Reconstruct a perturbed normal on the sloping triangle in world space.
vec3 relief(vec3 n, float h) {
  vec3 a = dFdx(vP), b = dFdy(vP);
  vec3 x = cross(b,n), y = cross(n,a);
  float det = dot(a, x);
  return normalize(n - (x * dFdx(h) + y * dFdy(h)) * sign(det) / max(abs(det), 1e-10));
}
// The sheets of a slate, counted along a (one to a unit): how dark the parting next to
// this point is (it comes and goes along the face), the sheet's own tone, and how far
// it stands out. px is how many sheets a pixel spans and blur how much of the face's
// own pattern: nothing finer than a pixel is drawn, and the step from one sheet to
// the next is never sharper than the pixels that have to shade it.
vec3 leaves(float a, float seed, float px, vec2 plane, float blur) {
  float edge = floor(a+.5);
  float below = hash12(vec2(edge-1.,seed)), over = hash12(vec2(edge,seed));
  float open = hash12(vec2(edge,seed+3.));
  open *= open * mix(.4, smoothstep(.3,.62,vnoise(plane*2.3+edge*.37)), 1.-smoothstep(.2,.5,blur*2.3));
  float seen = 1.-smoothstep(.2,.5,px);
  float w = max(.07,1.2*px);
  float stand = mix(below, over, smoothstep(-.5,.5,(a-edge)/max(.16,2.5*px)));
  return vec3(open*(1.-smoothstep(0.,w,abs(a-edge)))*seen, mix(.5,a < edge ? below : over,seen), mix(.5,stand,seen));
}
// The rock under the turf: beds of slate dipping into the hill, each made of thinner
// sheets and broken along its own joints. rock is the bed's own tone, how far down its
// broken face this is (0 at the worn upper edge, 1 where it sits on the next bed) and
// how far the bed above covers it. The sun is behind it and low: the body stands in
// the light of the sky, and only what faces the sunset is lit warm.
const vec3 BED = vec3(.2275,.9479,-.1232), BED_U = vec3(.9724,-.2334,0.), BED_V = vec3(-.0288,-.1198,-.9748);
vec3 crag(vec3 base, vec3 facet, vec3 rock, float light, float along, out vec3 n, out float moss) {
  float across = dot(vP,BED), top = smoothstep(.55,.9,dot(facet,BED));
  vec2 plane = vec2(dot(vP,BED_U),dot(vP,BED_V));
  // (nothing finer than a pixel is drawn: each grain of detail fades out before that)
  float pix = length(fwidth(vP)), px = length(vec2(dFdx(across),dFdy(across)));
  // the sheets a bed is made of, a finger and a nail thick, none lying quite true:
  // each has its own tone and stands a hair in or out, and the partings between
  // them are dark lines that open and close along the face. Some beds are all
  // sheets, others one massive piece
  float lie = across + .009*vnoise(plane*1.3+7.*rock.x);
  float leafy = .25 + .75*smoothstep(.15,.7,fract(rock.x*7.13)) * (.45+.55*vnoise(plane*.7+rock.x*31.));
  float blur = length(fwidth(plane));
  vec3 thick = leaves(lie*27.+2.1*vnoise(vec2(lie*8.,rock.x*17.)), rock.x*53., px*27., plane, blur);
  vec3 thin = leaves(lie*71.+3.*vnoise(vec2(lie*19.,rock.x*29.)), rock.x*91.+7., px*71., plane*1.7+3., blur*1.7);
  float parting = leafy*(1.-top)*max(thick.x, .6*thin.x);
  float sheets = leafy*(thick.y + .5*thin.y - .75), proud = leafy*(thick.z + .4*thin.z - .7);
  // the breaks down a broken face: each bed has its own, a hand or two apart
  float j = along*2.6 + 13.*rock.x + .8*vnoise(vec2(across*2.3+7.*rock.x,along*.9));
  float cell = floor(j);
  float wj = max(.03,1.5*length(vec2(dFdx(j),dFdy(j))));
  float crack = step(.5,hash12(vec2(cell,floor(rock.x*977.)))) * (1.-smoothstep(0.,wj,abs(j-cell-.5))) * (1.-top);
  crack *= 1.-smoothstep(.25,.5,wj);
  // an upper face is the surface it split along, stepped where sheets have flaked off
  float flake = 3.2*vnoise(vP.xz*5.3+7.*rock.x) + .5*vnoise(vP.xz*17.);
  float wf = max(.06,1.5*length(vec2(dFdx(flake),dFdy(flake))));
  float ledge = floor(flake) + smoothstep(.5-wf,.5+wf,fract(flake));
  float grit = mix(.5, .55*vnoise3(vP*83.)+.45*vnoise3(vP*211.), 1.-smoothstep(.0012,.0045,pix));
  // a face broken across the grain is rough in the large as well
  float rough = vnoise3(vP*vec3(9.,13.,9.)+3.*rock.x) + .5*mix(.5,vnoise3(vP*27.),1.-smoothstep(.006,.018,pix));
  n = relief(normalize(mix(base,facet,.9)), mix(.005*proud+.005*rough, .0035*ledge*(1.-smoothstep(.2,.5,wf)), top) + .0006*grit);
  float weather = vnoise3(vP*vec3(2.3,4.1,2.3)+5.*rock.x);
  vec3 body = mix(vec3(.082,.086,.125), vec3(.175,.165,.20), clamp(.2+.5*rock.x+.6*(weather-.5),0.,1.));
  body = mix(body, vec3(.215,.125,.085), .8*smoothstep(.72,.96,rock.x)*(.4+.6*weather));
  body *= (1.+.42*sheets*(1.-top)) * (1.-.5*parting) * (1.-.55*crack) * (.86+.28*grit) * (.86+.2*rough);
  // the worn upper edge of a broken face is pale; its foot, on the next bed, is a dark line
  // (neither is drawn on a face only a few pixels tall, where it could only flicker)
  float tall = (1.-top)*(1.-smoothstep(.1,.36,fwidth(rock.y)));
  float edge = tall*(1.-smoothstep(0.,.2,rock.y));
  float foot = tall*smoothstep(.72,1.,rock.y);
  body = mix(body, vec3(.27,.245,.245), .4*edge);
  // crusts of lichen where the stone has been open to the weather longest
  float crust = smoothstep(.6,.68,vnoise3(vP*5.1+11.)+.22*(vnoise3(vP*37.)-.5)) * (.25+.75*top) * (1.-.8*rock.z);
  body = mix(body, mix(vec3(.24,.27,.22),vec3(.33,.25,.09),smoothstep(.45,.7,vnoise3(vP*2.1+3.))), .7*crust);
  float upward = .5+.5*n.y;
  float shut = (1.-.62*rock.z*top) * (1.-.7*foot) * (1.-.5*crack) * (1.-.6*parting);
  vec3 amb = vec3(.18,.21,.37)*(.22+.78*upward*upward)
           + vec3(.25,.12,.095)*smoothstep(-.35,1.,dot(n,uBeam))
           + vec3(.16,.08,.09)*(1.-upward);
  vec3 c = body*amb*shut;
  c += body*vec3(2.3,.83,.33)*light*smoothstep(.02,.6,dot(n,uBeam))*(.35+.65*shut);
  c += vec3(.17,.064,.026)*light*edge*smoothstep(-.1,.5,dot(facet,uBeam));
  float damp = vnoise3(vP*vec3(4.5,2.,4.5)+8.) + .3*vnoise3(vP*19.);
  moss = top*smoothstep(.62,.9,damp+.35*rock.z)*.9 + foot*smoothstep(.7,.95,damp)*.6;
  return c;
}
void main() {
  vec4 m = meadow(vP.xz);
  vec2 p = vec2(dot(vP.xz, vec2(0.83, 0.56)), dot(vP.xz, vec2(-0.56, 0.83)));
  float grain = 0.45 * vnoise(p * 21.0) + 0.35 * vnoise(p * 56.0) + 0.20 * vnoise(p * 118.0);
  float pile = 0.53 * vnoise(p * 5.7 + 13.0) + 0.29 * vnoise(p * 15.0) + 0.18 * grain;
  float nap = vnoise3(vP * 193.0) * 0.55 + vnoise3(vP * 71.0) * 0.45;
  vec3 V = normalize(cameraPosition - vP);
  vec3 base = normalize(vN);
  if (dot(V,base) < 0.0) base = -base;
  vec3 facet = normalize(cross(dFdx(vP), dFdy(vP)));
  #ifdef STONE
  // (a worn stone is lit as the curve it is, not as the flat pieces it is made of)
  facet = normalize(mix(facet, base, 0.9 * vStone.x));
  #endif
  float light = sunlight(vP, facet, visibility(m, 0.058)) * (0.5 + 0.5 * vLight);
  #ifdef CLIFF
  vec3 n;
  float moss;
  // (along a broken face, level with the beds: for the breaks that run down it)
  vec3 level = cross(BED,facet);
  float span = dot(level,level);
  vec3 c = crag(base,facet,vRock,light,span > 1e-6 ? dot(vP,level)*inversesqrt(span) : vP.x,n,moss);
  #elif defined(STONE)
  float grit = vnoise3(vP * 246.0) * 0.46 + vnoise3(vP * 84.0) * 0.54;
  float strata = p.y * 6.0 + 69.0 * vP.y + grain * 1.36;
  float split = vnoise(vec2(p.x * 8.0, strata)) * 0.6 + vnoise(vec2(p.x * 26.0, strata * 3.0)) * 0.4;
  float seam = smoothstep(0.39, 0.72, split);
  float layer = fract(0.47*strata + 0.41*vnoise(p*8.0));
  float chip = smoothstep(0.29,0.74,split)*(1.0-smoothstep(0.03,0.21,layer));
  vec3 n = relief(normalize(mix(base, facet, 0.94)), 0.0016 * grit + 0.0048 * seam + 0.0041*chip);
  float moss = smoothstep(0.55,0.79,pile + 0.084 * nap) * smoothstep(0.18,0.79,base.y);
  vec3 c = vec3(0.039,0.041,0.059) * (0.37 + split * split * 2.28) * (0.52 + 0.55 * n.y);
  c *= (0.41 + 0.99 * grit) * (1.0 - 0.74*chip);
  float lip = smoothstep(0.79,0.98,layer)*seam;
  c *= .52 + .52*smoothstep(.19,.86,facet.y);
  c += vec3(.21,.13,.084)*lip*(.25+light);
  c += vec3(.04,.044,.061)*smoothstep(.89,.99,facet.y)*(.35+.65*seam);
  c += vec3(0.069,0.035,0.031) * pow(max(0.0,n.y), 4.0) * seam * grit;
  float facing = smoothstep(0.06,0.85,dot(n,uBeam));
  c += vec3(0.41,0.139,0.078) * (0.09 + light) * facing * (0.18 + seam);
  // A worn stone: its edges rubbed pale, earth and damp in its hollows, and dark and
  // mossed where it goes into the turf.
  float edge = vStone.x * smoothstep(0.1, 0.7, vStone.y), hollow = vStone.x * smoothstep(0.08, 0.6, -vStone.y);
  float foot = vStone.x * (1.0 - smoothstep(0.0, 0.075, vStone.z + 0.03 * (pile - 0.5)));
  c += vec3(0.052,0.047,0.05) * edge * (0.35 + grit) * (0.3 + 1.4 * light);
  c = mix(c, vec3(0.062,0.039,0.03) * (0.35 + 0.9 * grain), 0.6 * hollow * smoothstep(0.45, 0.9, base.y));
  c *= (1.0 - 0.45 * hollow) * (1.0 - 0.6 * foot);
  moss = max(moss, max(foot, 0.7 * hollow) * smoothstep(0.3, 0.62, pile + 0.084 * nap));
  #else
  float moss = smoothstep(0.21,0.56,m.a + 0.53 * (pile - 0.5));
  float fleck = vnoise(p * 173.0 + 0.64 * grain);
  float close = 1.0 - smoothstep(0.0005,0.004,length(fwidth(p)));
  float sand = vnoise(p * 535.0 + vec2(fleck,grain));
  float dust = vnoise(p * 1231.0);
  float soil = 0.17 + grain * 0.43 + fleck * 0.23 + close * (0.37 * sand + 0.26 * dust - 0.315);
  float grit = pow(max(0.0,soil) * 1.94, 2.25);
  // The stones: larger ones first, grit between them, neither where a pixel is too
  // coarse to hold one.
  float coarse = length(fwidth(p));
  vec2 cobble = vec2(0.0), shard = vec2(0.0);
  if (moss < 0.99 && coarse < 0.013) {
    cobble = pebble(p * 19.0 + 0.8 * vec2(vnoise(p * 2.3), vnoise(p * 2.3 + 9.0)));
    shard = pebble(p * 47.0 + 11.0);
  }
  float big = smoothstep(0.0, 0.2, cobble.x) * (1.0 - smoothstep(0.004, 0.013, coarse));
  float little = smoothstep(0.0, 0.25, shard.x) * (1.0 - smoothstep(0.002, 0.006, coarse)) * (1.0 - big);
  float crown = cobble.x * (2.0 - cobble.x) * big + 0.37 * shard.x * (2.0 - shard.x) * little;
  vec3 n = relief(base, 0.004 * soil + 0.0008 * fleck + 0.0075 * crown);
  vec3 c = vec3(0.073,0.043,0.033) * (0.31 + 0.69 * grit) * (0.61 + 0.74 * fleck);
  c += vec3(0.17,0.068,0.024) * (0.14 + light) * max(0.0,dot(n,uBeam)) * grit;
  c *= (0.72 + 0.63 * grain) * (0.7 + 0.47 * max(0.0,n.y) + 0.37 * dot(n,uBeam));
  c += vec3(0.053,0.034,0.019) * smoothstep(0.76,0.91,nap);
  float stone = max(big, little);
  if (stone > 0.0) {
    float share = big / max(big + little, 1e-4);
    float inside = mix(shard.x, cobble.x, share);
    vec3 rock = mix(mix(vec3(0.05,0.043,0.046), vec3(0.135,0.106,0.09), fract(shard.y * 7.7)),
                    mix(vec3(0.05,0.043,0.046), vec3(0.135,0.106,0.09), fract(cobble.y * 7.7)), share);
    rock *= (0.55 + 0.6 * grain) * (0.5 + 0.62 * max(0.0,n.y)) * (0.62 + 0.38 * smoothstep(0.0, 0.4, inside));
    rock += vec3(0.24,0.1,0.045) * (0.1 + light) * max(0.0,dot(n,uBeam));
    rock += vec3(0.03,0.03,0.046) * pow(max(n.y,0.0), 6.0);
    c = mix(c, rock, stone);
  }
  // On the exposed wall, read the rock in 3D instead of stretching
  // the horizontal soil texture straight down the cliff.
  float wall = 1.-smoothstep(.42,.81,base.y);
  if (wall > 0.) {
    // (the same beds as the ribs that stand out of it, read off the dip of the slate:
    // of every thickness, and stepped where a joint has let one side of it settle)
    float run = dot(vP,BED_V);
    float joint = run*1.15 + .6*vnoise(vec2(dot(vP,BED)*.9,run*.35));
    float slip = hash12(vec2(floor(joint),11.));
    float lie = dot(vP,BED) + .11*(slip-.5);
    float bed = lie*6.5 + 1.9*vnoise(vec2(lie*1.7+3.*slip,5.));
    float layer = floor(bed), down = 1.-(bed-layer);
    vec3 wn;
    float green;
    vec3 rock = crag(base, normalize(mix(base,facet,.5)), vec3(hash12(vec2(layer,3.+floor(joint))), down, .3), light, run, wn, green);
    float wide = max(.03,1.5*length(vec2(dFdx(joint),dFdy(joint))));
    rock *= 1.-.6*(1.-smoothstep(0.,wide,min(fract(joint),1.-fract(joint))))*(1.-smoothstep(.2,.5,wide));
    c = mix(c,rock,wall);
    n = normalize(mix(n,wn,wall));
    moss = mix(moss,green,wall);
  }
  #endif
  vec3 mat = mix(vec3(0.013,0.024,0.013),vec3(0.088,0.099,0.022),pile) * (0.19 + nap * nap * 2.48);
  mat += vec3(0.27,0.142,0.031) * light * nap * max(0.0,n.y);
  c = mix(c,mat,moss) * (1.0 - 0.54 * smoothstep(0.01,0.24,m.g));
  gl_FragColor = vec4(applyHaze(c, vP, cameraPosition, uSunDir), 2.0);
}
`;

const stemVertex = /* glsl */ `
attribute vec4 aLeaf;
attribute vec4 aSide; // the fine parts of a plume are strips: their own axis, half their width
uniform float uTime, uScale;
uniform vec3 uEye;
#ifdef SUN_DEPTH
uniform vec3 uBeam;
#endif
centroid varying vec3 vP, vN;
centroid varying vec4 vLeaf;
centroid varying vec2 vFine; // how much of its pixel-wide strip a finer thing fills; the plant's own number
${sway}
${HILL}
void main() {
  vec3 d = nod(aLeaf.x, step(1.5,aLeaf.w), uTime);
  float flutter = sin(uTime*(9.+6.*aPlant.w)+dot(position.xz,vec2(11.,7.)));
  float twist = aLeaf.w == 1. ? flutter*aLeaf.y*(.21+.56*abs(gustAt(position))) : 0.;
  vP = position + d + vec3(0.,.018*twist*(1.+.6*aLeaf.z),0.);
  vN = normalize(normal + vec3(.41*twist,0.,.34*twist));
  float fill = 1.0;
  if (aSide.w > 0.0) {
    // A spikelet or a hair is turned to the eye and never drawn narrower than a
    // pixel: what it lacks in width it gives up in coverage, so it does not sparkle.
    bool awn = aLeaf.w > 3.5 && aLeaf.w < 4.5;
    #ifdef SUN_DEPTH
    // In the sun's own view it is as wide as it is and turned to the light; an awn
    // is too thin to throw a shadow.
    vec3 flank = cross(aSide.xyz, uBeam);
    float turn = dot(flank, flank);
    if (turn > 1e-10 && !awn) vP += flank * inversesqrt(turn) * aLeaf.z * aSide.w;
    #else
    vec3 E = uEye - vP;
    float want = max(aSide.w, 0.55 * length(E) / uScale);
    vec3 flank = cross(aSide.xyz, E);
    float turn = dot(flank, flank);
    if (turn > 1e-10) vP += flank * inversesqrt(turn) * aLeaf.z * want;
    fill = aSide.w / want;
    // an awn too thin to hold one sample of a pixel is left out, not drawn as stray dots
    if (awn) fill *= smoothstep(0.08, 0.2, fill);
    #endif
    vN = aSide.xyz;
  }
  vFine = vec2(fill, aPlant.w);
  vLeaf = vec4(aLeaf.yzw, visibility(meadow(vP.xz), aLeaf.x * 9.0 + d.y + 0.031));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}
`;
const stemFragment = /* glsl */ `
centroid varying vec3 vP, vN;
centroid varying vec4 vLeaf;
centroid varying vec2 vFine;
${HILL}
${SUN}
void main() {
  vec3 V = normalize(cameraPosition - vP);
  vec3 n = normalize(vN);
  float t = vLeaf.x, u = abs(vLeaf.y), type = vLeaf.z;
  // a strip has no face of its own: it takes the light as a strand does, from across it
  bool strand = type > 2.5;
  if (strand) n = uBeam;
  else if (dot(n,V) < 0.0) n = -n;
  float back = pow(max(dot(-V, uBeam), 0.0), 2.0);
  float light = sunlight(vP, n, vLeaf.w) * (0.42 + 0.58 * vLeaf.w);
  float wrap = abs(dot(n, uBeam));
  float rim = pow(1.0 - min(dot(n,V), 1.0), 2.5);
  vec3 c = vec3(0.034, 0.009, 0.013) * (0.64 + 0.53 * u);
  c += vec3(0.83, 0.16, 0.062) * (0.094 + light) * (0.18 * wrap + 1.19 * rim);
  if (type > 0.5 && type < 1.5) {
    float rib = 1.0 - smoothstep(0.015, 0.068, u);
    float v = 5.7 * t - (0.74 + t * 0.36) * u * u - 0.62 * u + 0.2 * vLeaf.y + 0.17 * sin(14.0 * t + vLeaf.y);
    float vein = (1.0 - smoothstep(0.0, 0.089, abs(fract(v) - 0.5))) * (1.0 - smoothstep(0.06, 0.38, fwidth(v)));
    float edge = smoothstep(0.83,1.0,u) * (1.0 - 0.76 * smoothstep(0.22,1.0,fwidth(u)));
    c = mix(vec3(0.014, 0.019, 0.014), vec3(0.038, 0.051, 0.018), t);
    c *= 0.83 + 0.38 * n.y + 0.39 * rib + 0.22 * vein;
    c += vec3(0.68, 0.219, 0.094) * (0.091 + light) * (0.38 + back) *
      (wrap * (0.095 + 0.043 * vein) + 0.43 * rim + 0.06 * rib + 0.81 * edge);
  } else if (type > 1.5 && !strand) {
    c = vec3(0.099, 0.017, 0.031) + vec3(0.40, 0.119, 0.053) * rim * light;
  } else if (strand) {
    // The feather of a plume. Dusky husks, each plant a little redder or more
    // straw-coloured than the next; the sun comes through their hairs and margins.
    vec3 T = normalize(vN);
    float tl = dot(T, uBeam);
    float across = sqrt(max(0.0, 1.0 - tl * tl));
    float age = smoothstep(0.3, 0.95, vFine.y);
    vec3 husk = mix(vec3(0.36, 0.088, 0.125), vec3(0.42, 0.17, 0.115), age);
    float open = 0.5 + 0.5 * vLeaf.w;
    float through = light * (0.2 + 0.8 * back);
    if (type < 3.5) {
      // a spikelet: darker down its keel and at its foot, thin and bright along its
      // margins; no two of them quite the same
      float margin = clamp(u / max(0.04, t < 0.4 ? t / 0.4 : (1.0 - t) / 0.6), 0.0, 1.0);
      float each = fract(sin(dot(T, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      c = husk * open * (0.62 + 0.6 * margin) * (0.66 + 0.5 * t) * (0.7 + 0.6 * each);
      c += mix(vec3(1.0, 0.13, 0.085), vec3(1.15, 0.36, 0.12), age) * through * across * (0.3 + 0.7 * margin) * (0.75 + 0.5 * each);
    } else if (type < 4.5) {
      // a silky hair
      c = husk * open * 1.25 + vec3(1.4, 0.5, 0.2) * through * (0.35 + 0.65 * across);
    } else {
      // a branchlet
      c = husk * open * 0.72 + vec3(0.62, 0.15, 0.07) * through * across * 0.5;
    }
  }
  gl_FragColor = vec4(applyHaze(c, vP, cameraPosition, uSunDir), vFine.x < 0.985 ? vFine.x : 2.0);
}
`;


const mossVertex = /* glsl */ `
attribute vec3 aMoss;
centroid varying vec3 vMoss, vP, vN;
void main() {
  vP = position;
  vN = normal;
  vMoss = aMoss;
  gl_Position = projectionMatrix * viewMatrix * vec4(position,1.0);
}
`;

const mossFragment = /* glsl */ `
centroid varying vec3 vMoss, vP, vN;
${HILL}
${SUN}
${NOISE}
void main() {
  vec3 n = normalize(vN);
  float fuzz = 0.56 * vnoise3(vP * 326.0) + 0.29 * vnoise3(vP * 131.0) + 0.15 * vnoise3(vP * 59.0);
  vec4 m = meadow(vP.xz);
  float key = sunlight(vP,n,visibility(m,0.047));
  vec3 c = mix(vec3(0.019,0.026,0.021),vec3(0.067,0.079,0.028),smoothstep(0.54,1.21,vMoss.x));
  c *= (0.22 + 0.93 * vMoss.y) * (0.28 + 2.13 * fuzz * fuzz);
  c *= 0.7 + 0.54 * vnoise3(vP * 713.0);
  c += vec3(0.12,0.125,0.048) * vMoss.z;
  c += vec3(0.32,0.16,0.024) * (key + 0.16) * (vMoss.z + vMoss.y * fuzz * (0.32 + max(0.0,dot(n,uBeam))));
  gl_FragColor = vec4(applyHaze(c,vP,cameraPosition,uSunDir),2.0);
}
`;

const litterVertex = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iPetal; // seed, size, settled scale, pigment
attribute vec4 iSlope; // surface gradient and position relative to takeoff
uniform float uFilm, uSettle;
centroid varying vec4 vPetal;
centroid varying vec3 vP;
centroid varying float vCup;
${HILL}
#ifdef SETTLE
centroid varying float vAir;
vec3 turned(vec3 p, vec3 k, float by) {
  float c = cos(by), s = sin(by);
  return p * c + cross(k, p) * s + k * dot(k, p) * (1.0 - c);
}
#endif
void main() {
  float seed = iPetal.x, u = position.x, t = position.y + 0.5;
  float a = seed * 6.283;
  float w = 0.048 + 0.51 * pow(sin(t * 2.77), 0.72);
  // No two lie alike: most nearly flat, some cupped like a boat, one edge of it
  // often higher than the other.
  float cup = fract(seed * 13.7);
  cup = 0.6 + 2.5 * cup * cup;
  float curl = ((0.076 + 0.13 * seed) * u*u * w + 0.48 * (t - 0.39) * (t - 0.39)) * cup;
  float notch = 0.109 * exp(-u*u*13.0) * (1.0 - iPetal.w);
  vec2 q = vec2(w * u, t * 1.36 - 0.63 - t*t*t * (u*u * 0.23 + notch));
  q = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
  float h = curl + 0.027 * u * sin(5.0 * t + a) + 0.11 * u * w * (t - 0.3) * (fract(seed * 31.7) - 0.5) * cup;
  vCup = cup;
  #ifdef SHADOW
  q = q * 1.31 - uSunDir.xz * 0.092;
  h = -0.024;
  #endif
  #ifdef SETTLE
  // A petal the gust carried up comes down again while they stand looking at the tree:
  // sideways on the wind, rocking like a leaf, and it lies where it lands. iPos.w is
  // that moment, on their own clock (film.js settleAt: it runs backward for a while in the
  // gust that comes back, and they go up the way they came). (meadow.js walks the same
  // path to keep it clear of the fox, the girl and the lens: change one, change the other.)
  float air = max(iPos.w - uSettle, 0.0);
  float low = smoothstep(0.0, 0.8, air);
  vAir = low;
  float sink = 0.5 + 0.4 * fract(seed * 5.31), glide = 0.7 + 0.9 * fract(seed * 9.17);
  vec3 off = vec3(-0.86 * glide * air, sink * air, -0.51 * glide * air);
  off.xz += vec2(-0.51, 0.86) * (0.17 * sin(2.3 * air + a * 5.0) * low + 0.35 * (fract(seed * 17.3) - 0.5) * air);
  off.y += 0.045 * (1.0 - cos(4.6 * air + a * 10.0)) * low;
  #ifdef SHADOW
  // Its shadow lies on the ground under it, not where it will come to rest, and
  // gathers only over the last hand's breadth of the way down.
  vP = iPos.xyz + vec3(q.x, h + dot(iSlope.xy, q), q.y) * iPetal.y * (1.0 - smoothstep(0.02, 0.13, off.y));
  vP.xz += off.xz;
  vP.y += dot(iSlope.xy, off.xz);
  #else
  float span = 2.6 + 2.0 * fract(seed * 7.13);
  float shown = 1.0 - smoothstep(span - 0.45, span, air);
  // (none was let come this close to the lens on its way down; one going back up, with
  // the viewer further back by then, gives way before it gets there)
  shown *= smoothstep(0.9, 1.5, distance(iPos.xyz + off, cameraPosition));
  vec3 leaf = vec3(q.x, h + dot(iSlope.xy, q) * (1.0 - low), q.y) * iPetal.y * shown;
  vec3 axis = normalize(vec3(cos(a * 3.0), 0.3, sin(a * 3.0)));
  leaf = turned(leaf, axis, (1.1 + 1.6 * fract(seed * 3.71)) * air + 0.8 * sin(3.3 * air + a) * low);
  vP = iPos.xyz + leaf + off;
  #endif
  #else
  float lift = smoothstep(iPos.w - 0.06, iPos.w + 0.08, uFilm);
  float rest = mix(iPetal.z,1.,smoothstep(iPos.w-.58,iPos.w-.075,uFilm));
  vP = iPos.xyz + vec3(q.x, h + dot(iSlope.xy, q), q.y) * iPetal.y * rest * (1.0 - lift);
  float roll = smoothstep(iPos.w - 0.21, iPos.w - 0.015, uFilm);
  vP.xz += iSlope.zw * (1.0 - roll);
  #ifndef SHADOW
  vP.y += 0.048 * lift + length(iSlope.zw) * 0.17 * roll;
  #endif
  #endif
  vPetal = vec4(u,t,seed,iPetal.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}
`;

const litterFragment = /* glsl */ `
centroid varying vec4 vPetal;
centroid varying vec3 vP;
centroid varying float vCup;
#ifdef SETTLE
centroid varying float vAir;
#endif
${HILL}
${SUN}
${PETAL}
void main() {
  float u = vPetal.x, t = vPetal.y, seed = vPetal.z;
  // A petal smaller than a pixel may have no slope to take a normal from (and no
  // number comes of normalizing nothing): such a one faces up.
  vec3 facet = cross(dFdx(vP),dFdy(vP));
  float steep = dot(facet,facet);
  vec3 n = steep > 1e-20 ? facet * inversesqrt(steep) : vec3(0.0,1.0,0.0);
  vec3 V = normalize(cameraPosition-vP);
  float light = sunlight(vP,n,visibility(meadow(vP.xz),0.041));
  vec3 skin = tissue(u,t,seed);
  float edge = fringe(u,t);
  float shine = smoothstep(-0.08, 0.78, dot(n,uBeam)) * light;
  vec3 c = mix(vec3(0.82, 0.156, 0.244), vec3(0.86, 0.027, 0.065), vPetal.w);
  c *= (0.58 + 0.41 * seed) * (0.34 + 0.61 * t + 0.24 * u*u);
  c *= 0.44 + 0.78 * smoothstep(-0.68, 0.49, dot(n,uBeam));
  // A cupped petal is deeper in colour down in its hollow, where it sees less sky
  // and lies in its own shade, and paler out on its raised lip.
  float lip = smoothstep(0.25, 1.0, max(abs(u), abs(2.0 * t - 1.0)));
  float deep = clamp((vCup - 0.6) / 2.5, 0.0, 1.0);
  c *= mix(1.0, 0.5 + 0.8 * lip, 0.35 + 0.65 * deep);
  // The sky lies on it like on silk, most where it is seen aslant.
  float graze = pow(1.0 - clamp(dot(n,V),0.0,1.0), 2.0);
  c += vec3(0.115,0.058,0.082) * (0.3 + 0.7 * n.y) * (0.22 + graze) * (0.55 + 0.45 * skin.g);
  c += vec3(1.34, 0.31, 0.105) * (shine * (0.46 + t) + edge * (0.127 + 0.62 * light));
  // the low sun through a lip that stands up into it
  c += vec3(1.5, 0.3, 0.16) * light * lip * deep * smoothstep(0.0, 0.7, dot(-V, uBeam)) * 0.5;
  #ifdef SETTLE
  // On its way down it is a thin thing in the air: seen against the low sun, the light
  // comes through it, as it does through the storm's petals. Lying down, it is litter.
  c += vec3(0.95, 0.26, 0.13) * light * vAir * smoothstep(0.05, 0.75, -dot(n, uBeam)) * (0.35 + 0.65 * t);
  #endif
  c *= 0.69 + 0.56 * skin.g - 0.34 * skin.r;
  gl_FragColor = vec4(applyHaze(c,vP,cameraPosition,uSunDir), 2.0);
}
`;

export function meadowMaterials({ sunDir, time, scale, film, settle, extent }) {
  const uniforms = { uSunDir: { value: sunDir }, uTime: time, uScale: scale, uFilm: film, uSettle: settle, uGust: GUST,
    uLaggedWind: { value: 0 }, uHill: { value: null }, uExtent: { value: extent }, uSkin: { value: petalSkin() },
    uEye: { value: new THREE.Vector3() }, uDepth: { value: null }, uLightVP: { value: null }, uBeam: { value: null } };
  const make = (vertexShader, fragmentShader, defines = {}, alphaToCoverage = false) => new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms, vertexShader, fragmentShader, defines, alphaToCoverage,
  });
  const shadow = `centroid varying vec4 vPetal;
    void main() {
      float edge = max(abs(vPetal.x), abs(vPetal.y * 2.0 - 1.0));
      gl_FragColor = vec4(0.009, 0.004, 0.007, 0.78 * (1.0 - smoothstep(0.39, 1.0, edge)));
    }`;
  const decal = (defines) => Object.assign(make(litterVertex, shadow, defines), { transparent: true, depthWrite: false, forceSinglePass: true });
  const shade = decal({ SHADOW: 1 });
  const bloom = make(sway + PATCH + HILL + flowerVertex, HILL + SUN + flowerFragment, { MESH: 1 });
  // The strips of a plume give up coverage where they are thinner than a pixel, and
  // the alpha that says so must not be written over the mark the ground left there
  // (2 in alpha: meadowSun.js reads it to know the hill). So they write colour only.
  const strands = make(stemVertex, stemFragment, {}, true);
  Object.assign(strands, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  return {
    cliff: make(groundVertex, groundFragment, { CLIFF: 1 }),
    earth: make(groundVertex, groundFragment), stone: make(groundVertex, groundFragment, { STONE: 1 }),
    coarse: make(grassVertex, grassFragment, { COARSE: 1 }),
    simple: make(grassVertex, grassFragment), folded: make(grassVertex, grassFragment, { FOLDED: 1 }),
    close: bloom, hero: bloom, distant: bloom, far: make(sway + PATCH + HILL + flowerVertex, HILL + flowerFragment, {}, true),
    stems: make(stemVertex, stemFragment), strands, moss: make(mossVertex, mossFragment),
    shade,
    fallen: make(litterVertex, litterFragment),
    settling: make(litterVertex, litterFragment, { SETTLE: 1 }), settlingShade: decal({ SHADOW: 1, SETTLE: 1 }),
  };
}
