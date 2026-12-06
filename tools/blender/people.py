# Gridlock people, built in Blender from code: python tools/blender/people.py [out.glb] [--render dir]
# Two poses: "walker" (standing: legs swing about the hip at 0.92 m, arms about the shoulder at 1.44 m, in the game's shader)
# and "seated" (on a bench: the origin is the seat under them). Parts are named so the game knows what swings:
# legL/legR/armL/armR (L = the person's left, Blender +y = the game's -z); everything else stays still.
# Materials are the colour slot the game fills in per person: shirt (their own colour), skin, pants, hair, shoes.
import bpy, bmesh, math, sys, os
from mathutils import Vector

COL = {'shirt': (.25, .4, .7), 'skin': (.8, .6, .45), 'pants': (.12, .15, .28), 'hair': (.12, .08, .05), 'shoes': (.06, .06, .06)}
def mat(n):
    m = bpy.data.materials.get(n)
    if m: return m
    m = bpy.data.materials.new(n); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*COL[n], 1); b.inputs['Roughness'].default_value = .85
    return m

LOOK = 'walker'
def obj(name, vs, fs, m):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in vs], [], fs); me.materials.append(mat(m))
    for p in me.polygons: p.use_smooth = True
    me.validate(); me.update()
    o = bpy.data.objects.new(f'{LOOK}|{name}', me); bpy.context.scene.collection.objects.link(o)
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    return o

def tube(name, rings, m, n=6, cap0=True, cap1=True):
    """a limb or body: rings [(centre (x, y, z), rx, ry)] stacked along any path; each ring lies across the local direction"""
    vs, fs = [], []
    for k, (c, rx, ry) in enumerate(rings):
        c = Vector(c)
        a = Vector(rings[min(k + 1, len(rings) - 1)][0]) - Vector(rings[max(k - 1, 0)][0]); a.normalize()
        # a frame across the direction: u roughly along x (forward), v along y
        up = Vector((0, 1, 0)) if abs(a.y) < .9 else Vector((1, 0, 0))
        u = up.cross(a); u.normalize(); v = a.cross(u); v.normalize()
        for j in range(n):
            t = 2 * math.pi * (j + .5) / n
            vs.append(c + u * math.cos(t) * rx + v * math.sin(t) * ry)
    for k in range(len(rings) - 1):
        for j in range(n): fs.append((k * n + j, k * n + (j + 1) % n, (k + 1) * n + (j + 1) % n, (k + 1) * n + j))
    if cap0: fs.append(tuple(range(n))[::-1])
    if cap1: L = (len(rings) - 1) * n; fs.append(tuple(range(L, L + n)))
    return obj(name, vs, fs, m)

def blob(name, c, r, m, nu=8, nv=5, top=1., tilt=0.):
    """an ellipsoid (head, hands, hair cap: top < 1 keeps only the upper part; tilt leans it back about y)"""
    vs, fs = [], []
    v0 = 0 if top >= 1 else None
    rows = []
    for i in range(nv + 1):
        th = math.pi * i / nv * top   # from the top down
        rows.append([Vector((c[0] + r[0] * math.sin(th) * math.cos(2 * math.pi * j / nu), c[1] + r[1] * math.sin(th) * math.sin(2 * math.pi * j / nu), c[2] + r[2] * math.cos(th))) for j in range(nu)])
    vs.append(Vector((c[0], c[1], c[2] + r[2])))
    for row in rows[1:]: vs += row
    for j in range(nu): fs.append((0, 1 + j, 1 + (j + 1) % nu))
    for i in range(nv - 1):
        for j in range(nu):
            a, b = 1 + i * nu + j, 1 + i * nu + (j + 1) % nu
            fs.append((a, a + nu, b + nu, b))
    if top >= 1:
        vs.append(Vector((c[0], c[1], c[2] - r[2]))); e = len(vs) - 1; base = 1 + (nv - 1) * nu
        # (the last row is the bottom pole itself: close onto it)
        fs = [f for f in fs if max(f) < base + nu]
    else:
        base = 1 + (nv - 1) * nu; fs.append(tuple(base + j for j in range(nu))[::-1])
    if tilt:
        ct, st = math.cos(tilt), math.sin(tilt); cc = Vector(c)
        for i, v in enumerate(vs):
            d = v - cc; vs[i] = cc + Vector((d.x * ct + d.z * st, d.y, -d.x * st + d.z * ct))
    return obj(name, vs, fs, m)

def shoe(name, x, y, z):
    vs = []
    prof = [(-.06, 0), (.19, 0), (.21, .035), (.16, .075), (.02, .1), (-.065, .095)]
    for s in (-1, 1):
        for px, pz in prof: vs.append((x + px, y + s * .05 * (1 if px < .15 else .8), z + pz))
    n = len(prof); fs = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
    for k in range(n): fs.append((k, (k + 1) % n, n + (k + 1) % n, n + k))
    return obj(name, vs, fs, 'shoes')

