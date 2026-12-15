// Offline test: the installable web app (manifest.webmanifest + sw.js).
// 1. sw.js lists exactly the files the game loads (every module, three.js file, texture, font, model and icon in the repo).
// 2. In Chromium on a real local server: the page is installable, the service worker fills its cache, then with the network
//    off the game still starts, plays and loads its Blender models.
// 3. A new version on the server (?v=N+1) is picked up on the next online visit: a fresh cache, the old one deleted, and
//    the new version then plays offline too.
// node tests/offline.cjs   (needs Playwright with Chromium)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const TYPES = { js: 'text/javascript', html: 'text/html', jpg: 'image/jpeg', png: 'image/png', woff2: 'font/woff2', glb: 'model/gltf-binary', webmanifest: 'application/manifest+json', json: 'application/json' };
let fails = 0; const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const V = +html.match(/game\.js\?v=(\d+)/)[1];

// ---- 1. the lists in sw.js against the repo ----
const box = { self: { location: { href: 'http://x/sw.js?v=' + V }, registration: { scope: 'http://x/' }, addEventListener() {} }, URL };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), box);
const G = box.self.GRIDLOCK;
check('sw.js reads its version from its address', G.V === String(V) && G.CACHE === 'gridlock-v' + V, G.CACHE);
const walk = d => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap(f => f.isDirectory() ? walk(d + '/' + f.name) : [d + '/' + f.name]);
const rootJs = fs.readdirSync(ROOT).filter(f => f.endsWith('.js') && f !== 'sw.js').sort();
check('every game module is listed', JSON.stringify([...G.MODS].sort()) === JSON.stringify(rootJs), rootJs.filter(f => !G.MODS.includes(f)).join(' '));
const map = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/s)[1]).imports;
const mapped = Object.entries(map).filter(([k]) => k.startsWith('./')).map(([k, v]) => [k.slice(2), v]);
check('import map pins every module to the same ?v', mapped.every(([k, v]) => v === './' + k + '?v=' + V) && mapped.length === G.MODS.length - 1, mapped.filter(([k, v]) => v !== './' + k + '?v=' + V).map(x => x[0]).join(' '));
const want = [...walk('lib'), ...walk('assets'), ...walk('icons'), 'manifest.webmanifest'].filter(f => !/LICENSE/.test(f)).sort();
const listed = [...G.MODELS, ...G.FILES].sort();
check('every texture, font, model, icon and three.js file is listed', JSON.stringify(want) === JSON.stringify(listed),
  'missing: ' + want.filter(f => !listed.includes(f)).join(' ') + ' | extra: ' + listed.filter(f => !want.includes(f)).join(' '));
const icons = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8')).icons.map(i => i.src);
check('manifest icons exist and are listed', icons.every(f => fs.existsSync(path.join(ROOT, f)) && G.FILES.includes(f)));

// ---- a local server; `ver` = the version it pretends to be (index.html's ?v rewritten) ----
let ver = V; const hits = []; let down = false;   // (down: the server itself is off too. The browser's own check for a newer sw.js
// goes out whatever setOffline says, so it's the one request allowed to try)
const gameHits = () => hits.filter(h => !h.startsWith('sw.js'));
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://localhost'), f = u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname.slice(1)), fp = path.join(ROOT, f);
  hits.push(f + u.search); if (down) return q.socket.destroy();
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { r.writeHead(404); return r.end(); }
  let body = fs.readFileSync(fp);
  if (f === 'index.html') body = body.toString().replace(new RegExp('\\?v=' + V + '\\b', 'g'), '?v=' + ver);
  r.writeHead(200, { 'Content-Type': TYPES[f.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); r.end(body);
});

