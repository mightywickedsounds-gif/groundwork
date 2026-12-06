# Gridlock vehicles, built in Blender from code (no hand modelling): run with Blender's Python
#   python tools/blender/vehicles.py [out.glb] [--render dir] [--only car,suv]
# (with the `bpy` package installed: pip install bpy).
# Blender axes: x forward, y left, z up. The game reads the GLB with x forward, y up, z right-hand (left = -z), which is what
# Blender's glTF exporter gives (glTF z = -Blender y).
# Every vehicle is a set of objects named "<look>|<part>" (look = the game's model name). Material names tell the game what a part
# is (see MATS); wheels are objects named "<look>|wheelF..." / "<look>|wheelR..." (F = steers) so the game can spin them about their hub.
# Each look is exported twice: full detail, and "<look>@1" with fewer triangles for cars further off.
import bpy, bmesh, math, sys, os
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

# ---------- materials: name -> (base colour (linear), roughness, metallic) ----------
# paint = the car's colour (white here, tinted per car in the game); L1..L6 = lamps (1 head, 2 tail, 3/4 left/right blinker,
# 5/6 red/blue emergency lights); everything else keeps its own colour.
MATS = {
    'paint': ((1, 1, 1), .32, .3),
    'glass': ((.012, .015, .02), .04, 0),
    'trim': ((.022, .022, .025), .55, 0),      # black plastic: bumpers' lower lips, pillars, mirror arms, wipers
    'grille': ((.012, .012, .014), .5, .2),
    'rubber': ((.02, .02, .02), .9, 0),
    'alloy': ((.5, .51, .53), .28, 1),
    'chrome': ((.75, .76, .78), .1, 1),
    'dark': ((.05, .05, .055), .7, 0),        # underbody, wheel wells
    'plate': ((.8, .8, .74), .45, 0),
    'L1': ((.85, .86, .88), .05, .6),          # headlamp
    'L2': ((.42, .012, .01), .12, 0),          # tail lamp
    'L3': ((.85, .32, .02), .12, 0), 'L4': ((.85, .32, .02), .12, 0),
    'L5': ((.9, .03, .02), .2, 0), 'L6': ((.04, .12, .9), .2, 0),
    'white': ((.86, .86, .84), .4, 0),         # a work truck's box, an ambulance body (not the car's paint)
    'alu': ((.55, .56, .58), .35, .8),
    'red': ((.5, .015, .012), .3, .1),
    'yellow': ((.86, .45, .01), .35, .1),
    'rev': ((.9, .9, .9), .1, 0),
    'black': ((.012, .012, .014), .22, .25),     # the police car's black (not the car's paint)              # reversing lamp lens (white, part of the tail lamp)
}

def mat(name):
    m = bpy.data.materials.get(name)
    if m: return m
    c, r, me = MATS[name]
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = me
    if name[0] == 'L' and name[1:].isdigit():
        b.inputs['Emission Color'].default_value = (*c, 1); b.inputs['Emission Strength'].default_value = .3
    if name == 'paint':
        b.inputs['Coat Weight'].default_value = 1; b.inputs['Coat Roughness'].default_value = .05
    return m

# ---------- small maths ----------
def lerp(a, b, t): return a + (b - a) * t
def clamp(x, a=0., b=1.): return a if x < a else b if x > b else x
def smooth(t): t = clamp(t); return t * t * (3 - 2 * t)

def curve(pts):
    """monotone cubic through [(x, y), ...] sorted by x (no overshoot), flat beyond the ends"""
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]; n = len(pts)
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
    m = [d[0]] + [0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2 for i in range(1, n - 1)] + [d[-1]]
    for i in range(n - 1):
        if d[i] == 0: m[i] = m[i + 1] = 0; continue
        a, b = m[i] / d[i], m[i + 1] / d[i]; s = a * a + b * b
        if s > 9: t = 3 / math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]
    def f(x):
        if x <= xs[0]: return ys[0]
        if x >= xs[-1]: return ys[-1]
        i = 0
        while xs[i + 1] < x: i += 1
        h = xs[i + 1] - xs[i]; t = (x - xs[i]) / h
        h00 = 2 * t ** 3 - 3 * t * t + 1; h10 = t ** 3 - 2 * t * t + t; h01 = -2 * t ** 3 + 3 * t * t; h11 = t ** 3 - t * t
        return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]
    return f

# ---------- objects ----------
LOOK = 'car'
def new_obj(name, verts, faces, mats, fmat=None, smooth_shade=True):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts], [], faces)
    for m in mats: me.materials.append(mat(m))
    if fmat:
        for i, p in enumerate(me.polygons): p.material_index = fmat[i]
    for p in me.polygons: p.use_smooth = smooth_shade
    me.validate(); me.update()
    o = bpy.data.objects.new(f'{LOOK}|{name}', me); bpy.context.scene.collection.objects.link(o)
    return o

def box(name, x0, x1, y0, y1, z0, z1, m, bevel=0., segs=1):
    """axis box (Blender coords: x forward, y left, z up), optionally bevelled"""
    x0, x1 = min(x0, x1), max(x0, x1); y0, y1 = min(y0, y1), max(y0, y1); z0, z1 = min(z0, z1), max(z0, z1)
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co = Vector(((x0 + x1) / 2 + v.co.x * (x1 - x0), (y0 + y1) / 2 + v.co.y * (y1 - y0), (z0 + z1) / 2 + v.co.z * (z1 - z0)))
    if bevel > 0: bmesh.ops.bevel(bm, geom=bm.edges[:] + bm.verts[:], offset=bevel, segments=segs, affect='EDGES', profile=.5)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(mat(m))
    for p in me.polygons: p.use_smooth = bevel > 0 and segs > 1
    o = bpy.data.objects.new(f'{LOOK}|{name}', me); bpy.context.scene.collection.objects.link(o); return o

def cyl(name, p, axis, r, length, m, n=12, cap=True, r2=None):
    """cylinder centred at p along axis 'x'/'y'/'z'"""
    r2 = r if r2 is None else r2
    vs, fs = [], []
    for k in range(n):
        a = 2 * math.pi * k / n
        for s, rr in ((-1, r), (1, r2)):
            u, v = math.cos(a) * rr, math.sin(a) * rr
            d = s * length / 2
            vs.append({'x': (d, u, v), 'y': (u, d, v), 'z': (u, v, d)}[axis])
    for k in range(n):
        a, b = 2 * k, 2 * ((k + 1) % n); fs.append((a, b, b + 1, a + 1))
    if cap: fs.append(tuple(2 * k for k in range(n))[::-1]); fs.append(tuple(2 * k + 1 for k in range(n)))
    o = new_obj(name, [Vector(v) + Vector(p) for v in vs], fs, [m]); return o

def join(objs, name):
    objs = [o for o in objs if o]
    if not objs: return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.join(); objs[0].name = f'{LOOK}|{name}'; return objs[0]

# ---------- the body: one lofted surface, nose to tail ----------
# A body is described by its side view and plan view along x:
#   yb(x) bottom edge (rises over the wheels: the arches), ys(x) shoulder line, yt(x) top (hood, windscreen, roof, back glass, boot),
#   w(x) half width at the shoulder, wr(x) half width at the roof edge (tumblehome), crown = how much the roof/hood bulges.
# Each cross-section is a ring of points; faces between rings get a material from zone(x, segment).
RING = 10   # points on each half ring, bottom centre (0) to top centre (RING)
def section(B, x):
    yb, ys, yt, w, wr = B['yb'](x), B['ys'](x), B['yt'](x), B['w'](x), B['wr'](x)
    yt = max(yt, ys + .015); h = yt - ys
    tuck, sill = B.get('tuck', .9), B.get('sill', .07)
    flare = B.get('flare', lambda x: 0)(x)
    cr = B.get('crown', .03) * (1 if h > .15 else .6)
    wf = w + flare
    pts = [
        (0, yb - .01),
        (wf * tuck * .92, yb),
        (wf * (tuck + (1 - tuck) * .8), yb + sill * .6),
        (wf * .995, yb + sill + (ys - yb - sill) * .35),
        (wf, yb + sill + (ys - yb - sill) * .78),
        (w * .985, ys),                             # 5: the shoulder (window line)
        (lerp(w * .97, wr, .3), ys + h * .38),
        (lerp(w * .97, wr, .78), ys + h * .82),
        (wr, yt - min(.035, h * .1)),               # 8: roof edge
        (wr * .55, yt + cr * .75),
        (0, yt + cr),
    ]
    return pts

def loft(B, name='body'):
    xs = B['xs']; L = len(xs)
    verts, faces, fmat = [], [], []
    names = list(B['mats'])
    for x in xs:
        half = section(B, x)
        ring = [(x, 0, half[0][1])] + [(x, p[0], p[1]) for p in half[1:RING]] + [(x, 0, half[RING][1])] + [(x, -p[0], p[1]) for p in half[RING - 1:0:-1]]
        verts += ring
    n = 2 * RING   # ring size
    for i in range(L - 1):
        xm = (xs[i] + xs[i + 1]) / 2
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, a + n, b + n, b))
            seg = j if j < RING else n - 1 - j   # segment index from the bottom, same on both sides
            side = 1 if j < RING else -1
            fmat.append(names.index(B['zone'](xm, seg, side)))
    # caps: fans at the nose and tail
    for i, flip in ((0, True), (L - 1, False)):
        c = len(verts); ring = verts[i * n:(i + 1) * n]
        cx = sum(v[0] for v in ring) / n; cz = sum(v[2] for v in ring) / n
        verts.append((cx + (-.01 if flip else .01), 0, cz))
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, b, c) if flip else (b, a, c)); fmat.append(names.index(B['cap'](i == 0, j if j < RING else n - 1 - j)))
    o = new_obj(name, [Vector(v) for v in verts], faces, names, fmat)
    # loft winding: make normals point out
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
    return o

