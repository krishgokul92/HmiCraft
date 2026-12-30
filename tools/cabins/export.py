"""Writes the cabin as HmiCraft reads it.

  export.py -- <prepared.blend> <light folder> <mood> <icons.png> <grain.png> <street.jpg> <out.glb>

Mood `app`: the model for the in-vehicle view of the editor. The view gives it its light, the street
and the color of its light lines; next to it goes a .json that says where the displays are.
"""
import bpy, json, math, os, struct, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cars import CYCLE, CYCLE_TURN, N, REACH
from mathutils import Vector
from unseen import drop, eyes_of, unseen
from outside import OPEN_RADIUS, mirror_pictures, road, round_mirrors, surroundings
src, folder, mood, icons, grain, street, out = sys.argv[sys.argv.index('--') + 1 :][:7]
bpy.ops.wm.open_mainfile(filepath=src)
O = bpy.data.objects
APP = mood == 'app'
K = {} if APP else json.load(open(f'{folder}/scale-{mood}.json'))
BLACK = {'Gap', 'Dark'}
BUMP = {'Pad': 0.30, 'Lower': 0.26, 'Leather': 0.24, 'Plastic': 0.14, 'Band': 0.12, 'Seat': 0.26, 'Mark12': 0.24, 'Perf': 0.45, 'SeatMid': 0.45, 'Panel': 0.14, 'Rubber': 0.16, 'Key': 0.08, 'Cap': 0.10, 'Tire': 0.20}
PERFORATED = {'Perf', 'SeatMid'}
PATTERN = {'Grain': 'wood.png', 'Weave': 'weave.png'}
occ = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
occ.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
IMG = {}


def image(p, space):
    if p not in IMG:
        IMG[p] = bpy.data.images.load(p)
        IMG[p].colorspace_settings.name = space
    return IMG[p]


FACTOR = {}
BLANK = bpy.data.images.new('blank', 4, 4)  # its place is taken by the light and the street of the view
BLANK.generated_color = (1, 1, 1, 1)
BLANK.pack()
AMBIENT = float(os.environ.get('CABIN_AMBIENT', '0.22'))  # strength of the lines of light


def material(name, m, g):
    if m.name in PATTERN:
        return unlit(name, image(os.path.join(os.path.dirname(grain), PATTERN[m.name]), 'sRGB'), True, 'grain')
    old = m.node_tree.nodes['Principled BSDF'].inputs
    col, metal = list(old['Base Color'].default_value)[:3], old['Metallic'].default_value
    n = bpy.data.materials.new(name)
    n.use_nodes = True
    nt = n.node_tree
    b = nt.nodes['Principled BSDF'].inputs
    if m.name == 'Ambient':
        b['Base Color'].default_value = (0, 0, 0, 1)
        b['Emission Color'].default_value = (1, 1, 1, 1)
        b['Emission Strength'].default_value = 1 if APP else AMBIENT
        return n
    black = m.name in BLACK
    b['Base Color'].default_value = (*(col if metal > 0.5 or black else (0, 0, 0)), 1)
    b['Metallic'].default_value, b['Roughness'].default_value = metal, old['Roughness'].default_value
    if old['Coat Weight'].default_value > 0:
        b['Coat Weight'].default_value, b['Coat Roughness'].default_value = old['Coat Weight'].default_value, old['Coat Roughness'].default_value
    if black:
        b['Specular IOR Level'].default_value = 0.1
        return n
    uv = nt.nodes.new('ShaderNodeUVMap')
    uv.uv_map = 'light'
    if metal < 0.5:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = BLANK if APP else image(f'{folder}/{g}-light-{mood}.jpg', 'sRGB')
        nt.links.new(uv.outputs[0], t.inputs[0])
        nt.links.new(t.outputs[0], b['Emission Color'])
        b['Emission Strength'].default_value = 1 if APP else K[g]
        FACTOR[name] = [round(float(c), 5) for c in col]
    t = nt.nodes.new('ShaderNodeTexImage')
    t.image = image(f'{folder}/{g}-open.jpg', 'Non-Color')
    nt.links.new(uv.outputs[0], t.inputs[0])
    s = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(t.outputs[0], s.inputs[0])
    q = nt.nodes.new('ShaderNodeGroup')
    q.node_tree = occ
    nt.links.new(s.outputs[0], q.inputs['Occlusion'])
    if m.name in BUMP:
        u = nt.nodes.new('ShaderNodeUVMap')
        u.uv_map = 'grain'
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = image(os.path.join(os.path.dirname(grain), 'perf.png') if m.name in PERFORATED else grain, 'Non-Color')
        k = nt.nodes.new('ShaderNodeNormalMap')
        k.uv_map = 'grain'
        k.inputs['Strength'].default_value = BUMP[m.name]
        nt.links.new(u.outputs[0], t.inputs[0])
        nt.links.new(t.outputs[0], k.inputs['Color'])
        nt.links.new(k.outputs[0], b['Normal'])
    return n


