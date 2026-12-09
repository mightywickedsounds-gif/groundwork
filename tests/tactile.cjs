// Tactile tools: node tests/tactile.cjs [screenshot folder]. Needs Playwright with Chromium.
// The tool in use sits pressed in (sunk 2 px, dark top edge), the others stand on a darker edge; hover lifts a tile
// (desktop); key letters show on desktop tiles only. Drawing a road: the end landing on a road clicks once (sound.snap),
// a ring pops and the end of the preview bulges; sliding along the same road doesn't click again. A road that can't go
// shakes once and says why on a small red sign by the spot; placing it anyway shakes it again with a buzz.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || '';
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
    await p.evaluate(() => { FT.setSpeed(0); FT.life.coins = 1e6; window.__snd = { snap: 0, nope: 0, click: 0 }; for (const k of ['snap', 'nope', 'click']) { const f = FT.sound[k]; FT.sound[k] = (...a) => { window.__snd[k]++; return f(...a); }; } });

    // ---- the tiles ----
    // (the settled looks, without the short transitions: this test machine draws only a few frames a second, and a
    // transition doesn't move between frames)
    await p.addStyleTag({ content: '#tools button, #viewBtn, #speed button { transition:none !important; }' });
    if (mobile) await p.tap('#tools button[data-tool=road]'); else await p.keyboard.press('1');
    await p.waitForTimeout(300);
    const tiles = await p.evaluate(() => {
      const st = el => { const c = getComputedStyle(el); return { tf: c.transform, sh: c.boxShadow }; };
      const on = document.querySelector('#tools button[data-tool=road]'), off = document.querySelector('#tools button[data-tool=erase]');
      const kb = [...document.querySelectorAll('#tools button kbd, #viewBtn kbd')].map(k => getComputedStyle(k).display);
      return { on: st(on), off: st(off), onCls: on.className, kb };
    });
    check(tag + ': the tool in use is pressed in 2 px with a dark top edge', tiles.on.tf === 'matrix(1, 0, 0, 1, 0, 2)' && /inset/.test(tiles.on.sh) && tiles.onCls.includes('on'), JSON.stringify(tiles.on));
    check(tag + ': other tiles stand on a darker edge', tiles.off.tf === 'none' && /0px 2px 0px 0px/.test(tiles.off.sh) && !/inset/.test(tiles.off.sh), JSON.stringify(tiles.off));
    check(tag + ': picking a tool clicks', await p.evaluate(() => __snd.click) === 1);
    if (mobile) check(tag + ': no key letters on phone tiles', tiles.kb.every(d => d === 'none'), tiles.kb.join());
    else {
      check(tag + ': key letters on the desktop tiles (Traffic too)', tiles.kb.length === 9 && tiles.kb.every(d => d !== 'none'), tiles.kb.join());
      await p.hover('#tools button[data-tool=curve]'); await p.waitForTimeout(250);
      const hv = await p.evaluate(() => { const c = getComputedStyle(document.querySelector('#tools button[data-tool=curve]')); return { tf: c.transform, bg: c.backgroundColor }; });
      check(tag + ': hover lifts a tile and lights it', hv.tf === 'matrix(1, 0, 0, 1, 0, -1)' && hv.bg === 'rgb(54, 58, 64)', JSON.stringify(hv));
      await p.mouse.move(640, 300); await p.mouse.down(); await p.mouse.up();   // (keep the mouse off the dock; a click on the map with Road sets a pin: let go of it)
      await p.keyboard.press('Escape'); await p.waitForTimeout(100);
      if (!(await p.evaluate(() => FT.T.tool === 'road'))) await p.keyboard.press('1');
    }
    if (OUT) await p.screenshot({ path: path.join(OUT, `tactile-dock-${tag}.png`), clip: { x: 0, y: vp.height - 140, width: vp.width, height: 140 } });

    // ---- snapping: a spot on open ground beside a street, drawing back to the street ----
    const g = await p.evaluate(() => {
      const e = [...FT.net.edges.values()].filter(e => !e.ring && !e.lv && e.len > 70).sort((a, b) => Math.hypot(a.cx - FT.cam.x, a.cz - FT.cam.z) - Math.hypot(b.cx - FT.cam.x, b.cz - FT.cam.z))[0];
      const q = FT.along(e.pts, e.cum, e.len / 2), r = [-q[3], q[2]], at = k => [q[0] + r[0] * k, q[1] + r[1] * k], on = s => { const a = FT.along(e.pts, e.cum, s); return [a[0], a[1]]; };
      FT.cam.x = q[0] + r[0] * 28; FT.cam.z = q[1] + r[1] * 28; FT.cam.dist = 200; FT.placeCamera(); FT.render();
      return { a: at(45), free: at(70), road: at(12.5), road2: [at(12.5)[0] + q[2] * 6, at(12.5)[1] + q[3] * 6], s1: on(e.len / 2 - 18), s2: on(e.len / 2 + 18), len: e.len };
    });
    const hov = async pt => { await p.evaluate(pt => FT.hover(pt[0], pt[1]), pt); await p.waitForTimeout(90); };
    await p.evaluate(a => { FT.T.pts = [a]; }, g.a);
    await hov(g.free);
    check(tag + ': a free end does not click', await p.evaluate(() => __snd.snap) === 0 && await p.evaluate(() => FT.previewMesh.visible));
    await hov(g.road);
    const sn = await p.evaluate(() => ({ n: __snd.snap, bump: FT.PF.bump, ring: FT.snapRing.visible }));
    check(tag + ': the end landing on a road clicks once, a ring pops, the end bulges', sn.n === 1 && (sn.bump > 0 || sn.ring), JSON.stringify(sn));
    await hov(g.road2);
    check(tag + ': sliding along the same road does not click again', await p.evaluate(() => __snd.snap) === 1);
    await p.waitForTimeout(500);
    check(tag + ': the bump settles', await p.evaluate(() => FT.PF.bump === 0 && !FT.snapRing.visible));
    await hov(g.free); await hov(g.road);
    check(tag + ': off the road and back on clicks again', await p.evaluate(() => __snd.snap) === 2);

    // ---- refusals: along the street itself ----
    await p.evaluate(a => { FT.T.pts = [a]; }, g.s1);
    await hov(g.s2);
    const shook = await p.evaluate(() => new Promise(res => { let moved = 0, n = 0; const f = () => { if (Math.hypot(FT.previewMesh.position.x, FT.previewMesh.position.z) > .05) moved++; if (++n < 30) requestAnimationFrame(f); else res(moved); }; requestAnimationFrame(f); }));
    const sign = await p.evaluate(() => { const el = document.getElementById('nope'), r = el.firstChild.getBoundingClientRect(), c = getComputedStyle(el.firstChild); return { show: el.classList.contains('show'), shake: el.classList.contains('shake'), txt: el.firstChild.textContent, bg: c.backgroundColor, x: r.left, y: r.top, w: r.width, h: r.height, hintBad: document.getElementById('hint').classList.contains('bad') }; });
    check(tag + ': a refused road shows the reason on a small red sign', sign.show && sign.txt === "There's already a road there" && sign.bg === 'rgb(201, 34, 27)', JSON.stringify(sign));
    check(tag + ': ...on screen', sign.w > 0 && sign.x >= 0 && sign.y >= 0 && sign.x + sign.w <= vp.width && sign.y + sign.h <= vp.height, JSON.stringify(sign));
    check(tag + ': ...shaking once (sign and preview)', sign.shake && shook > 0, 'frames moved ' + shook);
    check(tag + ': ...and the line at the bottom is not doubled up in red', !sign.hintBad);
    await p.waitForTimeout(600);
    check(tag + ': the shake stops', await p.evaluate(() => FT.PF.shake === 0 && FT.previewMesh.position.x === 0 && FT.previewMesh.position.z === 0));
    await hov([g.s2[0] + 1, g.s2[1] + 1]);
    check(tag + ': the same reason does not shake again by itself', await p.evaluate(() => FT.PF.shake === 0));
    if (OUT) await p.screenshot({ path: path.join(OUT, `tactile-refused-${tag}.png`) });
    if (!mobile) {   // placing it anyway: shake again, a buzz
      const e0 = await p.evaluate(() => FT.net.edges.size);
      await p.evaluate(pt => FT.click(pt[0], pt[1]), g.s2); await p.waitForTimeout(60);
      const again = await p.evaluate(() => ({ nope: __snd.nope, shake: FT.PF.shake, toast: document.getElementById('toast').textContent }));
      check(tag + ': placing it anyway buzzes and shakes again, builds nothing', again.nope === 1 && again.shake > 0 && await p.evaluate(() => FT.net.edges.size) === e0, JSON.stringify(again));
    }
    // not enough coins: the sign says what it costs
    await p.evaluate(() => { FT.life.coins = 0; }); await p.evaluate(a => { FT.T.pts = [a]; }, g.a); await hov(g.free);
    const poor = await p.evaluate(() => ({ show: document.getElementById('nope').classList.contains('show'), txt: document.getElementById('nope').textContent }));
    check(tag + ': not enough coins: the sign says how many', poor.show && /^Need [\d,]+ coins$/.test(poor.txt), JSON.stringify(poor));
    // starting a road: no sign for "too short" (every road starts out that way)
    await p.evaluate(() => { FT.life.coins = 1e6; }); await p.evaluate(a => { FT.T.pts = [a]; }, g.a); await hov([g.a[0] + 2, g.a[1] + 1]);
    check(tag + ': no sign while the road is still too short', await p.evaluate(() => !document.getElementById('nope').classList.contains('show')));
    // dropping the tool: sign and preview go
    await hov(g.s2.map(v => v));
    await p.evaluate(a => { FT.T.pts = [a]; }, g.s1); await hov(g.s2);
    await p.evaluate(() => FT.setTool('')); await p.waitForTimeout(200);
    check(tag + ': putting the tool away clears the sign', await p.evaluate(() => !document.getElementById('nope').classList.contains('show') && !FT.previewMesh.visible));
    await ctx.close();
  }
  check('no page errors', !errs.length, errs.slice(0, 5).join(' | '));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exit(fails ? 1 : 0);
})();
