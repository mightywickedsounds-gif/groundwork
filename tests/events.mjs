// Headless: the town's events (events.js). node tests/events.mjs [seed]
// Plans a fortnight, then plays each kind of event through in a grown town: called on the scanner an hour ahead, the
// closure / crowd while it lasts, nobody new driven through a closed road, an all-way stop at a broken light, everyone at a
// crawl past the cattle, crowds in and home again, the bonus (or not), and a save in the middle of one.
import { Net, along } from '../net.js';
import { createCity, DAY } from '../city.js';
import { createLife, BIZ } from '../life.js';
import { createLaw } from '../police.js';
import { createEvents, EVENTS, CRAWL_V } from '../events.js';
const seed = +(process.argv[2] || 7), HR = DAY / 24;
let fails = 0; const check = (n, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (info !== '' ? '  ' + info : '')); if (!ok) fails++; };
const clockRate = h => (h >= 21.5 || h < 5) ? 3 : 1;
function town(s = seed) {
  const net = new Net(), city = createCity(net, s), life = createLife(net, city, s);
  net.onDone = c => life.carDone(c);
  life.T = DAY * 7 / 24; life.startTown(); city.sync(); life.sync();
  city.unlock(1, 0, true); city.sync(); for (let k = 0; k < 40; k++) city.regrow(12, 120); city.sync(); life.sync(); life.placeAll();
  const law = createLaw(net, city, life); life.onCarOut = c => law.carOut(c);
  const ev = createEvents(net, city, life, law, s);
  life.goalI = 4; life.rung = 1;
  const S = { meter: 0, jamT: 0 };
  // play from now until game time t1; each(t) after each step
  const run = (t1, each) => {
    while (life.T < t1) {
      const h = (life.T / DAY * 24) % 24; life.T += .1 * clockRate(h); net.day = life.T / DAY;
      city.release(.1, 900); net.step(.1); life.step(.1); life.events.length = 0;
      S.jamT += .1; if (S.jamT >= .5) { S.meter = net.gridlock(S.meter, S.jamT); S.jamT = 0; }
      ev.step(.1, S.meter);
      if (each) each(life.T);
    }
  };
  // to day d, hour h (the town wakes up from 5 am first, so the roads are busy as they would be)
  const at = (d, h) => { ev.planned = 99; life.T = d * DAY + Math.min(h, 5) * HR; run(d * DAY + h * HR); ev.planned = d; };
  return { net, city, life, law, ev, S, run, at };
}
const place = (life, city, net, t) => { const es = [...net.edges.values()].filter(e => !e.ring && !e.lv && city.inCity(e.cx, e.cz)).sort((a, b) => b.len - a.len); for (const e of es) for (const f of [.5, .3, .7]) for (const g of [1, -1]) { const b = life.place(t, e, e.len * f, g); if (b) { city.sync(); life.sync(); return b; } } return null; };

// ---- the plan: Friday football, Saturday parade, one daytime event at most, nothing on top of anything else ----
{
  const { life, ev, city, net } = town();
  place(life, city, net, 'school');
  const byDay = new Map();
  for (let d = 1; d <= 28; d++) { life.T = d * DAY; ev.plan(d); }
  for (const e of ev.list) { if (!byDay.has(e.day)) byDay.set(e.day, []); byDay.get(e.day).push(e); }
  const fri = [...byDay].filter(([d]) => d % 7 === 4), games = ev.list.filter(e => e.k === 'game');
  check('football every Friday, only Fridays', games.length === 4 && games.every(e => e.day % 7 === 4), games.map(e => e.day).join());
  check('parades only on Saturdays', ev.list.filter(e => e.k === 'parade').every(e => e.day % 7 === 5), ev.list.filter(e => e.k === 'parade').map(e => e.day).join());
  let clash = 0; for (const L of byDay.values()) for (const a of L) for (const b of L) if (a !== b && a.at - HR < b.watch && b.at - HR < a.watch) clash++;
  check('no two events at once (counting the hour\'s warning)', clash === 0, clash);
  const kinds = new Set(ev.list.map(e => e.k)); check('closures come up', kinds.has('work') && kinds.has('signal') && kinds.has('cattle'), [...kinds].join());
  check('every event has a gridlock line and a time', ev.list.every(e => e.jam > 0 && e.at < e.watch && e.end <= e.watch), fri.length);
  const { ev: ev2, life: l2 } = town(); l2.goalI = 0; ev2.plan(3); check('no events before the player knows the basics', !ev2.list.length);
}

