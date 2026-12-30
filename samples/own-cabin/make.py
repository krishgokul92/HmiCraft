"""An example of a cabin model of one's own for the in-vehicle view of HmiCraft: a delivery van.

  blender -b --factory-startup -P make.py -- van.glb

What HmiCraft looks for are the names: ClusterDisplay and CenterDisplay are flat surfaces of the size of the
visible area, DriverEye and PassengerEye are empty objects where the eyes are. Everything else is up to you.
Units are meters; the driver may look along any axis.
"""
import bpy, math, sys
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
C = bpy.context
DRIVER, EYE = -0.44, Vector((-0.44, 0.0, 1.50))  # x to the right, y forward, z up from the floor
MATS = {}


def mat(name, color, rough=0.75, metal=0.0):
    if name not in MATS:
        m = MATS[name] = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes['Principled BSDF'].inputs
        b['Base Color'].default_value, b['Roughness'].default_value, b['Metallic'].default_value = (*color, 1), rough, metal
    return MATS[name]


TOP = mat('Top', (0.035, 0.037, 0.040), 0.85)
LOW = mat('Lower', (0.17, 0.175, 0.18), 0.8)
BLACK = mat('Black', (0.012, 0.012, 0.013), 0.35)
CLOTH = mat('Cloth', (0.06, 0.075, 0.09), 0.95)
LINER = mat('Liner', (0.42, 0.42, 0.40), 0.95)
RUBBER = mat('Rubber', (0.02, 0.02, 0.021), 0.9)
ACCENT = mat('Accent', (0.62, 0.17, 0.02), 0.5)
STEEL = mat('Steel', (0.55, 0.55, 0.56), 0.35, 1.0)


def add(name, me, material, at=(0, 0, 0), turn=(0, 0, 0), bevel=0.0, parent=None, steps=3):
    o = bpy.data.objects.new(name, me)
    C.scene.collection.objects.link(o)
    o.location, o.rotation_euler, o.parent = at, [math.radians(a) for a in turn], parent
    me.materials.append(material)
    if bevel:
        m = o.modifiers.new('Bevel', 'BEVEL')
        m.width, m.segments, m.limit_method = bevel, steps, 'ANGLE'
    for p in me.polygons:
        p.use_smooth = True
    m = o.modifiers.new('Normals', 'WEIGHTED_NORMAL')
    m.keep_sharp = True
    return o


