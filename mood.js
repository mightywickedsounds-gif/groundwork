// How the town's people feel about living here (round 47). No drawing here (runs in Node for the tests).
// Each resident gets a happiness score 0-100 from a few things the player shapes:
//   commute: how long their drive (or walk) to work took, the last few times (sim seconds / 5 = minutes on the card)
//   noise:   a wide or busy road close to home (lanes, turn lane, avenue, overpass), by distance from the house
//   crashes: crashes near home lately (fading over a day or two)
//   tickets: a police ticket of their own lately (fading over two days)
//   parks:   a park within a few minutes' walk (bigger with its level)
// The town's reputation = the average. A household (a house, or one flat in an apartment block) that stays miserable
// for a game day and a half moves out (the home stands empty, a moving truck drives off); empty homes fill again when the
// town's reputation is decent. Each person's worst (or best) thing is their one-line opinion on the card; the day's worst
// complaint goes in the day summary.
import { closestOnPoly, halfW } from './net.js';
import { DAY } from './city.js';

export const MOOD = {
  base: 72,          // a resident with nothing good or bad going on
  low: 30,           // below this a household is unhappy enough to think of moving
  ok: 40,            // at or above this the thought fades (twice as fast as it came)
  moveDays: 1.5,     // game days of unhappiness before a household moves out
  emptyDays: .5,     // an empty home stays on the market at least this long
  inRep: 45,         // empty homes fill again while the town's reputation is at least this
  noUp: 40,          // under this, no new families come to town at all (no new homes go up)
};
export const commuteMin = secs => Math.max(1, Math.round(secs / 5));   // sim seconds of a trip -> minutes on the card
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createMood(L, net, city) {
  const M = { per: new Map(), cr: new Map(), low: new Map(), rep: MOOD.base, day: null, off: false, stepT: 0, hourN: -1 };
  const newDay = () => ({ out: 0, in: 0, sum: 0, n: 0, gripe: null });
  M.day = newDay();
  const P = id => { let m = M.per.get(id); if (!m) M.per.set(id, m = { cm: null, tk: null }); return m; };

  // ---------- what's round each home (worked out again when the roads or the buildings change) ----------
  let homeKey = '', homes = new Map();
  const loudOf = e => ((e.nl || 1) - 1) + (e.tl ? .5 : 0) + (e.kind === 'avenue' ? .8 : 0) + (e.lv ? .6 : 0);   // a plain street: 0
  function parks() {
    const out = [];
    for (const b of city.buildings) if (b.biz && b.biz.t === 'park') out.push({ x: b.x, z: b.z, lvl: b.biz.lvl, name: b.biz.name });
    for (const l of city.lots) if (l.k === 'park') out.push({ x: l.x, z: l.z, lvl: 1, name: 'the park' });   // (the old grid towns' parks)
    return out;
  }
  function homeInfo(bid) {
    const key = net.ver + '/' + city.ver;
    if (key !== homeKey) { homeKey = key; homes = new Map(); M._loud = [...net.edges.values()].filter(e => loudOf(e) > 0 && e.pts); M._parks = parks(); }
    let H = homes.get(bid); if (H) return H;
    const b = L.bmap.get(bid); H = { noise: 0, nE: null, park: 0, pName: '' }; homes.set(bid, H); if (!b) return H;
    for (const e of M._loud) {
      if (Math.abs(e.cx - b.x) > e.len / 2 + 120 || Math.abs(e.cz - b.z) > e.len / 2 + 120) continue;
      const c = closestOnPoly(e.pts, e.cum, b.x, b.z), d = Math.max(0, c.d - halfW(e));
      const n = Math.min(1, loudOf(e) / 2.5) * Math.pow(clamp(1 - d / 70, 0, 1), 1.5);
      if (n > H.noise) { H.noise = n; H.nE = e; }
    }
    for (const k of M._parks) {
      const d = Math.hypot(k.x - b.x, k.z - b.z), R = 230 + 40 * (k.lvl - 1), v = clamp(1 - (d - 60) / (R - 60), 0, 1) * (1 + .1 * (k.lvl - 1));
      if (v > H.park) { H.park = v; H.pName = k.name; }
    }
    return H;
  }
  const crashAt = bid => { const c = M.cr.get(bid); if (!c) return null; const v = c.v * Math.pow(.5, (L.T - c.T) / DAY); if (v < .05) { M.cr.delete(bid); return null; } return { v, st: c.st }; };

  // ---------- the score and what it's made of ----------
  // -> [{ k, v (points + or -), txt }]
  function parts(p) {
    const out = [], H = homeInfo(p.home), m = M.per.get(p.id) || {};
    if (p.work && !p.kid) {
      if (p.blocked) out.push({ k: 'road', v: -30, txt: 'I can\'t get to work: there\'s no road' });
      else if (m.cm != null) {
        const min = Math.round(m.cm);
        out.push({ k: 'commute', v: min >= 23 ? -Math.round(clamp((min - 22) * .9, 0, 34)) : min <= 12 ? 4 : 0, txt: min <= 12 ? `Only ${min} minutes to work. Love it` : `My commute takes ${min} minutes` });
      }
    }
    if (H.noise > .05) { const nm = H.nE && L.streetName(H.nE); out.push({ k: 'noise', v: -Math.round(H.noise * 22), txt: nm ? `The traffic on ${nm} keeps me up at night` : 'The traffic noise keeps me up at night' }); }
    const cr = crashAt(p.home);
    if (cr && cr.v > .15) out.push({ k: 'crash', v: -Math.round(Math.min(20, cr.v * 9)), txt: cr.v > 1.6 ? `Crash after crash on ${cr.st || 'our street'}. Somebody fix it` : `There was a crash on ${cr.st || 'our street'}, right by my house` });
    if (m.tk) {
      const age = (L.T - m.tk[2]) / DAY;
      if (age < 2) out.push({ k: 'ticket', v: -Math.round(18 * (1 - age / 2) * (m.tk[0] >= 300 ? 1.2 : 1)), txt: `I got a ${m.tk[0]} ticket for ${m.tk[1]}` });
      else m.tk = null;
    }
    if (H.park > .05) out.push({ k: 'park', v: Math.round(Math.min(1.4, H.park) * 14), txt: p.kid ? `${H.pName === 'the park' ? 'The park' : H.pName} has the best swings` : `I love the walk to ${H.pName}` });
    return out;
  }
  M.parts = parts;
  M.score = p => { if (!p || p.guest) return null; let h = MOOD.base; for (const x of parts(p)) h += x.v; return clamp(Math.round(h), 0, 100); };
  // their one line: the worst thing if it's bad enough, else the best, else something mild
  M.say = function (p) {
    if (!p || p.guest) return '';
    const xs = parts(p); let worst = null, best = null;
    for (const x of xs) { if (x.v < 0 && (!worst || x.v < worst.v)) worst = x; if (x.v > 0 && (!best || x.v > best.v)) best = x; }
    if (worst && worst.v <= -6) return worst.txt;
    if (best && best.v >= 6) return best.txt;
    const c = xs.find(x => x.k === 'commute'); if (c) return c.txt;
    if (worst) return worst.txt;
    return p.kid ? 'School\'s fine, I guess' : p.ret ? 'Nice quiet town to retire in' : 'Nice quiet town';
  };
  M.word = function (p) {
    const h = M.score(p); if (h == null) return '';
    const hk = hhKey(p), t = M.low.get(hk) || 0;
    if (t > MOOD.moveDays * DAY * .5) return 'Thinking of moving out';
    return h >= 70 ? 'Happy' : h >= 50 ? 'Content' : h >= MOOD.low ? 'Unhappy' : 'Miserable';
  };

  // ---------- things that happen ----------
  // a work trip ended (sim seconds from leaving home); a trip that gave up counts as a very long one
  M.commute = function (p, secs, gave) {
    const min = gave ? Math.max(75, commuteMin(secs)) : commuteMin(secs), m = P(p.id);
    m.cm = m.cm == null ? min : m.cm + (min - m.cm) * .5;
  };
  // a crash: the homes round it remember it for a day or two
  M.crash = function (x, z) {
    const h = net.nearestEdge(x, z, 30), st = h ? L.streetName(h.e) : '';
    for (const b of city.buildings) {
      if (!b.res || Math.abs(b.x - x) > 140 || Math.abs(b.z - z) > 140) continue;
      const d = Math.hypot(b.x - x, b.z - z); if (d > 140) continue;
      const c = crashAt(b.id), v = (c ? c.v : 0) + (1 - d / 140) * 1.1;
      M.cr.set(b.id, { v, T: L.T, st });
    }
  };
  // a ticket of their own: what for, and how much
  M.ticket = function (pid, why, amt) { const p = pid > 0 && L.people.get(pid); if (!p) return; P(pid).tk = [amt, why, L.T]; };

  // ---------- households ----------
  const hhKey = p => { const b = L.bmap.get(p.home); return b && b.kind === 'house' ? 'b' + b.id : 'p' + p.id; };
  M.vacantHouseholds = () => { const k = new Set(); for (const id of L.vac.keys()) { const b = L.bmap.get(Math.floor(id / 256)); k.add(b && b.kind === 'house' ? 'b' + b.id : 'p' + id); } return k.size; };

  M.step = function (dt) {
    M.stepT += dt; if (M.stepT < 2) return;
    const T = L.T, gdt = M.T0 == null ? 0 : Math.max(0, T - M.T0); M.T0 = T; M.stepT = 0;
    // everyone's score; each household's unhappy clock
    const hh = new Map(); let sum = 0, n = 0, worst = null;
    for (const p of L.people.values()) {
      const h = M.score(p); p._h = h; sum += h; n++;
      if (!p.kid) { const k = hhKey(p); const g = hh.get(k) || { s: 0, n: 0, ps: [] }; g.s += h; g.n++; g.ps.push(p); hh.set(k, g); }
      if (!worst || h < worst.h) { const txt = M.say(p); if (parts(p).some(x => x.v < 0 && x.txt === txt)) worst = { h, p, txt }; }   // (the unhappiest with a real complaint)
    }
    M.rep = n ? M.rep + (sum / n - M.rep) * (M.repN ? .2 : 1) : MOOD.base; M.repN = 1;
    if (n) { M.day.sum += sum / n; M.day.n++; }
    if (worst && (!M.day.gripe || worst.h < M.day.gripe.h)) { const b = L.bmap.get(worst.p.home), e = b && b.e; M.day.gripe = { h: worst.h, txt: worst.txt, who: worst.p.fn + ' ' + worst.p.ln, st: e ? L.streetName(e) : '', pid: worst.p.id }; }
    for (const k of [...M.low.keys()]) if (!hh.has(k)) M.low.delete(k);
    if (M.off) return;
    const moving = [];
    for (const [k, g] of hh) {
      const h = g.s / g.n; let t = M.low.get(k) || 0;
      if (h < MOOD.low) t += gdt; else if (h >= MOOD.ok) t = Math.max(0, t - gdt * 2);
      if (t > 0) M.low.set(k, t); else M.low.delete(k);
      if (t >= MOOD.moveDays * DAY && g.ps.every(p => p.state === 'in' && p.at === p.home)) moving.push([k, g]);
    }
    for (const [k, g] of moving) {
      const p = g.ps[0], b = L.bmap.get(p.home); if (!b) continue;
      const why = M.say(p), all = k[0] === 'b' ? [...L.people.values()].filter(o => o.home === b.id) : [p];
      L.moveOut(b, all, why); M.low.delete(k); for (const o of all) M.per.delete(o.id); M.day.out++;
    }
    // empty homes fill again (a family or two each game hour) while the town's name is good
    const hr = Math.floor(T / DAY * 24);
    if (hr !== M.hourN) { M.hourN = hr; if (L.vac.size && M.rep >= MOOD.inRep) { const k = 1 + Math.floor(M.vacantHouseholds() / 8); for (let i = 0; i < k; i++) if (L.moveIn()) M.day.in++; } }
  };
  M.settle = function () {
    const d = M.day; M.day = newDay();
    return { rep: Math.round(d.n ? d.sum / d.n : M.rep), out: d.out, in: d.in, gripe: d.gripe };
  };
  M.prune = function () { for (const id of M.per.keys()) if (!L.people.has(id)) M.per.delete(id); for (const id of M.cr.keys()) if (!L.bmap.has(id)) M.cr.delete(id); };

  // ---------- saving ----------
  M.serialize = () => ({
    p: [...M.per].filter(([, m]) => m.cm != null || m.tk).map(([id, m]) => [id, m.cm == null ? null : +m.cm.toFixed(1), m.tk]),
    c: [...M.cr].map(([id, c]) => [id, +c.v.toFixed(3), Math.round(c.T), c.st]),
    l: [...M.low].map(([k, t]) => [k, Math.round(t)]), r: Math.round(M.rep), d: M.day,
  });
  M.load = function (d) {
    M.per = new Map(); M.cr = new Map(); M.low = new Map(); M.rep = MOOD.base; M.repN = 0; M.day = newDay(); M.T0 = null; M.hourN = -1; homeKey = '';
    if (!d) return;
    for (const [id, cm, tk] of d.p || []) M.per.set(id, { cm, tk: tk || null });
    for (const [id, v, T, st] of d.c || []) M.cr.set(id, { v, T, st });
    for (const [k, t] of d.l || []) M.low.set(k, t);
    if (d.r != null) { M.rep = d.r; M.repN = 1; }
    if (d.d) M.day = Object.assign(newDay(), d.d);
  };
  return M;
}