def stations(x0, x1, step, extra=()):
    """x stations nose to tail, closer at the ends where the body rounds off"""
    out = []; n = max(4, int((x1 - x0) / step))
    for k in range(n + 1):
        t = k / n; t = .5 - .5 * math.cos(math.pi * t) if True else t   # (bunched at both ends)
        out.append(lerp(x0, x1, t * .5 + (k / n) * .5))
    out += list(extra); out = sorted(set(round(v, 4) for v in out)); return out

# ---------- putting things onto the body: decals projected along an axis ----------
class Surf:
    def __init__(self, objs):
        dg = bpy.context.evaluated_depsgraph_get(); bm = bmesh.new()
        for o in objs:
            t = bmesh.new(); t.from_mesh(o.data); t.transform(o.matrix_world); me = bpy.data.meshes.new('tmp'); t.to_mesh(me); t.free(); bm.from_mesh(me); bpy.data.meshes.remove(me)
        bm.normal_update(); self.bm = bm; self.tree = BVHTree.FromBMesh(bm)
    def hit(self, p, d):
        r = self.tree.ray_cast(Vector(p) - Vector(d) * 5, Vector(d), 20)
        return r if r[0] is not None else None

def decal(S, name, outline, axis, m, off=.004, res=.03, raise_=0.):
    """a flat outline (list of 2D points in the plane across `axis`) projected onto the surface S along `axis`
    ('+x' looks at the nose from the front, '-x' the tail, '+y'/'-y' the left/right side, '-z' from above),
    lifted `off` off it (a lens or badge: raise_ makes it bulge)."""
    d = {'+x': (-1, 0, 0), '-x': (1, 0, 0), '+y': (0, -1, 0), '-y': (0, 1, 0), '-z': (0, 0, -1)}[axis]
    def to3(u, v):
        return {'+x': (9, u, v), '-x': (-9, u, v), '+y': (u, 9, v), '-y': (u, -9, v), '-z': (u, v, 9)}[axis]
    # rings inside the outline (the outline shrunk towards its centre), so the decal can follow a curved surface
    ol = []
    for k in range(len(outline)):
        p0, p1 = outline[k], outline[(k + 1) % len(outline)]
        n = max(1, min(6, int(math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / (res * 3))))
        for t in range(n): ol.append((lerp(p0[0], p1[0], t / n), lerp(p0[1], p1[1], t / n)))
    span = max(max(u for u, v in ol) - min(u for u, v in ol), max(v for u, v in ol) - min(v for u, v in ol))
    cu0 = sum(u for u, v in ol) / len(ol); cv0 = sum(v for u, v in ol) / len(ol)
    nr = max(1, min(4, int(span / (res * 4))))
    bm = bmesh.new(); rings = []
    for q in range(nr):
        f = 1 - q / nr; rings.append([bm.verts.new((cu0 + (u - cu0) * f, cv0 + (v - cv0) * f, 0)) for u, v in ol])
    c = bm.verts.new((cu0, cv0, 0)); m_ = len(ol)
    for q in range(nr - 1):
        for k in range(m_): bm.faces.new((rings[q][k], rings[q][(k + 1) % m_], rings[q + 1][(k + 1) % m_], rings[q + 1][k]))
    for k in range(m_): bm.faces.new((rings[-1][k], rings[-1][(k + 1) % m_], c))
    cu = sum(u for u, v in outline) / len(outline); cv = sum(v for u, v in outline) / len(outline)
    R = max(1e-3, max(math.hypot(u - cu, v - cv) for u, v in outline))
    hn = {}; miss = []
    for v in bm.verts:
        u, w = v.co.x, v.co.y; h = S.hit(to3(u, w), d)
        if h is None: miss.append(v); continue
        bulge = raise_ * (1 - min(1, math.hypot(u - cu, w - cv) / R) ** 2)
        n = h[1] if h[1].dot(Vector(d)) < 0 else -h[1]   # (the surface normal facing the viewer)
        v.co = h[0] + n * (off + bulge); hn[v.index] = n
    if len(miss) > len(bm.verts) * .6: bm.free(); print('  (decal missed the body:', LOOK, name, ')'); return None
    if miss:   # (the part of the outline off the body, e.g. over a wheel arch, is left out)
        bmesh.ops.delete(bm, geom=miss, context='VERTS'); bm.verts.index_update()
        hn = {v.index: n for v, n in zip(bm.verts, [hn_ for hn_ in hn.values()])}
    bm.normal_update()
    for f in bm.faces:
        n = sum((hn.get(v.index, f.normal) for v in f.verts), Vector())
        if f.normal.dot(n) < 0: f.normal_flip()
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(mat(m))
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(f'{LOOK}|{name}', me); bpy.context.scene.collection.objects.link(o); return o

def rect(u0, v0, u1, v1, r=0., n=3):
    """a rounded rectangle outline"""
    if r <= 0: return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
    out = []
    for cu, cv, a0 in ((u1 - r, v0 + r, -90), (u1 - r, v1 - r, 0), (u0 + r, v1 - r, 90), (u0 + r, v0 + r, 180)):
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n); out.append((cu + r * math.cos(a), cv + r * math.sin(a)))
    return out

# ---------- wheels ----------
def wheel(name, x, y, r, width, rim='alloy', spokes=5, side=1, hub=None):
    """a tyre (tread, rounded shoulders, sidewall) and a rim with spokes, standing at (x, y) with its axle along y.
    side = +1 left (rim face towards +y), -1 right."""
    N = 16; parts = []
    # tyre: a lathe of the cross-section (r along radius, w across)
    prof = [(r * .68, -width / 2), (r * .95, -width / 2), (r, -width * .3), (r, width * .3), (r * .95, width / 2), (r * .68, width / 2)]
    vs, fs = [], []
    for k in range(N):
        a = 2 * math.pi * k / N
        for rr, ww in prof: vs.append((x + rr * math.cos(a), y + ww, r + rr * math.sin(a)))
    P = len(prof)
    for k in range(N):
        for q in range(P - 1):
            a0, a1 = k * P + q, ((k + 1) % N) * P + q
            fs.append((a0, a1, a1 + 1, a0 + 1))
    parts.append(new_obj(name + 't', [Vector(v) for v in vs], fs, ['rubber']))
    # rim: a dished face with spokes, on the outer side only (the inner side is never seen)
    rr = r * .66; face = y + side * (width / 2 - .012)
    vs, fs, fm = [], [], []
    M = spokes * 4; ringR = [rr * .2, rr * .32, rr * .86, rr]
    for k in range(M):
        a = 2 * math.pi * (k + .5) / M
        for q, R0 in enumerate(ringR):
            dip = [-.01, -.0, -.035, -.005][q] * side
            vs.append((x + R0 * math.cos(a), face + dip, r + R0 * math.sin(a)))
    c = len(vs); vs.append((x, face + side * .012, r))
    for k in range(M):
        k2 = (k + 1) % M
        spoke = (k % 4) in (0, 3) if spokes else True
        for q in range(3):
            a0, a1 = k * 4 + q, k2 * 4 + q
            fs.append((a0, a1, a1 + 1, a0 + 1) if side > 0 else (a0 + 1, a1 + 1, a1, a0))
            fm.append(0 if (q != 1 or spoke) else 1)
        fs.append((k * 4, c, k2 * 4) if side > 0 else (k2 * 4, c, k * 4)); fm.append(0)
    # the barrel behind the spokes (dark: the brake disc and the inside of the wheel)
    b0 = len(vs)
    for k in range(M):
        a = 2 * math.pi * (k + .5) / M
        vs.append((x + rr * math.cos(a), face - side * .02, r + rr * math.sin(a)))
    cb = len(vs); vs.append((x, face - side * .05, r))
    for k in range(M):
        k2 = (k + 1) % M; fs.append((b0 + k, cb, b0 + k2) if side > 0 else (b0 + k2, cb, b0 + k)); fm.append(1)
    parts.append(new_obj(name + 'r', [Vector(v) for v in vs], fs, [rim, 'dark'], fm))
    return join(parts, name)

# ---------- helpers for typical pieces ----------
def mirror_pair(fn):
    return [fn(1), fn(-1)]

def door_mirror(x, z, y, side, m='paint'):
    """a car door mirror: a rounded housing on a short arm"""
    o1 = box(f'mirror{side}', x - .07, x + .07, y + side * .05, y + side * .23, z - .06, z + .07, m, bevel=.03, segs=2)
    o2 = box(f'mglass{side}', x - .075, x - .068, y + side * .07, y + side * .21, z - .04, z + .05, 'glass')
    o3 = box(f'marm{side}', x - .03, x + .05, y - side * .02, y + side * .07, z - .04, z + .0, 'trim')
    return [o1, o2, o3]

def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for m in list(bpy.data.materials): bpy.data.materials.remove(m)

