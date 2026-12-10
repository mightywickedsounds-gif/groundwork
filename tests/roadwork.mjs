// Road work in the traffic (round 56): node tests/roadwork.mjs
// 1) a road still being built (bld): nobody drives on it, no trip starts or ends on it; it opens when the work is done
// 2) a widened road's new lane coned off: nobody drives in the coned stretch, a car that turned into it moves over before
//    the cones, left turners move in after them, traffic keeps flowing; open again: the lane is used all the way
// 3) a real town: every widened avenue's new lanes coned off at rush hour, nobody in the cones, nobody vanishes
import { Net, rng, along } from '../net.js';
import { createCity, DAY } from '../city.js';
import { createLife } from '../life.js';
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const orig = Math.random;
const edgeAt = (net, x, z) => net.nearestEdge(x, z, 5).e;

// ---- 1) a road being built ----
{
  Math.random = rng(5);
  const net = new Net();
  net.addRoad([-300, 0], [300, 0]); net.addRoad([-300, 200], [300, 200]);
  net.addRoad([-300, 0], [-300, 200]); net.addRoad([300, 0], [300, 200]);
  const eid0 = net.eid, made = net.addRoad([0, 0], [0, 200]), ids = made.map(e => e.id);
  check('the short cut is built as one road between the two', made.length === 1 && net.edges.get(ids[0]).id >= eid0, made.length);
  net.works(ids, 7);
  const W = edgeAt(net, -150, 0), E = edgeAt(net, 150, 200), mid = net.edges.get(ids[0]);
  check('a trip from a road being built waits', net.spawn({ e: mid, x: 0, z: 100 }, { e: E, x: 150, z: 200 }) === 'busy');
  check('...and so does a trip to it', net.spawn({ e: W, x: -150, z: 0 }, { e: mid, x: 0, z: 100 }) === 'busy');
  let on = 0, spawned = 0;
  for (let t = 0; t < 3000; t++) {
    if (t < 1200 && t % 40 === 0 && typeof net.spawn({ e: W, x: -150, z: 0 }, { e: E, x: 150, z: 200 }) === 'object') spawned++;
    net.step(.1);
    for (const c of net.cars) { const e = c.lane.conn ? c.lane.out.edge : c.lane.edge; if (e.bld) on++; }
  }
  check('nobody drives on the road being built (they go round)', on === 0 && spawned > 20 && net.stats.arrived === spawned, JSON.stringify({ on, spawned, arrived: net.stats.arrived }));
  // a road built across it: the pieces are still being built
  net.addRoad([-100, 100], [100, 100]);
  const parts = [...net.edges.values()].filter(e => e.bld);
  check('a road across it splits it: both pieces still being built', parts.length === 2, parts.length);
  net.works(parts.map(e => e.id), 0);
  let used = 0;
  for (let t = 0; t < 1500; t++) {
    if (t % 40 === 0) net.spawn({ e: W, x: -150, z: 0 }, { e: E, x: 150, z: 200 });
    net.step(.1);
    for (const c of net.cars) { const e = c.lane.conn ? c.lane.out.edge : c.lane.edge; if (e.id === parts[0].id || e.id === parts[1].id) c.usedNew = 1; }
  }
  used = [...net.cars].filter(c => c.usedNew).length;
  check('open: trips start on it again', typeof net.spawn({ e: parts[0], x: 0, z: 50 }, { e: E, x: 150, z: 200 }) === 'object');
  check('open: through traffic uses the short cut', used > 0, used);
  Math.random = orig;
}

