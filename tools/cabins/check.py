"""Measures a cabin: display openings, distances, and what the wheel hides. check.py -- <in.blend> <out.json>"""
import bpy, json, math, os, sys
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cars import N
from fit import PANELS, fit
src, out = sys.argv[sys.argv.index('--') + 1 :][:2]
bpy.ops.wm.open_mainfile(filepath=src)
S, O = bpy.context.scene, bpy.data.objects
D = N['driver']
if N.get('kind') == 'cycle':  # two wheels: display, distances, and surfaces that HmiCraft would not draw
    from fit import MODELED

    P_ = N['passenger']
    eyes = {k: Vector((D['x'], *D[v])) for k, v in (('short', 'short'), ('average', 'eye'), ('tall', 'tall'))}
    eyes['beside'] = Vector((P_['x'], *P_['eye']))
    scr, rig, res, bad = O['IcScreen'], O['IcRig'], {}, []
    base = tuple(scr.scale)
    for o in O:
        o.hide_viewport = o.name.startswith('Marks')
    for name in ('5', '6.5', '7', '8'):
        w, h = PANELS[name]
        move, k = fit('Ic', (w, h))
        for b, (x, z) in move.items():
            q = rig.pose.bones[b]
            q.matrix = Matrix.Translation((x, 0, z)) @ q.bone.matrix_local
        scr.scale = (base[0] * k[0], 1, base[2] * k[1])
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        M = rig.matrix_world
        e = O['IcFrame'].evaluated_get(dg)
        me = e.to_mesh()
        P = np.array([(M.inverted() @ (e.matrix_world @ v.co))[:] for v in me.vertices])
        P = P[(np.abs(P[:, 1] - 0.0006) < 4e-4) & (np.abs(P[:, 0]) < w / 2 + 0.002) & (np.abs(P[:, 2]) < h / 2 + 0.002)]
        ow, oh = float(np.ptp(P[:, 0])) + 0.0004, float(np.ptp(P[:, 2])) + 0.0004
        e.to_mesh_clear()
        if max(abs(ow - w), abs(oh - h)) > 0.0005:
            bad.append(f'{name}: opening is {ow * 1000:.1f} x {oh * 1000:.1f} mm')
        hidden, by = {}, {}
        for en, eye in eyes.items():
            n, nx, ny = 0, 100, int(100 * h / w)
            for j in range(ny):
                for i in range(nx):
                    p = M @ Vector(((i + 0.5) / nx * w - w / 2, -0.0012, h / 2 - (j + 0.5) / ny * h))
                    d = p - eye
                    ok, *_r = S.ray_cast(dg, eye, d.normalized(), distance=d.length - 0.0015)
                    if ok:
                        n += 1
                        by[_r[3].name.split('.')[0]] = by.get(_r[3].name.split('.')[0], 0) + 1
            hidden[en] = round(100 * n / (nx * ny), 1)
        at = {}
        for en, eye in eyes.items():
            v = M @ Vector((0, 0, 0)) - eye
            tilt = (M.to_3x3() @ Vector((0, 1, 0))).angle(v)
            at[en] = [round(v.length * 1000), round(math.degrees(math.atan2(-v.z, math.hypot(v.x, v.y))), 1), round(math.degrees(tilt), 1)]
        res[name] = {'opening mm': [round(ow * 1000, 2), round(oh * 1000, 2)], 'hidden %': hidden, 'by': by, 'distance mm, degrees down, degrees slanted': at}
        print(name, res[name], flush=True)
    found = {}
    for seat, eye in eyes.items():
        if seat in ('short', 'tall'):
            continue
        to = Vector(N['look']['driver' if seat == 'average' else 'passenger']['to'])
        f = (to - eye).normalized()
        r = f.cross(Vector((0, 0, 1))).normalized()
        u = r.cross(f)
        for j in range(150):
            for i in range(260):
                d = (f + r * ((i + 0.5) / 260 - 0.5) * 2.6 + u * (0.5 - (j + 0.5) / 150) * 1.6).normalized()
                ok, loc, nn, _i, ob, _m = S.ray_cast(dg, eye, d)
                if ok and nn.dot(d) > 0:
                    q = seat + ' ' + ob.name.split('.')[0]
                    found[q] = found.get(q, 0) + 1
    print('FROM BEHIND', found or 'none')
    me = [o.data for o in O if o.type == 'MESH']
    for m in me:
        m.calc_loop_triangles()
    print('TRIANGLES', sum(len(m.loop_triangles) for m in me))
    json.dump(res, open(out, 'w'), indent=1)
    print('BAD' if bad else 'GOOD', bad)
    sys.exit()
