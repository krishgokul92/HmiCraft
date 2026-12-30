# What only the coupe has: an arch over the cluster, round outer vents, and a console that rises to the
# dashboard with the center screen built in. Part of build.py.
upper(0.34)
VX, VZ, VR = HW - 0.0780, 0.6555, 0.0290  # the round vents
VENT = 0.1300


def around(a, b):
    """Stations that are close together near the round vents."""
    near = [s * (VX + d) for s in (-1, 1) for d in np.linspace(-0.040, 0.040, 33)]
    return stations(a, b, 0.012, near)


ZF = np.linspace(0, 1, 25)
out_of_vent = lambda x, v: math.hypot(abs(x) - VX, band(x, v)[2] - VZ) < VR + 0.0030
for n_, a_, b_ in (('BandL', -HW + 0.005, XC - POCKET), ('BandM', XC + POCKET, -VENT), ('BandR', VENT, HW - 0.005)):
    wide = n_ != 'BandM'
    grid(n_, band, around(a_, b_) if wide else stations(a_, b_, 0.012), ZF if wide else ZB, ['Carbon'], skip=out_of_vent if wide else None, sharp=60)
    grid('Veneer' + n_, lambda x, v: band(x, v, 0.0003), around(a_, b_) if wide else stations(a_, b_, 0.012), ZF if wide else ZB, ['Weave'], skip=out_of_vent if wide else None, sharp=60)
edge = lambda x, z: (x, band(x, 0.5)[1] + 0.0018, z)  # above and below the vents in the middle
grid('BandTop', lambda x, v: edge(x, 0.6786 + v * (ZL + rise(x) + 0.0018 - 0.6786)), stations(-VENT - 0.004, VENT + 0.004, 0.012), [0, 0.5, 1], ['Band'], sharp=60)
grid('BandLow', edge, stations(-VENT - 0.004, VENT + 0.004, 0.012), [0.6290, 0.6414], ['Band'], sharp=60)
mesh('VentBack', [(x, band(0, 0.5)[1] + 0.0030, z) for x, z in ((-0.0175, 0.6385), (0.0175, 0.6385), (0.0175, 0.6815), (-0.0175, 0.6815))], [(0, 1, 2, 3)], ['Band'], smooth=False)  # behind the switch between them
fills(HW - 0.005, 0.6209, 0.004)
vent_block('VentsHigh', -VENT + 0.0005, VENT - 0.0005, hazard=True, z=0.6600, h=0.0215)
SLIM = [(a * 0.45, b * 0.7) for a, b in PROF]
for n_, a_, b_ in (('StripL', XC - POCKET + 0.003, -HW + 0.004), ('StripR', XC + POCKET - 0.003, HW - 0.004)):
    sweep(n_, [(x, yl0(x) + 0.0060, 0.6262) for x in np.linspace(a_, b_, 110)], (0, -1, 0), SLIM, ['Alu'], sharp=60)
ribbon('AmbientR', [(x, yl0(x) + 0.0117, 0.6868) for x in np.linspace(XC + POCKET + 0.003, HW - 0.126, 90)], (0, -1, 0), 0.0021, 'Ambient', 0.0010)


