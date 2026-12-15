#!/usr/bin/env python3
"""Surface detail maps: python3 tools/textures/make_maps.py [--size 512] [names]   (needs Pillow and numpy; concrete also needs Blender)

For each surface writes assets/tex/<name>_d.jpg, one picture that holds both the bumps and the roughness, so the game
loads one file and looks up one texture where it would need two:
  red, green  the normal map's x and y (tangent space, OpenGL style: red = +u, green = +v up the picture); the shader
              works out z
  blue        the true roughness (the material's own roughness is 1)
PHOTOS: the height is worked out from a photo in assets/tex, so the bumps lie exactly on what the photo shows: its
brightness for asphalt; for brick, stone and shingle the joints are found first (thin lines that differ from both their
sides), then every brick, stone or tab gets its own height, lean and roughness. CONCRETE: real heights, made in Blender
by concrete.py (a sidewalk panel with its joints, and a plain one).
Stone and shingle are laid afresh first (RELAY): the photos have long dead-straight beds and tabs all of one width, so the
courses are stepped, or slid along and their tabs made wider and narrower. Their untouched photos are in photos/ beside
this script; the new ones are written to assets/tex/<name>.jpg together with their maps, so the two always match.
A Sobel filter turns the height into slopes. Everything wraps round, so the maps tile.
Run it again after changing a photo or a setting below, copy the average roughness it prints into DETAIL_ROUGH in draw.js,
then bump ?v (the same files come out every time, and the game reads the size from the picture itself; see CLAUDE.md) so phones fetch the new files. BLENDER=path if it isn't on the PATH.
"""
import os
import shutil
import subprocess
import sys
import tempfile
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(HERE, '..', '..', 'assets', 'tex')
RAW = os.path.join(HERE, 'photos')
LUM = [.2126, .7152, .0722]
SIZE = 512      # pixels (--size; the lengths below are in pixels of a 512 picture and scale with it)

# slope = the typical steepness wanted; rough = roughness of the high spots and of the deepest hollows (worn, clean faces
# shine a little; mortar, cracks and the gaps between stones hold dust and don't). Kept under 1: at 1 the detail is cut off
# asphalt: broad = features wider than this are stains, not relief; fine = softening against JPEG noise
# the others: feat = what tells a joint from a face; broad as above; run = how far a joint is followed along itself;
# wide = the joint's width; mend = the longest gaps closed in a joint, along a bed and up a joint between
# two units; least = the shortest upright joint kept; cut = where the joint starts and is at its full depth; again = keener
# cuts, tried in turn, for units left too big, too_big = how many times the usual (median) size that is; speck = patches smaller than this
# (pixels of a 512 picture) are dirt, not units; stub, stray (stone) = the longest one-ended upright and the biggest lone
# bit of joint taken out as marks, not joints; groove, face, lift, lean = how much the
# joint's depth, the photo's own texture on the face, each unit's height and each unit's lean count; chisel = tool marks
PHOTOS = {
    'asphalt': dict(broad=10, fine=.6, slope=.16, rough=(.64, .96)),
    'brick':   dict(feat='pale', speck=40, broad=14, run=4, wide=1.0, mend=(14, 7), least=4, again=((.08, .45), (.05, .38), (.03, .3), (.015, .22)), too_big=2.6, cut=(.15, .55), groove=1.0, face=.10, lift=.22, lean=.30, chisel=0, slope=.34, rough=(.64, .96)),
    'stone':   dict(feat='buff', speck=40, broad=34, run=6, wide=2.2, mend=(30, 24), least=20, again=None, stub=30, stray=150, cut=(.25, .76), groove=1.3, face=.30, lift=.35, lean=.7, chisel=.16, slope=.27, rough=(.60, .95)),
    'shingle': dict(feat='dark', speck=40, broad=12, run=3, wide=1.0, mend=(12, 9), least=4, again=None, cut=(.12, .7), groove=.8, face=.14, lift=.40, lean=.45, chisel=0, slope=.34, rough=(.68, .95)),
}
# laying a photo afresh. courses = how many there are up the picture (pixels of a 512 picture from here on)
# stone: step = how far a bed jumps up or down at a joint, every = about how far it runs before it does
# shingle: tabs = how many across, vary = how much their widths differ, tall = how much the courses' heights do (each course also slides along by any amount)
RELAY = {
    'stone':   dict(courses=11, step=(3.5, 7.5), every=150),
    'shingle': dict(courses=27, tabs=30, vary=.42, tall=.32),
}
# which of concrete.py's surfaces, how much its relief is exaggerated (a 1 m view never shows half a millimetre), and the
# roughness to stretch it to (None = as baked; else its 2nd percentile, average and 98th)
CONCRETE = {'walk': ('panel', 2.0, None), 'concrete': ('plain', 4.0, (.62, .77, .92))}
TILE_M = 1.5      # metres across one concrete tile


