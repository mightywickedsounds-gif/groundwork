# Flowtown street furniture, built in Blender from code: python tools/blender/props.py [out.glb] [--render dir]
# Each prop is an object "<prop>|<part>" standing on its origin (Blender x forward, y left, z up = the game's x, -z, y),
# the same size and facing as the simple ones in scenery.js / draw.js it replaces. Colours come from the materials.
import bpy, bmesh, math, sys, os
from mathutils import Vector

C = {  # name: (colour (linear), roughness, metallic)
    'galv': ((.42, .44, .45), .45, .8), 'steel': ((.2, .21, .22), .5, .7), 'conc': ((.45, .44, .41), .9, 0),
    'wood': ((.2, .13, .075), .85, 0), 'woodlt': ((.28, .18, .1), .8, 0), 'red': ((.55, .04, .03), .5, .1), 'yellow': ((.8, .55, .03), .5, .1),
    'black': ((.025, .025, .028), .5, .2), 'green': ((.04, .11, .07), .55, .3), 'lens': ((.85, .85, .8), .1, 0), 'glass': ((.3, .38, .42), .1, .1),
    'white': ((.85, .85, .83), .5, 0), 'porcelain': ((.55, .5, .42), .3, 0), 'tank': ((.38, .4, .41), .5, .5), 'grey': ((.32, .33, .34), .5, .4),
    'blue': ((.03, .08, .3), .45, .2), 'dkgrey': ((.12, .12, .13), .5, .4),
}
def mat(n):
    m = bpy.data.materials.get(n)
    if m: return m
    c, r, me = C[n]; m = bpy.data.materials.new(n); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = me
    return m

LOOK = 'lamp'; PARTS = []
def obj(name, bm, m, smooth=True):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(mat(m))
    for p in me.polygons: p.use_smooth = smooth
    o = bpy.data.objects.new(f'{LOOK}|{name}', me); bpy.context.scene.collection.objects.link(o); PARTS.append(o); return o

def box(name, c, s, m, bevel=0., rot=None):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co = Vector((v.co.x * s[0], v.co.y * s[1], v.co.z * s[2]))
    if bevel: bmesh.ops.bevel(bm, geom=bm.edges[:] + bm.verts[:], offset=bevel, segments=2, affect='EDGES', profile=.5)
    if rot: bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=rot)
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector(c))
    return obj(name, bm, m, smooth=bevel > 0)

def lathe(name, prof, m, n=12, c=(0, 0, 0), cap=True):
    """turn a profile [(r, z), ...] (bottom to top) about the vertical axis"""
    bm = bmesh.new(); rings = []
    for r, z in prof:
        rings.append([bm.verts.new((c[0] + r * math.cos(2 * math.pi * k / n), c[1] + r * math.sin(2 * math.pi * k / n), c[2] + z)) for k in range(n)])
    for a, b in zip(rings, rings[1:]):
        for k in range(n): bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
    if cap:
        if prof[0][0] > 1e-4: bm.faces.new(rings[0][::-1])
        if prof[-1][0] > 1e-4: bm.faces.new(rings[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj(name, bm, m)

def tube(name, pts, r, m, n=8):
    """a round bar along a path of points"""
    bm = bmesh.new(); rings = []
    for i, p in enumerate(pts):
        p = Vector(p); a = Vector(pts[min(i + 1, len(pts) - 1)]) - Vector(pts[max(i - 1, 0)]); a.normalize()
        up = Vector((0, 0, 1)) if abs(a.z) < .9 else Vector((1, 0, 0)); u = up.cross(a); u.normalize(); v = a.cross(u)
        rings.append([bm.verts.new(p + (u * math.cos(2 * math.pi * k / n) + v * math.sin(2 * math.pi * k / n)) * r) for k in range(n)])
    for a, b in zip(rings, rings[1:]):
        for k in range(n): bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1]); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj(name, bm, m)

def cyl_x(name, c, r, L, m, n=10):   # a cylinder lying along x
    o = lathe(name, [(r, -L / 2), (r, L / 2)], m, n)
    o.data.transform(__import__('mathutils').Matrix.Rotation(math.pi / 2, 4, 'Y')); o.data.transform(__import__('mathutils').Matrix.Translation(c)); return o
