// The final pass with its top opened again, for an HDR copy of the film (?film&render&hdr=2,
// and &white=203 for where paper white sits; only tools/render-film.mjs --hdr asks for it).
//
// Everything up to and including the grade is the film's own final pass, word for word: what
// that makes is the picture as light on an ordinary screen, 0 to 1. An ordinary screen has to
// press the sun, the glow round it and the lit rims of the clouds flat against its white. Here
// that top is let go again: what sat near white rises to `peak` times paper white, while the
// middle and the dark of the picture stay exactly where the grade put them. The result is
// written as HDR10 values (BT.2020 primaries, PQ) instead of gamma 2.2. With a peak of 1 nothing
// is opened: that is the ordinary film in the same container, to hold the HDR copy against.

export const PAPER_WHITE = 203;   // nits: where the white of an ordinary screen sits in HDR (BT.2408)

const SDR_TAIL = 'col = pow(max(col, 0.0), vec3(1.0 / 2.2));';
const UNIFORMS = 'uniform float uRays, uTime, uFade, uExposure, uGrain;';

const HDR_TAIL = /* glsl */ `
      // The top opens. Scaled by the brightest channel, so a deep orange stays orange as it
      // brightens; the fourth power keeps everything below a bright cloud where it was.
      col = max(col, 0.0);
      float top = min(max(col.r, max(col.g, col.b)), 1.0);
      col /= 1.0 - top * top * top * top * (1.0 - 1.0 / uPeak);
      // the grade can leave a channel a hair over 1; nothing goes above the peak the file declares
      col *= min(1.0, uPeak / max(max(col.r, max(col.g, col.b)), 1e-5));
      // the fade to black is a fade of the encoded picture in the SDR film; the same in light
      col *= pow(uFade, 2.2);
      // BT.709 primaries to BT.2020, then absolute light as PQ (SMPTE ST 2084)
      col = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0114, 0.8956) * col;
      vec3 y = pow(max(col, 0.0) * (uWhite / 10000.0), vec3(0.1593017578125));
      col = pow((0.8359375 + 18.8515625 * y) / (1.0 + 18.6875 * y), vec3(78.84375));
      // the same grain, at the size it has in the middle of the SDR picture
      col += (hash(gl_FragCoord.xy + fract(uTime * 0.37) * 311.0) - 0.5) * 0.010 * uGrain * uFade;
      gl_FragColor = vec4(col, 1.0);
    }`;

export function hdrFinalShader(FinalShader, peak, white = PAPER_WHITE) {
  const src = FinalShader.fragmentShader;
  const at = src.indexOf(SDR_TAIL);
  if (at < 0 || !src.includes(UNIFORMS)) throw new Error('hdr.js: the final pass in post.js has changed; its last lines are no longer the ones this replaces');
  return {
    defines: { ...FinalShader.defines },
    uniforms: { ...FinalShader.uniforms, uPeak: { value: peak }, uWhite: { value: white } },
    vertexShader: FinalShader.vertexShader,
    fragmentShader: src.slice(0, at).replace(UNIFORMS, `${UNIFORMS}\n    uniform float uPeak, uWhite;`) + HDR_TAIL.trimStart(),
  };
}

// A half float (as read back from the composer's buffer) to a 16-bit code value, 0..1 -> 0..65535.
let table = null;
export function halfToCode() {
  if (table) return table;
  table = new Uint16Array(65536);
  for (let h = 0; h < 32768; h++) {             // the negative half stays 0
    const e = (h >> 10) & 31, m = h & 1023;
    const v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? 0 : Infinity) : (1 + m / 1024) * 2 ** (e - 15);
    table[h] = Math.round(Math.min(v, 1) * 65535);
  }
  return table;
}
