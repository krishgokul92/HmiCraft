# What motorcycle and scooter share: handlebar, grips, keys, levers, mirrors, cables and wheels. Part of build.py.
# Everything on the bar is placed from its end: along the grip inward, then forward and up from it.
BR, ST = N['bar'], N['steering']
C = N['cluster']
W0, H0 = C['modeled']  # the display it is modeled for
SCREEN = [(-0.5, 0, -0.5), (0.5, 0, -0.5), (0.5, 0, 0.5), (-0.5, 0, 0.5)]
UP = np.array([0.0, 0.0, 1.0])
EYE = np.array([N['driver']['x'], *N['driver']['eye']])


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


END = np.array(BR['points'][-1])
IN = unit(np.array(BR['points'][-2]) - END)
FW = unit(np.array([0, 1.0, 0]) - IN[1] * IN)
UW = np.cross(FW, IN)


def on(s, a, f=0.0, u=0.0):
    """A place on the right (s = 1) or left half of the bar."""
    q = END + IN * a + FW * f + UW * u
    return np.array([s * q[0], q[1], q[2]])


def way(s, v):
    """A direction (along, forward, up) there."""
    q = IN * v[0] + FW * v[1] + UW * v[2]
    return np.array([s * q[0], q[1], q[2]])


def round_(n):
    t = np.arange(n) * 2 * math.pi / n
    return np.stack([np.cos(t), np.sin(t)], 1)


def tube(name, pts, r, mat, n=12, up=(0.08, 0.2, 1), parent=None, cap=True, **k):
    P = np.asarray(pts, float)
    return sweep(name, P, up, round_(n), [mat], scale=np.broadcast_to(np.asarray(r, float), (len(P),)), cap=cap, parent=parent, **k)


def lathe(name, at, axis, prof, mats, index=None, n=40, cap0=False, cap1=True, parent=None, **k):
    """Turned around an axis: (radius, height) from below."""
    a = unit(axis)
    e = unit(np.cross(a, (0.31, 0.95, 0.05) if abs(a[2]) > 0.6 else (0, 0, 1)))
    g = np.cross(a, e)
    c = round_(n)
    return loft(name, [np.asarray(at, float) + a * h + (e * c[:, :1] + g * c[:, 1:]) * r for r, h in prof], mats, index, cap0=cap0, cap1=cap1, parent=parent, **k)


def pose(name, at, x, toward, parent=None):
    """An empty whose x is to the right and whose -y points toward the one who looks: a place for plates."""
    x = unit(x)
    t = np.asarray(toward, float)
    y = -unit(t - (t @ x) * x)
    z = np.cross(x, y)
    o = empty(name, parent=parent)
    o.matrix_world = Matrix([[x[i], y[i], z[i], float(at[i])] for i in range(3)] + [[0, 0, 0, 1]])
    return o


def bolt(name, at, axis, r=0.0055, mat='Alu', n=20, hole=True):
    """A screw with a hexagonal hole."""
    lathe(name, at, axis, [(r, -0.001), (r, 0.0026), (r * 0.88, 0.0034), (r * 0.56, 0.0034)], [mat], n=n, cap1=not hole, sharp=40)
    if hole:
        lathe(name + 'Hole', at, axis, [(r * 0.56, 0.0034), (r * 0.52, 0.0008), (0.0002, 0.0008)], ['Dark'], n=6, sharp=20)


BLOCK = [(-0.012, 0.0), (0, 0.0), (0, 1.0)]


def block(name, p, a, b, r, high, mats, bevel=0.0016, parent_at=(0, 0, 0), low=0.0, **k):
    """A rounded box that stands on the plane of a pose."""
    return plate(name, a, b, r, [(0, low), (0, high - bevel), (-bevel * 0.35, high - bevel * 0.35), (-bevel, high)], mats, at=parent_at, parent=p, sharp=50, **k)


# ------------------------------------------------------------------ the bar
def handlebar(mat='Bar', n=16):
    half = fillet(BR['points'], BR['round'], 8)
    half = np.vstack([resample(half[i : i + 2], 0.02) if np.linalg.norm(half[i + 1] - half[i]) > 0.03 else half[i : i + 2] for i in range(len(half) - 1)])
    half = half[np.concatenate([[True], np.linalg.norm(np.diff(half, axis=0), axis=1) > 1e-6])]
    line = np.vstack([half[:0:-1] * [-1, 1, 1], half])
    d0, d1 = BR['diameter']
    x = np.abs(line[:, 0])
    return tube('HandleBar', line, (d0 + (d1 - d0) * sm((x - 0.06) / 0.11)) / 2, mat, n=n, up=(0, 0.3, 1), sharp=60)


