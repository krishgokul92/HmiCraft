"""The surroundings: a wide street picture on a cylinder around the driver's eyes, and what the door mirrors show."""
import math

import bpy

RADIUS = 14
OPEN_RADIUS = 60  # out on a two-wheeler: the road between is laid out on the ground


def across(b, span=172, turn=0.0):
    """Where a direction (degrees to the right of straight ahead) is in the picture, from 0 to 1.

    The picture shows less than half of the surroundings. Behind the eyes it is mirrored, a little stretched,
    so that it closes: straight back one sees what is straight ahead."""
    b = (b + 180) % 360 - 180
    half, side = span / 2, 1 if b >= 0 else -1
    edge = half - side * turn  # up to here the picture shows it
    a = b + turn if abs(b) <= edge else side * half + (turn - side * half) * (abs(b) - edge) / (180 - edge)
    return a / span + 0.5


def surroundings(size, material, at, span=172, horizon=0.476, name='Street', radius=RADIUS, turn=None):
    """size: of the picture; horizon: its height in it, from the top. Behind the driver the picture is mirrored.
    turn: how far to the right in the picture lies what is straight ahead, degrees; None: a car, whose back hides
    that the picture does not close."""
    w, h = size
    f = w / math.radians(span)
    up, down = horizon * h / f * radius, (1 - horizon) * h / f * radius
    n = 72
    V, F, T = [], [], []
    stations = [-180 + 360 * i / n for i in range(n + 1)]
    if turn is not None:
        stations = sorted(set(stations) | {span / 2 - turn, -span / 2 - turn})
        n = len(stations) - 1
    for i, a in enumerate(stations):
        r = math.radians(a)
        u = a / span + 0.5
        u = -u if u < 0 else 2 - u if u > 1 else u
        if turn is not None:
            u = across(a, span, turn)
        x, y = radius * math.sin(r), radius * math.cos(r)
        V += [(x, y, -down), (x, y, up)]
        T += [(u, 0), (u, 1)]
        if i < n:
            F.append((2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1))
    me = bpy.data.meshes.new(name)
    me.from_pydata(V, [], F)
    uv = me.uv_layers.new(name='UVMap')
    for l, q in zip(uv.data, me.loops):
        l.uv = T[q.vertex_index]
    for p in me.polygons:
        p.use_smooth = True
    me.materials.append(material)
    o = bpy.data.objects.new(name, me)
    o.location = at
    bpy.context.scene.collection.objects.link(o)
    return o


def mirror_pictures(mirror, material, flank, span=172, horizon=0.476, field=26):
    """The street behind the car in both door mirrors, and at the inner edge the side of the car.

    A mirror shows the road behind the way the street picture shows the road ahead: what is on the
    left stays on the left. The glass is curved, so it shows `field` degrees over its width."""
    (mx, my, mz), (a, b), made = mirror['at'], [0.948 * q for q in mirror['half']], []
    du, dv = field / 2 / span, field / 2 * b / a
    for s, side in ((-1, 'L'), (1, 'R')):
        ring = [[a * math.copysign(abs(math.cos(t)) ** (2 / 3), math.cos(t)), b * math.copysign(abs(math.sin(t)) ** (2 / 3), math.sin(t))] for t in [2 * math.pi * i / 64 for i in range(64)]]
        # the side of the car at the inner edge: straight doors, leaning in from the windows up
        rim = lambda z: a * max(0, 1 - abs(z / b) ** 3) ** (1 / 3)
        edge = lambda z: a * (0.80 + 0.02 * (z / b) ** 2 + 0.30 * max(0, z / b - 0.10) ** 1.5)
        zs = [z for z in [b * (0.95 - 1.95 * i / 60) for i in range(61)] if rim(z) > edge(z) + 1e-4]
        car = [(-s * edge(z), z) for z in zs] + [(-s * rim(z), z) for z in zs[::-1]]
        for name, pts, mat, y in (('MirrorView', ring, material, -0.0067), ('MirrorCar', car, flank, -0.0072)):
            me = bpy.data.meshes.new(name + side)
            me.from_pydata([(x, y, z) for x, z in pts], [], [list(range(len(pts)))])
            if me.polygons[0].normal.y > 0:
                me.flip_normals()
            uv = me.uv_layers.new(name='UVMap')
            for l, q in zip(uv.data, me.loops):
                x, _, z = me.vertices[q.vertex_index].co
                l.uv = (0.5 + du * (x / a + s * 0.5), (1 - horizon) + dv * (z / b - 0.12) * material['per degree'])
            me.materials.append(mat)
            o = bpy.data.objects.new(name + side, me)
            o.location, o.rotation_euler = (s * mx, my, mz), (0, 0, math.radians(-s * mirror['turn']))
            bpy.context.scene.collection.objects.link(o)
            made.append(o)
    return made


