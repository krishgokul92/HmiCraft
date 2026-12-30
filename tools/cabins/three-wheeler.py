# The three-wheeler: open cabin, handlebar, a display in the dashboard, a bench behind the driver. Part of build.py.
SIDES = ((-1, 'L'), (1, 'R'))
CLOSED_MORE = ('BoxRib', 'MirrorFoot')  # these show their outside
FLOOR, SEAT, POST = N['body']['floor'], N['body']['seat'], N['body']['post']
material('Canopy', (0.024, 0.025, 0.028), 0.72, grain=700)
material('Liner', (0.060, 0.061, 0.066), 0.88, grain=700)
material('Mat', (0.0165, 0.017, 0.018), 0.80)
for n_ in ('Liner', 'Mat'):
    MATS[n_].node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*N['colors'][n_], 1)


def table(z, rows):
    """Smooth values between rows of (z, ...)."""
    T = np.array(rows, float)
    q = np.linspace(T[0, 0], T[-1, 0], 241)
    w = np.hanning(27)[1:-1]
    return [np.interp(z, q, np.convolve(np.pad(np.interp(q, T[:, 0], T[:, k]), 12, mode='reflect', reflect_type='odd'), w / w.sum(), 'valid')) for k in range(1, T.shape[1])]


def round_plan(W, E, Y, e, n=161):
    """Seen from above: from the left rear edge around the front to the right one, evenly spaced."""
    t = np.linspace(-math.pi / 2, math.pi / 2, 1201)
    s, c = np.sin(t), np.cos(t)
    q = np.stack([W * np.sign(s) * np.abs(s) ** (2 / e), E + (Y - E) * np.abs(c) ** (2 / e)], 1)
    return resample_n(q, n)


def resample_n(P, n):
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    s = np.linspace(0, d[-1], n)
    return np.stack([np.interp(s, d, P[:, k]) for k in range(P.shape[1])], 1)


roof_w = lambda y: float(np.interp(y, [-1.50, -0.70, 0.10, 0.44], [0.668, 0.660, 0.615, 0.530]))
roof_z = lambda y: 1.800 - 0.022 * ((y + 0.62) / 1.12) ** 2


def roof(u, y, d=0.0):
    """The roof: u from -1 (left) to 1, d lower."""
    a = min(1.0, abs(u))
    w = roof_w(y)
    drop = 0.075 * float(sm((a - 0.80) / 0.20)) ** 1.4 + 0.018 * a * a
    return np.array([(w - 0.6 * d * float(sm((a - 0.86) / 0.14))) * math.copysign(a ** 0.96, u), y, roof_z(y) - drop - d * (1 - 0.6 * float(sm((a - 0.86) / 0.14)))])


def under(p):
    """The point, or the one below the roof there."""
    y = float(np.clip(p[1], -1.50, 0.49))
    return np.array([p[0], p[1], min(p[2], roof(np.clip(p[0] / roof_w(y), -1, 1), y, 0.008)[2])])


# ------------------------------------------------------------------ sheet metal in front
BELT = 1.128  # the bend under the windshield
FRONT = [(0.40, 0.488, 0.455, 0.800), (0.60, 0.510, 0.445, 0.895), (0.85, 0.520, 0.440, 0.955), (1.02, 0.522, 0.438, 0.950), (1.128, 0.520, 0.435, 0.905), (1.173, 0.517, 0.430, 0.862), (1.705, 0.492, 0.365, 0.522), (1.775, 0.486, 0.355, 0.470)]
GRID_Z = np.linspace(0.40, 1.775, 276)
PLANS = [round_plan(*[float(v[0]) for v in table(np.array([z]), FRONT)], 3.6) for z in GRID_Z]
PLANS = np.array(PLANS)


def front(s, z):
    """The outside of the front: s = -1 left rear edge, 0 middle, 1 right rear edge."""
    i = float(np.clip((z - 0.40) / (1.775 - 0.40) * 275, 0, 274.999))
    j = float(np.clip((s + 1) / 2 * 160, 0, 159.999))
    a, b, u, v = int(i), int(j), i % 1, j % 1
    q = (PLANS[a, b] * (1 - v) + PLANS[a, b + 1] * v) * (1 - u) + (PLANS[a + 1, b] * (1 - v) + PLANS[a + 1, b + 1] * v) * u
    return np.array([q[0], q[1], z])


def front_in(s, z, d):
    """The same, d further inside."""
    e = 0.012
    a = front(min(1, s + e), z) - front(max(-1, s - e), z)
    b = front(s, min(1.775, z + e)) - front(s, max(0.40, z - e))
    n = unit(np.cross(a, b))
    return front(s, z) + n * d * (1 if n[1] < 0 or n[0] * s < 0 else -1), n


def at_x(x, z):
    """s where the front is x to the right."""
    q = [front(s, z)[0] for s in np.linspace(-1, 1, 161)]
    return float(np.interp(x, q, np.linspace(-1, 1, 161)))


TH = 0.034
lo = np.linspace(0.42, BELT, 22)
ss = np.linspace(-1, 1, 81)
R = []
for z in lo:
    R.append([front(s, z) for s in ss] + [front_in(s, z, 0.022)[0] for s in ss[::-1]])
loft('FrontLow', R, ['Paint'], cap0=True, cap1=True, sharp=40)

# around the windshield, with a small window on each side of it
GLASS = (1.186, 1.690, 0.452, 0.402, 0.062)  # low, high, half width there, corner
HIGHZ = 1.748


def wide(z):
    return GLASS[2] + (GLASS[3] - GLASS[2]) * (z - GLASS[0]) / (GLASS[1] - GLASS[0])