def blur(a, sx, sy=None):
    """Gaussian blur that wraps round the edges (sx across, sy up and down; pixels of a 512 picture)."""
    k = SIZE / 512; sx, sy = sx * k, (sx if sy is None else sy) * k
    fy, fx = np.meshgrid(np.fft.fftfreq(a.shape[0]), np.fft.fftfreq(a.shape[1]), indexing='ij')
    return np.fft.ifft2(np.fft.fft2(a) * np.exp(-2 * np.pi ** 2 * ((sx * fx) ** 2 + (sy * fy) ** 2))).real


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def sobel(h):
    """Slopes along +u (right) and +v (up the picture), per pixel."""
    r = lambda dy, dx: np.roll(h, (-dy, -dx), (0, 1))
    du = (r(-1, 1) + 2 * r(0, 1) + r(1, 1) - r(-1, -1) - 2 * r(0, -1) - r(1, -1)) / 8
    down = (r(1, -1) + 2 * r(1, 0) + r(1, 1) - r(-1, -1) - 2 * r(-1, 0) - r(-1, 1)) / 8
    return du, -down


def slopes(h, rms):
    """the same relief whatever the photo's contrast"""
    du, dv = sobel(h); k = rms / np.sqrt((du ** 2 + dv ** 2).mean()); return du * k, dv * k


def mend(line, length, ax):
    """close the gaps in a line no longer than length (along axis ax): spread it, then draw it back in by as much"""
    n = max(1, round(length * SIZE / 512 / 2))
    for pick in (np.maximum, np.minimum):
        a = line
        for d in range(-n, n + 1): a = pick(a, np.roll(line, d, ax))
        line = a
    return line


def drop_short(line, length):
    """take out the bits of upright line shorter than length: scratches and chips, not joints"""
    n = round(length * SIZE / 512 / 2)
    for pick in (np.minimum, np.maximum):
        a = line
        for d in range(-n, n + 1): a = pick(a, np.roll(line, d, 0))
        line = a
    return line


def joints(f, s, apart=False):
    """0 on the faces, 1 in the joints: lines that stand out from both their sides, followed along their own direction so
    they come out whole and crisp (beds run across, the joints between units up and down). Each kind is mended by itself:
    together, two joints either side of a narrow brick would run into one"""
    run, w, d = s['run'], s['wide'], max(1, round(4 * s['wide'] * SIZE / 512))
    side = lambda a, ax: .5 * (np.roll(a, d, ax) + np.roll(a, -d, ax))
    bed = blur(f, run, .8 * w) - side(blur(f, run, w), 0)
    up = blur(f, .8 * w, run * .5) - side(blur(f, w, run * .5), 1)
    along, rise = s['mend']
    bed = mend(smooth(bed, *s['cut']), along, 1); up = drop_short(mend(smooth(up * .9, *s['cut']), rise, 0), s['least'])
    return (bed, up) if apart else np.maximum(bed, up)