# ======================================================================
# passenger cars from one recipe: a body (side view + plan view), glass zones, lamps, wheels
# ======================================================================
def passenger(look, P):
    global LOOK; LOOK = look
    L, W, h = P['L'], P['W'], P['L'] / 2
    r, xf, xr = P['r'], P['xf'], P['xr']
    ar = r + .05   # arch radius
    sill = P['sill']
    def yb(x):
        y = sill
        for xc in (xf, xr):
            dx = abs(x - xc)
            if dx < ar: y = max(y, r + math.sqrt(ar * ar - dx * dx) * .98)
        # the bumpers' lower edges ride up towards the ends
        y = max(y, sill + .14 * smooth((x - (h - .35)) / .35) + .1 * smooth((-x - (h - .3)) / .3))
        return y
    B = dict(P['body'])
    B['yb'] = yb
    B['xs'] = stations(-h, h, P.get('step', .12), [xf - ar, xf + ar, xr - ar, xr + ar, xf, xr] + P.get('xs', []))
    Z = P['zones']   # x where the windscreen starts/ends, roof, back glass, side glass span, B pillar
    BM = P.get('bodym', 'paint')
    def zone(x, seg, side):
        r = zone0(x, seg, side)
        if r != 'paint': return r
        if 'doors' in P and 2 <= seg <= 5 and P['doors'][0] < x < P['doors'][1]: return 'white'
        if 'roofw' in P and seg >= 8 and P['roofw'][0] < x < P['roofw'][1]: return 'white'
        return BM
    def zone0(x, seg, side):
        if seg <= 4: return 'paint'
        if seg == 5: return 'paint'
        if seg in (6, 7):   # the side glass band
            if Z['side'][0] < x < Z['side'][1] and not any(abs(x - b) < .045 for b in Z['pill']): return 'glass'
            if Z['side'][0] - .08 < x < Z['side'][1] + .08: return 'trim'
            return 'paint'
        # top: windscreen, roof, back glass
        if Z['ws'][0] < x < Z['ws'][1] or Z['bg'][0] < x < Z['bg'][1]: return 'glass' if seg == 9 or (seg == 8 and P.get('wrap', True)) else 'paint'
        return 'paint'
    def cap(front, seg): return BM
    B['zone'] = zone; B['cap'] = cap; B['mats'] = ['paint', 'glass', 'trim', 'dark', 'white', 'black']
    body = loft(B)
    S = Surf([body])
    parts = [body]
    sy = W / 2
    # wheels
    for x, f in ((xf, 'F'), (xr, 'R')):
        for side in (1, -1):
            parts.append(wheel(f'wheel{f}{"L" if side > 0 else "R"}', x, side * (sy - P.get('tin', .13)), r, P.get('tw', .225), side=side))
    # wheel wells and the floor pan (dark), seen through the arches
    parts.append(box('pan', xr - ar - .1, xf + ar + .1, -sy + .32, sy - .32, .16, sill + .25, 'dark'))
    for x in (xf, xr): parts.append(cyl('well', (x, 0, r), 'y', ar - .01, W - .14, 'dark', n=14))
    # lamps on the nose and tail
    lam = P['lamps']
    for side in (1, -1):
        s = side
        hy0, hy1, hz0, hz1 = lam['head']
        parts.append(decal(S, f'head{s}', [(s * a, b) for a, b in rect(hy0, hz0, hy1, hz1, .03)][::s], '+x', 'L1', raise_=.01))
        ty0, ty1, tz0, tz1 = lam['tail']
        parts.append(decal(S, f'blf{s}', [(s * a, b) for a, b in rect(hy1 - .005, hz0 + .01, hy1 + .07, hz1 - .015, .01)][::s], '+x', 'L3' if s > 0 else 'L4'))
        if P.get('rear', True): parts.append(decal(S, f'tail{s}', [(s * a, b) for a, b in rect(ty0, tz0, ty1, tz1, .025)][::s], '-x', 'L2', raise_=.008))
        # blinkers: amber at the outer end of the head lamp, the outer part of the tail lamp
        if P.get('rear', True): parts.append(decal(S, f'blr{s}', [(s * a, b) for a, b in rect(ty1 - .1, tz0, ty1, tz0 + (tz1 - tz0) * .45, .01)][::s], '-x', 'L3' if s > 0 else 'L4', off=.006))
        # reversing lamp: inner corner of the tail lamp
        if P.get('rear', True): parts.append(decal(S, f'rev{s}', [(s * a, b) for a, b in rect(ty0, tz0, ty0 + .09, tz0 + (tz1 - tz0) * .5, .01)][::s], '-x', 'rev', off=.006))
        # side markers / repeaters, door handles
        for hx in P['handles']:
            parts.append(decal(S, f'hdl{s}{hx}', [(a, b) for a, b in rect(hx - .09, P['hz'] - .018, hx + .09, P['hz'] + .018, .015)][::s], '+y' if s > 0 else '-y', 'chrome' if P.get('chromeh') else 'paint', off=.012))
    # grille, lower intake, plates
    gy, gz0, gz1 = lam['grille']
    parts.append(decal(S, 'grille', rect(-gy, gz0, gy, gz1, .04), '+x', 'grille', off=.003))
    iy, iz0, iz1 = lam['intake']
    parts.append(decal(S, 'intake', rect(-iy, iz0, iy, iz1, .03), '+x', 'grille', off=.003))
    pz = lam['plateF']; parts.append(decal(S, 'plateF', rect(-.26, pz - .065, .26, pz + .065, .01), '+x', 'plate', off=.012))
    if P.get('rear', True): pz = lam['plateR']; parts.append(decal(S, 'plateR', rect(-.26, pz - .065, .26, pz + .065, .01)[::-1], '-x', 'plate', off=.012))
    # black lower bumper lips
    parts.append(decal(S, 'lipF', rect(-sy * .95, P['lip'][0] - .05, sy * .95, P['lip'][0] + .03, .02), '+x', 'trim', off=.002))
    if P.get('rear', True): parts.append(decal(S, 'lipR', rect(-sy * .95, P['lip'][1] - .05, sy * .95, P['lip'][1] + .03, .02)[::-1], '-x', 'trim', off=.002))
    # door seams and sill: thin dark lines on both sides
    for s in (1, -1):
        for sx in P['seams']:
            parts.append(decal(S, f'seam{s}{sx}', [(a, b) for a, b in rect(sx - .006, P['seamz'][0], sx + .006, P['seamz'][1])][::s], '+y' if s > 0 else '-y', 'dark', off=.0015, res=.08))
    # mirrors
    mx, mz = P['mirror']
    for s in (1, -1):
        y = S.hit((mx, s * 3, mz), (0, -s, 0)); y = y[0].y if y else s * sy
        parts += door_mirror(mx, mz, y, s, P.get('mirrorm', 'paint'))
    # wipers
    wx, wz = P['wiper']
    for wy in (-.35, .3):
        parts.append(box('wiper', wx - .012, wx + .012, wy - .32, wy + .32, wz, wz + .015, 'trim'))
    for f in P.get('extra', []): parts += f(S) or []
    parts = [o for o in parts if o]
    if BM != 'paint':   # (handles, mirrors, bed sides... in the body's own colour)
        for o in parts:
            for k, m in enumerate(o.data.materials):
                if m.name == 'paint': o.data.materials[k] = mat(BM)
    return parts

# ---- the recipes ----
def sedan_recipe():
    L, W = 4.6, 1.82; h = L / 2
    return dict(L=L, W=W, r=.34, xf=1.38, xr=-1.4, sill=.3,
        body=dict(
            ys=curve([(-h, .86), (-h + .25, .93), (-1.2, .97), (0, .95), (1.1, .9), (h - .4, .82), (h, .62)]),
            yt=curve([(-h, .89), (-h + .25, .99), (-1.45, 1.03), (-1.2, 1.1), (-.72, 1.38), (-.4, 1.43), (.3, 1.44), (.62, 1.36), (1.1, 1.0), (h - .55, .9), (h - .15, .83), (h, .66)]),
            w=curve([(-h, .66), (-h + .12, .82), (-h + .45, .895), (0, .91), (h - .55, .9), (h - .15, .8), (h, .6)]),
            wr=curve([(-h, .6), (-1.5, .66), (-1.1, .7), (0, .72), (.6, .7), (1.1, .74), (h - .3, .78), (h, .58)]),
            crown=.045, tuck=.88, sill=.08),
        zones=dict(ws=(.42, 1.08), bg=(-1.24, -.6), side=(-1.12, .86), pill=[-.12]),
        lamps=dict(head=(.42, .8, .66, .78), tail=(.42, .82, .82, .93), grille=(.32, .5, .64), intake=(.55, .3, .44), plateF=.42, plateR=.62),
        lip=(.36, .38), handles=[.38, -.62], hz=.9, seams=[.92, -.12, -1.12], seamz=(.42, .93),
        mirror=(.82, .99), wiper=(1.08, .99))