zz_ = np.linspace(BELT, HIGHZ, 41)
SA = np.array([at_x(wide(z) + 0.031, z) for z in zz_])
pillar = lambda z: float(np.interp(z, zz_, SA))  # s in the middle of the pillar


def patch(P, r, n=6, m=9):
    """A four-sided outline with round corners and m more points on each side."""
    P = np.array(P, float)
    c = closed(P, r, n)
    k = len(c) // 4
    out = []
    for i in range(4):
        a, b = c[i * k : (i + 1) * k], c[((i + 1) % 4) * k]
        out += list(a) + [a[-1] + (b - a[-1]) * j / (m + 1) for j in range(1, m + 1)]
    return np.array(out)


def pane(name, to_s, hole, thick, bead):
    """Sheet metal around an opening: outside, its edge, inside; and the rubber in it. hole: (part of the way, height)."""
    rim = patch([(to_s[0], BELT), (to_s[1], BELT), (to_s[1], HIGHZ), (to_s[0], HIGHZ)], 0.0003)
    at = lambda p, z: (p * pillar(z), z) if to_s[0] < 0 else (pillar(z) + (1 - pillar(z)) * p, z)
    steps = [0, 0.10, 0.28, 0.5, 0.75, 1.0]
    ring = lambda k: [at(*(rim[i] * (1 - k) + hole[i] * k)) for i in range(len(hole))]
    for side in (1,) if to_s[0] < 0 else (-1, 1):
        R = [[under(front(side * s, z)) for s, z in ring(k)] for k in steps]
        R += [[under(front_in(side * s, z, thick)[0]) for s, z in ring(k)] for k in steps[::-1]]
        loft(name, R + [R[0]], ['Paint'], sharp=40)
        q = [front_in(side * s, z, thick / 2) for s, z in ring(1.0)]
        mid = np.array([v[0] for v in q])
        nn = np.array([v[1] for v in q])
        tt = np.roll(mid, -1, 0) - np.roll(mid, 1, 0)
        into = np.array([unit(np.cross(a, b)) for a, b in zip(nn, tt)])
        into *= np.sign((into * (mid.mean(0) - mid)).sum(1))[:, None]
        a, b = bead
        prof = [(-0.005, -b * 0.92), (a * 0.18, -b), (a * 0.82, -b * 0.88), (a, -b * 0.5), (a, b * 0.5), (a * 0.82, b * 0.88), (a * 0.18, b), (-0.005, b * 0.92)]
        R = [mid + into * u + nn * v for u, v in prof]
        loft(name + 'Seal', R + [R[0]], ['Rubber'], sharp=50)


zg = lambda x, z: (at_x(x, z) / pillar(z), z)
r_ = GLASS[4]
outline = patch([(-GLASS[2], GLASS[0]), (GLASS[2], GLASS[0]), (GLASS[3], GLASS[1]), (-GLASS[3], GLASS[1])], r_)
pane('Front', (-1, 1), np.array([zg(x, z) for x, z in outline]), TH, (0.0165, 0.0245))
# the corners are rounded in meters, not in parts of the way
side_w = lambda z: float(np.linalg.norm(front(1, z) - front(pillar(z), z)))
tri = patch([(0.042, 1.196), (side_w(1.196) - 0.058, 1.196), (side_w(1.545) - 0.054, 1.545), (0.040, 1.545)], [0.020, 0.024, 0.016, 0.012])
pane('Side', (0, 1), np.array([(x / side_w(z), z) for x, z in tri]), TH, (0.0090, 0.0200))
belt = [front(s, BELT) for s in np.linspace(-1, 1, 81)]
sweep('BeltStrip', belt, (0, 0, 1), rrect(0.0045, 0.0060, 0.0025, 3), ['Rubber'], sharp=60)
for s in (-1, 1):
    q = [front_in(s * 0.999, z, 0.016)[0] + [0, -0.001, 0] for z in np.linspace(0.425, 1.712, 40)]
    sweep('PostEdge', q, (0, -1, 0), [(-0.0215, -0.0150), (0.0215, -0.0150), (0.0215, 0.0040), (0.0150, 0.0085), (-0.0150, 0.0085), (-0.0215, 0.0040)], ['Rubber'], sharp=45)
    for z in (1.150, 1.300, 1.420, 1.560, 1.690):
        p, n = front_in(s * (1 - 0.030 / (side_w(z) / (1 - pillar(z)))), z, TH)
        toward = unit(np.array([0, 0, 1.4]) - p)
        bolt('PostBolt', p, n if n @ toward > 0 else -n, 0.0068, 'Alu')
    for z in (0.62, 0.80, 0.96):
        p, n = front_in(s * 0.90, z, 0.022)
        toward = unit(np.array([0, 0, 1.0]) - p)
        bolt('SideBolt', p, n if n @ toward > 0 else -n, 0.0068, 'Alu')

# between the sheet metal and the roof
q = []
for s in np.linspace(-0.97, 0.97, 61):
    a = under(front_in(s, HIGHZ, TH / 2)[0]) - [0, 0, 0.004]
    q.append((a, roof(np.clip(a[0] / roof_w(a[1]), -1, 1), min(a[1], 0.49), 0.010)[2]))
loft('Header', [[a + [0, d, z - a[2] if up else 0.001] for d, up in ((-0.011, 0), (-0.012, 1), (0.012, 1), (0.011, 0))] for a, z in q], ['Rubber'], cap0=True, cap1=True, sharp=50)

