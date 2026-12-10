// Trailer recording rig: runs the game in a hidden Chromium and hands its clock to us, so every recorded frame is exactly
// 1/FPS of game time after the one before, however long the software renderer takes to draw it.
//   const R = await rig({ w, h, q })   R.page, R.tick(ms) = one frame on, R.grab(file) = the picture (canvas only, or with
//   the page's own signs and buttons when ui = true), R.auto(on) = let the real clock run (loading, warming up)
// The game's clock: performance.now, Date.now, requestAnimationFrame, setTimeout/setInterval and CSS animations all run
// on a virtual time VT that only moves when tick() is called (or, in auto mode, with the real clock).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', hdr: 'application/octet-stream', html: 'text/html', glb: 'model/gltf-binary', woff2: 'font/woff2', json: 'application/json', webmanifest: 'application/manifest+json' };

const SHIM = () => {
  const rNow = performance.now.bind(performance), rRAF = window.requestAnimationFrame.bind(window), rST = window.setTimeout.bind(window);
  const dateNow = Date.now.bind(Date), d0 = dateNow();
  let VT = rNow(), manual = false, id = 1, raf = [], timers = new Map();
  performance.now = () => VT;
  Date.now = () => d0 + VT;
  const RD = Date; window.Date = class extends RD { constructor(...a) { if (a.length) super(...a); else super(d0 + VT); } static now() { return d0 + VT; } };
  window.requestAnimationFrame = cb => { const k = id++; raf.push([k, cb]); return k; };
  window.cancelAnimationFrame = k => { raf = raf.filter(r => r[0] !== k); };
  window.setTimeout = (fn, ms = 0, ...a) => { const k = id++; timers.set(k, { t: VT + Math.max(0, +ms || 0), fn, a }); return k; };
  window.setInterval = (fn, ms = 0, ...a) => { const k = id++; timers.set(k, { t: VT + Math.max(1, +ms || 0), fn, a, every: Math.max(1, +ms || 0) }); return k; };
  window.clearTimeout = window.clearInterval = k => { timers.delete(k); };
  const runTimers = () => {
    for (let guard = 0; guard < 500; guard++) {
      let best = null; for (const [k, t] of timers) if (t.t <= VT && (!best || t.t < best[1].t)) best = [k, t];
      if (!best) return; const [k, t] = best;
      if (t.every) t.t += t.every; else timers.delete(k);
      try { typeof t.fn === 'function' ? t.fn(...t.a) : eval(t.fn); } catch (e) { console.error('timer', e && e.message); }
    }
  };
  const frame = () => { runTimers(); const q = raf; raf = []; for (const [, cb] of q) try { cb(VT); } catch (e) { console.error('raf', e && e.message, e && e.stack); } };
  // CSS animations and transitions follow the virtual clock too
  const css = ms => { for (const a of document.getAnimations()) { try { if (a.playState === 'finished') continue; a.pause(); a.currentTime = (a.currentTime || 0) + ms; } catch (e) { /* */ } } };
  const pump = () => { if (manual) return; const n = rNow(); VT += Math.min(100, n - (pump.last || n)); pump.last = n; frame(); rRAF(pump); };
  rRAF(pump);
  window.__rig = {
    get VT() { return VT; },
    manual(on) { manual = on; if (!on) { pump.last = rNow(); for (const a of document.getAnimations()) try { if (a.playState === 'paused') a.play(); } catch (e) { /* */ } rRAF(pump); } },
    tick(ms) { VT += ms; css(ms); frame(); },
    // advance without drawing: timers only (used for long skips)
    skip(ms) { VT += ms; runTimers(); },
  };
};

