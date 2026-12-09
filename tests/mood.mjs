// Headless: happiness (round 47). Each thing that feeds a resident's score (commute, noise near wide roads, crashes,
// tickets, parks), their one-line opinion, the town's reputation, unhappy families moving out (the home stands empty, a
// moving truck drives off), new families moving in, the day's worst complaint, and saving it all. node tests/mood.mjs
import { Net, along } from '../net.js';
import { createCity, DAY } from '../city.js';
import { createLife, BIZ } from '../life.js';
import { MOOD, commuteMin } from '../mood.js';
let fails = 0; const check = (n, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (info !== '' ? '  ' + info : '')); if (!ok) fails++; };
const net = new Net(), city = createCity(net, 7), life = createLife(net, city, 7), M = life.mood;
net.onDone = c => life.carDone(c);
let T = DAY * 6 / 24; life.T = T;
life.startTown(); city.sync(); life.sync();
const run = secs => { for (let i = 0; i < secs / .1; i++) { T += .1; life.T = T; city.release(.1, 400); net.step(.1); life.step(.1); if (city.regrow(.1, life.wantHomes())) { city.sync(); life.sync(); } } };
const kinds = p => M.parts(p).map(x => x.k);

// ---- a fresh town: scores in range, a decent name ----
run(20);
const ppl = [...life.people.values()];
check('everyone has a score 0-100', ppl.every(p => { const h = M.score(p); return h >= 0 && h <= 100; }), ppl.length + ' people');
check('a new town starts with a good name', M.rep >= 60 && M.rep <= 90, Math.round(M.rep) + '%');
check('everyone has something to say', ppl.every(p => M.say(p).length > 3), '"' + M.say(ppl[0]) + '"');
check('commute minutes from sim seconds', commuteMin(110) === 22, commuteMin(110));

// ---- commute ----
const w = ppl.find(p => p.work && !p.kid), h0 = M.score(w);
M.commute(w, 80 * 5); M.commute(w, 80 * 5); M.commute(w, 80 * 5);
const sayW = M.say(w);
check('a long commute makes them unhappy', M.score(w) < h0 - 20, h0 + ' -> ' + M.score(w));
check('...and it\'s what they talk about', /^My commute takes \d+ minutes$/.test(sayW), '"' + sayW + '"');
M.per.get(w.id).cm = 9; { const c = M.parts(w).find(x => x.k === 'commute'); check('a short commute pleases them', c && /Only 9 minutes/.test(c.txt) && c.v > 0 && M.score(w) > h0, c && '"' + c.txt + '"'); }
M.per.get(w.id).cm = 30;

// ---- noise: widen the road a home faces into an avenue with a turn lane ----
const home = city.buildings.find(b => b.kind === 'house' && b.e && !b.e.ring && life.residents(b) > 0 && !M.parts(ppl.find(p => p.home === b.id)).some(x => x.k === 'noise'));
const hp = ppl.find(p => p.home === home.id), q0 = M.score(hp), n0 = kinds(hp).includes('noise');
home.e.kind = 'avenue'; home.e.nl = 2; home.e.tl = 1; net.ver++;
const nq = M.parts(hp).find(x => x.k === 'noise');
check('a wide road outside makes noise', !n0 && nq && M.score(hp) < q0, q0 + ' -> ' + M.score(hp) + ' "' + (nq && nq.txt) + '"');
check('...named by its street', nq && nq.txt.includes(life.streetName(home.e)), nq && nq.txt);
home.e.kind = 'street'; home.e.nl = 1; home.e.tl = 0; net.ver++;
check('back to a plain street: quiet again', !kinds(hp).includes('noise'));

// ---- crashes near home ----
const c0 = M.score(hp); M.crash(home.x, home.z);
const cq = M.parts(hp).find(x => x.k === 'crash');
check('a crash by the house', cq && M.score(hp) < c0, c0 + ' -> ' + M.score(hp) + ' "' + (cq && cq.txt) + '"');
const tSave = life.T; life.T += DAY * 4; check('...forgotten after a few days', !kinds(hp).includes('crash')); life.T = tSave;