def weight(s, mat='Alu', r=0.0168):
    lathe('BarEnd', on(s, 0.022), way(s, (-1, 0, 0)), [(0.0125, 0.0005), (r * 0.94, 0.001), (r, 0.0030), (r, 0.0175), (r * 0.965, 0.0202), (r * 0.86, 0.0218), (0.0072, 0.0220)], [mat], n=36, cap1=False, sharp=40)
    lathe('BarEndHole', on(s, 0.022), way(s, (-1, 0, 0)), [(0.0072, 0.0220), (0.0066, 0.0150), (0.0002, 0.0150)], ['Dark'], n=36, sharp=30)


def grip(s, a0=0.0225, a1=0.1485, r=0.0166, kind='tread', n=40, step=0.0040):
    """A rubber grip: kind says its pattern."""
    c = round_(n)
    t = np.arange(n) * 2 * math.pi / n
    aa = np.concatenate([[a0, a0, a0 + 0.0012, a0 + 0.0036, a0 + 0.0042], np.arange(a0 + 0.0065, a1 - 0.0075, step), [a1 - 0.0058, a1 - 0.0050, a1 - 0.0044, a1, a1]])
    R = []
    for k, a in enumerate(aa):
        q = np.full(n, r)
        if k == 0 or k == len(aa) - 1:
            q[:] = 0.0118
        elif k <= 3:
            q[:] = r + (0.0004 if k == 1 else 0.0014)
        elif k >= len(aa) - 3:
            q[:] = r + 0.0048
        elif 5 <= k < len(aa) - 5:
            if kind == 'tread':  # ribs that run slanted, with a smooth band between them
                w = np.sin((a - a0) * 2 * math.pi / 0.0205 + 2 * np.cos(t) * 1.7)
                q = r + 0.0011 * sm((w + 0.45) / 0.35) - 0.0002
            else:  # small diamonds
                w = np.cos((a - a0) * math.pi / 0.0060) * np.cos(12 * t)
                q = r + 0.0009 * sm(np.abs(w) * 2.4)
        R.append([on(s, a, rr * x, rr * z) for rr, (x, z) in zip(q, c)])
    loft('Grip', R, ['Rubber'], sharp=50)


def cube(s, a0, a1, high, deep=0.022, turn=40, r=0.009, mat='Plastic'):
    """The body of the keys around the bar; what is on it goes into the returned pose, its face at `deep`."""
    x = way(s, (-s, 0, 0))
    p = pose('Cube' + 'LR'[s > 0], on(s, (a0 + a1) / 2, 0.002, -0.004), x, (0, -math.cos(math.radians(turn)), math.sin(math.radians(turn))))
    w, h = (a1 - a0) / 2, high / 2
    L = [(-0.022, -0.0262), (-0.006, -0.0250), (-0.0015, -0.0225), (0, -0.0185), (0, -0.0030), (-0.0008, -0.0024), (-0.0008, -0.0016), (0, -0.0010), (0, deep - 0.0052), (-0.0010, deep - 0.0024), (-0.0034, deep - 0.0006), (-0.0050, deep)]
    plate('CubeBody', w, h, r, L, [mat], parent=p, sharp=50)
    return p


def key(p, x, z, a, b, deep, mat='Key', r=0.0024, lift=0.0032, name='KeyCap', shape=None):
    """A key with a dark joint around it."""
    grow = None if shape is None else lambda o: shape(o) - [x, z]
    plate(name + 'Gap', a + 0.0007, b + 0.0007, r + 0.0006, [(0, deep - 0.0004), (0, deep + 0.00015)], ['Gap'], at=(x, 0, z), parent=p, shape=None if shape is None else lambda o: grow(o + 0.0007))
    plate(name, a, b, r, [(0, deep - 0.001), (0, deep + lift - 0.0011), (-0.0004, deep + lift - 0.0003), (-0.0012, deep + lift)], [mat], at=(x, 0, z), parent=p, sharp=40, shape=grow)


