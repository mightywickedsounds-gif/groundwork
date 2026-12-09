// Headless: the town's money over 10 game days with a typical player. node tests/econ.mjs [days] [seed]
// The player is a bot that plays the way most people do: taps the coins on the shops now and then, follows the goal sign,
// fixes the worst traffic with what it has unlocked, buys more land when the town is full, builds the services as the
// town grows, upgrades and opens shops. It always has one thing it wants next and saves up for it (that wait is the
// "saving" time below). Prints coins over time, income by source, upkeep, what it spent the money on, then checks the
// balance: money tight early, comfortable in the middle, always something to save up for, services a real cost.
// QUIET=1 = only the tables and the checks; PICKS=1 = each thing it decides to save for; JSON=1 = the numbers as JSON.
const DAYS = +(process.argv[2] || 10), seed = +(process.argv[3] || 7), quiet = !!process.env.QUIET;
let fails = 0; const check = (n, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (info !== '' ? '  ' + info : '')); if (!ok) fails++; };
const clockRate = h => (h >= 21.5 || h < 5) ? 3 : 1;
const R = (() => { let s = 4321 + seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
Math.random = R;   // (the same run every time: set before the game's files load, as police.js keeps its own copy)
const { Net, along } = await import('../net.js'), { createCity, DAY } = await import('../city.js');
const { createLife, BIZ, BUILD_ORDER, MAX_LVL, COST, upCost } = await import('../life.js');
const { createLaw } = await import('../police.js'), { createEvents } = await import('../events.js');
const HR = DAY / 24;

const net = new Net(), city = createCity(net, seed), life = createLife(net, city, seed);
net.onDone = c => life.carDone(c);
life.T = DAY * 7 / 24; life.startTown(); city.sync(); life.sync();
const law = createLaw(net, city, life); life.onCarOut = c => law.carOut(c);
const events = createEvents(net, city, life, law, seed);
const coins0 = life.coins;

// ---- the books: what the money is spent on (cat is set before each purchase) ----
let cat = 'other';
const spentBy = {}, spend0 = life.spend;
life.spend = c => { const ok = spend0(c); if (ok && life.budget == null) spentBy[cat] = (spentBy[cat] || 0) + c; return ok; };
const buy = (k, c) => { cat = k; const ok = life.spend(c); cat = 'other'; return ok; };
const has = t => city.buildings.some(b => b.biz && b.biz.t === t);
const svcUp = () => { const by = {}; for (const b of city.buildings) if (b.biz && BIZ[b.biz.t].upkeep) by[b.biz.t] = (by[b.biz.t] || 0) + BIZ[b.biz.t].upkeep * (1 + (b.biz.lvl - 1) * .35); return by; };

// ---- what the player can do ----
const inTown = (min = 40) => [...net.edges.values()].filter(e => !e.ring && !e.lv && city.inCity(e.cx, e.cz) && e.len > min);
const landCost = () => COST.land(life.bought);
const lost = [];   // (anything knocked down when the new land's streets went in)
const buyLand = () => {
  const d = city.nextDistrict(); if (!d || !buy('land', landCost())) return false;
  const was = city.buildings.filter(b => b.biz || b.res); city.unlock(d[0], d[1], true); city.sync(); life.bought++;
  const now = new Set(city.buildings); for (const b of was) if (!now.has(b)) lost.push(b.biz ? b.biz.t : b.kind);
  return true;
};
const canOpen = t => !(BIZ[t].pop && life.people.size < BIZ[t].pop) && !(BIZ[t].rung && !life.has(BIZ[t].rung)) && !(BIZ[t].svc && has(t)) && !(t === 'stadium' && has(t));
const open = t => {
  if (!canOpen(t) || !life.can(BIZ[t].cost)) return false;
  const es = inTown();
  for (let k = 0; k < 25; k++) { const e = es[Math.floor(R() * es.length)], b = life.place(t, e, e.len * (.2 + R() * .6), R() < .5 ? 1 : -1); if (b) { buy(BIZ[t].svc ? 'services' : 'shops', BIZ[t].cost); life.stat.built++; city.sync(); return true; } }
  return false;
};
const streetCost = L => Math.round(L * COST.road / 5) * 5;
const street = () => {   // a street off a road in town, out into the empty land of the town's districts
  const es = inTown(50);
  for (let k = 0; k < 20; k++) {
    const e = es[Math.floor(R() * es.length)], q = along(e.pts, e.cum, e.len * (.3 + R() * .4)), sg = R() < .5 ? 1 : -1, L = 90 + R() * 60;
    const b = [q[0] - q[3] * L * sg, q[1] + q[2] * L * sg]; if (!city.inCity(b[0], b[1])) continue;
    const plan = net.planRoad([q[0], q[1]], b); if (plan.reason || plan.stops.length || city.inTheWay(plan.pts, 3.5).length) continue;
    if (!life.can(streetCost(L))) return false;
    const made = net.addRoad([q[0], q[1]], b); if (made.reason) continue;
    buy('roads', streetCost(L)); life.stat.roads++; city.sync(); return true;
  }
  return false;
};
// traffic: the junction with the most cars held up gets lights, then (once unlocked) a roundabout; else the road with the
// most held up gets wider. Paid at once if there's the money (a player fixes a jam before saving for anything else)
const fixT = () => {
  net.laneCap = life.has('lane3') ? 3 : life.has('lane2') ? 2 : 1;
  const atN = new Map(), atE = new Map();
  for (const c of net.cars) { if (c.stuck < 8 || c.lane.conn || !c.lane.to) continue; atN.set(c.lane.to, (atN.get(c.lane.to) || 0) + 1); atE.set(c.lane.edge, (atE.get(c.lane.edge) || 0) + 1); }
  const n = [...atN].filter(([m]) => m.edges.size >= 3 && !m.ring).sort((a, b) => b[1] - a[1])[0];
  if (n && n[1] >= 4) {
    const m = n[0];
    if (!m.sig && life.has('signal') && buy('traffic', COST.light)) { net.toggleSignal(m.id); return; }
    if (life.has('ring') && net.ringFit(m) >= 8 && life.can(COST.ring)) { const r = net.makeRoundabout(m.id); if (typeof r === 'number') { buy('traffic', COST.ring); city.sync(); return; } }
  }
  const e = [...atE].filter(([f]) => !f.ring && net.edges.has(f.id)).sort((a, b) => b[1] - a[1])[0];
  if (e && e[1] >= 4 && life.has('turn')) {
    const f = e[0], room = city.maxHalfW(net.roadChain(f)), [nl, tl] = net.nextLanes(f, room);
    if (nl * 2 + tl > (f.nl || 1) * 2 + (f.tl || 0)) { const c = Math.round(net.roadChain(f).reduce((a, g) => a + g.len, 0) * COST.lane * (nl + tl * .5) / 5) * 5; if (buy('traffic', c)) { net.cycleLanes(f.id, room); city.sync(); } }
  }
};
// the next thing the player wants: { k, cost, go() } (go() buys it; false = couldn't, pick again)
let lastPop = 0, stall = 0, want = null;
const GOAL_T = { 'Build a police station': 'police', 'Build a fire station': 'fire', 'Build a hospital': 'hospital', 'Open a supermarket': 'market' };
const CIVIC = ['school', 'post', 'library', 'church'];
function pick() {
  const pop = life.people.size, g = life.GOALS[life.goalI];
  if (g) {
    const t = GOAL_T[g.txt];
    if (t && !has(t) && canOpen(t)) return { k: t, cost: BIZ[t].cost, go: () => open(t) };
    if (g.txt === 'Buy more land' && city.nextDistrict()) return { k: 'land', cost: landCost(), go: buyLand };
    if (g.txt === 'Build a road') return { k: 'street', cost: streetCost(120), go: () => street() || (buy('roads', streetCost(80)), life.stat.roads++, true) };   // (where the bot finds no street to add, a short one somewhere)
    if (g.txt === 'Put up traffic lights') { const n = [...net.nodes.values()].find(n => n.edges.size >= 3 && !n.ring && !n.sig); if (n) return { k: 'lights', cost: COST.light, go: () => buy('traffic', COST.light) && (net.toggleSignal(n.id), true) }; }
  }
  if (stall > 100 && life.wantHomes() > 0) {   // (no room for the homes the jobs want: a street, else more land)
    if (R() < .5) return { k: 'street', cost: streetCost(120), go: street };
    if (city.nextDistrict()) return { k: 'land', cost: landCost(), go: buyLand };
  }
  // otherwise mostly upgrades and new kinds of shop; now and then a service or civic building the sign hasn't asked for yet
  // (once the town is well past the size it needs)
  const r = R(), svc = ['police', 'fire', 'hospital', ...CIVIC].filter(t => !has(t) && canOpen(t) && pop >= (BIZ[t].pop || 0) + 25);
  if (canOpen('stadium') && !has('stadium')) return { k: 'stadium', cost: BIZ.stadium.cost, go: () => open('stadium') };
  const types = BUILD_ORDER.filter(t => !BIZ[t].svc && !BIZ[t].rung && canOpen(t)), newT = types.find(t => !has(t));
  if (newT && r < .35) return { k: newT, cost: BIZ[newT].cost, go: () => open(newT) };
  const ups = city.buildings.filter(b => b.biz && b.biz.lvl < MAX_LVL && !BIZ[b.biz.t].svc).map(b => [b, upCost(b.biz.t, b.biz.lvl)]).sort((a, b) => a[1] - b[1]);
  if (ups.length && r < .8) { const [b, c] = ups[0]; return { k: 'upgrade', cost: c, go: () => { cat = 'upgrades'; const ok = life.upgrade(b); cat = 'other'; if (ok) city.sync(); return ok; } }; }
  if (svc.length && r < .9) { const t = svc[0]; return { k: t, cost: BIZ[t].cost, go: () => open(t) }; }
  const t = types[Math.floor(R() * types.length)]; return { k: t, cost: BIZ[t].cost, go: () => open(t) };
}
// ---- the log ----
const waits = [];   // { day, k, cost, wait (game hours spent saving for it) }
let saveH = [], richH = [];   // per day: game hours spent saving up / sitting on more than the next want costs x 3
const hourly = [], days = [];
let goalPay = 0, meter = 0, jamT = 0, actT = 0, colT = 0, fixAt = 0, real = 0, wantT = 0;
const tEnd = DAY * DAYS + 1;   // (just past the last midnight: its books are done)
const stamp = () => `d${Math.floor(life.T / DAY) + 1} ${String(Math.floor(life.hour())).padStart(2, '0')}h`;
while (life.T < tEnd) {
  const dt = .1, h = life.hour(), rate = clockRate(h);
  real += dt; life.T += dt * rate; net.day = life.T / DAY;
  city.release(dt, 900); net.step(dt); life.step(dt); law.step(dt); events.step(dt, meter);
  events.events.length = 0; law.events.length = 0;
  if (city.regrow(dt, life.wantHomes())) city.sync();
  if (city.ver !== life._cv) { life.sync(); life._cv = city.ver; const p = life.people.size; city.coreR = p < 160 ? 0 : Math.min(175, 50 + (p - 160) * .5); }
  life.checkGoal(); life.ladderTick(meter);
  for (const ev of life.events.splice(0)) {
    if (ev.k === 'goal') { goalPay += ev.pay; if (!quiet) console.log(`  ${stamp()} goal: ${ev.txt} +${ev.pay}`); }
    if (ev.k === 'unlock' && !quiet) console.log(`  ${stamp()} unlocked ${ev.r.name}`);
    if (ev.k === 'day') days.push({ ...ev.sum, land: life.bought, homes: life.wantHomes(), jobs: life.openJobs(), rung: life.rung, goals: goalPay, coins: Math.round(life.coins), svc: svcUp(), spentBy: { ...spentBy } }), goalPay = 0;
  }
  jamT += dt; if (jamT >= .5) { meter = net.gridlock(meter, jamT); jamT = 0; }
  // a player taps the coins on the shops every minute or so (managers bank by themselves from level 3)
  colT += dt; if (colT > 60) { colT = 0; for (const b of city.buildings) if (b.biz && b.biz.cash > 5) { life.collect(b); life.stat.collected++; } }
  fixAt += dt; if (fixAt > 45) { fixAt = 0; fixT(); }
  const d = Math.floor(life.T / DAY), gh = dt * rate / HR;
  saveH[d] = saveH[d] || 0; richH[d] = richH[d] || 0;
  if (want && !life.can(want.cost)) saveH[d] += gh;
  if (want && life.coins > want.cost * 3 + 1500) richH[d] += gh;
  wantT += dt * rate;
  actT += dt; if (actT > 25) {   // the player looks things over every 25 s
    actT = 0;
    const pop = life.people.size; if (pop > lastPop) { lastPop = pop; stall = 0; } else stall += 25;
    if (!want) { want = pick(); wantT = 0; if (process.env.PICKS) console.log(`  ${stamp()} wants ${want.k} (${want.cost}) stall ${stall} homes ${life.wantHomes()} open ${life.openJobs()} jobless ${life.jobless()} people ${life.people.size} goal ${life.goalI}`); }
    if (want && life.can(want.cost)) {
      const ok = want.go();
      if (ok) { waits.push({ day: d, k: want.k, cost: want.cost, wait: wantT / HR }); if (!quiet) console.log(`  ${stamp()} bought ${want.k} for ${want.cost} (saved ${(wantT / HR).toFixed(1)} h), ${Math.round(life.coins)} left`); }
      want = null;
    } else if (want && wantT > (want.k === 'land' ? 3 : 1) * DAY) { if (!quiet) console.log(`  ${stamp()} gave up saving for ${want.k} (${want.cost})`); want = null; }   // (a whole day saving and still short: think again; more land is worth longer)
  }
  if (life.T >= hourly.length * 3 * HR) hourly.push(Math.round(life.coins));
  for (const c of net.cars) if (!isFinite(c.x)) throw new Error('NaN car');
}

// ---- report ----
console.log(`\nCoins every 3 game hours over ${DAYS} days (started with ${coins0}):`);
const top = Math.max(...hourly), W = 50;
for (let i = 0; i < hourly.length; i += 2) { const v = hourly[i]; console.log(`  d${String(Math.floor(i / 8) + 1).padStart(2)} ${String((i % 8) * 3).padStart(2, '0')}h ${String(v).padStart(7)} ${'#'.repeat(Math.max(0, Math.round(v / top * W)))}`); }
const pad = (v, n = 7) => String(Math.round(v)).padStart(n);
console.log('\nDay | people | land rung homes | shops+   tax  fines events goals | upkeep (services) | spent |   net | coins at midnight | saving h | rich h');
days.forEach((s, i) => {
  const sv = Object.values(s.svc).reduce((a, b) => a + b, 0);
  console.log(`${String(i + 1).padStart(3)} | ${pad(s.people, 6)} | ${pad(s.land, 4)} ${pad(s.rung, 4)} ${pad(s.homes, 5)} | ${pad(s.biz, 6)} ${pad(s.tax, 5)} ${pad(s.fines, 6)} ${pad(s.bonus || 0, 6)} ${pad(s.goals, 5)} | ${pad(s.upkeep, 6)} (${Object.keys(s.svc).join(' ') || '-'}) | ${pad(s.spent, 5)} | ${pad(s.net + s.goals, 5)} | ${pad(s.coins, 17)} | ${pad(saveH[i] || 0, 8)} | ${pad(richH[i] || 0, 6)}`);
});
console.log('\nSpent on:', Object.entries(spentBy).map(([k, v]) => k + ' ' + v).join(', '));
const per = k => waits.filter(w => w.k === k);
console.log('Waited to afford (median game hours) by day:', days.map((_, i) => { const w = waits.filter(x => x.day === i).map(x => x.wait).sort((a, b) => a - b); return w.length ? w[w.length >> 1].toFixed(1) : '-'; }).join(' '));
console.log('Bought:', [...new Set(waits.map(w => w.k))].map(k => k + ' x' + per(k).length).join(', '));
if (process.env.JSON) console.log(JSON.stringify({ hourly, days, waits, spentBy, saveH, richH }));

// ---- the balance ----
const gross = s => s.biz + s.tax + s.fines + (s.bonus || 0);
const D = i => days[i] || { biz: 0, tax: 0, fines: 0, upkeep: 0, spent: 0, svc: {}, coins: 0, people: 0, net: 0, goals: 0 };
const early = [0, 1].reduce((a, i) => a + (saveH[i] || 0), 0) / 48;
check('tight early: saving up for the next thing much of days 1-2', early > .35, (early * 100).toFixed(0) + '% of the time');
check('tight early: never sitting on a pile in days 1-2', (richH[0] || 0) + (richH[1] || 0) < 4, ((richH[0] || 0) + (richH[1] || 0)).toFixed(1) + ' h');
const mid = [3, 4, 5, 6].map(D);
check('comfortable mid-game: every day of 4-7 earns more than it costs to run', mid.every(s => gross(s) > s.upkeep * 1.5), mid.map(s => Math.round(gross(s)) + '/' + s.upkeep).join(' '));
const meanWait = (a, b) => { const w = waits.filter(x => x.day >= a && x.day <= b); return w.length ? w.reduce((t, x) => t + x.wait, 0) / w.length : 99; };
check('comfortable mid-game: a want is afforded in a few game hours (days 4-7)', meanWait(3, 6) < 8, meanWait(3, 6).toFixed(1) + ' h on average');
const earnA = [0, 1].map(D).reduce((a, s) => a + gross(s), 0) / 2, earnB = mid.reduce((a, s) => a + gross(s), 0) / 4;
check('comfortable mid-game: earns a third more a day than early on (goals aside)', earnB > earnA * 1.3, Math.round(earnA) + ' -> ' + Math.round(earnB) + ' a day');
const richAll = richH.reduce((a, b) => a + b, 0), saveLate = saveH.slice(6).reduce((a, b) => a + b, 0) / Math.max(1, 24 * (DAYS - 6));
check('always something to save for: rarely sitting on 3x the next want', richAll < DAYS * 24 * .15, richAll.toFixed(0) + ' of ' + DAYS * 24 + ' h');
check('always something to save for: still saving up late on (days 7+)', saveLate > .2, (saveLate * 100).toFixed(0) + '% of the time');
const svcShare = days.slice(4).map(s => { const sv = Object.values(s.svc).reduce((a, b) => a + b, 0); return sv / Math.max(1, gross(s)); });
const avgShare = svcShare.reduce((a, b) => a + b, 0) / Math.max(1, svcShare.length);
check('services cost enough to matter: upkeep 10-40% of income from day 5 (on average)', avgShare > .1 && avgShare < .4, svcShare.map(x => (x * 100).toFixed(0) + '%').join(' '));
const shopDay = BIZ.diner.rate * 16;   // (a full level-1 diner, a day's takings)
check('services cost enough to matter: a station costs at least 40% of what a new shop brings in', ['police', 'fire', 'hospital'].every(t => BIZ[t].upkeep >= shopDay * .4), ['police', 'fire', 'hospital'].map(t => t + ' ' + BIZ[t].upkeep).join(', ') + ' vs a diner ' + shopDay);
check('the town grows: over twice the people it started with', D(DAYS - 1).people >= life.pop0 * 2.2, life.pop0 + ' -> ' + D(DAYS - 1).people);
check('buying land knocks nothing down', !lost.length, lost.join(' ') || 'nothing');
check('never in debt (upkeep can take the coins below 0)', Math.min(...hourly) >= 0, Math.min(...hourly));
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
