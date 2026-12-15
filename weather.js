// Weather you can see (looks only: the traffic's own rain rules are in net.js): water on the roads that builds up in the
// rain and dries off in patches afterwards (puddles last longest), the lights reflected in it, spray thrown up behind
// cars on a wet road, lightning that lights the whole town for a frame, and fog lying in the low ground on some mornings
// that burns off by 9. game.js drives it all from lighting() and the frame loop.
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// looks-only randomness (spray, lightning): a sequence of its own, so the town's own (Math.random, which the tests seed) is
// never disturbed by what the weather draws
let rs = 0x2545f491;
export function lrand() { rs = (rs + 0x6D2B79F5) | 0; let t = Math.imul(rs ^ (rs >>> 15), 1 | rs); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------------------------------------------------------------
// noise (the same as draw.js's PATCHY, so the wet road and the reflections on it agree pixel for pixel)
export const NOISE = `float ph1(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float pn1(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(ph1(i), ph1(i + vec2(1, 0)), f.x), mix(ph1(i + vec2(0, 1)), ph1(i + vec2(1, 1)), f.x), f.y); }`;
// How wet a spot is (x: 0 dry .. 1 wet) and how much water stands on it (y: 0 .. 1 a puddle), from where it is.
// uWet = the road's wetness (1 while it rains, falling as it dries), uPud = the standing water (rises with the rain,
// goes down slowly). The road dries in patches: where `s` is high first (bias + = dries sooner: the crown of the road,
// paint); puddles sit where `z` is high (pb + = more water: gutters) and keep a damp rim round them.
// A puddle's edge is a shallow margin some 10-20 cm wide where the water thins out (PUD_EDGE, in z), not a cut line: a hard
// edge (it was .012 wide, a centimetre or two) drew every puddle as a dark stain with a sharp, lumpy outline. The finest
// noise (60 cm lumps) is kept small for the same reason; fwidth(z) keeps the edge at least a pixel wide far off.
export const PUD_EDGE = .05;
export const WET = `uniform float uWet; uniform float uPud; uniform float uRainA;
vec2 wetAt(vec2 p, float bias, float pb) {
  if (uWet <= 0. && uPud <= 0.) return vec2(0.);
  float s = pn1(p / 9.3 + 1.7) * .55 + pn1(p / 2.9 + 8.1) * .3 + pn1(p * 1.3 + 4.4) * .15 + bias;
  float th = uWet * 1.35 - .2, f = 1. - smoothstep(th - .05, th + .05, s);
  vec2 q = p + (vec2(pn1(p / 3.3 + 5.2), pn1(p / 3.3 + 9.4)) - .5) * 3.;   // (bent edges: no two puddles the same shape)
  float z = pn1(q / 6.1 + 3.3) * .62 + pn1(q / 2.2 + 7.7) * .33 + pn1(p * 1.7 + 1.1) * .05 + pb;
  float pt = mix(.99, .69, uPud), e = ${PUD_EDGE.toFixed(3)} + fwidth(z), w = smoothstep(pt - e * .4, pt + e * .6, z) * step(.004, uPud);   // (the middle of the edge where it was: the same puddles, as big)
  f = max(f, smoothstep(pt - .08 - e * .4, pt, z) * step(.004, uPud));
  return vec2(f, w);
}
// rain rings on standing water: the slope they give the surface (x, z), faded out where a pixel covers more than a few cm
vec2 rings(vec2 p, float t) {
  vec2 g = vec2(0.);
  for (int k = 0; k < 2; k++) {
    float fk = float(k); vec2 q = p * (2.3 + fk * .9) + fk * 7.3, c = floor(q), f = fract(q) - .5;
    float h = ph1(c + fk * 13.1); vec2 d = f - (vec2(ph1(c + 3.7), ph1(c + 9.1)) - .5) * .5;
    float ph = fract(t * (.9 + h * .5) + h), r = length(d), x = r - ph * .42;
    g += d / max(r, 1e-3) * sin(x * 70.) * exp(-x * x * 900.) * (1. - ph) * step(h, uRainA * 1.3);
  }
  return g;
}`;

// ---------------------------------------------------------------------------------------------------------------------
// Water on the ground, from the weather of the last 16 hours (worked out, not saved: the same at any speed and after
// loading). film: 0 dry .. 1 the road all wet; pud: 0 .. 1 standing water. Rain wets the road in a few minutes and
// fills the puddles over an hour or so; the sun dries it (faster at midday, slowly at night and under cloud), the
// puddles taking longer than the rest. wx(gameTime) = the weather then ({ rain, gloom }).
export function makeWater(DAY) {
  const W = { film: 0, pud: 0, q: NaN };
  W.at = (time, wx) => {
    const q = Math.floor(time / DAY * 1440); if (q === W.q) return W; W.q = q;   // (once a game minute)
    const H = time / DAY * 24, step = 1 / 6; let F = 0, P = 0, h = Math.floor((H - 16) / step) * step;
    while (h < H - 1e-6) {
      const dt = Math.min(step, H - h), w = wx(h / 24 * DAY), r = w.rain, hr = ((h % 24) + 24) % 24;
      const sun = Math.max(0, Math.sin((hr - 6) / 12 * Math.PI)), dry = (.16 + .6 * sun) * (1 - .55 * (w.gloom || 0));
      if (r > .03) { F += r * dt * 5; P += r * r * dt * .85; }
      else { F -= dry * dt * .9; P -= dry * dt * .42; }
      F = clamp(F, 0, 1); P = clamp(P, 0, 1); h += dt;
    }
    W.film = F; W.pud = P; return W;
  };
  return W;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ground fog: every material's fog (three.js's fog chunk) also gets a layer of mist lying on the low ground, thickest
// at the bottom and thinning with height, in drifting banks (thicker by the lake, thinner over the warm middle of town).
// The amount along each line of sight is worked out exactly for a layer that thins with height, so it reads right from
// a camera above it (a veil over the town, hills standing out of it) and from street level (a wall in the distance).
// Its uniforms are added to every program as it's built (Material.onBuild), so they're shared: set GF once a frame.
export const GF = {
  uGF: { value: new THREE.Vector4(0, 12, 0, .3) },          // density at the bottom (per m), how fast it thins (m), base height, gaps (0 none .. 1 mostly gaps)
  uGFCol: { value: new THREE.Color(.8, .82, .85) },         // its colour as lit now (linear)
  uGFSun: { value: new THREE.Vector4(0, 1, 0, 0) },         // the sun's direction and how much it glows through the mist toward it
  uGFDrift: { value: new THREE.Vector4(0, 0, 0, 0) },       // how far the banks have drifted (in noise units)
  uGFLake: { value: new THREE.Vector4(1e5, 1e5, 1, 600) },  // lake x, z, radius; the town's radius
};
let fogPatched = false;
export function patchFog() {
  if (fogPatched) return; fogPatched = true;
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex += '\n#ifdef USE_FOG\n\tvarying vec3 vFogW;\n#endif';
  // the world position from the view-space one (the view matrix is a rotation and a move: its inverse is the transpose)
  C.fog_vertex += '\n#ifdef USE_FOG\n\tvFogW = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);\n#endif';
  C.fog_pars_fragment += `
#ifdef USE_FOG
  varying vec3 vFogW;
  uniform vec4 uGF; uniform vec3 uGFCol; uniform vec4 uGFSun; uniform vec4 uGFDrift; uniform vec4 uGFLake;
  float gfH(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float gfN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(gfH(i), gfH(i + vec2(1, 0)), f.x), mix(gfH(i + vec2(0, 1)), gfH(i + vec2(1, 1)), f.x), f.y); }
  float groundFog(vec3 P, out vec3 col) {
    vec3 d = P - cameraPosition; float L = length(d);
    vec2 q = P.xz / 230. + uGFDrift.xy;
    float n = gfN(q) * .6 + gfN(q * 2.6 + 3.1) * .28 + gfN(q * 6.9 + 1.7) * .12;
    float a = uGF.x * smoothstep(uGF.w - .2, uGF.w + .16, n);
    a *= 1. + 1.4 * (1. - smoothstep(uGFLake.z * .8, uGFLake.z * 2.8, length(P.xz - uGFLake.xy)));
    a *= mix(.6, 1., smoothstep(uGFLake.w * .35, uGFLake.w * 1.15, length(P.xz)));
    // a dense layer a few metres deep, and over it a thinner haze four times as deep (the fog's soft top, which is
    // what shows from high above)
    float od = 0.;
    for (int i = 0; i < 2; i++) {
      float H = uGF.y * (i == 0 ? 1. : 4.), k = d.y / H;
      float eC = exp(-clamp((cameraPosition.y - uGF.z) / H, -2., 40.)), eP = exp(-clamp((P.y - uGF.z) / H, -2., 40.));
      od += (i == 0 ? 1. : .25) * a * L * (abs(k) > 1e-3 ? (eC - eP) / k : eC);
    }
    vec3 v = d / max(L, 1e-3);
    col = uGFCol * (1. + pow(max(dot(v, uGFSun.xyz), 0.), 5.) * uGFSun.w);
    return 1. - exp(-max(od, 0.));
  }
#endif`;
  // the mist first (it's near), then the haze of distance over both; glows added on top (GF_ADD) are dimmed, not greyed
  C.fog_fragment = `#ifdef USE_FOG
  if (uGF.x > 0.) { vec3 gfc; float gf = groundFog(vFogW, gfc);
    #ifdef GF_ADD
      gl_FragColor.rgb *= 1. - gf;
    #else
      gl_FragColor.rgb = mix(gl_FragColor.rgb, gfc, gf);
    #endif
  }
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  #ifdef GF_ADD
    gl_FragColor.rgb *= 1. - fogFactor;
  #else
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
  #endif
#endif`;
  const ob = THREE.Material.prototype.onBuild;
  THREE.Material.prototype.onBuild = function (obj, params, r) { if (params && params.uniforms) Object.assign(params.uniforms, GF); return ob.call(this, obj, params, r); };
}
// a glow drawn additively (lamp pools, flares, the reflections): fog dims it instead of painting it grey
export function addGlow(m) { m.defines = { ...(m.defines || {}), GF_ADD: '' }; m.needsUpdate = true; return m; }

// Which mornings are foggy, and how thick it is at an hour (0..1). A still, cool morning after a wet day or in the
// cooler months: it forms after midnight, lies thickest round dawn, then thins, lifts and breaks up from 7 and is
// gone by 9. seed = the town's seed, day = the game day, doy = day of the year, wetY = how wet the ground still is.
export function fogAt(seed, day, hour, doy, wetY) {
  const r = (k) => { const v = Math.sin(day * 127.1 + k * 311.7 + seed * .0173) * 43758.5453; return v - Math.floor(v); };
  const cool = doy > 280 || doy < 110 ? 1 : doy > 245 || doy < 140 ? .6 : .25;
  const chance = Math.min(.85, .22 + .45 * cool * .6 + .4 * wetY);
  if (r(1) > chance) return { k: 0, lift: 0, gaps: 1 };
  if (hour >= 9 || hour < 1) return { k: 0, lift: 0, gaps: 1 };
  const form = sm(1, 4.2, hour), burn = sm(7, 8.95, hour), strength = .55 + .45 * r(2);
  return { k: form * (1 - burn) * strength, lift: burn, gaps: .22 + .2 * r(3) + .55 * burn };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reflections of lights in the wet road: for each lamp (headlights, tail lights, street lights, traffic lights) a soft
// streak lies on the road where its mirror image is seen from the camera, stretched toward the camera the way light
// smears in wet asphalt, brightest in the puddles (the same water map as the road). Worked out on the GPU from each
// lamp's position: the CPU only lists the lamps.
export function makeGlints(max, U) {
  const g = new THREE.InstancedBufferGeometry(); const pl = new THREE.PlaneGeometry(1, 1);
  g.index = pl.index; g.setAttribute('position', pl.attributes.position);
  const aL = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4), aC = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
  aL.setUsage(THREE.DynamicDrawUsage); aC.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aL', aL); g.setAttribute('aC', aC); g.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uWet: U.uWet, uPud: U.uPud, uRainA: U.uRainA, uTime: U.uTime, fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 2 } },
    vertexShader: `attribute vec4 aL; attribute vec4 aC; varying vec2 vQ; varying vec3 vCol; varying vec2 vW; varying vec2 vS;
      #include <fog_pars_vertex>
      void main() {
        float ry = aL.w, h = max(aL.y - ry, .15); vec3 C = cameraPosition, M = vec3(aL.x, ry - h, aL.z);
        float t = (C.y - ry) / max(C.y - M.y, .001); vec3 P = C + (M - C) * t;
        vec2 d = P.xz - C.xz; float dl = length(d); d = dl > .001 ? d / dl : vec2(0., 1.);
        // (t = how far along the way to the mirrored lamp the road is: the nearer the eye, the smaller the image on the road.
        // Without it a traffic light overhead lay across the road in front of the camera as wide as a painted line)
        float len = (.8 + h * 1.9) * clamp(t * 1.5, .3, 1.), wid = (.28 + h * .07) * clamp(t * 1.4, .12, 1.); vS = aL.xz;
        vec2 xz = P.xz + d * (position.y - .12) * len + vec2(-d.y, d.x) * position.x * wid;
        vW = xz; vQ = position.xy * 2.; vCol = aC.rgb * aC.a;
        vec4 mvPosition = viewMatrix * vec4(xz.x, ry + .07, xz.y, 1.);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform float uTime; varying vec2 vQ; varying vec3 vCol; varying vec2 vW; varying vec2 vS;
      ${NOISE}
      ${WET}
      #include <fog_pars_fragment>
      void main() {
        vec2 w = wetAt(vW, 0., 0.); float k = max(w.x * .4, w.y);
        if (k < .01) discard;
        float s = exp(-vQ.x * vQ.x * 4.5) * (1. - smoothstep(.3, 1., abs(vQ.y))) * (.55 + .45 * exp(-vQ.y * vQ.y * 9.));
        s *= .45 + .9 * pn1(vec2(vQ.x * 1.3, vQ.y * 7.) + vS);   // (the rough road breaks it into patches)
        s *= 1. - uRainA * .35 * w.y * (.5 + .5 * sin(vQ.y * 11. + uTime * 9. + vW.x * 3.));   // (rain breaking up the reflection in a puddle)
        gl_FragColor = vec4(vCol * s * k, 1.);
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  addGlow(mat);
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 2;
  const L = aL.array, Cc = aC.array; let n = 0;
  return {
    mesh,
    begin() { n = 0; },
    // a lamp at (x, y, z) over a road at height ry, colour (r, g, b) times k
    add(x, y, z, ry, r, gg, b, k) { if (n >= max || k <= .003) return; const i = n * 4; L[i] = x; L[i + 1] = y; L[i + 2] = z; L[i + 3] = ry; Cc[i] = r; Cc[i + 1] = gg; Cc[i + 2] = b; Cc[i + 3] = k; n++; },
    end() { g.instanceCount = n; mesh.visible = n > 0; if (n) { aL.addUpdateRange(0, n * 4); aL.needsUpdate = true; aC.addUpdateRange(0, n * 4); aC.needsUpdate = true; } },
    get count() { return n; },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Spray: soft clouds of mist thrown up behind the wheels on a wet road, more the faster the car goes (lorries and buses
// a lot more), dragged along behind it, spreading and thinning out. Billboards worked out on the GPU from a position,
// a size and a fade per particle; lit with the scene's light (uCol, set by game.js).
export function makeSpray(max) {
  const g = new THREE.InstancedBufferGeometry(); const pl = new THREE.PlaneGeometry(1, 1);
  g.index = pl.index; g.setAttribute('position', pl.attributes.position);
  const aP = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4), aA = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2);
  aP.setUsage(THREE.DynamicDrawUsage); aA.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aP', aP); g.setAttribute('aA', aA); g.instanceCount = 0;
  const uCol = { value: new THREE.Color(.8, .82, .84) };
  const mat = new THREE.ShaderMaterial({
    uniforms: { uCol, fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 2 } },
    vertexShader: `attribute vec4 aP; attribute vec2 aA; varying vec2 vQ; varying vec2 vA;
      #include <fog_pars_vertex>
      void main() {
        vec4 mvPosition = viewMatrix * vec4(aP.xyz, 1.);
        float a = aA.y * 6.2832, c = cos(a), s = sin(a); vec2 p = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
        mvPosition.xy += p * aP.w; vQ = position.xy * 2.; vA = aA;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform vec3 uCol; varying vec2 vQ; varying vec2 vA;
      #include <fog_pars_fragment>
      float sh(vec2 p) { return fract(sin(dot(floor(p), vec2(12.99, 78.23))) * 43758.5); }
      float sn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(sh(i), sh(i + vec2(1, 0)), f.x), mix(sh(i + vec2(0, 1)), sh(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        float r = length(vQ); if (r > 1.) discard;
        float n = sn(vQ * 2.2 + vA.y * 17.) * .6 + sn(vQ * 5.1 + vA.y * 9.) * .4;
        float a = smoothstep(1., .15, r) * (.55 + .7 * n) * vA.x;
        gl_FragColor = vec4(uCol * (.92 + .16 * n), clamp(a, 0., 1.));
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false, fog: true,
  });
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 3;
  const P = new Float32Array(max * 3), V = new Float32Array(max * 3), A = new Float32Array(max * 4);   // A: age, life, size at birth, size at the end
  const S = new Float32Array(max);   // how thick at its thickest
  let head = 0, live = 0;
  const S_ = {
    mesh, uCol,
    // one puff at (x, y, z) moving (vx, vy, vz), living `life` s, growing from s0 to s1 m, thickness k
    emit(x, y, z, vx, vy, vz, life, s0, s1, k) {
      const i = head; head = (head + 1) % max;
      P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; V[i * 3] = vx; V[i * 3 + 1] = vy; V[i * 3 + 2] = vz;
      A[i * 4] = 0; A[i * 4 + 1] = life; A[i * 4 + 2] = s0; A[i * 4 + 3] = s1; S[i] = k;
    },
    // move them on (dt = game seconds; 0 = paused: they hang where they are) and hand the live ones to the GPU
    tick(dt) {
      const p = aP.array, a = aA.array, drag = Math.exp(-dt * 2.4); let n = 0;
      for (let i = 0; i < max; i++) {
        const j = i * 4; if (A[j + 1] <= 0) continue;
        A[j] += dt; if (A[j] >= A[j + 1]) { A[j + 1] = 0; continue; }
        const k3 = i * 3; V[k3] *= drag; V[k3 + 2] *= drag; V[k3 + 1] = V[k3 + 1] * drag - 1.1 * dt;
        P[k3] += V[k3] * dt; P[k3 + 1] = Math.max(.1, P[k3 + 1] + V[k3 + 1] * dt); P[k3 + 2] += V[k3 + 2] * dt;
        const t = A[j] / A[j + 1], o = n * 4;
        p[o] = P[k3]; p[o + 1] = P[k3 + 1]; p[o + 2] = P[k3 + 2]; p[o + 3] = A[j + 2] + (A[j + 3] - A[j + 2]) * Math.sqrt(t);
        a[n * 2] = S[i] * Math.min(1, t * 9) * (1 - t) * (1 - t); a[n * 2 + 1] = (i * .618) % 1;
        n++;
      }
      live = n; g.instanceCount = n; mesh.visible = n > 0;
      if (n) { aP.addUpdateRange(0, n * 4); aP.needsUpdate = true; aA.addUpdateRange(0, n * 2); aA.needsUpdate = true; }
    },
    get live() { return live; },
  };
  return S_;
}

// ---------------------------------------------------------------------------------------------------------------------
// Lightning: in a thunderstorm a strike every few seconds to half a minute. Each strike is a few separate flashes, each
// lasting one frame (the first the brightest), so the whole town blinks into hard white light and back; a far strike
// lights it less. Never more than three flashes a second (the usual limit for flashing light on screens), and with
// "reduce motion" asked for by the system, a soft glow over a few frames instead.
export function makeLightning() {
  const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const L = { k: 0, seq: [], i: 0, next: 3 + lrand() * 6, calm, strikes: 0, at: [0, 0], dist: 1000, fresh: false };
  // dt = real seconds since the last frame; storm 0..1 (how heavy); returns this frame's flash (0..1)
  L.tick = (dt, storm, camX, camZ) => {
    L.fresh = false;
    if (L.i < L.seq.length) { L.k = L.seq[L.i++]; return L.k; }
    L.k = 0;
    if (storm <= 0) { L.next = Math.max(L.next, 2 + lrand() * 4); return 0; }
    L.next -= dt * (.4 + .6 * storm);
    if (L.next > 0) return 0;
    L.next = 4 + lrand() * 16;
    const a = lrand() * 6.2832, d = 250 + lrand() * lrand() * 2600;
    L.at = [camX + Math.cos(a) * d, camZ + Math.sin(a) * d]; L.dist = d; L.strikes++; L.fresh = true;
    const s = clamp(1.25 - d / 2600, .35, 1);
    if (calm) { L.seq = [.08, .16, .24, .26, .24, .2, .16, .12, .08, .05, .03].map(v => v * s); }
    else {   // flash, dark, a re-strike or two (dimmer), each a single frame: three flashes at most, strikes seconds apart
      L.seq = [s]; const re = 1 + Math.floor(lrand() * 2);
      for (let r = 0; r < re; r++) { for (let g = 0, n = 2 + Math.floor(lrand() * 5); g < n; g++) L.seq.push(0); L.seq.push(s * (.35 + lrand() * .45)); }
    }
    L.i = 0; L.k = L.seq[L.i++]; return L.k;
  };
  return L;
}