def round_vent(name, s):
    e = empty(name, (s * VX, yl0(VX) + 0.0118, VZ), (0, 0, s * -5))
    ring = lambda r, d, n=56: [(r * math.cos(t), -d, r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n + 1)[:-1]]
    loft(name + 'Ring', [ring(VR + 0.0068, -0.003), ring(VR + 0.0068, 0.0040), ring(VR + 0.0052, 0.0064), ring(VR + 0.0020, 0.0066), ring(VR, 0.0052), ring(VR - 0.0006, -0.0010)], ['Alu'], parent=e, sharp=50)
    loft(name + 'Pipe', [ring(VR, 0.0030), ring(VR - 0.0020, -0.030), ring(0.0005, -0.034)], ['Dark'], cap1=True, parent=e, sharp=50)
    for i in range(9):
        t = 2 * math.pi * i / 9
        P = []
        for r in np.linspace(0.0085, VR - 0.0006, 6):
            turn = 0.35 * (r - 0.0085) / VR
            at = lambda w, d: (lambda a: (r * math.cos(a), -d, r * math.sin(a)))(t + turn + w / r * 0.9)
            w = 0.0030 + 0.10 * r
            P.append([at(-w, -0.0075), at(-w + 0.0006, -0.0086), at(w, 0.0001), at(w, 0.0012)])
        loft(name + 'Blade', P, ['Plastic'], cap0=True, cap1=True, parent=e, sharp=40)
    loft(name + 'Hub', [ring(0.0096, -0.004, 32), ring(0.0094, 0.0030, 32), ring(0.0084, 0.0044, 32), ring(0.0070, 0.0044, 32)], ['Alu'], parent=e, sharp=50)
    loft(name + 'Cap', [ring(0.0072, 0.0040, 32), ring(0.0060, 0.0046, 32), ring(0.0003, 0.0048, 32)], ['Gloss'], cap1=True, parent=e, sharp=60)


round_vent('VentLeft', -1)
round_vent('VentRight', 1)

# ------------------------------------------------------------------ lower part: slim, drawn in above the knees
G = curve([(0.6212, 0.012), (0.6206, 0.0045), (0.6170, 0.0010), (0.600, -0.0045), (0.575, -0.0070), (0.545, -0.0010), (0.510, 0.0170), (0.475, 0.044), (0.430, 0.084), (0.385, 0.128), (0.345, 0.168)], 80)


def low_y(x, z):
    return yl0(x) + 0.004 + float(np.interp(-z, -G[:, 0], G[:, 1]))


ZS = np.array(sorted(set([0.6212, 0.6206, 0.6170, 0.607] + np.linspace(0.600, 0.345, 24).tolist())))[::-1]


def low(x, t):
    zt = notch(x)
    z = zt + (0.345 - zt) * t
    return (x, low_y(x, z), z)


lx = stations(-HW + 0.005, HW - 0.005, 0.02, np.linspace(XC - POCKET - 0.0016, XC - POCKET + RB, 16).tolist() + np.linspace(XC + POCKET - RB, XC + POCKET + 0.0016, 16).tolist())
TS = (0.6212 - ZS) / (0.6212 - 0.345)
grid('DashLower', low, lx, TS, ['Lower'], skip=lambda x, t: abs(x) < 0.13 and 0.6212 - 0.2762 * t < 0.60, sharp=60)
gb = resample(np.vstack([(lambda q: np.vstack([q, q[:2]]))(closed([(0.226, 0.5360), (0.690, 0.5360), (0.664, 0.394), (0.250, 0.394)], [0.016, 0.016, 0.03, 0.03], 8))]), 0.008)
ribbon('GloveGap', low_line(gb), (0, -1, -0.15), 0.0017, 'Gap', 0.0004)
on_low('GloveHandle', 0.445, 0.5140, 0.034, 0.0060, 0.0055, [(0.0014, 0.0003), (0.0004, 0.0014), (-0.0008, 0.0006), (-0.0022, -0.0050)], ['Alu', 'Dark'], [0, 0, 1], sharp=50, fill=False)
on_low('GloveHandleIn', 0.445, 0.5140, 0.0330, 0.0050, 0.004, [(0, -0.0040), (-0.003, -0.0040)], ['Dark'])
for a_, b_, k_ in ((0.215, HW - 0.02, 150), (-HW + 0.02, XC - 0.21, 30)):
    stitches('LowSeam', [(x, low_y(x, 0.5960) - 0.0004, 0.5960) for x in np.linspace(a_, b_, k_)], (0, -1, 0))

