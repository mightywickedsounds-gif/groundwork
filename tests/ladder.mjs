// Headless: the milestone ladder, the interchange and the stadium. node tests/ladder.mjs [seed]
// BALANCE=1 also plays a town at normal speed for MINS minutes (default 190) with a bot player and prints when each rung
// comes. The bot plays like a steady player: follows the goal sign, buys land when the town is full, upgrades and opens
// shops, and fixes its worst junction now and then with the tools it has unlocked so far (lights, roundabouts, wider roads).
import { Net, along } from '../net.js';
import { createCity, DAY } from '../city.js';
import { createLife, BIZ, BUILD_ORDER, LADDER, MAX_LVL, COST, upCost } from '../life.js';
const seed = +(process.argv[2] || 7);
let fails = 0; const check = (n, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (info !== '' ? '  ' + info : '')); if (!ok) fails++; };
const clockRate = h => (h >= 21.5 || h < 5) ? 3 : 1;
function town(s = seed) {
  const net = new Net(), city = createCity(net, s), life = createLife(net, city, s);
  net.onDone = c => life.carDone(c);
  life.T = DAY * 7 / 24; life.startTown(); city.sync(); life.sync();
  return { net, city, life };
}

// ---- the ladder's rules ----
{
  const { life } = town();
  check('ten rungs, people go up', LADDER.length === 10 && LADDER.every((r, i) => !i || r.d > LADDER[i - 1].d));
  check('targets count from the town\'s own start', life.pop0 === life.people.size && life.need(LADDER[0]).pop === life.pop0 + 1, life.pop0);
  check('a new town starts at the bottom', life.rung === 0 && !life.has('signal') && !life.has('stadium') && life.has('road'));
  const pop = life.people; const fake = n => { pop.clear(); for (let i = 0; i < n; i++) pop.set(i + 1, {}); };
  fake(life.need(LADDER[0]).pop - 1); life.ladderTick(0); check('not yet below the first target', life.rung === 0);
  fake(life.need(LADDER[3]).pop + 5); life.ladderTick(0); life.ladderTick(0); check('one rung per check', life.rung === 2, life.rung);
  life.ladderTick(0); life.ladderTick(0); life.ladderTick(0); check('stops where people run out', life.rung === 4, life.rung);
  const ring = LADDER[4], rq = life.need(ring); fake(rq.early + 1);
  check('early only with a gridlock line', rq.early < rq.pop && ring.jam > 0, rq.early + ' / ' + rq.pop);
  life.ladderTick(0); check('not early before a whole day has been watched', life.rung === 4);
  for (let h = 8; h < 33; h++) { life.T = DAY * h / 24; life.ladderTick(h === 20 ? ring.jam + .2 : .05); }
  check('a jammed hour in the last day holds an early unlock back', life.rung === 4 && !life.has('ring'), 'worst ' + life.jamDay().toFixed(2));
  for (let h = 33; h < 58; h++) { life.T = DAY * h / 24; life.ladderTick(.05); }
  check('a clear day unlocks it early', life.rung === 5 && life.has('ring'), 'rung ' + life.rung + ' worst ' + life.jamDay().toFixed(2));
  fake(life.need(LADDER[5]).pop); for (let h = 58; h < 70; h++) { life.T = DAY * h / 24; life.ladderTick(1); }
  check('enough people unlock it however bad the traffic', life.rung === 6, life.rung);
  const ev = life.events.filter(e => e.k === 'unlock').map(e => e.r.k); check('an unlock event per rung', ev.join() === LADDER.slice(0, 6).map(r => r.k).join(), ev.join());
}
// ---- saves: the rung is kept; a town saved before the ladder gets what it has already got to ----
{
  const { net, city, life } = town();
  life.rung = 6; const d = JSON.parse(JSON.stringify(life.serialize()));
  const t2 = town(); t2.life.load(d); check('the rung is saved', t2.life.rung === 6);
  delete d.rung; const t3 = town(); t3.life.load(d);
  const byPop = LADDER.filter(r => t3.life.people.size >= t3.life.need(r).pop).length;
  check('an old save starts where its people (or roads) already are', t3.life.rung >= byPop, 'rung ' + t3.life.rung + ', people ' + t3.life.people.size);
  void net; void city;
}
// ---- the Lanes tool stops at the unlocked width ----
{
  const { net } = town(), e = [...net.edges.values()].find(e => !e.ring && (e.nl || 1) === 1 && !e.tl && e.len > 60);
  net.laneCap = 1; const seen = new Set(); for (let k = 0; k < 6; k++) { const r = net.cycleLanes(e.id); seen.add(r.nl + ':' + r.tl); }
  check('only turn lanes before 2-lane roads', [...seen].every(s => s[0] === '1'), [...seen].join(' '));
  net.laneCap = 2; seen.clear(); for (let k = 0; k < 8; k++) { const r = net.cycleLanes(e.id); seen.add(r.nl + ':' + r.tl); }
  check('2 lanes but not 3', seen.has('2:1') && ![...seen].some(s => s[0] === '3'), [...seen].join(' '));
}
// ---- the interchange: on the highway out of town, with a new road across it ----
{
  const { net, city } = town();
  const far = [...net.edges.values()].filter(e => !city.inCity(e.cx, e.cz) && e.len > 150 && !e.oneway).sort((a, b) => b.len - a.len)[0];
  const q = along(far.pts, far.cum, far.len / 2), nx = -q[3], nz = q[2];
  net.addRoad([q[0] - nx * 260, q[1] - nz * 260], [q[0] + nx * 260, q[1] + nz * 260]);
  const N = net.nearestNode(q[0], q[1], 5);
  const T = [...net.nodes.values()].find(n => n.edges.size === 3 && !n.ring);
  check('refused off a crossroads', T && typeof net.interchange(T.id) === 'string', T && net.interchange(T.id));
  const n0 = net.edges.size, dry = net.interchange(N.id, true);
  check('a dry run changes nothing', dry === true && net.edges.size === n0, dry);
  const r = net.interchange(N.id);
  check('built', Array.isArray(r), r);
  const E = [...net.edges.values()], lv = E.filter(e => e.lv), ow = E.filter(e => e.oneway);
  check('one bridge, four one-way ramps', lv.length === 1 && ow.length === 4, lv.length + ' / ' + ow.length);
  check('no roads crossing without a junction', !net.crossesOthers(E));
  const flows = r.map(id => { const n = net.nodes.get(id); let i = 0, o = 0; for (const eid of n.edges) { const e = net.edges.get(eid); if (!e.oneway) continue; if ((e.oneway > 0) === (e.b === id)) i++; else o++; } return i + '/' + o; });
  check('each ramp junction: one ramp in, one out, lights', flows.every(f => f === '1/1') && r.every(id => net.nodes.get(id).sig), flows.join(' '));
  const ends = [[q[0] - q[2] * 200, q[1] - q[3] * 200], [q[0] + q[2] * 200, q[1] + q[3] * 200], [q[0] - nx * 170, q[1] - nz * 170], [q[0] + nx * 170, q[1] + nz * 170]];
  const spot = p => { const h = net.nearestEdge(p[0], p[1], 80), pp = along(h.e.pts, h.e.cum, h.s); return { e: h.e, x: pp[0], z: pp[1] }; };
  let spawned = 0, arrived = 0, gave = 0, stranded = 0; net.onDone = c => { if (c.gave) gave++; else arrived++; };
  for (let i = 0; i < 4500; i++) {
    if (i % 25 === 0 && i < 3000) for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (a !== b && Math.random() < .08) { const c = net.spawn(spot(ends[a]), spot(ends[b])); if (c === 'stranded') stranded++; else if (c && typeof c === 'object') spawned++; }
    net.step(.1);
  }
  check('every way through can be driven', stranded === 0, stranded + ' stranded');
  check('traffic gets through', spawned > 60 && arrived >= spawned * .85 && gave === 0, `${arrived}/${spawned} arrived, ${gave} gave up, ${net.cars.length} still driving`);
}
// ---- the stadium: a game day brings the fans in, they buy tickets, and they all go home ----
{
  const { net, city, life } = town();
  for (const [i, j] of [[1, 0], [0, 1], [-1, 0]]) { city.unlock(i, j, true); city.sync(); } life.sync();
  const es = [...net.edges.values()].filter(e => !e.ring && !e.lv && city.inCity(e.cx, e.cz)).sort((a, b) => b.len - a.len);
  let st = null; for (const e of es) { st = life.place('stadium', e, e.len / 2, 1) || life.place('stadium', e, e.len / 2, -1); if (st) break; }
  check('a stadium fits somewhere', !!st, st && `${st.w}x${st.d} m`);
  if (st) {
    city.sync(); life.sync();
    let d = 1; while (life.gameOf(d) !== 19) d++;
    life.T = d * DAY + DAY * 14.5 / 24; life.placeAll();
    let maxFans = 0, games = 0, T = life.T, tickets = 0, inLate = 0;
    while (T < (d + 1) * DAY + DAY * 4 / 24) {   // from the afternoon to 4 in the morning
      T += .1 * clockRate((T / DAY * 24) % 24); life.T = T;
      city.release(.1, 900); net.step(.1); life.step(.1);
      for (const ev of life.events.splice(0)) { if (ev.k === 'game' && ev.start === 19) games++; if (ev.k === 'day') tickets += ev.sum.fans; }
      const F = [...life.guests.values()].filter(g => g.fan); maxFans = Math.max(maxFans, F.length);
      if (T > (d + 1) * DAY + DAY * 1 / 24) inLate = Math.max(inLate, F.filter(g => g.state === 'in').length);
    }
    tickets += life.day.fans;
    const left = [...life.guests.values()].filter(g => g.fan && g.state !== 'drive').length;
    check('game night announced once', games === 1, games);
    check('fans drove in', tickets > 20, `${tickets} tickets, ${maxFans} fans on their way at most`);
    check('ticket money', (st.biz.cash || 0) + (st.biz.auto || 0) > 200, Math.round((st.biz.cash || 0) + (st.biz.auto || 0)));
    check('nobody stays at the stadium after the game', inLate <= 4, inLate + ' still in after 1 am');
    check('fans head home', left < maxFans * .3, left + ' not driving home yet');
  }
}

