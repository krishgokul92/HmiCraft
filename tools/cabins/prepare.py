"""Joins the parts of a cabin into the groups HmiCraft shows and gives them room in the light pictures.

  prepare.py -- <in.blend> <out.blend>
"""
import bpy, math, os, sys, time
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cars import CAR, CYCLE, N, ROOFED
from unseen import drop, eyes_of, unseen
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc

src, out = sys.argv[sys.argv.index('--') + 1 :][:2]
bpy.ops.wm.open_mainfile(filepath=src)
O, VL = bpy.data.objects, bpy.context.view_layer
t0 = time.time()
ONLY_LIGHT = {'BackWall', 'Firewall', 'Behind'}  # and the glass of round mirrors, which shows the street
BLACK = {'Gap', 'Dark', 'Ambient'}  # take no light worth storing
SMALL = ('PadSeam', 'RimSeam', 'DoorSeam', 'ArmSeam', 'CushionSeam', 'BackSeam', 'HubSeam', 'LowSeam', 'RailSeam')  # lit like what they lie on
DENSITY = {'Floor': 0.10, 'Knee': 0.2, 'Roof': 0.25, 'Header': 0.4, 'Bench': 0.12, 'Back': 0.3, 'Head': 0.25, 'Cushion': 0.55, 'PillarB': 0.2, 'Frame': 0.4, 'Hood': 0.35, 'Door': 0.75, 'Mirror': 0.5, 'Speaker': 0.5, 'Pillar': 0.8, 'Tray': 0.5, 'Cup': 0.4, 'Grab': 0.5, 'Rail': 0.6 if CAR == 'coupe' else 0.8}
if CYCLE:  # what the rider has in front of the eyes gets the most room; the first name that fits counts
    DENSITY = {
        'CoverBolt': 0.08, 'CapRing': 1.2, 'Cap': 1.2, 'Clamp': 1.6, 'Riser': 1.0, 'ForkTop': 1.2, 'ForkCap': 1.4, 'ForkScrew': 1.4, 'ForkTube': 0.3, 'Fork': 0.12,
        'YokeLower': 0.2, 'BrakeDisc': 0.08, 'Bracket': 0.8, 'BlinkerStalk': 0.4, 'Blinker': 0.6, 'LampArm': 0.4, 'LampGlass': 0.1, 'Lamp': 0.5, 'Tire': 0.08, 'Rim': 0.05, 'Spoke': 0.05, 'Hub': 0.05, 'DiscHub': 0.05,
        'Fender': 0.25, 'TankNose': 0.3, 'Tank': 0.9, 'Shroud': 0.7, 'Gill': 0.1, 'Floor': 0.1, 'Seat': 0.35, 'Tail': 0.2, 'Crankcase': 0.15, 'Fin': 0.08, 'Cylinder': 0.05, 'Header': 0.12, 'Head': 0.12, 'Engine': 0.12,
        'FrameBeam': 0.2, 'SubFrame': 0.1, 'Peg': 0.1, 'SwingArm': 0.1, 'Muffler': 0.12, 'Radiator': 0.1, 'Below': 0.04, 'Cable': 0.6, 'ShieldEdge': 0.6, 'Shield': 0.7, 'Front': 0.25, 'BoardRib': 0.2, 'Board': 0.35, 'Sill': 0.35,
        'Rear': 0.35, 'Neck': 0.5, 'Cover': 1.8,
    }
OUTSIDE = ()
if ROOFED:
    OUTSIDE = ('Tire', 'Rim', 'Spoke', 'Hub', 'Fender', 'ForkArm', 'Lamp', 'TailLamp', 'Below', 'Arch', 'Bumper', 'BeltStrip')  # nobody sees them from the seats
    DENSITY = {
        'FrontLow': 0.35, 'Front': 0.9, 'Side': 0.9, 'PostEdge': 0.5, 'PostBolt': 1.0, 'Header': 0.4, 'Wiper': 0.5, 'Dash': 2.2, 'Tray': 0.8, 'Pedestal': 0.8, 'Speaker': 0.8, 'Socket': 1.2, 'Lock': 1.2,
        'Apron': 0.35, 'ColumnCover': 0.4, 'Column': 0.2, 'Gaiter': 0.1, 'Pedal': 0.4, 'Cover': 2.0, 'Cable': 0.4, 'FloorMat': 0.5, 'Floor': 0.2, 'Sill': 0.15, 'SeatBox': 0.15, 'BoxRib': 0.1, 'Seat': 0.2,
        'BackPostTop': 0.15, 'BackPost': 0.5, 'Back': 0.35, 'Roof': 0.22, 'Hoop': 0.3, 'PostFoot': 0.1, 'Post': 0.5, 'Rail': 0.6, 'Strap': 0.4, 'Body': 0.12, 'Canopy': 0.15, 'WindowEdge': 0.2, 'Bench': 0.12, 'Door': 0.25, 'Mirror': 0.5,
    }
