// Every sound in the game, made in code (no recordings). The game hands it a snapshot of the world each frame (where the
// camera is, the nearest cars, the hour, the weather) and calls the one-off sounds (horns, sirens, doors) as they happen.
// Three channels, each with its own volume: traffic (engines, tyres, horns), ambience (wind, insects, birds, the crowd
// downtown) and effects (the game's own chimes, sirens, doors, barks). Volumes are kept in localStorage 'flowtown.vol'.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const VOL_KEYS = ['master', 'traffic', 'ambience', 'effects'];

export function createSound(view) {   // view() -> { x, z, dist, yaw, pitch } (the camera)
  let ctx = null, on = localStorage.getItem('flowtown.sound') !== '0';
  const vol = Object.assign({ master: .8, traffic: .8, ambience: .7, effects: .8 }, (() => { try { return JSON.parse(localStorage.getItem('flowtown.vol')) || {}; } catch (e) { return {}; } })());
  const B = {};            // the channels
  let rumble = null, tyre = null, hornT = 0, noiseBuf = null, brownBuf = null;
  const now = () => ctx.currentTime;

  // where a sound is, from the listener: gain (fainter further off, and further up) and pan (left/right on screen)
  function place(x, z, ref = 120) {
    const c = view(), h = c.dist * Math.sin(c.pitch || .8), dx = x - c.x, dz = z - c.z, d = Math.hypot(Math.hypot(dx, dz), h);
    const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw), pan = clamp((dx * rx + dz * rz) / (Math.hypot(dx, dz) + 25), -.9, .9);
    return { g: ref / (ref + d), pan, d };
  }
  function out(node, bus, pan = 0) {   // node -> (panner) -> channel
    if (ctx.createStereoPanner && pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p).connect(B[bus]); return p; }
    node.connect(B[bus]); return node;
  }
  function loopNoise(buf, type, f, q, bus) { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = ctx.createGain(); g.gain.value = 0; s.connect(fl).connect(g); out(g, bus); s.start(); return { g, f: fl }; }
  // a short envelope on a gain node
  const env = (g, t, peak, a, len) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + len); };

  function start() {
    if (ctx || !on) return;
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    B.master = ctx.createGain(); B.master.connect(ctx.destination);
    for (const k of ['traffic', 'ambience', 'effects']) { B[k] = ctx.createGain(); B[k].connect(B.master); }
    applyVol();
    const len = ctx.sampleRate * 4; noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate); brownBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    { const w = noiseBuf.getChannelData(0), b = brownBuf.getChannelData(0); let last = 0; for (let i = 0; i < len; i++) { w[i] = Math.random() * 2 - 1; last = (last + .02 * w[i]) / 1.02; b[i] = last * 3.2; } }
    rumble = loopNoise(brownBuf, 'lowpass', 520, .7, 'traffic');   // the town's traffic as a whole
    tyre = loopNoise(noiseBuf, 'bandpass', 900, .6, 'traffic');    // tyres on the road (a hiss when it's wet)
    amb.start();
  }
  // 100. the mix follows the camera: low over the streets you mostly hear the traffic; high up it falls away and the wind,
  // the land and the birds take over (the channel volumes from Settings sit on top of this)
  let mixT = 0, mixA = 1;
  function applyVol() { if (!ctx) return; B.master.gain.value = on ? vol.master : 0; B.traffic.gain.value = vol.traffic * mixT; B.ambience.gain.value = vol.ambience * mixA; B.effects.gain.value = vol.effects; }
  function mix() { const c = view(), h = clamp((c.dist - 60) / 900, 0, 1); mixT = 1 - .75 * h; mixA = .75 + .5 * h; const t = now(); B.traffic.gain.setTargetAtTime(vol.traffic * mixT, t, .3); B.ambience.gain.setTargetAtTime(vol.ambience * mixA, t, .3); }

  // ---- 93. engines: the cars nearest the listener each get a voice: an engine note that climbs through the gears with
  // the speed and gets louder pulling away (lower and rougher for trucks and buses) ----
  const VOICES = 6, voices = [];
  function voice() {
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    o1.type = 'sawtooth'; o2.type = 'square'; lp.type = 'lowpass'; lp.Q.value = 2; g.gain.value = 0;
    o1.connect(lp); o2.connect(lp); lp.connect(g); if (p) g.connect(p).connect(B.traffic); else g.connect(B.traffic); o1.start(); o2.start();
    return { o1, o2, lp, g, p, id: 0 };
  }
  const BASE = { car: 34, hatch: 38, suv: 30, van: 29, truck: 22, bus: 24, semi: 19, police: 32, ems: 27, fire: 21, bike: 0 };
  function engines(cars) {
    while (voices.length < VOICES) voices.push(voice());
    const t = now(), used = new Set();
    for (const c of cars) {
      if (!BASE[c.type] && BASE[c.type] !== undefined) continue;
      let v = voices.find(q => q.id === c.id) || voices.find(q => !used.has(q) && !cars.slice(0, VOICES).some(o => o.id === q.id));
      if (!v || used.has(v)) continue; used.add(v); v.id = c.id;
      const P = place(c.x, c.z, 45), base = BASE[c.type] || 32, gear = Math.min(4, Math.floor(c.v / 6.5)), r = (c.v - gear * 6.5) / 6.5;
      const f = base * (1.15 + (gear < 4 ? r : Math.min(1.5, c.v / 26)) * 1.05 + gear * .12) * (1 + clamp(c.acc, 0, 3) * .04);
      const load = clamp(.35 + c.acc * .25 + c.v * .01, .15, 1);
      v.o1.frequency.setTargetAtTime(f, t, .08); v.o2.frequency.setTargetAtTime(f * .5, t, .08); v.lp.frequency.setTargetAtTime(180 + f * 4 * load, t, .1);
      v.g.gain.setTargetAtTime(.028 * load * P.g * (c.type === 'bike' ? 0 : 1), t, .1); if (v.p) v.p.pan.setTargetAtTime(P.pan, t, .1);
    }
    for (const v of voices) if (!used.has(v)) { v.g.gain.setTargetAtTime(0, t, .15); v.id = 0; }
  }

  // ---- 94. the countryside and the neighbourhoods: wind, cicadas on summer days, crickets and tree frogs at night, birds
  // in the morning, frogs by the water ----
  const amb = {
    wind: null, cic: null, cicLfo: null,
    start() {
      this.wind = loopNoise(noiseBuf, 'bandpass', 520, .5, 'ambience');
      this.cic = loopNoise(noiseBuf, 'bandpass', 4700, 9, 'ambience');
      { // the cicadas' pulse: a tremolo stage after the level (0..1, never more)
        const trem = ctx.createGain(); trem.gain.value = .5; this.cic.g.disconnect(); this.cic.g.connect(trem); out(trem, 'ambience');
        const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 27; lg.gain.value = .5; lfo.connect(lg).connect(trem.gain); lfo.start(); this.cicLfo = lfo; }
      this.crowd = loopNoise(brownBuf, 'bandpass', 650, .7, 'ambience');
      this.rainBed = loopNoise(noiseBuf, 'highpass', 1400, .4, 'ambience'); this.rainLow = loopNoise(brownBuf, 'lowpass', 400, .5, 'ambience');
    },
    chirpT: 0, birdT: 0, frogT: 0, voiceT: 0, musicT: 0, gust: 0, gustT: 0,
    tick(dt, W) {
      const t = now(), c = view(), near = clamp(1 - (c.dist - 40) / 600, 0, 1), high = clamp((c.dist - 300) / 900, 0, 1);
      const day = W.hour > 6.5 && W.hour < 19.5, summer = W.doy > 140 && W.doy < 265, warm = W.doy > 95 && W.doy < 300;
      // wind: louder in a gale and the higher the camera, gusting
      this.gustT -= dt; if (this.gustT < 0) { this.gustT = 1 + Math.random() * 4; this.gust = Math.random(); }
      this.wind.g.gain.setTargetAtTime((.012 + W.wind * .07) * (.4 + .6 * this.gust) * (.5 + high), t, .8); this.wind.f.frequency.setTargetAtTime(380 + W.wind * 400 + this.gust * 200, t, .8);
      // cicadas: a swelling, pulsing shrill on hot summer afternoons, in waves
      const cic = summer && W.hour > 10 && W.hour < 19.5 && W.rain < .2 ? (.5 + .5 * Math.sin(t * .35)) * near * W.green : 0;
      this.cic.g.gain.setTargetAtTime(cic * .012, t, 1.5);
      // crickets at night: short trilled chirps here and there round the listener
      this.chirpT -= dt;
      if (this.chirpT < 0) { this.chirpT = .08 + Math.random() * .25; if (warm && !day && W.rain < .3 && near > .1) this.cricket(near * W.green); }
      // birds: a dawn chorus, quieter through the day (mockingbirds and cardinals: falling and rising whistles)
      this.birdT -= dt;
      if (this.birdT < 0) { const dawn = W.hour > 5.6 && W.hour < 9 ? 1 : day ? .3 : 0; this.birdT = .4 + Math.random() * (dawn > .5 ? 1 : 4); if (dawn && W.rain < .3 && near > .1 && Math.random() < dawn) this.bird(near * W.green); }
      // frogs by the lake and the creeks on warm nights
      this.frogT -= dt;
      if (this.frogT < 0) { this.frogT = .3 + Math.random() * 1.2; if (warm && (!day || W.rain > .2) && W.water < 260) this.frog(clamp(1 - W.water / 260, 0, 1) * near); }
      // 95. downtown: the murmur of people about, a voice now and then, and music from a bar on a Friday or Saturday night
      const town = W.downtown * near * (W.hour > 8 && W.hour < 23 ? 1 : .15);
      this.crowd.g.gain.setTargetAtTime(town * .02, t, 1); this.crowd.f.frequency.setTargetAtTime(500 + Math.sin(t * .7) * 120, t, .5);
      this.voiceT -= dt; if (this.voiceT < 0) { this.voiceT = .3 + Math.random() * 1.5; if (town > .15) this.speak(town); }
      this.musicT -= dt; if (this.musicT < 0) { this.musicT = .45; if (W.downtown > .3 && near > .3 && (W.dow === 4 || W.dow === 5) && (W.hour > 20 || W.hour < 1)) this.music(W.downtown * near); }
      // 97. rain: a hiss on everything plus a low roar in a downpour
      this.rainBed.g.gain.setTargetAtTime(W.rain * .05 * (.6 + .4 * near), t, 1); this.rainLow.g.gain.setTargetAtTime(W.rain * W.rain * .06, t, 1);
      this.rainBed.f.frequency.setTargetAtTime(1400 + near * W.roofs * 1800, t, 1);   // (close among the houses: the patter on roofs and cars)
      this.dripT = (this.dripT || 0) - dt; if (this.dripT < 0) { this.dripT = .05 + Math.random() * .15; if (W.rain > .3 && near > .4 && W.roofs > .2) this.drip(near * W.roofs * W.rain); }
    },
    drip(v) { const t = now(), o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(1800 + Math.random() * 2400, t); o.frequency.exponentialRampToValueAtTime(600, t + .03); env(g, t, .012 * v, .001, .03); o.connect(g); out(g, 'ambience', Math.random() * 1.6 - .8); o.start(t); o.stop(t + .05); },
    cricket(v) {
      const t = now(), f = 4100 + Math.random() * 500, n = 3 + (Math.random() * 3 | 0), pan = Math.random() * 1.6 - .8;
      for (let k = 0; k < n; k++) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; env(g, t + k * .045, .006 * v, .004, .03); o.connect(g); out(g, 'ambience', pan); o.start(t + k * .045); o.stop(t + k * .045 + .05); }
    },
    bird(v) {
      const t = now(), pan = Math.random() * 1.6 - .8, kind = Math.random(), n = kind < .5 ? 2 + (Math.random() * 4 | 0) : 1;
      for (let k = 0; k < n; k++) { const t0 = t + k * (.12 + Math.random() * .08), o = ctx.createOscillator(), g = ctx.createGain(), f0 = 2200 + Math.random() * 1800;
        o.frequency.setValueAtTime(f0, t0); if (kind < .5) o.frequency.exponentialRampToValueAtTime(f0 * (Math.random() < .5 ? .6 : 1.5), t0 + .09); else { o.frequency.exponentialRampToValueAtTime(f0 * .5, t0 + .25); o.frequency.exponentialRampToValueAtTime(f0 * .9, t0 + .45); }
        env(g, t0, .012 * v, .01, kind < .5 ? .1 : .45); o.connect(g); out(g, 'ambience', pan); o.start(t0); o.stop(t0 + .55); }
    },
    frog(v) {
      const t = now(), o = ctx.createOscillator(), am = ctx.createOscillator(), ag = ctx.createGain(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
      o.type = 'square'; o.frequency.value = 150 + Math.random() * 120; am.frequency.value = 28 + Math.random() * 12; ag.gain.value = .5; lp.type = 'lowpass'; lp.frequency.value = 900;
      const trem = ctx.createGain(); trem.gain.value = .5; am.connect(ag).connect(trem.gain);   // (the croak's rattle: a tremolo after the envelope)
      env(g, t, .02 * v, .02, .3); o.connect(lp).connect(g).connect(trem); out(trem, 'ambience', Math.random() * 1.4 - .7); o.start(t); am.start(t); o.stop(t + .4); am.stop(t + .4);
    },
    speak(v) {   // a snatch of someone talking: a buzzy voice through two moving vowel formants
      const t = now(), L = .25 + Math.random() * .5, o = ctx.createOscillator(), g = ctx.createGain(), f1 = ctx.createBiquadFilter(), f2 = ctx.createBiquadFilter(), m = ctx.createGain();
      o.type = 'sawtooth'; const p0 = Math.random() < .5 ? 115 : 210; o.frequency.setValueAtTime(p0, t); o.frequency.linearRampToValueAtTime(p0 * (.85 + Math.random() * .3), t + L);
      f1.type = f2.type = 'bandpass'; f1.Q.value = f2.Q.value = 6;
      for (let k = 0; k < 4; k++) { f1.frequency.setValueAtTime(400 + Math.random() * 500, t + k * L / 4); f2.frequency.setValueAtTime(1100 + Math.random() * 900, t + k * L / 4); }
      o.connect(f1).connect(m); o.connect(f2).connect(m); env(g, t, .01 * v, .04, L); m.connect(g); out(g, 'ambience', Math.random() * 1.2 - .6); o.start(t); o.stop(t + L + .1);
    },
    bar: 0,
    music(v) {   // a country band through the wall of a bar: a bass line and a strummed chord, I-IV-V
      const t = now(), prog = [[196, 247, 294], [262, 330, 392], [294, 370, 440], [196, 247, 294]], ch = prog[(this.bar = (this.bar + 1) % 16) >> 2], bass = [98, 131, 147, 98][this.bar >> 2];
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; out(lp, 'ambience', .3);
      const pl = (f, t0, a, d) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = f; env(g, t0, a * v, .005, d); o.connect(g).connect(lp); o.start(t0); o.stop(t0 + d + .05); };
      pl(bass * (this.bar % 2 ? 1.5 : 1), t, .03, .35); if (this.bar % 2) ch.forEach((f, i) => pl(f, t + i * .012, .01, .3));
    },
  };

  // ---- 96. street sounds: walk signals, car doors, garage doors, a bus's air brakes, tyres on the road ----
  function chirp(x, z) {   // an accessible walk signal: a rapid tick while it's safe to cross
    if (!ctx || !on) return; const P = place(x, z, 30); if (P.g < .05) return; const t = now();
    for (let k = 0; k < 14; k++) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = 2800; env(g, t + k * .1, .02 * P.g, .001, .012); o.connect(g); out(g, 'effects', P.pan); o.start(t + k * .1); o.stop(t + k * .1 + .02); }
  }
  function door(x, z) {   // a car door shutting: a dull thud and the latch
    if (!ctx || !on) return; const P = place(x, z, 40); if (P.g < .05) return; const t = now() + .6 + Math.random() * .6;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(60, t + .1); env(g, t, .1 * P.g, .003, .12); o.connect(g); out(g, 'effects', P.pan); o.start(t); o.stop(t + .2);
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g2 = ctx.createGain(); s.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = 3200; env(g2, t + .015, .04 * P.g, .001, .03); s.connect(f).connect(g2); out(g2, 'effects', P.pan); s.start(t, Math.random()); s.stop(t + .08);
  }
  function garage(x, z) {   // a garage door opener: a motor hum and the rattle of the door going up
    if (!ctx || !on) return; const P = place(x, z, 40); if (P.g < .05) return; const t = now();
    const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter(); o.type = 'sawtooth'; o.frequency.value = 95; lp.type = 'lowpass'; lp.frequency.value = 500;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.02 * P.g, t + .2); g.gain.setValueAtTime(.02 * P.g, t + 2.3); g.gain.linearRampToValueAtTime(0, t + 2.6); o.connect(lp).connect(g); out(g, 'effects', P.pan); o.start(t); o.stop(t + 2.7);
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), am = ctx.createOscillator(), ag = ctx.createGain(), g2 = ctx.createGain(); s.buffer = noiseBuf; s.loop = true; f.type = 'bandpass'; f.frequency.value = 1500; am.frequency.value = 14; ag.gain.value = .5;
    am.connect(ag).connect(g2.gain); g2.gain.setValueAtTime(.008 * P.g, t); g2.gain.setValueAtTime(0, t + 2.5); s.connect(f).connect(g2); out(g2, 'effects', P.pan); s.start(t); am.start(t); s.stop(t + 2.6); am.stop(t + 2.6);
  }
  function hiss(x, z) {   // a bus's air brakes letting off
    if (!ctx || !on) return; const P = place(x, z, 60); if (P.g < .05) return; const t = now();
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = 2500; env(g, t, .06 * P.g, .01, .7); s.connect(f).connect(g); out(g, 'traffic', P.pan); s.start(t, Math.random()); s.stop(t + .8);
  }

  // ---- 98. sirens: every unit running with lights and siren has its own siren that follows it: a police wail and yelp,
  // an ambulance's hi-lo, a fire truck's slow mechanical wail; the pitch bends up as it comes towards you and drops as
  // it passes (the Doppler effect) and it pans across as it goes by ----
  const sirenV = new Map();
  function sirenVoice(kind) {
    const o = ctx.createOscillator(), lfo = ctx.createOscillator(), lg = ctx.createGain(), lp = ctx.createBiquadFilter(), duck = ctx.createGain(), g = ctx.createGain(), p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    o.type = kind === 'fire' ? 'sawtooth' : 'square'; lp.type = 'lowpass'; lp.frequency.value = 2400; g.gain.value = 0;
    if (kind === 'ems') { lfo.type = 'square'; lfo.frequency.value = .9; o.frequency.value = 880; lg.gain.value = 140; }            // hi-lo
    else if (kind === 'fire') { lfo.type = 'sine'; lfo.frequency.value = .22; o.frequency.value = 700; lg.gain.value = 380; }       // slow rising wail
    else { lfo.type = 'triangle'; lfo.frequency.value = .3; o.frequency.value = 940; lg.gain.value = 330; }                        // wail
    lfo.connect(lg).connect(o.frequency); o.connect(lp).connect(duck).connect(g); if (p) g.connect(p).connect(B.effects); else g.connect(B.effects); o.start(); lfo.start();
    return { o, lfo, duck, g, p, kind, yelpN: 0 };
  }
  // a short yelp (a few quick whoops up and down) cutting through the wail as a unit crosses a junction against the light
  function yelp(v, t) {
    const o = ctx.createOscillator(), y = ctx.createGain(), n = 4, L = .24, lo = v.kind === 'fire' ? 560 : 700, hi = v.kind === 'fire' ? 1250 : 1550;
    o.type = v.kind === 'fire' ? 'sawtooth' : 'square'; o.detune.value = v.o.detune.value;
    for (let i = 0; i < n; i++) { const a = t + i * L; o.frequency.setValueAtTime(lo, a); o.frequency.exponentialRampToValueAtTime(hi, a + L * .55); o.frequency.exponentialRampToValueAtTime(lo * 1.05, a + L); }
    y.gain.setValueAtTime(0, t); y.gain.linearRampToValueAtTime(1.4, t + .03); y.gain.setValueAtTime(1.4, t + n * L - .06); y.gain.linearRampToValueAtTime(0, t + n * L);
    v.duck.gain.cancelScheduledValues(t); v.duck.gain.setValueAtTime(1, t); v.duck.gain.linearRampToValueAtTime(.12, t + .04); v.duck.gain.setValueAtTime(.12, t + n * L - .05); v.duck.gain.linearRampToValueAtTime(1, t + n * L + .15);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
    o.connect(lp).connect(y).connect(v.g); o.start(t); o.stop(t + n * L + .05);   // (after the duck, into the voice's own volume and pan)
  }
  function sirens(list, dt) {
    const t = now(), c = view(), seen = new Set();
    for (const u of list.slice(0, 3)) {
      seen.add(u.id); let v = sirenV.get(u.id); if (!v) { v = sirenVoice(u.type); v.yelpN = u.yelp || 0; sirenV.set(u.id, v); }
      const P = place(u.x, u.z, 160), dx = c.x - u.x, dz = c.z - u.z, L = Math.hypot(dx, dz) || 1, vr = (u.vx * dx + u.vz * dz) / L;   // speed towards the listener
      v.o.detune.setTargetAtTime(1200 * Math.log2(343 / (343 - clamp(vr, -60, 60))), t, .05);
      v.g.gain.setTargetAtTime(.035 * P.g, t, .1); if (v.p) v.p.pan.setTargetAtTime(P.pan, t, .1);
      if ((u.yelp || 0) !== v.yelpN) { v.yelpN = u.yelp || 0; yelp(v, t); }   // (it just went across a junction on a red: net.js counts them)
    }
    for (const [id, v] of sirenV) if (!seen.has(id)) { v.g.gain.setTargetAtTime(0, t, .3); setTimeout(() => { try { v.o.stop(); v.lfo.stop(); } catch (e) { /* stopped */ } }, 1500); sirenV.delete(id); }
  }
  // ---- 97. weather: thunder after the lightning (later the further away it struck), rain drumming on the roofs close up ----
  function thunder(dist) {
    if (!ctx || !on) return; const t = now() + dist / 343, near = clamp(1 - dist / 2500, .1, 1);
    if (dist < 900) { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = 1800; env(g, t, .12 * near, .005, .25); s.connect(f).connect(g); out(g, 'ambience', Math.random() * .8 - .4); s.start(t, Math.random()); s.stop(t + .4); }   // the crack of a close one
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), L = 2.5 + Math.random() * 3; s.buffer = brownBuf; s.loop = true; f.type = 'lowpass'; f.frequency.setValueAtTime(260 * near + 80, t); f.frequency.linearRampToValueAtTime(90, t + L);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.35 * near, t + .25 + (1 - near) * .6); for (let k = 1; k < 5; k++) g.gain.linearRampToValueAtTime(.35 * near * (1 - k / 5) * (.6 + Math.random() * .6), t + k * L / 5); g.gain.linearRampToValueAtTime(0, t + L);
    s.connect(f).connect(g); out(g, 'ambience', Math.random() * .8 - .4); s.start(t); s.stop(t + L + .1);
  }
  // ---- 99. the railroad: the long rumble of a freight train and the clatter of its wheels over the rail joints, its horn
  // sounding for each crossing (long, long, short, long), and the crossing bells ringing while the lights flash ----
  let trainR = null, clackT = 0, bellT = 0;
  function trainHorn(x, z) {
    if (!ctx || !on) return; const P = place(x, z, 500); if (P.g < .02) return; const t0 = now();
    const pat = [[0, 1.6], [2, 1.6], [4, .5], [4.8, 2.4]];   // long, long, short, long
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800; const g = ctx.createGain(); g.gain.value = 0; lp.connect(g); out(g, 'traffic', P.pan);
    for (const f of [277, 330, 415, 554]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f * (1 + (Math.random() - .5) * .006); o.connect(lp); o.start(t0); o.stop(t0 + 7.5); }   // a five-chime horn, roughly
    for (const [a, L] of pat) { g.gain.setValueAtTime(0, t0 + a); g.gain.linearRampToValueAtTime(.05 * P.g, t0 + a + .08); g.gain.setValueAtTime(.05 * P.g, t0 + a + L - .1); g.gain.linearRampToValueAtTime(0, t0 + a + L); }
  }
  function railTick(dt, W) {
    const t = now();
    if (!trainR) { trainR = loopNoise(brownBuf, 'lowpass', 160, .8, 'traffic'); }
    const T = W.train, P = T ? place(T.x, T.z, 220) : null;
    trainR.g.gain.setTargetAtTime(P ? .22 * P.g : 0, t, .6);
    if (P) { if (trainR.pan === undefined) trainR.pan = 0; clackT -= dt; if (clackT < 0) { clackT = .32 + Math.random() * .08; const tk = now();   // two wheels over a rail joint: clack-clack
      for (const d of [0, .09]) { const s2 = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s2.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 3; env(g, tk + d, .05 * P.g, .002, .05); s2.connect(f).connect(g); out(g, 'traffic', P.pan); s2.start(tk + d, Math.random() * 3); s2.stop(tk + d + .08); } } }
    bellT -= dt;
    if (bellT < 0) { bellT = .5; for (const b of W.bells || []) { const Q = place(b.x, b.z, 70); if (Q.g < .04) continue; const tb = now();   // a crossing bell: a bright ding
      for (const [f, a] of [[1320, 1], [2640, .4], [3960, .25]]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; env(g, tb, .035 * a * Q.g, .002, .35); o.connect(g); out(g, 'effects', Q.pan); o.start(tb); o.stop(tb + .4); } } }
  }
  // ---- 101. road works (round 56): the crew building a road heard close up: a diesel rumble that knocks and labours
  // (louder the nearer the camera), and now and then a reversing beeper ----
  let worksR = null;
  function worksTick(w) {
    const t = now();
    if (!worksR) {
      if (!w) return;
      worksR = loopNoise(brownBuf, 'lowpass', 170, 1.4, 'effects');
      const o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), am = ctx.createOscillator(), ag = ctx.createGain(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.value = 41; lp.type = 'lowpass'; lp.frequency.value = 190; am.frequency.value = 7.5; ag.gain.value = .5; g.gain.value = 0;
      am.connect(ag).connect(g.gain); o.connect(lp).connect(g); out(g, 'effects'); o.start(); am.start(); worksR.eng = g;
    }
    const P = w ? place(w.x, w.z, 90) : null, v = P && P.g > .06 ? P.g : 0;
    worksR.g.gain.setTargetAtTime(.32 * v, t, .4); worksR.eng.gain.setTargetAtTime(.05 * v, t, .4);
  }
  function beep(x, z) {   // a reversing alarm: three steady beeps
    if (!ctx || !on) return; const P = place(x, z, 70); if (P.g < .08) return; const t = now();
    for (let k = 0; k < 3; k++) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = 1180; const a = t + k * .62;
      g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(.03 * P.g, a + .01); g.gain.setValueAtTime(.03 * P.g, a + .32); g.gain.linearRampToValueAtTime(0, a + .34); o.connect(g); out(g, 'effects', P.pan); o.start(a); o.stop(a + .36); }
  }
  // ---- every frame ----
  function tick(dt, W) {
    if (!ctx || !rumble) return;
    mix();
    const c = view(), near = Math.min(1, 220 / c.dist), t = now();
    rumble.g.gain.setTargetAtTime(on ? Math.min(.5, .05 + W.cars / 900) * near * .6 : 0, t, .4);
    tyre.g.gain.setTargetAtTime(Math.min(.02, W.cars / 30000) * near * (.4 + W.wet * 2.2), t, .5); tyre.f.frequency.setTargetAtTime(700 + W.wet * 1500, t, .5);
    engines(c.dist < 260 ? W.near : []); sirens(W.sirens || [], dt); railTick(dt, W); worksTick(W.works);
    amb.tick(dt, W);
    hornT -= dt;
    if (on && W.jam > .1 && hornT < 0 && near > .3) { hornT = 2 + Math.random() * 8 / (W.jam * 4); horn(near); }
  }
  function horn(v, pan = Math.random() * 1.6 - .8) {
    const t = now(), g = ctx.createGain(), f0 = 360 + Math.random() * 120, L = .15 + Math.random() * .35;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.05 * v, t + .02); g.gain.setValueAtTime(.05 * v, t + L); g.gain.linearRampToValueAtTime(0, t + L + .05);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 1.2;
    for (const fr of [f0, f0 * 1.26]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = fr; o.connect(bp); o.start(t); o.stop(t + L + .1); }
    bp.connect(g); out(g, 'traffic', pan);
  }
  function magic() {
    if (!ctx || !on) return; const t = now();
    [880, 1320, 1760].forEach((fr, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(fr, t + i * .05); o.frequency.exponentialRampToValueAtTime(fr * 1.5, t + i * .05 + .35); g.gain.setValueAtTime(0, t + i * .05); g.gain.linearRampToValueAtTime(.05, t + i * .05 + .02); g.gain.exponentialRampToValueAtTime(.0001, t + i * .05 + .6); o.connect(g); out(g, 'effects'); o.start(t + i * .05); o.stop(t + i * .05 + .7); });
  }
  function coin() {
    if (!ctx || !on) return; const t = now();
    [1318, 1976].forEach((fr, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = fr; g.gain.setValueAtTime(0, t + i * .07); g.gain.linearRampToValueAtTime(.06, t + i * .07 + .01); g.gain.exponentialRampToValueAtTime(.0001, t + i * .07 + .35); o.connect(g); out(g, 'effects'); o.start(t + i * .07); o.stop(t + i * .07 + .4); });
  }
  function siren(x, z) {
    if (!ctx || !on || sirenV.size) return;   // (a unit's own siren is already sounding)
    const P = place(x, z, 200), v = P.g * .045; if (v < .004) return;
    const t = now(), o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2200;
    o.type = 'sawtooth'; for (let i = 0; i < 4; i++) { o.frequency.setValueAtTime(620, t + i * .9); o.frequency.linearRampToValueAtTime(1250, t + i * .9 + .45); o.frequency.linearRampToValueAtTime(620, t + i * .9 + .9); }
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .2); g.gain.setValueAtTime(v, t + 3.2); g.gain.linearRampToValueAtTime(0, t + 3.6);
    o.connect(f).connect(g); out(g, 'effects', P.pan); o.start(t); o.stop(t + 3.7);
  }
  function bark(x, z) {
    if (!ctx || !on) return; const P = place(x, z, 120), v = P.g * .09; if (v < .01) return; const t = now(), n = 2 + (Math.random() * 2 | 0), f0 = 260 + Math.random() * 240;
    for (let k = 0; k < n; k++) { const t0 = t + k * (.18 + Math.random() * .08), o = ctx.createOscillator(), g = ctx.createGain(), bp = ctx.createBiquadFilter(); o.type = 'sawtooth'; bp.type = 'bandpass'; bp.frequency.value = f0 * 2.2; bp.Q.value = 2;
      o.frequency.setValueAtTime(f0 * 1.3, t0); o.frequency.exponentialRampToValueAtTime(f0 * .7, t0 + .12); env(g, t0, v, .01, .13); o.connect(bp).connect(g); out(g, 'effects', P.pan); o.start(t0); o.stop(t0 + .16); }
  }
  function thump(v, heavy) {
    if (!ctx || !on || v < .05) return; const t = now();
    for (const d of [0, heavy ? .16 : .09]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(heavy ? 70 : 95, t + d); o.frequency.exponentialRampToValueAtTime(40, t + d + .12); env(g, t + d, .12 * v, .008, .15); o.connect(g); out(g, 'traffic'); o.start(t + d); o.stop(t + d + .2); }
  }
  // the game's own feel: a tool picked, a road clicking onto a junction, a road that won't go
  function click() {   // a tile pressed in: a short dry tick
    if (!ctx || !on) return; const t = now();
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = 4200; f.Q.value = 1.4; env(g, t, .05, .001, .025); s.connect(f).connect(g); out(g, 'effects'); s.start(t, Math.random() * 3); s.stop(t + .05);
    const o = ctx.createOscillator(), g2 = ctx.createGain(); o.frequency.setValueAtTime(420, t); o.frequency.exponentialRampToValueAtTime(260, t + .04); env(g2, t, .04, .002, .04); o.connect(g2); out(g2, 'effects'); o.start(t); o.stop(t + .07);
  }
  function snap() {   // a piece clicking into place: a crisp latch over a low knock
    if (!ctx || !on) return; const t = now();
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = 2600; env(g, t, .09, .001, .03); s.connect(f).connect(g); out(g, 'effects'); s.start(t, Math.random() * 3); s.stop(t + .06);
    const o = ctx.createOscillator(), g2 = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(240, t); o.frequency.exponentialRampToValueAtTime(95, t + .09); env(g2, t, .14, .003, .11); o.connect(g2); out(g2, 'effects'); o.start(t); o.stop(t + .16);
    const o2 = ctx.createOscillator(), g3 = ctx.createGain(); o2.type = 'triangle'; o2.frequency.value = 1560; env(g3, t + .012, .025, .002, .06); o2.connect(g3); out(g3, 'effects'); o2.start(t + .012); o2.stop(t + .1);
  }
  function nope() {   // a road that can't go there: two low soft buzzes
    if (!ctx || !on) return; const t = now();
    for (const d of [0, .11]) { const o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = 128; lp.type = 'lowpass'; lp.frequency.value = 700; env(g, t + d, .045, .006, .08); o.connect(lp).connect(g); out(g, 'effects'); o.start(t + d); o.stop(t + d + .12); }
  }
  // Play pressed on the title: a friendly beep-beep (two toots tuned to the chord), then a warm brassy G major chord swells
  // up like a town waking for the evening, with a soft low thump under it and a whoosh as the camera dives in (~1.8 s)
  function sting() {
    if (!ctx || !on) return; const t = now();
    // the whoosh: filtered noise sweeping up, then away
    { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noiseBuf; f.type = 'bandpass'; f.Q.value = .9;
      f.frequency.setValueAtTime(260, t + .15); f.frequency.exponentialRampToValueAtTime(2400, t + .75); f.frequency.exponentialRampToValueAtTime(900, t + 1.4);
      g.gain.setValueAtTime(0, t + .15); g.gain.linearRampToValueAtTime(.05, t + .7); g.gain.exponentialRampToValueAtTime(.0001, t + 1.5); s.connect(f).connect(g); out(g, 'effects'); s.start(t + .15, Math.random() * 2); s.stop(t + 1.6); }
    // beep-beep: two short toots, a major third (G and B), like a car horn but round
    for (const d of [0, .15]) {
      const g = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1900; lp.Q.value = .8;
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.032, t + d + .012); g.gain.setValueAtTime(.032, t + d + .075); g.gain.exponentialRampToValueAtTime(.0001, t + d + .12);
      for (const fr of [392, 493.9]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = fr; o.connect(lp); o.start(t + d); o.stop(t + d + .14); }
      lp.connect(g); out(g, 'effects');
    }
    // the chord: each note two detuned saws through a filter that opens as it swells (brassy), strummed upward
    const c0 = t + .34;
    [98, 196, 293.7, 392, 493.9, 587.3].forEach((fr, i) => {
      const at = c0 + i * .025, g = ctx.createGain(), lp = ctx.createBiquadFilter(), pk = i === 0 ? .05 : .022;
      lp.type = 'lowpass'; lp.Q.value = 1.1; lp.frequency.setValueAtTime(fr * 1.5, at); lp.frequency.linearRampToValueAtTime(fr * 6, at + .22); lp.frequency.exponentialRampToValueAtTime(fr * 2, at + 1.4);
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(pk, at + .06); g.gain.setTargetAtTime(pk * .55, at + .1, .25); g.gain.setTargetAtTime(0, at + .75, .32);
      for (const dt of [-5, 5]) { const o = ctx.createOscillator(); o.type = i === 0 ? 'triangle' : 'sawtooth'; o.frequency.value = fr; o.detune.value = dt; o.connect(lp); o.start(at); o.stop(at + 2.4); }
      lp.connect(g); out(g, 'effects', (i - 2.5) * .08);
    });
    // a bell on top as it lands, and the low thump under it
    { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = 1174.7; env(g, c0 + .16, .03, .005, 1.1); o.connect(g); out(g, 'effects'); o.start(c0 + .16); o.stop(c0 + 1.4); }
    { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(110, c0); o.frequency.exponentialRampToValueAtTime(42, c0 + .3); env(g, c0, .16, .006, .38); o.connect(g); out(g, 'effects'); o.start(c0); o.stop(c0 + .5); }
  }
  function honk(x, z) { if (!ctx || !on) return; const P = place(x, z, 160); if (P.g > .25) horn(P.g * 1.4, P.pan); }
  function toggle() { on = !on; localStorage.setItem('flowtown.sound', on ? '1' : '0'); if (on) start(); applyVol(); return on; }
  function setVol(k, v) { vol[k] = clamp(v, 0, 1); localStorage.setItem('flowtown.vol', JSON.stringify(vol)); applyVol(); }
  return { get bus() { return B; }, start, tick, magic, coin, click, snap, nope, sting, siren, honk, thump, bark, chirp, door, garage, hiss, thunder, trainHorn, beep, toggle, setVol, vol, get on() { return on; }, get ctx() { return ctx; } };
}