def box(name, size, material, at, turn=(0, 0, 0), bevel=0.01, parent=None):
    x, y, z = (s / 2 for s in size)
    me = bpy.data.meshes.new(name)
    v = [(a, b, c) for a in (-x, x) for b in (-y, y) for c in (-z, z)]
    me.from_pydata(v, [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
    return add(name, me, material, at, turn, bevel, parent)


def along(name, outline, x0, x1, material, bevel=0.012):
    """An outline (y, z), counterclockwise, from side to side of the van."""
    n = len(outline)
    me = bpy.data.meshes.new(name)
    v = [(x, y, z) for x in (x0, x1) for y, z in outline]
    f = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)] + [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
    me.from_pydata(v, [], f)
    me.validate()
    import bmesh
    b = bmesh.new()
    b.from_mesh(me)
    bmesh.ops.recalc_face_normals(b, faces=b.faces)
    b.to_mesh(me)
    b.free()
    return add(name, me, material, bevel=bevel)


def ring(name, radius, rim, material, at, turn, parent=None, a=72, b=20):
    me = bpy.data.meshes.new(name)
    v, f = [], []
    for i in range(a):
        t = 2 * math.pi * i / a
        for j in range(b):
            u = 2 * math.pi * j / b
            r = radius + rim * math.cos(u)
            v.append((r * math.cos(t), rim * math.sin(u), r * math.sin(t)))
            f.append((i * b + j, i * b + (j + 1) % b, (i + 1) % a * b + (j + 1) % b, (i + 1) % a * b + j))
    me.from_pydata(v, [], f)
    return add(name, me, material, at, turn, 0, parent)


def display(name, width, height, at, tilt, turn=0.0, frame=0.012):
    """A flat surface of the visible area in a black housing."""
    r = (-tilt, 0, turn)
    x, z = width / 2, height / 2
    me = bpy.data.meshes.new(name)
    me.from_pydata([(-x, 0, -z), (x, 0, -z), (x, 0, z), (-x, 0, z)], [], [(0, 1, 2, 3)])
    o = add(name, me, mat('Screen', (0, 0, 0), 0.1), at, r)
    o.modifiers.clear()
    d = 0.026
    back = o.matrix_basis @ Vector((0, d / 2 + 0.0008, 0))
    box(name + 'Housing', (width + 2 * frame, d, height + 2 * frame), BLACK, back, r, 0.007)
    return o


# body
box('Floor', (1.9, 2.6, 0.04), RUBBER, (0, -0.2, -0.02), bevel=0)
box('Roof', (1.86, 2.4, 0.05), LINER, (0, -0.55, 2.02), bevel=0.02)
box('Header', (1.80, 0.16, 0.09), LINER, (0, 0.62, 1.965), (18, 0, 0), 0.03)
box('Shelf', (1.60, 0.30, 0.03), TOP, (0, 0.40, 1.86), (6, 0, 0), 0.012)
for s in (-1, 1):
    box('Pillar', (0.085, 0.13, 1.22), LINER, (s * 0.895, 0.985, 1.545), (39, 0, 0), 0.03)
    box('PillarB', (0.10, 0.16, 2.0), LINER, (s * 0.92, -0.42, 1.0), bevel=0.03)
    along('Door', [(1.28, 0.05), (1.28, 1.02), (0.62, 1.10), (-0.36, 1.12), (-0.36, 0.05)], s * 0.90, s * 0.99, LOW, 0.02)
    box('Sill', (0.13, 1.60, 0.05), TOP, (s * 0.905, 0.44, 1.095), (-2.8, 0, 0), 0.02)
    box('ArmRest', (0.09, 0.52, 0.07), TOP, (s * 0.86, 0.12, 0.90), bevel=0.025)
    box('Handle', (0.03, 0.15, 0.03), ACCENT, (s * 0.875, 0.50, 0.97), bevel=0.01)
    box('MirrorArm', (0.22, 0.04, 0.05), BLACK, (s * 1.05, 0.92, 1.20), bevel=0.012)
    box('Mirror', (0.21, 0.07, 0.34), BLACK, (s * 1.17, 0.90, 1.36), (0, 0, s * -14), 0.035)
    box('MirrorGlass', (0.18, 0.004, 0.30), mat('Glass', (0.85, 0.88, 0.9), 0.03, 1.0), (s * 1.162, 0.862, 1.36), (0, 0, s * -14), 0)

box('Firewall', (1.80, 0.04, 1.10), RUBBER, (0, 1.30, 0.55), bevel=0)

# dashboard: a wide top with a tray, the lower part, a bright line
along('Dash', [(1.36, 1.10), (0.86, 1.14), (0.72, 1.10), (0.695, 1.02), (0.76, 0.93), (1.36, 0.93)], -0.90, 0.90, TOP, 0.022)
along('DashLow', [(1.36, 0.92), (0.77, 0.92), (0.80, 0.78), (0.98, 0.60), (1.36, 0.50)], -0.90, 0.90, LOW, 0.022)
box('Line', (1.78, 0.012, 0.010), ACCENT, (0, 0.752, 0.927), bevel=0.003)
along('Tower', [(1.20, 1.00), (0.73, 0.99), (0.70, 0.90), (0.735, 0.62), (0.86, 0.02), (1.20, 0.02)], -0.17, 0.17, TOP, 0.02)
for x in (-0.80, 0.24, 0.80):
    box('Vent', (0.15, 0.03, 0.075), BLACK, (x, 0.712, 1.052), (-14, 0, 0), 0.012)
    for k in range(4):
        box('Slat', (0.135, 0.006, 0.004), STEEL if k == 1 else TOP, (x, 0.6965 + 0.004 * k, 1.030 + 0.015 * k), (-14, 0, 0), 0.0015)
box('Keys', (0.27, 0.02, 0.045), BLACK, (0, 0.698, 0.865), (6, 0, 0), 0.008)
for k in range(6):
    box('Key', (0.036, 0.012, 0.03), TOP, (-0.105 + 0.042 * k, 0.690, 0.865), (6, 0, 0), 0.005)
box('Pocket', (0.26, 0.05, 0.09), BLACK, (0, 0.715, 0.76), (12, 0, 0), 0.015)
box('Glove', (0.50, 0.02, 0.14), TOP, (0.55, 0.762, 0.845), (10, 0, 0), 0.012)
bpy.ops.mesh.primitive_cone_add(vertices=40, radius1=0.045, radius2=0.018, depth=0.12, location=(0.02, 0.655, 0.93), rotation=(math.radians(35), 0, 0))
C.object.name = 'GearBoot'
C.object.data.materials.append(RUBBER)
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.030, location=(0.02, 0.600, 1.015))
C.object.name, C.object.scale = 'GearKnob', (0.85, 0.85, 1.25)
C.object.data.materials.append(BLACK)
bpy.ops.object.shade_smooth()

