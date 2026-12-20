// A petal follows the wind independently of its neighbours. For playback
// divide the birth list between workers, keeping the same 60 Hz steps as
// the export. Each worker sends back its part of a frame in birth order.
export function playback(seed, air) {
  const { bornT } = seed.arrays;
  if (!window.Worker || bornT.length < 25000) return null;
  const count = Math.min(7, Math.max(2, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
  const first = Math.ceil(bornT[0] * 60);
  const workers = [], pending = new Map();
  let epoch = 0, queued = first - 1, shown = -1, current = null;
  let failed = false;
  function stop() {
    for (const part of workers) part.worker.terminate();
    pending.clear();
    failed = true;
    air.reset();
  }
  try {
    for (let i = 0; i < count; i++) {
      const start = Math.floor(i * bornT.length / count), end = Math.floor((i + 1) * bornT.length / count);
      const worker = new Worker(new URL('./stormWorker.js', import.meta.url), { type: 'module' });
      const part = { worker, start, length: end - start, spare: [] };
      workers.push(part);
      const arrays = {};
      for (const [name, data] of Object.entries(seed.arrays)) {
        const stride = data.length / bornT.length;
        arrays[name] = data.slice(start * stride, end * stride);
      }
      worker.onerror = stop;
      worker.onmessage = ({ data }) => {
        if (data.epoch !== epoch || failed) return;
        const row = pending.get(data.frame);
        row.parts[i] = data;
        row.received++;
      };
      worker.postMessage({ seed: { ...seed, arrays } });
    }
  } catch {
    stop();
    return null;
  }

  function reset() {
    epoch++;
    pending.clear();
    for (const { worker } of workers) worker.postMessage({ reset: true });
    queued = first - 1;
    shown = -1;
    current = null;
    air.reset();
  }
  // Keep a short lead. Reuse the transferred arrays as soon as the
  // corresponding frame is consumed, including skipped display frames.
  function ready(T) {
    if (failed) return true;
    const frame = Math.floor((T + 1e-6) * 60);
    if (frame === shown) return true;
    if (frame < shown) reset();
    queued = Math.max(queued, frame - 1);
    while (queued < frame + 10) {
      const next = ++queued;
      pending.set(next, { parts: [], received: 0 });
      for (const part of workers) {
        const buffer = part.spare.pop() || new Float32Array(part.length * 7);
        part.worker.postMessage({ frame: next, epoch, buffer }, [buffer.buffer]);
      }
    }
    if (frame >= first) {
      const row = pending.get(frame);
      if (row.received < count) return false;
      current = { alive: 0, simT: row.parts[0].simT };
      row.parts.forEach(({ alive, buffer }, i) => {
        const { start } = workers[i], xyz = alive * 3;
        air.P.set(buffer.subarray(0, xyz), 3 * start);
        air.V.set(buffer.subarray(xyz, 2 * xyz), 3 * start);
        air.band.set(buffer.subarray(2 * xyz, 7 * alive), start);
        current.alive += alive;
      });
      for (const [id, item] of pending) {
        if (id > frame) break;
        item.parts.forEach(({ buffer }, i) => workers[i].spare.push(buffer));
        pending.delete(id);
      }
    }
    shown = frame;
    return true;
  }
  return { ready, reset, get sample() { return failed ? null : current; } };
}
