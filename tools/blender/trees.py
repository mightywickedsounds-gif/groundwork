# Flowtown trees, grown in Blender from code: python tools/blender/trees.py [out.glb] [--render dir]
# Branches grow by space colonisation (each tip reaches for the nearest open space in the crown), so a live oak gets its
# short thick trunk and long, low, crooked limbs, and an Ashe juniper its several stems and dense cone. The leaves are cards
# cut from the game's leaf texture (uv 0..0.86; a solid dark core uses the texture's corner at 0.93) hung on the branch
# tips, shaded like the game's own crowns (vertex colour: darker inside and underneath; normals pointing out of the crown).
# Exported as "<tree>|crown" (leaves) and "<tree>|wood" (trunk and limbs) for oakA..C and cedarA..B.
import bpy, bmesh, math, random, sys, os
from mathutils import Vector
from mathutils.kdtree import KDTree

def grow(seed, env, trunk, step=.32, infl=2.4, kill=.75, iters=160, trop=Vector((0, 0, 0)), n_att=650):
    """space colonisation: env(r) -> a random point in the crown; trunk = [points] the stem below it"""
    rnd = random.Random(seed)
    att = [env(rnd) for _ in range(n_att)]
    nodes = [Vector(p) for p in trunk]; parent = [-1] + list(range(len(trunk) - 1))
    for it in range(iters):
        kd = KDTree(len(nodes))
        for i, p in enumerate(nodes): kd.insert(p, i)
        kd.balance()
        pull = {}
        for a in att:
            co, i, d = kd.find(a)
            if d < infl: pull.setdefault(i, Vector()); pull[i] += (a - co).normalized()
        if not pull:
            if len(nodes) - len(trunk) < 6:   # (the crown is still out of reach: the stem grows on up towards it)
                nodes.append(nodes[-1] + Vector((0, 0, step))); parent.append(len(nodes) - 2); continue
            break
        for i, v in pull.items():
            v = (v.normalized() if v.length > 1e-3 else Vector((0, 0, 1))) + trop + Vector((rnd.uniform(-.08, .08), rnd.uniform(-.08, .08), rnd.uniform(-.04, .04)))
            v.normalize()
            q = nodes[i] + v * step
            if any((q - nodes[j]).length < step * .5 for j in range(max(0, len(nodes) - 400), len(nodes))): continue
            nodes.append(q); parent.append(i)
        kd = KDTree(len(nodes))
        for i, p in enumerate(nodes): kd.insert(p, i)
        kd.balance()
        att = [a for a in att if kd.find(a)[2] > kill]
    return nodes, parent

def radii(nodes, parent, base, tip=.012, k=2.4):
    """pipe model: a branch carries the cross-section of everything above it"""
    kids = [[] for _ in nodes]
    for i, p in enumerate(parent):
        if p >= 0: kids[p].append(i)
    r = [0.] * len(nodes)
    for i in range(len(nodes) - 1, -1, -1):
        r[i] = tip if not kids[i] else sum(r[c] ** k for c in kids[i]) ** (1 / k)
    # thinner towards the tips than the pipe model alone gives (it assumes far more twigs than are grown here)
    return [base * (x / r[0]) ** 1.5 for x in r], kids

def wood_mesh(name, nodes, parent, r, kids, cut=.028):
    """tubes along each chain of the branch tree (5-7 sides by thickness); twigs thinner than `cut` are left to the leaves"""
    bm = bmesh.new()
    def ring(c, u, v, rad, n):
        return [bm.verts.new(c + (u * math.cos(2 * math.pi * j / n) + v * math.sin(2 * math.pi * j / n)) * rad) for j in range(n)]
    def chain(start):   # follow the thickest child up from start; other children start new chains
        out = [start]; i = start
        while kids[i]:
            ks = sorted(kids[i], key=lambda c: -r[c])
            for c in ks[1:]:
                if r[c] >= cut: chains.append((i, c))
            if r[ks[0]] < cut: break
            i = ks[0]; out.append(i)
        return out
    chains = [(None, 0)]; done = 0
    while done < len(chains):
        frm, c = chains[done]; done += 1
        ids = ([frm] if frm is not None else []) + chain(c)
        # thin limbs need fewer rings: keep every other node where the branch is under 8 cm
        ids = [i for k, i in enumerate(ids) if k == 0 or k == len(ids) - 1 or (r[i] > .2 and k % 2 == 0) or k % 3 == 0]
        if len(ids) < 2: continue
        n = 6 if r[ids[0]] > .2 else 5 if r[ids[0]] > .1 else 4
        prev = None; u = None
        for k, i in enumerate(ids):
            d = (nodes[ids[min(k + 1, len(ids) - 1)]] - nodes[ids[max(k - 1, 0)]]).normalized()
            if u is None:
                up = Vector((0, 0, 1)) if abs(d.z) < .95 else Vector((1, 0, 0)); u = up.cross(d).normalized()
            else:   # parallel transport: the ring keeps its turn from one node to the next (no twist)
                u = (u - d * u.dot(d)).normalized()
            v = d.cross(u)
            rad = r[i] if not (k == 0 and frm is not None) else r[ids[1]] * 1.05
            rg = ring(nodes[i], u, v, rad, n)
            if prev:
                for j in range(n): bm.faces.new((prev[j], prev[(j + 1) % n], rg[(j + 1) % n], rg[j]))
            prev = rg
        # the end of the limb: closed off in a short point (the twigs beyond are left to the leaves)
        tip = bm.verts.new(nodes[ids[-1]] + d * r[ids[-1]] * 2)
        for j in range(n): bm.faces.new((prev[j], prev[(j + 1) % n], tip))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o

