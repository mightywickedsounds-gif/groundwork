# The trailer edit: cuts the recorded shots to the beat, adds the moves (speed ramps, punch-ins, whips, flashes, shake),
# a colour grade, the road-sign titles and the 3D logo, writes the frames, mixes the sound effects and encodes the MP4.
#   python3 tools/trailer/edit.py <clips dir> <logo dir> <game sfx dir> <font dir> <out dir> [--from F --to F] [--frames-only]
# Clips: <clips>/<shot>/f0000.jpg.. (shots.cjs), logo: <logo>/logo_0001.png.. (logo.py), game sfx: gamesfx.cjs, fonts:
# overpass-800.ttf / overpass-900.ttf. Out: frames/, sfx.wav, and gridlock-trailer.mp4 (+ -silent.mp4).
import sys, os, math, json, subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
sys.path.insert(0, os.path.dirname(__file__))
import sfx as S

CLIPS, LOGO, GSFX, FONTS, OUT = sys.argv[1:6]
A = sys.argv[6:]
F0 = int(A[A.index('--from') + 1]) if '--from' in A else 0
F1 = int(A[A.index('--to') + 1]) if '--to' in A else None
FRAMES_ONLY = '--frames-only' in A
W, H, FPS = 1920, 1080, 30
BEAT = 15   # frames: 120 BPM

# ---------------------------------------------------------------- the cut
# each piece: clip name, first out frame, length, source frame at its start, speed (source frames per out frame),
# zoom (start, end), and how it comes in: 'cut', 'flash', 'whip', 'punch', 'fade'
P = lambda clip, at, n, src=0, spd=1., z=(1., 1.06), inn='cut', **k: dict(clip=clip, at=at, n=n, src=src, spd=spd, z=z, inn=inn, **k)
EDL = [
    P('open', 0, 60, 0, 1.58, (1., 1.04), 'fade'),
    P('draw', 60, 60, 8, 1.5, (1.0, 1.05), 'whip'),
    P('grow', 120, 45, 0, 1.98, (1.04, 1.0), 'flash'),
    P('reveal', 165, 60, 0, 1.58, (1.0, 1.0), 'whip'),
    P('ring', 225, 15, 10, 1.6, (1.1, 1.0), 'flash'),
    P('ichg', 240, 15, 10, 1.6, (1.1, 1.0), 'whip'),
    P('downtown', 255, 15, 10, 1.6, (1.1, 1.0), 'whip'),
    P('stadium', 270, 15, 10, 1.6, (1.1, 1.0), 'whip'),
    P('jam', 285, 30, 6, 1., (1.0, 1.04), 'flash'),
    P('jamview', 315, 30, 4, 1., (1.08, 1.12), 'punch'),
    P('fix', 345, 45, 10, 1., (1.0, 1.04), 'whip'),
    P('flowview', 390, 30, 4, 1., (1.12, 1.08), 'flash'),
    P('storm', 420, 15, 8, 1., (1.06, 1.0), 'whip'),
    P('nightwet', 435, 15, 10, 1., (1.08, 1.0), 'whip'),
    P('fog', 450, 15, 10, 1.2, (1.06, 1.0), 'whip'),
    P('parade', 465, 15, 10, 1.2, (1.08, 1.0), 'whip'),
    P('cattle', 480, 15, 10, 1.2, (1.08, 1.0), 'whip'),
    P('siren', 495, 30, 10, 1.3, (1.04, 1.0), 'whip'),
    P('coins', 525, 45, 6, 1., (1.0, 1.05), 'flash'),
    P('finale', 570, 75, 0, 1.1, (1.0, 1.05), 'whip'),
]
END = 765
LOGO_AT = 645   # the logo drops in over the last frame of the finale, darkened and blurred