# ------------------------------------------------------------------ the console rises to the dashboard in one line
WF = curve([(0.6040, 0.6275), (0.5935, 0.6235), (0.5860, 0.6090), (0.5560, 0.5450), (0.5250, 0.4785), (0.5080, 0.4560), (0.4750, 0.4465), (0.4200, 0.4440), (0.3400, 0.4420), (0.2000, 0.4385), (0.0400, 0.4340), (-0.2000, 0.4280), (-0.4200, 0.4220)], 144)
WD = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(WF, axis=0), axis=1))])
WT = np.gradient(WF, axis=0)
WT /= np.linalg.norm(WT, axis=1, keepdims=True)


def along(d):
    """At length d of the line: place, and direction out of the surface (y, z)."""
    p = np.array([np.interp(d, WD, WF[:, k]) for k in (0, 1)])
    t = np.array([np.interp(d, WD, WT[:, k]) for k in (0, 1)])
    t /= np.linalg.norm(t)
    return p, np.array([t[1], -t[0]])


def console_half(d):
    y = float(np.interp(d, WD, WF[:, 0]))
    return 0.0930 + 0.0520 * float(sm((y - 0.40) / 0.19))


def con(y):
    return float(np.interp(-y, -WF[:, 0], WF[:, 1]))


face = lambda u, d, off=0.0: (lambda p, n: (u * console_half(d), p[0] + n[0] * off, p[1] + n[1] * off))(*along(d))
ds = WD[::2]
grid('Face', face, np.linspace(-1, 1, 13), ds, ['Carbon'], sharp=60)
US = np.linspace(-1, 1, 13)
vf = grid('VeneerFace', lambda u, d: face(u, d, 0.0003), US, ds, ['Weave'], sharp=60)
pt = vf.data.uv_layers.new(name='pattern')  # the weave follows the bend
for p_ in vf.data.polygons:
    for l_ in p_.loop_indices:
        c_ = vf.data.vertices[vf.data.loops[l_].vertex_index].co
        pt.data[l_].uv = (c_.x / 0.04, WD[((WF - [c_.y, c_.z]) ** 2).sum(1).argmin()] / 0.04)


def rail(d):
    """The padded edge beside it, and the side of the console: away from the middle, out of the surface."""
    y = float(np.interp(d, WD, WF[:, 0]))
    deep = 0.44 - 0.33 * float(sm((y - 0.530) / 0.050))
    w = console_half(d)
    h = -0.004 + 0.0125 * float(sm((d - 0.006) / 0.020))  # it begins behind the metal line
    return fillet([(w - 0.0010, -0.006), (w, h), (w + 0.0300, h), (w + 0.0340, -0.030), (w + 0.0300, -deep)], [0, 0.0062, 0.0120, 0.03, 0], 6)


for s, side in ((-1, 'L'), (1, 'R')):
    R = []
    for d in ds:
        p, n = along(d)
        R.append([(s * a, p[0] + n[0] * b, max(p[1] + n[1] * b, FLOOR - 0.02)) for a, b in rail(d)])
    loft('Rail' + side, R, ['Lower'], closed=False, sharp=60)
    on = lambda d, a, b: (lambda p, n: (s * (console_half(d) + a), p[0] + n[0] * b, p[1] + n[1] * b))(*along(d))
    stitches('RailSeam' + side, [on(d, 0.0225, 0.0087) for d in np.linspace(0.030, WD[-1] * 0.72, 150)], (0, -0.5, 1))
    ribbon('AmbientConsole' + side, [on(d, 0.0338, -0.026) for d in np.linspace(0.170, WD[-1] * 0.95, 90)], (s, 0, 0), 0.0021, 'Ambient', 0.0006)

