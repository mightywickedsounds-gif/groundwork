// Builds the trailer's showcase town (a big grown town with a tall downtown, a stadium and parks) and writes its save to
// a file, so each recording session loads the same town in seconds: node tools/trailer/town.cjs [out.json] [seed]
const fs = require('fs');
const { rig } = require('./rig.cjs');
const OUT = process.argv[2] || '/tmp/town.json', SEED = +(process.argv[3] || 24601);
(async () => {
  const R = await rig({});
  await R.page.waitForTimeout(2000);
  const info = await R.ev(async seed => {
    FT.newCity(seed);
    const { city, life, net } = FT; FT.S.name = 'Cedar Ridge';
    let s = seed % 2147483646 + 1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    city.coreR = 175;
    const land = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0]];
    for (const [i, j] of land) { try { city.unlock(i, j, false); } catch (e) { console.log('unlock fail', i, j, e.message); } }
    city.sync();
    const E = () => [...net.edges.values()].filter(e => !e.ring && !e.lv && e.len > 60 && city.inCity(e.cx, e.cz));
    const put = (t, lvl = 1, near = null) => {
      let es = E(); if (near) es = es.sort((a, b) => Math.hypot(a.cx - near[0], a.cz - near[1]) - Math.hypot(b.cx - near[0], b.cz - near[1])).slice(0, 30);
      for (let k = 0; k < 60; k++) { const e = es[Math.floor(rnd() * es.length)], b = life.place(t, e, e.len * (.25 + rnd() * .5), rnd() < .5 ? 1 : -1); if (b) { b.biz.lvl = lvl; city.sync(); life.sync(); return b; } }
      return null;
    };
    const st = put('stadium', 3, [300, 250]);
    for (let k = 0; k < 30; k++) city.regrow(12, 400, rnd);
    city.sync(); life.sync();
    const BIG = ['park', 'park', 'park', 'school', 'church', 'library', 'post', 'grocery', 'grocery', 'market', 'bank', 'cafe', 'diner', 'hardware', 'auto'];
    for (const t of BIG) put(t, 1 + Math.floor(rnd() * 4));
    const adults = () => [...life.people.values()].filter(p => !p.kid && !p.ret && p.age >= 18).length;
    const jobsNow = () => city.buildings.reduce((a, b) => a + (b.biz ? b.jobs : 0), 0);
    const MORE = ['office', 'grocery', 'office', 'diner', 'bank', 'market', 'office', 'hardware', 'cafe', 'auto'];
    for (let k = 0; k < 140 && jobsNow() < adults() * .85; k++) if (!put(MORE[k % MORE.length], 2 + Math.floor(rnd() * 4))) { if (k > 100) break; }
    life.hireNow(); life.placeAll();
    life.rung = 9; life.goalI = life.GOALS.length; life.coins = 250000;
    // show pieces: a diamond interchange where two avenues cross, a roundabout on a junction of streets near the middle
    const spots = {};
    const nodes = [...net.nodes.values()].filter(n => !n.ring && city.inCity(n.x, n.z));
    const legsOf = n => [...n.edges].map(id => net.edges.get(id));
    const ich = nodes.filter(n => n.edges.size === 4 && legsOf(n).every(e => e.kind === 'avenue' && !e.oneway && !e.lv)).sort((a, b) => Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z));
    for (const n of ich) { const x = n.x, z = n.z, r = net.interchange(n.id); if (typeof r !== 'string') { spots.ichg = [x, z]; break; } }
    city.sync(); life.sync();
    const rb = [...net.nodes.values()].filter(n => !n.ring && n.edges.size >= 3 && legsOf(n).every(e => e.kind !== 'avenue' && !e.lv) && city.inCity(n.x, n.z)).sort((a, b) => Math.hypot(a.x + 150, a.z - 80) - Math.hypot(b.x + 150, b.z - 80));
    for (const n of rb.slice(0, 8)) { const x = n.x, z = n.z, r = net.makeRoundabout(n.id); if (typeof r !== 'string') { spots.ring = [x, z]; break; } }
    city.sync(); life.sync();
    const sd = city.buildings.find(b => b.biz && b.biz.t === 'stadium'); if (sd) spots.stadium = [sd.x, sd.z];
    window.__spots = spots;
    return { spots, pop: life.people.size, bld: city.buildings.length, edges: net.edges.size, stadium: !!st, coreR: city.coreR, biz: city.buildings.filter(b => b.biz).length };
  }, SEED);
  console.log(info);
  await R.page.waitForTimeout(500);
  const save = await R.ev(() => JSON.stringify(Object.assign(FT.tr.townData(), { spots: window.__spots })));
  fs.writeFileSync(OUT, save);
  console.log('saved', OUT, (save.length / 1e6).toFixed(2) + ' MB');
  await R.manual(true);
  await R.ev(() => { FT.tr.titleUp = false; document.getElementById('title').classList.remove('show'); FT.setHour(11); FT.look(0, 0, 1400, .6, .9); });
  await R.frame(33, OUT.replace(/\.json$/, '-top.jpg'));
  await R.ev(() => { FT.look(0, 0, 600, 2.2, .55); });
  await R.frame(33, OUT.replace(/\.json$/, '-mid.jpg'));
  await R.close();
})();