# titles: kind, text, first frame, last frame
TITLES = [
    ('guide', 'EVERY TOWN STARTS WITH ONE ROAD', 10, 57),
    ('slam', 'BUILD', 104, 119),
    ('slam', 'GROW', 122, 163),
    ('label', 'ROUNDABOUTS', 226, 239), ('label', 'INTERCHANGES', 241, 254), ('label', 'DOWNTOWN', 256, 269), ('label', 'GAME NIGHT', 271, 284),
    ('label', 'RUSH HOUR', 287, 314),
    ('warn', 'GRIDLOCK\nAHEAD', 316, 344),
    ('slam', 'FIX IT', 358, 389),
    ('label', 'FLOWING', 392, 419),
    ('label', 'STORMS', 421, 434), ('label', 'NIGHT', 436, 449), ('label', 'FOG', 451, 464), ('label', 'PARADES', 466, 479), ('label', 'CATTLE', 481, 494), ('label', 'SIRENS', 496, 524),
    ('slam', 'EARN', 527, 569),
    ('guide', 'BUILD THE ROADS', 586, 642), ('guide2', 'BEAT THE TRAFFIC', 610, 642),
    ('under', 'A TRAFFIC TOWN BUILDER', 690, END),
]
SHAKES = [104, 122, 316, 358, 527, LOGO_AT + 8]   # frames where the picture jolts (slams, the logo landing)

# ---------------------------------------------------------------- pictures
_cache = {}
def frame_of(clip, i):
    d = os.path.join(CLIPS, clip); fs = sorted(f for f in os.listdir(d) if f.endswith('.jpg'))
    i = max(0, min(len(fs) - 1, int(round(i))))
    k = (clip, i)
    if k not in _cache:
        if len(_cache) > 40: _cache.clear()
        _cache[k] = Image.open(os.path.join(d, fs[i])).convert('RGB')
    return _cache[k]

def zoomed(im, z, dx=0., dy=0.):
    if abs(z - 1) < 1e-4 and not dx and not dy: return im
    w, h = W / z, H / z; x0 = (W - w) / 2 - dx / z; y0 = (H - h) / 2 - dy / z
    return im.transform((W, H), Image.EXTENT, (x0, y0, x0 + w, y0 + h), Image.BILINEAR)