// test-style hooks added to the end of game.js (same module: they see the game's own variables)
const HOOKS = `
;window.FT.tr = {
  get titleUp() { return titleUp; }, set titleUp(v) { titleUp = v; }, get fly() { return fly; }, set fly(v) { fly = v; },
  get goldK() { return goldK; }, set goldK(v) { goldK = v; }, get closeV() { return closeV; }, set closeV(v) { closeV = v; },
  get PH() { return PH; }, photoHidden: typeof photoHidden === 'function' ? photoHidden : null, get sound() { return sound; },
  CV: null, fov: null, wx: null, fog: null, allSh: true, collectAt, toast, get S() { return S; },
  play, newCity, townData, load, get slot() { return slot; }, get fleet() { return fleet; }, burst: typeof burst === 'function' ? burst : null, U, sky: typeof sky !== 'undefined' ? sky : null,
  get scene() { return scene; }, get renderer() { return renderer; }, get csm() { return csm; }, get sun() { return sun; }, get POST() { return POST; },
};
// the film camera: FT.tr.CV = [eye x, y, z, target x, y, z] (null = the game's own camera); FT.tr.fov = lens (degrees)
{ const cu0 = closeUp; closeUp = function () {
    const V = FT.tr.CV; if (!V) return cu0();
    const fov = FT.tr.fov || 45; if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); if (csm) csm.updateFrustums(); }
    camera.position.set(V[0], V[1], V[2]); camera.lookAt(V[3], V[4], V[5]); camera.updateMatrixWorld();
    const h = V[1] - Math.max(0, hillH(V[0], V[2])), near = Math.max(.15, Math.min(60, h * .3));
    if (Math.abs(camera.near - near) > .02) { camera.near = near; camera.updateProjectionMatrix(); if (csm) csm.updateFrustums(); }
    const d = Math.hypot(V[0] - V[3], V[1] - V[4], V[2] - V[5]); scene.fog.near = 700 + d * .9; scene.fog.far = 3000 + d * 2.4;
    cam.x = V[3]; cam.z = V[5]; cam.dist = Math.max(4, Math.min(1500, d));
  };
}
// every shadow cascade redrawn every frame (the game spreads the far ones over frames: a moving film camera would see them lag)
FT.tr.shadows = () => { for (const l of (csm ? csm.lights : [sun])) { const sh = l.shadow; if (sh.__tr) continue; sh.__tr = 1; let v = true; Object.defineProperty(sh, 'needsUpdate', { get() { return v; }, set(x) { v = FT.tr.allSh ? true : x; } }); } };
// weather and fog on cue: FT.tr.wx = t => ({ rain, wet, gloom, storm }), FT.tr.fog = h => ({ k, lift, gaps })
{ const w0 = weatherAt; weatherAt = t => FT.tr.wx ? FT.tr.wx(t, w0) : w0(t); }
{ const f0 = fogNow; fogNow = h => FT.tr.fog ? FT.tr.fog(h, f0) : f0(h); }
// out of the title into the town, with no camera flight and nothing on screen
FT.tr.enter = () => { if (titleUp) { titleUp = false; goldK = 0; document.getElementById('title').classList.remove('show'); document.body.classList.remove('titleUp'); } for (const el of document.querySelectorAll('.screen.show')) el.classList.remove('show'); fly = zoomTo = coast = null; };
// which of the game's on-map marks show in the film: FT.tr.marks = { jam, coin, rage, sel, cursor, spark } (true = shown)
FT.tr.marks = { jam: false, coin: true, rage: false, sel: false, cursor: false, spark: true };
// the sky's reflection map (wet roads, glass, paint) redone whenever the sun or the night has moved: the game limits it to
// once every 2.5 s of the clock, and the film's clock runs at 1/30 s a frame, so it would keep the light of the last load
{ const d0 = draw; draw = function () {
    if (FT.tr.noDraw) return;
    if (sky) { const s = sky.U.uSun.value, k = [s.x, s.y, s.z].map(v => Math.round(v * 10)).join() + ':' + Math.round(sky.U.uNight.value * 8); if (k !== FT.tr.envK) { FT.tr.envK = k; sky.env(scene, true); } }
    const M = FT.tr.marks, H = [...(M.jam ? [] : jamMarks), ...(M.coin ? [] : [coinMesh]), ...(M.rage ? [] : [rageMesh]), ...(M.sel ? [] : [selRing]), ...(M.cursor ? [] : [cursor, pin, hoverMesh]), ...(M.spark ? [] : [sparks])].filter(o => o && o.visible);
    for (const o of H) o.visible = false; try { d0(); } finally { for (const o of H) o.visible = true; }
  };
}
FT.tr.Q = Q;
FT.tr.snapHud = () => { hfx.snap = true; hud(); hudFx(); };
// page CSS for the film (a style element whose text the shots set)
FT.tr.css = t => { let el = document.getElementById('trCss'); if (!el) { el = document.createElement('style'); el.id = 'trCss'; document.head.appendChild(el); } el.textContent = t || ''; };
FT.tr.loadTown = d => { if (!load(d)) return false; townSwapped(); FT.tr.envK = null; return true; };
`;

async function rig({ w = 1920, h = 1080, q = 'high', log = console.log, extraHooks = '' } = {}) {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage(); page.setDefaultTimeout(600000);
  await page.addInitScript(q => { localStorage.setItem('flowtown.quality', q); localStorage.setItem('flowtown.tut', 'done'); localStorage.setItem('flowtown.snd', '0'); }, q);
  await page.addInitScript(SHIM);
  const errs = [];
  page.on('pageerror', e => { errs.push(e.message); log('PAGEERR ' + e.message); });
  page.on('console', m => { if (m.type() === 'error') { errs.push(m.text()); log('console: ' + m.text()); } });
  page.on('dialog', d => d.accept());
  await page.route('http://game.test/**', r => {
    const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
    if (!fs.existsSync(fp) || u.pathname.startsWith('/sw.js')) return r.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(fp); if (f === 'game.js') body = body.toString() + HOOKS + extraHooks;
    r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body });
  });
  await page.goto('http://game.test/');
  await page.waitForFunction(() => window.FT && FT.net, null, { timeout: 600000 });
  await page.waitForSelector('#title.show', { timeout: 600000 });
  const R = {
    browser: b, page, errs,
    ev: (fn, arg) => page.evaluate(fn, arg),
    manual: on => page.evaluate(on => __rig.manual(on), on),
    tick: ms => page.evaluate(ms => __rig.tick(ms), ms),
    // one frame on, then the picture in the same task (a WebGL canvas is only readable right after it is drawn)
    async frame(ms, file, { ui = false, fmt = 'jpeg' } = {}) {
      if (ui || !file) { await page.evaluate(ms => __rig.tick(ms), ms); if (file) await R.grab(file, { ui }); return; }
      const d = await page.evaluate(([ms, fmt]) => { __rig.tick(ms); return document.getElementById('view').toDataURL('image/' + fmt, .95); }, [ms, fmt]);
      fs.writeFileSync(file, Buffer.from(d.split(',')[1], 'base64'));
    },
    // the canvas as drawn by the last frame (jpeg q .95 or png), written to file
    async grab(file, { ui = false } = {}) {
      if (ui) { await page.screenshot({ path: file, type: file.endsWith('.png') ? 'png' : 'jpeg', quality: file.endsWith('.png') ? undefined : 95 }); return; }
      const png = file.endsWith('.png');
      const d = await page.evaluate(png => document.getElementById('view').toDataURL(png ? 'image/png' : 'image/jpeg', .95), png);
      fs.writeFileSync(file, Buffer.from(d.split(',')[1], 'base64'));
    },
    close: () => b.close(),
  };
  return R;
}
module.exports = { rig, ROOT };