def unlit(name, img, alpha=False, uv=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.remove(nt.nodes['Principled BSDF'])
    e, t = nt.nodes.new('ShaderNodeBackground'), nt.nodes.new('ShaderNodeTexImage')
    t.image = img
    if uv:
        u = nt.nodes.new('ShaderNodeUVMap')
        u.uv_map = uv
        nt.links.new(u.outputs[0], t.inputs[0])
    nt.links.new(t.outputs[0], e.inputs[0])
    end = nt.nodes['Material Output'].inputs[0]
    if alpha:
        x, r = nt.nodes.new('ShaderNodeMixShader'), nt.nodes.new('ShaderNodeBsdfTransparent')
        nt.links.new(t.outputs[1], x.inputs[0])
        nt.links.new(r.outputs[0], x.inputs[1])
        nt.links.new(e.outputs[0], x.inputs[2])
        nt.links.new(x.outputs[0], end)
        m.surface_render_method = 'BLENDED'
    else:
        nt.links.new(e.outputs[0], end)
    return m


PIXELS = {'Body': 2048, 'Cluster': 512 if CYCLE else 2048, 'Wheel_': 1024, 'With': 1024, 'Without': 1024, 'Center': 256}


def merge_slivers(me, name, thin=4):
    """Pieces of the light picture thinner than a few pixels take color from their neighbors in the picture.
    Their faces look up the light at the edge of the piece they touch on the model instead."""
    lay = me.uv_layers['light'].data
    uv = np.empty(len(me.loops) * 2, np.float32)
    lay.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    nf = len(me.polygons)
    vi, st, tot = np.empty(len(uv), np.int32), np.empty(nf, np.int32), np.empty(nf, np.int32)
    me.loops.foreach_get('vertex_index', vi)
    me.polygons.foreach_get('loop_start', st)
    me.polygons.foreach_get('loop_total', tot)
    no = np.empty(nf * 3, np.float32)
    me.polygons.foreach_get('normal', no)
    no = no.reshape(-1, 3)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    face = np.repeat(np.arange(nf), tot)
    nxt = np.arange(len(vi)) + 1
    nxt[st + tot - 1] = st
    # islands: faces that share an edge with the same place in the picture
    q, sw = np.round(uv * 2**18).astype(np.int64), vi > vi[nxt]
    key = np.column_stack([np.where(sw, vi[nxt], vi), np.where(sw, vi, vi[nxt]), np.where(sw[:, None], q[nxt], q), np.where(sw[:, None], q, q[nxt])])
    o = np.lexsort(key.T[::-1])
    par = list(range(nf))

    def root(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    for i in np.nonzero((key[o][1:] == key[o][:-1]).all(1))[0]:
        a, b = root(face[o[i]]), root(face[o[i + 1]])
        if a != b:
            par[a] = b
    ids, isl = np.unique([root(i) for i in range(nf)], return_inverse=True)
    p = uv * PIXELS[name]
    area = np.abs(np.bincount(face, (p[:, 0] * p[nxt][:, 1] - p[nxt][:, 0] * p[:, 1]) / 2, nf))
    lo, hi = np.full((len(ids), 2), 1e9), np.full((len(ids), 2), -1e9)
    np.minimum.at(lo, isl[face], p)
    np.maximum.at(hi, isl[face], p)
    A = np.bincount(isl, area)
    bad = (A > 0) & (A / np.maximum(np.hypot(*(hi - lo).T), 1e-6) < thin)
    at = [[] for _ in range(len(co))]  # faces at a vertex
    for l, v in enumerate(vi):
        at[v].append(face[l])
    goal = np.where(bad[isl], -1, isl)
    goal[A[isl] == 0] = -2
    todo = [f for f in range(nf) if goal[f] == -1]
    for _step in range(12):
        new = {}
        for f in todo:
            best = {}
            for l in range(st[f], st[f] + tot[f]):
                for g in at[vi[l]]:
                    if goal[g] >= 0 and no[g] @ no[f] > 0.5:
                        best[goal[g]] = best.get(goal[g], 0) + 1 + no[g] @ no[f]
            if best:
                new[f] = max(best, key=best.get)
        for f, g in new.items():
            goal[f] = g
        todo = [f for f in todo if f not in new]
        if not new:
            break
    fixed = alone = 0
    loops_of, tris_of = {}, {}

    def inside(g, pts, slack=2.0):
        """Do these places of the picture lie on piece g (or at most `slack` pixels beside it)?"""
        if g not in tris_of:
            T = []
            for f in np.nonzero(isl == g)[0]:
                c = p[st[f] : st[f] + tot[f]]
                T += [(c[0], c[m], c[m + 1]) for m in range(1, len(c) - 1)]
            T = np.array(T)
            e1, e2 = T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]
            T[e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0] < 0] = T[e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0] < 0][:, ::-1]
            tris_of[g] = T
        T = tris_of[g]
        for x in pts:
            ok = np.ones(len(T), bool)
            for m in range(3):
                a, b = T[:, m], T[:, (m + 1) % 3]
                e = b - a
                ok &= (e[:, 0] * (x[1] - a[:, 1]) - e[:, 1] * (x[0] - a[:, 0])) / np.maximum(np.hypot(e[:, 0], e[:, 1]), 1e-6) > -slack
            if not ok.any():
                return False
        return True

    for f in np.nonzero(bad[isl] & (goal >= 0))[0]:
        g = goal[f]
        if g not in loops_of:
            loops_of[g] = np.nonzero(isl[face] == g)[0]
        ls = loops_of[g]
        own = range(st[f], st[f] + tot[f])
        new = np.array([uv[ls[int(((co[vi[ls]] - co[vi[l]]) ** 2).sum(1).argmin())]] for l in own])
        q = new * PIXELS[name]
        if not inside(g, [q.mean(0)] + [(q[m] + q[m - 1]) / 2 for m in range(len(q))]):
            # it would look across a gap: one place for the whole face
            c = co[vi[list(own)]].mean(0)
            new[:] = uv[ls[int(((co[vi[ls]] - c) ** 2).sum(1).argmin())]]
            alone += 1
        uv[list(own)] = new
        fixed += 1
    lay.foreach_set('uv', uv.ravel())
    print('SLIVERS', name, int(bad.sum()), 'thin pieces,', fixed, 'faces moved,', alone, 'of them to one place,', len(todo), 'faces left')


