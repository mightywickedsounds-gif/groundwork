// Title screen checks: node tests/title.cjs [screenshot folder]. Needs Playwright with Chromium.
// The film shots move the camera and dip to black between shots, the light is golden hour on the title and eases back
// to the town's own time after Play, the city limit sign shows the saved town's people (counting up), the sign buttons
// (Continue / New Town / Challenges / Settings) are solid and on screen, New Town goes to an empty slot or asks which
// town to replace, and Play sounds the sting (desktop and phone size).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || require('os').tmpdir();
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', hdr: 'application/octet-stream', html: 'text/html', glb: 'model/gltf-binary', woff2: 'font/woff2', json: 'application/json', webmanifest: 'application/manifest+json' };
// test hooks, added to the end of game.js as it is served (same module: it sees the game's own variables)
const HOOKS = `
;window.FT.tt = {
  get goldK() { return goldK; }, get kind() { return shot && shot.kind; }, get orbit() { return orbit; }, SHOT_S, SHOTS,
  toEnd() { orbit = SHOT_S - .05; },
  shots() { return SHOTS.map((k, n) => { const s = makeShot(k, n); return { want: k, got: s.kind, ok: [s.a, s.b].every(c => ['x', 'z', 'dist', 'yaw', 'pitch'].every(q => Number.isFinite(c[q]))) }; }); },
  get stings() { return stings; }, get savedPop() { return (readMeta(slot) || {}).pop; },
};
let stings = 0; { const s0 = sound.sting; sound.sting = () => { stings++; s0(); }; }`;
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const errs = [];
  for (const [tag, vp, mobile] of [['desktop', { width: 1280, height: 760 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    await p.addInitScript(() => { localStorage.setItem('flowtown.quality', 'low'); localStorage.setItem('flowtown.tut', 'done'); });
    p.on('pageerror', e => errs.push(tag + ' PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(tag + ' ' + m.text()); });
    p.on('dialog', d => d.accept());
    await p.route('http://game.test/**', r => {
      const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
      if (!fs.existsSync(fp) || u.pathname.startsWith('/sw.js')) return r.fulfill({ status: 404, body: '' });
      let body = fs.readFileSync(fp); if (f === 'game.js') body = body.toString() + HOOKS;
      r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body });
    });
    const tap = sel => mobile ? p.tap(sel) : p.click(sel);
    const txt = sel => p.$eval(sel, e => e.textContent.trim());
    await p.goto('http://game.test/');
    await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 });
    await p.waitForSelector('#title.show'); await p.waitForTimeout(1200);

    // a first visit: no saved town
    check(`${tag}: no save: the yellow button starts a new town`, (await txt('#playBtn')) === 'New Town');
    check(`${tag}: no save: no separate New Town button`, await p.$eval('#newBtn', e => getComputedStyle(e).display === 'none'));
    check(`${tag}: no save: the sign reads POP 0`, (await txt('#titlePop')) === 'POP 0');
    check(`${tag}: golden hour on the title`, (await p.evaluate(() => FT.tt.goldK)) === 1);
    // the buttons: solid sign plates, on screen
    const btns = await p.evaluate(() => ['playBtn', 'chalBtn', 'setBtn', 'credBtn'].map(id => { const e = document.getElementById(id), r = e.getBoundingClientRect(), st = getComputedStyle(e);
      return { id, on: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width > 0, solid: !/rgba\([^)]*,\s*0?\.\d+\)/.test(st.backgroundColor) && st.opacity === '1', tsh: st.textShadow }; }));
    check(`${tag}: title buttons on screen`, btns.every(x => x.on), JSON.stringify(btns.filter(x => !x.on)));
    check(`${tag}: title buttons solid, no text shadow`, btns.every(x => x.solid && x.tsh === 'none'), JSON.stringify(btns.filter(x => !x.solid || x.tsh !== 'none')));
    // the film: every kind of shot can be made; the camera moves; a dip to black at the end of a shot, then the next shot
    const sh = await p.evaluate(() => FT.tt.shots());
    check(`${tag}: five kinds of shot, all with sane numbers`, sh.length === 5 && sh.every(s => s.ok), JSON.stringify(sh));
    const c0 = await p.evaluate(() => FT.camera.position.toArray()); await p.waitForTimeout(1500);
    const c1 = await p.evaluate(() => FT.camera.position.toArray());
    check(`${tag}: the camera moves on the title`, Math.hypot(c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]) > .05, JSON.stringify([c0, c1].map(c => c.map(Math.round))));
    const k0 = await p.evaluate(() => FT.tt.kind);
    await p.evaluate(() => FT.tt.toEnd());
    const fade = await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(+document.getElementById('titleFade').style.opacity)))));
    check(`${tag}: dips to black between shots`, fade > .8, 'opacity ' + fade);
    await p.waitForFunction(() => FT.tt.orbit < 1 && FT.tt.orbit > .3, null, { timeout: 30000 });
    const k1 = await p.evaluate(() => FT.tt.kind), mid = await p.evaluate(() => +document.getElementById('titleFade').style.opacity);
    check(`${tag}: the next shot follows (and fades in)`, k1 !== k0 && mid < .9, `${k0} -> ${k1}, fade ${mid}`);
    await p.screenshot({ path: path.join(OUT, `title-${tag}.png`) });

    // Play: the sting sounds, the light eases back to the town's own time
    await tap('#playBtn'); await p.waitForSelector('#nameTown.show'); await p.fill('#townIn', 'Sting Town'); await tap('#nameGo');
    check(`${tag}: Play sounds the sting`, (await p.evaluate(() => FT.tt.stings)) === 1);
    check(`${tag}: sound running after Play`, /^running/.test(await p.evaluate(() => FT.soundState())), await p.evaluate(() => FT.soundState()));
    await p.waitForFunction(() => FT.tt.goldK === 0, null, { timeout: 60000 }).catch(() => {});
    check(`${tag}: the light eases back to the town's own time`, (await p.evaluate(() => FT.tt.goldK)) === 0);
    await p.waitForFunction(() => !document.getElementById('title').classList.contains('show'), null, { timeout: 10000 }).catch(() => {});
    check(`${tag}: no dip to black left over the game`, (await p.evaluate(() => +document.getElementById('titleFade').style.opacity)) === 0);

    // back to the title: the sign shows the saved town's people, counting up to it
    await p.evaluate(() => { FT.setSpeed(0); FT.save(); });
    await tap('#menuBtn');
    // (every drawn frame from the moment the title opens is recorded in the page: this test machine draws only a few a second)
    await p.evaluate(() => { const out = window.__pops = [], t0 = performance.now(); const f = () => { if (document.getElementById('title').classList.contains('show')) out.push(+document.getElementById('titlePop').textContent.replace(/\D/g, '')); if (performance.now() - t0 < 6000) requestAnimationFrame(f); }; requestAnimationFrame(f); });
    await tap('#quitBtn'); await p.waitForSelector('#title.show'); await p.waitForTimeout(3000);
    const seen = await p.evaluate(() => window.__pops);
    const want = await p.evaluate(() => FT.tt.savedPop), last = seen[seen.length - 1];
    check(`${tag}: the sign shows the saved town's people`, want > 0 && last === want, `sign ${last}, save ${want}`);
    check(`${tag}: the number counts up`, seen.some(v => v < want), `first frames ${seen.slice(0, 4).join(',')}`);
    check(`${tag}: with a save: Continue + New Town`, (await txt('#playBtn')) === 'Continue' && await p.$eval('#newBtn', e => getComputedStyle(e).display !== 'none'));
    check(`${tag}: golden hour again on the title`, await p.waitForFunction(() => FT.tt.goldK === 1, null, { timeout: 60000 }).then(() => true).catch(() => false));

    if (!mobile) {
      // New Town: the first empty slot; with all three full, pick the one to replace (Cancel backs out)
      for (const n of [2, 3]) {
        await tap('#newBtn'); await p.waitForSelector('#nameTown.show');
        check(`desktop: New Town goes to empty slot ${n}`, (await p.evaluate(() => FT.slot)) === n);
        await p.fill('#townIn', 'Town ' + n); await tap('#nameGo'); await p.waitForTimeout(800);
        await p.evaluate(() => { FT.setSpeed(0); FT.save(); }); await tap('#menuBtn'); await tap('#quitBtn'); await p.waitForSelector('#title.show');
      }
      await tap('#newBtn');
      check('desktop: all slots full: asks which to replace', (await txt('#slotLbl')) === 'Replace which?' && !(await p.$('#nameTown.show')));
      await tap('#importBtn');
      check('desktop: Cancel backs out', (await txt('#slotLbl')) === 'Towns');
      await tap('#newBtn'); await p.click('#slots .slot[data-n="1"]'); await p.waitForSelector('#nameTown.show');
      check('desktop: replacing slot 1 starts a new town there', (await p.evaluate(() => FT.slot)) === 1 && !(await p.evaluate(() => localStorage.getItem('flowtown.save.v2'))));
      await p.fill('#townIn', 'Fresh Start'); await tap('#nameGo'); await p.waitForTimeout(800);
      check('desktop: the new town is named', (await p.evaluate(() => FT.S.name)) === 'Fresh Start');
    }
    await ctx.close();
  }
  await b.close();
  check('no errors', !errs.length, errs.slice(0, 5).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'all passed'); process.exit(fails ? 1 : 0);
})();