eyes = {k: Vector((D['x'], *D[{'short': 'short', 'average': 'eye', 'tall': 'tall'}[k]])) for k in ('short', 'average', 'tall')}
scr, rig = O['IcScreen'], O['IcRig']
base = tuple(scr.scale)
res = {}
bad = []
for name in ('7', '10.25', '12.3', '14'):
    w, h = PANELS[name]
    move, k = fit('Ic', (w, h))
    for b, (x, z) in move.items():
        q = rig.pose.bones[b]
        q.matrix = Matrix.Translation((x, 0, z)) @ q.bone.matrix_local
    scr.scale = (base[0] * k[0], 1, base[2] * k[1])
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    M = rig.matrix_world
    # the opening of the frame: the innermost ring of the housing in the plane of the glass
    e = O['IcFrame'].evaluated_get(dg)
    me = e.to_mesh()
    P = np.array([(M.inverted() @ (e.matrix_world @ v.co))[:] for v in me.vertices])
    P = P[np.abs(P[:, 1] - 0.0006) < 2e-4]
    r = np.abs(P[:, 0]) + np.abs(P[:, 2])
    inner = P[(np.abs(P[:, 0]) < w / 2 + 0.002) & (np.abs(P[:, 2]) < h / 2 + 0.002)]
    ow, oh = float(np.ptp(inner[:, 0])), float(np.ptp(inner[:, 2]))
    e.to_mesh_clear()
    err = max(abs(ow + 0.0004 - w), abs(oh + 0.0004 - h)) * 1000
    if err > 0.5:
        bad.append(f'{name}: opening is {ow * 1000:.1f} x {oh * 1000:.1f} mm')
    hidden = {}
    for en, eye in eyes.items():
        nx, ny = 120, max(6, int(120 * h / w))
        n = 0
        what = {}
        for j in range(ny):
            for i in range(nx):
                p = M @ Vector(((i + 0.5) / nx * w - w / 2, -0.0012, h / 2 - (j + 0.5) / ny * h))
                d = p - eye
                ok, *_r = S.ray_cast(dg, eye, d.normalized(), distance=d.length - 0.0015)
                if ok:
                    n += 1
                    q = _r[3].name.split('.')[0]
                    what[q] = what.get(q, 0) + 1
        hidden[en] = round(100 * n / (nx * ny), 1)
        if en == 'average':
            by = {a: round(100 * c / (nx * ny), 1) for a, c in sorted(what.items(), key=lambda t: -t[1])[:4]}
    c = M @ Vector((0, 0, 0))
    v = c - eyes['average']
    res[name] = {'opening mm': [round(ow * 1000 + 0.4, 2), round(oh * 1000 + 0.4, 2)], 'hidden %': hidden, 'by (average)': by, 'distance mm': round(v.length * 1000), 'down': round(math.degrees(math.atan2(-v.z, math.hypot(v.x, v.y))), 1)}
    print(name, res[name], flush=True)
c = O['IviScreen'].matrix_world @ Vector((0, 0, 0))
v = c - eyes['average']
res['center'] = {'distance mm': round(v.length * 1000), 'down': round(math.degrees(math.atan2(-v.z, math.hypot(v.x, v.y))), 1), 'to the right': round(math.degrees(math.atan2(v.x, v.y)), 1)}
print('center', res['center'])