# the center screen, built in: a thin metal line around black glass
tablet(edge=[(-0.0002, 0.0, 0), (0.0090, 0.0, 0), (0.0104, -0.0006, 0), (0.0110, -0.0012, 1), (0.0118, -0.0012, 1), (0.0124, -0.0022, 1), (0.0126, -0.0050, 1), (0.0122, -0.0400, 2)], foot=False)
# in its place: three round dials
BP, BN = along(float(np.interp(-0.5460, -WF[:, 1], WD)))
tl = math.degrees(math.atan2(BN[1], -BN[0]))
for i, (x, hand) in enumerate(((-0.0790, 40), (0.0, -52), (0.0790, 118))):
    e = empty('Dials%d' % i, (x, BP[0], BP[1]), (-tl, 0, 0), WITHOUT)
    ring = lambda r, d, n=56: [(r * math.cos(t), -d, r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n + 1)[:-1]]
    loft('DialRim', [ring(0.0345, -0.004), ring(0.0345, 0.0080), ring(0.0332, 0.0100), ring(0.0312, 0.0100), ring(0.0300, 0.0085), ring(0.0296, 0.0030)], ['Alu'], parent=e, sharp=50)
    loft('DialFace', [ring(0.0298, 0.0030), ring(0.0120, 0.0030), ring(0.0005, 0.0030)], ['Plastic'], cap1=True, parent=e)
    for k in range(19):
        t, long = math.radians(-135 + 15 * k), 0.0030 if k % 3 else 0.0056
        d_ = np.array([math.sin(t), 0, math.cos(t)])
        ribbon('DialMark', [d_ * (0.0272 - long) + [0, -0.0032, 0], d_ * 0.0272 + [0, -0.0032, 0]], (0, -1, 0), 0.0009 if k % 3 else 0.0015, 'Red' if k > 15 else 'Alu', 0.0001, parent=e)
    d_ = np.array([math.sin(math.radians(hand)), 0, math.cos(math.radians(hand))])
    ribbon('DialHand', [d_ * -0.004 + [0, -0.0048, 0], d_ * 0.0220 + [0, -0.0048, 0]], (0, -1, 0), 0.0014, 'Red', 0.0003, parent=e)
    loft('DialPin', [ring(0.0050, 0.0030, 24), ring(0.0048, 0.0058, 24), ring(0.0004, 0.0062, 24)], ['Gloss'], cap1=True, parent=e, sharp=50)

# climate controls between dashboard and lever
up_ring = lambda x0, y0, r, d, k=0: [(x0 + r * (1 + k * 0.014 * (i % 2)) * math.cos(t), y0 + r * (1 + k * 0.014 * (i % 2)) * math.sin(t), con(y0) + d) for i, t in enumerate(np.linspace(0, 2 * math.pi, 61)[:-1])]
on_console('ClimateFrame', 0, 0.4380, 0.0850, 0.0275, 0.0250, [(0.0010, -0.002), (0.0010, 0.0016), (0.0000, 0.0026), (-0.0014, 0.0026)], ['Gloss'], n=10, sharp=45)
for x_, icon in ((-0.0590, 'fan'), (0.0590, 'temperature')):
    loft('KnobRing', [up_ring(x_, 0.4380, *a) for a in ((0.0232, 0.002), (0.0232, 0.0036), (0.0222, 0.0044), (0.0208, 0.0040))], ['Gloss'], sharp=50)
    loft('KnobBody', [up_ring(x_, 0.4380, *a) for a in ((0.0204, 0.002, 1), (0.0200, 0.0190, 1), (0.0196, 0.0202), (0.0186, 0.0208), (0.0172, 0.0206), (0.0166, 0.0196))], ['Alu'], sharp=32)
    loft('KnobTop', [up_ring(x_, 0.4380, *a) for a in ((0.0168, 0.0196), (0.0090, 0.0198), (0.0005, 0.0198))], ['Gloss'], cap1=True, sharp=60)
    decal(icon, (x_, 0.4380, con(0.4380) + 0.0200), 0.0130, up=(0, 1, 0))
