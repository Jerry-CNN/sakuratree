import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { createSky, DECKS } from './sky.js';
import { createLitMaterial, createBlossomMaterial, createFlowerMaterial, createGrassMaterial, createFineGrassMaterial, GUST } from './materials.js';
import { buildTree } from './tree.js';
import { loadTrunk } from './trunkModel.js';
import { traceLimbs, traceCrown } from './limbs.js';
import { mulberry32 } from './noise.js';
import { createBlossomAtlas } from './blossomAtlas.js';
import { heightAt, fallAway, buildTerrain, buildFlowers, buildGrass, buildFineGrass, nearPath, buildRocks, TREE_XZ } from './terrain.js';
import { buildGirl } from './girl.js';
import { loadGirl } from './girlModel.js';
import { createHair } from './hair.js';
import { createPetals, createMotes, createBirds } from './atmosphere.js';
import { FinalShader } from './post.js';
import { FILM, START, STAND, EYE, RELEASE_T, windAt, petalShift, cameraAt, fadeAt, duskAt, roseAt, SUN_SINKS, endFilmAt } from './film.js';
import { createStorm, createReachPetal } from './storm.js';

const query = new URLSearchParams(location.search);
// ?t=12 freezes time (for stills); ?still also disables camera motion
const fixedTime = query.has('t') ? parseFloat(query.get('t')) : null;
// ?film plays the short film; ?film=12.5 holds it at that second; ?film&render hands
// the frames to tools/render-film.mjs one at a time instead of playing
const filmOn = query.has('film');
const filmHold = filmOn && query.get('film') !== '' ? parseFloat(query.get('film')) : null;
const filmRender = filmOn && query.has('render');
const still = query.has('still') || fixedTime !== null || filmHold !== null || filmRender;
const num = (name, fallback) => (query.has(name) ? parseFloat(query.get(name)) : fallback);
// (?end=63.5: the film as it ran before cut 42, on through the fox and the girl looking at each other)
if (filmOn && query.has('end')) endFilmAt(num('end', FILM.end));
// (the film walks to the edge of the hill: see terrain.js; ?far shows that hill on its own)
fallAway(filmOn || query.has('far'), filmOn);

// ---- composition ---------------------------------------------------------
// Matched to the painting: a low viewpoint tilted up at the tree, the sun
// 33 degrees to the right and just touching the horizon.
const DEG = Math.PI / 180;
const SUN_AZ = 32 * DEG, SUN_EL = 0.45 * DEG;
const sunDir = new THREE.Vector3(Math.sin(SUN_AZ) * Math.cos(SUN_EL), Math.sin(SUN_EL), -Math.cos(SUN_AZ) * Math.cos(SUN_EL));
const CAM = new THREE.Vector3(0, 2.0, 12);
const PITCH = 16.6 * DEG;
const HFOV = 81 * DEG;
const GIRL = new THREE.Vector3(4.0, 0, 2.4);
GIRL.y = heightAt(GIRL.x, GIRL.z) - 0.03;
// In the film she has company (cast.js): a fox sits on the flat stone at the brink where
// the trail ends, a little to her left, and birds go home over the clouds. ?fox=off and
// ?birds=off leave them out; ?cast=still keeps her and the fox from moving.
const cast = filmOn ? await import('./cast.js') : null;
const castMoves = cast && query.get('cast') !== 'still';
const FOX = cast && query.get('fox') !== 'off' ? new THREE.Vector3(num('foxx', 2.12), 0, num('foxz', 1.15)) : null;
const FOX_AZ = num('foxaz', 20) * DEG; // it looks out over the clouds, a little left of the sun
if (FOX) FOX.y = heightAt(FOX.x, FOX.z);

// ---- renderer ----------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.NoToneMapping;
renderer.setClearColor(0x000000, 1);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
const time = { value: 0 };
const pointScale = { value: 1 };

