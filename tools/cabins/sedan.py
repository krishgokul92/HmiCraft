# What only the sedan has: a calm dashboard that runs into a low console. Part of build.py.
upper()
E_ = HW - 0.148
band_part('BandL', -E_, XC - POCKET)
band_part('BandM', XC + POCKET, -0.130)
band_part('BandR', 0.130, E_)
band_part('BandClosed', -0.131, 0.131, WITH)
fills(HW - 0.005)
vent_block('VentLeft', -HW + 0.028, -E_ - 0.0005)
vent_block('VentRight', E_ + 0.0005, HW - 0.028)
vent_block('VentsHigh', -0.1295, 0.1295, hazard=True, parent=WITHOUT)
strip('StripR', XC + POCKET + 0.001, HW - 0.021)
strip('StripL', XC - POCKET - 0.001, -HW + 0.021)
ambient_lines(HW - 0.028)

# ------------------------------------------------------------------ lower part
G = curve([(0.6212, 0.012), (0.6206, 0.0045), (0.6170, 0.0015), (0.600, -0.0065), (0.575, -0.0165), (0.545, -0.0200), (0.510, -0.0110), (0.475, 0.0120), (0.430, 0.052), (0.385, 0.100), (0.345, 0.150)], 80)
TONGUE = curve([(0.6212, 0.012), (0.6206, 0.0045), (0.6170, 0.0015), (0.600, -0.0065), (0.575, -0.0165), (0.545, -0.0205), (0.510, -0.0195), (0.470, -0.0250), (0.435, -0.0420), (0.410, -0.0660), (0.3945, -0.0960), (0.3845, -0.1380), (0.3782, -0.1980), (0.3750, -0.2850)], 100)


HALF, FLANK = 0.176, 0.036  # stations of the part that runs into the console, and of its side
EDGE, FOOT = 0.013, 0.024  # its rounded edge (as on the console) and the soft corner at the dashboard
YM = yl0(0.15) + 0.004


def tongue(z):
    return float(np.interp(-z, -TONGUE[:, 0], TONGUE[:, 1]))


def base(z):
    return float(np.interp(-z, -G[:, 0], G[:, 1]))


def width(g):
    """Half the width of that part on its way from the console to the dashboard."""
    y = YM + g
    return 0.1137 + 0.0623 * float(sm((y - 0.40) / 0.20)) ** 1.5


def half_at(z):
    w = width(tongue(z))
    return w + (HALF - w) * float(sm((z - 0.47) / 0.075))


def low_y(x, z):
    a = base(z)
    c = float(sm((half_at(z) + FLANK - abs(x)) / FLANK))
    if c > 0:
        a += c * (tongue(z) - a)
    return yl0(x) + 0.004 + a


def low_side(q, z):
    """The side, q from its edge (0) to the dashboard (1): how far from the middle, how far forward."""
    t, d = tongue(z), base(z) - tongue(z)
    x0, g0 = half_at(z) + FLANK * q, t + (1 - float(sm(1 - q))) * d
    m = float(sm((d - 0.02) / 0.04))
    if m == 0:
        return x0, g0
    if q <= 0.4:
        f = q / 0.4 * math.pi / 2
        g = tongue(z + EDGE * (1 - math.cos(f)))
        x = width(g) - EDGE + EDGE * math.sin(f)
    else:
        a, b = tongue(z + EDGE), base(z) - FOOT
        f = max(0.0, (q - 0.65) / 0.35) * math.pi / 2
        g = a + (b - a) * min(1.0, (q - 0.4) / 0.25) + FOOT * math.sin(f)
        x = width(min(g, b)) + FOOT * (1 - math.cos(f))
    return x0 + (x - x0) * m, g0 + (g - g0) * m


ZS = np.array(sorted(set([0.6212, 0.6206, 0.6170, 0.607, 0.600, 0.590, 0.575, 0.560, 0.545, 0.525, 0.515, 0.505, 0.495, 0.485, 0.475, 0.465, 0.455, 0.445, 0.435, 0.425, 0.415, 0.408, 0.401, 0.395, 0.390, 0.386, 0.3825, 0.380, 0.3788, 0.3776, 0.3767, 0.3760, 0.3751, 0.3740, 0.3727, 0.3710, 0.3690, 0.3665, 0.3635, 0.360, 0.353, 0.345])))[::-1]
TS = (0.6212 - ZS) / (0.6212 - 0.345)


