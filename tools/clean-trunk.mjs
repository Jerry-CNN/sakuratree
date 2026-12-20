// Turns the raw Tripo export into the trunk the scene loads.
//
//   node tools/clean-trunk.mjs [assets/source/sakura-trunk.tripo.glb] [assets/sakura-trunk.glb]
//
// The generator was asked for a bare tree but still hung paper-thin "foliage
// cards" all over the crown, fused to the branches. They are told apart from
// wood by thickness: looking inward from a triangle of real wood there is an
// opposite wall a sensible distance away, seen from the inside; a card has
// nothing behind it. The threshold also drops the sculpt's thinnest sticks,
// which the scene regrows as flowering twigs. The survivors are written back out as a plain GLB (no
// meshopt, no quantization) with the base-colour and normal maps.
import fs from 'node:fs';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
async function readGlb(path) {
  await MeshoptDecoder.ready;
  const b = fs.readFileSync(path);
  const jlen = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + jlen).toString('utf8'));
  const bin = b.subarray(20 + jlen + 8);
  const views = json.bufferViews.map((v) => {
    const ext = v.extensions?.EXT_meshopt_compression;
    if (ext) {
      const src = new Uint8Array(bin.buffer, bin.byteOffset + (ext.byteOffset || 0), ext.byteLength);
      const out = new Uint8Array(ext.count * ext.byteStride);
      MeshoptDecoder.decodeGltfBuffer(out, ext.count, ext.byteStride, src, ext.mode, ext.filter);
      return { data: out, stride: ext.byteStride };
    }
    return { data: new Uint8Array(bin.buffer, bin.byteOffset + (v.byteOffset || 0), v.byteLength), stride: v.byteStride };
  });
  const accessor = (i) => {
    const a = json.accessors[i], v = views[a.bufferView], T = TYPES[a.componentType], n = SIZE[a.type];
    const stride = v.stride || T.BYTES_PER_ELEMENT * n;
    const out = new Float32Array(a.count * n);
    const dv = new DataView(v.data.buffer, v.data.byteOffset + (a.byteOffset || 0));
    const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
    const norm = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 1;
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = dv[get](k * stride + c * T.BYTES_PER_ELEMENT, true) / norm;
    return out;
  };
  const prim = json.meshes[0].primitives[0];
  return { json, views, position: accessor(prim.attributes.POSITION), normal: accessor(prim.attributes.NORMAL), uv: accessor(prim.attributes.TEXCOORD_0), index: Uint32Array.from(accessor(prim.indices)) };
}

