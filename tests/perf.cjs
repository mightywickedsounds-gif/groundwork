// Frame-time check: node tests/perf.cjs [phone|laptop|both] [seconds] [json out]   (PROF=prefix saves the CPU profiles; WX=rain|storm|fog = in that weather)
// A grown town (seed 7, the 8 districts round the middle bought and built up, 15 game minutes of traffic), measured for
// a mid-range phone profile (412x915 CSS px at 2.625 dpr, touch, so the medium setting; CPU slowed 4x) and a laptop
// with integrated graphics (1536x864 at 1.25 dpr, the high setting; CPU slowed 2x):
//   sim     = the traffic and town simulation alone, ms per step (200 steps from the same state, same dice)
//   paused  = drawing only (the same frozen moment every run): main-thread time per frame and the gap between frames
//   gpu     = one frame drawn and waited for until the GPU has finished (readPixels), CPU not slowed
//   playing = at 1x: main-thread time per frame (the game's frame() call, WebGL calls included) and the gap
//   parts   = where the time goes while playing (CPU profile, inclusive ms per frame of each function)
// Uses the real GPU when Chromium finds one; otherwise SwiftShader (software rendering on the CPU), so the gaps and
// `gpu` are then far slower than a real device: compare them before/after, not with a real phone.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WHICH = process.argv[2] || 'both', SECS = +(process.argv[3] || 8), OUTF = process.argv[4];
// WX=rain|storm|fog: the same run in steady rain (wet roads, spray, reflections, wipers), a thunderstorm, or thick
// morning fog (put over the game's own weather, so an older copy of the game can be measured the same way)
const WXH = { rain: '{ rain: .8, wet: 1, gloom: .95, storm: false }', storm: '{ rain: 1, wet: 1, gloom: .95, storm: true }', fog: '{ rain: 0, wet: 0, gloom: 0, storm: false }' }[process.env.WX];
const WX_HOOK = !WXH ? '' : `\n;{ const w0 = weatherAt; weatherAt = t => ({ ...w0(t), ...${WXH} }); }` + (process.env.WX === 'fog' ? `\n;if (typeof fogNow !== 'undefined') fogNow = () => ({ k: .9, lift: 0, gaps: .3 });` : '');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', html: 'text/html', woff2: 'font/woff2', glb: 'model/gltf-binary', json: 'application/json', webmanifest: 'application/manifest+json' };
const PROFILES = {
  phone: { ctx: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true }, cpu: 4, cam: { x: 0, z: -20, dist: 240, yaw: .9, pitch: .55 } },
  laptop: { ctx: { viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 }, cpu: 2, cam: { x: 0, z: -20, dist: 240, yaw: .9, pitch: .55 } },
};
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
const avg = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
async function launch() {
  // try the real GPU first; fall back to SwiftShader
  for (const args of [['--enable-gpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-unsafe-webgpu'], ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']]) {
    const b = await chromium.launch({ args: [...args, '--enable-precise-memory-info', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
    const p = await b.newPage(); await p.setContent('<canvas id=c></canvas>');
    const gpu = await p.evaluate(() => { const g = document.getElementById('c').getContext('webgl2'); if (!g) return null; const x = g.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER); });
    await p.close();
    if (gpu && (!/SwiftShader|llvmpipe|software/i.test(gpu) || args.includes('--use-angle=swiftshader'))) return { b, gpu };
    await b.close();
  }
}
async function run(b, gpu, name) {
  const P = PROFILES[name], ctx = await b.newContext(P.ctx), p = await ctx.newPage(); p.setDefaultTimeout(600000);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => {
    localStorage.clear(); localStorage.setItem('flowtown.tut', 'done');
    // the same town and traffic every run (re-seeded before each step that must match: three.js draws from it too)
    let seed = 99; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647; window.__seed = s => { seed = s; };
    // time spent inside each animation-frame callback (the game's frame())
    const raf = window.requestAnimationFrame.bind(window); window.__f = { on: false, cpu: [], at: [] };
    window.requestAnimationFrame = cb => raf(t => { const t0 = performance.now(); cb(t); if (window.__f.on) { window.__f.cpu.push(performance.now() - t0); window.__f.at.push(t0); } });
  });
  await p.route('http://game.test/**', r => {
    const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
    if (!fs.existsSync(fp)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body: f === 'game.js' && WX_HOOK ? fs.readFileSync(fp).toString() + WX_HOOK : fs.readFileSync(fp) });
  });
  await p.goto('http://game.test/'); await p.waitForSelector('#title.show');
  await p.evaluate(() => document.getElementById('playBtn').click()); await p.waitForTimeout(300);
  if (await p.$('#nameTown.show')) await p.evaluate(() => document.getElementById('nameGo').click());
  await p.waitForTimeout(1500);
  const town = await p.evaluate(() => {
    __seed(99); FT.newCity(7); FT.setSpeed(0); FT.life.coins = 1e8;
    for (const [i, j] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) FT.buyLand([i, j], 0);
    // a mid-size town: let homes and shops fill the streets freely (as if the player had kept jobs open), add some
    // businesses, then run the traffic for a while so the roads hold a normal day's cars and walkers
    for (let k = 0; k < 1500; k++) FT.city.regrow(1.5);
    const E = [...FT.net.edges.values()].filter(e => !e.lv && e.len > 50 && FT.city.inCity(e.cx, e.cz)); let r = 1;
    const R = () => (r = (r * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 30; k++) { const e = E[Math.floor(R() * E.length)]; FT.doBuild({ e, s: e.len / 2, sg: R() < .5 ? 1 : -1 }, ['diner', 'cafe', 'gas', 'hardware', 'grocery', 'office'][k % 6]); }
    FT.select(null); FT.setHour(7); FT.step(900); FT.setHour(10);
    const ds = document.getElementById('daySum'); if (ds.classList.contains('show')) document.getElementById('dsGo').click();
    return { cars: FT.net.cars.length, buildings: FT.city.buildings.length, edges: FT.net.edges.size, walkers: FT.life.walkers.length, q: FT.dbg().q, pr: FT.renderer.getPixelRatio(), canvas: [FT.renderer.domElement.width, FT.renderer.domElement.height] };
  });
  await p.waitForFunction(() => FT.glb && FT.trees && FT.props && FT.people, null, { timeout: 300000 }).catch(() => {});
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.CPU || P.cpu });
  await p.evaluate(c => { FT.look(c.x, c.z, c.dist, c.yaw, c.pitch); FT.setHour(10); FT.setSpeed(0); }, P.cam);
  await p.waitForTimeout(4000);   // warm up: shaders, models swapped in, shadow maps
  const tri = await p.evaluate(() => FT.frameTris());
  const timed = async () => { await p.evaluate(() => { __f.cpu = []; __f.at = []; __f.on = true; }); await p.waitForTimeout(SECS * 1000); return p.evaluate(() => { __f.on = false; return { cpu: __f.cpu, at: __f.at }; }); };
  // 1) the traffic and town simulation alone: 200 steps from the same state with the same dice
  const sim = await p.evaluate(() => { __seed(7); const t0 = performance.now(); FT.step(20); return +((performance.now() - t0) / 200).toFixed(2); });
  // 2) paused: everything drawn each frame, the simulation not running (the same frozen moment in every run)
  const fp = await timed();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  // 3) the whole picture drawn and waited for (readPixels makes the GPU finish): with SwiftShader this is the GPU's work
  const gpuFrame = await p.evaluate(() => { const gl = FT.renderer.getContext(), px = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    FT.render(); sync(); const t0 = performance.now(); for (let i = 0; i < 4; i++) { FT.render(); sync(); } return +((performance.now() - t0) / 4).toFixed(1); });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.CPU || P.cpu });
  // 4) playing at 1x (no profiler running, it would slow the frames down)
  await p.evaluate(() => FT.setSpeed(1));
  const f = await timed();
  // 5) then where the time goes while playing: a CPU profile over the same number of seconds
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await p.evaluate(() => { __f.cpu = []; __f.at = []; __f.on = true; });
  await cdp.send('Profiler.start');
  await p.waitForTimeout(SECS * 1000);
  const { profile } = await cdp.send('Profiler.stop');
  const n = await p.evaluate(() => { __f.on = false; return __f.cpu.length; });
  if (process.env.PROF) fs.writeFileSync(process.env.PROF + '-' + name + '.cpuprofile', JSON.stringify(profile));   // (open in Chrome DevTools > Performance)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const fpg = fp.at.slice(1).map((t, i) => t - fp.at[i]);
  const gaps = f.at.slice(1).map((t, i) => t - f.at[i]);
  // inclusive time per function (each sample counted once per function on its stack), per frame
  const byId = new Map(profile.nodes.map(nd => [nd.id, nd])), parent = new Map();
  for (const nd of profile.nodes) for (const c of nd.children || []) parent.set(c, nd.id);
  const incl = new Map(), self = new Map(), dts = profile.timeDeltas;
  profile.samples.forEach((id, k) => {
    const dt = (dts[k + 1] !== undefined ? dts[k + 1] : 0) / 1000, seen = new Set(); let cur = id, top = true;
    while (cur !== undefined) {
      const nd = byId.get(cur), cf = nd.callFrame, key = (cf.functionName || '(anon)') + ' ' + path.basename(cf.url.split('?')[0]) + ':' + (cf.lineNumber + 1);
      if (top) { self.set(key, (self.get(key) || 0) + dt); top = false; }
      if (!seen.has(key)) { seen.add(key); incl.set(key, (incl.get(key) || 0) + dt); }
      cur = parent.get(cur);
    }
  });
  const list = (m, k) => [...m].filter(([key]) => !/^\(|program|idle|garbage/.test(key) || /garbage/.test(key)).sort((a, b) => b[1] - a[1]).slice(0, k).map(([key, v]) => [key, +(v / n).toFixed(2)]);
  const res = { profile: name, gpu, cpuSlowdown: +process.env.CPU || P.cpu, town, tri, frames: f.cpu.length, secs: SECS,
    cpu: { avg: +avg(f.cpu).toFixed(2), p50: +pct(f.cpu, .5).toFixed(2), p95: +pct(f.cpu, .95).toFixed(2) },
    gpuFrame, sim,
    paused: { cpu: +avg(fp.cpu).toFixed(2), cpuP50: +pct(fp.cpu, .5).toFixed(2), gap: +avg(fpg).toFixed(1), frames: fp.cpu.length },
    gap: { avg: +avg(gaps).toFixed(1), p50: +pct(gaps, .5).toFixed(1), p95: +pct(gaps, .95).toFixed(1), fps: +(1000 / avg(gaps)).toFixed(1) },
    inclusive: list(incl, 40), self: list(self, 25), errors: errs.slice(0, 5) };
  await ctx.close();
  return res;
}
(async () => {
  const { b, gpu } = await launch();
  console.log('GPU: ' + gpu);
  const out = [];
  for (const name of WHICH === 'both' ? ['phone', 'laptop'] : [WHICH]) {
    const r = await run(b, gpu, name); out.push(r);
    console.log(`\n== ${name} (${JSON.stringify(r.town)}; CPU slowed ${r.cpuSlowdown}x)`);
    console.log(`frames ${r.frames} in ${r.secs}s  tris ${r.tri.tris} calls ${r.tri.calls}`);
    console.log(`simulation: ${r.sim} ms per step`);
    console.log(`paused (drawing only): cpu per frame avg ${r.paused.cpu} p50 ${r.paused.cpuP50}  frame gap ${r.paused.gap}  (${r.paused.frames} frames)`);
    console.log(`whole frame drawn + GPU finished (unthrottled): ${r.gpuFrame} ms`);
    console.log('playing at 1x:');
    console.log(`cpu per frame ms: avg ${r.cpu.avg}  p50 ${r.cpu.p50}  p95 ${r.cpu.p95}`);
    console.log(`frame gap ms:     avg ${r.gap.avg}  p50 ${r.gap.p50}  p95 ${r.gap.p95}  (${r.gap.fps} fps)`);
    console.log('inclusive ms/frame:'); for (const [k, v] of r.inclusive) console.log('  ' + v.toFixed(2).padStart(7) + '  ' + k);
    console.log('self ms/frame:'); for (const [k, v] of r.self) console.log('  ' + v.toFixed(2).padStart(7) + '  ' + k);
    if (r.errors.length) console.log('errors: ' + r.errors.join(' | '));
  }
  if (OUTF) fs.writeFileSync(OUTF, JSON.stringify(out, null, 1));
  await b.close();
})();