// ---- world -----------------------------------------------------------------------
// the film looks down over the brink, so it has a sea of clouds there (?sea=a|b|c|d picks its look; ?sea=off the painted haze)
const seaLook = query.get('sea') ?? (filmOn ? 'a' : 'off');
const clouds = filmOn && seaLook === 'a' ? await import('./cloudVolume.js') : null;
// In the film the evening moves on (film.js duskAt; ?dusk=0 holds the light where the film opens,
// ?dusk=0.5 lets it go half as far): the sun of the sky sinks, and the picture is graded after it.
// What lights the hill keeps its direction: a degree lower changes nothing there.
const DUSK = filmOn ? Math.max(0, num('dusk', 1)) : 0;
const skySun = DUSK > 0 ? sunDir.clone() : sunDir;
const sky = createSky(skySun, renderer, {
  startTime: fixedTime ?? (filmOn ? FILM.t0 : 40), deck: DECKS[seaLook] ?? null,
  clouds, fine: filmRender || filmHold !== null, dusk: DUSK > 0,
});
scene.add(sky.mesh);

const treeOrigin = new THREE.Vector3(TREE_XZ.x, heightAt(TREE_XZ.x, TREE_XZ.z) - 0.25, TREE_XZ.z);
// The bole and main limbs are a sculpted model; ?tree=proc grows them instead.
let trunk = null;
if (query.get('tree') !== 'proc') {
  try {
    trunk = await loadTrunk(new URL('../assets/sakura-trunk.glb', import.meta.url).href, {
      origin: treeOrigin, heightAt, height: num('th', 12.4), girth: num('girth', 0.95), spread: 1, yaw: num('yaw', 90) * DEG, sink: num('sink', 0.4),
      // only the bole and its roots are kept; the limbs are traced from the painting
      crop: query.has('fulltrunk') ? null : { height: num('cuth', 5.5), low: 3.2, radius: num('cutr', 2.2) },
    });
  } catch (err) {
    console.warn('sculpted trunk unavailable, growing one instead', err);
  }
}
const limbs = trunk && !query.has('fulltrunk') ? traceLimbs({ cam: CAM, pitch: PITCH, hfov: HFOV, planeZ: TREE_XZ.z }) : null;
const treeSeed = query.has('seed') ? parseInt(query.get('seed'), 10) : 5;
// ?crown=thin leaves the crown as the boughs grow it, without filling in the painted outline
const fill = limbs && query.get('crown') !== 'thin' ? traceCrown({ cam: CAM, pitch: PITCH, hfov: HFOV, planeZ: TREE_XZ.z, rand: mulberry32(treeSeed * 131 + 7) }) : null;
const tree = buildTree({
  origin: treeOrigin, film: filmOn, heightAt, sunDir, seed: treeSeed, trunk, limbs, fill, eye: CAM,
  glowThin: num('glowthin', 0.05), blossomTarget: num('blossoms', fill ? 1300000 : 1000000), debug: query.has('debug'),
  wind: filmOn && limbs && query.get('sway') !== 'old' ? (await import('./crownWind.js')).crownWind({ stir: query.get('sway') !== 'calm' }) : null,
});

const woodMaterial = createLitMaterial({ sunDir, time, motion: tree.motion, rim: 1.5, bump: 0.1, bumpScale: [6.0, 1.0, 6.0], sky: [0.055, 0.08, 0.16] });
const wood = new THREE.Group();
wood.add(new THREE.Mesh(tree.wood, woodMaterial));
if (trunk) {
  const barkMaterial = createLitMaterial({
    sunDir, time, rim: 2.3, sky: [0.1, 0.15, 0.3], side: THREE.DoubleSide,
    bump: 0.04, bumpScale: [5.0, 1.5, 5.0],
    map: trunk.map, mapGain: [0.15, 0.18, 0.44], normalMap: trunk.normalMap, normalScale: 1.6,
  });
  wood.add(new THREE.Mesh(trunk.geometry, barkMaterial));
}
scene.add(wood);
if (filmOn && tree.twigs && !query.has('skyonly')) {
  // Thin shoots are depth tested against the blossom and bark. Keep their
  // expanded screen-space edges out of the meadow's solid shadow casters.
  const { createTwigMaterial } = await import('./twigMaterial.js');
  scene.add(new THREE.Mesh(tree.twigs, createTwigMaterial(sunDir, time, pointScale, tree.motion)));
}