for x_, icon in ((-0.0170, 'front'), (0.0170, 'snowflake')):
    on_console('ClimateKey', x_, 0.4380, 0.0155, 0.0170, 0.003, [(0.0, 0.0015), (0.0, 0.0046), (-0.0010, 0.0056)], ['Plastic'], sharp=45)
    decal(icon, (x_, 0.4380, con(0.4380) + 0.0058), 0.0140, up=(0, 1, 0), lift=0.0004)
# start button with a red ring, and the drive modes
SX_, SY_ = -0.0520, 0.3560
loft('StartRing', [up_ring(SX_, SY_, *a) for a in ((0.0205, 0.0005), (0.0205, 0.0030), (0.0192, 0.0042), (0.0172, 0.0042))], ['Alu'], sharp=50)
loft('StartLine', [up_ring(SX_, SY_, *a) for a in ((0.0172, 0.0040), (0.0156, 0.0040))], ['Red'], sharp=50)
loft('Start', [up_ring(SX_, SY_, *a) for a in ((0.0156, 0.0030), (0.0154, 0.0052), (0.0146, 0.0060), (0.0070, 0.0056), (0.0004, 0.0055))], ['Gloss'], cap1=True, sharp=50)
decal('power', (SX_, SY_, con(SY_) + 0.0062), 0.0125, up=(0, 1, 0))
for i, icon in enumerate(('cruise', 'car')):
    x_ = 0.0380 + 0.0290 * i
    on_console('ModeKey', x_, SY_, 0.0130, 0.0160, 0.003, [(0.0008, -0.001), (0.0008, 0.0030), (-0.0002, 0.0044), (-0.0040, 0.0046)], ['Alu' if False else 'Gloss'], sharp=45)
    decal(icon, (x_, SY_, con(SY_) + 0.0048), 0.0135, up=(0, 1, 0), lift=0.0005)
GY = 0.2550
on_console('GearFrame', 0, GY, 0.0480, 0.0600, 0.022, [(0.0036, -0.001), (0.0036, 0.0026), (0.0022, 0.0040), (0.0002, 0.0040), (-0.0014, 0.0028), (-0.0018, -0.002)], ['Alu'], n=10, cap=False, sharp=45)
lever(0.0, GY)
CUPS = [(0.0, 0.1250)]
for cx_, cy_ in CUPS:
    loft('CupRing', [up_ring(cx_, cy_, *a) for a in ((0.0420, 0.0004), (0.0420, 0.0026), (0.0408, 0.0036), (0.0388, 0.0036), (0.0376, 0.0022), (0.0372, 0.0008))], ['Alu'], sharp=50)
    loft('CupLid', [up_ring(cx_, cy_, *a) for a in ((0.0374, 0.0010), (0.0360, 0.0020), (0.0100, 0.0022), (0.0005, 0.0022))], ['Gloss'], cap1=True, sharp=50)
for x_, icon in ((-0.0680, 'brake'), (0.0680, 'lock')):
    on_console('BrakeKey', x_, 0.1250, 0.0110, 0.0190, 0.003, [(0.0008, -0.001), (0.0008, 0.0024), (-0.0002, 0.0036), (-0.0040, 0.0038)], ['Gloss'], sharp=45)
    decal(icon, (x_, 0.1250, con(0.125) + 0.0040), 0.0130, up=(0, 1, 0), lift=0.0005)
AR = []
for z, o in ((0.4260, -0.004), (0.4360, 0.0), (0.4640, 0.002), (0.4800, 0.0015), (0.4885, -0.0045), (0.4920, -0.016), (0.4930, -0.045), (0.4932, -0.078)):
    q = rrect(0.0960 + o, 0.205 + o, max(0.034 + o, 0.003), 8)
    AR.append([(x, y - 0.155, z + 0.004 * (1 - (x / 0.1) ** 2) * (z > 0.485) - 0.020 * float(sm((y + 0.05) / 0.25))) for x, y in q])
