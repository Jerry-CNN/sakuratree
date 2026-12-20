import { createAir } from './storm.js';

let air;
self.onmessage = ({ data }) => {
  if (data.seed) {
    air = createAir(data.seed);
    return;
  }
  if (data.reset) {
    air.reset();
    return;
  }
  const { frame, epoch, buffer } = data;
  const { alive, simT } = air.advance(frame / 60);
  const xyz = 3 * alive;
  buffer.set(air.P.subarray(0, xyz));
  buffer.set(air.V.subarray(0, xyz), xyz);
  buffer.set(air.band.subarray(0, alive), 2 * xyz);
  self.postMessage({ frame, epoch, buffer, alive, simT }, [buffer.buffer]);
};
