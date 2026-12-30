# Everything around the dashboard that all cars share: doors, pillars, windows, mirrors, seats, floor.
# Every function takes a dictionary that changes the shape for one car. Part of build.py.
FLOOR = N['floor']  # height of the heel point
HIPY, HIPZ = N['hip'][0] - 0.068, N['hip'][1] - 0.253  # where the seats are, compared with the first car

# ------------------------------------------------------------------ doors
DOOR = dict(sill=0.784, band=(0.7020, 0.6440), arm=0.6060, rise=0.0, reach=(0.066, 0.078, 0.060), end=0.52, mats=('Pad', 'Band', 'Lower'), handle='cup', seam='Thread', strip=0.0042, switches=True)


def doors(**change):
    P = {**DOOR, **change}
    sill, (b1, b0), (r1, r2, r3) = P['sill'], P['band'], P['reach']
    arm = lambda y: P['arm'] + P['rise'] * float(sm((y + 0.25) / 0.65))

    def door_profile(y):
        """(distance from the outer plane, height) from the window down."""
        a = float(sm((P['end'] - y) / 0.20))  # the arm rest grows out of the door
        f = float(sm((y - 0.50) / 0.10))  # beside the dashboard the door is flat
        e = 0.012 * f
        z = arm(y)
        return fillet([
            (-0.030, sill - 0.012), (-0.012, sill), (0.020, sill - 0.001), (0.052 - e, sill - 0.028), (0.056 - e, sill - 0.061),
            (0.0400, b1), (0.0330, b0 - 0.02 * f), (0.0400 + 0.010 * a, z + 0.006),
            (0.0480 + r1 * a, z), (0.0500 + r2 * a, z - 0.026), (0.0480 + r3 * a, z - 0.061),
            (0.0440 + 0.010 * a, z - 0.106), (0.0560, 0.4200), (0.0620, 0.2600), (0.0480, FLOOR - 0.0100)],
            [0, 0.010, 0.022, 0.022, 0.012, 0.007, 0.020, 0.010, 0.010, 0.020, 0.030, 0.05, 0.06, 0.05, 0], 6)

    ND = len(door_profile(0))
    DY = stations(-0.90, 1.02, 0.030, np.arange(0.30, 0.61, 0.01).tolist())

    def door_pt(s, y, i, off=0.0):
        p = door_profile(y)
        k = min(max(int(i), 0), ND - 2)
        q = p[k] + (p[k + 1] - p[k]) * (i - k)
        d = p[min(k + 1, ND - 1)] - p[k]
        d = d / max(np.linalg.norm(d), 1e-9)
        return np.array([s * (HW - q[0] - (-d[1]) * off), y, q[1] + d[0] * off])

    def seg(i):  # index of the corner i of the door's profile
        return 1 + 7 * (i - 1) + 3 if i > 0 else 0

    for s, side in ((-1, 'L'), (1, 'R')):
        idx = lambda y, i: 0 if i < seg(4) + 1 else (1 if i < seg(7) - 1 else 2)
        grid('Door' + side, lambda y, i: door_pt(s, y, i), DY, list(range(ND)), list(P['mats']), index=idx, sharp=65)
        if P['mats'][1] in VENEERS:
            grid('VeneerDoor' + side, lambda y, i: door_pt(s, y, i, 0.0004), DY, list(range(seg(4) + 1, seg(7))), [VENEERS[P['mats'][1]]], sharp=65)
        line = np.linspace(-0.88, 0.60, 160)
        stitches('DoorSeam' + side, [door_pt(s, y, seg(3) + 5.2, 0.0004) for y in line], (-s, 0, 0.2))
        if P['strip']:
            w = P['strip']
            sweep('DoorStrip' + side, [door_pt(s, y, seg(7) - 0.6, 0.0006) for y in np.linspace(-0.88, 0.575, 60)], (-s, 0, 0.1), [(w, 0), (w * 0.76, 0.0020), (0, 0.0028), (-w * 0.76, 0.0020), (-w, 0), (0, -0.003)], ['Alu'], sharp=60)
        ribbon('AmbientDoor' + side, [door_pt(s, y, seg(7) + 1.15, 0.0009) for y in np.linspace(-0.88, 0.565, 60)], (-s, 0, 0.35), 0.0021, 'Ambient', 0.0004)
        stitches('ArmSeam' + side, [door_pt(s, y, seg(9) - 0.5, 0.0004) for y in np.linspace(-0.88, 0.36, 130)], (-s, 0, 0.3))
        cy, cz = 0.405, (b1 + b0) / 2
        {'cup': cup_handle, 'bar': bar_handle, 'strap': strap_handle}[P['handle']](s, side, cy, cz)
        if side == 'L' and P['switches']:
            arm_z = lambda off, y: arm(0.205 + y) + 0.0065 - 0.0060 * (off - 0.05) / 0.064
            window_switches(s, arm_z)
        loudspeaker(s, side)