def with_wheel():
    """Column and stalks lie in the body for the light, but with the numbers of another vehicle the stalks and
    their pictograms go with the wheel, and the column reaches from it to its place in the dashboard. Both become
    parts under the wheel, with its directions."""
    wheel, to = O['Wheel'], bpy.data.libraries
    for start, new in (('Column', 'Column'), ('Stalk', 'Stalks')):
        before = set(O)
        with to.load(src.replace('-groups', '')) as (have, want):
            want.objects = [n for n in have.objects if n.startswith(start)]
        at = np.concatenate([np.array([o.matrix_world @ v.co for v in o.data.vertices]) for o in want.objects])
        for o in set(O) - before:
            O.remove(o)
        places = {tuple(p) for k in (-4e-5, 0, 4e-5) for p in np.round(at + k, 4)}
        lo, hi = at.min(0) - 0.004, at.max(0) + 0.004
        marks = [o.name for o in O if o.name.startswith('Marks') and o.parent is None] if start == 'Stalk' else []
        for name in ['Body', *marks]:
            o = O[name]
            M = np.array(o.matrix_world)
            co = np.empty(len(o.data.vertices) * 3, np.float32)
            o.data.vertices.foreach_get('co', co)
            co = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
            if name == 'Body':
                its = np.array([tuple(p) in places for p in np.round(co, 4)])
            else:  # a pictogram lies a hair above its stalk
                its = ((co > lo) & (co < hi)).all(1)
            part = np.array([its[list(p.vertices)].all() for p in o.data.polygons], bool)
            print('WHEEL', new, name, int(part.sum()), 'of', len(part), 'faces')
            if not part.any():
                continue
            q = o if part.all() else None
            if q is None:
                drop(o, part, new if name == 'Body' else name + 'Stalks')
                q = O[new if name == 'Body' else name + 'Stalks']
            q.data.transform(wheel.matrix_world.inverted() @ q.matrix_world)
            q.parent = wheel
            q.matrix_parent_inverse.identity()
            q.matrix_basis.identity()