def mark(p, icon, x, z, size, deep, lift=0.0032, turn=0):
    r = (math.cos(math.radians(turn)), 0, math.sin(math.radians(turn)))
    u = (-r[2], 0, r[0])
    decal(icon, (x, -(deep + lift), z), size, right=r, up=u, parent=p, lift=0.0004)


def lever(s, pts, mat='Alu', thick=(0.0046, 0.0078), ball=0.0082, n=14):
    """From its pivot to the ball at the end; pts: (along, forward, up)."""
    q = curve([on(s, *p) for p in pts], 44)
    k = np.interp(np.linspace(0, 1, len(q)), [0, 0.12, 0.3, 0.8, 1], [1.25, 1.1, 1.0, 0.82, 0.70])
    sweep('Lever', q, way(s, (0, 0, 1)), super_ellipse(thick[0], thick[1], 2.6, n), [mat], scale=k, sharp=60)
    b = q[-1]
    lathe('LeverBall', b, unit(q[-1] - q[-4]), [(0.0002, -ball)] + [(ball * math.cos(t), ball * math.sin(t)) for t in np.linspace(-1.35, 1.35, 11)] + [(0.0002, ball)], [mat], n=24, sharp=60)


def ring_clamp(s, a0, a1, r, mat='Plastic', name='Perch'):
    lathe(name, on(s, a1), way(s, (-1, 0, 0)), [(r * 0.7, 0), (r - 0.0014, 0.0002), (r, 0.0016), (r, a1 - a0 - 0.0016), (r - 0.0014, a1 - a0 - 0.0002), (r * 0.7, a1 - a0)], [mat], n=32, cap1=False, sharp=45)


def mirror(s, foot, bend, mat='Plastic', rod=0.0048):
    """A round mirror on a rod. foot: where it stands on the bar; bend: how the rod goes, (part of the way, out, up)."""
    M = np.array([s * N['mirror']['at'][0], *N['mirror']['at'][1:]])
    R = N['mirror']['radius']
    n = unit(unit(EYE - M) + np.array([0, -1.0, 0]))  # so that the rider sees what is behind
    back = M - n * 0.026
    f = np.asarray(foot, float)
    L = back - f
    q = curve([f] + [f + L * b[0] + np.array([s * b[1], 0, b[2]]) for b in bend] + [back], 40)
    tube('MirrorRod', q, rod, mat, n=14, up=(0, 1, 0.1), sharp=60)
    prof = [(R - 0.0012, 0.0006), (R + 0.0006, 0.0030), (R + 0.0030, 0.0026), (R + 0.0042, 0.0004), (R + 0.0044, -0.0040), (R + 0.0030, -0.0100), (R * 0.93, -0.0158), (R * 0.72, -0.0226), (R * 0.42, -0.0272), (R * 0.20, -0.0286), (0.0004, -0.0290)]
    lathe('MirrorShell', M, n, prof, [mat], n=48, sharp=50)
    lathe('MirrorNeck', M - n * 0.0275, unit(-n + 0.6 * unit(q[-6] - q[-1])), [(0.0150, -0.003), (0.0135, 0.004), (0.0095, 0.011), (0.0062, 0.018)], [mat], n=28, sharp=60)
    lathe('MirrorGlass', M, n, [(R - 0.0008, 0.0007)] + [((R - 0.0008) * k, 0.0007 + 0.0016 * (1 - k * k)) for k in (0.75, 0.5, 0.25)] + [(0.0003, 0.0023)], ['Mirror'], n=48, sharp=80)
    return q


def ring_at(c, t, r, x=0.0):
    return c + np.array([x, math.cos(t) * r, math.sin(t) * r])