def cup_handle(s, side, cy, cz):
    """A shallow cup with a lever."""
    cup = []
    for o, d in ((0.0020, -0.0010), (0.0020, 0.0014), (0.0006, 0.0020), (-0.0008, 0.0006), (-0.0050, -0.0130), (-0.0110, -0.0170)):
        q = rrect(0.058 + o, 0.0185 + o, max(0.0165 + o, 0.002), 7)
        cup.append([(s * (HW - 0.0358 - d), cy + a, cz + b + 0.05 * a * 0) for a, b in q])
    loft('HandleCup' + side, cup, ['Plastic', 'Dark'], [0, 0, 0, 1, 1], cap1=True, sharp=45)
    lev = curve([(0.050, -0.001), (0.030, 0.0), (0.0, 0.0008), (-0.030, 0.0), (-0.050, -0.0025)], 16)
    R = []
    for j, (a, b) in enumerate(lev):
        t = j / (len(lev) - 1)
        h = np.interp(t, [0, 0.12, 0.8, 1], [0.0105, 0.0078, 0.0068, 0.0050])
        w = np.interp(t, [0, 0.12, 0.8, 1], [0.0045, 0.0050, 0.0048, 0.0035])
        dd = np.interp(t, [0, 0.15, 0.6, 1], [-0.004, 0.0035, 0.0065, 0.0060])
        R.append([(s * (HW - 0.0358 - dd - u), cy + a, cz + b + v) for u, v in super_ellipse(w, h, 3, 20)])
    loft('Handle' + side, R, ['Alu'], cap0=True, cap1=True, sharp=50)


def lever_plate(side, at, a, b):
    """The part of a door lever that one pulls: a slim plate before a dark cup."""
    R = [[at(y, z, d + 0.0016 * (1 - (y / a) ** 2)) for y, z in rrect(a + o, b + o, 0.0040 + o, 5)] for o, d in ((0, 0.0005), (0, 0.0040), (-0.0010, 0.0054), (-0.0030, 0.0060))]
    loft('HandleLever' + side, R, ['Alu'], cap0=True, cap1=True, sharp=45)


def bar_handle(s, side, cy, cz):
    """A pull that lies along the band, with a small lever in front of it."""
    at = lambda y, z, d: (s * (HW - 0.0360 - d), cy + y, cz + z)
    path = curve([(-0.098, -0.004, -0.004), (-0.092, -0.003, 0.018), (-0.066, -0.002, 0.034), (0.010, 0.000, 0.034), (0.036, 0.001, 0.018), (0.042, 0.002, -0.004)], 34)
    sweep('Handle' + side, [at(y, z, d) for y, z, d in path], (-s, 0.2, 0.2), super_ellipse(0.0105, 0.0070, 2.8, 20), ['Alu'], sharp=60)
    R = []
    for o, d in ((0.0020, -0.0010), (0.0020, 0.0014), (0.0006, 0.0020), (-0.0008, 0.0006), (-0.0040, -0.0110), (-0.0090, -0.0140)):
        q = rrect(0.040 + o, 0.0150 + o, max(0.0130 + o, 0.002), 7)
        R.append([at(a + 0.106, b, d) for a, b in q])
    loft('HandleCup' + side, R, ['Plastic', 'Dark'], [0, 0, 0, 1, 1], cap1=True, sharp=45)
    lever_plate(side, lambda y, z, d: at(y + 0.108, z, d), 0.0300, 0.0090)


