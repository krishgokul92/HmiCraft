# The upper dashboard, its vents and the housing of the cluster, for all cars. Part of build.py.
# A car sets its shape with the numbers of `shape` in its file; what lies below is in its own script.
SH = N['shape']
FRONT = SH['front']
ZL = 0.692  # lip of the pad
CY = N['windshield']['cowl'][0]


def yl0(x):
    return FRONT - 0.030 * (abs(x) / HW) ** 2.5


def brow(x):
    """0 to 1: where the pad rises over the cluster."""
    reach, soft = SH['brow'][:2]
    return float(sm((reach - abs(x - XC)) / soft))


def rise(x):
    """How much higher the lip lies there."""
    reach, high, arch = SH['brow'][0], SH['brow'][2], SH['brow'][3]
    d = abs(x - XC) / reach
    return high * brow(x) + (arch * math.cos(math.pi / 2 * d) ** 2 if d < 1 else 0.0)


def pad_profile(x):
    s = abs(x) / HW
    b = brow(x)
    y = yl0(x) - 0.012 * b
    zl = ZL + rise(x)
    zc = 0.735 - 0.010 * s * s + rise(x) * SH['brow'][4]
    zb = N['windshield']['cowl'][1] - 0.012 * s * s
    top = curve([(CY, zb), (CY - 0.166, zb - 0.0015), (y + 0.165, zc + 0.008 - 0.011 * b), (y + 0.085, zc + 0.0055 - 0.002 * b), (y + 0.034, zc)], 20)
    front = fillet([(y + 0.034, zc), (y + 0.0065, zc - 0.0015), (y, zl), (y + 0.034, zl - 0.0015)], [0, 0.0215, 0.0045, 0], 8)
    return np.vstack([[(CY + 0.034, zb - 0.02)], top, front[1:]])


NP = len(pad_profile(0))
IF0, IF1 = NP - 19 + 8, NP - 10  # the straight part of the front face


def pad(x, i):
    p = pad_profile(x)
    k = min(int(i), NP - 2)
    q = p[k] + (p[k + 1] - p[k]) * (i - k)
    return (x, q[0], q[1])


def pad_front(x, f, off=0.0):
    """On the front face of the pad, f of the way up from the lip."""
    p = pad_profile(x)
    a, b = p[IF1], p[IF0]
    q = a + (b - a) * f
    d = (b - a) / np.linalg.norm(b - a)
    return np.array([x, q[0] - d[1] * off, q[1] + d[0] * off])


def stations(a, b, step, extra=()):
    n = max(1, int(round((b - a) / step)))
    s = sorted(set(np.round(np.concatenate([np.linspace(a, b, n + 1), [e for e in extra if a < e < b]]), 6)))
    return np.array(s)


def upper(reach=0.3):
    """The pad with its seam and the slots for the windshield."""
    xs = stations(-HW + 0.005, HW - 0.005, 0.0135, np.linspace(XC - reach, XC - 0.17, 20).tolist() + np.linspace(XC + 0.17, XC + reach, 20).tolist())
    grid('DashPad', pad, xs, list(range(NP)), ['Pad'], sharp=60)
    line = np.linspace(-HW + 0.012, HW - 0.012, 220)
    for f in SH['seams']:
        stitches('PadSeam', [pad_front(x, f, 0.0003) for x in line], (0, -1, 0.15))
    if SH['groove']:
        ribbon('PadGroove', [pad_front(x, SH['groove']) for x in line], (0, -1, 0.15), 0.0013, 'Gap', 0.00025)
    # defroster at the windshield
    for a, b in ((-0.60, -0.06), (0.06, 0.60)):
        q = [(x, CY - 0.101, float(np.interp(CY - 0.101, pad_profile(x)[::-1][:, 0][-22:], pad_profile(x)[::-1][:, 1][-22:]))) for x in np.linspace(a, b, 40)]
        ribbon('Defrost', q, (0, 0, 1), 0.013, 'Dark', 0.0007)