def hatch_recipe():
    L, W = 4.2, 1.78; h = L / 2
    return dict(L=L, W=W, r=.32, xf=1.28, xr=-1.3, sill=.3,
        body=dict(
            ys=curve([(-h, .9), (-h + .2, .96), (-1.2, .98), (0, .96), (1.0, .91), (h - .35, .83), (h, .64)]),
            yt=curve([(-h, .96), (-h + .06, 1.1), (-h + .2, 1.36), (-h + .45, 1.43), (.2, 1.46), (.55, 1.36), (.95, 1.0), (h - .45, .9), (h - .12, .84), (h, .68)]),
            w=curve([(-h, .7), (-h + .12, .84), (-h + .4, .885), (0, .89), (h - .5, .88), (h - .12, .78), (h, .6)]),
            wr=curve([(-h, .6), (-h + .25, .68), (-1.2, .71), (0, .72), (.6, .7), (1.0, .74), (h - .3, .78), (h, .58)]),
            crown=.04, tuck=.88, sill=.08),
        zones=dict(ws=(.32, .94), bg=(-h + .04, -h + .32), side=(-1.62, .76), pill=[-.28, -1.25]),
        lamps=dict(head=(.42, .78, .68, .79), tail=(.5, .82, .9, 1.12), grille=(.3, .5, .64), intake=(.5, .3, .44), plateF=.42, plateR=.62),
        lip=(.36, .38), handles=[.3, -.68], hz=.92, seams=[.82, -.26, -1.3], seamz=(.42, .95),
        mirror=(.72, 1.0), wiper=(.95, .99))

def suv_recipe(police=False):
    L, W = (4.95, 2.0) if police else (4.85, 1.96); h = L / 2
    def extra(S):
        out = []
        if not police:   # roof rails
            for s in (1, -1): out.append(box('rail', -1.5, .5, s * .62 - .025, s * .62 + .025, 1.76, 1.8, 'trim', bevel=.01))
        return out
    return dict(L=L, W=W, r=.39, xf=1.45, xr=-1.5, sill=.4,
        body=dict(
            ys=curve([(-h, 1.06), (-h + .2, 1.12), (-1.2, 1.14), (0, 1.12), (1.2, 1.08), (h - .4, 1.0), (h, .82)]),
            yt=curve([(-h, 1.16), (-h + .07, 1.3), (-h + .18, 1.68), (-h + .4, 1.74), (.4, 1.75), (.7, 1.66), (1.18, 1.2), (h - .5, 1.1), (h - .12, 1.04), (h, .86)]),
            w=curve([(-h, .78), (-h + .1, .93), (-h + .4, .97), (0, .98), (h - .5, .97), (h - .12, .9), (h, .7)]),
            wr=curve([(-h, .68), (-h + .25, .8), (-1.2, .82), (0, .83), (.7, .8), (1.2, .86), (h - .3, .88), (h, .66)]),
            crown=.035, tuck=.9, sill=.1),
        zones=dict(ws=(.62, 1.16), bg=(-h + .08, -h + .4), side=(-2.06, 1.0), pill=[.05, -1.2]),
        lamps=dict(head=(.48, .86, .86, .98), tail=(.56, .9, 1.1, 1.32), grille=(.42, .58, .82), intake=(.62, .42, .55), plateF=.52, plateR=.78),
        lip=(.46, .5), handles=[.45, -.75], hz=1.12, seams=[1.06, .05, -1.2], seamz=(.52, 1.12),
        mirror=(.98, 1.25), wiper=(1.15, 1.2), extra=[extra], chromeh=not police)

def pickup_recipe():
    L, W = 5.3, 2.0; h = L / 2
    # the cab and hood are one body that ends behind the cab; the bed is a box behind it
    xe = -.6
    def extra(S):
        out = []
        bx0, bx1 = -h, xe - .04; yb0, yb1 = .62, 1.22
        # bed sides, tailgate, floor, wheel tubs
        xr, ar = -1.75, .5
        for s in (1, -1):
            out.append(box('bedside', bx0 + .04, xr - ar, s * (.97) - .05, s * .97 + .05, yb0, yb1, 'paint', bevel=.02, segs=2))
            out.append(box('bedside', xr + ar, bx1, s * (.97) - .05, s * .97 + .05, yb0, yb1, 'paint', bevel=.02, segs=2))
            out.append(box('bedside', xr - ar - .02, xr + ar + .02, s * (.97) - .05, s * .97 + .05, .93, yb1, 'paint', bevel=.02, segs=2))
            out.append(cyl('rarch', (xr, s * .66, .41), 'y', .49, .1, 'dark', n=16))
            out.append(box('bedcap', bx0 + .04, bx1, s * .955 - .05, s * .955 + .05, yb1, yb1 + .025, 'trim'))
        out.append(box('gate', bx0, bx0 + .07, -.99, .99, yb0 - .04, yb1, 'paint', bevel=.02, segs=2))
        out.append(box('bedfloor', bx0 + .06, bx1, -.92, .92, .78, .8, 'dark'))
        out.append(box('bedfront', bx1 - .05, bx1, -.98, .98, .78, yb1, 'paint'))
        for s in (1, -1):
            out.append(box(f'tail{s}', bx0 - .015, bx0 + .03, s * .95 - .07, s * .95 + .07, .92, 1.18, 'L2'))
            out.append(box(f'blr{s}', bx0 - .016, bx0 + .03, s * .95 - .07, s * .95 + .07, .86, .92, 'L3' if s > 0 else 'L4'))
        out.append(box('plateR', bx0 - .02, bx0, -.26, .26, .6, .73, 'plate'))
        out.append(box('bumperR', bx0 - .12, bx0 + .05, -1, 1, .48, .62, 'chrome', bevel=.02, segs=2))
        out.append(box('bumperF', h - .1, h + .05, -1, 1, .48, .68, 'chrome', bevel=.03, segs=2))
        return out
    P = dict(L=L, W=W, r=.41, xf=1.7, xr=-1.75, sill=.45,
        body=dict(
            ys=curve([(xe, 1.18), (0, 1.2), (1.2, 1.2), (h - .35, 1.15), (h, 1.0)]),
            yt=curve([(xe - .02, 1.22), (xe + .03, 1.8), (xe + .2, 1.85), (.45, 1.86), (.75, 1.8), (1.15, 1.3), (h - .6, 1.25), (h - .12, 1.2), (h, 1.02)]),
            w=curve([(xe, .99), (0, 1.0), (h - .5, 1.0), (h - .12, .96), (h, .84)]),
            wr=curve([(xe, .82), (xe + .2, .84), (0, .85), (.75, .83), (1.15, .9), (h - .3, .92), (h, .8)]),
            crown=.03, tuck=.92, sill=.1),
        zones=dict(ws=(.78, 1.14), bg=(xe - .1, xe + .02), side=(xe + .07, 1.05), pill=[.15]),
        lamps=dict(head=(.5, .9, .98, 1.12), tail=(2, 2.01, 0, .01), grille=(.48, .72, 1.08), intake=(.4, .55, .66), plateF=.75, plateR=.4),
        lip=(.52, .4), handles=[.62, -.3], hz=1.2, seams=[1.1, .15, -.52], seamz=(.6, 1.18),
        mirror=(.98, 1.38), wiper=(1.14, 1.28), extra=[extra], chromeh=True, rear=False)
    P['xs'] = [xe, xe + .02]
    return P

def build_pickup():
    """the pickup's body is the cab + hood only (it stops at xe); trim the loft there"""
    P = pickup_recipe(); h = P['L'] / 2; xe = -.6
    P['body'] = dict(P['body'])
    global LOOK
    # the loft runs from xe to the nose: shift stations
    parts = passenger_trim('pickup', P, xe)
    return parts

def passenger_trim(look, P, x_end):
    """like passenger() but the body runs from x_end to the nose (the pickup's cab), the rest is built in extra()"""
    h = P['L'] / 2
    orig = stations
    def st(x0, x1, step, extra=()): return orig(x_end, x1, step, [e for e in extra if e > x_end])
    globals()['stations'] = st
    try: return passenger(look, P)
    finally: globals()['stations'] = orig

def police_extra(S):
    out = []
    # white front doors (the car is black: paint is tinted per car, so the doors are their own decal), light bar, push bar
    out.append(box('lbar', -.22, .14, -.72, .72, 1.79, 1.86, 'trim', bevel=.02, segs=2))
    for s in (1, -1): out.append(box(f'lbar{s}', -.2, .12, s * .06, s * .7, 1.84, 1.93, 'L5' if s > 0 else 'L6', bevel=.025, segs=2))
    for z in (.55, .9):
        out.append(box('push', 2.5, 2.56, -.62, .62, z - .03, z + .03, 'trim', bevel=.01))
    for s in (1, -1): out.append(box('pushv', 2.5, 2.56, s * .45 - .04, s * .45 + .04, .45, 1.0, 'trim', bevel=.01))
    out.append(cyl('spot', (.9, .97, 1.2), 'x', .06, .14, 'chrome', n=10))
    return out

# ======================================================================
# work vehicles: boxier, built from a lofted cab and boxes
# ======================================================================
def cab_body(look, L, W, xb, prof, zones, sill, extra_xs=()):
    """a cab (van, truck, ambulance, bus front) lofted from xb (its back) to the nose"""
    global LOOK; LOOK = look
    h = L / 2
    B = dict(prof); B['xs'] = stations(xb, h, .14, list(extra_xs))
    def zone(x, seg, side):
        if seg in (6, 7) and zones['side'][0] < x < zones['side'][1]: return 'glass'
        if seg >= 8 and zones['ws'][0] < x < zones['ws'][1]: return 'glass'
        return 'paint'
    B['zone'] = zone; B['cap'] = lambda f, s: 'paint'; B['mats'] = ['paint', 'glass']
    return loft(B, 'cab')