def all_joints(f, s):
    """the joints, then keener looks inside any unit still far too big (two bricks whose joint was too faint), each
    keener than the last and only where the one before left a unit too big; then (stone) tidied"""
    bed, up = joints(f, s, True); j = tidy(bed, up, s) if s.get('stray') else np.maximum(bed, up)
    for cut in s['again'] or ():
        n = units(j); size = np.bincount(n.ravel()); size[0] = 0
        usual = np.median(size[size > s['speck'] * (SIZE / 512) ** 2]); big = size > s['too_big'] * usual
        if not big[1:].any(): break
        j = np.where(big[n], np.maximum(j, joints(f, {**s, 'cut': cut})), j)
    return j


def patches(mask):
    """number every patch of a mask (0 = outside it; they carry on over the picture's edges)"""
    n = np.where(mask, np.arange(1, mask.size + 1).reshape(mask.shape), 0)
    while True:
        m = n
        for ax in (0, 1):
            for d in (1, -1): m = np.maximum(m, np.roll(m, d, ax))
        m = np.where(mask, m, 0)
        if (m == n).all(): break
        n = m
    return np.unique(n, return_inverse=True)[1].reshape(mask.shape)


def grow(mask, n, axes=(0, 1)):
    out = mask.copy()
    for ax in axes:
        for d in range(-n, n + 1): out = out | np.roll(mask, d, ax)
    return out


def tidy(bed, up, s):
    """stone: the marks round chipped stones that aren't joints taken out. A short upright that meets a bed at one end
    only (a stub hanging off it into a stone, shorter than stub), and a lone bit of joint that meets nothing (smaller than
    stray). The longer one-ended uprights stay: most are real joints whose other bed the photo shows faintly"""
    k = SIZE / 512; U = up >= .5; B = bed >= .5; n = patches(U); N = n.max() + 1; at = n.ravel()
    w = np.exp(2j * np.pi * np.mgrid[:SIZE, :SIZE][0] / SIZE); mid = np.bincount(at, w.real.ravel(), N) + 1j * np.bincount(at, w.imag.ravel(), N)
    oy = np.angle(w * np.conj(mid[n])) / (2 * np.pi) * SIZE      # (up and down from the upright's middle, in pixels)
    meet = grow(B, round(4 * k), (0,)) & U & ~B; top, bot = np.zeros(N, bool), np.zeros(N, bool)
    np.logical_or.at(top, n[meet & (oy < 0)], True); np.logical_or.at(bot, n[meet & (oy > 0)], True)
    lo, hi = np.full(N, 1e9), np.full(N, -1e9); np.minimum.at(lo, at, oy.ravel()); np.maximum.at(hi, at, oy.ravel())
    stub = U & ((top != bot) & (hi - lo < s['stub'] * k))[n] & (n > 0)
    j = np.maximum(bed, up * (1 - grow(stub, round(2 * k), (1,))))
    J = j >= .5; m = patches(J); size = np.bincount(m.ravel()); size[0] = 1 << 40
    lone = J & (size < s['stray'] * k * k)[m]
    return j * (1 - grow(lone, round(2 * k)))


def units(joint):
    """number every brick, stone or tab (a patch of face closed in by joints; they carry on over the picture's edges)"""
    return patches(joint < .5)      # 0 = joint


def open_photo(path):
    return np.asarray(Image.open(path).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS), float) / 255


def joint_colour(c, feat, broad):
    """how much each spot looks like a joint: mortar is paler than brick, and yellower than limestone; the gaps between
    shingles are dark"""
    lum = c @ LUM
    f = {'pale': c[..., 2] / (c[..., 0] + .05) + .35 * lum, 'buff': (c.max(2) - c.min(2)) / (lum + .1) - .25 * lum, 'dark': -lum}[feat]
    f = f - blur(f, broad); return f / f.std()