def band(x, v, off=0.0):
    top = ZL + rise(x) + 0.0018
    t = 2 * v - 1
    return (x, yl0(x) + 0.0125 - 0.0022 * (1 - t * t) - off, 0.6300 + (top - 0.6300) * v)


ZB = np.linspace(0, 1, 9)
POCKET = 0.198


def band_part(name, a, b, parent=None):
    o = grid(name, band, stations(a, b, 0.012), ZB, [SH['band']], sharp=60, parent=parent)
    if SH['band'] in VENEERS:
        grid('Veneer' + name, lambda x, v: band(x, v, 0.0003), stations(a, b, 0.012), ZB, [VENEERS[SH['band']]], sharp=60, parent=parent)
    return o


# ------------------------------------------------------------------ vents
def corners(name, a, b, c, d, F, parent=None):
    """Small black pieces behind the rounded corners and the sides of a frame in a square opening a..b, c..d."""
    V = []
    for x, sx in ((a, -1), (b, 1)):
        for z, sz in ((c, -1), (d, 1)):
            V += [F(x + sx * p, z + sz * q) for p, q in ((0.012, 0.008), (-0.0042, 0.008), (-0.0042, -0.0042), (0.012, -0.0042))]
        t = np.linspace(c, d, 10)  # short pieces, so that they stay behind a curved surface
        V += [F(x + sx * p, z) for z0, z1 in zip(t, t[1:]) for p, z in ((0.012, z0), (0.0008, z0), (0.0008, z1), (0.012, z1))]
    return mesh(name, V, [tuple(range(i, i + 4)) for i in range(0, len(V), 4)], ['Dark'], smooth=False, parent=parent, fix=False)