def tz(z):
    return (0.6212 - z) / (0.6212 - 0.345)


HX = 0.145  # openings in the middle: controls and shelf
SX, SZ0, SZ1 = 0.112, 0.425, 0.505


def hole(x, t):
    if abs(x) < HX and tz(0.607) < t < tz(0.525):
        return True
    return abs(x) < SX and tz(SZ1) < t < tz(SZ0)


def low(s, t):
    zt = notch(s)
    z = zt + (0.345 - zt) * t
    a = abs(s)
    if a < HALF:
        # the lines of the grid follow the side, but not the openings above it
        s0 = float(np.interp(-z, [-0.525, -0.505, -0.425, -0.41, -0.378], [HX, SX, SX, 0.06, 0.0]))
        x, g = a + (low_side(0, z)[0] - HALF) * float(sm((a - s0) / (HALF - s0))), tongue(z)
    elif a <= HALF + FLANK:
        x, g = low_side((a - HALF) / FLANK, z)
    else:
        x, g = a + (low_side(1, z)[0] - HALF - FLANK) * float(sm((0.34 - a) / (0.34 - HALF - FLANK))), base(z)
    return (math.copysign(x, s), yl0(x) + 0.004 + g, z)


side = [0, 0.04, 0.08, 0.13, 0.18, 0.23, 0.28, 0.34] + np.linspace(0.4, 0.65, 27).tolist() + [0.7, 0.75, 0.8, 0.86, 0.93, 1]
lx = stations(-0.735, 0.735, 0.017, [-HX, HX, -SX, SX] + [s * v for s in (-1, 1) for v in [HALF + FLANK * q for q in side] + np.arange(0.1185, 0.175, 0.0065).tolist()] + np.linspace(XC - POCKET - 0.0016, XC - POCKET + RB, 16).tolist() + np.linspace(XC + POCKET - RB, XC + POCKET + 0.0016, 16).tolist())
dl = grid('DashLower', low, lx, TS, ['Lower'], skip=hole, sharp=60)
# it ends on the console in a straight joint, a millimeter above it
bm = bmesh.new()
bm.from_mesh(dl.data)
bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0.345, 0), plane_no=(0, 1, 0), clear_inner=True)
bm.to_mesh(dl.data)
bm.free()
# panel gaps: knee panel, glove box
gb = resample(np.vstack([(lambda q: np.vstack([q, q[:2]]))(closed([(0.226, 0.4980), (0.690, 0.4980), (0.676, 0.372), (0.246, 0.372)], [0.016, 0.016, 0.02, 0.02], 8))]), 0.008)
ribbon('GloveGap', low_line(gb), (0, -1, -0.15), 0.0017, 'Gap', 0.0004)
kb = resample(fillet([(-0.690, 0.5450), (-0.590, 0.5450), (-0.560, 0.5200), (-0.170, 0.5200)], [0, 0.03, 0.03, 0], 8), 0.008)
ribbon('KneeGap', low_line(kb), (0, -1, 0), 0.0015, 'Gap', 0.0004)


on_low('GloveHandle', 0.445, 0.452, 0.052, 0.0095, 0.006, [(0.0016, 0.0003), (0.0004, 0.0012), (-0.0006, 0.0004), (-0.0022, -0.0050)], ['Lower'], sharp=50)
on_low('PanelKnobs', 0, 0.566, HX, 0.041, 0.010, FACE, ['Band'], sharp=50, parent=WITHOUT)


for i, x in enumerate((-0.090, 0.0, 0.090)):
    k_ = knob(f'Knob{i}', x, 0.566, WITHOUT)
    if i == 0:
        decal('arc', (0, -0.0157, 0), 0.030, parent=k_)
        decal('arc2', (0, -0.0157, 0), 0.030, parent=k_)
        decal('temperature', (0, -0.0157, 0), 0.0115, parent=k_)
    else:
        decal(['fan', 'air'][i - 1], (0, -0.0157, 0), 0.0175, parent=k_)