def find_lines(strength, n):
    """the n strongest places along a wrapped profile, spread about evenly, in order"""
    size = len(strength); keep = .55 * size / n; out = []
    for i in np.argsort(-strength, kind='stable'):
        if all(min(abs(i - o), size - abs(i - o)) > keep for o in out): out.append(int(i))
        if len(out) == n: break
    return np.array(sorted(out))


def sample(c, x, y):
    """the photo at fractional pixels, wrapped round (bicubic, so it stays sharp)"""
    def w(t): return (((-.5 * t + 1) * t - .5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + .5) * t, (.5 * t - .5) * t * t)
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int); wx, wy = w(x - ix), w(y - iy); out = 0
    for j in range(4):
        for i in range(4): out = out + (wy[j] * wx[i])[..., None] * c[(iy + j - 1) % SIZE, (ix + i - 1) % SIZE]
    return out


def across(row):
    """one row of numbers as a field the size of the picture, the same at every height"""
    return np.broadcast_to(row, (SIZE, SIZE)).astype(float)


def joints_above(j, top, bed, count):
    """the clearest upright joints in the course between two beds: where along it they stand"""
    edge = round(9 * SIZE / 512); course = j[np.arange(top + edge, bed - edge) % SIZE].mean(0)      # (the middle of the course, clear of both beds)
    wrapped = np.r_[course[-4:], course, course[:4]]
    return find_lines(np.convolve(wrapped, np.ones(9) / 9, 'valid'), count)


def bed_steps(ups, step, rng):
    """how far a bed moves at every spot along it: up from one of the joints to the next, then down, and so on"""
    sign = rng.choice([-1, 1]); move = np.zeros(SIZE)
    for i, start in enumerate(ups):
        last = i == len(ups) - 1; end = ups[0] + SIZE if last else ups[i + 1]
        height = rng.uniform(*step) * SIZE / 512
        move[np.arange(start, end) % SIZE] = sign * height * (1 if i % 2 else -1)
    return blur(move[None].repeat(4, 0), 2.2, 0)[0]      # (a short slope at the jump, not a tear)


def follow_beds(beds, move):
    """for every spot, the height in the old picture that belongs there: the beds where they moved to, and the rows in
    between stretched or squeezed to fit"""
    ends = lambda a, d: np.concatenate([a[-2:] - d, a, a[:2] + d])      # (two more beds past each edge: the picture repeats)
    was = ends(beds, SIZE); now = was[:, None] + ends(move, 0); rows = np.arange(SIZE)
    return np.stack([np.interp(rows, now[:, x], was) for x in range(SIZE)], axis=1)


def step_beds(c, s, lay, rng):
    """stone: every bed jumps up or down a little at some of the joints above it, so no bed runs straight for long and the
    stones differ in height"""
    j = joints(joint_colour(c, s['feat'], s['broad']), s)
    beds = find_lines(blur(j, 3, 2).mean(1), lay['courses']); tops = np.r_[beds[-1] - SIZE, beds[:-1]]
    count = max(2, round(512 / lay['every']))
    move = np.array([bed_steps(joints_above(j, top, bed, count), lay['step'], rng) for top, bed in zip(tops, beds)])
    return np.clip(sample(c, across(np.arange(SIZE)), follow_beds(beds, move)), 0, 1)


def uneven(n, vary, rng):
    """n pieces of uneven size that fill 0 .. 1: where each begins, and the end of the last"""
    size = 1 + vary * rng.uniform(-1, 1, n); return np.r_[0, np.cumsum(size)] / size.sum()


def uneven_rows(cuts, vary, rng):
    """the courses' heights made uneven: for every row of the new picture, which course it is in and the old row it shows"""
    n = len(cuts); old = np.r_[cuts, cuts[0] + SIZE]; new = cuts[0] + uneven(n, vary, rng) * SIZE
    rows = np.arange(SIZE); rows = np.where(rows < cuts[0], rows + SIZE, rows)      # (the last course carries on over the edge)
    return np.searchsorted(new, rows, side='right') - 1, np.interp(rows, new, old)


