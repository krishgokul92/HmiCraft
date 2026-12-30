# The steering wheel in its own plane: x right, z up, -y to the driver. Part of build.py.
WN = N['wheel']
RT = WN['rim'] / 2
RC = WN['diameter'] / 2 - RT
HUBY = 0.017  # the middle lies a little behind the rim
WHEEL = dict(
    flat=0,  # share of the radius where the rim is cut off straight below; 0: a round one
    cuts=(38, 142, -52, 232), mark=False, grip=None,
    hub=None,  # how square it is, and how much narrower below; None: round
    size=(0.0750, 0.0718), low=0.0,
    zt=(0.047, 0.0365, 0.0285, 0.0255, 0.0270, 0.0330), zb=(-0.052, -0.0440, -0.0385, -0.0350, -0.0350, -0.0400),
    key=[(0.0835, 0.0205), (0.1400, 0.0150), (0.1455, -0.0185), (0.0845, -0.0245)], round=(0.004, 0.0075, 0.009, 0.004),
    outer=[(0.0800, 0.0245), (0.1430, 0.0188), (0.1525, -0.0270), (0.0790, -0.0345)], outer_round=(0.006, 0.010, 0.013, 0.007),
    gaps=([(0.0830, -0.0030), (0.1445, -0.0024)], [(0.1115, 0.0190), (0.1118, -0.0215)]),
    icons=((('previous', 0.1275, 0.0072, 0.0105), ('next', 0.0975, 0.0080, 0.0105), ('minus', 0.1275, -0.0120, 0.0095), ('plus', 0.0975, -0.0125, 0.0095)),
           (('phone', 0.0975, 0.0080, 0.0112), ('hangup', 0.1275, 0.0072, 0.0125), ('voice', 0.0975, -0.0125, 0.0112), ('cruise', 0.1275, -0.0120, 0.0112))),
    ox=(0.0660, 0.0570, 0.0500, 0.0485), ix=(0.0300, 0.0290, 0.0245, 0.0195), oz=(-0.0440, -0.0850, -0.1310, -0.1600), iz=(-0.0660, -0.0960, -0.1390, -0.1665),
    arms='two', arm_width=0.0065, fill=[(-0.030, -0.062), (0.030, -0.062), (0.024, -0.150), (-0.024, -0.150)], paddles=False, roller=None)


