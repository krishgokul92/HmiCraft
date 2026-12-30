# What only the SUV has: open-pore wood across an upright dashboard, large vents below the screen, and a
# wide console between two padded rails. Part of build.py.
upper(0.33)
E_ = HW - 0.148
band_part('BandL', -E_, XC - POCKET)
band_part('BandM', XC + POCKET, E_)
fills(HW - 0.005, 0.6209)
SLIM = [(a * 0.55, b * 0.8) for a, b in PROF]
for n_, a_, b_ in (('StripL', XC - POCKET - 0.001, -HW + 0.004), ('StripR', XC + POCKET + 0.001, HW - 0.004)):
    sweep(n_, [(x, yl0(x) + 0.0060, 0.6268) for x in np.linspace(a_, b_, 110)], (0, -1, 0), SLIM, ['Alu'], sharp=60)
ambient_lines(HW - 0.010, 0.6205)
for side_, s in (('Left', -1), ('Right', 1)):
    vent_block('Vent' + side_, *sorted((s * (E_ + 0.0070), s * (HW - 0.0330))), z=0.6590, h=0.0275)
    c_, w_ = s * (E_ + HW - 0.026) / 2, (HW - 0.0330 - E_ - 0.0070) / 2 + 0.0024
    q = rrect(w_, 0.0299, 0.0095, 6)
    q = resample(np.vstack([q, q[:1]]), 0.006)
    sweep('VentRing', [(c_ + x, yl0(c_ + x) + 0.0075, 0.6590 + z) for x, z in q], (0, -1, 0), [(0.0019, 0), (0.0014, 0.0042), (0, 0.0050), (-0.0014, 0.0042), (-0.0019, 0)], ['Alu'], cap=False, sharp=50)
    for x0, x1 in ((E_ - 0.001, E_ + 0.0070), (HW - 0.0335, HW - 0.004)):  # beside the vent
        grid('VentSide', lambda x, v: band(x, v, -0.0006), np.array(sorted((s * x0, s * x1))), ZB, ['Band'], sharp=60)

# ------------------------------------------------------------------ lower part: upright, without a run into the console
G = curve([(0.6212, 0.012), (0.6206, 0.0045), (0.6170, 0.0010), (0.600, -0.0060), (0.575, -0.0135), (0.545, -0.0170), (0.510, -0.0130), (0.475, 0.0010), (0.430, 0.033), (0.385, 0.078), (0.345, 0.128)], 80)


def low_y(x, z):
    return yl0(x) + 0.004 + float(np.interp(-z, -G[:, 0], G[:, 1]))


ZS = np.array(sorted(set([0.6212, 0.6206, 0.6170, 0.607] + np.linspace(0.600, 0.345, 24).tolist())))[::-1]


def low(x, t):
    zt = notch(x)
    z = zt + (0.345 - zt) * t
    return (x, low_y(x, z), z)


TRAY, TZ0, TZ1 = 0.1215, 0.4035, 0.4640  # the tray below the vents: half its width, floor, top
lx = stations(-HW + 0.005, HW - 0.005, 0.02, [-TRAY - 0.004, TRAY + 0.004, -0.15, 0.15] + np.linspace(XC - POCKET - 0.0016, XC - POCKET + RB, 16).tolist() + np.linspace(XC + POCKET - RB, XC + POCKET + 0.0016, 16).tolist())
TS = (0.6212 - ZS) / (0.6212 - 0.345)
grid('DashLower', low, lx, TS, ['Lower'], skip=lambda x, t: abs(x) < 0.15 and 0.6212 - 0.2762 * t < 0.60, sharp=60)
gb = resample(np.vstack([(lambda q: np.vstack([q, q[:2]]))(closed([(0.232, 0.5080), (0.722, 0.5080), (0.706, 0.374), (0.250, 0.374)], [0.018, 0.018, 0.024, 0.024], 8))]), 0.008)
ribbon('GloveGap', low_line(gb), (0, -1, -0.15), 0.0017, 'Gap', 0.0004)
on_low('GloveHandle', 0.477, 0.470, 0.060, 0.0085, 0.006, [(0.0016, 0.0003), (0.0004, 0.0012), (-0.0006, 0.0004), (-0.0022, -0.0050)], ['Alu', 'Dark'], [0, 0, 1], sharp=50, fill=False)
on_low('GloveHandleIn', 0.477, 0.470, 0.0585, 0.0070, 0.005, [(0, -0.0045), (-0.004, -0.0045)], ['Dark'])
kb = resample(fillet([(-HW + 0.045, 0.5500), (-HW + 0.150, 0.5500), (-HW + 0.180, 0.5180), (-0.185, 0.5180)], [0, 0.03, 0.03, 0], 8), 0.008)
ribbon('KneeGap', low_line(kb), (0, -1, 0), 0.0015, 'Gap', 0.0004)
line = np.linspace(0.20, HW - 0.02, 150)
stitches('LowSeam', [(x, low_y(x, 0.600) - 0.0004, 0.600) for x in line], (0, -1, 0))
stitches('LowSeam', [(x, low_y(x, 0.600) - 0.0004, 0.600) for x in np.linspace(-HW + 0.02, XC - 0.21, 30)], (0, -1, 0))