def uneven_tabs(tabs, vary, rng):
    """one course slid along by any amount, its tabs stretched and squeezed: the old column for every new one"""
    even = np.linspace(0, 1, tabs + 1)
    return (np.interp(np.arange(SIZE) / SIZE, uneven(tabs, vary, rng), even) + rng.uniform()) * SIZE


def slide_courses(c, s, lay, rng):
    """shingle: every course of its own height, slid along by its own amount, its tabs uneven. Light and dark stains stay
    where they were (moved along with the courses they'd turn into stripes)"""
    stain = np.dstack([blur(c[..., i], 22) for i in range(3)]); flat = c / np.maximum(stain, .02)
    shadow = blur(-(c @ LUM), 1, .8).mean(1); cuts = find_lines(shadow, lay['courses'])      # (a course ends in the dark line under its tabs)
    course, y = uneven_rows(cuts, lay['tall'], rng)
    x = np.array([uneven_tabs(lay['tabs'], lay['vary'], rng) for _ in cuts])[course]
    return np.clip(sample(flat, x, across(y[:, None])) * stain, 0, 1)


def lay_afresh(name, s):
    """the photo as the game shows it: for stone and shingle, the untouched one laid in a new pattern and saved"""
    if name not in RELAY: return open_photo(os.path.join(TEX, name + '.jpg'))
    c = open_photo(os.path.join(RAW, name + '.jpg')); rng = np.random.default_rng(61)
    c = {'stone': step_beds, 'shingle': slide_courses}[name](c, s, RELAY[name], rng)
    Image.fromarray(np.round(c * 255).astype(np.uint8)).save(os.path.join(TEX, name + '.jpg'), quality=82, optimize=True, progressive=True)
    return c


def fine_grain(lum, fine, broad):
    """the photo's own light and dark, without its noise and its stains"""
    g = blur(lum, fine) - blur(lum, broad); return np.clip(g / g.std(), -2.5, 2.5)


def measure(n):
    """for every spot: where it is in its own unit (x and y from the unit's middle, the short way round, as shares of the
    picture), how big that unit is (pixels of a 512 picture), and whether it may lean"""
    N = n.max() + 1; at = n.ravel(); y, x = np.mgrid[:SIZE, :SIZE] / SIZE
    def off(v):
        w = np.exp(2j * np.pi * v); mid = np.bincount(at, w.real.ravel(), N) + 1j * np.bincount(at, w.imag.ravel(), N)
        return np.angle(w * np.conj(mid[n])) / (2 * np.pi)
    ox, oy = off(x), off(y); far = np.zeros(N); np.maximum.at(far, at, np.maximum(abs(ox), abs(oy)).ravel())
    return ox, oy, np.bincount(at, minlength=N)[n] / (SIZE / 512) ** 2, far[n] < .3      # (stones whose joints were missed may reach round the picture: a lean would tear)


def tool_marks(shape, R, rng):
    """short chisel strokes, every stone dressed at its own angle and more or less deeply"""
    y, x = np.mgrid[:SIZE, :SIZE] / SIZE; turn = R() * 1.2; a = x * np.cos(turn) + y * np.sin(turn)
    wob = blur(rng.standard_normal(shape), 5); wob /= wob.std()
    return (.6 + .6 * R()) * np.sin(2 * np.pi * a * 52 + wob * 1.6 + 6 * R()) * smooth(blur(rng.standard_normal(shape), 9) * 30, -.6, .8)


def rough_ground(lum, s):
    """asphalt: no units, just grains and cracks"""
    h = fine_grain(lum, s['fine'], s['broad']); lo, hi = s['rough']
    # the darkest grains and cracks are dullest; eased toward both ends, so nothing is cut off flat
    return *slopes(h, s['slope']), lo + (hi - lo) * (.5 - .5 * np.tanh(h * .9))


