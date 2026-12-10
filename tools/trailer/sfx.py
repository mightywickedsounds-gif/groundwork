# Trailer sound effects made in code (numpy only), plus a mixer that lays them on the timeline.
#   from sfx import *   (used by edit.py)
# Every sound is a float32 stereo array at SR, peak about 1 before its gain in the mix.
import numpy as np, wave

SR = 48000
rng = np.random.default_rng(7)

def t_(d): return np.arange(int(d * SR)) / SR
def st(m, pan=0.):   # mono -> stereo with a pan (-1 left .. 1 right)
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    return np.stack([m * l * 1.414, m * r * 1.414], 1).astype(np.float32)

def svf(x, f, q=.7, kind='bp'):
    """State-variable filter, cutoff f (Hz, a number or an array per sample)."""
    f = np.broadcast_to(np.asarray(f, dtype=np.float64), x.shape)
    g = np.tan(np.pi * np.clip(f, 20, SR * .45) / SR); k = 1 / q
    a1 = 1 / (1 + g * (g + k)); out = np.empty_like(x); ic1 = ic2 = 0.
    lp_, bp_, hp_ = kind == 'lp', kind == 'bp', kind == 'hp'
    for i in range(len(x)):
        gi = g[i]; a = a1[i]
        v3 = x[i] - ic2; v1 = a * ic1 + gi * a * v3; v2 = ic2 + gi * v1
        ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2
        out[i] = v2 if lp_ else v1 if bp_ else x[i] - k * v1 - v2
    return out

def norm(x, p=1.): m = np.max(np.abs(x)) or 1; return x / m * p
def env_ad(n, a, d, curve=4.):   # attack seconds, decay to silence by the end (exponential-ish)
    t = np.arange(n) / SR; e = np.minimum(1, t / max(a, 1e-4)); dec = np.exp(-curve * np.maximum(0, t - a) / max(d, 1e-4)); return e * dec

def whoosh(d=.55, f0=300, f1=5000, q=1.2, peak_at=.6):
    n = int(d * SR); x = rng.standard_normal(n); t = np.arange(n) / n
    f = f0 * (f1 / f0) ** np.where(t < peak_at, t / peak_at, 1 - (t - peak_at) / (1 - peak_at) * .6)
    y = svf(x, f, q); e = np.where(t < peak_at, (t / peak_at) ** 2, ((1 - t) / (1 - peak_at)) ** 1.5)
    return norm(y * e)

def whip(d=.28): return whoosh(d, 800, 7000, 1.6, .5)

def impact(d=1.6, f0=62, f1=34):
    n = int(d * SR); t = np.arange(n) / SR
    ph = 2 * np.pi * np.cumsum(f1 + (f0 - f1) * np.exp(-t * 7)) / SR
    sub = np.sin(ph) * np.exp(-t * 2.6)
    nz = svf(rng.standard_normal(n), 2400, .6, 'lp') * np.exp(-t * 18)
    click = svf(rng.standard_normal(n), 5000, .8, 'hp') * np.exp(-t * 120)
    return norm(np.tanh(1.6 * (sub * 1.0 + nz * .5 + click * .35)))

def braam(d=2.2, f=55):
    n = int(d * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for m, det in ((1, 0), (1, .4), (2, -.3), (1.5, .2), (.5, 0)):
        ph = 2 * np.pi * (f * m + det) * t; x += (2 * ((ph / (2 * np.pi)) % 1) - 1) * (1 / m if m >= 1 else .9)
    y = svf(x, 180 + 1600 * np.exp(-t * 2.2) * np.minimum(1, t / .05), .9, 'lp')
    e = np.minimum(1, t / .03) * np.exp(-t * 1.25)
    return norm(np.tanh(y * e * 1.4))

def riser(d=2.0):
    n = int(d * SR); t = np.arange(n) / n; x = rng.standard_normal(n)
    y = svf(x, 200 * (40 ** t), 2.2) * t ** 2.2
    tone = np.sin(2 * np.pi * np.cumsum(180 * (6 ** t)) / SR) * t ** 3 * .35
    return norm(y + tone)

def stamp():   # a short hard knock for labels
    n = int(.22 * SR); t = np.arange(n) / SR
    k = np.sin(2 * np.pi * np.cumsum(220 * np.exp(-t * 30) + 70) / SR) * np.exp(-t * 26)
    c = svf(rng.standard_normal(n), 3500, 1.2) * np.exp(-t * 60)
    return norm(k + c * .6)

def tick(f=2200):
    n = int(.05 * SR); t = np.arange(n) / SR; return norm(np.sin(2 * np.pi * f * t) * np.exp(-t * 140))

def cheer(d=2.2):
    n = int(d * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for k in range(6):
        b = svf(rng.standard_normal(n), 700 + 500 * k, 1.5); trem = 1 + .3 * np.sin(2 * np.pi * (3 + k * 1.7) * t + k)
        x += b * trem
    e = np.minimum(1, t / .35) * np.minimum(1, (d - t) / .8)
    return norm(x * e)

def rumble(d=3, f=90):
    n = int(d * SR); t = np.arange(n) / SR; x = svf(rng.standard_normal(n), f, .7, 'lp')
    return norm(x * np.minimum(1, t / .4) * np.minimum(1, (d - t) / .6))

def shimmer(d=1.4):
    n = int(d * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for i, f in enumerate((2093, 2637, 3136, 4186, 5274)):
        t0 = i * .05; on = t >= t0; x += on * np.sin(2 * np.pi * f * (t - t0)) * np.exp(-np.maximum(0, t - t0) * 3.2) / (1 + i * .3)
    return norm(x)

def read_wav(path):
    with wave.open(path) as w:
        n, ch, sr = w.getnframes(), w.getnchannels(), w.getframerate(); a = np.frombuffer(w.readframes(n), np.int16).astype(np.float32) / 32767
    a = a.reshape(-1, ch)
    if ch == 1: a = np.repeat(a, 2, 1)
    if sr != SR:
        idx = np.arange(0, len(a), sr / SR); a = np.stack([np.interp(idx, np.arange(len(a)), a[:, c]) for c in range(2)], 1)
    return a.astype(np.float32)

class Mix:
    def __init__(s, secs): s.buf = np.zeros((int(secs * SR) + SR, 2), np.float32)
    def add(s, at, snd, gain=1., pan=None):
        if snd.ndim == 1: snd = st(snd, pan or 0)
        i = int(at * SR); j = min(len(s.buf), i + len(snd))
        if i < len(s.buf) and j > i: s.buf[i:j] += snd[:j - i] * gain
    def write(s, path, secs, master=.9):
        b = s.buf[:int(secs * SR)]; m = np.max(np.abs(b)) or 1
        b = np.tanh(b / m * 1.15) / np.tanh(1.15) * master   # (gentle limiter)
        with wave.open(path, 'wb') as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((b * 32767).astype(np.int16).tobytes())