// ---- a ticket ----
M.ticket(hp.id, 'speeding', 160);
check('a ticket stings', M.say(hp) === 'I got a 160 ticket for speeding', '"' + M.say(hp) + '"');
life.T += DAY * 2.1; check('...for two days', !kinds(hp).includes('ticket')); life.T = tSave;

// ---- a park nearby ----
const p0 = M.score(hp);
let park = null;
for (const e of [...net.edges.values()].filter(e => !e.ring && !e.lv && e.len > 50 && Math.hypot(e.cx - home.x, e.cz - home.z) < 200)) {
  for (const sg of [1, -1]) { park = life.place('park', e, e.len / 2, sg); if (park) break; } if (park) break;
}
city.sync(); life.sync();
check('a park can be built', !!park && park.kind === 'park' && park.biz.t === 'park', park ? park.biz.name : 'no room');
check('...no parking lot, trees planted', park && !city.lots.some(l => l.bid === park.id) && city.trees.some(t => Math.abs(t[0] - park.x) < park.w / 2 && Math.abs(t[1] - park.z) < park.d / 2));
const pq = park && M.parts(hp).find(x => x.k === 'park');
check('a park nearby cheers them up', pq && M.score(hp) > p0, p0 + ' -> ' + M.score(hp) + ' "' + (pq && pq.txt) + '"');
check('the park is something to say', pq && (pq.txt.includes(park.biz.name) || /swings/.test(pq.txt)), pq && pq.txt);
if (park) { park.biz.lvl = 3; city.ver++; } const pq3 = M.parts(hp).find(x => x.k === 'park');
check('an upgraded park counts for more', pq3 && pq && pq3.v >= pq.v, (pq && pq.v) + ' -> ' + (pq3 && pq3.v));

// ---- moving out ----
const fam = [...life.people.values()].filter(p => p.home === home.id), names0 = fam.map(p => p.fn + ' ' + p.ln).join(', ');
for (const p of fam) { p.state = 'in'; p.at = p.home; p.walk = p.car = null; M.ticket(p.id, 'reckless driving', 400); M.commute(p, 95 * 5); M.commute(p, 95 * 5); }
M.crash(home.x, home.z); M.crash(home.x, home.z);
home.e.kind = 'avenue'; home.e.nl = 3; home.e.tl = 1; net.ver++;
const adults = fam.filter(p => !p.kid), avg = adults.reduce((a, p) => a + M.score(p), 0) / adults.length;
check('a miserable household', avg < MOOD.low, Math.round(avg));
const guests0 = life.guests.size, pop0 = life.people.size; life.events.length = 0;
M.rep = 30; M.repN = 1;   // (a town with a bad name: nobody moves in yet)
for (let i = 0; i < 40 && !life.vac.size; i++) { M.stepT = 2; life.T += DAY * .05; for (const p of fam) { p.state = 'in'; p.at = p.home; M.ticket(p.id, 'reckless driving', 400); } M.crash(home.x, home.z); M.step(0); }   // (still miserable: more crashes, more tickets)
const ev = life.events.find(e => e.k === 'moveout');
check('they move out after a day and a half', life.vac.size === home.res && life.residents(home) === 0 && ev, ev ? ev.who + ' from ' + ev.addr + ': "' + ev.why + '"' : 'still there');
check('...the people are gone', life.people.size === pop0 - fam.length && fam.every(p => !life.people.has(p.id)), pop0 + ' -> ' + life.people.size);
check('...a moving truck drives off', [...life.guests.values()].some(g => g.mover), life.guests.size - guests0 + ' new visitors');
check('...nobody new comes to a town with a bad name', life.wantHomes() === 0);
const tax0 = city.buildings.reduce((a, b) => a + life.residents(b) * (b.kind === 'house' ? 9 : 7), 0);
check('...no tax from an empty home', tax0 < city.buildings.reduce((a, b) => a + b.res * (b.kind === 'house' ? 9 : 7), 0));
home.e.kind = 'street'; home.e.nl = 1; home.e.tl = 0; net.ver++;