def strap_handle(s, side, cy, cz):
    """A slim lever and a pull that follows the slope of the arm rest."""
    at = lambda y, z, d: (s * (HW - 0.0360 - d), cy + y, cz + z)
    path = curve([(-0.110, -0.036, -0.006), (-0.100, -0.033, 0.018), (-0.050, -0.022, 0.032), (0.010, -0.007, 0.032), (0.050, 0.004, 0.018), (0.058, 0.007, -0.006)], 34)
    sweep('Handle' + side, [at(y, z, d) for y, z, d in path], (-s, 0.05, 0.2), super_ellipse(0.0095, 0.0062, 2.8, 20), ['Alu'], sharp=60)
    R = []
    for o, d in ((0.0016, -0.0010), (0.0016, 0.0012), (0.0004, 0.0018), (-0.0010, 0.0004), (-0.0040, -0.0100), (-0.0080, -0.0120)):
        q = rrect(0.036 + o, 0.0105 + o, max(0.0095 + o, 0.002), 7)
        R.append([at(a + 0.098, b + 0.022 + 0.18 * a, d) for a, b in q])
    loft('HandleCup' + side, R, ['Plastic', 'Dark'], [0, 0, 0, 1, 1], cap1=True, sharp=45)
    lever_plate(side, lambda y, z, d: at(y + 0.100, z + 0.022 + 0.18 * y, d), 0.0270, 0.0064)


def window_switches(s, arm_z):
    """On the arm rest of the driver."""
    R = []
    for o, d in ((0.0018, -0.001), (0.0018, 0.0012), (0.0006, 0.0020), (-0.0008, 0.0016)):
        q = rrect(0.021 + o, 0.082 + o, 0.007 + o, 5)
        R.append([(s * (HW - 0.0800 - a), 0.205 + b, arm_z(0.0800 + a, b) + d) for a, b in q])
    loft('Switches', R, ['Gloss'], cap1=True, sharp=45)
    for a in (-0.0100, 0.0100):
        for b in (0.018, 0.050):
            q = rrect(0.0078, 0.0125, 0.002, 4)
            loft('Switch', [[(s * (HW - 0.0800 - a - x * k), 0.205 + b + y * k, arm_z(0.0800 + a + x * k, b + y * k) + z + 0.0022 * (y / 0.0125) ** 2) for x, y in q] for k, z in ((1.0, 0.001), (1.0, 0.0042), (0.93, 0.0050))], ['Plastic'], cap1=True, sharp=45)
            decal('window', (s * (HW - 0.0800 - a), 0.205 + b, arm_z(0.0800 + a, b) + 0.0072), 0.0085, up=(0, 1, 0), lift=0.0006)


def loudspeaker(s, side):
    R = []
    for r, d in ((0.074, -0.002), (0.074, 0.0022), (0.0725, 0.0034), (0.0700, 0.0030), (0.0690, 0.0012), (0.030, 0.0030), (0.0005, 0.0036)):
        R.append([(s * (HW - 0.0635 - d), 0.42 + r * math.cos(t), 0.315 + r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 41)[:-1]])
    loft('Speaker' + side, R, ['Plastic', 'Dark'], [0, 0, 0, 0, 1, 1], cap1=True, sharp=50)