def grade(a):
    """a: float32 HxWx3 0-1. A punchy trailer grade: contrast S-curve, more colour, warm highlights, cool shadows, vignette."""
    l = a @ np.array([.2126, .7152, .0722], np.float32)
    a = l[..., None] + (a - l[..., None]) * 1.22
    a = np.clip(a, 0, 1); a = a * a * (3 - 2 * a) * .35 + a * .65
    lum = (a @ np.array([.2126, .7152, .0722], np.float32))[..., None]
    a = a + (lum - .5) * np.array([.035, .01, -.03], np.float32) * 2
    return np.clip(a * 1.04 * VIG, 0, 1)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32); VIG = (1 - .2 * (((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2) ** 1.4)[..., None].clip(0, 1)

# ---------------------------------------------------------------- road-sign titles
F900 = lambda s: ImageFont.truetype(os.path.join(FONTS, 'overpass-900.ttf'), s)
F800 = lambda s: ImageFont.truetype(os.path.join(FONTS, 'overpass-800.ttf'), s)
GREEN, WHITE, YEL, INK = (15, 107, 60), (246, 246, 241), (245, 192, 0), (18, 19, 20)

def sign(text, font, face, ink, pad=(46, 22), r=18, line=True, posts=False):
    """A road sign: a face with rounded corners, an inset border line of the ink colour, the words."""
    lines = text.split('\n'); bb = [font.getbbox(t) for t in lines]
    tw = max(b[2] - b[0] for b in bb); lh = font.size * 1.02; th = lh * len(lines)
    w, h = int(tw + 2 * pad[0]), int(th + 2 * pad[1]); ph = 50 if posts else 0
    im = Image.new('RGBA', (w + 16, h + 16 + ph), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    if posts:
        for x in (w * .25, w * .75): d.rectangle([x + 8 - 5, h, x + 8 + 5, h + 16 + ph], fill=(141, 145, 150, 255))
    d.rounded_rectangle([8, 8, 8 + w, 8 + h], r, fill=face + (255,))
    if line: d.rounded_rectangle([8 + 7, 8 + 7, 8 + w - 7, 8 + h - 7], max(4, r - 6), outline=ink + (255,), width=5)
    for i, t in enumerate(lines):
        b = bb[i]; x = 8 + (w - (b[2] - b[0])) / 2 - b[0]; y = 8 + pad[1] + i * lh + (lh - font.size) / 2 - font.size * .08
        d.text((x, y), t, font=font, fill=ink + (255,))
    return im

def diamond(text, size=420):
    """A yellow warning diamond with a black border and the words in black."""
    s = size; im = Image.new('RGBA', (s + 40, s + 40), (0, 0, 0, 0)); d = ImageDraw.Draw(im); c = (s + 40) / 2
    def dia(rr, fill=None, outline=None, width=0): d.polygon([(c, c - rr), (c + rr, c), (c, c + rr), (c - rr, c)], fill=fill, outline=outline, width=width)
    dia(s / 2 + 6, fill=INK + (255,)); dia(s / 2 - 4, fill=YEL + (255,)); dia(s / 2 - 22, outline=INK + (255,), width=9)
    f = F900(int(s * .125)); lines = text.split('\n'); lh = f.size * 1.08
    for i, t in enumerate(lines):
        b = f.getbbox(t); d.text((c - (b[2] + b[0]) / 2, c - lh * len(lines) / 2 + i * lh + lh * .02), t, font=f, fill=INK + (255,))
    return im

def ease_out_back(t, k=1.8): t = min(1, max(0, t)); return 1 + (k + 1) * (t - 1) ** 3 + k * (t - 1) ** 2
def ease_out(t): t = min(1, max(0, t)); return 1 - (1 - t) ** 3

def put(base, layer, cx, cy, scale=1., alpha=1., rot=0.):
    if scale <= .01 or alpha <= .01: return
    L = layer
    if abs(scale - 1) > 1e-3: L = L.resize((max(1, int(L.width * scale)), max(1, int(L.height * scale))), Image.BICUBIC)
    if rot: L = L.rotate(rot, Image.BICUBIC, expand=True)
    if alpha < 1: a = L.getchannel('A').point(lambda v: int(v * alpha)); L = L.copy(); L.putalpha(a)
    base.alpha_composite(L, (int(cx - L.width / 2), int(cy - L.height / 2)))

_signs = {}
def title_layer(kind, text):
    k = (kind, text)
    if k in _signs: return _signs[k]
    if kind == 'slam': im = sign(text, F900(190), GREEN, WHITE, pad=(70, 30), r=26)
    elif kind in ('guide', 'guide2'): im = sign(text, F900(58), GREEN, WHITE, pad=(40, 18), r=16)
    elif kind == 'label': im = sign(text, F900(54), INK, WHITE, pad=(34, 14), r=12)
    elif kind == 'warn': im = diamond(text, 440)
    elif kind == 'under': im = sign(text, F800(40), INK, WHITE, pad=(30, 12), r=10, line=False)
    _signs[k] = im; return im

def draw_titles(base, f):
    for kind, text, a, b in TITLES:
        if not (a <= f <= b): continue
        L = title_layer(kind, text); t = f - a; left = b - f
        out = ease_out(1 - left / 5) if left < 5 else 0   # the last 5 frames: away
        if kind == 'slam':   # big and fast: from 1.7x to a hard landing, out with a quick shrink
            s = 1.7 - .7 * ease_out(t / 5) if t < 5 else 1 + .02 * math.sin(t * .9) * math.exp(-t / 6)
            put(base, L, W / 2, H / 2, s * (1 - .5 * out), min(1, t / 2) * (1 - out))
        elif kind == 'warn':
            s = ease_out_back(t / 7, 2.2); rot = 8 * math.sin(t * 1.3) * math.exp(-t / 5)
            put(base, L, W / 2, H / 2, s * (1 - .4 * out), 1 - out, rot)
        elif kind in ('guide', 'guide2'):   # slides in from the left on the lower third (guide2 sits under guide)
            y = H * .78 + (95 if kind == 'guide2' else 0); x = W * .5
            dx = -W * (1 - ease_out_back(t / 9, 1.4)) + W * .7 * ease_out(1 - left / 6) * (1 if left < 6 else 0)
            put(base, L, x + dx, y, 1, 1)
        elif kind == 'label':   # a stamp in the lower left corner
            s = 1.35 - .35 * ease_out(t / 4) if t < 4 else 1
            put(base, L, 110 + L.width / 2, H - 120, s * (1 - .3 * out), min(1, t / 2) * (1 - out))
        elif kind == 'under':
            put(base, L, W / 2, H * .82, 1, min(1, t / 8) * (1 - out))

# ---------------------------------------------------------------- the 3D logo over the darkened finale
_bg = {}
def logo_bg():
    if 'bg' not in _bg:
        last = EDL[-1]; im = frame_of(last['clip'], last['src'] + last['spd'] * (last['n'] - 1))
        im = zoomed(im, last['z'][1]).filter(ImageFilter.GaussianBlur(10))
        a = np.asarray(im, np.float32) / 255; _bg['bg'] = a
    return _bg['bg']

def logo_frame(k):
    fs = sorted(f for f in os.listdir(LOGO) if f.startswith('logo_') and f.endswith('.png'))
    if not fs: return None
    return Image.open(os.path.join(LOGO, fs[max(0, min(len(fs) - 1, k))])).convert('RGBA')

# ---------------------------------------------------------------- the player's pointer (where shots.cjs saw the cursor)
_cur = {}
def cursor_at(clip, i):
    if clip not in _cur:
        fp = os.path.join(CLIPS, clip, 'cursor.json'); _cur[clip] = json.load(open(fp)) if os.path.exists(fp) else []
    L = _cur[clip]; i = int(round(i))
    return L[i] if 0 <= i < len(L) else None
def arrow():
    if 'arrow' not in _cur:
        s = 2.2; pts = [(0, 0), (0, 17), (4, 13), (7, 20), (10, 19), (7, 12), (12, 12)]
        im = Image.new('RGBA', (40, 52), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
        P = [(4 + x * s, 3 + y * s) for x, y in pts]; d.polygon(P, fill=(255, 255, 255, 255), outline=(10, 10, 10, 255), width=3)
        _cur['arrow'] = im
    return _cur['arrow']

# ---------------------------------------------------------------- one frame
def piece_at(f):
    for p in EDL:
        if p['at'] <= f < p['at'] + p['n']: return p
    return None

def hblur(a, r):
    # a smooth sideways streak: each pixel the average of the r pixels either side (the picture's edges repeated, not wrapped round)
    p = np.pad(a, ((0, 0), (r + 1, r), (0, 0)), mode='edge'); c = np.cumsum(p, axis=1, dtype=np.float32)
    return (c[:, 2 * r + 1:] - c[:, :-2 * r - 1]) / (2 * r + 1)

def render(f):
    shake = 0.
    for s in SHAKES:
        if 0 <= f - s < 8: shake = max(shake, 22 * math.exp(-(f - s) / 2.2))
    dx = shake * math.sin(f * 2.7); dy = shake * math.cos(f * 3.9)
    if f < LOGO_AT:
        p = piece_at(f); t = f - p['at']; u = t / max(1, p['n'] - 1)
        z = p['z'][0] + (p['z'][1] - p['z'][0]) * u
        if p['inn'] == 'punch' and t < 6: z *= 1 + .18 * (1 - ease_out(t / 6))
        src = p['src'] + p['spd'] * t
        im = zoomed(frame_of(p['clip'], src), z * (1 + shake * .0015), dx, dy)
        a = np.asarray(im, np.float32) / 255
        # whips: the first 3 frames of a whip-in and the last 3 of the piece before it smear sideways
        nxt = piece_at(f + 3) if f + 3 < LOGO_AT else None
        wk = 0
        if p['inn'] == 'whip' and t < 3: wk = (3 - t) / 3
        if nxt is not None and nxt is not p and nxt['inn'] == 'whip': wk = max(wk, (f - (nxt['at'] - 3) + 1) / 3)
        if wk > 0: r = max(1, int(70 * wk)); a = hblur(hblur(a, r), r)
        a = grade(a)
        if p['inn'] == 'flash' and t < 5: a = a + (1 - a) * (.85 * (1 - t / 5) ** 1.5)
        if p['inn'] == 'fade' and t < 14: a = a * (t / 14) ** 1.5
    else:
        k = f - LOGO_AT; a = grade(logo_bg().copy()) * (1 - .45 * min(1, k / 6))
        if k < 4: a = a + (1 - a) * .7 * (1 - k / 4)
    base = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).convert('RGBA')
    if f < LOGO_AT:
        c = cursor_at(p['clip'], src)
        if c: base.alpha_composite(arrow(), (int((c[0] - W / 2) * z + W / 2 + dx), int((c[1] - H / 2) * z + H / 2 + dy)))
    if f >= LOGO_AT:
        L = logo_frame(f - LOGO_AT)
        if L is not None: base.alpha_composite(L, (int(dx * .5), int(dy * .5)))
    draw_titles(base, f)
    rgb = base.convert('RGB')
    if f > END - 16: rgb = Image.fromarray((np.asarray(rgb, np.float32) * ((END - f) / 16)).astype(np.uint8))
    return rgb

# ---------------------------------------------------------------- the sound
def sound(path):
    g = lambda n: S.read_wav(os.path.join(GSFX, n + '.wav'))
    M = S.Mix(END / FPS + 1); T = lambda fr: fr / FPS
    M.add(0, S.rumble(3.2, 70) * .35)                                   # a low bed under the fly-in
    M.add(T(56), S.whip(), .55); M.add(T(61), g('click') * 6, 1.)        # into the road tool: the first click
    M.add(T(84), g('snap') * 3, .8); M.add(T(84), g('click') * 5, .7)    # the curve's other end
    M.add(T(103), g('magic') * 5, 1.); M.add(T(103), g('snap') * 4, 1.)  # the road placed: sparkles
    M.add(T(104), S.impact(), .9); M.add(T(104), S.stamp(), .5)          # BUILD
    M.add(T(120), S.whoosh(.5, 400, 6000), .5); M.add(T(122), S.impact(1.2, 80, 40), .8)   # GROW
    for k in range(6): M.add(T(126 + k * 7), g('click') * 4, .5, (k % 3 - 1) * .5)        # homes popping up
    M.add(T(165), S.whoosh(.9, 200, 3000, 1, .4), .5)
    M.add(T(225) - 2.0, S.riser(2.0), .7)                               # build-up into the drop
    M.add(T(225), S.braam(), 1.); M.add(T(225), S.impact(), .9)
    for fr in (240, 255, 270): M.add(T(fr) - .12, S.whip(), .6); M.add(T(fr), S.stamp(), .55)
    M.add(T(275), S.cheer(1.6), .35)                                    # the stadium
    M.add(T(285), S.impact(1.0, 70, 40), .7)
    for k, fr in enumerate((288, 296, 301, 309, 318, 322, 331)): M.add(T(fr), g('honk' if k % 2 else 'honk2') * 5, .7, (k % 3 - 1) * .6)
    M.add(T(316), S.braam(1.6, 49), .9); M.add(T(316), g('nope') * 8, .8)   # GRIDLOCK AHEAD
    M.add(T(342), S.whip(), .6); M.add(T(350), g('click') * 6, 1.)
    M.add(T(357), g('magic') * 5, 1.); M.add(T(357), g('snap') * 4, 1.)
    M.add(T(358), S.impact(), .9)                                       # FIX IT
    M.add(T(390), S.shimmer(), .45); M.add(T(390), g('sting') * 3, .8)   # flowing again
    for fr in range(420, 525, 15): M.add(T(fr) - .1, S.whip(), .5); M.add(T(fr), S.stamp(), .45)
    M.add(T(426), g('thunderNear') * 4, 1.); M.add(T(426), S.impact(1.4, 50, 30), .6)   # lightning
    M.add(T(465), S.cheer(1.0), .3)                                     # the parade
    M.add(T(495), g('siren') * 10, .9)
    for k in range(8): M.add(T(529 + k * 5), g('coin') * 7, .8, (k % 3 - 1) * .5)      # coins
    M.add(T(527), S.impact(), .8)
    M.add(T(570), S.whoosh(1.2, 200, 2500, 1, .3), .5); M.add(T(570), S.rumble(2.5, 60), .3)
    M.add(T(586), S.stamp(), .5); M.add(T(610), S.stamp(), .55)
    M.add(T(LOGO_AT) - 1.2, S.riser(1.2), .6)
    M.add(T(LOGO_AT + 8), S.impact(2.2, 58, 30), 1.); M.add(T(LOGO_AT + 8), S.braam(2.6, 49), .8)
    M.add(T(LOGO_AT + 30), S.shimmer(1.6), .4); M.add(T(LOGO_AT + 10), g('sting') * 3, .9)
    M.write(path, END / FPS)

if __name__ == '__main__':
    fd = os.path.join(OUT, 'frames'); os.makedirs(fd, exist_ok=True)
    last = END if F1 is None else F1
    for f in range(F0, last):
        render(f).save(os.path.join(fd, f'o{f:04d}.jpg'), quality=94)
        if f % 30 == 0: print('frame', f, flush=True)
    if FRAMES_ONLY: sys.exit(0)
    sound(os.path.join(OUT, 'sfx.wav'))
    mp4 = os.path.join(OUT, 'gridlock-trailer.mp4')
    enc = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', str(FPS)]
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', os.path.join(fd, 'o%04d.jpg'), '-i', os.path.join(OUT, 'sfx.wav'), *enc, '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', mp4], check=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', os.path.join(fd, 'o%04d.jpg'), *enc, '-movflags', '+faststart', mp4.replace('.mp4', '-silent.mp4')], check=True)
    print('wrote', mp4)