def big_mirrors(x, z, y):
    out = []
    for s in (1, -1):
        out.append(box(f'marm{s}', x - .03, x + .03, s * y, s * (y + .32), z + .28, z + .32, 'trim'))
        out.append(box(f'marm2{s}', x - .03, x + .03, s * y, s * (y + .32), z - .22, z - .18, 'trim'))
        out.append(box(f'mhead{s}', x - .06, x + .05, s * (y + .3) - .09, s * (y + .3) + .09, z - .3, z + .36, 'trim', bevel=.02, segs=2))
        out.append(box(f'mglass{s}', x - .075, x - .06, s * (y + .3) - .07, s * (y + .3) + .07, z - .26, z + .32, 'glass'))
    return out

def wheels_at(xs, sy, r, tw=.26, dual=()):
    out = []
    for k, x in enumerate(xs):
        f = 'F' if k == 0 else 'R'
        for s in (1, -1):
            out.append(wheel(f'wheel{f}{k}{"L" if s > 0 else "R"}', x, s * (sy - tw / 2 - .02), r, tw, side=s, rim='alloy' if r < .45 else 'chrome'))
    return out

def lamp_boxes(xf, xr, y, zh, zt, wl=.3, hl=.16, rear=True):
    out = []
    for s in (1, -1):
        out.append(box(f'head{s}', xf - .03, xf + .015, s * y - wl / 2, s * y + wl / 2, zh - hl / 2, zh + hl / 2, 'L1', bevel=.02, segs=2))
        out.append(box(f'blf{s}', xf - .03, xf + .012, s * (y + wl / 2 + .06) - .05, s * (y + wl / 2 + .06) + .05, zh - .05, zh + .05, 'L3' if s > 0 else 'L4'))
        if rear:
            out.append(box(f'tail{s}', xr - .015, xr + .03, s * y - .1, s * y + .1, zt - .16, zt + .16, 'L2'))
            out.append(box(f'blr{s}', xr - .016, xr + .03, s * y - .1, s * y + .1, zt + .17, zt + .27, 'L3' if s > 0 else 'L4'))
            out.append(box(f'rev{s}', xr - .016, xr + .03, s * y - .1, s * y + .1, zt - .27, zt - .17, 'rev'))
    return out

def van():
    global LOOK; LOOK = 'van'
    L, W = 5.6, 2.05; h = L / 2
    parts = []
    # the whole van is one loft: low nose, sloping windscreen, then a tall box to the back
    B = dict(ys=curve([(-h, 1.12), (h - 1.25, 1.12), (h - .6, 1.08), (h - .15, 1.0), (h, .9)]),
             yt=curve([(-h, 2.4), (-h + .06, 2.44), (h - 1.45, 2.46), (h - 1.2, 2.38), (h - .65, 1.35), (h - .3, 1.24), (h, 1.0)]),
             w=curve([(-h, .98), (-h + .1, 1.02), (h - .6, 1.02), (h - .12, .97), (h, .82)]),
             wr=curve([(-h, .92), (-h + .1, .97), (h - 1.4, .97), (h - .6, .95), (h, .8)]),
             crown=.04, tuck=.94, sill=.08)
    r, xf, xr, ar = .37, 1.75, -1.85, .43
    def yb(x):
        y = .42
        for xc in (xf, xr):
            dx = abs(x - xc)
            if dx < ar: y = max(y, r + math.sqrt(ar * ar - dx * dx))
        return max(y, .42 + .12 * smooth((x - (h - .3)) / .3))
    B['yb'] = yb; B['xs'] = stations(-h, h, .14, [xf - ar, xf + ar, xr - ar, xr + ar, xf, xr])
    def zone(x, seg, side):
        if seg in (6, 7) and h - 1.5 < x < h - .66: return 'glass'
        if seg in (6, 7) and -h + .15 < x < h - 1.6 and side < 0 and x < 0: return 'paint'
        if seg >= 8 and h - 1.18 < x < h - .66: return 'glass'
        if seg == 9 and h - 1.25 < x < h - .62: return 'glass'
        return 'paint'
    B['zone'] = zone; B['cap'] = lambda f, s: 'paint'; B['mats'] = ['paint', 'glass', 'dark']
    body = loft(B); parts.append(body); S = Surf([body])
    parts += wheels_at([xf, xr], W / 2, r, .23)
    parts.append(box('pan', xr - .6, xf + .6, -.7, .7, .16, .6, 'dark'))
    for x in (xf, xr): parts.append(cyl('well', (x, 0, r), 'y', ar - .01, W - .14, 'dark', n=14))
    for s in (1, -1):
        parts.append(decal(S, f'head{s}', [(s * a, b) for a, b in rect(.55, .98, .92, 1.12, .03)][::s], '+x', 'L1', raise_=.01))
        parts.append(decal(S, f'blf{s}', [(s * a, b) for a, b in rect(.92, .98, .99, 1.1, .01)][::s], '+x', 'L3' if s > 0 else 'L4'))
        parts.append(decal(S, f'tail{s}', [(s * a, b) for a, b in rect(.84, .9, .98, 1.4, .02)][::s], '-x', 'L2', off=.006))
        parts.append(decal(S, f'blr{s}', [(s * a, b) for a, b in rect(.84, 1.4, .98, 1.55, .01)][::s], '-x', 'L3' if s > 0 else 'L4', off=.006))
        parts.append(decal(S, f'rev{s}', [(s * a, b) for a, b in rect(.84, .75, .98, .9, .01)][::s], '-x', 'rev', off=.006))
        # sliding door track, door seams
        for sx in (h - 1.55, -.3, -h + .08):
            parts.append(decal(S, f'seam{s}{sx}', [(a, b) for a, b in rect(sx - .006, .5, sx + .006, 2.3)][::s], '+y' if s > 0 else '-y', 'dark', off=.0015, res=.1))
        parts.append(decal(S, f'hdl{s}', [(a, b) for a, b in rect(h - 1.75, 1.18, h - 1.6, 1.22, .01)][::s], '+y' if s > 0 else '-y', 'trim', off=.01))
    parts.append(decal(S, 'rseam', rect(-.006, .5, .006, 2.32), '-x', 'dark', off=.0015, res=.1))
    parts.append(decal(S, 'grille', rect(-.55, .74, .55, .98, .04), '+x', 'grille', off=.003))
    parts.append(decal(S, 'bumpF', rect(-1.0, .42, 1.0, .72, .04), '+x', 'trim', off=.006))
    parts.append(decal(S, 'bumpR', rect(-1.0, .42, 1.0, .62, .03), '-x', 'trim', off=.006))
    parts.append(decal(S, 'plateF', rect(-.26, .5, .26, .63, .01), '+x', 'plate', off=.012))
    parts.append(decal(S, 'plateR', rect(-.26, .66, .26, .79, .01), '-x', 'plate', off=.01))
    parts += big_mirrors(h - 1.15, 1.6, .98)
    for wy in (-.4, .35): parts.append(box('wiper', h - .7, h - .66, wy - .35, wy + .35, 1.35, 1.37, 'trim'))
    return parts