# ------------------------------------------------------------------ pillars, roof, windshield
FRAME = dict(
    pillar=[(0.735, 1.040, 0.742), (0.700, 0.935, 0.796), (0.640, 0.740, 0.896), (0.575, 0.520, 1.003), (0.520, 0.330, 1.090), (0.505, 0.200, 1.130)],
    thick=[0.066, 0.052, 0.043, 0.041],
    window=[(0.752, 0.990, 0.776), (0.722, 0.800, 0.880), (0.655, 0.560, 0.998), (0.592, 0.330, 1.092), (0.565, 0.100, 1.128), (0.560, -0.300, 1.130), (0.575, -0.800, 1.110)],
    sail=[(0.752, 0.985, 0.780), (0.752, 0.700, 0.780), (0.742, 0.700, 0.800), (0.716, 0.800, 0.885)],
    behind=[(0.72, -0.56, 0.30), (0.70, -0.57, 0.75), (0.60, -0.60, 1.10)],
    roof=0.56, inside=(0.0, 0.440, 1.006), mats=('Cloth', 'Cloth'))


def frame(**change):
    """What holds the windows, and the roof."""
    P = {**FRAME, **change}
    A, B = P['mats']
    for s, side in ((-1, 'L'), (1, 'R')):
        side_of = lambda pts: [(s * x, y, z) for x, y, z in pts]
        path = curve(side_of(P['pillar']), 40)
        t = np.linspace(0, 1, len(path))
        w = np.interp(t, [0, 0.12, 0.4, 1], P['thick'])
        T, U, S = frames(path, (-s * 0.75, -0.62, 0.0))
        q = super_ellipse(1, 0.55, 2.7, 32)
        loft('Pillar' + side, [path[i] + S[i] * q[:, :1] * w[i] + U[i] * q[:, 1:] * w[i] for i in range(len(path))], [A], sharp=70)
        sweep('Frame' + side, curve(side_of(P['window']), 60), (-s, 0, 0.3), [(x, y) for x, y in super_ellipse(0.021, 0.011, 2.6, 18)], ['Plastic'], sharp=70)
        sa = np.array(side_of(P['sail']))
        mesh('Sail' + side, [*sa, *(sa + [-s * 0.016, 0, 0])], [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], ['Plastic'], sharp=30)
        # the pillar behind the front door
        sweep('PillarB' + side, curve(side_of(P['behind']), 12), (-s, 0, 0.1), [(x, y) for x, y in super_ellipse(0.07, 0.025, 3, 20)], [A], sharp=70)
    hy, hz, half = N['header'][0], N['header'][1], P['roof']

    def roof(x, y):
        z = hz + 0.004 + (N['roof'] - hz - 0.004) * float(sm((hy - y) / 0.42)) - 0.055 * abs(x / half) ** 4
        return (x, y, z)

    ys = [hy + 0.002 - d for d in (0, 0.005, 0.035, 0.085, 0.155, 0.255, 0.355, 0.505, 0.805, 1.305, 2.005)]
    grid('Roof', roof, np.linspace(-half - 0.04, half + 0.04, 21), ys, [B], sharp=70)
    sweep('Header', [(x, hy + 0.002 - 0.06 * (x / half) ** 2, hz - 0.004 - 0.012 * (x / half) ** 2) for x in np.linspace(-half + 0.02, half - 0.02, 30)], (0, 0, 1), super_ellipse(0.020, 0.012, 2.6, 18), [B], sharp=70)
    # the mirror inside
    x, y, z = P['inside']
    m = empty('MirrorIn', (x, y, z), (4, 0, 17))
    R = [[(x * 0.55, 0.030, z * 0.55) for x, z in rrect(0.118, 0.033, 0.020, 8)]] + [[(x, d, z) for x, z in rrect(0.118 + o, 0.033 + o, 0.020 + o, 8)] for o, d in ((-0.010, 0.022), (-0.002, 0.012), (0.0, 0.0), (-0.0012, -0.0045), (-0.0040, -0.0060), (-0.0062, -0.0050))]
    loft('MirrorInShell', R, ['Plastic'], cap0=True, parent=m, sharp=55)
    loft('MirrorInGlass', [[(x, -0.0048, z) for x, z in rrect(0.1125, 0.0275, 0.016, 8)], [(x * 0.01, -0.0048, z * 0.01) for x, z in rrect(0.1125, 0.0275, 0.016, 8)]], ['Mirror'], cap1=True, parent=m, smooth=False)
    x, y, z = P['inside']
    sweep('MirrorInArm', curve([(x, y + 0.028, z + 0.006), (x, y + 0.060, z + 0.016), (x, y + 0.075, z + 0.006)], 10), (1, 0, 0), super_ellipse(0.011, 0.009, 2.2, 16), ['Plastic'], sharp=60)