// ---- 2) a lane coned off ----
function laneRun(close, seed = 3) {
  Math.random = rng(seed);
  const net = new Net();
  net.addRoad([-400, 0], [300, 0]); net.addRoad([0, -200], [0, 200]);
  for (const e of net.edges.values()) if (Math.abs(net.nodes.get(e.a).z) < 1 && Math.abs(net.nodes.get(e.b).z) < 1) e.nl = 2;
  net.ver++; net.rebuild();
  const W = edgeAt(net, -200, 0), N = edgeAt(net, 0, -100), S = edgeAt(net, 0, 100), E = edgeAt(net, 150, 0);
  const keys = [W.id + 'f1', W.id + 'b1'];
  if (close) for (const k of keys) net.closeLane(k);
  const L = keys.map(k => net.lanes.get(k)), span = l => l.cl || [15, l.len - 25];
  let inCones = 0, before = 0, after = 0, waited = 0, spawned = 0, moved = 0;
  for (let t = 0; t < 3000; t++) {
    if (t % 45 === 0) for (const [a, b] of [[[-350, 0], N], [[-350, 0], E], [[-350, 0], S]]) { const c = net.spawn({ e: W, x: a[0], z: a[1] }, { e: b, x: b === E ? 200 : 0, z: b === N ? -150 : b === S ? 150 : 0 }); if (typeof c === 'object') spawned++; }
    if (t % 53 === 0) for (const b of [N, S]) { const c = net.spawn({ e: b, x: 0, z: b === N ? -150 : 150 }, { e: W, x: -300, z: 0 }); if (typeof c === 'object') spawned++; }   // (left and right turns onto the road: some into the new lane)
    net.step(.1);
    for (const l of net.lanes.values()) if (keys.includes(l.key)) for (const c of l.cars) {
      const cl = span(l);
      if (c.s > cl[0] + .6 && c.s - c.len < cl[1] - .5) { if (close) inCones++; else after++; }
      else if (c.s <= cl[0] + .6) { before++; if (close && c.v < .3 && cl[0] - c.s < 3) waited++; if (c.prev && c.prev.conn) c.tin = l.key; }
    }
    for (const c of net.cars) if (c.tin && c.lane.key !== c.tin && !c.lane.conn && c.lane.edge.id === W.id) { moved++; c.tin = null; }
  }
  for (let t = 0; t < 4000 && net.cars.length; t++) net.step(.1);
  Math.random = orig;
  return { inCones, before, after, waited, moved, spawned, arrived: net.stats.arrived, gaveUp: net.stats.gaveUp, left: net.cars.length, cl: L.map(l => l.cl) };
}
{
  const shut = laneRun(true), open = laneRun(false);
  check('the coned stretch is set on both new lanes', shut.cl.every(c => c && c[0] === 15 && c[1] > 100), JSON.stringify(shut.cl));
  check('nobody drives in the coned stretch', shut.inCones === 0, JSON.stringify(shut));
  check('drivers turning in to the new lane move over before the cones', shut.moved > 0, JSON.stringify(shut));
  check('every trip still finishes as with the lane open (nobody stuck or lost)', shut.arrived + shut.gaveUp === shut.spawned && shut.left === 0 && shut.gaveUp <= open.gaveUp, JSON.stringify({ shut: [shut.spawned, shut.arrived, shut.gaveUp], open: [open.spawned, open.arrived, open.gaveUp] }));
  check('with the lane open the same traffic uses that stretch', open.after > 0 && open.arrived + open.gaveUp === open.spawned, JSON.stringify(open));
}

// ---- 3) a real town at rush hour ----
function townRun(close) {
  Math.random = rng(21);
  const net = new Net(), city = createCity(net, 11), life = createLife(net, city, 11);
  net.onDone = c => life.carDone(c);
  let T = DAY * 6.6 / 24; life.T = T; life.startTown(); city.sync(); life.sync();
  net.rebuild();
  // widen a few long streets the way the Lanes tool does, coning off each new lane
  const keys = [];
  const cand = [...net.edges.values()].filter(e => !e.ring && !e.lv && (e.nl || 1) === 1 && e.len > 90).sort((a, b) => b.len - a.len || a.id - b.id).slice(0, 6);
  for (const e of cand) {
    if (!net.edges.has(e.id)) continue;
    const before = new Map(net.roadChain(e).map(f => [f.id, f.nl || 1]));
    e.nl = 1; e.tl = 1; net.cycleLanes(e.id);   // (1 + turn lane -> 2 lanes)
    for (const f of net.roadChain(e)) if ((f.nl || 1) > (before.get(f.id) || 1)) for (const d of f.oneway ? [f.oneway > 0 ? 'f' : 'b'] : ['f', 'b']) for (let i = before.get(f.id) || 1; i < f.nl; i++) keys.push(f.id + d + i);
  }
  net.rebuild();
  if (close) for (const k of keys) net.closeLane(k);
  const closed = keys.map(k => net.lanes.get(k)).filter(l => l && (!close || l.cl));
  let inCones = 0;
  for (let t = 0; t < 6000; t++) {
    T += .1; life.T = T; city.release(.1, 400); net.step(.1); life.step(.1); life.events.length = 0;
    for (const l of closed) for (const c of l.cars) { const cl = l.cl || [15, l.len - 25]; if (c.s > cl[0] + .6 && c.s - c.len < cl[1] - .5) inCones++; }
  }
  if (close) net.openLanes(keys);
  Math.random = orig;
  return { keys: keys.length, closed: closed.length, inCones, arrived: net.stats.arrived, gaveUp: net.stats.gaveUp, spawned: net.stats.spawned, open: [...net.lanes.values()].every(l => !l.cl) && net.closed.size === 0 };
}
{
  const shut = townRun(true), open = townRun(false);
  check('the widened streets\' new lanes are coned off', shut.closed >= 4, shut.closed + ' of ' + shut.keys);
  check('town at rush hour: nobody drives in the cones', shut.inCones === 0, JSON.stringify(shut));
  check('town at rush hour: traffic flows about as well as with the lanes open', shut.arrived >= open.arrived * .85 && shut.gaveUp <= open.gaveUp + 3, JSON.stringify({ shut, open }));
  check('open again: no lane is coned off', shut.open);
}
void along;
console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