// ---- thickness test ------------------------------------------------------------
async function classify(path, { tMin = 0.006, tMax = 0.34, RES = 96 } = {}) {
  const g = await readGlb(path);
  const pos = g.position, idx = g.index, n = pos.length / 3, F = idx.length / 3;
  // triangle data
  const cen = new Float32Array(F * 3), nor = new Float32Array(F * 3), area = new Float32Array(F);
  for (let f = 0; f < F; f++) {
    const a = idx[f*3]*3, b = idx[f*3+1]*3, c = idx[f*3+2]*3;
    const ux = pos[b]-pos[a], uy = pos[b+1]-pos[a+1], uz = pos[b+2]-pos[a+2];
    const vx = pos[c]-pos[a], vy = pos[c+1]-pos[a+1], vz = pos[c+2]-pos[a+2];
    let nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
    const l = Math.hypot(nx, ny, nz) || 1e-20;
    area[f] = l / 2; nor[f*3] = nx/l; nor[f*3+1] = ny/l; nor[f*3+2] = nz/l;
    cen[f*3] = (pos[a]+pos[b]+pos[c])/3; cen[f*3+1] = (pos[a+1]+pos[b+1]+pos[c+1])/3; cen[f*3+2] = (pos[a+2]+pos[b+2]+pos[c+2])/3;
  }
  // grid
  const lo = [-0.52, -0.02, -0.52], size = 1.04, cell = size / RES;
  const cells = new Map();
  const ci = (v, k) => Math.max(0, Math.min(RES - 1, Math.floor((v - lo[k]) / cell)));
  for (let f = 0; f < F; f++) {
    const mn = [9,9,9], mx = [-9,-9,-9];
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) { const v = pos[idx[f*3+k]*3+c]; mn[c] = Math.min(mn[c], v); mx[c] = Math.max(mx[c], v); }
    for (let z = ci(mn[2],2); z <= ci(mx[2],2); z++) for (let y = ci(mn[1],1); y <= ci(mx[1],1); y++) for (let x = ci(mn[0],0); x <= ci(mx[0],0); x++) {
      const key = x + RES * (y + RES * z); let l = cells.get(key); if (!l) cells.set(key, l = []); l.push(f);
    }
  }
  const stamp = new Int32Array(F).fill(-1); let rayId = 0;
  // returns [t, hitFace] of nearest hit, or [Infinity,-1]
  function cast(ox, oy, oz, dx, dy, dz, skip, maxT) {
    rayId++;
    let x = ci(ox,0), y = ci(oy,1), z = ci(oz,2);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const inv = (d) => (Math.abs(d) < 1e-12 ? 1e12 : 1 / Math.abs(d));
    const tdx = cell * inv(dx), tdy = cell * inv(dy), tdz = cell * inv(dz);
    let tx = ((dx > 0 ? lo[0] + (x + 1) * cell - ox : ox - (lo[0] + x * cell))) * inv(dx);
    let ty = ((dy > 0 ? lo[1] + (y + 1) * cell - oy : oy - (lo[1] + y * cell))) * inv(dy);
    let tz = ((dz > 0 ? lo[2] + (z + 1) * cell - oz : oz - (lo[2] + z * cell))) * inv(dz);
    let best = Infinity, bf = -1, tEnter = 0;
    for (;;) {
      const l = cells.get(x + RES * (y + RES * z));
      if (l) for (const f of l) {
        if (f === skip || stamp[f] === rayId) continue; stamp[f] = rayId;
        const a = idx[f*3]*3, b = idx[f*3+1]*3, c = idx[f*3+2]*3;
        const e1x = pos[b]-pos[a], e1y = pos[b+1]-pos[a+1], e1z = pos[b+2]-pos[a+2];
        const e2x = pos[c]-pos[a], e2y = pos[c+1]-pos[a+1], e2z = pos[c+2]-pos[a+2];
        const px = dy*e2z-dz*e2y, py = dz*e2x-dx*e2z, pz = dx*e2y-dy*e2x;
        const det = e1x*px+e1y*py+e1z*pz; if (Math.abs(det) < 1e-16) continue;
        const id = 1 / det, sx0 = ox-pos[a], sy0 = oy-pos[a+1], sz0 = oz-pos[a+2];
        const u = (sx0*px+sy0*py+sz0*pz)*id; if (u < -1e-5 || u > 1.00001) continue;
        const qx = sy0*e1z-sz0*e1y, qy = sz0*e1x-sx0*e1z, qz = sx0*e1y-sy0*e1x;
        const v = (dx*qx+dy*qy+dz*qz)*id; if (v < -1e-5 || u + v > 1.00001) continue;
        const t = (e2x*qx+e2y*qy+e2z*qz)*id;
        if (t > 1e-6 && t < best) { best = t; bf = f; }
      }
      const tExit = Math.min(tx, ty, tz);
      if (best <= tExit || tExit > maxT) break;
      if (tx <= ty && tx <= tz) { x += sx; tx += tdx; if (x < 0 || x >= RES) break; }
      else if (ty <= tz) { y += sy; ty += tdy; if (y < 0 || y >= RES) break; }
      else { z += sz; tz += tdz; if (z < 0 || z >= RES) break; }
      tEnter = tExit;
    }
    return best <= maxT ? [best, bf] : [Infinity, -1];
  }
  // cone of rays around the inward normal
  const CONE = [[0, 0]]; for (let k = 0; k < 6; k++) CONE.push([0.45, (k / 6) * Math.PI * 2]);
  const thick = new Float32Array(F), score = new Float32Array(F);
  for (let f = 0; f < F; f++) {
    const nx = nor[f*3], ny = nor[f*3+1], nz = nor[f*3+2];
    // tangent basis
    let tx = Math.abs(nx) < 0.9 ? 1 : 0, ty = Math.abs(nx) < 0.9 ? 0 : 1, tz = 0;
    let bx = ny*tz-nz*ty, by = nz*tx-nx*tz, bz = nx*ty-ny*tx; let l = Math.hypot(bx,by,bz); bx/=l; by/=l; bz/=l;
    tx = by*nz-bz*ny; ty = bz*nx-bx*nz; tz = bx*ny-by*nx;
    let good = 0, ts = [];
    for (const [ang, phi] of CONE) {
      const s = Math.sin(ang), c = Math.cos(ang), cp = Math.cos(phi), sp = Math.sin(phi);
      const dx = -nx*c + (tx*cp+bx*sp)*s, dy = -ny*c + (ty*cp+by*sp)*s, dz = -nz*c + (tz*cp+bz*sp)*s;
      const [t, hf] = cast(cen[f*3]-nx*1e-5, cen[f*3+1]-ny*1e-5, cen[f*3+2]-nz*1e-5, dx, dy, dz, f, tMax);
      if (hf < 0) continue;
      const exits = nor[hf*3]*dx + nor[hf*3+1]*dy + nor[hf*3+2]*dz > 0.0;
      if (exits && t >= tMin) { good++; ts.push(t); }
    }
    score[f] = good / CONE.length;
    ts.sort((a, b) => a - b); thick[f] = ts.length ? ts[ts.length >> 1] : 0;
  }
  return { g, pos, idx, F, n, cen, nor, area, thick, score };
}