def wheel(c, R, width, spokes=5, disc=(), rim='Band', detail=61):
    """Tire, rim, spokes and brake discs (sides). width: half of the tire's."""
    c = np.asarray(c, float)
    high = width * 0.93 if width < 0.075 else 0.075
    prof = [(width * 0.62, -high * 0.92), (width * 0.94, -high * 0.45), (width, -high * 0.02), (width * 0.90, high * 0.42), (width * 0.62, high * 0.76), (width * 0.30, high * 0.95), (0, high)]
    prof = prof + [(-a, b) for a, b in prof[-2::-1]]
    r0 = R - high
    ri = r0 - high * 0.92
    T = np.linspace(0, 2 * math.pi, detail)
    loft('Tire', [[ring_at(c, t, r0 + b, a) for a, b in prof] for t in T], ['Tire'], closed=False, sharp=60)
    loft('Rim', [[ring_at(c, t, q, a) for a, q in ((width * 0.63, ri + 0.004), (width * 0.60, ri - 0.004), (width * 0.48, ri - 0.012), (width * 0.30, ri - 0.026), (0, ri - 0.030), (-width * 0.30, ri - 0.026), (-width * 0.48, ri - 0.012), (-width * 0.60, ri - 0.004), (-width * 0.63, ri + 0.004))] for t in T], [rim], closed=False, sharp=60)
    for i in range(spokes):
        t = 2 * math.pi * (i + 0.25) / spokes
        for d in (-0.16, 0.16):
            tube('Spoke', [ring_at(c, t + d * 0.6, 0.040), ring_at(c, t + d, ri * 0.55), ring_at(c, t + d * 1.35, ri - 0.020)], [0.0135, 0.0105, 0.0120], rim, n=8, up=(1, 0, 0), sharp=60)
    lathe('Hub', c - [0.052, 0, 0], (1, 0, 0), [(0.0240, 0), (0.0300, 0.004), (0.0420, 0.030), (0.0420, 0.074), (0.0300, 0.100), (0.0240, 0.104)], [rim], n=32, cap0=True, sharp=45)
    for s in disc:
        lathe('BrakeDisc', c + [s * 0.062, 0, 0], (s, 0, 0), [(0.098, 0), (0.150, 0), (0.150, 0.0045), (0.098, 0.0045), (0.098, 0)], ['Steel'], n=56, cap1=False, sharp=30)
        lathe('DiscHub', c + [s * 0.058, 0, 0], (s, 0, 0), [(0.036, 0), (0.104, 0.003), (0.104, 0.0065), (0.036, 0.0065)], [rim], n=40, cap1=False, sharp=30)


def fender(c, R, width, a0, a1, out, more, paint, deep=0.052, n=30):
    """A mudguard: from and to which angle (0 ahead, 90 above), how far out, how much wider."""
    P = []
    w = width + more
    for i, t in enumerate(np.radians(np.linspace(a0, a1, n))):
        k = min(1.0, 0.45 + 0.55 * math.sin(math.pi * i / (n - 1)) * 2.2)
        sec = [(w * k * math.sin(v), out - (1 - math.cos(v)) * deep) for v in np.linspace(-1.45, 1.45, 15)]
        sec += [(a * 0.965, b - 0.0028) for a, b in sec[::-1]]
        P.append([ring_at(np.asarray(c, float), t, R + b, a) for a, b in sec])
    loft('Fender', P, [paint], cap0=True, cap1=True, sharp=50)


def wheel_front(width=0.060, arc=(32, 168, 0.020, 0.012), paint='Panel', **k):
    c, R = (0, *N['wheel']['axle']), N['wheel']['radius']
    wheel(c, R, width, **k)
    fender(c, R, width, *arc, paint)


def wheel_rear(width=0.088, disc=(1,), **k):
    y, z, R = N['wheel']['rear']
    wheel((0, y, z), R, width, disc=disc, **k)


# ------------------------------------------------------------------ the display
CT, STT = math.cos(math.radians(C['tilt'])), math.sin(math.radians(C['tilt']))


def disp(x, z, d=0.0):
    """On the display: to the right, up along it, and toward the rider."""
    return np.array([x, C['y'] + z * STT - d * CT, C['z'] + z * CT + d * STT])


def disp_ring(o, d, r=0.004, n=8, half=None):
    a, b = half or (W0 / 2, H0 / 2)
    return [disp(x, z, d) for x, z in rrect(a + o, b + o, max(0.002, r + o), n)]


def screen():
    s = mesh('IcScreen', SCREEN, [(0, 1, 2, 3)], ['Gloss'], smooth=False, fix=False)
    uv = s.data.uv_layers.new(name='UVMap')
    for l, c in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        l.uv = c
    s.location = disp(0, 0, 0.0006)
    s.rotation_euler = (math.radians(-C['tilt']), 0, 0)
    s.scale = (W0, 1, H0)
    return s