def laid_units(c, s):
    """brick, stone, shingle: joints cut in, and every unit with its own height, lean, tool marks and shine"""
    lum = c @ LUM; j = all_joints(joint_colour(c, s['feat'], s['broad']), s); n = units(j)
    rng = np.random.default_rng(59); R = lambda: rng.uniform(-1, 1, n.max() + 1)[n]      # a number of its own for each unit
    ox, oy, size, leans = measure(n); whole = blur(((size > s['speck']) & (n > 0)).astype(float), .7)      # (specks aren't bricks)
    grain = fine_grain(lum, .7, s['broad'])
    h = s['face'] * grain - s['groove'] * j + whole * (s['lift'] * R() + s['lean'] * 12 * leans * (ox * R() * .5 + oy * R()))
    if s['chisel']: h += whole * s['chisel'] * tool_marks(lum.shape, R, rng)
    r = (.30 - .10 * grain + .20 * whole * R()) * (1 - j) + .95 * j; lo, hi = s['rough']
    return *slopes(blur(h, .5), s['slope']), lo + (hi - lo) * np.clip(r, 0, 1)


def from_photo(name, s):
    c = lay_afresh(name, s)
    return laid_units(c, s) if 'feat' in s else rough_ground(c @ LUM, s)


def from_blender(names):
    exe = os.environ.get('BLENDER') or shutil.which('blender') or os.path.expanduser('~/.local/bin/blender')
    if not os.path.exists(exe):
        print('no Blender here: the concrete maps are left as they are'); return {}
    with tempfile.TemporaryDirectory() as d:
        f = os.path.join(d, 'concrete.npz')
        subprocess.run([exe, '-b', '--factory-startup', '--python-exit-code', '1', '-P', os.path.join(HERE, 'concrete.py'), '--', f, str(SIZE)], check=True, stdout=subprocess.DEVNULL)
        z = np.load(f); z = {k: z[k][::-1].astype(float) for k in z.files}      # (Blender's first row is the bottom one)
    out = {}
    for n in names:
        src, lift, span = CONCRETE[n]; du, dv = sobel(z[src + '_h']); k = lift / (TILE_M / SIZE); r = z[src + '_r']
        if span:      # each side of the average stretched by itself, so the average stays put
            p, avg, q = np.percentile(r, 2), r.mean(), np.percentile(r, 98); r = span[1] + np.where(r < avg, (r - avg) / (avg - p) * (span[1] - span[0]), (r - avg) / (q - avg) * (span[2] - span[1]))
        out[n] = (du * k, dv * k, np.clip(r, 0, .97))
    return out


def write(name, du, dv, r):
    n = np.dstack([-du, -dv, np.ones_like(du)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    f = os.path.join(TEX, name + '_d.jpg')
    Image.fromarray(np.round(np.dstack([n[:, :, 0] * .5 + .5, n[:, :, 1] * .5 + .5, r]) * 255).astype(np.uint8)).save(f, quality=84, subsampling=0, optimize=True, progressive=True)
    back = np.asarray(Image.open(f), float)[:, :, 2] / 255      # (what the game will read)
    p = np.percentile(back, [2, 50, 98])
    print(f"{name:9s} {os.path.getsize(f) / 1024:4.0f} KB   slope {np.sqrt((du ** 2 + dv ** 2).mean()):.2f}   roughness {p[0]:.2f} / {p[1]:.2f} / {p[2]:.2f}   average {back.mean():.2f}   (off by {np.abs(back - r).mean():.3f})")


if __name__ == '__main__':
    want = sys.argv[1:]
    if '--size' in want: i = want.index('--size'); SIZE = int(want[i + 1]); del want[i:i + 2]
    want = want or [*PHOTOS, *CONCRETE]
    for name in want:
        if name in PHOTOS: write(name, *from_photo(name, PHOTOS[name]))
    conc = [n for n in want if n in CONCRETE]
    for name, maps in (from_blender(conc) if conc else {}).items(): write(name, *maps)