// the petals the film's gust tears off the tree and lifts off the hill (?storm= and
// ?field= how many of each the air carries; ?gust= how full the crossing flight is drawn,
// 1 as designed, ?gust=old every petal); the blossoms they were are gone from the crown
// as they go
let storm = null;
if (filmOn) {
  const play = still ? null : (await import('./stormPlayback.js')).playback;
  storm = createStorm({
    play, motion: tree.motion, joints: tree.blossoms.attributes.aJoint?.array,
    sunDir, time, blossoms: tree.blossoms.attributes.position.array, bounds: tree.bounds, treeOrigin, heightAt,
    viewer: { x: STAND.x, y: heightAt(STAND.x, STAND.z) + EYE, z: STAND.z }, count: num('storm', 90000), field: num('field', 60000),
    fill: query.get('gust') === 'old' ? null : num('gust', 1),
    deep: query.get('rise') !== 'flat',
  });
  tree.blossoms.setAttribute('aLeave', new THREE.BufferAttribute(storm.leave, 1));
  if (query.has('debug')) window.__storm = storm;
  if (query.has('debug')) console.log('the tree sheds', (storm.shed * 100).toFixed(1), '% of its blossom');
}

const atlas = createBlossomAtlas();
// the film comes close to the blossom and draws it its own way (bloom.js; ?blossom=old the wallpaper's way)
const flowering = storm && query.get('blossom') !== 'old' ? await import('./bloom.js') : null;
const blossomMaterial = flowering
  ? flowering.createBloomMaterial({ sunDir, time, motion: tree.motion, scale: pointScale, atlas: flowering.createBloomAtlas(), glow: num('glow', 0.68), lace: !query.has('chips'), leave: storm.leaveTime, ref: new THREE.Vector3(STAND.x, heightAt(STAND.x, STAND.z) + EYE, STAND.z) })
  : createBlossomMaterial({ sunDir, time, motion: tree.motion, scale: pointScale, atlas, glow: num('glow', 0.68), leave: storm?.leaveTime });
const blossoms = new THREE.Points(tree.blossoms, blossomMaterial);
blossoms.frustumCulled = false;
scene.add(blossoms);
if (query.has('skyonly')) wood.visible = blossoms.visible = false;
if (query.has('bare')) blossoms.visible = false;

// Only the walk loads the meadow. The wallpaper keeps its own ground,
// including the optional fine grass around its fixed camera.
const grassLook = query.get('grass') ?? (filmOn ? 'fine' : 'coarse');
const fineWhere = grassLook === 'fine' ? nearPath(filmOn ? [[START.x, START.z], [STAND.x, STAND.z], [STAND.x + 1.5, STAND.z - 3]] : [[CAM.x, CAM.z], [CAM.x, CAM.z - 6]]) : null;