// ---- road work: called an hour ahead, closed, nobody new drives through, open again after ----
{
  const { net, life, law, ev, run, at, S } = town();
  const d = 2; at(d, 8.5);
  const e0 = ev.add(d, 'work', 9.6, 13.6, 13.6);
  let saw = null, shutSeen = false, through = 0, entries = 0, prev = new Map(), stranded0 = net.stats.stranded, tStart = e0.at;
  run(e0.at - HR + 1);
  saw = law.feed.find(f => f.code === 'WORK');
  check('called on the scanner an hour ahead', !!saw && e0.state === 'soon' && e0.at - life.T > HR * .9, saw && saw.txt);
  check('a busy road with a way round it', e0.eids && e0.eids.length === 1 && ev.cutOK(e0.eids), e0.where);
  const E = net.edges.get(e0.eids[0]);
  run(e0.end - 1, () => {
    if (e0.state !== 'on') return; shutSeen = shutSeen || !!E.shut;
    for (const c of net.cars) { const on = !c.lane.conn && c.lane.edge === E; if (on && !prev.get(c)) { entries++; if (c.born > tStart + 1 && c.dest.edge !== E && c.lane !== c.route[0]) through++; } prev.set(c, on); }
  });
  check('closed while the crew works', shutSeen && E.shut, net.nShut);
  check('nobody new drives through the closed road', through === 0, `${through} through of ${entries} entering`);
  check('a detour for everyone (no trips with no way)', net.stats.stranded - stranded0 < 5, net.stats.stranded - stranded0);
  run(e0.watch + 2);
  check('open again after', !E.shut && net.nShut === 0 && e0.state === 'done');
  check('a verdict on the scanner', law.feed[0].code === 'WORK' && /over/.test(law.feed[0].txt), law.feed[0].txt);
  check('bonus paid only if gridlock stayed under the line', e0.won === (e0.peak < e0.jam), `peak ${(e0.peak * 100).toFixed(0)}% line ${(e0.jam * 100).toFixed(0)}% ${e0.won ? '+' + e0.pay : 'no bonus'}`);
  void S;
}

// ---- a light out: flashing red, an all-way stop, traffic still gets through ----
{
  const { net, life, ev, run, at } = town();
  let n = [...net.nodes.values()].find(m => m.sig && !m.ring && m.edges.size >= 3);
  if (!n) { n = [...net.nodes.values()].filter(m => !m.ring && m.edges.size >= 3).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0]; net.toggleSignal(n.id); net.rebuild(); }
  const d = 2; at(d, 7.1); const e0 = ev.add(d, 'signal', 8.2, 12.2, 12.2);
  let through = 0, reds = 0, flash = false; const seen = new Set();
  run(e0.end - 1, () => {
    if (e0.state !== 'on') return; const N = net.nodes.get(e0.nid); flash = flash || !!N.flash;
    for (const L of N.ins) { const f = L.cars.length && L.cars.reduce((m, o) => o.s > m.s ? o : m); if (f && L.len - f.s < 4 && life.T > e0.at + 3 && f.why === 'red') reds++; for (const cn of L.next) for (const c of cn.cars) if (!seen.has(c.id)) { seen.add(c.id); through++; } }
  });
  const N = net.nodes.get(e0.nid);
  check('the light flashes red', flash, e0.where);
  check('every road stops there (an all-way stop)', [...N.edges].every(id => { N.flash = true; const r = net.stopAt(N, net.edges.get(id)); return r; }));
  check('nobody waits for a green that never comes', reds === 0, reds);
  check('traffic gets through', through >= 4, through + ' cars through');
  run(e0.watch + 2); check('the light works again after', !N.flash && !!N.sig);
  void life;
}

// ---- cattle on the highway: everyone at a crawl past them ----
{
  const { net, life, ev, run, at } = town();
  const d = 2; at(d, 7.1); const e0 = ev.add(d, 'cattle', 8.2, 11.2, 11.2);
  let fast = 0, past = 0; const seen = new Set();
  run(e0.at + 30);
  { const E = net.edges.get(e0.eid), A = along(E.pts, E.cum, 8), B = along(E.pts, E.cum, E.len - 8); for (let k = 0; k < 3; k++) { net.spawn({ e: E, x: A[0], z: A[1] }, { e: E, x: B[0], z: B[1] }); net.spawn({ e: E, x: B[0], z: B[1] }, { e: E, x: A[0], z: A[1] }); run(life.T + 4); } }   // (some traffic both ways for sure)
  run(e0.end - 1, () => {
    if (e0.state !== 'on') return; const E = net.edges.get(e0.eid);
    for (const l of E.lanes) { const [z0, z1] = net.laneSpan(l, e0.s - 30, e0.s + 30); for (const c of l.cars) if (c.s > z0 + c.len && c.s < z1) { if (c.v > CRAWL_V + .6) fast++; if (!seen.has(c.id)) { seen.add(c.id); past++; } } }
  });
  check('on a road out of town', e0.eid && !!net.edges.get(e0.eid), e0.where);
  check('everyone crawls past', fast === 0 && past > 3, `${past} cars past, ${fast} too fast`);
  run(e0.watch + 2); check('the road is clear again after', !net.edges.get(e0.eid).crawl);
}