def steering_wheel(**change):
    P = {**WHEEL, **change}
    wheel = empty('Wheel', (XC, WN['y'], WN['z']), (-WN['tilt'], 0, 0))

    def middle(t):
        """The line in the middle of the rim, and its direction outward."""
        c, s = math.cos(t), math.sin(t)
        if not P['flat']:
            return RC * c, RC * s, c, s
        at = lambda a: (RC * math.cos(a), RC * soft(math.sin(a)))
        soft = lambda v: (lambda k, f: 0.5 * (v - f + math.sqrt((v + f) ** 2 + k * k)))(0.10, P['flat'])
        (x0, z0), (x1, z1), (x, z) = at(t - 1e-3), at(t + 1e-3), at(t)
        l = math.hypot(x1 - x0, z1 - z0)
        return x, z, (z1 - z0) / l, (x0 - x1) / l

    def rim_point(t, u, grow=0.0):
        deg = math.degrees(math.atan2(math.sin(t), abs(math.cos(t))))
        thumb = math.exp(-(((deg - 24) / 13) ** 2)) + 0.5 * math.exp(-(((deg + 6) / 9) ** 2))
        a = RT + 0.0008 * thumb + grow
        b = RT * 0.97 + 0.0013 * thumb + grow
        c, s = math.cos(u), math.sin(u)
        d = a * math.copysign(abs(c) ** 0.93, c)
        x, z, nx, nz = middle(t)
        return (x + d * nx, -b * math.copysign(abs(s) ** 0.93, s), z + d * nz)

    nt, nu = 132, 24
    R = [[rim_point(2 * math.pi * i / nt, 2 * math.pi * j / nu) for j in range(nu)] for i in range(nt + 1)]
    grip = lambda i: 0 if P['grip'] is None else int(P['grip'][0] < math.degrees(math.atan2(math.sin(2 * math.pi * (i + 0.5) / nt), abs(math.cos(2 * math.pi * (i + 0.5) / nt)))) < P['grip'][1])
    loft('Rim', R, ['Leather', 'Perf'] if P['grip'] else ['Leather'], [grip(i) for i in range(nt)], sharp=70, parent=wheel)
    inner = [rim_point(t, math.radians(152), 0.0002) for t in np.linspace(math.radians(-52), math.radians(232), 300)]
    P_ = np.array(inner)
    cen = np.array([(middle(t)[0], 0.0, middle(t)[1]) for t in np.linspace(math.radians(-52), math.radians(232), 300)])
    ups = P_ - cen
    V_, F_ = [], []
    for k in (0,):
        d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P_, axis=0), axis=1))])
        s = 0.002
        while s + 0.004 < d[-1]:
            i = int(np.searchsorted(d, s + 0.002)) - 1
            seg = P_[max(0, i - 1) : i + 3]
            t = seg[-1] - seg[0]
            t /= np.linalg.norm(t)
            u = ups[i] / np.linalg.norm(ups[i])
            w = np.cross(t, u)
            c = P_[i]
            t2 = t + 0.35 * w
            t2 /= np.linalg.norm(t2)
            w2 = np.cross(t2, u)
            n = len(V_)
            h, b = 0.0021, 0.00042
            V_ += [c - t2 * h, c - t2 * h * 0.5 + w2 * b, c - t2 * h * 0.5 + u * 0.0006, c - t2 * h * 0.5 - w2 * b, c + t2 * h * 0.5 + w2 * b, c + t2 * h * 0.5 + u * 0.0006, c + t2 * h * 0.5 - w2 * b, c + t2 * h]
            F_ += [(n, n + 1, n + 2), (n, n + 2, n + 3), (n + 1, n + 4, n + 5, n + 2), (n + 2, n + 5, n + 6, n + 3), (n + 4, n + 7, n + 5), (n + 5, n + 7, n + 6)]
            s += 0.0066
    mesh('RimSeam', V_, F_, ['Thread'], sharp=80, parent=wheel, fix=False)
    gr = [rim_point(t, math.radians(152), 0.00005) for t in np.linspace(math.radians(-52), math.radians(232), 200)]
    loft('RimGroove', [[np.array(p) + o * np.array([0, -1, 0]) for o in (-0.0005, 0.0005)] for p in gr], ['Gap'], closed=False, parent=wheel)
    for deg in P['cuts']:
        t = math.radians(deg)
        loft('RimCut', [[rim_point(t + e, 2 * math.pi * j / nu, 0.00022) for j in range(nu)] for e in (-0.0032, 0.0032)], ['Gap'], parent=wheel)

    if P['mark']:  # twelve o'clock
        loft('RimMark', [[rim_point(math.pi / 2 + e, 2 * math.pi * j / nu, 0.0003) for j in range(nu)] for e in (-0.026, 0.026)], ['Mark12'], parent=wheel)
        for e in (-0.0275, 0.0275):
            loft('RimCut', [[rim_point(math.pi / 2 + e + d, 2 * math.pi * j / nu, 0.00022) for j in range(nu)] for d in (-0.0016, 0.0016)], ['Gap'], parent=wheel)

    if P['hub'] is not None:  # a shield: nearly a rectangle, narrower below
        e, narrow = P['hub']
        OUT = super_ellipse(1, 1, e, 96)
        OUT[:, 0] *= 1 - narrow * (1 - OUT[:, 1]) / 2

    def hub_ring(a, b, d, e=2.25, zc=-0.004):
        q = super_ellipse(a, b, e, 72) if P['hub'] is None else OUT * [a, b]
        return np.stack([q[:, 0], np.full(len(q), HUBY - d), q[:, 1] + zc + P['low']], 1)


    SA, SB = P['size'][0] / 0.0750, P['size'][1] / 0.0718
    H = [(0.056, 0.054, -0.060), (0.0715, 0.0685, -0.034), (0.0750, 0.0718, -0.012), (0.0750, 0.0718, 0.0015), (0.0740, 0.0708, 0.0062), (0.0716, 0.0684, 0.0096), (0.0672, 0.0642, 0.0116), (0.0614, 0.0590, 0.0126)]
    loft('HubShell', [hub_ring(a * SA, b * SB, d) for a, b, d in H], ['Leather'], parent=wheel, sharp=60)
    RING = [(0.0616, 0.0118), (0.0612, 0.0133), (0.0605, 0.0137), (0.0598, 0.0133), (0.0594, 0.0112)]
    D_ = [(0.0592, 0.0112), (0.0586, 0.0124), (0.0570, 0.0136), (0.053, 0.0156), (0.046, 0.0184), (0.034, 0.0204), (0.020, 0.0217), (0.008, 0.0222), (0.0004, 0.0223)]
    if P['hub'] is None:
        loft('HubRing', [hub_ring(a, a * 0.962, d) for a, d in RING], ['Alu'], parent=wheel, sharp=50)
    else:  # a joint around the air bag instead of a ring
        loft('HubRing', [hub_ring(a * SA, b * SB, d) for a, b, d in ((0.0614, 0.0590, 0.0126), (0.0606, 0.0582, 0.0090), (0.0598, 0.0574, 0.0090))], ['Gap'], parent=wheel, sharp=50)
    loft('HubPad', [hub_ring(a * SA, a * 0.962 * SB, d) for a, d in D_], ['Leather'], cap1=True, parent=wheel, sharp=60)
    if P['hub'] is not None:
        q = hub_ring(0.0535 * SA, 0.0515 * SB, 0.0154)
        stitches('HubSeam', np.vstack([q, q[:1]]), (0, -1, 0), parent=wheel, high=0.0007)


    def across(xs, zt, zb, d, th, name, mat, n=5, rr=0.008):
        """A spoke: sections along x between an upper and a lower edge."""
        R = []
        for x, a, b, dd, t in zip(xs, zt, zb, d, th):
            q = rrect((a - b) / 2, t / 2, min(rr, t / 2.02), n)
            R.append(np.stack([np.full(len(q), x), -(dd + q[:, 1]), (a + b) / 2 + q[:, 0]], 1))
        return loft(name, R, [mat], parent=wheel, sharp=55)


    KEY = P['key']
    for sgn, side in ((-1, 'L'), (1, 'R')):
        u = np.linspace(0, 1, 13)
        xx = sgn * (0.050 + 0.112 * u)
        zt = np.interp(u, [0, 0.2, 0.45, 0.7, 0.88, 1], P['zt'])
        zb = np.interp(u, [0, 0.2, 0.45, 0.7, 0.88, 1], P['zb'])
        dd = -HUBY * (1 - sm(u)) + 0.0005
        across(xx, zt, zb, dd, 0.017 + 0.004 * u, 'Spoke' + side, 'Leather')
        k0_, k1_ = (float(np.interp(v, np.abs(xx), dd + (0.017 + 0.004 * u) / 2)) for v in (0.0835, 0.1455))
        front = lambda x: k0_ + (k1_ - k0_) * (abs(x) - 0.0835) / 0.062 + 0.0010  # the keys lie in one plane

        def key_ring(poly, r, d, grow=0.0):
            q = closed([(sgn * a, b) for a, b in poly], r)
            c = q.mean(0)
            if grow:
                v = q - c
                q = q + v / np.linalg.norm(v, axis=1, keepdims=True) * grow
            return np.array([(x, -(front(x) + d), z) for x, z in q])

        OUTER = P['outer']
        ra, rk = list(P['outer_round']), list(P['round'])
        loft('SpokeAlu' + side, [key_ring(OUTER, ra, -0.006), key_ring(OUTER, ra, 0.0022), key_ring(OUTER, ra, 0.0034, -0.0010), key_ring(KEY, rk, 0.0036, 0.0014), key_ring(KEY, rk, 0.0028, 0.0004), key_ring(KEY, rk, -0.002, 0.0002)], ['Alu'], parent=wheel, sharp=40)
        q0 = key_ring(KEY, rk, 0.0022, 0.0)
        ce = q0.mean(0)
        loft('Keys' + side, [key_ring(KEY, rk, -0.001, 0.0), key_ring(KEY, rk, 0.0022, -0.0001), key_ring(KEY, rk, 0.0029, -0.0008)], ['Gloss'], cap1=True, parent=wheel, sharp=25)
        for pts in P['gaps']:
            a_, b_ = np.array(pts[0]), np.array(pts[1])
            line_ = [a_ + (b_ - a_) * t for t in np.linspace(0, 1, 9)]
            ribbon('KeyGap', [(sgn * p[0], -(front(p[0]) + 0.0029), p[1]) for p in line_], (0, -1, 0), 0.0009, 'Gap', 0.0002, parent=wheel)
        for icon, x, z, k in P['icons'][sgn > 0]:
            decal(icon, (sgn * x, -(front(x) + 0.0029), z), k, parent=wheel, lift=0.0005)
        if P['roller']:
            x, z = P['roller']
            loft('KeyRoller', [[(sgn * (x + a), -(front(x) + 0.0022 + 0.0030 * math.cos(t) * (0.9 if abs(a) > 0.006 else 1)), z + 0.0085 * math.sin(t)) for a in (-0.0066, -0.0060, 0.0060, 0.0066)] for t in np.linspace(-1.4, 1.4, 15)], ['Alu'], closed=False, parent=wheel, sharp=20)
        # lower arms
        t = np.linspace(0, 1, 13)
        ox = np.interp(t, [0, 0.35, 0.75, 1], P['ox'])
        ix = np.interp(t, [0, 0.35, 0.75, 1], P['ix'])
        oz = np.interp(t, [0, 0.35, 0.75, 1], P['oz'])
        iz = np.interp(t, [0, 0.35, 0.75, 1], P['iz'])
        dl = -HUBY * (1 - sm(t * 1.1)) + 0.0010
        R = []
        for i in range(13):
            a_, b_ = np.array([sgn * ox[i], oz[i]]), np.array([sgn * ix[i], iz[i]])
            c_, w_ = (a_ + b_) / 2, (b_ - a_) / 2
            L_ = np.linalg.norm(w_)
            q = rrect(L_, P['arm_width'], 0.0034, 4)
            R.append([(c_[0] + w_[0] / L_ * x, -(dl[i] + y), c_[1] + w_[1] / L_ * x) for x, y in q])
        loft('Arm' + side, R, ['Alu'], parent=wheel, sharp=45, cap0=True, cap1=True)
    if P['paddles']:  # behind the spokes, plus and minus
        for sgn in (-1, 1):
            q = closed([(sgn * a, b) for a, b in ((0.0700, 0.0180), (0.1130, 0.0180), (0.1200, 0.0560), (0.1120, 0.0840), (0.0940, 0.0800), (0.0800, 0.0480))], [0.004, 0.006, 0.02, 0.008, 0.008, 0.02], 6)
            at = lambda d, k: np.stack([q[:, 0].mean() + (q[:, 0] - q[:, 0].mean()) * k, np.full(len(q), 0.0300 - d + 0.10 * (q[:, 1] - 0.02)), q[:, 1].mean() + (q[:, 1] - q[:, 1].mean()) * k], 1)
            loft('Paddle', [at(-0.0016, 1), at(0.0010, 1), at(0.0018, 0.975)], ['Alu'], cap0=True, cap1=True, parent=wheel, sharp=40)
            decal('plus' if sgn > 0 else 'minus', (sgn * 0.1040, 0.0300 - 0.0018 + 0.10 * 0.0480, 0.0680), 0.0100, parent=wheel, lift=0.0005)
    q = closed(P['fill'], 0.006)
    loft('ArmFill', [np.stack([q[:, 0], np.full(len(q), 0.030), q[:, 1]], 1), np.stack([q[:, 0], np.full(len(q), 0.012), q[:, 1]], 1)], ['Dark'], cap1=True, parent=wheel)
    return wheel


