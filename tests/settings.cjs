// Settings screen checks: node tests/settings.cjs [screenshot folder]. Needs Playwright with Chromium.
// Every choice is pressed, saved to localStorage, survives a reload and changes what it should (clock, speeds, traffic
// colours, traffic view at the start, edge scroll, inverted tilt, the four volumes).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || require('os').tmpdir();
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', hdr: 'application/octet-stream', html: 'text/html', glb: 'model/gltf-binary', woff2: 'font/woff2', json: 'application/json', webmanifest: 'application/manifest+json' };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errs = [];
  async function open(vp, mobile) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: !!mobile, hasTouch: !!mobile });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    await p.addInitScript(() => { if (!localStorage.getItem('flowtown.quality')) localStorage.setItem('flowtown.quality', 'low'); localStorage.setItem('flowtown.tut', 'done'); });
    p.on('pageerror', e => errs.push('PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    await p.route('http://game.test/**', r => {
      const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
      if (!fs.existsSync(fp) || u.pathname.startsWith('/sw.js')) return r.fulfill({ status: 404, body: '' });
      r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body: fs.readFileSync(fp) });
    });
    await p.goto('http://game.test/');
    await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 });
    await p.waitForSelector('#title.show');
    return { p, ctx };
  }
  const { p, ctx } = await open({ width: 1280, height: 760 });
  // defaults
  const d0 = await p.evaluate(() => ({ ...FT.SET }));
  check('defaults: view off, edge off, tilt normal, 12 hour, mph, standard colours', !d0.view && !d0.edge && !d0.invTilt && d0.clock === 12 && d0.units === 'mph' && !d0.cb, JSON.stringify(d0));
  // open from the title
  await p.click('#setBtn');
  check('settings opens from the title', await p.evaluate(() => document.getElementById('settings').classList.contains('show')));
  const fits = await p.evaluate(() => { const r = document.querySelector('#settings .panel').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight, sh: document.querySelector('#settings .panel').scrollHeight, ch: document.querySelector('#settings .panel').clientHeight }; });
  check('desktop: the whole panel fits on screen without scrolling', fits.top >= 0 && fits.bottom <= fits.h && fits.sh <= fits.ch + 1, JSON.stringify(fits));
  check('four volume sliders', (await p.$$('#vols input')).length === 4);
  await p.screenshot({ path: path.join(OUT, 'settings-desktop.png') });
  // press every choice
  const press = async (k, label) => p.click(`#settings .opt[data-k="${k}"] button:has-text("${label}")`);
  await press('view', 'On at start'); await press('edge', 'On'); await press('invTilt', 'Inverted'); await press('clock', '24 hour'); await press('units', 'km/h'); await press('cb', 'Colour-blind');
  await p.$eval('#vols input[data-v="master"]', el => { el.value = 35; el.dispatchEvent(new Event('input')); });
  await p.$eval('#vols input[data-v="ambience"]', el => { el.value = 20; el.dispatchEvent(new Event('input')); });
  const on = await p.evaluate(() => [...document.querySelectorAll('#settings .opt')].map(r => r.dataset.k + '=' + (r.querySelector('button.on') || {}).textContent).join(' '));
  check('pressed buttons light up', on.includes('view=On at start') && on.includes('clock=24 hour') && on.includes('units=km/h') && on.includes('cb=Colour-blind') && on.includes('invTilt=Inverted') && on.includes('edge=On'), on);
  const stored = await p.evaluate(() => ({ set: JSON.parse(localStorage.getItem('flowtown.set')), vol: JSON.parse(localStorage.getItem('flowtown.vol')) }));
  check('saved to localStorage', stored.set.view === true && stored.set.edge === true && stored.set.invTilt === true && stored.set.clock === 24 && stored.set.units === 'kmh' && stored.set.cb === true && Math.abs(stored.vol.master - .35) < .01 && Math.abs(stored.vol.ambience - .2) < .01, JSON.stringify(stored));
  await p.click('#setBack');
  // reload: still there
  await p.reload(); await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 }); await p.waitForSelector('#title.show');
  const d1 = await p.evaluate(() => ({ set: { ...FT.SET }, master: FT.sound.vol.master, slider: document.querySelector('#vols input[data-v="master"]').value }));
  check('survives a reload (settings and volumes)', d1.set.clock === 24 && d1.set.units === 'kmh' && d1.set.cb && d1.set.view && d1.set.edge && d1.set.invTilt && Math.abs(d1.master - .35) < .01 && d1.slider === '35', JSON.stringify(d1));
  // play: traffic view on at the start, 24 hour clock
  await p.click('#playBtn'); if (await p.$('#nameTown.show')) await p.click('#nameGo');
  await p.waitForTimeout(800);
  await p.evaluate(() => { FT.setSpeed(0); FT.step(60); });
  const g = await p.evaluate(() => ({ view: FT.S.view, ov: !!(FT.overlay && FT.overlay.visible), tile: document.getElementById('viewBtn').classList.contains('on'), clock: document.getElementById('clock').textContent }));
  check('traffic view on at the start', g.view && g.ov && g.tile, JSON.stringify(g));
  await p.waitForTimeout(400);
  const clk24 = await p.evaluate(() => document.getElementById('clock').textContent);
  check('24 hour clock', /^\d\d:\d\d$/.test(clk24), clk24);
  // colour-blind palette: no green-dominant lane in the overlay; blue for free roads
  const cols = await p.evaluate(() => { FT.render(); const c = FT.overlay.geometry.attributes.color; let green = 0, blue = 0; for (let i = 0; i < c.count; i++) { const r = c.getX(i), g = c.getY(i), b = c.getZ(i); if (g > r + .2 && g > b + .2) green++; if (b > r + .3) blue++; } return { n: c.count, green, blue }; });
  check('colour-blind traffic view: blue, never green', cols.green === 0 && cols.blue > 0, JSON.stringify(cols));
  await p.evaluate(() => { FT.look(0, 40, 260, .55, .9); FT.render(); }); await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, 'settings-cb-view.png') });
  // km/h on a driver's card
  const card = await p.evaluate(() => { const c = FT.net.cars.find(c => c.pid && !c.hide && FT.life.person(c.pid)); if (!c) return 'no driver'; FT.select({ k: 'p', id: c.pid }); const t = document.getElementById('card').textContent; FT.select(null); return t; });
  check('speeds in km/h on a driver card', /Speed\d+km\/h/.test(card.replace(/\s+/g, '')), card.slice(0, 160));
  // edge scroll: the mouse resting at the right edge moves the camera
  await p.evaluate(() => FT.look(0, 40, 300, 0, .8));
  const x0 = await p.evaluate(() => [FT.cam.x, FT.cam.z]);
  await p.mouse.move(1279, 380); await p.waitForTimeout(700);
  const x1 = await p.evaluate(() => [FT.cam.x, FT.cam.z]);
  await p.mouse.move(640, 380); await p.waitForTimeout(100);
  check('edge scroll moves the camera', Math.hypot(x1[0] - x0[0], x1[1] - x0[1]) > 20, JSON.stringify([x0, x1]));
  // inverted tilt: right-drag down lowers the pitch instead of raising it
  const pt = async () => p.evaluate(() => FT.cam.pitch);
  await p.evaluate(() => FT.look(0, 40, 300, 0, .8));
  let a = await pt(); await p.mouse.move(640, 300); await p.mouse.down({ button: 'right' }); for (let i = 1; i <= 8; i++) await p.mouse.move(640, 300 + i * 6); await p.mouse.up({ button: 'right' });
  let bb = await pt(); check('inverted tilt: dragging down tilts the other way', bb < a - .02, a.toFixed(3) + ' -> ' + bb.toFixed(3));
  // back to normal from the pause menu, and the clock follows at once
  await p.click('#menuBtn'); await p.click('#menuSetBtn');
  await p.click('#settings .opt[data-k="invTilt"] button:has-text("Normal")'); await p.click('#settings .opt[data-k="clock"] button:has-text("12 hour")');
  await p.click('#settings .opt[data-k="edge"] button:has-text("Off")'); await p.click('#settings .opt[data-k="units"] button:has-text("mph")');
  await p.click('#settings .opt[data-k="view"] button:has-text("Off at start")');
  const clk12 = await p.evaluate(() => document.getElementById('clock').textContent);
  check('12 hour clock (from the pause menu, at once)', /^\d{1,2}:\d\d(am|pm)$/.test(clk12), clk12);
  await p.click('#setBack'); await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, 'settings-12h.png'), clip: { x: 0, y: 0, width: 520, height: 200 } }); await p.click('#menuSetBtn');
  check('traffic view choice also switches it now', await p.evaluate(() => !FT.S.view));
  await p.click('#setBack'); await p.click('#closeBtn');
  await p.evaluate(() => FT.look(0, 40, 300, 0, .8));
  a = await pt(); await p.mouse.move(640, 300); await p.mouse.down({ button: 'right' }); for (let i = 1; i <= 8; i++) await p.mouse.move(640, 300 + i * 6); await p.mouse.up({ button: 'right' });
  bb = await pt(); check('normal tilt: dragging down tilts up', bb > a + .02, a.toFixed(3) + ' -> ' + bb.toFixed(3));
  const x2 = await p.evaluate(() => [FT.cam.x, FT.cam.z]); await p.mouse.move(1279, 380); await p.waitForTimeout(500); const x3 = await p.evaluate(() => [FT.cam.x, FT.cam.z]); await p.mouse.move(640, 380);
  check('edge scroll off: the camera stays', Math.hypot(x3[0] - x2[0], x3[1] - x2[1]) < 1, JSON.stringify([x2, x3]));
  const ccard = await p.evaluate(() => { const c = FT.net.cars.find(c => c.pid && !c.hide && FT.life.person(c.pid)); if (!c) return 'no driver'; FT.select({ k: 'p', id: c.pid }); const t = document.getElementById('card').textContent; FT.select(null); return t; });
  check('speeds back in mph', /Speed\d+mph/.test(ccard.replace(/\s+/g, '')), ccard.slice(0, 160));
  await ctx.close();
  // phone: the panel scrolls inside the screen
  const ph = await open({ width: 390, height: 760 }, true);
  await ph.p.click('#setBtn');
  const pf = await ph.p.evaluate(() => { const el = document.querySelector('#settings .panel'), r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: innerWidth, h: innerHeight, scroll: el.scrollHeight > el.clientHeight }; });
  check('phone: the panel stays on screen (scrolls inside)', pf.top >= 0 && pf.bottom <= pf.h && pf.left >= 0 && pf.right <= pf.w, JSON.stringify(pf));
  const over = await ph.p.evaluate(() => [...document.querySelectorAll('#settings .opt button')].filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent));
  check('phone: no button label cut off', over.length === 0, over.join(', '));
  await ph.p.screenshot({ path: path.join(OUT, 'settings-phone.png') });
  await ph.p.evaluate(() => { const el = document.querySelector('#settings .panel'); el.scrollTop = el.scrollHeight; });
  await ph.p.screenshot({ path: path.join(OUT, 'settings-phone-end.png') });
  await ph.ctx.close();
  check('no errors', errs.length === 0, errs.slice(0, 5).join(' | '));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
