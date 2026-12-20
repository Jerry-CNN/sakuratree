// Renders the short film (?film) to an mp4, frame by frame: every frame is drawn
// once at its own film time and read straight out of the page, so nothing is
// dropped however slow a frame is to draw. Needs Chrome, and ffmpeg on the PATH.
// It serves the project itself (without hot reload, so editing a file half way
// through does not restart the page), and the page posts each frame's pixels back
// to it, which is the quick way: they go into ffmpeg as they are. --url uses a server
// that is already up, and --png asks for the slow way on purpose: each frame as a PNG
// through the debugging pipe (the same pixels, in more than twice the time).
//
//   node tools/render-film.mjs                       1920x1080, whole film -> film-1080p.mp4
//   node tools/render-film.mjs --size 3840x2160      4K
//   node tools/render-film.mjs --from 8 --to 13      only that stretch (seconds)
//   node tools/render-film.mjs --stills 2,9,16       only those seconds, as PNGs next to --out
//   other options: --out file.mp4  --url http://localhost:4173  --crf 16  --storm 70000  --field 60000
//                  --gust 1.5 (how full the crossing flight is drawn, 1 as designed; old = every petal)
//                  --grade 0 (the film's finishing grade: 1 as designed, 0 leaves it out)
//                  --end 63.5 (where the film ends, in seconds: 57 as designed, 63.5 runs on as it did before cut 42)
//                  --audio track.wav (laid under the picture)  --png
//   node tools/render-film.mjs --hdr 2 --from 14 --to 19     an HDR10 copy (HEVC, 10 bit, BT.2020 PQ): the same
//                  picture with its highlights let up to twice paper white, see src/hdr.js; --white 203 sets
//                  paper white in nits; --hdr 1 is the ordinary picture in that container, to compare with
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((a) => {
  const [k, ...v] = a.trim().split(/\s+/);
  return [k, v.join(' ') || true];
}));
const [W, H] = (args.size || '1920x1080').split('x').map(Number);
const peak = args.hdr ? Number(args.hdr === true ? 2 : args.hdr) : 0;
const out = args.out || `film-${H}p${peak ? '-hdr' : ''}.mp4`;
const white = Number(args.white) || 203;
let base = args.url, server = null, sink = null;
if (!base) {
  const { createServer } = await import('vite');
  // what the page posts to /__frame goes into ffmpeg, once ffmpeg is there
  const frames = {
    name: 'frames',
    configureServer(s) {
      s.middlewares.use('/__frame', (req, res) => {
        if (req.method !== 'POST' || !sink) { res.statusCode = 409; res.end(); return; }
        req.on('end', () => res.end());
        req.pipe(sink, { end: false });
      });
    },
  };
  server = await createServer({ server: { port: 5183, hmr: false }, logLevel: 'error', plugins: [frames] });
  await server.listen();
  base = server.resolvedUrls.local[0].replace(/\/$/, '');
}
const finish = async (code) => { await browser.close(); if (server) await server.close(); process.exit(code); };
const crf = args.crf || 16;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--window-size=1280,720', '--hide-scrollbars'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('[page]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.error('[page]', m.text()); });
await page.goto(`${base}/?film&render${args.storm ? `&storm=${args.storm}` : ''}${args.field ? `&field=${args.field}` : ''}${args.gust ? `&gust=${args.gust}` : ''}${args.grade ? `&grade=${args.grade}` : ''}${args.end ? `&end=${args.end}` : ''}${peak ? `&hdr=${peak}&white=${white}` : ''}`, { waitUntil: 'load' });
await page.waitForFunction('window.__film', { timeout: 180000 });
const { duration, fps, shed } = await page.evaluate(() => ({ duration: window.__film.duration, fps: window.__film.fps, shed: window.__film.shed }));
console.log(`${duration}s at ${fps} fps; the tree sheds ${(shed * 100).toFixed(0)}% of its blossom`);

// Puppeteer listens to the page's network traffic, and the browser would copy every posted frame to it
// (four times as long a frame). There is no public switch for that; without the private one, use the pipe.
const direct = !!server && !args.png && await page._client().send('Network.disable').then(() => true, () => false);
// A posted frame stays in the page's memory until its garbage is collected, and the page, which makes little
// garbage of its own, is in no hurry: at 4K the machine ran out of memory after 500 frames. So ask for a
// collection every half gigabyte posted.
const tidy = Math.max(1, Math.floor((512 << 20) / (W * H * (peak ? 6 : 4))));
const cdp = direct ? await page.createCDPSession() : null;

