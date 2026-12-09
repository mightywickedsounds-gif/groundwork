// HUD motion checks: node tests/hudfx.cjs [screenshot folder]. Needs Playwright with Chromium.
// The coin number counts to a new total instead of jumping, a solid +N / -N tag slides off beside it, the gridlock
// needle eases instead of snapping, and the yellow sign shakes once when the needle crosses into the red
// (desktop and phone size; the tag stays on the green sign).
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
  for (const [tag, vp, mobile] of [['desktop', { width: 1280, height: 760 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    await p.addInitScript(() => { localStorage.setItem('flowtown.quality', 'low'); localStorage.setItem('flowtown.tut', 'done'); });
    p.on('pageerror', e => errs.push(tag + ' PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(tag + ' ' + m.text()); });
    await p.route('http://game.test/**', r => {
      const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
      if (!fs.existsSync(fp) || u.pathname.startsWith('/sw.js')) return r.fulfill({ status: 404, body: '' });
      r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body: fs.readFileSync(fp) });
    });
    await p.goto('http://game.test/');
    await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 });
    await p.waitForSelector('#title.show');
    await p.click('#playBtn'); await p.waitForSelector('#nameTown.show'); await p.click('#nameGo'); await p.waitForTimeout(1500);
    await p.evaluate(() => { FT.setSpeed(0); FT.S.meter = 0; });
    await p.waitForTimeout(1500);
    const num = () => p.evaluate(() => +document.getElementById('sCoins').textContent.replace(/,/g, ''));
    // money in: the number counts up, a yellow +450 tag
    // (every drawn frame is recorded in the page: this test machine draws only a few frames a second)
    const rec = ms => p.evaluate(ms => new Promise(res => { const out = [], t0 = performance.now(); const f = () => { const t = document.getElementById('coinTag'), i = t.firstChild, st = getComputedStyle(i), h = document.getElementById('hud').getBoundingClientRect(), r = t.getBoundingClientRect();
      out.push({ n: +document.getElementById('sCoins').textContent.replace(/,/g, ''), tag: t.classList.contains('show') ? { txt: i.textContent, bg: st.backgroundColor, op: st.opacity, tsh: st.textShadow, minus: t.classList.contains('minus'), inHud: r.right <= h.right + .5 && r.left >= h.left } : null });
      if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(out); }; requestAnimationFrame(f); }), ms);
    const c0 = await num();
    await p.evaluate(() => { FT.life.coins += 450; });
    const fr = await rec(1200), seen = new Set(fr.map(f => f.n)), tagInfo = (fr.find(f => f.tag) || {}).tag || null;
    const mids = [...seen].filter(v => v > c0 && v < c0 + 450);
    check(tag + ': coins count up through in-between numbers', mids.length >= 1, `${c0} -> ${[...seen].join(',')}`);
    check(tag + ': ...and land on the new total', await num() === c0 + 450, String(await num()));
    check(tag + ': a solid yellow +450 tag', tagInfo && tagInfo.txt === '+450' && !tagInfo.minus && tagInfo.bg === 'rgb(245, 192, 0)' && tagInfo.op === '1' && tagInfo.tsh === 'none', JSON.stringify(tagInfo));
    check(tag + ': the tag stays on the green sign', tagInfo && tagInfo.inHud, JSON.stringify(tagInfo));
    if (OUT) { await p.evaluate(() => { FT.life.coins += 45; }); await p.waitForTimeout(450); await p.screenshot({ path: path.join(OUT, `hudfx-coins-${tag}.png`), clip: { x: 0, y: 0, width: Math.min(vp.width, 420), height: 260 } }); }
    await p.waitForTimeout(1600);
    check(tag + ': the tag is gone after it slides off', await p.evaluate(() => !document.getElementById('coinTag').classList.contains('show')));
    // money out: counts down, a red -200 tag
    const c1 = await num();
    await p.evaluate(() => { FT.life.coins -= 200; });
    const fo = await rec(900), last = fo[fo.length - 1], t2 = (fo.find(f => f.tag) || {}).tag || {};
    const out = { txt: t2.txt, minus: t2.minus, show: !!t2.txt, mid: fo.map(f => f.n).filter(n => n < c1 && n > c1 - 200), end: last.n };
    check(tag + ': spending shows a red -200 tag and counts down', out.show && out.minus && out.txt === '-200' && out.mid.length >= 1 && out.end === c1 - 200, JSON.stringify(out));
    // close together: one tag adds them up
    await p.waitForTimeout(1800);
    await p.evaluate(() => { FT.life.coins += 30; }); await p.waitForTimeout(150); await p.evaluate(() => { FT.life.coins += 15; }); await p.waitForTimeout(60);
    check(tag + ': two amounts close together add up on one tag', await p.evaluate(() => document.getElementById('coinTag').firstChild.textContent) === '+45');
    // gridlock: the needle eases up, the sign shakes once going into the red
    await p.waitForTimeout(1500);
    await p.evaluate(() => { document.getElementById('jam').classList.remove('shake'); FT.S.meter = .9; });
    const pcts = new Set(); let shook = 0, wasShake = false;
    const t1 = Date.now();
    while (Date.now() - t1 < 2500) {
      const s = await p.evaluate(() => ({ pct: document.getElementById('jamPct').textContent, sh: document.getElementById('jam').classList.contains('shake') }));
      pcts.add(s.pct); if (s.sh && !wasShake) shook++; wasShake = s.sh;
      await p.waitForTimeout(30);
    }
    const mid = [...pcts].map(v => parseInt(v)).filter(v => v > 0 && v < 90);
    check(tag + ': the needle eases (in-between readings)', mid.length >= 4, [...pcts].join(' '));
    check(tag + ': the sign shakes going into the red', shook === 1 && await p.evaluate(() => document.getElementById('jamBar').className === 'bad'));
    if (OUT) await p.screenshot({ path: path.join(OUT, `hudfx-jam-${tag}.png`), clip: { x: Math.max(0, vp.width - 420), y: 0, width: Math.min(vp.width, 420), height: 200 } });
    // staying in the red, or a dip just under the line: no more shaking; out and back in: once more
    await p.evaluate(() => { document.getElementById('jam').classList.remove('shake'); FT.S.meter = .68; }); await p.waitForTimeout(1500);
    await p.evaluate(() => { FT.S.meter = .9; }); await p.waitForTimeout(1500);
    check(tag + ': a small dip and back does not shake again', await p.evaluate(() => !document.getElementById('jam').classList.contains('shake')));
    await p.evaluate(() => { FT.S.meter = .2; }); await p.waitForTimeout(2500);
    await p.evaluate(() => { FT.S.meter = .95; }); await p.waitForTimeout(1500);
    check(tag + ': down and back into the red shakes again', await p.evaluate(() => document.getElementById('jam').classList.contains('shake')));
    // playing on: how often a tag comes up by itself (taxes, shops)
    await p.evaluate(() => { FT.S.meter = 0; FT.setSpeed(4); window.__tags = 0; new MutationObserver(() => { if (document.getElementById('coinTag').classList.contains('show')) window.__tags++; }).observe(document.getElementById('coinTag'), { attributes: true }); });
    await p.waitForTimeout(20000);
    console.log(`     ${tag}: ${await p.evaluate(() => window.__tags)} tags in 20 s at 4x`);
    await ctx.close();
  }
  check('no errors', errs.length === 0, errs.slice(0, 5).join(' | '));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})();
