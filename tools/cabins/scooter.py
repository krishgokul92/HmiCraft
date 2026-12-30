# The scooter: a city scooter whose display is flush in the cover of the handlebar. Part of build.py.
SIDES = ((-1, 'L'), (1, 'R'))
GY, GZ = END[1], END[2]
PLATE = (0.1010, 0.0650)  # half of the black glass around the display: it stays, the display in it grows

# ------------------------------------------------------------------ the cover of the handlebar
HALF = 0.1600  # a little inside the blocks with the keys


def section(x):
    """The cover across the bar at x: eight corners from the nose below the display, over it, and back below the lamp."""
    a = abs(x)
    k = float(sm((a - 0.0985) / 0.056))  # 0 in the middle, 1 beside it
    arch = 0.0075 * (1 - min(1.0, a / 0.110) ** 2)
    L, U = disp(0, -PLATE[1] - 0.0120, -0.0002), disp(0, PLATE[1] + 0.0110 + 0.6 * arch, -0.0002)
    mid = np.array([(0.2770 - 0.4 * arch, 1.0075), (L[1] - 0.0150 - 0.4 * arch, L[2] - 0.0125), (L[1], L[2]), (U[1], U[2]), (0.4640, 1.1160 + arch), (0.5100, 1.0500), (0.4980, 0.9980), (0.3850, 0.9700)])
    yb = float(np.interp(a, [0, 0.12, 0.34], [0.3560, 0.3340, 0.2952]))
    out = np.array([(yb - 0.0330, GZ - 0.0225), (yb - 0.0340, GZ + 0.0080), (yb - 0.0230, GZ + 0.0270), (yb + 0.0140, GZ + 0.0330), (yb + 0.0340, GZ + 0.0220), (yb + 0.0400, GZ + 0.0010), (yb + 0.0350, GZ - 0.0210), (yb + 0.0000, GZ - 0.0320)])
    q = mid * (1 - k) + out * k
    return q


ROUND_M = [0.012, 0.010, 0.016, 0.020, 0.034, 0.026, 0.020, 0.030]
ROUND_O = [0.012, 0.014, 0.014, 0.014, 0.014, 0.014, 0.012, 0.014]
NC = 5
xs = np.unique(np.round(np.concatenate([np.linspace(-HALF, -0.0985, 24), np.linspace(-0.0985, 0.0985, 21), np.linspace(0.0985, HALF, 24)]), 5))
R = []
for x in xs:
    k = float(sm((abs(x) - 0.0985) / 0.056))
    q = closed(section(x), [a * (1 - k) + b * k for a, b in zip(ROUND_M, ROUND_O)], NC)
    R.append([(x, y, z) for y, z in q])