const meadow = filmOn && fineWhere ? await import('./meadow.js') : null;
let hill = null;
const flowerRange = query.get('flowers') === 'sprite' ? 0 : num('fnear', 7);
if (meadow) {
  const terrain = buildTerrain({ sunDir, canopyLight: tree.canopyLight, under: fineWhere });
  hill = meadow.buildMeadow({
    terrain, sunDir, time, scale: pointScale, camera: CAM, girl: GIRL, fox: FOX, storm, roots: [tree.wood, trunk?.geometry],
    fineWhere, blades: num('blades', 560000), near: flowerRange, debug: query.has('debug'), worn: query.get('stones') !== 'old',
  });
  scene.add(hill);
  if (FOX) {
    // It sits on whatever is there, turf or the top of a stone: on the lowest of what
    // is under its feet and haunches, so that nothing of it hangs in the air.
    const under = hill.children.filter((part) => part.name === 'earth' || part.name === 'stone');
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
    let seat = Infinity;
    for (const [ahead, left] of [[0, 0], [0.11, 0.06], [0.11, -0.06], [-0.13, 0.1], [-0.13, -0.1]]) {
      const x = FOX.x + ahead * Math.sin(FOX_AZ) - left * Math.cos(FOX_AZ), z = FOX.z - ahead * Math.cos(FOX_AZ) - left * Math.sin(FOX_AZ);
      ray.set(new THREE.Vector3(x, 9, z), down);
      const top = ray.intersectObjects(under, false)[0];
      if (top) seat = Math.min(seat, top.point.y);
    }
    if (seat < Infinity) FOX.y = seat;
    if (query.has('debug')) console.log('fox sits at', FOX.toArray().map((v) => +v.toFixed(3)).join(' '));
  }
} else {
  const groundMaterial = createLitMaterial({ sunDir, time, rim: 0.35, bump: 0.04, bumpScale: [2.2, 2.2, 2.2] });
  const terrain = buildTerrain({ sunDir, canopyLight: tree.canopyLight, under: fineWhere });
  scene.add(new THREE.Mesh(terrain.geometry, groundMaterial));

  scene.add(new THREE.Mesh(buildRocks({ lightAt: terrain.lightAt, girl: GIRL }), createLitMaterial({ sunDir, time, rim: 0.9, bump: 0.09, bumpScale: [3.0, 5.0, 3.0], sky: [0.07, 0.09, 0.17] })));

  const grass = new THREE.Mesh(buildGrass({ lightAt: terrain.lightAt, camera: CAM, girl: GIRL, thin: fineWhere }), createGrassMaterial({ sunDir, time }));
  grass.frustumCulled = false;
  scene.add(grass);
  if (fineWhere) {
    const fine = new THREE.Mesh(buildFineGrass({ lightAt: terrain.lightAt, girl: GIRL, density: fineWhere, bounds: [-22, 22, -16, 30], blades: num('blades', 560000) }), createFineGrassMaterial({ sunDir, time }));
    fine.frustumCulled = false;
    scene.add(fine);
    if (query.has('debug')) console.log('fine grass blades', fine.geometry.instanceCount);
  }

  // Shrubs near the camera are real stems and flower meshes; ?flowers=sprite draws
  // them all as points, ?fnear= moves the distance where the two meet.
  const shrubs = buildFlowers({
    sunDir, canopyLight: tree.canopyLight, camera: CAM, girl: GIRL,
    near: flowerRange,
  });
  const flowers = new THREE.Points(shrubs.points, createBlossomMaterial({ sunDir, time, scale: pointScale, atlas, maxSize: 0.013, ground: 1, patch: fineWhere ? 1 : 0 }));
  const flowerMeshes = new THREE.Mesh(shrubs.meshes, createFlowerMaterial({ sunDir, time, patch: fineWhere ? 1 : 0 }));
  const flowerStems = new THREE.Mesh(shrubs.stems, createLitMaterial({ sunDir, time, rim: 0.7, side: THREE.DoubleSide }));
  for (const part of [flowers, flowerMeshes, flowerStems]) {
    part.frustumCulled = false;
    scene.add(part);
  }
  if (query.has('debug')) console.log('shrubs', JSON.stringify(shrubs.counts));
}