def outside(bulge=lambda x: 0.006 * math.exp(-(((abs(x) - 0.45) / 0.06) ** 2)), drop=0.060, long=2.15):
    """The edge of the windshield, wipers, hood and door mirrors."""
    cy, cz = N['windshield']['cowl']
    sl = math.tan(math.radians(N['windshield']['angle']))
    bow = lambda x: -0.10 * (abs(x) / HW) ** 2.4
    gx = np.linspace(-HW + 0.025, HW - 0.025, 40)
    loft('Frit', [[(x, cy + 0.012 + bow(x), cz - 0.014), (x, cy - 0.030 + bow(x), cz - 0.014 + 0.042 * sl + 0.003)] for x in gx], ['Gap'], closed=False)
    loft('Cowl', [[(x * 1.05, cy + 0.03 + bow(x), cz - 0.030), (x * 1.05, cy + 0.12 + bow(x), cz - 0.020), (x * 1.05, cy + 0.20 + bow(x), cz - 0.022)] for x in gx], ['Dark'], closed=False)
    half = HW + 0.04
    grid('Hood', lambda x, y: (x, y + bow(x) * 0.8, cz - 0.004 - drop * ((y - cy - 0.194) / 0.9) ** 2 - 0.05 * (x / half) ** 4 + bulge(x)), np.linspace(-half, half, 41), np.linspace(cy + 0.199, long, 14), ['Body'], sharp=70)
    for x0, x1 in ((-0.10, -0.66), (0.62, 0.06)):
        q = [(x0 + (x1 - x0) * t, cy + 0.045 + bow(x0 + (x1 - x0) * t) + 0.012 * math.sin(math.pi * t), cz - 0.021 + 0.006 * math.sin(math.pi * t)) for t in np.linspace(0, 1, 24)]
        sweep('Wiper', q, (0, 0, 1), [(0.0045, 0), (0.002, 0.006), (-0.002, 0.006), (-0.0045, 0)], ['Dark'], sharp=60)
    MX, MY, MZ = N['mirror']['at']
    MA, MB = N['mirror']['half']
    for s, side in ((-1, 'L'), (1, 'R')):
        m = empty('Mirror' + side, (s * MX, MY, MZ), (0, 0, -s * N['mirror']['turn']))
        prof = [(0.020, 0.030), (0.052, 0.62), (0.046, 0.86), (0.028, 0.985), (0.004, 1.0), (-0.010, 0.985)]
        R = []
        for d, k in prof:
            R.append([(x, d if d != 0.020 else 0.075, z) for x, z in super_ellipse(MA * k, MB * k, 3.0, 48)])
        R[0] = [(x * 0.02, 0.078, z * 0.02) for x, z in super_ellipse(MA, MB, 3, 48)]
        loft('MirrorShell' + side, R, ['Body'], cap0=True, parent=m, sharp=60)
        q = super_ellipse(MA, MB, 3.0, 48)
        loft('MirrorRim' + side, [[(x * k, d, z * k) for x, z in q] for k, d in ((0.985, -0.010), (0.965, -0.012), (0.945, -0.006))], ['Plastic'], parent=m, sharp=45)
        loft('MirrorGlass' + side, [[(x * k, -0.0062, z * k) for x, z in q] for k in (0.95, 0.01)], ['Mirror'], cap1=True, parent=m, smooth=False)
        f = MB / 0.074
        loft('MirrorFoot' + side, [[(-s * (MA - 0.022), 0.01 + a, -0.045 * f + b) for a, b in super_ellipse(0.022, 0.012, 2.4, 20)], [(-s * (MA + 0.046), 0.03 + a, -0.060 * f + b) for a, b in super_ellipse(0.036, 0.014, 2.4, 20)]], ['Plastic'], parent=m, sharp=60, cap0=True, cap1=True)


