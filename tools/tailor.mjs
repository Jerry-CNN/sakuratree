// CPU helpers for tailor.py. Meshopt and the exact head transform come from
// the same Three installation as the player. stdout carries binary arrays.
import { readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { loadGirl } from '../src/girlModel.js';

const emit = a => process.stdout.write(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
function glb(path) {
  const b = readFileSync(path), size = b.readUInt32LE(12);
  const doc = JSON.parse(b.toString('utf8', 20, 20 + size));
  return { b, size, doc, data: b.subarray(28 + size) };
}
async function extract() {
  globalThis.ProgressEvent = class {};
  globalThis.self = globalThis;
  const { b, size, doc } = glb('assets/girl.glb');
  // Load only the old positions and topology. The head keeps its own
  // textures at runtime, and is never re-quantised by this tool.
  delete doc.materials;
  delete doc.meshes[0].primitives[0].material;
  delete doc.images;
  delete doc.textures;
  b.fill(32, 20, 20 + size);
  b.write(JSON.stringify(doc), 20);
  const { geometry } = await loadGirl('data:model/gltf-binary;base64,' + b.toString('base64'), { face: Math.PI / 3 });
  const a = glb('assets/source/girl25-a.glb');
  const { accessors, bufferViews } = a.doc;
  emit(new Uint32Array([geometry.attributes.position.count, geometry.index.count, accessors[0].count, accessors[3].count]));
  emit(geometry.attributes.position.array);
  emit(geometry.index.array);
  for (const id of [0, 2, 3]) {
    const v = bufferViews[accessors[id].bufferView].extensions.EXT_meshopt_compression;
    const out = new Uint8Array(v.count * v.byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, v.count, v.byteStride, a.data.subarray(v.byteOffset, v.byteOffset + v.byteLength), v.mode, v.filter);
    emit(out);
  }
  const jpg = bufferViews[a.doc.images[1].bufferView];
  emit(a.data.subarray(jpg.byteOffset, jpg.byteOffset + jpg.byteLength));
}

// Orthographic depth from a Fibonacci sphere. Cosine-weighted visibility
// is baked into vertices, including the inside of the cuffs and pleats.
function visibility(p, n, f) {
  const N = p.length / 3, S = 1536, K = 96;
  const depth = new Float32Array(S * S), x = new Float32Array(N), y = x.slice(), z = x.slice();
  const open = x.slice(), total = x.slice();
  for (let k = 0; k < K; ++k) {
    const a = k * 2.39996323, h = (2 * k + 1) / K - 1;
    const r = Math.sqrt(1 - h * h), c = Math.cos(a), s = Math.sin(a);
    depth.fill(-1e6);
    for (let i = 0; i < N; i++) {
      const u = p[i * 3], v = p[i * 3 + 1] - .31, w = p[i * 3 + 2];
      const d = c * u + s * w;
      x[i] = S * (.5 + .68 * (s * u - c * w));
      y[i] = S * (.5 + .68 * (v * r - d * h));
      z[i] = h * v + r * d;
    }
    for (let j = 0; j < f.length; j += 3) {
      const A = f[j], B = f[j + 1], C = f[j + 2], x0 = x[A], y0 = y[A];
      const bx = x[B] - x0, by = y[B] - y0, cx = x[C] - x0, cy = y[C] - y0;
      const det = bx * cy - cx * by;
      if (Math.abs(det) < 1e-6) continue;
      const x1 = Math.ceil(Math.min(x0,x[B],x[C])), x2 = Math.floor(Math.max(x0,x[B],x[C]));
      const y1 = Math.ceil(Math.min(y0,y[B],y[C])), y2 = Math.floor(Math.max(y0,y[B],y[C]));
      for (let Y = y1; Y <= y2; Y++) for (let X = x1; X <= x2; X++) {
        const b = ((X - x0) * cy - (Y - y0) * cx) / det;
        const m = ((Y - y0) * bx - (X - x0) * by) / det;
        if (b < 0 || m < 0 || b + m > 1) continue;
        const d = z[A] + b * (z[B] - z[A]) + m * (z[C] - z[A]);
        const pixel = Y * S + X;
        if (d > depth[pixel]) depth[pixel] = d;
      }
    }
    for (let i = 0; i < N; i++) {
      const w = h*n[3*i+1] + r*(c*n[3*i] + s*n[3*i+2]);
      if (w <= 0) continue;
      const d = depth[Math.round(y[i])*S + Math.round(x[i])] - z[i];
      total[i] += w;
      if (d * w < .0011) open[i] += w;
    }
  }
  for (let i = 0; i < N; i++) open[i] /= Math.max(.001, total[i]);
  return open;
}

if (process.argv[2] === 'extract') await extract();
else {
  const input = readFileSync(0);
  const N = input.readUInt32LE(0), F = input.readUInt32LE(4);
  const p = new Float32Array(input.buffer, input.byteOffset + 8, N*3);
  const n = new Float32Array(input.buffer, input.byteOffset + 8 + N*12, N*3);
  const f = new Uint32Array(input.buffer, input.byteOffset + 8 + N*24, F*3);
  if (process.argv[2] === 'ao') emit(visibility(p,n,f));
  else {
    await MeshoptSimplifier.ready;
    const mask = new Uint8Array(input.buffer, input.byteOffset + 8 + N*24 + F*12, N);
    const [reduced] = MeshoptSimplifier.simplifyWithAttributes(f, p, 3, n, 3, [.004,.004,.004], mask, 90000 * 3, .003, ['LockBorder']);
    emit(reduced);
  }
}