def vent_block(name, x0, x1, hazard=False, z=0.6635, h=0.0265, parent=None, y=None, lean=0.0):
    xc = (x0 + x1) / 2
    slope = (yl0(xc + 0.01) - yl0(xc - 0.01)) / 0.02
    e = empty(name, (xc, (yl0(xc) + 0.0118) if y is None else y, z), (-lean, 0, math.degrees(math.atan(slope))), parent)
    w = (x1 - x0) / 2
    halves = [(-w, w)] if not hazard else [(-w, -0.0135), (0.0135, w)]
    parts = []
    for a, b in halves:
        c, hw = (a + b) / 2, (b - a) / 2
        parts.append(plate(name + 'Frame', hw, h, 0.0075, [(0.0006, -0.010), (0.0006, 0.0028), (-0.0004, 0.0042), (-0.0018, 0.0044), (-0.0028, 0.0030), (-0.0034, -0.004), (-0.0034, -0.052)], ['Plastic', 'Dark'], [0, 0, 0, 0, 0, 1], at=(c, 0, 0), cap=True, parent=e, sharp=50))
        corners(name + 'Corner', a, b, -h, h, lambda x, z: (x, 0.006, z), e)
        n = 4 if h > 0.02 else 2
        for i in range(n):
            zz = -h + 0.0035 + (2 * h - 0.007) * (i + 0.5) / n
            foil = [(-0.0003, -0.0010), (-0.0010, 0.0), (-0.0003, 0.0010), (0.008, 0.0013), (0.017, 0.0002), (0.008, -0.0011)]
            parts.append(loft(name + 'Vane', [[(xx, yy + 0.0005, zz + q - yy * 0.16) for yy, q in foil] for xx in (c - hw + 0.0036, c + hw - 0.0036)], ['Plastic'], sharp=50, parent=e))
        for i in range(9):
            xx = c - hw + 2 * hw * (i + 0.5) / 9
            parts.append(loft(name + 'Rear', [[(xx - 0.0006, yy, -h + 0.003), (xx + 0.0006, yy, -h + 0.003), (xx + 0.0006, yy, h - 0.003), (xx - 0.0006, yy, h - 0.003)] for yy in (0.023, 0.040)], ['Dark'], sharp=30, parent=e))
        zz = -h + 0.0035 + (2 * h - 0.007) * ((n // 2) + 0.5) / n if n > 2 else 0
        parts.append(plate(name + 'Tab', 0.0165, 0.0032, 0.0016, [(0.0002, -0.006), (0.0002, 0.0032), (-0.0005, 0.0044)], ['Plastic'], at=(c, 0, zz), n=4, parent=e, sharp=45))
        parts.append(plate(name + 'TabAlu', 0.0165, 0.0009, 0.0005, [(0.0, 0.0030), (0.0, 0.0046), (-0.0003, 0.0050)], ['Alu'], at=(c, 0, zz + 0.0026), n=3, parent=e, sharp=45))
    if hazard:
        parts.append(plate(name + 'Mid', 0.0122, h - 0.0012, 0.003, [(0.0, -0.01), (0.0, 0.0030), (-0.0009, 0.0040)], ['Gloss'], parent=e, sharp=45))
        t = [(0, 0.0072), (-0.0079, -0.0056), (0.0079, -0.0056)]
        for k0, k1 in ((1, 0.78), (0.52, 0.34)):
            parts.append(loft(name + 'Hazard', [[(x * k, -0.0042, q * k + (0.0 if k > 0.6 else -0.0002)) for x, q in t] for k in (k0, k1)], ['Red'], smooth=False, parent=e))
    return e

def fills(end, low=0.6270, inner=0.001):
    """Black strips behind the edges of the band and the vents."""
    for n_, a_, b_ in (('FillL', -end, XC - POCKET + inner), ('FillR', XC + POCKET - inner, end)):
        grid(n_ + 'Low', lambda x, z: (x, yl0(x) + 0.0138, z), stations(a_, b_, 0.02), [low, 0.6388], ['Band'], sharp=60)
        # up behind the lip of the pad, also where a wider display moves the brow over it
        grid(n_ + 'Top', lambda x, v: (x, yl0(x) + 0.0138, 0.6878 + v * (0.0087 + max(rise(x - 0.02), rise(x), rise(x + 0.02)))), stations(a_, b_, 0.02), [0, 1], ['Band'], sharp=60)


# ------------------------------------------------------------------ metal strip, turned up around the outer vents
PROF = [(0.0062, -0.004), (0.0062, 0.0022), (0.0052, 0.0040), (0.0025, 0.0050), (0, 0.0053), (-0.0025, 0.0050), (-0.0052, 0.0040), (-0.0062, 0.0022), (-0.0062, -0.004)]


def strip(name, xa, xe):
    s = 1 if xe > xa else -1
    q = fillet([(xa, 0.6277), (xe, 0.6277), (xe, 0.6985)], [0, 0.020, 0], 12)
    q = resample(q, 0.009)
    sweep(name, [(x, yl0(x) + 0.0045, z) for x, z in q], (0, -1, 0), PROF, ['Alu'], sharp=60)

def ambient_lines(end, z=0.6207):
    for n_, a_, b_ in (('AmbientR', XC + POCKET + 0.003, end), ('AmbientL', -end, XC - POCKET - 0.003)):
        ribbon(n_, [(x, yl0(x) + 0.0030, z) for x in np.linspace(a_, b_, 60)], (0, -0.9, -0.45), 0.0021, 'Ambient', 0.0010)


# ------------------------------------------------------------------ on the lower dashboard (low_y is the car's own)
PZ, PB = 0.7190, 0.5655  # pocket top and bottom
RB = 0.046


def notch(x):
    s = abs(x - XC)
    hw = POCKET + 0.0015
    if s >= hw:
        return 0.6212
    if s <= hw - RB:
        return PB - 0.0015
    return PB - 0.0015 + RB - math.sqrt(max(0.0, RB * RB - (s - (hw - RB)) ** 2))


def low_line(pts, off=0.0):
    out = []
    for x, z in pts:
        out.append((x, low_y(x, z) - off, z))
    return out

def on_low(name, cx, cz, a, b, r, levels, mats, index=None, n=6, fill=True, surf=None, **k):
    """A panel that follows the lower dashboard, or another front: surf(x, z) -> y."""
    low_y = surf or globals()['low_y']
    R = []
    q0 = None
    for o, d in levels:
        q = rrect(a + o, b + o, max(r + o, 0.0005), n, 7)
        q0, d0 = q, d
        R.append([(x + cx, low_y(x + cx, z + cz) - d, z + cz) for x, z in q])
    if fill:
        for s in (0.72, 0.4, 0.05):
            R.append([(x * s + cx, low_y(x * s + cx, z * s + cz) - d0, z * s + cz) for x, z in q0])
        if index is not None:
            index = list(index) + [index[-1]] * 3
    return loft(name, R, mats, index=index, cap1=fill, **k)

FACE = [(0.0045, -0.004), (0.0045, 0.0008), (0.0036, 0.0021), (0.0020, 0.0024)]


def knob(name, x, z, parent=None, surf=None, size=1.0):
    low_y = surf or globals()['low_y']
    y = low_y(x, z) - 0.0024
    s = (low_y(x, z - 0.004) - low_y(x, z + 0.004)) / 0.008
    e = empty(name, (x, y, z), (math.degrees(math.atan(s)), 0, 0), parent)
    c = [np.array([(math.cos(t), math.sin(t)) for t in np.linspace(0, 2 * math.pi, 49)[:-1]])][0]
    k = np.array([1 + 0.012 * (i % 2) for i in range(48)])[:, None]

    def ring(r, d, knurl=False):
        q = c * r * size * (k if knurl else 1)
        return np.stack([q[:, 0], np.full(48, -d * size), q[:, 1]], 1)

    loft(name + 'Ring', [ring(0.0268, -0.001), ring(0.0268, 0.0012), ring(0.0255, 0.0020), ring(0.0244, 0.0018)], ['Gloss'], parent=e, sharp=50)
    loft(name + 'Body', [ring(0.0236, 0.0, 1), ring(0.0232, 0.0128, 1), ring(0.0230, 0.0140), ring(0.0222, 0.0150), ring(0.0206, 0.0153), ring(0.0199, 0.0146)], ['Alu'], parent=e, sharp=32)
    loft(name + 'Cap', [ring(0.0200, 0.0142), ring(0.0197, 0.0149), ring(0.010, 0.0153), ring(0.0005, 0.0154)], ['Gloss'], cap1=True, parent=e, sharp=60)
    return e

# ------------------------------------------------------------------ the pocket of the cluster
C = N['cluster']
ICTILT = -C['tilt']


TOPS = SH.get('tops', 0)  # points along the upper edge, for one that is bent


def pocket_ring(hw, zt, zb, rt, rb, y, arch=0.0, n=10):
    out = []
    for sx, top, r, a0 in ((1, True, rt, 0), (-1, True, rt, 90), (-1, False, rb, 180), (1, False, rb, 270)):
        for i in range(n + 1):
            t = math.radians(a0 + 90 * i / n)
            x = sx * (hw - r) + r * math.cos(t)
            z = (zt - r if top else zb + r) + r * math.sin(t)
            if top:
                z += arch * (1 - (x / hw) ** 2)
            out.append((XC + x, y(x, z) if callable(y) else y, z))
        if top and sx > 0:
            for i in range(1, TOPS + 1):
                x = (hw - r) * (1 - 2 * i / (TOPS + 1))
                z = zt + arch * (1 - (x / hw) ** 2)
                out.append((XC + x, y(x, z) if callable(y) else y, z))
    return out


def lipy(x, z):
    # along the pad's lip above, along the band beside, along the lower part below
    X = XC + x
    up = float(sm((z - 0.696) / 0.017))
    side = yl0(X) + 0.0085
    dn = low_y(X, max(z, 0.50)) - 0.0035
    lo = float(sm((0.628 - z) / 0.03))
    y = side * (1 - lo) + dn * lo
    return y * (1 - up) + (yl0(X) - 0.012 + 0.0045) * up

disp = rrect(W0 / 2, H0 / 2, 0.006, 10)
ct, st = math.cos(math.radians(C['tilt'])), math.sin(math.radians(C['tilt']))


def disp_ring(o, d):
    """Around the display, o outside its edge, d in front of the glass."""
    q = rrect(W0 / 2 + o, H0 / 2 + o, max(0.002, 0.006 + o), 10)
    q = np.vstack([q[:11], *[q[10:11] + (q[11:12] - q[10:11]) * i / (TOPS + 1) for i in range(1, TOPS + 1)], q[11:]])
    return [(XC + x, C['y'] + z * st - d * ct, C['z'] + z * ct + d * st) for x, z in q]

SCREEN = [(-0.5, 0, -0.5), (0.5, 0, -0.5), (0.5, 0, 0.5), (-0.5, 0, 0.5)]


def housing():
    """The pocket around the cluster and its bezel."""
    AR_ = SH.get('arch', 0.004)  # how much its upper edge is bent
    R = [pocket_ring(POCKET + 0.0062, PZ + 0.004, PB - 0.0062, 0.040, RB + 0.006, lambda x, z: lipy(x, z) + 0.010, AR_),
         pocket_ring(POCKET + 0.0060, PZ + 0.004, PB - 0.0060, 0.040, RB + 0.006, lipy, AR_),
         pocket_ring(POCKET + 0.0046, PZ + 0.0028, PB - 0.0046, 0.039, RB + 0.0046, lambda x, z: lipy(x, z) - 0.0018, AR_),
         pocket_ring(POCKET + 0.0020, PZ + 0.0006, PB - 0.0020, 0.038, RB + 0.002, lambda x, z: lipy(x, z) - 0.0016, AR_),
         pocket_ring(POCKET - 0.0010, PZ - 0.0018, PB + 0.0010, 0.036, RB, lambda x, z: lipy(x, z) + 0.0016, AR_)]
    nc = 11
    for s_, side_ in ((1, 'R'), (-1, 'L')):
        arc = np.array(R[1][:nc] if s_ > 0 else R[1][nc + TOPS : 2 * nc + TOPS]) + [0, 0.0012, 0]
        ce_ = [XC + s_ * (POCKET + 0.0085), float(arc[:, 1].mean()) + 0.001, PZ + 0.0165]
        mid_ = arc + (np.array(ce_) - arc) * 0.5
        loft('Corner' + side_, [arc, mid_, arc + (np.array(ce_) - arc) * 0.999], ['Band'], closed=False, sharp=60)
    a, b = np.array(R[-1]), np.array(disp_ring(0.0150, 0.0060))
    for f, g in ((0.22, 0.30), (0.5, 0.62), (0.78, 0.87), (1, 1)):
        q = a * (1 - f) + b * f
        q[:, 1] = a[:, 1] * (1 - g) + b[:, 1] * g
        R.append(q)
    loft('Pocket', R, ['Plastic'], sharp=50)
    BZ = [(0.0156, 0.0058, 1), (0.0150, 0.0080, 1), (0.0138, 0.0088, 1), (0.0118, 0.0086, 1), (0.0104, 0.0074, 1), (0.0098, 0.0012, 1), (0.0096, 0.0, 0), (-0.0002, 0.0, 0)]
    loft('IcFrame', [disp_ring(o, d) for o, d, _ in BZ], ['Gloss', 'Plastic'], [m for _, _, m in BZ][1:], sharp=45)
    scr = mesh('IcScreen', SCREEN, [(0, 1, 2, 3)], ['Gloss'], smooth=False, fix=False)
    uv = scr.data.uv_layers.new(name='UVMap')
    for l, c in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        l.uv = c
    scr.location = (XC, C['y'] - 0.0006, C['z'])
    scr.rotation_euler = (math.radians(ICTILT), 0, 0)
    scr.scale = (W0, 1, H0)
