// Gridlock: keep a growing city's traffic moving.
import * as THREE from 'three';
import { Net, ONEWAY_W, WALK_W, along, halfW, edgeH } from './net.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { createCity, DAY, CHUNK, BLOCK, dateOf } from './city.js';
import { createLife, BIZ, BUILD_ORDER, MAX_LVL, COST, lvlMul, upCost, schoolDay, LADDER } from './life.js';
import { createLaw, aCar } from './police.js';
import { createEvents, EVENTS } from './events.js';
import { CHALLENGES, chalDef, setupChallenge, rulesOf, chalStep, chalHud, chalRows, starsFor, fmtScore, chalLoaded, clockK, mainSet, schoolZone } from './challenges.js';
import { seatedGeo, makeMaterials, CLOUD, cloudUniforms, buildRoads, buildCity, vehicleGeos, vehicleMaterial, makeFleet, farVehicleGeos, glbVehicles, glbPeople, glbProps, glbTrees, swapGeo, refit, staticCarGeo, carColor, personGeo, personMaterial, lampGeo, buildSignals, hwOf, beamMaterial } from './draw.js';
import { makeSky } from './sky.js';
import { buildScenery, driveRects, inRects, setPropModels, propModel } from './scenery.js';
import { createSound } from './sound.js';
import { railPath, buildRail } from './rail.js';
import { driveway } from './parking.js';
import { buildCountry, hillH, hillCoarse, HILL0, townMask, MASK_N, MASK_R, setCorridors, GRID, cattleKit } from './country.js';
import { patchFog, GF, addGlow, makeWater, fogAt, makeGlints, makeSpray, makeLightning, lrand } from './weather.js';
patchFog();   // (before anything is drawn: every material's fog gets the morning mist)

const $ = id => document.getElementById(id);
let titleUp = true;   // the title screen is up (the camera circles the town)
const SAVE = 'flowtown.save.v2', QKEY = 'flowtown.quality';
// three save slots: slot 1 keeps the old key (a town saved before slots is in it); each slot has a small card (name, people, day, picture) under its own key
const SLOTS = 3, SLOT_KEY = 'flowtown.slot';
const saveKey = n => n === 1 ? SAVE : SAVE + '.' + n, metaKey = n => 'flowtown.meta.' + n;
let slot = Math.min(SLOTS, Math.max(1, +localStorage.getItem(SLOT_KEY) || 1)), thumb = null;
const touch = matchMedia('(pointer: coarse)').matches; if (touch) document.body.classList.add('touch');
const QS = {
  high: { pr: 2, shadow: 4096, shadows: 2, treeDetail: 2, peds: 1400, maxCars: 1600, post: 1, csm: 1 },
  medium: { pr: 2, shadow: 2048, shadows: 1, treeDetail: 1, peds: 700, maxCars: 1100 },
  low: { pr: 1, shadow: 0, shadows: 0, treeDetail: 1, peds: 300, maxCars: 700 },
};
let qName = localStorage.getItem(QKEY) || (touch ? 'medium' : 'high');
let Q = QS[qName] || QS.high;
// phones on the medium setting (round 58): a light picture pipeline and two sharper shadow maps, where the phone can take
// it (decided once here at the start; while playing only fxWatch() may ease it off, once). FX_KEY = 'plain' remembers a phone that couldn't: it
// ran out of graphics memory, or fxWatch() below timed it and it was too slow. It gets the plain medium setting from its
// next start on (picking a setting in the menu tries again)
const FX_KEY = 'flowtown.fx', PHONE_FX = { lite: 1, csm: 1 };
function phoneFxOK() {
  if (!touch || qName !== 'medium' || localStorage.getItem(FX_KEY) === 'plain') return false;
  // Apple hides which chip an iPhone has, but iOS 17 only runs on an A12 (2018: iPhone XS, XR) or newer, so the system's
  // version tells. (An iPad says it's a Mac; iPadOS 17 runs on some older chips too: fxWatch() catches those)
  const ua = navigator.userAgent, ios = /iP(hone|ad|od)/.test(ua) ? /OS (\d+)_/.exec(ua) : /Macintosh/.test(ua) ? /Version\/(\d+)/.exec(ua) : null;
  if (ios && +ios[1] < 17) return false;
  if ((navigator.deviceMemory || 8) < 4 || (navigator.hardwareConcurrency || 8) < 4) return false;
  const gl = document.createElement('canvas').getContext('webgl2'); if (!gl) return false;   // (a throwaway one: the game's own is set up by the answer)
  const P = k => gl.getParameter(k); let ok = P(gl.MAX_TEXTURE_IMAGE_UNITS) >= 16 && P(gl.MAX_TEXTURE_SIZE) >= 4096 && !!gl.getExtension('EXT_color_buffer_float');
  if (ok) {   // can it really draw into the kind of target the picture needs?
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    for (const [fmt, at] of [[gl.RGBA16F, gl.COLOR_ATTACHMENT0], [gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]]) { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, fmt, 64, 64); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b); }
    ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && !gl.getError();
  }
  // chips known to be old or entry-level: a shortcut only, so they needn't play a slow first game before fxWatch() finds out
  const info = gl.getExtension('WEBGL_debug_renderer_info'), gpu = String(P(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
  return ok && !/Adreno \(TM\) ([2-5]\d\d|6[01]\d)\b|Mali-(4\d\d|T\d+|G31|G5[127])\b|PowerVR/i.test(gpu);
}
if (phoneFxOK()) Q = { ...Q, ...PHONE_FX };
// how it really runs, whatever the chip is called: the time between frames over the first FX_N frames of play (after a few
// seconds to settle). Slower than FX_SLOW ms for half of them = the plain picture from the next start. Very slow already in
// the first minute (half the frames so far over FX_VERY ms, looked at every 60 from FX_FIRST on) = eased off straight away
// as well: `fxEased` leaves out the glow, halves the edge smoothing and redraws the shadow maps half as often. (Not the whole
// plain picture at once: that would mean building every shader again, seconds of standstill on just such a phone.) Once
// only, never back up in the same game; a phone that passed isn't timed again until the next start
const FX_N = 600, FX_SLOW = 45, FX_FIRST = 120, FX_VERY = 55; let fxT = Q.lite ? [] : null, fxSkip = 4000, fxPlay = 0, fxEased = false;
function fxWatch(ms) {
  if (!fxT || titleUp || !S.speed || PH.on || document.hidden) return;
  if (ms > 1000) return;   // (the phone was doing something else)
  if (fxSkip > 0) { fxSkip -= ms; return; }
  fxT.push(ms); fxPlay += ms; const n = fxT.length, first = n >= FX_FIRST && n % 60 === 0 && fxPlay < 60000;
  if (n < FX_N && !first) return;
  const mid = [...fxT].sort((a, b) => a - b)[n >> 1], very = first && mid > FX_VERY;
  if (very) { fxEased = true; if (POST) { POST.rt.samples = 2; POST.rt.dispose(); } }   // (the target is made again at its next use)
  if (very || (n >= FX_N && mid > FX_SLOW)) try { localStorage.setItem(FX_KEY, 'plain'); } catch (e) { /* storage full */ }
  if (very || n >= FX_N) fxT = null;
}
// player settings (round 34), kept in localStorage 'flowtown.set': traffic view at the start, edge scroll, inverted tilt,
// 12 or 24 hour clock, mph or km/h, the colour-blind traffic palette (blue to orange). Sound, night and graphics keep their own keys.
const SET_KEY = 'flowtown.set';
const SET = Object.assign({ view: false, edge: false, invTilt: false, clock: 12, units: 'mph', cb: false }, (() => { try { return JSON.parse(localStorage.getItem(SET_KEY)) || {}; } catch (e) { return {}; } })());
const saveSet = () => { try { localStorage.setItem(SET_KEY, JSON.stringify(SET)); } catch (e) { /* storage full */ } };
const tiltK = () => SET.invTilt ? -1 : 1;
const speedTxt = v => SET.units === 'kmh' ? Math.round((v || 0) * 3.6) + ' km/h' : Math.round((v || 0) * 2.237) + ' mph';

// ---------------- renderer + scene ----------------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !Q.lite, stencil: true, powerPreference: 'high-performance' });   // (with the phones' pipeline the smoothing is done in its own target: smoothing the canvas too would only cost memory)
renderer.setPixelRatio(Math.min(devicePixelRatio, touch ? Math.min(1.5, Q.pr) : Q.pr));   // (phones a little lower than a desktop; the resolution never changes during play)
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = Q.shadows > 0; renderer.shadowMap.type = Q.lite ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;   // (phones: 17 look-ups a pixel, not 25; their near map is the sharper one)
if (Q.lite) canvas.addEventListener('webglcontextlost', () => { if (document.visibilityState === 'visible') try { localStorage.setItem(FX_KEY, 'plain'); } catch (e) { /* storage full */ } });   // (one lost in the background is just the phone tidying up)
// instanced batches that hold nothing right now (a map tile's parent once its tiles hold its instances, fleets of a kind
// that isn't on the road) still cost a draw call's whole setup (program, uniforms) in every pass, for nothing on screen: skip them once their
// shaders are ready (each is drawn once per material version, so a new or changed material still gets compiled up front). The same
// for meshes with no triangles (a kind of road piece the town doesn't have yet, the road-works dirt kept ready)
{ const rbd = renderer.renderBufferDirect;
  renderer.renderBufferDirect = function (cam, sc, geo, mat, obj, grp) {
    if ((obj.isInstancedMesh && obj.count === 0) || (geo.index && geo.index.count === 0)) { const d = obj._drawn || (obj._drawn = new Map()); if (d.get(mat.id) === mat.version) return; d.set(mat.id, mat.version); }
    return rbd.call(this, cam, sc, geo, mat, obj, grp);
  };
}
const scene = new THREE.Scene();
// the scene itself never moves: without this its own matrix update forces every object under it (the frozen town
// included) to work out its matrix again every frame
scene.matrixAutoUpdate = false;
const FOG_DAY = new THREE.Color(0xb9c3c9), MIST_C = new THREE.Color(), MIST_N = new THREE.Color(.12, .14, .2);
scene.fog = new THREE.Fog(FOG_DAY.clone(), 900, 4200);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 2, 9000);
const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x5b5a4a, .55); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.6); scene.add(sun); scene.add(sun.target);
sun.castShadow = Q.shadows > 0;
if (Q.shadow) { sun.shadow.mapSize.set(Q.shadow, Q.shadow); }
sun.shadow.bias = -.0004; sun.shadow.normalBias = .6;
const U = { uWind: { value: 0 }, uDry: { value: 0 }, uLeaf: { value: 0 }, uBloom: { value: 0 }, uNight: { value: 0 }, uTime: { value: 0 }, uCloudSh: { value: 0 }, uCover: { value: .5 },
  uWet: { value: 0 }, uPud: { value: 0 }, uRainA: { value: 0 },   // (the water on the ground: weather.js)
  uSun: { value: new THREE.Vector4(0, 1, 0, 0) } };   // (toward the sun or moon, and how strong its light is: shadows inside window recesses)
const M = makeMaterials(renderer.capabilities.getMaxAnisotropy(), U, qName !== 'low');
// the sky: a dome that follows the time of day; it also lights reflections
const sky = makeSky(renderer); scene.add(sky.mesh);
// ---- photo mode's tilt-shift: a band across the picture stays sharp and it blurs more and more above and below it
// (the "model town" look). Two passes, across then down. The blur is a share of the picture's height, so the 2x picture
// looks the same as the screen. TILT.amt 0 = off; TILT.focus = where the sharp band is (0 bottom, 1 top) ----
const TILT = { amt: 0, focus: .5 };
const tiltPass = () => new ShaderPass({ uniforms: { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2() }, uAmt: { value: 0 }, uFocus: { value: .5 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uDir; uniform float uAmt; uniform float uFocus; varying vec2 vUv;
    void main() { float r = uAmt * smoothstep(.07, .45, abs(vUv.y - uFocus));
      if (r < .0004) { gl_FragColor = texture2D(tDiffuse, vUv); return; }
      vec4 s = vec4(0.); float ws = 0.;
      for (int i = -8; i <= 8; i++) { float t = float(i) / 8.; float w = exp(-t * t * 2.5); s += texture2D(tDiffuse, vUv + uDir * t * r) * w; ws += w; }
      gl_FragColor = s / ws; }` });
const tiltA = tiltPass(), tiltB = tiltPass();
// blur what's in a into a (b is a spare of the same size)
function tiltRun(a, b) {
  for (const P of [tiltA, tiltB]) { P.uniforms.uAmt.value = TILT.amt * .026; P.uniforms.uFocus.value = TILT.focus; }
  tiltA.uniforms.uDir.value.set(a.height / a.width, 0); tiltB.uniforms.uDir.value.set(0, 1);
  tiltA.render(renderer, b, a); tiltB.render(renderer, a, b);
}
// colour grading (c = the colour, l = its brightness), shared by the high setting's pipeline and the phones'
const GRADE = `c.rgb = mix(vec3(l), c.rgb, 1.08 - .1 * uNight);
        float hi = smoothstep(.15, .9, l); c.rgb *= mix(vec3(.97, .99, 1.04), vec3(1.04, 1.0, .95), hi);
        c.rgb *= mix(vec3(1.), vec3(1.1, .98, .84), uWarm * hi) * mix(vec3(1.), vec3(.9, .96, 1.1), uNight);
        vec2 d = vUv - .5; c.rgb *= 1. - .22 * smoothstep(.35, .85, length(d * vec2(1.2, 1.)));`;
// ---- the picture on the high setting: the scene into an HDR target, ambient occlusion from its depth (soft shade in
// corners, under eaves, round the feet of walls and parked cars), then out to the screen with the tone mapping ----
const POST = Q.post ? (() => {
  const w = Math.floor(innerWidth * renderer.getPixelRatio()), h = Math.floor(innerHeight * renderer.getPixelRatio());
  const dt = new THREE.DepthTexture(w, h); dt.format = THREE.DepthStencilFormat; dt.type = THREE.UnsignedInt248Type;
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, stencilBuffer: true, depthTexture: dt });
  const out = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
  const ao = new GTAOPass(scene, camera, w >> 1, h >> 1); ao.setGBuffer(dt);   // (the shading is worked out at half size: it's soft, so it looks the same and costs a quarter)
  ao.output = GTAOPass.OUTPUT.Default; ao.blendIntensity = 1;
  ao.updateGtaoMaterial({ radius: 4, distanceExponent: 1.6, thickness: 2.5, scale: 1.7, samples: 12, distanceFallOff: 1 }); ao.updatePdMaterial({ radius: 6, samples: 12 });
  // the shading misjudges single pixels on strips only a pixel or two wide (the curb tops, the gutters, worn paint seen at a
  // low angle: which way they face is guessed from the depth) and made them near black: dark specks along every curb. So a
  // spot darker than what's round it is lifted to the darkest of its neighbours: 8 looks 3 pixels out (near) and 8 more
  // 1.8 times as far (far), and it takes the lighter of the two rings' darkest. A dark line or corner has more dark along it
  // in both rings, so it stays.
  // Round 65: it only lifts a real speck now. The lift fades in from a gap of .04 to .12 below the neighbours (small dips are
  // left as they were: lifting each of them by a few levels left the curb's own shadow dotted, about 1,000 pixels in a close
  // still against about 150 now), and only where the lightest of the near ring is clearly lighter than the spot (so the
  // middle of a dark patch 6 to 10 pixels across, whose near ring is all dark but whose far ring lies outside it, keeps it).
  // This replaces three.js's own GTAOBlendShader (lib/three is r160, addons/shaders/GTAOShader.js): that one is only the
  // last line's mix of white and the shading by `intensity`, with the same uniforms (intensity, tDiffuse) and varying (vUv).
  // A newer three.js may rename them: AO_BLEND_FOR checks the version and leaves three.js's shader in place if it changed.
  const AO_BLEND_FOR = '160';
  if (THREE.REVISION === AO_BLEND_FOR) ao.blendMaterial.fragmentShader = `
    uniform float intensity;
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 px = 1. / vec2(textureSize(tDiffuse, 0));
      vec3 m = vec3(1., 1., 0.);   // x: the darkest of the near ring, y: of the far ring (in a row of specks the next one may lie just where the near pair looks), z: the lightest of the near ring
      for (int i = 0; i < 4; i++) {
        float a = float(i) * .7854;
        vec2 d = vec2(cos(a), sin(a)) * px * 3., e = d * 1.8;
        float near = min(texture2D(tDiffuse, vUv + d).r, texture2D(tDiffuse, vUv - d).r);
        float far = min(texture2D(tDiffuse, vUv + e).r, texture2D(tDiffuse, vUv - e).r);
        m.xy = min(m.xy, vec2(near, far));
        m.z = max(m.z, max(texture2D(tDiffuse, vUv + d).r, texture2D(tDiffuse, vUv - d).r));
      }
      float lift = max(m.x, m.y) - c.r;
      vec3 ao = c.rgb + max(lift, 0.) * smoothstep(.04, .12, lift) * smoothstep(.04, .12, m.z - c.r);
      gl_FragColor = vec4(mix(vec3(1.), ao, intensity), c.a);   // (three.js's own last line, with the cleaned shading)
    }`;
  else console.warn('GTAO blend: written for three.js r' + AO_BLEND_FOR + ', this is r' + THREE.REVISION + ': using three.js\'s own (curb specks may come back)');
  // bloom: lamps, headlights, lit windows and signs glow softly into the dark round them (only what's brighter than white)
  const bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), .45, .42, 1.05);
  // colour grading: a gentle warm-highlights / cool-shadows split, a touch more saturation, warmer at golden hour and
  // bluer at night, and a soft vignette into the corners
  const grade = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uWarm: { value: 0 }, uNight: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uWarm; uniform float uNight; varying vec2 vUv;
      void main() { vec4 c = texture2D(tDiffuse, vUv); float l = dot(c.rgb, vec3(.2126, .7152, .0722));
        ${GRADE}
        gl_FragColor = c; }` });
  const outPass = new OutputPass();
  return { rt, out, ao, bloom, grade, outPass, resize() { const w2 = Math.floor(innerWidth * renderer.getPixelRatio()), h2 = Math.floor(innerHeight * renderer.getPixelRatio()); rt.setSize(w2, h2); out.setSize(w2, h2); ao.setSize(w2 >> 1, h2 >> 1); bloom.setSize(w2 / 2, h2 / 2); },
    render() {
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, camera);
      ao.render(renderer, out, rt);
      bloom.render(renderer, null, out);
      grade.render(renderer, rt, out);
      if (TILT.amt > 0) tiltRun(rt, out);
      renderer.setRenderTarget(null); outPass.render(renderer, null, rt);
    } };
})() : Q.lite ? litePost() : null;
// ---- the picture on phones (round 58): the scene into an HDR target, a soft glow round what's brighter than white worked
// out at a quarter of the size, then the glow, the colour grading and the tone mapping all in one pass to the screen. No
// ambient occlusion (too dear on a phone; the contact shadows stand in for it) ----
function litePost() {
  const size = () => [Math.floor(innerWidth * renderer.getPixelRatio()), Math.floor(innerHeight * renderer.getPixelRatio())], [w, h] = size(), HF = { type: THREE.HalfFloatType };
  const rt = new THREE.WebGLRenderTarget(w, h, { ...HF, samples: 4, stencilBuffer: true });
  const small = { ...HF, depthBuffer: false }, b1 = new THREE.WebGLRenderTarget(w >> 2, h >> 2, small), b2 = new THREE.WebGLRenderTarget(w >> 2, h >> 2, small);
  const gl = renderer.getContext(); let ok = true;   // (a phone that can't draw into targets like these gets the plain picture)
  for (const t of [rt, b1]) { renderer.setRenderTarget(t); ok = ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; } renderer.setRenderTarget(null);
  if (!ok) { rt.dispose(); b1.dispose(); b2.dispose(); return null; }
  const VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
  const bright = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uPx: { value: new THREE.Vector2() } }, vertexShader: VS,
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uPx; varying vec2 vUv;
      vec3 b(vec2 o) { vec3 c = min(texture2D(tDiffuse, vUv + o * uPx).rgb, vec3(12.)); return c * smoothstep(1.1, 2.4, dot(c, vec3(.2126, .7152, .0722))); }
      void main() { gl_FragColor = vec4((b(vec2(-1., -1.)) + b(vec2(1., -1.)) + b(vec2(-1., 1.)) + b(vec2(1., 1.))) * .25, 1.); }` });
  const blur = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2() } }, vertexShader: VS,
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uDir; varying vec2 vUv;
      void main() { vec3 s = vec3(0.); float ws = 0.; for (int i = -5; i <= 5; i++) { float t = float(i), w = exp(-t * t * .09); s += texture2D(tDiffuse, vUv + uDir * t).rgb * w; ws += w; } gl_FragColor = vec4(s / ws, 1.); }` });
  const grade = new ShaderPass({ uniforms: { tDiffuse: { value: null }, tBloom: { value: null }, uBloom: { value: 0 }, uWarm: { value: 0 }, uNight: { value: 0 } }, vertexShader: VS,
    fragmentShader: `uniform sampler2D tDiffuse, tBloom; uniform float uBloom, uWarm, uNight; varying vec2 vUv;
      void main() { vec4 c = texture2D(tDiffuse, vUv); c.rgb += texture2D(tBloom, vUv).rgb * uBloom; float l = dot(c.rgb, vec3(.2126, .7152, .0722));
        ${GRADE}
        gl_FragColor = vec4(c.rgb, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  grade.uniforms.tBloom.value = b1.texture; grade.renderToScreen = true;
  const bloom = { strength: .3 }; let spare = null;   // (spare: for photo mode's tilt-shift, made when it's first used)
  return { rt, bloom, grade, resize() { const [w2, h2] = size(); rt.setSize(w2, h2); b1.setSize(w2 >> 2, h2 >> 2); b2.setSize(w2 >> 2, h2 >> 2); if (spare) spare.setSize(w2, h2); },
    render() {
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, camera);
      if (TILT.amt > 0) tiltRun(rt, spare || (spare = new THREE.WebGLRenderTarget(rt.width, rt.height, HF)));
      if (!fxEased) {
        bright.uniforms.uPx.value.set(1 / rt.width, 1 / rt.height); bright.render(renderer, b1, rt);
        blur.uniforms.uDir.value.set(1.4 / b1.width, 0); blur.render(renderer, b2, b1);
        blur.uniforms.uDir.value.set(0, 1.4 / b1.height); blur.render(renderer, b1, b2);
      }
      grade.uniforms.uBloom.value = fxEased ? 0 : bloom.strength; grade.render(renderer, null, rt);
    } };
}
// shadow maps: the near ones are redrawn every frame; the far cascades (where a car is a few pixels) every second or fourth
// frame, and the single sun shadow on lower settings every second frame when zoomed out (a car moves less than a shadow
// texel in that time). A shadow map that isn't redrawn keeps its own matrix, so it stays exactly where it was
let shFrame = 0;
function draw() {
  shFrame++;
  for (const G of [roadsG, cityG, sceneryG, countryG, lampsG]) freeze(G);
  if (csm && Q.lite) {
    // phones: never both maps in one frame (that made every third frame a slow one). The far map every fourth frame, when the
    // near one rests (a car moves less than a shadow texel or so in that time, except close up: there the near one is always
    // drawn and the far one half as often). Both at once only when the zoom has moved the split between them
    const moved = liteZoom(), close = cam.dist < 180, far = shFrame % (close || fxEased ? 8 : 4) === 1, near = fxEased ? shFrame % 2 === 0 : close || !far;
    csmSetup(); csm.update(); csm.lights.forEach((l, i) => { l.shadow.autoUpdate = false; l.shadow.needsUpdate = moved || (i ? far : near); });
  } else if (csm) { csmSetup(); csm.update(); csm.lights.forEach((l, i) => { l.shadow.autoUpdate = false; l.shadow.needsUpdate = i < 2 || (i === 2 ? shFrame % 2 === 0 : shFrame % 4 === 1); }); }
  else if (sun.castShadow) { sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = cam.dist < 260 || shFrame % 2 === 0; }
  // photo mode: the game's own marks (jam rings, coins, the selection ring, tool previews, the traffic view) are left out
  const off = PH.on ? photoHidden() : null; if (off) for (const o of off) o.visible = false;
  if (POST) POST.render(); else if (TILT.amt > 0) tiltDirect(); else renderer.render(scene, camera);
  if (off) for (const o of off) o.visible = true;
}
// tilt-shift without the high setting's picture pipeline: the scene into a target of its own, blurred, then to the screen
// (made the first time it's needed)
let TD = null; const tdV = new THREE.Vector2();
function tiltDirect() {
  const v = renderer.getDrawingBufferSize(tdV), w = v.x, h = v.y;
  if (!TD) TD = { a: new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, stencilBuffer: true }), b: new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }), out: new OutputPass() };
  if (TD.a.width !== w || TD.a.height !== h) { TD.a.setSize(w, h); TD.b.setSize(w, h); }
  renderer.setRenderTarget(TD.a); renderer.clear(); renderer.render(scene, camera);
  tiltRun(TD.a, TD.b);
  renderer.setRenderTarget(null); TD.out.render(renderer, null, TD.a);
}
// ---- cascaded shadows on the high setting: several shadow maps, a fine one close to the camera and coarser ones further
// out, so shadows stay sharp up close without losing them in the distance (the one sun light stands in on lower settings) ----
// phones: two maps of 1536 (about the memory of the one 2048 map they replace). The near one reaches a little past what the
// camera looks at, so it's sharper the closer you zoom in; the far one covers the rest
let shZoom = 400;
const liteSplit = { cascades: 2, shadowMapSize: 1536, maxFar: shZoom * 3.2, mode: 'custom', customSplitsCallback: (n, near, far, out) => out.push(Math.min(.8, Math.max(near * 1.5, shZoom * 1.3) / far), 1) };
function liteZoom() {
  if (Math.abs(Math.log(cam.dist / shZoom)) < .12) return false;   // (in steps, so the shadows' edges don't crawl through a zoom)
  shZoom = cam.dist; csm.maxFar = clamp(shZoom * 3.2, 320, 1800); csm.updateFrustums(); return true;
}
const csm = Q.csm ? new CSM({ camera, parent: scene, cascades: 4, maxFar: 1800, mode: 'practical', shadowMapSize: 2048, lightDirection: new THREE.Vector3(-1, -1, -1).normalize(), lightIntensity: 2.6, lightNear: 1, lightFar: 5000, lightMargin: 300, shadowBias: -.0003, ...(Q.lite ? liteSplit : {}) }) : null;
if (csm) for (const l of csm.lights) { l.shadow.normalBias = .5; }
if (csm && Q.lite) csm.lights[0].shadow.radius = 1.7;   // (the near map's 17 look-ups spread a little wider: softer edges for nothing extra)
const csmDone = new WeakSet();
let csmT = 0;
function csmSetup(force) {   // every lit material in the scene learns the cascades (once each; new ones as they appear)
  csmT -= 1; if (!force && csmT > 0) return; csmT = 60;
  scene.traverse(o => { if (!o.material) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
    if (!m || csmDone.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) continue;
    csmDone.add(m); const old = m.onBeforeCompile, key = m.customProgramCacheKey() + '|csm'; csm.setupMaterial(m); m.customProgramCacheKey = () => key;   // (by default three tells shaders apart by the text of onBeforeCompile, the same for all of them once wrapped below: a fence could get another material's shader)
    const cb = m.onBeforeCompile;
    m.onBeforeCompile = function (sh, r) { if (old) old.call(this, sh, r); cb.call(this, sh, r); }; m.needsUpdate = true;
  } });
}

// ground: grass in town, rolling cedar hills on the horizon (well beyond the furthest district)
const texLoad = (f, rep = true) => { const t = new THREE.TextureLoader().load(f, t => { t.colorSpace = THREE.SRGBColorSpace; }); if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; };
const grassTex = texLoad('assets/grass.jpg'), dryTex = texLoad('assets/tex/lawn.jpg');
const groundGeo = new THREE.PlaneGeometry(GRID.S, GRID.S, GRID.N, GRID.N).rotateX(-Math.PI / 2);
function shapeGround() { const p = groundGeo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, hillCoarse(p.getX(i), p.getZ(i))); p.needsUpdate = true; groundGeo.computeVertexNormals(); groundGeo.computeBoundingSphere(); }
shapeGround();
// the roads out of town (dead ends far out) carry on through the hills: find them and cut the hills for them
let corrKey = '';
function roadsOut() {
  const out = [];
  for (const n of net.nodes.values()) {
    if (n.edges.size !== 1 || Math.max(Math.abs(n.x), Math.abs(n.z)) < 1150) continue;
    const e = net.edges.get([...n.edges][0]); if (!e || e.lv) continue;
    const q = along(e.pts, e.cum, e.a === n.id ? 0 : e.len), dx = e.a === n.id ? -q[2] : q[2], dz = e.a === n.id ? -q[3] : q[3];
    const P = [[n.x, n.z]]; let x = n.x, z = n.z, hd = Math.atan2(dz, dx);
    for (let k = 1; k <= 40; k++) { hd += (Math.sin(k * .7 + n.x * .01) * .5 + Math.sin(k * .23 + n.z * .02)) * .03; x += Math.cos(hd) * 80; z += Math.sin(hd) * 80; P.push([x, z]); if (Math.max(Math.abs(x), Math.abs(z)) > 4600) break; }
    out.push(P);
  }
  return out;
}
let railP = null, railSeed = null, railG = null;
const nearRail = (x, z, r) => { if (!railP) return false; for (let k = 0; k + 1 < railP.length; k++) { const a = railP[k], b = railP[k + 1]; if (Math.abs(x - a[0]) > 60 && Math.abs(x - b[0]) > 60) continue; const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2)); if (Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < r) return true; } return false; };
const railSt = {};   // the train under way (kept across rebuilds)
function updateCorridors() {
  if (S && railSeed !== S.seed) { railSeed = S.seed; railP = railPath(S.seed); railSt.train = null; railSt.nextAt = null; corrKey = ''; }
  const c = roadsOut(), k = JSON.stringify(c.map(p => p[0])) + railSeed; if (k === corrKey) return; corrKey = k; setCorridors(railP ? c.concat([railP]) : c); shapeGround(); }
const groundMat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, color: 0xb4bd8a, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 ,
  // (not drawn where an underpass's cutting opens: draw.js marks those pixels in the stencil buffer first)
  stencilWrite: true, stencilWriteMask: 0, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp });   // (pushed back: roads and lots always draw over it)   // drier Hill Country grass
// bought land vs countryside, for the ground shader (pasture outside town)
const maskData = new Uint8Array(MASK_N * MASK_N * 4), maskTex = new THREE.DataTexture(maskData, MASK_N, MASK_N, THREE.RGBAFormat);
maskTex.magFilter = maskTex.minFilter = THREE.LinearFilter; maskTex.wrapS = maskTex.wrapT = THREE.ClampToEdgeWrapping;
groundMat.onBeforeCompile = sh => {
  sh.uniforms.tDry = { value: dryTex }; sh.uniforms.tTown = { value: maskTex }; sh.uniforms.uBloom = U.uBloom; sh.uniforms.uDry = U.uDry; cloudUniforms(sh);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGw; varying float vGny;').replace('#include <uv_vertex>', '#include <uv_vertex>\n vGw = (modelMatrix * vec4(position, 1.)).xyz; vGny = normal.y;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform sampler2D tDry; uniform sampler2D tTown; uniform float uBloom; uniform float uDry; varying vec3 vGw; varying float vGny;
float gh(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(gh(i), gh(i+vec2(1,0)), f.x), mix(gh(i+vec2(0,1)), gh(i+vec2(1,1)), f.x), f.y); }
#define pn1 gn
${CLOUD}`)
    .replace('#include <map_fragment>', `vec2 gw = vGw.xz;
      vec4 g1 = texture2D(map, gw / 13.); vec4 g2 = texture2D(map, gw / 47. + .3); vec4 g0 = texture2D(map, gw / 3.7 + .7); vec4 dr = texture2D(tDry, gw / 21.);
      float m = gn(gw / 90.) * .7 + gn(gw / 23.) * .3;
      vec3 gc = mix(mix(g1, g2, .45).rgb, g0.rgb, .35) * mix(vec3(.86, .97, .74), vec3(1.04, 1.0, .8), m);
      // clumps and bare spots at a few metres, so the field isn't one flat colour up close
      float cl = gn(gw / 2.3) * .6 + gn(gw / .9) * .4; gc *= .82 + .3 * cl;
      gc = mix(gc, vec3(.36, .31, .22), smoothstep(.8, .95, gn(gw / 7. + 5.)) * .35);
      // straw-coloured dry patches
      float dry = smoothstep(.55, .8, gn(gw / 140. + 3.) * .75 + gn(gw / 31.) * .25);
      gc = mix(gc, dr.rgb * vec3(1.05, 1., .9), dry * .55);
      // the season: the grass browns off in the late summer heat and goes dormant (tan) in winter, green again in spring
      gc = mix(gc, dr.rgb * vec3(1.15, 1.02, .72), uDry * .7);
      // countryside (land not bought yet and beyond): Hill Country pasture. Bunchgrass and straw that drift from greener
      // swales to dry rises across the map, bare caliche and limestone showing through in spots
      float past = 1. - smoothstep(.25, .75, texture2D(tTown, gw / ${2 * MASK_R}. + .5).r);
      if (past > 0.) {
        const vec3 MC = vec3(.456, .509, .254);   // (the material's own colour: targets below are divided by it)
        float big = gn(gw / 620. + 17.) * .6 + gn(gw / 240. + 4.) * .4;
        vec3 pc = mix(gc, dr.rgb * vec3(1.12, 1.0, .72), .3 + .5 * smoothstep(.3, .75, big));
        float tuft = gn(gw / 1.4 + 3.) * .55 + gn(gw / 4.1) * .45; pc *= .78 + .38 * tuft;
        // bare caliche: small spots broken up by the grass, more of them on the dry rises
        float bn = gn(gw / 6. + 21.) * .55 + gn(gw / 1.8 + 8.) * .3 + gn(gw / .6) * .15;
        float bare = smoothstep(.68, .76, bn) * (.3 + .8 * big);
        pc = mix(pc, vec3(.29, .25, .18) / MC * (.85 + .25 * gn(gw / .5)), min(1., bare) * .65);
        // limestone flecks showing through the thin soil
        float lime = smoothstep(.8, .86, gn(gw / 15. + 40.) * .5 + gn(gw / 2.6) * .3 + gn(gw / .7) * .2);
        pc = mix(pc, vec3(.26, .25, .22) / MC * (.8 + .3 * gn(gw / 1.1)), lime * .55);
        // spring wildflowers in drifts: bluebonnets, Indian paintbrush, coreopsis
        if (uBloom > 0.) {
          float fm = smoothstep(.68, .78, gn(gw / 30. + 60.) * .6 + gn(gw / 7. + 2.) * .4) * uBloom;
          float pk = gn(gw / 110. + 90.), sp = smoothstep(.5, .8, gn(gw / .33) * .7 + gn(gw / .9) * .3);
          vec3 fc = pk < .45 ? vec3(.035, .05, .2) : pk < .68 ? vec3(.33, .05, .02) : vec3(.42, .3, .02);
          pc = mix(pc, fc / MC, fm * sp * .7);
        }
        gc = mix(gc, pc, past);
      }
      // the hills round the town: drier, with dark cedar brakes and pale limestone
      float hm = max(abs(gw.x), abs(gw.y)), hk = smoothstep(${HILL0 - 150}., ${HILL0 + 350}., hm);
      if (hk > 0.) {
        float ced = smoothstep(.5, .62, gn(gw / 38.) * .6 + gn(gw / 9.) * .4);
        float rock = smoothstep(.72, .8, gn(gw / 17. + 11.)) * (.1 + .9 * smoothstep(.97, .85, vGny));
        // stepped ledges: pale bands of limestone where the slope steepens (the hillside's layers), bare rock in steep cuts
        float lay = fract(vGw.y / 3.4 + gn(gw / 40.) * .6), step = smoothstep(.8, .9, lay) * smoothstep(.985, .9, vGny);
        float cut = smoothstep(.86, .7, vGny);
        rock = max(rock, max(step * .9, cut));
        vec3 hc = mix(dr.rgb * vec3(1.1, 1.02, .82), vec3(.16, .2, .12), ced * .45);   // (the cedars themselves stand on the hills now)
        hc = mix(hc, vec3(.62, .6, .55) * (.85 + .25 * gn(vec2(gw.x + gw.y, vGw.y * 3.))) * (.9 + .15 * smoothstep(.4, .6, fract(vGw.y / 1.1))), rock * .75);
        gc = mix(gc, hc, hk);
      }
      diffuseColor.rgb *= gc * (1. - csh(gw) * .45);`);
};
const ground = new THREE.Mesh(groundGeo, groundMat);
// drawn after everything else solid (roads, lots, buildings, trees): its shader is the costliest in the scene, and this way
// it only runs where the ground can actually be seen (the graphics chip skips the pixels already covered)
ground.renderOrder = .5;
ground.receiveShadow = true; scene.add(ground);

// ---------------- world ----------------
let net, city, S;          // S = game state
let roadsG = null, cityG = null, sigG = null, lampsG = null, overlay = null;
// meshes that only cast a shadow (draw.js: a tree's crown and trunk in one shadow draw) are shown just for the shadow passes
{ const smr = renderer.shadowMap.render;
  renderer.shadowMap.render = function (...a) {
    const L = cityG && cityG.userData.shadowOnly; if (!L) return smr.apply(this, a);
    for (const m of L) m.visible = true; try { smr.apply(this, a); } finally { for (const m of L) m.visible = false; }
  };
}
const VG = vehicleGeos(), carMat = vehicleMaterial(U, qName !== 'low'); M.car = carMat;
const parkedGeo = staticCarGeo(), parkedGeos = { car: parkedGeo };   // (parked cars: the Blender models replace these once loaded)
let fleet = makeFleet(VG, carMat, Q.maxCars + 50); for (const m of Object.values(fleet)) scene.add(m);
// vehicles far from the camera (a few pixels on screen) are drawn with the plain far models; the switch is beyond where you could see the difference
const fleetFar = makeFleet(farVehicleGeos(VG), carMat, Q.maxCars + 50); for (const m of Object.values(fleetFar)) scene.add(m);
// the models made in Blender (assets/models/vehicles.glb): full detail up close (fleet), a lighter copy in between (fleetMid);
// until the file has loaded (or if it can't be) both use the models built in code
const fleetMid = makeFleet(VG, carMat, Q.maxCars + 50); for (const m of Object.values(fleetMid)) scene.add(m);
let FAR_D = 900, NEAR_D = 90;   // (set each frame: where a car is about 7 / 60 pixels long on this screen)
let glbReady = false;
const modelsIn = [];   // (the loading screen waits for the models, so no picture is drawn, and no shader built, for stand-ins nobody sees)
if (typeof fetch !== 'undefined') modelsIn[modelsIn.length] = fetch('assets/models/vehicles.glb?' + (import.meta.url.split('?')[1] || '')).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then(buf => {
  const G = glbVehicles(buf), near = {}, mid = {};
  for (const [k, g] of Object.entries(G)) (k.endsWith('@1') ? mid : near)[k.replace('@1', '')] = g;
  refit(fleet, near); refit(fleetMid, mid); glbReady = true; if (window.FT) window.FT.glb = Object.keys(near);
  const zb = parkedGeo.attributes.aBrake;
  for (const [k, g] of Object.entries(G)) if (k.endsWith('@2')) { g.setAttribute('aBrake', zb); parkedGeos[k.replace('@2', '')] = g; }
  seenCity = -1;   // (the town is redrawn with them)
}).catch(e => console.warn('vehicle models not loaded:', e));
const pedMat = personMaterial(U), beamMat = addGlow(beamMaterial());
let pedMesh = new THREE.InstancedMesh(personGeo(true), pedMat, Math.max(1, Q.peds)); pedMesh.count = 0; pedMesh.frustumCulled = false; pedMesh.castShadow = Q.shadows > 1; scene.add(pedMesh);
const pedLook = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, Q.peds) * 3), 3), pedWalk = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, Q.peds)), 1);
pedLook.setUsage(THREE.DynamicDrawUsage); pedWalk.setUsage(THREE.DynamicDrawUsage); pedMesh.geometry.setAttribute('aLook', pedLook); pedMesh.geometry.setAttribute('aWalk', pedWalk);
pedMesh.setColorAt(0, new THREE.Color(1, 1, 1));
// people near the camera are drawn with the Blender model (assets/models/people.glb) once it has loaded; the rest stay simple
const PED_NEAR_MAX = Math.min(Math.max(1, Q.peds), 400);
const pedNear = new THREE.InstancedMesh(personGeo(), pedMat, PED_NEAR_MAX); pedNear.count = 0; pedNear.frustumCulled = false; pedNear.castShadow = Q.shadows > 1; scene.add(pedNear);
const nearLook = new THREE.InstancedBufferAttribute(new Float32Array(PED_NEAR_MAX * 3), 3), nearWalk = new THREE.InstancedBufferAttribute(new Float32Array(PED_NEAR_MAX), 1);
nearLook.setUsage(THREE.DynamicDrawUsage); nearWalk.setUsage(THREE.DynamicDrawUsage); pedNear.geometry.setAttribute('aLook', nearLook); pedNear.geometry.setAttribute('aWalk', nearWalk);
pedNear.setColorAt(0, new THREE.Color(1, 1, 1));

function fresh(seed = (Math.random() * 1e6) | 0) {
  firstCity = true; schoolKey = '';
  net = new Net(); city = createCity(net, seed); city.coreR = 0;
  life = createLife(net, city, seed); net.onDone = c => life.carDone(c);
  S = { time: DAY * 7 / 24, meter: 0, speed: 1, over: false, flow: 1, cam: null, seed, view: false, name: '' };   // (no name yet: the player names it before it's played)
  law = createLaw(net, city, life); law.speedTxt = v => speedTxt(v); life.onCarOut = c => law.carOut(c);
  events = createEvents(net, city, life, law, seed); events.hhmm = evClock;
  life.T = S.time; net.day = S.time / DAY; life.startTown(); for (const e of net.edges.values()) e.born = -40;   // (the town's own roads are old)
  city.sync(); life.sync(); lifeVer = city.ver;
  if (typeof document !== 'undefined' && $('viewBtn')) $('viewBtn').classList.remove('on');
}
const bakKey = n => saveKey(n) + '.bak';   // (a copy of the slot's save as it was the last time it loaded fine)
function readSave(n, bak) { try { const d = JSON.parse(localStorage.getItem(bak ? bakKey(n) : saveKey(n))); return d && d.v === 2 ? d : null; } catch (e) { return null; } }
// a slot's town: its save, kept as the backup once it loads; if the save can't be read, the backup ('bak'); else null
function loadSlot(n) {
  const raw = localStorage.getItem(saveKey(n)), d = readSave(n);
  if (d && load(d)) { try { localStorage.setItem(bakKey(n), raw); } catch (e) { /* storage full */ } return 'ok'; }
  const b = readSave(n, true);
  try { if (raw) localStorage.setItem(saveKey(n) + '.bad', raw); } catch (e) { /* storage full */ }   // (the damaged one is kept aside, not overwritten)
  return b && load(b) ? 'bak' : null;
}
function readMeta(n) { try { return JSON.parse(localStorage.getItem(metaKey(n))) || null; } catch (e) { return null; } }
// loads a saved town (a slot's, or one read from a file); all or nothing: if it can't be read, the town on screen stays as it was
function load(d = readSave(slot)) {
  try {
    if (!d || d.v !== 2) return false;
    const n = new Net(); n.load(d.net); const c = createCity(n, d.city.seed); c.load(d.city); c.sync();
    const s = Object.assign({ speed: 1, over: false, flow: 1 }, d.s); s.over = false; n.day = s.time / DAY;
    if (c.ensureLots()) c.sync();   // towns from before parking lots get them now
    const l = createLife(n, c, d.city.seed); l.T = s.time; l.load(d.life);
    const w = createLaw(n, c, l); w.speedTxt = v => speedTxt(v);
    const ev = createEvents(n, c, l, w, d.city.seed); ev.hhmm = evClock; ev.load(d.ev);
    firstCity = true; schoolKey = '';
    net = n; city = c; S = s; life = l; law = w; events = ev; lifeVer = city.ver;
    net.onDone = car => life.carDone(car); life.onCarOut = car => law.carOut(car);
    if (!S.name) S.name = (readMeta(slot) || {}).name || townName(S.seed);   // (towns from before names get one)
    if (S.chal && !chalDef(S.chal.id)) S.chal = null;
    if (S.chal) { rulesOf(chalDef(S.chal.id), life); chalLoaded(S.chal); }
    chalRules(); coreGrow(); return true;
  } catch (e) { console.warn('save unreadable', e); return false; }
}
function townData() { return { v: 2, net: net.serialize(), city: city.serialize(), life: life.serialize(), ev: events.serialize(), s: { time: S.time, meter: S.meter, seed: S.seed, speed: S.speed, cam: S.cam, name: S.name, wx: S.wx, chal: S.chal || undefined } }; }
let fullT = 0;
function save() {
  if (!net || S.over || !S.name) return;   // (a town nobody has named yet hasn't been played: nothing to keep)
  if (!titleUp) { const c = PH.on && PH.cam0 ? PH.cam0 : cam; S.cam = [c.x, c.z, c.dist, c.yaw, c.pitch]; thumbWant = !PH.on; }   // (photo mode: the camera where it was before, and no picture for the slot card)
  try {
    if (S.chal) { if (!S.chal.over) localStorage.setItem(CHAL_RUN, JSON.stringify(townData())); return; }   // (a challenge keeps its own save, apart from the three towns)
    localStorage.setItem(saveKey(slot), JSON.stringify(townData()));
    localStorage.setItem(SLOT_KEY, String(slot)); writeMeta();
  } catch (e) { if (Date.now() - fullT > 60000 && typeof toast === 'function') { fullT = Date.now(); toast('Storage full: not saved', true); } }
}
function writeMeta() {
  const m = { name: S.name, pop: life.people.size, day: Math.floor(S.time / DAY) + 1, at: Date.now() };
  if (thumb) m.thumb = thumb;
  try { localStorage.setItem(metaKey(slot), JSON.stringify(m)); } catch (e) { /* storage full */ }
}
// a picture for the slot card: grabbed from the screen right after a frame is drawn (the canvas is only readable then)
let thumbWant = false; const thumbCv = document.createElement('canvas'); thumbCv.width = 192; thumbCv.height = 108;
function grabThumb() {
  thumbWant = false;
  try {
    const W = canvas.width, H = canvas.height; let sw = W, sh = W * 9 / 16; if (sh > H) { sh = H; sw = H * 16 / 9; }
    thumbCv.getContext('2d').drawImage(canvas, (W - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, 192, 108);
    if (S.chal) return;
    thumb = thumbCv.toDataURL('image/jpeg', .72); if (S.name && localStorage.getItem(saveKey(slot))) writeMeta();
  } catch (e) { /* no picture this time */ }
}
// a made-up Hill Country name for a new town (from the seed, so a town from before names gets the same one every time)
const NAME_A = ['Cedar', 'Pecan', 'Limestone', 'Mesquite', 'Bluebonnet', 'Caliche', 'Red Bluff', 'Hackberry', 'Sycamore', 'Juniper', 'Agarita', 'Turkey', 'Coyote', 'Hawk', 'Prickly', 'Possum', 'Wren', 'Sandy', 'Dove', 'Bobcat'];
const NAME_B = ['Creek', 'Springs', 'Hollow', 'Bend', 'Flats', 'Hill', 'Ridge', 'Gap', 'Crossing', 'Falls', 'Valley', 'Mill'];
function townName(seed) { const h = Math.imul(seed | 0, 2654435761) >>> 0; return NAME_A[h % NAME_A.length] + ' ' + NAME_B[(h >>> 8) % NAME_B.length]; }
let life, law, events, lifeVer = -1;
const evClock = h => { const H = Math.floor(h) % 24, m = Math.round((h - Math.floor(h)) * 60); return SET.clock === 24 ? String(H).padStart(2, '0') + ':' + String(m).padStart(2, '0') : (H % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (H < 12 ? ' am' : ' pm'); };   // (the scanner's times, as the player's clock shows them)
// the town centre: none while it's a village; it grows (and gets taller) as people move in
function coreGrow() { const p = life.people.size; city.coreR = p < 160 ? 0 : Math.min(175, 50 + (p - 160) * .5); }

// ---------------- camera ----------------
const cam = { x: 0, z: 40, dist: 420, yaw: .35, pitch: .82 };
// photo mode (round 54): PH.on = the UI is hidden, the town is paused, the camera may go right down to the street, and the
// time of day (PH.hour), the weather (PH.wx 0 clear .. 1 overcast .. 2 rain .. 3 storm) and tilt-shift (TILT) are the
// player's (looks only: the town's own clock and weather are untouched). PH.cam0 = where the camera was, to go back to.
const PH = { on: false, hide: false, hour: 12, wx: 0, cam0: null, busy: false };
const freeCam = () => PH.on || !!(fly && fly.photo);   // (also while flying back after photo mode)
const minDist = () => freeCam() ? 4 : 26;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), smooth01 = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// how far the view may tilt at this zoom: close in it leans over to show the street fronts (never flat on the map),
// far out it looks down more so the whole town reads
function pitchRange(d) { return [.34 + .4 * smooth01(160, 1300, d), Math.min(1.45, .95 + .5 * smooth01(90, 800, d))]; }
let camBox = null;   // where the camera may go (the town plus a margin)
function placeCamera() {
  const free = freeCam();
  cam.dist = clamp(cam.dist, free ? 4 : 26, 1500);
  const [p0, p1] = pitchRange(cam.dist); cam.pitch = free ? clamp(cam.pitch, .02, 1.5) : clamp(cam.pitch, titleUp ? Math.min(p0, .26) : p0, p1);   // (the title's film shots may skim lower, to show the sky; photo mode goes anywhere from street level to straight down)
  if (camBox) { cam.x = clamp(cam.x, camBox.x0, camBox.x1); cam.z = clamp(cam.z, camBox.z0, camBox.z1); }
  for (let k = 0; k < 20; k++) {   // never inside a hill
    const cp = Math.cos(cam.pitch);
    camera.position.set(cam.x + Math.sin(cam.yaw) * cp * cam.dist, Math.sin(cam.pitch) * cam.dist, cam.z + Math.cos(cam.yaw) * cp * cam.dist);
    if (camera.position.y > hillH(camera.position.x, camera.position.z) + (free ? 1.5 : 25) || cam.pitch >= 1.5) break;
    cam.pitch += .03;
  }
  camera.lookAt(cam.x, 0, cam.z);
  scene.fog.near = 700 + cam.dist * .9; scene.fog.far = 3000 + cam.dist * 2.4;
  // depth precision: the near limit follows the camera's height, so far out the roads never flicker with the grass under them
  const near = clamp((camera.position.y - Math.max(0, hillH(camera.position.x, camera.position.z))) * .35, free ? .3 : 1, 90);
  if (Math.abs(camera.near - near) > .05) { camera.near = near; camera.updateProjectionMatrix(); if (csm) csm.updateFrustums(); }
}
// smooth camera moves (flying to a spot, wheel zoom); finger drags move it directly
let fly = null, zoomTo = null, coast = null;
function flyTo(goal, secs = 1.2) { fly = { from: { ...cam }, to: { ...cam, ...goal }, t: 0, secs }; coast = null; }
function camTick(dt) {
  if (fly) {
    fly.t += dt / fly.secs; const t = Math.min(1, fly.t), k = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    let dy = fly.to.yaw - fly.from.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    cam.x = fly.from.x + (fly.to.x - fly.from.x) * k; cam.z = fly.from.z + (fly.to.z - fly.from.z) * k; cam.yaw = fly.from.yaw + dy * k;
    cam.dist = Math.exp(Math.log(fly.from.dist) + (Math.log(fly.to.dist) - Math.log(fly.from.dist)) * k); cam.pitch = fly.from.pitch + (fly.to.pitch - fly.from.pitch) * k;
    placeCamera(); if (t >= 1) fly = null; return;
  }
  if (zoomTo) {   // ease towards the wanted zoom, keeping the ground under the pointer where it is
    const f = 1 - Math.exp(-dt * 14), g0 = groundAt(zoomTo.cx, zoomTo.cy);
    cam.dist = Math.exp(Math.log(cam.dist) + (Math.log(zoomTo.dist) - Math.log(cam.dist)) * f); placeCamera();
    const g1 = groundAt(zoomTo.cx, zoomTo.cy); if (g0 && g1) { cam.x += g0[0] - g1[0]; cam.z += g0[1] - g1[1]; placeCamera(); }
    if (Math.abs(Math.log(cam.dist / zoomTo.dist)) < .004 || cam.dist <= minDist() + .01 || cam.dist >= 1499.9) zoomTo = null;
  }
  if (coast) {   // a flicked map keeps gliding a moment
    cam.x += coast.vx * dt; cam.z += coast.vz * dt; const k = Math.exp(-dt * 4.2); coast.vx *= k; coast.vz *= k; placeCamera();
    if (Math.hypot(coast.vx, coast.vz) < cam.dist * .02) coast = null;
  }
}
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hitV = new THREE.Vector3();
function groundAt(cx, cy) {
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera);
  return ray.ray.intersectPlane(plane, hitV) ? [hitV.x, hitV.z] : null;
}

// ---------------- rebuild what's drawn ----------------
let seenNet = -1, seenCity = -1;
const dummy = new THREE.Object3D(), col = new THREE.Color();
// Big instanced batches spread over the whole map (the woods, cactus, rocks, fence posts, flowers) are split into map
// tiles, so each tile is skipped when it's off screen, and the small things are left out once they're far from where
// the camera looks (a few pixels each). The tiles hang under the original mesh, so hiding it still hides them all.
const TILE = 350, _tc = new THREE.Color();
function tileUp(G, pick, small) {
  const list = [], lod = G.userData.lodTiles = [];
  G.traverse(o => { if (o.isInstancedMesh && o.count >= 40 && o.instanceMatrix.usage !== THREE.DynamicDrawUsage && pick(o)) list.push(o); });
  for (const m of list) {
    const cells = new Map(), e = m.instanceMatrix.array, ic = m.instanceColor, sm = small(m);
    for (let i = 0; i < m.count; i++) { const k = Math.floor(e[i * 16 + 12] / TILE) + ',' + Math.floor(e[i * 16 + 14] / TILE); let c = cells.get(k); if (!c) cells.set(k, c = []); c.push(i); }
    if (cells.size < 2 && !sm) continue;
    for (const idx of cells.values()) {
      const t = new THREE.InstancedMesh(shareGeo(m.geometry, G), m.material, idx.length);   // (each tile its own geometry object over the same buffers: the graphics driver keeps one setup per tile instead of redoing it for every tile, every frame)
      idx.forEach((i, j) => { t.instanceMatrix.array.set(e.subarray(i * 16, i * 16 + 16), j * 16); if (ic) t.setColorAt(j, _tc.fromArray(ic.array, i * 3)); });
      if (m.userData.tileAttrs) for (const k in m.geometry.attributes) { const a = m.geometry.attributes[k]; if (!a.isInstancedBufferAttribute) continue;   // (its own per-instance values, e.g. a roof's trim colour: the tile's share of them)
        const n = a.itemSize, arr = new a.array.constructor(idx.length * n); idx.forEach((i, j) => arr.set(a.array.subarray(i * n, i * n + n), j * n)); t.geometry.setAttribute(k, new THREE.InstancedBufferAttribute(arr, n)); }
      t.castShadow = m.castShadow; t.receiveShadow = m.receiveShadow; t.customDepthMaterial = m.customDepthMaterial; t.renderOrder = m.renderOrder;
      t.computeBoundingSphere(); m.add(t); if (sm) lod.push(t);
    }
    m.count = 0;
  }
}
// a geometry object that shares another's buffers (nothing new to upload); kept on the group so it's disposed with it
function shareGeo(g, G) {
  const c = new THREE.BufferGeometry(); c.index = g.index; for (const k in g.attributes) c.setAttribute(k, g.attributes[k]);
  for (const gr of g.groups) c.addGroup(gr.start, gr.count, gr.materialIndex); c.drawRange.start = g.drawRange.start; c.drawRange.count = g.drawRange.count;
  c.boundingSphere = g.boundingSphere; c.boundingBox = g.boundingBox; (G.userData.shared || (G.userData.shared = [])).push(c); return c;
}
// the town, its roads and the countryside never move once built: their matrices are worked out once, not every frame
function freeze(G) {
  if (!G || (G.userData._fz === G.children.length && !G.matrixWorldAutoUpdate)) return;
  G.matrixWorldAutoUpdate = true; G.updateMatrixWorld(true); G.matrixWorldAutoUpdate = false; G.userData._fz = G.children.length;
}
function tileLOD() {   // small things: only the tiles near where the camera looks
  const R0 = 220 + cam.dist * 1.2;
  for (const G of [countryG, workG]) { const R = G === workG ? Math.min(R0, 900) : R0;   // (road works at every zoom: they aren't in the `small` lists hidden far out)
    if (G && G.userData.lodTiles) for (const t of G.userData.lodTiles) { const c = t.boundingSphere.center; t.visible = Math.hypot(c.x - cam.x, c.z - cam.z) - t.boundingSphere.radius < R; } }
}
function disposeGroup(g) { if (!g) return; scene.remove(g); for (const c of g.userData.shared || []) c.dispose(); g.traverse(o => { if (o.geometry && !Object.values(parkedGeos).includes(o.geometry) && !Object.values(VG).includes(o.geometry)) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); }); }   // (instanced meshes keep their own buffers of positions on the GPU: free those too)
let sigLamps = [], lampMesh = null, glowMesh = null, poolMesh = null;
let ageDay = 0, youngRoads = false, reflM = [];
// ---- work zones: for a few game hours after a road is built or widened, cones along the curb, barrels at each end,
// orange signs on the way in and a couple of workers in hi-vis (looks only: traffic still uses every lane) ----
const WORK_H = 4 / 24;   // how long a work zone stays (days)
let workG = null, workUntil = -1;
const WORKG = (() => {
  const P = (g, rgb) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length / 3; i++) c.set(rgb, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  const O = [1, .32, .02], Wt = [.95, .95, .92];
  const cone = mergeGeometries([P(new THREE.BoxGeometry(.4, .04, .4).translate(0, .02, 0), [.1, .1, .1]), P(new THREE.ConeGeometry(.15, .68, 10).translate(0, .38, 0), O), P(new THREE.CylinderGeometry(.093, .11, .1, 10).translate(0, .44, 0), Wt)]);
  const barrel = mergeGeometries([P(new THREE.CylinderGeometry(.29, .3, .2, 12).translate(0, .1, 0), [.1, .1, .1]), ...[0, 1, 2, 3].map(k => P(new THREE.CylinderGeometry(.28, .29, .2, 12).translate(0, .3 + k * .2, 0), k % 2 ? Wt : O))]);
  const stand = mergeGeometries([P(new THREE.BoxGeometry(.05, 1.3, .05).rotateZ(.25).translate(-.15, .62, 0), [.3, .3, .3]), P(new THREE.BoxGeometry(.05, 1.3, .05).rotateZ(-.25).translate(.15, .62, 0), [.3, .3, .3])]);
  const face = new THREE.PlaneGeometry(.9, .9).rotateZ(Math.PI / 4).translate(0, 1.45, .04);
  return { cone, barrel, stand, face };
})();
const workMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6 });
const workSignMat = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); x.translate(128, 128); x.rotate(-Math.PI / 4);
  x.fillStyle = '#ff7f12'; x.fillRect(-128, -128, 256, 256); x.strokeStyle = '#111'; x.lineWidth = 10; x.strokeRect(-112, -112, 224, 224); x.fillStyle = '#111'; x.font = '800 44px Overpass, sans-serif'; x.textAlign = 'center';
  x.fillText('ROAD', 0, -30); x.fillText('WORK', 0, 18); x.fillText('AHEAD', 0, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshStandardMaterial({ map: t, roughness: .5, side: THREE.DoubleSide }); })();
function buildWork() {
  if (workG) { scene.remove(workG); for (const c of workG.userData.shared || []) c.dispose(); workG.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); workG = null; }
  if (!S) return;
  const day = S.time / DAY, L = { cone: [], barrel: [], sign: [], crew: [] }; workUntil = -1;
  for (const e of net.edges.values()) {
    const t0 = Math.max(e.born ?? -99, e.wid ?? -99); if (e.lv || e.ring || e.bld || day - t0 < 0 || day - t0 > WORK_H) continue;   // (a road being built gets its zone once it's done)
    workUntil = Math.max(workUntil, t0 + WORK_H);
    const A = net.nodes.get(e.a), B = net.nodes.get(e.b), s0 = (A && A.edges.size > 1 ? net.trimOf(A) : 0) + 6, s1 = e.len - (B && B.edges.size > 1 ? net.trimOf(B) : 0) - 6; if (s1 - s0 < 8) continue;
    const hw = halfW(e), sides = e.wid != null && e.wid >= (e.born ?? -99) && !e.oneway ? [1, -1] : [1];
    const at = (s, o, sd) => { const q = along(e.pts, e.cum, s); return [q[0] - q[3] * o * sd, q[1] + q[2] * o * sd, Math.atan2(-q[3], q[2])]; };
    for (const sd of sides) {
      for (let s = s0 + 2; s < s1 - 2; s += 5) { const p = at(s, hw - .4, sd); L.cone.push([p[0], p[1], 0]); }
      for (const [sa, dir] of [[s0, 1], [s1, -1]]) { for (let k = 0; k < 3; k++) { const p = at(sa + dir * k * 1.3, hw - .45 - k * .3, sd); L.barrel.push([p[0], p[1], 0]); } const g = at(sa - dir * 14, hw + 1.4, sd); L.sign.push([g[0], g[1], g[2] + (dir * sd > 0 ? 0 : Math.PI) - Math.PI / 2]); }
      const m = (s0 + s1) / 2; for (let k = 0; k < 2; k++) { const p = at(m + k * 2.2, hw + 1 + k * .4, sd); L.crew.push([p[0], p[1], p[2] + (k ? 2.6 : -.4), e.id * 3 + k]); }
    }
  }
  if (!L.cone.length && !L.barrel.length) return;
  workG = new THREE.Group();
  const inst = (geo, mat, list, y = .02) => { if (!list.length) return null; const m = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((q, i) => { dummy.position.set(q[0], y, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); m.castShadow = Q.shadows > 1; workG.add(m); return m; };
  inst(WORKG.cone, workMat, L.cone, .03); inst(WORKG.barrel, workMat, L.barrel, .03); inst(WORKG.stand, workMat, L.sign, .16); inst(WORKG.face, workSignMat, L.sign, .16);
  if (L.crew.length) {   // the crew: hi-vis orange shirts
    const m = new THREE.InstancedMesh(personGeo(), pedMat, L.crew.length), look = new THREE.InstancedBufferAttribute(new Float32Array(L.crew.length * 3), 3), walk = new THREE.InstancedBufferAttribute(new Float32Array(L.crew.length), 1);
    m.geometry.setAttribute('aLook', look); m.geometry.setAttribute('aWalk', walk);
    L.crew.forEach((q, i) => { dummy.position.set(q[0], .16, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.setScalar(1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, col.setRGB(1, .45, .05)); look.setXYZ(i, hsh(q[3], 3), .3 + hsh(q[3], 4) * .2, hsh(q[3], 5)); });
    m.castShadow = Q.shadows > 1; m.userData.tileAttrs = true; workG.add(m);
  }
  tileUp(workG, () => true, () => true);   // (a new district has hundreds of cones and workers: only the ones on screen and near enough to see)
  scene.add(workG);
}
// ---- roads you can watch being built (round 56): a new road takes a few seconds. Graders level the ground first (dust off
// the blades, curbs and gutters set behind them), then the asphalt rolls out behind the pavers with a roller on it, then a
// striping truck paints the lines, then the sparkle. A long road gets several crews, each on its own stretch, all working
// toward the far end from the end that joins the older roads. The road stays closed to traffic until it's done
// (net.works); draw.js draws it apart (opt.sites) with its pieces sorted along it, and revealBuild() shows each up to its
// machine. Widening cones off the new lanes for a few seconds (net.closeLane: a taper, cones down the lane line, a
// flashing arrow board) before they open. Real seconds (paused counts as 1x, 2x twice as fast), frozen in photo mode;
// at 4x nothing waits: a road is there at once and any works finish ----
const JOB = { g1: 1.8, p0: 1.95, p1: 3.75, m0: 3.9, m1: 4.9, end: 5.15, lag: .25, pop: .2 };   // a new road: grading, paving, painting
const LJOB = { put: .7, open: 4.3, gone: 4.9 };   // widening: the cones going out, the lanes opening, the last cone gone
const builds = []; let buildN = 0, buildHold = false;   // (buildHold: tests stop the clocks to look at a moment)
const cumOf = pts => { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return c; };
// how far along a polyline the point nearest (x, z) is (a grid of its pieces, so a long road's thousands of triangles sort fast)
function polyProj(pts, cum, pad = 22) {
  const C = 12, grid = new Map(), key = (i, j) => i * 4099 + j, all = pts.slice(1).map((_, k) => k);
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1];
    for (let i = Math.floor((Math.min(a[0], b[0]) - pad) / C); i <= Math.floor((Math.max(a[0], b[0]) + pad) / C); i++)
      for (let j = Math.floor((Math.min(a[1], b[1]) - pad) / C); j <= Math.floor((Math.max(a[1], b[1]) + pad) / C); j++) { const g = grid.get(key(i, j)); if (g) g.push(k); else grid.set(key(i, j), [k]); }
  }
  return (x, z) => {
    let best = 1e18, s = 0;
    for (const k of grid.get(key(Math.floor(x / C), Math.floor(z / C))) || all) {
      const a = pts[k], b = pts[k + 1], dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1e-9)));
      const ex = a[0] + dx * t - x, ez = a[1] + dz * t - z, d = ex * ex + ez * ez; if (d < best) { best = d; s = cum[k] + (cum[k + 1] - cum[k]) * t; }
    }
    return s;
  };
}
// the machines (local x = forward, z = right, origin on the ground where they work): a motor grader (its blade at the
// origin), an asphalt paver (the back of its screed: the screed is its own piece, stretched to the road's width), a
// tandem roller, a striping truck (the paint guns), an arrow-board trailer, and the amber beacon on each
const MACH = (() => {
  const P = (g, rgb) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length / 3; i++) c.set(rgb, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  const Y = [.95, .66, .05], K = [.06, .06, .06], D = [.16, .16, .17], G = [.12, .16, .2], St = [.42, .43, .45], Wt = [.92, .92, .9], A = [.07, .07, .07];
  const box = (sx, sy, sz, x, y, z, c) => P(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), c);
  const wheel = (x, z, r, w, c = K) => P(new THREE.CylinderGeometry(r, r, w, 14).rotateX(Math.PI / 2).translate(x, r, z), c);
  const cyl = (r, h, x, y, z, c) => P(new THREE.CylinderGeometry(r, r, h, 8).translate(x, y, z), c);
  const grader = mergeGeometries([
    box(5.4, .36, .46, 1.9, 1.46, 0, Y), box(.22, .22, 2, 4.6, .62, 0, D), wheel(4.6, -1, .62, .4), wheel(4.6, 1, .62, .4),     // the long front frame, the front axle
    P(new THREE.BoxGeometry(.14, .62, 3.7).rotateY(.5).translate(0, .33, 0), St), P(new THREE.CylinderGeometry(.9, .9, .12, 16).translate(.35, .92, 0), D),   // the blade, angled, under its turning circle
    box(2, .5, 2.2, -1.6, 1.42, 0, Y), box(1.6, 1.42, 1.7, -1.6, 2.38, 0, Y), box(1.64, .9, 1.74, -1.6, 2.46, 0, G), box(1.76, .1, 1.86, -1.6, 3.12, 0, Y),   // the cab
    box(1.8, 1.1, 1.8, -3.3, 1.56, 0, Y), box(.06, .8, 1.4, -4.22, 1.56, 0, D), cyl(.07, .8, -2.8, 2.45, .5, D), box(2.3, .42, 1.6, -3.1, .98, 0, D),   // engine, grille, exhaust, chassis
    wheel(-2.6, -1.05, .62, .44), wheel(-2.6, 1.05, .62, .44), wheel(-3.9, -1.05, .62, .44), wheel(-3.9, 1.05, .62, .44)]);
  const paver = mergeGeometries([
    box(3.4, 1.2, 2.5, 2.9, 1.1, 0, Y), box(3.3, .56, .5, 2.9, .28, -1.02, D), box(3.3, .56, .5, 2.9, .28, 1.02, D), box(1.4, .5, 2, 3.7, 1.95, 0, Y), cyl(.06, .7, 3.3, 2.5, -.7, D),   // body on tracks, hood, exhaust
    box(.1, .8, 3, 5.6, 1.1, 0, Y), box(1.2, .8, .1, 5.05, 1.1, -1.5, Y), box(1.2, .8, .1, 5.05, 1.1, 1.5, Y), box(1.2, .1, 3, 5.05, .72, 0, Y), box(1.1, .3, 2.8, 5.05, .92, 0, A),   // the hopper, full of asphalt
    box(.6, .7, .9, 1.9, 2.05, 0, D), box(1.7, .08, 2.4, 1.9, 3.02, 0, Y), ...[[1.15, -1.1], [1.15, 1.1], [2.65, -1.1], [2.65, 1.1]].map(([x, z]) => box(.08, 1.3, .08, x, 2.35, z, D))]);   // the driver's seat under a canopy
  const screed = mergeGeometries([box(1.1, .36, 1, .55, .4, 0, Y), box(1.12, .1, 1, .56, .17, 0, D)]);
  const roller = mergeGeometries([
    P(new THREE.CylinderGeometry(.6, .6, 1.7, 16).rotateX(Math.PI / 2).translate(1.6, .6, 0), St), P(new THREE.CylinderGeometry(.6, .6, 1.7, 16).rotateX(Math.PI / 2).translate(-1.6, .6, 0), St),
    box(2.4, .7, 1.5, 0, 1.15, 0, Y), box(.7, .5, 1.85, 1.6, 1.1, 0, Y), box(.7, .5, 1.85, -1.6, 1.1, 0, Y), box(1, .32, 1.4, 0, 1.66, 0, D), box(1.3, .08, 1.5, 0, 3.02, 0, Y),
    ...[[-.55, -.65], [-.55, .65], [.55, -.65], [.55, .65]].map(([x, z]) => box(.07, 1.3, .07, x, 2.35, z, D))]);
  const striper = mergeGeometries([
    box(1.7, 1.8, 2.2, 2.6, 1.5, 0, Wt), box(.06, .8, 2, 3.46, 1.92, 0, G), box(1.72, .5, 2.22, 2.6, 1.92, 0, G),   // the cab and its windows
    box(3.6, 1.6, 2.3, -.3, 1.55, 0, Wt), box(3.62, .22, 2.32, -.3, 1.02, 0, Y), box(6, .3, 1.8, .3, .62, 0, D),   // the paint tanks, a yellow band, the chassis
    wheel(2.6, -1, .5, .36), wheel(2.6, 1, .5, .36), wheel(-1.5, -1, .5, .36), wheel(-1.5, 1, .5, .36), box(.5, .16, .7, 0, .3, 0, Y),   // wheels, the paint carriage
    box(.1, 1.3, 2.4, -2.16, 2.3, 0, A)]);   // the back of its arrow board
  const trailer = mergeGeometries([box(2.4, .3, 1.4, -.4, .55, 0, Y), wheel(-.4, -.8, .32, .2), wheel(-.4, .8, .32, .2), box(1.6, .08, .08, .9, .45, 0, D), box(.1, 1.6, .1, -.4, 1.4, 0, D), box(.08, 1.3, 2.4, -.36, 2.6, 0, A)]);
  const board = new THREE.PlaneGeometry(2.3, 1.2).rotateY(-Math.PI / 2);   // the lamps, facing back down the road (u: to the drivers' right)
  const beacon = new THREE.BoxGeometry(.24, .16, .24).translate(0, .08, 0);
  return { grader, paver, screed, roller, striper, trailer, board, beacon };
})();
const jobBeaconMat = new THREE.MeshBasicMaterial({ toneMapped: false });
const jobBoardMat = (() => {   // an arrow board: amber lamps in an arrow pointing right on black
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#111'; x.fillRect(0, 0, 256, 128);
  const dot = (u, v) => { x.fillStyle = '#ffb21c'; x.beginPath(); x.arc(u, v, 6.5, 0, 7); x.fill(); };
  for (let u = 40; u <= 190; u += 18) dot(u, 64);
  for (let k = 1; k <= 3; k++) { dot(208 - k * 16, 64 - k * 16); dot(208 - k * 16, 64 + k * 16); } dot(214, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
})();
const jobMesh = {};
for (const [k, geo, mat, n] of [['grader', MACH.grader, workMat, 24], ['paver', MACH.paver, workMat, 40], ['screed', MACH.screed, workMat, 40], ['roller', MACH.roller, workMat, 40],
  ['striper', MACH.striper, workMat, 24], ['trailer', MACH.trailer, workMat, 96], ['cone', WORKG.cone, workMat, 1500], ['beacon', MACH.beacon, jobBeaconMat, 200], ['board', MACH.board, jobBoardMat, 120]]) {
  const m = new THREE.InstancedMesh(geo, mat, n); m.count = 0; m.frustumCulled = false; m.castShadow = Q.shadows > 1 && k !== 'beacon' && k !== 'board' && k !== 'cone'; m.receiveShadow = k !== 'beacon' && k !== 'board';
  if (k === 'beacon' || k === 'board') m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);   // (made up front: no new shader the first time one blinks)
  scene.add(m); jobMesh[k] = m;
}
// dust off the graders' blades (the spray of weather.js in the colour of dry caliche)
const dust = makeSpray(touch ? 500 : 900); scene.add(dust.mesh);
const ph01 = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));
// a road just built: the job (null at 4x, or with nothing to show)
const CREW_L = 250;   // one crew works up to this long a stretch (a road up to it rolls out from one end; longer ones get more crews at once)
function roadJob(made) {
  if (S.speed >= 4 || !made.length || titleUp) return null;
  buildTag();
  const A = net.nodes.get(made[0].a), B = net.nodes.get(made[made.length - 1].b), fromB = !(A && A.edges.size > 1) && B && B.edges.size > 1;
  let pts = [], L = 0; const parts = [];
  for (const e of made) { parts.push({ id: e.id, s0: L, s1: L + e.len, rev: false, hw: halfW(e), lv: e.lv || 0, len: e.len }); L += e.len; pts.push(...(pts.length ? e.pts.slice(1) : e.pts)); }
  if (L < 3) return null;
  if (fromB) { pts.reverse(); for (const p of parts) { [p.s0, p.s1] = [L - p.s1, L - p.s0]; p.rev = true; } parts.reverse(); }
  const cum = cumOf(pts), N = Math.max(1, Math.min(6, Math.ceil(L / CREW_L))), seg = L / N, proj = polyProj(pts, cum);
  const j = { kind: 'road', id: ++buildN, net, ids: new Set(made.map(e => e.id)), t: 0, pts, cum, L, N, seg, parts, dustA: 0,
    at: (x, z) => { const s = proj(x, z); return s - Math.min(N - 1, Math.floor(s / seg)) * seg; } };
  builds.push(j); net.works([...j.ids], j.id);
  return j;
}
// widening: the lanes it added (kerb lanes stay; new ones are inside them) coned off till the crew is done
function laneJob(chain, before) {
  if (S.speed >= 4 || titleUp) return null;
  for (const j of [...builds]) if (j.kind === 'lanes' && j.chain.some(id => chain.includes(id))) finishBuild(j, true);   // (the same road again: the last job ends)
  const keys = [], mids = [];
  for (const id of chain) {
    const e = net.edges.get(id), was = before.get(id); if (!e || !was || e.ring || e.lv || e.bld) continue;
    for (let i = was[0]; i < (e.nl || 1); i++) for (const d of ['f', 'b']) if (!e.oneway || (e.oneway > 0) === (d === 'f')) keys.push(e.id + d + (i ? i : ''));
    if ((e.tl || 0) > was[1] && !e.oneway) mids.push(e.id);   // a new turn lane down the middle: cones on it between the turn bays (nobody drives there)
  }
  if (!keys.length && !mids.length) return null;
  if (net.built !== net.ver) net.rebuild();
  for (const k of keys) net.closeLane(k);
  const j = { kind: 'lanes', id: ++buildN, net, chain: chain.slice(), keys, mids, t: 0, pts: chain.flatMap(id => { const e = net.edges.get(id); return e ? e.pts : []; }), cones: null, ver: -1 };
  laneCones(j);
  if (!j.cones.length) { net.openLanes(keys); return null; }   // (too short to cone off)
  builds.push(j); return j;
}
// keep each road being built closed to traffic (an undo, a load or a road split across it may have lost the mark); drop
// jobs whose road has gone
function buildTag() {
  for (const j of [...builds]) {
    if (j.net !== net) { builds.splice(builds.indexOf(j), 1); continue; }
    if (j.kind !== 'road') continue;
    for (const e of net.edges.values()) if (e.bld === j.id) j.ids.add(e.id);
    for (const id of j.ids) if (!net.edges.has(id)) j.ids.delete(id);
    if (!j.ids.size) { builds.splice(builds.indexOf(j), 1); continue; }
    const lost = [...j.ids].filter(id => net.edges.get(id).bld !== j.id); if (lost.length) net.works(lost, j.id);
  }
}
// done: open it, show all of it, put up its street lights, the sparkle (quiet: cancelled, no sparkle)
function finishBuild(j, quiet = false) {
  const i = builds.indexOf(j); if (i < 0) return; builds.splice(i, 1);
  if (j.net !== net) return;
  if (j.kind === 'lanes') { net.openLanes(j.keys); if (!quiet) { burstAlong(j.pts); sound.magic(); } return; }
  net.works([...j.ids], 0);
  const site = roadsG && roadsG.userData.sites && roadsG.userData.sites.get('j' + j.id);
  if (site) {
    for (const l of site.layers) { l.obj.visible = l.kind !== 'dirt'; if (l.obj.isInstancedMesh) l.obj.count = l.keys.length; else l.obj.geometry.setDrawRange(0, Infinity); }
    roadsG.userData.lamps.push(...site.lamps); roadsG.userData.reflectors.push(...site.reflectors); roadsG.userData.joints.push(...site.joints);
    roadsG.userData.sites.delete('j' + j.id); buildLamps(); buildReflectors();
  }
  buildWork();
  if (!quiet) { burstAlong(j.pts); sound.magic(); }
}
function finishBuilds() { for (const j of [...builds]) finishBuild(j); }
// the edges each road being built owns, for buildRoads (edge id -> its job's key and the sort along it)
function siteMap() {
  const m = new Map();
  for (const j of builds) if (j.kind === 'road' && j.net === net) { const s = { key: 'j' + j.id, at: j.at }; for (const id of j.ids) m.set(id, s); }
  return m.size ? m : null;
}
// where a road job's crews are: how far into each crew's stretch each part of the work has got (-Infinity: not
// started, Infinity: done). The paint goes on from the far end of each stretch back: the stop line and the crosswalk
// where the road joins the older roads come last
function fronts(j) {
  const t = j.t, sg = j.seg, f = (a, b, pad) => t < a ? -Infinity : t >= b ? Infinity : ph01(t, a, b) * sg + pad;
  const m = t < JOB.m0 ? Infinity : t >= JOB.m1 ? -Infinity : (1 - ph01(t, JOB.m0, JOB.m1)) * sg - .6;
  return { grade: f(0, JOB.g1, 1.2), curb: f(JOB.lag, JOB.g1 + JOB.lag, 1.2), pave: f(JOB.p0, JOB.p1, 1.2), walk: f(JOB.p0 + JOB.lag, JOB.p1 + JOB.lag, 1.2), paint: m };
}
const upper = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m + 1; else hi = m; } return lo; };
const lower = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };
// each piece of a road being built shown as far as its machine has got (the graded dirt between the grader and the
// sidewalks going down)
function revealBuild(j) {
  const site = roadsG && roadsG.userData.sites && roadsG.userData.sites.get('j' + j.id); if (!site) return;
  const F = fronts(j);
  if (j.t < JOB.p1) j.paint = site.layers.some(l => l.kind === 'paint');   // (a plain street with no junction: nothing to paint)
  for (const l of site.layers) {
    const k = l.keys, n = k.length;
    const [a, b] = l.kind === 'dirt' ? [upper(k, F.walk), upper(k, F.grade)] : l.kind === 'paint' ? [lower(k, F.paint), n] : [0, upper(k, F[l.kind] ?? Infinity)];
    if (l.obj.isInstancedMesh) l.obj.count = b; else l.obj.geometry.setDrawRange(a * 3, Math.max(0, b - a) * 3);
    l.obj.visible = b > a;
  }
}
const jobEnd = j => j.kind !== 'road' ? LJOB.gone : j.paint === false ? JOB.p1 + JOB.lag + .15 : JOB.end;
// the job's line at s: point, heading, height (over/underpass ramps) and road half width
function jobAt(j, s) {
  s = Math.max(0, Math.min(j.L, s)); const q = along(j.pts, j.cum, s);
  let h = 0, hw = 3.5, pitch = 0;
  for (const p of j.parts) if (s >= p.s0 - .01 && s <= p.s1 + .01) {
    hw = p.hw; if (p.lv) { const e = net.edges.get(p.id); if (e) { const ls = p.rev ? p.s1 - s : s - p.s0, hh = x => edgeH(e, Math.max(0, Math.min(e.len, x))); h = hh(ls); pitch = Math.atan2(hh(ls + 1.5) - hh(ls - 1.5), 3) * (p.rev ? -1 : 1); } }
    break;
  }
  return { x: q[0], z: q[1], dx: q[2], dz: q[3], yaw: Math.atan2(-q[3], q[2]), h, hw, pitch };
}
const jd = new THREE.Object3D(); jd.rotation.order = 'YZX';
function jobPut(kind, x, y, z, yaw, pitch = 0, sc = 1, sz = 1) {
  const m = jobMesh[kind]; if (m.count >= m.instanceMatrix.count) return -1;
  jd.position.set(x, y, z); jd.rotation.set(0, yaw, pitch); jd.scale.set(sc, sc, sc * sz); jd.updateMatrix(); m.setMatrixAt(m.count, jd.matrix); return m.count++;
}
// a machine's size as it drives on at the start of its part of the job and off at the end (a quick pop, no sliding in)
const popK = (t, a, b) => { const u = Math.min(ph01(t, a - .01, a + JOB.pop), 1 - ph01(t, b, b + JOB.pop)); return u <= 0 ? 0 : u >= 1 ? 1 : 1 - (1 - u) * (1 - u) * (1 - 2.2 * u); };
let beepT = 0;
// every frame: the clock of each job, the pieces shown so far, the machines, the cones, the dust
function buildFrame(rdt, now) {
  if (builds.length && S.speed >= 4) finishBuilds();
  for (const k in jobMesh) jobMesh[k].count = 0;
  const adv = PH.on || titleUp || buildHold ? 0 : rdt * Math.max(1, S.speed || 1);
  if (builds.length) buildTag();
  for (const j of [...builds]) { j.t += adv; if (j.t >= jobEnd(j)) finishBuild(j); }
  const blink = (id, k) => (Math.floor(now * 2.6 + id * .37 + k * .5) % 2) ? .25 : 2.4;
  const beacon = (x, y, z, id) => { const i = jobPut('beacon', x, y, z, 0); if (i >= 0) jobMesh.beacon.setColorAt(i, col.setRGB(blink(id, 0), blink(id, 0) * .55, 0)); };
  const gone = [];
  for (const j of builds) {
    if (j.kind === 'road') {
      revealBuild(j);
      const t = j.t, sg = j.seg, near = Math.hypot(j.pts[0][0] - cam.x, j.pts[0][1] - cam.z) < 900 + j.L;
      if (!near) continue;
      for (let k = 0; k < j.N; k++) {
        const s0 = k * sg;
        // the grader, blade down, dust blowing off it
        const kg = popK(t, 0, JOB.g1);
        if (kg > 0) { const a = jobAt(j, s0 + ph01(t, 0, JOB.g1) * sg), y = a.h, off = Math.min(1.6, a.hw * .3) * (k % 2 ? 1 : -1);
          const x = a.x - a.dz * off, z = a.z + a.dx * off; jobPut('grader', x, y, z, a.yaw, a.pitch, kg);
          const c = Math.cos(a.yaw), sn = Math.sin(a.yaw); beacon(x + c * -1.6 * kg, y + 3.18 * kg, z - sn * -1.6 * kg, j.id * 7 + k);
          if (adv > 0 && t < JOB.g1 && cam.dist < 700) { j.dustA += adv * 26; while (j.dustA >= 1) { j.dustA--; const sd = lrand() < .5 ? -1 : 1, w = 1.8 + lrand() * 1.4;
            dust.emit(x - a.dz * w * sd, y + .4, z + a.dx * w * sd, -a.dx * 2 * lrand() - a.dz * sd * (.6 + lrand()), .5 + lrand() * .8, -a.dz * 2 * lrand() + a.dx * sd * (.6 + lrand()), 1.2 + lrand() * .9, 1.2, 4 + lrand() * 2.5, .34); } } }
        // the pavers side by side across the road (each a share of its width), a roller behind each on the fresh asphalt
        const kp = popK(t, JOB.p0, JOB.p1);
        if (kp > 0) { const fp = s0 + ph01(t, JOB.p0, JOB.p1) * sg, a = jobAt(j, fp), n = Math.max(1, Math.ceil(a.hw * 2 / 7.6)), w = a.hw * 2 / n;
          for (let i = 0; i < n; i++) { const o = -a.hw + w * (i + .5), x = a.x - a.dz * o, z = a.z + a.dx * o;
            jobPut('paver', x, a.h, z, a.yaw, a.pitch, kp); jobPut('screed', x, a.h, z, a.yaw, a.pitch, kp, w / Math.max(.01, kp)); beacon(x + Math.cos(a.yaw) * 1.9 * kp, a.h + 3.08 * kp, z - Math.sin(a.yaw) * 1.9 * kp, j.id * 7 + k + i);
            const r = jobAt(j, Math.max(s0, fp - 5.5 - (i % 2) * 2.5)), rx = r.x - r.dz * o, rz = r.z + r.dx * o; jobPut('roller', rx, r.h, rz, r.yaw, r.pitch, kp); beacon(rx, r.h + 3.08 * kp, rz, j.id * 7 + k + i + 3); } }
        // the striping truck, its guns on the lines it paints, driving back toward the start of its stretch
        const km = j.paint === false ? 0 : popK(t, JOB.m0, JOB.m1);
        if (km > 0) { const a = jobAt(j, s0 + (1 - ph01(t, JOB.m0, JOB.m1)) * sg), o = Math.min(1.2, a.hw * .3), x = a.x - a.dz * o, z = a.z + a.dx * o, yaw = a.yaw + Math.PI;
          jobPut('striper', x, a.h, z, yaw, -a.pitch, km); const c = Math.cos(yaw), sn = Math.sin(yaw);
          const bi = jobPut('board', x - c * 2.22 * km, a.h + 2.3 * km, z + sn * 2.22 * km, yaw, -a.pitch, km); if (bi >= 0) jobMesh.board.setColorAt(bi, col.setScalar(blink(j.id, 1) > 1 ? 1.6 : .35));
          beacon(x + c * 2.6 * km, a.h + 2.42 * km, z - sn * 2.6 * km, j.id * 7 + k + 5); }
      }
      continue;
    }
    // widening: cones out one after another, the arrow board flashing, then the cones picked up in the same order
    if (!j.cones || (j.ver !== net.ver && !j.open)) laneCones(j);   // (once open, the cones being picked up stay where they were)
    if (!j.cones.length) { gone.push(j); continue; }   // (undone: no new lanes left to cone off)
    if (j.t >= LJOB.open && !j.open) { j.open = true; net.openLanes(j.keys); }
    for (const c of j.cones) {   // (c[3]: how far down its own row, 0..1: every row goes out at once, front to back)
      const a = ph01(j.t, c[3] * LJOB.put, c[3] * LJOB.put + .12), t1 = LJOB.open + c[3] * (LJOB.gone - LJOB.open - .15), b = 1 - ph01(j.t, t1, t1 + .12);
      const k = Math.min(a, b); if (k > 0) jobPut('cone', c[0], .03, c[1], c[2], 0, k < 1 ? k * (1.25 - .25 * k) : 1);
    }
    for (const bd of j.boards) { const k = popK(j.t, 0, LJOB.open); if (k <= 0) continue; jobPut('trailer', bd[0], .03, bd[1], bd[2], 0, k);
      const c = Math.cos(bd[2]), sn = Math.sin(bd[2]), bi = jobPut('board', bd[0] - c * .42 * k, 2.6 * k, bd[1] + sn * .42 * k, bd[2], 0, k); if (bi >= 0) jobMesh.board.setColorAt(bi, col.setScalar(blink(j.id, 0) > 1 ? 1.6 : .35)); }
  }
  for (const j of gone) finishBuild(j, true);
  for (const k in jobMesh) { const m = jobMesh[k]; sendInst(m.instanceMatrix, m.count, 16); if (m.instanceColor) sendInst(m.instanceColor, m.count, 3); }
  dust.tick(adv);
  // the crews heard close up: a diesel rumble and now and then a reversing beeper
  beepT -= adv;
  if (beepT < 0) { beepT = 2.5 + lrand() * 3; const w = buildSound(); if (w) sound.beep(w.x, w.z); }
}
// where the nearest crew is working (for the rumble and the beeper)
function buildSound() {
  let best = null, bd = 1e9;
  for (const j of builds) { if (j.net !== net) continue; const p = j.kind === 'road' ? jobAt(j, j.seg * .5) : (j.cones && j.cones[0] ? { x: j.cones[0][0], z: j.cones[0][1] } : null); if (!p) continue;
    const d = Math.hypot(p.x - cam.x, p.z - cam.z); if (d < bd) { bd = d; best = p; } }
  return best;
}
// the cones and arrow boards of a widening job, from the lanes it closed: a taper across the closed lane before the
// closed stretch, cones down the line between it and the open lane beside it, a short taper back at the end
function laneCones(j) {
  j.ver = net.ver; j.cones = []; j.boards = [];
  if (net.built !== net.ver) net.rebuild();
  const row = list => list.forEach((c, i) => j.cones.push([c[0], c[1], c[2], i / list.length]));
  for (const k of j.keys) {
    const l = net.lanes.get(k); if (!l || !l.cl) continue;
    const [a, b] = l.cl, P = (s, o) => { const q = along(l.pts, l.cum, s); return [q[0] - q[3] * o, q[1] + q[2] * o, Math.atan2(-q[3], q[2])]; };
    const T = 12, list = [];
    for (let s = a - T; s < a; s += 2.4) list.push(P(s, -1.55 + 3.1 * (s - a + T) / T));
    for (let s = a; s < b - 5; s += 6) list.push(P(s, 1.55));
    for (let s = b - 5; s <= b + .01; s += 2.5) list.push(P(s, 1.55 - 3.1 * (s - b + 5) / 5));   // (back across the lane at the end, still inside the closed stretch)
    row(list);
    if (b - a > 10) j.boards.push(P(Math.min(b - 4, a + 5), 0));
  }
  for (const id of j.mids || []) {
    const e = net.edges.get(id); if (!e || !e.tl) continue;
    const A = net.nodes.get(e.a), B = net.nodes.get(e.b), pk = e.pk || [0, 0];
    const s0 = (A && A.edges.size > 1 ? A.trim || 0 : 0) + pk[0] + 4, s1 = e.len - (B && B.edges.size > 1 ? B.trim || 0 : 0) - pk[1] - 4, list = [];
    for (let s = s0; s <= s1; s += 6) { const q = along(e.pts, e.cum, s); list.push([q[0], q[1], Math.atan2(-q[3], q[2])]); }
    row(list);
  }
}
// ---- the town's events (events.js) as they look: road work (barricades across the closed road, the crew at a trench,
// their truck, DETOUR signs on the roads leading to it), a broken light (flashing red: drawSignals; a bucket truck), cattle
// loose on the highway (the spilled trailer, a deputy with lights on, cattle wandering about, two hands on foot), a parade
// (barricades at each end, people along the curb, the parade itself moving down the street), football (four light towers
// at the school) and a grand opening (balloons and a banner at the door). Static pieces in evG, rebuilt when an event
// starts or ends; the moving parts every frame (evFrame) ----
let evG = null, evKey = '';
const evCars = [], evPeds = [];
const EVG = (() => {
  const P = (g, rgb) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length / 3; i++) c.set(rgb, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  const O = [1, .32, .02], W = [.95, .95, .92], G = [.42, .43, .44];
  // a barricade: two legs, three boards striped orange and white (2.4 m wide, along x)
  const bar = [P(new THREE.BoxGeometry(.08, 1.5, .5).translate(-1, .75, 0), G), P(new THREE.BoxGeometry(.08, 1.5, .5).translate(1, .75, 0), G)];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 6; k++) bar.push(P(new THREE.BoxGeometry(.4, .2, .04).translate(-1 + .2 + k * .4, .55 + r * .38, .27), (k + r) % 2 ? W : O));
  const barricade = mergeGeometries(bar);
  // a trench in the road: dark earth, a steel plate leaning by it, a pile of spoil
  const trench = mergeGeometries([P(new THREE.BoxGeometry(5, .05, 1.6).translate(0, .03, 0), [.16, .11, .07]), P(new THREE.BoxGeometry(2.4, .03, 1.8).translate(3.9, .04, 0), [.3, .31, .32]), P(new THREE.SphereGeometry(1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.4, .6, 1).translate(-3.8, 0, 0), [.42, .32, .22])]);
  // a light tower: a lattice mast (a slim box here) with a bank of lamps at the top
  const tower = mergeGeometries([P(new THREE.CylinderGeometry(.18, .32, 24, 6).translate(0, 12, 0), [.55, .56, .58]), P(new THREE.BoxGeometry(.3, 1.8, 3.2).translate(0, 24.6, 0), [.25, .26, .28])]);
  const lampBank = new THREE.BoxGeometry(.06, 1.5, 2.9).translate(-.18, 24.6, 0);
  const balloon = new THREE.SphereGeometry(.42, 10, 8).scale(1, 1.18, 1), string = new THREE.CylinderGeometry(.01, .01, 1, 3).translate(0, .5, 0);
  return { barricade, trench, tower, lampBank, balloon, string };
})();
const evMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6 });
const signTex = (lines, bg, fg, w = 256, h = 128, arrow = 0) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = bg; x.fillRect(0, 0, w, h); x.strokeStyle = fg; x.lineWidth = 8; x.strokeRect(8, 8, w - 16, h - 16);
  x.fillStyle = fg; x.textAlign = 'center'; x.font = `800 ${Math.round(h / (lines.length + 1.4))}px Overpass, sans-serif`; lines.forEach((l, i) => x.fillText(l, w / 2, h * (i + 1) / (lines.length + .6) + 6 - (arrow ? h * .12 : 0)));
  if (arrow) { const y = h * .78; x.lineWidth = 10; x.beginPath(); x.moveTo(w * .28, y); x.lineTo(w * .72, y); x.stroke(); x.beginPath(); x.moveTo(w * .72 + 4, y); x.lineTo(w * .62, y - 16); x.lineTo(w * .62, y + 16); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshStandardMaterial({ map: t, roughness: .5, side: THREE.DoubleSide }); };
const closedMat = signTex(['ROAD', 'CLOSED'], '#f6f6f1', '#111'), detourMat = signTex(['DETOUR'], '#ff7f12', '#111', 256, 128, 1), openMat = signTex(['GRAND OPENING'], '#c9221b', '#f6f6f1', 512, 96);
const towerLampMat = new THREE.MeshBasicMaterial({ color: 0xfff6dc, toneMapped: false });
const BALLOON = [[.85, .1, .1], [.95, .78, .1], [.1, .35, .8], [.95, .95, .95], [.1, .6, .3]];
// cattle loose on the road: the pasture models
const COW = cattleKit(), cowBody = new THREE.InstancedMesh(COW.body.clone(), COW.mat, 14), cowHead = new THREE.InstancedMesh(COW.head.clone(), COW.mat, 14);
for (const m of [cowBody, cowHead]) { m.count = 0; m.frustumCulled = false; m.castShadow = Q.shadows > 0; scene.add(m); }
{ const CO = [[.07, .065, .06], [.45, .2, .1], [.6, .42, .25], [.07, .065, .06], [.82, .78, .7]]; for (let i = 0; i < 14; i++) { const c = CO[i % CO.length]; cowBody.setColorAt(i, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)); cowHead.setColorAt(i, c[0] > .25 && c[0] < .7 ? col.setRGB(.9, .88, .82) : col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)); } }
// a building's frame: u = out of its front (towards its street), v = across; hu, hv = half its size each way
function bFrame(b) {
  const dx = (b.fx ?? b.x) - b.x, dz = (b.fz ?? b.z + 1) - b.z, dl = Math.hypot(dx, dz) || 1, ux = dx / dl, uz = dz / dl, r = b.rot || 0, ax = [Math.cos(r), Math.sin(r)], az = [-Math.sin(r), Math.cos(r)];
  const ext = (x, z) => (Math.abs(x * ax[0] + z * ax[1]) * b.w + Math.abs(x * az[0] + z * az[1]) * b.d) / 2;
  return { ux, uz, vx: -uz, vz: ux, hu: ext(ux, uz), hv: ext(-uz, ux) };
}
const evOn = () => events ? events.list.filter(ev => ev.state === 'on' || (ev.state === 'soon' && ev.k === 'game')) : [];
// a point beside road e at arc s, o metres to the right of its a->b direction: [x, z, heading yaw]
const roadPt = (e, s, o) => { const q = along(e.pts, e.cum, Math.max(0, Math.min(e.len, s))); return [q[0] - q[3] * o, q[1] + q[2] * o, Math.atan2(-q[3], q[2])]; };
function buildEvents() {
  if (evG) { scene.remove(evG); evG.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); evG = null; }
  const L = { bar: [], closed: [], detour: [], trench: [], cone: [], barrel: [], tower: [], lamps: [], balloon: [], string: [], banner: [] };
  for (const ev of evOn()) {
    if (ev.k === 'work' || ev.k === 'parade') {
      for (const id of ev.eids || []) {
        const e = net.edges.get(id); if (!e) continue; const hw = halfW(e), A = net.nodes.get(e.a), B = net.nodes.get(e.b);
        const ta = (A && A.edges.size > 1 ? net.trimOf(A) : 0) + 2.5, tb = e.len - (B && B.edges.size > 1 ? net.trimOf(B) : 0) - 2.5;
        for (const [s, end] of [[ta, A], [tb, B]]) {   // barricades across both ends (a gap at the kerb: residents only)
          if (ev.k === 'parade' && ev.eids.some(o => o !== id && end && end.edges.has(o))) continue;   // (the parade carries on through this junction)
          const n = Math.max(1, Math.floor((hw * 2 - 2.8) / 2.5)), lft = s === ta ? -1 : 1;   // (from the left as you drive in)
          for (let k = 0; k < n; k++) { const p = roadPt(e, s, lft * (hw - 1.4 - k * 2.5)); L.bar.push([p[0], p[1], p[2] + Math.PI / 2]); }
          const c = roadPt(e, s + lft * .3, lft * (hw - 1.4)); L.closed.push([c[0], c[1], c[2] + Math.PI / 2 + (s === ta ? Math.PI : 0)]);
          // DETOUR on each road leading in to this end
          if (end) for (const oid of end.edges) { if (oid === id || (ev.eids || []).includes(oid)) continue; const f = net.edges.get(oid); if (!f || f.lv || f.len < 30) continue;
            const atA = f.a === end.id, sf = atA ? Math.min(f.len - 5, net.trimOf(end) + 14) : Math.max(5, f.len - net.trimOf(end) - 14), q = roadPt(f, sf, (halfW(f) + 1.3) * (atA ? -1 : 1)); L.detour.push([q[0], q[1], q[2] + (atA ? 0 : Math.PI) + Math.PI / 2]); }
        }
        if (ev.k === 'work') {   // the trench mid-way, cones round it
          const m = e.len / 2, p = roadPt(e, m, 0); L.trench.push([p[0], p[1], p[2]]);
          for (let k = -4; k <= 4; k++) for (const sd of [-1, 1]) { const c = roadPt(e, m + k * 1.2, sd * 1.6); L.cone.push([c[0], c[1], 0]); }
          for (const sd of [-1, 1]) { const c = roadPt(e, m + sd * 6.5, 0); L.barrel.push([c[0], c[1], 0]); }
        }
      }
    }
    if (ev.k === 'cattle') {
      const e = net.edges.get(ev.eid); if (e) { for (const k of [-34, -30, -26, 26, 30, 34]) for (const sd of [-1, 1]) { const c = roadPt(e, ev.s + k * sd, sd * (halfW(e) - .5 - Math.abs(Math.abs(k) - 34) * .3)); L.cone.push([c[0], c[1], 0]); } }
    }
    if (ev.k === 'game') {   // light towers at the four corners of the school grounds (lit from dusk)
      const b = life.bmap.get(ev.bid), f = b && bFrame(b); if (f) for (const [a, c] of [[-f.hu - 7, f.hv + 2], [-f.hu - 7, -f.hv - 2], [0, f.hv + 6], [0, -f.hv - 6]]) { const x = b.x + f.ux * a + f.vx * c, z = b.z + f.uz * a + f.vz * c; L.tower.push([x, z, Math.atan2(-(b.z - z), b.x - x)]); }   // (behind it and at its sides: the street is in front)
    }
    if (ev.k === 'opening') {   // balloons either side of the door, a banner across the front
      const b = life.bmap.get(ev.bid), f = b && bFrame(b); if (f) { const ux = f.ux, uz = f.uz, side = [f.vx, f.vz], r = 0;
        const front = [b.x + ux * (f.hu + .6), b.z + uz * (f.hu + .6)];
        for (const sd of [-1, 1]) for (let k = 0; k < 7; k++) { const a = k * 2.4, x = front[0] + side[0] * sd * 4 + Math.cos(a) * .5, z = front[1] + side[1] * sd * 4 + Math.sin(a) * .5, y = 2.6 + (k % 3) * .55; L.balloon.push([x, z, y, (k + (sd > 0 ? 2 : 0)) % BALLOON.length]); L.string.push([x, z, y]); }
        L.banner.push([front[0] + ux * .05, front[1] + uz * .05, Math.atan2(ux, uz), Math.min(9, b.w * .6)]); void r; }
    }
  }
  if (!Object.values(L).some(a => a.length)) return;
  evG = new THREE.Group();
  const inst = (geo, mat, list, y = .02, sc = null) => { if (!list.length) return null; const m = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((q, i) => { dummy.position.set(q[0], y, q[1]); dummy.rotation.set(0, q[2], 0); if (sc) dummy.scale.set(...sc(q)); else dummy.scale.set(1, 1, 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); dummy.scale.set(1, 1, 1); m.castShadow = Q.shadows > 1; evG.add(m); return m; };
  inst(EVG.barricade, evMat, L.bar, .16);
  inst(new THREE.PlaneGeometry(1.4, .7).translate(0, 1.55, .29), closedMat, L.closed, .16);
  inst(new THREE.PlaneGeometry(1.2, .6).translate(0, 1.5, .04), detourMat, L.detour, .16); inst(WORKG.stand, workMat, L.detour, .16);
  inst(EVG.trench, evMat, L.trench, .01); inst(WORKG.cone, workMat, L.cone, .03); inst(WORKG.barrel, workMat, L.barrel, .03);
  const tw = inst(EVG.tower, evMat, L.tower, 0); if (tw) { const lm = inst(EVG.lampBank, towerLampMat, L.tower, 0); lm.castShadow = false; evG.userData.lamps = lm; }
  if (L.balloon.length) { const m = new THREE.InstancedMesh(EVG.balloon, new THREE.MeshStandardMaterial({ roughness: .3, metalness: .1 }), L.balloon.length); L.balloon.forEach((q, i) => { dummy.position.set(q[0], q[2], q[1]); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); const c = BALLOON[q[3]]; m.setColorAt(i, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)); }); evG.add(m); evG.userData.balloons = { m, L: L.balloon }; }
  if (L.string.length) { const m = new THREE.InstancedMesh(EVG.string, new THREE.MeshBasicMaterial({ color: 0xdddddd }), L.string.length); L.string.forEach((q, i) => { dummy.position.set(q[0], .8, q[1]); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, q[2] - 1.2, 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); dummy.scale.set(1, 1, 1); evG.add(m); }
  for (const q of L.banner) { const m = new THREE.Mesh(new THREE.PlaneGeometry(q[3], q[3] * 96 / 512), openMat); m.position.set(q[0], 4.2, q[1]); m.rotation.y = q[2]; evG.add(m); }
  scene.add(evG);
}
// every frame: the parade moving, the cattle wandering, the crews and their trucks (cars and people for drawCars and updatePeds)
const cows = new Map();   // event id -> the cattle
function evFrame(dt, t) {
  evCars.length = 0; evPeds.length = 0; let nc = 0;
  const key = evOn().map(ev => ev.id + ev.state).join() + ':' + net.ver; if (key !== evKey) { evKey = key; buildEvents(); }
  if (evG && evG.userData.lamps) evG.userData.lamps.visible = U.uNight.value > .15 || WX.rain > .3;
  if (evG && evG.userData.balloons) { const { m, L } = evG.userData.balloons; L.forEach((q, i) => { dummy.position.set(q[0] + Math.sin(t * .9 + i) * .08, q[2] + Math.sin(t * 1.3 + i * 2) * .06, q[1]); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); m.instanceMatrix.needsUpdate = true; }
  const person = (x, z, yaw, k, cl, ph = 0) => evPeds.push({ _q: [x, z, Math.cos(yaw), -Math.sin(yaw)], _y: 0, pid: -(800000 + k), ph, dodge: 0, cl });
  const HIVIS = [1, .45, .05];
  for (const ev of evOn()) {
    if (ev.state !== 'on') continue;
    if (ev.k === 'work') {
      const e = net.edges.get(ev.eids && ev.eids[0]); if (!e) continue; const m = e.len / 2, hw = halfW(e);
      const tr = roadPt(e, m + 10, hw - 1.6); evCars.push(['truck', 900001 + ev.id, .02, tr[0], tr[1], tr[2], 0]);
      for (let k = 0; k < 3; k++) { const p = roadPt(e, m - 1.5 + k * 1.6, (k - 1) * 1.1 + (k === 1 ? 0 : 1.2)), dig = k === 1 && Math.sin(t * 2) > 0; person(p[0], p[1], p[2] + (k ? 1.6 : -1.6), ev.id * 10 + k, HIVIS, dig ? Math.PI / 2 : 0); }
    }
    if (ev.k === 'signal') {
      const n = net.nodes.get(ev.nid); if (!n) continue; const e = net.edges.get([...n.edges][0]); if (!e) continue;
      const atA = e.a === n.id, s = atA ? net.trimOf(n) + 8 : e.len - net.trimOf(n) - 8, p = roadPt(e, s, (halfW(e) + 1.2) * (atA ? 1 : -1)); evCars.push(['truck', 900101 + ev.id, .02, p[0], p[1], p[2] + (atA ? 0 : Math.PI), 0]);
      const w = roadPt(e, s + (atA ? -3 : 3), (halfW(e) + 2.8) * (atA ? 1 : -1)); person(w[0], w[1], Math.atan2(-(n.z - w[1]), n.x - w[0]), ev.id * 10, HIVIS);
    }
    if (ev.k === 'cattle') {
      const e = net.edges.get(ev.eid); if (!e) continue; const hw = halfW(e);
      const tr = roadPt(e, ev.s + 6, hw + 2.2); evCars.push(['truck', 900201 + ev.id, .5, tr[0], tr[1], tr[2] + .12, 0]);
      const pc = roadPt(e, ev.s - 24, hw + 1.6); evCars.push(['police', 900301 + ev.id, 0, pc[0], pc[1], pc[2], 8]);
      let H = cows.get(ev.id); if (!H) cows.set(ev.id, H = Array.from({ length: 9 }, (_, i) => ({ s: ev.s + (hsh(ev.id, i) - .5) * 40, o: (hsh(ev.id, i + 20) - .4) * hw * 2.2, yaw: hsh(ev.id, i + 40) * 6.28, ts: 0, to: 0, t: 0, mode: 0, pitch: 1 })));
      H.forEach((b, i) => {   // wandering about, grazing the verge, ambling across
        b.t -= dt;
        if (b.mode === 1) { const tp = roadPt(e, b.ts, b.to), cp = roadPt(e, b.s, b.o), dx = tp[0] - cp[0], dz = tp[1] - cp[1], d = Math.hypot(dx, dz);
          if (d < .3) { b.mode = 0; b.t = 3 + hsh(i, Math.floor(t)) * 8; } else { const want = Math.atan2(-dz, dx); let dy = want - b.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); b.yaw += Math.max(-dt, Math.min(dt, dy)); const v = Math.min(d, .7 * dt), f = v / d; b.s += (b.ts - b.s) * f; b.o += (b.to - b.o) * f; } }
        else if (b.t < 0) { b.ts = ev.s + (Math.random() - .5) * 44; b.to = (Math.random() - .35) * hw * 2.4; b.mode = 1; }
        b.pitch += ((b.mode === 0 ? 1 : .15) - b.pitch) * Math.min(1, dt * 1.5);
        const p = roadPt(e, b.s, b.o); if (nc >= 14 || !inView(p[0], 1, p[1], 3)) return;
        dummy.position.set(p[0], 0, p[1]); dummy.rotation.set(0, b.yaw, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); cowBody.setMatrixAt(nc, dummy.matrix);
        evM1.makeTranslation(COW.neck[0], COW.neck[1], 0); evM2.makeRotationZ(-b.pitch * .9); evM3.copy(dummy.matrix).multiply(evM1).multiply(evM2); cowHead.setMatrixAt(nc, evM3); nc++;
      });
      for (let k = 0; k < 2; k++) { const s = ev.s + (k ? 14 : -12) + Math.sin(t * .3 + k) * 6, p = roadPt(e, s, (k ? -1 : 1) * (hw - 1)); person(p[0], p[1], p[2] + (Math.cos(t * .3 + k) > 0 ? 0 : Math.PI), ev.id * 10 + k, k ? [.55, .4, .25] : [.25, .3, .45], t * 5); }
    }
    if (ev.k === 'parade' && ev.route) parade(ev, t, person);
  }
  for (const id of cows.keys()) if (!evOn().some(ev => ev.id === id)) cows.delete(id);
  cowBody.count = cowHead.count = nc; cowBody.instanceMatrix.needsUpdate = cowHead.instanceMatrix.needsUpdate = true;
}
const evM1 = new THREE.Matrix4(), evM2 = new THREE.Matrix4(), evM3 = new THREE.Matrix4();
// the parade: a police car leading, the band, floats, old cars, the fire truck at the back, over and over down the street;
// people watching from the curb both sides
const PARADE = [['police', 0, 8], ['band'], ['truck', .1], ['car', .35], ['band'], ['truck', .62], ['car', .8], ['truck', .45], ['band'], ['fire', 0, 8]];
const BAND = [[.6, .1, .12], [.95, .95, .95]];
function parade(ev, t, person) {
  const P = ev.route, cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const L = cum[cum.length - 1], at = s => along(P, cum, Math.max(0, Math.min(L, s))), gap = 13, loop = PARADE.length * gap + 30;
  const hw = Math.max(3.5, ...(ev.eids || []).map(id => net.edges.get(id)).filter(Boolean).map(e => halfW(e))) + 1.1;   // (where the curb crowd stands: on the sidewalk)
  const head = (Math.max(0, S.time - ev.at) * Math.max(1.8, Math.min(4, L / 50))) % (L + loop);   // (a walking pace, a little brisker on a long street so it's seen all the way down while it lasts)
  PARADE.forEach((u, i) => {
    for (let r = 0; r < 4; r++) {
      const s = head - i * gap - r * loop; if (s < 0 || s > L) continue; const q = at(s), yaw = Math.atan2(-q[3], q[2]);
      if (u[0] === 'band') { for (let a = 0; a < 3; a++) for (let b = 0; b < 4; b++) { const qq = at(s - a * 1.4), o = (b - 1.5) * 1.3; person(qq[0] - qq[3] * o, qq[1] + qq[2] * o, yaw, ev.id * 1000 + i * 20 + a * 4 + b, BAND[(a + b) % 2], t * 6 + a); } }
      else evCars.push([u[0], 900400 + ev.id * 40 + i, u[1], q[0], q[1], yaw, u[2] || 0]);
    }
  });
  // the crowd: along both curbs, a few metres apart, turned to the street
  for (let s = 8, k = 0; s < L - 8; s += 3.2, k++) {
    const q = at(s); if (!inView(q[0], 1, q[1], 30)) continue;
    for (const sd of [-1, 1]) { if (hsh(ev.id + k, sd + 3) < .35) continue; const o = (hw + hsh(k, sd + 7) * 1.4) * sd; person(q[0] - q[3] * o, q[1] + q[2] * o, Math.atan2(-q[3], q[2]) + (sd > 0 ? Math.PI / 2 : -Math.PI / 2), ev.id * 1000 + 500 + k * 2 + (sd > 0 ? 1 : 0), null, Math.sin(t * 2 + k) > .9 ? .3 : 0); }
  }
}
const reflGeo = new THREE.BoxGeometry(.11, .025, .11), reflMatW = new THREE.MeshBasicMaterial({ color: 0xcfd3d6, toneMapped: false }), reflMatY = new THREE.MeshBasicMaterial({ color: 0xd8b23a, toneMapped: false });
const ruralE = e => city && !city.inCity(e.cx, e.cz) && !city.inCity(e.pts[0][0], e.pts[0][1]) && !city.inCity(e.pts[e.pts.length - 1][0], e.pts[e.pts.length - 1][1]);   // a country road
// buildings and lots, for the roads' drawing (a roundabout's flared corners keep their sidewalks clear of them): a 24 m grid
function keepOut() {
  if (!city) return null;
  const G = new Map(), put = (x, z, hw, hd, rot) => { const r = Math.hypot(hw, hd), q = [x, z, hw, hd, Math.cos(rot), Math.sin(rot)];
    for (let i = Math.floor((x - r) / 24); i <= Math.floor((x + r) / 24); i++) for (let j = Math.floor((z - r) / 24); j <= Math.floor((z + r) / 24); j++) { const k = i * 100003 + j; let c = G.get(k); if (!c) G.set(k, c = []); c.push(q); } };
  for (const b of city.buildings) put(b.x, b.z, b.w / 2 + .6, b.d / 2 + .6, b.rot || 0);
  for (const l of city.lots) put(l.x, l.z, l.w / 2 + .2, l.d / 2 + .2, l.rot || 0);
  return (x, z) => { const c = G.get(Math.floor(x / 24) * 100003 + Math.floor(z / 24)); if (c) for (const q of c) { const dx = x - q[0], dz = z - q[1]; if (Math.abs(dx * q[4] + dz * q[5]) < q[2] && Math.abs(-dx * q[5] + dz * q[4]) < q[3]) return true; } return false; };
}
// what stands round each roundabout drawn with flared corners: when it changes, the corners are worked out again
function ringSig() {
  const R = roadsG && roadsG.userData.rings; if (!city || !R || !R.laid.length) return '';
  let s = ''; for (const id of R.laid) { const c = net.ringCenter(id); if (!c) continue; const r = net.ringR(id) + 30;
    for (const b of city.buildings) if (Math.abs(b.x - c[0]) < r + b.w && Math.abs(b.z - c[1]) < r + b.w) s += b.id + ',';
    for (const l of city.lots) if (Math.abs(l.x - c[0]) < r + l.w && Math.abs(l.z - c[1]) < r + l.w) s += 'l' + Math.round(l.x * 10) + ':' + Math.round(l.z * 10) + ','; s += '|'; }
  return s;
}
function rebuildRoads() {
  if (net.built !== net.ver) net.rebuild();
  updateCorridors();
  disposeGroup(roadsG); roadsG = buildRoads(net, M, { lights: true, coreR: city ? city.coreR : 0, rural: ruralE, day: S ? S.time / DAY : 0, school: net.schoolEdges, sites: siteMap(), keep: keepOut() });
  roadsG.userData.ringSig = ringSig();
  for (const j of builds) if (j.kind === 'road') revealBuild(j);   // (a road being built: only what its crews have done so far)
  buildWork(); buildSchoolZone();
  if (railG) { disposeGroup(railG.group); railG = null; }
  if (railP) { railG = buildRail(net, railP, Q, railSt, undefined, ruralE); scene.add(railG.group); }
  ageDay = Math.floor(S ? S.time / DAY : 0); youngRoads = [...net.edges.values()].some(e => (e.born ?? -99) > ageDay - 13 || (e.wid ?? -99) > ageDay - 13);
  buildReflectors(); scene.add(roadsG);
  // street lights
  buildLamps();
  // traffic lights and stop signs
  rebuildSignals();
  buildOverlay();
  seenNet = net.ver;
}
// raised reflectors on the lane lines: little bumps by day, bright points in the headlights at night
function buildReflectors() {
  for (const m of reflM) { scene.remove(m); m.dispose(); } reflM = [];
  for (const yel of [0, 1]) { const L = roadsG.userData.reflectors.filter(q => q[2] === yel); if (!L.length) continue;
    const m = new THREE.InstancedMesh(reflGeo, yel ? reflMatY : reflMatW, L.length); L.forEach((q, i) => { dummy.position.set(q[0], .05, q[1]); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); scene.add(m); reflM.push(m); }
}
// street lights (none standing in a driveway)
function buildLamps() {
  if (!roadsG) return;
  disposeGroup(lampsG); lampsG = new THREE.Group(); const DR = city ? driveRects(net, city) : [], L = roadsG.userData.lamps.filter(l => !inRects(DR, l[0], l[1], .4));
  if (L.length) {
    const lg = propModel('lamp'), pm = new THREE.InstancedMesh(lg || lampGeo(), lg ? (M.lampMat || (M.lampMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5, metalness: .5 }))) : M.pole, L.length); pm.castShadow = Q.shadows > 1;
    if (lg) pm.userData.lod = { full: lg, lite: M.lampLite || (M.lampLite = (() => { const g = lampGeo(), n = g.attributes.position.count, c = new Float32Array(n * 3).fill(.42); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; })()) };
    glowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(.3, .06, .62), lampGlowMat, L.length);
    poolMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), poolMat, L.length);
    L.forEach((l, i) => {
      dummy.position.set(l[0], 0, l[1]); dummy.rotation.set(0, l[2], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); pm.setMatrixAt(i, dummy.matrix);
      const hx = l[0] + Math.sin(l[2]) * 1.7, hz = l[1] + Math.cos(l[2]) * 1.7;
      dummy.position.set(hx, 7.22, hz); dummy.updateMatrix(); glowMesh.setMatrixAt(i, dummy.matrix);
      dummy.position.set(hx, .2, hz); dummy.scale.set(17, 1, 17); dummy.updateMatrix(); poolMesh.setMatrixAt(i, dummy.matrix);
    });
    lampsG.add(pm, glowMesh, poolMesh); lampsG.userData.heads = L.map(l => [l[0] + Math.sin(l[2]) * 1.7, l[1] + Math.cos(l[2]) * 1.7]);
  }
  scene.add(lampsG);
}
function rebuildSignals() {
  disposeGroup(sigG); const SG = buildSignals(net, M); sigG = SG.group; sigLamps = SG.lamps;
  if (sigLamps.length) {
    lampMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(.13, 8, 6), new THREE.MeshBasicMaterial({ toneMapped: false }), sigLamps.length);
    sigLamps.forEach((q, i) => { dummy.position.set(q.x, q.y, q.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); lampMesh.setMatrixAt(i, dummy.matrix); lampMesh.setColorAt(i, col.setRGB(.1, .1, .1)); });
    sigG.add(lampMesh);
  } else lampMesh = null;
  // walk / don't walk signals at both ends of every crosswalk at a junction with lights, facing across the road
  pedHeads = [];
  for (const n of net.nodes.values()) {
    if (!n.sig || n.ring || !n.ins) continue;
    for (const id of n.edges) {
      const e = net.edges.get(id); if (!e || e.lv || e.ring) continue;
      const t = Math.max(1, net.trimOf(n) - 2.1), q = along(e.pts, e.cum, e.a === n.id ? t : e.len - t), hw = halfW(e) + .55;
      for (const sd of [1, -1]) pedHeads.push({ n, eid: e.id, x: q[0] - q[3] * hw * sd, z: q[1] + q[2] * hw * sd, yaw: Math.atan2(q[3] * sd, -q[2] * sd) });
    }
  }
  if (pedHeads.length) {
    const pole = new THREE.InstancedMesh(PEDG.pole.clone(), M.signal || new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6 }), pedHeads.length), face = new THREE.InstancedMesh(PEDG.face, pedFaceMat, pedHeads.length);
    pedHeads.forEach((h, i) => { dummy.position.set(h.x, .16, h.z); dummy.rotation.set(0, h.yaw, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); pole.setMatrixAt(i, dummy.matrix); face.setMatrixAt(i, dummy.matrix); });
    face.geometry = PEDG.face.clone(); face.geometry.setAttribute('aCell', pedCell = new THREE.InstancedBufferAttribute(new Float32Array(pedHeads.length), 1)); pedCell.setUsage(THREE.DynamicDrawUsage);
    pole.castShadow = Q.shadows > 1; sigG.add(pole, face);
  }
  scene.add(sigG);
}
// the walk signal heads: a pole with a box at the top; the lit face reads from an atlas (walking figure, hand, hand + seconds left)
let pedHeads = [], pedCell = null;
const PEDG = (() => {
  const pole = new THREE.CylinderGeometry(.05, .05, 2.7, 6).translate(0, 1.35, 0), head = new THREE.BoxGeometry(.36, .36, .22).translate(0, 2.55, 0);
  const g = mergeGeometries([pole.toNonIndexed(), head.toNonIndexed()]); for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length / 3; i++) c.set(i < pole.toNonIndexed().attributes.position.count ? [.36, .37, .38] : [.16, .14, .05], i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return { pole: g, face: new THREE.PlaneGeometry(.3, .3).translate(0, 2.55, .115) };
})();
const pedFaceMat = (() => {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256; const x = cv.getContext('2d'); x.fillStyle = '#050505'; x.fillRect(0, 0, 512, 256);
  const hand = (cx, cy, s, c) => { x.fillStyle = c; x.beginPath(); x.roundRect(cx - 9 * s, cy - 2 * s, 18 * s, 18 * s, 5 * s); x.fill(); for (let k = 0; k < 4; k++) { x.beginPath(); x.roundRect(cx - 9 * s + k * 4.6 * s, cy - 15 * s + (k === 0 || k === 3 ? 3 * s : 0), 3.6 * s, 15 * s, 1.8 * s); x.fill(); } x.beginPath(); x.roundRect(cx + 8 * s, cy + 1 * s, 7 * s, 4 * s, 2 * s); x.fill(); };
  const walker = (cx, cy) => { x.strokeStyle = '#f4f2ea'; x.fillStyle = '#f4f2ea'; x.lineWidth = 5; x.lineCap = 'round'; x.beginPath(); x.arc(cx + 2, cy - 18, 5, 0, 7); x.fill(); x.beginPath(); x.moveTo(cx, cy - 11); x.lineTo(cx - 2, cy + 6); x.lineTo(cx - 10, cy + 20); x.moveTo(cx - 2, cy + 6); x.lineTo(cx + 8, cy + 20); x.moveTo(cx - 9, cy); x.lineTo(cx, cy - 8); x.lineTo(cx + 10, cy - 1); x.stroke(); };
  for (let i = 0; i < 32; i++) {
    const cx = (i % 8) * 64 + 32, cy = Math.floor(i / 8) * 64 + 34;
    if (i === 0) walker(cx, cy); else if (i === 1) hand(cx, cy, 1.25, '#ff7a1a'); else if (i === 2) hand(cx, cy, 1.25, '#2a160a');
    else { hand(cx - 15, cy, .8, '#ff7a1a'); x.fillStyle = '#ff7a1a'; x.font = '700 26px Overpass, sans-serif'; x.textAlign = 'center'; x.fillText(String(i - 2), cx + 14, cy + 9); }
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
  m.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCell;').replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv = (vec2(mod(aCell, 8.), 3. - floor(aCell / 8.)) + uv) / vec2(8., 4.);'); };
  return m;
})();
function drawPedHeads(t) {
  if (!pedCell) return;
  pedHeads.forEach((h, i) => {
    const L = h.n.ins && h.n.ins.find(l => l.edge.id === h.eid); let c = 2;
    if (L && h.n.sig && !h.n.flash) { const ph = net.pedPhase(h.n, L.sg); c = ph.st === 'walk' ? 0 : ph.st === 'flash' ? (t % 1 < .55 ? (ph.left > 0 && ph.left < 30 ? 2 + ph.left : 1) : (ph.left > 0 && ph.left < 30 ? 2 + ph.left : 2)) : 1; }
    if (c === 0 && h._c !== 0 && cam.dist < 150 && Math.abs(h.x - cam.x) < 60 && Math.abs(h.z - cam.z) < 60) sound.chirp(h.x, h.z); h._c = c;
    pedCell.setX(i, c);
  });
  pedCell.needsUpdate = true;
}
const poolMat = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,200,130,1)'); gr.addColorStop(1, 'rgba(255,200,130,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return addGlow(new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, toneMapped: false }));
})();
let sceneryG = null, countryG = null;
let countryK = '', treeOKfn = () => true;
function countryKey() {
  const edge = o => { const r = Math.max(o.w, o.d) / 2 + 10; return !city.inCity(o.x - r, o.z - r) || !city.inCity(o.x + r, o.z - r) || !city.inCity(o.x - r, o.z + r) || !city.inCity(o.x + r, o.z + r); };
  const near = city.buildings.filter(edge).map(b => b.id + ':' + Math.round(b.x) + ':' + Math.round(b.z)).join(',') + '/' + city.lots.filter(edge).map(l => Math.round(l.x) + ':' + Math.round(l.z)).join(',');
  let h = 0; for (const e of net.edges.values()) h = (h * 31 + (typeof e.id === 'number' ? e.id : String(e.id).length) * 7 + Math.round(e.len * 10) + (e.lv | 0) * 3 + Math.round(e.pts[0][0])) | 0;   // (the roads, as they are now)
  return [h, net.edges.size, S && S.seed, JSON.stringify(city.unlocked), railP ? railP.length : 0, (city.bulbs || []).map(b => Math.round(b.x) + ':' + Math.round(b.z)).join(','), near].join('|');
}
// where a tree may stand: not in a road or a cul-de-sac's turning circle, not on a driveway or a parking lot, and not so
// close to a building that its crown grows into the walls and roof (trees planted before a house or a road came along)
function treeCheck() {
  const DR = driveRects(net, city);
  for (const b of city.buildings) { const d = driveway(b); if (!d) continue; const t0 = d.hf - .5, t1 = d.kerb + .5, m = d.q((t0 + t1) / 2); DR.push({ x: m[0], z: m[1], hw: 3.3, hd: (t1 - t0) / 2, r: Math.atan2(d.p[1], d.p[0]) }); }
  const G = new Map(), K = (i, j) => i * 100003 + j, put = (o, R) => { for (let i = Math.floor((o.x - R) / 40); i <= Math.floor((o.x + R) / 40); i++) for (let j = Math.floor((o.z - R) / 40); j <= Math.floor((o.z + R) / 40); j++) { let L = G.get(K(i, j)); if (!L) G.set(K(i, j), L = []); L.push(o); } };
  for (const b of city.buildings) if (b.kind !== 'park') put({ k: 'b', x: b.x, z: b.z, hw: b.w / 2, hd: b.d / 2, r: b.rot || 0 }, Math.hypot(b.w, b.d) / 2 + 6);   // (a park's own trees stand in it)
  for (const l of city.lots) put({ k: 'l', x: l.x, z: l.z, hw: l.w / 2, hd: l.d / 2, r: l.rot || 0 }, Math.hypot(l.w, l.d) / 2 + 2);
  for (const r of DR) put({ k: 'd', ...r }, Math.hypot(r.hw, r.hd) + 2);
  const inBox = (o, x, z, pad) => { const c = Math.cos(o.r), s = Math.sin(o.r), dx = x - o.x, dz = z - o.z; return Math.abs(dx * c + dz * s) < o.hw + pad && Math.abs(-dx * s + dz * c) < o.hd + pad; };
  return t => {
    const x = t[0], z = t[1], crown = Math.max(2, 3.2 * (t[2] || 1));
    for (const o of G.get(K(Math.floor(x / 40), Math.floor(z / 40))) || []) if (inBox(o, x, z, o.k === 'b' ? crown : o.k === 'l' ? .8 : 1.2)) return false;
    for (const bl of city.bulbs || []) if (Math.hypot(x - bl.x, z - bl.z) < (bl.R || 12) + 1.5) return false;
    const h = net.nearestEdge(x, z, 30); return !h || h.d > halfW(h.e) + 1;
  };
}
function rebuildCity() {
  if (life) life.sync();
  if (roadsG && roadsG.userData.rings && roadsG.userData.rings.laid.length && ringSig() !== roadsG.userData.ringSig) rebuildRoads();   // (a building or lot came or went by a roundabout)
  if (sceneryG && sceneryG.userData.signMat) { sceneryG.userData.signMat.map.dispose(); sceneryG.userData.signMat.dispose(); }
  if (sceneryG && sceneryG.userData.bladeTex) sceneryG.userData.bladeTex.dispose();
  if (sceneryG && sceneryG.userData.pylonMat) { sceneryG.userData.pylonMat.map.dispose(); sceneryG.userData.pylonMat.dispose(); }
  disposeGroup(sceneryG); sceneryG = buildScenery(net, city, life, Q, M); scene.add(sceneryG);
  // the countryside only changes with the roads, the land bought, or buildings and lots right at the town's edge: new
  // houses inside town don't need it rebuilt (rebuilding it each time was a long freeze every time the town grew)
  const ck = countryKey();
  if (!countryG || ck !== countryK) {
    countryK = ck;
    disposeGroup(countryG); countryG = buildCountry(net, city, Q, { rural: ruralE, tex: { grass: grassTex, dry: dryTex }, groundMat, rail: railP }); scene.add(countryG);
    tileUp(countryG, m => m.userData.still, m => countryG.userData.small && countryG.userData.small.includes(m));
  }
  townMask(city, maskData); maskTex.needsUpdate = true;
  // the morning fog (weather.js) lies thickest along the lake and thinner over the warm middle of town
  { const L = countryG.userData.lake, d = city.buildings.map(b => Math.hypot(b.x, b.z)).sort((a, b) => a - b), R = d.length ? d[Math.floor(d.length * .75)] : 0;
    GF.uGFLake.value.set(L ? L.x : 1e5, L ? L.z : 1e5, L ? L.R : 1, Math.max(220, R)); }
  // new buildings go up in stages: a cleared pad, then the timber frame, then the finished building
  for (const b of city.buildings) if (b.t0 === undefined) b.t0 = firstCity || b.kind === 'park' ? -1e9 : S.time;   // (a park: no building site, it is planted straight away)
  firstCity = false;
  const hide = new Set(city.buildings.filter(b => S.time - b.t0 < STAGE_T)); siteStage = '';
  disposeGroup(cityG); builtMonth = dateOf(S.time).month; cityG = buildCity(city, M, U, Q, parkedGeos, { wild: city.wild().filter(t => (!countryG.userData.inLake || !countryG.userData.inLake(t[0], t[1], 3)) && !(railG && nearRail(t[0], t[1], 7))).concat(countryG.userData.trees || []), more: sceneryG.userData.trees, treeOK: (treeOKfn = treeCheck()), net, hide, month: builtMonth });
  // the town's trees, fences, shrubs, lawns and the like go into map tiles too, so what's off screen (or outside the
  // shadow's reach) isn't drawn; not the garage doors (they move) or anything with its own per-building data
  { tileUp(cityG, m => m !== cityG.userData.doorMesh && (m.userData.parked || m.userData.tileAttrs || !Object.values(m.geometry.attributes).some(a => a.isInstancedBufferAttribute)), () => false);
    const L = cityG.userData.treeLOD; if (L) for (const t of L.slice()) for (const c of t.m.children) if (c.isInstancedMesh) L.push({ m: c, full: c.geometry, lite: shareGeo(t.lite, cityG) }); }
  buildSites();
  const LL = cityG.userData.lotLights;   // parking lot lights: a glowing head and a pool of light at night
  if (LL && LL.length) {
    const gm = new THREE.InstancedMesh(new THREE.BoxGeometry(.8, .06, .4), lampGlowMat, LL.length), pm = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), poolMat, LL.length);
    LL.forEach((q, i) => { dummy.rotation.set(0, 0, 0); dummy.position.set(q[0], 8.88, q[1]); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); gm.setMatrixAt(i, dummy.matrix); dummy.position.set(q[0], .2, q[1]); dummy.scale.set(24, 1, 24); dummy.updateMatrix(); pm.setMatrixAt(i, dummy.matrix); });
    cityG.add(gm, pm);
  }
  // leaf litter under the oaks in town (thicker in the autumn: see lighting)
  if (leafDecal) { scene.remove(leafDecal); leafDecal.dispose(); leafDecal = null; }
  if (Q.shadows > 0) {
    const oaks = city.trees.concat(sceneryG.userData.trees || []).filter(t => t[3] < .7 && treeOKfn(t));
    if (oaks.length) {
      leafDecal = new THREE.InstancedMesh(contactGeo, leafDecalMat, oaks.length); leafDecal.renderOrder = 1;
      oaks.forEach((t, i) => { const r = 7 * t[2]; dummy.position.set(t[0], .062, t[1]); dummy.rotation.set(0, t[3] * 40, 0); dummy.scale.set(r, 1, r); dummy.updateMatrix(); leafDecal.setMatrixAt(i, dummy.matrix); });
      dummy.scale.set(1, 1, 1); scene.add(leafDecal);
    }
  }
  // bus stops: where the shelters are, in the lane beside each (the buses call there)
  { const bs = new Map();
    for (const st of sceneryG.userData.busStops || []) { const e = net.edges.get(st.eid); if (!e) continue; const fwd = st.side > 0, A = net.nodes.get(e.a), B = net.nodes.get(e.b);
      const key = e.id + (fwd ? 'f' : 'b'), s0 = fwd ? st.s - (A && A.edges.size > 1 ? net.trimOf(A) : 0) : e.len - st.s - (B && B.edges.size > 1 ? net.trimOf(B) : 0);
      if (s0 > 8) for (const l of e.lanes || []) if (!l.pk && l.key.startsWith(key)) { if (!bs.has(l.key)) bs.set(l.key, []); bs.get(l.key).push(s0 + 2); } }   // (a bus in an inner lane stops there too)
    net.busStops = bs; }
  // school zones: the roads within 150 m of a school
  { const sc = city.buildings.filter(b => b.biz && b.biz.t === 'school'), ids = schoolZone(net, city);
    const k = [...ids].sort().join(); if (k !== schoolKey) { schoolKey = k; net.schoolEdges = ids; seenNet = -1; } schools = sc; }
  // people sitting on the benches and at the bus stops, and standing chatting outside the shops
  idleSpots = { seats: sceneryG.userData.seats || [], shops: city.buildings.filter(b => b.biz && b.e && BIZ[b.biz.t] && BIZ[b.biz.t].spend && !BIZ[b.biz.t].svc) };
  const CP = cityG.userData.canopyPools;   // gas station canopies throw a pool of light on the forecourt at night
  if (CP && CP.length) { const pm = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), poolMat, CP.length); CP.forEach((q, i) => { dummy.rotation.set(0, 0, 0); dummy.position.set(q[0], .21, q[1]); dummy.scale.set(34, 1, 26); dummy.updateMatrix(); pm.setMatrixAt(i, dummy.matrix); }); dummy.scale.set(1, 1, 1); cityG.add(pm); }
  if (contactB) { scene.remove(contactB); contactB.dispose(); }
  contactB = new THREE.InstancedMesh(contactGeo, contactMat, Math.max(1, city.buildings.length)); contactB.renderOrder = 1;
  city.buildings.forEach((b, i) => { dummy.position.set(b.x, b.kind === 'house' ? .09 : .07, b.z); dummy.rotation.set(0, -(b.rot || 0), 0); dummy.scale.set(b.w + 5, 1, b.d + 5); dummy.updateMatrix(); contactB.setMatrixAt(i, dummy.matrix); });
  dummy.scale.set(1, 1, 1); scene.add(contactB);
  // porch lights: a small lamp by each front door
  if (porchM) { scene.remove(porchM); porchM.dispose(); porchM = null; }
  const PL = cityG.userData.porchLights || [];
  if (porchPools) { scene.remove(porchPools); porchPools.dispose(); porchPools = null; }
  if (PL.length) { porchPools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), warmPoolMat, PL.length); PL.forEach((q, i) => { dummy.position.set(q[0] + Math.sin(q[3]) * 1.6, .2, q[2] + Math.cos(q[3]) * 1.6); dummy.rotation.set(0, 0, 0); dummy.scale.set(5, 1, 5); dummy.updateMatrix(); porchPools.setMatrixAt(i, dummy.matrix); porchPools.setColorAt(i, col.setRGB(0, 0, 0)); }); dummy.scale.set(1, 1, 1); scene.add(porchPools); }
  if (PL.length) { porchM = new THREE.InstancedMesh(porchGeo, porchMat, PL.length); PL.forEach((q, i) => { dummy.position.set(q[0], q[1], q[2]); dummy.rotation.set(0, q[3], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); porchM.setMatrixAt(i, dummy.matrix); porchM.setColorAt(i, col.setRGB(.2, .18, .15)); }); scene.add(porchM); porchM.userData.list = PL; }
  scene.add(cityG); seenCity = city.ver; buildOpenSigns(); updateOccupancy(true); garageOpen.clear(); binKey = ''; holKey = ''; buildDogs();
  buildLamps();
  const b = city.bounds(); camBox = { x0: b.x0 - 250, x1: b.x1 + 250, z0: b.z0 - 250, z1: b.z1 + 250 };
}
const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false });
let leafDecal = null, builtMonth = -1;
let schoolKey = '', schools = [];
// school zone signs (a yellow school sign with two amber lights that flash while the zone is on, and the 20 mph plate),
// and a crossing guard in hi-vis with a stop paddle at the crosswalk nearest each school while children are coming and going
let szG = null, guardM = null;
const beaconMat = new THREE.MeshBasicMaterial({ color: 0x332200, toneMapped: false });
const szGeo = (() => {
  const P = (g, rgb) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length / 3; i++) c.set(rgb, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  return mergeGeometries([P(new THREE.CylinderGeometry(.05, .05, 3.4, 6).translate(0, 1.7, 0), [.55, .56, .58]), P(new THREE.BoxGeometry(.75, .75, .04).rotateZ(Math.PI / 4).translate(0, 2.6, .04), [.78, .85, .12]),
    P(new THREE.BoxGeometry(.6, .8, .04).translate(0, 1.6, .04), [.95, .95, .93]), P(new THREE.BoxGeometry(.5, .08, .045).translate(0, 1.75, .045), [.1, .1, .1]), P(new THREE.BoxGeometry(.5, .08, .045).translate(0, 1.5, .045), [.1, .1, .1])]);
})();
const beaconGeo = mergeGeometries([new THREE.SphereGeometry(.11, 8, 6).translate(-.3, 3.25, .06), new THREE.SphereGeometry(.11, 8, 6).translate(.3, 3.25, .06)]);
function buildSchoolZone() {
  if (szG) { scene.remove(szG); szG.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); szG = null; } guardM = null;
  if (!net.schoolEdges || !net.schoolEdges.size) return;
  const L = [];
  for (const id of net.schoolEdges) { const e = net.edges.get(id); if (!e || e.len < 40) continue; const hw = halfW(e) + .6;
    for (const [s0, sd] of [[8, 1], [e.len - 8, -1]]) { const q = along(e.pts, e.cum, s0), r = e.oneway ? (e.oneway === sd ? 1 : 0) : 1; if (!r) continue;
      L.push([q[0] - q[3] * hw * sd, q[1] + q[2] * hw * sd, Math.atan2(-q[2] * sd, -q[3] * sd)]); } }
  if (!L.length) return;
  szG = new THREE.Group();
  const sm = new THREE.InstancedMesh(szGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5 }), L.length), bm = new THREE.InstancedMesh(beaconGeo, beaconMat, L.length);
  L.forEach((q, i) => { dummy.position.set(q[0], .16, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); sm.setMatrixAt(i, dummy.matrix); bm.setMatrixAt(i, dummy.matrix); });
  sm.castShadow = Q.shadows > 1; szG.add(sm, bm);
  // the crossing guards: at the zebra nearest each school
  const G2 = [];
  for (const b of schools) { let best = null, bd = 200; for (const n of net.nodes.values()) { if (n.edges.size < 3 || n.ring) continue; const d = Math.hypot(n.x - b.x, n.z - b.z); if (d < bd) { bd = d; best = n; } }
    if (!best) continue; const e = net.edges.get([...best.edges][0]), t = Math.max(1, net.trimOf(best) - 2.1), q = along(e.pts, e.cum, e.a === best.id ? t : e.len - t), o = halfW(e) + .7;
    G2.push([q[0] - q[3] * o, q[1] + q[2] * o, Math.atan2(q[3], -q[2]) + Math.PI / 2]); }
  if (G2.length) {
    guardM = new THREE.InstancedMesh(personGeo(), pedMat, G2.length); const look = new THREE.InstancedBufferAttribute(new Float32Array(G2.length * 3), 3), walk = new THREE.InstancedBufferAttribute(new Float32Array(G2.length), 1);
    guardM.geometry.setAttribute('aLook', look); guardM.geometry.setAttribute('aWalk', walk);
    const pad = new THREE.InstancedMesh(mergeGeometries([new THREE.CylinderGeometry(.025, .025, .9, 5).rotateZ(-1.2).translate(.3, 1.35, .28), new THREE.CylinderGeometry(.24, .24, .03, 8).rotateX(Math.PI / 2).translate(.7, 1.55, .28)]), new THREE.MeshStandardMaterial({ color: 0xb31b14, roughness: .5 }), G2.length);
    G2.forEach((q, i) => { dummy.position.set(q[0], .16, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.setScalar(1); dummy.updateMatrix(); guardM.setMatrixAt(i, dummy.matrix); pad.setMatrixAt(i, dummy.matrix); guardM.setColorAt(i, col.setRGB(.85, 1, .1)); look.setXYZ(i, hsh(i, 3), hsh(i, 4), hsh(i, 5)); });
    guardM.castShadow = pad.castShadow = Q.shadows > 1; szG.add(guardM, pad); guardM.userData.pad = pad;
  }
  scene.add(szG);
}
function tickSchoolZone(t) {
  if (!szG) return; const on = schoolTime();
  beaconMat.color.setRGB(on && (t % 1) < .5 ? 2.2 : .2, on && (t % 1) < .5 ? 1.4 : .13, 0);
  if (guardM) { guardM.visible = guardM.userData.pad.visible = on; }
}
// school zone times: half an hour either side of the morning bell and the afternoon one, on school days
const schoolTime = () => { const h = (S.time / DAY * 24) % 24; return schoolDay(Math.floor(S.time / DAY)) && ((h > 7.25 && h < 8.3) || (h > 14.8 && h < 15.75)); };
// ---- building sites ----
const STAGE_T = DAY * 2.5 / 24;   // two and a half game hours from a bare pad to a finished building
let firstCity = true, siteG = null, siteStage = '', tickSitesT = 0;
const siteBox = new THREE.BoxGeometry(1, 1, 1), siteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .85 });
function buildSites() {
  if (siteG) { scene.remove(siteG); siteG.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); siteG = null; }
  const L = [], stages = [];
  for (const b of city.buildings) {
    const f = (S.time - b.t0) / STAGE_T; if (f >= 1 || f < 0) continue; const framing = f > .3; stages.push(siteKey(b));
    const c = Math.cos(b.rot || 0), sn = Math.sin(b.rot || 0), yaw = -(b.rot || 0), at = (ox, oz) => [b.x + ox * c - oz * sn, b.z + ox * sn + oz * c];
    const add = (ox, y, oz, w, h, d, rz, rgb, yw = yaw) => { const p = at(ox, oz); L.push([p[0], y, p[1], w, h, d, yw, rz, rgb]); };
    add(0, .03, 0, b.w + 3, .06, b.d + 3, 0, [.5, .42, .32]);                          // the cleared, graded pad
    if (!framing) { add(0, .12, 0, b.w, .2, b.d, 0, [.62, .62, .6]); add(b.w / 2 + 3, .7, b.d / 2 - 1, 1.2, 1.4, 1.2, 0, [.1, .3, .7]); continue; }   // a slab poured, a portable toilet
    add(0, .12, 0, b.w, .2, b.d, 0, [.66, .66, .64]);
    const H = b.h, WOOD = [.76, .62, .42], fl = Math.max(1, Math.round(H / 3.2)), up = Math.min(1, (f - .3) / .5);   // (the frame climbs as the days go by)
    for (const [ax, az, len, alongX] of [[0, -b.d / 2, b.w, true], [0, b.d / 2, b.w, true], [-b.w / 2, 0, b.d, false], [b.w / 2, 0, b.d, false]]) {
      for (let t = -len / 2; t <= len / 2 + .01; t += 1.6) { const ox = alongX ? t : ax, oz = alongX ? az : t; add(ox, H * up / 2 + .2, oz, .14, H * up, .14, 0, WOOD); }
      for (let k = 1; k <= fl; k++) { const y = Math.min(H * up, k * H / fl) + .2; add(ax, y, az, alongX ? len : .2, .2, alongX ? .2 : len, 0, WOOD); }
    }
    if (b.roof && up >= 1) for (let t = -b.w / 2; t <= b.w / 2 + .01; t += 1.2) for (const sd of [-1, 1]) add(t, H + .9 + .2, sd * b.d / 4, .1, .12, b.d / 2 + .3, sd * 0, WOOD);   // roof rafters
    add(-b.w / 2 - 2, .6, -b.d / 2 - 2, 2.2, 1.2, 1.4, 0, [.6, .62, .6]);                // a stack of lumber
  }
  siteStage = stages.join();
  if (!L.length) return;
  siteG = new THREE.Group();
  const m = new THREE.InstancedMesh(siteBox, siteMat, L.length);
  L.forEach((q, i) => { dummy.position.set(q[0], q[1], q[2]); dummy.rotation.set(0, q[6], q[7]); dummy.scale.set(q[3], q[4], q[5]); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, col.setRGB(...q[8], THREE.SRGBColorSpace)); });
  dummy.scale.set(1, 1, 1); m.castShadow = m.receiveShadow = true; siteG.add(m); scene.add(siteG);
}
const siteKey = b => { const f = (S.time - b.t0) / STAGE_T; return f < 0 || f >= 1 ? null : b.id + ':' + (f <= .3 ? 0 : 1 + Math.floor((f - .3) / .7 * 5)); };
function tickSites() {
  if (!siteStage) return;
  const keys = city.buildings.map(siteKey).filter(Boolean), was = new Set(siteStage.split(',').map(k => k.split(':')[0]));
  if (city.buildings.some(b => was.has(String(b.id)) && !siteKey(b))) { city.ver++; return; }   // (one is finished: the real building replaces the site)
  if (keys.join() !== siteStage) buildSites();
}
const leafDecalMat = (() => {   // a scatter of fallen oak leaves, thinning out toward the edge of the crown
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g2 = c.getContext('2d'); let sd = 5; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 900; i++) { const a = r() * 6.28, d = Math.pow(r(), .7) * S * .48, x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, k = r();
    g2.fillStyle = k < .35 ? 'rgba(92,62,30,.9)' : k < .65 ? 'rgba(130,88,36,.9)' : k < .85 ? 'rgba(150,120,50,.85)' : 'rgba(70,72,40,.8)';
    g2.save(); g2.translate(x, y); g2.rotate(r() * 6.28); g2.beginPath(); g2.ellipse(0, 0, 3 + r() * 2.5, 1.6 + r(), 0, 0, 6.3); g2.fill(); g2.restore(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: t, transparent: true, opacity: .4, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
})();
// ---- people sitting and chatting (looks only: they come and go with the hour) ----
let idleSpots = { seats: [], shops: [] };
const IDLE_MAX = Math.max(8, Math.ceil(Q.peds / 5));
const sitMesh = new THREE.InstancedMesh(seatedGeo(), pedMat, IDLE_MAX), chatMesh = new THREE.InstancedMesh(personGeo(), pedMat, IDLE_MAX);
for (const m of [sitMesh, chatMesh]) {
  const look = new THREE.InstancedBufferAttribute(new Float32Array(IDLE_MAX * 3), 3), walk = new THREE.InstancedBufferAttribute(new Float32Array(IDLE_MAX), 1);
  look.setUsage(THREE.DynamicDrawUsage); walk.setUsage(THREE.DynamicDrawUsage); m.geometry.setAttribute('aLook', look); m.geometry.setAttribute('aWalk', walk);
  m.count = 0; m.frustumCulled = false; m.castShadow = Q.shadows > 1; m.setColorAt(0, col.setRGB(1, 1, 1)); scene.add(m);
}
if (typeof fetch !== 'undefined') modelsIn[modelsIn.length] = fetch('assets/models/people.glb?' + (import.meta.url.split('?')[1] || '')).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then(buf => {
  const G = glbPeople(buf); if (!G.walker || !G.seated) return;
  swapGeo(pedNear, G.walker); swapGeo(chatMesh, G.walker); swapGeo(sitMesh, G.seated); seenCity = -1;   // (the road crews and crossing guards are made again with it)
  if (window.FT) window.FT.people = true;
}).catch(e => console.warn('people models not loaded:', e));
// street lights, power poles, hydrants, benches, bins, shelters... (assets/models/props.glb): the streets are redrawn with them
if (typeof fetch !== 'undefined') modelsIn[modelsIn.length] = fetch('assets/models/props.glb?' + (import.meta.url.split('?')[1] || '')).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then(buf => {
  setPropModels(glbProps(buf)); seenCity = -1; if (window.FT) window.FT.props = true;
}).catch(e => console.warn('street furniture models not loaded:', e));
// trees grown in Blender (assets/models/trees.glb): the town's own live oaks and cedars (the far woods keep their simpler crowns)
if (typeof fetch !== 'undefined') modelsIn[modelsIn.length] = fetch('assets/models/trees.glb?' + (import.meta.url.split('?')[1] || '')).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then(buf => {
  if (Object.keys(glbTrees(buf)).length < 5) return; delete M.treeGeos; seenCity = -1; if (window.FT) window.FT.trees = true;
}).catch(e => console.warn('tree models not loaded:', e));
function drawIdlers(t) {
  let ns = 0, nc = 0; const hour = (S.time / DAY * 24) % 24, slot = Math.floor(S.time / 40), near = cam.dist < 500;
  const busy = hour < 6.5 || hour > 22 ? 0 : hour < 8 ? .25 : hour > 20 ? .35 : .65;   // (fewer early and late; nobody overnight)
  const put = (m, n, x, y, z, yaw, id, wave) => { dummy.position.set(x, y, z); dummy.rotation.set(0, yaw, 0); dummy.scale.setScalar(.92 + hsh(id, 1) * .14); dummy.updateMatrix(); m.setMatrixAt(n, dummy.matrix);
    const c = CLOTH[Math.floor(hsh(id, 2) * CLOTH.length)]; m.setColorAt(n, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)); m.geometry.attributes.aLook.setXYZ(n, hsh(id, 3), hsh(id, 4), hsh(id, 5)); m.geometry.attributes.aWalk.setX(n, wave); };
  if (near && busy) {
    idleSpots.seats.forEach((st, i) => {
      const spots = st.k === 'bench' ? [-.45, .45] : [-.8, 0, .8], fx = Math.sin(st.yaw), fz = Math.cos(st.yaw), tx = Math.cos(st.yaw), tz = -Math.sin(st.yaw);
      spots.forEach((a, k) => {
        if (ns >= IDLE_MAX || hsh(i * 7 + k, slot) > busy * (st.k === 'shelter' ? .75 : .45)) return;
        const back = st.k === 'shelter' ? -.5 : -.04, id = 50000 + i * 7 + k + Math.floor(slot / 6) * 131;
        put(sitMesh, ns++, st.x + tx * a + fx * back, .16 + .49, st.z + tz * a + fz * back, st.yaw - Math.PI / 2, id, 0);
      });
    });
    const open = b => { const B = BIZ[b.biz.t]; const h0 = B.hours[0], h1 = B.hours[1]; return h1 > h0 ? hour >= h0 && hour < h1 : hour >= h0 || hour < h1; };
    idleSpots.shops.forEach((b, i) => {
      if (nc >= IDLE_MAX - 3 || !open(b) || hsh(b.id, slot) > busy * .5) return;
      let fx = b.fx - b.x, fz = b.fz - b.z; const L = Math.hypot(fx, fz) || 1; fx /= L; fz /= L;
      const front = Math.min(L, Math.abs(fx * b.w / 2) + Math.abs(fz * b.d / 2)) + 1.6, a = (hsh(b.id, slot + 1) - .5) * Math.min(b.w, b.d) * .6;
      const cx = b.x + fx * front - fz * a, cz = b.z + fz * front + fx * a, n = 2 + (hsh(b.id, slot + 2) < .4 ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const ang = k / n * 6.283 + hsh(b.id, k), px = cx + Math.cos(ang) * .55, pz = cz + Math.sin(ang) * .55, id = 60000 + b.id * 5 + k + (slot % 7) * 17;
        put(chatMesh, nc++, px, .16, pz, Math.atan2(pz - cz, cx - px), id, k === 0 ? Math.sin(t * 2.2 + b.id) * .12 : 0);   // (facing in; one of them talking with their hands)
      }
    });
  }
  for (const m of [sitMesh, chatMesh]) { m.count = m === sitMesh ? ns : nc; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.geometry.attributes.aLook.needsUpdate = true; m.geometry.attributes.aWalk.needsUpdate = true; }
}
// contact shadows: a soft dark patch under every building and car, so nothing looks pasted on the ground
const softTex = (() => {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S; const g2 = c.getContext('2d'), img = g2.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const u = Math.abs(x / (S - 1) * 2 - 1), v = Math.abs(y / (S - 1) * 2 - 1), d = Math.pow(Math.pow(u, 4) + Math.pow(v, 4), .25), a = Math.max(0, Math.min(1, (1 - d) / .45)); img.data[(y * S + x) * 4 + 3] = Math.round(255 * a * a); }
  g2.putImageData(img, 0, 0); return new THREE.CanvasTexture(c);
})();
const contactMat = new THREE.MeshBasicMaterial({ color: 0x000000, map: softTex, transparent: true, opacity: .42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
const contactGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
let contactB = null;
const carBlobs = new THREE.InstancedMesh(contactGeo, contactMat, Q.maxCars + 300); carBlobs.count = 0; carBlobs.frustumCulled = false; carBlobs.renderOrder = 1; scene.add(carBlobs);

// traffic view: a coloured ribbon per lane
function buildOverlay() {
  if (overlay) { scene.remove(overlay); overlay.geometry.dispose(); }
  const pos = [], colA = [], idx = [], spans = [];
  // one band per direction of each road, down the middle of that direction's lanes (not one per lane: wide roads stay readable)
  const groups = new Map();
  for (const l of net.links) { const k = l.edge.id + ':' + l.dir; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
  for (const ls of groups.values()) {
    const kerb = ls.find(l => !l.li && !l.pk) || ls[0], main = ls.filter(l => !l.pk);
    const shift = kerb.off - main.reduce((a, l) => a + l.off, 0) / main.length;   // from the kerb lane to the middle of the lanes (leftward)
    const start = pos.length / 3, pts = kerb.pts, w = main.length > 1 ? 1.5 : 1.15;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      const cx = pts[i][0] + dz * shift, cz = pts[i][1] - dx * shift;
      pos.push(cx + dz * w, .25, cz - dx * w, cx - dz * w, .25, cz + dx * w); colA.push(0, 1, 0, 0, 1, 0);
      if (i) { const k = start + i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
    }
    spans.push([ls, start, pts.length * 2]);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(colA, 3)); g.setIndex(idx);
  overlay = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .8, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  overlay.userData.spans = spans; overlay.visible = !!(S && S.view); overlay.renderOrder = 2; scene.add(overlay);
}
function laneLoad(l) {   // 0 free .. 1 jammed
  let occ = 0, slow = 0; for (const c of l.cars) { occ += c.len + 2; if (c.stuck > 8) slow++; }
  const dens = Math.min(1, occ / Math.max(8, l.len)), sp = 1 - Math.min(1, l.spd / l.vmax);
  return Math.min(1, Math.max(dens * .9 * (sp + .2), slow ? .5 + slow * .1 : 0, sp * .6 * Math.min(1, l.cars.length / 2)));
}
// free (0) .. jammed (1): green, yellow, red; or, for colour-blind players, sky blue, yellow, orange
function loadColour(j) {
  if (SET.cb) return j < .5 ? [.27 + j * 1.36, .65 + j * .5, .95 - j * 1.2] : [.95, .9 - (j - .5) * 1.1, .35 - (j - .5) * .6];
  return [j < .5 ? .2 + j * 1.6 : 1, Math.max(.08, j < .5 ? .85 : .85 - (j - .5) * 1.6), Math.max(.05, .25 - j * .2)];
}
function paintOverlay() {
  if (!overlay || !overlay.visible) return;
  const c = overlay.geometry.attributes.color;
  for (const [ls, start, n] of overlay.userData.spans) {
    let j = 0; for (const l of ls) j = Math.max(j, laneLoad(l)); const [r, g, b] = loadColour(j);
    for (let k = 0; k < n; k++) c.setXYZ(start + k, r, g, b);
  }
  c.needsUpdate = true;
}

// ---------------- magic: sparkles + glowing cursor ----------------
const SPARKS = 900, sparkPos = new Float32Array(SPARKS * 3), sparkVel = new Float32Array(SPARKS * 3), sparkLife = new Float32Array(SPARKS), sparkCol = new Float32Array(SPARKS * 3);
let sparkI = 0;
const sparkGeo = new THREE.BufferGeometry(); sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3)); sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.35, 'rgba(255,255,255,.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c); })();
const sparks = new THREE.Points(sparkGeo, addGlow(new THREE.PointsMaterial({ size: 2.2, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })));
sparks.frustumCulled = false; scene.add(sparks);
function burst(x, z, n = 60, rgb = [.4, .9, 1], spread = 6) {
  for (let i = 0; i < n; i++) {
    const k = sparkI++ % SPARKS; const a = Math.random() * 6.28, r = Math.random() * spread;
    sparkPos.set([x + Math.cos(a) * r, .5 + Math.random() * 2, z + Math.sin(a) * r], k * 3);
    sparkVel.set([Math.cos(a) * (1 + Math.random() * 3), 4 + Math.random() * 9, Math.sin(a) * (1 + Math.random() * 3)], k * 3);
    sparkLife[k] = 1 + Math.random() * .6; sparkCol.set(rgb.map(v => v * (.7 + Math.random() * .5)), k * 3);
  }
}
function burstAlong(pts, rgb) { for (let i = 0; i < pts.length; i += 2) burst(pts[i][0], pts[i][1], 6, rgb, 3); }
function updateSparks(dt) {
  for (let k = 0; k < SPARKS; k++) {
    if (sparkLife[k] <= 0) { sparkPos[k * 3 + 1] = -100; continue; }
    sparkLife[k] -= dt; sparkVel[k * 3 + 1] -= 6 * dt;
    for (let j = 0; j < 3; j++) sparkPos[k * 3 + j] += sparkVel[k * 3 + j] * dt;
    const f = Math.max(0, sparkLife[k]); sparkCol[k * 3] *= .985; sparkCol[k * 3 + 1] *= .985; sparkCol[k * 3 + 2] *= .985; void f;
  }
  sparkGeo.attributes.position.needsUpdate = true; sparkGeo.attributes.color.needsUpdate = true;
  sparks.material.size = Math.max(1.2, cam.dist / 160);
}
const glowMat = (rgb, op = .55) => new THREE.MeshBasicMaterial({ color: new THREE.Color(...rgb), transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
const cursor = new THREE.Mesh(new THREE.RingGeometry(2.2, 3, 40).rotateX(-Math.PI / 2), glowMat([.4, .9, 1], .9)); cursor.renderOrder = 5; scene.add(cursor);
const pin = new THREE.Mesh(new THREE.RingGeometry(1.6, 3.4, 40).rotateX(-Math.PI / 2), glowMat([1, .8, .2], .95)); pin.renderOrder = 5; pin.visible = false; scene.add(pin);
const hoverMesh = new THREE.Mesh(new THREE.BufferGeometry(), glowMat([.4, .9, 1], .45)); hoverMesh.renderOrder = 4; scene.add(hoverMesh);
const previewMesh = new THREE.Mesh(new THREE.BufferGeometry(), glowMat([.4, .9, 1], .42)); previewMesh.renderOrder = 4; scene.add(previewMesh);
const snapRing = new THREE.Mesh(new THREE.RingGeometry(.78, 1, 48).rotateX(-Math.PI / 2), glowMat([.6, 1, 1], .9)); snapRing.renderOrder = 5; snapRing.visible = false; scene.add(snapRing);
function ribbon(mesh, pts, w, y = .3, wf = null) {   // wf(i) = width factor at point i (the bump when a road snaps on)
  const pos = [], idx = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    const W = wf ? w * wf(i) : w;
    pos.push(pts[i][0] + dz * W, y, pts[i][1] - dx * W, pts[i][0] - dz * W, y, pts[i][1] + dx * W);
    if (i) { const k = i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
  }
  mesh.geometry.dispose(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); mesh.geometry = g; mesh.visible = true;
}
function ringShape(mesh, x, z, r0, r1) { mesh.geometry.dispose(); mesh.geometry = new THREE.RingGeometry(r0, r1, 56).rotateX(-Math.PI / 2).translate(x, .3, z); mesh.visible = true; }
const jamMarks = []; const jamGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
for (let i = 0; i < 24; i++) { const m = new THREE.Mesh(jamGeo, new THREE.MeshBasicMaterial({ color: 0xff3020, transparent: true, opacity: 0, depthWrite: false, toneMapped: false })); m.renderOrder = 3; m.visible = false; scene.add(m); jamMarks.push(m); }

// ---------------- tools ----------------
const TOOLS = ['road', 'curve', 'signal', 'ring', 'oneway', 'lanes', 'erase'];   // keys 1-7; Build is B
const laneName = (nl, tl) => `${nl} lane${nl > 1 ? 's' : ''}${tl ? ' + turn lanes' : ''}`;
const HINT = touch
  ? { build: 'Tap a street to build there, or land outside town to buy it', road: 'Hold, then drag to draw a road. Tap to keep going from the pin', curve: 'Hold, then drag to draw. Then drag to bend it', signal: 'Tap a junction for lights', ring: 'Tap a junction or road for a roundabout', oneway: 'Tap a road to switch its direction', lanes: 'Tap a road for more lanes', erase: 'Tap a road or roundabout to remove it' }
  : { build: 'Click a street to build there, or land outside town to buy it', road: 'Click to start, click to place. It keeps going from the end', curve: 'Click the start, click the end, then move to bend and click', signal: 'Click a junction for lights', ring: 'Click a junction or road for a roundabout', oneway: 'Click a road to switch its direction', lanes: 'Click a road for more lanes', erase: 'Click a road or roundabout to remove it' };
const T = { tool: '', pts: [], pend: null, bend: null, draw: null, hover: null, mouse: null, plan: null, lv: 0 };   // lv: draw at street level (0), an overpass (1) or an underpass (-1)
const LV_NAME = { 0: 'Road', 1: 'Overpass', '-1': 'Underpass' };
// the milestone ladder: tools (and road levels) that wait for a rung, and what the HUD and a tap on a locked one say
const TOOL_RUNG = { signal: 'signal', oneway: 'oneway', lanes: 'turn', ring: 'ring' }, LV_RUNG = { 1: 'over', '-1': 'under' };
const rungOf = k => LADDER.find(r => r.k === k);
const needTxt = r => life.target(r) + ' people';   // (the lower count once the town has kept its gridlock down all day)
const lockedTxt = k => { const r = rungOf(k); return r.name + ': ' + needTxt(r); };
let lockSeen = -1;
function lockUI() {
  const key = life.rung + ':' + [...life.ban].join(); if (lockSeen === key) return; lockSeen = key;   // (a challenge bans some tools whatever the rung)
  for (const b of document.querySelectorAll('#tools button[data-tool]')) { const k = TOOL_RUNG[b.dataset.tool]; b.classList.toggle('lock', !!k && !life.has(k)); }
  for (const b of document.querySelectorAll('#lvl button')) { const k = LV_RUNG[b.dataset.lv]; b.classList.toggle('lock', !!k && !life.has(k)); }
  net.laneCap = life.has('lane3') ? 3 : life.has('lane2') ? 2 : 1;   // (turn lanes come with the Lanes tool itself)
  if (TOOL_RUNG[T.tool] && !life.has(TOOL_RUNG[T.tool])) setTool('');   // (another town, further back on the ladder)
  if (LV_RUNG[T.lv] && !life.has(LV_RUNG[T.lv])) setLv(0);
}
function setLv(v) { if (LV_RUNG[v] && !life.has(LV_RUNG[v])) { toast(life.ban.has(LV_RUNG[v]) ? 'Not in this challenge' : lockedTxt(LV_RUNG[v]), true); return; } T.lv = v; for (const b of document.querySelectorAll('#lvl button')) b.classList.toggle('on', +b.dataset.lv === v); T.pts = []; T.pend = null; previewMesh.visible = false; hint(); }
for (const b of document.querySelectorAll('#lvl button')) b.onclick = () => setLv(+b.dataset.lv);
function setTool(t) {
  if (t && TOOL_RUNG[t] && !life.has(TOOL_RUNG[t]) && T.tool !== t) { toast(life.ban.has(TOOL_RUNG[t]) ? 'Not in this challenge' : lockedTxt(TOOL_RUNG[t]), true); return; }
  T.tool = T.tool === t ? '' : t; T.pts = []; T.pend = null; T.bend = null; T.draw = null; previewMesh.visible = false; hoverMesh.visible = false; pin.visible = false;
  if (!T.tool) { cursor.visible = false; T.hover = null; }   // (the cursor ring used to stay on the map after dropping a tool)
  for (const b of document.querySelectorAll('#tools button[data-tool]')) b.classList.toggle('on', b.dataset.tool === T.tool);
  $('lvl').classList.toggle('show', T.tool === 'road' || T.tool === 'curve'); setLv(T.lv);
  if (T.tool && sel && follow == null && typeof select === 'function') select(null);   // (picking a tool puts away an open card; following someone carries on)
  hint();
}
function hint(msg) { $('hint').textContent = msg || HINT[T.tool] || ''; $('hint').classList.toggle('bad', !!msg); }
// how far a tap may land from a road and still count: about 30 px on a phone, 16 with a mouse
function snapR() { const wpp = 2 * cam.dist * Math.tan(camera.fov * Math.PI / 360) / innerHeight; return Math.max(7, Math.min(45, (touch ? 30 : 16) * wpp)); }
function ringAt(x, z) { const seen = new Set(); for (const n of net.nodes.values()) { if (!n.ring || seen.has(n.ring)) continue; seen.add(n.ring); const c = net.ringCenter(n.ring), R = net.ringR(n.ring); if (c && Math.hypot(c[0] - x, c[1] - z) < R + 2) return { rid: n.ring, c, R }; } return null; }
const qpts = (a, c, b, K = 24) => { const o = []; for (let i = 0; i <= K; i++) { const t = i / K, u = 1 - t; o.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); } return o; };
const through = (a, b, m) => m ? [2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2] : null;   // bend control so the road passes through m
// show where a road from a to b would go, and whether it can be built
// tactile drawing (round 52): PF = the preview's feel. A snap: sound.snap(), the ring pops out from the junction and the
// end of the preview bulges for a moment. A refusal: the preview shakes once sideways and the reason stands on a small
// red sign (#nope) by the spot; trying to place it anyway shakes it again with a low buzz.
const PF = { pts: null, end: null, snapK: '', bump: 0, at: null, why: '', shake: 0, sat: null, v: new THREE.Vector3() };
const BUMP_S = .28, SHAKE_S = .4;
const calmQ = matchMedia('(prefers-reduced-motion: reduce)'); let calm = calmQ.matches; calmQ.addEventListener?.('change', e => { calm = e.matches; });
function snapFx(at) {
  PF.bump = 1; PF.at = at; sound.snap();
  if (touch && navigator.vibrate) navigator.vibrate(8);
}
function refuseFx(why, at, again = false) {
  const el = $('nope');
  if (!why) { PF.why = ''; PF.sat = null; el.classList.remove('show', 'shake'); return; }
  PF.sat = at;
  if (why === PF.why && !again) return;
  PF.why = why; el.firstChild.textContent = why; el.classList.add('show'); PF.w = el.firstChild.offsetWidth;
  el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); PF.shake = 1;
  if (again) sound.nope();
}
function previewFx(dt) {   // every frame: the bump, the shake, the sign following its spot on screen
  const on = previewMesh.visible && !titleUp;
  if (!on) { if (PF.why) refuseFx(''); PF.snapK = ''; PF.bump = 0; snapRing.visible = false; previewMesh.position.set(0, 0, 0); return; }
  if (PF.bump > 0) {
    PF.bump = Math.max(0, PF.bump - dt / BUMP_S); const u = 1 - PF.bump, b = Math.sin(Math.PI * u), pts = PF.pts;
    if (pts) { const L = pts.length - 1; ribbon(previewMesh, pts, 3.6, .3, i => 1 + .55 * b * Math.exp(-(((L - i) / 3) ** 2))); }   // (a bulge at the snapped end)
    const r = 5 + 9 * u; snapRing.position.set(PF.at[0], .4, PF.at[1]); snapRing.scale.set(r, 1, r); snapRing.material.opacity = .9 * PF.bump; snapRing.visible = PF.bump > 0;
    const sc = Math.max(1, cam.dist / 260) * (1 + .5 * b); cursor.scale.set(sc, 1, sc);
  }
  else { snapRing.visible = false; }
  if (PF.shake > 0 && calm) PF.shake = 0;   // (the device asks for less motion)
  if (PF.shake > 0) {   // side to side across the screen, dying away
    PF.shake = Math.max(0, PF.shake - dt / SHAKE_S); const u = 1 - PF.shake, a = Math.sin(u * Math.PI * 6) * PF.shake * Math.max(.6, cam.dist * .008);
    previewMesh.position.set(Math.cos(cam.yaw) * a, 0, -Math.sin(cam.yaw) * a);
  }
  else previewMesh.position.set(0, 0, 0);
  if (PF.why && PF.sat) {
    const el = $('nope'), v = PF.v.set(PF.sat[0], .5, PF.sat[1]).project(camera), px = (v.x + 1) / 2 * innerWidth, py = (1 - v.y) / 2 * innerHeight;
    const hw = (PF.w || 0) / 2 + 8;   // (kept whole on screen: its half width from each side)
    el.style.left = Math.round(Math.max(hw, Math.min(innerWidth - hw, px))) + 'px'; el.style.top = Math.round(Math.max(110, Math.min(innerHeight, py))) + 'px';
  }
}
let planT = 0;
function previewRoad(a, b, bend, force) {
  const now = performance.now(); if (!force && now - planT < 45) return; planT = now;
  const plan = net.planRoad(a, b, through(a, b, bend), snapR(), T.lv); T.plan = plan;
  const A = plan.a || a, B = plan.b || b, c = plan.cc || [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], pts = qpts(A, c, B, 20);
  ribbon(previewMesh, pts, 3.6); PF.pts = pts; PF.end = B;
  const cost = roadCost(A, B, plan.cc), poor = !plan.reason && !life.can(cost);
  previewMesh.material.color.setRGB(...(plan.reason || poor ? [1, .35, .25] : [.4, .9, 1]));
  cursor.position.set(B[0], .35, B[1]); cursor.visible = true;
  // the end lands on a junction or a road: a click and a bump (once per spot, not again while it slides along the same road)
  if (!plan.reason) { const k = plan.qb.n ? 'n' + plan.qb.n.id : plan.qb.e ? 'e' + plan.qb.e.id : ''; if (k && k !== PF.snapK) snapFx(B); PF.snapK = k; }
  const why = plan.reason || (poor ? 'Need ' + money(cost) + ' coins' : ''), short = why === 'Too short';   // (every road starts out too short: no sign for that)
  refuseFx(short ? '' : why, plan.bad || B);
  hint(short ? why : null);   // (the reason stands on the small sign; the line at the bottom keeps saying how the tool works)
  if (!plan.reason && !poor) { const nb = city.inTheWay(pts, 3.5).length; $('hint').textContent = LV_NAME[T.lv] + ' ' + money(cost) + ' coins' + (nb ? ` · clears ${nb} building${nb > 1 ? 's' : ''}` : ''); }
}
function hoverUpdate() {
  const m = T.mouse; hoverMesh.visible = false; cursor.visible = !!m && !!T.tool;
  if (!T.draw) previewMesh.visible = false;
  pin.visible = !!T.pts.length && (T.tool === 'road' || T.tool === 'curve'); if (pin.visible) { pin.position.set(T.pts[0][0], .4, T.pts[0][1]); const sc = Math.max(1, cam.dist / 260); pin.scale.set(sc, 1, sc); }
  if (!m) return;
  const sc = Math.max(1, cam.dist / 260); cursor.position.set(m[0], .35, m[1]); cursor.scale.set(sc, 1, sc);
  hoverMesh.material.color.setRGB(.4, .9, 1);
  const R = snapR();
  T.hover = null;
  if (T.tool === 'road' || T.tool === 'curve') {
    if (T.draw) return;
    if (T.pend) { T.bend = m; previewRoad(T.pend[0], T.pend[1], m); return; }
    if (T.pts.length) { previewRoad(T.pts[0], m, null); return; }
    const q = net.probe(m[0], m[1], R); const p = q.n ? [q.n.x, q.n.z] : q.p; cursor.position.set(p[0], .35, p[1]); hint();
    return;
  }
  if (T.tool === 'build') {
    const site = buildSite(m[0], m[1], R);
    if (site && site.n) { T.hover = site; ringShape(hoverMesh, site.n.x, site.n.z, (site.n.trim || 10) + 1, (site.n.trim || 10) + 4); hoverMesh.material.color.setRGB(.5, .95, 1); }
    else if (site && site.e) { T.hover = site; ribbon(hoverMesh, site.e.pts, hwOf(site.e) + 3.5); hoverMesh.material.color.setRGB(.95, .8, .2); }
    else if (site && site.land) { T.hover = site; const S0 = BLOCK * CHUNK, g0 = -S0 / 2, x0 = g0 + site.land[0] * S0, z0 = g0 + site.land[1] * S0; ribbon(hoverMesh, [[x0, z0], [x0 + S0, z0], [x0 + S0, z0 + S0], [x0, z0 + S0], [x0, z0]], 4); hoverMesh.material.color.setRGB(.4, 1, .5); }
    return;
  }
  if (T.tool === 'erase') {
    hoverMesh.material.color.setRGB(1, .3, .2);
    const r = ringAt(m[0], m[1]); if (r) { ringShape(hoverMesh, r.c[0], r.c[1], r.R - 4, r.R + 4); T.hover = { ring: r.rid }; return; }
    const h = net.nearestEdge(m[0], m[1], R); if (h) { T.hover = { e: h.e }; ribbon(hoverMesh, h.e.pts, hwOf(h.e) + .6); }
    return;
  }
  if (T.tool === 'oneway') { const h = net.nearestEdge(m[0], m[1], R); if (h && !h.e.ring) { T.hover = { e: h.e }; ribbon(hoverMesh, h.e.pts, hwOf(h.e) + .6); } return; }
  if (T.tool === 'lanes') {   // show how wide it will be, and what it becomes (never wider than the buildings beside it allow)
    const h = net.nearestEdge(m[0], m[1], R); if (!h || h.e.ring) { hint(); return; }
    const nx = net.nextLanes(h.e, roomOf(h.e)), [nl, tl] = nx; T.hover = { e: h.e };
    ribbon(hoverMesh, h.e.pts, hwOf({ ...h.e, nl, tl }) + .6);
    const chainL = net.roadChain(h.e).reduce((a, e) => a + e.len, 0), up = nl * 2 + tl > (h.e.nl || 1) * 2 + (h.e.tl || 0), cost = up ? Math.round(chainL * COST.lane * (nl + tl * .5) / 5) * 5 : 0;
    const most = nx.max && (nx.max[0] !== 3 || nx.max[1] !== 1) ? ' · most here: ' + laneName(nx.max[0], nx.max[1]) : '';
    hint(`${laneName(nl, tl)}${cost ? ' · ' + money(cost) + ' coins' : ''}${most}`); $('hint').classList.remove('bad');
    return;
  }
  if (T.tool === 'signal') {
    let best = null, bd = Math.max(16, R); for (const n of net.nodes.values()) { if (n.edges.size < 3) continue; const d = Math.hypot(n.x - m[0], n.z - m[1]); if (d < bd) { bd = d; best = n; } }
    if (best) { T.hover = { n: best }; ringShape(hoverMesh, best.x, best.z, best.trim + 1, best.trim + 3); if (best.sig) hoverMesh.material.color.setRGB(1, .75, .3); }
    return;
  }
  if (T.tool === 'ring') {
    const r = ringAt(m[0], m[1]); if (r) { T.hover = { bad: 'Already a roundabout' }; ringShape(hoverMesh, r.c[0], r.c[1], r.R - 3, r.R + 3); hoverMesh.material.color.setRGB(1, .35, .25); return; }
    let n = net.nearestNode(m[0], m[1], Math.max(25, R)); if (n && (n.ring || n.edges.size < 2 && net.nearestEdge(m[0], m[1], R))) n = n.ring ? null : n;
    let at, Rr;
    if (n) { at = [n.x, n.z]; Rr = net.ringFit(n); T.hover = Rr ? { n } : { bad: 'Not enough room here' }; }
    else { const h = net.nearestEdge(m[0], m[1], R); if (!h || h.e.ring) return; const p = along(h.e.pts, h.e.cum, h.s); at = [p[0], p[1]]; Rr = Math.min(net.ringWant([h.e, h.e]), h.s - 7, h.e.len - h.s - 7); T.hover = Rr >= 8 ? { e: h.e, s: h.s } : { bad: 'Too close to a junction' }; if (Rr < 8) Rr = 8; }
    const es = n ? [...n.edges].map(id => net.edges.get(id)) : T.hover.e ? [T.hover.e, T.hover.e] : [], rw = net.ringLanes(es) > 1 ? 3.8 : ONEWAY_W / 2;
    ringShape(hoverMesh, at[0], at[1], (Rr || 8) - rw, (Rr || 8) + rw + WALK_W);
    if (T.hover.bad) hoverMesh.material.color.setRGB(1, .35, .25);
  }
}
// how wide this road may get (half width) before it would reach a building or a business's parking (worked out once per city change)
const roomCache = new Map(); let roomVer = -1;
function roomOf(e) {
  if (roomVer !== city.ver + ':' + net.ver) { roomCache.clear(); roomVer = city.ver + ':' + net.ver; }
  if (!roomCache.has(e.id)) roomCache.set(e.id, city.maxHalfW(net.roadChain(e)));
  return roomCache.get(e.id);
}
// undo: the town as it was before each road edit (the last 12), and the coins it cost
const undoStack = []; let preEdit = null, undoT = 0;
function snapTown() { return { net: JSON.stringify(net.serialize()), city: JSON.stringify(city.serialize()), staff: city.buildings.filter(b => b.biz).map(b => [b.id, b.biz.staff.slice()]), coins: life.coins }; }
function undo() {
  const u = undoStack.pop(); if (!u) { toast('Nothing to undo', true); return; }
  const t0s = new Map(city.buildings.map(b => [b.id, b.t0]));
  net.restore(JSON.parse(u.net)); city.load(JSON.parse(u.city)); for (const b of city.buildings) b.t0 = t0s.get(b.id) ?? -1e9;   // (undo: keep how far each building got)
  buildTag();   // (a road still being built stays closed; one undone is dropped)
  for (const [id, st] of u.staff) { const b = city.buildings.find(o => o.id === id); if (b && b.biz) b.biz.staff = st; }
  city.sync(); life.sync(); life.coins = u.coins;
  T.pts = []; T.pend = null; T.bend = null; T.hover = null; previewMesh.visible = false; hint(); hoverUpdate();
  sound.magic(); toast('Undone'); save(); undoT = undoStack.length ? 8 : 0;
}
function afterEdit(pts, rgb = [.4, .9, 1], job = null) {
  chalRules();
  if (preEdit) { undoStack.push(preEdit); if (undoStack.length > 12) undoStack.shift(); preEdit = null; undoT = 8; }
  if (pts && !job) burstAlong(pts, rgb);   // (work starting: the sparkle comes when it's done)
  const gone = city.sync();
  const nb = gone.filter(g => !g.lot).length;
  if (nb) toast(`${nb} building${nb > 1 ? 's' : ''} cleared`);
  if (job) sound.thump(.55, true); else sound.magic();
  save();
}
// what a road costs: by its length
function roadCost(A, B, c, lv = T.lv) { const L = c ? Math.hypot(c[0] - A[0], c[1] - A[1]) + Math.hypot(B[0] - c[0], B[1] - c[1]) : Math.hypot(B[0] - A[0], B[1] - A[1]); return Math.round(L * COST.road * (lv ? 4 : 1) / 5) * 5; }   // (a bridge or a cutting costs four times as much)
// build a road; on success keep going from its end
function place(a, b, bend) {
  preEdit = snapTown();
  const c = through(a, b, bend), plan = net.planRoad(a, b, c, snapR(), T.lv), cost = plan.reason ? 0 : roadCost(plan.a || a, plan.b || b, plan.cc);
  if (!plan.reason && !life.can(cost)) { toast('Need ' + money(cost) + ' coins', true); refuseFx('Need ' + money(cost) + ' coins', plan.b || b, true); return false; }
  const made = net.addRoad(a, b, c, T.lv ? { lv: T.lv } : {}, snapR());
  if (made.reason) { toast(made.reason, true); refuseFx(made.reason, plan.bad || plan.b || b, true); return false; }
  life.spend(cost); life.stat.roads++; spentFx(cost);
  afterEdit(made.flatMap(e => e.pts), undefined, roadJob(made));
  T.pts = [made.end]; T.pend = null; T.bend = null; T.draw = null; previewMesh.visible = false; hint();
  return true;
}
function click(x, z) {
  const t = T.tool; if (!t) return;
  T.mouse = [x, z]; if (!T.pend) hoverUpdate();
  if (t === 'road') {
    if (!T.pts.length) { const q = net.probe(x, z, snapR()); T.pts = [q.n ? [q.n.x, q.n.z] : q.p]; hoverUpdate(); return; }
    const a = T.pts[0]; if (Math.hypot(x - a[0], z - a[1]) < snapR()) { T.pts = []; hoverUpdate(); return; }   // tap the pin again to let go
    place(a, [x, z]); hoverUpdate(); return;
  }
  if (t === 'curve') {
    if (T.pend) { place(T.pend[0], T.pend[1], T.bend); hoverUpdate(); return; }
    if (!T.pts.length) { const q = net.probe(x, z, snapR()); T.pts = [q.n ? [q.n.x, q.n.z] : q.p]; hoverUpdate(); return; }
    const a = T.pts[0]; if (Math.hypot(x - a[0], z - a[1]) < snapR()) { T.pts = []; hoverUpdate(); return; }
    T.pend = [a, [x, z]]; T.bend = null; previewRoad(a, [x, z], null, true); hint(touch ? 'Drag to bend it, tap to place' : 'Move to bend it, click to place'); return;
  }
  const h = T.hover;
  if (t !== 'build') preEdit = snapTown();
  if (t === 'build') { if (h) openPicker(h); else toast('Pick a street', true); return; }
  if (t === 'erase') {
    if (!h) return toast('Tap a road', true);
    if (S.chal && h.e && chalDef(S.chal.id).kind === 'thru' && mainSet(S.chal, net).has(h.e.id)) { preEdit = null; return toast('Main St has to stay', true); }
    if (h.ring) { const c = net.ringCenter(h.ring); net.removeRoundabout(h.ring); afterEdit(null); burst(c[0], c[1], 120, [1, .45, .3], 14); toast('Roundabout removed'); }
    else if (h.e) { const pts = h.e.pts; net.removeEdge(h.e.id); afterEdit(pts, [1, .45, .3]); }
    T.hover = null; return;
  }
  if (t === 'lanes') {
    if (!h) return toast('Tap a road', true);
    const room = roomOf(h.e), nx = net.nextLanes(h.e, room), [nl, tl] = nx, chainL = net.roadChain(h.e).reduce((a, e) => a + e.len, 0), cost = nl * 2 + tl > (h.e.nl || 1) * 2 + (h.e.tl || 0) ? Math.round(chainL * COST.lane * (nl + tl * .5) / 5) * 5 : 0;
    if (cost && !life.can(cost)) return toast('Need ' + money(cost) + ' coins', true);
    const before = new Map(net.roadChain(h.e).map(e => [e.id, [e.nl || 1, e.tl || 0]]));
    const r = net.cycleLanes(h.e.id, room); if (!r) return; if (cost) { life.spend(cost); spentFx(cost); }
    const job = cost ? laneJob(net.roadChain(net.edges.get(h.e.id) || h.e).map(e => e.id), before) : null;   // (wider: the new lanes coned off for a moment)
    afterEdit(net.roadChain(h.e).flatMap(e => e.pts), undefined, job); toast(laneName(r.nl, r.tl) + (r.lights ? ' · lights added' : '') + (nx.capped ? ' · no room for more' : '')); hoverUpdate(); return;
  }
  if (t === 'oneway') { if (!h) return toast('Tap a road', true); const r = net.cycleOneWay(h.e.id); if (r != null) { afterEdit(h.e.pts); toast(r === 0 ? 'Two-way' : 'One-way'); } return; }
  if (t === 'signal') {
    if (!h) return toast('Tap a junction', true); if (h.n.ring) return toast('Roundabouts don\'t need lights', true);
    if (!h.n.sig && !life.can(COST.light)) return toast('Need ' + money(COST.light) + ' coins', true);
    const r = net.toggleSignal(h.n.id); if (r) { life.spend(COST.light); spentFx(COST.light); } afterEdit(null); burst(h.n.x, h.n.z, 70, r ? [.4, 1, .5] : [1, .45, .3], 8); toast(r ? 'Lights on' : 'Lights off'); return;
  }
  if (t === 'ring') {
    if (!h) return toast('Tap a junction or a road', true); if (h.bad) return toast(h.bad, true);
    if (!life.can(COST.ring)) return toast('Need ' + money(COST.ring) + ' coins', true);
    const r = h.n ? net.makeRoundabout(h.n.id) : net.roundaboutOnRoad(h.e, h.s);
    if (typeof r !== 'number') return toast(r, true);
    life.spend(COST.ring); spentFx(COST.ring);
    const c = net.ringCenter(r); afterEdit(null); burst(c[0], c[1], 160, [.5, .95, 1], 18); toast('Roundabout built'); hoverUpdate();
  }
}

// ---------------- the town: building, buying land, looking at people and places ----------------
const hsh = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function buildSite(x, z, R) {
  const S0 = BLOCK * CHUNK, i = Math.floor((x + S0 / 2) / S0), j = Math.floor((z + S0 / 2) / S0);
  if (!city.inCity(x, z)) {
    const adj = city.unlocked.some(u => Math.abs(u[0] - i) + Math.abs(u[1] - j) === 1);
    return adj && Math.abs(i) <= 3 && Math.abs(j) <= 3 ? { land: [i, j] } : null;
  }
  const h = net.nearestEdge(x, z, Math.max(R, 34)); if (!h || h.e.ring || h.e.lv) return null;
  const q = along(h.e.pts, h.e.cum, h.s), sg = Math.sign((x - q[0]) * -q[3] + (z - q[1]) * q[2]) || 1;
  let n = net.nearestNode(x, z, Math.max(R, 20)); if (n && (n.edges.size !== 4 || n.ring || !life.has('ichg'))) n = null;   // (on a crossroads, once interchanges are unlocked)
  return { e: h.e, s: h.s, sg, n };
}
const coinI = '<i class="coin"></i>';
function openPicker(site) {
  const L = $('pickList'); L.innerHTML = '';
  const add = (html, cls, ok, fn) => { const b = document.createElement('button'); b.innerHTML = html; if (cls) b.className = cls; b.disabled = !ok; b.onclick = () => { show('pick', false); fn(); }; L.appendChild(b); };
  if (site.land) {
    const c = COST.land(life.bought);
    $('pick').querySelector('h3').textContent = 'New land';
    add(`Buy this land, streets included<small>${coinI}${money(c)}</small>`, 'land', life.can(c), () => buyLand(site.land, c));
  } else {
    $('pick').querySelector('h3').textContent = 'Build on ' + life.streetName(site.e);
    if (site.n) {   // a crossroads: an interchange
      const ok = life.has('ichg'), why = ok && net.nodes.has(site.n.id) ? net.interchange(site.n.id, true) : null;
      add(`Interchange<small>${!ok ? 'Needs ' + needTxt(rungOf('ichg')) : why !== true ? why : coinI + money(COST.ichg)}</small>`, 'land', ok && why === true && life.can(COST.ichg), () => doIchg(site.n));
    }
    for (const t of BUILD_ORDER) {
      const B = BIZ[t], one = t === 'stadium' && city.buildings.some(b => b.biz && b.biz.t === 'stadium'), locked = B.rung ? !life.has(B.rung) : B.pop && life.people.size < B.pop;
      add(`${B.name}<small>${one ? 'Built' : locked ? 'Needs ' + (B.rung ? needTxt(rungOf(B.rung)) : B.pop + ' people') : coinI + money(B.cost)}</small>`, B.svc ? 'svc' : '', !one && !locked && life.can(B.cost), () => doBuild(site, t));
    }
  }
  show('pick', true);
}
$('pickX').onclick = () => show('pick', false);
$('pick').addEventListener('pointerdown', e => { if (e.target === $('pick')) show('pick', false); });
function doBuild(site, t) {
  const B = BIZ[t]; if (!life.can(B.cost)) return toast('Need ' + money(B.cost) + ' coins', true);
  const b = life.place(t, site.e, site.s, site.sg);
  if (!b) return toast('No room here', true);
  life.spend(B.cost); life.stat.built++; spentFx(B.cost);
  burst(b.x, b.z, 140, [1, .85, .3], Math.max(b.w, b.d) / 2); sound.magic(); toast(b.biz.name + ' opened');
  select({ k: 'b', id: b.id }); save();
}
function doIchg(n) {
  if (!life.can(COST.ichg)) return toast('Need ' + money(COST.ichg) + ' coins', true);
  preEdit = snapTown(); const e0 = net.eid;
  const r = net.interchange(n.id); if (typeof r === 'string') { preEdit = null; return toast(r, true); }
  life.spend(COST.ichg); life.stat.roads++; spentFx(COST.ichg);
  afterEdit([...net.edges.values()].filter(e => e.id >= e0).flatMap(e => e.pts)); burst(n.x, n.z, 220, [.5, .95, 1], 60); toast('Interchange built');
}
function buyLand([i, j], c) {
  if (!life.spend(c)) return toast('Need ' + money(c) + ' coins', true);
  city.unlock(i, j, true); city.sync(); chalRules(); life.bought++; spentFx(c);
  const S0 = BLOCK * CHUNK, x = i * S0, z = j * S0;
  burst(x, z, 260, [.5, 1, .6], 130); sound.magic(); toast('New land: streets are in'); save();
}
function spentFx(c) { const el = $('coins'); el.classList.remove('spent'); void el.offsetWidth; el.classList.add('spent'); }
function gainFx() { const el = $('coins'); el.classList.remove('gain'); void el.offsetWidth; el.classList.add('gain'); }

// where a walker is: [x, z, hx, hz]
function walkPos(w) {
  let i = w.i || 0; const c = w.cum, s = Math.min(w.s, w.len);
  while (i < c.length - 2 && c[i + 1] < s) i++; while (i > 0 && c[i] > s) i--; w.i = i;
  const a = w.pts[i], b = w.pts[Math.min(i + 1, w.pts.length - 1)], L = (c[i + 1] - c[i]) || 1, t = Math.max(0, Math.min(1, (s - c[i]) / L));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / L, (b[1] - a[1]) / L];
}
// where a person is right now: [x, z] (in a car, on foot, or inside a building)
function personPos(p) {
  if (p.car && net.cars.includes(p.car) && !p.car.hide) return [p.car.x, p.car.z];
  for (const mv of life.park.movers) if (mv.pid === p.id && !(mv.wait > 0)) { const q = life.park.pose(mv); return [q[0], q[1]]; }
  for (const u of law.units) { if (u.car && u.car.pid === p.id && net.cars.includes(u.car)) return [u.car.x, u.car.z]; if (u.state === 'hide' && u.pid === p.id && u.spot) return [u.spot.x, u.spot.z]; }
  if (p.walk) { const q = walkPos(p.walk); return [q[0], q[1]]; }
  const b = life.bmap.get(p.at); return b ? [b.x, b.z] : null;
}
// ray from the camera through a screen point into a building's box
const rayO = new THREE.Vector3(), rayD = new THREE.Vector3();
function hitBuilding(sx, sy) {
  ndc.set(sx / innerWidth * 2 - 1, -(sy / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera); rayO.copy(ray.ray.origin); rayD.copy(ray.ray.direction);
  let best = null, bt = 1e9;
  for (const b of city.buildings) {
    const r = b.rot || 0, c = Math.cos(r), s = Math.sin(r), ox = rayO.x - b.x, oz = rayO.z - b.z;
    const o = [ox * c + oz * s, rayO.y, -ox * s + oz * c], d = [rayD.x * c + rayD.z * s, rayD.y, -rayD.x * s + rayD.z * c];
    const lo = [-b.w / 2, 0, -b.d / 2], hi = [b.w / 2, b.h + (b.roof ? 2.5 : .6), b.d / 2];
    let t0 = 0, t1 = 1e9, ok = true;
    for (let k = 0; k < 3 && ok; k++) {
      if (Math.abs(d[k]) < 1e-8) { if (o[k] < lo[k] || o[k] > hi[k]) ok = false; continue; }
      let ta = (lo[k] - o[k]) / d[k], tb = (hi[k] - o[k]) / d[k]; if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) ok = false;
    }
    if (ok && t0 < bt) { bt = t0; best = b; }
  }
  return best;
}
let sel = null, follow = null, cardT = 0;
function onTapWorld(x, z, sx, sy) {
  // a coin over a business: collect it
  for (const q of coinSpots) { const v = new THREE.Vector3(q.x, q.y, q.z).project(camera), px = (v.x + 1) / 2 * innerWidth, py = (1 - v.y) / 2 * innerHeight; if (Math.hypot(px - sx, py - sy) < (touch ? 34 : 24)) { collectAt(q.b); return; } }
  // people: on foot or in a car
  const r = Math.max(3.2, snapR() * .55); let best = null, bd = r;
  for (const w of life.walkers) { if (w.ghost) continue; const q = walkPos(w), d = Math.hypot(q[0] - x, q[1] - z); if (d < bd) { bd = d; best = w.pid; } }
  for (const c of net.cars) { if (!c.pid || c.hide) continue; const d = Math.max(0, Math.hypot(c.x - x, c.z - z) - c.len * .35); if (d < bd) { bd = d; best = c.pid; } }
  for (const sp of life.park.parked.values()) { const d = Math.max(0, Math.hypot(sp.x - x, sp.z - z) - 1.8); if (d < bd) { bd = d; best = sp.pid; } }
  for (const mv of life.park.movers) { const q = life.park.pose(mv), d = Math.max(0, Math.hypot(q[0] - x, q[1] - z) - 1.8); if (d < bd) { bd = d; best = mv.pid; } }
  for (const u of law.units) if (u.state === 'hide' && u.spot && u.pid) { const d = Math.hypot(u.spot.x - x, u.spot.z - z) - 1.5; if (d < bd) { bd = d; best = u.pid; } }
  if (best != null && life.person(best)) { select({ k: 'p', id: best }); return; }
  const b = hitBuilding(sx, sy); if (b) { select({ k: 'b', id: b.id }); return; }
  select(null);
}

function collectAt(b) {
  const c = life.collect(b); if (!c) return;
  life.stat.collected++; coach.b = b.id; burst(b.x, b.z, 50, [1, .82, .2], 4); sound.coin(); gainFx(); toast('+' + money(c));
}
function select(s) {
  if (!s || !sel || s.k !== sel.k || s.id !== sel.id) setFollow(null);
  sel = s; document.body.classList.toggle('carded', !!s);
  if (!s) { $('card').classList.remove('show'); selRing.visible = false; return; }
  drawCard(); $('card').classList.add('show');
}
// following someone: the camera swings round behind them and stays low; the card shrinks out of the way
let followUserT = 0;
function setFollow(id) {
  follow = id; $('card').classList.toggle('mini', id != null);
  if (id == null) return;
  const p = life.person(id), q = p && personPos(p), h = p && personHeading(p);
  if (q) flyTo({ x: q[0], z: q[1], dist: Math.min(cam.dist, 56), pitch: .5, yaw: h ? Math.atan2(-h[0], -h[1]) : cam.yaw }, .8);
}
function personHeading(p) {
  for (const mv of life.park.movers) if (mv.pid === p.id && !(mv.wait > 0)) { const q = life.park.pose(mv); return [Math.cos(q[2]), -Math.sin(q[2])]; }
  if (p.car && net.cars.includes(p.car)) return [p.car.hx, p.car.hz];
  for (const u of law.units) if (u.car && u.car.pid === p.id && net.cars.includes(u.car)) return [u.car.hx, u.car.hz];
  if (p.walk) { const q = walkPos(p.walk); return [q[2], q[3]]; }
  return null;
}
const X_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function drawCard() {
  // (the card is redrawn every half second: only touch the page when something on it changed, or a tap landing mid-redraw is lost)
  const el = $('card'), C = { set innerHTML(h) { if (el._h !== h) { el._h = h; el.innerHTML = h; } } }; if (!sel) return;
  if (sel.k === 'p') {
    const p = life.person(sel.id); if (!p) return select(null);
    const w = p.work && life.bmap.get(p.work), boss = life.boss(p), home = life.bmap.get(p.home);
    const role = p.guest ? 'Visitor' : p.work ? life.title(p) : p.kid ? 'Student' : p.ret ? 'Retired' : 'Looking for work';
    const bad = !p.kid && (!p.ins || !p.reg || p.temper > .955);   // something the police would want to know about
    let rows = '';
    if (w) rows += `<span>Job</span><b>${esc(life.title(p))}</b><span>Works at</span><b class="link" data-b="${w.id}">${esc(w.biz.name)}</b>`;
    if (w) rows += `<span>Reports to</span>${boss ? `<b class="link" data-p="${boss.id}">${esc(boss.fn + ' ' + boss.ln)}, ${esc(life.title(boss))}</b>` : '<b>Nobody: runs the place</b>'}`;
    if (w) { const sh = life.shift(p); if (sh) rows += `<span>Hours</span><b>${hhmm(sh[0])} to ${hhmm(sh[1])}</b>`; }
    if (home) rows += `<span>Lives at</span><b class="link" data-b="${home.id}">${esc(life.address(home))}</b>`;
    else if (p.guest) rows += `<span>From</span><b>Out of town</b>`;
    if (!p.kid) rows += `<span>Car</span><b>${p.car && net.cars.includes(p.car) ? esc(aCar(p.car)) + ', ' : ''}${p.ins ? 'insured' : 'no insurance'}, ${p.reg ? 'tags current' : 'tags expired'}</b>`;
    { const c = p.car && net.cars.includes(p.car) && !p.car.hide ? p.car : null; if (c) rows += `<span>Speed</span><b>${speedTxt(c.v)}</b>`; }
    const say = life.mood.say(p); if (say) rows += `<span>Mood</span><b>${esc(life.mood.word(p))}</b>`;
    if (p.temper > .955 && !p.kid) rows += `<span>Driving</span><b>Reckless</b>`; else if (p.temper > .7 && !p.kid) rows += `<span>Driving</span><b>Heavy right foot</b>`;
    C.innerHTML = `<div class="ch"><div><h4>${esc(p.fn + ' ' + p.ln)}</h4><div class="sub">${p.age} · ${esc(role)}</div></div><button class="x" data-act="close">${X_ICON}</button></div>
      <div class="doing">${esc(unitDoing(p.id) || (p.wanted && p.car ? 'Running from the police' : life.doing(p)))}</div><div class="rows">${rows}</div>${say ? `<div class="say">"${esc(say)}"</div>` : ''}
      <div class="cb"><button data-act="follow" class="${follow === p.id ? 'y' : ''}">${follow === p.id ? 'Stop following' : 'Follow'}</button>${bad && !law.isUnit(p.id) ? `<button data-act="report" class="rep" ${law.bolo.has(p.id) ? 'disabled' : ''}>${law.bolo.has(p.id) ? 'Reported' : 'Report'}</button>` : ''}${w && follow !== p.id ? `<button data-b="${w.id}">Workplace</button>` : ''}${home && follow !== p.id ? `<button data-b="${home.id}">Home</button>` : ''}</div>`;
    return;
  }
  const b = life.bmap.get(sel.id); if (!b) return select(null);
  if (b.biz) {
    const B = BIZ[b.biz.t], lv = b.biz.lvl, up = lv < MAX_LVL ? upCost(b.biz.t, lv) : 0, cap = life.cashCap(b);
    const per = B.rate ? Math.round(B.rate * lvlMul(lv)) : 0;
    let staff = '';
    for (const id of b.biz.staff) { const p = life.people.get(id); if (!p) continue; staff += `<div data-p="${id}"><b>${esc(p.fn + ' ' + p.ln)}</b><span>${esc(life.title(p))}</span><i class="${p.state === 'in' && p.at === b.id ? 'in' : ''}"></i></div>`; }
    const inside = [...life.people.values(), ...life.guests.values()].filter(p => p.state === 'in' && p.at === b.id).length;
    C.innerHTML = `<div class="ch"><div><h4>${esc(b.biz.name)}</h4><div class="sub">${esc(B.name)} · Level ${lv}</div></div><button class="x" data-act="close">${X_ICON}</button></div>
      <div class="lvl">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= lv ? 'on' : ''}"></i>`).join('')}</div>
      <div class="rows"><span>Staff in</span><b>${b.biz.here || 0} of ${b.jobs}${b.biz.staff.length < b.jobs ? ' (' + (b.jobs - b.biz.staff.length) + ' to hire)' : ''}</b>
      <span>Inside now</span><b>${inside}</b>
      ${per ? `<span>Earns</span><b>${money(per)} an hour, fully staffed</b>` : `<span>Upkeep</span><b>${money(B.upkeep * (1 + (lv - 1) * .35))} a day</b>`}
      <span>Open</span><b>${B.hours[1] - B.hours[0] >= 24 ? 'Day and night' : hhmm(B.hours[0]) + ' to ' + hhmm(B.hours[1])}</b>
      <span>Address</span><b>${esc(life.address(b))}</b>
      ${lv >= 3 ? '<span>Manager</span><b>Banks the takings for you</b>' : B.rate || B.spend ? `<span>Till</span><b>${money(b.biz.cash || 0)} of ${money(cap)}</b>` : ''}</div>
      <div class="cb">${lv < 3 && (B.rate || B.spend) ? `<button data-act="collect" class="y" ${b.biz.cash >= 1 ? '' : 'disabled'}>${coinI} Collect</button>` : ''}
      <button data-act="upgrade" ${lv < MAX_LVL && life.can(up) ? '' : 'disabled'}>${lv < MAX_LVL ? 'Upgrade ' + coinI + money(up) : 'Top level'}</button></div>
      <div class="staff">${staff}</div>`;
    return;
  }
  const res = [...life.people.values()].filter(p => p.home === b.id);
  const inside = res.filter(p => p.state === 'in' && p.at === b.id).length, empty = b.res - life.residents(b);
  const hap = res.length ? Math.round(res.reduce((a, p) => a + life.mood.score(p), 0) / res.length) : null;
  C.innerHTML = `<div class="ch"><div><h4>${esc(life.address(b))}</h4><div class="sub">${b.kind === 'house' ? 'House' : 'Apartments'} · ${res.length ? res.length + ' living here' : 'Empty: for sale'}</div></div><button class="x" data-act="close">${X_ICON}</button></div>
    <div class="rows">${res.length ? `<span>Home now</span><b>${inside}</b><span>Happiness</span><b>${hap}%</b>` : ''}${empty && res.length ? `<span>Empty flats</span><b>${empty}</b>` : ''}</div>
    <div class="staff">${res.slice(0, 40).map(p => `<div data-p="${p.id}"><b>${esc(p.fn + ' ' + p.ln)}</b><span>${p.work ? esc(life.title(p)) : p.kid ? 'Student' : p.ret ? 'Retired' : 'Looking for work'}</span><i class="${p.state === 'in' && p.at === b.id ? 'in' : ''}"></i></div>`).join('')}</div>`;
}
const hhmm = h => {
  h = ((h % 24) + 24) % 24; let H = Math.floor(h), m = Math.round((h - H) * 60); if (m === 60) { H = (H + 1) % 24; m = 0; }
  if (SET.clock === 24) return String(H).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  return (H % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (H < 12 ? ' am' : ' pm');
};
$('card').addEventListener('click', e => {
  const t = e.target.closest('[data-act],[data-b],[data-p]'); if (!t) return;
  if (t.dataset.act === 'close') return select(null);
  if (t.dataset.act === 'follow') { setFollow(follow === sel.id ? null : sel.id); drawCard(); return; }
  if (t.dataset.act === 'report') { const r = law.report(sel.id); toast(r === 'ok' ? 'Reported: an officer is heading out' : r === 'nopolice' ? 'Build a police station first' : r === 'clean' ? 'Nothing to report' : 'Already reported', r !== 'ok'); drawCard(); return; }
  if (t.dataset.act === 'collect') { const b = life.bmap.get(sel.id); if (b) collectAt(b); drawCard(); return; }
  if (t.dataset.act === 'upgrade') { const b = life.bmap.get(sel.id); if (b && life.upgrade(b)) { spentFx(0); burst(b.x, b.z, 120, [.5, 1, .6], Math.max(b.w, b.d) / 2); sound.magic(); toast(b.biz.name + ': level ' + b.biz.lvl); save(); } drawCard(); return; }
  if (t.dataset.b) { const b = life.bmap.get(+t.dataset.b); if (b) { select({ k: 'b', id: b.id }); follow = null; flyTo({ x: b.x, z: b.z, dist: Math.min(cam.dist, 160) }, .9); } return; }
  if (t.dataset.p) { const p = life.person(+t.dataset.p); if (p) { select({ k: 'p', id: p.id }); const q = personPos(p); if (q) flyTo({ x: q[0], z: q[1], dist: Math.min(cam.dist, 140) }, .9); } }
});
// the selected person: a ring at their feet (or round their car); following keeps them in view
const selRing = new THREE.Mesh(new THREE.RingGeometry(1.5, 2.1, 36).rotateX(-Math.PI / 2), glowMat([1, .8, .15], .95)); selRing.renderOrder = 6; selRing.visible = false; scene.add(selRing);
function selTick(dt) {
  selRing.visible = false;
  if (!sel) return;
  cardT += dt; if (cardT > .5) { cardT = 0; drawCard(); if (!sel) return; }   // (the card may have closed: they left town, the building went)
  if (sel.k === 'p') {
    const p = life.person(sel.id); if (!p) return;
    const q = personPos(p); if (!q) return;
    const inCar = (p.car && net.cars.includes(p.car)) || law.isUnit(p.id), r = (inCar ? 3.3 : 1) * (follow === p.id ? .62 : 1);
    selRing.position.set(q[0], .45, q[1]); selRing.scale.set(r, 1, r); selRing.visible = !(p.state === 'in');
    if (follow === p.id && !fly && !pinch) {
      // a chase camera: a little ahead of them, swinging round behind as they turn (unless you've just turned it yourself)
      const h = personHeading(p), lead = h && inCar ? Math.min(8, (p.car ? p.car.v : 4) * .6) : 0;
      const k = 1 - Math.exp(-dt * 5); cam.x += (q[0] + (h ? h[0] * lead : 0) - cam.x) * k; cam.z += (q[1] + (h ? h[1] * lead : 0) - cam.z) * k;
      followUserT -= dt;
      if (h && followUserT <= 0 && !drag) { let d = Math.atan2(-h[0], -h[1]) - cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); cam.yaw += d * (1 - Math.exp(-dt * 1.6)); }
      placeCamera();
    }
  } else if (sel.k === 'b') {
    const b = life.bmap.get(sel.id); if (!b) return;
    selRing.position.set(b.x, .45, b.z); const r = Math.max(b.w, b.d) / 2 / 1.8 + 1.5; selRing.scale.set(r, 1, r); selRing.visible = true;
  }
}
// coins waiting over the businesses (tap one to collect)
const coinTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#121314'; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill();
  g.fillStyle = '#f5c000'; g.beginPath(); g.arc(64, 64, 54, 0, 7); g.fill();
  g.strokeStyle = '#b38a00'; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 38, 0, 7); g.stroke();
  g.fillStyle = '#b38a00'; g.fillRect(57, 40, 14, 48);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const coinMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: coinTex, transparent: true, alphaTest: .5, toneMapped: false, depthTest: true }), 256);
coinMesh.count = 0; coinMesh.frustumCulled = false; coinMesh.renderOrder = 7; scene.add(coinMesh);
let coinSpots = [];
function drawCoins(t) {
  coinSpots = []; let n = 0;
  if (!titleUp) for (const b of city.buildings) {
    if (!b.biz || b.biz.lvl >= 3 || n >= 256) continue;
    const cap = life.cashCap(b); if ((b.biz.cash || 0) < Math.max(12, cap * .12)) continue;
    const sc = Math.max(2.4, Math.min(14, cam.dist * .025)) * (b.biz.cash >= cap - 1 ? 1.25 : 1), y = b.h + 3 + sc * .6 + Math.sin(t * 2.4 + b.id) * sc * .08;
    dummy.position.set(b.x, y, b.z); dummy.quaternion.copy(camera.quaternion); dummy.scale.set(sc, sc, sc); dummy.updateMatrix(); coinMesh.setMatrixAt(n++, dummy.matrix);
    coinSpots.push({ x: b.x, y, z: b.z, b });
  }
  dummy.quaternion.identity();
  coinMesh.count = n; coinMesh.instanceMatrix.needsUpdate = true;
}

// ---------------- input ----------------
// phones: a quick drag always moves the map; with Road or Curve picked, press and hold, then drag, to draw.
// Two fingers turn, tilt and zoom. Bending a curve that's waiting: plain drag.
const ptrs = new Map(); let drag = null, pinch = null;
const HOLD = 260;   // ms to hold still before a drag draws
const drawing = e => e.pointerType !== 'mouse' && (T.tool === 'road' || T.tool === 'curve');
function startDraw(d, sure = false) {   // the finger has been held still: from here on this drag draws
  if (drag !== d || ptrs.size !== 1 || (d.moved > 6 && !sure) || !d.g0 || d.draw) return;
  d.draw = true; d.held = true; const q = net.probe(d.g0[0], d.g0[1], snapR()); d.start = q.n ? [q.n.x, q.n.z] : q.p;
  cursor.position.set(d.start[0], .35, d.start[1]); cursor.visible = true; burst(d.start[0], d.start[1], 18, [.5, .95, 1], 3);
  if (navigator.vibrate) navigator.vibrate(12);
  hint(T.tool === 'road' ? 'Drag to where the road ends' : 'Drag to where the curve ends'); $('hint').classList.remove('bad');
}
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  sound.start();
  if (ptrs.size === 1) {
    const g = groundAt(e.clientX, e.clientY); drag = { x0: e.clientX, y0: e.clientY, t0: e.timeStamp, btn: e.button, moved: 0, g0: g, draw: false };
    if (drawing(e) && e.button === 0) { if (T.tool === 'curve' && T.pend) drag.draw = true; else { const d = drag; d.mayDraw = true; d.timer = setTimeout(() => startDraw(d), HOLD); } }
  }
  else { if (drag) clearTimeout(drag.timer); drag = null; if (T.draw) { T.draw = null; previewMesh.visible = false; hint(); } }
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, ay: a.y, by: b.y, g0: groundAt((a.x + b.x) / 2, (a.y + b.y) / 2) }; }
  fly = zoomTo = coast = null;
});
canvas.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId);
  if (e.pointerType === 'mouse' && (!drag || drag.moved < 8)) { T.mouse = groundAt(e.clientX, e.clientY); hoverUpdate(); }
  if (!p) return;
  p.x = e.clientX; p.y = e.clientY;
  if (ptrs.size === 2 && pinch) {
    // two fingers hold the map: twist turns it the way the fingers turn, pinch zooms, sliding both up or down tilts.
    // The ground between the fingers stays between the fingers.
    const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), ang = Math.atan2(b.y - a.y, b.x - a.x);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    let da = ang - pinch.ang; da = Math.atan2(Math.sin(da), Math.cos(da));
    const tilting = Math.abs(my - pinch.my) > 2 * Math.abs(d - pinch.d) && Math.abs(a.y - pinch.ay - (b.y - pinch.by)) < 14;   // both fingers slide together
    cam.dist *= pinch.d / Math.max(10, d); cam.yaw += da;
    if (tilting) cam.pitch += (my - pinch.my) * .0045 * tiltK();
    pinch.d = d; pinch.ang = ang; pinch.my = my; pinch.ay = a.y; pinch.by = b.y; fly = zoomTo = coast = null; if (Math.abs(da) > .002) followUserT = 4;
    placeCamera(); const g = groundAt(mx, my); if (g && pinch.g0 && !tilting) { cam.x += pinch.g0[0] - g[0]; cam.z += pinch.g0[1] - g[1]; placeCamera(); }
    if (tilting) pinch.g0 = groundAt(mx, my);
    return;
  }
  if (!drag) return;
  const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0; drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
  // first real movement decides, by the touch's own timestamps (timers run late on a busy phone):
  // held still long enough first = draw, else = move the map
  if (drag.mayDraw && !drag.checked && drag.moved > 6) {
    drag.checked = true; clearTimeout(drag.timer);
    if (e.timeStamp - drag.t0 >= HOLD) startDraw(drag, true); else if (drag.draw) { drag.draw = drag.held = false; hint(); }
  }
  if (drag.draw) {
    if (drag.moved < 10) return;
    const g = groundAt(e.clientX, e.clientY); if (!g) return;
    if (T.tool === 'curve' && T.pend) { T.bend = g; previewRoad(T.pend[0], T.pend[1], g); }
    else if (drag.start) { T.draw = { a: drag.start, b: g }; pin.visible = false; previewRoad(drag.start, g, null); }
    return;
  }
  if (drag.btn === 2 || (drag.btn === 0 && e.shiftKey && e.pointerType === 'mouse')) { cam.yaw -= (e.movementX || 0) * .006; cam.pitch += (e.movementY || 0) * .005 * tiltK(); placeCamera(); return; }
  if (follow != null && drag.moved > 6) {   // following: a drag swings the camera round them
    const lx = drag.lx ?? drag.x0, ly = drag.ly ?? drag.y0; drag.lx = e.clientX; drag.ly = e.clientY;
    cam.yaw -= (e.clientX - lx) * .008; cam.pitch += (e.clientY - ly) * .004 * tiltK(); followUserT = 4; placeCamera(); return;
  }
  if (drag.moved > 6 && drag.g0) {
    const g = groundAt(e.clientX, e.clientY);
    if (g) {
      const mx = drag.g0[0] - g[0], mz = drag.g0[1] - g[1]; cam.x += mx; cam.z += mz; placeCamera();
      // how fast the map is moving (for the glide when the finger lets go)
      const t = e.timeStamp, dt = Math.max(.004, (t - (drag.vt || drag.t0)) / 1000); drag.vt = t;
      const k = Math.min(1, dt * 18); drag.vx = (drag.vx || 0) * (1 - k) + mx / dt * k; drag.vz = (drag.vz || 0) * (1 - k) + mz / dt * k;
    }
  }
});
function up(e) {
  const had = ptrs.has(e.pointerId); ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch = null;
  if (!had || !drag) return;
  clearTimeout(drag.timer);
  const g = groundAt(e.clientX, e.clientY);
  if (drag.draw && drag.moved >= 10 && g) {
    if (T.tool === 'curve' && T.pend) place(T.pend[0], T.pend[1], g);
    else if (T.draw) {
      const a = T.draw.a; T.draw = null;
      if (T.tool === 'road') place(a, g);
      else { T.pts = [a]; T.pend = [a, g]; T.bend = null; previewRoad(a, g, null, true); hint('Drag to bend it, tap to place'); }
    }
    hoverUpdate(); drag = null; return;
  }
  if (drag.btn === 2 && drag.moved < 6) { T.pts = []; T.pend = null; previewMesh.visible = false; hint(); hoverUpdate(); drag = null; return; }
  if (drag.draw && drag.moved < 10) { hint(); drag = null; return; }   // held but didn't drag: nothing
  if (drag.btn === 0 && drag.moved < 10 && (g || PH.on)) {
    if (T.tool) { if (g) click(g[0], g[1]); } else tap(g ? g[0] : 0, g ? g[1] : 0, e.clientX, e.clientY);
    if (e.pointerType === 'mouse') { T.mouse = g; hoverUpdate(); }
  }
  // let go while moving: the map glides on (not after a slow, careful drag)
  else if (follow == null && drag.moved >= 10 && drag.vx !== undefined && e.timeStamp - (drag.vt || 0) < 80 && !ptrs.size) {
    const v = Math.hypot(drag.vx, drag.vz), cap = cam.dist * 4;
    if (v > cam.dist * .25) coast = { vx: drag.vx * Math.min(1, cap / v), vz: drag.vz * Math.min(1, cap / v) };
  }
  drag = null;
}
// a tap with no tool picked: double tap zooms in there (selecting things comes with the people)
let lastTap = null;
function tap(x, z, sx, sy) {
  const now = performance.now();
  if (lastTap && now - lastTap.t < 320 && Math.hypot(sx - lastTap.sx, sy - lastTap.sy) < 30) { zoomTo = { dist: Math.max(minDist(), cam.dist * .45), cx: sx, cy: sy }; lastTap = null; return; }
  lastTap = { t: now, sx, sy };
  if (PH.on) { if (PH.hide) photoHide(false); return; }   // (photo mode: a tap brings the hidden panel back; nothing is picked)
  onTapWorld(x, z, sx, sy);
}

canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('pointerleave', () => { if (!ptrs.size) { T.mouse = null; cursor.visible = false; } });
canvas.addEventListener('wheel', e => {
  e.preventDefault(); fly = coast = null;
  const f = Math.exp(Math.max(-1, Math.min(1, e.deltaY * (e.deltaMode ? .05 : .0016))));
  zoomTo = { dist: clamp((zoomTo ? zoomTo.dist : cam.dist) * f, minDist(), 1500), cx: e.clientX, cy: e.clientY };
}, { passive: false });
const keys = new Set();
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  // while the start screen, the menu or the game-over sign is up, keys don't reach the game behind it
  if (document.querySelector('.screen.show') || titleUp) {
    if (e.code === 'Escape') { if ($('settings').classList.contains('show')) $('setBack').click(); else if ($('credits').classList.contains('show')) show('credits', false); else if ($('menu').classList.contains('show')) showMenu(false); }
    if (e.code === 'Space') e.preventDefault(); return;
  }
  if (PH.on) {   // photo mode: Esc leaves, H hides or shows the panel, P saves the picture; the camera keys still move
    if (e.code === 'Escape') photoOff(); else if (e.code === 'KeyH') photoHide(!PH.hide); else if (e.code === 'KeyP') photoSave(); else keys.add(e.code);
    if (e.code === 'Space') e.preventDefault(); return;
  }
  if (e.code === 'Escape' && !T.tool && !T.pts.length) { showMenu(true); return; }
  keys.add(e.code);
  const n = '1234567'.indexOf(e.key), kt = n >= 0 ? TOOLS[n] : e.code === 'KeyB' ? 'build' : null;
  if (kt) { setTool(kt); if (T.tool === kt) sound.click(); }
  if (e.code === 'Escape') { if (T.pend) T.pend = null; else if (T.pts.length) T.pts = []; else setTool(''); previewMesh.visible = false; hint(); hoverUpdate(); }
  if (e.code === 'Space') { e.preventDefault(); if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur(); setSpeed(S.speed ? 0 : (S.lastSpeed || 1)); }   // (a button clicked last would otherwise be pressed again by the space bar)
  if (e.code === 'KeyT') toggleView();
  if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); undo(); }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); edgeM = null; });
let edgeM = null;   // where the mouse is in the window (for edge scroll); null once it leaves
addEventListener('pointermove', e => { if (e.pointerType === 'mouse') edgeM = [e.clientX, e.clientY]; }, { passive: true });
document.addEventListener('mouseout', e => { if (!e.relatedTarget) edgeM = null; });
function keyMove(dt) {
  let mx = 0, mz = 0, ry = 0, rp = 0, z = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz -= 1; if (keys.has('KeyS') || keys.has('ArrowDown')) mz += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1; if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (keys.has('KeyQ')) ry += 1; if (keys.has('KeyE')) ry -= 1; if (keys.has('KeyR')) rp += 1; if (keys.has('KeyF')) rp -= 1;
  if (keys.has('KeyZ') || keys.has('Equal')) z -= 1; if (keys.has('KeyX') || keys.has('Minus')) z += 1;
  if (SET.edge && edgeM && !drag && !ptrs.size && !document.querySelector('.screen.show')) {   // edge scroll: the mouse resting at the edge of the window
    const E = 14; if (edgeM[0] < E) mx -= 1; else if (edgeM[0] > innerWidth - 1 - E) mx += 1; if (edgeM[1] < E) mz -= 1; else if (edgeM[1] > innerHeight - 1 - E) mz += 1;
  }
  if (!mx && !mz && !ry && !rp && !z) return;
  const sp = cam.dist * 1.2 * dt, c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);
  cam.x += (mx * c + mz * s) * sp; cam.z += (-mx * s + mz * c) * sp; cam.yaw += ry * dt * 1.6; cam.pitch += rp * dt; cam.dist *= Math.exp(z * dt * 1.5);
  placeCamera(); if (T.mouse) hoverUpdate();
}

// ---------------- HUD ----------------
function toast(msg, bad = false) { const t = $('toast'); t.textContent = msg; t.classList.toggle('bad', bad); t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 1800); }
function setSpeed(v) { if (v) S.lastSpeed = v; S.speed = v; for (const b of document.querySelectorAll('#speed button')) b.classList.toggle('on', +b.dataset.speed === v); if ($('pauseBtn')) spdTiles(); }
function setView(v) { S.view = !!v; $('viewBtn').classList.toggle('on', S.view); $('viewTile').classList.toggle('on', S.view); if (overlay) overlay.visible = S.view; paintOverlay(); }
function toggleView() { setView(!S.view); }
for (const b of document.querySelectorAll('#tools button[data-tool]')) b.addEventListener('click', () => { sound.start(); setTool(b.dataset.tool); if (T.tool === b.dataset.tool) sound.click(); });
// (acts on touch-down as well as click: on iPhones a tap on the pause button's icon didn't always come through as a click)
for (const b of document.querySelectorAll('#speed button')) { const go = () => setSpeed(+b.dataset.speed); b.addEventListener('pointerdown', go); b.addEventListener('click', go); }
// phones: a pause/play tile and a speed tile (1x, 2x, 4x round) under the menu button
{ const tap = (el, fn) => { let t = 0; const go = e => { const n = performance.now(); if (n - t < 350) return; t = n; fn(); }; el.addEventListener('pointerdown', go); el.addEventListener('click', go); };
  tap($('pauseBtn'), () => setSpeed(S.speed ? 0 : (S.lastSpeed || 1)));
  tap($('fastBtn'), () => { const v = S.lastSpeed || 1; setSpeed(!S.speed ? v : v === 1 ? 2 : v === 2 ? 4 : 1); }); }   // (paused: a tap carries on at the last speed)
function spdTiles() { const p = !S.speed; $('pauseBtn').classList.toggle('on', p); $('pauseBtn').querySelector('.ps').style.display = p ? 'none' : ''; $('pauseBtn').querySelector('.pl').style.display = p ? '' : 'none'; $('pauseBtn').setAttribute('aria-label', p ? 'Play' : 'Pause'); $('fastBtn').textContent = (S.speed || S.lastSpeed || 1) + 'x'; }
$('viewBtn').addEventListener('click', toggleView); $('viewTile').addEventListener('click', toggleView);
$('undoBtn').addEventListener('click', () => { undo(); sound.start(); });
const fmt = n => n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : String(n);
const money = n => Math.floor(n).toLocaleString('en-US');
function hud() {
  const h = (S.time / DAY * 24) % 24, day = Math.floor(S.time / DAY) + 1;
  { const H = Math.floor(h), mm = String(Math.floor(h % 1 * 60)).padStart(2, '0'), el = $('clock');
    const t = SET.clock === 24 ? String(H).padStart(2, '0') + ':' + mm : (H % 12 || 12) + ':' + mm + '<small>' + (H < 12 ? 'am' : 'pm') + '</small>';
    if (el._t !== t) { el._t = t; el.innerHTML = t; } }
  $('day').textContent = 'DAY ' + day; if ($('town').textContent !== S.name) $('town').textContent = S.name;
  let jobs = 0, filled = 0; for (const b of city.buildings) if (b.biz) { jobs += b.jobs; filled += b.biz.staff.length; }
  $('sPop').textContent = fmt(life.people.size); $('sJobs').textContent = filled + '/' + jobs; $('sCars').textContent = fmt(net.cars.length); $('sFlow').textContent = Math.round(S.flow * 100) + '%'; $('sHappy').textContent = Math.round(life.mood.rep) + '%';
  const g = life.goal(); $('goalTxt').textContent = g.txt; $('goalPay').textContent = g.pay ? '+' + money(g.pay) : '';
  if (S.chal) { const c = chalHud(S.chal, { net, city, life }); $('goalTxt').textContent = c.goal; $('goalPay').textContent = c.val; if ($('nextTxt').textContent !== c.time) $('nextTxt').textContent = c.time; $('next').classList.toggle('done', !c.time); }
  else { const r = life.next(), t = r ? r.name + ': ' + needTxt(r) : ''; if ($('nextTxt').textContent !== t) $('nextTxt').textContent = t; $('next').classList.toggle('done', !r); }
  { const gl = S.chal ? 'TIME' : 'NEXT', el = $('next').querySelector('.gl'); if (el.textContent !== gl) el.textContent = gl; }
  lockUI();
  hudFx();
  { const ev = events.current(), el = $('jamEv'), on = ev && ev.state !== 'soon', miss = on && ev.peak >= ev.jam;
    el.classList.toggle('show', !!ev); el.classList.toggle('miss', !!miss);
    $('jamMark').style.display = on ? 'block' : 'none';
    if (ev) { $('jamMark').style.left = (ev.jam * 100) + '%'; const nm = EVENTS[ev.k].code, t = !on ? evClock(((ev.at / DAY) % 1) * 24) : 'under ' + Math.round(ev.jam * 100) + '%';
      if ($('jamEvName').textContent !== nm) $('jamEvName').textContent = nm; if ($('jamEvTxt').textContent !== t) $('jamEvTxt').textContent = t; } }
}

// the coin number counts to its new total (a +45 / -120 tag slides off beside it) and the gridlock needle eases;
// the jam sign shakes once when the needle crosses into the red. Every frame, in real time (also while paused).
// hfx.snap = jump straight to the numbers (a town loaded or swapped, the title screen).
// (timed by the clock, not the frame step, so a slow frame doesn't stretch it out)
const hfx = { coins: 0, seen: 0, from: 0, to: 0, t0: 0, meter: 0, red: false, snap: true, tag: 0, tagT: 0, tagEnd: 0, txt: '', jam: '', cls: '', last: 0 };
const COUNT_MS = 600;
function hudFx() {
  const want = life.budget ?? life.coins, m = S.meter, now = performance.now(), dt = Math.min(.5, Math.max(0, (now - (hfx.last || now)) / 1000)); hfx.last = now;
  if (hfx.snap || titleUp) { hfx.coins = hfx.seen = hfx.from = hfx.to = want; hfx.meter = m; hfx.red = m > .7; hfx.snap = false; }
  else {
    // money in or out: a tag with the amount (amounts arriving close together add up on one tag)
    const d = want - hfx.seen;
    if (Math.abs(d) >= 1) {
      const el = $('coinTag'), live = now < hfx.tagT + 500 && Math.sign(d) === Math.sign(hfx.tag);
      hfx.tag = live ? hfx.tag + d : d; hfx.seen = want;
      el.firstChild.textContent = (hfx.tag > 0 ? '+' : '-') + money(Math.abs(Math.round(hfx.tag)));
      el.classList.toggle('minus', hfx.tag < 0);
      if (!live) { hfx.tagT = now; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); }
      hfx.tagEnd = now + 1300;
    }
    if (hfx.tagEnd && now > hfx.tagEnd) { hfx.tagEnd = 0; $('coinTag').classList.remove('show'); }
    // count quickly to the new total (0.6 s, easing out, whatever the size; a new change carries on from where it is)
    if (want !== hfx.to) { hfx.from = hfx.coins; hfx.to = want; hfx.t0 = now; }
    { const k = Math.min(1, (now - hfx.t0) / COUNT_MS); hfx.coins = hfx.from + (hfx.to - hfx.from) * (1 - (1 - k) ** 3); }
    hfx.meter += (m - hfx.meter) * (1 - Math.exp(-dt * 3)); if (Math.abs(m - hfx.meter) < .001) hfx.meter = m;
    if (!hfx.red && hfx.meter > .7) { hfx.red = true; const j = $('jam'); j.classList.remove('shake'); void j.offsetWidth; j.classList.add('shake'); }
    else if (hfx.red && hfx.meter < .65) hfx.red = false;
  }
  const t = money(hfx.coins); if (t !== hfx.txt) { hfx.txt = t; $('sCoins').textContent = t; }
  const p = Math.round(hfx.meter * 100) + '%', w = (hfx.meter * 100).toFixed(1) + '%', c = hfx.meter > .7 ? 'bad' : hfx.meter > .4 ? 'warn' : '';
  if (p !== $('jamPct').textContent) $('jamPct').textContent = p;
  if (w !== hfx.jam) { hfx.jam = w; $('jamBar').querySelector('i').style.width = w; }
  if (c !== hfx.cls) { hfx.cls = c; $('jamBar').className = c; }
}

// ---------------- first play: a small sign walks a new player through the first goals ----------------
// (one short line at a time, pointing at the tool or the building; skip any time; shown once per player, not per city)
const TUT = 'flowtown.tut';
const coach = { on: localStorage.getItem(TUT) !== 'done', step: null, t: 0, cam0: null, hi: null, b: null, flew: false, seeded: false };
const coachV = new THREE.Vector3();
function coachHi(el) { if (coach.hi === el) return; if (coach.hi) coach.hi.classList.remove('tut'); coach.hi = el; if (el) el.classList.add('tut'); }
function coachEnd() { coach.on = false; localStorage.setItem(TUT, 'done'); $('coach').classList.remove('show'); $('coachArrow').classList.remove('show'); coachHi(null); }
$('coachSkip').onclick = () => { coachEnd(); sound.start(); };
function coachPoint(x, y, z) {   // the arrow over a spot in the town (hidden when it's off screen)
  const a = $('coachArrow');
  if (x == null) { a.classList.remove('show'); return; }
  coachV.set(x, y, z).project(camera);
  const px = (coachV.x + 1) / 2 * innerWidth, py = (1 - coachV.y) / 2 * innerHeight;
  const on = coachV.z < 1 && px > 10 && px < innerWidth - 10 && py > 40 && py < innerHeight - 10;
  a.classList.toggle('show', on); if (on) { a.style.left = px + 'px'; a.style.top = py + 'px'; }
}
function coachShop() {   // a shop to point at: the one used last, else the one nearest the middle of the view
  const was = coach.b && life.bmap.get(coach.b);
  if (was && was.biz) return was;
  let best = null, bd = 1e9;
  for (const b of city.buildings) { if (!b.biz || b.biz.lvl >= 3 || !(BIZ[b.biz.t].rate || BIZ[b.biz.t].spend)) continue; const d = Math.hypot(b.x - cam.x, b.z - cam.z); if (d < bd) { bd = d; best = b; } }
  return best;
}
function coachTick(dt) {
  if (!coach.on) return;
  const box = $('coach');
  if (titleUp || fly || S.chal) { box.classList.remove('show'); coachPoint(); return; }
  const g = life.goalI;
  if (coach.step === null) { if (g >= 4) return coachEnd(); coach.step = g === 0 ? 'move' : 'goal'; coach.cam0 = { ...cam }; coach.t = 0; }   // (a town already past the first goals: nothing to teach)
  coach.t += dt;
  let txt = '', el = null, pt = null, ok = 'Skip';
  if (coach.step === 'move') {
    const c = coach.cam0, moved = Math.hypot(cam.x - c.x, cam.z - c.z) > 30 || Math.abs(cam.dist / c.dist - 1) > .2 || Math.abs(Math.atan2(Math.sin(cam.yaw - c.yaw), Math.cos(cam.yaw - c.yaw))) > .35;
    txt = touch ? 'Drag to move, pinch to zoom' : 'Drag to move, scroll to zoom';
    if ((moved && coach.t > 1.5) || coach.t > 12) { coach.step = 'goal'; coach.t = 0; }
  } else if (g === 0) {
    const b = coachShop();
    if (b && !coach.seeded) { coach.seeded = true; if ((b.biz.cash || 0) < Math.max(12, life.cashCap(b) * .12)) b.biz.cash = Math.round(life.cashCap(b) * .35); }   // (a first coin to collect right away)
    if (b && !coach.flew && Math.hypot(b.x - cam.x, b.z - cam.z) > cam.dist * .6) { coach.flew = true; flyTo({ x: b.x, z: b.z, dist: Math.min(cam.dist, 180) }, 1.2); }
    if (b) { coach.b = b.id; pt = [b.x, b.h + 3 + Math.max(2.4, Math.min(14, cam.dist * .025)) * 1.3, b.z]; }
    txt = 'Tap the coin to collect';
  } else if (g === 1) {
    const s = sel && sel.k === 'b' && life.bmap.get(sel.id);
    if (s && s.biz) { el = document.querySelector('#card [data-act="upgrade"]'); txt = el && el.disabled ? 'Not enough coins yet' : 'Tap Upgrade'; }
    else { const b = coachShop(); if (b) pt = [b.x, b.h + 2, b.z]; txt = 'Tap a shop'; }
  } else if (g === 2) {
    if (T.tool === 'road' || T.tool === 'curve') txt = touch ? 'Hold, then drag to draw a road' : 'Click to start, click to end';
    else { txt = 'Pick Road'; el = document.querySelector('#tools [data-tool="road"]'); }
  } else if (g === 3) {
    if (T.tool === 'build') txt = 'Tap a street to build';
    else { txt = 'Pick Build'; el = document.querySelector('#tools [data-tool="build"]'); }
  } else {
    if (coach.step !== 'end') { coach.step = 'end'; coach.t = 0; }
    txt = 'Nice. Follow the goal sign'; ok = 'OK'; el = $('goal');
    if (coach.t > 9) return coachEnd();
  }
  $('coachTxt').textContent = txt; $('coachSkip').textContent = ok; box.classList.add('show');
  coachHi(el); pt ? coachPoint(...pt) : coachPoint();
}

// a rung of the ladder reached: say what it is and make its button blink for a few seconds
function unlocked(r) {
  lockUI(); sound.coin(); sound.magic();
  const tool = Object.keys(TOOL_RUNG).find(t => TOOL_RUNG[t] === r.k), lv = Object.keys(LV_RUNG).find(v => LV_RUNG[v] === r.k);
  const el = tool ? document.querySelector(`#tools [data-tool="${tool}"]`) : lv ? document.querySelector('#tools [data-tool="road"]') : document.querySelector('#tools [data-tool="build"]');
  toast('Unlocked: ' + r.name + (r.k === 'ichg' ? '. Build it on a crossroads' : r.k === 'stadium' ? '. Find it in Build' : lv ? '. Pick it under Road' : ''));
  if (el) { el.classList.remove('fresh'); void el.offsetWidth; el.classList.add('fresh'); }
}

// the town's events (events.js): a short line when one starts and when it's judged (the scanner has the details)
function evNews(m) {
  if (titleUp) return; const ev = m.ev, nm = EVENTS[ev.k].name;
  if (m.k === 'start') toast(ev.k === 'game' ? 'Football crowd on the way' : ev.k === 'opening' ? 'Grand opening: shoppers on the way' : ev.k === 'work' ? 'Road closed: ' + ev.where : ev.k === 'signal' ? 'Lights out: ' + ev.where : ev.k === 'cattle' ? 'Cattle on ' + ev.where : 'Parade: ' + ev.where + ' closed');
  if (m.k === 'bonus') { toast(nm + ' bonus +' + money(ev.pay)); sound.coin(); }
  if (m.k === 'miss') toast(nm + ': no bonus', true);
}

// ---------------- simulation tick ----------------
let jamT = 0, ovT = 0, goalT = 0, jamWarnT = 0;
function simStep(dt) {
  life.mood.off = !!S.chal;   // (a challenge town keeps its people: the same every try)
  S.time += dt * clockRate((S.time / DAY * 24) % 24) * clockK(S.chal, S.time); life.T = S.time; net.day = S.time / DAY; { const w = weatherAt(S.time); net.wet = w.wet; net.rain = w.rain; net.storm = w.storm; } net.schoolOn = schools.length ? schoolTime() : false;
  if (youngRoads && Math.floor(S.time / DAY) !== ageDay) seenNet = -1;
  if (workUntil > 0 && S.time / DAY > workUntil) buildWork();   // (the crew packs up)
  if (builtMonth >= 0 && dateOf(S.time).month !== builtMonth) city.ver++;   // (a new month: the trees change with the season)   // (new roads weather a little each day: redraw them)
  city.release(dt, Q.maxCars);
  if (railG) { railG.tick(dt, S.time, 0); net.rail = railG.blockers(); }
  net.step(dt);
  life.step(dt);
  law.step(dt);
  events.step(dt, S.meter);
  for (const ev of events.events.splice(0)) evNews(ev);
  for (const ev of law.events.splice(0)) {
    if (ev.k === 'horn') sound.honk(ev.x, ev.z);
    if (ev.k === 'feed' && !titleUp) { scanPush(ev.f); if (['10-50', '10-80', '10-31', '10-52', '10-57'].includes(ev.f.code)) sound.siren(ev.f.x, ev.f.z); }
  }
  // people move in when there's work: new homes go up along the streets (together every few seconds)
  if (!(S.chal && chalDef(S.chal.id).rules.still) && city.regrow(dt, life.wantHomes())) save();   // (a challenge's town stays as it is: the same every try)
  if (city.ver !== lifeVer) { life.sync(); lifeVer = city.ver; coreGrow(); }
  goalT += dt; if (goalT > 1) { goalT = 0; life.checkGoal(); life.ladderTick(S.meter); }
  for (const ev of life.events.splice(0)) {
    if (ev.k === 'goal') { toast('Goal done +' + money(ev.pay)); sound.coin(); }
    if (ev.k === 'unlock' && !titleUp) unlocked(ev.r);
    if (ev.k === 'moveout' && !titleUp) moveToast(ev);
    if (ev.k === 'game' && !titleUp) toast(ev.start < 17 ? 'Game day at the stadium' : 'Game night at the stadium');
    if (ev.k === 'day') { if (!titleUp && !S.chal) daySummary(ev); else if (S.wx) S.wx.day = null; }
  }
  // gridlock meter: when it's high, workers and shoppers don't get through (the businesses earn less)
  jamT += dt;
  if (jamT >= .5) {
    let flow = 0; for (const c of net.cars) flow += Math.min(1, c.v / (c.lane.vmax * .8));
    const n = net.cars.length;
    S.flow += ((n ? flow / n : 1) - S.flow) * .1;
    wxTally(jamT);
    S.meter = net.gridlock(S.meter, jamT);
    jamT = 0;
    jamWarnT -= .5; if (S.meter > .85 && jamWarnT <= 0 && !titleUp) { jamWarnT = 60; toast('Gridlock: people can\'t get to work', true); }
  }
  if (S.chal && !S.chal.over && chalStep(S.chal, { net, city, life }, dt) === 'done' && !titleUp) chalDone();
}
// how much the rain slowed traffic: the town's cars' speed against the speed the roads allow, in the rain, set against the
// same hour of a dry day (S.wx.base, learned as the days go by and saved with the town)
function wxTally(dt) {
  const W = S.wx || (S.wx = { base: [], day: null });
  const D = W.day || (W.day = { v: 0, x: 0, h: 0, storm: 0, dv: 0, df: 0 });
  let sv = 0, sf = 0; for (const c of net.cars) { if (c.hold || c.hide || c.keep || c.cyclist || c.lotIn && c.lane === c.dest) continue; sv += c.v; sf += c.lane.vmax * (c.slow || 1); }
  if (sf < 40) return;   // (hardly anyone on the road: nothing to measure)
  const hr = (S.time / DAY * 24) % 24, hi = Math.floor(hr), eff = sv / sf, k = net.wx || 0;
  if (k < .05) { const b = W.base[hi]; W.base[hi] = b == null ? eff : b + (eff - b) * .05; D.dv += sv; D.df += sf; return; }
  if (k < .2) return;   // (a damp road after the rain: not counted either way)
  let b = null; for (let o = 0; o <= 3 && b == null; o++) b = W.base[(hi + o) % 24] ?? W.base[(hi + 24 - o) % 24];   // (the nearest hour with a dry day's measure)
  if (b == null && D.df > 0) b = D.dv / D.df;
  if (b == null) return;
  const gh = dt * clockRate(hr) / DAY * 24;
  D.v += sv; D.x += sf * b; D.h += gh; if (net.storm) D.storm += gh;
}
// "Rain slowed traffic 18%": only if it rained for a while today and it really did slow things down
function wxLine() {
  const D = S.wx && S.wx.day; if (S.wx) S.wx.day = null;
  if (!D || D.h < .4 || D.x <= 0) return '';
  const pct = Math.round((1 - D.v / D.x) * 100); if (pct < 1) return '';
  return `<span>${D.storm > D.h * .4 ? 'Storms' : 'Rain'} slowed traffic</span><b>${pct}%</b>`;
}
// how the town felt today: happiness, who left and came, and the worst complaint heard
function moodRows(m) {
  if (!m) return '';
  const row = (k, v) => `<span>${k}</span><b>${v}</b>`;
  let h = row('Happiness', m.rep + '%') + (m.out ? row('Moved out', m.out) : '') + (m.in ? row('Moved in', m.in) : '');
  if (m.gripe) h += `<div class="gripe"><b>"${esc(m.gripe.txt)}"</b><small>${esc(m.gripe.who)}${m.gripe.st ? ', ' + esc(m.gripe.st) : ''}</small></div>`;
  return h;
}
// a family moved out: one warning (several close together make one)
let moveN = 0, moveLast = null, moveT = null;
function moveToast(ev) {
  moveN++; moveLast = ev; if (moveT) return;
  moveT = setTimeout(() => { toast(moveN > 1 ? moveN + ' families moved out' : moveLast.who + ' moved out', true); moveN = 0; moveT = null; }, 1500);
}
// the end of each day: the books, then on to the next day
function daySummary(ev) {
  const s = ev.sum, row = (k, v, cls = '') => `<span class="${cls}">${k}</span><b class="${cls}">${v}</b>`;
  $('dsTitle').textContent = 'DAY ' + ev.day;
  $('dsRows').innerHTML = row('Businesses', '+' + money(s.biz)) + row('Taxes', '+' + money(s.tax)) + (s.fines ? row('Fines', '+' + money(s.fines)) : '') + (s.upkeep ? row('Services', '-' + money(s.upkeep)) : '') + (s.spent ? row('Spent', '-' + money(s.spent)) : '')
    + (s.bonus ? row('Event bonus', '+' + money(s.bonus)) : '') + row('Total', (s.net >= 0 ? '+' : '') + money(s.net), 'tot') + row('Trips', fmt(s.trips)) + (s.late ? row('Late for work', s.late) : '') + wxLine() + (s.crashes ? row('Crashes', s.crashes) : '') + (s.skids ? row('Spun out in the rain', s.skids) : '') + (s.stops ? row('Traffic stops', s.stops) : '') + (s.arrests ? row('Arrests', s.arrests) : '') + row('People', fmt(s.people)) + moodRows(s.mood);
  S.daySpeed = S.speed || S.lastSpeed || 1; setSpeed(0); show('daySum', true); sound.coin(); save();
}
$('hud').addEventListener('click', () => $('hud').classList.toggle('open'));
$('dsGo').onclick = () => { show('daySum', false); setSpeed(S.daySpeed || 1); };

// ---------------- per frame drawing ----------------
const kinds = Object.keys(fleet);
// which set of models: 0 full detail, 1 the lighter copy, 2 the plain far boxes
function tierOf(x, y, z) { const p = camera.position, dx = x - p.x, dy = y - p.y, dz = z - p.z, d2 = dx * dx + dy * dy + dz * dz; return d2 > FAR_D * FAR_D ? 2 : d2 > NEAR_D * NEAR_D ? 1 : 0; }
const LOOK = c => c.type === 'car' ? (c.id % 3 === 0 ? 'hatch' : 'car') : c.type === 'suv' ? (c.id % 2 ? 'pickup' : 'suv') : c.type;
const flashes = [];   // emergency lights: [x, z, phase]
const beams = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), beamMat, Q.maxCars + 50); beams.count = 0; beams.frustumCulled = false; beams.renderOrder = 1; scene.add(beams);
// brake lights and blinkers: a small soft glow at each lit lamp, so they read at the normal zoom (the lamps alone are a pixel or two)
const flares = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), addGlow(new THREE.MeshBasicMaterial({ map: poolMat.map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })), 900);
flares.count = 0; flares.frustumCulled = false; flares.renderOrder = 3; scene.add(flares); flares.setColorAt(0, new THREE.Color());
const RED = new THREE.Color(1, .08, .04), AMBER = new THREE.Color(1, .5, .05);
let nFl = 0;
function flare(x, y, z, sz, c) {
  if (nFl >= 900) return;
  dummy.position.set(x, y, z); dummy.quaternion.copy(camera.quaternion); dummy.scale.set(sz, sz, sz); dummy.updateMatrix(); flares.setMatrixAt(nFl, dummy.matrix); flares.setColorAt(nFl++, c);
  dummy.quaternion.identity();
}
// a car's lit lamps: brake lights at the back, the blinker on its side front and back (flashing)
// Round 66: the glow's size follows how far the camera is from the car (it was set by the zoom alone, at least .9 m, so in
// a close view it was a red patch as big as the lamp's whole corner, poking out beside the car), and a brake light's glow
// fades out as the car turns its front to the camera (the lamp shines backwards; seen from in front, only the edges of the
// glow showed past the body, as red smears down its sides).
// Round 67: by day a brake light's glow was a round red ball about three times the lamp's size. Now by day it's about the
// lamp's own size (x.5) and faint (x.3); it grows back to round 66's at dusk and night (with uNight).
const RED_NOW = new THREE.Color();
function carFlares(x, y, z, hx, hz, len, w, brake, sig, t) {
  const P = camera.position, dc = Math.hypot(x - P.x, y - P.y, z - P.z) || 1;
  const sz = Math.max(.3, Math.min(2.4, dc * .009)), on = (t * 1.4) % 1 < .5, h = len / 2 + .05, sw = w / 2 - .3, rx = -hz, rz = hx;   // (rx, rz: to the right)
  const back = (-((P.x - x) * hx + (P.z - z) * hz) + Math.max(0, P.y - y) * .6) / dc, bk = Math.min(1, Math.max(0, (back + .15) / .5));   // (1 seen from behind or from well above, 0 from in front at street level)
  if (brake && bk > .02) { const nt = U.uNight.value; RED_NOW.copy(RED).multiplyScalar(.3 + .7 * nt); for (const sd of [-1, 1]) flare(x - hx * h + rx * sw * sd, y + .75, z - hz * h + rz * sw * sd, sz * bk * (.5 + .5 * nt), RED_NOW); }
  if (sig && on) { const sd = sig === 1 ? -1 : 1; for (const f of [h, -h]) flare(x + hx * f + rx * (w / 2 - .1) * sd, y + .7, z + hz * f + rz * (w / 2 - .1) * sd, sz * .8, AMBER);
    if (sig === 3) for (const f of [h, -h]) flare(x + hx * f - rx * (w / 2 - .1) * sd, y + .7, z + hz * f - rz * (w / 2 - .1) * sd, sz * .8, AMBER); }
}
let drawDt = .016, drawLast = 0, wheelA = null, closeV = null;
// test hook: a close-up from a set point (FT.closeCam), put on just before drawing
function closeUp() { if (closeV) { camera.position.set(closeV[0], closeV[1], closeV[2]); camera.lookAt(closeV[3], closeV[4], closeV[5]); if (camera.near !== .1) { camera.near = .1; camera.updateProjectionMatrix(); if (csm) csm.updateFrustums(); } } }
// only what's on screen is drawn: cars, parked cars and people outside the view (with a margin for their shadows and for
// the camera turning) are left out of the instance lists, which the graphics chip then doesn't have to draw at all
const viewF = new THREE.Frustum(), viewM = new THREE.Matrix4(), viewS = new THREE.Sphere();
let drawFrame = 0;
function viewSetup() { camera.updateMatrixWorld(); viewM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); viewF.setFromProjectionMatrix(viewM); drawFrame++; }
function inView(x, y, z, r) {
  const p = camera.position, d = Math.abs(x - p.x) + Math.abs(y - p.y) + Math.abs(z - p.z);
  viewS.center.set(x, y, z); viewS.radius = r + 10 + d * .05; return viewF.intersectsSphere(viewS);
}
function isFar(x, y, z) { const p = camera.position, dx = x - p.x, dy = y - p.y, dz = z - p.z; return dx * dx + dy * dy + dz * dz > FAR_D * FAR_D; }
// send only the part of an instance buffer that's in use (not all of it, every frame)
function sendInst(a, n, size) { if (n > 0) { a.addUpdateRange(0, n * size); a.needsUpdate = true; } }
// headlights: each driver switches on at their own point as it gets dark (some early, some late), and in the rain
const lightsOn = id => WX.rain > .3 || U.uNight.value > .08 + (((id * 2654435761) >>> 0) % 1000) / 1000 * .5;
// ---- car doors: the driver's door swings open where someone gets out at the kerb, then shuts behind them ----
const doorM = new THREE.InstancedMesh(new THREE.BoxGeometry(1.05, .75, .06).translate(.52, .72, 0), new THREE.MeshStandardMaterial({ color: 0x8a8d92, roughness: .35, metalness: .5 }), 40); doorM.count = 0; doorM.frustumCulled = false; scene.add(doorM);
function drawDoors() {
  let n = 0; const T = S.time;
  for (const d of life.doors || []) {
    const age = (T - d.t) / DAY * 24 * 60; if (age < 0 || age > 2.4) continue;   // (game minutes: open for about two)
    if (!d.heard && age > .3) { d.heard = 1; sound.door(d.x, d.z); }
    const open = age < .4 ? age / .4 : age > 2 ? (2.4 - age) / .4 : 1, sd = (d.side[0] - d.x) * -d.hz + (d.side[1] - d.z) * d.hx > 0 ? 1 : -1;
    const hx = d.x + d.hx * d.len * .14 - d.hz * sd * (d.w / 2), hz = d.z + d.hz * d.len * .14 + d.hx * sd * (d.w / 2), yaw = Math.atan2(-d.hz, d.hx) + Math.PI - sd * open * 1.05;
    dummy.position.set(hx, d.y, hz); dummy.rotation.set(0, yaw, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); doorM.setMatrixAt(n++, dummy.matrix); if (n >= 40) break;
  }
  doorM.count = n; doorM.instanceMatrix.needsUpdate = true;
}
// ---- driving in the rain: slower, longer gaps, headlights on; spray thrown up behind the wheels on a wet road, thicker
// the faster the car (a lorry or a bus a whole cloud of it), dragged along behind it and thinning out (weather.js) ----
const spray = makeSpray(Q.post ? 2400 : touch ? 900 : 1600); scene.add(spray.mesh);
const SPRAY_K = { truck: 1.6, bus: 1.7, semi: 1.9, fire: 1.5, ems: 1.2, police: 1, suv: 1.1 };
function tickSpray(dt) {
  const film = WX.film;
  if (dt > 0 && film > .08 && cam.dist < 450) {
    const R = Math.min(320, cam.dist * 1.6 + 40);
    for (const c of net.cars) {
      if (c.hide || c.type === 'bike' || (c.v || 0) < 4 || c._df !== drawFrame) continue;   // (on screen, moving)
      const dx = c.x - cam.x, dz = c.z - cam.z; if (dx * dx + dz * dz > R * R) continue;
      const b = SPRAY_K[c.type] || 1, v = c.v; c._spA = (c._spA || 0) + film * Math.min(1, ((v - 4) / 14) ** 1.2) * 14 * b * (1 + WX.pud * .6) * dt;
      let n = Math.floor(c._spA); if (!n) continue; c._spA -= n;
      const y = c.y || 0, rx = -c.hz, rz = c.hx, back = c.len * .33;
      while (n-- > 0) for (const sd of [-1, 1]) {
        const ox = c.x - c.hx * back + rx * sd * c.w * .44, oz = c.z - c.hz * back + rz * sd * c.w * .44, f = .3 + lrand() * .35, out = (.25 + lrand() * .8) * sd;
        spray.emit(ox, y + .35, oz, c.hx * v * f + rx * out + (lrand() - .5) * .8, .5 + lrand() * 1.2, c.hz * v * f + rz * out + (lrand() - .5) * .8,
          .8 + lrand() * .8 * b, .7 * b, (2 + lrand() * 1.4) * b, .24 + .16 * film);
      }
    }
  }
  spray.tick(dt);
}
// ---- the lights reflected in the wet road (weather.js): headlights (seen from in front), tail lights and brake lights
// (from behind), the street lights at night and the lit lamp of each traffic light, brightest in the puddles ----
const glints = makeGlints(Q.post ? 2600 : 1400, U); scene.add(glints.mesh);
function tickGlints() {
  glints.begin();
  if (Math.max(WX.film, WX.pud) < .02 || cam.dist > 750) { glints.end(); return; }
  const night = U.uNight.value, day = .3 + .7 * night, P = camera.position, R =   // (by day the sky outshines a lamp's reflection)
     Math.min(650, cam.dist * 2 + 80), R2 = R * R;
  for (const c of net.cars) {
    if (c.hide || c._df !== drawFrame || c.type === 'bike') continue;
    const dx = c.x - cam.x, dz = c.z - cam.z; if (dx * dx + dz * dz > R2) continue;
    const on = lightsOn(c.id), brake = c.brake && (c.v > .05 || !c.hold); if (!on && !brake) continue;
    const y = c.y || 0, vx = P.x - c.x, vz = P.z - c.z, vl = Math.hypot(vx, vz) || 1, face = (c.hx * vx + c.hz * vz) / vl, h = c.len / 2, sw = c.w / 2 - .32, rx = -c.hz, rz = c.hx;
    const hk = on ? Math.max(0, face * 1.3 + .15) * (.45 + night * 1.5) : 0, tk = ((on ? .3 + night * .45 : 0) + (brake ? 1 : 0)) * Math.max(0, .2 - face * 1.2);
    for (const sd of [-1, 1]) {
      if (hk > .01) glints.add(c.x + c.hx * h + rx * sw * sd, y + .68, c.z + c.hz * h + rz * sw * sd, y, 1, .9, .74, hk * day);
      if (tk > .01) glints.add(c.x - c.hx * h + rx * sw * sd, y + .82, c.z - c.hz * h + rz * sw * sd, y, 1, .07, .03, tk * day);
    }
  }
  const H = night > .08 && lampsG && lampsG.userData.heads;
  if (H) for (const q of H) { const dx = q[0] - cam.x, dz = q[1] - cam.z; if (dx * dx + dz * dz > R2 || !inView(q[0], 3, q[1], 9)) continue; glints.add(q[0], 7.15, q[1], 0, 1, .76, .46, night * .85); }
  if (lampMesh && lampMesh.instanceColor) { const C = lampMesh.instanceColor.array;
    for (let i = 0; i < sigLamps.length; i++) { const q = sigLamps[i], r = C[i * 3], g = C[i * 3 + 1], b = C[i * 3 + 2]; if (Math.max(r, g, b) < .5) continue;
      const dx = q.x - cam.x, dz = q.z - cam.z; if (dx * dx + dz * dz > R2 || !inView(q.x, q.y, q.z, 4)) continue; glints.add(q.x, q.y, q.z, 0, r, g, b, (.55 + night * .6) * day); } }
  glints.end();
}
// ---- birds: turkey vultures circling high over the countryside in the daytime; a flock of grackles wheeling round town that
// comes down to the power lines at dusk and sits there in a row ----
const birdGeo = (() => {   // a body and two wings; the wings' tips carry y = 1 so the flap is a scale on y
  const g = new THREE.BufferGeometry(), P = [0, 0, -.12, .45, 0, 0, 0, 0, .12,   -.1, 0, 0, .1, 1, -1, .2, 0, 0,   -.1, 0, 0, .2, 0, 0, .1, 1, 1];
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals(); return g;
})();
const birdMat = new THREE.MeshBasicMaterial({ color: 0x141210, side: THREE.DoubleSide });
const VULT = 8, GRACK = 40, birdM = new THREE.InstancedMesh(birdGeo, birdMat, VULT + GRACK); birdM.frustumCulled = false; scene.add(birdM);
const vultures = Array.from({ length: VULT }, (_, i) => ({ cx: (hsh(i, 1) - .5) * 2400, cz: (hsh(i, 2) - .5) * 2400, r: 40 + hsh(i, 3) * 60, h: 70 + hsh(i, 4) * 80, a: hsh(i, 5) * 6.28, w: .12 + hsh(i, 6) * .08 }));
const flock = { x: 0, z: 0, tx: 0, tz: 0, t: 0, birds: Array.from({ length: GRACK }, (_, i) => ({ x: 0, y: 20, z: 0, vx: 0, vy: 0, vz: 0, ph: hsh(i, 9) * 6, o: [(hsh(i, 10) - .5) * 14, (hsh(i, 11) - .5) * 5, (hsh(i, 12) - .5) * 14] })) };
function tickBirds(dt, t) {
  if (dt <= 0) return;
  const hour = (S.time / DAY * 24) % 24, day = hour > 7 && hour < 19.5 && WX.rain < .4, roost = hour > 18.6 || hour < 7.2;
  let n = 0;
  // vultures: wide slow circles on the thermals, wings held in a shallow V, a little rocking
  for (const v of vultures) { if (!day) break; v.a += dt * v.w * 4; const x = v.cx + Math.cos(v.a) * v.r, z = v.cz + Math.sin(v.a) * v.r;
    dummy.position.set(x, v.h + Math.sin(v.a * 2) * 3, z); dummy.rotation.set(Math.sin(t * .7 + v.a) * .15, -v.a - Math.PI / 2, 0); dummy.scale.set(1.8, .35, 1.8); dummy.updateMatrix(); birdM.setMatrixAt(n++, dummy.matrix); }
  // grackles: the flock moves between spots in town (trees, lot lights); at dusk they settle along a power line
  const W = sceneryG && sceneryG.userData.wireList; flock.t -= dt;
  if (flock.t < 0) { flock.t = 15 + Math.random() * 25;
    if (roost && W && W.length) { const w = W[Math.floor(hsh(Math.floor(S.time / DAY), 3) * W.length)]; flock.tx = w[0]; flock.tz = w[1]; flock.wire = w; }
    else { const T = city.trees.concat(sceneryG ? sceneryG.userData.trees : []); const q = T[Math.floor(Math.random() * T.length)]; if (q) { flock.tx = q[0]; flock.tz = q[1]; } flock.wire = null; } }
  flock.x += (flock.tx - flock.x) * Math.min(1, dt * .25); flock.z += (flock.tz - flock.z) * Math.min(1, dt * .25);
  const there = Math.hypot(flock.tx - flock.x, flock.tz - flock.z) < 3;
  flock.birds.forEach((b, i) => {
    let gx, gy, gz;
    if (there && flock.wire) { const w = flock.wire, f = (i + .5) / GRACK; gx = w[0] + (w[2] - w[0]) * f; gz = w[1] + (w[3] - w[1]) * f; gy = 9.06 - Math.sin(f * Math.PI) * .7 + .08; }   // in a row on the wire
    else { gx = flock.x + b.o[0] + Math.sin(t * .9 + i) * 4; gy = (there ? 9 : 16) + b.o[1] + Math.sin(t * 1.3 + i * .7) * 2; gz = flock.z + b.o[2] + Math.cos(t * .8 + i * 1.3) * 4; }
    const k = Math.min(1, dt * 1.6); b.vx += ((gx - b.x) * 2 - b.vx) * k; b.vy += ((gy - b.y) * 2 - b.vy) * k; b.vz += ((gz - b.z) * 2 - b.vz) * k;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; const sp = Math.hypot(b.vx, b.vz), perched = sp < .4 && there && flock.wire;
    b.ph += dt * (perched ? 0 : 18);
    dummy.position.set(b.x, b.y, b.z); dummy.rotation.set(0, perched ? Math.atan2(-(flock.wire[3] - flock.wire[1]), flock.wire[2] - flock.wire[0]) + Math.PI / 2 : Math.atan2(-b.vz, b.vx), 0);
    dummy.scale.set(.3, perched ? -.1 : Math.sin(b.ph) * .32, .3); dummy.updateMatrix(); birdM.setMatrixAt(n++, dummy.matrix);
  });
  dummy.scale.set(1, 1, 1); birdM.count = cam.dist < 900 ? n : 0; birdM.instanceMatrix.needsUpdate = true;
}
// ---- skid marks: dark tyre marks laid down when a car brakes hard (or swerves), fading over a few game hours ----
const SKID_N = 1500, skidMat = new THREE.MeshBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: .55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
const skidM = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, .22).rotateX(-Math.PI / 2), skidMat, SKID_N); skidM.count = 0; skidM.frustumCulled = false; scene.add(skidM);
let skidI = 0;
function skidAt(c, x, z, yaw, len) { const i = skidI++ % SKID_N; dummy.position.set(x, .052, z); dummy.rotation.set(0, yaw, 0); dummy.scale.set(len, 1, 1); dummy.updateMatrix(); skidM.setMatrixAt(i, dummy.matrix); skidM.count = Math.min(SKID_N, Math.max(skidM.count, i + 1)); skidM.instanceMatrix.needsUpdate = true; dummy.scale.set(1, 1, 1); }
function skids(c) {
  if (!c.v || c.hide) return;
  const hard = (c._acc || 0) < -4.2 && c.v > 4, swerve = Math.abs(c._lat || 0) > 4.8;
  if (!hard && !swerve) { c._skP = null; return; }
  const w = (c.w || 1.9) / 2 - .25, rx = c.x - c.hx * c.len * .3, rz = c.z - c.hz * c.len * .3, yaw = Math.atan2(-c.hz, c.hx);
  if (c._skP && Math.hypot(rx - c._skP[0], rz - c._skP[1]) > .6) {
    const dx = rx - c._skP[0], dz = rz - c._skP[1], L = Math.hypot(dx, dz), mx = (rx + c._skP[0]) / 2, mz = (rz + c._skP[1]) / 2, a = Math.atan2(-dz, dx);
    for (const sd of [-1, 1]) skidAt(c, mx - c.hz * w * sd, mz + c.hx * w * sd, a, L + .1);
    c._skP = [rx, rz];
  } else if (!c._skP) c._skP = [rx, rz];
  void yaw;
}
// ---- crash debris: broken glass and bits of trim on the road round a crash, swept up when it's cleared ----
let debrisM = null, debrisKey = '';
function drawDebris() {
  const cr = net.cars.filter(c => c.crashed && !c.hide), key = cr.map(c => c.id).join();
  if (key === debrisKey) return; debrisKey = key;
  if (debrisM) { scene.remove(debrisM); debrisM.dispose(); debrisM = null; } if (!cr.length) return;
  const L = []; for (const c of cr) for (let k = 0; k < 22; k++) { const a = hsh(c.id, k) * 6.28, r = .5 + hsh(c.id, k + 50) * 3.2; L.push([c.x + c.hx * c.len * .45 + Math.cos(a) * r, c.z + c.hz * c.len * .45 + Math.sin(a) * r, hsh(c.id, k + 90) * 6, k % 4]); }
  for (const c of cr) for (const sd of [-1, 1]) skidAt(c, c.x - c.hx * 4 - c.hz * .7 * sd, c.z - c.hz * 4 + c.hx * .7 * sd, Math.atan2(-c.hz, c.hx) + sd * .08, 6);   // the marks where they tried to stop
  debrisM = new THREE.InstancedMesh(new THREE.BoxGeometry(.12, .02, .09), new THREE.MeshStandardMaterial({ roughness: .2, metalness: .3 }), L.length);
  L.forEach((q, i) => { dummy.position.set(q[0], .06, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.set(1 + q[3] * .6, 1, 1 + (q[3] % 2) * .8); dummy.updateMatrix(); debrisM.setMatrixAt(i, dummy.matrix); debrisM.setColorAt(i, q[3] === 0 ? col.setRGB(.15, .15, .16) : q[3] === 1 ? col.setRGB(.8, .2, .1) : col.setRGB(.75, .85, .9)); });
  dummy.scale.set(1, 1, 1); scene.add(debrisM);
}
// ---- the suspension (looks only, on top of the driving): each vehicle sits on springs. The body leans out of a turn by the
// sideways pull (speed x how fast it turns), the nose dips when it brakes (more when it brakes hard), the tail squats when it
// pulls away, and it rides up and bounces over speed humps and the railroad crossing panels. Trucks, buses and semis sit on
// softer, slower springs: they lean more, the load comes on later and they wallow a little longer.
// w = spring speed (rad/s), z = damping, roll / dip / squat = lean (rad) per m/s² of sideways pull / braking / pulling away,
// f = how quickly the weight shifts (1/s), max = the most it ever leans
const SUSP = {
  car: { w: 9, z: .42, roll: .010, dip: .0075, squat: .0055, f: 7, max: .06 },
  police: { w: 9.5, z: .45, roll: .009, dip: .007, squat: .005, f: 7.5, max: .06 },
  suv: { w: 7.8, z: .4, roll: .013, dip: .0085, squat: .006, f: 6, max: .07 },
  van: { w: 7.2, z: .4, roll: .014, dip: .0085, squat: .006, f: 5.5, max: .07 },
  ems: { w: 6.2, z: .38, roll: .016, dip: .009, squat: .0065, f: 4.5, max: .075 },
  truck: { w: 5.6, z: .36, roll: .019, dip: .010, squat: .0075, f: 3.5, max: .08 },
  fire: { w: 5.2, z: .36, roll: .019, dip: .010, squat: .0075, f: 3.2, max: .08 },
  bus: { w: 4.8, z: .34, roll: .022, dip: .011, squat: .008, f: 3, max: .085 },
  semi: { w: 4.4, z: .34, roll: .020, dip: .010, squat: .0075, f: 2.5, max: .08 },
};
// how far the road is raised under (x, z) by a railroad crossing on edge e: concrete panels .19 m up between the rails,
// asphalt ramps down to a small lip either side (as rail.js lays them)
function railBump(e, x, z) {
  if (!railG || !e) return 0;
  for (const r of railG.crossings) {
    if (r.e !== e) continue;
    const d = Math.abs((x - r.x) * -r.uz + (z - r.z) * r.ux);
    if (d < 1.65) return .19; if (d < 3.6) return .03 + .16 * (3.6 - d) / 1.95; if (d < 3.8) return .03;
  }
  return 0;
}
function suspend(c, dt, lat, acc) {
  const K = SUSP[c.type] || SUSP.car, semi = c.type === 'semi';
  // the road under the front and back axles: the sim's own height and slope (ramps, humps) plus the crossing panels
  const wb = semi ? 4 : c.len * .6, mid = semi ? c.len * .5 - 3 : 0, mx = c.x + c.hx * mid, mz = c.z + c.hz * mid, ed = c.lane && c.lane.edge;
  let bf = 0, br = 0;
  if (ed && railG && railG.crossings.length) { bf = railBump(ed, mx + c.hx * wb / 2, mz + c.hz * wb / 2); br = railBump(ed, mx - c.hx * wb / 2, mz - c.hz * wb / 2);
    const on = bf > 0 || br > 0;
    if (on && !c._onRail && cam.dist < 260 && c.v > 2) sound.thump(Math.min(1, 140 / (cam.dist + Math.hypot(c.x - cam.x, c.z - cam.z))), c.type !== 'car' && c.type !== 'police' && c.type !== 'suv');
    c._onRail = on; }
  const ry = (c.y || 0) + (bf + br) / 2, rp = (c.pitch || 0) + Math.atan2(bf - br, wb);
  let B = c._sus;
  if (!B || Math.abs(B.ry - ry) > 1.5) B = c._sus = { y: ry, yv: 0, ry, p: rp, pv: 0, rp, r: 0, rv: 0, lp: 0, lr: 0 };   // (new, or jumped: start level on the road)
  if (dt <= 0) return;
  const ryv = (ry - B.ry) / dt, rpv = (rp - B.rp) / dt; B.ry = ry; B.rp = rp;
  // the weight shifting: braking (and hard braking more), pulling away, sideways pull in a turn, coming on at the vehicle's pace
  const brake = Math.min(0, acc), lp = Math.max(-K.max, Math.min(K.max, brake * K.dip + Math.min(0, acc + 3) * K.dip * .8 + Math.max(0, acc) * K.squat));
  const lr = Math.max(-K.max, Math.min(K.max, lat * K.roll * (.6 + .4 * Math.min(1, (c.v || 0) / 12))));
  const n = Math.min(12, Math.ceil(dt / .016)), h = dt / n, w2 = K.w * K.w, d2 = 2 * K.z * K.w;
  for (let k = 0; k < n; k++) {
    const fk = Math.min(1, h * K.f); B.lp += (lp - B.lp) * fk; B.lr += (lr - B.lr) * fk;
    // springs: the body follows the road (and the leaning load), overshooting a little and settling
    B.yv += (w2 * (ry - B.y) + d2 * (ryv - B.yv)) * h; B.y += B.yv * h;
    B.pv += (w2 * (rp + B.lp - B.p) + d2 * (rpv - B.pv)) * h; B.p += B.pv * h;
    B.rv += (w2 * (B.lr - B.r) - d2 * B.rv) * h; B.r += B.rv * h;
  }
  B.y = ry + Math.max(-.05, Math.min(.08, B.y - ry));   // (never sinks far into the road or floats off it)
}
// wipers: on once it rains, every driver at their own pace; a sweep up the glass and back (a little quicker in a downpour),
// with a pause between sweeps in a drizzle (intermittent). For the shader (aWheel.z): the share of each cycle spent
// sweeping (x 100, the whole part) + how far through the cycle it is; 0 = off (parked along the bottom of the glass)
let wipeT = 0;
function wiperPhase(c) {
  const r = WX.rain; if (r < .04 || c.crashed) return 0;
  const h = ((c.id * 2654435761) >>> 0) / 4294967296, sw = (1.12 - .25 * Math.min(1, r * 1.6)) * (.92 + .16 * h), rest = r < .25 ? (.25 - r) * 16 * (.7 + .6 * h) : .12, C = sw + rest;
  return Math.max(1, Math.min(99, Math.floor(sw / C * 100))) + ((wipeT + h * 37) % C) / C;
}
// the blade's angle up the glass (radians), as the shader works it out
function wiperAngle(c) { const p = wiperPhase(c), f = Math.floor(p) / 100, u = f > 0 ? (p % 1) / f : 2; return u < 1 ? .81 - .81 * Math.cos(u * 6.2832) : 0; }
function drawCars() {
  { const t = performance.now() / 1000; drawDt = Math.max(.005, Math.min(.2, t - drawLast)); drawLast = t; }
  dummy.scale.set(1, 1, 1);   // (start clean: other drawing may leave a scale behind)
  const cnt = {}, cntM = {}, cntF = {}; for (const k of kinds) cnt[k] = cntM[k] = cntF[k] = 0; const FLS = [fleet, fleetMid, fleetFar], CNS = [cnt, cntM, cntF]; nFl = 0; const ft = performance.now() / 1000;
  wipeT = (wipeT + Math.min(.4, drawDt * (titleUp ? 1 : S.over ? 0 : S.speed))) % 1e4;   // (the wipers keep game time, like the bodies)
  const lit = beamMat.opacity > .02 || WX.rain > .3; let nb = 0;   // (headlights on in the rain too)
  flashes.length = 0; let nBlob = 0;
  viewSetup(); FAR_D = Math.max(500, canvas.height * .85); NEAR_D = Math.max(45, canvas.height * .1); riders.length = 0;
  for (const c of net.cars) {
    if (c.hide) continue;   // (still in its parking stall: the parked copy is drawn below)
    if (c.siren || c.lights) flashes.push([c.x, c.z, c.id]);
    if (c.type === 'bus') { const dw = c.dwell !== undefined; if (dw && !c._dw) sound.hiss(c.x, c.z); c._dw = dw; }
    if (!inView(c.x, c.y || 0, c.z, c.type === 'semi' ? 18 : c.len * .5 + 2)) continue;
    if (c.type === 'bike') {   // a cyclist in the road: drawn like the people riding on the sidewalk (a person on a bicycle), no car shadow under them
      c._ph = ((c._ph || 0) + (c.v || 0) * drawDt * 2.6) % 1e4;
      riders.push({ _q: [c.x, c.z, c.hx, c.hz], _y: c.y || 0, pid: c.pid || -(500000 + c.id), kind: 'bike', ph: c._ph, dodge: 0 });
      if (lit && lightsOn(c.id)) { const f = c.len / 2 + 2.5; dummy.position.set(c.x + c.hx * f, (c.y || 0) + .1, c.z + c.hz * f); dummy.rotation.set(0, Math.atan2(-c.hz, c.hx), 0); dummy.scale.set(5, 1, 1.8); dummy.updateMatrix(); beams.setMatrixAt(nb++, dummy.matrix); dummy.scale.set(1, 1, 1); }
      continue;
    }
    const tr = tierOf(c.x, c.y || 0, c.z), FL = FLS[tr], CN = CNS[tr];
    const look = LOOK(c), m = FL[look], i = CN[look]++; if (i >= m.instanceMatrix.count) continue;
    const yaw = Math.atan2(-c.hz, c.hx) + (c.spin || 0);
    if (c._df !== drawFrame - 1) { c._hd = yaw; c._v0 = c.v || 0; c._lat = c._acc = c._st = 0; c._skP = null; c._tr = undefined; c._sus = null; }   // (back in view: start the body still, the trailer straight)
    c._df = drawFrame;
    const sp = titleUp ? 1 : S.over ? 0 : S.speed, sdt = Math.min(.4, drawDt * sp);   // (the body moves in game time: frozen while paused, quicker at 2x/4x)
    // turning: how fast the heading swings, times speed = sideways pull; on the banked main roads the car tilts with the road into the bend
    { const hp = c._hd ?? yaw; let dy = yaw - hp; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); c._hd = yaw; const yr = sp ? dy / Math.max(1e-3, drawDt * sp) : 0, lat = Math.max(-6, Math.min(6, yr * (c.v || 0)));
      const acc = sp ? Math.max(-8, Math.min(4, ((c.v || 0) - (c._v0 ?? c.v ?? 0)) / Math.max(1e-3, drawDt * sp))) : 0; c._v0 = c.v || 0;
      if (sp) { c._lat = (c._lat || 0) + (lat - (c._lat || 0)) * Math.min(1, drawDt * 4); c._acc = (c._acc || 0) + (acc - (c._acc || 0)) * Math.min(1, drawDt * 6); }
      const big = c.lane && c.lane.edge && (c.lane.edge.kind === 'avenue' || (c.lane.edge.nl || 1) > 1); c._bank = big ? -c._lat * .006 : 0;
      suspend(c, sdt, c.crashed || c.hold ? 0 : lat, c.crashed || c.hold ? 0 : acc);
      // the wheels roll with the distance driven; the front ones steer by how fast the car is turning
      c._roll = ((c._roll || 0) + (c.v || 0) * drawDt / (c.type === 'bus' || c.type === 'truck' ? .5 : .36)) % 6.2832;
      const wb = c.len * .6, st = Math.max(-.55, Math.min(.55, Math.atan(yr * wb / Math.max(1.5, c.v || 0)))); if (sp) c._st = (c._st || 0) + (st - (c._st || 0)) * Math.min(1, drawDt * 8);
      wheelA = m.geometry.attributes.aWheel; if (wheelA) wheelA.setXYZ(i, c._roll, -c._st, tr === 0 ? wiperPhase(c) : 0); }
    const B = c._sus, cy = B.y;
    dummy.rotation.order = 'YZX'; dummy.position.set(c.x, cy, c.z); dummy.rotation.set((c._bank || 0) + B.r, yaw, (c.crashed ? .02 : 0) + B.p); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); dummy.rotation.order = 'XYZ';
    skids(c);
    if (nBlob < carBlobs.instanceMatrix.count) { dummy.position.set(c.x, (c.y || 0) + .2, c.z); dummy.scale.set(c.len + 1.4, 1, c.w + 1.3); dummy.updateMatrix(); carBlobs.setMatrixAt(nBlob++, dummy.matrix); dummy.position.set(c.x, cy, c.z); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); }
    if (c.type === 'semi') {   // a semi: the tractor follows the road at the front, the trailer pivots on the fifth wheel and trails behind
      const g = net.posAt(c, c.s - c.len * .02), fx = g[0] - g[3] * (c.lat || 0), fz = g[1] + g[2] * (c.lat || 0), th = Math.atan2(-g[3], g[2]);
      const kx = fx - g[2] * 4.3, kz = fz - g[3] * 4.3;
      if (c._tr === undefined || Math.hypot(c._tr[0] - kx, c._tr[1] - kz) > 30) c._tr = [kx - g[2] * 12, kz - g[3] * 12];
      let tx = kx - c._tr[0], tz = kz - c._tr[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl; c._tr = [kx - tx * 12, kz - tz * 12];
      dummy.rotation.order = 'YZX'; dummy.position.set(kx, cy, kz); dummy.rotation.set((c._bank || 0) + B.r, th, B.p); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
      const tm = FL.trailer, ti = CN.trailer++; if (ti < tm.instanceMatrix.count) { dummy.rotation.set((c._bank || 0) + B.r * 1.15, Math.atan2(-tz, tx), (c.pitch || 0) + (B.p - (c.pitch || 0)) * .35); dummy.updateMatrix(); tm.setMatrixAt(ti, dummy.matrix); tm.setColorAt(ti, col.setRGB(1, 1, 1)); tm.geometry.attributes.aBrake.array[ti] = c.brake + 2 * (c.sig || 0); if (tm.geometry.attributes.aWheel) tm.geometry.attributes.aWheel.setXYZ(ti, c._roll || 0, 0, 0); }
      dummy.rotation.order = 'XYZ';
      m.setColorAt(i, carColor(c.color, col)); m.geometry.attributes.aBrake.array[i] = c.brake + 2 * (c.sig || 0) + (lightsOn(c.id) ? 64 : 0);
      if (lit) { const f = 4.5 + 6.5; dummy.position.set(kx + g[2] * f, cy + .1, kz + g[3] * f); dummy.rotation.set(0, th, 0); dummy.scale.set(13, 1, 7.5); dummy.updateMatrix(); beams.setMatrixAt(nb++, dummy.matrix); dummy.scale.set(1, 1, 1); }
      continue;
    }
    m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, c.type === 'bus' ? col.setRGB(.96, .6, .03, THREE.SRGBColorSpace) : c.type === 'police' || c.type === 'ems' || c.type === 'fire' ? col.setRGB(1, 1, 1) : c.type === 'truck' ? carColor((c.color * 3) % 1, col) : carColor(c.color, col));
    m.geometry.attributes.aBrake.array[i] = c.brake + 2 * (c.sig || 0) + (c.siren || c.lights ? 8 : 0) + (lightsOn(c.id) ? 64 : 0);
    if (c.brake || c.sig) carFlares(c.x, cy, c.z, c.hx, c.hz, c.len, c.w, c.brake && c.v > .05 || c.brake && !c.hold, c.sig, ft);
    if (lit && lightsOn(c.id)) { const bk = c.type === 'bike', f = c.len / 2 + (bk ? 2.5 : 6.5); dummy.position.set(c.x + c.hx * f, cy + .1, c.z + c.hz * f); dummy.scale.set(bk ? 5 : 13, 1, bk ? 1.8 : 7.5); dummy.updateMatrix(); beams.setMatrixAt(nb++, dummy.matrix); }
  }
  // cars in the parking lots: parked, pulling in, backing out
  const pk = life.park, putCar = (type, id, color, x, z, yaw, brake) => {
    if (!inView(x, 0, z, 4)) return;
    const tr = tierOf(x, 0, z), look = LOOK({ type, id }), m = FLS[tr][look]; if (!m) return; const i = CNS[tr][look]++; if (i >= m.instanceMatrix.count) return;
    dummy.position.set(x, 0, z); dummy.rotation.set(0, yaw, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, type === 'bus' ? col.setRGB(.96, .6, .03, THREE.SRGBColorSpace) : type === 'truck' ? carColor((color * 3) % 1, col) : carColor(color, col)); m.geometry.attributes.aBrake.array[i] = brake; if (m.geometry.attributes.aWheel) m.geometry.attributes.aWheel.setXYZ(i, 0, 0, 0);
    if (nBlob < carBlobs.instanceMatrix.count) { dummy.position.set(x, .2, z); dummy.scale.set(5.6, 1, 3); dummy.updateMatrix(); carBlobs.setMatrixAt(nBlob++, dummy.matrix); dummy.scale.set(1, 1, 1); }
  };
  for (const sp of pk.parked.values()) if (!sp.moving) putCar(sp.type, sp.id, sp.color, sp.x, sp.z, sp.yaw, 0);
  for (const mv of pk.movers) {
    if (mv.wait > 0) { const sp = pk.parked.get(mv.k); if (sp) putCar(sp.type, sp.id, sp.color, sp.x, sp.z, sp.yaw, 0); continue; }
    const q = pk.pose(mv), lg = mv.legs && mv.legs[mv.li]; putCar(mv.type, mv.id, mv.color, q[0], q[1], q[2], (mv.v < 1.2 ? 1 : 0) + 2 * (mv.sig || 0) + (lg && lg.rev ? 32 : 0) + (lightsOn(mv.id) ? 64 : 0));   // (white reversing lights while backing)
    if (mv.v < 1.2 || mv.sig) carFlares(q[0], 0, q[1], Math.cos(q[2]), -Math.sin(q[2]), 4.6, 1.9, mv.v < 1.2, mv.sig || 0, ft);
  }
  // police parked out of sight at their spots, watching the traffic
  for (const u of law.units) {
    if (u.state !== 'hide' || !u.spot || !inView(u.spot.x, 0, u.spot.z, 4)) continue; const tr = tierOf(u.spot.x, 0, u.spot.z), m = FLS[tr].police, i = CNS[tr].police++; if (i >= m.instanceMatrix.count) continue;
    dummy.position.set(u.spot.x, 0, u.spot.z); dummy.rotation.set(0, u.spot.yaw, 0); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, col.setRGB(1, 1, 1)); m.geometry.attributes.aBrake.array[i] = 0; if (m.geometry.attributes.aWheel) m.geometry.attributes.aWheel.setXYZ(i, 0, 0, 0);
  }
  for (const v of evCars) putCar(v[0], v[1], v[2], v[3], v[4], v[5], v[6]);   // (the town's events: work trucks, the parade)
  for (const [FL, CN] of [[fleet, cnt], [fleetMid, cntM], [fleetFar, cntF]]) for (const k of kinds) { const m = FL[k], n = Math.min(CN[k], m.instanceMatrix.count), A = m.geometry.attributes; m.count = n; if (A.aWheel) sendInst(A.aWheel, n, 3); sendInst(m.instanceMatrix, n, 16); if (m.instanceColor) sendInst(m.instanceColor, n, 3); sendInst(A.aBrake, n, 1); }
  carBlobs.count = nBlob; sendInst(carBlobs.instanceMatrix, nBlob, 16);
  flares.count = nFl; sendInst(flares.instanceMatrix, nFl, 16); if (flares.instanceColor) sendInst(flares.instanceColor, nFl, 3);
  beams.count = nb; beams.visible = lit; sendInst(beams.instanceMatrix, nb, 16);
}
// people on foot: everyone you see walking is someone in the town (or a visitor), going somewhere
const PED_MAX = Math.max(1, Q.peds);
// what some walkers bring along: a dog, a stroller, a bike, shopping bags, a cane (x forward, like the people)
const EXTRA = (() => {
  const P = (g, rgb) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length / 3; i++) c.set(rgb, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  const W = [1, 1, 1], D = [.12, .12, .13], S = [.55, .56, .58];
  const dog = mergeGeometries([P(new THREE.BoxGeometry(.55, .22, .2).translate(0, .36, 0), W), P(new THREE.BoxGeometry(.2, .18, .16).translate(.36, .5, 0), W), P(new THREE.BoxGeometry(.12, .08, .1).translate(.5, .46, 0), D),
    ...[[.2, .07], [.2, -.07], [-.2, .07], [-.2, -.07]].map(([a, b]) => P(new THREE.BoxGeometry(.06, .27, .06).translate(a, .13, b), W)), P(new THREE.BoxGeometry(.2, .04, .04).rotateZ(.6).translate(-.33, .48, 0), W)]);
  const stroller = mergeGeometries([P(new THREE.BoxGeometry(.7, .38, .45).translate(.75, .62, 0), [.15, .2, .32]), P(new THREE.SphereGeometry(.3, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, .9, .8).rotateZ(Math.PI / 2).translate(.95, .7, 0), [.12, .15, .25]),
    ...[[.5, .2], [.5, -.2], [1.0, .2], [1.0, -.2]].map(([a, b]) => P(new THREE.CylinderGeometry(.1, .1, .04, 8).rotateX(Math.PI / 2).translate(a, .1, b), D)), P(new THREE.BoxGeometry(.5, .04, .04).rotateZ(.9).translate(.3, .82, .2), S), P(new THREE.BoxGeometry(.5, .04, .04).rotateZ(.9).translate(.3, .82, -.2), S), P(new THREE.BoxGeometry(.04, .04, .44).translate(.17, 1.0, 0), D)]);
  const bike = mergeGeometries([P(new THREE.TorusGeometry(.3, .03, 4, 14).translate(.5, .3, 0), D), P(new THREE.TorusGeometry(.3, .03, 4, 14).translate(-.5, .3, 0), D), P(new THREE.BoxGeometry(1, .05, .05).translate(0, .55, 0), [.75, .12, .12]), P(new THREE.BoxGeometry(.05, .5, .05).rotateZ(-.3).translate(-.18, .45, 0), [.75, .12, .12]), P(new THREE.BoxGeometry(.05, .5, .05).rotateZ(.25).translate(.42, .5, 0), [.75, .12, .12]), P(new THREE.BoxGeometry(.05, .05, .5).translate(.48, .78, 0), D), P(new THREE.BoxGeometry(.22, .05, .12).translate(-.2, .74, 0), D)]);
  const bags = mergeGeometries([P(new THREE.BoxGeometry(.24, .3, .14).translate(.02, .72, .32), [.86, .8, .66]), P(new THREE.BoxGeometry(.22, .28, .13).translate(.02, .72, -.32), [.92, .92, .9])]);
  const cane = P(new THREE.CylinderGeometry(.018, .018, .95, 5).rotateZ(-.15).translate(.3, .48, .3), [.3, .22, .15]);
  return { dog, stroller, bike, bags, cane };
})();
const extraMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .7 });
const extras = {}; for (const [k, g] of Object.entries(EXTRA)) { const m = new THREE.InstancedMesh(g, extraMat, Math.max(1, Math.ceil(Q.peds / 4))); m.count = 0; m.frustumCulled = false; m.castShadow = Q.shadows > 1; if (k === 'dog') m.setColorAt(0, col.setRGB(1, 1, 1)); scene.add(m); extras[k] = m; }
const DOGS = [[.45, .3, .16], [.08, .07, .06], [.82, .62, .3], [.9, .88, .82], [.55, .4, .28]];
const pedGrid = new Map(), pedM4 = new THREE.Matrix4(), riders = [];
function updatePeds(dt) {
  let n = 0, nn = 0; const ne = {}, nearP = Math.max(30, canvas.height * .06);   // (near: a person about 40 pixels tall or more) for (const k in extras) ne[k] = 0;
  // people passing each other on the sidewalk step aside (to their right)
  pedGrid.clear();
  for (const w of life.walkers) { const q = walkPos(w); w._q = q; const k = Math.floor(q[0] / 2) * 100003 + Math.floor(q[1] / 2); let L = pedGrid.get(k); if (!L) pedGrid.set(k, L = []); L.push(w); }
  for (const w of life.walkers) {
    const [x, z, hx, hz] = w._q; let want = 0;
    if (!(w.xs && w.xs[w.xi] && w.xs[w.xi].go && w.s >= w.xs[w.xi].s0)) for (let i = -1; i <= 1 && !want; i++) for (let j = -1; j <= 1 && !want; j++) {
      const L = pedGrid.get((Math.floor(x / 2) + i) * 100003 + Math.floor(z / 2) + j); if (L) for (const o of L) { if (o === w) continue; const dx = o._q[0] - x, dz = o._q[1] - z, d = Math.hypot(dx, dz); if (d < 1.6 && dx * hx + dz * hz > -.2 && hx * o._q[2] + hz * o._q[3] < .3) { want = .42; break; } }
    }
    w.dodge = (w.dodge || 0) + (want - (w.dodge || 0)) * Math.min(1, dt * 3);
  }
  for (const w of riders.length || evPeds.length ? life.walkers.concat(riders, evPeds) : life.walkers) {
    if (n >= PED_MAX) break;
    if (!inView(w._q[0], 1, w._q[1], 2)) continue;
    const [x0, z0, hx, hz] = w._q, p = life.person(w.pid), id = Math.abs(w.pid), dg = w.dodge || 0, x = x0 - hz * dg, z = z0 + hx * dg, y0 = w._y || 0;
    const h = p && p.kid ? .72 + hsh(id, 1) * .12 : .92 + hsh(id, 1) * .14, yaw = Math.atan2(-hz, hx), bike = w.kind === 'bike';
    dummy.position.set(x, y0 + .16 + (bike ? .32 : Math.abs(Math.sin(w.ph)) * (w.kind === 'jog' ? .08 : .035)), z); dummy.rotation.set(0, yaw, w.kind === 'jog' ? -.14 : w.kind === 'cane' ? -.08 : 0); dummy.scale.setScalar(h); dummy.updateMatrix();
    if (w.kind && extras[w.kind] && ne[w.kind] < extras[w.kind].instanceMatrix.count) {
      const m = extras[w.kind], k = ne[w.kind]++;
      if (w.kind === 'dog') { const ds = .8 + hsh(id, 9) * .5; dummy.position.set(x + hx * .6 - hz * .55, .16 + Math.abs(Math.sin(w.ph * 1.6)) * .03, z + hz * .6 + hx * .55); dummy.rotation.set(0, yaw, 0); dummy.scale.setScalar(ds); dummy.updateMatrix(); m.setMatrixAt(k, dummy.matrix); const c = DOGS[Math.floor(hsh(id, 10) * DOGS.length)]; m.setColorAt(k, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace));
        dummy.position.set(x, .16 + Math.abs(Math.sin(w.ph)) * .035, z); dummy.rotation.set(0, yaw, 0); dummy.scale.setScalar(h); dummy.updateMatrix(); }
      else { const ms = pedM4.copy(dummy.matrix); if (bike) { dummy.position.y = y0 + .16; dummy.scale.setScalar(h * 1.05); dummy.updateMatrix(); ms.copy(dummy.matrix); dummy.position.y = y0 + .48; dummy.updateMatrix(); } m.setMatrixAt(k, ms); }
    }
    const cp = camera.position, nr = nn < PED_NEAR_MAX && (x - cp.x) ** 2 + (y0 - cp.y) ** 2 + (z - cp.z) ** 2 < nearP * nearP;
    const PM = nr ? pedNear : pedMesh, LK = nr ? nearLook : pedLook, WK = nr ? nearWalk : pedWalk, j = nr ? nn++ : n++;
    PM.setMatrixAt(j, dummy.matrix); const c = w.cl || CLOTH[Math.floor(hsh(id, 2) * CLOTH.length)]; PM.setColorAt(j, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace));
    LK.setXYZ(j, hsh(id, 3), hsh(id, 4), hsh(id, 5)); WK.setX(j, dt > 0 ? (bike ? Math.sin(w.ph * .5) * .6 : Math.sin(w.ph)) : WK.getX(j));
  }
  pedNear.count = nn; sendInst(pedNear.instanceMatrix, nn, 16); if (pedNear.instanceColor) sendInst(pedNear.instanceColor, nn, 3); sendInst(nearLook, nn, 3); sendInst(nearWalk, nn, 1);
  for (const [k, m] of Object.entries(extras)) { m.count = ne[k]; sendInst(m.instanceMatrix, ne[k], 16); if (m.instanceColor) sendInst(m.instanceColor, ne[k], 3); }
  pedMesh.count = n; sendInst(pedMesh.instanceMatrix, n, 16); if (pedMesh.instanceColor) sendInst(pedMesh.instanceColor, n, 3); sendInst(pedLook, n, 3); sendInst(pedWalk, n, 1);
}
const CLOTH = [[.15, .17, .22], [.85, .85, .82], [.6, .12, .12], [.18, .3, .5], [.25, .25, .25], [.62, .5, .32], [.3, .42, .3], [.9, .65, .2], [.1, .1, .12], [.55, .3, .5], [.3, .55, .65], [.95, .95, .95]];
function drawSignals() {
  if (!lampMesh) return;
  const st = new Map(), blink = (performance.now() / 1000) % 1 < .5;
  sigLamps.forEach((q, i) => {
    let v = st.get(q.L); if (v === undefined) { v = net.sigState(q.n, q.L); st.set(q.L, v); }
    const on = (q.k === 0 && (v === 'r' || (v === 'f' && blink))) || (q.k === 1 && v === 'y') || (q.k === 2 && v === 'g');   // (a broken light: red flashing, once a second)
    if (q.k === 0) lampMesh.setColorAt(i, on ? col.setRGB(1, .12, .06) : col.setRGB(.14, .03, .03));
    else if (q.k === 1) lampMesh.setColorAt(i, on ? col.setRGB(1, .7, .08) : col.setRGB(.13, .1, .02));
    else lampMesh.setColorAt(i, on ? col.setRGB(.15, 1, .45) : col.setRGB(.02, .1, .05));
  });
  lampMesh.instanceColor.needsUpdate = true;
}
function drawJams(t) {
  const list = [];
  for (const n of net.nodes.values()) {
    if (n.edges.size < 3 || !n.ins) continue; let q = 0;
    for (const L of n.ins) for (const c of L.cars) if (c.stuck > 42) q++;   // longer than a full cycle of lights: a real jam
    if (q >= 3) list.push([n, q]);
  }
  list.sort((a, b) => b[1] - a[1]);
  jamMarks.forEach((m, i) => {
    const it = list[i]; m.visible = !!it; if (!it) return;
    const [n, q] = it, c = n.ring ? net.ringCenter(n.ring) : [n.x, n.z], r = 10 + Math.min(14, q * 1.2);
    m.position.set(c[0], .4, c[1]); m.scale.set(r, 1, r); m.material.color.setHex(SET.cb ? 0xff7a10 : 0xff3020); m.material.opacity = (.16 + .14 * Math.sin(t * 5)) * Math.min(1, q / 6);
  });
}
// day and night. Night is a soft moonlit blue (never black) so the city stays readable;
// lit windows and street lights still come on. With night switched off the sun never sets.
// The sun rises in the east (+x), passes to the south (+z) at noon and sets in the west.
let nightOn = localStorage.getItem('flowtown.night') !== '0';
const MOON = new THREE.Color(.72, .8, 1), HEMI_NIGHT = new THREE.Color(.55, .64, .92);
const sunDir = new THREE.Vector3(), moonDir = new THREE.Vector3(), lightDir = new THREE.Vector3();
// the title screen is always at golden hour, on a fair evening: goldK 1 on the title, easing to 0 (the town's real time and
// weather) as the game starts. Only the look: the town's clock and its weather in the simulation are its own.
let GOLD_H = 17.65;
const GOLD_C = new THREE.Color(1, .66, .38);
let goldK = 1;
function lighting(hour, t = performance.now() / 1000) {
  const clockH = hour, ldt = Math.max(0, Math.min(.25, t - lightT)); lightT = t;   // (the clock's own hour, for the morning fog; real seconds since the last frame)
  if (!nightOn && !PH.on) hour = 6.6 + ((hour - 6.6 + 24) % 24) * (11 / 24);   // (photo mode: the hour picked, night or not)
  if (goldK > 0) { const d = ((hour - GOLD_H) % 24 + 36) % 24 - 12, k = goldK * goldK * (3 - 2 * goldK); hour = (GOLD_H + d * (1 - k) + 24) % 24; }
  const e0 = Math.sin((hour - 6) / 12 * Math.PI), az = (hour - 6) / 12 * Math.PI;
  const e = e0 > 0 ? Math.pow(e0, .6) : e0;   // the sun climbs quickly after dawn: full daylight from mid morning, not a long golden hour
  const night = Math.min(1, Math.max(0, (.12 - e0) / .3)), dark = night * .6;
  U.uNight.value = night;
  const el = Math.asin(e) * .8, hx = Math.cos(az), hz = Math.sin(az) * .55, hl = Math.hypot(hx, hz);
  sunDir.set(hx / hl * Math.cos(el), Math.sin(el), hz / hl * Math.cos(el));
  moonDir.set(-sunDir.x * .7, Math.max(.42, -sunDir.y), -sunDir.z * .7 - .25).normalize();
  const sunUp = Math.max(0, e);
  // the weather changes from day to day: clear, a few clouds, partly cloudy (it blends across the day)
  const dayF = S ? S.time / DAY : 0, wh = d => { const v = Math.sin(Math.floor(d) * 12.9898 + ((S && S.seed) || 0) * .0137) * 43758.5453; return v - Math.floor(v); };
  const f = dayF - Math.floor(dayF); let cover = .12 + .72 * (wh(dayF) * (1 - f) + wh(dayF + 1) * f);
  const wx = PH.on ? photoWx(PH.wx) : weatherAt(S ? S.time : 0); if (PH.on) cover = wx.cover;
  if (goldK > 0) { const k = 1 - goldK; wx.rain *= k; wx.wet *= k; wx.gloom *= k; wx.storm = wx.storm && goldK < .5; cover = cover * k + .3 * goldK; }   // (a fair evening: a few clouds to catch the light)
  WX.rain = wx.rain; WX.wet = wx.wet; WX.storm = wx.storm; cover = Math.max(cover, wx.gloom);   // (rain: heavy cloud)
  // the water on the ground (looks only): built up by the rain of the last hours, drying off in patches (weather.js)
  { const wa = PH.on ? photoWater(PH.wx) : S ? water.at(S.time, weatherAt) : { film: 0, pud: 0 }, k = 1 - goldK;
    WX.film = U.uWet.value = wa.film * k; WX.pud = U.uPud.value = wa.pud * k; U.uRainA.value = wx.rain; }
  // wind: calm to blustery from day to day (gusting), stronger in a storm; the trees sway with it, the rain slants
  { const dw = wh(dayF + 7.3) * (1 - f) + wh(dayF + 8.3) * f; WX.wind = Math.min(1, dw * dw * .8 + wx.rain * .35 + (wx.storm ? .4 : 0)); U.uWind.value = WX.wind; }
  // the season: grass dry in the late summer, dormant in winter
  { const d = dateOf(S ? S.time : 0), doy = d.doy, bump = (a, b) => Math.max(0, 1 - Math.abs(doy - a) / b); U.uDry.value = Math.max(bump(230, 50) * .75, doy > 320 || doy < 50 ? .55 : bump(20, 40) * .55) * (1 - wx.wet * .3); }
  // lightning in a thunderstorm: every few seconds to half a minute a strike somewhere round the town; each lights the
  // whole scene for single frames (a flash, then a re-strike or two), with the bolt down to the ground and the thunder after
  const fl = lightning.tick(ldt, wx.storm && wx.rain > .4 ? Math.min(1, (wx.rain - .3) * 1.6) : 0, cam.x, cam.z); WX.flash = fl;
  if (lightning.fresh) { boltAt = lightning.at; shapeBolt(); if (sound.thunder) sound.thunder(lightning.dist); }
  U.uCover.value = cover; sky.U.uCloud.value = cover;
  sun.intensity = ((3.7 * Math.pow(sunUp, .3) * (1 - night)) * (1 - .3 * cover * cover) + .9 * night) * (1 - .72 * Math.max(WX.rain, WX.wet * .35));   // (overcast and raining: hardly any sun)
  const warm = 1 - Math.min(1, Math.max(0, e0) * 3.4);   // (warm light only around sunrise and sunset)
  sun.color.setRGB(1, .97 - warm * .3, .92 - warm * .55).lerp(MOON, night);
  if (goldK > 0) sun.color.lerp(GOLD_C, .4 * goldK);   // (the title: a deeper evening gold)
  // shadows: never from a sun lower than ~10 degrees (endless shadows); the moon at night
  if (night > .5) lightDir.copy(moonDir); else lightDir.set(sunDir.x, Math.max(.18, sunDir.y), sunDir.z).normalize();
  U.uSun.value.set(lightDir.x, lightDir.y, lightDir.z, Math.min(1, sun.intensity / 3.7) * (1 - night));
  if (csm) { csm.lightDirection.copy(lightDir).negate(); for (const l of csm.lights) { l.intensity = sun.intensity; l.color.copy(sun.color); } sun.visible = false; }
  sun.position.set(cam.x + lightDir.x * 700, lightDir.y * 700, cam.z + lightDir.z * 700);
  sun.target.position.set(cam.x, 0, cam.z);
  const S2 = Math.max(160, Math.min(900, cam.dist * 1.1)), sc = sun.shadow.camera;
  if (sc.right !== S2) { sc.left = -S2; sc.right = S2; sc.top = S2; sc.bottom = -S2; sc.near = 10; sc.far = 2400; sc.updateProjectionMatrix(); }
  hemi.intensity = ((.46 + .14 * cover) * (1 - night) + .5 * night) * (1 + .45 * WX.rain);
  hemi.color.setRGB(.9, .94, 1).lerp(HEMI_NIGHT, night);
  bolt.visible = fl > .02 && !lightning.calm; sky.U.uFlash.value = fl; sky.U.uFlashDir.value.set(boltAt[0] - cam.x, 260, boltAt[1] - cam.z).normalize();
  if (fl > 0) { hemi.intensity += 7.5 * fl; hemi.color.lerp(FLASH_C, Math.min(1, fl * 1.5)); }   // (the whole town lit up blue-white for the frame)
  sky.update(sunDir, moonDir, night, t, camera.position, camera.far);
  sky.horizon(cam.x - camera.position.x, cam.z - camera.position.z, scene.fog.color);
  if (goldK === 0 || goldK === 1) sky.env(scene);   // (not while the title's light eases back: one refresh once it's done, not one every few seconds through the fly-in)
  U.uTime.value = t; U.uCloudSh.value = Math.max(0, 1 - night * 1.6) * Math.min(1, sunUp * 4) * Math.min(1, .45 + .8 * cover) * (1 - .75 * goldK);   // (the title: the town in the sun)
  renderer.toneMappingExposure = (1 + .08 * (1 - night) * Math.min(1, sunUp * 3)) * (1 + .35 * fl);
  if (POST) { POST.grade.uniforms.uWarm.value = (1 - night) * Math.max(0, 1 - Math.max(0, e0) * 3.2) * (1 - cover * .6); POST.grade.uniforms.uNight.value = night; POST.bloom.strength = .3 + .35 * night; if (goldK > 0) POST.grade.uniforms.uWarm.value += (.9 - POST.grade.uniforms.uWarm.value) * goldK; }
  lampGlowMat.color.setRGB(.25 + night * .9, .22 + night * .75, .18 + night * .5);
  poolMat.opacity = night * .4; warmPoolMat.opacity = night * .45; tickLampLights(night);
  // morning fog lying in the low ground on some mornings (weather.js): thickest round dawn, thinning, lifting and breaking
  // up from 7, gone by 9 (by the town's own clock). Lit by the sky, glowing toward a low sun, dark blue at night
  { const f = goldK >= 1 ? null : fogNow(clockH), k = f ? f.k * (1 - goldK) * (nightOn || PH.on ? 1 : clamp((clockH - 6.6) / .4, 0, 1)) : 0; FOG.now = f; FOG.k = k;   // (night switched off: the light jumps to dawn at 6:36, so the fog waits for it)
    GF.uGF.value.set(k * .013, 7 + 3 * (f ? f.lift : 0), 0, f ? f.gaps : 1);   // (a layer about 7 m deep under a thinner haze, a little deeper and thinner as it lifts)
    const lit = (.2 + .8 * Math.min(1, Math.max(0, e0 + .1) * 3)) * (1 - night * .92);
    GF.uGFCol.value.setRGB(.84, .86, .9).multiplyScalar(lit).lerp(sun.color, .12 * (1 - night)).add(GF_T.copy(MIST_N).multiplyScalar(night * .25)).multiplyScalar(1 + 5 * fl);
    GF.uGFSun.value.set(sunDir.x, sunDir.y, sunDir.z, 1.6 * Math.sqrt(sunUp) * (1 - night) * (1 - cover * .7));
    GF.uGFDrift.value.x = t * (.003 + .009 * WX.wind); GF.uGFDrift.value.y = t * (.0012 + .004 * WX.wind);
    if (k > 0) { sun.intensity *= 1 - .3 * k; if (csm) for (const l of csm.lights) l.intensity = sun.intensity; } }   // (the sun comes through the mist weaker)
  // haze: the fog closes in a little on misty mornings and in the rain
  mistNow = Math.min(1, Math.max(mistAt(hour), FOG.k * .5)); MIST_C.setRGB(.8, .83, .86).lerp(MIST_N, night);
  { const fn = 700 + cam.dist * .9, ff = 3000 + cam.dist * 2.4, k = Math.max(mistNow * .3, WX.rain * .5); scene.fog.near = fn * (1 - .6 * k); scene.fog.far = ff * (1 - .5 * k); scene.fog.color.lerp(MIST_C, mistNow * .2); if (fl > 0) scene.fog.color.lerp(FLASH_C, Math.min(.8, fl)); }
  // spray: the light of the moment (pale grey in the day, dark at night, white in a lightning flash)
  spray.uCol.value.setRGB(.78, .8, .83).multiplyScalar(Math.min(1.1, .1 + hemi.intensity * .55 + sun.intensity * .1) * (1 - night * .75)).multiplyScalar(1 + 2 * fl);
  dust.uCol.value.setRGB(.8, .7, .55).multiplyScalar(Math.min(1.1, .12 + hemi.intensity * .5 + sun.intensity * .14) * (1 - night * .8)).multiplyScalar(1 + 2 * fl);   // (the graders' dust: dry caliche in the light of the moment)
  rainMat.color.setRGB(.6, .66, .72).multiplyScalar(Math.min(1, .2 + hemi.intensity * .55 + sun.intensity * .08) * (1 - night * .7)).multiplyScalar(1 + 1.5 * fl);   // (the rain too: grey streaks by day, faint at night)
  if (countryG && countryG.userData.glow) countryG.userData.glow(night);
  bulbMat.color.setRGB(.35 + night * 1.6, .35 + night * 1.6, .35 + night * 1.6); if (holG && holG.userData.pumpkin) holG.userData.pumpkin.emissive.setRGB(night * .5, night * .22, 0);
  if (M.packMat) M.packMat.color.setRGB(.33 + night * 1.5, .31 + night * 1.25, .28 + night * .8);
  if (M.canopyGlow) M.canopyGlow.color.setRGB(.75 + night * 1.4, .75 + night * 1.35, .72 + night * 1.2); if (M.priceMat) M.priceMat.emissiveIntensity = night * .8;
  { const k = .55 + night * 2.2; reflMatW.color.setRGB(.6 * k, .62 * k, .64 * k); reflMatY.color.setRGB(.7 * k, .55 * k, .15 * k); }
  if (sceneryG && sceneryG.userData.signMat) sceneryG.userData.signMat.emissiveIntensity = night * .5;
  if (sceneryG && sceneryG.userData.pylonMat) sceneryG.userData.pylonMat.emissiveIntensity = night * .55;
  if (sceneryG && sceneryG.userData.wires) sceneryG.userData.wires.visible = cam.dist < 190;
  if (countryG && countryG.userData.wires) countryG.userData.wires.visible = cam.dist < 240;
  if (countryG && countryG.userData.hv) countryG.userData.hv.visible = cam.dist < 900;
  // level of detail: far out, simpler tree crowns, and the small things (hydrants, benches, litter, rocks, cactus, posts) left out
  { const far = cam.dist > 520, vfar = cam.dist > 700;
    if (cityG && cityG.userData.treeLOD) { const P = camera.position, treeD = Q.lite ? 330 : 470;   // (and the tiles of trees well away from the camera, at any zoom)
      for (const t of cityG.userData.treeLOD) { const b = t.m.boundingSphere, d = b ? Math.hypot(b.center.x - P.x, b.center.y - P.y, b.center.z - P.z) - b.radius : 0, want = far || d > treeD ? t.lite : t.full; if (t.m.geometry !== want) t.m.geometry = want; } }
    for (const G of [sceneryG, countryG]) if (G && G.userData.small) for (const m of G.userData.small) m.visible = !vfar;
    // the Blender street lights and power poles up close, the simple ones once they're only a few pixels tall
    const pfar = cam.dist > (Q.lite ? 160 : 240);
    for (const G of [sceneryG, lampsG]) if (G) for (const m of G.children) { const L = m.userData.lod; if (L) { const want = pfar ? L.lite : L.full; if (m.geometry !== want) m.geometry = want; } }
    for (const m of reflM) m.visible = night > .08 || cam.dist < 200;   // (by day the road reflectors are too small to see from further up)
    tileLOD(); }
  const date = dateOf(S ? S.time : 0); U.uBloom.value = date.bloom;
  U.uLeaf.value = .12 + .88 * Math.max(0, 1 - Math.abs(date.doy - 318) / 45);   // fallen leaves: some all year, most in November
  if (leafDecal) leafDecal.material.opacity = .28 + .6 * U.uLeaf.value; if (countryG && countryG.userData.bloom) countryG.userData.bloom(date.bloom);
  beamMat.opacity = Math.max(night * .5, WX.rain * .22);
  for (const m of [M.asphalt, M.walk, M.curb, M.building, M.roof, M.bits, M.leaf, M.trunk, M.lot, M.park, M.lawn, M.shrub, groundMat, pedMat, M.roadMark, M.roadMarkY, M.gutter, M.slab, M.dirt]) if (m) m.envMapIntensity = .8 * (1 - dark * .5) * (1 + 4 * fl);
  if (M.car) M.car.envMapIntensity = (1.2 - dark * .5) * (1 + 3 * fl);
  if (POST && fl > 0) POST.bloom.strength += .4 * fl;
  return night;
}
// ---- weather: on about one day in five it rains for a few hours; the roads stay wet (puddles) for a while after ----
const WX = { rain: 0, wet: 0, wind: 0, storm: false, film: 0, pud: 0, flash: 0 };
let boltAt = [0, 0], lightT = 0;
const lightning = makeLightning(), FLASH_C = new THREE.Color(.82, .88, 1), water = makeWater(DAY);
// photo mode's weather slider: no rain history, so the ground is as wet as the rain it shows
const photoWater = w => { const r = clamp(w - 1, 0, 1); return { film: Math.min(1, r * 2), pud: r * .75 }; };
// the morning fog: a still, cool morning after a wet evening or in the cooler months (weather.js fogAt), by the clock
const FOG = { now: null, k: 0 }, GF_T = new THREE.Color();
function fogNow(h) {
  if (!S || S.chal) return null;
  const day = Math.floor(S.time / DAY), d0 = day * DAY, wy = Math.max(...[2, 5, 9, 13].map(k => weatherAt(d0 - k / 24 * DAY).wet));
  return fogAt(S.seed || 0, day, h, dateOf(S.time).doy, wy);
}
const bolt = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xeef2ff, toneMapped: false, fog: false })); bolt.visible = false; bolt.frustumCulled = false; scene.add(bolt);
function shapeBolt() {   // a jagged bolt from the cloud base to the ground, with a branch or two
  const P = []; let x = boltAt[0], z = boltAt[1], y = 420;
  while (y > 0) { const nx = x + (lrand() - .5) * 40, nz = z + (lrand() - .5) * 40, ny = y - 25 - lrand() * 30; P.push(x, y, z, nx, Math.max(0, ny), nz); if (lrand() < .12) { let bx = nx, by = ny, bz = nz; for (let k = 0; k < 4 && by > 0; k++) { const qx = bx + (lrand() - .5) * 50, qz = bz + (lrand() - .5) * 50, qy = by - 20 - lrand() * 20; P.push(bx, by, bz, qx, qy, qz); bx = qx; by = qy; bz = qz; } } x = nx; y = ny; z = nz; }
  bolt.geometry.dispose(); bolt.geometry = new THREE.BufferGeometry(); bolt.geometry.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
}
function weatherAt(time) {
  if (S && S.chal) return { rain: 0, wet: 0, gloom: 0, storm: false };   // (a challenge is the same every try: no rain)
  const seed = (S && S.seed) || 0, H = time / DAY * 24, rnd = (d, k) => { const v = Math.sin(d * 91.7 + k * 17.3 + seed * .0131) * 43758.5453; return v - Math.floor(v); };
  let rain = 0, wet = 0, gloom = 0, storm = false;
  for (const d of [Math.floor(time / DAY) - 1, Math.floor(time / DAY)]) {
    if (rnd(d, 1) > .2) continue;
    const t0 = d * 24 + 5 + rnd(d, 2) * 13, t1 = t0 + 1.5 + rnd(d, 3) * 4;
    if (H > t0 - .4 && H < t1 + .4 && rnd(d, 5) < .45) storm = true;   // (about half the rainy days are thunderstorms)
    if (H > t0 - .4 && H < t1 + .4) rain = Math.max(rain, Math.min(1, (H - t0 + .4) / .8, (t1 + .4 - H) / .8) * (.6 + .4 * rnd(d, 4)));
    if (H > t0) wet = Math.max(wet, H < t1 ? Math.min(1, (H - t0) / .5) : Math.max(0, 1 - (H - t1) / 5));
    gloom = Math.max(gloom, .95 * Math.max(0, 1 - Math.max(t0 - 3 - H, H - t1 - 2, 0) / 3));
  }
  return { rain, wet, gloom, storm };
}
// ---- who's in: each building's windows light up by its opening hours (shops) or by how many of the family are home and awake ----
let occT = -1;
const awake = (p, h) => { const w = 6 + hsh(p.id, 21) * 1.6 - (p.kid ? 0 : .3), b = 22 + hsh(p.id, 22) * 2.2 - (p.kid ? 1.5 : 0); return h >= w && h < Math.min(24, b) || (b > 24 && h < b - 24); };
const bizOpen = (b, h) => { const B = BIZ[b.biz.t]; if (!B) return true; const [h0, h1] = B.hours; return h1 > h0 ? h >= h0 && h < h1 : h >= h0 || h < h1; };
function updateOccupancy(force) {
  const A = cityG && cityG.userData.openA; if (!A || !S) return;
  const slot = Math.floor(S.time / DAY * 24 * 6); if (!force && slot === occT) return; occT = slot;   // (every ten game minutes)
  const h = (S.time / DAY * 24) % 24, home = new Map(), in_ = new Map();
  for (const p of life.people.values()) { home.set(p.home, (home.get(p.home) || 0) + 1); if (p.state === 'in' && p.at === p.home && awake(p, h)) in_.set(p.home, (in_.get(p.home) || 0) + 1); }
  (cityG.userData.blist || city.buildings).forEach((b, i) => {
    let v;
    if (b.biz) v = bizOpen(b, h) ? 1 : 0;
    else if (home.get(b.id)) v = (in_.get(b.id) || 0) / home.get(b.id);
    else v = b.kind === 'office' ? (h > 7.5 && h < 18.5 ? .8 : .08) : .35;
    A.setX(i, v);
  });
  A.needsUpdate = true;
  // porch lights on from dusk until the family goes to bed (left on all night at about one house in six), off by day
  if (porchM) { const dark = h > 19.2 || h < 6.3; porchM.userData.list.forEach((q, i) => { const fam = home.get(q[4]) || 0, up = (in_.get(q[4]) || 0) > 0, allNight = hsh(q[4], 41) < .17;
      porchM.setColorAt(i, dark && fam && (up || allNight) ? col.setRGB(2.4, 1.7, .9) : col.setRGB(.2, .18, .15)); }); porchM.instanceColor.needsUpdate = true; }
  if (openSigns) openSigns.forEach((q, i) => openMesh.setColorAt(i, bizOpen(q.b, h) ? col.setRGB(1.6, .12, .1) : col.setRGB(.12, .03, .03))), openMesh && openMesh.instanceColor && (openMesh.instanceColor.needsUpdate = true);
  if (shopPools && openSigns) { openSigns.forEach((q, i) => shopPools.setColorAt(i, bizOpen(q.b, h) ? col.setRGB(1, .85, .6) : col.setRGB(0, 0, 0))); if (shopPools.instanceColor) shopPools.instanceColor.needsUpdate = true; }
  if (porchPools && porchM) { porchM.userData.list.forEach((q, i) => { const c = porchM.instanceColor; porchPools.setColorAt(i, c.getX(i) > 1 ? col.setRGB(.8, .6, .35) : col.setRGB(0, 0, 0)); }); if (porchPools.instanceColor) porchPools.instanceColor.needsUpdate = true; }
}
// OPEN signs in the shop windows: lit red while the shop is open
let openSigns = null, openMesh = null, porchM = null, shopPools = null, porchPools = null;
// ---- light pools: the street lights nearest the camera are real lights on the high setting (cars and people passing
// under them are lit); shop windows and porch lights throw a pool of warm light on the ground in front ----
const LAMP_N = Q.post ? 6 : 0, lampLights = [];
for (let i = 0; i < LAMP_N; i++) { const l = new THREE.SpotLight(0xffd9a0, 0, 26, 1.05, .7, 1.6); l.position.set(0, -100, 0); l.target.position.set(0, -101, 0); scene.add(l, l.target); lampLights.push(l); }
let lampPickT = 0;
function tickLampLights(night) {
  if (!LAMP_N) return; lampPickT -= 1;
  const H = lampsG && lampsG.userData.heads;
  if (lampPickT <= 0 && H) { lampPickT = 20; const near = H.map(h => [h, (h[0] - cam.x) ** 2 + (h[1] - cam.z) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, LAMP_N);
    lampLights.forEach((l, i) => { const q = near[i]; if (!q) { l.intensity = 0; return; } l.position.set(q[0][0], 7.1, q[0][1]); l.target.position.set(q[0][0], 0, q[0][1]); l.target.updateMatrixWorld(); }); }
  const on = cam.dist < 260 ? night * 38 : 0; for (const l of lampLights) l.intensity = on;
}
const warmPoolMat = addGlow(new THREE.MeshBasicMaterial({ map: poolMat.map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0 }));
// ---- garage doors roll up while a car turns in or backs out (and stand open at some houses through the day) ----
const garageOpen = new Map();   // bid -> how far up (0..1)
function tickGarages(dt) {
  const G = cityG && cityG.userData.garages, dm = cityG && cityG.userData.doorMesh; if (!G || !G.length || !dm) return;
  const want = new Set(); for (const m of life.park.movers) if (typeof m.k === 'string' && m.k.startsWith('h:')) want.add(+m.k.split(':')[1]);
  const h = (S.time / DAY * 24) % 24, day = Math.floor(S.time / DAY);
  let moved = false;
  for (const gd of G) {
    const aired = h > 9 && h < 18.5 && hsh(gd.bid, day * 3 + 1) < .12;   // (left open in the daytime now and then)
    const cur = garageOpen.get(gd.bid) || 0, tgt = want.has(gd.bid) || aired ? 1 : 0;
    if (cur === tgt) continue; if ((cur === 0 && tgt === 1) || (cur === 1 && tgt === 0)) sound.garage(gd.x, gd.z); const nv = tgt > cur ? Math.min(1, cur + dt / 2.5) : Math.max(0, cur - dt / 3); garageOpen.set(gd.bid, nv); moved = true;
    dummy.position.set(gd.x, gd.h * nv * .92, gd.z); dummy.rotation.set(0, gd.yaw, 0); dummy.scale.set(gd.w, gd.h * (1 - nv * .92), 1); dummy.updateMatrix(); dm.setMatrixAt(gd.i, dummy.matrix);
  }
  if (moved) dm.instanceMatrix.needsUpdate = true;
  dummy.scale.set(1, 1, 1);
}
// ---- the family dog: about a third of the houses with a fenced back yard have one; it pads about, lies in the shade,
// and runs to the fence to bark at anyone walking past (the bark comes with the sounds) ----
let dogM = null, dogs = [];
function buildDogs() {
  if (dogM) { scene.remove(dogM); dogM.dispose(); dogM = null; } dogs = [];
  const Y = (cityG && cityG.userData.yards) || [];
  for (const y of Y) if (hsh(y.bid, 61) < .33 && y.hw > 2 && y.hd > 2) dogs.push({ y, x: y.x, z: y.z, tx: y.x, tz: y.z, yaw: 0, t: hsh(y.bid, 62) * 10, mode: 0, s: .75 + hsh(y.bid, 63) * .55, c: DOGS[Math.floor(hsh(y.bid, 64) * DOGS.length)], ph: 0, bark: 0 });
  if (!dogs.length) return;
  dogM = new THREE.InstancedMesh(EXTRA.dog, extraMat, dogs.length); dogM.castShadow = Q.shadows > 1; dogs.forEach((d, i) => dogM.setColorAt(i, col.setRGB(...d.c, THREE.SRGBColorSpace))); scene.add(dogM);
}
function tickDogs(dt) {
  if (!dogM || cam.dist > 500) return;
  const inY = (d, x, z) => { const dx = x - d.y.x, dz = z - d.y.z, a = dx * d.y.fx + dz * d.y.fz, b = -dx * d.y.fz + dz * d.y.fx; return Math.abs(a) < d.y.hd && Math.abs(b) < d.y.hw; };
  dogs.forEach((d, i) => {
    d.t -= dt; d.bark = Math.max(0, d.bark - dt);
    if (d.t < 0) {   // a new idea: somewhere else in the yard, or a lie-down
      const a = Math.random() * 2 - 1, b = Math.random() * 2 - 1, x = d.y.x + d.y.fx * a * d.y.hd - d.y.fz * b * d.y.hw, z = d.y.z + d.y.fz * a * d.y.hd + d.y.fx * b * d.y.hw;
      d.tx = x; d.tz = z; d.mode = Math.random() < .3 ? 2 : 1; d.t = 4 + Math.random() * 12;
      // someone walking past close by: run to that side of the fence and bark
      for (const w of life.walkers) { const q = w._q; if (q && Math.abs(q[0] - d.x) < 25 && Math.abs(q[1] - d.z) < 25) { let px = q[0], pz = q[1]; for (let k = 0; k < 8 && !inY(d, px, pz); k++) { px = (px + d.x) / 2; pz = (pz + d.z) / 2; } if (inY(d, px, pz)) { d.tx = px; d.tz = pz; d.mode = 3; d.t = 5; d.bark = 4; if (sound.bark) sound.bark(d.x, d.z); } break; } }
    }
    const dx = d.tx - d.x, dz = d.tz - d.z, L = Math.hypot(dx, dz), v = d.mode === 3 ? 4.5 : 1.3;
    if (d.mode !== 2 && L > .2) { d.yaw = Math.atan2(-dz, dx); const st = Math.min(L, v * dt); d.x += dx / L * st; d.z += dz / L * st; d.ph += dt * v * 6; }
    dummy.position.set(d.x, .03 + (d.mode !== 2 && L > .2 ? Math.abs(Math.sin(d.ph)) * .04 : 0), d.z); dummy.rotation.set(0, d.yaw, d.bark > 0 ? Math.sin(performance.now() / 90) * .06 : 0);
    dummy.scale.set(d.s, d.mode === 2 && L <= .2 ? d.s * .55 : d.s, d.s); dummy.updateMatrix(); dogM.setMatrixAt(i, dummy.matrix);
  });
  dummy.scale.set(1, 1, 1); dogM.instanceMatrix.needsUpdate = true;
}
// ---- lawn sprinklers in the early morning on watering days: a fan of water drops over the front lawn ----
const SPR_N = 1600, sprPos = new Float32Array(SPR_N * 3), sprVel = new Float32Array(SPR_N * 3), sprLife = new Float32Array(SPR_N);
const sprGeo = new THREE.BufferGeometry(); sprGeo.setAttribute('position', new THREE.BufferAttribute(sprPos, 3));
const sprays = new THREE.Points(sprGeo, new THREE.PointsMaterial({ size: .16, color: 0xe8f1f8, transparent: true, opacity: .85, depthWrite: false })); sprays.frustumCulled = false; scene.add(sprays);
let sprI = 0;
function tickSprinklers(dt) {
  const L = cityG && cityG.userData.lawns; if (!L || dt <= 0) { sprays.visible = false; return; }
  const h = (S.time / DAY * 24) % 24, day = Math.floor(S.time / DAY), on = h > 5.5 && h < 7.6 && !WX.wet && cam.dist < 220;
  sprays.visible = on || sprLife.some(v => v > 0);
  if (on) for (const l of L) {
    if (hsh(l.bid, day % 3 + 70) > .3 || Math.abs(l.x - cam.x) > cam.dist * 1.4 || Math.abs(l.z - cam.z) > cam.dist * 1.4) continue;
    const a = Math.sin(performance.now() / 1000 * .9 + l.bid) * 1.2;   // the head swings to and fro
    for (let k = 0; k < 5; k++) { const i = sprI++ % SPR_N, sp = l.r * (.55 + Math.random() * .45) * 1.6, aa = a + (Math.random() - .5) * .4;
      sprPos.set([l.x, .35, l.z], i * 3); sprVel.set([Math.cos(aa) * sp, 4 + Math.random() * .8, Math.sin(aa) * sp], i * 3); sprLife[i] = 1; }
  }
  for (let i = 0; i < SPR_N; i++) { if (sprLife[i] <= 0) { sprPos[i * 3 + 1] = -50; continue; } sprVel[i * 3 + 1] -= 9.8 * dt; for (let k = 0; k < 3; k++) sprPos[i * 3 + k] += sprVel[i * 3 + k] * dt; if (sprPos[i * 3 + 1] < .05) sprLife[i] = 0; }
  sprGeo.attributes.position.needsUpdate = true;
}
// ---- trash day: each street has its day; the bins go out to the curb the evening before and come back in the evening after ----
let binM = null, binKey = '';
const binGeo = (() => { const P = (g, rgb) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length / 3; i++) c.set(rgb, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  return mergeGeometries([P(new THREE.BoxGeometry(.6, 1, .7).translate(0, .5, 0), [1, 1, 1]), P(new THREE.BoxGeometry(.64, .06, .74).translate(0, 1.03, 0), [.9, .9, .9]), P(new THREE.CylinderGeometry(.1, .1, .06, 8).rotateZ(Math.PI / 2).translate(0, .1, -.36), [.1, .1, .1])]); })();
function tickBins() {
  const B = cityG && cityG.userData.bins; if (!B) return;
  const h = (S.time / DAY * 24) % 24, day = Math.floor(S.time / DAY), out = B.filter(q => { const td = Math.floor(hsh(q.e, 77) * 5); return (day % 7 === td && h < 19) || ((day + 1) % 7 === td && h > 19.5); });
  const key = out.length + ':' + day + (h > 19.5 ? 'e' : h < 19 ? 'd' : '');
  if (key === binKey) return; binKey = key;
  if (binM) { scene.remove(binM); binM.dispose(); binM = null; } if (!out.length) return;
  binM = new THREE.InstancedMesh(binGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .7 }), out.length * 2);
  out.forEach((q, i) => { for (const k of [0, 1]) { const o = (k - .5) * .8, x = q.x + Math.cos(q.yaw) * o, z = q.z - Math.sin(q.yaw) * o; dummy.position.set(x, .16, z); dummy.rotation.set(0, q.yaw + (hsh(q.bid, k) - .5) * .4, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); binM.setMatrixAt(i * 2 + k, dummy.matrix); binM.setColorAt(i * 2 + k, k ? col.setRGB(.12, .3, .62, THREE.SRGBColorSpace) : col.setRGB(.2, .32, .22, THREE.SRGBColorSpace)); } });
  binM.castShadow = Q.shadows > 1; scene.add(binM);
}
// ---- holidays: Christmas lights along the eaves through December, pumpkins on the porches in late October, flags in early July ----
let holG = null, holKey = '';
const bulbMat = new THREE.MeshBasicMaterial({ toneMapped: false, vertexColors: false });
function buildHoliday() {
  const d = dateOf(S.time), key = (d.month === 11 ? 'xmas' : d.month === 9 && d.mday >= 15 ? 'fall' : d.month === 6 && d.mday <= 5 ? 'july' : '') + ':' + city.ver;
  if (key === holKey) return; holKey = key;
  if (holG) { scene.remove(holG); holG.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); holG = null; }
  const E = cityG && cityG.userData.eaves, kind = key.split(':')[0]; if (!E || !kind) return;
  holG = new THREE.Group(); const pts = [], pk = [], fl = [];
  for (const ev of E) {
    if (kind === 'xmas' && hsh(ev.bid, 51) < .5) { const C = [[1, .1, .05], [.1, 1, .2], [.1, .3, 1], [1, .75, .1], [1, .95, .85]], one = hsh(ev.bid, 52) < .3;
      for (let k = 0; k < 4; k++) { const a = ev.pts[k], b = ev.pts[(k + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let t = .3; t < L; t += .55) pts.push([a[0] + (b[0] - a[0]) * t / L, ev.y, a[1] + (b[1] - a[1]) * t / L, one ? C[4] : C[(pts.length) % 4]]); } }
    const c = [(ev.pts[0][0] + ev.pts[2][0]) / 2, (ev.pts[0][1] + ev.pts[2][1]) / 2];
    if (kind === 'fall' && hsh(ev.bid, 53) < .45) { const f = ev.pts[1], g2 = ev.pts[2]; for (let k = 0; k < 1 + (hsh(ev.bid, 54) * 3 | 0); k++) { const t = .3 + k * .12; pk.push([f[0] + (g2[0] - f[0]) * t + (c[0] - f[0]) * -.02, f[1] + (g2[1] - f[1]) * t]); } }
    if (kind === 'july' && hsh(ev.bid, 55) < .4) fl.push([ev.pts[1][0] * .8 + c[0] * .2, ev.pts[1][1] * .8 + c[1] * .2]);
  }
  const N = Math.min(pts.length, 24000);
  if (N) { const m = new THREE.InstancedMesh(new THREE.SphereGeometry(.07, 4, 3), bulbMat, N); for (let i = 0; i < N; i++) { const q = pts[i]; dummy.position.set(q[0], q[1], q[2]); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, col.setRGB(...q[3])); } holG.add(m); }
  if (pk.length) { const m = new THREE.InstancedMesh(new THREE.SphereGeometry(.28, 8, 6).scale(1, .75, 1).translate(0, .2, 0), new THREE.MeshStandardMaterial({ color: 0xd8650f, roughness: .6, emissive: 0x000000 }), pk.length); pk.forEach((q, i) => { dummy.position.set(q[0], .3, q[1]); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); holG.add(m); holG.userData.pumpkin = m.material; }
  if (fl.length) { const m = new THREE.InstancedMesh(mergeGeometries([new THREE.BoxGeometry(.9, .55, .02).translate(.45, 2.3, 0)]), new THREE.MeshStandardMaterial({ color: 0xb22234, roughness: .7, side: THREE.DoubleSide }), fl.length); fl.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, hsh(i, 3) * 6, 0); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); holG.add(m); }
  scene.add(holG);
}
const porchGeo = new THREE.BoxGeometry(.16, .26, .14).translate(0, 0, .07), porchMat = new THREE.MeshBasicMaterial({ toneMapped: false });
function buildOpenSigns() {
  if (openMesh) { scene.remove(openMesh); openMesh.dispose(); openMesh = null; } openSigns = [];
  for (const b of city.buildings) {
    if (!b.biz || !b.e || ['police', 'fire', 'hospital', 'park'].includes(b.biz.t)) continue;
    let fx = b.fx - b.x, fz = b.fz - b.z; const L = Math.hypot(fx, fz) || 1; fx /= L; fz /= L;
    const c = Math.cos(b.rot || 0), sn = Math.sin(b.rot || 0), ax = fx * c + fz * sn, az = -fx * sn + fz * c, alongX = Math.abs(ax) >= Math.abs(az), sg = alongX ? Math.sign(ax) || 1 : Math.sign(az) || 1;
    const n = alongX ? [c * sg, sn * sg] : [-sn * sg, c * sg], t = [-n[1], n[0]], hf = (alongX ? b.w : b.d) / 2, hw = (alongX ? b.d : b.w) / 2, o = Math.min(hw - 1.5, 2.2);
    openSigns.push({ b, x: b.x + n[0] * (hf + .05) + t[0] * o, z: b.z + n[1] * (hf + .05) + t[1] * o, yaw: Math.atan2(n[0], n[1]) });
  }
  if (!openSigns.length) return;
  openMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(.7, .3), openSignMat, openSigns.length);
  openSigns.forEach((q, i) => { dummy.position.set(q.x, 1.9, q.z); dummy.rotation.set(0, q.yaw, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); openMesh.setMatrixAt(i, dummy.matrix); openMesh.setColorAt(i, col.setRGB(.12, .03, .03)); });
  scene.add(openMesh);
  if (shopPools) { scene.remove(shopPools); shopPools.dispose(); }
  shopPools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), warmPoolMat, openSigns.length);
  openSigns.forEach((q, i) => { const sx = Math.sin(q.yaw), cz = Math.cos(q.yaw); dummy.position.set(q.x + sx * 2.5, .22, q.z + cz * 2.5); dummy.rotation.set(0, q.yaw, 0); dummy.scale.set(Math.min(16, q.b.w + q.b.d) * .55, 1, 7); dummy.updateMatrix(); shopPools.setMatrixAt(i, dummy.matrix); shopPools.setColorAt(i, col.setRGB(0, 0, 0)); });
  dummy.scale.set(1, 1, 1); scene.add(shopPools);
}
const openSignMat = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 56; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 128, 56);
  x.strokeStyle = '#fff'; x.lineWidth = 4; x.beginPath(); x.roundRect(4, 4, 120, 48, 12); x.stroke(); x.fillStyle = '#fff'; x.font = '800 30px Overpass, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('OPEN', 64, 30);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return addGlow(new THREE.MeshBasicMaterial({ map: t, toneMapped: false, transparent: true, alphaTest: .3, blending: THREE.AdditiveBlending, depthWrite: false })); })();
// ---- rain: streaks falling round the camera, slanting with the wind ----
const RAIN_N = 4000, rainPos = new Float32Array(RAIN_N * 6), rainSeed = new Float32Array(RAIN_N * 3);
for (let i = 0; i < RAIN_N; i++) rainSeed.set([Math.random(), Math.random(), Math.random()], i * 3);
const rainGeo = new THREE.BufferGeometry(); rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rainMat = new THREE.LineBasicMaterial({ color: 0xb8c4cf, transparent: true, opacity: .35, depthWrite: false });
const rainLines = new THREE.LineSegments(rainGeo, rainMat); rainLines.frustumCulled = false; rainLines.visible = false; scene.add(rainLines);
let rainT = 0;
const rainF = new THREE.Vector3();
// the drops fall in the air between the camera and the town (not down at street level, hundreds of metres below the
// camera, where they barely moved on screen and looked like slow snow): fast, with streaks as long as a camera sees them
function tickRain(dt) {
  rainLines.visible = WX.rain > .02; if (!rainLines.visible) return;
  rainT += dt; camera.getWorldDirection(rainF);
  const D = Math.min(130, 25 + cam.dist * .17), hs = D * .95, P = camera.position, cx = P.x + rainF.x * D, cy = P.y + rainF.y * D, cz = P.z + rainF.z * D;
  const n = Math.floor(RAIN_N * Math.min(1, WX.rain * 1.2)), wx = .08 + WX.wind * .45, wz = .04 + WX.wind * .2, H = 2 * hs;
  for (let i = 0; i < RAIN_N; i++) {
    const k = i * 6; if (i >= n) { rainPos[k + 1] = rainPos[k + 4] = -999; continue; }
    const a = rainSeed[i * 3], b = rainSeed[i * 3 + 1], c = rainSeed[i * 3 + 2], v = 17 + c * 6, L = v * .075;   // (the streak a camera sees in a moment of fall)
    const f = H - ((rainT * v + c * 977) % H), y = cy - hs + f;
    const x = cx + (a - .5) * H + f * wx, z = cz + (b - .5) * H + f * wz;
    if ((x - P.x) ** 2 + (y - P.y) ** 2 + (z - P.z) ** 2 < 100) { rainPos[k + 1] = rainPos[k + 4] = -999; continue; }   // (none right against the lens)
    rainPos[k] = x; rainPos[k + 1] = y; rainPos[k + 2] = z; rainPos[k + 3] = x - wx * L; rainPos[k + 4] = y - L; rainPos[k + 5] = z - wz * L;
  }
  rainGeo.attributes.position.needsUpdate = true; rainMat.opacity = .2 + .26 * WX.rain;
}
// ---- morning haze: on still mornings (and after rain) the distance closes in a little until mid morning (the fog only:
// the old drifting mist sheets looked like white blotches and cost a lot to draw) ----
let mistNow = 0;
function mistAt(hour) {
  const day = Math.floor((S ? S.time : 0) / DAY), v = Math.sin(day * 78.233 + ((S && S.seed) || 0) * .17) * 43758.5453, still = v - Math.floor(v) < .4;
  const morning = Math.max(0, Math.min(1, (hour - 4.8) / 1)) * (1 - Math.max(0, Math.min(1, (hour - 8.2) / 1.6)));
  return morning * (still ? 1 : .25) + WX.wet * .35 * (1 - Math.min(1, WX.rain * 3));
}
// expansion joints on the bridges: a thump when a car goes over one near the camera
function jointThumps() {
  const J = roadsG && roadsG.userData.joints; if (!J || !J.length || cam.dist > 260) return;
  for (const j of J) for (const c of net.cars) {
    if (c.hide || Math.abs(c.x - j[0]) > 6 || Math.abs(c.z - j[2]) > 6) continue;
    const d = (c.x - j[0]) * Math.cos(j[3]) - (c.z - j[2]) * Math.sin(j[3]), was = c._jd && c._jd.get(j); (c._jd || (c._jd = new Map())).set(j, d);
    if (was != null && Math.sign(was) !== Math.sign(d) && Math.abs(was - d) < 3) sound.thump(Math.min(1, 140 / (cam.dist + Math.hypot(c.x - cam.x, c.z - cam.z))), c.type === 'truck' || c.type === 'bus');
  }
}
// the clock runs three times faster late at night (little traffic, nothing to wait for)
const clockRate = h => (h >= 21.5 || h < 5) ? 3 : 1;

// ---------------- emergencies on screen: flashing lights on the road, smoke and fire at wrecks, tempers ----------------
const flashMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: poolMat.map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), 64);
flashMesh.count = 0; flashMesh.frustumCulled = false; flashMesh.renderOrder = 2; scene.add(flashMesh); flashMesh.setColorAt(0, new THREE.Color());
// smoke: soft grey puffs rising (normal blending); flames: additive orange
const PUFFS = 400, puffPos = new Float32Array(PUFFS * 3), puffVel = new Float32Array(PUFFS * 3), puffLife = new Float32Array(PUFFS), puffCol = new Float32Array(PUFFS * 3);
const puffGeo = new THREE.BufferGeometry(); puffGeo.setAttribute('position', new THREE.BufferAttribute(puffPos, 3)); puffGeo.setAttribute('color', new THREE.BufferAttribute(puffCol, 3));
const puffs = new THREE.Points(puffGeo, new THREE.PointsMaterial({ size: 4, map: dotTex, vertexColors: true, transparent: true, opacity: .55, depthWrite: false }));
puffs.frustumCulled = false; scene.add(puffs);
let puffI = 0;
function puff(x, y, z, grey, up = 2.2, spread = .8) {
  const k = puffI++ % PUFFS; puffPos.set([x + (Math.random() - .5) * spread, y, z + (Math.random() - .5) * spread], k * 3);
  puffVel.set([(Math.random() - .5) * .8 + .5, up + Math.random() * 1.5, (Math.random() - .5) * .8 + .2], k * 3); puffLife[k] = 3 + Math.random() * 2; puffCol.set([grey, grey, grey * 1.02], k * 3);
}
let puffT = 0;
function updateFx(dt, t) {
  // red and blue light washing over the road round each emergency vehicle
  let n = 0;
  for (const [x, z, id] of flashes) {
    if (n >= 62) break; const ph = (t * 2.7 + id * .37) % 1 < .5;
    dummy.position.set(x, .22, z); dummy.rotation.set(0, 0, 0); dummy.scale.set(16, 1, 16); dummy.updateMatrix(); flashMesh.setMatrixAt(n, dummy.matrix);
    flashMesh.setColorAt(n, ph ? col.setRGB(.9, .08, .05) : col.setRGB(.1, .25, 1)); n++;
  }
  flashMesh.count = n; flashMesh.instanceMatrix.needsUpdate = true; if (flashMesh.instanceColor) flashMesh.instanceColor.needsUpdate = true;
  flashMesh.material.opacity = .35 + U.uNight.value * .5;
  // wrecks steam, fires burn
  puffT += dt;
  if (puffT > .08) {
    puffT = 0;
    for (const inc of law.inc) for (const c of inc.cars) if (c.crashed && Math.random() < .5) puff(c.x + c.hx * c.len * .4, 1, c.z + c.hz * c.len * .4, .78, 1.2, .5);
    for (const f of law.fires) { puff(f.x, 1.5, f.z, .16, 3.4, 1.2); puff(f.x, 1.5, f.z, .22, 3.0, 1.6); burst(f.x, f.z, 2, [1, .45, .08], 1.2); }
  }
  for (let k = 0; k < PUFFS; k++) {
    if (puffLife[k] <= 0) { puffPos[k * 3 + 1] = -100; continue; }
    puffLife[k] -= dt; for (let j = 0; j < 3; j++) puffPos[k * 3 + j] += puffVel[k * 3 + j] * dt; puffVel[k * 3 + 1] *= .995;
  }
  puffGeo.attributes.position.needsUpdate = true; puffGeo.attributes.color.needsUpdate = true;
  puffs.material.size = Math.max(3, Math.min(14, cam.dist / 40));
  // tempers: a sign over the car of the driver who lost it
  let r = 0;
  for (const q of law.rage) {
    if (r >= 16) break; const c = q.car, sc = Math.max(2.4, Math.min(9, cam.dist * .02)), y = 3.2 + sc * .5 + Math.sin(t * 9) * .15;
    dummy.position.set(c.x, y, c.z); dummy.quaternion.copy(camera.quaternion); dummy.scale.set(sc, sc, sc); dummy.updateMatrix(); rageMesh.setMatrixAt(r++, dummy.matrix);
  }
  dummy.quaternion.identity(); rageMesh.count = r; rageMesh.instanceMatrix.needsUpdate = true;
}
// a red sign with a raised hand
const rageTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#f6f6f1'; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill(); g.fillStyle = '#c9221b'; g.beginPath(); g.arc(64, 64, 55, 0, 7); g.fill();
  g.fillStyle = '#f6f6f1'; const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.fill(); };
  rr(38, 62, 52, 38, 10); rr(57, 22, 15, 50, 7); rr(42, 54, 13, 20, 6); rr(73, 54, 13, 20, 6); rr(84, 58, 12, 18, 6); rr(30, 70, 14, 14, 6);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const rageMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: rageTex, transparent: true, alphaTest: .5, toneMapped: false }), 16);
rageMesh.count = 0; rageMesh.frustumCulled = false; rageMesh.renderOrder = 7; scene.add(rageMesh);
// the police scanner: the latest calls, tap one to go there
function scanPush(f) {
  const L = $('scanList'), row = document.createElement('div'); row.className = 'srow c' + f.code.replace(/[^A-Z0-9]/g, '');
  row.innerHTML = `<b>${esc(f.code)}</b><span>${esc(f.txt)}</span>`;
  row.onclick = () => { flyTo({ x: f.x, z: f.z, dist: Math.min(cam.dist, 130) }, 1); if (f.pid && life.person(f.pid)) { select({ k: 'p', id: f.pid }); } else if (f.bid) select({ k: 'b', id: f.bid }); };
  L.prepend(row); while (L.children.length > 5) L.lastChild.remove();
  if (scanOff) { $('scanBtn').classList.add('show', 'ping'); return; }   // closed: just a dot on the radio button
  $('scan').classList.add('show', 'fresh'); $('scan').classList.remove('ping'); void $('scan').offsetWidth; $('scan').classList.add('ping');
  clearTimeout(scanPush.h); scanPush.h = setTimeout(() => $('scan').classList.remove('fresh'), 9000);   // (on a phone it folds away to its header after a while)
}
let scanOff = localStorage.getItem('flowtown.scan') === '0';
$('scan').querySelector('.sh').onclick = e => { if (!e.target.closest('#scanX')) $('scan').classList.toggle('fresh'); };
$('scanX').onclick = e => { e.stopPropagation(); scanOff = true; localStorage.setItem('flowtown.scan', '0'); $('scan').classList.remove('show'); $('scanBtn').classList.add('show'); $('scanBtn').classList.remove('ping'); };
$('scanBtn').onclick = () => { scanOff = false; localStorage.setItem('flowtown.scan', '1'); $('scanBtn').classList.remove('show', 'ping'); if ($('scanList').children.length) $('scan').classList.add('show', 'fresh'); };
if (scanOff) $('scanBtn').classList.add('show');
// what an officer, firefighter or paramedic is doing right now
function unitDoing(pid) {
  for (const u of law.units) {
    const on = (u.car && u.car.pid === pid && net.cars.includes(u.car)) || (u.state === 'hide' && u.pid === pid);
    if (!on) continue;
    const T = u.task;
    if (u.state === 'hide') return 'Running radar on ' + life.streetName(u.spot.e);
    if (T && T.k === 'chase') return u.state === 'stop' ? 'Traffic stop: writing a ticket' : T.target && T.target.flee ? 'In pursuit: ' + T.target.flee : 'Pulling a car over';
    if (T && T.k === 'scene') return u.state === 'scene' ? (u.kind === 'fire' ? 'Putting out a car fire' : u.kind === 'ems' ? 'Treating the injured' : 'Working a crash') : 'Responding, lights and siren';
    if (T && T.k === 'hide') return 'Heading out on patrol';
    return 'Heading back to the station';
  }
  return null;
}

// ---------------- sound (made in code: sound.js) ----------------
const sound = createSound(() => cam);
// what the sound needs to know about the world this frame
function soundWorld() {
  const h = (S.time / DAY * 24) % 24, d = dateOf(S.time), near = [];
  if (cam.dist < 260) { for (const c of net.cars) { if (c.hide) continue; const dd = (c.x - cam.x) ** 2 + (c.z - cam.z) ** 2; if (dd < 120 * 120) near.push([dd, c]); } near.sort((a, b) => a[0] - b[0]); }
  const core = city.coreR || 0, dc = Math.hypot(cam.x, cam.z), shops = idleSpots.shops.filter(b => Math.abs(b.x - cam.x) < 90 && Math.abs(b.z - cam.z) < 90).length;
  const L = countryG && countryG.userData.lake, water = L ? Math.max(0, Math.hypot(cam.x - L.x, cam.z - L.z) - L.R) : 9999;
  return { hour: h, doy: d.doy, dow: Math.floor(S.time / DAY) % 7, wind: WX.wind, rain: WX.rain, wet: WX.wet, storm: WX.storm, cars: net.cars.length, jam: S.meter,
    near: near.slice(0, 8).map(([, c]) => ({ id: c.id, x: c.x, z: c.z, v: c.v || 0, acc: c._acc || 0, type: LOOK(c) === 'hatch' ? 'hatch' : c.type })),
    downtown: Math.min(1, (core > 0 && dc < core + 60 ? .6 : 0) + shops * .12), green: dc < core ? .35 : 1, water,
    train: railG ? railG.near(cam.x, cam.z) : null, bells: railG ? railG.crossings.filter(c => c.on).map(c => ({ x: c.x, z: c.z })) : [],
    roofs: Math.min(1, city.buildings.filter(b => Math.abs(b.x - cam.x) < 60 && Math.abs(b.z - cam.z) < 60).length / 6),
    works: builds.length && !PH.on ? buildSound() : null,
    sirens: net.cars.filter(c => c.siren && !c.hide).map(c => ({ id: c.id, x: c.x, z: c.z, vx: c.hx * (c.v || 0), vz: c.hz * (c.v || 0), type: c.type === 'ems' ? 'ems' : c.type === 'fire' ? 'fire' : 'police', yelp: c.yelp || 0, d: (c.x - cam.x) ** 2 + (c.z - cam.z) ** 2 })).sort((a, b) => a.d - b.d) };
}

// ---------------- menus ----------------
// screens: the title (the city slowly circling behind it), pause, settings, credits
let settingsFrom = null;
const show = (id, v) => $(id).classList.toggle('show', v);
function showMenu(v) { show('menu', v); if (v) { S.menuSpeed = S.speed; setSpeed(0); $('menuRestart').classList.toggle('on', !!S.chal); } else setSpeed(S.menuSpeed ?? 1); }   // (paused before the menu: still paused after)
$('menuBtn').onclick = () => showMenu(true);
$('closeBtn').onclick = () => showMenu(false);
$('menuSetBtn').onclick = () => { show('menu', false); settingsFrom = 'menu'; optsShow(); $('resetBtn').style.display = S.chal ? 'none' : ''; show('settings', true); };
$('setBtn').onclick = () => { sound.start(); sound.click(); settingsFrom = null; optsShow(); $('resetBtn').style.display = ''; show('settings', true); };
$('setBack').onclick = () => { show('settings', false); if (settingsFrom) show(settingsFrom, true); };
$('credBtn').onclick = () => { sound.start(); sound.click(); show('credits', true); };
$('credBack').onclick = () => show('credits', false);
$('quitBtn').onclick = () => { save(); show('menu', false); toTitle(); };
$('menuPhoto').onclick = () => photoOn();

// ---------------- photo mode (round 54) ----------------
// From the pause menu: every sign and button goes, the town stays paused, and a small black panel at the bottom sets the
// time of day, the weather and tilt-shift (all looks only), saves the picture as a PNG at twice the window's size, hides
// itself (a tap on the picture or H brings it back) or leaves (Esc). The camera may go down to the street, close in,
// and tilt anywhere from flat to straight down; on the way out it flies back to where it was.
// the weather slider: 0 clear, 1 overcast, 2 raining, 3 a thunderstorm (lightning, wind)
function photoWx(w) { const rain = clamp(w - 1, 0, 1); return { rain, wet: Math.min(1, rain * 1.6), gloom: 0, storm: w > 2.4, cover: Math.min(1, .05 + .9 * Math.min(1, w)) }; }
const wxWord = w => w < .4 ? 'Clear' : w < 1.15 ? 'Cloudy' : w < 2.4 ? 'Rain' : 'Storm';
// the game's own marks in the 3D picture, left out of every photo-mode frame (draw() puts them back after)
function photoHidden() { const L = [cursor, pin, hoverMesh, previewMesh, snapRing, selRing, coinMesh, rageMesh, sparks, ...jamMarks]; if (overlay) L.push(overlay); return L.filter(o => o.visible); }
const PHI = { time: $('phTime'), wx: $('phWx'), tilt: $('phTilt'), focus: $('phFocus') };
function photoLabels() {
  $('phTimeV').textContent = evClock(PH.hour); $('phWxV').textContent = wxWord(PH.wx);
  $('phTiltV').textContent = TILT.amt > 0 ? Math.round(TILT.amt * 100) + '%' : 'Off';
  $('phFocusV').textContent = TILT.focus > .6 ? 'High' : TILT.focus < .4 ? 'Low' : 'Middle';
  $('photo').classList.toggle('noTilt', TILT.amt <= 0);
}
function photoOn() {
  if (PH.on || titleUp) return;
  show('menu', false);   // (the town stays paused: S.menuSpeed is the speed to go back to)
  select(null); setTool(''); fly = zoomTo = coast = null; keys.clear();
  PH.cam0 = { x: cam.x, z: cam.z, dist: cam.dist, yaw: cam.yaw, pitch: cam.pitch };
  // start from the picture as it is: the hour on screen (with night switched off the sun never sets) and the weather now
  const h = (S.time / DAY * 24) % 24; PH.hour = nightOn ? h : 6.6 + ((h - 6.6 + 24) % 24) * (11 / 24);
  PH.wx = WX.storm && WX.rain > .3 ? 3 : WX.rain > .03 ? 1 + WX.rain : clamp((U.uCover.value - .05) / .9, 0, 1);
  PH.on = true; PH.hide = false;
  PHI.time.value = PH.hour; PHI.wx.value = PH.wx; PHI.tilt.value = TILT.amt * 100; PHI.focus.value = TILT.focus * 100; photoLabels();
  document.body.classList.add('photo'); document.body.classList.remove('photoHide');
  sound.click();
}
function photoOff() {
  if (!PH.on) return;
  PH.on = false; TILT.amt = 0; document.body.classList.remove('photo', 'photoHide'); keys.clear();
  if (PH.cam0) { flyTo(PH.cam0, .9); fly.photo = true; }
  setSpeed(S.menuSpeed ?? 1);
}
function photoHide(v) { PH.hide = v; document.body.classList.toggle('photoHide', v); }
PHI.time.addEventListener('input', () => { PH.hour = +PHI.time.value % 24; photoLabels(); });
PHI.wx.addEventListener('input', () => { PH.wx = +PHI.wx.value; photoLabels(); });
PHI.tilt.addEventListener('input', () => { TILT.amt = +PHI.tilt.value / 100; photoLabels(); });
PHI.focus.addEventListener('input', () => { TILT.focus = .1 + .8 * (+PHI.focus.value / 100); photoLabels(); });
$('phHide').onclick = () => photoHide(true);
$('phExit').onclick = () => photoOff();
$('phSave').onclick = () => photoSave();
// the picture: drawn once more at twice the window's size (less if the graphics card can't hold it), copied off the
// canvas, then the screen goes back to its own size. Phones get the share sheet (straight to a post or a message);
// elsewhere it downloads as "<Town>-<date>-<time>.png".
const PHOTO_PX = 3840 * 2160 * 2;   // (the most pixels in one picture: a 4K window's 2x would be too much for many cards)
function photoSave() {
  if (!PH.on || PH.busy) return;
  const W = innerWidth, H = innerHeight, pr0 = renderer.getPixelRatio(), max = Math.min(renderer.capabilities.maxTextureSize, 16384);
  const pr = Math.min(2, max / W, max / H, Math.sqrt(PHOTO_PX / (W * H)));
  const cv = document.createElement('canvas');
  // over 4K's worth of pixels: no multisampling in the picture pipeline while it's drawn (at that size the edges are fine without, and it saves a lot of memory)
  const big = POST && W * H * pr * pr > 3840 * 2160 * 1.05, rs = POST && POST.rt.samples;
  PH.busy = true;
  try {
    if (big) { POST.rt.dispose(); POST.rt.samples = 0; }
    renderer.setPixelRatio(pr); renderer.setSize(W, H, false); if (POST) POST.resize();
    draw();
    cv.width = canvas.width; cv.height = canvas.height; cv.getContext('2d').drawImage(canvas, 0, 0);
  } catch (e) { console.warn('photo: ' + e.message); }
  finally {
    if (big) { POST.rt.dispose(); POST.rt.samples = rs; }
    renderer.setPixelRatio(pr0); renderer.setSize(W, H, false); if (POST) POST.resize(); draw();
  }
  const d = new Date(), two = n => String(n).padStart(2, '0');
  const name = ((S.name || 'Gridlock').replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-') || 'Gridlock') + '-' + d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds()) + '.png';
  const btn = $('phSave'), done = ok => { PH.busy = false; btn.textContent = ok ? 'Saved' : 'Not saved'; clearTimeout(photoSave.t); photoSave.t = setTimeout(() => { btn.textContent = 'Save PNG'; }, 1800); };
  sound.click();
  if (!cv.width) { done(false); return; }
  cv.toBlob(b => {
    if (!b) { done(false); return; }
    window.FT.lastPhoto = { w: cv.width, h: cv.height, bytes: b.size, name };
    const file = typeof File === 'function' ? new File([b], name, { type: 'image/png' }) : null;
    const down = () => { const a = document.createElement('a'), u = URL.createObjectURL(b); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); done(true); };
    if (touch && file && navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: S.name || 'Gridlock' }).then(() => done(true), err => { if (err && err.name === 'AbortError') done(false); else down(); });
    else down();
  }, 'image/png');
}
// the two-way choices in Settings: each row is data-k (the setting) with buttons data-val (JSON, else plain text)
const optGet = k => k === 'sound' ? sound.on : k === 'night' ? nightOn : SET[k];
function optSet(k, v) {
  if (k === 'sound') { if (sound.on !== v) sound.toggle(); if (v) sound.start(); return; }
  if (k === 'night') { nightOn = v; localStorage.setItem('flowtown.night', v ? '1' : '0'); return; }
  SET[k] = v; saveSet();
  if (k === 'view' && !titleUp) setView(v);   // (the choice also switches it now)
  if (k === 'cb') paintOverlay();
  if (k === 'clock' || k === 'units') { hud(); if (sel) drawCard(); }
}
const optVal = b => { try { return JSON.parse(b.dataset.val); } catch (e) { return b.dataset.val; } };
function optsShow() { for (const row of document.querySelectorAll('#settings .opt')) for (const b of row.querySelectorAll('button')) b.classList.toggle('on', optVal(b) === optGet(row.dataset.k)); }
for (const row of document.querySelectorAll('#settings .opt')) for (const b of row.querySelectorAll('button')) b.onclick = () => { optSet(row.dataset.k, optVal(b)); optsShow(); };
optsShow();
for (const r of document.querySelectorAll('#vols input')) { r.value = Math.round((sound.vol[r.dataset.v] ?? .8) * 100); r.oninput = () => { sound.start(); sound.setVol(r.dataset.v, r.value / 100); }; }
for (const b of document.querySelectorAll('#qRow button')) { b.classList.toggle('on', b.dataset.q === qName); b.onclick = () => { localStorage.setItem(QKEY, b.dataset.q); localStorage.removeItem(FX_KEY); save(); location.reload(); }; }
$('resetBtn').onclick = () => {
  if (!confirm('Start a brand new town in this slot? ' + (S.name || 'This one') + ' will be lost.')) return;
  show('settings', false); show('menu', false); newCity();
  if (titleUp) askName(play); else { setSpeed(0); askName(() => setSpeed(1), true); }
};
const HOME_CAM = { x: 0, z: 40, dist: 300, yaw: .55, pitch: .72 };
// a different town is now on screen: drop what belonged to the last one (selection, undo, coach step) and redraw
function townSwapped() {
  select(null); hfx.snap = true; seenNet = seenCity = -1; undoStack.length = 0; preEdit = null; undoT = 0; coach.step = null; setTool('');
  if (S.cam) [cam.x, cam.z, cam.dist, cam.yaw, cam.pitch] = S.cam; else Object.assign(cam, HOME_CAM);
  placeCamera();
}
function newCity(seed) {
  localStorage.removeItem(saveKey(slot)); localStorage.removeItem(bakKey(slot)); localStorage.removeItem(metaKey(slot)); thumb = null;
  fresh(seed); townSwapped(); Object.assign(cam, HOME_CAM); placeCamera(); setSpeed(titleUp ? 0 : 1);
}
let hadSave = !!localStorage.getItem(saveKey(slot));
// ---------------- title: the three slots ----------------
const ICON = {
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  exp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/></svg>',
};
let importing = null;   // a town read from a file, waiting for the player to pick its slot
let replacing = false;  // New Town with all three slots full: the player picks the town to give up
function slotInfo(n) {
  if (!localStorage.getItem(saveKey(n))) return null;
  const m = readMeta(n) || {};
  if (n === slot && S.name) return { name: S.name, pop: life.people.size, day: Math.floor(S.time / DAY) + 1, thumb: thumb || m.thumb };   // (the town on screen: live numbers)
  return { name: m.name || 'Town ' + n, pop: m.pop || 0, day: m.day || 1, thumb: m.thumb };
}
function titleButtons() {
  hadSave = !!localStorage.getItem(saveKey(slot));
  // Continue (the town in the chosen slot) when there is one; with none, the yellow button starts a new town
  $('playBtn').querySelector('span').textContent = hadSave ? 'Continue' : 'New Town';
  $('newBtn').classList.toggle('hide', !hadSave);
  popTo(hadSave ? (slotInfo(slot) || {}).pop || 0 : 0);
  $('slotLbl').textContent = importing ? 'Pick a slot' : replacing ? 'Replace which?' : 'Towns';
  $('importBtn').textContent = importing || replacing ? 'Cancel' : 'Import';
  $('slots').classList.toggle('pick', !!importing || replacing);
  let h = '';
  for (let n = 1; n <= SLOTS; n++) {
    const i = slotInfo(n), th = i && i.thumb && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(i.thumb) ? ` style="background-image:url('${i.thumb}')"` : '';
    h += i ? `<div class="slot${n === slot ? ' on' : ''}" data-n="${n}"><div class="th"${th}></div><div class="si"><b>${esc(i.name)}</b><span class="num">POP ${i.pop.toLocaleString('en-US')}<em>DAY ${i.day}</em></span></div>`
        + (importing ? '' : `<div class="sa"><button data-a="exp" aria-label="Export">${ICON.exp}</button><button data-a="del" aria-label="Delete">${ICON.del}</button></div>`) + '</div>'
      : `<div class="slot empty${n === slot ? ' on' : ''}" data-n="${n}"><div class="th">${ICON.plus}</div><div class="si"><b>Empty</b><span>New town</span></div></div>`;
  }
  $('slots').innerHTML = h;
}
// switch the town behind the title to slot n (the one on screen is saved first)
function toSlot(n) {
  if (n === slot) return true;
  save();
  const has = !!localStorage.getItem(saveKey(n)), was = slot; slot = n;
  const got = has ? loadSlot(n) : null, d = got;
  if (!has) fresh(); else if (!got) { slot = was; toast('This save can\'t be read', true); return false; }
  else if (got === 'bak') toast('Save damaged: loaded the backup', true);
  thumb = (d && (readMeta(n) || {}).thumb) || null;
  townSwapped(); S.titleSpeed = S.speed || 1; setSpeed(0); restartShots();
  if (d) localStorage.setItem(SLOT_KEY, String(n));
  return true;
}
$('slots').addEventListener('click', e => {
  const card = e.target.closest('.slot'); if (!card) return;
  const n = +card.dataset.n, a = e.target.closest('button[data-a]'), has = !!localStorage.getItem(saveKey(n));
  sound.start();
  if (importing) return importTo(n);
  if (replacing) return replaceSlot(n);
  if (a && a.dataset.a === 'exp') return exportSlot(n);
  if (a && a.dataset.a === 'del') {
    const i = slotInfo(n); if (!confirm('Delete ' + i.name + '? This can\'t be undone.')) return;
    localStorage.removeItem(saveKey(n)); localStorage.removeItem(bakKey(n)); localStorage.removeItem(metaKey(n));
    if (n === slot) { fresh(); thumb = null; townSwapped(); setSpeed(0); }
    titleButtons(); return;
  }
  if (!toSlot(n)) return;
  titleButtons();
  if (has) { if (card.classList.contains('on')) play(); } else askName(play);   // (a tap on the chosen town plays it; another one is shown first)
});
// ---------------- naming a new town ----------------
let nameDone = null;
function askName(done, must = false) {
  nameDone = done; const i = $('townIn');
  i.value = ''; i.placeholder = townName(S.seed);
  $('nameBack').style.display = must ? 'none' : '';
  show('nameTown', true); if (!touch) setTimeout(() => i.focus(), 50);
}
function nameGo() {
  const v = $('townIn').value.replace(/\s+/g, ' ').trim().slice(0, 22);
  S.name = v || $('townIn').placeholder; $('townIn').blur(); show('nameTown', false);
  save(); titleButtons(); const d = nameDone; nameDone = null; if (d) d();
}
$('nameGo').onclick = nameGo;
$('nameBack').onclick = () => { $('townIn').blur(); show('nameTown', false); nameDone = null; titleButtons(); };
$('nameDice').onclick = () => { $('townIn').value = ''; $('townIn').placeholder = townName((Math.random() * 1e9) | 0); };
$('townIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); nameGo(); } else if (e.key === 'Escape' && $('nameBack').style.display !== 'none') $('nameBack').click(); });
// ---------------- export / import: a town as a file, to back it up or pass it on ----------------
function exportSlot(n) {
  if (n === slot) save();
  const raw = localStorage.getItem(saveKey(n)); if (!raw) return;
  const i = slotInfo(n);
  const txt = '{"gridlock":1,"name":' + JSON.stringify(i.name) + ',"pop":' + (i.pop | 0) + ',"day":' + (i.day | 0) + ',"thumb":' + JSON.stringify(i.thumb || '') + ',"save":' + raw + '}';
  const url = URL.createObjectURL(new Blob([txt], { type: 'application/json' })), a = document.createElement('a');
  a.href = url; a.download = (i.name.replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-') || 'town') + '.gridlock.json';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('Exported ' + i.name);
}
$('importBtn').onclick = () => { sound.start(); if (importing || replacing) { importing = null; replacing = false; titleButtons(); return; } $('importFile').value = ''; $('importFile').click(); };
$('importFile').addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  try {
    if (f.size > 20e6) throw new Error('too big');
    const d = JSON.parse(await f.text()), sv = d && (d.gridlock ? d.save : d);   // (a bare save works too)
    if (!sv || sv.v !== 2 || !sv.net || !sv.city || !sv.life || !sv.s) throw new Error('not a town');
    const name = String(d.name || (sv.s && sv.s.name) || townName(sv.s.seed)).replace(/\s+/g, ' ').trim().slice(0, 22) || 'Imported town';
    importing = { save: sv, name, thumb: typeof d.thumb === 'string' && d.thumb.startsWith('data:image/jpeg;base64,') ? d.thumb : null };
    titleButtons(); toast(name + ': pick a slot');
  } catch (err) { importing = null; titleButtons(); toast('Not a Gridlock town file', true); }
});
function importTo(n) {
  const imp = importing, i = slotInfo(n);
  if (i && !confirm('Replace ' + i.name + ' with ' + imp.name + '?')) return;
  save();
  const was = slot; slot = n;
  if (!load(imp.save)) { slot = was; importing = null; titleButtons(); toast('That town file is damaged', true); return; }
  importing = null; S.name = imp.name; thumb = imp.thumb;
  townSwapped(); S.titleSpeed = S.speed || 1; setSpeed(0); restartShots();
  save(); titleButtons(); toast(imp.name + ' imported');
}
// ---------------- challenges (challenges.js): six fixed towns, one job each, a score and up to 3 stars ----------------
// a run has its own save (flowtown.chal.run, one at a time, apart from the three towns); the best score of each is kept
// in flowtown.chal {id: {best, stars}}
const CHAL_RUN = 'flowtown.chal.run', CHAL_BEST = 'flowtown.chal';
const chalBest = () => { try { return JSON.parse(localStorage.getItem(CHAL_BEST)) || {}; } catch (e) { return {}; } };
function chalSaved() { try { const d = JSON.parse(localStorage.getItem(CHAL_RUN)); return d && d.v === 2 && d.s && d.s.chal && !d.s.chal.over ? d : null; } catch (e) { return null; } }
// what a challenge keeps to all the time: no town events; no lights where they're banned (new land and wider roads can bring some)
function chalRules() {
  if (!S || !S.chal) return;
  events.ready = () => false;
  if (life.ban.has('signal')) { let n = 0; for (const m of net.nodes.values()) if (m.sig) { m.sig = null; n++; } if (n) net.ver++; }
}
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.4l2.95 6.1 6.7.95-4.85 4.7 1.15 6.65L12 17.65 6.05 20.8 7.2 14.15 2.35 9.45l6.7-.95z"/></svg>';
const starsHtml = n => [0, 1, 2].map(i => `<i class="${i < n ? 'on' : ''}">${STAR}</i>`).join('');
// where the camera starts: over the school, the whole town for the bypass, else downtown
function chalCam(def) {
  if (def.id === 'school') { const b = city.buildings.find(o => o.biz && o.biz.t === 'school'); if (b) return [b.x, b.z, 330, .55, .8]; }
  if (def.id === 'bypass') return [0, 0, 1250, .2, 1.05];
  if (def.id === 'grow') return [150, 0, 520, .55, .78];
  return [0, -30, 560, .55, .8];
}
// start a challenge (or carry on with the one saved, unless restart)
function startChal(id, restart = false) {
  const def = chalDef(id); if (!def) return;
  const fromTitle = titleUp;
  if (!S.chal) save();   // (the town on screen is kept first)
  if (restart) localStorage.removeItem(CHAL_RUN);
  const sv = chalSaved(), resume = sv && sv.s.chal.id === id ? sv : null;
  if (!(resume && load(resume))) {
    fresh(def.seed);
    S.chal = setupChallenge(def, { net, city, life });
    S.time = life.T; net.day = S.time / DAY; S.name = def.name; S.cam = chalCam(def);
    city.sync(); life.sync(); lifeVer = city.ver; coreGrow(); chalRules();
  }
  thumb = null; townSwapped(); show('chal', false); show('chalEnd', false);
  if (fromTitle) { S.titleSpeed = 1; play(); } else { fly = zoomTo = coast = null; placeCamera(); }
  setSpeed(0); S.lastSpeed = 1; save();
  toast(resume ? 'Paused. Press play to carry on' : def.line);
}
// back from a challenge to the town in the chosen slot (the run is saved to carry on later)
function chalLeave() {
  if (!S.chal) return;
  save();
  const d = localStorage.getItem(saveKey(slot)) ? loadSlot(slot) : null;
  if (!d) fresh();
  thumb = (d && (readMeta(slot) || {}).thumb) || null;
  townSwapped();
}
// the run is over: the stars, the score, the best
function chalDone() {
  const run = S.chal, def = chalDef(run.id), st = starsFor(def, run.score), B = chalBest(), was = B[def.id];
  const better = !was || (def.lo ? run.score < was.best : run.score > was.best);
  if (better) B[def.id] = { best: run.score, stars: Math.max(st, was ? was.stars : 0) };
  try { localStorage.setItem(CHAL_BEST, JSON.stringify(B)); localStorage.removeItem(CHAL_RUN); } catch (e) { /* storage full */ }
  setTool(''); setSpeed(0); sound.coin(); if (st) sound.magic();
  const row = (k, v, cls = '') => `<span class="${cls}">${k}</span><b class="${cls}">${v}</b>`, next = def.stars[st];
  $('ceName').textContent = def.name; $('ceStars').innerHTML = starsHtml(st);
  $('ceRows').innerHTML = row('Score', fmtScore(def, run.score), 'tot') + row(better && was ? 'New best' : 'Best', fmtScore(def, B[def.id].best))
    + chalRows(run, def).map(([k, v]) => row(k, v)).join('') + (next != null ? row('Next star', fmtScore(def, next)) : '');
  show('chalEnd', true);
}
// the list on the title screen
function openChal() {
  const B = chalBest(), sv = chalSaved(), on = sv ? sv.s.chal.id : null;
  let h = '';
  for (const d of CHALLENGES) {
    const b = B[d.id];
    h += `<button class="ch" data-id="${d.id}"><span class="ci"><b>${esc(d.name)}</b><span>${esc(d.line)}</span></span><span class="cs"><span class="stars">${starsHtml(b ? b.stars : 0)}</span><em>${on === d.id ? 'Carry on' : b ? fmtScore(d, b.best) : 'New'}</em></span></button>`;
  }
  $('chalList').innerHTML = h; show('chal', true);
}
$('chalBtn').onclick = () => { sound.start(); sound.click(); if (importing || replacing) { importing = null; replacing = false; titleButtons(); } openChal(); };
$('chalBack').onclick = () => show('chal', false);
$('chalList').addEventListener('click', e => { const b = e.target.closest('.ch'); if (b) { sound.start(); startChal(b.dataset.id); } });
$('ceAgain').onclick = () => { sound.start(); startChal(S.chal.id, true); };
$('ceList').onclick = () => { show('chalEnd', false); toTitle(); openChal(); };
$('menuRestart').onclick = () => { show('menu', false); startChal(S.chal.id, true); };

// the title: film shots over the town (titleCam below); leaving it flies down to where you were
function toTitle() {
  if (S.chal) chalLeave();
  titleUp = true; importing = null; replacing = false; titleButtons(); popTo(POP.to, true); setTool('');
  S.titleSpeed = S.speed || S.lastSpeed || 1; setSpeed(0);
  document.body.classList.add('titleUp'); $('title').classList.remove('leaving'); show('title', true);
  fly = zoomTo = coast = null; restartShots();
}
function play() {
  if (!titleUp) return;
  titleUp = false; sound.start(); sound.sting(); replacing = false;
  $('title').classList.add('leaving'); $('titleFade').style.opacity = 0;
  const goal = S.cam ? { x: S.cam[0], z: S.cam[1], dist: S.cam[2], yaw: S.cam[3], pitch: S.cam[4] } : HOME_CAM;
  flyTo(goal, 1.6);
  setTimeout(() => { show('title', false); document.body.classList.remove('titleUp'); }, 650);
  setSpeed(S.titleSpeed || S.speed || 1); setView(SET.view);
}
$('playBtn').onclick = () => { sound.start(); if (importing || replacing) { importing = null; replacing = false; titleButtons(); } if (S.name && hadSave) play(); else askName(play); };
// New Town: into an empty slot (the chosen one if it's empty, else the first free one); with all three full, pick one to replace
$('newBtn').onclick = () => {
  sound.start(); sound.click(); importing = null;
  if (replacing) { replacing = false; titleButtons(); return; }
  if (!hadSave) return askName(play);
  for (let n = 1; n <= SLOTS; n++) if (!localStorage.getItem(saveKey(n))) { if (!toSlot(n)) return; titleButtons(); return askName(play); }
  replacing = true; titleButtons();
};
function replaceSlot(n) {
  const i = slotInfo(n);
  if (i && !confirm('Replace ' + i.name + ' with a new town? ' + i.name + ' will be lost.')) return;
  replacing = false;
  localStorage.removeItem(saveKey(n)); localStorage.removeItem(bakKey(n)); localStorage.removeItem(metaKey(n));
  if (n === slot) { fresh(); thumb = null; townSwapped(); setSpeed(0); restartShots(); } else if (!toSlot(n)) return;
  titleButtons(); askName(play);
}
// the population on the city limit sign: the saved town's, counting up like an odometer when the title comes up
const POP = { from: 0, to: 0, t0: 0, shown: -1 };
function popTo(v, again = false) { const now = performance.now(), cur = popNow(now); if (!again && v === POP.to) return; POP.from = again ? 0 : cur; POP.to = v; POP.t0 = now; }
function popNow(now) { const t = calm ? 1 : clamp((now - POP.t0) / (POP.to - POP.from > 0 ? 1800 : 400), 0, 1), k = 1 - Math.pow(1 - t, 3); return Math.round(POP.from + (POP.to - POP.from) * k); }
function popTick() { const v = popNow(performance.now()); if (v !== POP.shown) { POP.shown = v; $('titlePop').textContent = 'POP ' + v.toLocaleString('en-US'); } }
// ---------------- the title: slow film shots over the town at golden hour ----------------
// Each shot is one slow, eased move (a wide sweep, a push in on downtown, a track along the main road, a crane up off a
// street of houses, a low pass into the sunset) of SHOT_S seconds, with a dip to black between shots. The subject sits
// right of the middle on wide screens, clear of the title column. Reduced motion: still shots, cut the same way.
const SHOT_S = 14, FADE_S = .9, SHOTS = ['wide', 'core', 'road', 'crane', 'sunset'];
let orbit = 0, shot = null, shotN = 0;
const restartShots = () => { shot = null; orbit = 0; };
const ang = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
// the places worth filming: the middle of town, its tallest building, a long main road, a house
function townSpots() {
  const bs = city.buildings; let sx = 0, sz = 0;
  for (const b of bs) { sx += b.x; sz += b.z; }
  const bb = city.bounds(), cx = bs.length ? sx / bs.length : (bb.x0 + bb.x1) / 2, cz = bs.length ? sz / bs.length : (bb.z0 + bb.z1) / 2;
  let R = 0; for (const b of bs) R = Math.max(R, Math.hypot(b.x - cx, b.z - cz)); R = clamp(R * .8, 120, 700);
  let tall = null, homes = [];
  for (const b of bs) {
    if (!tall || b.h - Math.hypot(b.x - cx, b.z - cz) * .01 > tall.h - Math.hypot(tall.x - cx, tall.z - cz) * .01) tall = b;
    if (b.kind === 'house') homes.push(b);
  }
  // the houses worth a crane shot: a few with the most houses round them (a proper street of homes), best first
  const step = Math.max(1, Math.floor(homes.length / 40));
  homes = homes.filter((_, i) => i % step === 0).map(b => [b, homes.reduce((n, o) => n + (Math.abs(o.x - b.x) < 70 && Math.abs(o.z - b.z) < 70 ? 1 : 0), 0)]).sort((a, b) => b[1] - a[1]).slice(0, 5).map(a => a[0]);
  let road = null, best = -1;
  for (const e of net.edges.values()) {
    if (e.lv || e.ring || !e.pts || e.len < 60) continue;
    const m = along(e.pts, e.cum, e.len / 2), far = Math.hypot(m[0] - cx, m[1] - cz);
    const v = Math.min(e.len, 260) * (1 + (e.nl || 1) + (e.tl || 0) + (e.kind === 'avenue' ? 1 : 0)) / (1 + far / 400);
    if (v > best) { best = v; road = e; }
  }
  return { cx, cz, R, tall, homes, road };
}
// a shot: where the camera starts (a) and ends (b); the look point is the subject
function makeShot(kind, n) {
  const T = townSpots(), h = (k) => hsh(n * 7919 + (S.seed | 0), k), side = h(1) < .5 ? -1 : 1, west = -Math.PI / 2, east = Math.PI / 2;
  const C = { x: T.cx, z: T.cz };
  if (kind === 'core') {   // push in on downtown (the middle of a town too small for one), the low sun across it
    const y = west + side * (.75 + h(2) * .4), D = T.tall && T.tall.h > 9 ? { x: T.tall.x, z: T.tall.z } : C;   // (from the south-west or north-west: long shadows)
    return { kind, a: { ...D, dist: 300, yaw: y, pitch: .5 }, b: { ...D, dist: 175, yaw: y + side * .32, pitch: .4 } };
  }
  if (kind === 'road' && T.road) {   // track along the busiest long road, a little behind and to one side
    const e = T.road, p0 = along(e.pts, e.cum, e.len * .12), p1 = along(e.pts, e.cum, e.len * .88), hd = Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);
    const y = hd + Math.PI + side * .75;
    return { kind, a: { x: p0[0], z: p0[1], dist: 150, yaw: y, pitch: .36 }, b: { x: p1[0], z: p1[1], dist: 135, yaw: y + side * .2, pitch: .33 } };
  }
  if (kind === 'crane' && T.homes.length) {   // rise up off a street of houses
    const b = T.homes[Math.floor(h(3) * T.homes.length)], y = west - side * (.7 + h(4) * .5);
    return { kind, a: { x: b.x, z: b.z, dist: 75, yaw: y, pitch: .4 }, b: { x: b.x, z: b.z, dist: 250, yaw: y - side * .35, pitch: .78 } };
  }
  if (kind === 'sunset') {   // low, looking into the evening sky over the rooftops
    const y = east + (h(5) - .5) * .5;
    return { kind, a: { ...C, dist: T.R * .7 + 230, yaw: y - side * .22, pitch: .27 }, b: { ...C, dist: T.R * .7 + 180, yaw: y + side * .22, pitch: .28 } };
  }
  const y = h(6) * Math.PI * 2;   // wide: a slow sweep round the whole town
  return { kind: 'wide', a: { ...C, dist: T.R * 1.5 + 220, yaw: y, pitch: .55 }, b: { ...C, dist: T.R * 1.25 + 180, yaw: y + side * .45, pitch: .47 } };
}
function titleCam(dt) {
  orbit += dt;
  if (!shot || orbit >= SHOT_S) { if (shot) shotN++; orbit = shot ? 0 : orbit; shot = makeShot(SHOTS[shotN % SHOTS.length], shotN); }
  const t = calm ? .5 : orbit / SHOT_S, k = .5 - .5 * Math.cos(Math.PI * t), A = shot.a, B = shot.b;
  cam.dist = Math.exp(Math.log(A.dist) + (Math.log(B.dist) - Math.log(A.dist)) * k);
  cam.yaw = ang(A.yaw, B.yaw, k); cam.pitch = A.pitch + (B.pitch - A.pitch) * k;
  // the subject right of the middle (wide screens): look at a point to its left, by the width of the title column
  const off = innerWidth > 760 ? (Math.min(440, innerWidth * .32)) / 2 : 0, wpp = 2 * cam.dist * Math.tan(camera.fov * Math.PI / 360) / innerHeight;
  cam.x = A.x + (B.x - A.x) * k - Math.cos(cam.yaw) * off * wpp; cam.z = A.z + (B.z - A.z) * k + Math.sin(cam.yaw) * off * wpp;
  placeCamera();
  const f = clamp(Math.min(orbit / FADE_S, (SHOT_S - orbit) / FADE_S), 0, 1);
  $('titleFade').style.opacity = (1 - f * f * (3 - 2 * f)).toFixed(3);
}

// ---------------- boot ----------------
const booted = hadSave ? loadSlot(slot) : null;
if (!booted) fresh();
if (booted === 'bak') setTimeout(() => toast('Save damaged: loaded the backup', true), 1500);
if (hadSave && S.name && !readMeta(slot)) writeMeta();   // (a town from before slots: its card)
if (S.cam) [cam.x, cam.z, cam.dist, cam.yaw, cam.pitch] = S.cam;
placeCamera(); setTool(''); S.view = false;
const startSpeed = S.speed || 1; setSpeed(0); S.lastSpeed = startSpeed; S.titleSpeed = startSpeed;
titleButtons();
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); if (POST) POST.resize(); if (csm) csm.updateFrustums(); });
addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
setInterval(() => { if (!titleUp) save(); }, 10000);
// every shader the first picture needs, asked for in one go behind the loading screen: the graphics driver then builds them
// side by side on all its cores, where drawing straight away would wait for each in turn
let booting = true;
async function warmUp() {
  rebuildRoads(); rebuildCity(); lighting((S.time / DAY * 24) % 24); if (csm) csmSetup(true);
  renderer.setRenderTarget(POST ? POST.rt : null); const built = renderer.extensions.has('KHR_parallel_shader_compile') ? renderer.compileAsync(scene, camera) : renderer.compile(scene, camera); renderer.setRenderTarget(null);   // (the same target as draw(): it decides how the colours come out of the shaders; a browser that can't say when it's done has nothing to wait for)
  await Promise.race([built, new Promise(r => setTimeout(r, 20000))]);
}
// loading: textures, fonts and models first, then the shaders, then a couple of frames, then the title fades in (nothing pops in half-drawn)
{
  let total = 1, done = 0, frames = 0, ready = false;
  const bar = $('loadBar').querySelector('i'), upd = () => { bar.style.width = Math.round(100 * Math.min(1, (done + (ready ? 1 : 0)) / (total + 1))) + '%'; };
  THREE.DefaultLoadingManager.onProgress = (u, l, t) => { done = l; total = Math.max(total, t); upd(); };
  const fontsOk = document.fonts ? document.fonts.ready : Promise.resolve();
  const texOk = new Promise(r => { THREE.DefaultLoadingManager.onLoad = r; setTimeout(r, 12000); });
  const modelOk = Promise.race([Promise.all(modelsIn), new Promise(r => setTimeout(r, 12000))]);   // (a slow line: start with the stand-ins)
  Promise.all([fontsOk, texOk, modelOk]).then(warmUp).catch(e => console.warn('warm-up:', e)).then(() => { ready = true; booting = false; last = performance.now(); upd(); const wait = () => { if (++frames > 3) { show('title', true); popTo(POP.to, true); $('boot').classList.add('gone'); setTimeout(() => show('boot', false), 700); } else requestAnimationFrame(wait); }; requestAnimationFrame(wait); });
}

let last = performance.now(), hudT = 1;   // (the HUD filled in on the very first frame)
function frame(now) {
  requestAnimationFrame(frame); if (booting) return;
  fxWatch(now - last); const rdt = Math.min(.1, (now - last) / 1000); last = now;
  if (titleUp) { titleCam(rdt); popTick(); } else { keyMove(rdt); camTick(rdt); }
  goldK = titleUp ? Math.min(1, goldK + rdt / 1.2) : Math.max(0, goldK - rdt / 2.6);   // (golden hour on the title, easing to the town's own time as play starts)
  if (net.ver !== seenNet) rebuildRoads();
  if (city.ver !== seenCity) rebuildCity();
  buildFrame(rdt, now / 1000);   // (roads being built: before the traffic moves, so they're closed to it)
  const spd = titleUp ? 1 : S.speed;   // the town lives on behind the title
  if (spd && !S.over) { let left = rdt * spd; while (left > 1e-4) { const d = Math.min(.1, left); simStep(d); left -= d; } }
  const hour = (S.time / DAY * 24) % 24, night = lighting(PH.on ? PH.hour : hour);
  if (countryG) countryG.userData.tick(rdt * (spd ? Math.min(4, spd) : .15), WX.wind, now / 1000);
  if (!titleUp || spd) tickSitesT += rdt; if (tickSitesT > 1) { tickSitesT = 0; tickSites(); }
  tickGarages(rdt * (spd || titleUp ? 1 : 0)); tickBins(); buildHoliday(); tickDogs(rdt * (spd ? Math.min(2, spd) : 0)); tickSprinklers(rdt * (spd ? 1 : 0));
  if (railG) { railG.tick(0, S.time, now / 1000); const h = railG.hornDue(); if (h) sound.trainHorn(h.x, h.z); }
  evFrame(rdt * (spd ? Math.min(4, spd) : 0), now / 1000); updateOccupancy(); drawCars(); drawDebris(); drawDoors(); tickSpray(rdt * (spd ? Math.min(4, spd) : 0)); tickRain(rdt); tickBirds(rdt * (spd ? Math.min(2, spd) : .3), now / 1000); jointThumps();
  skidMat.opacity = .5 - .2 * U.uNight.value; updatePeds(rdt * (spd ? Math.min(2, spd) : 0)); drawSignals(); tickGlints(); drawPedHeads(now / 1000); drawIdlers(now / 1000); tickSchoolZone(now / 1000); updateSparks(rdt); selTick(rdt); drawCoins(now / 1000); coachTick(rdt); updateFx(rdt * (spd ? 1 : 0), now / 1000);
  ovT += rdt; if (ovT > .5) { ovT = 0; paintOverlay(); }
  drawJams(now / 1000);
  hudT += rdt; if (hudT > .25) { hudT = 0; hud(); } hudFx();
  if (undoT > 0) undoT -= rdt; $('undoBtn').classList.toggle('show', undoT > 0 && !titleUp);
  sound.tick(rdt, soundWorld());
  cursor.material.opacity = .6 + .3 * Math.sin(now / 180); previewFx(rdt);
  closeUp();
  draw();
  if (thumbWant && !titleUp && !fly) grabThumb();
}
requestAnimationFrame(frame);

// the version label on the title screen: the number of the game file that actually loaded (a phone holding an old copy shows the old number)
{ const v = new URL(import.meta.url).searchParams.get('v'), el = document.querySelector('.ver'); if (v && el) el.textContent = 'v' + v; }

// offline play: sw.js keeps a copy of every file of this version (sw.js?v=N: a new version gets a fresh copy). Only on a real
// web address (the desktop app has its files on disk already); started once the page has loaded, so it doesn't slow the start.
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  const reg = () => navigator.serviceWorker.register('sw.js?v=' + (new URL(import.meta.url).searchParams.get('v') || '0')).catch(err => console.warn('offline copy: ' + err.message));
  if (document.readyState === 'complete') setTimeout(reg, 1500); else addEventListener('load', () => setTimeout(reg, 1500), { once: true });
}
// the Install button on the title screen: only where the browser offers to install the game (Chrome, Edge, Android)
{
  let ask = null; const btn = $('instBtn'), app = () => matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  // an installed game: ask the browser to keep its saves even when the phone is short of space
  const keep = () => { if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(p => p || navigator.storage.persist()).catch(() => {}); };
  if (app()) keep();
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; btn.classList.add('show'); });
  addEventListener('appinstalled', () => { ask = null; btn.classList.remove('show'); keep(); });
  btn.onclick = () => { sound.start(); if (!ask) return; ask.prompt(); ask.userChoice.then(c => { if (c.outcome === 'accepted') { ask = null; btn.classList.remove('show'); } }).catch(() => {}); };
}

// test hooks
window.FT = {
  frameTris() { const I = renderer.info, up = I.update; let t = 0, c = 0; I.update = function (count, mode, inst) { c++; const k = inst === undefined ? 1 : inst; if (mode === 4 && isFinite(k) && isFinite(count)) t += k * count / 3; return up.call(this, count, mode, inst); }; for (let f = 0; f < 4; f++) FT.render(); I.update = up; return { tris: Math.round(t / 4), calls: Math.round(c / 4) }; },   // (drawn per frame, averaged over 4 frames: the far shadows are redrawn every 2nd/4th frame)
  dbg() { return { tris: renderer.info.render.triangles, calls: renderer.info.render.calls, shadowOn: renderer.shadowMap.enabled, sunCast: sun.castShadow, map: !!sun.shadow.map, ms: sun.shadow.mapSize.x, bg: scene.background && scene.background.isTexture, env: !!scene.environment, cam: sun.shadow.camera.right, sunPos: sun.position.toArray().map(Math.round), q: qName, lite: !!(POST && Q.lite), csm: csm ? csm.cascades : 0, prog: renderer.info.programs.length, geo: renderer.info.memory.geometries, tex: renderer.info.memory.textures, heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : 0 }; },
  get renderer() { return renderer; }, get camera() { return camera; }, get M() { return M; }, get ground() { return ground; }, draw,
  get coach() { return coach; }, coachTick, save, get slot() { return slot; }, get thumb() { return thumb; },
  get net() { return net; }, get events() { return events; }, get scene() { return scene; }, get country() { return countryG; }, get pedHeads() { return pedHeads; }, get idle() { return idleSpots; }, get WX() { return WX; }, weatherAt, get water() { return water; }, get lightning() { return lightning; }, get FOG() { return FOG; }, GF, get glints() { return glints; }, get spray() { return spray; }, get site() { return siteG; }, get scenery() { return sceneryG; }, POST, get lake() { return countryG && countryG.userData.lake; }, get rail() { return railG; }, get birdM() { return birdM; }, get flockXZ() { return [flock.x, flock.z, flock.wire ? 1 : 0, flock.birds[0].x, flock.birds[0].y, flock.birds[0].z]; }, get binM() { return binM; }, garageOpen, get dogs() { return dogs; }, hsh, get cityG() { return cityG; }, get roadsG() { return roadsG; }, along, setLv, toScreen(x, z) { const v = new THREE.Vector3(x, 0, z).project(camera), r = canvas.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }, hover(x, z) { T.mouse = [x, z]; hoverUpdate(); }, get T() { return T; }, get PF() { return PF; }, get previewMesh() { return previewMesh; }, get snapRing() { return snapRing; }, get city() { return city; }, get S() { return S; }, hud, doIchg, unlocked, cam, placeCamera() { fly = zoomTo = coast = null; placeCamera(); }, setTool, click, setSpeed, toggleView,
  // roads being built (round 56): each job's clock, its edges, how much of each piece shows, the machines and cones out
  get builds() { return builds; }, finishBuilds, get dust() { return dust; }, JOB, LJOB, set buildHold(v) { buildHold = v; }, undo,
  buildState() {
    const out = builds.map(j => {
      const site = roadsG && roadsG.userData.sites && roadsG.userData.sites.get('j' + j.id), lay = {};
      if (site) for (const l of site.layers) { const r = lay[l.kind] || (lay[l.kind] = [0, 0]); const n = l.keys.length; r[1] += n;
        if (l.obj.visible) r[0] += l.obj.isInstancedMesh ? l.obj.count : Math.max(0, Math.min(n, (l.obj.geometry.drawRange.start + Math.min(l.obj.geometry.drawRange.count, n * 3)) / 3) - l.obj.geometry.drawRange.start / 3); }
      return { kind: j.kind, id: j.id, t: j.t, L: j.L, N: j.N, ids: j.ids ? [...j.ids] : null, keys: j.keys || null, cones: j.cones ? j.cones.length : 0, site: !!site, lay };
    });
    const m = {}; for (const k in jobMesh) m[k] = jobMesh[k].count;
    return { jobs: out, mesh: m, dust: dust.live };
  },
  step(sec) { for (let t = 0; t < sec; t += .1) simStep(.1); },
  render() { goldK = titleUp ? 1 : 0; if (net.ver !== seenNet) rebuildRoads(); if (city.ver !== seenCity) rebuildCity(); buildFrame(0, performance.now() / 1000); tickRain(.05); tickBins(); buildHoliday(); lighting(PH.on ? PH.hour : (S.time / DAY * 24) % 24); evFrame(.05, performance.now() / 1000); drawCars(); updatePeds(.05); drawIdlers(1); drawCoins(1); drawSignals(); tickGlints(); tickSpray(0); paintOverlay(); drawJams(1); closeUp(); draw(); },
  setHour(h) { S.time = Math.floor(S.time / DAY) * DAY + h / 24 * DAY; },
  soundWorld() { return soundWorld(); },
  soundState() { const c = sound.ctx; return c ? c.state + " t=" + c.currentTime.toFixed(1) : "none"; }, get sound() { return sound; }, get SET() { return SET; }, get cam() { return cam; }, get overlay() { return overlay; },
  pickAt(sx, sy) { const r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2(sx / innerWidth * 2 - 1, -(sy / innerHeight) * 2 + 1), camera); return r.intersectObjects(scene.children, true).slice(0, 4).map(h => [h.object.type, h.object.geometry && h.object.geometry.type, h.object.material && (h.object.material.type + ':' + (h.object.material.color ? h.object.material.color.getHexString() : '')), +h.distance.toFixed(1), h.point.toArray().map(v => +v.toFixed(1)), h.object.count]); },
  closeCam(x, y, z, tx, ty, tz) { closeV = x == null ? null : [x, y, z, tx, ty, tz]; if (!closeV) placeCamera(); },
  look(x, z, dist, yaw = cam.yaw, pitch = cam.pitch) { fly = zoomTo = coast = null; camBox = null; Object.assign(cam, { x, z, dist, yaw, pitch }); placeCamera(); },
  newCity(seed) { newCity(seed); setSpeed(0); },
  pedPos(i) { const w = life.walkers[i]; if (!w) return null; const q = walkPos(w); return [q[0], q[1]]; }, get life() { return life; }, get law() { return law; }, select, onTapWorld, buyLand, doBuild, openPicker, money,
  carPos(i) { const c = net.cars[i]; return c ? [c.x, c.z, c.type] : null; },
  startChal, openChal, chalDone, get chal() { return S.chal; },
  photoOn, photoOff, photoSave, photoHide, get PH() { return PH; }, TILT, lastPhoto: null,
};