# ------------------------------------------------------------------ the block with vents and climate controls
SW, SR = 0.158, 0.016
SF = curve([(0.6280, 0.6000), (0.6268, 0.5830), (0.6235, 0.5755), (0.6140, 0.5728), (0.580, 0.5712), (0.550, 0.5695), (0.515, 0.5700), (0.482, 0.5735), (0.4700, 0.5785), (0.4640, 0.5900), (0.4630, 0.640)], 60)


def stack_y(x, z):
    return float(np.interp(-z, -SF[:, 0], SF[:, 1])) + 0.10 * x * x


def stack(s, i):
    """s: along the front and around the corners to the sides; i: down the profile."""
    k = min(int(i), len(SF) - 2)
    z, y = SF[k] + (SF[k + 1] - SF[k]) * (i - k)
    a, f = abs(s), SW - SR
    if a <= f:
        x, d = a, 0.0
    elif a <= f + SR * math.pi / 2:
        t = (a - f) / SR
        x, d = f + SR * math.sin(t), SR * (1 - math.cos(t))
    else:
        x, d = SW, SR + a - f - SR * math.pi / 2
    return (math.copysign(x, s), y + 0.10 * min(x, f) ** 2 + d, z)


VW, VZ0, VZ1 = 0.1430, 0.5562, 0.6148
end = SW - SR + SR * math.pi / 2 + 0.075
at_z = lambda i: float(np.interp(i, range(len(SF)), SF[:, 0]))
rows = sorted(set([float(np.interp(-z, -SF[:, 0], range(len(SF)))) for z in (VZ0, VZ1)] + list(range(0, len(SF), 2)) + [len(SF) - 1]))
grid('Stack', stack, stations(-end, end, 0.02, [-VW, VW] + [s * (SW - SR + SR * t) for s in (-1, 1) for t in np.linspace(0, math.pi / 2, 7)]), rows, ['Band'], skip=lambda s, i: abs(s) < VW and VZ0 < at_z(i) < VZ1, sharp=60)
vent_block('VentsMid', -0.1430, 0.1430, hazard=True, z=(VZ0 + VZ1) / 2, h=0.0300, y=stack_y(0, 0.585) + 0.0024, lean=1.5)
q = rrect(0.1498, 0.0362, 0.0150, 10, 12)
sweep('VentFrame', [(x, stack_y(x, 0.5856 + z) - 0.0002, 0.5856 + z) for x, z in np.vstack([q, q[:1]])], (0, -1, 0), [(0.0036, -0.002), (0.0036, 0.0012), (0.0026, 0.0026), (-0.0026, 0.0026), (-0.0036, 0.0012), (-0.0036, -0.002)], ['Alu'], cap=False, sharp=50)
on_low('ClimateBar', 0, 0.5130, 0.1440, 0.0235, 0.012, [(0.0012, -0.0030), (0.0012, 0.0006), (0.0002, 0.0016), (-0.0014, 0.0020)], ['Gloss'], sharp=50, surf=stack_y)
for name, x in (('KnobFan', -0.1165), ('KnobTemp', 0.1165)):
    k_ = knob(name, x, 0.5130, surf=stack_y, size=0.82)
    if x < 0:
        decal('fan', (0, -0.0157 * 0.82, 0), 0.0160, parent=k_)
    else:
        for n_, w_ in (('arc', 0.0246), ('arc2', 0.0246), ('temperature', 0.0100)):
            decal(n_, (0, -0.0157 * 0.82, 0), w_, parent=k_)