def truck():
    global LOOK; LOOK = 'truck'
    L, W = 8.5, 2.4; h = L / 2
    bx0, bx1 = -h + .05, h - 2.3
    cab = cab_body('truck', L, W - .1, h - 2.15,
        dict(ys=curve([(h - 2.15, 1.86), (h - .7, 1.86), (h - .3, 1.75), (h, 1.5)]),
             yt=curve([(h - 2.15, 2.86), (h - 1.05, 2.88), (h - .85, 2.7), (h - .6, 1.95), (h - .3, 1.82), (h, 1.55)]),
             w=curve([(h - 2.15, 1.1), (h - .4, 1.15), (h - .05, 1.08), (h, .95)]),
             wr=curve([(h - 2.15, 1.04), (h - 1.0, 1.06), (h - .4, 1.08), (h, .9)]),
             yb=lambda x: .78, crown=.03, tuck=.96, sill=.05),
        dict(ws=(h - .88, h - .58), side=(h - 1.55, h - .7)), .78)
    parts = [cab]; S = Surf([cab])
    parts.append(decal(S, 'grille', rect(-.68, 1.0, .68, 1.55, .04), '+x', 'grille', off=.004))
    for k in range(5): parts.append(decal(S, f'gbar{k}', rect(-.66, 1.08 + k * .1, .66, 1.1 + k * .1), '+x', 'chrome', off=.01, res=.3))
    for s in (1, -1):
        parts.append(decal(S, f'head{s}', [(s * a, b) for a, b in rect(.74, 1.15, 1.05, 1.36, .03)][::s], '+x', 'L1', raise_=.01))
        parts.append(decal(S, f'blf{s}', [(s * a, b) for a, b in rect(.74, 1.02, 1.05, 1.13, .01)][::s], '+x', 'L3' if s > 0 else 'L4'))
        parts.append(decal(S, f'door{s}', [(a, b) for a, b in rect(h - 1.62, 1.0, h - 1.6, 2.7)][::s], '+y' if s > 0 else '-y', 'dark', off=.0015, res=.2))
        parts.append(box(f'step{s}', h - 1.6, h - 1.1, s * 1.13 - .15, s * 1.13 + .15, .58, .64, 'alu'))
        parts.append(cyl(f'tank{s}', (h - 2.05, s * .95, .82), 'x', .27, .95, 'alu' if s > 0 else 'trim', n=14))
    parts.append(box('bumper', h - .15, h + .06, -1.2, 1.2, .62, .95, 'chrome', bevel=.04, segs=2))
    for z in (-.5, 0, .5): parts.append(box('marker', h - 1.05, h - .95, z - .07, z + .07, 2.88, 2.95, 'L3'))
    parts.append(cyl('stack', (h - 2.22, W / 2 - .25, 3.0), 'z', .065, 1.4, 'chrome', n=10))
    # fairing over the cab roof up to the box
    parts.append(box('fairing', h - 2.15, h - 1.25, -(W - .4) / 2, (W - .4) / 2, 2.84, 3.2, 'paint', bevel=.05, segs=2))
    parts.append(box('fairing2', h - 2.15, h - 1.7, -(W - .4) / 2, (W - .4) / 2, 3.2, 3.48, 'paint', bevel=.05, segs=2))
    parts += big_mirrors(h - .7, 2.15, 1.15)
    # the box: white with rails, posts, panel seams, roll-up door; a stripe in the cab's colour
    bl, bc = bx1 - bx0, (bx0 + bx1) / 2
    parts.append(box('box', bx0, bx1, -W / 2, W / 2, 1.05, 3.6, 'white', bevel=.03, segs=2))
    for z0, z1 in ((3.5, 3.62), (1.03, 1.2)):
        for s in (1, -1): parts.append(box('rail', bx0 - .01, bx1 + .01, s * W / 2 - .02, s * W / 2 + .015 * s, z0, z1, 'alu'))
    parts.append(box('rail', bx0 - .015, bx0 + .02, -W / 2, W / 2, 3.5, 3.62, 'alu'))
    for x in (bx0, bx1):
        for s in (1, -1): parts.append(box('post', x - .05, x + .05, s * W / 2 - .05, s * W / 2 + .05, 1.05, 3.62, 'alu'))
    x = bx0 + 1.2
    while x < bx1 - .3:
        parts.append(box('seam', x - .02, x + .02, -W / 2 - .006, W / 2 + .006, 1.2, 3.5, 'alu')); x += 1.2
    parts.append(box('stripe', bx0 + .2, bx1 - .2, -W / 2 - .01, W / 2 + .01, 1.45, 1.75, 'paint'))
    parts.append(box('door', bx0 - .02, bx0, -W / 2 + .15, W / 2 - .15, 1.2, 3.42, 'white'))
    z = 1.3
    while z < 3.4: parts.append(box('slat', bx0 - .03, bx0 - .01, -W / 2 + .15, W / 2 - .15, z, z + .025, 'alu')); z += .28
    # under: frame, bumper bar, mud flaps, rear lamps
    parts.append(box('frame', -h + .2, h - .3, -.5, .5, .65, .92, 'dark'))
    parts.append(box('rbar', bx0 - .05, bx0 + .12, -1.1, 1.1, .5, .66, 'dark'))
    for s in (1, -1): parts.append(box('flap', -3.98, -3.94, s * (W / 2 - .35) - .25, s * (W / 2 - .35) + .25, .25, .8, 'rubber'))
    for s in (1, -1):
        parts.append(box(f'tail{s}', bx0 - .04, bx0 - .01, s * .95 - .1, s * .95 + .1, 1.22, 1.42, 'L2'))
        parts.append(box(f'blr{s}', bx0 - .04, bx0 - .01, s * .95 - .1, s * .95 + .1, 1.42, 1.54, 'L3' if s > 0 else 'L4'))
        parts.append(box(f'rev{s}', bx0 - .04, bx0 - .01, s * .7 - .07, s * .7 + .07, 1.22, 1.34, 'rev'))
    parts.append(box('plateR', bx0 - .07, bx0 - .05, -.26, .26, .62, .75, 'plate'))
    parts += wheels_at([3.0, -2.2, -3.4], W / 2, .5, .3)
    for x in (3.0, -2.2, -3.4):
        for s in (1, -1): parts.append(box('fender', x - .6, x + .6, s * (W / 2 - .02) - .16, s * (W / 2 - .02) + .16, 1.02, 1.06, 'trim'))
    return parts

def ems():
    global LOOK; LOOK = 'ems'
    L, W = 6.4, 2.2; h = L / 2
    cab = cab_body('ems', L, W - .1, h - 2.0,
        dict(ys=curve([(h - 2.0, 1.25), (h - .55, 1.22), (h - .15, 1.12), (h, 1.0)]),
             yt=curve([(h - 2.0, 2.1), (h - 1.0, 2.1), (h - .85, 1.98), (h - .5, 1.4), (h - .25, 1.3), (h, 1.05)]),
             w=curve([(h - 2.0, 1.02), (h - .4, 1.04), (h - .05, .98), (h, .84)]),
             wr=curve([(h - 2.0, .96), (h - 1.0, .96), (h - .4, .98), (h, .82)]),
             yb=lambda x: .55, crown=.03, tuck=.95, sill=.06),
        dict(ws=(h - .95, h - .52), side=(h - 1.6, h - .9)), .55)
    parts = [cab]; S = Surf([cab])
    for s in (1, -1):
        parts.append(decal(S, f'head{s}', [(s * a, b) for a, b in rect(.55, .95, .9, 1.1, .03)][::s], '+x', 'L1', raise_=.01))
        parts.append(decal(S, f'blf{s}', [(s * a, b) for a, b in rect(.9, .95, .98, 1.08, .01)][::s], '+x', 'L3' if s > 0 else 'L4'))
    parts.append(decal(S, 'grille', rect(-.5, .7, .5, .95, .04), '+x', 'grille', off=.004))
    parts.append(box('bumper', h - .1, h + .06, -1.08, 1.08, .45, .72, 'trim', bevel=.03, segs=2))
    parts += big_mirrors(h - .95, 1.65, 1.05)
    # the patient box: white, red band, lights at the corners, rear doors
    bx0, bx1 = -h, h - 2.0
    parts.append(box('box', bx0, bx1 + .05, -W / 2, W / 2, .6, 2.95, 'white', bevel=.05, segs=2))
    parts.append(box('band', bx0 - .01, bx1 + .06, -W / 2 - .01, W / 2 + .01, 1.35, 1.6, 'red'))
    for s in (1, -1):
        parts.append(box(f'lF{s}', bx1 - .15, bx1 + .05, s * (W / 2 - .25) - .14, s * (W / 2 - .25) + .14, 2.95, 3.06, 'L5', bevel=.02))
        parts.append(box(f'lR{s}', bx0 + .02, bx0 + .22, s * (W / 2 - .25) - .14, s * (W / 2 - .25) + .14, 2.95, 3.06, 'L6' if s > 0 else 'L5', bevel=.02))
        parts.append(box(f'win{s}', bx0 + .9, bx0 + 1.5, s * (W / 2) - .01, s * (W / 2) + .01, 1.9, 2.4, 'glass'))
    parts.append(box('lbar', h - 2.0, h - 1.4, -.8, .8, 2.1, 2.18, 'trim'))
    for s in (1, -1): parts.append(box(f'lb{s}', h - 1.95, h - 1.45, s * .05, s * .78, 2.16, 2.26, 'L5' if s > 0 else 'L6', bevel=.02))
    parts.append(box('rdoor', bx0 - .02, bx0, -.005, .005, .7, 2.8, 'dark'))
    for s in (1, -1): parts.append(box(f'rwin{s}', bx0 - .02, bx0 - .005, s * .5 - .3, s * .5 + .3, 1.9, 2.5, 'glass'))
    parts.append(box('rbump', bx0 - .15, bx0 + .05, -1.0, 1.0, .45, .62, 'trim'))
    parts.append(box('frame', -h + .2, h - .3, -.55, .55, .3, .62, 'dark'))
    for s in (1, -1):
        parts.append(box(f'tail{s}', bx0 - .03, bx0, s * .95 - .08, s * .95 + .08, .9, 1.2, 'L2'))
        parts.append(box(f'blr{s}', bx0 - .03, bx0, s * .95 - .08, s * .95 + .08, 1.2, 1.32, 'L3' if s > 0 else 'L4'))
        parts.append(box(f'rev{s}', bx0 - .03, bx0, s * .95 - .08, s * .95 + .08, .78, .9, 'rev'))
    parts += wheels_at([h - 1.0, -h + 1.3], W / 2, .42, .26)
    return parts