# the wiper, outside
ahead = lambda x, z, d: (lambda q: q[0] + q[1] * (d if q[1][1] > 0 else -d))(front_in(at_x(x, z), z, 0.012))
W0_, W1_ = np.array([0.060, 1.170]), np.array([0.300, 1.560])
arm = [ahead(*(W0_ + (W1_ - W0_) * k), 0.045 - 0.014 * k) for k in np.linspace(0, 0.66, 14)]
tube('WiperArm', arm, np.linspace(0.0062, 0.0036, 14), 'Plastic', n=10, up=(0, 1, 0.3))
blade = [ahead(*(W0_ + (W1_ - W0_) * k), 0.021) for k in np.linspace(0.36, 1.0, 16)]
sweep('WiperBlade', blade, (0, 1, 0.5), [(-0.0030, 0.0080), (0.0030, 0.0080), (0.0042, 0.0000), (0.0012, -0.0085), (-0.0012, -0.0085), (-0.0042, 0.0000)], ['Rubber'], sharp=50)
lathe('WiperFoot', ahead(*W0_, 0.012), unit([0, 0.75, 0.66]), [(0.0150, -0.012), (0.0150, 0.020), (0.0130, 0.0320), (0.0080, 0.0360)], ['Plastic'], n=24, sharp=45)

# ------------------------------------------------------------------ dashboard
XD = 0.492
IN_ = np.array([front_in(s, 1.120, 0.024)[0] for s in np.linspace(0, 0.97, 80)])


def dash_back(x):
    return min(0.838, float(np.interp(abs(x), IN_[:, 0], IN_[:, 1])) - 0.006)


def dash_row(x):
    """The dashboard cut at x: trays on both sides, flat in the middle."""
    a = abs(x)
    k = float(sm((a - 0.150) / 0.026) * (1 - sm((a - 0.415) / 0.024)))
    f = 0.612 + 0.018 * (x / XD) ** 2
    b = max(dash_back(x), f + 0.018)
    t = min(1.0, (b - f) / 0.190)
    P = [(b, 1.156), (b - 0.030 * t, 1.154), (b - 0.046 * t, 1.150), (b - 0.058 * t, 1.147 - 0.108 * k), (f + 0.052 * t, 1.140 - 0.104 * k), (f + 0.036 * t, 1.137 - 0.006 * k), (f + 0.012 * t, 1.134 - 0.004 * k), (f - 0.004, 1.040), (f + 0.022 * t, 0.982), (f + 0.120 * t, 0.968)]
    return [(x, y, z) for y, z in fillet(P, [0, 0.03, 0.010, 0.016, 0.018, 0.010, 0.012, 0.030, 0.02, 0], 6)]


xs = np.unique(np.round(np.concatenate([np.linspace(-XD, -0.455, 5), np.linspace(-0.445, -0.405, 13), np.linspace(-0.40, -0.18, 14), np.linspace(-0.18, -0.144, 13), np.linspace(-0.14, 0, 9)]), 4))
xs = np.unique(np.concatenate([xs, -xs]))
loft('Dash', [dash_row(x) for x in xs], ['Plastic'], closed=False, sharp=34)
for s in (-1, 1):  # a ribbed rubber mat in each tray
    x0, x1 = s * 0.190, s * 0.396
    rib = []
    for y in np.linspace(0.672, min(dash_back(x0), dash_back(x1)) - 0.066, 13):
        rib += [(y - 0.0022, 1.0405), (y - 0.0012, 1.0420), (y + 0.0012, 1.0420), (y + 0.0022, 1.0405)]
    loft('TrayMat', [[(x, y, z) for y, z in rib] for x in (min(x0, x1), max(x0, x1))], ['Mat'], closed=False, sharp=30)
    bolt('DashBolt', (s * 0.166, 0.690, 1.1455), (0, -0.05, 1), 0.0070, 'Alu')
    bolt('DashBolt', (s * 0.432, 0.664, 1.1395), (0, -0.05, 1), 0.0070, 'Alu')

# the display in its housing, with a hood over it
MO = 0.0142


def hood_ring(o, d, high):
    q = rrect(W0 / 2 + o, H0 / 2 + o, max(0.002, 0.004 + o), 8)
    out = []
    for x, z in q:
        k = float(sm((z - (H0 / 2 + o - 0.010)) / 0.008)) * high
        out.append(disp(x, z, d + k))
    return out


E_ = [(-0.0002, 0.0, 0, 0), (0.0080, 0.0, 0, 0), (0.0088, 0.0008, 1, 0), (0.0102, 0.0030, 1, 0), (0.0205, 0.0034, 1, 0), (0.0232, 0.0030, 1, 0.0030), (0.0245, 0.0016, 1, 0.0260), (0.0262, 0.0012, 1, 0.0290), (0.0280, 0.0000, 1, 0.0270), (0.0288, -0.0030, 1, 0.0220), (0.0288, -0.0260, 1, 0.0060), (0.0268, -0.0300, 1, 0), (0.0100, -0.0320, 1, 0), (-0.0200, -0.0325, 1, 0)]
fr = loft('IcFrame', [hood_ring(o, d, h) for o, d, _, h in E_], ['Gloss', 'Plastic', 'Alu', 'Dark'], [m for _, _, m, _ in E_][1:], cap1=True, sharp=36)
pins = []
face = unit(disp(0, 0, 1) - disp(0, 0, 0))
for sx in (-1, 1):
    for sz in (-1, 1):
        c = disp(sx * (W0 / 2 + 0.0150), sz * (H0 / 2 + 0.0150), 0.0032)
        lathe('IcPin', c, face, [(0.0040, -0.001), (0.0040, 0.0012), (0.0034, 0.0018), (0.0021, 0.0018)], ['Alu'], n=16, cap1=False, sharp=40)
        pins.append(bpy.context.scene.collection.objects[-1])
        lathe('IcPinHole', c, face, [(0.0021, 0.0018), (0.0019, 0.0002), (0.0002, 0.0002)], ['Dark'], n=6, sharp=20)
        pins.append(bpy.context.scene.collection.objects[-1])