def crown_mesh(name, nodes, r, kids, seed, ctr, size, per_tip=1, cap=150, lobes_n=9, core_k=.62, flat=1.25, twig=.05):
    """leaf cards on the branch tips, plus a dark solid core in each clump of tips"""
    rnd = random.Random(seed * 7 + 1)
    lvl = [0] * len(nodes)   # how many nodes out to the furthest tip
    for i in range(len(nodes) - 1, -1, -1): lvl[i] = 0 if not kids[i] else 1 + max(lvl[c] for c in kids[i])
    tips = [nodes[i] for i in range(len(nodes)) if lvl[i] <= twig]   # (the leaves hang on all the outer twigs)
    rnd.shuffle(tips); tips = tips[:cap]
    cz = ctr.z
    def nrm(p):
        o = p - ctr; o = Vector((o.x, o.y, o.z * flat + .4)); return o.normalized()
    def shade(p, out): return .6 + .4 * max(0, min(1, out * .6 + (p.z - cz) * .14 + .45))
    V, N, Cc, UV, F = [], [], [], [], []
    rmax = max((t - Vector((ctr.x, ctr.y, t.z))).length for t in tips) or 1
    for t in tips:
        for _ in range(per_tip):
            p = t + Vector((rnd.uniform(-.25, .25), rnd.uniform(-.25, .25), rnd.uniform(-.15, .2)))
            no = nrm(p); out = .55 + .45 * min(1, (Vector((p.x, p.y, 0)) - Vector((ctr.x, ctr.y, 0))).length / rmax)
            f = (no + Vector((rnd.uniform(-.45, .45), rnd.uniform(-.45, .45), rnd.uniform(-.45, .45) + .25))).normalized()
            a = Vector((-f.y, f.x, 0)); a = a.normalized() if a.length > .2 else Vector((1, 0, 0)); b = f.cross(a)
            th = rnd.uniform(0, 6.28); u = a * math.cos(th) + b * math.sin(th); v = -a * math.sin(th) + b * math.cos(th)
            h = size * rnd.uniform(.5, .8); base = len(V)
            for sa, sb, uu, vv in ((-1, -1, 0, 0), (1, -1, .86, 0), (1, 1, .86, .86), (-1, 1, 0, .86)):
                q = p + (u * sa + v * sb) * h; V.append(q); N.append(nrm(q)); Cc.append(shade(q, out)); UV.append((uu, vv))
            F.append((base, base + 1, base + 2, base + 3))
    # the cores: cluster the tips into clumps (k-means), a dark low-poly ball in each
    cs = [tips[int(i * len(tips) / lobes_n)].copy() for i in range(lobes_n)]
    for _ in range(8):
        groups = [[] for _ in cs]
        for t in tips: groups[min(range(len(cs)), key=lambda k: (t - cs[k]).length)].append(t)
        cs = [sum(g, Vector()) / len(g) if g else cs[k] for k, g in enumerate(groups)]
    for k, c in enumerate(cs):
        g = groups[k]
        if len(g) < 3: continue
        rad = (sum((t - c).length for t in g) / len(g)) * core_k + .25
        bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1)
        base = len(V); idx = {}
        for vv in bm.verts:
            q = c + Vector((vv.co.x * rad, vv.co.y * rad, vv.co.z * rad * .8)); idx[vv.index] = len(V)
            V.append(q); N.append((vv.co * .35 + nrm(q) * .65).normalized()); Cc.append(shade(q, .4) * .55 * (.55 + .45 * max(0, min(1, (vv.co.z + 1) / 2)))); UV.append((.93, .93))
        for fc in bm.faces: F.append(tuple(idx[v.index] for v in fc.verts))
        bm.free()
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in V], [], F)
    uvl = me.uv_layers.new(name='UVMap'); ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for i, c in enumerate(Cc): ca.data[i].color = (c, c, c, 1)
    for poly in me.polygons:
        for li in poly.loop_indices: uvl.data[li].uv = UV[me.loops[li].vertex_index]
    me.normals_split_custom_set_from_vertices([tuple(n) for n in N])
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o

