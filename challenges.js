// Challenges (round 45): six hand-built towns on fixed seeds, each with one job to do, a score and 1-3 stars. No three.js:
// the game (game.js) and the test (tests/challenges.mjs) run the same rules.
//   setupChallenge(def, ctx)  builds the town (ctx = { net, city, life }) and returns the run's state (saved with the town)
//   rulesOf(def, life)        what the run doesn't allow (bans, a fixed budget), set again after loading
//   chalStep(run, ctx, dt)    measures; returns 'done' once the run is over (run.score set)
//   chalHud(run, ctx)         the lines for the guide sign: { goal, val, time }
//   starsFor(def, score)      0-3
import { along } from './net.js';
import { DAY } from './city.js';
import { BIZ, LADDER } from './life.js';

const HR = DAY / 24;
const THRU_X = 900, TAIL_S = 150;   // (the bypass challenge's trucks set off this far east and west of the middle)
const rngOf = s => { s = (s >>> 0) % 2147483646 + 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
const hourOf = t => (t / DAY * 24) % 24;
const at = (d, h) => d * DAY + h * HR;
const pct = v => Math.round(v * 100) + '%';
const clock = h => { const H = Math.floor(h) % 24, m = Math.round((h - Math.floor(h)) * 60); return (H % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (H < 12 ? ' am' : ' pm'); };
const left = s => { const m = Math.ceil(Math.max(0, s) / HR * 60); return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' m' : m + ' m'; };

// the roads within 150 m of a school (the game draws the signs from the same list; the 20 mph limit applies there while it's on)
export function schoolZone(net, city) {
  const sc = city.buildings.filter(b => b.biz && b.biz.t === 'school'), ids = new Set();
  for (const e of net.edges.values()) if (!e.lv && !e.ring && sc.some(b => { const c = along(e.pts, e.cum, e.len / 2); return Math.hypot(c[0] - b.x, c[1] - b.z) < 150 || Math.hypot(e.pts[0][0] - b.x, e.pts[0][1] - b.z) < 90 || Math.hypot(e.pts.at(-1)[0] - b.x, e.pts.at(-1)[1] - b.z) < 90; })) ids.add(e.id);
  return ids;
}
export const schoolHours = h => (h > 7.25 && h < 8.3) || (h > 14.8 && h < 15.75);

// traffic flow, as the guide sign's Flow figure: each car's speed against the speed it could do (stopped = 0, at the
// limit = 100%), averaged over the cars on the road
function flowSample(net) {
  let f = 0, n = 0;
  for (const c of net.cars) {
    if (c.hold || c.hide || c.keep || c.blk || c.cyclist) continue;
    if (c.lane === c.dest && c.destS - c.s < 10) continue;   // (pulling in at the end of the trip)
    f += Math.min(1, c.v / (c.lane.vmax * .8)); n++;
  }
  return n ? [f, n] : null;
}

// ---------------- building a challenge town ----------------
// new land (with its buildings), homes grown along the streets, businesses for the jobs: all from the challenge's seed
function grow(ctx, R, { land = [], homes = 0, biz = [], core = 0, work = .8, first = null }) {
  const { net, city, life } = ctx;
  city.coreR = core;   // (a downtown: taller buildings, flats over the shops)
  for (const [i, j] of land) city.unlock(i, j, false);
  city.sync();
  if (first) first();   // (something that needs its place before the homes fill the streets)
  for (let k = 0; k < homes; k++) city.regrow(12, 400, R);
  city.sync(); life.sync();
  const E = () => [...net.edges.values()].filter(e => !e.ring && !e.lv && e.len > 60 && city.inCity(e.cx, e.cz));
  const put = (t, lvl = 1) => {
    const es = E();
    for (let k = 0; k < 40; k++) { const e = es[Math.floor(R() * es.length)], b = life.place(t, e, e.len * (.25 + R() * .5), R() < .5 ? 1 : -1); if (b) { b.biz.lvl = lvl; city.sync(); life.sync(); return b; } }
    return null;
  };
  for (const t of biz) put(t);
  // work for most of the grown-ups (it's the commute that fills the roads): more businesses, some of them grown already
  const adults = () => [...life.people.values()].filter(p => !p.kid && !p.ret && p.age >= 18).length;
  const jobsNow = () => city.buildings.reduce((a, b) => a + (b.biz ? b.jobs : 0), 0);
  const MORE = ['office', 'grocery', 'office', 'diner', 'bank', 'market', 'office', 'hardware', 'cafe', 'auto'];
  for (let k = 0; k < 80 && jobsNow() < adults() * work; k++) if (!put(MORE[k % MORE.length], 2 + Math.floor(R() * 4)) && k > 40) break;
  life.hireNow(); life.placeAll();
  const p = life.people.size; city.coreR = Math.max(core, p < 160 ? 0 : Math.min(175, 50 + (p - 160) * .5));
}
const lightsOff = net => { let n = 0; for (const m of net.nodes.values()) if (m.sig) { m.sig = null; n++; } if (n) net.ver++; return n; };
const nearMid = (e, x, z, r) => { const q = along(e.pts, e.cum, e.len / 2); return Math.hypot(q[0] - x, q[1] - z) < r; };

// ---------------- the six ----------------
// rules: ban = ladder keys not allowed (tools and road levels), budget = coins to spend (what the town earns doesn't count),
// still = no new homes while it runs (the same town every try). Stars: the score for 1, 2 and 3 (lo: lower is better)
export const CHALLENGES = [
  {
    id: 'fix', name: 'Fix downtown', line: 'A mess of a downtown. Get it flowing', seed: 31337,
    rules: { budget: 3000, still: true }, start: [0, 6], kind: 'flow', win: [7, 20], stars: [.57, .61, .65],
    goal: 'Average flow, 7 am to 8 pm',
    setup(ctx, R) {
      const { net } = ctx;
      grow(ctx, R, { land: [[1, 0], [-1, 0], [0, -1], [0, 1]], biz: ['grocery', 'office', 'office', 'bank', 'cafe', 'diner', 'market', 'office'], homes: 20, core: 175 });
      // the mess the last council left: lights pulled out, Main St down to a lane each way with no turn lanes, side
      // streets made one-way at random
      lightsOff(net);
      for (const e of net.edges.values()) {
        if (e.ring || e.lv || !nearMid(e, 0, -50, 480)) continue;
        if (e.kind === 'avenue') { if ((e.nl || 1) > 1 && nearMid(e, 0, -50, 260)) e.nl = 1; e.tl = 0; }
        else if (e.len > 50 && R() < .4) e.oneway = R() < .5 ? 1 : -1;
      }
      net.ver++;
    },
  },
  {
    id: 'school', name: 'School run', line: 'Get every child in before the 8:30 bell', seed: 4040,
    rules: { budget: 3500, still: true }, start: [0, 6.8], kind: 'school', drops: 90, dropAt: [7, 7.8], bell: 8.5, slow: [7, 8.6], stars: [.55, .7, .85],
    goal: 'On time for the bell',
    setup(ctx, R) {
      const { net, city, life } = ctx;
      // the school: on a street near the old town's crossroads, so the morning commute runs past it
      const school = () => {
        const es = [...net.edges.values()].filter(e => !e.ring && !e.lv && e.len > 70 && city.inCity(e.cx, e.cz)).sort((a, b) => Math.hypot(a.cx, a.cz + 40) - Math.hypot(b.cx, b.cz + 40));
        for (const e of es) { let b = null; for (const f of [.5, .3, .7]) for (const g of [1, -1]) if (!b) b = life.place('school', e, e.len * f, g); if (b) { city.sync(); life.sync(); return; } }
      };
      grow(ctx, R, { land: [[0, 1], [1, 0], [-1, 0], [0, -1]], homes: 14, core: 120, biz: ['office', 'office', 'grocery', 'bank'], first: school });
    },
  },
  {
    id: 'bypass', name: 'Highway bypass', line: 'Main St is 20 mph. Send the trucks round town', seed: 9001,
    rules: { budget: 7000, still: true }, start: [0, 9], kind: 'thru', trucks: 30, every: 4, stars: [.4, .7, .9],
    goal: 'Trucks round town',
    setup(ctx, R) {
      grow(ctx, R, { land: [[1, 0], [-1, 0]], homes: 2, biz: ['office', 'grocery', 'cafe', 'bank'] });
    },
  },
  {
    id: 'nolights', name: 'No lights allowed', line: 'The lights are out for good. Keep it moving', seed: 5150,
    rules: { budget: 6000, still: true, ban: ['signal', 'ichg'] }, start: [0, 6], kind: 'flow', win: [7, 20], stars: [.59, .62, .65],
    goal: 'Average flow, 7 am to 8 pm',
    setup(ctx, R) {
      grow(ctx, R, { land: [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1]], homes: 8, biz: ['office', 'office', 'market', 'grocery', 'bank', 'office'] });
      lightsOff(ctx.net);
    },
  },
  {
    id: 'ring', name: 'Roundabout town', line: 'Stop signs everywhere. Roundabouts are your only tool', seed: 2468,
    rules: { budget: 5000, still: true, ban: ['signal', 'oneway', 'turn', 'lane2', 'lane3', 'over', 'under', 'ichg'] }, start: [0, 6], kind: 'flow', win: [7, 20], stars: [.55, .58, .61],
    goal: 'Average flow, 7 am to 8 pm',
    setup(ctx, R) {
      grow(ctx, R, { land: [[1, 0], [-1, 0], [0, 1], [0, -1]], homes: 8, biz: ['office', 'office', 'grocery', 'bank', 'cafe', 'market'] });
      lightsOff(ctx.net);   // (stop signs everywhere to start with)
    },
  },
  {
    id: 'grow', name: 'Grow to 500', line: '500 people, no overpasses or underpasses', seed: 777,
    rules: { coins: 12000, ban: ['over', 'under', 'ichg'] }, start: [0, 7], kind: 'pop', target: 500, days: 12, stars: [10, 7.5, 5.5], lo: true,
    goal: 'Reach 500 people',
    setup(ctx, R) {
      grow(ctx, R, { land: [[1, 0]], homes: 2, biz: ['grocery', 'cafe'] });
    },
  },
];
export const chalDef = id => CHALLENGES.find(c => c.id === id) || null;

export function starsFor(def, score) {
  if (score == null) return 0;
  let n = 0; for (const s of def.stars) if (def.lo ? score <= s : score >= s - 1e-9) n++;
  return n;
}
export const fmtScore = (def, v) => v == null ? '-' : def.kind === 'pop' ? (v > def.days ? 'Not done' : v.toFixed(1) + ' days') : pct(v);

// what a run doesn't allow; set on a new run and again after loading one
export function rulesOf(def, life) {
  life.ban = new Set(def.rules.ban || []);
  life.rung = LADDER.length; life.goalI = life.GOALS.length;   // (everything unlocked but the bans; no goals to chase)
}

// a new run: the town, its rules, the clock
export function setupChallenge(def, ctx) {
  const { life } = ctx, R = rngOf(def.seed * 7 + 3);
  life.T = at(def.start[0], def.start[1]); ctx.net.day = life.T / DAY;
  def.setup(ctx, R);
  rulesOf(def, life);
  life.coins = def.rules.coins ?? 0; life.budget = def.rules.budget ?? null; life.pop0 = life.people.size;
  for (const e of ctx.net.edges.values()) e.born = -40;
  const run = { id: def.id, t0: life.T, f: 0, n: 0, score: null, over: false, ver: 1 };
  if (def.kind === 'thru') Object.assign(run, { sent: 0, done: 0, round: 0, main: 0, lost: 0, mainPts: mainLine(ctx) });
  if (def.kind === 'pop') run.pop = life.people.size;
  return run;
}

// Main St and the highway through the town's land, as points every 6 m (the street names' own lines)
function mainLine({ city }) {
  const out = [];
  for (const nm of city.names || []) if (nm.name === 'Main St' || nm.name === 'Hwy 9') for (const p of nm.pts) if (city.inCity(p[0], p[1])) out.push([+p[0].toFixed(1), +p[1].toFixed(1)]);
  return out;
}
// a road on Main St (protected in the bypass challenge, and where the trucks shouldn't go)
const mainCache = { ver: -1, net: null, set: new Set() };
export function mainSet(run, net) {
  if (mainCache.ver === net.ver && mainCache.net === net) return mainCache.set;
  const P = run.mainPts || [], s = new Set();
  for (const e of net.edges.values()) {
    if (e.ring || e.lv) continue;
    const q = along(e.pts, e.cum, e.len / 2);
    let best = 1e9, k = -1; for (let i = 0; i < P.length; i++) { const d = Math.hypot(P[i][0] - q[0], P[i][1] - q[1]); if (d < best) { best = d; k = i; } }
    if (best > 4 || k < 0) continue;
    const a = P[Math.max(0, k - 1)], b = P[Math.min(P.length - 1, k + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (Math.abs(((b[0] - a[0]) * q[2] + (b[1] - a[1]) * q[3]) / L) > .9) s.add(e.id);
  }
  mainCache.ver = net.ver; mainCache.net = net; mainCache.set = s;
  return s;
}

// a trip of the challenge's own, started straight away (not behind the town's queue of trips waiting to set off);
// no room to start yet: tried again next step
function trip(net, from, to, kindRoll, colorRoll) {
  return net.spawn({ e: from.e, x: from.fx, z: from.fz, exit: !!from.exit }, { e: to.e, x: to.fx, z: to.fz, exit: !!to.exit }, kindRoll, colorRoll);
}

// ---------------- each step ----------------
// rt: what lasts only while the run is open (the trucks under way): not saved
const RT = new WeakMap();
const rtOf = run => { let r = RT.get(run); if (!r) { r = { live: new Map(), wait: [], acc: 0, spots: [], sver: '', why: {} }; RT.set(run, r); } return r; };

export function chalStep(run, ctx, dt) {
  if (run.over) return null;
  const def = chalDef(run.id), { net, city, life } = ctx, t = life.T, rt = rtOf(run);
  if (def.kind === 'school') {
    dropOffs(run, def, ctx, rt);
    if (t >= at(def.start[0], def.bell)) { run.late = def.drops - (run.ontime || 0); rt.live.clear(); return finish(run, (run.ontime || 0) / def.drops); }
    return null;
  }
  if (def.kind === 'flow') {
    const d = def.start[0], a = at(d, def.win[0]), b = at(d, def.win[1]);
    rt.acc += dt; if (rt.acc < .5) return null; const w = rt.acc; rt.acc = 0;
    if (t >= a && t < b) {
      const s = flowSample(net);
      if (s) { run.f += s[0] / s[1] * w; run.n += w; }
    }
    if (t >= b) return finish(run, run.n ? run.f / run.n : 0);
    return null;
  }
  if (def.kind === 'thru') {
    // send the trucks: from the highway's far ends, one every few seconds, east and west in turn
    rt.acc += dt;
    if (run.sent < def.trucks && rt.acc >= def.every) {
      rt.acc = 0;
      const X = life.exits(); let W = null, Ea = null; for (const x of X) { if (!W || x.x < W.x) W = x; if (!Ea || x.x > Ea.x) Ea = x; }
      // (set off where the highway is about 900 m out of the middle: walk in from the dead end, the straightest way on)
      const inFrom = x => {
        let e = x.e, n = Math.hypot(net.nodes.get(e.a).x - x.x, net.nodes.get(e.a).z - x.z) < Math.hypot(net.nodes.get(e.b).x - x.x, net.nodes.get(e.b).z - x.z) ? e.b : e.a;
        for (let k = 0; k < 40; k++) {
          const P = e.pts; let best = -1;
          for (let i = 0; i < P.length; i++) if (Math.abs(P[i][0]) <= THRU_X) { best = i; break; }
          if (best >= 0 || Math.abs(net.nodes.get(n).x) <= THRU_X) {
            const s = best >= 0 ? Math.max(20, Math.min(e.len - 20, e.cum[best])) : e.len / 2, q = along(e.pts, e.cum, s);
            return { e, fx: q[0], fz: q[1], x: q[0], exit: true };
          }
          const N = net.nodes.get(n), dx = Math.sign(-N.x); let nx = null, nb = -2;
          for (const id of N.edges) { if (id === e.id) continue; const f = net.edges.get(id); if (!f || f.ring || f.lv) continue; const m = f.a === n ? f.b : f.a, M = net.nodes.get(m), d = Math.hypot(M.x - N.x, M.z - N.z) || 1, c = (M.x - N.x) / d * dx; if (c > nb) { nb = c; nx = [f, m]; } }
          if (!nx || nb < .3) break;
          [e, n] = nx;
        }
        const q = along(x.e.pts, x.e.cum, x.e.len / 2); return { e: x.e, fx: q[0], fz: q[1], x: q[0], exit: true };
      };
      if (W) W = inFrom(W); if (Ea) Ea = inFrom(Ea);
      if (W && Ea && W !== Ea) {
        const east = run.sent % 2 === 0, from = east ? W : Ea, to = east ? Ea : W, i = run.sent;
        const car = trip(net, from, to, .96, (i * .618) % 1);   // (a truck: a semi half the time)
        if (typeof car === 'object') { run.sent++; car.thru = east ? 1 : -1; rt.live.set(car, { dir: car.thru, x0: from.x, main: false }); run.last = t; }
        else if (car !== 'busy') { run.sent++; run.done++; run.lost++; rt.why[car] = (rt.why[car] || 0) + 1; }
        else rt.acc = def.every - 1;   // (no room to start yet: again in a second)
      }
    }
    // each truck counts once it passes the middle of town: down Main St, or round it
    const M = mainSet(run, net); net.calm = M;   // (Main St: 20 mph)
    for (const [car, tk] of rt.live) {
      if (!net.cars.includes(car)) { rt.live.delete(car); run.done++; run.lost++; const w = car.gave ? 'gave' : 'gone'; rt.why[w] = (rt.why[w] || 0) + 1; continue; }   // (gave up, or vanished)
      if (car.lane.edge && M.has(car.lane.edge.id)) tk.main = true;
      if ((car.x - 0) * tk.dir > 0 && (tk.x0 - 0) * tk.dir < 0) { rt.live.delete(car); run.done++; if (tk.main) run.main++; else run.round++; }
    }
    if (run.sent >= def.trucks) run.tail = (run.tail || 0) + dt;   // (play seconds since the last truck: night runs the clock faster, so not clock time)
    if (run.done >= def.trucks || run.tail > TAIL_S) { run.stuck = def.trucks - run.done; rt.live.clear(); return finish(run, run.round / Math.max(run.done, def.trucks / 3)); }
    return null;
  }
  if (def.kind === 'pop') {
    run.pop = life.people.size;
    if (run.pop >= def.target) return finish(run, (t - run.t0) / DAY);
    if (t - run.t0 >= def.days * DAY) return finish(run, def.days + 1);
    return null;
  }
  return null;
}
// the school run: parents drive the children in from the homes round town (setting off over def.dropAt hours) to the
// kerb of any street by the school (spots every 14 m, taken in turn: a new street by the school is more kerb), then home
export function dropSpots(net, city) {
  const sc = city.buildings.find(o => o.biz && o.biz.t === 'school' && o.e); if (!sc) return [];
  const out = [];
  for (const e of net.edges.values()) {
    if (e.ring || e.lv || e.oneway && e.len < 30) continue;
    const [s0, s1] = city.span(e);
    for (let s = s0 + 4; s < s1 - 4; s += 14) { const q = along(e.pts, e.cum, s); if (Math.hypot(q[0] - sc.x, q[1] - sc.z) < 110) out.push({ e, fx: q[0], fz: q[1], id: sc.id }); }
  }
  return out;
}
function dropOffs(run, def, { net, city, life }, rt) {
  const t = life.T, [h0, h1] = def.dropAt, a = at(def.start[0], h0), b = at(def.start[0], h1), bell = at(def.start[0], def.bell);
  const sc = city.buildings.find(o => o.biz && o.biz.t === 'school' && o.e); if (!sc) return;
  if (rt.sver !== net.ver + ':' + city.ver) { rt.spots = dropSpots(net, city); rt.sver = net.ver + ':' + city.ver; }
  run.drop = run.drop || 0;
  if (t >= a && run.drop < def.drops && run.drop < def.drops * Math.min(1, (t - a) / (b - a)) && rt.spots.length) {
    const homes = city.buildings.filter(o => o.res > 0 && o.e && Math.hypot(o.x - sc.x, o.z - sc.z) > 150 && Math.hypot(o.x - sc.x, o.z - sc.z) < 480), i = ++run.drop;
    if (homes.length) {
      rt.wait.push({ home: homes[Math.floor(((i * 0.6180339) % 1) * homes.length)], to: rt.spots[(i * 7) % rt.spots.length], i });
    }
  }
  for (const w of rt.wait.splice(0)) {
    if (!net.edges.has(w.home.e.id) || !net.edges.has(w.to.e.id)) { w.to = rt.spots[(w.i * 7) % rt.spots.length]; if (!w.to || !net.edges.has(w.home.e.id)) continue; }
    const car = trip(net, w.home, w.to, (w.i * .53) % .95, (w.i * .37) % 1);
    if (car === 'busy') rt.wait.push(w); else if (typeof car === 'object') rt.live.set(car, w.home);
  }
  for (const [car, home] of rt.live) if (!net.cars.includes(car)) {   // (dropped off: back home)
    rt.live.delete(car);
    if (car.gave) { run.late = (run.late || 0) + 1; continue; }
    if (t <= bell) run.ontime = (run.ontime || 0) + 1; else run.late = (run.late || 0) + 1;
    if (home.e && car.lane.edge) city.queue.push({ from: { e: car.lane.edge, fx: car.x, fz: car.z, id: sc.id }, to: home, t: 0, colorRoll: car.color, kindRoll: .1 });
  }
}
// the school run's clock: the hour of the run goes by at a sixth of the speed (a morning's driving in a game hour of 20 seconds is over
// before it starts)
export const clockK = (run, t) => { const def = run && !run.over && chalDef(run.id); if (!def || !def.slow) return 1; const h = hourOf(t), d = Math.floor(t / DAY); return d === def.start[0] && h >= def.slow[0] && h < def.slow[1] ? 1 / 6 : 1; };
function finish(run, score) { run.over = true; run.score = score; return 'done'; }
// a run loaded from a save: the trucks under way are gone (cars aren't saved), so they're sent again
export const chalWhy = run => rtOf(run).why;
export function chalLoaded(run) { if (run.sent != null) run.sent = run.done; }

// the guide sign: what to do, how it's going, how long is left
export function chalHud(run, { life }) {
  const def = chalDef(run.id), t = life.T;
  if (def.kind === 'flow') {
    const a = at(def.start[0], def.win[0]), b = at(def.start[0], def.win[1]);
    return { goal: def.goal, val: run.n ? pct(run.f / run.n) : '', time: t < a ? 'Starts ' + clock(def.win[0]) : left(b - t) + ' left' };
  }
  if (def.kind === 'school') return { goal: def.goal, val: run.ontime || run.late ? pct((run.ontime || 0) / Math.max(1, (run.ontime || 0) + (run.late || 0))) : '', time: t < at(def.start[0], def.bell) ? 'Bell ' + clock(def.bell) + ' · ' + (run.ontime || 0) + '/' + def.drops + ' in' : '' };
  if (def.kind === 'thru') return { goal: def.goal, val: run.done - run.lost > 0 ? pct(run.round / Math.max(1, run.done)) : '', time: 'Trucks ' + run.done + '/' + def.trucks };
  if (def.kind === 'pop') return { goal: def.goal, val: String(life.people.size), time: 'Day ' + (Math.floor((t - run.t0) / DAY) + 1) + ' of ' + def.days };
  return { goal: '', val: '', time: '' };
}
// the result screen's lines
export function chalRows(run, def) {
  if (def.kind === 'thru') return [['Round town', run.round], ['Down Main St', run.main], ...(run.lost ? [['Gave up', run.lost]] : []), ...(run.stuck ? [['Stuck in traffic', run.stuck]] : [])];
  if (def.kind === 'pop') return [['People', run.pop]];
  if (def.kind === 'school') return [['On time', run.ontime || 0], ['Late', def.drops - (run.ontime || 0)]];
  return [];
}