TILE = {'Grain': (0.6, 0.15), 'Weave': (0.04, 0.04)}  # size of a pattern in meters; others: 38 mm


def under(o, root):
    while o is not None:
        if o.name == root:
            return True
        o = o.parent
    return False


def rigged(o, r):
    return any(m.type == 'ARMATURE' and m.object and m.object.name == r for m in o.modifiers)


groups = {'Body': [], 'Cluster': [], 'Wheel_': [], 'With': [], 'Without': [], 'Center': []}
small = {k: [] for k in groups}
layers = {k: [] for k in groups}  # patterns that lie over a material
for o in list(O):
    if o.type == 'MESH' and OUTSIDE and o.name.startswith(OUTSIDE):
        o.name = 'OnlyLight' + o.name  # it still throws its shadow
        continue
    if o.type != 'MESH' or o.name in ONLY_LIGHT or o.name.startswith('Marks') or o.name.endswith('Screen') or o.name.startswith('MirrorGlass'):
        continue
    g = 'Center' if rigged(o, 'IviRig') else 'Cluster' if rigged(o, 'IcRig') else 'Wheel_' if under(o, 'Wheel') else 'With' if under(o, 'WithCenter') else 'Without' if under(o, 'WithoutCenter') else 'Body'
    (layers if o.name.startswith('Veneer') else small if o.name.startswith(SMALL) else groups)[g].append(o)


def grain(o):
    """Box projection of the leather grain (one tile is 38 mm) and of the patterns."""
    me = o.data
    uv = me.uv_layers.new(name='grain')
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    vi = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', vi)
    no = np.empty(len(me.polygons) * 3, np.float32)
    me.polygons.foreach_get('normal', no)
    ax = np.abs(no.reshape(-1, 3)).argmax(1)
    tot = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('loop_total', tot)
    per = np.repeat(ax, tot)
    p = co[vi]
    q = np.where((per == 0)[:, None], p[:, [1, 2]], np.where((per == 1)[:, None], p[:, [0, 2]], p[:, [0, 1]]))
    mi = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', mi)
    size = np.array([TILE.get(s.material.name, (0.038, 0.038)) for s in o.material_slots])[mi]
    q = q / np.repeat(size, tot, 0)
    if 'pattern' in me.uv_layers:  # some know their place along a bent surface
        w = np.empty(len(me.loops) * 2, np.float32)
        me.uv_layers['pattern'].data.foreach_get('uv', w)
        w = w.reshape(-1, 2)
        q = np.where((w[:, :1] > -1e3), w, q)
    uv.data.foreach_set('uv', q.astype(np.float32).ravel())


def join(name, objs, keep_parent):
    for o in objs:
        d = o.data.attributes.new('density', 'FLOAT', 'FACE')
        k = next((v for n, v in DENSITY.items() if o.name.startswith(n)), 1.7 if CYCLE else 1.0)
        d.data.foreach_set('value', np.full(len(o.data.polygons), k, np.float32))
        for u in [u.name for u in o.data.uv_layers if u.name != 'pattern']:
            o.data.uv_layers.remove(o.data.uv_layers[u])
        if keep_parent is None:
            m = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = m
    for o in O:
        o.select_set(o in objs)
    VL.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    o = VL.objects.active
    o.name = name
    if keep_parent is None:
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return o