// The watcher is a sculpted model too; ?girl=proc builds the simple one from code.
let girlModel = null;
if (query.get('girl') !== 'proc') {
  try {
    girlModel = await loadGirl(new URL('../assets/girl.glb', import.meta.url).href, { height: num('gh', 0.95), hairSway: 0, face: num('gface', 60) * DEG });
  } catch (err) {
    console.warn('sculpted figure unavailable, building one instead', err);
  }
}
const girlMaterial = createLitMaterial({
  sunDir, time, rim: 0.9, side: THREE.DoubleSide,
  sky: [0.2, 0.13, 0.17], bounce: [0.22, 0.05, 0.08], fill: [1.0, 0.62, 0.68],
  ...(girlModel ? { map: girlModel.map, normalMap: girlModel.normalMap, rim: 1.0, mute: 0.4, sky: [0.09, 0.08, 0.13], bounce: [0.09, 0.035, 0.05], fill: [0.085, 0.062, 0.09] } : {}),
  ...(filmOn && girlModel ? {
    rim: 1.44, mute: 0.24, sky: [0.147, 0.118, 0.168], bounce: [0.22, 0.067, 0.046], fill: [0.147, 0.083, 0.085],
  } : {}),
});
const girl = new THREE.Mesh(girlModel ? girlModel.geometry : buildGirl(), girlMaterial);
girl.position.copy(GIRL);
girl.rotation.y = -SUN_AZ + 0.12 + (girlModel ? num('gyaw', 180) * DEG : 0);
if (girlModel) girl.scale.set(1.38, 1.5, 1.38); // a slighter build than the sculpt
else girl.scale.setScalar(1.2);
scene.add(girl);
let costume = null;
if (filmOn && girlModel) {
  const { fitCostume, lockVolume } = await import('./costume.js');
  // (?ghead=1 leaves her head the size it was sculpted)
  const start = await fitCostume(girl.geometry, num('gh', .95), still, num('ghead', .92));
  costume = { start, shade: query.get('hair') === 'off' ? null : lockVolume(girlMaterial) };
  girlMaterial.defines.FILM_DRESS = 1;
}
// her long hair is grown and blown here (?hair=off leaves her cropped). Its length counts in
// head radii: on the film's smaller head it takes more of them to end at the same place down her back.
let hair = null;
if (girlModel && query.get('hair') !== 'off') {
  hair = createHair({ girl, costume, film: filmOn, pose: castMoves ? cast.createGirlRig : null, sunDir, time, scale: pointScale, strands: num('strands', filmOn ? (still ? 15500 : 8200) : 7000), length: num('hairlen', girl.geometry.userData.head ? 2.157 : 2.05), dome: filmOn || query.has('dome'), debug: query.has('debug') });
  scene.add(hair.mesh);
}
// what each of them does through the film: called with film time
const acts = [];
if (hill?.userData.tick) acts.push(hill.userData.tick);
if (castMoves && hair) {
  // her arms' joints as they are in the world, and the way there from her own measure
  let arms = null;
  if (costume && girl.geometry.userData.arms && query.get('arms') !== 'off') {
    girl.updateMatrixWorld();
    const frame = girl.matrixWorld.clone();
    const joints = girl.geometry.userData.arms.map((j) => Object.fromEntries(
      Object.entries(j).map(([name, point]) => [name, point.clone().applyMatrix4(frame)]),
    ));
    arms = { frame, joints };
  }
  const poseGirl = cast.animateGirl(girlMaterial, hair.body, arms, query.get('arm'));
  const { armRanges } = girl.geometry.userData;
  acts.push((T) => {
    const raised = poseGirl.update(T);
    if (armRanges) girl.geometry.setDrawRange(...armRanges[raised ?? 'rest']);
  });
  if (poseGirl.tip) {
    // (?catch=0: the petal as cut 40 had it, without the turn that takes the light; ?catch=1.5 brighter)
    const petal = createReachPetal(poseGirl.tip, sunDir, Math.max(0, num('catch', 1)));
    scene.add(petal.mesh);
    acts.push(petal.update);
  }
}
let fox = null;
if (FOX) {
  try {
    const { loadFox } = await import('./foxModel.js');
    const model = await loadFox(new URL('../assets/fox.glb', import.meta.url).href, { height: num('foxh', 0.72), rust: num('foxrust', 1), debug: query.has('debug') });
    const foxMaterial = createLitMaterial({
      sunDir, time, rim: num('foxrim', 1.0), mute: num('foxmute', 0.12),
      sky: [0.147, 0.118, 0.168], bounce: [0.22, 0.067, 0.046], fill: [0.147, 0.083, 0.085],
    });
    cast.foxCoat(foxMaterial);
    fox = new THREE.Mesh(model.geometry, foxMaterial);
    fox.position.copy(FOX);
    fox.position.y -= num('foxsink', 0.008);
    fox.rotation.y = Math.PI - FOX_AZ;
    fox.frustumCulled = false;
    scene.add(fox);
    // the petals that come down later fall round it, not through it
    hill?.userData.avoid(fox);
    const rig = cast.foxRig(model);
    if (castMoves) acts.push(cast.animateFox(foxMaterial, model, rig));
    // its fur, grown out of the sculpted coat (?foxfur=off without, ?foxfur=N that many locks)
    if (query.get('foxfur') !== 'off') {
      const { createFoxFur } = await import('./foxFur.js');
      const fur = createFoxFur(model, { sunDir, time, scale: pointScale, rig, locks: num('foxfur', 150000), mute: num('foxmute', 0.12), still: !castMoves });
      fur.position.copy(fox.position);
      fur.rotation.copy(fox.rotation);
      scene.add(fur);
    }
    // and its eyes, open (?foxeyes=off leaves the dark patches of the sculpt)
    if (query.get('foxeyes') !== 'off') {
      const { createFoxEyes } = await import('./foxEyes.js');
      const eyes = createFoxEyes(model, { sunDir, rig });
      eyes.position.copy(fox.position);
      eyes.rotation.copy(fox.rotation);
      scene.add(eyes);
    }
  } catch (err) {
    console.warn('the fox is unavailable', err);
  }
}
const skeins = cast && query.get('birds') !== 'off' ? cast.createSkeins({ sunDir }) : null;
if (skeins) { scene.add(skeins.mesh); acts.push(skeins.update); }