# shelf under the controls
sh = []
zc, hb = (SZ0 + SZ1) / 2, (SZ1 - SZ0) / 2
for o, d in ((0.0050, -0.004), (0.0050, 0.0010), (0.0040, 0.0024), (0.0022, 0.0026), (0.0, 0.0010)):
    q = rrect(SX + o, hb + o, 0.014 + o, 6, 6)
    sh.append([(x, low_y(x, z + zc) - d, z + zc) for x, z in q])
for yy in (0.66, 0.735):
    q = rrect(SX - 0.004, hb - 0.004, 0.012, 6, 6)
    sh.append([(x, yy, z + zc) for x, z in q])
loft('Shelf', sh, ['Plastic'], cap1=True, sharp=45)
corners('ShelfCorner', -SX - 0.0005, SX + 0.0005, SZ0 - 0.0005, SZ1 + 0.0005, lambda x, z: (x, low_y(x, z) + 0.003, z))
grid('ShelfMat', lambda x, y: (x, y, SZ0 + 0.0062 + 0.0006 * math.sin(x * 900)), np.linspace(-SX + 0.012, SX - 0.012, 70), [0.625, 0.728], ['Band'], sharp=80)
housing()
steering_wheel()
column()

# ------------------------------------------------------------------ console
con = lambda y: 0.3748
sec = []
for y in np.linspace(0.360, -0.42, 30):
    w = 0.1125 + 0.003 * float(sm((0.36 - y) / 0.4))
    half = fillet([(w * 0.90, 0.01), (w * 0.975, 0.27), (w, 0.3748), (w - 0.05, 0.3748)], [0, 0.10, 0.013, 0], 7)
    sec.append([(x, y, q) for x, q in half] + [(-x, y, q) for x, q in half[::-1]])
loft('Console', sec, ['Lower'], closed=False, sharp=60)


# its side walls go on below the dashboard, down to the floor (one piece, so that both show their outside)
def nose_x(y, z):
    side = 0.1125 * float(np.interp(z, [0.01, 0.27, 0.3748], [0.90, 0.975, 1.0]))
    return side + (width(y - YM) - 0.1137) * float(sm((z - 0.16) / 0.20)) - 0.0032 * float(sm((y - 0.375) / 0.05) * sm((z - 0.20) / 0.10))


nz = [0.364, 0.345, 0.325, 0.305, 0.285, 0.27, 0.25, 0.225, 0.20, 0.17, 0.13, 0.08, 0.04, 0.004]
loft('ConsoleNose', [[(-nose_x(y, z), y, z) for z in nz] + [(nose_x(y, z), y, z) for z in nz[::-1]] for y in np.linspace(0.3595, 0.80, 36)], ['Lower'], closed=False, sharp=60)