// ---- Friday football: the crowd drives in before kickoff and home after ----
{
  const { net, city, life, ev, run, at } = town();
  const sc = place(life, city, net, 'school');
  check('a school to play at', !!sc);
  if (sc) {
    const d = 4; at(d, 14.5); const e0 = ev.add(d, 'game', 16, 21.5, 22.5, { kick: 19 });
    let inMax = 0, inLate = 0; const got = new Set();
    run(e0.watch + HR * 1.5, t => { const F = [...life.guests.values()].filter(g => g.crowd === e0.id); const n = F.filter(g => g.state === 'in').length; for (const g of F) if (g.state === 'in' && t < e0.end) got.add(g.id); if (process.env.VERBOSE && Math.abs(((t / DAY * 24) % 24) % 1) < .006) { const st = {}; for (const g of F) st[g.state] = (st[g.state] || 0) + 1; console.log('   ', ((t / DAY * 24) % 24).toFixed(1), JSON.stringify(st), 'queue', city.queue.length, 'cars', net.cars.length, 'sent', e0.crowd.sent); } if (t < e0.end) inMax = Math.max(inMax, n); else if (t > e0.end + HR * 1.2) inLate = Math.max(inLate, n); });
    check('the fans drive in for the game', got.size > e0.crowd.n * .25 && inMax > 20, `${got.size} of ${e0.crowd.n} got there before the final whistle, ${inMax} at once`);
    check('and head home after', inLate < inMax * .3, inLate + ' still there an hour after');
    check('judged once it was over', e0.state === 'done' && typeof e0.won === 'boolean', e0.won ? 'bonus +' + e0.pay : 'no bonus, peak ' + (e0.peak * 100).toFixed(0) + '%');
  }
}

// ---- a new big store: a grand opening the next morning, shoppers spend there ----
{
  const { net, city, life, ev, run, at } = town();
  at(2, 12); ev.step(.1, 0);   // (sees the stores already open)
  const b = place(life, city, net, 'grocery') || place(life, city, net, 'hardware');
  ev.step(2.1, 0);
  check('a new store queues a grand opening', b && ev.openQ.includes(b.id), b && b.biz.name);
  life.T = 3 * DAY; ev.planned = 2; ev.step(.1, 0);
  const e0 = ev.list.find(e => e.k === 'opening');
  check('planned for the next morning', e0 && e0.day === 3 && e0.bid === b.id);
  if (e0) {
    at(3, 7.9); const c0 = (b.biz.cash || 0) + (b.biz.auto || 0);
    run(e0.watch + 1);
    const got = (b.biz.cash || 0) + (b.biz.auto || 0) - c0;
    check('shoppers come and spend', got > 100 && e0.crowd.sent > 20, `${e0.crowd.sent} shoppers, +${Math.round(got)}`);
    check('only once', !ev.openQ.includes(b.id));
  }
}

// ---- a parade down Main Street: closed end to end, crowds park nearby (not on it) ----
{
  const { net, life, ev, run, at } = town();
  const d = 5; at(d, 8.6); const e0 = ev.add(d, 'parade', 10, 12.5, 13.2);
  let onRoute = 0, shut = false;
  run(e0.at + HR, () => { if (!e0.eids) return; for (const g of life.guests.values()) if (g.crowd === e0.id && g.spot && e0.eids.includes(g.spot.e.id)) onRoute++; if (e0.state === 'on') shut = e0.eids.every(id => !net.edges.get(id) || net.edges.get(id).shut); });
  check('a route through town', e0.route && e0.route.length > 2 && e0.eids.length >= 1, e0.where + ', ' + (e0.eids || []).length + ' stretches');
  check('closed while it\'s on', shut);
  check('nobody parks on the route', onRoute === 0, onRoute);
  run(e0.watch + 2); check('open again after', (e0.eids || []).every(id => !net.edges.get(id) || !net.edges.get(id).shut));
}

// ---- the bonus, and a save in the middle of a closure ----
{
  const { net, life, ev, at } = town();
  const d = 2; at(d, 7.9); const e0 = ev.add(d, 'work', 9, 12, 12);
  ev.step(.1, .1); life.T = e0.at + 1; ev.step(.1, .1);
  check('started', e0.state === 'on' && net.nShut === 1);
  const saved = JSON.parse(JSON.stringify(ev.serialize()));
  const t2 = town(); t2.net.load(JSON.parse(JSON.stringify(net.serialize()))); t2.life.T = life.T; t2.ev.load(saved);
  check('a save keeps the road closed', t2.ev.list[0].state === 'on' && t2.net.nShut === 1);
  const c0 = life.coins; life.T = e0.watch + 1; ev.step(.1, .2);
  check('gridlock under the line: bonus paid', e0.won && life.coins === c0 + e0.pay && life.day.bonus === e0.pay, '+' + e0.pay);
  const e1 = ev.add(d, 'work', 14, 16, 16); life.T = e1.at - HR + 1; ev.step(.1, .1); life.T = e1.at + 1; ev.step(.1, .1); ev.step(.1, .9);
  const c1 = life.coins; life.T = e1.watch + 1; ev.step(.1, .1);
  check('a spike over the line: no bonus', e1.state === 'done' && !e1.won && life.coins === c1, 'peak ' + (e1.peak * 100).toFixed(0) + '%');
  check('the bonus grows with the town', ev.list[0].pay > EVENTS.work.pay);
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