const petals = createPetals({ sunDir, time, film: filmOn, count: 3200, source: new THREE.Vector3(treeOrigin.x, treeOrigin.y + 8, treeOrigin.z) });
scene.add(petals);
scene.add(createMotes({ time, film: filmOn, scale: pointScale, count: 150 }));
const birds = createBirds({ sunDir });
scene.add(birds.group);

if (storm) scene.add(storm.mesh, storm.near);

// ---- post ----------------------------------------------------------------------------
const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
const castSun = hill ? meadow.meadowSun(hill, wood, girl, sunDir, filmRender, fox ? [fox] : []) : null;
if (filmOn && girlModel) {
  const { dressPortrait } = await import('./portrait.js');
  dressPortrait(girl, hair, num('gh', 0.95));
}
if (hill) target.depthTexture = new THREE.DepthTexture(4, 4);
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
if (meadow) composer.addPass(meadow.meadowFocus(camera, query, filmRender, hill));
const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), num('bloom', 0.1), 0.45, num('thresh', 2.4));
composer.addPass(bloom);
// ?film&render&hdr=2&white=203 : the film's HDR copy. The last pass then writes HDR10 values into the
// composer's own half-float buffer instead of the 8-bit canvas (hdr.js; tools/render-film.mjs --hdr).
const hdr = filmRender && num('hdr', 0) > 0 ? await import('./hdr.js') : null;
// the film carries a finishing grade of its own (post.js; ?grade=0 leaves it out, 1 is the film)
const lastPass = filmOn ? { ...FinalShader, defines: { FILM_GRADE: 1 } } : FinalShader;
const finalPass = new ShaderPass(hdr ? hdr.hdrFinalShader(lastPass, num('hdr', 2), num('white', hdr.PAPER_WHITE)) : lastPass);
if (filmOn) finalPass.uniforms.uGrade.value = Math.max(0, num('grade', 1));
finalPass.uniforms.uSunUV.value = new THREE.Vector2(0.88, 0.19);
composer.addPass(finalPass);
if (hdr) composer.renderToScreen = false;

let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
function setSize(w, h, pr) {
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(pr);
  composer.setSize(w, h);
  camera.aspect = w / h;
  // hold the horizontal field of view so the composition survives any window shape
  setFov(HFOV, h * pr);
}
function setFov(horizontal, height = renderer.domElement.height) {
  camera.fov = Math.min(2 * Math.atan(Math.tan(horizontal / 2) / camera.aspect), 68 * DEG) / DEG;
  if (query.has('fov')) camera.fov = num('fov', camera.fov);
  camera.updateProjectionMatrix();
  pointScale.value = height / (2 * Math.tan((camera.fov * DEG) / 2));
}
const resize = () => setSize(window.innerWidth, window.innerHeight, pixelRatio);
window.addEventListener('resize', resize);
resize();