join('IcFrame', [fr] + pins)
screen()
loft('Pedestal', [[disp(x * k, z * k - 0.004, d) for x, z in rrect(0.0640, 0.0400, 0.012, 6)] for d, k in ((-0.026, 1.0), (-0.050, 1.0), (-0.125, 1.10))], ['Plastic'], sharp=50)

# what is on the face of the dashboard: lock, socket, two caps
face_y = lambda x, z: 0.612 + 0.018 * (x / XD) ** 2 - 0.004 + 0.012 * (1.1 - z) * 0
for x, r in ((-0.250, 0.0260), (0.250, 0.0260)):
    c = np.array([x, 0.6135, 1.062])
    lathe('Speaker', c, (0, -1, 0.10), [(r + 0.0040, -0.004), (r + 0.0040, 0.0015), (r + 0.0026, 0.0032), (r, 0.0032), (r - 0.0010, 0.0010)], ['Plastic'], n=40, cap1=False, sharp=40)
    for q in np.linspace(r - 0.0030, 0.0040, 6):
        lathe('SpeakerRing', c, (0, -1, 0.10), [(q, 0.0005), (q, 0.0018), (q - 0.0016, 0.0018), (q - 0.0016, 0.0005)], ['Plastic'], n=32, cap1=False, sharp=40)
    lathe('SpeakerBack', c, (0, -1, 0.10), [(r, 0.0004), (0.0003, 0.0004)], ['Dark'], n=32)
sk = pose('Socket', (0.140, 0.6085, 1.062), (1, 0, 0), (0, -1, 0.10))
plate('SocketPlate', 0.0235, 0.0140, 0.0050, [(0, -0.004), (0, 0.0026), (-0.0010, 0.0036), (-0.0024, 0.0040)], ['Panel'], parent=sk, sharp=45)
for x in (-0.0100, 0.0100):
    plate('SocketHole', 0.0068, 0.0030, 0.0010, [(0, 0.0041), (0, 0.0044)], ['Dark'], at=(x, 0, 0), parent=sk)
lc = np.array([-0.140, 0.6085, 1.062])
lathe('LockRing', lc, (0, -1, 0.10), [(0.0190, -0.004), (0.0190, 0.0030), (0.0180, 0.0044), (0.0150, 0.0044), (0.0142, 0.0026), (0.0004, 0.0026)], ['Steel'], n=40, sharp=35)
lk = pose('Lock', lc, (1, 0, 0), (0, -1, 0.10))
plate('LockKey', 0.0034, 0.0120, 0.0030, [(0.0005, 0.0024), (0, 0.0060), (0, 0.0200), (-0.0010, 0.0216)], ['Plastic'], parent=lk, sharp=45)

# ------------------------------------------------------------------ foot space
APRON = fillet([(0.735, 0.975), (0.700, 0.860), (0.690, 0.640), (0.610, 0.485), (0.470, 0.425), (0.440, 0.4215)], [0, 0.10, 0.10, 0.08, 0.05, 0], 8)
A_ = resample_n(APRON, 34)
R = []
for y, z in A_:
    row = []
    wall = np.array([front_in(s, max(z, 0.43), 0.026)[0] for s in np.linspace(0, 0.97, 60)])
    for u in np.linspace(-1, 1, 49):
        x = u * (float(np.interp(-y, -wall[:, 1], wall[:, 0])) + 0.010)  # as far as the sheet metal at the side
        k = float(np.exp(-((x / 0.150) ** 4)))  # the housing of the wheel in the middle
        row.append((x, y - 0.070 * k * float(sm((0.94 - z) / 0.12)), z))
    R.append(row)
loft('Apron', R, ['Panel'], closed=False, sharp=60)
col0, col1 = np.array([0, 0.440, 1.040]), np.array([0, 0.605, 0.505])
ax_ = unit(col0 - col1)
tube('Column', [col1, col1 + (col0 - col1) * 0.3, col1 + (col0 - col1) * 0.52], 0.0240, 'Cast', n=28, up=(1, 0, 0), sharp=60)
R = []
for k, w, d in ((0.40, 0.040, 0.036), (0.44, 0.050, 0.044), (0.62, 0.054, 0.048), (0.80, 0.060, 0.054), (0.97, 0.066, 0.058)):
    c = col1 + (col0 - col1) * k
    n_ = np.cross(ax_, (1, 0, 0))
    R.append([c + np.array([a, 0, 0]) + n_ * b for a, b in rrect(w, d, 0.026, 6)])
loft('ColumnCover', R, ['Panel'], cap0=True, sharp=50)
lathe('Gaiter', col1 - ax_ * 0.030, ax_, [(0.070, 0.0), (0.072, 0.008), (0.060, 0.014), (0.064, 0.022), (0.050, 0.030), (0.054, 0.038), (0.040, 0.046), (0.043, 0.054), (0.030, 0.062), (0.0255, 0.070)], ['Rubber'], n=40, cap1=False, sharp=60)
# the pedal of the brake
tube('PedalArm', curve([(0.150, 0.660, 0.640), (0.156, 0.610, 0.600), (0.160, 0.560, 0.560), (0.160, 0.535, 0.528)], 18), 0.0085, 'Cast', n=12, up=(1, 0, 0))
pd = pose('Pedal', (0.160, 0.528, 0.522), (1, 0, 0), (0, -0.80, 0.60))
plate('PedalPad', 0.0420, 0.0320, 0.0080, [(0, -0.006), (0, 0.0060), (-0.0014, 0.0076), (-0.0034, 0.0084)], ['Rubber'], parent=pd, sharp=45)
for z in np.linspace(-0.0230, 0.0230, 7):
    plate('PedalRib', 0.0350, 0.0016, 0.0010, [(0, 0.0080), (0, 0.0100), (-0.0006, 0.0106)], ['Rubber'], at=(0, 0, z), parent=pd, sharp=45)