def cyl_y(name, c, r, L, m, n=10):
    o = lathe(name, [(r, -L / 2), (r, L / 2)], m, n)
    o.data.transform(__import__('mathutils').Matrix.Rotation(math.pi / 2, 4, 'X')); o.data.transform(__import__('mathutils').Matrix.Translation(c)); return o

def arc(p0, p1, bulge, n=8):
    """points from p0 to p1 bowed up by `bulge` in the middle"""
    p0, p1 = Vector(p0), Vector(p1)
    return [p0.lerp(p1, t) + Vector((0, 0, bulge * math.sin(math.pi * t))) for t in (k / n for k in range(n + 1))]

def start(look):
    global LOOK, PARTS; LOOK = look; PARTS = []

# ---------- the props ----------
def lamp():   # Texas street light: a galvanised pole, an arm reaching over the road (game +z = Blender -y), a cobra head
    start('lamp')
    lathe('base', [(.2, 0), (.2, .35), (.15, .4)], 'conc', 10)
    lathe('pole', [(.12, .38), (.1, 3.5), (.075, 7.4), (.06, 7.55)], 'galv', 10)
    pts = [Vector((0, -(1.0 - math.cos(t * math.pi / 2)) * .35 - t * 1.25, 7.0 + math.sin(t * math.pi / 2) * .42)) for t in (k / 8 for k in range(9))]
    tube('arm', pts, .045, 'galv', 8)
    tube('brace', [(0, 0, 6.75), (0, -.35, 6.95), (0, -.8, 7.25)], .022, 'galv', 6)
    # the cobra head: a rounded housing, the lens underneath
    head = lathe('head', [(.0, -.38), (.1, -.36), (.15, -.2), (.16, .1), (.13, .3), (.07, .4), (0, .42)], 'grey', 10)
    head.data.transform(__import__('mathutils').Matrix.Diagonal((1.05, 1, .55, 1)) @ __import__('mathutils').Matrix.Rotation(math.pi / 2, 4, 'X'))
    head.data.transform(__import__('mathutils').Matrix.Translation((0, -1.72, 7.38)))
    box('lens', (0, -1.78, 7.29), (.22, .44, .03), 'lens', bevel=.01)
    box('pcell', (0, -1.55, 7.47), (.06, .06, .04), 'black')

def pole():   # wooden power pole: crossarm with insulators and braces, a transformer can, the ground wire
    start('pole')
    lathe('pole', [(.17, 0), (.15, 4), (.13, 9.5), (.1, 9.55)], 'wood', 9)
    box('arm', (0, 0, 8.9), (.12, 2.4, .12), 'woodlt')
    for s in (1, -1): tube(f'brace{s}', [(0, 0, 8.3), (0, s * .65, 8.84)], .02, 'steel', 5)
    for y in (-1.05, -.35, .35, 1.05):
        lathe(f'ins{y}', [(.025, 8.96), (.05, 8.98), (.05, 9.02), (.035, 9.04), (.045, 9.06), (.045, 9.1), (.02, 9.13)], 'porcelain', 8, c=(0, -y, 0))
    lathe('xf', [(.26, 7.2), (.28, 7.25), (.28, 7.9), (.26, 7.97), (.1, 8.0)], 'tank', 12, c=(.32, 0, 0))
    for s in (1, -1): lathe(f'bush{s}', [(.03, 7.98), (.03, 8.1), (.015, 8.12)], 'porcelain', 6, c=(.32, s * .1, 0))
    box('xfb', (.17, 0, 7.6), (.1, .12, .35), 'steel')
    tube('gw', [(-.16, 0, .3), (-.16, 0, 7.0)], .008, 'steel', 4)