// ---- tidy the labels -------------------------------------------------------------
async function clean(path, { minWood = 400, holeMax = 600, tMax = 0.6 } = {}) {
  const r = await classify(path, { tMax });
  const { pos, idx, F, n, score } = r;
  const W = 1e-4; const map = new Map(); const weld = new Int32Array(n); let wn = 0;
  for (let i = 0; i < n; i++) { const k = `${Math.round(pos[i*3]/W)},${Math.round(pos[i*3+1]/W)},${Math.round(pos[i*3+2]/W)}`; let w = map.get(k); if (w === undefined) { w = wn++; map.set(k, w); } weld[i] = w; }
  const edgeFaces = new Map();
  for (let f = 0; f < F; f++) for (let k = 0; k < 3; k++) { const a = weld[idx[f*3+k]], b = weld[idx[f*3+(k+1)%3]]; if (a === b) continue; const key = a < b ? a * 1e6 + b : b * 1e6 + a; let l = edgeFaces.get(key); if (!l) edgeFaces.set(key, l = []); l.push(f); }
  const wood = new Uint8Array(F); for (let f = 0; f < F; f++) wood[f] = score[f] >= 0.5 ? 1 : 0;
  const components = (want) => {
    const par = new Int32Array(F).map((_, i) => i);
    const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    for (const l of edgeFaces.values()) { let first = -1; for (const f of l) if (wood[f] === want) { if (first < 0) first = f; else par[find(f)] = find(first); } }
    const comps = new Map();
    for (let f = 0; f < F; f++) if (wood[f] === want) { const k = find(f); let c = comps.get(k); if (!c) comps.set(k, c = { faces: [], open: 0 }); c.faces.push(f); }
    for (const l of edgeFaces.values()) if (l.length === 1 && wood[l[0]] === want) comps.get(find(l[0])).open++;
    return [...comps.values()];
  };
  // 1. holes punched in the wood by the thickness test: card patches with no free edge
  let filled = 0;
  for (const c of components(0)) if (c.open === 0 && c.faces.length < holeMax) { for (const f of c.faces) wood[f] = 1; filled += c.faces.length; }
  // 2. scraps of card that passed as wood: small islands
  let dropped = 0;
  for (const c of components(1)) if (c.faces.length < minWood) { for (const f of c.faces) wood[f] = 0; dropped += c.faces.length; }
  const comps = components(1).map((c) => c.faces.length).sort((a, b) => b - a);
  return { ...r, wood, weld, wn, filled, dropped, comps };
}


