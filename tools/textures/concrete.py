"""Real concrete, made in Blender: blender -b --factory-startup -P tools/textures/concrete.py -- out.npz [size]
(make_maps.py runs this by itself.)

Two surfaces, 1.5 m square, that repeat without a seam (the noise is 4D, wrapped round a torus):
  panel  one sidewalk panel: a broom finish across the walk, a trowelled smooth border and tooled joints, lying exactly
         where walkTex() in draw.js paints them (512 px: joint = the first 5 px from the left and from the top, border = 22 px)
  plain  cast or troweled concrete with no joints (gutters, curb tops, bridges): fine grain, small air holes
Each is baked with Cycles from a node material: height (metres) and roughness, written as float arrays, row 0 at the bottom.
"""
import sys
import bpy
import numpy as np

ARGS = sys.argv[sys.argv.index('--') + 1:]
SIZE = int(ARGS[1]) if len(ARGS) > 1 else 512
JOINT, BORDER = 2.5 / 512, 22 / 512      # centre of the joint and width of the border, as shares of the tile

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 16      # (16 samples a pixel: no jagged edges)
bpy.ops.mesh.primitive_plane_add(size=1)
plane = bpy.context.object


class Nodes:
    """A small wrapper, so the maths below reads like maths."""
    def __init__(self, name):
        self.mat = bpy.data.materials.new(name); self.mat.use_nodes = True
        self.t = self.mat.node_tree; self.t.nodes.clear()
        sep = self.t.nodes.new('ShaderNodeSeparateXYZ'); self.t.links.new(self.t.nodes.new('ShaderNodeTexCoord').outputs['UV'], sep.inputs[0])
        self.u, self.v = sep.outputs[0], sep.outputs[1]

    def put(self, sock, x):
        if isinstance(x, (int, float)): sock.default_value = x
        else: self.t.links.new(x, sock)

    def m(self, op, a, b=0., c=0.):
        n = self.t.nodes.new('ShaderNodeMath'); n.operation = op
        for s, x in zip(n.inputs, (a, b, c)): self.put(s, x)
        return n.outputs[0]

    def add(self, a, b): return self.m('ADD', a, b)
    def mul(self, a, b): return self.m('MULTIPLY', a, b)

    def step(self, x, a, b):
        """smoothstep from a to b (1 to 0 when a > b)"""
        n = self.t.nodes.new('ShaderNodeMapRange'); n.interpolation_type = 'SMOOTHSTEP'; lo, hi = min(a, b), max(a, b)
        for s, val in zip(n.inputs, (x, lo, hi, 0. if a < b else 1., 1. if a < b else 0.)): self.put(s, val)
        return n.outputs[0]

    def torus(self, node, nu, nv, seed):
        """feed a 4D texture a point on a torus: nu x nv features across the tile, and the edges meet"""
        xyz = self.t.nodes.new('ShaderNodeCombineXYZ'); co = []
        for x, n in ((self.u, nu), (self.v, nv)):
            a = self.mul(x, 2 * np.pi); co += [self.add(self.mul(self.m('COSINE', a), n / (2 * np.pi)), seed), self.add(self.mul(self.m('SINE', a), n / (2 * np.pi)), seed * 1.7)]
        for s, x in zip(xyz.inputs, co): self.put(s, x)
        self.put(node.inputs['Vector'], xyz.outputs[0]); self.put(node.inputs['W'], co[3]); node.inputs['Scale'].default_value = 1
        return node

    def noise(self, nu, nv, seed, detail=2.):
        """-1 .. 1, about"""
        n = self.t.nodes.new('ShaderNodeTexNoise'); n.noise_dimensions = '4D'; n.inputs['Detail'].default_value = detail
        return self.mul(self.add(self.torus(n, nu, nv, seed).outputs[0], -.5), 3.)

    def holes(self, n, seed, r):
        """1 in the middle of scattered round holes, 0 elsewhere"""
        x = self.t.nodes.new('ShaderNodeTexVoronoi'); x.voronoi_dimensions = '4D'; x.feature = 'F1'
        return self.step(self.torus(x, n, n, seed).outputs['Distance'], r, r * .45)

    def bake(self, x):
        em = self.t.nodes.new('ShaderNodeEmission'); self.put(em.inputs[0], x)
        out = self.t.nodes.new('ShaderNodeOutputMaterial'); self.t.links.new(em.outputs[0], out.inputs[0]); out.is_active_output = True
        img = bpy.data.images.new('bake', SIZE, SIZE, alpha=False, float_buffer=True); img.colorspace_settings.name = 'Non-Color'
        tex = self.t.nodes.new('ShaderNodeTexImage'); tex.image = img; self.t.nodes.active = tex
        plane.data.materials.clear(); plane.data.materials.append(self.mat)
        bpy.ops.object.bake(type='EMIT', margin=0)
        a = np.empty(SIZE * SIZE * 4, np.float32); img.pixels.foreach_get(a)
        return a.reshape(SIZE, SIZE, 4)[:, :, 0].copy()