def road(material, eye, turn, name='Ground', rows=(1.4, 88.0), span=172, size=2164):
    """The ground around a rider with a picture of ground.py: directions from left to right, angles below the
    horizon from top to bottom. eye: where the picture was seen from."""
    ex, ey, ez = eye
    rings, n = 46, 96
    # the seam of the mirrored picture lies between two segments
    A = sorted({-180 + 360 * i / n for i in range(n + 1)} | {span / 2 - turn, -span / 2 - turn})
    V, F, T = [], [], []
    for k in range(rings + 1):
        r = OPEN_RADIUS * 1.02 * (0.056 / (OPEN_RADIUS * 1.02)) ** (k / rings)
        d = math.degrees(math.atan2(ez, r))
        for a in A:
            q = math.radians(a)
            V.append((ex + r * math.sin(q), ey + r * math.cos(q), 0))
            T.append((across(a, span, turn), 1 - (d - rows[0]) / (rows[1] - rows[0])))
    m = len(A)
    for k in range(rings):
        for i in range(m - 1):
            a = k * m + i
            F.append((a, a + m, a + m + 1, a + 1))
    me = bpy.data.meshes.new(name)
    me.from_pydata(V, [], F)
    uv = me.uv_layers.new(name='UVMap')
    for l, q in zip(uv.data, me.loops):
        l.uv = T[q.vertex_index]
    if me.polygons[0].normal.z < 0:
        me.flip_normals()
    me.materials.append(material)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def round_mirrors(objects, material, eye, size, turn, horizon=0.476, span=172, curved=1.2):
    """What the round mirrors of a two-wheeler show a rider: the street behind, by the law of reflection."""
    from mathutils import Vector

    f = size[0] / math.radians(span)
    made = []
    for o in objects:
        me = o.data.copy()
        M = o.matrix_world
        P = [M @ v.co for v in me.vertices]
        mid = sum(P, Vector()) / len(P)
        n = sum((p.normal * p.area for p in o.data.polygons), Vector())
        n = (M.to_3x3() @ n).normalized()
        if n.dot(eye - mid) < 0:
            n = -n
        uv = me.uv_layers.new(name='UVMap')
        for l, q in zip(uv.data, me.loops):
            p = P[q.vertex_index]
            k = (n + (p - mid) / curved).normalized()  # a glass with a radius of `curved` meters
            d = (p - eye).normalized()
            d = d - 2 * d.dot(k) * k
            a = math.degrees(math.atan2(d.x, d.y))
            s = d.z / math.hypot(d.x, d.y)
            l.uv = (across(a, span, turn), min(1.0, max(0.0, 1 - horizon + s * f / size[1])))
        me.materials.clear()
        me.materials.append(material)
        c = bpy.data.objects.new('MirrorView', me)
        c.matrix_world = M
        c.location = c.location + n * 0.0004
        bpy.context.scene.collection.objects.link(c)
        made.append(c)
    return made