# ------------------------------------------------------------------ handlebar
handlebar()


def cover(x):
    """The molded cover of the handlebar across the bar at x: from below in front of the driver, over it, and back."""
    a = abs(x)
    k = float(sm((a - 0.056) / 0.062))
    yb, zb = (float(np.interp(a, [0, 0.12, 0.36], [0.417, 0.396, 0.355])), float(np.interp(a, [0, 0.12, 0.36], [1.056, 1.056, 1.050])))
    m = np.array([(-0.058, -0.052), (-0.066, 0.000), (-0.050, 0.030), (0.020, 0.044), (0.058, 0.030), (0.066, -0.010), (0.056, -0.058), (0.000, -0.066)])
    t = float(np.interp(a, [0.11, 0.20], [1.0, 0.86]))
    o = np.array([(-0.0220, -0.0190), (-0.0270, 0.0000), (-0.0200, 0.0180), (0.0020, 0.0240), (0.0220, 0.0170), (0.0270, 0.0000), (0.0200, -0.0190), (0.0000, -0.0240)]) * t
    return (m * (1 - k) + o * k) + [yb, zb]


cx = np.unique(np.round(np.concatenate([[-0.125], np.linspace(-0.118, -0.056, 15), np.linspace(-0.056, 0, 7)]), 5))
cx = np.unique(np.concatenate([cx, -cx, [0.140, 0.151]]))
loft('Cover', [[(x, y, z) for y, z in closed(cover(x), [0.014, 0.016, 0.016, 0.020, 0.018, 0.018, 0.016, 0.020], 5)] for x in cx], ['Panel'], cap0=True, cap1=True, sharp=50)
top_ = pose('CoverTop', (0, 0.417 - 0.0150, 1.056 + 0.0370), (1, 0, 0), (0, -0.20, 1))
plate('CoverPad', 0.0330, 0.0120, 0.0060, [(0, -0.004), (0, 0.0006), (-0.0008, 0.0016), (-0.0024, 0.0020)], ['Plastic'], parent=top_, sharp=45)
for x in (-0.0410, 0.0410):
    bolt('CoverBolt', (x, 0.417 - 0.0615, 1.056 - 0.0220), (0, -1, 0.12), 0.0062, 'Alu')

D = 0.0235
for s, side in SIDES:
    weight(s, 'Rubber', 0.0176)
    grip(s, a0=0.0225, a1=0.1440, r=0.0172, kind='tread', n=44)
    p = cube(s, 0.1475, 0.2065, 0.080, deep=D, turn=50, r=0.0110, mat='Panel')
    o = s * 0.0012
    if s < 0:
        key(p, o, 0.0255, 0.0195, 0.0088, D)
        mark(p, 'lowBeam', o, 0.0255, 0.0128, D)
        key(p, o - 0.0103, 0.0030, 0.0090, 0.0090, D)
        mark(p, 'turnLeft', o - 0.0103, 0.0030, 0.0104, D)
        key(p, o + 0.0103, 0.0030, 0.0090, 0.0090, D)
        mark(p, 'turnRight', o + 0.0103, 0.0030, 0.0104, D)
        key(p, o, -0.0210, 0.0195, 0.0105, D)
        mark(p, 'horn', o, -0.0210, 0.0132, D)
        g = cube(s, 0.2100, 0.2320, 0.074, deep=D - 0.0030, turn=50, r=0.0080, mat='Panel')
        for i, n in enumerate(('gearD', 'gearN', 'gearR')):
            z = 0.0205 - 0.0205 * i
            key(g, 0, z, 0.0072, 0.0088, D - 0.0030, lift=0.0026)
            mark(g, n, 0, z, 0.0098, D - 0.0030, 0.0026)
    else:
        key(p, o, 0.0210, 0.0195, 0.0130, D, mat='RedKey')
        mark(p, 'warning', o, 0.0210, 0.0158, D)
        key(p, o, -0.0140, 0.0195, 0.0130, D)
        mark(p, 'wiper', o, -0.0140, 0.0150, D)
    q = curve([on(s, 0.2000, 0.0200, -0.0200), (s * 0.110, 0.462, 0.990), (s * 0.055, 0.500, 0.940), (s * 0.030, 0.535, 0.860)], 26)
    tube('Cable', q, 0.0045, 'Rubber', n=8, up=(0.1, 1, 0.1))

# ------------------------------------------------------------------ floor, seat of the driver
hw_ = lambda y: float(np.interp(y, [-1.5, -0.2, 0.45], [0.640, 0.612, 0.500]))
R = [[(hw_(y) * v, y, FLOOR) for v in np.linspace(-1, 1, 9)] for y in np.linspace(0.470, -0.700, 24)]
loft('Floor', R, ['Panel'], closed=False, sharp=60)
for x0, x1, y0, y1 in ((-0.480, -0.225, -0.170, 0.430), (0.225, 0.480, -0.170, 0.430), (-0.560, 0.560, -0.600, -0.230)):
    prof = []
    for x in np.arange(x0, x1 + 1e-6, 0.0150):
        prof += [(x, 0.0040), (x + 0.0040, 0.0060), (x + 0.0085, 0.0060), (x + 0.0125, 0.0040)]  # flat enough to stay one piece in the light picture
    loft('FloorMat', [[(x, y, FLOOR + z) for x, z in prof] for y in (y0, y1)], ['Mat'], closed=False, sharp=30)
