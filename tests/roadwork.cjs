// Road works you can watch: node tests/roadwork.cjs [screenshot folder]. Needs Playwright with Chromium.
// A new road is built over a few seconds: graders first (dirt shows behind them, dust off the blades), then the asphalt
// behind the pavers (a roller on it), then the paint behind a striping truck, then the sparkle. The road stays closed to
// traffic until it's done. Widening cones off the new lanes for a moment (a taper, cones down the lane line, an arrow
// board), then opens them. At 4x nothing waits. Undo in the middle drops the job. Desktop and phone (ONLY=desktop|phone).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || '';
if (OUT) fs.mkdirSync(OUT, { recursive: true });
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', hdr: 'application/octet-stream', html: 'text/html', glb: 'model/gltf-binary', woff2: 'font/woff2', json: 'application/json', webmanifest: 'application/manifest+json' };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errs = [];
  for (const [tag, vp, mobile] of [['desktop', { width: 1280, height: 760 }, false], ['phone', { width: 390, height: 844 }, true]].filter(r => !process.env.ONLY || r[0] === process.env.ONLY)) {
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
    await p.evaluate(() => { FT.setSpeed(1); FT.life.coins = 1e7; window.__snd = { magic: 0, thump: 0 }; for (const k of ['magic', 'thump']) { const f = FT.sound[k]; FT.sound[k] = (...a) => { window.__snd[k]++; return f(...a); }; } });
    const shot = async name => { if (!OUT) return; await p.evaluate(() => FT.render()); await p.screenshot({ path: path.join(OUT, `roadwork-${name}-${tag}.png`) }); };
    const look = async (x, z, dist = 150, yaw = null) => p.evaluate(([x, z, d, y]) => { FT.cam.x = x; FT.cam.z = z; FT.cam.dist = d; FT.cam.pitch = .62; if (y != null) FT.cam.yaw = y; FT.placeCamera(); FT.render(); FT.render(); }, [x, z, dist, yaw]);

    // ---- a new road: find open ground beside a street and build a road straight out from it ----
    await p.evaluate(() => { FT.buildHold = true; FT.setTool('road'); });
    const made = await p.evaluate(() => {
      const es = [...FT.net.edges.values()].filter(e => !e.ring && !e.lv && e.len > 60).sort((a, b) => Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
      for (const e of es) for (const sd of [1, -1]) {
        const q = FT.along(e.pts, e.cum, e.len / 2), r = [-q[3] * sd, q[2] * sd], at = k => [q[0] + r[0] * k, q[1] + r[1] * k];
        const n0 = FT.builds.length, a = at(9), z = at(140);
        __snd.magic = 0; __snd.thump = 0;   // (counted from here: the town running at 1x may sparkle on its own, e.g. a milestone)
        FT.T.pts = []; FT.click(a[0], a[1]); FT.click(z[0], z[1]);
        if (FT.builds.length > n0) return { a, z, dir: r, e: e.id };
        FT.T.pts = [];
      }
      return null;
    });
    check(tag + ': a road gets built (somewhere open beside a street)', !!made);
    if (!made) { await ctx.close(); continue; }
    const st0 = await p.evaluate(() => {
      const j = FT.builds[FT.builds.length - 1], ids = [...j.ids], net = FT.net, es = ids.map(id => net.edges.get(id));
      const far = [...net.edges.values()].find(o => !o.bld && !o.ring && !o.lv && o.len > 40), fq = FT.along(far.pts, far.cum, far.len / 2);
      const busy = es.map(e => { const q = FT.along(e.pts, e.cum, e.len / 2); return [net.spawn({ e, x: q[0], z: q[1] }, { e: far, x: fq[0], z: fq[1] }), net.spawn({ e: far, x: fq[0], z: fq[1] }, { e, x: q[0], z: q[1] })]; }).flat();
      return { kind: j.kind, ids: ids.length, bld: es.every(e => e.bld === j.id), shut: net.nShut, magic: __snd.magic, thump: __snd.thump, st: FT.buildState(), busy };
    });
    check(tag + ': the new road is a job, closed to traffic (no trips from or to it)', st0.kind === 'road' && st0.ids > 0 && st0.bld && st0.shut >= st0.ids && st0.busy.every(v => v === 'busy'), JSON.stringify({ ids: st0.ids, shut: st0.shut, busy: st0.busy }));
    check(tag + ': no sparkle yet (a thump as the work starts)', st0.magic === 0 && st0.thump === 1, JSON.stringify({ magic: st0.magic, thump: st0.thump }));
    const J0 = st0.st.jobs[0];
    check(tag + ': its pieces are drawn apart, nothing of it shown yet', J0.site && J0.lay.pave && J0.lay.pave[0] === 0 && J0.lay.paint[0] === 0 && J0.lay.dirt, JSON.stringify(J0.lay));
    // the clock held at moments through the job
    const at = async t => p.evaluate(t => { const j = FT.builds[FT.builds.length - 1]; j.t = t; FT.render(); return FT.buildState(); }, t);
    const mid = [(made.a[0] + made.z[0]) / 2, (made.a[1] + made.z[1]) / 2];
    await look(mid[0], mid[1], mobile ? 170 : 130, Math.atan2(made.dir[0], made.dir[1]) + 1.2);
    const g = await at(.9);
    const L = g.jobs[0].lay;
    check(tag + ': grading: graders out, dirt behind them, curbs coming', g.mesh.grader > 0 && L.dirt[0] > 0 && L.dirt[0] < L.dirt[1] && L.pave[0] === 0, JSON.stringify({ m: g.mesh, dirt: L.dirt, curb: L.curb }));
    await p.evaluate(() => { FT.buildHold = false; }); await p.waitForTimeout(400); await p.evaluate(() => { FT.buildHold = true; });
    const g2 = await at(.9); void g2;
    check(tag + ': dust off the blades', await p.evaluate(() => FT.dust.live) > 0);
    await shot('1-grading');
    const pv = await at(2.85), LP = pv.jobs[0].lay;
    check(tag + ': paving: asphalt partway, pavers and rollers out, no paint yet', LP.pave[0] > 0 && LP.pave[0] < LP.pave[1] && pv.mesh.paver > 0 && pv.mesh.roller > 0 && pv.mesh.screed === pv.mesh.paver && LP.paint[0] === 0 && pv.mesh.grader === 0, JSON.stringify({ m: pv.mesh, pave: LP.pave, paint: LP.paint }));
    await shot('2-paving');
    const pt = await at(4.4), LM = pt.jobs[0].lay;
    check(tag + ': painting: asphalt all down, the dirt gone, a striping truck, the lines not all on yet', LM.pave[0] === LM.pave[1] && LM.paint && LM.paint[0] < LM.paint[1] && pt.mesh.striper > 0 && pt.mesh.paver === 0 && LM.dirt[0] === 0, JSON.stringify({ m: pt.mesh, pave: LM.pave, paint: LM.paint, dirt: LM.dirt }));
    await shot('3-painting');
    const pt2 = await at(4.95), LM2 = pt2.jobs[0].lay;
    check(tag + ': the stop line and the crosswalk at the junction go on last', LM2.paint[0] === LM2.paint[1], JSON.stringify(LM2.paint));
    const end = await p.evaluate(() => { const j = FT.builds[FT.builds.length - 1], ids = [...j.ids], m0 = __snd.magic; j.t = 5.2; FT.render(); FT.render(); const es = ids.map(id => FT.net.edges.get(id)); return { left: FT.builds.length, open: es.every(e => !e.bld), shut: FT.net.nShut, magic: __snd.magic - m0, st: FT.buildState() }; });
    check(tag + ': done: open to traffic, the sparkle, machines gone', end.left === 0 && end.open && end.shut === 0 && end.magic === 1 && Object.values(end.st.mesh).every(v => v === 0), JSON.stringify(end));
    await shot('4-done');

    // ---- trips use it once it's open ----
    const use = await p.evaluate(made => {
      const net = FT.net, m = [(made.a[0] + made.z[0]) / 2, (made.a[1] + made.z[1]) / 2];
      const e = [...net.edges.values()].find(e => { const q = FT.along(e.pts, e.cum, e.len / 2); return Math.hypot(q[0] - m[0], q[1] - m[1]) < 30; });
      if (!e) return 'no edge';
      const far = [...net.edges.values()].find(o => o !== e && !o.ring && !o.lv && o.len > 40), fq = FT.along(far.pts, far.cum, far.len / 2), q = FT.along(e.pts, e.cum, e.len / 2);
      const r = net.spawn({ e, x: q[0], z: q[1] }, { e: far, x: fq[0], z: fq[1] });
      return r && typeof r === 'object' ? 1 : String(r);
    }, made);
    check(tag + ': a trip can start on it now', use === 1, String(use));

    // ---- 4x: a job running finishes at once; a road built at 4x is there straight away ----
    await p.evaluate(() => { FT.buildHold = false; });
    const fx = await p.evaluate(made => {
      const n0 = FT.builds.length, m0 = __snd.magic, b = [made.z[0] + made.dir[1] * 60, made.z[1] - made.dir[0] * 60];
      FT.T.pts = []; FT.click(made.z[0], made.z[1]); FT.click(b[0], b[1]);
      return { made: FT.builds.length - n0, m0 };
    }, made);
    check(tag + ': another road: a job', fx.made === 1);
    await p.evaluate(() => FT.setSpeed(4)); await p.waitForTimeout(400);
    const f4 = await p.evaluate(() => ({ left: FT.builds.length, shut: FT.net.nShut, magic: __snd.magic }));
    check(tag + ': 4x finishes it (open, sparkle)', f4.left === 0 && f4.shut === 0 && f4.magic >= fx.m0 + 1, JSON.stringify(f4));   // (>=: at 4x the town may also reach a milestone, which sparkles too)
    const f4b = await p.evaluate(made => {
      const m0 = __snd.magic, b = [made.z[0] - made.dir[1] * 60, made.z[1] + made.dir[0] * 60];
      FT.T.pts = []; FT.click(made.z[0], made.z[1]); FT.click(b[0], b[1]);
      return { jobs: FT.builds.length, magic: __snd.magic - m0, shut: FT.net.nShut };
    }, made);
    check(tag + ': at 4x a road is there at once (no job, the sparkle right away)', f4b.jobs === 0 && f4b.magic === 1 && f4b.shut === 0, JSON.stringify(f4b));
    await p.evaluate(() => FT.setSpeed(1));

    // ---- undo in the middle: the job goes with the road ----
    await p.evaluate(() => { FT.buildHold = true; });
    const un = await p.evaluate(made => {
      const b = [made.a[0] + made.dir[1] * 70 + made.dir[0] * 30, made.a[1] - made.dir[0] * 70 + made.dir[1] * 30];
      const n0 = FT.builds.length; FT.T.pts = []; FT.click(made.a[0] + made.dir[0] * 30, made.a[1] + made.dir[1] * 30); FT.click(b[0], b[1]);
      const started = FT.builds.length - n0; const ids = started ? [...FT.builds[FT.builds.length - 1].ids] : [];
      FT.undo(); FT.render(); FT.render();
      return { started, left: FT.builds.length, gone: ids.every(id => !FT.net.edges.has(id)), shut: FT.net.nShut };
    }, made);
    check(tag + ': undo in the middle drops the job and its road', un.started === 1 && un.left === 0 && un.gone && un.shut === 0, JSON.stringify(un));

    // ---- widening: the new lanes coned off for a moment, then open ----
    const wd = await p.evaluate(() => {
      FT.life.rung = 10; FT.net.laneCap = 3; FT.T.tool = 'lanes';
      const plain = f => !f.ring && !f.lv && !f.oneway && (f.nl || 1) === 1 && !f.tl;
      const es = [...FT.net.edges.values()].filter(e => plain(e) && e.len > 90).sort((a, b) => Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
      for (const e of es) {
        const q = FT.along(e.pts, e.cum, e.len / 2); FT.hover(q[0], q[1]); if (!FT.T.hover || !FT.T.hover.e || FT.T.hover.e.id !== e.id) continue;
        const n0 = FT.builds.length; FT.click(q[0], q[1]);
        if (!(e.tl > 0)) { FT.finishBuilds(); continue; }   // (no room for a turn lane here)
        const j1 = FT.builds.length > n0 ? FT.builds[FT.builds.length - 1] : null;
        const s1 = { jobs: FT.builds.length - n0, mids: j1 ? j1.mids.length : 0, keys: j1 ? j1.keys.length : 0, cones: j1 ? j1.cones.length : 0, closed: FT.net.closed.size };
        FT.finishBuilds();
        FT.hover(q[0], q[1]); FT.click(q[0], q[1]);
        if ((e.nl || 1) < 2) { FT.finishBuilds(); continue; }   // (no room for two lanes each way)
        const j = FT.builds[FT.builds.length - 1];
        const bd = j && j.boards[0];
        return { e: e.id, x: bd ? bd[0] : q[0], z: bd ? bd[1] : q[1], yaw: Math.atan2(q[2], q[3]), s1, nl: e.nl, tl: e.tl, chain: FT.net.roadChain(e).length, keys: j ? j.keys : [], cl: j ? j.keys.map(k => { const l = FT.net.lanes.get(k); return l && l.cl ? 1 : 0; }) : [], closed: FT.net.closed.size, cones: j ? j.cones.length : 0, boards: j ? j.boards.length : 0 };
      }
      return null;
    });
    check(tag + ': a turn lane added: cones down the middle (nothing closed: nobody drives there)', wd && wd.s1.jobs === 1 && wd.s1.mids >= 1 && wd.s1.keys === 0 && wd.s1.cones > 3 && wd.s1.closed === 0, JSON.stringify(wd && wd.s1));
    check(tag + ': a lane added each way: the new lanes coned off and closed to traffic', wd && wd.nl === 2 && wd.keys.length >= 2 && wd.cl.some(v => v === 1) && wd.closed === wd.keys.length && wd.cones > 10 && wd.boards >= 1, JSON.stringify(wd));
    if (wd) {
      await p.evaluate(() => FT.setTool(''));   // (no Lanes tool preview over it in the picture)
      await look(wd.x, wd.z, mobile ? 70 : 50, wd.yaw + .9);
      const c1 = await p.evaluate(() => { const j = FT.builds[FT.builds.length - 1]; j.t = 2; FT.render(); return FT.buildState().mesh; });
      check(tag + ': the cones and the arrow boards are out', c1.cone > 10 && c1.trailer === wd.boards && c1.board === wd.boards, JSON.stringify(c1));
      await shot('5-lane-closed');
      const c2 = await p.evaluate(() => { const j = FT.builds[FT.builds.length - 1]; j.t = 4.5; FT.render(); return { m: FT.buildState().mesh, closed: FT.net.closed.size }; });
      check(tag + ': open again: the lanes first, the cones coming in', c2.closed === 0 && c2.m.cone > 0, JSON.stringify(c2));
      const c3 = await p.evaluate(() => { const j = FT.builds[FT.builds.length - 1]; j.t = 5; FT.render(); return { left: FT.builds.length, m: FT.buildState().mesh, magic: __snd.magic }; });
      check(tag + ': all done: no cones, no job', c3.left === 0 && c3.m.cone === 0 && c3.m.trailer === 0, JSON.stringify(c3));
      // widened again, then undone while the cones are out: the work ends there (no cones left, nothing closed, no sparkle)
      const un = await p.evaluate(e => {
        FT.setTool('lanes'); const ed = FT.net.edges.get(e); if (!ed) return null;
        const q = FT.along(ed.pts, ed.cum, ed.len / 2); FT.hover(q[0], q[1]); const m0 = __snd.magic, n0 = FT.builds.length; FT.click(q[0], q[1]);
        const j = FT.builds.length > n0 ? FT.builds[FT.builds.length - 1] : null; if (!j) return { started: 0 };
        j.t = 1; FT.render(); const was = { closed: FT.net.closed.size, cones: FT.buildState().mesh.cone };
        FT.undo(); FT.render(); FT.render(); FT.setTool('');
        return { started: 1, was, left: FT.builds.length, closed: FT.net.closed.size, cones: FT.buildState().mesh.cone, magic: __snd.magic - m0 };
      }, wd.e);
      check(tag + ': undo in the middle of widening: the cones go, nothing stays closed', un && un.started && (un.was.closed > 0 || un.was.cones > 0) && un.left === 0 && un.closed === 0 && un.cones === 0 && un.magic <= 1, JSON.stringify(un));
      // the same with lanes closed: undo back to one lane each way, widen again (a lane added each way, coned off and
      // closed), undo while it's closed
      const un2 = await p.evaluate(e => {
        FT.undo(); FT.render(); FT.setTool('lanes'); const ed = FT.net.edges.get(e); if (!ed || (ed.nl || 1) !== 1) return { nl: ed && ed.nl };
        const q = FT.along(ed.pts, ed.cum, ed.len / 2); FT.hover(q[0], q[1]); const m0 = __snd.magic, n0 = FT.builds.length; FT.click(q[0], q[1]);
        const j = FT.builds.length > n0 ? FT.builds[FT.builds.length - 1] : null; if (!j) return { started: 0 };
        j.t = 1; FT.render(); const was = { keys: j.keys.length, closed: FT.net.closed.size, cones: FT.buildState().mesh.cone };
        FT.undo(); FT.render(); FT.render(); FT.setTool('');
        const inCl = [...FT.net.lanes.values()].filter(l => l.cl).length;
        return { started: 1, was, left: FT.builds.length, closed: FT.net.closed.size, inCl, cones: FT.buildState().mesh.cone, magic: __snd.magic - m0, nl: FT.net.edges.get(e).nl };
      }, wd.e);
      check(tag + ': undo while new lanes are closed: they go, nothing stays closed', un2.started && un2.was.keys >= 2 && un2.was.closed > 0 && un2.was.cones > 10 && un2.left === 0 && un2.closed === 0 && un2.inCl === 0 && un2.cones === 0 && un2.magic <= 1 && (un2.nl || 1) === 1, JSON.stringify(un2));
    }
    await ctx.close();
  }
  await b.close();
  for (const e of errs.slice(0, 10)) console.log(e);
  check('no errors', errs.length === 0, errs.length + '');
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