def column(drop=0.0):
    """Column and stalks, in the car. drop: how much deeper its far end lies."""
    ax = np.array([math.cos(math.radians(WN['tilt'])), -math.sin(math.radians(WN['tilt']))])
    R = []
    for s, a, b in ((0.034, 0.056, 0.052), (0.050, 0.060, 0.055), (0.090, 0.062, 0.055), (0.150, 0.066, 0.055), (0.230, 0.078, 0.057), (0.300, 0.085, 0.054)):
        c = np.array([WN['y'], WN['z'] - drop * s / 0.3]) + ax * s
        q = super_ellipse(a, b, 3.4, 48)
        R.append([(XC + x, c[0] + z * -ax[1] * 0.4, c[1] + z) for x, z in q])
    loft('Column', R, ['Plastic'], cap0=True, sharp=55)
    ribbon('ColumnGap', [(XC + sgn_ * 0.0632, WN['y'] + ax[0] * s, WN['z'] + ax[1] * s + 0.004) for sgn_ in (1,) for s in np.linspace(0.05, 0.2, 8)], (1, 0, 0), 0.0012, 'Gap', 0.0006)
    for sgn, side in ((-1, 'L'), (1, 'R')):
        t = np.linspace(0, 1, 15)
        px = sgn * (0.040 + 0.118 * t)
        py = WN['y'] + 0.081 - 0.012 * sm(t)
        pz = WN['z'] - 0.0105 + 0.026 * sm(t * 1.1)
        hh = np.interp(t, [0, 0.30, 0.42, 0.90, 0.97, 1], [0.0068, 0.0075, 0.0128, 0.0118, 0.0098, 0.0060])
        dd = np.interp(t, [0, 0.30, 0.42, 0.90, 0.97, 1], [0.0062, 0.0066, 0.0092, 0.0084, 0.0070, 0.0040])
        R = []
        for i in range(15):
            q = super_ellipse(dd[i], hh[i], 3.0, 24)
            R.append([(XC + px[i], py[i] + a, pz[i] + b) for a, b in q])
        loft('Stalk' + side, R, ['Plastic'], cap1=True, sharp=50)
        for icon, tt, k in ((('lowBeam', 0.55, 0.0115), ('turnLeft', 0.835, 0.0085), ('turnRight', 0.755, 0.0085)) if sgn < 0 else (('wiper', 0.55, 0.0115), ('rear', 0.80, 0.0105))):
            decal(icon, (XC + sgn * (0.040 + 0.118 * tt), WN['y'] + 0.081 - 0.012 * float(sm(tt)) - 0.0093, WN['z'] - 0.0105 + 0.026 * float(sm(tt * 1.1))), k, right=(1, 0, 0.0), up=(0, 0.12, 1), lift=0.0006, about=XC)
        i = 10
        loft('StalkRing' + side, [[(XC + px[i] + e, py[i] + a * 1.02, pz[i] + b * 1.02) for a, b in super_ellipse(dd[i], hh[i], 3.0, 24)] for e in (-0.0006, 0.0006)], ['Gap'])