// ---- write --------------------------------------------------------------------
const src = process.argv[2] ?? 'assets/source/sakura-trunk.tripo.glb';
const dst = process.argv[3] ?? 'assets/sakura-trunk.glb';
const r = await clean(src);
const { g, wood, idx, F } = r;
const remap = new Int32Array(r.n).fill(-1);
const P = [], N = [], UV = [], I = [];
for (let f = 0; f < F; f++) {
  if (!wood[f]) continue;
  for (let k = 0; k < 3; k++) {
    const v = idx[f * 3 + k];
    if (remap[v] < 0) {
      remap[v] = P.length / 3;
      P.push(g.position[v * 3], g.position[v * 3 + 1], g.position[v * 3 + 2]);
      N.push(g.normal[v * 3], g.normal[v * 3 + 1], g.normal[v * 3 + 2]);
      UV.push(g.uv[v * 2], g.uv[v * 2 + 1]);
    }
    I.push(remap[v]);
  }
}
const mat = g.json.materials[0];
const imageOf = (texIndex) => g.json.images[g.json.textures[texIndex].source];
const base = imageOf(mat.pbrMetallicRoughness.baseColorTexture.index);
const normal = imageOf(mat.normalTexture.index);
const chunks = [], views = [];
let offset = 0;
const addView = (bytes, target) => {
  const pad = (4 - (bytes.byteLength % 4)) % 4;
  views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
  chunks.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), Buffer.alloc(pad));
  offset += bytes.byteLength + pad;
  return views.length - 1;
};
const pos32 = Float32Array.from(P);
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < pos32.length; i++) { min[i % 3] = Math.min(min[i % 3], pos32[i]); max[i % 3] = Math.max(max[i % 3], pos32[i]); }
const vPos = addView(pos32, 34962), vNor = addView(Float32Array.from(N), 34962), vUv = addView(Float32Array.from(UV), 34962);
const vIdx = addView(Uint32Array.from(I), 34963);
const vBase = addView(g.views[base.bufferView].data), vNormal = addView(g.views[normal.bufferView].data);
const count = pos32.length / 3;
const json = {
  asset: { version: '2.0', generator: 'sakuratree clean-trunk' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ name: 'sakura-trunk', mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
  materials: [{ name: 'bark', doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 }, normalTexture: { index: 1 } }],
  textures: [{ sampler: 0, source: 0 }, { sampler: 0, source: 1 }],
  samplers: [{ magFilter: 9729, minFilter: 9987 }],
  images: [{ bufferView: vBase, mimeType: base.mimeType, name: 'basecolor' }, { bufferView: vNormal, mimeType: normal.mimeType, name: 'normal' }],
  accessors: [
    { bufferView: vPos, componentType: 5126, count, type: 'VEC3', min, max },
    { bufferView: vNor, componentType: 5126, count, type: 'VEC3' },
    { bufferView: vUv, componentType: 5126, count, type: 'VEC2' },
    { bufferView: vIdx, componentType: 5125, count: I.length, type: 'SCALAR' },
  ],
  bufferViews: views,
  buffers: [{ byteLength: offset }],
};
let jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc((4 - (jsonBytes.length % 4)) % 4, 0x20)]);
const bin = Buffer.concat(chunks);
const header = Buffer.alloc(12);
header.write('glTF', 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + jsonBytes.length + 8 + bin.length, 8);
const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonBytes.length, 0); jh.write('JSON', 4);
const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.write('BIN\0', 4);
fs.writeFileSync(dst, Buffer.concat([header, jh, jsonBytes, bh, bin]));
console.log(`${src}: ${F} triangles, ${I.length / 3} kept as wood (${r.filled} refilled, ${r.dropped} scraps dropped), ${count} vertices -> ${dst}`);