// ---- saving with the home empty ----
const snap = JSON.parse(JSON.stringify({ net: net.serialize(), city: city.serialize(), life: life.serialize() }));
{ const n2 = new Net(), c2 = createCity(n2, 7), l2 = createLife(n2, c2, 7); n2.restore(snap.net); c2.load(snap.city); l2.T = life.T; l2.load(snap.life);
  check('save/load keeps the home empty', l2.vac.size === home.res && l2.people.size === life.people.size, l2.people.size + ' people');
  check('save/load keeps how people feel', Math.abs(l2.mood.rep - M.rep) < 1 && l2.mood.per.size > 0, l2.mood.per.size + ' remembered'); }

// ---- moving in ----
M.rep = 70; M.hourN = -1; M.stepT = 2; M.step(0);
check('an empty home stays on the market for a while first', life.vac.size === home.res);
life.T += DAY * MOOD.emptyDays; M.rep = 70; M.hourN = -1; M.stepT = 2; M.step(0);
const fam2 = [...life.people.values()].filter(p => p.home === home.id), names2 = fam2.map(p => p.fn + ' ' + p.ln).join(', ');
check('a new family moves in once the town is liked again', fam2.length === home.res && !life.vac.size, names2);
check('...with new names', names2 !== names0, names0 + ' -> ' + names2);
check('...feeling fresh', fam2.every(p => !kinds(p).includes('ticket')));
const snap2 = JSON.parse(JSON.stringify({ net: net.serialize(), city: city.serialize(), life: life.serialize() }));
{ const n2 = new Net(), c2 = createCity(n2, 7), l2 = createLife(n2, c2, 7); n2.restore(snap2.net); c2.load(snap2.city); l2.T = life.T; l2.load(snap2.life);
  check('save/load keeps the new family\'s names', [...l2.people.values()].filter(p => p.home === home.id).map(p => p.fn + ' ' + p.ln).join(', ') === names2); }
// an old save (before round 47): no mood, nobody gone
{ const old = JSON.parse(JSON.stringify(snap.life)); delete old.mood; delete old.vac; delete old.gen;
  const n2 = new Net(), c2 = createCity(n2, 7), l2 = createLife(n2, c2, 7); n2.restore(snap.net); c2.load(snap.city); l2.T = life.T; l2.load(old);
  check('an old save loads with everyone home', l2.vac.size === 0 && l2.people.size === city.buildings.reduce((a, b) => a + b.res, 0) && l2.mood.rep === MOOD.base); }

// ---- a day: the summary carries the town's mood and its worst complaint ----
const w2 = [...life.people.values()].find(p => p.work && !p.kid); M.commute(w2, 120 * 5); M.commute(w2, 120 * 5);
const sums = []; const d0 = life.dayNum();
for (let i = 0; i < DAY * 1.2 / .1 && !sums.length; i++) { T = Math.max(T, life.T) + .1; life.T = T; city.release(.1, 400); net.step(.1); life.step(.1); for (const e of life.events.splice(0)) if (e.k === 'day') sums.push(e.sum); }
const sm = sums[0] && sums[0].mood;
check('the day summary has the town\'s happiness', sm && sm.rep > 0 && sm.rep <= 100, sm && sm.rep + '%');
check('...and the day\'s worst complaint, with who said it', sm && sm.gripe && sm.gripe.txt && sm.gripe.who, sm && sm.gripe && `"${sm.gripe.txt}" - ${sm.gripe.who}, ${sm.gripe.st}`);
check('a park is in the Build list', BIZ.park && BIZ.park.svc && !BIZ.park.pop);
check('no NaN', [...life.people.values()].every(p => Number.isFinite(M.score(p))) && Number.isFinite(M.rep));
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
