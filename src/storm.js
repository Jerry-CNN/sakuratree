import * as THREE from 'three';
import { mulberry32, noise2 } from './noise.js';
import { HAZE } from './materials.js';
import { petalGeometry } from './atmosphere.js';
import { FILM, VORTEX, SPIRAL_SIDE, SPIRAL_WIDTH, STAND, EYE, SHED_END, RETURN_T, RETURN_SPEED as SWEEP, RISE_T, RISE_START, TURN_T, RELEASE_T, RISE_SPEED, RISE_FROM, PRE_GAP, windAt, backAt, liftAt, riseAt, swirlAt, frontArrival, preArrival, viewerAt } from './film.js';

// The petals the gust tears off the tree in the film. Each one starts on a real
// blossom of the crown, which is gone from the crown from that moment (`leave`: the
// time each blossom lets go, if it does), so the tree thins as the air fills.
//
// They are not the only ones. The same gust lifts the fallen petals out of the grass
// and strips the flowers on the hill (the `field`), so that the air is full at every
// height, from the ground to the top of the crown, and as far as can be seen.
//
// It is one wind throughout. It crosses the hill and carries them past the viewer, and
// dies. A gust comes back the other way, up off the sea: whatever is still in the air it
// turns round and throws upward. The loose petals lift in its wake, gather speed briefly,
// then drift apart to reveal the first bend above the sunset.
// Then that air begins to turn. A ribbon climbs in widening loops out past the brink;
// the rest are carried on up round the outside of it, and away.
//
// The air is a formula; the petals follow it with a little lag, stepped at a fixed
// rate from the start of the film, so the same frame always comes out the same.

const GX0 = -64, GZ0 = -48, GC = 0.5, GW = 250, GH = 134;
const WX = 0.86, WZ = 0.51;
const STEP = 1 / 60;
// The gust that comes back: how fast it crosses the hill (metres a second), and how far down
// the wind it still reaches the crossing flight (the rest has gone, and coasts on).
const FAR_X = 55, FAR_Z = 22;
// Both counts are fractions of the hill's petals. Keep the first gust independent
// of the smaller supply needed to carry the sky through the short, gentler climb.
const WELL = 0.37, WELL_BURST = 0.0348, WELL_REACH = 52;
// The rising air turns about the place the spiral will stand (film.js `swirlAt`): at this
// pace (metres a second) SPIN_R from it, as one body inside that and falling away outside.
const SPIN_PACE = 7.5, SPIN_R = 18;
const swirl = (d) => SPIN_PACE * (d < SPIN_R ? 1 / SPIN_R : Math.pow(SPIN_R / d, 1.5) / d); // radians a second
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// A single banked streamline, in metres across, above and offshore of
// the brink. The low end runs back from the sun into the lee of the
// crown. Successive bends reach farther offshore, then come towards us.
// Tabulate the spline once. Workers and the visible slipstream use the
// same centreline, independently of frame rate and of the actual camera.
const STEPS = 64;
const centreline = (() => {
  const knots = [
    [12.5, 2.85, 28], [8, 3.85, 27], [1.5, 5.1, 26], [-4.9, 7.0, 25],
    [-2.7, 6.7, 22], [5.1, 6.5, 21], [13.2, 7.7, 21.8], [17.4, 9.9, 24],
    [13.2, 14.9, 28], [4.1, 15.8, 31], [-4.6, 12.4, 30], [-7.4, 9.5, 27],
    [-.3, 8.2, 23.5], [10.2, 8.1, 21.5], [18.4, 10.9, 21.8], [22.2, 15.1, 24],
    [17.7, 21.8, 28], [7.7, 24.9, 31], [-3.9, 22, 30], [-9.6, 16.1, 26],
    [-2.2, 12.6, 21], [9.6, 12.2, 19], [20.6, 14.4, 19.6], [27.9, 19.7, 21.2],
    [27, 25.3, 24], [17.7, 30.4, 26], [4, 33, 28], [-7, 30.4, 26],
    [-4.7, 28.7, 23], [8, 30, 20], [24, 35, 19], [38, 39, 18],
  ];
  const curve = new THREE.CatmullRomCurve3(knots.map(p => new THREE.Vector3(...p)), false, 'catmullrom');
  const last = STEPS * (knots.length - 1), point = new THREE.Vector3();
  const table = new Float32Array(3 * (last + 1));
  for (let j = 0; j <= last; j++) curve.getPoint(j / last, point).toArray(table, 3*j);
  return table;
})();

function plume(out, path, age, opening, turned) {
  const t = Math.max(0, Math.min(centreline.length/3 - 1.001, path*STEPS));
  const i = Math.floor(t)*3, f = t - Math.floor(t);
  const across = centreline[i] + (centreline[i+3]-centreline[i])*f;
  const level = centreline[i+1] + (centreline[i+4]-centreline[i+1])*f;
  const offshore = centreline[i+2] + (centreline[i+5]-centreline[i+2])*f;
  const bank = smooth(1, 8, path);
  const billow = Math.sin(path*.87 - turned*.66);
  const u = SPIRAL_SIDE + SPIRAL_WIDTH*across*(.82 + .18*opening) + bank*(.58*billow + .25*Math.sin(2.31*path-.48*turned));
  const d = offshore + bank*(1.18*Math.cos(.55*path+.47*turned) - .92*opening);
  out[0] = STAND.x + .9877*u + .1564*d;
  out[2] = STAND.z + .1564*u - .9877*d;
  // Keep the previous lift and opening pitch, over a banked rather
  // than a planar turn. The incoming tail stays close to the horizon.
  out[1] = level + bank*(.61*(age-5) + .205*(opening-.84)*path + .46*billow)
    + .19*Math.sin(1.7*path + .56*turned);
}

// The elapsed turn at each frame, shared by the fine strokes of wind and
// the one petal that leaves the near curve to tumble back to the hill.
const turnClock = (() => {
  const clock = new Float64Array(FILM.duration * FILM.fps + 1);
  for (let n = 1; n < clock.length; n++) {
    const w = windAt(n*STEP);
    clock[n] = clock[n-1] + w.speed*w.vortex*STEP;
  }
  return clock;
})();

