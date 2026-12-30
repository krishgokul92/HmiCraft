"""Makes a GLB smaller: normals in 3 bytes, texture coordinates and weights in 2 bytes (KHR_mesh_quantization)."""
import json, struct
import numpy as np

TYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
SIZES = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def compact(path):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j, B = json.loads(b[20 : 20 + n]), b[28 + n :]
    views, out = [], bytearray()

    def store(raw, old=None, stride=None):
        while len(out) % 4:
            out.append(0)
        v = {'buffer': 0, 'byteOffset': len(out), 'byteLength': len(raw)}
        if old and 'target' in old:
            v['target'] = old['target']
        if stride:
            v['byteStride'] = stride
        out.extend(raw)
        views.append(v)
        return len(views) - 1

    def read(i):
        a = j['accessors'][i]
        v, t, k = j['bufferViews'][a['bufferView']], TYPES[a['componentType']], SIZES[a['type']]
        assert 'byteStride' not in v or v['byteStride'] == k * t().itemsize
        return np.frombuffer(B, t, a['count'] * k, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, k)

    use, uvs = {}, {}
    for m in j['meshes']:
        for p in m['primitives']:
            for name, i in p['attributes'].items():
                use[i] = name
                if name.startswith('TEXCOORD'):
                    uvs.setdefault((p['material'], int(name[-1])), []).append(i)
    # texture coordinates beyond 0 to 1 are divided; the material multiplies them again
    factor = {}
    for key, ids in uvs.items():
        most = max(float(np.abs(read(i)).max()) for i in ids)
        factor[key] = 1 if most <= 1 and min(float(read(i).min()) for i in ids) >= 0 else float(2 ** np.ceil(np.log2(max(most, 1e-6))))
        for i in ids:
            assert use.setdefault((i, 'factor'), factor[key]) == factor[key]
    for i, a in enumerate(j['accessors']):
        if 'bufferView' not in a:
            continue
        old, name, x = j['bufferViews'][a['bufferView']], use.get(i, ''), read(i)
        a.pop('byteOffset', None)
        if name == 'NORMAL':
            q = np.zeros((len(x), 4), np.int8)
            q[:, :3] = np.round(x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-9) * 127)
            a.update(componentType=5120, normalized=True, bufferView=store(q.tobytes(), old, 4))
        elif name.startswith('TEXCOORD'):
            f = use[(i, 'factor')]
            q = np.round(x * 65535).astype(np.uint16) if f == 1 else np.round(x / f * 32767).astype(np.int16)
            a.update(componentType=5123 if f == 1 else 5122, normalized=True, bufferView=store(q.tobytes(), old, 4))
        elif name.startswith('WEIGHTS') and a['componentType'] == 5126:
            q = np.floor(x * 255 + 0.5).astype(int)
            q[np.arange(len(q)), q.argmax(1)] += 255 - q.sum(1)
            a.update(componentType=5121, normalized=True, bufferView=store(q.astype(np.uint8).tobytes(), old, 4))
        else:
            a['bufferView'] = store(x.tobytes(), old)
        if name and name != 'POSITION':
            a.pop('min', None), a.pop('max', None)
    for im in j.get('images', []):
        v = j['bufferViews'][im['bufferView']]
        im['bufferView'] = store(B[v.get('byteOffset', 0) :][: v['byteLength']])

    def scale(info, material):
        if not info:
            return
        f = factor.get((material, info.get('texCoord', 0)), 1)
        if f != 1:
            info.setdefault('extensions', {})['KHR_texture_transform'] = {'scale': [f, f]}
            used.add('KHR_texture_transform')

    used = set(j.get('extensionsUsed', [])) | {'KHR_mesh_quantization'}
    for k, m in enumerate(j['materials']):
        pbr = m.get('pbrMetallicRoughness', {})
        for info in (m.get('normalTexture'), m.get('occlusionTexture'), m.get('emissiveTexture'), pbr.get('baseColorTexture'), pbr.get('metallicRoughnessTexture')):
            scale(info, k)
    j['extensionsUsed'] = sorted(used)
    j['extensionsRequired'] = sorted(set(j.get('extensionsRequired', [])) | {'KHR_mesh_quantization'})
    j['bufferViews'], j['buffers'] = views, [{'byteLength': len(out)}]
    t = json.dumps(j, separators=(',', ':')).encode()
    t += b' ' * (-len(t) % 4)
    while len(out) % 4:
        out.append(0)
    open(path, 'wb').write(struct.pack('<4sII', b'glTF', 2, 28 + len(t) + len(out)) + struct.pack('<I4s', len(t), b'JSON') + t + struct.pack('<I4s', len(out), b'BIN\0') + bytes(out))