for i, icon in enumerate(('seat', 'front', 'air', 'rear', 'seat')):
    x = (i - 2) * 0.0344
    on_low('ClimateKey', x, 0.5130, 0.0160, 0.0150, 0.0035, [(0.0, 0.0014), (0.0, 0.0034), (-0.0010, 0.0044)], ['Plastic'], sharp=45, surf=stack_y)
    decal(icon, (x, stack_y(x, 0.5130) - 0.0045, 0.5130), 0.0145, about=0.0)

# in place of a center screen: a small clock in the wood
cl = empty('Clock', (0.0, yl0(0) + 0.0095, 0.6610), (0, 0, 0), WITHOUT)
ring = lambda r, d, n=64: [(r * math.cos(t), -d, r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n + 1)[:-1]]
loft('ClockRing', [ring(0.0262, -0.004), ring(0.0262, 0.0035), ring(0.0250, 0.0052), ring(0.0236, 0.0052), ring(0.0226, 0.0040), ring(0.0222, 0.0012)], ['Alu'], parent=cl, sharp=50)
loft('ClockFace', [ring(0.0223, 0.0012), ring(0.0100, 0.0012), ring(0.0005, 0.0012)], ['Plastic'], cap1=True, parent=cl)
for i in range(12):
    t, long = math.pi / 6 * i, 0.0034 if i % 3 else 0.0056
    d_ = np.array([math.sin(t), 0, math.cos(t)])
    ribbon('ClockMark', [d_ * (0.0208 - long) + [0, -0.0014, 0], d_ * 0.0208 + [0, -0.0014, 0]], (0, -1, 0), 0.0011 if i % 3 else 0.0017, 'Alu', 0.0001, parent=cl)
for t, long, w in ((math.radians(305), 0.0110, 0.0019), (math.radians(54), 0.0165, 0.0013)):
    d_ = np.array([math.sin(t), 0, math.cos(t)])
    ribbon('ClockHand', [d_ * -0.003 + [0, -0.0020, 0], d_ * long + [0, -0.0020, 0]], (0, -1, 0), w, 'Alu', 0.0003, parent=cl)
loft('ClockPin', [ring(0.0022, 0.0012, 16), ring(0.0022, 0.0030, 16), ring(0.0003, 0.0034, 16)], ['Alu'], cap1=True, parent=cl)

housing()
steering_wheel(
    hub=(3.3, 0.24), size=(0.0880, 0.0800), low=-0.002,
    zt=(0.050, 0.0440, 0.0385, 0.0350, 0.0340, 0.0390), zb=(-0.060, -0.0540, -0.0490, -0.0450, -0.0430, -0.0470),
    key=[(0.0930, 0.0270), (0.1430, 0.0195), (0.1470, -0.0250), (0.0920, -0.0330)], round=(0.004, 0.009, 0.011, 0.004),
    outer=[(0.0890, 0.0310), (0.1465, 0.0235), (0.1535, -0.0335), (0.0860, -0.0425)], outer_round=(0.006, 0.013, 0.016, 0.008),
    gaps=([(0.0925, 0.0098), (0.1450, 0.0072)], [(0.0920, -0.0128), (0.1460, -0.0112)]),
    icons=((('home', 0.1180, 0.0165, 0.0100), ('chevronLeft', 0.1360, -0.0022, 0.0080), ('chevronRight', 0.1000, -0.0022, 0.0080), ('phone', 0.1180, -0.0205, 0.0105)),
           (('voice', 0.1180, 0.0165, 0.0105), ('chevronLeft', 0.1000, -0.0022, 0.0080), ('chevronRight', 0.1360, -0.0022, 0.0080), ('cruise', 0.1180, -0.0205, 0.0110))),
    roller=(0.1180, -0.0022),
    ox=(0.0740, 0.0680, 0.0640, 0.0640), ix=(0.0470, 0.0460, 0.0430, 0.0400), oz=(-0.0400, -0.0800, -0.1280, -0.1580), iz=(-0.0660, -0.0960, -0.1390, -0.1690),
    fill=[(-0.047, -0.062), (0.047, -0.062), (0.041, -0.152), (-0.041, -0.152)])
column()
tablet()

# ------------------------------------------------------------------ console
con = lambda y: 0.4060
tray = lambda y: rrect(TRAY, 0.0310, 0.010, 5)
loft('Tray', [[(x, y, 0.4345 + z) for x, z in tray(y)] for y in (0.590, 0.640, 0.690)], ['Plastic'], cap1=True, sharp=45)
grid('TrayFloor', lambda x, y: (x, y, TZ0), [-0.127, 0, 0.127], [0.350, 0.45, 0.60], ['Plastic'])
grid('TrayMat', lambda x, y: (x, y, TZ0 + 0.0016 + 0.0007 * math.sin(y * 700)), [-TRAY + 0.012, TRAY - 0.012], np.linspace(0.385, 0.680, 134), ['Band'], sharp=80)