# The same for the center screen, and for the passenger's eyes: to compare with what HmiCraft measures.
def share_hidden(prefix, size, eye):
    w, h = PANELS[size]
    M = O[prefix + 'Rig'].matrix_world
    dg = bpy.context.evaluated_depsgraph_get()
    nx, ny = 120, max(6, int(120 * h / w))
    n = 0
    for j in range(ny):
        for i in range(nx):
            p = M @ Vector(((i + 0.5) / nx * w - w / 2, -0.0012, h / 2 - (j + 0.5) / ny * h))
            d = p - eye
            n += S.ray_cast(dg, eye, d.normalized(), distance=d.length - 0.0015)[0]
    return round(100 * n / (nx * ny), 1)




# Holes: a place where HmiCraft would show the street through the cabin. HmiCraft draws surfaces only
# from their front, and it does not get the walls that only keep light out.
BASE = {'Ic': base, 'Ivi': tuple(O['IviScreen'].scale)}


def set_display(prefix, size):
    move, k = fit(prefix, PANELS[size])
    O[prefix + 'Screen'].scale = (BASE[prefix][0] * k[0], 1, BASE[prefix][2] * k[1])
    for b, (x, z) in move.items():
        q = O[prefix + 'Rig'].pose.bones[b]
        q.matrix = Matrix.Translation((x, 0, z)) @ q.bone.matrix_local


LARGE = '15.4c' if N['center']['width'][1] >= 331.3 else '10.1c'
WALLS = ('BackWall', 'Firewall', 'Behind')
WITH = {o.name for o in O['WithCenter'].children_recursive}
WITHOUT = {o.name for o in O['WithoutCenter'].children_recursive}
P_ = N['passenger']
eyes['passenger'] = Vector((P_['x'], *P_['eye']))
for o in O:
    o.hide_viewport = o.name in WITHOUT or o.name.startswith(('Marks', 'Veneer'))
set_display('Ic', '12.3')
set_display('Ivi', LARGE)
bpy.context.view_layer.update()
res['both'] = {'center screen': LARGE, 'hidden %': {p: {k: share_hidden(p, s, e) for k, e in eyes.items()} for p, s in (('Ic', '12.3'), ('Ivi', LARGE))}}
print('both', res['both'], flush=True)
found = {}
for ic in ('7', '12.3', '14'):
    set_display('Ic', ic)
    for center in (None, '8c', LARGE):
        if center:
            set_display('Ivi', center)
        for o in O:
            o.hide_viewport = o.name in (WITHOUT if center else WITH)
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        for seat, at, to in (('driver', (D['x'], *D['eye']), (-0.30, 0.6, 0.60)), ('passenger', (-D['x'], *D['eye']), (-0.14, 0.6, 0.58))):
            e, f = Vector(at), (Vector(to) - Vector(at)).normalized()
            r = f.cross(Vector((0, 0, 1))).normalized()
            u = r.cross(f)
            n = 0
            for j in range(80):
                for i in range(142):
                    d = (f + r * ((i + 0.5) / 142 - 0.5) * 2 * 1.02 + u * (0.5 - (j + 0.5) / 80) * 2 * 0.575).normalized()
                    p, wall = e, False
                    for _k in range(24):
                        ok, loc, nn, _i, ob, _m = S.ray_cast(dg, p, d)
                        if not ok:
                            if wall:
                                n += 1
                                near = first.name.split('.')[0] + ' ' + str([round(q, 2) for q in where])
                                found[near] = found.get(near, 0) + 1
                            break
                        if (ob.name == 'Firewall' and loc.z > 0.742) or ob.name == 'Hood':
                            p = loc + d * 2e-5  # over the cowl, where one looks outside anyway
                            continue
                        if ob.name.split('.')[0] in WALLS or nn.dot(d) > 0:
                            if not wall:
                                first, where = ob, loc.copy()
                            wall = True
                        else:
                            break
                        p = loc + d * 2e-5
            if n:
                bad.append(f'{n} of 11360 looks go through: {ic} / {center} / {seat}')
print('HOLES', found or 'none')
json.dump(res, open(out, 'w'), indent=1)
print('BAD' if bad else 'GOOD', bad)