// ---- balance: a bot player at normal speed ----
if (process.env.BALANCE) {
  const mins = +(process.env.MINS || 190), { net, city, life } = town();
  let T = life.T, real = 0, ver = -1, colT = 0, act = 0, lastPop = 0, stall = 0, rung = 0, rep = 0;
  const R = (() => { let s = 1234; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const has = t => city.buildings.some(b => b.biz && b.biz.t === t);
  const buyLand = () => { const c = COST.land(life.bought), d = city.nextDistrict(); if (!d || !life.spend(c)) return false; city.unlock(d[0], d[1], true); city.sync(); life.bought++; return true; };
  const buildT = t => {
    if (!t || !life.can(BIZ[t].cost) || (BIZ[t].pop && life.people.size < BIZ[t].pop)) return false;
    const es = [...net.edges.values()].filter(e => !e.ring && !e.lv && city.inCity(e.cx, e.cz) && e.len > 40);
    for (let k = 0; k < 15; k++) { const e = es[Math.floor(R() * es.length)], b = life.place(t, e, e.len * (.2 + R() * .6), R() < .5 ? 1 : -1); if (b) { life.spend(BIZ[t].cost); life.stat.built++; city.sync(); return true; } }
    return false;
  };
  const street = () => {   // a street off a road in town, out into empty land in the town's districts
    const es = [...net.edges.values()].filter(e => !e.ring && !e.lv && city.inCity(e.cx, e.cz) && e.len > 50);
    for (let k = 0; k < 20; k++) {
      const e = es[Math.floor(R() * es.length)], q = along(e.pts, e.cum, e.len * (.3 + R() * .4)), sg = R() < .5 ? 1 : -1, L = 90 + R() * 60;
      const b = [q[0] - q[3] * L * sg, q[1] + q[2] * L * sg]; if (!city.inCity(b[0], b[1])) continue;
      const plan = net.planRoad([q[0], q[1]], b); if (plan.reason || plan.stops.length || city.inTheWay(plan.pts, 3.5).length) continue;
      const c = Math.round(L * COST.road / 5) * 5; if (!life.can(c)) return false;
      const made = net.addRoad([q[0], q[1]], b); if (made.reason) continue;
      life.spend(c); life.stat.roads++; city.sync(); return true;
    }
    return false;
  };
  const bot = () => {   // a steady player: follows the goal sign, buys land when the town is full, else upgrades and opens shops
    const pop = life.people.size; if (pop > lastPop) { lastPop = pop; stall = 0; } else stall += 20;
    const g = life.GOALS[life.goalI];
    if (g) { const want = { 'Build a police station': 'police', 'Build a fire station': 'fire', 'Build a hospital': 'hospital', 'Open a supermarket': 'market' }[g.txt];
      if (want && !has(want) && !(BIZ[want].pop > pop)) { buildT(want); return; }
      if (g.txt === 'Buy more land') { buyLand(); return; }
      if (g.txt === 'Build a road') { life.stat.roads++; return; }
      if (g.txt === 'Put up traffic lights') { const n = [...net.nodes.values()].find(n => n.edges.size >= 3 && !n.ring && !n.sig); if (n && life.spend(COST.light)) net.toggleSignal(n.id); return; } }
    if (stall > 120 && life.wantHomes() > 0) { if (street() || buyLand()) stall = 0; return; }   // (no room for new homes: a new street, else more land)
    const ups = city.buildings.filter(b => b.biz && b.biz.lvl < MAX_LVL && !BIZ[b.biz.t].svc).map(b => [b, upCost(b.biz.t, b.biz.lvl)]).sort((a, b) => a[1] - b[1]);
    const types = BUILD_ORDER.filter(t => !BIZ[t].svc && !BIZ[t].rung && !(BIZ[t].pop && pop < BIZ[t].pop)), newT = types.find(t => !has(t));
    if (newT && R() < .5) { buildT(newT); return; }
    if (ups.length && life.can(ups[0][1])) { life.upgrade(ups[0][0]); city.sync(); return; }
    if (R() < .3) buildT(types[Math.floor(R() * types.length)]);
  };
  // traffic: the junction with the most cars held up in front of it gets lights, then (once unlocked) a roundabout; else the
  // road with the most held up gets wider, as far as the unlocked lanes go and the buildings beside it allow
  const fixT = () => {
    net.laneCap = life.has('lane3') ? 3 : life.has('lane2') ? 2 : 1;
    const atN = new Map(), atE = new Map();
    for (const c of net.cars) { if (c.stuck < 8 || c.lane.conn || !c.lane.to) continue; atN.set(c.lane.to, (atN.get(c.lane.to) || 0) + 1); atE.set(c.lane.edge, (atE.get(c.lane.edge) || 0) + 1); }
    const n = [...atN].filter(([m]) => m.edges.size >= 3 && !m.ring).sort((a, b) => b[1] - a[1])[0];
    if (n && n[1] >= 4) {
      const m = n[0];
      if (!m.sig && life.has('signal') && life.spend(COST.light)) { net.toggleSignal(m.id); return; }
      if (life.has('ring') && net.ringFit(m) >= 8 && life.can(COST.ring)) { const r = net.makeRoundabout(m.id); if (typeof r === 'number') { life.spend(COST.ring); city.sync(); return; } }
    }
    const e = [...atE].filter(([f]) => !f.ring && net.edges.has(f.id)).sort((a, b) => b[1] - a[1])[0];
    if (e && e[1] >= 4 && life.has('turn')) {
      const f = e[0], room = city.maxHalfW(net.roadChain(f)), [nl, tl] = net.nextLanes(f, room);
      if (nl * 2 + tl > (f.nl || 1) * 2 + (f.tl || 0)) { const c = Math.round(net.roadChain(f).reduce((a, g) => a + g.len, 0) * COST.lane * (nl + tl * .5) / 5) * 5; if (life.spend(c)) { net.cycleLanes(f.id, room); city.sync(); } }
    }
  };
  let fixAt = 0, meter = 0, jamT = 0, lastGave = 0, peak = 0;
  const at = [];
  while (real < mins * 60 && rung < LADDER.length) {
    real += .1; T += .1 * clockRate((T / DAY * 24) % 24); life.T = T;
    city.release(.1, 900); net.step(.1); life.step(.1);
    if (city.regrow(.1, life.wantHomes())) city.sync();
    if (city.ver !== ver) { life.sync(); ver = city.ver; const p = life.people.size; city.coreR = p < 160 ? 0 : Math.min(175, 50 + (p - 160) * .5); }
    life.checkGoal(); life.events.length = 0;
    jamT += .1; if (jamT >= .5) { let st = 0; for (const c of net.cars) if (c.stuck > 25) st++; const g = net.stats.gaveUp - lastGave; lastGave = net.stats.gaveUp; meter = Math.max(0, Math.min(1, meter + (st / Math.max(40, net.cars.length) - .1) * jamT / 45 + g * .006)); jamT = 0; peak = Math.max(peak, meter); }
    fixAt += .1; if (fixAt > 40) { fixAt = 0; fixT(); }
    colT += .1; if (colT > 30) { colT = 0; for (const b of city.buildings) if (b.biz && b.biz.cash > 5) { life.collect(b); life.stat.collected++; } }
    act += .1; if (act > 20) { act = 0; bot(); }
    while (rung < LADDER.length && life.people.size >= life.need(LADDER[rung]).pop) { at.push(real / 60); console.log(`  rung ${rung + 1} ${LADDER[rung].name} (${life.need(LADDER[rung]).pop} people) at ${(real / 60).toFixed(1)} min`); rung++; life.rung = rung; }
    if ((rep += .1) >= 600) { rep = 0; const N = [...net.nodes.values()]; console.log(`    ${(real / 60).toFixed(0)} min: ${life.people.size} people, ${Math.round(life.coins)} coins, ${life.bought} land, ${net.cars.length} cars, gridlock ${(meter * 100).toFixed(0)}% (worst ${(peak * 100).toFixed(0)}%), ${N.filter(n => n.sig).length} lights, ${new Set(N.filter(n => n.ring).map(n => n.ring)).size} roundabouts`); peak = 0; }
  }
  check('first unlock within 9 minutes (the bot spends at once, a player takes about 4-10)', at[0] <= 9, at[0] && at[0].toFixed(1) + ' min');
  check('tenth unlock in about 3 hours', at[9] >= 100 && at[9] <= 215, at[9] ? at[9].toFixed(0) + ' min' : 'not by ' + mins + ' min');
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
