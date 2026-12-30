"""A quick picture of a cabin with Blender.

  look.py -- '{"src": "sedan.blend", "out": "a.png", "seat": "driver", "mode": "day", "width": 1200,
    "samples": 40, "ic": "7", "icImage": "a.png", "center": null, "centerImage": null}'
"""
import bpy, json, math, os, sys
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cars import N
from fit import CYCLE, PANELS, fit
J = json.loads(sys.argv[sys.argv.index('--') + 1])
seat, mode = J['seat'], J.get('mode', 'day')
bpy.ops.wm.open_mainfile(filepath=J['src'])
S = bpy.context.scene
S.render.engine = 'CYCLES'
c = bpy.context.preferences.addons['cycles'].preferences
c.compute_device_type = 'OPTIX'
c.get_devices()
for d in c.devices:
    d.use = d.type == 'OPTIX'
S.cycles.device = 'GPU'
MOOD = 'night' if mode == 'night' else 'day'
exec(open(os.path.join(HERE, 'sky.py'), encoding='utf-8').read())
if CYCLE and MOOD == 'day':  # out in the open, with a clear sun from behind on the left
    bg.inputs[1].default_value = 0.95
    sun.data.energy, sun.data.angle = 3.4, math.radians(2.5)
    sun.rotation_euler = (math.radians(42), 0, math.radians(-38))
D, C_ = N['driver'], N['cluster']
EY, EZ = D['eye']
look = lambda who: ((N[who]['x'], *N[who]['eye']), N['look'][who]['to'], N['look'][who]['fov'])
VIEWS = {'driver': look('driver'), 'passenger': look('passenger')}
if CYCLE:
    G_ = N['grip']['center']
    VIEWS |= {'cluster': ((0, EY, EZ), (0, C_['y'], C_['z']), 24), 'left': ((-0.10, EY + 0.02, EZ - 0.08), (-G_[0] + 0.05, G_[1] + 0.03, G_[2] + 0.02), 34), 'right': ((0.10, EY + 0.02, EZ - 0.08), (G_[0] - 0.05, G_[1] + 0.03, G_[2] + 0.02), 34),
              'middle': ((0, EY + 0.05, EZ - 0.06), (0, C_['y'] - 0.10, C_['z'] - 0.06), 36), 'down': ((0, EY, EZ), (0, 0.24, 0.98), 46), 'far': ((-1.5, -1.3, 1.75), (0, 0.25, 0.75), 42), 'side': ((-2.6, 0.2, 1.0), (0, 0.2, 0.75), 36), 'mirror': ((0, EY, EZ), N['mirror']['at'], 16)}
    if 'body' in N:  # three wheels: larger, and with a roof
        VIEWS |= {'far': ((-2.7, 3.3, 1.70), (0, -0.05, 0.93), 34), 'side': ((-5.2, -0.27, 1.05), (0, -0.27, 0.92), 26), 'back': ((-2.9, -4.0, 1.95), (0, -0.40, 0.95), 32), 'up': ((0, EY, EZ), (0.10, 0.62, 1.80), 60),
                  'bench': ((0, 0.30, 1.62), (0.06, -1.20, 0.98), 62), 'dash': ((0, 0.10, 1.50), (0, 0.66, 1.08), 44)}
else:
    VIEWS |= {'cluster': ((D['x'], EY, EZ), (D['x'], C_['y'], C_['z'] + 0.017), 26),
              'wheel': ((D['x'], EY - 0.05, EZ - 0.02), (D['x'], N['wheel']['y'], N['wheel']['z']), 50), 'middle': ((-0.2, EY + 0.05, EZ - 0.03), (0.0, EY + 0.60, EZ - 0.30), 42),
              'door': ((-0.10, EY + 0.02, EZ - 0.02), (-N['halfWidth'], EY + 0.42, EZ - 0.26), 52), 'top': ((D['x'], 0.25, 1.10), (D['x'], 0.66, 0.66), 45),
              'console': ((0.30, EY - 0.05, EZ - 0.02), (0.0, 0.25, 0.42), 48)}
