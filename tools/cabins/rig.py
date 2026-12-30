# Bones that fit the housings to the size of the displays. Part of build.py.
# A cabin's screens keep the names IcScreen and IviScreen; HmiCraft scales them to the size of the
# display and moves the bones: a corner by half of what the display is larger than modeled, the
# sides of the cluster's pocket by SIDE of that.
SIDE = 0.72


def rig(name, at, rot, bones, parent=None):
    arm = bpy.data.armatures.new(name)
    o = bpy.data.objects.new(name, arm)
    bpy.context.scene.collection.objects.link(o)
    o.location, o.rotation_euler = at, rot
    if parent is not None:
        o.parent = parent
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT')
    for b, (x, z) in bones.items():
        e = arm.edit_bones.new(b)
        e.head, e.tail = (x, 0, z), (x, 0, z + 0.02)
    bpy.ops.object.mode_set(mode='OBJECT')
    return o


def bind(o, r, weights):
    """weights(point in the world) -> {bone: share}; what is missing to 1 stays where it is."""
    M = np.array(o.matrix_world)
    groups = {}
    for v in o.data.vertices:
        p = M[:3, :3] @ np.array(v.co) + M[:3, 3]
        w = {k: x for k, x in weights(p, v.index).items() if x > 1e-4}
        rest = 1 - sum(w.values())
        if rest > 1e-4:
            w[r.name.replace('Rig', 'Root')] = rest
        for k, x in w.items():
            groups.setdefault(k, []).append((v.index, x))
    for k, items in groups.items():
        g = o.vertex_groups.new(name=k)
        for i, x in items:
            g.add([i], x, 'REPLACE')
    m = o.modifiers.new('Rig', 'ARMATURE')
    m.object = r


bpy.context.view_layer.update()
hw, hh = W0 / 2, H0 / 2
scr = bpy.data.objects['IcScreen']
ic = rig('IcRig', scr.location, scr.rotation_euler, {'IcTR': (hw, hh), 'IcTL': (-hw, hh), 'IcBL': (-hw, -hh), 'IcBR': (hw, -hh), 'IcR': (POCKET, 0), 'IcL': (-POCKET, 0), 'IcRoot': (0, 0)})
OB = bpy.data.objects
NAMES = ('TR', 'TL', 'BL', 'BR')


def corner(i, per, prefix):
    return prefix + NAMES[(i % (4 * per)) // per]


# order of the points is that of the rings, so meshes must keep it: these two are bound by place
def quadrant(p):
    x = p[0] - XC
    z = (p[2] - C['z']) / math.cos(math.radians(C['tilt']))
    return 'Ic' + ('T' if z > 0 else 'B') + ('R' if x > 0 else 'L')


def frame_w(p, i):
    t = ((p[0] - XC) / (W0 / 2 - 0.006) + 1) / 2
    if TOPS and 1e-3 < t < 1 - 1e-3:  # between the upper corners
        return {'IcTR': t, 'IcTL': 1 - t}
    return {quadrant(p): 1.0}


bind(OB['IcFrame'], ic, frame_w)
y_in = C['y']


PER = 44 + TOPS  # points around the pocket; its first five rings are the outer edge
KEEP = [1, 1, 1, 1, 1, 0.78, 0.50, 0.22, 0]


def pocket_w(p, i):
    g, k = KEEP[min(i // PER, 8)], i % PER - 10
    if 0 < k <= TOPS:  # between the upper corners
        t = 1 - k / (TOPS + 1)
        return {'IcTR': (1 - g) * t, 'IcTL': (1 - g) * (1 - t), 'IcR': g * t, 'IcL': g * (1 - t)}
    return {quadrant(p): 1 - g, 'IcR' if p[0] > XC else 'IcL': g}


assert len(OB['Pocket'].data.vertices) == PER * 9
bind(OB['Pocket'], ic, pocket_w)


def side_w(x, reach_l, reach_r, k=1.0):
    d = x - XC
    if abs(d) <= POCKET:
        t = (d / POCKET + 1) / 2
        return {'IcL': (1 - t) * k, 'IcR': t * k}
    # what lies hidden below the edge of the pocket moves with it unstretched: it got no light
    q = 1 - float(sm((abs(d) - POCKET - 0.0075) / ((reach_l if d < 0 else reach_r) - 0.0075)))
    return {('IcL' if d < 0 else 'IcR'): q * k}


pad_w = lambda p, i: side_w(p[0], 0.13, 0.20, 1 - float(sm((p[1] - 0.70) / 0.22)))
band_w = lambda p, i: side_w(p[0], 0.027, 0.034)
low_w = lambda p, i: side_w(p[0], 0.12, 0.0215, float(sm((p[2] - 0.490) / 0.055)))
MOVED = {
    pad_w: ('DashPad', 'PadSeam', 'PadGroove'),
    band_w: ('BandL', 'BandM', 'VeneerBandL', 'VeneerBandM', 'StripL', 'StripR', 'AmbientL', 'AmbientR', 'CornerL', 'CornerR', 'FillLLow', 'FillLTop', 'FillRLow', 'FillRTop'),
    low_w: ('DashLower', 'KneeGap', 'LowSeam'),
}
for w, names in MOVED.items():
    for o in list(OB):
        if o.name.split('.')[0] in names:
            bind(o, ic, w)
cw, ch = CW0 / 2, CH0 / 2
iv = rig('IviRig', tab.location, tab.rotation_euler, {'IviTR': (cw, ch), 'IviTL': (-cw, ch), 'IviBL': (-cw, -ch), 'IviBR': (cw, -ch), 'IviRoot': (0, 0)}, WITH)
bpy.context.view_layer.update()
TI = np.linalg.inv(TM)


def tab_w(p, i):
    q = TI[:3, :3] @ p + TI[:3, 3]
    return {'Ivi' + ('T' if q[2] > 0 else 'B') + ('R' if q[0] > 0 else 'L'): 1.0}


bind(OB['IviFrame'], iv, tab_w)
bpy.data.objects.remove(tab)
