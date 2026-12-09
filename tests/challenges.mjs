// Headless: the Challenges (challenges.js). node tests/challenges.mjs
// Each town comes out the same every time from its seed; its rules hold (bans, budget, no lights where banned); the
// scoring works (stars, best: higher or lower); the bypass knows Main St, the school run has kerb to drop at and a slow
// clock. FULL=1 also plays every challenge to the end with nobody touching the roads and prints its score (where the
// star lines were set from: the first star sits a little above doing nothing). ONLY=id,id plays just those.
import { Net } from '../net.js';
import { createCity, DAY } from '../city.js';
import { createLife } from '../life.js';
import { CHALLENGES, chalDef, setupChallenge, rulesOf, chalStep, chalHud, starsFor, fmtScore, mainSet, dropSpots, clockK, schoolZone, schoolHours } from '../challenges.js';
let fails = 0; const check = (n, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (info !== '' ? '  ' + info : '')); if (!ok) fails++; };
const clockRate = h => (h >= 21.5 || h < 5) ? 3 : 1;
function start(id) {
  const def = chalDef(id), net = new Net(), city = createCity(net, def.seed), life = createLife(net, city, def.seed);
  net.onDone = c => life.carDone(c);
  life.T = DAY * 7 / 24; life.startTown(); city.sync(); life.sync();
  const ctx = { net, city, life }, run = setupChallenge(def, ctx);
  return { def, net, city, life, ctx, run };
}
const sig = t => [t.net.edges.size, t.city.buildings.length, t.life.people.size, [...t.net.nodes.values()].filter(n => n.sig).length, Math.round([...t.net.edges.values()].reduce((a, e) => a + e.len, 0))].join('/');
// play until the run is over (or `secs` of simulation)
function play(t, secs = 1e9) {
  const { def, net, city, life, run, ctx } = t; let meter = 0, jt = 0, zone = null;
  for (let k = 0; k < secs * 10; k++) {
    const h = (life.T / DAY * 24) % 24; life.T += .1 * clockRate(h) * clockK(run, life.T); net.day = life.T / DAY;
    if (!zone) zone = schoolZone(net, city); net.schoolEdges = zone; net.schoolOn = zone.size > 0 && schoolHours(h);
    city.release(.1, 1100); net.step(.1); life.step(.1); life.events.length = 0;
    if (!def.rules.still && city.regrow(.1, life.wantHomes())) { city.sync(); life.sync(); }
    jt += .1; if (jt >= .5) { meter = net.gridlock(meter, jt); jt = 0; }
    if (chalStep(run, ctx, .1) === 'done') return true;
    for (const c of net.cars) if (!isFinite(c.x) || !isFinite(c.v)) throw new Error('NaN car in ' + def.id);
  }
  return false;
}

check('six challenges, each with a name, a line, a seed and three star lines', CHALLENGES.length === 6 && CHALLENGES.every(c => c.name && c.line && c.seed && c.stars.length === 3), CHALLENGES.map(c => c.id).join());
check('star lines go the right way', CHALLENGES.every(c => c.stars.every((s, i) => !i || (c.lo ? s < c.stars[i - 1] : s > c.stars[i - 1]))));
{ const f = chalDef('fix'), g = chalDef('grow');
  check('stars: more for a better score (higher flow; fewer days)', starsFor(f, .5) === 0 && starsFor(f, f.stars[0]) === 1 && starsFor(f, .99) === 3 && starsFor(g, 3) === 3 && starsFor(g, g.days + 1) === 0 && starsFor(f, null) === 0);
  check('scores read as a percentage or days', fmtScore(f, .634) === '63%' && fmtScore(g, 4.26) === '4.3 days' && fmtScore(g, g.days + 1) === 'Not done'); }

for (const c of CHALLENGES) {
  const t0 = Date.now(), a = start(c.id), b = start(c.id);
  check(c.id + ': the same town every time', sig(a) === sig(b), sig(a) + ' in ' + (Date.now() - t0) + ' ms (two)');
  const { life, net, run, def } = a;
  check(c.id + ': rules set (bans, budget or coins, nothing else locked)', [...(def.rules.ban || [])].every(k => !life.has(k)) && ['road', 'build'].every(k => life.has(k)) && (def.rules.budget ? life.budget === def.rules.budget : life.budget == null && life.coins === def.rules.coins),
    JSON.stringify({ ban: [...life.ban], budget: life.budget, coins: life.coins }));
  if ((def.rules.ban || []).includes('signal')) check(c.id + ': no lights in town', ![...net.nodes.values()].some(n => n.sig));
  const h = chalHud(run, a.ctx); check(c.id + ': the sign reads', h.goal && h.time, JSON.stringify(h));
  const r2 = JSON.parse(JSON.stringify(run)); check(c.id + ': the run saves as plain data', r2.id === c.id && r2.over === false);
}
// a fixed budget: what's spent comes out of it; what the town earns doesn't add to it
{ const { life } = start('fix'); const b0 = life.budget;
  check('budget: spending comes out of it', life.can(b0) && !life.can(b0 + 1) && life.spend(1000) && life.budget === b0 - 1000 && !life.spend(b0));
  const c0 = life.coins; life.coins += 500; check('budget: earnings don\'t top it up', life.budget === b0 - 1000 && life.can(b0 - 1000) && !life.can(b0 - 999), c0);
  rulesOf(chalDef('ring'), life); check('roundabout town: only roads and roundabouts', life.has('ring') && !life.has('signal') && !life.has('oneway') && !life.has('turn') && !life.has('over')); }
// the bypass: Main St known, kept slow, the trucks counted
{ const t = start('bypass'), M = mainSet(t.run, t.net);
  const xs = [...M].map(id => t.net.edges.get(id).cx);
  check('bypass: Main St found through the town (and only there)', M.size >= 4 && Math.min(...xs) < -200 && Math.max(...xs) > 200 && [...M].every(id => t.city.inCity(t.net.edges.get(id).cx, t.net.edges.get(id).cz)), M.size + ' roads, x ' + Math.round(Math.min(...xs)) + '..' + Math.round(Math.max(...xs)));
  play(t, 60);
  check('bypass: trucks on the road, Main St at 20 mph', t.run.sent >= 6 && t.net.calm === M && t.net.cars.some(c => c.thru), JSON.stringify({ sent: t.run.sent, done: t.run.done })); }
// the school run: kerb by the school, the morning's clock slowed
{ const t = start('school'), sp = dropSpots(t.net, t.city), sc = t.city.buildings.find(b => b.biz && b.biz.t === 'school');
  check('school run: a school, kerb spots round it', sc && sp.length >= 10, sp.length);
  const k1 = clockK(t.run, 7.5 * DAY / 24), k2 = clockK(t.run, 12 * DAY / 24), k3 = clockK(t.run, DAY + 7.5 * DAY / 24);
  check('school run: the run\'s hour goes slowly (that morning only)', k1 < .3 && k2 === 1 && k3 === 1, [k1, k2, k3].join()); }

if (process.env.FULL) {
  const only = process.env.ONLY ? process.env.ONLY.split(',') : CHALLENGES.map(c => c.id);
  for (const id of only) {
    const t0 = Date.now(), t = start(id), done = play(t, 5000);
    check(id + ': played to the end, nobody touching the roads', done && t.run.over && t.run.score != null, fmtScore(t.def, t.run.score) + ', ' + starsFor(t.def, t.run.score) + ' stars (lines ' + t.def.stars.map(s => fmtScore(t.def, s)).join(' ') + '), ' + Math.round((Date.now() - t0) / 1000) + ' s');
  }
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