for g in ('Body', 'Cluster', 'Wheel_', 'With', 'Without', 'Center'):
    if g not in O:
        continue
    o = O[g]
    merge_slivers(o.data, g)
    if APP:
        gone = unseen(o, eyes_of(N, REACH))
        print('UNSEEN', g, int(gone.sum()), 'of', len(gone), 'faces')
        drop(o, gone)
    more = [O[g + k] for k in ('Seams', 'Layers') if g + k in O]
    if more:
        for q in O:
            q.select_set(q is o or q in more)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.join()
    for s in o.material_slots:
        s.material = material(f'{g}.{s.material.name}', s.material, g)
    if 'density' in o.data.attributes:
        o.data.attributes.remove(o.data.attributes['density'])
if APP and not CYCLE:
    with_wheel()
mk = unlit('Marks', image(icons, 'sRGB'), True)
for o in O:
    if o.name.startswith('Marks'):
        o.data.materials.clear()
        o.data.materials.append(mk)
dot = bpy.data.images.new('screen', 4, 4)
gl = bpy.data.materials.new('Glass')  # what a dark display mirrors
gl.use_nodes = True
gb = gl.node_tree.nodes['Principled BSDF'].inputs
gb['Base Color'].default_value, gb['Roughness'].default_value = (0.002, 0.002, 0.0022, 1), 0.10
gb['Specular IOR Level'].default_value = 0.24  # a coating against reflections
DISPLAYS = ('Ic',) if CYCLE else ('Ic', 'Ivi')
for n in [p + 'Screen' for p in DISPLAYS]:
    c = O[n].copy()
    c.data = O[n].data.copy()
    c.name = n.replace('Screen', 'Glass')
    bpy.context.scene.collection.objects.link(c)
    glass = gl
    if APP:  # each is an opening for its own display
        glass = gl.copy()
        glass.name = c.name
    for o, m in ((O[n], unlit(n, dot)), (c, glass)):
        o.data.materials.clear()
        o.data.materials.append(m)
for o in list(O):
    if o.name in ('BackWall', 'Firewall', 'Behind') or o.name.startswith('OnlyLight') or o.type in ('LIGHT', 'CAMERA'):
        O.remove(o)
im = image(street, 'sRGB')
size = tuple(im.size)
if APP:
    im = BLANK