for s in (-1, 1):
    q = [(s * (hw_(y) + 0.004), y, FLOOR - 0.020) for y in np.linspace(0.440, -0.740, 26)]
    sweep('Sill', q, (0, 0, 1), closed([(-0.030, -0.058), (0.030, -0.058), (0.030, 0.018), (0.012, 0.030), (-0.012, 0.030), (-0.030, 0.018)], 0.008, 4), ['Paint'], sharp=45)
    sweep('SillEdge', [np.array(a) + [0, 0, 0.0305] for a in q[1:-1]], (0, 0, 1), rrect(0.0110, 0.0030, 0.0014, 3), ['Cast'], sharp=45)
box = []
for z, g in ((FLOOR, 0.0), (FLOOR + 0.012, 0.004), (0.700, 0.0), (0.752, -0.002), (0.760, -0.010)):
    box.append([(x, y + 0.035, z) for x, y in rrect(0.190 + g, 0.178 + g, 0.035, 6)])
loft('SeatBox', box, ['Plastic'], cap1=True, sharp=45)
for s in (-1, 1):
    pb = pose('BoxPanel', (s * 0.1945, 0.040, 0.610), (0, s, 0), (s, 0, 0))
    plate('BoxRib', 0.110, 0.075, 0.016, [(0, -0.002), (0, 0.0026), (-0.0030, 0.0046), (-0.0120, 0.0046), (-0.0150, 0.0016)], ['Plastic'], parent=pb, sharp=40)


def cushion(name, a, b, c, at, tilt, r, mat='Leather', crown=0.012, n=9, m=7, seams=True):
    """An upholstered cushion: half sizes a (across), b (deep), c (thick), lying; tilt in degrees around x."""
    lay = []
    for i, t in enumerate(np.linspace(-1.45, 1.45, 17)):
        o = -r * (1 - math.cos(t))
        lay.append((o, (c - r) * np.sign(t) * min(1, abs(t) / 0.35) + r * math.sin(t)))
    ct, st = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    put = lambda x, y, z: np.array([at[0] + x, at[1] + y * ct - z * st, at[2] + y * st + z * ct])
    R = [[put(x, y, z) for x, y in rrect(a + o, b + o, 0.045, n, m)] for o, z in lay]
    for k in (0.80, 0.55, 0.28, 0.02):
        o, z = lay[-1]
        R.append([put(x * k, y * k, z + crown * (1 - k * k)) for x, y in rrect(a + o, b + o, 0.045, n, m)])
    loft(name, R, [mat], cap0=True, cap1=True, sharp=60)
    if seams:
        line = np.array([put(x, y, c - r * 0.42) for x, y in rrect(a - r * 0.02 + 0.0012, b - r * 0.02 + 0.0012, 0.045, n, m)])
        line = np.vstack([line, line[:2]])
        tube(name + 'Piping', line, 0.0032, mat, n=6, up=(0.02, 0.03, 1), cap=False)
    return put


cushion('Seat', 0.212, 0.198, 0.036, (0, 0.040, SEAT - 0.042), 2.0, 0.022)
cushion('Back', 0.205, 0.178, 0.030, (0, POST - 0.004, 1.135), 98.0, 0.020)

# ------------------------------------------------------------------ posts, rails, roof
XP = 0.600
us = np.unique(np.round(np.concatenate([np.linspace(-1, -0.78, 11), np.linspace(-0.78, 0, 9)]), 4))
us = np.unique(np.concatenate([us, -us]))
ys_ = np.linspace(0.500, -1.510, 40)
rt = lambda y: [roof(u, y) for u in us] + [roof(us[-1], y) - [0, 0, 0.045]] + [roof(us[-1], y) - [0.010, 0, 0.045]] + [roof(u, y, 0.016) for u in us[::-1]] + [roof(us[0], y) - [-0.010, 0, 0.045]] + [roof(us[0], y) - [0, 0, 0.045]]
nu = len(us)
loft('Roof', [rt(y) for y in ys_], ['Canopy', 'Liner'], [0 if j < nu + 1 or j >= 2 * nu + 2 else 1 for j in range(2 * nu + 4)], cap0=True, cap1=True, sharp=42)
for y in (POST - 0.005, -0.700, -1.120):  # hoops under it
    tube('Hoop', [roof(u, y, 0.030) for u in np.linspace(-0.93, 0.93, 31)], 0.0110, 'Bar', n=12, up=(0, 1, 0))
for s in (-1, 1):
    tube('RoofRail', [roof(s * 0.92, y, 0.036) for y in np.linspace(0.340, -1.430, 24)], 0.0125, 'Bar', n=12, up=(0, 0, 1))
    a, b = roof(s * 0.93, POST - 0.005, 0.030), np.array([s * XP, POST, FLOOR])
    tube('Post', [b, b + (a - b) * 0.5, a], 0.0165, 'Bar', n=20, up=(0, 1, 0))
    lathe('PostFoot', b, (0, 0, 1), [(0.036, 0), (0.036, 0.004), (0.034, 0.006), (0.0195, 0.007), (0.0180, 0.020)], ['Bar'], n=28, cap1=False, sharp=40)
    x = s * 0.150
    tube('BackPost', [(x, POST - 0.055, 0.720), (x, POST - 0.050, 1.000), (x, POST - 0.046, 1.318)], 0.0110, 'Bar', n=14, up=(0, 1, 0))
on_post = lambda s, z: (lambda a, b: b + (a - b) * ((z - b[2]) / (a[2] - b[2])))(roof(s * 0.93, POST - 0.005, 0.030), np.array([s * XP, POST, FLOOR]))
for z in (0.985, 1.318):
    a, b = on_post(-1, z), on_post(1, z)
    tube('Rail', fillet([a, a + [0.070, -0.052, 0], b + [-0.070, -0.052, 0], b], [0, 0.06, 0.06, 0], 6), 0.0110, 'Bar', n=14, up=(0, 0, 1))
