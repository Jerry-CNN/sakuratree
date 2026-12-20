import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { GUST, HAZE, WIND, RAMP, blossomPose } from './materials.js';

// The film walks under the crown and stands a few metres from a hanging spray, near
// enough to tell one flower from the next. So its blossom has a sheet and a shader of its
// own; the wallpaper keeps blossomAtlas.js and createBlossomMaterial as they are.
//
// Every flower on the sheet is drawn at about the same size, whatever the size of the
// sprite: a small sprite is one flower, a larger one two, the largest an umbel. Flowers are
// seen from the front, from behind (the calyx and its stalk) and from the side (a cup on
// its stalk), and there are buds. Four numbers a texel:
//   R  coverage (the cut-out)
//   G  how light the petal is there: pale rims, deeper claws, veins, the darker band
//      where two petals lie over each other and the light has to cross both
//   B  how near the throat of a flower (deeper and redder), and the body of a bud
//   A  above the middle: stamens; below it: calyx, sepals and stalks
export const BLOOM_COLS = 8, BLOOM_ROWS = 4, BLOOM_INSET = 0.88;
const TAU = Math.PI * 2;

export function bloomAtlasPixels(cell = 160, seed = 29) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();
  const W = cell * BLOOM_COLS, H = cell * BLOOM_ROWS;
  // drawn in main memory: the pixels are read back, and come out the same every time
  const sheet = () => {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    return canvas.getContext('2d', { willReadFrequently: true });
  };
  const A = sheet(), B = sheet(); // A: coverage, tone, throat.  B: red stamens, green calyx
  A.fillStyle = 'rgb(0,170,40)'; // no coverage, but a mid petal tone so nothing dark bleeds in at an edge
  A.fillRect(0, 0, W, H);
  B.fillStyle = '#000';
  B.fillRect(0, 0, W, H);
  B.lineCap = A.lineCap = 'round';
  const both = (f) => { f(A); f(B); };
  const tone = (g) => `rgb(255,${Math.round(Math.min(255, g))},0)`;
  const WOOD = 'rgb(255,105,0)', GREEN = 'rgb(0,255,0)';

  // One petal from the heart of the flower along +y: broad, with the notched tip of a cherry.
  function petalPath(len, wid, notch) {
    const p = new Path2D();
    p.moveTo(0, 0);
    p.bezierCurveTo(wid * 0.95, len * 0.2, wid * 1.12, len * 0.86, wid * 0.22, len);
    p.lineTo(0, len - notch);
    p.lineTo(-wid * 0.22, len);
    p.bezierCurveTo(-wid * 1.12, len * 0.86, -wid * 0.95, len * 0.2, 0, 0);
    p.closePath();
    return p;
  }
  function petal(angle, len, wid, shade, outside = false) {
    const path = petalPath(len, wid, rr(0.07, 0.15) * len);
    both((c) => { c.save(); c.rotate(angle); });
    const g = A.createLinearGradient(0, 0, 0, len);
    if (outside) { // the back of a petal is plainer, and pale all the way down
      g.addColorStop(0, tone(128 * shade)); g.addColorStop(0.45, tone(196 * shade)); g.addColorStop(1, tone(240 * shade));
    } else {
      g.addColorStop(0, tone(76 * shade)); g.addColorStop(0.24, tone(138 * shade));
      g.addColorStop(0.58, tone(210 * shade)); g.addColorStop(1, tone(255 * shade));
    }
    A.fillStyle = g;
    A.fill(path);
    B.fillStyle = '#000'; // whatever was drawn before lies behind it
    B.fill(path);
    // veins fan out from the claw
    A.globalCompositeOperation = 'multiply';
    A.strokeStyle = 'rgb(255,224,255)';
    A.lineWidth = Math.max(0.5, len * 0.013);
    for (let v = -2; v <= 2; v++) {
      A.beginPath();
      A.moveTo(0, len * 0.1);
      A.quadraticCurveTo(v * wid * 0.3, len * 0.45, v * wid * 0.37, len * (0.87 - 0.05 * Math.abs(v)));
      A.stroke();
    }
    A.globalCompositeOperation = 'source-over';
    both((c) => c.restore());
    return { angle, path };
  }
  // where a petal lies over its neighbour the light crosses both
  function overlaps(petals, ring = true) {
    A.globalCompositeOperation = 'multiply';
    A.fillStyle = 'rgb(255,198,255)';
    for (let k = 0; k < petals.length - (ring ? 0 : 1); k++) {
      const p = petals[k], q = petals[(k + 1) % petals.length];
      A.save();
      A.rotate(p.angle);
      A.clip(p.path);
      A.rotate(q.angle - p.angle);
      A.fill(q.path);
      A.restore();
    }
    A.globalCompositeOperation = 'source-over';
  }
  function stalk(x0, y0, x1, y1, w, bow = 0) {
    const mx = (x0 + x1) / 2 - (y1 - y0) * bow, my = (y0 + y1) / 2 + (x1 - x0) * bow;
    both((c) => {
      c.lineWidth = w;
      c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(mx, my, x1, y1);
    });
    A.strokeStyle = WOOD; A.stroke();
    B.strokeStyle = GREEN; B.stroke();
  }
  function wood(draw) {
    both((c) => { c.beginPath(); draw(c); });
    A.fillStyle = WOOD; A.fill();
    B.fillStyle = GREEN; B.fill();
  }

  // An open flower seen from the front, or (back) from behind: the five sepals of its
  // calyx, and its stalk coming toward the eye. `tilt` squashes it as if turned a little.
  function open(x, y, r, { tilt = 1, shade = 1, wide = rr(0.4, 0.47), back = false, turn = rr(0, TAU) } = {}) {
    both((c) => { c.save(); c.translate(x, y); c.rotate(rr(0, TAU)); c.scale(1, tilt); });
    const petals = [];
    // laid down in a shuffled order so they overlap unevenly
    for (const k of [0, 2, 4, 1, 3]) {
      petals[k] = petal(turn + (k / 5) * TAU + rr(-0.1, 0.1), r * rr(0.92, 1.04), r * wide * rr(0.94, 1.06), shade * rr(0.88, 1), back);
    }
    overlaps(petals);
    if (back) {
      for (let k = 0; k < 5; k++) {
        both((c) => { c.save(); c.rotate(turn + ((k + 0.5) / 5) * TAU); });
        wood((c) => {
          c.moveTo(-r * 0.075, r * 0.04);
          c.quadraticCurveTo(-r * 0.1, r * 0.27, 0, r * 0.45);
          c.quadraticCurveTo(r * 0.1, r * 0.27, r * 0.075, r * 0.04);
          c.closePath();
        });
        both((c) => c.restore());
      }
      wood((c) => c.arc(0, 0, r * 0.14, 0, TAU));
      const a = rr(0, TAU), d = r * rr(0.4, 0.85);
      stalk(0, 0, Math.cos(a) * d, Math.sin(a) * d, r * 0.075, rr(-0.15, 0.15));
    } else {
      // the throat: deep and red, with the stamens standing out of it
      A.globalCompositeOperation = 'lighter';
      let g = A.createRadialGradient(0, 0, 0, 0, 0, r * 0.37);
      g.addColorStop(0, 'rgb(0,0,255)'); g.addColorStop(0.45, 'rgb(0,0,150)'); g.addColorStop(1, 'rgb(0,0,0)');
      A.fillStyle = g;
      A.beginPath(); A.arc(0, 0, r * 0.37, 0, TAU); A.fill();
      A.globalCompositeOperation = 'multiply';
      g = A.createRadialGradient(0, 0, 0, 0, 0, r * 0.42);
      g.addColorStop(0, 'rgb(255,118,255)'); g.addColorStop(1, 'rgb(255,255,255)');
      A.fillStyle = g;
      A.beginPath(); A.arc(0, 0, r * 0.42, 0, TAU); A.fill();
      A.globalCompositeOperation = 'source-over';
      const n = 12 + Math.floor(rand() * 8);
      for (let i = 0; i < n; i++) {
        const a = rr(0, TAU), d = r * rr(0.14, 0.36), cx = Math.cos(a), cy = Math.sin(a);
        B.strokeStyle = 'rgb(120,0,0)';
        B.lineWidth = Math.max(0.6, r * 0.014);
        B.beginPath(); B.moveTo(cx * r * 0.03, cy * r * 0.03); B.lineTo(cx * d, cy * d); B.stroke();
        B.fillStyle = 'rgb(255,0,0)';
        B.beginPath(); B.arc(cx * d, cy * d, Math.max(0.9, r * 0.034), 0, TAU); B.fill();
      }
    }
    both((c) => c.restore());
  }

  // The calyx tube and the stalk below it; the flower or bud grows out of it along +y.
  function calyx(r, len = rr(0.82, 0.98), k = 1) {
    stalk(0, -r * 0.2, rr(-0.14, 0.14) * r, -r * len, Math.max(1, r * 0.06), rr(-0.12, 0.12));
    wood((c) => c.ellipse(0, -r * 0.09, r * 0.105 * k, r * 0.2 * k, 0, 0, TAU));
  }
  function sepal(side, r, k = 1) {
    wood((c) => {
      c.moveTo(side * r * 0.05, -r * 0.02);
      c.quadraticCurveTo(side * r * 0.2 * k, r * 0.04, side * r * 0.27 * k, r * 0.2 * k);
      c.quadraticCurveTo(side * r * 0.1, r * 0.12, -side * r * 0.02, r * 0.05);
      c.closePath();
    });
  }
  // A flower seen from the side, opening along `angle`: a cup of petals fanned out of its
  // calyx. `spread` 1 is fully open, less than that a flower still opening.
  function side(x, y, r, angle = 0, { spread = 1, shade = 1 } = {}) {
    both((c) => { c.save(); c.translate(x, y); c.rotate(angle); });
    calyx(r);
    const fan = 0.3 + 0.62 * spread, wid = r * (0.3 + 0.09 * spread);
    // the two on the far side, darker; then the near ones; last the one that faces the eye
    const far = [petal(-0.36 * fan, r * rr(0.9, 0.98), wid * 0.95, shade * 0.7), petal(0.36 * fan, r * rr(0.9, 0.98), wid * 0.95, shade * 0.74)];
    overlaps(far, false);
    const near = [petal(-fan, r * rr(0.9, 1.0), wid, shade * 0.9, true), petal(fan, r * rr(0.9, 1.0), wid, shade * 0.94, true)];
    near.splice(1, 0, petal(rr(-0.06, 0.06), r * rr(0.8, 0.88), wid * 1.16, shade, true));
    overlaps(near, false);
    sepal(-1, r); sepal(1, r);
    both((c) => c.restore());
  }
  function bud(x, y, r, angle = 0) {
    both((c) => { c.save(); c.translate(x, y); c.rotate(angle); });
    calyx(r, rr(0.8, 0.98), 0.85);
    const h = r * rr(0.36, 0.44), w = r * rr(0.19, 0.23);
    both((c) => { c.beginPath(); c.ellipse(0, h * 0.95, w, h, 0, 0, TAU); });
    const g = A.createLinearGradient(0, 0, 0, h * 2);
    g.addColorStop(0, 'rgb(255,96,150)'); g.addColorStop(1, 'rgb(255,190,60)');
    A.fillStyle = g; A.fill();
    B.fillStyle = '#000'; B.fill();
    // the furled petals show as one curved seam
    A.globalCompositeOperation = 'multiply';
    A.strokeStyle = 'rgb(255,205,255)';
    A.lineWidth = Math.max(0.6, r * 0.022);
    A.beginPath(); A.moveTo(-w * 0.3, h * 0.25); A.quadraticCurveTo(w * 0.5, h * 0.9, -w * 0.05, h * 1.9); A.stroke();
    A.globalCompositeOperation = 'source-over';
    sepal(-1, r, 0.8); sepal(1, r, 0.8);
    both((c) => c.restore());
  }
  // Several on their stalks from one point at the foot of the cell: [x, y, r, kind].
  // A flower seen from the side opens the way its stalk points.
  function umbel(cx, cy, C, flowers) {
    const bx = cx + rr(-0.03, 0.03) * C, by = cy - 0.46 * C;
    for (const [x, y] of flowers) stalk(bx, by, cx + x * C, cy + y * C, Math.max(1, C * 0.016), rr(-0.1, 0.1));
    for (const [x, y, r, kind] of flowers) {
      const fx = cx + x * C, fy = cy + y * C, out = Math.atan2(-(fx - bx), fy - by) + rr(-0.25, 0.25);
      if (kind === 'side') side(fx, fy, r * C, out, { shade: rr(0.84, 0.96) });
      else if (kind === 'half') side(fx, fy, r * C, out, { spread: rr(0.25, 0.5), shade: rr(0.84, 0.96) });
      else if (kind === 'bud') bud(fx, fy, r * C, out);
      else open(fx, fy, r * C, { tilt: rr(0.8, 1), shade: rr(0.84, 1), back: kind === 'back' });
    }
  }

  const C = cell;
  const cells = [
    // row 0: one open flower, from the front; the petals broader or narrower, some turned a little
    ...[0.4, 0.43, 0.46, 0.41, 0.48, 0.44, 0.42, 0.45].map((wide, i) => (x, y) => open(x, y, C * rr(0.43, 0.46), { wide, tilt: i % 3 === 2 ? rr(0.8, 0.92) : 1 })),
    // row 1: from behind (four); from the side, open and opening; buds
    ...[0, 1, 2, 3].map(() => (x, y) => open(x, y, C * rr(0.43, 0.46), { back: true })),
    (x, y) => side(x, y - C * 0.02, C * 0.46),
    (x, y) => side(x, y - C * 0.02, C * 0.45, 0, { spread: 0.8 }),
    (x, y) => side(x, y - C * 0.02, C * 0.44, 0, { spread: 0.35 }),
    (x, y) => umbel(x, y, C, [[-0.11, 0.02, 0.34, 'bud'], [0.12, 0.14, 0.38, 'bud']]),
    // row 2: two
    (x, y) => umbel(x, y, C, [[-0.2, 0.06, 0.27], [0.19, 0.18, 0.28]]),
    (x, y) => umbel(x, y, C, [[-0.22, 0.0, 0.3, 'side'], [0.16, 0.15, 0.28]]),
    (x, y) => umbel(x, y, C, [[0.21, 0.02, 0.27, 'back'], [-0.17, 0.17, 0.28]]),
    (x, y) => umbel(x, y, C, [[0.22, -0.06, 0.3, 'bud'], [-0.08, 0.14, 0.31]]),
    (x, y) => umbel(x, y, C, [[-0.2, 0.02, 0.3, 'side'], [0.2, 0.04, 0.3, 'side']]),
    (x, y) => umbel(x, y, C, [[-0.24, -0.08, 0.26, 'bud'], [0.2, -0.02, 0.24], [-0.04, 0.2, 0.27]]),
    (x, y) => umbel(x, y, C, [[-0.2, 0.1, 0.27, 'back'], [0.2, 0.0, 0.3, 'side']]),
    (x, y) => umbel(x, y, C, [[0.2, -0.02, 0.3, 'half'], [-0.14, 0.16, 0.29]]),
    // row 3: three
    (x, y) => umbel(x, y, C, [[-0.24, -0.05, 0.25], [0.24, 0.0, 0.25], [0.0, 0.23, 0.26]]),
    (x, y) => umbel(x, y, C, [[-0.25, -0.04, 0.27, 'side'], [0.24, 0.02, 0.25], [-0.02, 0.23, 0.26]]),
    (x, y) => umbel(x, y, C, [[-0.23, 0.1, 0.25], [0.25, -0.06, 0.27, 'side'], [0.04, 0.24, 0.25, 'back']]),
    (x, y) => umbel(x, y, C, [[-0.27, -0.12, 0.22, 'bud'], [0.24, -0.02, 0.25], [-0.14, 0.17, 0.26], [0.1, 0.25, 0.23, 'back']]),
    (x, y) => umbel(x, y, C, [[-0.24, 0.02, 0.26], [0.24, 0.06, 0.25], [0.0, 0.25, 0.25, 'half']]),
    (x, y) => umbel(x, y, C, [[-0.25, -0.02, 0.27, 'side'], [0.25, -0.02, 0.27, 'side'], [0.0, 0.21, 0.27]]),
    (x, y) => umbel(x, y, C, [[-0.22, 0.14, 0.25, 'back'], [0.24, 0.1, 0.25], [-0.02, -0.08, 0.24], [0.22, -0.14, 0.2, 'bud']]),
    (x, y) => umbel(x, y, C, [[-0.24, 0.0, 0.25], [0.25, 0.04, 0.26, 'half'], [0.0, 0.24, 0.26]]),
  ];
  cells.forEach((draw, i) => {
    const cx = ((i % BLOOM_COLS) + 0.5) * cell, cy = (Math.floor(i / BLOOM_COLS) + 0.5) * cell;
    // each drawing sits inside an empty margin (BLOOM_INSET of the cell), so the smaller
    // mip levels do not smear one cell into the next
    both((c) => {
      c.save();
      c.translate(cx, cy); c.scale(BLOOM_INSET, BLOOM_INSET); c.translate(-cx, -cy);
      c.beginPath(); c.rect(cx - cell / 2 + 2, cy - cell / 2 + 2, cell - 4, cell - 4); c.clip();
    });
    draw(cx, cy);
    both((c) => c.restore());
  });

  const a = A.getImageData(0, 0, W, H).data, b = B.getImageData(0, 0, W, H).data;
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = a[i]; data[i + 1] = a[i + 1]; data[i + 2] = a[i + 2];
    data[i + 3] = 128 + ((b[i] - b[i + 1]) >> 1);
  }
  return { data, width: W, height: H };
}