(async () => {
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const URLB = 'http://localhost:' + srv.address().port + '/';
  // (a profile on disk: Chromium never offers to install from the private window a plain launch gives)
  const prof = fs.mkdtempSync(path.join(require('os').tmpdir(), 'gridlock-'));
  const ctx = await chromium.launchPersistentContext(prof, { executablePath: process.env.CHROME || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => addEventListener('beforeinstallprompt', () => { window.__offered = true; }));
  await ctx.addInitScript(() => { if (!localStorage.getItem('flowtown.quality')) localStorage.setItem('flowtown.quality', 'low'); localStorage.setItem('flowtown.tut', 'done'); });
  const p = await ctx.newPage(); p.setDefaultTimeout(300000);
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error' || (m.type() === 'warning' && !/GPU stall|GL Driver/.test(m.text()))) errs.push('console.' + m.type() + ': ' + m.text().slice(0, 200)); });
  p.on('requestfailed', r => errs.push('request failed: ' + r.url() + ' ' + (r.failure() || {}).errorText));
  const swState = () => p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); const keys = await caches.keys(); const n = {}; for (const k of keys) n[k] = (await (await caches.open(k)).keys()).length; return { active: r && r.active && r.active.scriptURL, ctl: !!navigator.serviceWorker.controller, caches: n }; });
  const waitSW = async v => { for (let i = 0; i < 240; i++) { const s = await swState(); if (s.active && s.active.endsWith('sw.js?v=' + v) && s.ctl && s.caches['gridlock-v' + v] >= LISTN + 1 && Object.keys(s.caches).length === 1) return s; await p.waitForTimeout(500); } return swState(); };
  const LISTN = G.MODS.length + G.MODELS.length + G.FILES.length;
  const play = async label => {
    await p.waitForSelector('#title.show');
    await p.click('#playBtn'); if (await p.$('#nameTown.show')) await p.click('#nameGo');
    await p.waitForFunction(() => window.FT && FT.glb && FT.glb.length > 0, null, { timeout: 120000 }).catch(() => {});
    const r = await p.evaluate(() => { FT.step(20); FT.render(); return { cars: FT.net.cars.length, glb: (FT.glb || []).length, ver: document.querySelector('.ver').textContent }; });
    check(label + ': the game starts and plays', r.cars > 0 && r.glb > 0, JSON.stringify(r));
    return r;
  };

  // ---- 2. first visit online, then offline ----
  const cdp = await ctx.newCDPSession(p);
  await p.goto(URLB); await p.waitForSelector('#title.show');
  const man = await cdp.send('Page.getAppManifest');
  check('manifest parses with no errors', !!man.url && man.errors.length === 0, JSON.stringify(man.errors));
  let s = await waitSW(V);
  check('service worker active with a full cache (v' + V + ')', s.active && s.caches['gridlock-v' + V] === LISTN + 1, JSON.stringify(s));
  const inst = await cdp.send('Page.getInstallabilityErrors').catch(e => ({ installabilityErrors: [{ errorId: 'cdp: ' + e.message }] }));
  check('Chromium finds it installable', inst.installabilityErrors.length === 0, JSON.stringify(inst.installabilityErrors));
  const offered = await p.evaluate(() => window.__offered === true), shown = await p.$eval('#instBtn', e => e.classList.contains('show'));
  check('Install button shows only once the browser offers it', shown === offered, 'offered ' + offered + ', shown ' + shown);

  await ctx.setOffline(true); down = true; hits.length = 0; errs.length = 0;
  await p.reload();
  const r1 = await play('offline v' + V);
  check('offline: shows v' + V, r1.ver === 'v' + V, r1.ver);
  check('offline: the game asked the server for nothing', gameHits().length === 0, gameHits().slice(0, 5).join(' '));
  check('offline: no errors or failed requests', errs.length === 0, errs.slice(0, 5).join(' | '));

  // ---- 3. a new version on the server ----
  await ctx.setOffline(false); down = false; ver = V + 1; errs.length = 0;
  await p.reload(); await p.waitForSelector('#title.show');
  check('online again: the new page loads straight away', (await p.$eval('.ver', e => e.textContent)) === 'v' + ver);
  s = await waitSW(ver);
  check('new version: fresh cache, old one deleted', s.active && s.active.endsWith('v=' + ver) && JSON.stringify(Object.keys(s.caches)) === JSON.stringify(['gridlock-v' + ver]) && s.caches['gridlock-v' + ver] === LISTN + 1, JSON.stringify(s));
  check('new version: the models are cached under the new ?v', await p.evaluate(async v => !!(await caches.match('assets/models/vehicles.glb?v=' + v)) && !(await caches.match('assets/models/vehicles.glb?v=' + (v - 1))), ver));
  await ctx.setOffline(true); down = true; hits.length = 0; errs.length = 0;
  await p.reload();
  const r2 = await play('offline v' + ver);
  check('offline: shows the new v' + ver, r2.ver === 'v' + ver, r2.ver);
  check('offline: the game asked the server for nothing', gameHits().length === 0, gameHits().slice(0, 5).join(' '));
  check('offline: no errors or failed requests', errs.length === 0, errs.slice(0, 5).join(' | '));

  await ctx.close(); srv.close(); fs.rmSync(prof, { recursive: true, force: true });
  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