for x in (0.020,):  # a strap for the hand
    for y in (-0.690,):
        q = curve([roof(x / roof_w(y), y, 0.030) + [0, 0.012, -0.006], (x, y + 0.030, 1.640), (x, y + 0.010, 1.560), (x, y - 0.022, 1.640), roof(x / roof_w(y), y, 0.030) + [0, -0.012, -0.006]], 26)
        sweep('Strap', q, (1, 0, 0), rrect(0.0022, 0.0130, 0.0010, 2), ['Rubber'], sharp=60)

# ------------------------------------------------------------------ the back: body, bench, canopy with windows
BACK, HIGH = -1.500, 1.075
DOOR = -0.700


def rear(s, z, d=0.0):
    """The body behind: s = -1 left at the door, 0 middle of the back, 1 right."""
    w = float(np.interp(z, [0.42, 0.62, 1.10, 1.74], [0.628, 0.652, 0.655, 0.640])) - d
    q = round_plan(w, DOOR, BACK + d + 0.05 * float(sm((z - 1.1) / 0.6)), 7.0, 97)
    j = float(np.clip((s + 1) / 2 * 96, 0, 95.999))
    a = int(j)
    p = q[a] * (1 - j % 1) + q[a + 1] * (j % 1)
    return np.array([p[0], p[1], z])


sr = np.linspace(-1, 1, 65)
R = [[rear(s, z) for s in sr] + [rear(s, z, 0.024) for s in sr[::-1]] for z in np.linspace(0.36, HIGH, 12)]
loft('BodyBack', R, ['Paint'], cap0=True, cap1=True, sharp=42)
cut = lathe('ArchCut', (-1.0, *N['wheel']['rear'][:2]), (1, 0, 0), [(0.292, 0), (0.292, 2.0)], ['Dark'], n=72, cap0=True)
m_ = bpy.data.objects['BodyBack'].modifiers.new('Arch', 'BOOLEAN')
m_.operation, m_.solver, m_.object = 'DIFFERENCE', 'EXACT', cut
bpy.context.view_layer.objects.active = bpy.data.objects['BodyBack']
bpy.ops.object.modifier_apply(modifier='Arch')
bpy.data.objects['BodyBack'].data.set_sharp_from_angle(angle=math.radians(35))
bpy.data.objects.remove(cut)
for s in (-1, 1):
    c = np.array([0, *N['wheel']['rear'][:2]])
    arc_ = [c + [0, math.cos(t) * 0.296, math.sin(t) * 0.296] for t in np.linspace(0.40, math.pi - 0.40, 30)]
    side_ = np.array([rear(q, 0.45) for q in np.linspace(0, 1, 200)])[::-1]
    arc_ = [p + [s * (float(np.interp(-p[1], -side_[:, 1], side_[:, 0])) - 0.004), 0, 0] for p in arc_]
    sweep('ArchEdge', arc_, (s, 0, 0), rrect(0.0110, 0.0140, 0.0050, 3), ['Rubber'], sharp=50)
    loft('ArchIn', [[c + [s * x, math.cos(t) * 0.300, math.sin(t) * 0.300] for t in np.linspace(0.42, math.pi - 0.42, 24)] for x in (0.596, 0.420)], ['Dark'], closed=False)
bump = [rear(s, 0.470) + [0, -0.018, 0] for s in np.linspace(-0.40, 0.40, 33)]
sweep('Bumper', bump, (0, 0, 1), rrect(0.0150, 0.0320, 0.0100, 4), ['Panel'], sharp=50)
sweep('BodyRim', [rear(s, HIGH, 0.012) for s in sr], (0, 0, 1), rrect(0.0185, 0.0080, 0.0060, 4), ['Rubber'], sharp=50)
ZW, HWN = 1.420, (0.300, 0.095)  # the window in the back
sw = HWN[0] / (0.655 + 0.80)
uz = np.unique(np.round(np.concatenate([np.linspace(HIGH + 0.004, ZW - HWN[1], 5), np.linspace(ZW - HWN[1], ZW + HWN[1], 4), np.linspace(ZW + HWN[1], 1.785, 7)]), 4))
us_ = np.unique(np.round(np.concatenate([np.linspace(-1, -0.60, 7), np.linspace(-0.60, -0.36, 13), np.linspace(-0.36, -sw, 4), np.linspace(-sw, 0, 5)]), 5))
us_ = np.unique(np.concatenate([us_, -us_]))
nc = len(us_)
free = lambda i, j: abs((uz[i] + uz[i + 1]) / 2 - ZW) < HWN[1] and j != nc - 1 and abs((us_[j if j < nc - 1 else 2 * nc - 2 - j] + us_[(j if j < nc - 1 else 2 * nc - 2 - j) + 1]) / 2) < sw if j < 2 * nc - 1 else False
loft('CanopyBack', [[under(rear(s, z, 0.004)) for s in us_] + [under(rear(s, z, 0.014)) for s in us_[::-1]] for z in uz], ['Canopy', 'Liner'], [0 if j < nc else 1 for j in range(2 * nc)], cap0=True, cap1=True, skip=free, sharp=42)
rim_ = rrect(sw - 0.002, HWN[1] - 0.003, 0.0100, 5, 9)
rim_ = [rear(s, ZW + z, 0.009) for s, z in rim_]
sweep('WindowEdge', rim_ + [rim_[0]], (0, 1, 0), rrect(0.0110, 0.0085, 0.0030, 3), ['Rubber'], cap=False, sharp=50)
for s in (-1, 1):
    tube('BackPostTop', [rear(s, HIGH, 0.012), rear(s, 1.40, 0.012), roof(s * 0.93, DOOR, 0.030)], 0.0130, 'Bar', n=14, up=(0, 1, 0))
# the bench
R = []
for z, o in ((FLOOR, 0.0), (0.560, 0.004), (0.700, 0.008), (0.714, -0.004)):
    R.append([(x, y - 0.985, z) for x, y in rrect(0.596 + o, 0.340 + o, 0.030, 5)])