def walker():
    global LOOK; LOOK = 'walker'
    out = []
    for s, nm in ((1, 'L'), (-1, 'R')):
        y = s * .095
        out.append(tube(f'leg{nm}', [((0, y, .96), .085, .08), ((.005, y, .82), .08, .075), ((.01, y, .5), .058, .055), ((0, y, .42), .052, .05), ((-.01, y, .2), .05, .045), ((-.01, y, .085), .038, .036)], 'pants', n=7))
        out.append(shoe(f'leg{nm}shoe', 0, y, 0))
        # arms: the sleeve to the elbow, then the forearm and hand
        ya = s * .235
        out.append(tube(f'arm{nm}', [((0, ya, 1.43), .05, .052), ((0, s * .245, 1.3), .047, .048), ((.005, s * .25, 1.12), .042, .042)], 'shirt', n=7))
        out.append(tube(f'arm{nm}fore', [((.005, s * .25, 1.13), .036, .036), ((.02, s * .25, .9), .03, .03)], 'skin', n=7, cap0=False))
        out.append(blob(f'arm{nm}hand', (.025, s * .25, .83), (.035, .025, .06), 'skin', nu=6, nv=4))
    # the body: hips (pants) to shoulders (shirt), a little wider at the chest, narrower at the waist
    out.append(tube('hips', [((0, 0, .84), .1, .13), ((0, 0, .95), .11, .16), ((0, 0, 1.0), .105, .155)], 'pants', n=10))
    out.append(tube('torso', [((0, 0, .98), .108, .158), ((.005, 0, 1.12), .11, .16), ((.012, 0, 1.28), .12, .18), ((.005, 0, 1.4), .105, .19), ((0, 0, 1.47), .07, .12)], 'shirt', n=10))
    out.append(tube('neck', [((.005, 0, 1.45), .045, .045), ((.01, 0, 1.56), .042, .042)], 'skin', n=6, cap0=False, cap1=False))
    out.append(blob('head', (.015, 0, 1.645), (.098, .085, .115), 'skin', nu=8, nv=6))
    out.append(blob('hair', (.01, 0, 1.652), (.106, .092, .118), 'hair', nu=10, nv=4, top=.6, tilt=-.55))
    return out

def seated():
    global LOOK; LOOK = 'seated'
    out = []; dz = -.85   # (the seat under them is the origin: the hips sit on it)
    for s, nm in ((1, 'L'), (-1, 'R')):
        y = s * .1
        out.append(tube(f'thigh{nm}', [((-.06, y, .07), .085, .08), ((.2, y, .07), .07, .065), ((.38, y, .06), .058, .055)], 'pants', n=7))
        out.append(tube(f'shin{nm}', [((.4, y, .06), .055, .052), ((.41, y, -.2), .05, .045), ((.4, y, -.37), .038, .036)], 'pants', n=7))
        out.append(shoe(f'shoe{nm}', .4, y, -.45))
        out.append(tube(f'arm{nm}', [((-.04, s * .235, .58), .05, .055), ((-.02, s * .245, .45), .047, .05), ((.02, s * .23, .3), .042, .044)], 'shirt', n=6))
        out.append(tube(f'fore{nm}', [((.02, s * .23, .31), .036, .038), ((.22, s * .17, .17), .03, .03)], 'skin', n=6, cap0=False))
        out.append(blob(f'hand{nm}', (.27, s * .15, .15), (.05, .035, .03), 'skin', nu=6, nv=4))
    out.append(tube('hips', [((-.05, 0, -.01), .1, .14), ((-.04, 0, .1), .11, .16), ((-.04, 0, .15), .105, .155)], 'pants', n=10))
    out.append(tube('torso', [((-.04, 0, .13), .108, .158), ((-.04, 0, .27), .11, .16), ((-.035, 0, .43), .12, .18), ((-.04, 0, .55), .105, .19), ((-.04, 0, .62), .07, .12)], 'shirt', n=10))
    out.append(tube('neck', [((-.035, 0, .6), .045, .045), ((-.03, 0, .71), .042, .042)], 'skin', n=6, cap0=False, cap1=False))
    out.append(blob('head', (-.025, 0, .795), (.098, .085, .115), 'skin', nu=8, nv=6))
    out.append(blob('hair', (-.03, 0, .802), (.106, .092, .118), 'hair', nu=10, nv=4, top=.6, tilt=-.55))
    return out

def render(objs, path, look):
    sc = bpy.context.scene
    for o in bpy.data.objects:
        if o.type == 'MESH': o.hide_render = o.name.split('|')[0] != look
    if 'cam' not in bpy.data.objects:
        bpy.ops.object.light_add(type='SUN'); s = bpy.context.object; s.data.energy = 4; s.rotation_euler = (math.radians(40), 0, math.radians(30))
        w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (.5, .6, .75, 1)
        bpy.ops.object.camera_add(); c = bpy.context.object; c.name = 'cam'; sc.camera = c
    cam = sc.camera; sc.render.engine = 'CYCLES'; sc.cycles.samples = 16; sc.render.resolution_x, sc.render.resolution_y = 500, 600
    for tag, ang in (('a', 10), ('b', 160)):
        a = math.radians(ang); tgt = Vector((0, 0, .9 if look == 'walker' else .3))
        cam.location = tgt + Vector((math.cos(a) * 3.2, math.sin(a) * 3.2, .6)); cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(path, f'{look}_{tag}.png'); bpy.ops.render.render(write_still=True)

def main():
    argv = sys.argv[1:]
    out = argv[0] if argv and not argv[0].startswith('--') else os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'models', 'people.glb')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for build in (walker, seated):
        objs = build()
        print(LOOK, sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons), 'triangles')
        if '--render' in argv: d = argv[argv.index('--render') + 1]; os.makedirs(d, exist_ok=True); render(objs, d, LOOK)
    for o in bpy.data.objects: o.select_set(o.type == 'MESH' and '|' in o.name)
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=True, export_texcoords=False, export_normals=True, export_yup=True)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import pack_glb
    print('wrote', out, pack_glb.pack(out, out))

if __name__ == '__main__':
    main()