def rail(y):
    up = 0.0445 * float(sm((y - 0.360) / 0.215)) + 0.022 * float(sm((y - 0.577) / 0.025))
    out = 0.012 * float(sm((y - 0.44) / 0.16))
    top = 0.4245 + up
    return fillet([(0.140 + out, FLOOR + 0.006), (0.1500 + out, 0.22), (0.1590 + out, top - 0.020), (0.1590 + out, top), (0.1265, top), (0.1245, 0.4020)], [0, 0.10, 0.02, 0.0125, 0.0095, 0], 6)


ys = [-0.42, -0.30, -0.18, -0.06, 0.04, 0.14, 0.24, 0.32] + np.linspace(0.36, 0.60, 17).tolist() + [0.66, 0.74, 0.82, 0.92]
for s, side in ((-1, 'L'), (1, 'R')):
    loft('Rail' + side, [[(s * x, y, z) for x, z in rail(y)] for y in ys], ['Lower'], closed=False, sharp=60)
    top = lambda y: rail(y)[:, 1].max()
    stitches('RailSeam' + side, [(s * 0.1330, y, top(y) + 0.0002) for y in np.linspace(0.02, 0.565, 100)], (0, 0, 1))
CUPS = [(0.0590, 0.3020), (0.0590, 0.2130)]
on_console('TopPlate', 0, 0.1900, 0.1235, 0.1720, 0.010, [(0, -0.006), (0, 0.0002), (-0.0012, 0.0012)], ['Band'], n=8, sharp=60, cap=False)
flat('TopFace', [(x, 0.1900 + y) for x, y in rrect(0.1223, 0.1708, 0.0088, 8)], [[(cx + 0.0395 * math.cos(t), cy + 0.0395 * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 49)[:-1]] for cx, cy in CUPS], con(0) + 0.0012, 'Band')
mesh('Inside', [(-0.140, -0.44, 0.386), (0.140, -0.44, 0.386), (0.140, 0.035, 0.386), (-0.140, 0.035, 0.386)], [(0, 1, 2, 3)], ['Dark'], smooth=False)  # below the gap before the arm rest
SX_, SY_ = -0.0560, 0.2700
on_console('GearFrame', SX_, SY_, 0.0480, 0.0700, 0.012, [(0.0030, 0.000), (0.0030, 0.0032), (0.0018, 0.0046), (-0.0006, 0.0046), (-0.0018, 0.0034), (-0.0022, 0)], ['Alu'], cap=False, sharp=45)
on_console('GearPlate', SX_, SY_, 0.0462, 0.0682, 0.010, [(0, 0.0018), (-0.004, 0.0020)], ['Gloss'], sharp=45)
lever(SX_, SY_ + 0.006, boot=False, drop=0.056)
for cx_, cy_ in CUPS:
    r_ = lambda r, d: [(cx_ + r * math.cos(t), cy_ + r * math.sin(t), con(0) + d) for t in np.linspace(0, 2 * math.pi, 49)[:-1]]
    loft('CupRing', [r_(0.0415, 0.0008), r_(0.0415, 0.0032), r_(0.0402, 0.0042), r_(0.0382, 0.0042), r_(0.0372, 0.0030), r_(0.0366, -0.0040)], ['Alu'], sharp=50)
    loft('Cup', [r_(0.0368, -0.0030), r_(0.0350, -0.0420), r_(0.0330, -0.0500), r_(0.0290, -0.0520), r_(0.0005, -0.0520)], ['Plastic'], cap1=True, sharp=50)