def fire():
    global LOOK; LOOK = 'fire'
    L, W = 10, 2.5; h = L / 2
    parts = []
    # cab-forward: flat front, big windscreen, crew cab, then the body with lockers, a ladder on top
    parts.append(box('cab', h - 2.4, h, -W / 2, W / 2, .7, 2.95, 'red', bevel=.08, segs=3))
    S = Surf(parts)
    parts.append(decal(S, 'ws', rect(-1.15, 1.95, 1.15, 2.78, .06), '+x', 'glass', off=.004))
    for s in (1, -1):
        parts.append(decal(S, f'sw{s}', [(a, b) for a, b in rect(h - 1.0, 1.9, h - .15, 2.75, .05)][::s], '+y' if s > 0 else '-y', 'glass', off=.004))
        parts.append(decal(S, f'sw2{s}', [(a, b) for a, b in rect(h - 2.25, 1.9, h - 1.2, 2.75, .05)][::s], '+y' if s > 0 else '-y', 'glass', off=.004))
        parts.append(decal(S, f'head{s}', [(s * a, b) for a, b in rect(.75, .95, 1.1, 1.15, .03)][::s], '+x', 'L1', raise_=.01))
        parts.append(decal(S, f'blf{s}', [(s * a, b) for a, b in rect(.75, 1.17, 1.1, 1.27, .01)][::s], '+x', 'L3' if s > 0 else 'L4'))
    parts.append(decal(S, 'grille', rect(-.6, .95, .6, 1.6, .03), '+x', 'chrome', off=.004))
    parts.append(box('bumper', h - .05, h + .25, -1.25, 1.25, .62, .95, 'chrome', bevel=.03, segs=2))
    parts.append(box('body', -h, h - 2.45, -W / 2, W / 2, .7, 2.6, 'red', bevel=.04, segs=2))
    for z in (1.3, 2.4): parts.append(box('trimline', -h - .01, h - 2.44, -W / 2 - .02, W / 2 + .02, z - .05, z + .05, 'chrome'))
    x = -h + .25
    while x < h - 2.8:
        for s in (1, -1): parts.append(box('locker', x, x + 1.1, s * W / 2 - .01, s * W / 2 + .01, 1.4, 2.32, 'alu'))
        x += 1.25
    for s in (1, -1): parts.append(box(f'rail{s}', -h + .4, h - .4, s * .42 - .04, s * .42 + .04, 3.2, 3.28, 'chrome'))
    x = -h + .7
    while x < h - .6: parts.append(box('rung', x - .03, x + .03, -.42, .42, 3.21, 3.27, 'chrome')); x += .5
    for s in (1, -1): parts.append(box('lsup', -h + .6, -h + .7, s * .42 - .04, s * .42 + .04, 2.6, 3.2, 'alu'))
    parts.append(box('lsup2', h - 2.6, h - 2.5, -.5, .5, 2.6, 3.2, 'alu'))
    parts.append(box('lbar', h - 1.7, h - 1.3, -1.0, 1.0, 2.95, 3.05, 'trim'))
    for s in (1, -1): parts.append(box(f'lb{s}', h - 1.68, h - 1.32, s * .05, s * .98, 3.02, 3.13, 'L5' if s > 0 else 'L6', bevel=.02))
    parts += big_mirrors(h - .3, 2.2, 1.25)
    parts.append(box('frame', -h + .3, h - .3, -.55, .55, .35, .72, 'dark'))
    for s in (1, -1):
        parts.append(box(f'tail{s}', -h - .03, -h, s * 1.0 - .1, s * 1.0 + .1, .9, 1.2, 'L2'))
        parts.append(box(f'blr{s}', -h - .03, -h, s * 1.0 - .1, s * 1.0 + .1, 1.2, 1.35, 'L3' if s > 0 else 'L4'))
        parts.append(box(f'rev{s}', -h - .03, -h, s * .7 - .08, s * .7 + .08, .9, 1.05, 'rev'))
    parts += wheels_at([h - 1.6, -h + 2.6, -h + 1.4], W / 2, .52, .32)
    return parts

def bus():
    global LOOK; LOOK = 'bus'
    L, W = 12, 2.5; h = L / 2
    parts = []
    # the school bus: a hood in front of the body, black rub rails, a window band with pillars, white roof
    hood = cab_body('bus', L, W - .3, h - 1.45,
        dict(ys=curve([(h - 1.45, 1.38), (h - .2, 1.33), (h, 1.15)]), yt=curve([(h - 1.45, 1.46), (h - .2, 1.4), (h, 1.2)]),
             w=curve([(h - 1.45, 1.0), (h - .2, .95), (h, .82)]), wr=curve([(h - 1.45, .9), (h, .7)]),
             yb=lambda x: .62, crown=.05, tuck=.95, sill=.05),
        dict(ws=(9, 9), side=(9, 9)), .62)
    parts.append(hood); S = Surf([hood])
    parts.append(decal(S, 'grille', rect(-.5, .7, .5, 1.25, .04), '+x', 'chrome', off=.004))
    for s in (1, -1):
        parts.append(decal(S, f'head{s}', [(s * a, b) for a, b in rect(.6, 1.0, .85, 1.22, .03)][::s], '+x', 'L1', raise_=.01))
        parts.append(decal(S, f'blf{s}', [(s * a, b) for a, b in rect(.6, .82, .85, .95, .01)][::s], '+x', 'L3' if s > 0 else 'L4'))
    parts.append(box('bumper', h - .05, h + .15, -1.2, 1.2, .55, .85, 'dark', bevel=.03))
    bx1 = h - 1.42
    parts.append(box('body', -h, bx1, -W / 2, W / 2, .62, 2.95, 'paint', bevel=.08, segs=3))
    parts.append(box('roof', -h + .2, bx1 - .2, -W / 2 + .12, W / 2 - .12, 2.95, 3.03, 'white', bevel=.04, segs=2))
    for z in (1.25, 1.55, .95): parts.append(box('rub', -h - .005, bx1 + .005, -W / 2 - .02, W / 2 + .02, z - .05, z + .05, 'dark'))
    # windows: a band with pillars between
    x = -h + .5
    while x < bx1 - 1.3:
        for s in (1, -1): parts.append(box('win', x, x + .72, s * W / 2 - .02, s * W / 2 + .02, 1.8, 2.55, 'glass'))
        x += .86
    for s in (1, -1): parts.append(box('dwin', bx1 - 1.0, bx1 - .1, s * W / 2 - .02, s * W / 2 + .02, .85, 2.55, 'glass'))
    parts.append(box('ws', bx1 - .01, bx1 + .02, -1.1, 1.1, 1.75, 2.75, 'glass'))
    parts.append(box('rwin', -h - .02, -h + .01, -1.0, 1.0, 1.9, 2.6, 'glass'))
    parts.append(box('rdoor', -h - .025, -h, -.4, .4, .75, 2.65, 'dark'))
    for s in (1, -1):
        parts.append(box(f'tail{s}', -h - .03, -h, s * 1.0 - .1, s * 1.0 + .1, 1.0, 1.3, 'L2'))
        parts.append(box(f'blr{s}', -h - .03, -h, s * 1.0 - .1, s * 1.0 + .1, 1.35, 1.5, 'L3' if s > 0 else 'L4'))
        parts.append(box(f'rev{s}', -h - .03, -h, s * .7 - .08, s * .7 + .08, 1.0, 1.15, 'rev'))
        for x in (-h + .3, bx1 - .3): parts.append(box('flash', x - .12, x + .12, s * .7 - .12, s * .7 + .12, 2.85, 3.05, 'L2'))
        parts.append(box('stoparm', bx1 - 1.6, bx1 - 1.2, s * (W / 2 + .03) - .01, s * (W / 2 + .03) + .01, 1.6, 2.0, 'L2'))
    parts.append(box('rbump', -h - .15, -h + .05, -1.2, 1.2, .5, .75, 'dark'))
    parts.append(box('frame', -h + .5, h - .3, -.55, .55, .35, .66, 'dark'))
    parts += big_mirrors(h - .3, 1.9, 1.25)
    parts += wheels_at([h - 2.0, -h + 3.0], W / 2, .52, .32)
    return parts

def semi():
    global LOOK; LOOK = 'semi'
    W = 2.5; parts = []
    # a conventional tractor (origin at the kingpin): a long hood, a sleeper cab, chrome stacks and tanks
    x0, x1 = 1.3, 4.05
    B = dict(ys=curve([(x0, 2.0), (2.4, 2.0), (2.9, 1.95), (3.6, 1.82), (x1, 1.62)]),
             yt=curve([(x0, 3.0), (1.4, 3.08), (2.1, 3.1), (2.3, 2.98), (2.65, 2.2), (2.95, 2.05), (3.7, 1.92), (x1, 1.7)]),
             w=curve([(x0, 1.16), (2.4, 1.22), (2.95, 1.0), (3.7, .95), (x1, .82)]),
             wr=curve([(x0, 1.08), (2.2, 1.12), (2.7, 1.0), (3.0, .82), (x1, .74)]),
             yb=lambda x: .95 if x > 2.9 else .8, crown=.06, tuck=.95, sill=.05)
    B['xs'] = stations(x0, x1, .14, [2.9, 2.95])
    def zone(x, seg, side):
        if seg in (6, 7) and 1.75 < x < 2.62: return 'glass'
        if seg >= 8 and 2.32 < x < 2.62: return 'glass'
        return 'paint'
    B['zone'] = zone; B['cap'] = lambda f, s: 'paint'; B['mats'] = ['paint', 'glass']
    cab = loft(B); parts.append(cab); S = Surf([cab])
    parts.append(decal(S, 'grille', rect(-.55, 1.0, .55, 1.75, .05), '+x', 'chrome', off=.005))
    for k in range(7): parts.append(decal(S, f'gb{k}', rect(-.5, 1.06 + k * .1, .5, 1.08 + k * .1), '+x', 'grille', off=.012, res=.4))
    for s in (1, -1):
        parts.append(decal(S, f'head{s}', [(s * a, b) for a, b in rect(.6, 1.25, .88, 1.42, .03)][::s], '+x', 'L1', raise_=.01))
        parts.append(decal(S, f'blf{s}', [(s * a, b) for a, b in rect(.6, 1.12, .88, 1.22, .01)][::s], '+x', 'L3' if s > 0 else 'L4'))
        parts.append(cyl(f'stack{s}', (1.2, s * 1.05, 2.7), 'z', .075, 2.0, 'chrome', n=10))
        parts.append(cyl(f'tank{s}', (2.6, s * 1.05, .9), 'x', .3, 1.1, 'chrome', n=14))
        parts.append(box(f'fender{s}', 3.0, 3.85, s * 1.1 - .17, s * 1.1 + .17, .88, .98, 'paint', bevel=.04, segs=2))
    parts.append(box('bumper', 3.95, 4.15, -1.25, 1.25, .62, .95, 'chrome', bevel=.04, segs=2))
    parts.append(box('rails', -1.9, 4.0, -.5, .5, .5, .85, 'dark'))
    parts.append(box('fifth', -.8, .6, -1.1, 1.1, 1.12, 1.2, 'dark'))
    for s in (1, -1): parts.append(box('rfender', -1.85, -.05, s * 1.12 - .15, s * 1.12 + .15, 1.08, 1.12, 'trim'))
    for z in (-.5, 0, .5): parts.append(box('marker', 2.0, 2.1, z - .07, z + .07, 3.28, 3.35, 'L3'))
    parts += big_mirrors(2.8, 2.3, 1.15)
    parts += wheels_at([3.4, -.1, -1.5], W / 2, .52, .3)
    return parts