# displays: 10.25 inches behind the wheel, 13.3 inches on the tower
display('ClusterDisplay', 0.2438, 0.0914, (DRIVER, 0.772, 1.190), 24)
along('Hood', [(1.00, 1.12), (1.00, 1.19), (0.90, 1.247), (0.775, 1.262), (0.765, 1.250), (0.83, 1.235), (0.83, 1.12)], DRIVER - 0.155, DRIVER + 0.155, TOP, 0.008)
display('CenterDisplay', 0.2945, 0.1657, (0.02, 0.655, 1.195), 14, -9)
box('Foot', (0.14, 0.06, 0.12), TOP, (0.02, 0.735, 1.110), (-12, 0, 0), 0.015)

# steering wheel, flat as in a van
wheel = bpy.data.objects.new('SteeringWheel', None)
C.scene.collection.objects.link(wheel)
wheel.location, wheel.rotation_euler = (DRIVER, 0.415, 1.055), (math.radians(-46), 0, 0)
ring('Rim', 0.190, 0.0165, BLACK, (0, 0, 0), (0, 0, 0), wheel)
box('Hub', (0.15, 0.05, 0.12), TOP, (0, 0.022, 0), bevel=0.022, parent=wheel)
for s in (-1, 1):
    box('Spoke', (0.12, 0.018, 0.034), BLACK, (s * 0.125, 0.012, 0.012), bevel=0.007, parent=wheel)
    box('SpokeKeys', (0.055, 0.010, 0.026), LOW, (s * 0.115, 0.0015, 0.012), bevel=0.004, parent=wheel)
    box('Stalk', (0.15, 0.022, 0.022), BLACK, (s * 0.12, 0.085, 0.02), bevel=0.009, parent=wheel)
box('SpokeLow', (0.040, 0.018, 0.13), BLACK, (0, 0.012, -0.115), bevel=0.007, parent=wheel)
box('Column', (0.11, 0.36, 0.10), TOP, (0, 0.235, 0.0), bevel=0.025, parent=wheel)

# seats
for x in (DRIVER, 0.46):
    box('Cushion', (0.52, 0.52, 0.16), CLOTH, (x, -0.06, 0.60), (6, 0, 0), 0.055)
    box('Back', (0.50, 0.14, 0.72), CLOTH, (x, -0.36, 1.02), (-14, 0, 0), 0.055)
    box('Head', (0.27, 0.10, 0.18), CLOTH, (x, -0.50, 1.50), (-10, 0, 0), 0.045)
    box('Base', (0.40, 0.42, 0.50), RUBBER, (x, -0.08, 0.27), bevel=0.02)
    box('SeatLine', (0.012, 0.50, 0.006), ACCENT, (x + 0.17, -0.06, 0.679), (6, 0, 0), 0.002)

# the eyes
for name, at in (('DriverEye', EYE), ('PassengerEye', Vector((0.46, 0.0, 1.50)))):
    o = bpy.data.objects.new(name, None)
    C.scene.collection.objects.link(o)
    o.location, o.empty_display_size = at, 0.05

bpy.ops.export_scene.gltf(filepath=sys.argv[sys.argv.index('--') + 1], export_format='GLB', export_yup=True, export_apply=True, export_animations=False, export_cameras=False, export_lights=False, export_texcoords=False)