GY = 0.262
on_console('TopEdge', 0, 0.170, 0.0935, 0.198, 0.030, [(0.0022, -0.002), (0.0022, 0.0010), (0.0014, 0.0017), (0.0004, 0.0017), (-0.0002, 0.0012)], ['Alu'], n=10, cap=False, sharp=45)
on_console('TopPlate', 0, 0.170, 0.0935, 0.198, 0.030, [(-0.0001, 0.0006), (-0.0001, 0.0013), (-0.0010, 0.0016)], ['Band'], n=10, sharp=60)
on_console('GearFrame', 0, GY, 0.058, 0.088, 0.016, [(0.004, -0.001), (0.004, 0.0022), (0.0028, 0.0036), (0.0005, 0.0036), (-0.0012, 0.0026), (-0.0018, -0.002)], ['Alu'], cap=False, sharp=45)
on_console('GearPlate', 0, GY, 0.056, 0.086, 0.014, [(0, 0.0008), (-0.004, 0.0010)], ['Gloss'], sharp=45)
lever(0.0, GY)
# keys beside and behind the selector
decal('brake', (0.0, 0.135, con(0) + 0.0040), 0.0135, up=(0, 1, 0), lift=0.0005)
on_console('BrakeKey', 0.0, 0.135, 0.026, 0.013, 0.004, [(0.0012, 0.001), (0.0012, 0.0022), (0, 0.0032), (-0.0012, 0.0040), (-0.005, 0.0040)], ['Gloss'], sharp=45)
on_console('BrakeGap', 0.0, 0.135, 0.0285, 0.0155, 0.005, [(0, 0.0019), (-0.003, 0.0019)], ['Gap'], cap=False)
# lid over the cup holders
on_console('CupLid', 0.0, 0.040, 0.078, 0.062, 0.010, [(0.0012, 0.001), (0.0, 0.0030), (-0.0014, 0.0036)], ['Gloss'], sharp=45)
on_console('CupGap', 0.0, 0.040, 0.0805, 0.0645, 0.011, [(0, 0.0019), (-0.004, 0.0019)], ['Gap'], cap=False)
# arm rest
AR = []
for z, o in ((0.3700, -0.004), (0.3800, 0.0), (0.4120, 0.002), (0.4300, 0.0015), (0.4385, -0.0045), (0.4420, -0.016), (0.4430, -0.045), (0.4432, -0.078)):
    q = rrect(0.094 + o, 0.180 + o, max(0.026 + o, 0.003), 8)
    AR.append([(x, y - 0.215, z + 0.004 * (1 - (x / 0.1) ** 2) * (z > 0.435)) for x, y in q])
loft('ArmRest', AR, ['Pad'], cap1=True, sharp=70)
q = rrect(0.0935, 0.1795, 0.0255, 10)
stitches('ArmSeam', [(x, y - 0.215, 0.4335) for x, y in np.vstack([q, q[:1]])], (0, 0, 1), high=0.0008)

# ------------------------------------------------------------------ below the center screen
tablet()
# flat vents and a climate bar in place of the knobs
on_low('PanelClimate', 0, 0.566, HX, 0.041, 0.010, FACE[:3] + [(-0.0015, 0.0025), (-0.0040, 0.0022), (-0.0050, 0.0008), (-0.0052, -0.0060)], ['Band'], sharp=50, fill=False, parent=WITH)
for z0_, z1_ in ((0.5650, 0.5790), (0.5995, 0.6100)):  # nothing shows between vents, bar and panel
    grid('ClimateFill', lambda x, z: (x, low_y(x, z) + 0.0030, z), np.linspace(-0.1415, 0.1415, 9), [z0_, z1_], ['Band'], parent=WITH)
mesh('ClimateSide', [(s * x, low_y(x, z) + 0.0045, z) for s in (-1, 1) for x, z in ((0.1385, 0.560), (0.152, 0.560), (0.152, 0.612), (0.1385, 0.612))], [(0, 1, 2, 3), (4, 5, 6, 7)], ['Dark'], smooth=False, parent=WITH, fix=False)
vent_block('VentsLow', -0.1385, 0.1385, hazard=True, z=0.5885, h=0.0142, parent=WITH, y=low_y(0, 0.5885) + 0.0008, lean=21)
on_low('ClimateBar', 0, 0.5490, 0.1385, 0.0205, 0.004, [(0.0010, -0.0040), (0.0010, 0.0004), (0.0002, 0.0014), (-0.0012, 0.0019)], ['Gloss'], sharp=50, parent=WITH)
for icon, x, k in (('chevronLeft', -0.128, 0.0100), ('temperature', -0.112, 0.0120), ('chevronRight', -0.096, 0.0100), ('seat', -0.066, 0.0130), ('front', -0.036, 0.0130), ('fan', 0.0, 0.0140), ('rear', 0.036, 0.0130), ('seat', 0.066, 0.0130), ('chevronLeft', 0.096, 0.0100), ('temperature', 0.112, 0.0120), ('chevronRight', 0.128, 0.0100)):
    z = 0.5490
    decal(icon, (x, low_y(x, z) - 0.0020, z), k, up=(0, low_y(x, z + 0.004) - low_y(x, z - 0.004), 0.008), parent=WITH, lift=0.0004)

# ------------------------------------------------------------------ around the dashboard
doors()
frame()
outside()
below()
