// Screenshots of every screen and panel at phone and desktop size: node tests/ui-shots.cjs [outdir] [game folder]
// (the game folder defaults to this repo; pass an older checkout to shoot "before" pictures). Needs Playwright with Chromium.
// Also checks that no panel runs off the screen and that numbers use tabular figures.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = path.resolve(process.argv[2] || path.join(require('os').tmpdir(), 'ui-shots'));
const ROOT = path.resolve(process.argv[3] || path.join(__dirname, '..'));
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { js: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', html: 'text/html', glb: 'model/gltf-binary', woff2: 'font/woff2', json: 'application/json', webmanifest: 'application/manifest+json' };
// test hooks for the shots only, added to the end of game.js as it is served (same module, so it sees the game's own functions)
const HOOKS = `
;window.FT.ui = {
  daySummary, scanPush, showMenu, toast, setTool,
  undo() { undoT = 8; },
  coach(t) { $('coachTxt').textContent = t; $('coach').classList.add('show'); },
};`;
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const SIZES = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [size, opt] of Object.entries(SIZES)) {
    const ctx = await b.newContext({ ...opt, deviceScaleFactor: 2 });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    const errs = [];
    p.on('pageerror', e => errs.push('PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    await p.addInitScript(() => { localStorage.setItem('flowtown.quality', 'low'); localStorage.setItem('flowtown.scan', '1'); });
    await p.route('http://game.test/**', r => {
      const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
      if (!fs.existsSync(fp) || u.pathname.startsWith('/sw.js')) return r.fulfill({ status: 404, body: '' });
      let body = fs.readFileSync(fp);
      if (f === 'game.js') body = body.toString() + HOOKS;
      r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body });
    });
    const shot = async name => { await p.waitForTimeout(350); await p.screenshot({ path: path.join(OUT, `${name}-${size}.png`) }); };
    const fits = async (sel, name) => {
      const r = await p.evaluate(s => { const el = document.querySelector(s); if (!el) return null; const q = el.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom, w: innerWidth, h: innerHeight }; }, sel);
      check(`${size}: ${name} on screen`, r && r.l >= -1 && r.t >= -1 && r.r <= r.w + 1 && r.b <= r.h + 1, JSON.stringify(r));
    };
    await p.goto('http://game.test/');
    await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 });
    await p.waitForSelector('#title.show');
    // boot (it fades out as soon as the title is ready: shown again for the picture)
    await p.evaluate(() => { const b = document.getElementById('boot'); b.classList.add('show'); b.classList.remove('gone'); b.querySelector('#loadBar i').style.width = '64%'; });
    await shot('01-boot');
    await p.evaluate(() => { const b = document.getElementById('boot'); b.classList.remove('show'); });
    // a fresh town: name it
    await p.click('#playBtn'); await p.waitForSelector('#nameTown.show');
    await p.fill('#townIn', 'Cedar Hollow');
    await shot('03-name');
    await p.click('#nameGo'); await p.waitForTimeout(1500);
    await p.evaluate(() => { FT.setSpeed(0); FT.step(1200); FT.setHour(8.25); for (const el of document.querySelectorAll('.screen.show')) el.classList.remove('show'); FT.setSpeed(0); FT.render(); });
    await p.evaluate(() => FT.ui.coach('Drag to move, scroll to zoom'));
    await shot('05-play-coach');
    await p.evaluate(() => { document.getElementById('coach').classList.remove('show'); FT.coach.on = false; });
    // scanner, a toast, the road tool (level buttons + hint), undo
    await p.evaluate(() => {
      FT.ui.scanPush({ code: '10-50', txt: 'Crash on Main St', x: 0, z: 0 }); FT.ui.scanPush({ code: 'TICKET', txt: 'Speeding on Pecan Ave, 52 in a 35', x: 0, z: 0 }); FT.ui.scanPush({ code: 'CLEAR', txt: 'Main St open again', x: 0, z: 0 });
      FT.ui.setTool('road'); FT.ui.undo(); FT.ui.toast('Road built'); FT.render();
    });
    await shot('06-play-road');
    if (size === 'phone') { await p.evaluate(() => { FT.ui.setTool(''); document.getElementById('hud').classList.add('open'); }); await shot('07-hud-open'); await p.evaluate(() => document.getElementById('hud').classList.remove('open')); }
    await p.evaluate(() => { FT.ui.setTool(''); FT.ui.toast('Need 1,200 coins', true); });
    await shot('08-toast-bad');
    // cards: a person, a business, a home
    await p.evaluate(() => { const c = FT.net.cars.find(c => c.pid && !c.hide && FT.life.person(c.pid) && FT.life.person(c.pid).work); if (c) FT.select({ k: 'p', id: c.pid }); });
    await shot('09-card-person'); await fits('#card', 'person card');
    await p.evaluate(() => { const b = FT.life.bmap && [...FT.life.bmap.values()].find(b => b.biz && b.biz.staff.length > 2); if (b) FT.select({ k: 'b', id: b.id }); });
    await shot('10-card-business'); await fits('#card', 'business card');
    await p.evaluate(() => { const b = [...FT.life.bmap.values()].find(b => b.kind === 'house' && [...FT.life.people.values()].some(p => p.home === b.id)); if (b) FT.select({ k: 'b', id: b.id }); });
    await shot('11-card-home');
    await p.evaluate(() => FT.select(null));
    // the build picker on a street
    await p.evaluate(() => { const e = [...FT.net.edges.values()].find(e => !e.lv && e.len > 60); FT.openPicker({ e, s: e.len / 2, sg: 1 }); });
    await shot('12-pick'); await fits('#pick .panel', 'build picker');
    await p.evaluate(() => document.getElementById('pick').classList.remove('show'));
    // the end of the day
    await p.evaluate(() => FT.ui.daySummary({ day: 3, sum: { biz: 1840, tax: 620, fines: 150, upkeep: 300, spent: 1200, bonus: 400, net: 1510, trips: 2310, late: 12, crashes: 2, skids: 0, stops: 4, arrests: 1, people: 412, mood: { rep: 74, out: 1, in: 3, gripe: { txt: 'Twenty minutes to get across Main St.', who: 'Rosa Diaz', st: 'Pecan Ave' } } } }));
    await shot('13-day'); await fits('#daySum .panel', 'day summary');
    await p.evaluate(() => document.getElementById('daySum').classList.remove('show'));
    // pause menu
    await p.evaluate(() => FT.ui.showMenu(true));
    await shot('14-menu');
    await p.click('#menuSetBtn');
    await shot('15-settings'); await fits('#settings .panel', 'settings');
    await p.evaluate(() => document.querySelector('#settings .panel').scrollTop = 9999);
    if (size === 'phone') await shot('16-settings-end');
    await p.click('#setBack'); await p.waitForTimeout(200);
    // photo mode: only its panel on screen
    await p.click('#menuPhoto');
    await shot('14b-photo'); await fits('#photo', 'photo panel');
    await p.evaluate(() => { FT.photoOff(); FT.setSpeed(0); });
    await p.evaluate(() => { document.getElementById('menu').classList.remove('show'); });
    // numbers: tabular figures on the coins, the clock and the counts
    const tn = await p.evaluate(() => ['#clock', '#sCoins', '#sPop', '#jamPct'].map(s => getComputedStyle(document.querySelector(s)).fontVariantNumeric));
    check(`${size}: tabular numbers on clock, coins, counts, gridlock`, tn.every(v => v.includes('tabular-nums')), tn.join(' | '));
    // back to the title: the saved town has a card
    await p.evaluate(() => FT.save()); await p.click('#menuBtn'); await p.click('#quitBtn'); await p.waitForSelector('#title.show'); await p.waitForTimeout(1200);
    await shot('02-title'); await fits('.titleCol', 'title column');
    await p.click('#credBtn'); await shot('17-credits'); await p.click('#credBack');
    await p.click('#chalBtn'); await shot('18-challenges'); await fits('#chal .panel', 'challenge list'); await p.click('#chalBack');
    // a challenge result
    await p.evaluate(() => { FT.startChal('school'); });
    await p.waitForTimeout(1500);
    await p.evaluate(() => { const r = FT.chal; if (r) { r.score = r.score || 120; r.over = true; FT.chalDone(); } });
    await shot('19-challenge-end'); await fits('#chalEnd .panel', 'challenge result');
    check(`${size}: no page errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'all passed', '->', OUT);
  process.exit(fails ? 1 : 0);
})();