// ---- camera ---------------------------------------------------------------------------
const pointer = new THREE.Vector2(), look = new THREE.Vector2();
window.addEventListener('pointermove', (e) => {
  pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
});
const sunScreen = new THREE.Vector3();
const RAYS = num('rays', 0.04);
const filmView = { heightAt };
const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
function updateCamera(t, dt, T = null) {
  const k = 1 - Math.exp(-dt * 1.8);
  look.x += (pointer.x - look.x) * k;
  look.y += (pointer.y - look.y) * k;
  const m = still ? 0 : 1;
  const driftX = Math.sin(t * 0.07) * 0.3 * m, driftY = Math.sin(t * 0.11 + 1.0) * 0.07 * m;
  camera.position.set(CAM.x + look.x * 0.9 * m + driftX, CAM.y - look.y * 0.3 * m + driftY, CAM.z);
  const yaw = look.x * 3.0 * DEG * m + Math.sin(t * 0.05) * 0.4 * DEG * m;
  const pitch = PITCH - look.y * 2.0 * DEG * m;
  camera.rotation.set(pitch, -yaw, 0, 'YXZ');
  // ?closeup=2.5&orbit=30 : stand that far behind her instead, that many degrees round
  if (query.has('closeup')) {
    const d = num('closeup', 2.6) || 2.6, a = num('orbit', 0) * DEG;
    camera.position.set(GIRL.x + Math.sin(a) * d, GIRL.y + num('eye', 1.45), GIRL.z + Math.cos(a) * d);
    camera.lookAt(GIRL.x, GIRL.y + 1.0, GIRL.z);
  }
  // ?cam=x,eye,z&look=x,y,z&fov=50 : free camera for framing tests; eye is height above the ground there
  if (query.has('cam')) {
    const c = query.get('cam').split(',').map(Number), l = (query.get('look') || '0,4,-9').split(',').map(Number);
    camera.position.set(c[0], heightAt(c[0], c[2]) + c[1], c[2]);
    camera.lookAt(l[0], l[1], l[2]);
  }
  if (T !== null && !query.has('cam')) {
    cameraAt(T, filmView, pose);
    setFov(pose.hfov * DEG);
    sky.mesh.material.uniforms.uVeil.value = pose.wide;
    camera.position.set(pose.x, pose.y, pose.z);
    camera.rotation.set(pose.pitch, -pose.yaw, pose.roll, 'YXZ');
  }
  sky.mesh.position.copy(camera.position);
  camera.updateMatrixWorld();

  sunScreen.copy(camera.position).addScaledVector(skySun, 100).project(camera);
  const inFront = sunScreen.z < 1;
  finalPass.uniforms.uSunUV.value.set(sunScreen.x * 0.5 + 0.5, sunScreen.y * 0.5 + 0.5);
  finalPass.uniforms.uRays.value = inFront ? RAYS : 0;
}

// ---- loop ---------------------------------------------------------------------------------
// Everything that moves is set from scene time t, and in the film from film time T.
const shift = [0, 0, 0, 0];
const laggedWind = hill?.getObjectByName('earth').material.uniforms.uLaggedWind;
function setFilm(T) {
  const w = windAt(T);
  if (DUSK > 0) {
    const dusk = DUSK * duskAt(T), el = SUN_EL - SUN_SINKS * DEG * dusk;
    skySun.set(Math.sin(SUN_AZ) * Math.cos(el), Math.sin(el), -Math.cos(SUN_AZ) * Math.cos(el));
    sky.mesh.material.uniforms.uDusk.value = dusk;
    finalPass.uniforms.uDusk.value = dusk;
    finalPass.uniforms.uRose.value = DUSK * roseAt(T);
  }
  // (the boughs are lifted by strength times lift: the gust that comes back is rising air too, whichever way it blows)
  GUST.value.set(w.strength, w.front, w.strength < 0 ? -w.lift : w.lift, w.pre);
  tree.motion?.pose(T);
  if (laggedWind) laggedWind.value = windAt(T - .48).strength;
  petals.material.uniforms.uShift.value.fromArray(petalShift(Math.min(T, RELEASE_T), shift));
  storm.update(T);
  for (const act of acts) act(T);
}
function draw(t, dt, T = null) {
  time.value = t;
  sky.update(t);
  finalPass.uniforms.uTime.value = t;
  birds.update(t);
  if (T !== null) setFilm(T);
  if (hair) hair.update(t);
  updateCamera(t, dt, T);
  if (castSun) castSun(renderer, camera);
  composer.render();
}