const grab = async (i) => Buffer.from(await page.evaluate((i, w, h) => window.__film.frame(i, w, h), i, W, H), 'base64');

if (args.stills) {
  // the petals are carried frame to frame, so the frames before each still are drawn too (small, and thrown away)
  const wanted = String(args.stills).split(',').map(Number).sort((a, b) => a - b);
  let i = 0;
  for (const T of wanted) {
    const target = Math.round(T * fps);
    for (; i < target; i++) await page.evaluate((i) => window.__film.frame(i, 320, 180, 'image/jpeg', 0.5).then(() => 0), i);
    const file = out.replace(/\.mp4$/, '') + `-${T}s.png`;
    await writeFile(file, await grab(i++));
    console.log('wrote', file);
  }
  await finish(0);
}

const first = Math.round((Number(args.from) || 0) * fps);
const lastFrame = Math.round(Math.min(duration, Number(args.to) || duration) * fps);
for (let i = 0; i < first; i++) await page.evaluate((i) => window.__film.frame(i, 320, 180, 'image/jpeg', 0.5).then(() => 0), i);

// the sound from where the picture starts
const audio = args.audio ? [...(first ? ['-ss', String(first / fps)] : []), '-i', args.audio, '-c:a', 'aac', '-b:a', '320k', '-shortest'] : [];
// An HDR frame does not fit an 8-bit PNG: the page hands it over as 16-bit PQ values (rows bottom to top), in
// pieces small enough to pass through the debugging pipe.
const PIECE = 12 << 20;
const grabHDR = async (i) => {
  const size = await page.evaluate((i, w, h) => window.__film.hdrFrame(i, w, h), i, W, H);
  const pieces = [];
  for (let a = 0; a < size; a += PIECE) pieces.push(Buffer.from(await page.evaluate((a, b) => window.__film.piece(a, b), a, Math.min(a + PIECE, size)), 'base64'));
  return Buffer.concat(pieces);
};
const nits = Math.round(peak * white);
// A player takes an HD film for BT.709. Left to itself ffmpeg turns the page's sRGB into the older BT.601 and
// says nothing in the file, and the player then shows it too yellow (red and green some five levels up in a
// sunset frame). So: that matrix, rounded properly, and the file says what it is.
const sdr = 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+bicubic,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
const ff = spawn('ffmpeg', peak ? [
  '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', `${W}x${H}`, '-framerate', String(fps), '-i', '-',
  ...audio,
  '-vf', 'vflip,format=gbrp16le,zscale=min=gbr:rin=full:m=2020_ncl:r=limited,format=yuv420p10le',
  '-c:v', 'libx265', '-crf', String(args.crf || 14), '-preset', 'slow', '-tag:v', 'hvc1',
  '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-color_range', 'tv',
  '-x265-params', `log-level=error:hdr10=1:hdr10-opt=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(${nits * 10000},50):max-cll=${nits},${Math.round(nits / 3)}`,
  '-movflags', '+faststart', out,
] : [
  '-y', '-loglevel', 'error',
  ...(direct ? ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`] : ['-f', 'image2pipe', '-c:v', 'png']), '-framerate', String(fps), '-i', '-',
  ...audio,
  '-vf', direct ? `vflip,${sdr}` : sdr,
  '-c:v', 'libx264', '-crf', String(crf), '-preset', 'slow', '-movflags', '+faststart', out,
], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise((resolve, reject) => ff.on('close', (code) => (code ? reject(new Error(`ffmpeg exited ${code}`)) : resolve())));

if (direct) sink = ff.stdin;
const t0 = Date.now();
for (let i = first; i < lastFrame; i++) {
  if (direct) {
    await page.evaluate((i, w, h) => window.__film.post(i, w, h, '/__frame'), i, W, H);
    if ((i - first) % tidy === tidy - 1) await cdp.send('HeapProfiler.collectGarbage');
  }
  else if (!ff.stdin.write(await (peak ? grabHDR(i) : grab(i)))) await new Promise((r) => ff.stdin.once('drain', r));
  if ((i - first) % 60 === 59) console.log(`${((i + 1) / fps).toFixed(0)}s of ${duration}s  (${(((Date.now() - t0) / (i - first + 1)) | 0)} ms a frame)`);
}
if (direct) await page.evaluate(() => window.__film.flush());
ff.stdin.end();
await done;
console.log('wrote', out, `${W}x${H}`, `${lastFrame - first} frames in ${((Date.now() - t0) / 1000) | 0}s`);
await finish(0);