def hydrant():   # the classic: flange, barrel, bonnet, two hose nozzles and the pumper nozzle, operating nut
    start('hydrant')
    lathe('body', [(.19, 0), (.19, .05), (.15, .07), (.14, .1), (.14, .5), (.16, .52), (.16, .56), (.15, .58)], 'red', 12)
    lathe('bonnet', [(.15, .57), (.155, .6), (.13, .68), (.08, .73), (.04, .75)], 'yellow', 12)
    lathe('nut', [(.035, .74), (.035, .8), (.025, .81)], 'yellow', 5)
    for s in (1, -1):
        cyl_y(f'noz{s}', (0, s * .19, .42), .045, .1, 'red', 8)
        cyl_y(f'cap{s}', (0, s * .245, .42), .052, .04, 'yellow', 6)
    cyl_x('pump', (.18, 0, .38), .065, .1, 'red', 10); cyl_x('pcap', (.24, 0, .38), .075, .04, 'yellow', 6)
    for s in (1, -1): lathe(f'bolt{s}', [(.012, .05), (.012, .08)], 'red', 4, c=(s * .16, 0, 0))

def bench():   # wooden slats on cast-iron ends (seat at 0.45 m, back towards game -z = Blender +y)
    start('bench')
    for k in range(4): box(f'seat{k}', (0, -.15 + k * .1, .45), (1.8, .085, .035), 'woodlt')
    for k in range(3): box(f'back{k}', (0, .22 + k * .006, .6 + k * .12), (1.8, .03, .085), 'woodlt', rot=__import__('mathutils').Matrix.Rotation(-.18, 3, 'X'))
    for x in (-.78, .78):
        tube(f'leg{x}', [(x, -.2, 0), (x, -.18, .43), (x, .15, .44), (x, .2, .43), (x, .2, 0)], .022, 'black', 6)
        tube(f'bk{x}', [(x, .17, .43), (x, .24, .62), (x, .28, .85)], .02, 'black', 6)
        tube(f'arm{x}', [(x, -.2, .43), (x, -.2, .62), (x, .12, .64)], .02, 'black', 6)

def bin_():   # a slatted litter bin with a dome lid
    start('bin')
    n = 14
    lathe('liner', [(.22, .04), (.24, .88)], 'black', 12)
    for k in range(n):
        a = 2 * math.pi * k / n
        box(f'slat{k}', (math.cos(a) * .255, math.sin(a) * .255, .46), (.04, .08, .8), 'green', rot=__import__('mathutils').Matrix.Rotation(a, 3, 'Z'))
    for z in (.12, .8): lathe(f'hoop{z}', [(.27, z - .02), (.27, z + .02)], 'green', 14)
    lathe('lid', [(.28, .87), (.29, .9), (.26, .95), (.15, .99), (0, 1.0)], 'green', 14)
    lathe('foot', [(.22, 0), (.22, .05)], 'black', 10)

def shelter():   # bus shelter: posts, a sloping roof with a fascia, a glass back and side, a bench inside
    start('shelter')
    for x in (-1.65, 1.65):
        for y in (.75, -.72): box(f'post{x}{y}', (x, y, 1.25), (.07, .07, 2.5), 'dkgrey')
    box('roof', (0, 0, 2.52), (3.5, 1.75, .06), 'dkgrey', rot=__import__('mathutils').Matrix.Rotation(.04, 3, 'X'))
    box('fascia', (0, -.86, 2.48), (3.5, .05, .18), 'dkgrey')
    box('back', (0, .75, 1.35), (3.25, .03, 2.0), 'glass'); box('backrail', (0, .75, .3), (3.3, .05, .06), 'dkgrey')
    box('side', (-1.65, 0, 1.35), (.03, 1.4, 2.0), 'glass'); box('ad', (1.65, .05, 1.3), (.06, 1.2, 1.8), 'white')
    for k in range(3): box(f'seat{k}', (0, .38 + k * .08, .46), (2.4, .07, .03), 'steel')
    for x in (-1, 1): box(f'sleg{x}', (x, .45, .22), (.05, .05, .45), 'dkgrey')