loft('BenchBox', R, ['Panel'], cap1=True, sharp=50)
for x in (-0.302, 0.302):
    cushion('BenchSeat', 0.298, 0.275, 0.050, (x, -0.905, 0.765), 5.0, 0.028)
    cushion('BenchBack', 0.292, 0.262, 0.045, (x * 0.98, -1.278, 1.085), 103.0, 0.028)
# the closed side for the passengers: a half door on the right
panel = lambda o: closed([(-0.246 - o, -0.315 - o), (0.232 + o, -0.315 - o), (0.232 + o, 0.300 + o), (-0.120, 0.318 + o), (-0.246 - o, 0.200)], [0.012, 0.012, 0.05, 0.09, 0.09], 6)
dr = pose('Door', (0.628, -0.462, 0.745), (0, 1, 0), (-1, 0, 0))
plate('DoorPlate', 0, 0, 0, [(-0.004, -0.0140), (0, -0.0120), (0, 0.0100), (-0.003, 0.0120)], ['Paint'], parent=dr, shape=panel, sharp=40)
inner = lambda o: closed([(-0.180 - o, -0.250 - o), (0.180 + o, -0.250 - o), (0.180 + o, 0.225 + o), (-0.110, 0.240 + o), (-0.180 - o, 0.150)], [0.02, 0.02, 0.04, 0.07, 0.07], 6)
plate('DoorPanel', 0, 0, 0, [(0, 0.0100), (0, 0.0150), (-0.003, 0.0180), (-0.016, 0.0180), (-0.020, 0.0150)], ['Plastic'], parent=dr, shape=inner, sharp=40)

# ------------------------------------------------------------------ mirrors
MG = 0.0500, 0.0750
for s, side in SIDES:
    M = np.array([s * N['mirror']['at'][0], *N['mirror']['at'][1:]])
    n = unit(unit(EYE - M) + unit(np.array([s * 0.10, -1.0, -0.02])))
    p = pose('Mirror' + side, M, unit(np.cross((0, 0, 1), -n)) * 1.0, n)
    prof = [(-0.0030, 0.0012), (0.0006, 0.0040), (0.0030, 0.0036), (0.0044, 0.0010), (0.0046, -0.0050), (0.0030, -0.0150), (-0.0060, -0.0260), (-0.0220, -0.0310), (-0.0360, -0.0320)]
    plate('MirrorShell', *MG, 0.0220, prof, ['Plastic'], parent=p, sharp=50)
    plate('MirrorGlass', *MG, 0.0220, [(-0.0022, 0.0013), (-0.0150, 0.0021), (-0.0300, 0.0026), (-0.0440, 0.0028)], ['Mirror'], parent=p, sharp=80)
    a = front(s * (1 - 0.027 / (side_w(1.470) / (1 - pillar(1.470)))), 1.470)
    q = curve([a, a + [s * 0.045, 0.012, 0.016], a + [s * 0.110, 0.030, 0.026], M - n * 0.034 + [-s * 0.010, 0, 0.050], M - n * 0.030], 30)
    tube('MirrorArm', q, 0.0062, 'Bar', n=12, up=(0, 1, 0.1), sharp=60)
    lathe('MirrorFoot', a, unit([s, 0.3, 0]), [(0.0220, -0.006), (0.0220, 0.0060), (0.0190, 0.0110), (0.0090, 0.0140)], ['Plastic'], n=28, sharp=45)

# ------------------------------------------------------------------ only seen from outside: wheels, lamps, mudguard
wheel((0, *N['wheel']['axle']), N['wheel']['radius'], 0.060, spokes=6, disc=(), rim='Cast', detail=57)
fender((0, *N['wheel']['axle']), N['wheel']['radius'], 0.060, 8, 172, 0.040, 0.030, 'Paint', deep=0.070)
for s in (-1, 1):
    wheel((s * N['wheel']['track'], *N['wheel']['rear'][:2]), N['wheel']['radius'], 0.060, spokes=6, disc=(), rim='Cast', detail=57)
    c, n = front_in(s * 0.36, 0.930, 0.0)
    n = n if n[1] > 0 else -n
    lathe('Lamp', c - n * 0.030, unit(n + [0, 0.8, 0]), [(0.100, 0.0), (0.105, 0.036), (0.103, 0.050), (0.096, 0.058), (0.086, 0.058), (0.081, 0.044)], ['Alu'], n=48, cap1=False, sharp=45)
    lathe('LampGlass', c - n * 0.030, unit(n + [0, 0.8, 0]), [(0.082, 0.046), (0.074, 0.054), (0.056, 0.063), (0.030, 0.069), (0.0004, 0.071)], ['Gloss'], n=48, sharp=60)
    tube('ForkArm', [(s * 0.085, 0.940, 0.250), (s * 0.085, 0.860, 0.420), (s * 0.040, 0.800, 0.520)], 0.0160, 'Cast', n=16, up=(1, 0, 0))
    lathe('TailLamp', rear(s * 0.36, 0.86) + [0, -0.002, 0], (0, -1, 0), [(0.038, -0.01), (0.038, 0.012), (0.034, 0.018), (0.0004, 0.020)], ['RedKey'], n=32, sharp=45)
R = []
for y, w, z0 in ((0.60, 0.30, 0.36), (0.30, 0.46, 0.32), (-0.70, 0.50, 0.31), (-1.40, 0.45, 0.34)):
    R.append([(a, y, (0.405 + z0) / 2 + b) for a, b in rrect(w, (0.405 - z0) / 2, 0.02, 3)])
loft('Below', R, ['Dark'], cap0=True, cap1=True, sharp=50)