st, hz = unlit('Street', im), float(os.environ.get('CABIN_HORIZON', '0.476'))
EYE = (N['driver']['x'], 0, N['driver']['eye'][1])
TURN = math.degrees(CYCLE_TURN) if CYCLE else None
surroundings(size, st, EYE, horizon=hz, radius=OPEN_RADIUS if CYCLE else 14, turn=TURN)
st['per degree'] = size[0] / 172 / size[1]  # how much of the height of the picture one degree takes
if CYCLE:
    # the road, the shadow on it, and what the mirrors show
    ground = os.environ['CABIN_GROUND']
    road(unlit('Ground', BLANK if APP else image(f'{ground}/ground-{os.environ.get("CABIN_MOOD", "day")}.jpg', 'sRGB')), EYE, TURN)
    me = bpy.data.meshes.new('Shade')
    me.from_pydata([(-1.7, -2.3, 0.004), (1.7, -2.3, 0.004), (1.7, 2.3, 0.004), (-1.7, 2.3, 0.004)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name='UVMap')
    for l, c in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        l.uv = c
    me.materials.append(unlit('Shade', image(f'{folder}/shade.png', 'sRGB'), True))
    bpy.context.scene.collection.objects.link(bpy.data.objects.new('Shade', me))
    glasses = [o for o in O if o.name.startswith('MirrorGlass')]
    bpy.context.view_layer.update()
    view = unlit('Mirrors', im)  # darker than the street: a mirror throws back only a part
    round_mirrors(glasses, view, Vector(EYE), size, TURN, horizon=hz)
    for o in glasses:
        O.remove(o)
else:
    fl = bpy.data.materials.new('MirrorCar')
    fl.use_nodes = True
    fb = fl.node_tree.nodes['Principled BSDF'].inputs
    fb['Base Color'].default_value, fb['Roughness'].default_value = (0.02, 0.02, 0.022, 1), 0.22
    mirror_pictures(N['mirror'], st, fl, horizon=hz)
bpy.context.view_layer.update()
PLACES = {p + 'Glass': np.array(O[p + 'Glass'].matrix_world) for p in DISPLAYS}
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=True, export_apply=False, export_image_format='AUTO', export_skins=True, export_animations=False, export_morph=False, export_cameras=False, export_lights=False, export_tangents=False)
# the color of a material: what its stored light is multiplied with
b = open(out, 'rb').read()
n = struct.unpack('<I', b[12:16])[0]
j = json.loads(b[20 : 20 + n])
for m in j['materials']:
    if m['name'] in FACTOR:
        m['emissiveFactor'] = FACTOR[m['name']]
    if m['name'].startswith(('Marks', 'Shade')) or m['name'].split('.')[-1] in PATTERN:
        m['alphaMode'] = 'BLEND'
if APP:
    # where the displays are: the middle of the glass, and one meter to its right and up
    C4 = np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]], float)  # z up -> y up
    place = {}
    for p in DISPLAYS:
        m = C4 @ PLACES[p + 'Glass']
        place[p] = {'center': m[:3, 3].tolist(), 'right': (m[:3, 0] / np.linalg.norm(m[:3, 0])).tolist(), 'up': (m[:3, 2] / np.linalg.norm(m[:3, 2])).tolist()}
    names = [x.get('name', '') for x in j['nodes']]
    marks = {'left': [n for n in names if n.startswith('Marks') and not n.startswith('MarksR')], 'right': [n for n in names if n.startswith('MarksR')]}
    # what gets larger and smaller with the steering wheel: all on it, but not what is behind it
    wheel = [names[c] for x in j['nodes'] if x.get('name') == 'Wheel' for c in x['children'] if not names[c].endswith(('Column', 'Stalks'))]
    json.dump({'displays': place, 'marks': marks, **({'wheelParts': wheel} if wheel else {}), 'materials': [m['name'] for m in j['materials'] if m['name'] in FACTOR]}, open(os.path.splitext(out)[0] + '.json', 'w'))
t = json.dumps(j, separators=(',', ':')).encode()
t += b' ' * (-len(t) % 4)
rest = b[20 + n :]
open(out, 'wb').write(struct.pack('<4sII', b'glTF', 2, 20 + len(t) + len(rest)) + struct.pack('<I4s', len(t), b'JSON') + t + rest)
print('GLB', round((20 + len(t) + len(rest)) / 1e6, 2), 'MB,', len(j['materials']), 'materials,', sum(len(x['primitives']) for x in j['meshes']), 'parts,', sum(j['accessors'][p['indices']]['count'] // 3 for x in j['meshes'] for p in x['primitives']), 'triangles')
print('NODES', [x.get('name') for x in j['nodes']])
