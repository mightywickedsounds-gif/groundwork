# Shrink a GLB from Blender to about half its size (KHR_mesh_quantization, which three.js and Blender both read):
# positions as 16-bit integers scaled by each node, normals as 8-bit, indices as 16-bit where they fit.
#   python tools/blender/pack_glb.py in.glb [out.glb]
import json, struct, sys
import numpy as np

def read(path):
    b = open(path, 'rb').read()
    assert b[:4] == b'glTF'
    o, js, bn = 12, None, None
    while o < len(b):
        ln, ty = struct.unpack_from('<II', b, o)
        if ty == 0x4E4F534A: js = json.loads(b[o + 8:o + 8 + ln])
        elif ty == 0x004E4942: bn = b[o + 8:o + 8 + ln]
        o += 8 + ln
    return js, bn

def arr(js, bn, i):
    a = js['accessors'][i]; v = js['bufferViews'][a['bufferView']]
    n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[a['componentType']]
    off = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    assert not v.get('byteStride') or v['byteStride'] == n * np.dtype(dt).itemsize
    return np.frombuffer(bn, dtype=dt, count=a['count'] * n, offset=off).reshape(a['count'], n)

def pack(src, dst):
    js, bn = read(src)
    import copy; js_src = copy.deepcopy(js)
    out = bytearray(); views = []; accs = []
    def add(data, target, stride=None):
        while len(out) % 4: out.append(0)
        v = {'buffer': 0, 'byteOffset': len(out), 'byteLength': len(data), 'target': target}
        if stride: v['byteStride'] = stride
        out.extend(data); views.append(v); return len(views) - 1
    for nd in js['nodes']:
        if 'mesh' not in nd: continue
        assert not any(k in nd for k in ('matrix', 'rotation', 'scale')) or nd.get('scale', [1, 1, 1]) == [1, 1, 1], 'node transforms not supported'
        t0 = np.array(nd.get('translation', [0, 0, 0]), dtype=np.float64)
        mesh = js['meshes'][nd['mesh']]
        P = np.concatenate([arr(js, bn, p['attributes']['POSITION']) for p in mesh['primitives']]).astype(np.float64)
        lo, hi = P.min(0), P.max(0); c = (lo + hi) / 2; e = np.maximum((hi - lo) / 2, 1e-4)
        nd['translation'] = list(map(float, t0 + c)); nd['scale'] = list(map(float, e))
        # one buffer view each for the mesh's positions, normals and indices; each primitive's accessors point into them
        prims = mesh['primitives']; posb, nrmb, ixb = bytearray(), bytearray(), bytearray(); pa = []
        for p in prims:
            pos = arr(js, bn, p['attributes']['POSITION']).astype(np.float64)
            q = np.clip(np.round((pos - c) / e * 32767), -32767, 32767).astype(np.int16)
            q4 = np.zeros((len(q), 4), np.int16); q4[:, :3] = q
            nrm = arr(js, bn, p['attributes']['NORMAL']).astype(np.float64)
            nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
            nq = np.zeros((len(nrm), 4), np.int8); nq[:, :3] = np.clip(np.round(nrm * 127), -127, 127)
            ix = arr(js, bn, p['indices']).ravel()
            pa.append((len(posb), len(nrmb), len(ixb), q, len(ix)))
            posb += q4.tobytes(); nrmb += nq.tobytes(); ixb += ix.astype(np.uint16).tobytes()
            assert ix.max() < 65536
        vp, vn, vi = add(bytes(posb), 34962, 8), add(bytes(nrmb), 34962, 4), add(bytes(ixb), 34963)
        for p, (op, on, oi, q, ni) in zip(prims, pa):
            accs.append({'bufferView': vp, 'byteOffset': op, 'componentType': 5122, 'normalized': True, 'count': len(q), 'type': 'VEC3', 'min': [int(x) for x in q.min(0)], 'max': [int(x) for x in q.max(0)]})
            accs.append({'bufferView': vn, 'byteOffset': on, 'componentType': 5120, 'normalized': True, 'count': len(q), 'type': 'VEC3'})
            accs.append({'bufferView': vi, 'byteOffset': oi, 'componentType': 5123, 'count': ni, 'type': 'SCALAR'})
            keep = {'POSITION': len(accs) - 3, 'NORMAL': len(accs) - 2}; p['indices'] = len(accs) - 1
            # texture coordinates and vertex colours (the trees) are kept as plain floats
            for k in ('TEXCOORD_0', 'COLOR_0'):
                if k in p['attributes']:
                    a = js_src['accessors'][p['attributes'][k]]; d = arr(js_src, bn, p['attributes'][k]).astype(np.float32)
                    if a.get('normalized'): d = d / {5121: 255., 5123: 65535.}.get(a['componentType'], 1.)
                    if k == 'COLOR_0': d = d[:, :3]
                    vi2 = add(np.ascontiguousarray(d).tobytes(), 34962)
                    accs.append({'bufferView': vi2, 'componentType': 5126, 'count': len(d), 'type': 'VEC2' if d.shape[1] == 2 else 'VEC3'}); keep[k] = len(accs) - 1
            p['attributes'] = keep
            p.pop('extras', None)
    for m in js.get('materials', []):   # (only the name, colour, roughness and metal are read)
        pb = m.get('pbrMetallicRoughness', {})
        for k in list(m):
            if k not in ('name', 'pbrMetallicRoughness'): del m[k]
    while len(out) % 4: out.append(0)
    js['accessors'] = accs; js['bufferViews'] = views; js['buffers'] = [{'byteLength': len(out)}]
    for k in ('extensionsUsed', 'extensionsRequired'): js[k] = sorted(set(js.get(k, []) + ['KHR_mesh_quantization']))
    j = json.dumps(js, separators=(',', ':')).encode()
    j += b' ' * ((4 - len(j) % 4) % 4)
    total = 12 + 8 + len(j) + 8 + len(out)
    with open(dst, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total)); f.write(struct.pack('<II', len(j), 0x4E4F534A)); f.write(j)
        f.write(struct.pack('<II', len(out), 0x004E4942)); f.write(out)
    return total

if __name__ == '__main__':
    src = sys.argv[1]; dst = sys.argv[2] if len(sys.argv) > 2 else src
    print('packed', dst, pack(src, dst))