loft('ArmRest', AR, ['Pad'], cap1=True, sharp=70)
q = rrect(0.0955, 0.2045, 0.0335, 10)
stitches('ArmSeam', [(x, y - 0.155, 0.4838 - 0.020 * float(sm((y + 0.05) / 0.25))) for x, y in np.vstack([q, q[:1]])], (0, 0, 1), high=0.0008)

housing()
steering_wheel(
    flat=0.80, cuts=(38, 142, -22, 202), mark=True, grip=(-22, 38), hub=(2.6, 0.34), size=(0.0720, 0.0680), low=0.002,
    zt=(0.044, 0.0370, 0.0345, 0.0360, 0.0390, 0.0450), zb=(-0.048, -0.0390, -0.0330, -0.0270, -0.0250, -0.0290),
    key=[(0.0820, 0.0225), (0.1370, 0.0270), (0.1425, -0.0100), (0.0840, -0.0225)], round=(0.004, 0.0075, 0.010, 0.004),
    outer=[(0.0780, 0.0262), (0.1405, 0.0312), (0.1495, -0.0170), (0.0785, -0.0315)], outer_round=(0.006, 0.010, 0.015, 0.008),
    gaps=([(0.0825, 0.0005), (0.1405, 0.0070)], [(0.1105, 0.0243), (0.1118, -0.0165)]),
    icons=((('previous', 0.1255, 0.0160, 0.0100), ('next', 0.0965, 0.0125, 0.0100), ('minus', 0.1265, -0.0035, 0.0095), ('plus', 0.0975, -0.0085, 0.0095)),
           (('phone', 0.0965, 0.0125, 0.0108), ('hangup', 0.1255, 0.0160, 0.0120), ('voice', 0.0975, -0.0085, 0.0108), ('cruise', 0.1265, -0.0035, 0.0108))),
    ox=(0.0520, 0.0470, 0.0420, 0.0400), ix=(0.0230, 0.0220, 0.0200, 0.0180), oz=(-0.0420, -0.0720, -0.1040, -0.1240), iz=(-0.0580, -0.0830, -0.1110, -0.1300),
    fill=[(-0.023, -0.058), (0.023, -0.058), (0.019, -0.124), (-0.019, -0.124)], paddles=True)
column(drop=0.022)

# ------------------------------------------------------------------ around the dashboard
doors(mats=('Pad', 'Carbon', 'Lower'), handle='strap', band=(0.7000, 0.6480), arm=0.5700, rise=0.0440, reach=(0.056, 0.066, 0.050), end=0.56, strip=0.0022)
frame(pillar=[(0.724, 0.985, 0.742), (0.688, 0.880, 0.793), (0.630, 0.692, 0.882), (0.570, 0.505, 0.976), (0.516, 0.350, 1.054), (0.498, 0.215, 1.108)], thick=[0.062, 0.049, 0.041, 0.039],
      window=[(0.742, 0.935, 0.776), (0.712, 0.760, 0.866), (0.648, 0.540, 0.970), (0.588, 0.340, 1.062), (0.560, 0.110, 1.112), (0.556, -0.300, 1.112), (0.570, -0.800, 1.066)],
      sail=[(0.742, 0.930, 0.780), (0.742, 0.650, 0.780), (0.732, 0.650, 0.799), (0.706, 0.752, 0.872)],
      behind=[(0.71, -0.72, 0.32), (0.69, -0.73, 0.75), (0.59, -0.78, 1.07)], roof=0.55, inside=(0.0, 0.460, 1.012))
outside(bulge=lambda x: 0.012 * float(sm((0.33 - abs(x)) / 0.09)) + 0.030 * math.exp(-(((abs(x) - 0.62) / 0.13) ** 2)), drop=0.052, long=2.35)
below((0.770, 0.352), mats=('SeatMid', 'Seat'), edge=0.52, channels=9, deep=0.0038, half=0.262, bolster=0.066, back=(0.262, 0.020), wing=0.100, lean=25, head='one')