nq = len(R[0]) // 8
# painted above, dark below: from the corner under the display to the one below the lamp
band_ = [0 if nq + nq // 2 <= j < 6 * nq + nq // 2 else 1 for j in range(8 * nq)]
loft('Cover', R, ['Paint', 'Panel'], band_, cap0=True, cap1=True, sharp=42)
for a, up in ((nq + nq // 2, (0, -1, 0)), (6 * nq + nq // 2, (0, 1, 0))):
    ribbon('CoverSeam', [np.array(r[a]) for r in R], up, 0.0016, 'Gap', 0.0004)

# the black glass and the display in it
PL = [(0.0, -0.0030, 1), (0.0, 0.0006, 1), (-0.0006, 0.0012, 0)]
rings = [[disp(x, z, d) for x, z in rrect(PLATE[0] + o, PLATE[1] + o, 0.0085, 8)] for o, d, _ in PL]
rings += [disp_ring(0.0022, 0.0012, 0.0030), disp_ring(0.0, 0.0010, 0.0030), disp_ring(-0.0002, 0.0, 0.0030)]
loft('IcFrame', rings, ['Gloss', 'Panel'], [1, 1, 0, 0, 0], sharp=3)
FIXED = 3 * len(rings[0])  # the outer rings do not move
KEEP_I = lambda i: 0.0 if i < FIXED else 1.0
screen()

# ------------------------------------------------------------------ grips, keys, levers, mirrors
D = 0.0250
for s, side in SIDES:
    weight(s, 'Rubber', 0.0172)
    grip(s, a0=0.0225, a1=0.1270, r=0.0168, kind='diamond', n=48, step=0.0034)
    p = cube(s, 0.1300, 0.1870, 0.074, deep=D, turn=48, r=0.0120, mat='Panel')
    o = s * 0.0022
    if s < 0:
        key(p, o - 0.0100, 0.0225, 0.0086, 0.0082, D)
        mark(p, 'turnLeft', o - 0.0100, 0.0225, 0.0098, D)
        key(p, o + 0.0100, 0.0225, 0.0086, 0.0082, D)
        mark(p, 'turnRight', o + 0.0100, 0.0225, 0.0098, D)
        key(p, o, 0.0010, 0.0187, 0.0088, D)
        mark(p, 'horn', o, 0.0010, 0.0125, D)
        key(p, o, -0.0205, 0.0187, 0.0082, D)
        mark(p, 'lowBeam', o, -0.0205, 0.0122, D)
    else:
        key(p, o, 0.0160, 0.0187, 0.0125, D)
        mark(p, 'warning', o, 0.0160, 0.0150, D)
        key(p, o, -0.0135, 0.0187, 0.0125, D)
        mark(p, 'power', o, -0.0135, 0.0140, D)
    lathe('LeverPivot', on(s, 0.1480, 0.0370, -0.0130), way(s, (0, 0, 1)), [(0.0100, 0), (0.0104, 0.001), (0.0104, 0.0230), (0.0096, 0.0240)], ['Panel'], n=28, cap0=True, sharp=45)
    lever(s, [(0.1500, 0.0370, -0.0010), (0.1340, 0.0500, -0.0010), (0.1050, 0.0560, -0.0030), (0.0700, 0.0530, -0.0050), (0.0350, 0.0490, -0.0060), (0.0100, 0.0520, -0.0060)], 'Bar')
    foot = on(s, 0.1900, 0.0100, 0.0280)
    lathe('MirrorFoot', foot, (0, 0.04, 1), [(0.0190, -0.008), (0.0182, 0.0020), (0.0140, 0.0180), (0.0112, 0.0310), (0.0100, 0.0350), (0.0060, 0.0360)], ['Rubber'], n=32, sharp=50)
    mirror(s, foot + np.array([0, 0.001, 0.034]), [(0.06, -0.003, 0.022), (0.22, -0.006, 0.030), (0.50, 0.000, 0.014), (0.78, 0.002, 0.000)], 'Bar', 0.0052)

# ------------------------------------------------------------------ column and leg shield
neck = []
for z, y, w, d in ((0.985, 0.400, 0.085, 0.052), (0.950, 0.405, 0.070, 0.044), (0.915, 0.415, 0.074, 0.048), (0.880, 0.430, 0.100, 0.055)):
    neck.append([(a, y + b, z) for a, b in rrect(w, d, 0.030, 6)])
loft('Neck', neck[::-1], ['Panel'], cap1=True, sharp=50)


def shield(x, t, off=0.0):
    """The side of the leg shield that faces the rider: t from its top to the foot board."""
    z = 0.935 - 0.600 * t
    s_ = min(1.0, abs(x) / 0.215)
    y = 0.372 + 0.030 * sm(t * 1.6) - 0.075 * float(sm((t - 0.70) / 0.30)) + 0.040 * (1 - s_ ** 3) * (1 - 0.5 * t)
    return np.array([x, y - off, z - 0.030 * s_ ** 4 * (1 - t)])


def half_width(t):
    return float(np.interp(t, [0, 0.06, 0.18, 0.45, 0.75, 1], [0.118, 0.152, 0.182, 0.205, 0.198, 0.176]))


ts = np.unique(np.round(np.concatenate([np.linspace(0, 0.2, 12), np.linspace(0.2, 1, 26)]), 4))
R = [[shield(half_width(t) * v, t) for v in np.linspace(-1, 1, 33)] for t in ts]
loft('Shield', R, ['Panel'], closed=False, sharp=60)
# the painted edge around it
edge = [shield(-half_width(t), t) for t in ts[::-1]] + [shield(half_width(ts[0]) * v, 0) for v in np.linspace(-0.96, 0.96, 24)] + [shield(half_width(t), t) for t in ts]
edge = np.array(edge)
E1 = resample(edge, 0.012)
prof = [(-0.0060, -0.004), (0.0000, 0.0050), (0.0075, 0.0075), (0.0165, 0.0040), (0.0215, -0.0080), (0.0215, -0.0560), (0.0060, -0.0600)]
T_ = np.gradient(E1, axis=0)
T_ /= np.linalg.norm(T_, axis=1, keepdims=True)
O_ = np.stack([-T_[:, 2], np.zeros(len(T_)), T_[:, 0]], 1)
O_ /= np.linalg.norm(O_, axis=1, keepdims=True)
O_ *= np.sign((O_ * (E1 - [0, 0, 0.62])).sum(1))[:, None]
loft('ShieldEdge', [[E1[i] + O_[i] * a + np.array([0, -b, 0]) for a, b in prof] for i in range(len(E1))], ['Paint'], closed=False, sharp=50)
# front panel ahead of it
R = []
for z, w, y0, y1 in ((0.930, 0.120, 0.440, 0.510), (0.860, 0.178, 0.432, 0.560), (0.740, 0.212, 0.430, 0.600), (0.600, 0.212, 0.440, 0.630), (0.460, 0.180, 0.460, 0.640), (0.380, 0.150, 0.470, 0.620)):
    q = []
    for v in np.linspace(-1, 1, 25):
        q.append((w * math.sin(v * math.pi / 2), y0 + (y1 - y0) * math.cos(v * math.pi / 2) ** 0.8, z))
    R.append(q)
R = np.array(R)
R = curve(R.reshape(len(R), -1), 30).reshape(-1, 25, 3)
loft('Front', R, ['Paint'], closed=False, sharp=60)

on_shield = lambda x, z, off: shield(x, (0.935 - z) / 0.600, off)
# lid of the glove box, hook and key hole
lid = resample(np.vstack([(lambda q: np.vstack([q, q[:2]]))(closed([(-0.128, 0.660), (-0.128, 0.720), (-0.078, 0.742), (-0.052, 0.770), (0.052, 0.770), (0.078, 0.742), (0.128, 0.720), (0.128, 0.660), (0.112, 0.560), (-0.112, 0.560)], [0.02, 0.014, 0.014, 0.014, 0.014, 0.014, 0.014, 0.02, 0.03, 0.03], 6))]), 0.007)
ribbon('LidGap', [on_shield(x, z, 0.0006) for x, z in lid], (0, -1, 0.1), 0.0019, 'Gap', 0.0004)
hk = pose('Hook', on_shield(0, 0.835, 0.0), (1, 0, 0), (0, -1, 0.10))
plate('HookPlate', 0.0185, 0.0310, 0.0060, [(0, -0.004), (0, 0.0030), (-0.0010, 0.0045), (-0.0026, 0.0052)], ['Plastic'], parent=hk, sharp=45)
sweep('HookArm', [np.array(hk.matrix_world @ Vector(v)) for v in ((0, -0.002, 0.012), (0, -0.026, 0.010), (0, -0.036, -0.002), (0, -0.036, -0.022), (0, -0.030, -0.030), (0, -0.022, -0.028))], (1, 0, 0), rrect(0.0045, 0.0085, 0.0030, 4), ['Plastic'], sharp=50)
plate('HookSlot', 0.0095, 0.0230, 0.0030, [(0, 0.0050), (0, 0.0054)], ['Dark'], parent=hk)

# ------------------------------------------------------------------ foot board, seat and what is behind
R = []
for y, w, z in ((0.330, 0.176, 0.336), (0.270, 0.184, 0.318), (0.180, 0.190, 0.312), (0.060, 0.190, 0.312), (-0.060, 0.182, 0.314), (-0.110, 0.176, 0.330)):
    R.append([(w * v, y, z - 0.012 * abs(v) ** 6) for v in np.linspace(-1, 1, 21)])
loft('Board', R, ['Panel'], closed=False, sharp=60)
for x in np.linspace(-0.130, 0.130, 7):
    sweep('BoardRib', [(x, y, 0.3135) for y in np.linspace(-0.040, 0.240, 8)], (0, 0, 1), rrect(0.0060, 0.0030, 0.0012, 2), ['Rubber'], sharp=50)
for s in (-1, 1):
    sill = [(s * w, y, z) for y, w, z in ((0.350, 0.186, 0.330), (0.270, 0.196, 0.306), (0.180, 0.203, 0.298), (0.060, 0.203, 0.298), (-0.060, 0.192, 0.300), (-0.150, 0.172, 0.322), (-0.230, 0.140, 0.350))]
    sweep('Sill', curve(sill, 30), (0, 0, 1), closed([(-0.010, 0.016), (0.012, 0.014), (0.022, -0.010), (0.006, -0.060), (-0.012, -0.070)] if s < 0 else [(0.010, 0.016), (-0.012, 0.014), (-0.022, -0.010), (-0.006, -0.060), (0.012, -0.070)][::-1], 0.006, 4), ['Paint'], sharp=50)
Q = []
for y, w, z1, z0 in ((-0.030, 0.052, 0.800, 0.745), (-0.052, 0.088, 0.812, 0.725), (-0.110, 0.120, 0.806, 0.718), (-0.220, 0.138, 0.790, 0.712), (-0.330, 0.140, 0.796, 0.716), (-0.400, 0.136, 0.818, 0.726), (-0.500, 0.128, 0.838, 0.746), (-0.640, 0.112, 0.846, 0.770), (-0.700, 0.086, 0.838, 0.790)):
    Q.append([(a, y, b) for a, b in closed([(-w, z0), (w, z0), (w * 0.985, z1 - 0.026), (w * 0.62, z1), (0, z1 + 0.004), (-w * 0.62, z1), (-w * 0.985, z1 - 0.026)], [0.008, 0.008, 0.026, 0.05, 0.08, 0.05, 0.026], 4)])
Q = np.array(Q)
Q = curve(Q.reshape(len(Q), -1), 52).reshape(-1, Q.shape[1], 3)
loft('Seat', Q, ['Leather'], cap0=True, cap1=True, sharp=50)
Q = []
for y, w, z1, z0 in ((-0.105, 0.096, 0.735, 0.330), (-0.125, 0.122, 0.735, 0.315), (-0.200, 0.156, 0.728, 0.330), (-0.320, 0.182, 0.730, 0.420), (-0.470, 0.186, 0.744, 0.480), (-0.620, 0.160, 0.764, 0.560), (-0.740, 0.116, 0.784, 0.640), (-0.790, 0.072, 0.788, 0.690)):
    Q.append([(a, y, (z1 + z0) / 2 + b) for a, b in rrect(w, (z1 - z0) / 2, 0.055, 6, 2)])
Q = np.array(Q)
Q = curve(Q.reshape(len(Q), -1), 48).reshape(-1, Q.shape[1], 3)
loft('Rear', Q, ['Paint'], cap0=True, cap1=True, sharp=50)
plate('TailLamp', 0.060, 0.016, 0.006, [(0, -0.010), (0, 0.004), (-0.002, 0.006)], ['RedKey'], at=(0, -0.786, 0.745), sharp=50)

wheel_front(0.055, (20, 160, 0.018, 0.016), 'Paint', disc=(-1,), spokes=5, detail=57)
wheel_rear(0.056, disc=(), spokes=5, detail=57)
ax_ = unit([0, -math.sin(math.radians(ST['rake'])), math.cos(math.radians(ST['rake']))])
fa_ = np.array([0, *N['wheel']['axle']])
for s in (-1, 1):
    tube('ForkLeg', [fa_ + [s * 0.074, 0.008, -0.018], fa_ + [s * 0.074, 0, 0.0] + ax_ * 0.030, fa_ + [s * 0.074, 0, 0] + ax_ * 0.180, fa_ + [s * 0.070, 0, 0] + ax_ * 0.330], [0.0170, 0.0190, 0.0190, 0.0150], 'Cast', n=20, up=(1, 0, 0), sharp=60)
sweep('SwingArm', [(0.086, -0.130, 0.330), (0.098, -0.300, 0.300), (0.098, -0.560, 0.235), (0.096, -0.600, 0.226)], (0, 0, 1), rrect(0.0170, 0.0400, 0.012, 4), ['Cast'], scale=[1.0, 1.0, 0.75, 0.55], sharp=50)
lathe('HubMotor', (-0.050, -0.560, 0.228), (1, 0, 0), [(0.040, 0), (0.098, 0.006), (0.104, 0.016), (0.104, 0.084), (0.098, 0.094), (0.040, 0.100)], ['Cast'], n=44, cap0=True, sharp=40)
Q = []
for y, w, z1, z0 in ((-0.60, 0.090, 0.700, 0.560), (-0.30, 0.130, 0.700, 0.380), (-0.10, 0.150, 0.305, 0.200), (0.18, 0.165, 0.296, 0.190), (0.36, 0.150, 0.330, 0.230), (0.44, 0.120, 0.420, 0.320)):
    Q.append([(a, y, (z1 + z0) / 2 + b) for a, b in rrect(w, (z1 - z0) / 2, 0.03, 3)])
loft('Below', Q, ['Dark'], cap0=True, cap1=True, sharp=50)