at, to, fov = J['view'] if 'view' in J else VIEWS[seat]
cam = bpy.data.objects.new('Eye', bpy.data.cameras.new('Eye'))
S.collection.objects.link(cam)
cam.location = at
cam.rotation_euler = (Vector(to) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
cam.data.sensor_fit = 'VERTICAL'
cam.data.angle = math.radians(fov)
cam.data.clip_start = 0.02
S.camera = cam
O = bpy.data.objects


def hide(root):
    for o in [root, *root.children_recursive]:
        o.hide_render = True


def screen(name, image, size, light):
    move, scale = fit(name[:-6], PANELS[size])
    o, r = O[name], O[name[:-6] + 'Rig']
    o.scale = (o.scale[0] * scale[0], 1, o.scale[2] * scale[1])
    for b, (x, z) in move.items():
        q = r.pose.bones[b]
        q.matrix = Matrix.Translation((x, 0, z)) @ q.bone.matrix_local
    m = bpy.data.materials.new('Hmi')
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    t = m.node_tree.nodes.new('ShaderNodeTexImage')
    t.image = bpy.data.images.load(image)
    b.inputs['Base Color'].default_value = (0, 0, 0, 1)
    b.inputs['Roughness'].default_value = 0.14
    m.node_tree.links.new(t.outputs[0], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = light
    o.data.materials.clear()
    o.data.materials.append(m)


SC = 0.32 if mode == 'night' else 1.9 if CYCLE else 1.3
screen('IcScreen', J['icImage'], J['ic'], SC)
if J.get('center'):
    hide(O['WithoutCenter'])
    screen('IviScreen', J['centerImage'], J['center'], SC)
else:
    hide(O['WithCenter'])
for o in O:
    if o.name.startswith('MarksR'):
        o.hide_render = True
if CYCLE and not STREET:  # a road to stand on, for pictures of the shape
    def flat(name, x, y, a, b, z, color):
        me = bpy.data.meshes.new(name)
        me.from_pydata([(x - a, y - b, z), (x + a, y - b, z), (x + a, y + b, z), (x - a, y + b, z)], [], [(0, 1, 2, 3)])
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*color, 1)
        m.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.9
        me.materials.append(m)
        S.collection.objects.link(bpy.data.objects.new('Street' + name, me))

    flat('Ground', 0, 0, 200, 200, -0.004, (0.20, 0.19, 0.17))
    flat('Road', 1.2, 0, 3.6, 200, -0.002, (0.115, 0.115, 0.120))
    for x in (-2.2, 4.6):
        flat('Edge', x, 0, 0.06, 200, 0, (0.75, 0.75, 0.75))
    for i in range(-3, 24):
        flat('Line', 1.2, 3 + 9 * i, 0.06, 1.5, 0, (0.75, 0.75, 0.75))
OUT = os.path.join(HERE, '../../native/out/cabins').replace('\\', '/')
for name, file, size in (('Grain', 'wood', (0.6, 0.15)), ('Weave', 'weave', (0.04, 0.04))):  # patterns over a material
    k = bpy.data.materials.get(name)
    if k is None:
        continue
    q, b = k.node_tree, k.node_tree.nodes['Principled BSDF']
    c, v, t = q.nodes.new('ShaderNodeTexCoord'), q.nodes.new('ShaderNodeMapping'), q.nodes.new('ShaderNodeTexImage')
    v.inputs['Scale'].default_value = (1 / size[0], 1 / size[0], 1 / size[1])
    v.inputs['Rotation'].default_value = (0, 0, 0)
    t.image = bpy.data.images.load(f'{OUT}/{file}.png')
    x = q.nodes.new('ShaderNodeVectorMath')
    x.operation = 'ADD'
    sep, com = q.nodes.new('ShaderNodeSeparateXYZ'), q.nodes.new('ShaderNodeCombineXYZ')
    q.links.new(c.outputs['Object'], v.inputs[0])
    q.links.new(v.outputs[0], sep.inputs[0])
    add = q.nodes.new('ShaderNodeMath')
    q.links.new(sep.outputs[0], add.inputs[0])
    q.links.new(sep.outputs[1], add.inputs[1])
    q.links.new(add.outputs[0], com.inputs[0])
    q.links.new(sep.outputs[2], com.inputs[1])
    q.links.new(com.outputs[0], t.inputs[0])
    q.links.new(t.outputs[1], b.inputs['Alpha'])
k = bpy.data.materials['Mark'].node_tree
t = k.nodes.new('ShaderNodeTexImage')
t.image = bpy.data.images.load(f'{OUT}/' + ('icons-cycle.png' if CYCLE else 'icons.png'))
b = k.nodes['Principled BSDF']
k.links.new(t.outputs[0], b.inputs['Base Color'])
k.links.new(t.outputs[1], b.inputs['Alpha'])
if mode == 'clay':
    m = bpy.data.materials.new('Clay')
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*(3 * [0.24 if CYCLE else 0.42]), 1)
    b.inputs['Roughness'].default_value = 0.55
    for o in bpy.data.objects:
        if o.type == 'MESH' and not o.name.startswith('Street') and not o.name.startswith(('Marks', 'Veneer', 'IcScreen', 'IviScreen')):
            for i, s in enumerate(o.material_slots):
                if s.material and s.material.name not in ('Gap',):
                    s.material = m
S.render.resolution_x = width = J.get('width', 1200)
S.render.resolution_y = width * 9 // 16
S.cycles.samples = J.get('samples', 40)
S.cycles.use_denoising = True
S.cycles.denoiser = 'OPTIX'
S.cycles.max_bounces = 6
S.view_settings.view_transform = 'AgX'
S.view_settings.exposure = {'clay': 0.10, 'night': 2.2}.get(mode, 0.15 if CYCLE else 0.55)
if mode == 'night':
    shine(bpy.data.materials['Ambient'], 1.2, J.get('ambient', (1, 0.42, 0.14)))
S.render.filepath = J['out']
bpy.ops.render.render(write_still=True)
