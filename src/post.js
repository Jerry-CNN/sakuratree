// Final pass: light shafts streaming from the sun, filmic tone curve, grade,
// vignette, grain, and the sRGB encode. Input is linear HDR.
// The film adds a grade of its own on top (FILM_GRADE, ?grade=); the wallpaper never compiles it.
export const FinalShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSunUV: { value: null },
    uRays: { value: 0.0 },
    uTime: { value: 0 },
    uFade: { value: 1 },
    uExposure: { value: 0.9 },
    uGrain: { value: 1.0 },
    uGrade: { value: 0.0 },
    uDusk: { value: 0.0 },
    uRose: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform vec2 uSunUV;
    uniform float uRays, uTime, uFade, uExposure, uGrain;
    #ifdef FILM_GRADE
    uniform float uGrade, uDusk, uRose;
    #endif
    varying vec2 vUv;
    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;

      if (uRays > 0.0) {
        const int N = 30;
        vec2 delta = (uSunUV - vUv) * (0.92 / float(N));
        vec2 uv = vUv + delta * hash(gl_FragCoord.xy + fract(uTime) * 91.7);
        vec3 acc = vec3(0.0);
        float w = 1.0;
        for (int i = 0; i < N; i++) {
          uv += delta;
          vec3 s = texture2D(tDiffuse, clamp(uv, 0.0, 1.0)).rgb;
          acc += min(s, vec3(12.0)) * smoothstep(2.4, 6.0, max(s.r, max(s.g, s.b))) * w;
          w *= 0.955;
        }
        col += acc / float(N) * uRays;
      }

      // the lens darkens toward the corners before the film responds, so a sun
      // near the edge of the frame still burns out to white
      vec2 q = vUv - 0.5;
      col *= 1.0 - dot(q, q) * 0.42;

      #ifdef FILM_GRADE
      // The film's evening (uDusk, 0 as it opens to 1 as it ends): what the sun still reaches goes
      // from gold toward ember and loses a little of its strength, and the shade takes on the blue
      // of the sky over it. Done on the light itself, before the film responds.
      if (uDusk > 0.0) {
        float top = max(col.r, max(col.g, col.b));
        col *= mix(vec3(1.0), vec3(0.98, 0.80, 0.84), uDusk * smoothstep(0.22, 1.7, top));
        col *= mix(vec3(1.0), vec3(0.86, 0.95, 1.13), uDusk * (1.0 - smoothstep(0.015, 0.42, top)));
        col *= 1.0 - 0.11 * uDusk;
      }
      // While the sky is full of petals (uRose, film.js roseAt) they throw the sun's light back down:
      // what lies in the shade under them (the hill, the bole, the two of them) takes a flush of it.
      // The bright things keep their own colour.
      if (uRose > 0.0) {
        float top = max(col.r, max(col.g, col.b));
        col *= 1.0 + uRose * vec3(0.30, 0.07, 0.15) * (1.0 - smoothstep(0.08, 0.75, top));
      }
      #endif

      // Film curve. Mapping each channel alone turns deep reds orange as they
      // brighten, so most of the curve is applied to the brightest channel and
      // the colour kept; only the very top is allowed to bleach.
      col *= uExposure;
      float m = max(col.r, max(col.g, col.b)) + 1e-5;
      vec3 held = col * ((1.0 - exp(-m)) / m);
      vec3 bleached = 1.0 - exp(-col);
      col = mix(held, bleached, 0.3 + 0.5 * smoothstep(1.2, 5.0, m));

      // a gentle toe, then the dusk air: the darkest shadows do not reach black,
      // they float on a thin violet veil
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(0.66, 1.0, smoothstep(0.0, 0.22, l));
      col = mix(vec3(l), col, 1.06);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.3);
      col = mix(col * vec3(0.9, 0.94, 1.14), col, smoothstep(0.02, 0.3, l));
      col += vec3(0.0040, 0.0030, 0.0058) * (1.0 - smoothstep(0.0, 0.06, l));

      #ifdef FILM_GRADE
      // The film's finishing grade, worked on the picture as a screen shows it and handed back as
      // light, so the lines below (and the HDR copy's own ending) meet it unchanged. Three small
      // moves: a little more bend in the curve; the bright middle lifted (cloud tops, petals in
      // the sun, her blouse) while whatever is already near white in any channel is left alone,
      // so the sun keeps its edge and the red of the sky its depth; and the pale colours a little
      // fuller, the ones already full left as they are. uGrade 1 is the film, 0 leaves it out.
      if (uGrade > 0.0) {
        vec3 g = pow(max(col, 0.0), vec3(1.0 / 2.2));
        g += uGrade * 0.06 * (g * g * (3.0 - 2.0 * g) - g);
        float gl = dot(g, vec3(0.2126, 0.7152, 0.0722));
        float top = max(g.r, max(g.g, g.b));
        float lift = clamp((gl - 0.45) / 0.45, 0.0, 1.0);
        g += uGrade * 0.22 * (1.0 - g) * lift * sqrt(lift) * (1.0 - 0.7 * smoothstep(0.8, 1.0, top));
        gl = dot(g, vec3(0.2126, 0.7152, 0.0722));
        top = max(g.r, max(g.g, g.b));
        float pale = clamp(1.0 - (top - min(g.r, min(g.g, g.b))) / max(top, 1e-4), 0.0, 1.0);
        g = gl + (g - gl) * (1.0 + uGrade * 0.18 * pale * sqrt(pale));
        col = pow(clamp(g, 0.0, 1.0), vec3(2.2));
      }
      #endif

      col = pow(max(col, 0.0), vec3(1.0 / 2.2));
      col += (hash(gl_FragCoord.xy + fract(uTime * 0.37) * 311.0) - 0.5) * 0.022 * uGrain;
      gl_FragColor = vec4(col * uFade, 1.0);
    }`,
};
