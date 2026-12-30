# Parts that lie on a console (con is the height of its top at y). Part of build.py.
def on_console(name, cx, cy, a, b, r, levels, mats, index=None, n=6, cap=True, **k):
    R = []
    for o, d in levels:
        q = rrect(a + o, b + o, max(r + o, 0.0004), n)
        R.append([(x + cx, y + cy, con(y + cy) + d) for x, y in q])
    return loft(name, R, mats, index=index, cap1=cap, **k)


def flat(name, outline, holes, z, mat, **k):
    """A level face with holes in it."""
    from mathutils.geometry import delaunay_2d_cdt
    P, E = [], []
    for ring in [outline, *holes]:
        n = len(P)
        P += [Vector(p) for p in ring]
        E += [(n + i, n + (i + 1) % len(ring)) for i in range(len(ring))]
    V, _, F, *_ = delaunay_2d_cdt(P, E, [], 1, 1e-6)
    H = [np.array(h) for h in holes]
    keep = []
    for f in F:
        c = np.mean([V[i][:] for i in f], 0)
        if all(np.linalg.norm(c - h.mean(0)) > np.linalg.norm(h[0] - h.mean(0)) for h in H):
            keep.append(tuple(f))
    return mesh(name, [(v.x, v.y, z) for v in V], keep, [mat], smooth=False, **k)


def lever(x0, y0, boot=True, drop=0.0):
    """A selector lever in a leather boot, or a short one that stands on its plate (drop: how much shorter)."""
    bz = con(y0) - drop
    R = []
    for k, z, dy in ((0.94, 0.001, 0), (0.90, 0.010, 0.001), (0.76, 0.024, 0.003), (0.60, 0.042, 0.005), (0.47, 0.060, 0.006), (0.40, 0.074, 0.007), (0.38, 0.082, 0.007)):
        q = rrect(0.044 * k, 0.050 * k, 0.018 * k, 6)
        f = 1 + 0.035 * np.sin(np.arange(len(q)) * 2 * math.pi / len(q) * 4) * math.sin(math.pi * min(1, z / 0.08))
        R.append([(x0 + x * g_, y0 - 0.004 + y * g_ + dy, bz + z) for (x, y), g_ in zip(q, f)])
    if boot:
        loft('GearBoot', R, ['Leather'], sharp=70)
    else:
        loft('GearFoot', [[(x0 + x, y0 + 0.003 + y, z) for x, y in super_ellipse(a, a * 1.25, 2.6, 32)] for a, z in ((0.0215, con(y0) + 0.001), (0.0205, con(y0) + 0.006), (0.0150, bz + 0.079), (0.0150, bz + 0.084))], ['Gloss'], sharp=50)
    loft('GearNeck', [[(x0 + x, y0 + 0.003 + y, bz + z) for x, y in super_ellipse(a, a, 2, 28)] for a, z in ((0.0150, 0.079), (0.0160, 0.083), (0.0160, 0.090), (0.0145, 0.094))], ['Alu'], sharp=45)
    R = []
    K_ = ((0.090, 0.0140, 0.0160, 0.003, 2.4), (0.096, 0.0168, 0.0200, 0.002, 2.6), (0.110, 0.0178, 0.0225, 0.000, 2.9), (0.126, 0.0186, 0.0262, -0.004, 3.1), (0.141, 0.0196, 0.0300, -0.008, 3.2))
    for z, a, b, dy, e in K_:
        R.append([(x0 + x, y0 + dy + y, bz + z - y * 0.10 * (z > 0.12)) for x, y in super_ellipse(a, b, e, 40)])
    loft('GearKnob', R, ['Leather'], sharp=70)
    R = []
    for z, k in ((0.1405, 1.0), (0.1412, 1.03), (0.1440, 1.035), (0.1448, 1.01)):
        R.append([(x0 + x * k, y0 - 0.008 + y * k, bz + z - y * 0.10) for x, y in super_ellipse(0.0196, 0.0300, 3.2, 40)])
    loft('GearRing', R, ['Alu'], sharp=45)
    R = []
    for z, k in ((0.1445, 1.0), (0.1500, 1.01), (0.1560, 0.985), (0.1605, 0.93), (0.1632, 0.82), (0.1645, 0.62), (0.1650, 0.35), (0.1652, 0.02)):
        R.append([(x0 + x * k, y0 - 0.0085 + y * k, bz + z - y * k * 0.10) for x, y in super_ellipse(0.0196, 0.0300, 3.2, 40)])
    loft('GearTop', R, ['Gloss'], cap1=True, sharp=70)