def grain(N):
    """sand and fine stone showing through the paste, and the slab never quite flat"""
    return N.add(N.mul(N.noise(190, 190, 3.1), .00022), N.mul(N.noise(34, 34, 7.7, 3.), .0005))


def panel():
    N = Nodes('panel')
    # how far from the joints (the left edge and the top edge of the tile, wrapped round)
    du = N.m('ABSOLUTE', N.m('WRAP', N.add(N.u, -JOINT), .5, -.5)); dv = N.m('ABSOLUTE', N.m('WRAP', N.add(N.v, JOINT), .5, -.5))
    d = N.m('MINIMUM', du, dv)
    field = N.step(d, BORDER * .8, BORDER * 1.15)                     # 0 on the trowelled border, 1 on the broomed part
    broom = N.add(N.noise(150, 4, 11.3, 1.), N.mul(N.noise(60, 3, 5.9, 1.), .6))      # bristle marks running across the walk
    groove = N.step(d, 5.5 / 512, 1.2 / 512)                          # the tooled joint, its edges rounded over
    worn = N.holes(46, 2.3, .22)
    h = N.add(grain(N), N.mul(N.mul(broom, field), .00055))
    h = N.add(h, N.add(N.mul(groove, -.0075), N.mul(N.mul(worn, field), -.0012)))
    # smooth where the trowel went, duller on the brush marks, dullest where dirt sits: the joints and the holes
    r = N.add(N.add(.66, N.mul(field, .16)), N.mul(N.mul(broom, field), -.07))
    r = N.add(N.add(r, N.mul(N.noise(34, 34, 7.7, 3.), -.05)), N.add(N.mul(groove, .3), N.mul(N.mul(worn, field), .12)))
    return N.bake(h), N.bake(r)


def swirl(N):
    """the faint arcs a hand trowel leaves: many small sweeps round scattered spots, none of them a whole ring (a patchy
    mask breaks each one up), so a long curb doesn't show the same circles again and again"""
    total = 0.
    for k in range(16):
        cu, cv, r0 = (k * .7549 + .12) % 1, (k * .5698 + .2) % 1, .09 + .13 * ((k * .618) % 1)      # (spread evenly, in no visible order)
        du = N.m('WRAP', N.add(N.u, -cu), .5, -.5); dv = N.m('WRAP', N.add(N.v, -cv), .5, -.5)
        r = N.m('SQRT', N.add(N.mul(du, du), N.mul(dv, dv)))
        n = N.t.nodes.new('ShaderNodeTexNoise'); n.noise_dimensions = '1D'; n.inputs['Scale'].default_value = 70; n.inputs['Detail'].default_value = 2
        N.put(n.inputs['W'], N.add(r, k * 3.7))
        band = N.mul(N.mul(N.step(r, r0 - .08, r0 - .02), N.step(r, r0 + .08, r0 + .02)), N.step(N.noise(5, 5, 20.3 + k * 2.9, 1.), -.05, .5))
        total = N.add(total, N.mul(N.mul(N.add(n.outputs[0], -.5), 3.), band))
    return total


def plain():
    N = Nodes('plain')
    pits = N.m('MAXIMUM', N.mul(N.holes(95, 4.1, .16), .8), N.holes(190, 9.2, .2)); arcs = swirl(N)
    h = N.add(N.add(grain(N), N.mul(arcs, .00009)), N.mul(pits, -.0013))
    r = N.add(N.add(.77, N.mul(N.noise(34, 34, 7.7, 3.), -.05)), N.add(N.mul(N.noise(9, 9, 1.9, 2.), .04), N.mul(pits, .16)))
    return N.bake(h), N.bake(N.add(r, N.mul(arcs, -.010)))


(ph, pr), (sh, sr) = panel(), plain()
np.savez_compressed(ARGS[0], panel_h=ph, panel_r=pr, plain_h=sh, plain_r=sr)
