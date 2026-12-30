# Bones that fit the housing of a two-wheeler to the size of its display. Part of build.py.
# HmiCraft moves a corner by half of what the display is larger than modeled.
exec(compile(open(os.path.join(HERE, 'rig.py'), encoding='utf-8').read().split('\nbpy.context.view_layer.update()\nhw, hh')[0], 'rig.py', 'exec'))
bpy.context.view_layer.update()
hw, hh = W0 / 2, H0 / 2
scr = bpy.data.objects['IcScreen']
ic = rig('IcRig', scr.location, scr.rotation_euler, {'IcTR': (hw, hh), 'IcTL': (-hw, hh), 'IcBL': (-hw, -hh), 'IcBR': (hw, -hh), 'IcRoot': (0, 0)})
bpy.context.view_layer.update()
IM = np.linalg.inv(np.array(ic.matrix_world))


KEEP = globals().get('KEEP_I')  # which points stay: those of a frame that does not grow


def corner_w(p, i):
    q = IM[:3, :3] @ p + IM[:3, 3]
    k = KEEP(i) if KEEP else 1.0
    return {'Ic' + ('T' if q[2] > 0 else 'B') + ('R' if q[0] > 0 else 'L'): k}


bind(bpy.data.objects['IcFrame'], ic, corner_w)
CLOSED = ('MirrorShell', 'MirrorNeck', 'IcFrame', 'Tire', 'Fender', 'Shroud', 'Seat', 'EngineCover', 'CoverBolt', 'PotBody', 'PotFill', 'Front', 'Grip', 'BarEnd', 'Rim', 'Tank') + globals().get('CLOSED_MORE', ())
