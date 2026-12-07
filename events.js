// The town's events: timed tests of the road network. A Friday night football game at the school, a big store's grand
// opening, a road closed for utility work (crew, cones and a detour), a traffic light broken and flashing red, a cattle
// truck's load loose on the highway, a parade down Main Street. Each is called on the police scanner a game hour ahead,
// brings a crowd in or closes something for a few hours, and pays a bonus if the gridlock sign stays under its line the
// whole time. No drawing here (runs in Node for the tests): game.js draws the crew, the cattle and the parade.
import { DAY } from './city.js';
import { along } from './net.js';
import { BIZ } from './life.js';

const HR = DAY / 24;
const hash = (a, b, c = 0) => { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
// name: the HUD line; code: the scanner tag; jam: the gridlock line to stay under; pay: the bonus for a town of 0 people
export const EVENTS = {
  game: { name: 'Football', code: 'GAME', jam: .45, pay: 200 },
  opening: { name: 'Grand opening', code: 'OPENING', jam: .4, pay: 180 },
  work: { name: 'Road work', code: 'WORK', jam: .4, pay: 150 },
  signal: { name: 'Light out', code: 'SIGNAL', jam: .4, pay: 150 },
  cattle: { name: 'Cattle loose', code: 'CATTLE', jam: .45, pay: 160 },
  parade: { name: 'Parade', code: 'PARADE', jam: .5, pay: 250 },
};
const STORES = ['market', 'grocery', 'hardware'];   // the big stores that hold a grand opening when they open (or grow)
export const CRAWL_V = 2.4;   // m/s past the cattle

export function createEvents(net, city, life, law, seed = 1) {
  const E = { list: [], planned: -1, n: 1, openQ: [], seen: null, events: [], scanT: 0 };
  const T = () => life.T, dayStart = d => d * DAY;
  const say = (ev, txt) => { if (law && law.say && ev.x != null) law.say(EVENTS[ev.k].code, txt, ev.x, ev.z, ev.bid ? { bid: ev.bid } : {}); };
  const pay = k => Math.round(EVENTS[k].pay * (1 + life.people.size / 150) / 10) * 10;
  const pct = v => Math.round(v * 100) + '%';
  E.hhmm = h => { const H = Math.floor(h), m = Math.round((h - H) * 60); return (H % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (H < 12 ? ' am' : ' pm'); };   // (game.js swaps in its own clock)

  // ---------- which events come on which day ----------
  // only once the player knows the basics (past the first goals, the first unlock), from the second day on
  E.ready = () => life.goalI >= 4 && life.rung >= 1;
  function add(d, k, at, end, watch, extra = {}) {
    if (dayStart(d) + (at - 1) * HR < T()) return null;   // (too late to call it an hour ahead)
    const ev = { id: E.n++, k, day: d, at: dayStart(d) + at * HR, end: dayStart(d) + end * HR, watch: dayStart(d) + watch * HR, state: 'plan', jam: EVENTS[k].jam, ...extra };
    E.list.push(ev); return ev;
  }
  E.plan = function (d) {
    E.planned = d;
    if (!E.ready() || d < 1) return;
    const dow = ((d % 7) + 7) % 7;   // (day 0 is a Monday)
    let busy = false;   // (one daytime event a day)
    if (dow === 4) add(d, 'game', 16, 21.5, 22.5, { kick: 19 });   // Friday night: the fans set off from 4 pm, kickoff at 7, the final whistle at 9:30
    if (dow === 5 && life.people.size >= 80 && hash(d, 2, seed) < .8) busy = !!add(d, 'parade', 10, 12.5, 13.2);   // Saturday morning
    if (!busy && E.openQ.length) busy = !!add(d, 'opening', 9, 12.5, 13, { bid: E.openQ[0] });
    if (!busy && hash(d, 3, seed) < .65) {
      const kinds = ['work', 'signal', 'cattle'], k = kinds[Math.floor(hash(d, 4, seed) * kinds.length)], r = hash(d, 5, seed);
      const at = k === 'work' ? 9 + Math.floor(r * 3) * 2 : k === 'signal' ? 7 + Math.floor(r * 6) : 8 + Math.floor(r * 6), hrs = k === 'work' ? 4.5 : k === 'signal' ? 4 : 3;   // (road work in the day, a light out from the morning rush, cattle any time in the day)
      const at2 = dow === 4 ? Math.min(at, Math.floor(14.5 - hrs)) : at;   // (Friday: over before the football crowd sets off)
      add(d, k, at2, at2 + hrs, at2 + hrs);
    }
  };
  // new big stores (or ones that grow a level): a grand opening the next morning
  function scanStores() {
    const now = {}; for (const b of city.buildings) if (b.biz && STORES.includes(b.biz.t) && b.e) now[b.id] = b.biz.lvl;
    if (E.seen) for (const id in now) if ((E.seen[id] == null || now[id] > E.seen[id]) && !E.openQ.includes(+id) && E.openQ.length < 3) E.openQ.push(+id);
    E.seen = now;
  }

  // ---------- what each one is about: picked when it's called, from the roads as they are then ----------
  // can a set of roads close without cutting anywhere off? (every closed road's ends still reach each other, each way it runs)
  E.cutOK = function (ids) {
    const shut = new Set(ids), out = new Map();
    const arc = (a, b) => { let L = out.get(a); if (!L) out.set(a, L = []); L.push(b); };
    for (const e of net.edges.values()) { if (shut.has(e.id)) continue; if (!e.oneway || e.oneway > 0) arc(e.a, e.b); if (!e.oneway || e.oneway < 0) arc(e.b, e.a); }
    const reach = (a, b) => { const seen = new Set([a]), q = [a]; while (q.length) { const n = q.pop(); if (n === b) return true; for (const m of out.get(n) || []) if (!seen.has(m)) { seen.add(m); q.push(m); } } return false; };
    for (const id of ids) { const e = net.edges.get(id); if (!e) continue; if ((!e.oneway || e.oneway > 0) && !reach(e.a, e.b)) return false; if ((!e.oneway || e.oneway < 0) && !reach(e.b, e.a)) return false; }
    return true;
  };
  const carsOn = e => { let n = 0; for (const l of e.lanes || []) n += l.cars.length; return n; };
  const inTown = e => city.inCity(e.cx, e.cz) && city.inCity(e.pts[0][0], e.pts[0][1]) && city.inCity(e.pts[e.pts.length - 1][0], e.pts[e.pts.length - 1][1]);
  function pickWork(ev) {   // a busy street or avenue in town that has a way round it
    const C = [];
    for (const e of net.edges.values()) {
      if (e.ring || e.lv || e.shut || e.len < 45 || e.len > 280 || !inTown(e)) continue;
      const A = net.nodes.get(e.a), B = net.nodes.get(e.b); if (!A || !B || A.edges.size < 2 || B.edges.size < 2) continue;
      C.push([carsOn(e) + (e.kind === 'avenue' ? 3 : 0) + hash(e.id, ev.day, seed) * 6, e]);
    }
    C.sort((a, b) => b[0] - a[0]);
    for (const [, e] of C.slice(0, 15)) if (E.cutOK([e.id])) { const q = along(e.pts, e.cum, e.len / 2); return { eids: [e.id], x: q[0], z: q[1], where: life.streetName(e) }; }
    return null;
  }
  function pickSignal(ev) {   // the busiest junction with lights
    let best = null, bs = -1;
    for (const n of net.nodes.values()) {
      if (!n.sig || n.ring || n.flash || n.edges.size < 3 || !n.ins) continue;
      let q = 0; for (const L of n.ins) q += L.cars.length; q += hash(n.id, ev.day, seed) * 4;
      if (q > bs) { bs = q; best = n; }
    }
    return best && { nid: best.id, x: best.x, z: best.z, where: law && law.corner ? law.corner(best.x, best.z) : life.streetName(net.edges.get([...best.edges][0])) };
  }
  function pickCattle(ev) {   // the highway (or the ranch road) just out of town: the roads in from the edge of the map
    const out = new Set(), X = life.exits(), Q = X.map(x => [x.e.a, 0]).concat(X.map(x => [x.e.b, 0])), seenN = new Set();
    while (Q.length) {
      const [nid, k] = Q.shift(); if (seenN.has(nid) || k > 10) continue; seenN.add(nid);
      const n = net.nodes.get(nid); if (!n) continue;
      for (const id of n.edges) { const e = net.edges.get(id); if (!e || city.inCity(e.cx, e.cz)) continue; out.add(e); Q.push([e.a === nid ? e.b : e.a, k + 1]); }
    }
    let best = null, bs = 1e18;
    for (const e of out) {
      if (e.ring || e.lv || e.oneway || e.len < 90) continue;
      const d = Math.hypot(e.cx, e.cz) * (.8 + hash(e.id, ev.day, seed) * .5); if (d < bs) { bs = d; best = e; }
    }
    if (!best) return null;
    const s = best.len * (.35 + hash(best.id, ev.day, seed + 1) * .3), q = along(best.pts, best.cum, s);
    return { eid: best.id, s, x: q[0], z: q[1], where: life.streetName(best) };
  }
  // a street through the middle of town that can close end to end: Main Street (its longest stretch that leaves a way
  // round everywhere), else the street nearest it that can
  function pickParade() {
    const byName = new Map();
    for (const e of net.edges.values()) { if (e.ring || e.lv || e.oneway || !inTown(e)) continue; const nm = life.streetName(e); if (!byName.has(nm)) byName.set(nm, []); byName.get(nm).push(e); }
    const M = byName.get('Main St'), mx = M ? M[0].cx : 0, mz = M ? M[0].cz : 0;
    const near = nm => nm === 'Main St' ? -1 : Math.min(...byName.get(nm).map(e => Math.hypot(e.cx - mx, e.cz - mz)));
    const order = es => {   // the pieces end to end, from the end furthest west (or north)
      const deg = new Map(); for (const e of es) for (const n of [e.a, e.b]) deg.set(n, (deg.get(n) || 0) + 1);
      const ends = [...deg].filter(([, k]) => k === 1).map(([n]) => net.nodes.get(n)).filter(Boolean).sort((a, b) => a.x + a.z - b.x - b.z);
      let at = ends[0] ? ends[0].id : es[0].a; const out = [];
      while (out.length < 14) { const e = es.find(f => !out.some(o => o.e === f) && (f.a === at || f.b === at)); if (!e) break; out.push({ e, fw: e.a === at }); at = e.a === at ? e.b : e.a; }
      return out;
    };
    for (const nm of [...byName.keys()].sort((a, b) => near(a) - near(b)).slice(0, 8)) {
      const ch = order(byName.get(nm)); let best = null;
      for (let i = 0; i < ch.length; i++) for (let j = ch.length; j > i; j--) {
        const sub = ch.slice(i, j), L = sub.reduce((a, c) => a + c.e.len, 0);
        if (L < 140 || L > 800 || (best && L <= best.L)) continue;
        if (E.cutOK(sub.map(c => c.e.id))) best = { sub, L };
      }
      if (!best) continue;
      const pts = [];
      for (const { e, fw } of best.sub) for (const p of fw ? e.pts : [...e.pts].reverse()) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > .5) pts.push([+p[0].toFixed(1), +p[1].toFixed(1)]);
      const mid = pts[Math.floor(pts.length / 2)];
      return { eids: best.sub.map(c => c.e.id), route: pts, x: mid[0], z: mid[1], where: nm };
    }
    return null;
  }
  const len = P => { let s = 0; for (let i = 1; i < P.length; i++) s += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); return s; };
  function setup(ev) {
    const pop = life.people.size;
    if (ev.k === 'game') {
      const S = city.buildings.filter(b => b.biz && b.biz.t === 'school' && b.e); if (!S.length) return false;
      const b = S[Math.floor(hash(ev.day, 6, seed) * S.length)];
      Object.assign(ev, { bid: b.id, x: b.x, z: b.z, where: b.biz.name });
      ev.crowd = { id: ev.id, x: b.x, z: b.z, r: 170, bid: b.id, n: Math.round(Math.min(170, 40 + pop * .16)), out: .25, a: 16, b: 18.2, leave: ev.end, sent: 0 };
      return true;
    }
    if (ev.k === 'opening') {
      E.openQ = E.openQ.filter(id => id !== ev.bid);
      const b = life.bmap.get(ev.bid); if (!b || !b.biz || !b.e) return false;
      Object.assign(ev, { x: b.x, z: b.z, where: b.biz.name });
      ev.crowd = { id: ev.id, x: b.x, z: b.z, r: 150, bid: b.id, n: Math.round(Math.min(150, 30 + pop * .13)), out: .3, a: 8, b: 11.5, stay: .8, spend: (BIZ[b.biz.t].spend || 10) * 1.5, sent: 0 };
      return true;
    }
    const p = ev.k === 'work' ? pickWork(ev) : ev.k === 'signal' ? pickSignal(ev) : ev.k === 'cattle' ? pickCattle(ev) : ev.k === 'parade' && pop >= 80 ? pickParade() : null;
    if (!p) return false;
    Object.assign(ev, p);
    if (ev.k === 'parade') ev.crowd = { id: ev.id, x: ev.x, z: ev.z, r: 260, bid: 0, n: Math.round(Math.min(150, 30 + pop * .12)), out: .15, a: 9, b: 10.2, leave: ev.end, sent: 0, avoid: ev.eids };
    return true;
  }
  const H = t => ((t - Math.floor(t / DAY) * DAY) / HR);   // hour of the day of a game time
  function callTxt(ev) {
    const at = E.hhmm(H(ev.at)), b = EVENTS[ev.k], line = ` Under ${pct(ev.jam)} gridlock: +${ev.pay}`;
    if (ev.k === 'game') return `Friday night football at ${ev.where}, kickoff ${E.hhmm(ev.kick)}.` + line;
    if (ev.k === 'opening') return `Grand opening at ${ev.where}, ${at}.` + line;
    if (ev.k === 'work') return `Utility work closes ${ev.where} at ${at}. Detour.` + line;
    if (ev.k === 'signal') return `Lights at ${ev.where} out at ${at}, flashing red.` + line;
    if (ev.k === 'cattle') return `Cattle truck spill on ${ev.where} at ${at}. Slow.` + line;
    if (ev.k === 'parade') return `Parade down ${ev.where} at ${at}. Closed to traffic.` + line;
    return b.name;
  }

  // ---------- what it does to the roads (put back on if the roads were rebuilt, an edit undone, a save loaded) ----------
  function apply(ev, on) {
    if (ev.k === 'work' || ev.k === 'parade') {
      const ids = (ev.eids || []).filter(id => net.edges.has(id));
      if (on) { if (ids.some(id => !net.edges.get(id).shut)) net.shutRoads(ids, true); }
      else net.shutRoads(ids, false);
    }
    if (ev.k === 'signal') { const n = net.nodes.get(ev.nid); if (n) n.flash = !!on && !!n.sig; }
    if (ev.k === 'cattle') { const e = net.edges.get(ev.eid); if (e) { if (on) { if (!e.crawl) e.crawl = { s: ev.s, r: 40, v: CRAWL_V }; } else delete e.crawl; } }
  }
  E.active = () => E.list.filter(ev => ev.state === 'on' || ev.state === 'soon' || ev.state === 'after');
  // the event to show on the HUD: the one going on now, else the one coming next
  E.current = () => E.list.find(ev => ev.state === 'on' || ev.state === 'after') || E.list.find(ev => ev.state === 'soon') || null;

  // ---------- each step ----------
  E.step = function (dt, meter) {
    const t = T(), d = Math.floor(t / DAY);
    E.scanT -= dt; if (E.scanT <= 0) { E.scanT = 2; scanStores(); }
    if (E.planned < d) E.plan(d);
    for (const ev of E.list) {
      if (ev.state === 'plan' && t >= ev.at - HR) {
        if (!setup(ev)) { ev.state = 'drop'; continue; }
        ev.pay = pay(ev.k); ev.state = 'soon'; say(ev, callTxt(ev)); E.events.push({ k: 'soon', ev });
      }
      if (ev.state === 'soon' && t >= ev.at) { ev.state = 'on'; ev.peak = meter; apply(ev, true); E.events.push({ k: 'start', ev }); }
      if (ev.crowd && (ev.state === 'soon' || ev.state === 'on')) life.crowdStep(ev.crowd);
      if (ev.state === 'on') {
        ev.peak = Math.max(ev.peak || 0, meter); apply(ev, true);
        if (t >= ev.end) { apply(ev, false); ev.state = 'after'; }
      }
      if (ev.state === 'after') {
        ev.peak = Math.max(ev.peak || 0, meter);
        if (t >= ev.watch) {
          ev.state = 'done'; ev.won = ev.peak < ev.jam; const nm = EVENTS[ev.k].name;
          if (ev.won) { life.coins += ev.pay; life.day.bonus = (life.day.bonus || 0) + ev.pay; say(ev, `${nm} over: gridlock stayed under ${pct(ev.jam)}. Bonus +${ev.pay}`); }
          else say(ev, `${nm} over: gridlock hit ${pct(ev.peak)}. No bonus`);
          E.events.push({ k: ev.won ? 'bonus' : 'miss', ev });
        }
      }
    }
    if (E.list.length > 12) E.list = E.list.filter(ev => (ev.state !== 'done' && ev.state !== 'drop') || ev.day >= d - 1);
  };

  // ---------- saves ----------
  E.serialize = () => ({ planned: E.planned, n: E.n, openQ: E.openQ, seen: E.seen,
    list: E.list.filter(ev => ev.state !== 'drop').map(ev => ({ ...ev, crowd: ev.crowd ? { ...ev.crowd, spots: undefined, spotV: undefined } : undefined })) });
  E.load = function (d) {
    if (!d) return;
    E.planned = d.planned ?? -1; E.n = d.n || 1; E.openQ = d.openQ || []; E.seen = d.seen || null; E.list = d.list || [];
    for (const ev of E.list) if (ev.state === 'on') apply(ev, true);
  };
  E.apply = apply; E.add = add; E.setup = setup;   // (test hooks)
  return E;
}
