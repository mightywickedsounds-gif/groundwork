// Smoke test of the desktop app: starts it (twice), checks the game loads from app://gridlock/, plays, loads its Blender
// models, saves, and finds the save again after a restart. Needs `npm install` here first, and Playwright.
// node smoke.cjs   (on Linux without a screen: xvfb-run node smoke.cjs)
const { _electron } = require('playwright');
const path = require('path'), fs = require('fs'), os = require('os');
let fails = 0; const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'prepare.cjs')], { stdio: 'inherit' });
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'gridlock-smoke-'));
const start = async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: [__dirname, '--user-data-dir=' + data, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await app.firstWindow(); p.setDefaultTimeout(300000);
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error' || (m.type() === 'warning' && !/GPU stall|GL Driver|Electron Security/.test(m.text()))) errs.push('console.' + m.type() + ': ' + m.text().slice(0, 200)); });
  p.on('requestfailed', r => errs.push('request failed: ' + r.url()));
  return { app, p, errs };
};
(async () => {
  let { app, p, errs } = await start();
  await p.evaluate(() => { localStorage.setItem('flowtown.quality', 'low'); localStorage.setItem('flowtown.tut', 'done'); });
  await p.waitForSelector('#title.show');
  check('loads from app://gridlock/', p.url() === 'app://gridlock/index.html', p.url());
  check('title shows the game version', /^v\d+$/.test(await p.$eval('.ver', e => e.textContent)));
  check('no offline service worker in the app', await p.evaluate(() => navigator.serviceWorker.getRegistration().then(r => !r, () => true)));
  await p.click('#playBtn'); if (await p.$('#nameTown.show')) { await p.fill('#townIn', 'Smoke Test'); await p.click('#nameGo'); }
  await p.waitForFunction(() => window.FT && FT.glb && FT.glb.length > 0, null, { timeout: 120000 }).catch(() => {});
  const r = await p.evaluate(() => { FT.step(20); FT.render(); FT.save(); return { cars: FT.net.cars.length, glb: (FT.glb || []).length, gl2: !!document.createElement('canvas').getContext('webgl2'), name: FT.S.name }; });
  check('the game plays with its Blender models', r.cars > 0 && r.glb > 0 && r.gl2, JSON.stringify(r));
  check('no errors', errs.length === 0, errs.slice(0, 5).join(' | '));
  await app.close();
  ({ app, p, errs } = await start());
  await p.waitForSelector('#title.show');
  const slots = await p.$eval('#slots', e => e.textContent);
  check('the saved town is there after a restart', /Smoke Test/.test(slots), slots.slice(0, 80));
  await app.close();
  fs.rmSync(data, { recursive: true, force: true });
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