# ------------------------------------------------------------------ seats
SEAT = dict(half=0.268, edge=0.61, bolster=0.038, channels=4.5, deep=0.0035, back=(0.255, 0.030), wing=0.060, lean=23, head='own', mats=('SeatCloth', 'Leather'), seam='Thread')


def seat(xc, side, **change):
    P = {**SEAT, **change}
    A, B, E = *P['mats'], P['edge']

    def cushion(u, v):
        y = -0.12 + 0.515 * min(v, 0.88) / 0.88
        z = 0.222 + 0.050 * float(sm(v / 0.9))
        roll = max(0.0, (v - 0.88) / 0.12)
        y += 0.030 * math.sin(roll * math.pi / 2)
        z -= 0.105 * roll**1.6
        f = 1 - 0.75 * float(sm((v - 0.62) / 0.30))
        k = f * float(sm((abs(u) - E + 0.01) / 0.20)) - 1.25 * float(sm((abs(u) - 0.84) / 0.16))
        y -= 0.055 * abs(u) ** 5 * float(sm((v - 0.55) / 0.4))
        ch = P['deep'] * (1 - abs(math.sin(math.pi * (v * P['channels'])))) ** 3 * (abs(u) < E - 0.03)
        return (xc + P['half'] * math.copysign(1, u) * (abs(u) ** 0.98), HIPY + y, HIPZ + z + P['bolster'] * k - ch)

    us = np.array(sorted(set(np.round(np.concatenate([np.linspace(-1, 1, 41), [-E + 0.01, E - 0.01, -E - 0.01, E + 0.01]]), 4))))
    vs = np.linspace(0, 1, 46 if P['channels'] < 6 else 78)
    grid('Cushion' + side, cushion, us, vs, [A, B], index=lambda u, v: 1 if abs(u) > E or v > 0.93 else 0, sharp=75)
    for s in (-1, 1):
        stitches('CushionSeam' + side, [np.array(cushion(s * (E + 0.02), v)) + [0, 0, 0.0004] for v in np.linspace(0.02, 0.92, 80)], (0, 0, 1))
    lean = math.radians(P['lean'])
    w0, w1 = P['back']
    one = P['head'] == 'one'  # back and head rest in one piece
    tall = 0.80 if one else 0.62

    def back(u, v):
        h = tall * v
        w = w0 - w1 * v
        if one:
            w -= (w0 - w1 - 0.125) * float(sm((v - 0.62) / 0.16)) + 0.02 * float(sm((v - 0.9) / 0.1))
        k = float(sm((abs(u) - E + 0.05) / 0.22)) * (1 - 0.55 * v) - 1.1 * float(sm((abs(u) - 0.84) / 0.16))
        if one:
            k *= 1 - 0.7 * float(sm((v - 0.62) / 0.16))
        f = P['wing'] * k + 0.018 * math.sin(math.pi * min(1, v * 1.15)) - 0.09 * float(sm((v - 0.90) / 0.10))
        if one:
            f += 0.018 * float(sm((v - 0.72) / 0.12))
        f -= P['deep'] * (1 - abs(math.sin(math.pi * (v * P['channels'])))) ** 3 * (abs(u) < E - 0.06 and v < 0.62) * (P['channels'] > 6)
        return (xc + w * u, HIPY - 0.115 - h * math.sin(lean) + f * math.cos(lean), HIPZ + 0.235 + h * math.cos(lean) + f * math.sin(lean))

    grid('Back' + side, back, us, vs, [A, B], index=lambda u, v: 1 if abs(u) > E - 0.04 or v > (0.62 if one else 0.86) else 0, sharp=75)
    if one:
        for s in (-1, 1):
            stitches('BackSeam' + side, [np.array(back(s * (E - 0.03), v)) + [0, 0.0004, 0.0002] for v in np.linspace(0.04, 0.62, 90)], (0, 1, 0.3))
        return
    R = []
    for a, b, d in ((0.02, 0.01, 0.050), (0.110, 0.066, 0.042), (0.128, 0.080, 0.018), (0.130, 0.082, -0.004), (0.120, 0.074, -0.030), (0.04, 0.02, -0.044)):
        R.append([(xc + x, HIPY - 0.40 + d * math.cos(lean) - z * math.sin(lean), HIPZ + 0.925 + z * math.cos(lean) + d * 0.3) for x, z in super_ellipse(a, b, 2.8, 36)])
    loft('Head' + side, R, [B], cap0=True, cap1=True, sharp=70)