def trailer():
    global LOOK; LOOK = 'trailer'
    L, W = 14.6, 2.55; parts = []
    x0, x1 = -L + .9, .9
    parts.append(box('box', x0, x1, -W / 2, W / 2, 1.28, 4.0, 'white', bevel=.03, segs=2))
    for z0, z1 in ((3.9, 4.02), (1.25, 1.4)): parts.append(box('rail', x0 - .01, x1 + .01, -W / 2 - .015, W / 2 + .015, z0, z1, 'alu'))
    x = x0 + .6
    while x < x1 - .3:
        for s in (1, -1): parts.append(box('post', x - .03, x + .03, s * W / 2 - .01, s * W / 2 + .01, 1.4, 3.9, 'alu'))
        x += .6
    for s in (1, -1): parts.append(box('tape', x0 + .3, x1 - .3, s * (W / 2 + .012) - .005, s * (W / 2 + .012) + .005, 1.48, 1.56, 'red'))
    parts.append(box('door', x0 - .02, x0, -W / 2 + .05, W / 2 - .05, 1.3, 3.95, 'white'))
    parts.append(box('dseam', x0 - .03, x0 - .02, -.008, .008, 1.3, 3.95, 'dark'))
    for s in (1, -1):
        for y in (.35, .85): parts.append(box('bar', x0 - .05, x0 - .02, s * y - .02, s * y + .02, 1.35, 3.9, 'alu'))
    parts.append(box('frame', x0, x1, -.5, .5, 1.0, 1.28, 'dark'))
    parts.append(box('rbar', x0 - .1, x0 + .1, -1.15, 1.15, .45, .62, 'dark'))
    for s in (1, -1):
        parts.append(box('leg', -1.55, -1.45, s * 1.0 - .05, s * 1.0 + .05, .15, 1.0, 'alu'))
        parts.append(box(f'tail{s}', x0 - .04, x0 - .01, s * 1.0 - .1, s * 1.0 + .1, 1.0, 1.22, 'L2'))
        parts.append(box(f'blr{s}', x0 - .04, x0 - .01, s * .75 - .08, s * .75 + .08, 1.0, 1.22, 'L3' if s > 0 else 'L4'))
    parts.append(box('bogie', x0 + 1.7, x0 + 4.0, -.55, .55, .55, 1.02, 'dark'))
    parts += wheels_at([x0 + 1.7, x0 + 3.0], W / 2, .5, .3)
    for x in (x0 + 1.7, x0 + 3.0): pass
    return parts

# ---------- the far-detail copies ----------
def lod(objs, ratio, tag='@1'):
    """a copy with fewer triangles (collapse decimation, keeping material borders), named <look>@1|part"""
    out = []
    for o in objs:
        c = o.copy(); c.data = o.data.copy(); bpy.context.scene.collection.objects.link(c)
        look, part = o.name.split('|', 1); c.name = f'{look}{tag}|{part}'
        n = len(c.data.polygons)
        r = ratio * (.6 if part.startswith('wheel') else 1.3 if n < 150 else 1)
        if n > 24:
            m = c.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, r); m.use_collapse_triangulate = True
            bpy.context.view_layer.objects.active = c; bpy.ops.object.select_all(action='DESELECT'); c.select_set(True)
            bpy.ops.object.modifier_apply(modifier='d')
        out.append(c)
    return out

def drop_small(objs, look, names):
    """leave out small parts (seams, handles, wipers) in the far copy"""
    for o in objs:
        part = o.name.split('|', 1)[1]
        if any(part.startswith(n) for n in names): bpy.data.objects.remove(o)

PARKED = ['car', 'hatch', 'suv', 'pickup', 'van']
BUILD = {
    'car': lambda: passenger('car', sedan_recipe()),
    'hatch': lambda: passenger('hatch', hatch_recipe()),
    'suv': lambda: passenger('suv', suv_recipe()),
    'police': lambda: passenger('police', {**suv_recipe(True), 'extra': [police_extra], 'mirrorm': 'trim', 'bodym': 'black', 'doors': (-1.2, 1.04), 'roofw': (-2.0, .62)}),
    'pickup': lambda: build_pickup(),
    'van': van, 'truck': truck, 'ems': ems, 'fire': fire, 'bus': bus, 'semi': semi, 'trailer': trailer,
}

def tri_count(objs):
    n = 0
    for o in objs:
        for p in o.data.polygons: n += len(p.vertices) - 2
    return n

def render(objs, path, look):
    """a studio picture to check the model: three-quarter front and rear"""
    import math
    sc = bpy.context.scene
    for o in bpy.data.objects:
        if o.type == 'MESH': o.hide_render = not (o.name.split('|')[0] == look)
    if 'ground' not in bpy.data.objects:
        bpy.ops.mesh.primitive_plane_add(size=60); g = bpy.context.object; g.name = 'ground'
        gm = bpy.data.materials.new('groundm'); gm.use_nodes = True; gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.3, .3, .3, 1); g.data.materials.append(gm)
        bpy.ops.object.light_add(type='SUN', location=(0, 0, 10)); s = bpy.context.object; s.data.energy = 4; s.rotation_euler = (math.radians(40), 0, math.radians(30))
        w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (.5, .6, .75, 1); w.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.
        bpy.ops.object.camera_add(); sc.camera = bpy.context.object
    bpy.data.objects['ground'].hide_render = False
    pm = bpy.data.materials.get('paint')
    if pm: pm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.05, .16, .45, 1)
    cam = sc.camera; cam.data.lens = 50
    bb = [Vector(c) for o in objs for c in [o.matrix_world @ Vector(v) for v in o.bound_box]]
    L = max(v.x for v in bb) - min(v.x for v in bb); cx = (max(v.x for v in bb) + min(v.x for v in bb)) / 2
    d = max(7, L * 2.1)
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 24; sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = 800, 450
    for tag, ang, el in (('f', 35, 16), ('r', 215, 16), ('t', 60, 55)):
        a, e = math.radians(ang), math.radians(el)
        tgt = Vector((cx, 0, .8))
        cam.location = tgt + Vector((math.cos(a) * math.cos(e), math.sin(a) * math.cos(e), math.sin(e))) * d
        cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(path, f'{look}_{tag}.png'); bpy.ops.render.render(write_still=True)
    if pm: pm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (1, 1, 1, 1)

def main():
    argv = sys.argv[1:]
    out = argv[0] if argv and not argv[0].startswith('--') else os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'models', 'vehicles.glb')
    rdir = argv[argv.index('--render') + 1] if '--render' in argv else None
    only = argv[argv.index('--only') + 1].split(',') if '--only' in argv else list(BUILD)
    clear()
    for look in only:
        objs = [o for o in BUILD[look]() if o]
        # every part: transforms applied (meshes in vehicle coordinates)
        print(f'{look}: {len(objs)} parts, {tri_count(objs)} triangles')
        if '--parts' in argv:
            for o in sorted(objs, key=lambda o: -tri_count([o]))[:12]: print('   ', o.name, tri_count([o]))
        far = lod(objs, .22)
        drop_small(far, look, ['seam', 'hdl', 'wiper', 'marm', 'mglass', 'slat', 'gb', 'gbar', 'rung', 'post', 'bar', 'tape', 'rev', 'blr', 'blf', 'plate', 'lip', 'intake', 'well', 'pan', 'spot', 'flap', 'marker', 'step', 'locker', 'trimline', 'flash', 'stoparm', 'leg'])
        far = [o for o in bpy.data.objects if o.name.startswith(look + '@1|')]
        print(f'{look}@1: {tri_count(far)} triangles')
        if look in PARKED:   # parked cars (lots and driveways, many of them): fewer triangles still, wheels and all one piece
            pk = lod([o for o in far if not any(o.name.split('|')[1].startswith(n) for n in ('mirror', 'mglass', 'grille', 'head', 'tail'))] , .45, '@2')
            print(f'{look}@2: {tri_count(pk)} triangles')
            global LOOK; LOOK = look + '@2'; join(pk, 'body')
        if rdir: os.makedirs(rdir, exist_ok=True); render(objs, rdir, look)
        # one object per vehicle (and per wheel: each keeps its own hub), so the file stays small
        for lk in (look, look + '@1'):
            rest = [o for o in bpy.data.objects if o.name.startswith(lk + '|') and not o.name.split('|')[1].startswith('wheel')]
            LOOK = lk; join(rest, 'body')
    for o in bpy.data.objects:
        o.select_set(o.type == 'MESH' and '|' in o.name)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=True, export_texcoords=False,
                              export_normals=True, export_materials='EXPORT', export_yup=True, export_extras=False)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import pack_glb
    print('wrote', out, os.path.getsize(out), '-> packed', pack_glb.pack(out, out))

if __name__ == '__main__':
    main()