export function createBloomAtlas() {
  const { data, width, height } = bloomAtlasPixels();
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// The crown's blossom in the film. The same points, wind and baked light as the wallpaper's
// (createBlossomMaterial), and the same moment each one leaves; what differs:
//   aPad    xyz: which way the pad of blossom a flower belongs to faces there, w: how far
//           out from the heart of the pad it is. Light and dark follow the pad, so a pad
//           reads as one rounded mass (lit rim, rose within, plum underneath) and not as
//           flowers lit one by one at random
//   aSpray  x: one number for the whole spray, y: how far along it (0 its base, 1 its tip)
//   ref     where the film mostly stands: which flowers show their face, their back or
//           their side is settled from there once, so none changes as the eye moves
export function createBloomMaterial({ sunDir, time, scale, atlas, ref, leave, maxSize = 0.03, glow = 0.68, lace = false, motion = null }) {
  return new THREE.ShaderMaterial({
    defines: lace ? { LACE: 1 } : {},
    alphaToCoverage: true,
    uniforms: {
      ...motion?.uniforms,
      uSunDir: { value: sunDir }, uTime: time, uGust: GUST, uScale: scale, uMaxSize: { value: maxSize },
      uAtlas: { value: atlas }, uGlow: { value: glow }, uLeaveT: leave, uRef: { value: ref },
    },
    vertexShader: /* glsl */ `
      attribute float aLight;
      attribute float aShade;
      attribute float aGlow;
      attribute vec3 aNormal;
      attribute vec4 aRand;
      attribute float aFlex;
      attribute float aLeave;
      attribute float aShoulder;
      attribute vec4 aPad;
      attribute vec2 aSpray;
      uniform float uLeaveT;
      uniform float uTime;
      uniform float uScale;
      uniform float uMaxSize;
      uniform float uGlow;
      uniform vec3 uSunDir;
      uniform vec3 uRef;
      varying float vLight;
      varying vec3 vMul;
      varying vec3 vAdd;
      varying vec4 vTurn;
      varying vec3 vTilt;
      varying vec4 vCell;
      varying vec3 vSun;
      ${HAZE}
      ${motion?.shader ?? WIND}
      void main() {
        vec3 p = position;
        float ph = aRand.y * 6.2831;
        ${blossomPose(motion)}
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        vec3 V = normalize(cameraPosition - p);
        // the pad's own form, with a little of each flower's own facing left in it
        vec3 form = normalize(aPad.xyz + 0.2 * aNormal);
        ${motion ? 'form = turnWood(form, bend);' : ''}
        float skin = aPad.w;
        float ndl = dot(form, uSunDir) * 0.5 + 0.5;
        // thin petals pass the low sun through when it is behind them
        float back = pow(max(dot(-V, uSunDir), 0.0), 3.0);
        float L = aLight * (0.42 + 0.58 * ndl) + aLight * back * 0.22;
        // looking toward the sun, the crown itself glows
        L += pow(aLight + 1e-4, 0.12) * back * back * 1.25;
        // and deeper in, the light that soaks through from the sun's side
        L += aGlow * uGlow * (0.7 + 0.3 * ndl) * (1.0 - smoothstep(0.3, 0.85, L));
        // what the dusk sky gives the parts the sun cannot reach
        L += aShade * 0.13 * (0.55 + 0.45 * ndl);
        // the top of a pad catches the sky, its underside sinks into shade, and its heart
        // is darker than its skin
        L *= 0.78 + 0.34 * form.y;
        L *= 0.86 + 0.2 * smoothstep(0.2, 0.95, skin);
        L *= 0.85 + 0.3 * aRand.z;
        // sparks only along the rims that face the sun; in the shade a few embers, faint
        float rim = smoothstep(0.3, 0.75, aLight) * smoothstep(0.45, 0.95, skin) * smoothstep(-0.1, 0.5, dot(form, uSunDir));
        L += aRand.w * (0.05 + 0.3 * rim) * (0.4 + 0.6 * max(aShade, aLight));
        // whole sprays, here and there, glow a deeper red than their neighbours
        L += smoothstep(0.7, 0.84, aRand.z) * 0.24 * (0.35 + 0.65 * aShade);
        L *= 1.0 + 0.05 * sin(uTime * 2.1 + ph * 9.0);
        // The larger flower masses have a cool underside even where
        // the low sun is shining through individual petals.
        float layer = smoothstep(.12,.84,aShoulder+.08*aShade);
        L *= mix(.48,1.075,layer);
        // in the shade of the crown a spray here and there still smoulders red
        float ember = smoothstep(0.66, 0.88, fract(aSpray.x * 3.17 + 0.37)) * (0.35 + 0.65 * aShade);
        L += ember * 0.27 * (1.0 - smoothstep(0.28, 0.6, L));
        // Keep colour in the crowded sunlit sprays.
        L -= 0.23 * max(0.0, L - 0.57);
        L = min(L, 0.932 + 0.046 * aRand.w * rim);
        // The colour is looked up in the next stage, petal by petal (down the ramp toward the
        // claw of each petal and into the throat). What goes on from here: the light, the
        // tint of the spray (paler, pinker, deeper), and what the sky and the evening air add.
        vec3 tint = vec3(1.0, 0.85 + 0.35 * aRand.z, 0.77 + 0.36 * fract(aSpray.x * 7.3) + 0.05 * (fract(aRand.y * 31.7) - 0.5));
        vec3 fill = vec3(0.012, 0.007, 0.022) * (form.y * 0.5 + 0.5) * max(aShade, 0.3);
        vec3 air = applyHaze(vec3(0.0), p, cameraPosition, uSunDir);
        float clear = applyHaze(vec3(1.0), p, cameraPosition, uSunDir).x - air.x;
        vLight = L;
        vMul = tint * clear;
        vAdd = fill * clear + air;

        // ---- which drawing, and how it lies ----
        vec3 nv = mat3(viewMatrix) * ${motion ? 'turnWood(aNormal, bend)' : 'aNormal'};
        float pick = fract(aRand.y * 13.7), coin = fract(aRand.z * 5.3 + aRand.y);
        float facing = dot(aNormal, normalize(uRef - position));
        float cell, row, lean = 1.0;
        if (aRand.x > 0.13) { row = 3.0; cell = floor(pick * 8.0); }
        else if (aRand.x > 0.1) { row = 2.0; cell = floor(pick * 8.0); }
        else if (aSpray.y > 0.87 && coin < 0.55) { row = 1.0; cell = 7.0; }
        else if (abs(facing) < 0.3) { row = 1.0; cell = 4.0 + floor(pick * 3.0); }
        else if (facing < 0.0 && coin < 0.5) { row = 1.0; cell = floor(pick * 4.0); lean = 0.0; }
        else { row = 0.0; cell = floor(pick * 8.0); lean = 0.0; }
        float cs = cos(ph), sn = sin(ph);
        if (lean > 0.5) {
          // it opens away from its spray, the way its stalk points; never without a direction
          vec2 away = normalize(nv.xy + 0.35 * vec2(cs, sn));
          vTurn = vec4(away.y, -away.x, away.x, away.y);
          vTilt = vec3(1.0, 0.0, 1.0);
        } else {
          // turned its own way, and seen foreshortened when it faces away from the eye
          vTurn = vec4(cs, -sn, sn, cs);
          vTilt = vec3(normalize(nv.xy + vec2(1e-4, 0.0)), mix(0.5, 1.0, abs(nv.z)));
        }
        float size = min(aRand.x * uScale / -mv.z, uScale * uMaxSize);
        // it works loose, and is gone
        float stay = 1.0 - smoothstep(aLeave - 0.05, aLeave + 0.08, uLeaveT);
        size *= stay;
        if (stay <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vCell = vec4(cell, row, size, ph);
        // which way the sun lies across the picture: the side of a flower toward it is the lighter
        vec3 sv = mat3(viewMatrix) * uSunDir;
        vSun = vec3(normalize(sv.xy + vec2(1e-4, 0.0)), 0.16 + 0.1 * smoothstep(0.2, 0.8, aLight));
        gl_PointSize = size;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uAtlas;
      varying float vLight;
      varying vec3 vMul;
      varying vec3 vAdd;
      varying vec4 vTurn;
      varying vec3 vTilt;
      varying vec4 vCell;
      varying vec3 vSun;
      ${RAMP}
      void main() {
        vec2 pc = gl_PointCoord * 2.0 - 1.0;
        pc.y = -pc.y;
        // foreshorten along the direction the flower leans, then turn it
        vec2 q = pc + vTilt.xy * dot(pc, vTilt.xy) * (1.0 / vTilt.z - 1.0);
        q = vec2(dot(q, vTurn.xy), dot(q, vTurn.zw));
        if (max(abs(q.x), abs(q.y)) > 0.985) discard;
        vec4 tex = texture2D(uAtlas, (vCell.xy + q * ${(0.5 * BLOOM_INSET).toFixed(3)} + 0.5) * vec2(${(1 / BLOOM_COLS).toFixed(5)}, ${(1 / BLOOM_ROWS).toFixed(5)}));
        float size = vCell.z;
        // too small to draw petals: an uneven soft dab of the same weight
        float r = length(q) + 0.14 * sin(atan(q.y, q.x) * 3.0 + vCell.w * 5.0);
        float dab = 1.0 - smoothstep(0.5, 0.86, r);
        float detail = smoothstep(3.0, 7.0, size);
        float soft = clamp(fwidth(tex.r), 0.06, 0.3);
        float a = mix(dab, smoothstep(0.5 - soft, 0.5 + soft, tex.r), detail);
        if (a < 0.05) discard;
        // (The picture has one sample to a pixel, so a soft edge cannot be drawn as one: left
        // at that, a flower a few pixels across is a square chip, all of its soft rim solid.
        // Its rim is broken up instead, as much of it kept as it is opaque. ?chips=1 leaves it.)
        #ifdef LACE
        if (a < fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
        #endif
        // pale at the rim of a petal; toward its claw and in the throat the colour runs back
        // down the ramp: gold to rose to red
        // (a flower a few pixels across has no room for a dark heart: it would only stipple the crown)
        float near = smoothstep(5.0, 12.0, size);
        // Not every flower shows the eye its heart: turned a little, its own petals hide the
        // throat. And in the shade of the crown a heart as deep as in the sun is a black dot.
        // (Every heart alike, a spray is a sheet of dots.)
        float heart = mix(0.2, 1.0, smoothstep(0.28, 0.7, fract(vCell.w * 9.173 + 0.37))) * mix(0.55, 1.0, smoothstep(0.14, 0.5, vLight));
        float down = (0.2 * (1.0 - tex.g) * mix(0.45, 1.0, near) + 0.24 * tex.b * near * heart) * detail;
        vec3 c = ramp(vLight - down) * mix(1.0 - 0.3 * r, 0.7 + 0.56 * tex.g, detail);
        // stamens: pale gold where the flower is lit; calyx, sepals and stalk: dark wine
        float fine = detail * smoothstep(7.0, 14.0, size);
        vec3 rimCol = ramp(vLight);
        vec3 gold = mix(rimCol, vec3(1.5, 1.05, 0.42) * (0.05 + dot(rimCol, vec3(0.3, 0.5, 0.2))), 0.75) * 1.25;
        c = mix(c, gold, clamp(tex.a * 2.0 - 1.1, 0.0, 1.0) * fine);
        vec3 wine = ramp(vLight - 0.22) * vec3(0.42, 0.2, 0.3) + vec3(0.012, 0.004, 0.008);
        c = mix(c, wine, clamp(1.0 - tex.a * 2.0, 0.0, 1.0) * detail);
        // the side toward the sun
        c *= 1.0 + vSun.z * dot(pc, vSun.xy) * detail;
        c = c * vMul + vAdd;
        gl_FragColor = vec4(c, a);
      }`,
  });
}
