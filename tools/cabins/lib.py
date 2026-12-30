"""Shapes for the cabins, in Blender's axes: x right, y forward, z up, meters."""
import bpy, bmesh, math
import numpy as np
from mathutils import Matrix, Vector

MATS = {}


def sm(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def material(name, color, rough=0.5, metal=0.0, grain=0.0, coat=0.0, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = 0.08
    if emit:
        b.inputs['Emission Color'].default_value = (*color, 1)
        b.inputs['Emission Strength'].default_value = emit
    m['grain'] = grain
    MATS[name] = m
    return m


def mesh(name, verts, faces, mats, index=None, smooth=True, sharp=38, parent=None, fix=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    for m in mats:
        me.materials.append(MATS[m])
    if index is not None:
        for p, i in zip(me.polygons, index):
            p.material_index = int(i)
    me.validate()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if fix:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
        me.set_sharp_from_angle(angle=math.radians(sharp))
    if parent is not None:
        o.parent = parent
    return o


def loft(name, rings, mats, index=None, closed=True, cap0=False, cap1=False, skip=None, **k):
    """Quads between rings of the same number of points. index: material per band between rings."""
    R = np.asarray(rings, float)
    m, n = R.shape[:2]
    F, M = [], []
    for i in range(m - 1):
        for j in range(n if closed else n - 1):
            if skip is not None and skip(i, j):
                continue
            a, b = i * n + j, i * n + (j + 1) % n
            F.append((a, b, b + n, a + n))
            M.append(index[i] if index is not None and len(index) == m - 1 else (index[j] if index is not None else 0))
    if cap0:
        F.append(tuple(range(n))[::-1])
        M.append(M[0])
    if cap1:
        F.append(tuple((m - 1) * n + j for j in range(n)))
        M.append(M[-1])
    return mesh(name, R.reshape(-1, 3), F, mats, M, **k)


def fillet(pts, rad, seg=6):
    """A polyline with round corners; always the same number of points for the same input shape."""
    P = [np.asarray(p, float) for p in pts]
    out = [P[0]]
    for i in range(1, len(P) - 1):
        a, b, c = P[i - 1], P[i], P[i + 1]
        u, v = a - b, c - b
        lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        u, v = u / max(lu, 1e-9), v / max(lv, 1e-9)
        phi = math.acos(float(np.clip(u @ v, -1, 1)))
        r = rad[i] if hasattr(rad, '__len__') else rad
        if phi > math.pi - 1e-3 or r <= 0:
            t = min(lu, lv) * 0.02
            out += [b + u * t * (1 - 2 * k / seg) if k <= seg / 2 else b + v * t * (2 * k / seg - 1) for k in range(seg + 1)]
            continue
        t = min(r / math.tan(phi / 2), 0.49 * min(lu, lv))
        r = t * math.tan(phi / 2)
        mid = (u + v) / np.linalg.norm(u + v)
        ce = b + mid * (r / math.sin(phi / 2))
        s, e = b + u * t - ce, b + v * t - ce
        w = math.pi - phi
        out += [ce + (s * math.sin((1 - k / seg) * w) + e * math.sin(k / seg * w)) / math.sin(w) for k in range(seg + 1)]
    out.append(P[-1])
    return np.array(out)


def closed(pts, r, n=5):
    """A closed polygon with round corners."""
    P = [np.asarray(p, float) for p in pts]
    m = len(P)
    q = []
    for i in range(m):
        seg = fillet([(P[i - 1] + P[i]) / 2, P[i], (P[i] + P[(i + 1) % m]) / 2], [0, r if not hasattr(r, '__len__') else r[i], 0], n)
        q += list(seg[1:-1])
    return np.array(q)


def rrect(a, b, r, n=6, m=0):
    """Around a rounded rectangle of half sizes a, b, starting at the right, counterclockwise. m: extra points per side."""
    r = min(r, a, b)
    if m:
        q = rrect(a, b, r, n)
        out = []
        for c in range(4):
            e = q[c * (n + 1) : (c + 1) * (n + 1)]
            f = q[((c + 1) % 4) * (n + 1)]
            out += list(e) + [e[-1] + (f - e[-1]) * k / (m + 1) for k in range(1, m + 1)]
        return np.array(out)
    out = []
    for sx, sz, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(n + 1):
            t = math.radians(a0 + 90 * i / n)
            out.append((sx * (a - r) + r * math.cos(t), sz * (b - r) + r * math.sin(t)))
    return np.array(out)


def super_ellipse(a, b, e, n=56):
    t = np.arange(n) * 2 * math.pi / n
    c, s = np.cos(t), np.sin(t)
    return np.stack([a * np.sign(c) * np.abs(c) ** (2 / e), b * np.sign(s) * np.abs(s) ** (2 / e)], 1)


def resample(pts, step):
    P = np.asarray(pts, float)
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    n = max(2, int(round(d[-1] / step)) + 1)
    s = np.linspace(0, d[-1], n)
    return np.stack([np.interp(s, d, P[:, k]) for k in range(P.shape[1])], 1)


def curve(pts, n=40):
    """A smooth line through points (Catmull-Rom)."""
    P = np.asarray(pts, float)
    P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out = []
    m = len(P) - 3
    for i in range(m):
        for t in np.linspace(0, 1, n // m + 1)[: None if i == m - 1 else -1]:
            a, b, c, d = P[i : i + 4]
            out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3))
    return np.array(out)


def frames(path, up):
    """Directions along a path: ahead, out (as near as possible to up), side."""
    P = np.asarray(path, float)
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    U = np.broadcast_to(np.asarray(up, float), P.shape).copy()
    U -= (U * T).sum(1, keepdims=True) * T
    U /= np.linalg.norm(U, axis=1, keepdims=True)
    return T, U, np.cross(T, U)


def sweep(name, path, up, profile, mats, scale=None, cap=True, **k):
    """A profile (side, out) moved along a path."""
    P = np.asarray(path, float)
    T, U, S = frames(P, up)
    q = np.asarray(profile, float)
    R = []
    for i in range(len(P)):
        s = 1 if scale is None else scale[i]
        R.append(P[i] + S[i] * q[:, :1] * s + U[i] * q[:, 1:] * s)
    return loft(name, R, mats, closed=True, cap0=cap, cap1=cap, **k)


def stitches(name, path, up, length=0.0042, width=0.0008, gap=1.55, high=0.0006, mat='Thread', parent=None, slant=0.0):
    P = np.asarray(path, float)
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    T, U, S = frames(P, up)
    V, F = [], []
    s = length * 0.3
    while s + length < d[-1]:
        c = np.array([np.interp(s + length / 2, d, P[:, k]) for k in range(3)])
        t, u, w = (np.array([np.interp(s + length / 2, d, A[:, k]) for k in range(3)]) for A in (T, U, S))
        t = t + w * slant
        t /= np.linalg.norm(t)
        w = np.cross(t, u)
        n = len(V)
        h, b = length / 2, width / 2
        V += [c - t * h - u * 0.0002, c - t * h * 0.55 + w * b, c - t * h * 0.55 + u * high, c - t * h * 0.55 - w * b,
              c + t * h * 0.55 + w * b, c + t * h * 0.55 + u * high, c + t * h * 0.55 - w * b, c + t * h - u * 0.0002]
        F += [(n, n + 1, n + 2), (n, n + 2, n + 3), (n + 1, n + 4, n + 5, n + 2), (n + 2, n + 5, n + 6, n + 3), (n + 4, n + 7, n + 5), (n + 5, n + 7, n + 6)]
        s += length * gap
    return mesh(name, V, F, [mat], sharp=80, parent=parent, fix=False)


def ribbon(name, path, up, width, mat, off=0.0002, parent=None):
    P = np.asarray(path, float)
    T, U, S = frames(P, up)
    R = [[P[i] - S[i] * width / 2 + U[i] * off, P[i] + S[i] * width / 2 + U[i] * off] for i in range(len(P))]
    return loft(name, R, [mat], closed=False, parent=parent)


def empty(name, at=(0, 0, 0), rot=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(o)
    o.location = at
    o.rotation_euler = [math.radians(a) for a in rot]
    if parent is not None:
        o.parent = parent
    return o


def plate(name, a, b, r, levels, mats, index=None, at=(0, 0, 0), n=6, parent=None, cap=True, shape=None, **k):
    """A key, frame or panel facing the driver: rounded rectangles (offset, depth to the driver)."""
    R = []
    for o, d in levels:
        q = rrect(a + o, b + o, max(r + o, 0.0003), n) if shape is None else shape(o)
        R.append(np.stack([q[:, 0] + at[0], np.full(len(q), at[1] - d), q[:, 1] + at[2]], 1))
    return loft(name, R, mats, index=index, cap1=cap, parent=parent, **k)


def grid(name, F, us, vs, mats, index=None, skip=None, **k):
    """A surface from a function (u, v) -> point. index(u, v): material of the face."""
    R = [[F(u, v) for v in vs] for u in us]
    m, n = len(us), len(vs)
    faces, M = [], []
    for i in range(m - 1):
        for j in range(n - 1):
            u, v = (us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2
            if skip is not None and skip(u, v):
                continue
            a = i * n + j
            faces.append((a, a + 1, a + n + 1, a + n))
            M.append(0 if index is None else index(u, v))
    return mesh(name, np.asarray(R, float).reshape(-1, 3), faces, mats, M, **k)


def normal(F, u, v, e=1e-4):
    a = (np.asarray(F(u + e, v)) - np.asarray(F(u - e, v)))
    b = (np.asarray(F(u, v + e)) - np.asarray(F(u, v - e)))
    n = np.cross(a, b)
    return n / np.linalg.norm(n)


def orient(closed_ones=(), outer=(), eye=(0.0, 0.0, 1.0)):
    """Turns every surface to where it is seen from. A tube or box shows its outside; an open
    surface, a frame or a recess shows the side that faces the eyes; one of `outer` that away from the
    middle of the car."""
    bpy.context.view_layer.update()
    E = np.array(eye)
    for o in bpy.data.objects:
        if o.type != 'MESH' or o.name.endswith('Screen') or o.name.startswith('Marks'):
            continue
        W = np.array(o.matrix_world)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.faces.ensure_lookup_table()
        seen = set()
        turn = []
        for f0 in bm.faces:
            if f0.index in seen:
                continue
            part, stack = [], [f0]
            seen.add(f0.index)
            while stack:
                f = stack.pop()
                part.append(f)
                for e in f.edges:
                    for g in e.link_faces:
                        if g.index not in seen:
                            seen.add(g.index)
                            stack.append(g)
            A = np.array([f.calc_area() for f in part])
            n = np.array([f.normal[:] for f in part]) @ W[:3, :3].T
            c = np.array([f.calc_center_median()[:] for f in part]) @ W[:3, :3].T + W[:3, 3]
            mid = (c * A[:, None]).sum(0) / max(A.sum(), 1e-12)
            net = (n * A[:, None]).sum(0)
            if o.name.startswith(tuple(outer)) and outer:
                good = net[0] * mid[0] > 0
            elif np.linalg.norm(net) / max(A.sum(), 1e-12) > 0.15 and not o.name.startswith(tuple(closed_ones)):
                good = net @ (E - mid) > 0
            else:
                good = (((c - mid) * n).sum(1) * A).sum() > 0
            if not good:
                turn += part
        if turn:
            bmesh.ops.reverse_faces(bm, faces=turn)
            bm.to_mesh(o.data)
        bm.free()


ICONS = {n: (i % 8, i // 8) for i, n in enumerate('previous next minus plus phone hangup voice cruise lowBeam turnLeft turnRight highBeam wiper window lock brake fan air temperature snowflake seat front rear wind arc arc2 chevronLeft chevronRight power home car warning'.split())}
CYCLE_ICONS = {n: (i % 8, i // 8) for i, n in enumerate('chevronLeft chevronRight horn power lowBeam highBeam turnLeft turnRight warning home plus minus wiper gearD gearN gearR'.split())}  # in a picture of their own
DECALS = {}


def decal(icon, at, size, right=(1, 0, 0), up=(0, 0, 1), parent=None, lift=0.0003, wide=1.0, about=None):
    """A pictogram on a surface; those with the same parent become one object (see decals).

    A car for the left side of the road is this one in a mirror. So that its pictograms are not mirrored,
    each has a second place: on the other side of `about`, or where it is; within a parent, of its middle."""
    r, u = np.asarray(right, float), np.asarray(up, float)
    r = r / np.linalg.norm(r)
    u = u - (u @ r) * r
    u = u / np.linalg.norm(u)
    c = np.asarray(at, float) + np.cross(r, u) * lift
    a, b = r * size * wide / 2, u * size / 2
    DECALS.setdefault(parent, []).append(([c - a - b, c + a - b, c + a + b, c - a + b], ICONS[icon], float(c[0]) if about is None and parent is None else about or 0.0))


def decals(mirrored=True):
    """Marks0…: the pictograms of each parent. MarksR0…: the same for the cabin seen in a mirror."""
    for k, (parent, items) in enumerate(DECALS.items()):
        for prefix, turned in (('Marks', False), ('MarksR', True))[: 2 if mirrored else 1]:
            V, F, T = [], [], []
            for q, (cx, cy), about in items:
                n = len(V)
                V += [p * [-1, 1, 1] + [2 * about, 0, 0] for p in q] if turned else list(q)
                F.append((n, n + 3, n + 2, n + 1) if turned else (n, n + 1, n + 2, n + 3))
                x0, x1, y0, y1 = cx / 8, (cx + 1) / 8, 1 - (cy + 1) / 4, 1 - cy / 4
                t = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
                T += [t[0], t[3], t[2], t[1]] if turned else t
            o = mesh(f'{prefix}{k}', V, F, ['Mark'], smooth=False, fix=False, parent=parent)
            uv = o.data.uv_layers.new(name='UVMap')
            for l, t in zip(uv.data, T):
                l.uv = t


def join(name, objects):
    objects = [o for o in objects if o is not None]
    for o in bpy.data.objects:
        o.select_set(o in objects)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = name
    return objects[0]
