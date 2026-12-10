# The trailer's end card: the GRIDLOCK city-limit sign in 3D, dropping in, bouncing and settling, with a light sweeping
# across it. Rendered with Cycles on a transparent background (the edit lays it over the town).
#   python3 tools/trailer/logo.py <font.ttf> <outdir> [--still N] [--samples N]
# Writes <outdir>/logo_####.png (RGBA, 1920x1080, 30 fps). The font is the game's Overpass Black, converted to TTF.
import sys, math
import bpy, bmesh
from mathutils import Vector

args = sys.argv[1:]
FONT, OUT = args[0], args[1]
STILL = int(args[args.index('--still') + 1]) if '--still' in args else None
SAMPLES = int(args[args.index('--samples') + 1]) if '--samples' in args else 40
FRAMES = 84

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = SAMPLES
sc.cycles.use_denoising = True
sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
sc.render.fps = 30
sc.render.film_transparent = True
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGBA'
sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = 'AgX - Punchy'
sc.frame_start, sc.frame_end = 1, FRAMES

def srgb(h):
    h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c] + [1]

def mat(name, col, rough=.4, metal=0., emit=0., coat=0.):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(col)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if coat: b.inputs['Coat Weight'].default_value = coat
    if emit: b.inputs['Emission Color'].default_value = srgb(col); b.inputs['Emission Strength'].default_value = emit
    return m

GREEN = mat('green', '#0f6b3c', .34, 0, 0, .35)
WHITE = mat('white', '#f4f4ec', .25, 0, .35, .3)
METAL = mat('metal', '#9a9ea3', .38, .9)
BACK = mat('back', '#8d9196', .5, .8)

def rrect(w, h, r, n=10):
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n); pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts

def obj(name, me, m):
    o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); o.data.materials.append(m); return o

# the sign: a sheet (in the XZ plane, facing -Y), a white border line inset from the edge, the words, two posts
W, H, R = 6.2, 2.7, .28
root = bpy.data.objects.new('sign', None); sc.collection.objects.link(root)

me = bpy.data.meshes.new('panel'); bm = bmesh.new()
outline = rrect(W, H, R)
front = [bm.verts.new((x, 0, z)) for x, z in outline]; back = [bm.verts.new((x, .07, z)) for x, z in outline]
bm.faces.new(front[::-1]); bm.faces.new(back)
for i in range(len(outline)):
    j = (i + 1) % len(outline); bm.faces.new((front[i], front[j], back[j], back[i]))
bm.to_mesh(me); bm.free()
panel = obj('panel', me, GREEN); panel.data.materials.append(BACK); panel.parent = root
for p in panel.data.polygons: p.material_index = 1 if p.center.y > .06 else 0
bev = panel.modifiers.new('bevel', 'BEVEL'); bev.width = .012; bev.segments = 2; bev.limit_method = 'ANGLE'

def ring(w, h, r, t, y, name):
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    o, i = rrect(w, h, r), rrect(w - 2 * t, h - 2 * t, max(.02, r - t))
    vo = [bm.verts.new((x, y, z)) for x, z in o]; vi = [bm.verts.new((x, y, z)) for x, z in i]
    for k in range(len(o)):
        j = (k + 1) % len(o); bm.faces.new((vo[k], vi[k], vi[j], vo[j]))
    bm.to_mesh(me); bm.free()
    ob = obj(name, me, WHITE); ob.parent = root
    s = ob.modifiers.new('solid', 'SOLIDIFY'); s.thickness = .012; s.offset = 1
    return ob
ring(W - .16, H - .16, R - .08, .055, -.004, 'border')

def text(s, size, z, name, font):
    cu = bpy.data.curves.new(name, 'FONT'); cu.body = s; cu.font = font; cu.size = size
    cu.align_x = 'CENTER'; cu.align_y = 'CENTER'; cu.extrude = .018; cu.bevel_depth = .004; cu.space_character = 1.02
    ob = bpy.data.objects.new(name, cu); sc.collection.objects.link(ob); ob.data.materials.append(WHITE)
    ob.rotation_euler = (math.radians(90), 0, 0); ob.location = (0, -.02, z); ob.parent = root
    return ob
font = bpy.data.fonts.load(FONT)
text('GRIDLOCK', 1.32, .22, 'title', font)
text('CITY LIMIT', .38, -.78, 'limit', font)

for x in (-W * .28, W * .28):
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=.1, depth=4.2, location=(x, .12, -H / 2 - 2.1 + .5))
    post = bpy.context.active_object; post.data.materials.append(METAL); post.parent = root
    for p in post.data.polygons: p.use_smooth = True

# the drop: from above, spinning a little, a hard landing with an overshoot, then a slow sway
def key(f, z, rx, rz, s=1.0):
    root.location = (0, 0, z); root.rotation_euler = (math.radians(rx), 0, math.radians(rz)); root.scale = (s, s, s)
    root.keyframe_insert('location', frame=f); root.keyframe_insert('rotation_euler', frame=f); root.keyframe_insert('scale', frame=f)
key(1, 7.5, -25, -14, .9)
key(9, -.22, 6, 3, 1.04)
key(13, .12, -3, -1.5, .99)
key(17, -.04, 1.2, .6, 1.0)
key(22, 0, 0, 0, 1.0)
key(FRAMES, 0, -1.2, 2.2, 1.0)
for fc in root.animation_data.action.fcurves if hasattr(root.animation_data.action, 'fcurves') else []:
    for kp in fc.keyframe_points: kp.interpolation = 'BEZIER'

# camera: a slow push in
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 50
def ckey(f, y, z):
    cam.location = (0, y, z); d = Vector((0, 0, .05)) - cam.location; cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler(); cam.keyframe_insert('location', frame=f); cam.keyframe_insert('rotation_euler', frame=f)
ckey(1, -13.5, -.9); ckey(FRAMES, -11.6, -.7)

# light: warm key from the upper left, cool fill, a rim from behind, and a hard light that sweeps across (the glint)
def area(name, loc, energy, col, size, aim=(0, 0, 0)):
    L = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA')); sc.collection.objects.link(L)
    L.data.energy = energy; L.data.color = col; L.data.size = size; L.location = loc
    L.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); return L
area('key', (-10, -3, 6), 650, (1, .86, .68), 5)
area('fill', (7, -6, -1), 160, (.7, .8, 1), 6)
area('rim', (0, 5, 4), 700, (1, .75, .5), 4)
sweep = area('sweep', (-9, -5, 1.5), 0, (1, 1, 1), .6)
sweep.data.shape = 'RECTANGLE'; sweep.data.size = .12; sweep.data.size_y = 6
for f, x, e in ((24, -9, 0), (30, -6, 1500), (46, 7, 1500), (52, 10, 0)):
    sweep.location.x = x; sweep.data.energy = e; sweep.rotation_euler = (Vector((x * .2, 0, 0)) - sweep.location).to_track_quat('-Z', 'Y').to_euler()
    sweep.keyframe_insert('location', frame=f); sweep.keyframe_insert('rotation_euler', frame=f); sweep.data.keyframe_insert('energy', frame=f)

world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (.55, .45, .4, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = .22

sc.render.filepath = OUT.rstrip('/') + '/logo_'
if STILL is not None:
    sc.frame_set(STILL); sc.render.filepath = OUT.rstrip('/') + f'/still_{STILL:04d}.png'
    bpy.ops.render.render(write_still=True)
else:
    bpy.ops.render.render(animation=True)
print('done')