def mailboxes():   # a cluster box unit on its pedestal
    start('mailboxes')
    box('ped', (0, 0, .25), (.5, .3, .5), 'grey', bevel=.01)
    box('body', (0, 0, .95), (1.1, .5, .9), 'grey', bevel=.015)
    box('cap', (0, 0, 1.42), (1.14, .54, .05), 'grey', bevel=.01)
    for k in range(1, 4): box(f'v{k}', (-.55 + k * .275, -.252, .95), (.008, .004, .84), 'dkgrey')
    for k in range(1, 5): box(f'h{k}', (0, -.252, .5 + k * .18), (1.04, .004, .008), 'dkgrey')

def bollard():
    start('bollard')
    lathe('b', [(.11, 0), (.11, .84), (.09, .88), (.05, .9), (0, .91)], 'yellow', 10)
    for z in (.65, .72): lathe(f'r{z}', [(.112, z), (.112, z + .03)], 'white', 10)

def meter():   # a parking meter: post, the head with a dome window
    start('meter')
    lathe('post', [(.045, 0), (.04, 1.1)], 'grey', 8)
    box('head', (0, 0, 1.3), (.2, .16, .34), 'dkgrey', bevel=.03)
    lathe('dome', [(.07, 0), (.07, .05), (.05, .09), (0, .1)], 'glass', 8, c=(.0, 0, 1.38)).data.transform(__import__('mathutils').Matrix.Identity(4))
    box('slot', (.101, 0, 1.22), (.004, .06, .03), 'black')

def rack():   # three bent-pipe hoops
    start('rack')
    for k in range(3):
        y = (k - 1) * .5
        pts = [(-.38, y, 0), (-.38, y, .45)] + [(-.38 * math.cos(t * math.pi), y, .45 + .38 * math.sin(t * math.pi)) for t in (j / 8 for j in range(1, 8))] + [(.38, y, .45), (.38, y, 0)]
        tube(f'hoop{k}', pts, .028, 'galv', 6)

BUILD = {'lamp': lamp, 'pole': pole, 'hydrant': hydrant, 'bench': bench, 'bin': bin_, 'shelter': shelter, 'mailboxes': mailboxes, 'bollard': bollard, 'meter': meter, 'rack': rack}

def render(path):
    import math
    sc = bpy.context.scene
    bpy.ops.object.light_add(type='SUN'); s = bpy.context.object; s.data.energy = 4; s.rotation_euler = (math.radians(40), 0, math.radians(30))
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (.5, .6, .75, 1)
    bpy.ops.object.camera_add(); cam = bpy.context.object; sc.camera = cam
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 16; sc.render.resolution_x, sc.render.resolution_y = 400, 400
    for look in BUILD:
        objs = [o for o in bpy.data.objects if o.name.startswith(look + '|')]
        for o in bpy.data.objects:
            if o.type == 'MESH': o.hide_render = o not in objs
        zs = [ (o.matrix_world @ Vector(c)).z for o in objs for c in o.bound_box]; h = max(zs)
        tgt = Vector((0, 0, h * .5)); d = max(2.2, h * 1.6)
        cam.location = tgt + Vector((d * .8, -d * .6, d * .35)); cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(path, f'{look}.png'); bpy.ops.render.render(write_still=True)

def main():
    argv = sys.argv[1:]
    out = argv[0] if argv and not argv[0].startswith('--') else os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'models', 'props.glb')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for k, f in BUILD.items():
        f(); print(k, sum(len(p.vertices) - 2 for o in PARTS for p in o.data.polygons), 'triangles')
        if len(PARTS) > 1:   # one object per prop
            bpy.ops.object.select_all(action='DESELECT')
            for o in PARTS: o.select_set(True)
            bpy.context.view_layer.objects.active = PARTS[0]; bpy.ops.object.join(); PARTS[0].name = f'{k}|all'
    if '--render' in argv: d = argv[argv.index('--render') + 1]; os.makedirs(d, exist_ok=True); render(d)
    for o in bpy.data.objects: o.select_set(o.type == 'MESH' and '|' in o.name)
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=True, export_texcoords=False, export_normals=True, export_yup=True)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import pack_glb
    print('wrote', out, pack_glb.pack(out, out))

if __name__ == '__main__':
    main()