# ------------------------------------------------------------------ floor and what is below the dashboard
def below(start=(0.752, 0.356), **change):
    """start: where the carpet begins at the lower edge of the dashboard."""
    seat(XC, 'L', **change)
    seat(-XC, 'R', **change)
    W, F, C1 = HW - 0.02, FLOOR, N['windshield']['cowl'][0]
    # rear bench, simple
    grid('Bench', lambda x, v: (x, HIPY - 1.10 - 0.46 * v * 0.35, HIPZ + 0.24 + 0.60 * v), np.linspace(-0.62, 0.62, 5), np.linspace(0, 1, 5), [{**SEAT, **change}['mats'][0]])
    y0, z0 = start
    grid('Knee', lambda x, v: (x, y0 + 0.060 * v + 0.16 * v * v, z0 - (z0 - 0.020 - F) * v), np.linspace(-W, W, 13), np.linspace(0, 1, 7), ['Carpet'], sharp=70)
    yf = max(C1 - 0.036, y0 + 0.29)
    mesh('Floor', [(-HW, -1.7, F + 0.005), (HW, -1.7, F + 0.005), (HW, yf, F + 0.005), (-HW, yf, F + 0.005)], [(0, 1, 2, 3)], ['Carpet'], smooth=False)
    for x, w, z in ((XC + 0.115, 0.022, 0.075), (XC - 0.02, 0.040, 0.105)):
        q = rrect(w, 0.034, 0.008, 4)
        loft('Pedal', [[(x + a, 0.775 + b * 0.5 + d, F + z + b) for a, b in q] for d in (0.012, 0.0)], ['Plastic'], cap1=True, sharp=40)
    mesh('Behind', [(-HW, 0.70, 0.40), (HW, 0.70, 0.40), (HW, C1 + 0.014, 0.715), (-HW, C1 + 0.014, 0.715)], [(0, 1, 2, 3)], ['Carpet'], smooth=False)
    mesh('BackWall', [(-0.80, -1.7, F), (0.80, -1.7, F), (0.80, -1.7, 0.80), (-0.80, -1.7, 0.80)], [(0, 1, 2, 3)], ['Carpet'], smooth=False)
    mesh('Firewall', [(-0.80, C1 + 0.034, F), (0.80, C1 + 0.034, F), (0.80, C1 + 0.034, 0.755), (-0.80, C1 + 0.034, 0.755)], [(0, 1, 2, 3)], ['Carpet'], smooth=False)