let last = performance.now();
let elapsed = 0, frames = 0, slowAccum = 0, slowFrames = 0;
let filmT = 0, filmPaused = false;
function frame() {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.1);
  if (filmOn) {
    let next = filmT;
    if (filmHold === null && !filmPaused) next += Math.min(dt, 1 / 30);
    // A breath of black, then round again. Wait for the petals before
    // advancing the clock so the camera never outruns the wind.
    if (next > FILM.end + 1.0) next = 0;
    if (storm.ready && !storm.ready(Math.min(next, FILM.end))) return;
    filmT = next;
  }
  last = now;
  elapsed += dt;
  if (filmOn) {
    const T = filmHold ?? Math.min(filmT, FILM.end);
    finalPass.uniforms.uFade.value = filmHold !== null ? 1 : fadeAt(T);
    draw(FILM.t0 + T, dt, T);
  } else {
    finalPass.uniforms.uFade.value = fixedTime !== null ? 1 : Math.min(1, elapsed / 2.2) ** 2;
    draw(fixedTime ?? elapsed + 40, dt);
  }
  frames++;

  // ease off the resolution on machines that cannot hold the frame rate
  if (!still && frames > 30) {
    slowAccum += dt; slowFrames++;
    if (slowFrames === 60) {
      const avg = slowAccum / slowFrames;
      if (avg > 1 / 40 && pixelRatio > 0.6) { pixelRatio = Math.max(0.6, pixelRatio * 0.82); resize(); }
      slowAccum = 0; slowFrames = 0;
    }
  }
}
if (query.has('debug')) console.log('ready after', Math.round(performance.now()), 'ms');
if (filmRender) {
  // frames are asked for in order by the renderer; each is drawn once and read straight out
  let size = '', half = null, codes = null, bytes = null, sent = Promise.resolve();
  const base64 = (bytes) => {
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
    return btoa(bin);
  };
  const drawFrame = (i, w, h) => {
    if (size !== `${w}x${h}`) { setSize(w, h, 1); size = `${w}x${h}`; }
    const T = i / FILM.fps;
    finalPass.uniforms.uFade.value = fadeAt(T);
    draw(FILM.t0 + T, 1 / FILM.fps, T);
  };
  window.__film = {
    duration: FILM.end, fps: FILM.fps, shed: storm.shed,
    async frame(i, w, h, type = 'image/png', quality = 0.95) {
      drawFrame(i, w, h);
      const blob = await new Promise((done) => renderer.domElement.toBlob(done, type, quality));
      return base64(new Uint8Array(await blob.arrayBuffer()));
    },
    // The HDR copy (?hdr): the frame is read out of the composer's buffer and kept as 16-bit PQ
    // values (r g b, rows bottom to top); its length comes back, and piece() hands it over in parts.
    hdrFrame(i, w, h) {
      drawFrame(i, w, h);
      if (!half || half.length !== w * h * 4) { half = new Uint16Array(w * h * 4); codes = new Uint16Array(w * h * 3); }
      renderer.readRenderTargetPixels(composer.readBuffer, 0, 0, w, h, half);
      const code = hdr.halfToCode();
      for (let k = 0, j = 0; k < half.length; k += 4) {
        codes[j++] = code[half[k]]; codes[j++] = code[half[k + 1]]; codes[j++] = code[half[k + 2]];
      }
      return codes.byteLength;
    },
    piece: (a, b) => base64(new Uint8Array(codes.buffer, a, b - a)),
    // The quick way out, for a renderer with an address to post to: the frame as it is (8 bits r g b a, or
    // with ?hdr the 16-bit values above; rows bottom to top). The next frame is drawn while this one is on
    // its way; they leave one at a time, in order. flush() waits for the last.
    async post(i, w, h, to) {
      if (hdr) this.hdrFrame(i, w, h);
      else {
        drawFrame(i, w, h);
        if (!bytes || bytes.length !== w * h * 4) bytes = new Uint8Array(w * h * 4);
        const gl = renderer.getContext();
        renderer.setRenderTarget(null);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      }
      await sent;
      sent = fetch(to, { method: 'POST', body: hdr ? codes : bytes }).then((r) => {
        if (!r.ok) throw new Error(`frame ${i} was not taken (${r.status})`);
      });
    },
    flush: () => sent,
  };
} else {
  renderer.setAnimationLoop(frame);
}

// ---- keys ------------------------------------------------------------------------------------
const hint = document.getElementById('hint');
if (!still) {
  setTimeout(() => hint.classList.remove('hidden'), 2600);
  setTimeout(() => hint.classList.add('hidden'), 10500);
}

function saveStill(w = 3840, h = 2160) {
  setSize(w, h, 1);
  finalPass.uniforms.uGrain.value = 0.6;
  updateCamera(time.value, 0);
  composer.render();
  // the canvas is only put back once the frame has been read out of it
  renderer.domElement.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sakuratree-${w}x${h}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    finalPass.uniforms.uGrain.value = 1;
    resize();
  }, 'image/png');
}

window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'f') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  } else if (key === 's') {
    saveStill();
  } else if (key === 'h') {
    hint.classList.toggle('hidden');
  } else if (filmOn && key === ' ') {
    filmPaused = !filmPaused;
  } else if (filmOn && key === 'r') {
    filmT = 0;
  }
});
