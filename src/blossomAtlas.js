import * as THREE from 'three';
import { mulberry32 } from './noise.js';

// A small sheet of cherry-blossom sprites, painted once at start-up: open
// flowers, flowers seen edge-on, little umbels and buds. The colour comes from
// the lighting, so the sheet only stores shape:
//   R  coverage (the cut-out)
//   G  how light the petal is there (pale rims, deeper throats, creases)
//   B  how close to the throat of a flower (tinted deeper and redder)
export const ATLAS_COLS = 4, ATLAS_ROWS = 2;
// the share of each cell its drawing fills; the sampler reads the same share
export const ATLAS_INSET = 0.88;

export function createBlossomAtlas(cell = 160, seed = 17) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();
  const canvas = document.createElement('canvas');
  canvas.width = cell * ATLAS_COLS;
  canvas.height = cell * ATLAS_ROWS;
  const ctx = canvas.getContext('2d');
  // no coverage, but a mid petal tone so nothing dark bleeds in at the cut-out's edge
  ctx.fillStyle = 'rgb(0,170,40)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const rgb = (g, b) => `rgb(255,${Math.round(g)},${Math.round(b)})`;

  // One petal, pointing along +y from the origin: broad, with the notched tip of a cherry.
  function petal(len, wid, shade) {
    const notch = rr(0.06, 0.14) * len;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(wid * 0.95, len * 0.2, wid * 1.12, len * 0.86, wid * 0.22, len);
    ctx.lineTo(0, len - notch);
    ctx.lineTo(-wid * 0.22, len);
    ctx.bezierCurveTo(-wid * 1.12, len * 0.86, -wid * 0.95, len * 0.2, 0, 0);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0.0, rgb(70 * shade, 255));
    g.addColorStop(0.22, rgb(130 * shade, 190));
    g.addColorStop(0.55, rgb(205 * shade, 60));
    g.addColorStop(1.0, rgb(255 * shade, 0));
    ctx.fillStyle = g;
    ctx.fill();
    // the crease down the middle
    ctx.strokeStyle = rgb(150 * shade, 90);
    ctx.lineWidth = Math.max(1, len * 0.03);
    ctx.beginPath();
    ctx.moveTo(0, len * 0.12);
    ctx.lineTo(0, len * 0.7);
    ctx.stroke();
  }

  // An open flower; `tilt` squashes it as if seen from the side.
  function flower(x, y, r, tilt = 1, shade = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rr(0, Math.PI * 2));
    ctx.scale(1, tilt);
    const turn = rr(0, Math.PI * 2);
    // lay the petals down in a shuffled order so they overlap unevenly
    const order = [0, 2, 4, 1, 3];
    for (const k of order) {
      ctx.save();
      ctx.rotate(turn + (k / 5) * Math.PI * 2 + rr(-0.12, 0.12));
      petal(r * rr(0.9, 1.05), r * rr(0.4, 0.5), shade * rr(0.86, 1));
      ctx.restore();
    }
    // throat and stamens
    const t = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.3);
    t.addColorStop(0, rgb(60 * shade, 255));
    t.addColorStop(1, 'rgba(255,90,255,0)');
    ctx.fillStyle = t;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgb(255, 120);
    for (let i = 0; i < 7; i++) {
      const a = rr(0, Math.PI * 2), d = r * rr(0.12, 0.3);
      ctx.beginPath();
      ctx.arc(Math.cos(a) * d, Math.sin(a) * d, Math.max(0.8, r * 0.035), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // A flower seen edge-on: a cup of three or four petals fanned from the stalk.
  function cup(x, y, r, shade = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rr(0, Math.PI * 2));
    const n = rand() < 0.5 ? 3 : 4;
    for (let k = 0; k < n; k++) {
      ctx.save();
      ctx.rotate((k / (n - 1) - 0.5) * rr(1.1, 1.7));
      petal(r * rr(0.95, 1.15), r * rr(0.34, 0.44), shade * rr(0.8, 1));
      ctx.restore();
    }
    ctx.fillStyle = rgb(80 * shade, 255);
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.05, r * 0.16, r * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function bud(x, y, r) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rr(0, Math.PI * 2));
    const g = ctx.createLinearGradient(0, -r, 0, r);
    g.addColorStop(0, rgb(90, 255));
    g.addColorStop(1, rgb(170, 150));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.55, r, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const C = cell;
  const cells = [
    // 0, 1: a single open flower
    (x, y) => flower(x, y, C * 0.42),
    (x, y) => flower(x, y, C * 0.4, rr(0.62, 0.8)),
    // 2, 3: an umbel of three or four, one behind the others
    (x, y) => {
      flower(x - C * 0.14, y - C * 0.16, C * 0.24, 0.8, 0.8);
      flower(x + C * 0.17, y - C * 0.06, C * 0.25, 0.9, 0.9);
      flower(x - C * 0.04, y + C * 0.17, C * 0.27);
    },
    (x, y) => {
      cup(x - C * 0.2, y - C * 0.18, C * 0.22, 0.78);
      flower(x + C * 0.16, y - C * 0.17, C * 0.22, 0.85, 0.86);
      flower(x - C * 0.16, y + C * 0.14, C * 0.24, 0.92, 0.94);
      flower(x + C * 0.16, y + C * 0.17, C * 0.23);
    },
    // 4: two flowers with buds still closed beside them
    (x, y) => {
      bud(x - C * 0.25, y + C * 0.2, C * 0.11);
      bud(x + C * 0.26, y - C * 0.24, C * 0.1);
      flower(x - C * 0.1, y - C * 0.12, C * 0.27, 0.86, 0.88);
      flower(x + C * 0.12, y + C * 0.14, C * 0.27);
    },
    // 5: flowers seen from the side
    (x, y) => {
      cup(x - C * 0.14, y - C * 0.1, C * 0.3, 0.85);
      cup(x + C * 0.14, y + C * 0.12, C * 0.3);
    },
    // 6: a dense head of small flowers
    (x, y) => {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + rr(-0.3, 0.3), d = i === 5 ? 0 : C * rr(0.17, 0.24);
        flower(x + Math.cos(a) * d, y + Math.sin(a) * d, C * rr(0.17, 0.2), rr(0.75, 1), 0.78 + 0.044 * i);
      }
    },
    // 7: one flower, half open, with buds
    (x, y) => {
      bud(x + C * 0.2, y + C * 0.2, C * 0.12);
      bud(x - C * 0.24, y + C * 0.1, C * 0.1);
      cup(x - C * 0.02, y - C * 0.08, C * 0.34);
    },
  ];
  cells.forEach((draw, i) => {
    const cx = ((i % ATLAS_COLS) + 0.5) * cell, cy = (Math.floor(i / ATLAS_COLS) + 0.5) * cell;
    // each drawing sits inside an empty margin (ATLAS_INSET of the cell), so the
    // smaller mip levels do not smear one cell into the next
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(ATLAS_INSET, ATLAS_INSET);
    ctx.translate(-cx, -cy);
    ctx.beginPath();
    ctx.rect(cx - cell / 2 + 2, cy - cell / 2 + 2, cell - 4, cell - 4);
    ctx.clip();
    draw(cx, cy);
    ctx.restore();
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.flipY = false;
  return texture;
}