// Faint streamers in the spaces between the moving petals. Each is a
// short length of the same 3D curve with its own cross-current and taper.
function windSilk(parent) {
  const rand = mulberry32(671);
  const count = 21, steps = 64;
  const strokes = [], indices = [];
  const position = new THREE.BufferAttribute(new Float32Array(count*(steps+1)*6), 3);
  const shade = new THREE.BufferAttribute(new Float32Array(position.count*3), 3);
  for (let k = 0; k < count; k++) {
    const width = .50+.94*rand();
    const offset = (rand()+rand()-1)*3.3;
    const phase = 6.28*rand();
    strokes.push({ from: 22*(k+rand())/count-5, length: 3+4*rand(), offset, phase, width });
    for (let j = 0; j <= steps; j++) {
      const u = j/steps, a = (k*(steps+1)+j)*2;
      const opacity = .062*Math.pow(Math.sin(Math.PI*u), 1.6);
      shade.setXYZ(a, -1, opacity, phase+u*11);
      shade.setXYZ(a+1, 1, opacity, phase+u*11);
      if (j) indices.push(a-2,a-1,a,a,a-1,a+1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute('position',position.setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('stroke',shade);
  const light = { value: 0 };
  const dust = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { uLight: light }, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec3 stroke;
      varying vec4 vStroke;
      void main() {
        vStroke = vec4(stroke, position.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uLight;
      varying vec4 vStroke;
      void main() {
        vec3 tint = mix(vec3(1.76,.52,.11),vec3(.81,.115,.19),smoothstep(5.,21.,vStroke.w));
        float u = vStroke.z, v = vStroke.x;
        float fold = v + .18*sin(u+v*2.) + .11*sin(1.8*u-v*3.);
        float wash = (1.-smoothstep(.28,1.,abs(v)))*exp(-3.7*fold*fold);
        float fibres = .8+.13*sin(19.*fold+.68*u)+.07*sin(31.*v-1.5*u);
        gl_FragColor = vec4(tint, uLight*vStroke.y*wash*fibres);
      }`,
  }));
  dust.frustumCulled = false;
  dust.renderOrder = 3;
  parent.add(dust);
  const p = new Float64Array(3);
  return (T) => {
    light.value = smooth(TURN_T+1.6,TURN_T+5.2,T)*(1-smooth(RELEASE_T-.25,RELEASE_T+3.05,T));
    dust.visible = light.value > 0;
    if (!dust.visible) return;
    const turned = turnClock[Math.round(T*FILM.fps)], age = Math.max(0,turned-.33);
    const opening = smooth(TURN_T+.5, RELEASE_T, T-.35);
    let n = 0;
    for (const s of strokes) {
      for (let j = 0; j <= steps; j++) {
        const u = j/steps, path = s.from + u*s.length + .61*age;
        plume(p,path,age,opening,age);
        const d = s.phase+.81*path-.46*age;
        const w = s.width*(.77+.24*Math.sin(d*1.4)+.19*Math.cos(13*u+s.phase))*smooth(0,2,path);
        const y = p[1] + (s.offset + .82*Math.sin(d)+.32*Math.sin(d*2.1+u*3))*smooth(0,6,path);
        const x = p[0] + .69*Math.cos(d), z = p[2]+.74*s.offset;
        position.setXYZ(n++, x,y-w,z);
        position.setXYZ(n++, x,y+w,z);
      }
    }
    position.needsUpdate = true;
  };
}

// A smooth curve through keys [time, value] that never overshoots them (a monotone cubic),
// at rest at both ends.
function eased(keys) {
  const n = keys.length, h = [], d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n-1; i++) { h[i] = keys[i+1][0]-keys[i][0]; d[i] = (keys[i+1][1]-keys[i][1])/h[i]; }
  for (let i = 1; i < n-1; i++) {
    if (d[i-1]*d[i] > 0) m[i] = 3*(h[i-1]+h[i]) / ((2*h[i]+h[i-1])/d[i-1] + (h[i]+2*h[i-1])/d[i]);
  }
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n-1][0]) return keys[n-1][1];
    let i = 0;
    while (t > keys[i+1][0]) i++;
    const u = (t-keys[i][0])/h[i], u2 = u*u, u3 = u2*u;
    return (2*u3-3*u2+1)*keys[i][1] + (u3-2*u2+u)*h[i]*m[i] + (3*u2-2*u3)*keys[i+1][1] + (u3-u2)*h[i]*m[i+1];
  };
}

// The petal that comes down to her hand takes the sun as it turns over above her fingertip.
// CATCH_FLIP: seconds from the moment it is nearest, and how far its face is turned from
// square-on to the sun (degrees, about its long axis; 180 is square-on again, the other
// way up). Half way down it turns over once, slowly; it comes in thin, turns over through
// square just as it arrives, and goes off still turning.
// CATCH_LOBE: how closely the light keeps to square-on (higher: a shorter flash).
// CATCH_AWAY: the share of that light its chance glints get on the way down and on the way off.
// CATCH_REACH: half the width of the glow round it, in metres.
const CATCH_FLIP = [[-3.3, 236], [-2.3, 226], [-1.75, 180], [-1.25, 100], [-.66, 52], [-.38, 45], [-.14, 15], [-.02, 0], [.10, -15], [.32, -64], [.8, -122], [1.9, -200]];
const CATCH_LOBE = 14, CATCH_AWAY = .3, CATCH_REACH = .52;

// One cupped petal comes loose from the first bend. The wind brings it
// back across the sea and dies down at the shelf, just out of reach.
// World-space positions throughout, including the return to the high air.
// `CATCH` is how strongly it takes the light there (1 as the film has it; 0 is the
// petal of cut 40, which lay face-on all the way in and never lit up).
export function createReachPetal(tip, sunDir, CATCH = 1) {
  const bend = (dt, path) => {
    const t = RELEASE_T + dt, age = turnClock[Math.round(t * FILM.fps)];
    const p = [];
    plume(p, path, age, smooth(TURN_T+.5, RELEASE_T, t), age);
    return [dt, ...p];
  };
  const near = (dt, x, y, z) => [dt, tip.x+x, tip.y+y, tip.z+z];
  const knots = [
    bend(-5.95, 4.3), bend(-5.33, 4.9),
    [-4.62, 18.9, 5.75, -12.6], [-3.73, 16.6, 4.75, -8.7],
    [-3.02, 11.6, 3.78, -5.7], [-2.28, 7.4, 3.15, -2.5],
    near(-1.58, 1.07, .79, -2.36), near(-.96, .75, .39, -.94),
    near(-.50, .38, .23, -.33), near(-.23, .085, .125, -.084),
    near(-.11, .018, .100, -.031), near(0, .004, .092, -.010),
    near(.15, .054, .149, -.030),
    near(.47, .43, .44, -.22), near(1.16, 1.67, 1.14, -.63),
    near(1.81, 2.12, 1.85, -1.38), near(2.65, 1.41, 2.65, -3.10),
    [3.9, 4.11, 5.8, -4.81], [5.3, 1.28, 6.44, -9.57],
    [7.6, -4.38, 6.04, -16.55],
  ];
  const curve = new THREE.CubicInterpolant(knots.map(k => k[0]), knots.flatMap(k => k.slice(1)), 3);
  const opacity = { value: 0 }, catchLight = { value: 0 }, face = new THREE.Vector3(0, 0, 1);
  const mesh = new THREE.Mesh(petalGeometry(12, 16), new THREE.ShaderMaterial({
    uniforms: { uSunDir: { value: sunDir }, uOpacity: opacity, uCatch: catchLight, uFace: { value: face } },
    side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true,
    vertexShader: /* glsl */ `
      varying vec3 vN, vPoint;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vN = mat3(modelMatrix)*normal;
        vPoint = (modelMatrix*vec4(position,1.)).xyz;
        gl_Position = projectionMatrix*viewMatrix*vec4(vPoint,1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN, vPoint;
      varying vec2 vUv;
      uniform vec3 uSunDir, uFace;
      uniform float uOpacity, uCatch;
      ${HAZE}
      void main() {
        vec3 n = normalize(vN);
        float lit = abs(dot(n,uSunDir));
        float rim = smoothstep(.6,1.,vUv.y) + .55*smoothstep(.26,.50,abs(vUv.x-.5));
        vec3 blush = mix(vec3(.67,.025,.069), vec3(2.48,.42,.54), smoothstep(.03,.82,vUv.y));
        vec3 c = blush*(.53+.61*lit) + vec3(1.64,.83,.38)*rim*(.41+.59*lit);
        c *= 1.-.15*exp(-abs(vUv.x-.5)*38.)*(1.-vUv.y);
        // The low sun comes through wherever the cup lies square to it: a band of
        // gold that crosses the petal as it turns over, seen from the far side.
        // (The cup is deep: by its own normals only a strip would light at a time, so they
        // are drawn most of the way to the face of the whole petal.)
        float square = abs(dot(normalize(mix(n,uFace,.72)),uSunDir));
        float through = smoothstep(.35,.9,dot(normalize(vPoint-cameraPosition),uSunDir));
        c += vec3(5.6,2.75,.62)*pow(square,${CATCH_LOBE.toFixed(1)})*through*uCatch*(.55+.45*smoothstep(.0,.5,vUv.y));
        gl_FragColor = vec4(applyHaze(c,vPoint,cameraPosition,uSunDir),uOpacity);
      }`,
  }));
  mesh.scale.setScalar(.069);
  mesh.renderOrder = 5;
  // The light it throws when it catches the sun: a small soft glow round it, facing the lens,
  // as wide in the world wherever the petal is (so it is smaller on screen the further off).
  // It is added to the colour only. The frame's alpha is left as it is: there the meadow
  // marks its own pixels for the film's first pass (meadowSun.js), and light added to alpha
  // would mark the sky behind the petal as grass.
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { uGlow: { value: 0 }, uSunDir: { value: sunDir } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      varying vec3 vPoint;
      void main() {
        vAt = position.xy;
        vPoint = modelMatrix[3].xyz;
        vec4 centre = viewMatrix*vec4(vPoint,1.);
        gl_Position = projectionMatrix*(centre + vec4(position.xy*${CATCH_REACH.toFixed(2)},0.,0.));
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vAt;
      varying vec3 vPoint;
      uniform float uGlow;
      uniform vec3 uSunDir;
      void main() {
        float r = length(vAt);
        // a bright heart the size of the petal, and a wide faint skirt that reaches zero at the edge
        float light = .42*exp(-r*r*70.) + .24*exp(-r*r*13.) + .075*exp(-r*3.4);
        light *= 1.-smoothstep(.72,1.,r);
        float through = smoothstep(.35,.9,dot(normalize(vPoint-cameraPosition),uSunDir));
        gl_FragColor = vec4(vec3(2.9,1.55,.46)*light*through*uGlow, 0.);
      }`,
  }));
  glow.renderOrder = 5;
  glow.frustumCulled = false;
  mesh.add(glow);

  // How it lies in the air. Far from her hand it tumbles as it always did. Coming down to
  // her it slips in thin, its face turned from the sun; in the lull over her fingertip it
  // turns over once about its long axis (`flip`, degrees from square to the sun), and at the
  // moment it is nearest its face passes square to the low sun and takes the light; then the
  // gust has it, still turning. `square` is that pose: the old one at the fingertip, brought
  // exactly face-on to the sun (which is where the viewer stands too, looking through it).
  const tumble = (t, e) => {
    const turn = 1 - smooth(-2.4,-.32,t) + smooth(.06,1.17,t);
    return e.set(.28 + (.27+.83*turn)*Math.sin(3.6*t+.32),
      -.4 + (.38+.87*turn)*Math.sin(2.83*t-.32),
      -.96 + .61*Math.sin(3.04*t) + turn*(1.8*t), 'YXZ');
  };
  const euler = new THREE.Euler(), loose = new THREE.Quaternion(), held = new THREE.Quaternion(), about = new THREE.Quaternion();
  const LONG = new THREE.Vector3(0, 1, 0), ACROSS = new THREE.Vector3(1, 0, 0);
  const square = new THREE.Quaternion().setFromEuler(tumble(-.02, euler));
  square.premultiply(new THREE.Quaternion().setFromUnitVectors(face.set(0, 0, 1).applyQuaternion(square), sunDir.clone().negate()));
  const flip = eased(CATCH_FLIP);
  function update(T) {
    const t = T - RELEASE_T;
    opacity.value = smooth(-5.95,-5.36,t) * (1-smooth(5.7,7.6,t));
    mesh.visible = opacity.value > 0;
    if (!mesh.visible) return;
    mesh.position.fromArray(curve.evaluate(t));
    // The cup rocks from side to side and spins edge-on as it accelerates away.
    loose.setFromEuler(tumble(t, euler));
    const hold = CATCH > 0 ? smooth(-3.3,-2.2,t) * (1-smooth(.5,1.9,t)) : 0;
    if (hold > 0) {
      held.copy(square)
        .multiply(about.setFromAxisAngle(LONG, flip(t)*Math.PI/180))
        .multiply(about.setFromAxisAngle(ACROSS, .07*Math.sin(5.1*t+.4)));
      loose.slerp(held, hold);
    }
    mesh.quaternion.copy(loose);
    // What it throws back: how square its face is to the sun, and how far along its way it is.
    // On the way down and on the way off it only glints; over her fingertip it is full.
    const lit = Math.abs(face.set(0, 0, 1).applyQuaternion(loose).dot(sunDir));
    const full = smooth(-1.1,-.3,t) * (1-smooth(.22,.7,t));
    catchLight.value = CATCH * (CATCH_AWAY + (1-CATCH_AWAY)*full);
    glow.material.uniforms.uGlow.value = catchLight.value * Math.pow(lit, CATCH_LOBE) * opacity.value;
  }
  return { mesh, update };
}

// A handful of petals very close to the lens. Each follows an arc from
// one edge of a corner to the next. The soft silhouette lives *inside*
// the quad: a turning 3D cup would cut off its own blur at grazing angles.
function lensPetals(parent) {
  // Start (seconds after the air begins to turn), duration, entry / control / exit
  // in frame fractions (top down), half-length in frame heights, initial roll and
  // change in roll.
  const arcs = [
    [2.36, 1.06, .109,1.07, .080,.913, -.05,.923, .050, 2.9,-1.04],
    [3.53,  .86, 1.05,.137, .967,.159, .869,-.07, .037,  .3, 1.10],
    [4.55, 1.29, .852,1.08, .934,.891, 1.06,.864, .062, 1.4,-1.34],
    [5.13,  .93, -.05,.164, .047,.095, .129,-.06, .042, 2.7, 1.28],
    [5.73, 1.17, .157,1.08, .045,.951, -.06,.891, .059, 2.1, 1.36],
    [6.86,  .81, 1.04,.146, .901,.089, .871,-.06, .034,  .8, 1.23],
    [7.34, 1.32, .887,1.08, .968,.965, 1.06,.819, .056, -.5, 1.73],
    [8.11,  .94, -.05,.112, .054,.121, .141,-.07, .041, 1.1,-1.26],
    [8.73, 1.12, .131,1.08, .062,.934, -.05,.905, .053, 2.4, 1.19],
    [9.31,  .88, 1.05,.171, .948,.118, .862,-.07, .038,  .5,-1.31],
  ];
  const quad = new THREE.PlaneGeometry(2, 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.attributes.position);
  const pose = new THREE.InstancedBufferAttribute(new Float32Array(arcs.length * 4), 4);
  g.setAttribute('pose', pose.setUsage(THREE.DynamicDrawUsage));
  const lens = new THREE.Mesh(g, new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, transparent: true,
    vertexShader: /* glsl */ `
      attribute vec4 pose;
      varying vec2 vPetal;
      varying float vTurn;
      void main() {
        float c = cos(pose.w), s = sin(pose.w);
        vTurn = cos(2.3*pose.w);
        vPetal = position.xy * 1.45;
        vec2 p = mat2(c,s,-s,c) * (vPetal * vec2(1.,.86+.14*vTurn));
        p.x *= projectionMatrix[0][0] / projectionMatrix[1][1];
        gl_Position = vec4(pose.xy + p * (2.*pose.z), 0., 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vPetal;
      varying float vTurn;
      void main() {
        float x = vPetal.x;
        float y = vPetal.y - .18*vTurn*(1.-x*x);
        // A tapered base and a small cleft between the two rounded lobes.
        float tip = .19*exp(-42.*y*y)*smoothstep(.48,.91,x);
        float d = length(vec2(x+tip, y/(.51+.19*x))) - 1.;
        float alpha = 1.-smoothstep(-.32,.33,d);
        vec3 tint = mix(vec3(.71,.091,.18),vec3(1.92,.57,.42),
                        smoothstep(-.77,.94,x-.46*y));
        gl_FragColor = vec4(tint, (.50+.07*vTurn)*alpha);
      }`,
  }));
  lens.renderOrder = 6;
  lens.frustumCulled = false;
  parent.add(lens);
  return T => {
    let n = 0;
    for (const [start, life, x0,y0, x1,y1, x2,y2, size, roll, spin] of arcs) {
      const u = (T-TURN_T-start)/life;
      if (u <= 0 || u >= 1) continue;
      const v = 1-u;
      const x = v*v*x0 + 2*u*v*x1 + u*u*x2;
      const y = v*v*y0 + 2*u*v*y1 + u*u*y2;
      pose.setXYZW(n++, 2*x-1, 1-2*y, size*(.8+.2*Math.sin(Math.PI*u)), roll+spin*u);
    }
    g.instanceCount = n;
    lens.visible = n > 0;
    pose.needsUpdate = lens.visible;
  };
}

const VERT = /* glsl */ `
  attribute vec4 iPos; // xyz, size (0 until it is in the air)
  attribute vec3 iVel;
  attribute float iBand; // distance along the spiral, or -1 for a loose petal
  attribute vec4 iRnd;
  attribute float iWild;
  uniform float uTime, uShutter, uSoft;
  uniform vec3 uSunDir, uCrown, uCrownR, uTree;
  uniform vec2 uWhirl;
  uniform float uSwarm, uReturn, uRibbon, uCross;
  uniform float uFan, uDiffuse;
  uniform vec3 uEye;
  attribute float iCurrent;
  varying vec3 vN;
  varying vec3 vWPos;
  varying vec4 vRand;
  varying float vWild;
  varying vec2 vLocal;
  varying float vShade;
  varying float vAlpha;
  varying vec3 vBand;
  varying float vSmear;
  mat3 rotAxis(vec3 a, float ang) {
    float s = sin(ang), c = cos(ang), o = 1.0 - c;
    return mat3(o * a.x * a.x + c, o * a.x * a.y + a.z * s, o * a.z * a.x - a.y * s,
                o * a.x * a.y - a.z * s, o * a.y * a.y + c, o * a.y * a.z + a.x * s,
                o * a.z * a.x + a.y * s, o * a.y * a.z - a.x * s, o * a.z * a.z + c);
  }
  void main() {
    vec3 c = iPos.xyz;
    // Split a fraction of the high sheet off into a rolling side current.
    // The bend is common to neighbours. Its displacement goes to zero
    // before the return, without feeding back into the integrated wind.
    if (uFan > 0. && uSoft == 0.) {
      vec3 delta = c-uEye;
      float r = max(1., length(delta.xz));
      float high = smoothstep(.21,.36,delta.y/r);
      float wave = 6.4*delta.x/r - 1.57*uTime;
      float fringe = 1.-smoothstep(.24,.36,iRnd.x);
      float branch = mix(.064+.041*sin(wave), -.134+.049*sin(wave+1.2), high);
      float scatter = .039*(iRnd.y+iRnd.z-1.);
      c.y += uFan * r * smoothstep(0.,1.35,delta.y) * (fringe*branch+scatter);
    }
    float ph = iRnd.y * 6.2831;
    vec3 axis = normalize(vec3(iRnd.z - 0.5, iRnd.w - 0.5, iRnd.x - 0.5) + 0.001);
    mat3 R = rotAxis(axis, uTime * (2.2 + iRnd.z * 4.6) + ph);
    float s = mix(0.034, 0.074, iRnd.w * iRnd.w) + 0.05 * step(0.93, iRnd.z);
    float member = step(0.0, iBand) * (1.0 - uSoft);
    float band = member * uSwarm;

    // Use the original ribbon's brush sizes at its working distance.
    // Give them a world size so they recede with perspective when carried away.
    vec2 sight = normalize(uWhirl - cameraPosition.xz);
    vec2 rel = c.xz - uWhirl;
    float front = smoothstep(-4.0, 4.0, -dot(sight, rel));
    float fold = dot(vec2(-sight.y, sight.x), rel) / max(5.1 + 0.46 * iBand, 1.0);
    float flash = .52+.48*sin(iBand*.73+fold*1.8-uTime*.71);
    float sunlit = (1.-smoothstep(2.,8.2,iBand))*(.26+.57*flash);
    float flashLight = (.26+.74*flash)*smoothstep(.4,1.16,fold)*(1.-smoothstep(12.,24.,iBand));
    float curl = .5+.5*cos(.7854*(iBand-7.4));
    vBand = vec3(band, front, mix(flashLight, max(sunlit, flashLight*.38+.38*curl*curl*(.38+.62*flash)), uRibbon));
    float size = 1.45 + 3.5 * iRnd.w * iRnd.w + 3.4 * step(0.91, iRnd.z);
    size *= mix(.81, mix(.74,1.,smoothstep(5.,15.,iBand)), band);
    float ribbonSize = size * mix(1.,mix(.74,1.16,front),band) * .029;
    ribbonSize *= 1. + uRibbon*band*(1.39-1.32*front+.17*flash);
    // The same petals can be followed out through the turn. Let the
    // larger ones in the return current read well before it winds up.
    float returning = uReturn * step(.5,iCurrent);
    float loose = step(1.5,iCurrent)*(1.-step(2.5,iCurrent));
    float brush = mix(ribbonSize, .70*size*.029, loose);
    // A few broad petals stay on the sheltered side of the wake.
    brush *= 1.+.31*step(2.5,iCurrent);
    s = mix(s, max(s, brush), returning);
    // (Loose in the air a petal is drawn inside its cup, and is the smaller for it. The
    // ones followed back into the spiral make up the difference on the way.)
    s *= 1. + .21*returning*(1.-band);
    s *= 1. + .54*uRibbon*uSoft;
    float fade = iPos.w;
    // Spread the very small bright marks across a little more paper.
    float diffuse = uDiffuse*band*smoothstep(2.,7.,iBand)*(1.-smoothstep(.08,.26,s));
    s *= 1.+.09*diffuse;
    // Limit the whole streak by its depth, including the shutter travel. Even
    // a petal coming straight at the eye is gone well before the near plane.
    float depth = -(viewMatrix * vec4(c, 1.0)).z;
    fade *= mix(smoothstep(1.35, 3.3, depth), smoothstep(0.55, 1.25, depth), uSoft);
    vec3 o = R * (position * s);
    float passing = uCross*(1.-uSoft)*(1.-smoothstep(5.,14.,depth))*smoothstep(.68,.94,iRnd.y);
    vec3 travel = iVel * uShutter * (1.0 + band * (.72+1.32*uRibbon) * step(.72,iRnd.y) + 1.17*passing);
    // A short exposure, capped relative to the cup. Leave the soft
    // close passes free to streak across the lens.
    travel *= mix(min(1.,s*(.88+1.36*passing+.45*band)/max(.0001,length(travel))),1.,uSoft);
    float len = length(travel);
    if (len > 1e-5) o += travel * clamp(dot(o, travel / len) / s, -0.5, 0.5);
    vSmear = len / max(s, 1e-4);
    float extent = mix(0.044, 0.094, uSoft) * max(depth, 0.0);
    o *= fade * min(1.0, extent / (0.85 * s + 0.5 * len));
    vec3 wp = c + o;
    vLocal = position.xy;
    vN = R * normal;
    vWPos = wp;
    vRand = iRnd;
    vWild = iWild;
    // the low sun does not reach behind the crown, nor down the near side of the hill
    vec3 q = (c - uCrown) / uCrownR, d = uSunDir / uCrownR;
    float behind = smoothstep(0.7, 1.15, length(q + d * max(-dot(q, d) / dot(d, d), 0.0)));
    float hill = max(smoothstep(1.8, 3.6, c.y), smoothstep(1.0, 8.0, dot(c.xz - uTree.xz, normalize(uSunDir.xz))));
    vShade = behind * hill;
    // and the petals shade one another: the side of the swarm away from the sun is the dimmer
    vShade *= mix(1.0, mix(0.75, 1.0, smoothstep(-20.0, 10.0, dot(c.xz - uWhirl, normalize(uSunDir.xz)))), uSwarm * (1.0 - smoothstep(44.0, 62.0, distance(c.xz, uWhirl))));
    vAlpha = min(1.0, fade)*(1.-.26*passing)*(1.-.38*diffuse);
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }`;

const FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uSunDir;
  uniform float uSoft, uRibbon;
  varying vec3 vN;
  varying vec3 vWPos;
  varying vec4 vRand;
  varying float vWild;
  varying vec2 vLocal;
  varying float vShade;
  varying float vAlpha;
  varying vec3 vBand;
  varying float vSmear;
  ${HAZE}
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(cameraPosition - vWPos);
    float facing = abs(dot(n, uSunDir));
    // thin petals glow when the sun is behind them
    float sd = max(dot(-v, uSunDir), 0.0);
    float through = sd * sd;
    float L = 0.22 + 0.6 * facing + 0.5 * through * (1.0 - facing * 0.5);
    L *= mix(0.3, 1.0, vShade);
    // (the ones by the lens are a blur of colour, never a dark smudge)
    L = mix(L, max(L, 0.62), uSoft);
    // cherry pink, from plum in the shade to almost white in the light; they only
    // burn gold where they are seen against the sun itself
    vec3 deep = mix(vec3(0.2, 0.05, 0.16), vec3(0.42, 0.05, 0.12), vShade);
    vec3 pink = vec3(1.55, 0.36, 0.50);
    vec3 pale = vec3(2.9, 1.25, 1.30);
    vec3 gold = vec3(3.4, 1.5, 0.5);
    vec3 c = mix(deep, pink, smoothstep(0.2, 0.75, L));
    c = mix(c, pale, smoothstep(0.55, 1.05, L) * (0.35 + 0.65 * vRand.x));
    float sunward = pow(sd, 7.0);
    c = mix(c, gold, sunward * smoothstep(0.5, 1.0, L) * (0.45 + 0.4 * step(0.4, vRand.z)));
    c *= 0.75 + 0.5 * vRand.y;
    // Only the sunward folds flash gold. Through the openings in the
    // ribbon the same pink falls away into violet on the far side.
    float face = smoothstep(0.18, 0.97, facing * 0.64 + vRand.x * 0.65);
    vec3 rose = mix(vec3(0.86, 0.032, 0.105), vec3(3.80, 0.84, 0.76), face);
    rose *= mix(vec3(0.39, 0.44, 0.65)+uRibbon*vec3(.32,.21,.2), vec3(1.0), vBand.y);
    float glint = max(vBand.z * (0.08 + 0.92 * face), smoothstep(0.94, 0.999, sd) * (0.08 + 0.74 * face));
    rose = mix(rose, vec3(5.8, 2.95, 1.14), glint);
    rose += uRibbon * vec3(1.9,.86,.21)*vBand.z*(.21+.79*face);
    c = mix(c, rose * (0.63 + 0.74 * vRand.y), vBand.x);
    // A petal from a scarlet spray keeps its pigment through the whirl.
    vec3 dye = mix(vec3(0.22, 0.009, 0.031), vec3(2.25, 0.067, 0.136), smoothstep(0.16, 0.88, L));
    dye += vec3(1.35, 0.46, 0.145) * glint * smoothstep(0.52, 0.97, L);
    c = mix(c, dye * (0.77 + 0.51 * vRand.y), vWild);
    float along = clamp(vLocal.y / 1.5 + 0.5, 0.0, 1.0);
    // A petal in the open air is drawn as a petal, inside the cup it is cut from: a narrow
    // claw, the blade widening to two rounded lobes with the notch between them. (In the
    // spiral they are marks of a brush, and keep the whole cup.)
    float loose = (1.0 - vBand.x) * (1.0 - uSoft);
    float q = clamp((0.47 - vLocal.y) / 1.19, 0.0, 1.0);
    float reach = 0.40 * sqrt(max(sin(3.14159 * pow(q, 1.45)), 0.0));
    float across = abs(vLocal.x);
    float rim = across / max(reach, 0.03);
    float inside = min(reach - across, across - 0.9 * (q - 0.86));
    inside = min(inside, 0.6 * min(0.47 - vLocal.y, vLocal.y + 0.72));
    // (its edge is a pixel wide, wider where the exposure has smeared it)
    float feather = max(fwidth(inside), 0.004) * 0.75 + 0.05 * min(vSmear, 2.0);
    float shape = smoothstep(-feather, feather, inside);
    // deepest at the claw, palest at the lobes; a crease runs up the middle of the blade
    vec3 blade = mix(vec3(0.50, 0.27, 0.37), vec3(1.10, 1.17, 1.14), smoothstep(0.02, 0.78, q));
    float crease = (1.0 - smoothstep(0.0, 0.34, rim)) * (1.0 - smoothstep(0.18, 0.8, q));
    blade *= 1.0 - 0.26 * crease;
    c *= mix(mix(vec3(0.62, 0.42, 0.5), vec3(1.12, 1.18, 1.15), smoothstep(0.0, 0.75, along)), blade, loose);
    c = mix(applyHaze(c, vWPos, cameraPosition, uSunDir), c, vBand.x * 0.78);
    // (the near layer is out of focus: soft all the way to its edge. What focus leaves of a
    // petal is its outline, the narrow claw widening to the blade, and none of the notch)
    float blur = 0.3 + 0.05 * min(vSmear, 2.0);
    float soft = smoothstep(-blur, blur, inside - 0.08);
    // Backlit tissue thins and scatters more light at the lip. The cup
    // tapers toward the tip, so the edge is not a circular billboard.
    float w = .56*pow(max(.015,sin(3.14159*pow(max(.01,along),.72))),.60);
    float lip = max(abs(vLocal.x)/max(.08,w), abs(vLocal.y)*1.27);
    float edge = mix(smoothstep(.56,1.03,lip), smoothstep(.5,1.,max(rim, q*q*1.05)), loose);
    c += vec3(.52,.173,.092) * edge * through * (.27+.73*vShade);
    c += vec3(.04,.026,.016)*vWild*through*(.3+.7*along);
    float cover = (.92-.61*edge)*(.91+.09*vRand.w);
    // thin at the lip, and thinner the further the exposure has drawn it out
    float petal = shape * (.95 - .2 * edge) * (.91 + .09 * vRand.w) / (1.0 + 0.4 * min(vSmear, 2.0));
    gl_FragColor = vec4(c, mix(mix(cover, petal, loose), soft * .62, uSoft) * vAlpha);
  }`;

export function createStorm({ sunDir, time, blossoms, bounds, treeOrigin, heightAt, viewer, count = 70000, field = 60000, seed = 17, play = null, fill = 1, deep = false, motion = null, joints = null }) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();
  // (the tree's, the hill's, and the ones the gust that comes back brings up from below the brink)
  const well = Math.round(field * WELL);
  const NT = count, NF = count + field, N = NF + well;
  const nb = blossoms.length / 3;

  // ---- when and where each blossom lets go ------------------------------------------
  // As the front passes, a scatter comes off the whole crown at once. After that it
  // sheds in ribbons, each streaming for a second or two from one patch of the crown,
  // over a sustained shower from the rest of the crown.
  const arrival = (j) => frontArrival(blossoms[j] * 0.86 + blossoms[j + 2] * 0.51);
  const leave = new Float32Array(nb).fill(1e9);
  const ribbonOf = new Int16Array(nb).fill(-1);
  for (let b = 0; b < nb; b++) {
    const u = rand();
    // (a few to the breath that comes first)
    if (u < 0.004) leave[b] = preArrival(blossoms[b * 3] * 0.86 + blossoms[b * 3 + 2] * 0.51) + 0.2 + rand() * 0.9;
    else if (u < 0.035) leave[b] = arrival(b * 3) + 0.25 + (rand() + rand() - 1) * 0.3;
    else if (u < 0.174) { const t0 = arrival(b * 3) + 0.5; leave[b] = t0 + rand() * (SHED_END + 0.8 - t0); }
  }
  // (the blossoms by cell, to find the ones in a patch)
  const lo = bounds.min, gx = Math.ceil(bounds.max.x - lo.x) + 1, gy = Math.ceil(bounds.max.y - lo.y) + 1, gz = Math.ceil(bounds.max.z - lo.z) + 1;
  const cellOf = (j) => (Math.floor(blossoms[j + 1] - lo.y) * gz + Math.floor(blossoms[j + 2] - lo.z)) * gx + Math.floor(blossoms[j] - lo.x);
  const cellStart = new Int32Array(gx * gy * gz + 1), inCell = new Int32Array(nb);
  for (let b = 0; b < nb; b++) cellStart[cellOf(b * 3) + 1]++;
  for (let c = 0; c < gx * gy * gz; c++) cellStart[c + 1] += cellStart[c];
  {
    const fill = cellStart.slice(0, -1);
    for (let b = 0; b < nb; b++) inCell[fill[cellOf(b * 3)]++] = b;
  }
  const RIBBONS = 140, FIRST = 44;
  const ribR = new Float32Array(RIBBONS), ribL = new Float32Array(RIBBONS);
  for (let k = 0; k < RIBBONS; k++) {
    const c = Math.floor(rand() * nb) * 3, cx = blossoms[c], cy = blossoms[c + 1], cz = blossoms[c + 2];
    const w = rr(1.3, 2.3), dur = rr(1.0, 2.2), t0 = arrival(c);
    // a third of them in the first seconds of the gust, the rest spread evenly over what follows
    const start = k < FIRST ? t0 + rr(0.1, 2.4) : t0 + 2.2 + (SHED_END - t0 - 2.2) * ((k - FIRST + rand()) / (RIBBONS - FIRST));
    // (each ribbon keeps a little to its own width and pace in the whirl, which gives the band its grain)
    ribR[k] = rr(0.9, 1.1);
    ribL[k] = rr(0.94, 1.06);
    const x0 = Math.max(0, Math.floor(cx - w - lo.x)), x1 = Math.min(gx - 1, Math.floor(cx + w - lo.x));
    const y0 = Math.max(0, Math.floor(cy - w - lo.y)), y1 = Math.min(gy - 1, Math.floor(cy + w - lo.y));
    const z0 = Math.max(0, Math.floor(cz - w - lo.z)), z1 = Math.min(gz - 1, Math.floor(cz + w - lo.z));
    for (let iy = y0; iy <= y1; iy++) for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
      const cell = (iy * gz + iz) * gx + ix;
      for (let m = cellStart[cell]; m < cellStart[cell + 1]; m++) {
        const b = inCell[m], j = b * 3;
        if (leave[b] < 1e8) continue;
        const dx = blossoms[j] - cx, dy = blossoms[j + 1] - cy, dz = blossoms[j + 2] - cz;
        const d2 = (dx * dx + dy * dy + dz * dz) / (w * w);
        if (d2 >= 1 || rand() > 0.75 * (1 - d2)) continue;
        leave[b] = start + rand() * dur;
        ribbonOf[b] = k;
      }
    }
  }
  const leaving = [];
  for (let b = 0; b < nb; b++) if (leave[b] < 1e8) leaving.push(b);
  const shed = leaving.length / nb;
  // ---- the ground, sampled once ----------------------------------------------------
  const ground = new Float32Array(GW * GH);
  for (let iz = 0; iz < GH; iz++) for (let ix = 0; ix < GW; ix++) ground[iz * GW + ix] = heightAt(GX0 + ix * GC, GZ0 + iz * GC);

  // ---- the petals ---------------------------------------------------------------------
  // Time of release, fall speed and position in the winding ribbon.
  const born = new Float32Array(N), src = new Float32Array(N * 3);
  const armR0 = new Float32Array(N), armL0 = new Float32Array(N), armK0 = new Float32Array(N), top0 = new Float32Array(N);
  const until0 = new Float32Array(N).fill(-1), loft0 = new Float32Array(N), shell0 = new Float32Array(N), slot0 = new Float32Array(N);
  // Along the ribbon, and a little to one side or the other of its heart.
  const place = (i, fieldPetal) => {
    const late = smooth(TURN_T - 1.15, TURN_T + 1.0, born[i]);
    shell0[i] = (fieldPetal ? 0.3 + 16 * rand() : 3.5 + 19 * rand()) * (1 - 0.68 * late);
    slot0[i] = (rand() + rand() + rand() - 1.5) * 1.25;
  };
  // the ones in the air off the tree are a sample of the blossoms that leave: so many for each that goes
  const sourceJoints = motion && new Uint32Array(NT);
  for (let i = 0; i < NT; i++) {
    const b = leaving[Math.floor(rand() * leaving.length)], k = ribbonOf[b];
    if (motion) sourceJoints[i] = joints[b];
    src[i * 3] = blossoms[b * 3]; src[i * 3 + 1] = blossoms[b * 3 + 1]; src[i * 3 + 2] = blossoms[b * 3 + 2];
    born[i] = leave[b];
    armR0[i] = (k < 0 ? rr(0.88, 1.12) : ribR[k]) * rr(0.96, 1.04);
    armL0[i] = (k < 0 ? rr(0.92, 1.08) : ribL[k]) * rr(0.97, 1.03);
    armK0[i] = k < 0 ? rr(0.37, 0.94) : rr(0.5, 1.0);
    place(i, false);
    top0[i] = (rand() + rand() + rand() - 1.5) * 2.0;
  }
  // Feed the crossing flight from all across the upwind face. The
  // loft varies from a short skip to an updraft reaching the crown.
  // A last few lift from the lip as the rising air starts to turn, and go on feeding the
  // foot of the spiral for as long as it holds.
  const updraft = NT + Math.round(field * 0.965);
  for (let i = NT; i < NF; i++) {
    const early = i < NT + field * .035;
    const late = i >= updraft;
    let x, z, y;
    do {
      x = early || late ? rr(-9, 5) : rr(-39, 3.8);
      z = rr(-24, 5);
      y = heightAt(x, z);
    } while (y < 0.36);
    src[i * 3] = x; src[i * 3 + 1] = y + .03; src[i * 3 + 2] = z;
    const along = x * WX + z * WZ;
    if (early) born[i] = preArrival(along) + rr(0, .8);
    else if (late) born[i] = TURN_T - 1.55 + (RELEASE_T - TURN_T - 1.15) * Math.pow(rand(), 1.4);
    else born[i] = rr(frontArrival(along) + .04, RETURN_T - .8);
    const duration = early ? rr(.7, 1.5) : rr(.85, 2.85);
    until0[i] = born[i] + duration;
    loft0[i] = early ? rr(.5, 2.4) : (rand() < .45 ? rr(.5, 3.8) : rr(3.8, 15)) / duration;
    armR0[i] = rr(.94, 1.06);
    armL0[i] = rr(.8, 1.2);
    armK0[i] = rr(.4, 1);
    place(i, true);
    top0[i] = (rand() + rand() + rand() - 1.5) * 2;
  }
  // The crossing flight dropped as many again out over the sea, below the brink, where they
  // cannot be seen from the hill, and on the hilltop round the place they stand. The gust that
  // comes back takes them up again, and the air it leaves goes on lifting more: so the sky goes
  // on filling from below while what was in it climbs out of sight, near the eye as well as
  // far from it. None is ever seen to begin: they start in the grass, or just under the line
  // of sight over the brink where the hill has fallen away. (Their own random numbers: the
  // others keep theirs.)
  {
    const own = mulberry32(9157), or = (a, b) => a + (b - a) * own();
    const groundAt = sampleGround(ground);
    const eye = { x: 0, z: 0, s: 0 };
    // (when the gust that comes back reaches a place: createAir's `rev`)
    const gustAt = (x, z) => RETURN_T + 0.35 - (Math.min(35, Math.max(-30, x * WX + z * WZ)) - 5) / SWEEP;
    const burst = NF + Math.round(field * WELL_BURST);
    // How many come up at each distance, for each metre and second (most between the brink and
    // the foot of the spiral: a far one is a long time crossing the picture, a near one is
    // gone at once), and until when: the far ones stop first, so that the sky behind the
    // spiral has cleared by the time it is drawn (the faster the air, the later that can be).
    // As many more each second as the air is faster (`fill`), or the sky would thin as it
    // gathers pace.
    // (`deep`, the film's own: fewer of them near and in the middle distance, where each is
    // a large petal, and more far off, where they are fine; and they come up in drifts, more
    // from one patch of the air than the next, the patches changing as it rises. ?rise=flat
    // is the even field of the cuts before 35.)
    const share = deep
      ? (d) => (0.09 + 0.91 * smooth(5, 20, d)) * (1 - 0.8 * smooth(27, 48, d))
      : (d) => (0.32 + 0.68 * smooth(3, 13, d)) * (1 - 0.95 * smooth(15, 34, d));
    const drift = (x, z, t) => 0.1 + 0.9 * smooth(0.37, 0.57, noise2(x / 7 + 31.7 + t / 2.6, z / 7 + t / 0.85));
    const last = (d) => TURN_T - 0.55 - 0.06 * Math.max(0, d - 8);
    const fillAt = (t, x, z) => riseAt(t + (Math.min(35, Math.max(-30, x * WX + z * WZ)) - 5) / SWEEP) / RISE_SPEED;
    for (let i = NF; i < N; i++) {
      // Round the place they stand, as they face (the picture is from 31 degrees left of
      // straight up the hill to 57 right). The first of them go with the gust, which carries
      // them a few metres down its way before it is spent: those start that much up it.
      const first = i < burst;
      let x, z, y;
      for (;;) {
        let t, d;
        if (first) {
          t = RETURN_T + 0.35; d = 2.7 * Math.pow(10, Math.sqrt(own()));
        } else {
          t = or(RETURN_T + 0.5, TURN_T + 2.2); d = or(3.1, WELL_REACH);
          if (own() > share(d)) continue;
          // (and a thinning few go on coming up after that, from the middle distance, while
          // the air winds up: the rising does not stop for the spiral to begin)
          const end = last(d), late = t - end;
          if (late > 0 ? own() > 0.25 * (1 - late / 2.6) * smooth(6, 12, d) : own() < 0.75 * smooth(end - 1.2, end, t)) continue;
        }
        viewerAt(t, eye);
        const ey = heightAt(eye.x, eye.z) + EYE;
        const a = (first ? or(-30, 78) : or(-39, 63)) * Math.PI / 180;
        x = eye.x + d * Math.sin(a); z = eye.z - d * Math.cos(a);
        if (x < GX0 + 1 || x > GX0 + GC * GW - 2 || z < GZ0 + 1 || z > 21) continue;
        // (not before the air there has begun to rise)
        if (!first && t < gustAt(x, z) + 0.3) continue;
        if (!first && own() > fillAt(t, x, z)) continue;
        if (!first && deep && own() > drift(x, z, t)) continue;
        const h = heightAt(x, z);
        if (h > 0.36) {
          // off the grass: not out of the girl or the fox (where main.js sits them), and not
          // under the lens
          if (Math.hypot(x - 4.0, z - 2.4) < 0.9 || Math.hypot(x - 2.12, z - 1.15) < 0.5 || d < 3.1) continue;
          y = h + 0.03;
        } else {
          y = ey + grazingOf(groundAt, eye.x, ey, eye.z, x, z) * d - or(0.25, 1.7);
          if (y < groundAt(x, z) + 0.5) continue;
        }
        born[i] = first ? gustAt(x, z) + 0.6 * own() : t;
        break;
      }
      src[i * 3] = x; src[i * 3 + 1] = y; src[i * 3 + 2] = z;
      armR0[i] = or(.94, 1.06);
      armL0[i] = or(.85, 1.15);
      armK0[i] = or(.05, .39); // (never one of the sheets of the crossing)
      shell0[i] = 0.3 + 16 * own();
      slot0[i] = (own() + own() + own() - 1.5) * 1.25;
      top0[i] = (own() + own() + own() - 1.5) * 2;
    }
  }
  // in order of leaving, so the ones still on the tree are simply not drawn
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => born[a] - born[b]);
  const bornT = new Float32Array(N), S = new Float32Array(N * 3), fall = new Float32Array(N), phase = new Float32Array(N);
  const armR = new Float32Array(N), armL = new Float32Array(N), armK = new Float32Array(N), top = new Float32Array(N);
  const until = new Float32Array(N), loft = new Float32Array(N), shell = new Float32Array(N), slot = new Float32Array(N);
  const rnd = new Float32Array(N * 4);
  // The meadow knows where each spray grew. Keep the field index through
  // the birth sort so it can tag the corresponding flying petal, too.
  const airborne = new Uint32Array(field);
  const pigment = new Float32Array(N);
  // The open stream passes the viewer and continues downwind. A
  // fraction peels off towards the sea, into the shelter of the ridge.
  // 0 crosses, 1 rides the ribbon, 2 skirts its outer edge, 3 slips
  // into the slower air under the ribbon on the near side.
  const stream = new Uint8Array(N);
  const risen = new Uint8Array(N); // the ones from below the brink
  const own = mulberry32(4471);
  order.forEach((o, i) => {
    if (o >= NT && o < NF) airborne[o - NT] = i;
    bornT[i] = born[o];
    S[i * 3] = src[o * 3]; S[i * 3 + 1] = src[o * 3 + 1]; S[i * 3 + 2] = src[o * 3 + 2];
    armR[i] = armR0[o]; armL[i] = armL0[o]; armK[i] = armK0[o]; top[i] = top0[o];
    until[i] = until0[o]; loft[i] = loft0[o]; shell[i] = shell0[o]; slot[i] = slot0[o];
    if (o >= NF) {
      risen[i] = 1;
      fall[i] = 0.5 + 0.45 * own();
      phase[i] = 6.2832 * own();
      for (let c = 0; c < 4; c++) rnd[i * 4 + c] = own();
      return;
    }
    fall[i] = rr(0.5, 0.95);
    phase[i] = rr(0, 6.2832);
    const path = rand();
    stream[i] = o >= updraft || path < (o < NT ? .071 : .034) ? 1 : path < .092 ? 2 : 0;
    rnd[i * 4] = rand(); rnd[i * 4 + 1] = rand(); rnd[i * 4 + 2] = rand(); rnd[i * 4 + 3] = rand();
    if (stream[i] === 1 && rnd[4 * i + 3] > .79 && rnd[4 * i + 1] < .023) stream[i] = 3;
  });

  // ---- which of them are drawn ---------------------------------------------------------
  // The air carries every one of them whatever is shown, but they are not all drawn. Left
  // to itself the crossing flight closes over into a wall, and the tree it is torn from
  // and the sky it crosses are lost behind it. The ones that come back for the spiral are
  // all there, and so is the breath before the gust. Of the rest, the first wave behind
  // the front comes nearly whole and what follows is thinner; fewer of those whose way
  // takes them close past the place they stand, so that there are a few large petals and
  // a sky of small ones behind them; and they come in strands, more along one lane of the
  // air than the next, the lanes shifting as it blows. The last to leave, as the wind
  // dies, fall slowly round the tree, and more of them are kept. `fill` scales the lot
  // (1 as designed); null draws every petal.
  const shown = new Float32Array(N).fill(1);
  if (fill !== null) {
    const pick = mulberry32(2203);
    for (let i = 0; i < N; i++) {
      if (risen[i]) continue;
      const u = pick();
      if (stream[i] !== 0) continue;
      const x = S[i * 3], z = S[i * 3 + 2];
      const since = bornT[i] - frontArrival(x * WX + z * WZ);
      if (since < -0.6) continue;
      // the line its own pace takes it along, and which side of them it passes, how far off
      const drag = (fall[i] - 0.5) / 0.45, slip = phase[i] / 6.2832;
      const vx = 8.1 + 5.7 * drag, vz = 2.1 + 6.0 * slip;
      const side = ((x - viewer.x) * vz - (z - viewer.z) * vx) / Math.hypot(vx, vz);
      // (the sheet of the air it rides in: createAir's `sheet`)
      const h = S[i * 3 + 1] + Math.max(0, until[i] - bornT[i]) * loft[i] + .7 * top[i];
      const level = h < 4.6 ? 0 : h < 9.3 ? 1 : h < 13.5 ? 2 : 3;
      const strand = 2 * smooth(0.3, 0.7, noise2(side / 5 + 17.3 * level, Math.atan2(vz, vx) / 0.25 + bornT[i] / 2.2 + 5.1 * level));
      const clear = 0.5 + 0.5 * smooth(3, 12, Math.abs(side));
      let keep = (0.55 + 0.45 * smooth(27.4, 28.6, bornT[i])) * clear * strand;
      keep += (0.85 - keep) * (1 - smooth(0.8, 3.0, since));
      if (u >= keep * fill) shown[i] = 0;
    }
  }

  const release = motion?.releases(bornT, S, order, sourceJoints);
  const initial = { arrays: { bornT, S, fall, phase, armR, armL, armK, top, until, loft, shell, slot, stream }, ground, viewer };
  const air = createAir(initial), { P, V, band } = air;
  const live = play?.(initial, air);
  let alive = 0;

  // ---- drawing -----------------------------------------------------------------------------
  const base = petalGeometry(2, 3);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  g.setAttribute('normal', base.attributes.normal);
  const posArr = new Float32Array(N * 4);
  const iPos = new THREE.InstancedBufferAttribute(posArr, 4), iVel = new THREE.InstancedBufferAttribute(V, 3);
  iPos.setUsage(THREE.DynamicDrawUsage); iVel.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('iPos', iPos);
  g.setAttribute('iVel', iVel);
  const iBand = new THREE.InstancedBufferAttribute(band, 1).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('iBand', iBand);
  g.setAttribute('iCurrent', new THREE.InstancedBufferAttribute(stream, 1));
  g.setAttribute('iWild', new THREE.InstancedBufferAttribute(pigment, 1));
  g.setAttribute('iRnd', new THREE.InstancedBufferAttribute(rnd, 4));
  g.instanceCount = 0;
  const centre = new THREE.Vector3().addVectors(bounds.min, bounds.max).multiplyScalar(0.5);
  const radii = new THREE.Vector3().subVectors(bounds.max, bounds.min).multiplyScalar(0.5 * 0.92);
  const swarm = { value: 0 }, returning = { value: 0 }, leaveTime = { value: 0 };
  const ribbon = { value: 0 }, cross = { value: 0 }, fan = { value: 0 }, diffuse = { value: 0 };
  const uniforms = (soft) => ({
    uSunDir: { value: sunDir }, uTime: time, uReturn: returning, uShutter: { value: 1 / 174 }, uSoft: { value: soft },
    uRibbon: ribbon, uCross: cross, uFan: fan, uDiffuse: diffuse, uEye: { value: viewer },
    uCrown: { value: centre }, uCrownR: { value: radii }, uTree: { value: treeOrigin }, uWhirl: { value: new THREE.Vector2(VORTEX.x, VORTEX.z) }, uSwarm: swarm,
  });
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true,
    uniforms: uniforms(0), vertexShader: VERT, fragmentShader: FRAG,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  const updateSilk = windSilk(mesh);

  // The largest translucent cups crossing the dark hillside need a
  // back-to-front pass. Bin by range from the eye (equal to depth
  // order along any one ray). Don't permute the simulation,
  // birth order or the plant-to-pigment mapping. The far spray stays
  // in its original buffer and is drawn first.
  const bins = new Uint32Array(1024), bucket = new Uint16Array(N);
  const close = new THREE.InstancedBufferGeometry();
  close.index = base.index;
  close.setAttribute('position', base.attributes.position);
  close.setAttribute('normal', base.attributes.normal);
  const batch = new THREE.InstancedInterleavedBuffer(new Float32Array(N*14), 14);
  batch.setUsage(THREE.DynamicDrawUsage);
  for (const [key, size, offset] of [['iPos',4,0],['iVel',3,4],['iBand',1,7],['iCurrent',1,8],['iWild',1,9],['iRnd',4,10]]) {
    close.setAttribute(key, new THREE.InterleavedBufferAttribute(batch, size, offset));
  }
  const cups = new THREE.Mesh(close, mesh.material);
  cups.frustumCulled = false;
  cups.renderOrder = 4.5;
  mesh.add(cups);
  function orderCups(T) {
    cups.visible = T > 21 && T < TURN_T + 2;
    if (!cups.visible) return;
    bins.fill(0);
    for (let n = 0; n < alive; n++) {
      const j = n*4, x = posArr[j]-eye.x, y = posArr[j+1]-eye.y, z = posArr[j+2]-eye.z;
      const r2 = x*x+y*y+z*z;
      const b = r2 < 256 ? Math.floor(64*Math.sqrt(r2)) : 1024;
      bucket[n] = b;
      if (b < 1024) bins[b]++;
    }
    let total = 0;
    for (let i = bins.length-1; i >= 0; i--) {
      const count = bins[i];
      bins[i] = total;
      total += count;
    }
    const dst = batch.array;
    for (let n = 0; n < alive; n++) {
      const b = bucket[n];
      if (b === 1024) continue;
      const j = 14*bins[b]++, k = n*4, i = n*3;
      dst[j] = posArr[k]; dst[j+1] = posArr[k+1]; dst[j+2] = posArr[k+2]; dst[j+3] = posArr[k+3];
      posArr[k+3] = 0;
      dst[j+4] = V[i]; dst[j+5] = V[i+1]; dst[j+6] = V[i+2];
      dst[j+7] = band[n]; dst[j+8] = stream[n]; dst[j+9] = pigment[n];
      for (let c = 0; c < 4; c++) dst[j+10+c] = rnd[k+c];
    }
    close.instanceCount = total;
    batch.clearUpdateRanges();
    batch.addUpdateRange(0, total*14);
    batch.needsUpdate = true;
  }

  // The few that pass right by the lens: large, out of focus, gone in a blink. They
  // are placed by formula from where the viewer is standing at that moment (the air
  // itself is not: it crosses the place they first stood, whether or not they stay).
  const eye = { x: viewer.x, y: viewer.y, z: viewer.z, s: 0 };
  const FIRST_NEAR = 142, BACK_NEAR = 38, RISE_NEAR = 26, TURN_NEAR = 12;
  const M = FIRST_NEAR + BACK_NEAR + RISE_NEAR + TURN_NEAR;
  const nearSpec = [];
  const hit = frontArrival(viewer.x * WX + viewer.z * WZ);
  for (let m = 0; m < FIRST_NEAR; m++) {
    // the gust, full in the face: they come from upwind and whip past on either side
    let side = 0, up = 0;
    do { side = rr(-1.7, 1.7); up = rr(-0.75, 0.95); } while (Math.abs(side) < 0.22 && Math.abs(up) < 0.2);
    const back = rr(3.2, 5.6), v = rr(8.5, 13), vs = rr(-0.8, 0.8);
    nearSpec.push({ t0: hit - 0.1 + Math.pow(rand(), 1.25) * 5.25, life: 1.1, p: [-WX * back - WZ * side, up, -WZ * back + WX * side], v: [WX * v - WZ * vs, rr(-0.5, 0.9), WZ * v + WX * vs] });
  }
  // (what followed them here once drew 490 numbers from the same run, and the looks of the
  // ones above come after those: keep them where they were)
  for (let k = 0; k < 490; k++) rand();
  const nearOwn = mulberry32(3391);
  {
    const own = nearOwn, or = (a, b) => a + (b - a) * own();
    // The gust that comes back: from behind and to the right, across and up.
    for (let m = 0; m < BACK_NEAR; m++) {
      nearSpec.push({ t0: RETURN_T + 0.55 + 1.95 * Math.pow(own(), 0.8), life: 1.5, p: [or(3.4, 6.2), or(-1.9, 0.7), or(-2.9, -0.2)],
        v: [or(-7.6, -5.2), or(1.0, 3.4), or(-2.4, -0.7)] });
    }
    // Leave space between the close passes. They catch a little less of the
    // current and start leaning left as the foot of the spiral gathers.
    for (let m = 0; m < RISE_NEAR; m++) {
      const t0 = or(RISE_START - 0.14, TURN_T - 0.6), p = [or(-3.6, 4.6), or(-2.9, -1.9), or(-4.4, -2.1)];
      const pace = riseAt(t0 + 0.4) * or(0.74, 0.95);
      const lean = smooth(TURN_T - 1.6, TURN_T - 0.45, t0);
      nearSpec.push({ t0, life: 0.32 + 5.4 / pace, p, v: [or(-1.1, 0.5) - 1.4 * lean, pace, or(-0.7, 0.15)] });
    }
    // A few last ones around the edge of the turn.
    for (let m = 0; m < TURN_NEAR; m++) {
      const t0 = or(TURN_T - 0.3, TURN_T + 3.2), p = [or(0.5, 5.2), or(-2.6, -1.5), or(-3.6, -1.6)];
      const pace = riseAt(t0 + 0.35);
      nearSpec.push({ t0, life: 1.4, p, v: [or(-3.6, -1.6), or(0.96, 1.39) * pace, or(-0.9, 0.2)] });
    }
  }
  const ng = new THREE.InstancedBufferGeometry();
  const nbase = petalGeometry(4, 6);
  ng.index = nbase.index;
  ng.setAttribute('position', nbase.attributes.position);
  ng.setAttribute('normal', nbase.attributes.normal);
  const nPos = new Float32Array(M * 4), nVel = new Float32Array(M * 3), nRnd = new Float32Array(M * 4);
  for (let m = 0; m < M * 4; m++) nRnd[m] = m < 848 ? rand() : nearOwn(); // keep the first 212 as they were
  for (let m = 0; m < M; m++) nRnd[m * 4 + 2] = 0.95; // all of the big kind
  const niPos = new THREE.InstancedBufferAttribute(nPos, 4), niVel = new THREE.InstancedBufferAttribute(nVel, 3);
  niPos.setUsage(THREE.DynamicDrawUsage); niVel.setUsage(THREE.DynamicDrawUsage);
  ng.setAttribute('iPos', niPos);
  ng.setAttribute('iVel', niVel);
  ng.setAttribute('iBand', new THREE.InstancedBufferAttribute(new Float32Array(M).fill(-1), 1));
  ng.setAttribute('iCurrent', new THREE.InstancedBufferAttribute(new Uint8Array(M), 1));
  ng.setAttribute('iWild', new THREE.InstancedBufferAttribute(new Float32Array(M), 1));
  ng.setAttribute('iRnd', new THREE.InstancedBufferAttribute(nRnd, 4));
  ng.instanceCount = M;
  // Both close passes are in front of the scenery. Keep depth testing
  // on the main spray above, never on the soft foreground.
  const near = new THREE.Mesh(ng, new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false,
    uniforms: uniforms(1), vertexShader: VERT, fragmentShader: FRAG,
  }));
  near.frustumCulled = false;
  near.renderOrder = 5;
  const updateLens = lensPetals(near);
  near.material.uniforms.uShutter.value = 1 / 60; // close by, the streak is most of what is seen

  function reset() {
    if (live) live.reset();
    else air.reset();
    alive = 0;
    g.instanceCount = 0;
    cups.visible = false;
  }

  // Bring the air up to film time T (stepping from the start if it has to), then
  // hand the petals to the GPU.
  function update(T) {
    T = Math.min(T, FILM.duration);
    viewerAt(T, eye);
    eye.y = heightAt(eye.x, eye.z) + EYE;
    leaveTime.value = T;
    // (the ribbon's own grow to its brush as they gather, not before: until then the sky is all of a size)
    returning.value = smooth(TURN_T - 3.05, TURN_T + .2, T);
    swarm.value = smooth(TURN_T - 1.6, TURN_T + 2.65, T);
    ribbon.value = smooth(TURN_T+.4,TURN_T+4.44,T)*(1-smooth(RELEASE_T+.45,RELEASE_T+5.5,T));
    updateSilk(T);
    updateLens(T);
    fan.value = smooth(24.2,25.12,T)*(1-smooth(27.48,RETURN_T,T));
    diffuse.value = smooth(TURN_T+2.7,TURN_T+4.9,T)*(1-smooth(RELEASE_T-.05,RELEASE_T+.75,T));
    // Keep the long streaks for the two horizontal gusts.
    cross.value = smooth(22,24.2,T)*(1-smooth(RISE_START,RISE_START+.85,T));
    const sample = live?.sample ?? air.advance(T);
    const { simT } = sample;
    alive = sample.alive;
    const { again, gone } = air;
    for (let n = 0; n < alive; n++) {
      posArr[n * 4] = P[n * 3]; posArr[n * 4 + 1] = P[n * 3 + 1]; posArr[n * 4 + 2] = P[n * 3 + 2];
      let size = shown[n] * Math.min(1, (simT - bornT[n]) / 0.4 + 0.15);
      // (one that is lost in the sky and comes up again from below: createAir's `gone` and `again`)
      if (gone[n] < 1e8) size *= simT < again[n] ? 1 - smooth(gone[n] - 0.7, gone[n], simT) : Math.min(1, (simT - again[n]) / 0.5 + 0.1);
      posArr[n * 4 + 3] = size;
    }
    // Start where the spray was moving. A cubic Hermite offset and its
    // velocity both go to zero as the wind takes over. The integrated
    // flight, wind reversal and spiral stay independent of the branch rig.
    if (release) for (let n = alive-1; n >= 0; n--) {
      const age = Math.max(0, simT - bornT[n]);
      if (age >= .72) break;
      const t = age/.72, w = (1-t)*(1-t);
      for (let k = 0; k < 3; k++) {
        posArr[4*n+k] += w*((1+2*t)*release[6*n+k] + age*release[6*n+3+k]);
      }
    }
    orderCups(T);
    g.instanceCount = alive;
    iPos.clearUpdateRanges(); iPos.addUpdateRange(0, alive * 4); iPos.needsUpdate = true;
    iBand.needsUpdate = true;
    iVel.clearUpdateRanges(); iVel.addUpdateRange(0, alive * 3); iVel.needsUpdate = true;

    for (let m = 0; m < M; m++) {
      const s = nearSpec[m], age = T - s.t0;
      const on = age > 0 && age < s.life;
      const wob = Math.sin(age * 5 + m) * 0.05;
      nPos[m * 4] = eye.x + s.p[0] + s.v[0] * age;
      nPos[m * 4 + 1] = eye.y + s.p[1] + s.v[1] * age + wob;
      nPos[m * 4 + 2] = eye.z + s.p[2] + s.v[2] * age;
      nPos[m * 4 + 3] = on ? Math.min(1, age / .1, (s.life - age) / .3) * 1.1 : 0;
      nVel[m * 3] = s.v[0]; nVel[m * 3 + 1] = s.v[1]; nVel[m * 3 + 2] = s.v[2];
    }
    niPos.needsUpdate = true; niVel.needsUpdate = true;
  }

  // The meadow draws the fallen petals at rest until the air takes them.
  const litter = { origin: src.subarray(NT * 3, NF * 3), lift: born.subarray(NT, NF), airborne, pigment };
  return { mesh, near, update, reset, ready: live?.ready, leave, leaveTime, litter, shed, get alive() { return alive; }, positions: P };
}

// How steeply the line of sight from an eye to a place must fall to clear the ground on the way.
function grazingOf(groundAt, ex, ey, ez, x, z) {
  const dx = x - ex, dz = z - ez, d = Math.hypot(dx, dz);
  let graze = -9;
  for (let s = 1; s < d; s += 0.5) graze = Math.max(graze, (groundAt(ex + dx * s / d, ez + dz * s / d) - ey) / s);
  return graze;
}

function sampleGround(ground) {
  return (x, z) => {
    const ix = Math.round((x - GX0) / GC), iz = Math.round((z - GZ0) / GC);
    return ix < 0 || iz < 0 || ix >= GW || iz >= GH ? -40 : ground[iz * GW + ix];
  };
}

// The export advances the entire list here. Playback advances disjoint
// ranges of it, with identical wind, ground samples and integration order.
export function createAir({ arrays, ground, viewer }) {
  const { bornT, S, fall, phase, armR, armL, armK, top, until, loft, shell, slot, stream } = arrays;
  const N = bornT.length, groundAt = sampleGround(ground);
  const P = new Float32Array(N * 3), V = new Float32Array(N * 3);
  const goal = new Float64Array(3);
  // Parcels shed from adjacent heights travel in the same stream.
  // Assign once, before integration, including in a sliced worker.
  const sheet = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    const h = S[n*3+1] + Math.max(0,until[n]-bornT[n])*loft[n] + .7*top[n];
    sheet[n] = h < 4.6 ? -.095 : h < 9.3 ? .126 : h < 13.5 ? .436 : .78;
  }
  const band = new Float32Array(N).fill(-1);
  // Where each of the ribbon's own will sit when the air begins to turn: until then it
  // climbs no higher than that.
  const berth = new Float32Array(N * 3);
  const earlyRelease = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    if (stream[n] !== 1 && stream[n] !== 3) continue;
    const feed = Math.max(0, shell[n] - (until[n] < 0 ? 3.5 : .3));
    plume(goal, 1.15*feed + .29*armL[n]*(.06+.94*smooth(2,12,feed)), 0, 0, 0);
    berth[n * 3] = goal[0]; berth[n * 3 + 1] = goal[1]; berth[n * 3 + 2] = goal[2];
    // Loose edges can drift out even while the heart of a turn is
    // gathering. Use each petal's own phase, independent of worker slices.
    const edge = smooth(.23, .78, Math.abs(slot[n])) * smooth(1.3, 5.5, feed);
    const loose = smooth(.58, .82, (phase[n]*4.78 + armK[n]*9.31) % 1);
    earlyRelease[n] = edge * loose * (4.7 + 1.4*(1-armK[n]));
  }
  // The ribbon's own, and the ones that go round outside it, were in the crossing too, and the
  // gust that comes back throws them up with all the rest: there they are lost in the sky
  // (`gone`: by when each has faded from it). They come up again from below (`again`: when), out
  // of the grass or from under the line of sight over the brink like the others, in the same
  // rising air: the ribbon's within some metres of under their places in it (`from`), the rest
  // wherever they have drifted to, each in time to be at its height as that air begins to
  // turn. So nothing in the picture hangs waiting while the rest goes up past it. (All from
  // the petal's own numbers: a worker with a part of the list makes the same of it.)
  const again = new Float32Array(N), gone = new Float32Array(N).fill(1e9), back = new Uint8Array(N);
  const from = new Float32Array(N * 2);
  // (over how many metres below its place one of the ribbon's own is braked to it: the faster
  // the air it comes up in, the more it needs)
  const BRAKE = 3.5 * RISE_SPEED / RISE_FROM;
  const eye = { x: 0, z: 0, s: 0 }, fr = (v) => v - Math.floor(v);
  // where one comes up at a place, as they stand at that moment
  const comeUpAt = (x, z, T, under) => {
    const here = groundAt(x, z);
    if (here > 0.36) return here + 0.03;
    viewerAt(T, eye);
    const ey = groundAt(eye.x, eye.z) + EYE, d = Math.hypot(x - eye.x, z - eye.z);
    return Math.max(ey + grazingOf(groundAt, eye.x, ey, eye.z, x, z) * d - under, here + 0.5, -40);
  };
  // (and not up out of the girl or the fox, where main.js sits them, nor at the feet of the one
  // who looks: moved straight out from there)
  const clearOf = (i, cx, cz, r) => {
    const dx = P[i] - cx, dz = P[i + 2] - cz, d = Math.hypot(dx, dz);
    if (d >= r) return;
    const out = d > 1e-3 ? (r + 0.2) / d : 0;
    P[i] = cx + (out ? dx * out : r + 0.2); P[i + 2] = cz + dz * out;
  };
  for (let n = 0; n < N; n++) {
    // (all of them but the last few that lift from the lip as the air begins to turn: the tree
    // is still letting some go as the gust comes back)
    if (stream[n] === 0 || bornT[n] > RISE_T) continue;
    const i = n * 3, slip = phase[n] / 6.2832, drag = (fall[n] - 0.5) / 0.45;
    const h1 = fr(phase[n] * 3.917 + armK[n] * 7.31), h2 = fr(slot[n] * 5.13 + top[n] * 2.37 + 9.5), h3 = fr(armL[n] * 61.7 + armR[n] * 37.3);
    let arrive, climb;
    if (stream[n] === 2) {
      // (round the outside: up to the height it levels off at, as the ring forms)
      arrive = TURN_T + 0.2 + 2.6 * h1;
      climb = 12 + 17 * drag + 3;
    } else {
      // (its place in the ribbon: it is braked over the last metres to it, and is taken up by
      // the ribbon about then. It comes up anywhere within the reach the ribbon gathers from,
      // or they would all rise in the one thin ring it starts as.)
      const far = 6.5 * Math.sqrt(fr(armK[n] * 91.7 + top[n] * 13.1 + 0.77)), round = 6.2832 * fr(armR[n] * 113.3 + slot[n] * 7.77 + 0.31);
      from[n * 2] = berth[i] + far * Math.cos(round); from[n * 2 + 1] = berth[i + 2] + far * Math.sin(round);
      arrive = TURN_T - 1.95 + 1.06 * slip + 0.4 * (h1 - 0.5);
      climb = berth[i + 1] - BRAKE - comeUpAt(from[n * 2], from[n * 2 + 1], TURN_T - 3, 0.4 + 1.3 * h2);
    }
    // (not before the gust has passed and they have gone from the sky; the ones with the
    // furthest to climb would all start at that moment, in a row along the brink: each a little
    // after it instead, and late to its place)
    const soonest = RISE_START + 0.45 + 0.82 * fr(top[n] * 29.3 + phase[n] * 1.71 + 0.13);
    // Work back through the changing air speed to find the launch time.
    // The outer petals are still climbing after the peak has passed.
    const launchFor = (climb) => {
      let launch = arrive;
      while (launch > soonest && climb > 0) {
        climb -= riseAt(launch - STEP * 0.5) * armL[n] * STEP;
        launch -= STEP;
      }
      return Math.max(soonest, Math.min(arrive - 0.3, launch));
    };
    again[n] = launchFor(climb);
    if (stream[n] !== 2) {
      // The air it comes up in is turning by then, and carries it round as it climbs: it
      // starts that much of a turn short of under its place, and winds up into it.
      const ox = from[n * 2] - VORTEX.x, oz = from[n * 2 + 1] - VORTEX.z, rate = swirl(Math.hypot(ox, oz)) * armR[n];
      let by = 0;
      for (let t = again[n]; t < arrive; t += 4 * STEP) by += swirlAt(t) * rate * 4 * STEP;
      const c = Math.cos(by), s = Math.sin(by);
      from[n * 2] = VORTEX.x + ox * c - oz * s; from[n * 2 + 1] = VORTEX.z + ox * s + oz * c;
      again[n] = launchFor(berth[i + 1] - BRAKE - comeUpAt(from[n * 2], from[n * 2 + 1], TURN_T - 3, 0.4 + 1.3 * h2));
    }
    gone[n] = Math.min(RISE_T - 0.2 + 1.1 * h3, again[n] - 0.1);
  }
  let alive = 0, simT = 0, turned = 0;
  function step(T) {
    while (alive < N && bornT[alive] <= T) {
      const i = alive * 3;
      P[i] = S[i]; P[i + 1] = S[i + 1]; P[i + 2] = S[i + 2];
      V[i] = 0; V[i + 1] = 0; V[i + 2] = 0;
      alive++;
    }
    const w = windAt(T);
    turned += w.speed * w.vortex * STEP; // how long the air has been turning, at full pace
    if (!alive) return;
    // how quickly a petal takes up the air's pace: loosely in the open, closely in the whirl, or it would be flung out
    const lagOpen = 1 - Math.exp(-STEP * 3.2), lagWhirl = 1 - Math.exp(-STEP * 6);
    const fp = w.front + PRE_GAP;
    // From here the crossing wind is dying, and what follows it is one air for all of them.
    const lee = T > RETURN_T - 1.35;
    const channel = smooth(21.8,23.76,T)*(1-smooth(27.47,29.68,T));
    const gather = smooth(TURN_T - 2, TURN_T + 0.5, T);
    const opening = smooth(TURN_T + .5, RELEASE_T, T);
    // (the ribbon takes its own; the rest are let go, upward)
    const leaving = smooth(TURN_T - 1, TURN_T + 1.85, T);
    // (and its own, once they have come up again, are drawn in toward where it will stand)
    const drawn = smooth(RISE_T - .3, RISE_T + 1.2, T) * (1 - smooth(TURN_T - 1, TURN_T + 1.25, T));
    // (how much the rising air is turning; and the ribbon is a broad lane of it at first, which draws in)
    const spin = swirlAt(T), lane = 1 + 3.2 * (1 - smooth(TURN_T - 1.2, TURN_T + 3.6, T));
    const shear = smooth(TURN_T+1, TURN_T+4.5, T);
    for (let n = 0; n < alive; n++) {
      const i = n * 3;
      if (gone[n] < 1e8 && !back[n] && T >= again[n]) {
        // up again from below: the ribbon's own near under its place, another where it has drifted to
        back[n] = 1;
        if (stream[n] !== 2) { P[i] = from[n * 2]; P[i + 2] = from[n * 2 + 1]; }
        viewerAt(T, eye);
        clearOf(i, eye.x, eye.z, 3.1); clearOf(i, 4.0, 2.4, 0.9); clearOf(i, 2.12, 1.15, 0.5);
        P[i + 1] = comeUpAt(P[i], P[i + 2], T, 0.4 + 1.3 * fr(slot[n] * 5.13 + top[n] * 2.37 + 9.5));
        // (already going up as the air is; one that comes up close under its place, as it will be there)
        V[i] = 0; V[i + 1] = riseAt(T) * armL[n] * (stream[n] === 2 ? 1 : smooth(berth[i + 1] + 2.5, berth[i + 1] - BRAKE, P[i + 1])); V[i + 2] = 0;
      }
      const x = P[i], y = P[i + 1], z = P[i + 2], p = phase[n];
      const along = x * WX + z * WZ;
      const returning = stream[n] !== 0;
      // Far down the wind the outgoing stream coasts on, out of reach of what follows.
      // Keep integrating every trajectory even after it leaves the shot.
      if (!returning && T > RETURN_T && (x > FAR_X || z > FAR_Z)) {
        V[i] += (4.2 - V[i]) * .018;
        V[i+1] += (-fall[n] - V[i+1]) * .018;
        V[i+2] += (4.8 - V[i+2]) * .018;
        P[i] += V[i] * STEP;
        P[i+1] += V[i+1] * STEP;
        P[i+2] += V[i+2] * STEP;
        continue;
      }
      // The advancing front is common. Behind it, air on the seaward
      // flank bends away from the eye.
      let g = (returning || lee ? w.crossing : 1) * (1 - smooth(w.front - 5, w.front + 3, along));
      if (w.pre > 0) g += w.pre * (1 - smooth(fp - 5, fp + 3, along)) * smooth(fp - 30, fp - 14, along);
      // The gust that comes back crosses from the lee side: the far right of the sky has it
      // first, the tree last. The rising air comes with it.
      let rev = 0, rise = 0, pace = RISE_FROM;
      if (lee) {
        const t = T + (Math.min(35, Math.max(-30, along)) - 5) / SWEEP;
        rev = backAt(t);
        rise = liftAt(t);
        pace = riseAt(t);
      }
      // the gust: along the wind, lifting slightly over the hill
      const a = 0.55 + 1.85 * g + 1.15 * rev;
      // (the gusts within it are the same for neighbours, so a ribbon bends without fraying;
      // each petal only flutters a little of its own)
      const tx = a * (Math.sin(0.23 * y + 0.17 * z + 1.3 * T) + 0.5 * Math.sin(0.51 * z - 0.29 * x + 2.1 * T)) + 0.3 * Math.sin(3.1 * T + p);
      const ty = a * 0.55 * (Math.sin(0.21 * x + 0.33 * z + 1.1 * T) + 0.5 * Math.sin(0.47 * x + 0.3 * y - 1.9 * T)) + 0.25 * Math.sin(2.7 * T + p * 1.7);
      const tz = a * (Math.sin(0.19 * x + 0.27 * y + 0.9 * T + 2.0) + 0.5 * Math.sin(0.43 * y - 0.37 * x + 1.7 * T)) + 0.3 * Math.cos(2.3 * T + p * 2.3);
      const drag = (fall[n] - 0.5) / 0.45;
      const slip = p / 6.2832;
      let ux = .9 + g * (returning ? 3.6 + 5.6 * drag : 7.2 + 5.7 * drag) + tx;
      let uy = g * (.36 + 1.76 * Math.sin(p * 2.3)) + ty - fall[n];
      let uz = .4 + g * (returning ? -3.25 + 4.1 * slip : 1.7 + 6.0 * slip) + tz;
      // one the gust has just picked up is still being carried up by it
      const carried = T < until[n];
      if (carried) uy = loft[n] + 0.6 * ty;
      // Turn the airflow into broad, uneven sheets with loose spray
      // between them. Bend trajectories, never scale petals at a boundary.
      let vyLag = 0;
      if (channel > 0 && armK[n] > .395 && !carried) {
        const slope = sheet[n];
        // The sheets fan out over the headland. Follow their changing
        // height *and* its rate of change as the wind crosses the lip.
        // Otherwise inertia alone smears the high sheet across the gaps.
        const dx = x-viewer.x, dz = z-viewer.z;
        const r = Math.sqrt(dx*dx+dz*dz+3);
        const dr = (dx*ux+dz*uz)/r;
        const a = dx/r;
        const wave = 5.9*a - 1.43*T + 13*slope;
        const curve = .058*Math.sin(wave) + .024*Math.sin(.37*x-.19*z-1.66*T+7*slope);
        const grade = slope + curve + .076*a + .021*top[n];
        const level = viewer.y + grade*r + .16*slot[n];
        const rate = grade*dr + .076*(ux-a*dr) + .058*Math.cos(wave)*(5.9*(ux-a*dr)-1.43*r);
        const drive = Math.min(11,Math.max(-11,(level-y)*6.4+rate));
        const weight = channel*smooth(.01,.49,T-bornT[n])*smooth(.395,.51,armK[n]);
        uy += (drive-uy)*weight;
        vyLag = weight;
      }
      let lag = lagOpen;
      if (lee && T < RELEASE_T + 4) {
        // What the gust leaves behind it is rising air, and the same for all of them.
        const up = (pace * armL[n] + 0.4 * ty) * w.speed;
        // (the ribbon's own, once they have come up again, climb to the height of their place
        // in it and no higher; until then they are loose like the rest)
        const here = T >= again[n];
        const mine = here && (stream[n] === 1 || stream[n] === 3), home = berth[i + 1];
        const room = mine ? smooth(home + 2.5, home - BRAKE, y) : 1;
        ux *= 1 - rise * 0.84;
        uz *= 1 - rise * 0.84;
        uy += (up * room - uy) * rise;
        // (and sways as it rises: slowly and together, with a flutter of each one's own; as much
        // more of both as the air is faster, or they would go up as straight as rain falls)
        const sway = rise * pace / RISE_FROM;
        ux += sway * (0.8 * Math.sin(0.19 * y + 0.11 * z + 0.8 * T) + 0.35 * Math.sin(1.9 * T + p));
        uz += sway * (0.8 * Math.sin(0.17 * y - 0.13 * x + 0.65 * T + 2.1) + 0.35 * Math.cos(1.6 * T + 1.7 * p));
        // (and goes round as it rises, slowly at first: all of it, about the place the spiral will stand)
        const ax = x - VORTEX.x, az = z - VORTEX.z, round = spin > 0 ? spin * armR[n] * swirl(Math.sqrt(ax * ax + az * az)) : 0;
        ux += round * az * rise;
        uz -= round * ax * rise;
        if (mine) {
          uy -= rise * 0.7 * smooth(home + 2.5, home + 9, y);
          if (drawn > 0) {
            const dx = berth[i] - x, dz = berth[i + 2] - z, d = Math.sqrt(dx * dx + dz * dz) + .01;
            const pace = 2.6 * drawn * smooth(6, 14, d) / d;
            ux += dx * pace;
            uz += dz * pace;
          }
        }
        // The gust itself: back against the wind and out over the brink, and thrown upward,
        // each its own height, so that the sheets they crossed in are gone when it has passed.
        // (Below the lip of the hill it is not felt: there the air only rises.)
        if (rev > 0) {
          const toss = (p * 2.71 + armK[n] * 5.3) % 1, over = rev * smooth(-7, 1.5, y);
          ux -= over * (3.8 + 2.4 * drag);
          uz -= over * (2.2 + 1.5 * slip);
          uy += rev * room * (0.5 + 4.8 * toss);
        }
        // The outside and the lightly held strands come free first.
        const peel = RELEASE_T + 1.84 * armK[n] + 2.36 * slip - .54 * Math.abs(slot[n]) - earlyRelease[n];
        // Leading and trailing filaments enter the same updraft at
        // different times. A soft speed limit avoids a burst at capture.
        const entry = smooth(.04+.32*slip, .79+.20*slip, gather);
        const k = here ? entry * (1 - smooth(peel - 1.3, peel + 1, T)) : 0;
        if (!returning) {
          // The loose ones are carried on up, round the outside of the turning air and out
          // over the sea: gone into the sky by the time the ribbon is drawn.
          const dx = x - VORTEX.x, dz = z - VORTEX.z;
          const turn = Math.max(round, 3.4 * armR[n] * w.speed / Math.max(22, Math.sqrt(dx * dx + dz * dz)));
          ux += (turn * dz + tx - ux) * leaving;
          uz += (-turn * dx + tz - 2.4 - uz) * leaving;
          // Carry the loose petals clear as the air slows in the middle.
          uy += (RISE_FROM * armL[n] + 0.4 * ty) * w.speed * 0.9 * leaving;
        } else if (k > 0 && stream[n] !== 2) {
          // Follow a place moving up the spiral, a little ahead to allow for
          // the time it takes the petal to follow the air. Late arrivals from
          // the slope feed the bottom while the first ones climb out of sight.
          const age = Math.max(0, turned - Math.max(0,bornT[n]-TURN_T-.8));
          const feed = Math.max(0, shell[n] - (until[n] < 0 ? 3.5 : .3));
          // The high air runs ahead of the lower turn. Waves travel more
          // slowly than the petals, packing them into narrow folds with
          // broad, sparse patches between. Leave the initial climb alone.
          const speed = 1 + shear*(.115*smooth(5,17,home)-.036);
          const centre = 1.15*feed + (.93*age*speed+.29)*armL[n]*(.06+.94*smooth(2,12,feed));
          const bend = shear*smooth(2.4,6.8,centre);
          const wave = 1.5*centre-.78*turned+.55*Math.sin(.65*centre-.4*turned);
          const ripple = 2.58*centre-.65*turned+1.2;
          const path = centre + bend*(.32*Math.sin(wave)+.095*Math.sin(ripple));
          plume(goal, path, age, opening, turned);
          band[n] = path;
          const wisps = smooth(.4,.89,Math.abs(slot[n])-.21*armK[n]);
          const swell = Math.sin(.78*path + .39*turned + 1.8*slot[n]);
          const spread = 1 + bend*(.40*Math.cos(wave)+.17*Math.cos(ripple));
          const width = (.37 + .59*(1-armK[n]) + 1.54*wisps + .21*swell)*(.56+.024*path)*lane*spread;
          const goalX = goal[0] + width*(slot[n] + .4*swell);
          const goalZ = goal[2] + 1.74*width*slot[n];
          const goalY = goal[1] + width*(top[n]*.55 + .35*Math.sin(1.37*path+armR[n]*17))
            + (.12+1.12*wisps)*Math.sin(.56*path+slot[n]*3.4+.74*turned);
          const pull = (1.58+1.3*armK[n])*(.45+.55*smooth(TURN_T-.63,TURN_T+2.6,T));
          const dx = goalX - x, dy = goalY - y, dz = goalZ - z;
          const limit = 8.6 + 3.2*drag + 8.9*opening;
          const follow = Math.min(pull, limit/Math.sqrt(dx*dx+dy*dy+dz*dz+.01));
          ux += (dx * follow + tx * 0.45 - ux) * k;
          uy += (dy * follow + ty * 0.55 - uy) * k;
          uz += (dz * follow + tz * 0.45 - uz) * k;
          lag += (lagWhirl - lag) * k;
        } else if (k > 0) {
          const dx = x - VORTEX.x, dz = z - VORTEX.z;
          const turn = 5 * armR[n] * w.speed / Math.max(22, Math.sqrt(dx * dx + dz * dz));
          ux += (turn * dz + tx - ux) * k;
          uz += (-turn * dx + tz - uz) * k;
          // (it levels off over more metres while the air is fast)
          uy -= up * smooth(10 + 17 * drag - 5 * (pace - RISE_FROM) / (RISE_SPEED - RISE_FROM), 14 + 17 * drag, y) * k;
        }
      }
      if (returning && T > RELEASE_T - 1.5) {
        // Leave the path with its current velocity. No thinning, lifetime
        // or distance test: a light offshore breeze carries them away.
        const free = smooth(RELEASE_T - .9, RELEASE_T + 4.3, T);
        const current = .54 * Math.sin(.37*y + .15*z + T * .72);
        const trailing = stream[n] === 3;
        const across = trailing ? -.48 + 3.47 * drag : -2.14 - 2.31 * drag;
        const offshore = trailing ? (.48 + 1.17 * slip) * (1 - smooth(-16, -9, z)) : -.78 - 2.07 * slip;
        ux += (across + current + .38*tx - ux) * free;
        uy += (-.72 - 1.22 * fall[n] + current + .65*ty - uy) * free;
        uz += (offshore + .72*tz - uz) * free;
      }
      // The outer wake is drawn offshore before the ribbon unravels.
      if (stream[n] === 2 && T > TURN_T) {
        uz -= 4.8 * smooth(TURN_T, TURN_T + 3, T) * smooth(-14, 0, z);
      }
      let vx = V[i] + (ux - V[i]) * lag, vy = V[i + 1] + (uy - V[i + 1]) * (lag+.17*vyLag), vz = V[i + 2] + (uz - V[i + 2]) * lag;
      let ny = y + vy * STEP;
      const nx = x + vx * STEP, nz = z + vz * STEP;
      // down in the grass it lies where it lands, unless the wind is strong enough to roll it on
      // (one being carried up only skims it)
      const gy = groundAt(nx, nz) + 0.03;
      if (ny < gy) {
        ny = gy;
        if (carried) vy = Math.max(vy, 0);
        else { const keep = 0.75 * g; vx *= keep; vz *= keep; vy = 0; }
      }
      P[i] = nx; P[i + 1] = ny; P[i + 2] = nz;
      V[i] = vx; V[i + 1] = vy; V[i + 2] = vz;
    }
  }

  function reset() {
    alive = 0;
    simT = 0;
    turned = 0;
    band.fill(-1);
    back.fill(0);
  }
  function advance(T) {
    if (T < simT - 1e-6) reset();
    while (simT + STEP <= T + 1e-6) { simT += STEP; step(simT); }
    return { alive, simT };
  }
  return { P, V, band, again, gone, reset, advance };
}