made = {}
for g, objs in groups.items():
    if not objs:
        continue
    keep = 'Wheel' if g == 'Wheel_' else None
    o = join(g, objs, keep)
    if ROOFED:  # more room in the light picture for what one sees
        drop(o, unseen(o, eyes_of(N)), 'OnlyLight' + g)
    grain(o)
    me = o.data
    b = me.uv_layers.new(name='light')
    me.uv_layers.active = b
    black = [i for i, s in enumerate(o.material_slots) if s.material.name in BLACK]
    for o2 in O:
        o2.select_set(o2 is o)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_mode(type='FACE')
    bpy.ops.mesh.select_all(action='DESELECT')
    bpy.ops.object.mode_set(mode='OBJECT')
    mi = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('material_index', mi)
    lit = ~np.isin(mi, black)
    me.polygons.foreach_set('select', lit)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=0.0, area_weight=0.6, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    b = me.uv_layers['light']
    uv = np.empty(len(me.loops) * 2, np.float32)
    b.data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    tot = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get('loop_total', tot)
    den = np.empty(len(me.polygons), np.float32)
    me.attributes['density'].data.foreach_get('value', den)
    uv *= np.sqrt(np.repeat(den, tot))[:, None]
    uv[~np.repeat(lit, tot)] = 0
    b.data.foreach_set('uv', uv.ravel())
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=0.0030 if g in ('Body', 'Cluster') else 0.0050, shape_method='AABB')
    bpy.ops.object.mode_set(mode='OBJECT')
    made[g] = o
    print('GROUP', g, len(me.polygons), 'faces', round(time.time() - t0, 1), 's', flush=True)
    # stitches take the light of the surface below them
    if small[g]:
        me.calc_loop_triangles()
        tri = [t for t in me.loop_triangles if lit[t.polygon_index]]
        V = [v.co.copy() for v in me.vertices]
        tree = BVHTree.FromPolygons(V, [tuple(t.vertices) for t in tri])
        lu = me.uv_layers['light'].data
        s = join(g + 'Seams', small[g], keep)
        grain(s)
        l = s.data.uv_layers.new(name='light')
        me2 = s.data
        # each stitch takes one place, or it would reach from one part of the picture to another
        nv = 8
        at = []
        for k in range(0, len(me2.vertices), nv):
            c = sum((me2.vertices[k + i].co for i in range(nv)), Vector()) / nv
            co, _, i, _ = tree.find_nearest(c)
            t = tri[i]
            w = poly_3d_calc([V[j] for j in t.vertices], co)
            at.append(sum((lu[j].uv * x for j, x in zip(t.loops, w)), Vector((0, 0))))
        for q in me2.loops:
            l.data[q.index].uv = at[q.vertex_index // nv]
        s.name = g + 'Seams'  # joined when the cabin is written
        print('SEAMS', g, len(at), round(time.time() - t0, 1), 's', flush=True)
    if layers[g]:
        for q in layers[g]:
            if any('pattern' in p.data.uv_layers for p in layers[g]) and 'pattern' not in q.data.uv_layers:
                w = q.data.uv_layers.new(name='pattern')
                w.data.foreach_set('uv', np.full(len(q.data.loops) * 2, -1e4, np.float32))
        s = join(g + 'Layers', layers[g], keep)
        grain(s)
        if 'pattern' in s.data.uv_layers:
            s.data.uv_layers.remove(s.data.uv_layers['pattern'])
        s.data.uv_layers.new(name='light')
        s.name = g + 'Layers'
        print('LAYERS', g, len(s.data.polygons), 'faces', flush=True)
for g, p in (('With', 'WithCenter'), ('Without', 'WithoutCenter')):
    if g not in made:
        continue
    made[g].parent = O[p]
    for q in ('Seams', 'Layers'):
        if g + q in O:
            O[g + q].parent = O[p]
if 'Center' in made:
    made['Center'].parent = O['WithCenter']
for o in list(O):
    if CYCLE and o.type == 'EMPTY' and o.name.startswith('With'):
        continue
    if o.type == 'EMPTY' and not o.children and o.name not in ('WithCenter', 'WithoutCenter', 'Wheel'):
        O.remove(o)
bpy.ops.wm.save_as_mainfile(filepath=out)
print('SAVED', round(time.time() - t0, 1), 's', [o.name for o in O])