def oak(tag, seed):
    """live oak: about 9 m across at scale 1, a dome about 5.5 m high, the limbs low and spreading"""
    rnd0 = random.Random(seed)
    sx, sy = rnd0.uniform(4.3, 4.9), rnd0.uniform(4.0, 4.6)
    def env(rnd):
        while True:
            x, y, z = rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-.2, 1)
            d = x * x + y * y + z * z
            if d <= 1 and d > .2: return Vector((x * sx, y * sy, 3.0 + z * 2.5))
    lean = Vector((rnd0.uniform(-.25, .25), rnd0.uniform(-.25, .25), 0))
    trunk = [Vector((0, 0, 0)), Vector((0, 0, .45)) + lean * .2, Vector((0, 0, .9)) + lean * .5, Vector((0, 0, 1.25)) + lean * .7]
    nodes, parent = grow(seed, env, trunk, step=.34, infl=2.6, kill=.8, trop=Vector((0, 0, -.12)))
    r, kids = radii(nodes, parent, .36)
    w = wood_mesh(f'{tag}|wood', nodes, parent, r, kids, cut=.05)
    c = crown_mesh(f'{tag}|crown', nodes, r, kids, seed, Vector((0, 0, 3.3)), 1.15, per_tip=1, cap=170, lobes_n=11, core_k=.8, twig=2)
    return [w, c]

def cedar(tag, seed):
    """Ashe juniper: a few stems from near the ground, a dense irregular cone about 4.6 m high and 2.6 m wide"""
    rnd0 = random.Random(seed)
    def env(rnd):
        while True:
            x, y, z = rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(0, 1)
            w = 1.25 * (1 - z) ** .8 + .15
            if x * x + y * y <= 1 and z > .02: return Vector((x * w, y * w, .7 + z * 4.0))
    trunk = [Vector((0, 0, 0)), Vector((0, 0, .35)), Vector((rnd0.uniform(-.1, .1), rnd0.uniform(-.1, .1), .7))]
    nodes, parent = grow(seed, env, trunk, step=.22, infl=1.3, kill=.42, trop=Vector((0, 0, .2)), n_att=700)
    r, kids = radii(nodes, parent, .17)
    w = wood_mesh(f'{tag}|wood', nodes, parent, r, kids, cut=.04)
    c = crown_mesh(f'{tag}|crown', nodes, r, kids, seed, Vector((0, 0, 2.4)), .7, per_tip=1, cap=170, lobes_n=7, core_k=.85, flat=.8, twig=2)
    return [w, c]

TREES = [('oakA', oak, 11), ('oakB', oak, 23), ('oakC', oak, 37), ('cedarA', cedar, 5), ('cedarB', cedar, 9)]

def render(path, objs_by):
    sc = bpy.context.scene
    bpy.ops.object.light_add(type='SUN'); s = bpy.context.object; s.data.energy = 4; s.rotation_euler = (math.radians(40), 0, math.radians(30))
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (.5, .6, .75, 1)
    bpy.ops.object.camera_add(); cam = bpy.context.object; sc.camera = cam
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 16; sc.render.resolution_x, sc.render.resolution_y = 500, 400
    # leaves green and wood brown for the check (the game uses its own leaf texture)
    lm = bpy.data.materials.new('leafchk'); lm.use_nodes = True; lm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.12, .2, .05, 1)
    wm = bpy.data.materials.new('woodchk'); wm.use_nodes = True; wm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.12, .08, .05, 1)
    for tag, objs in objs_by.items():
        for o in bpy.data.objects:
            if o.type == 'MESH': o.hide_render = o not in objs
        for o in objs: o.data.materials.clear(); o.data.materials.append(lm if o.name.endswith('crown') else wm)
        for view, (loc, tz) in {'side': ((12, -9, 3.2), 2.6), 'top': ((9, -7, 13), 2.0)}.items():
            cam.location = Vector(loc); cam.rotation_euler = (Vector((0, 0, tz)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
            sc.render.filepath = os.path.join(path, f'{tag}_{view}.png'); bpy.ops.render.render(write_still=True)
        # wood alone
        for o in objs: o.hide_render = o.name.endswith('crown')
        cam.location = Vector((12, -9, 3.2)); cam.rotation_euler = (Vector((0, 0, 2.6)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(path, f'{tag}_wood.png'); bpy.ops.render.render(write_still=True)
        for o in objs: o.data.materials.clear()

def main():
    argv = sys.argv[1:]
    out = argv[0] if argv and not argv[0].startswith('--') else os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'models', 'trees.glb')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    by = {}
    for tag, fn, seed in TREES:
        objs = fn(tag, seed); by[tag] = objs
        for o in objs: print(o.name, sum(len(p.vertices) - 2 for p in o.data.polygons), 'triangles')
    if '--render' in argv: d = argv[argv.index('--render') + 1]; os.makedirs(d, exist_ok=True); render(d, by)
    for o in bpy.data.objects: o.select_set(o.type == 'MESH' and '|' in o.name)
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=True, export_texcoords=True, export_normals=True,
                              export_yup=True, export_materials='NONE', export_vertex_color='ACTIVE', export_all_vertex_colors=False)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import pack_glb
    print('wrote', out, pack_glb.pack(out, out))

if __name__ == '__main__':
    main()
