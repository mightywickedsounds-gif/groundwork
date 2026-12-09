// Browser checks for the Challenges (round 45): node tests/challenges.cjs [screenshot folder]. Needs Playwright with Chromium.
// The title's Challenges list, starting one (its town, rules and sign), the run saved and carried on, a run played to its
// end (stars, best score kept), restart, and back to the player's own town with nothing of it lost.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || null;
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', hdr: 'application/octet-stream', html: 'text/html', woff2: 'font/woff2', glb: 'model/gltf-binary' };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [w, h, tag] of [[1280, 760, 'desktop'], [390, 760, 'phone']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: tag === 'phone' });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    await p.addInitScript(() => { localStorage.setItem('flowtown.quality', 'low'); localStorage.setItem('flowtown.tut', 'done'); });
    const errs = []; p.on('pageerror', e => errs.push('PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/GPU stall|GL_|WebGL/.test(m.text())) errs.push(m.text()); });
    await p.route('http://game.test/**', r => {
      const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
      if (!fs.existsSync(fp)) return r.fulfill({ status: 404, body: '' });
      r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body: fs.readFileSync(fp) });
    });
    await p.goto('http://game.test/');
    await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 });
    await p.waitForSelector('#title.show');
    // a town of the player's own in slot 1 first: it must come back as it was
    await p.click('#playBtn'); if (await p.$('#nameTown.show')) { await p.fill('#townIn', 'Home Town'); await p.click('#nameGo'); }
    await p.evaluate(() => { FT.setSpeed(0); FT.life.coins = 4321; FT.save(); });
    const home = await p.evaluate(() => ({ name: FT.S.name, edges: FT.net.edges.size, seed: FT.S.seed }));
    await p.click('#menuBtn'); await p.click('#quitBtn'); await p.waitForSelector('#title.show');
    // the list
    await p.click('#chalBtn'); await p.waitForSelector('#chal.show');
    const list = await p.evaluate(() => [...document.querySelectorAll('#chalList .ch')].map(b => b.querySelector('b').textContent));
    check(tag + ': six challenges listed', list.length === 6, list.join(', '));
    const fit = await p.evaluate(() => { const r = document.querySelector('#chal .panel').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0; });
    check(tag + ': the list fits on the screen', fit);
    if (OUT) await p.screenshot({ path: path.join(OUT, `chal-list-${tag}.png`) });
    // start one: No lights allowed (its town, its rules, the sign)
    await p.click('#chalList .ch[data-id="nolights"]');
    await p.waitForFunction(() => FT.chal && FT.chal.id === 'nolights' && !document.getElementById('title').classList.contains('show'), null, { timeout: 60000 });
    await p.waitForTimeout(1500);
    const st = await p.evaluate(() => {
      FT.hud(); FT.setTool('signal'); const t = { tool: FT.T.tool, toast: document.getElementById('toast').textContent }; FT.setTool('');
      return { lights: [...FT.net.nodes.values()].filter(n => n.sig).length, speed: FT.S.speed, people: FT.life.people.size, budget: FT.life.budget, coins: document.getElementById('sCoins').textContent,
        goal: document.getElementById('goalTxt').textContent, time: document.getElementById('nextTxt').textContent, lbl: document.querySelector('#next .gl').textContent, town: document.getElementById('town').textContent, ...t,
        lock: document.querySelector('#tools [data-tool="signal"]').classList.contains('lock'), ringLock: document.querySelector('#tools [data-tool="ring"]').classList.contains('lock') };
    });
    check(tag + ': the town has no lights and starts paused', st.lights === 0 && st.speed === 0 && st.people > 200, JSON.stringify(st));
    check(tag + ': its budget on the sign, the goal and the time', st.budget === 6000 && st.coins === '6,000' && /flow/i.test(st.goal) && /Starts/.test(st.time) && st.lbl === 'TIME' && st.town === 'No lights allowed', JSON.stringify(st));
    check(tag + ': Lights are banned, roundabouts are not', st.lock && !st.ringLock && st.tool !== 'signal' && /challenge/.test(st.toast), JSON.stringify(st));
    if (OUT) await p.screenshot({ path: path.join(OUT, `chal-start-${tag}.png`) });
    // a light from wider roads is taken out again
    const lit = await p.evaluate(() => { const n = [...FT.net.nodes.values()].find(m => m.edges.size >= 3 && !m.ring); FT.net.toggleSignal(n.id); FT.setTool('lanes'); FT.setTool(''); FT.buyLand && 0; return n.id; });
    await p.evaluate(() => { FT.T.tool = 'oneway'; const e = [...FT.net.edges.values()].find(e => !e.ring && e.kind === 'street'); const q = FT.along(e.pts, e.cum, e.len / 2); FT.hover(q[0], q[1]); FT.click(q[0], q[1]); FT.setTool(''); });
    check(tag + ': no light survives an edit', await p.evaluate(id => !FT.net.nodes.get(id).sig, lit));
    // play a little, quit (the run is saved), the player's town comes back
    await p.evaluate(() => { FT.setSpeed(1); FT.step(30); });
    const mid = await p.evaluate(() => ({ t: FT.S.time, n: FT.chal.n }));
    await p.click('#menuBtn');
    check(tag + ': Restart challenge shows in the menu', await p.evaluate(() => getComputedStyle(document.getElementById('menuRestart')).display !== 'none'));
    await p.click('#quitBtn'); await p.waitForSelector('#title.show');
    const back = await p.evaluate(() => ({ name: FT.S.name, edges: FT.net.edges.size, seed: FT.S.seed, coins: FT.life.coins, chal: !!FT.chal, saved: !!localStorage.getItem('flowtown.chal.run'), budget: FT.life.budget, lights: FT.life.has('signal') || FT.life.rung === 0 }));
    check(tag + ': back to the player\'s own town', back.name === home.name && back.seed === home.seed && back.edges === home.edges && back.coins === 4321 && !back.chal && back.budget == null, JSON.stringify(back));
    check(tag + ': the run is kept to carry on', back.saved);
    await p.click('#chalBtn'); await p.waitForSelector('#chal.show');
    check(tag + ': the list says carry on', await p.evaluate(() => document.querySelector('#chalList .ch[data-id="nolights"] em').textContent === 'Carry on'));
    await p.click('#chalList .ch[data-id="nolights"]');
    await p.waitForFunction(() => FT.chal && FT.chal.id === 'nolights' && !document.getElementById('title').classList.contains('show'), null, { timeout: 60000 });
    const res = await p.evaluate(() => ({ t: FT.S.time, n: FT.chal.n, lights: [...FT.net.nodes.values()].filter(n => n.sig).length, ban: FT.life.has('signal') }));
    check(tag + ': carried on where it was, rules still on', Math.abs(res.t - mid.t) < 1 && res.lights === 0 && !res.ban, JSON.stringify([mid, res]));
    // play it to the end: the result sign, stars, the best kept
    await p.evaluate(() => { FT.setSpeed(0); for (let k = 0; k < 40 && !FT.chal.over; k++) FT.step(20); });
    await p.waitForSelector('#chalEnd.show', { timeout: 30000 });
    const end = await p.evaluate(() => ({ over: FT.chal.over, score: FT.chal.score, stars: document.querySelectorAll('#ceStars i.on').length, rows: document.getElementById('ceRows').textContent, best: JSON.parse(localStorage.getItem('flowtown.chal') || '{}').nolights, saved: !!localStorage.getItem('flowtown.chal.run') }));
    check(tag + ': the result sign with a score and the best kept', end.over && end.score > .2 && end.score < 1 && /Score/.test(end.rows) && end.best && Math.abs(end.best.best - end.score) < 1e-9 && !end.saved, JSON.stringify(end));
    if (OUT) await p.screenshot({ path: path.join(OUT, `chal-end-${tag}.png`) });
    // try again: a fresh run of the same
    await p.click('#ceAgain');
    const again = await p.evaluate(() => ({ id: FT.chal && FT.chal.id, over: FT.chal && FT.chal.over, n: FT.chal && FT.chal.n, end: document.getElementById('chalEnd').classList.contains('show') }));
    check(tag + ': try again starts it afresh', again.id === 'nolights' && !again.over && !again.n && !again.end, JSON.stringify(again));
    // the others start too (their towns build and their signs read)
    for (const id of ['fix', 'school', 'bypass', 'ring', 'grow']) {
      await p.evaluate(i => FT.startChal(i, true), id);
      const s = await p.evaluate(() => { FT.hud(); FT.step(2); return { id: FT.chal.id, goal: document.getElementById('goalTxt').textContent, time: document.getElementById('nextTxt').textContent, people: FT.life.people.size, coins: document.getElementById('sCoins').textContent }; });
      check(tag + ': ' + id + ' starts', s.id === id && s.goal && s.time && s.people > 30, JSON.stringify(s));
    }
    await p.evaluate(() => FT.startChal('school', true));
    if (OUT) await p.screenshot({ path: path.join(OUT, `chal-school-${tag}.png`) });
    // the bypass: Main St can't be removed
    await p.evaluate(() => FT.startChal('bypass', true));
    const keep = await p.evaluate(() => { FT.setTool('erase'); const e = [...FT.net.edges.values()].find(e => e.kind === 'avenue' && Math.abs(e.cx) < 120 && FT.city.inCity(e.cx, e.cz) && Math.abs(e.cz + 50) < 25); const q = FT.along(e.pts, e.cum, e.len / 2); FT.hover(q[0], q[1]); FT.click(q[0], q[1]); FT.setTool(''); return { still: FT.net.edges.has(e.id), toast: document.getElementById('toast').textContent }; });
    check(tag + ': Main St stays in the bypass challenge', keep.still && /Main St/.test(keep.toast), JSON.stringify(keep));
    // a damaged save: the town comes back from the backup kept when it last loaded, the damaged one put aside
    await p.evaluate(() => localStorage.setItem('flowtown.save.v2', '{"v":2,"net":'));
    await p.reload(); await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 }); await p.waitForTimeout(2000);
    const bak = await p.evaluate(() => ({ name: FT.S.name, edges: FT.net.edges.size, seed: FT.S.seed, bad: !!localStorage.getItem('flowtown.save.v2.bad'), toast: document.getElementById('toast').textContent }));
    check(tag + ': a damaged save loads the backup', bak.name === home.name && bak.seed === home.seed && bak.edges === home.edges && bak.bad && /backup/.test(bak.toast), JSON.stringify(bak));
    check(tag + ': no page errors', !errs.length, errs.slice(0, 5).join(' | '));
    await ctx.close();
  }
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