r_ = lambda r, d, k=0: [(SX_ + r * (1 + k * 0.014 * (i % 2)) * math.cos(t), 0.1500 + r * (1 + k * 0.014 * (i % 2)) * math.sin(t), con(0) + d) for i, t in enumerate(np.linspace(0, 2 * math.pi, 61)[:-1])]
loft('DialRing', [r_(0.0290, 0.001), r_(0.0290, 0.0026), r_(0.0278, 0.0034), r_(0.0262, 0.0030)], ['Gloss'], sharp=50)
loft('Dial', [r_(0.0252, 0.001, 1), r_(0.0248, 0.0150, 1), r_(0.0244, 0.0162), r_(0.0232, 0.0170), r_(0.0216, 0.0168), r_(0.0210, 0.0158)], ['Alu'], sharp=32)
loft('DialTop', [r_(0.0212, 0.0158), r_(0.0120, 0.0160), r_(0.0005, 0.0160)], ['Gloss'], cap1=True, sharp=60)
decal('car', (SX_, 0.1500, con(0) + 0.0163), 0.0190, up=(0, 1, 0))
for x_, icon in ((0.0360, 'brake'), (0.0820, 'lock')):
    on_console('DialKey', x_, 0.1440, 0.0205, 0.0110, 0.003, [(0.0008, 0.001), (0.0008, 0.0026), (-0.0002, 0.0038), (-0.0040, 0.0040)], ['Gloss'], sharp=45)
    decal(icon, (x_, 0.1440, con(0) + 0.0042), 0.0130, up=(0, 1, 0), lift=0.0005)
on_console('LidEdge', 0, 0.0690, 0.1130, 0.0440, 0.008, [(0.0024, 0.000), (0.0024, 0.0030), (0.0010, 0.0042), (-0.0006, 0.0036)], ['Alu'], cap=False, sharp=45)
on_console('Lid', 0, 0.0690, 0.1128, 0.0438, 0.008, [(0, 0.0010), (-0.0006, 0.0034), (-0.0020, 0.0040)], ['Wood'], sharp=45)
on_console('VeneerLid', 0, 0.0690, 0.1108, 0.0418, 0.006, [(0, 0.0043), (-0.03, 0.0043)], ['Grain'], sharp=45)
AR = []
for z, o in ((0.4000, -0.004), (0.4160, 0.0), (0.4480, 0.002), (0.4660, 0.0015), (0.4760, -0.0050), (0.4800, -0.018), (0.4812, -0.045), (0.4815, -0.100)):
    q = rrect(0.1500 + o, 0.215 + o, max(0.030 + o, 0.003), 8)
    AR.append([(x, y - 0.212, z - 0.0045 * math.exp(-((x / 0.0035) ** 2)) * (z > 0.47)) for x, y in q])
loft('ArmRest', AR, ['Pad'], cap1=True, sharp=70)
q = rrect(0.1492, 0.2142, 0.0295, 10)
stitches('ArmSeam', [(x, y - 0.212, 0.4703) for x, y in np.vstack([q, q[:1]])], (0, 0, 1), high=0.0008)

# ------------------------------------------------------------------ around the dashboard
doors(mats=('Pad', 'Wood', 'Lower'), handle='bar', arm=0.6120, reach=(0.080, 0.094, 0.078), strip=0.0026)
frame(pillar=[(0.775, 1.052, 0.742), (0.742, 0.965, 0.804), (0.690, 0.792, 0.913), (0.632, 0.602, 1.024), (0.585, 0.428, 1.112), (0.565, 0.290, 1.166)], thick=[0.074, 0.060, 0.051, 0.047],
      window=[(0.792, 1.005, 0.780), (0.766, 0.830, 0.888), (0.708, 0.620, 1.014), (0.652, 0.420, 1.120), (0.624, 0.190, 1.176), (0.616, -0.250, 1.184), (0.628, -0.800, 1.164)],
      sail=[(0.792, 1.000, 0.782), (0.792, 0.735, 0.782), (0.783, 0.735, 0.803), (0.758, 0.830, 0.892)],
      behind=[(0.76, -0.56, 0.30), (0.745, -0.57, 0.78), (0.66, -0.60, 1.15)], roof=0.620, inside=(0.0, 0.542, 1.042))
# a grab handle on the pillar of the passenger
gh = curve([(0.7060, 0.872, 0.868), (0.6830, 0.842, 0.866), (0.6640, 0.780, 0.898), (0.6330, 0.672, 0.960), (0.6210, 0.622, 0.996), (0.6330, 0.606, 1.016)], 40)
sweep('Grab', gh, (-0.75, -0.62, 0), super_ellipse(0.0125, 0.0105, 2.4, 20), ['Pad'], sharp=60)
outside(bulge=lambda x: 0.014 * float(sm((abs(x) - 0.40) / 0.10)) * (1 - 0.6 * float(sm((abs(x) - 0.62) / 0.15))), drop=0.030, long=2.20)
below((0.734, 0.352), mats=('SeatMid', 'Seat'), channels=3.5, deep=0.0055, half=0.275, back=(0.262, 0.026), bolster=0.034, wing=0.052, lean=20)
