// The game's own sound effects (sound.js makes them all in code), rendered offline to WAV files for the trailer:
//   node tools/trailer/gamesfx.cjs <outdir>
// Each sound plays in its own OfflineAudioContext (standing in for the AudioContext sound.js asks for), with only the
// effects and traffic channels open (the ambience loops are muted), and is written as 48 kHz 16-bit stereo.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const OUT = process.argv[2] || '/tmp/gamesfx';
const SR = 48000;
// name, seconds, what to call (the camera hangs 40 m over the origin, so x/z place a sound left/right and near/far)
const LIST = [
  ['coin', 1.2, 's => s.coin()'], ['magic', 1.4, 's => s.magic()'], ['snap', .6, 's => s.snap()'], ['click', .3, 's => s.click()'],
  ['sting', 3.2, 's => s.sting()'], ['nope', .6, 's => s.nope()'], ['thunder', 7, 's => s.thunder(300)'], ['thunderNear', 7, 's => s.thunder(60)'],
  ['trainHorn', 5, 's => s.trainHorn(0, 30)'], ['siren', 4, 's => s.siren(0, 20)'], ['honk', 1, 's => s.honk(5, 5)'], ['honk2', 1, 's => s.honk(-6, 4)'],
  ['thump', 1, 's => s.thump(1, true)'], ['bark', 1.2, 's => s.bark(3, 3)'], 
];
function wav(chs) {
  const n = chs[0].length, buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round((chs[c] || chs[0])[i] * 32767))), 44 + i * 4 + c * 2);
  return buf;
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage();
  await p.route('http://game.test/**', r => {
    const u = new URL(r.request().url());
    if (u.pathname === '/') return r.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><body><script type="module">import { createSound } from "./sound.js"; window.createSound = createSound;</script></body></html>' });
    const fp = path.join(ROOT, u.pathname.slice(1)); if (!fs.existsSync(fp)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(fp) });
  });
  await p.goto('http://game.test/');
  await p.waitForFunction(() => window.createSound);
  for (const [name, secs, call] of LIST) {
    const data = await p.evaluate(async ([secs, call, SR]) => {
      let off = null;
      window.AudioContext = function () { off = new OfflineAudioContext(2, Math.ceil(secs * SR), SR); return off; };
      localStorage.setItem('flowtown.sound', '1');
      const s = createSound(() => ({ x: 0, z: 0, dist: 40, yaw: 0, pitch: 1.2 }));
      s.start(); s.bus.ambience.gain.value = /thunder/.test(call) ? 1 : 0; s.bus.master.gain.value = 1; s.bus.effects.gain.value = 1; s.bus.traffic.gain.value = /honk|trainHorn|thump/.test(call) ? 1 : 0;
      (0, eval)('(' + call + ')')(s);
      const buf = await off.startRendering();
      return [Array.from(buf.getChannelData(0)), Array.from(buf.getChannelData(1))];
    }, [secs, call, SR]);
    // (the traffic channel is open only for horns and thumps, the ambience only for thunder: their loops would hum under everything else)
    let peak = 0; for (const ch of data) for (const v of ch) peak = Math.max(peak, Math.abs(v));
    fs.writeFileSync(path.join(OUT, name + '.wav'), wav(data));
    console.log(name, 'peak', peak.toFixed(3));
  }
  await b.close();
})();
