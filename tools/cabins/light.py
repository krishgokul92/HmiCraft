"""Calculates the light of a cabin without its colors, and what its shiny parts mirror.

  light.py -- <prepared.blend> <out folder> <mood> <samples> [group,group…]
"""
import bpy, json, math, os, sys, time
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cars import CYCLE, N, ROOFED
a = sys.argv[sys.argv.index('--') + 1 :]
src, folder, mood, samples = a[0], a[1], a[2], int(a[3])
only = a[4].split(',') if len(a) > 4 else None
SIZE = {'Body': 2048, 'Cluster': 512} if CYCLE else {'Body': 2048, 'Cluster': 2048, 'Wheel_': 1024, 'With': 1024, 'Without': 1024, 'Center': 256}
bpy.ops.wm.open_mainfile(filepath=src)
S, O = bpy.context.scene, bpy.data.objects
S.render.engine = 'CYCLES'
c = bpy.context.preferences.addons['cycles'].preferences
c.compute_device_type = 'OPTIX'
c.get_devices()
for d in c.devices:
    d.use = d.type == 'OPTIX'
S.cycles.device = 'GPU'
MOOD = mood
exec(open(os.path.join(HERE, 'sky.py'), encoding='utf-8').read())
t0 = time.time()


def show(root, on):
    for o in [O[root], *O[root].children_recursive]:
        o.hide_render = not on or o.name.startswith('Marks')


def denoise(px, n):
    rgba = np.ones((n * n, 4), np.float32)
    rgba[:, :3] = px.reshape(-1, 3)
    im = bpy.data.images.new('dn', n, n, float_buffer=True, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(rgba.ravel())
    im.pack()
    sc = bpy.data.scenes.new('Denoise')
    sc.use_nodes = True
    sc.view_settings.view_transform = 'Raw'
    nt = sc.node_tree
    nt.nodes.clear()
    i, dn, f = nt.nodes.new('CompositorNodeImage'), nt.nodes.new('CompositorNodeDenoise'), nt.nodes.new('CompositorNodeOutputFile')
    i.image = im
    dn.use_hdr = True
    f.base_path = folder
    f.format.file_format = 'OPEN_EXR'
    f.format.color_depth = '32'
    f.file_slots[0].path = 'dn_'
    nt.links.new(i.outputs[0], dn.inputs[0])
    nt.links.new(dn.outputs[0], f.inputs[0])
    sc.render.resolution_x = sc.render.resolution_y = n
    sc.render.resolution_percentage = 100
    sc.render.engine = 'BLENDER_WORKBENCH'
    for v in sc.view_layers:
        v.use = False
    bpy.ops.render.render(scene=sc.name)
    p = os.path.join(folder, 'dn_%04d.exr' % sc.frame_current)
    r = bpy.data.images.load(p)
    r.colorspace_settings.name = 'Non-Color'
    q = np.empty(n * n * 4, np.float32)
    r.pixels.foreach_get(q)
    for x in (r, im):
        bpy.data.images.remove(x)
    bpy.data.scenes.remove(sc)
    os.remove(p)
    return q.reshape(n, n, 4)[..., :3]


for o in O:  # pictograms, stitches and patterns would throw shadows on what they lie on
    if o.name.startswith('Marks') or o.name.endswith(('Seams', 'Layers')):
        o.hide_render = True
for g, n in SIZE.items():
    if g not in O or (only and g not in only):
        continue
    o = O[g]
    show('WithCenter', g in ('With', 'Center') or mood == 'glowIvi')
    show('WithoutCenter', g == 'Without')
    if mood == 'glowIvi' and g == 'Without':
        continue
    o.data.uv_layers.active = o.data.uv_layers['light']
    for name, k in (('light', n), ('open', min(n, 1024)))[: 2 if mood == 'day' else 1]:
        im = bpy.data.images.new(f'{g}-{name}', k, k, alpha=False, float_buffer=True)
        im.colorspace_settings.name = 'Linear Rec.709' if name == 'light' else 'Non-Color'
        for m in {s.material for s in o.material_slots}:
            nt = m.node_tree
            t = nt.nodes.get('BAKE') or nt.nodes.new('ShaderNodeTexImage')
            t.name, t.image = 'BAKE', im
            nt.nodes.active = t
        for q in O:
            q.select_set(q is o)
        bpy.context.view_layer.objects.active = o
        S.cycles.samples = samples if name == 'light' else 32
        S.cycles.max_bounces, S.cycles.diffuse_bounces = 6, 5
        if name == 'light':
            bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=8, use_clear=True)
        else:
            S.world.light_settings.distance = 0.20
            bpy.ops.object.bake(type='AO', margin=8, use_clear=True)
        px = np.empty(k * k * 4, np.float32)
        im.pixels.foreach_get(px)
        px = px.reshape(k, k, 4)[..., :3]
        np.save(os.path.join(folder, f'{g}-{name}-{mood}.npy'), denoise(px, k)[::-1])
        print('LIGHT', g, name, round(time.time() - t0, 1), 's, brightest', round(float(np.percentile(px, 99.9)), 2), flush=True)
if CYCLE and mood == 'day' and not only:  # how much darker the ground is below the vehicle
    a, b, n = 1.7, 2.3, 512
    me = bpy.data.meshes.new('Shade')
    me.from_pydata([(-a, -b, 0.004), (a, -b, 0.004), (a, b, 0.004), (-a, b, 0.004)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name='UVMap')
    for l, c_ in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        l.uv = c_
    sh = bpy.data.objects.new('Shade', me)
    S.collection.objects.link(sh)
    mt = bpy.data.materials.new('Shade')
    mt.use_nodes = True
    me.materials.append(mt)
    t = mt.node_tree.nodes.new('ShaderNodeTexImage')
    mt.node_tree.nodes.active = t
    got = []
    for with_ in (True, False):
        for o in O:
            if o.type == 'MESH' and o is not sh and not o.name.startswith('Street'):
                o.hide_render = not with_ or o.name.startswith('Marks') or o.name.endswith(('Seams', 'Layers'))
        im = bpy.data.images.new('shade', n, n, alpha=False, float_buffer=True)
        im.colorspace_settings.name = 'Linear Rec.709'
        t.image = im
        for q in O:
            q.select_set(q is sh)
        bpy.context.view_layer.objects.active = sh
        S.cycles.samples = max(samples, 256)
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=2, use_clear=True)
        px = np.empty(n * n * 4, np.float32)
        im.pixels.foreach_get(px)
        got.append(denoise(px.reshape(n, n, 4)[..., :3], n).mean(2))
    np.save(os.path.join(folder, 'shade.npy'), np.clip(1 - got[0] / np.maximum(got[1], 1e-6), 0, 1)[::-1])
    O.remove(sh)
    print('SHADE', round(time.time() - t0, 1), 's', flush=True)
if not only and mood in ('day', 'dusk', 'night'):
    show('WithCenter', False)
    show('WithoutCenter', True)
    for o in O:
        if o.name in ('Wheel_', 'IcScreen') or (CYCLE and not ROOFED and o.type == 'MESH' and not o.name.startswith('Street')):
            o.hide_render = True
    cam = bpy.data.cameras.new('Around')
    cam.type, cam.panorama_type = 'PANO', 'EQUIRECTANGULAR'
    e = bpy.data.objects.new('Around', cam)
    S.collection.objects.link(e)
    e.location, e.rotation_euler = (0, 0.10, 1.36) if ROOFED else (0, 0.35, 1.10) if CYCLE else (-0.10, 0.22, 0.80), (math.radians(90), 0, math.radians(-90))
    S.camera = e
    S.render.resolution_x, S.render.resolution_y = 1024, 512
    S.cycles.samples, S.cycles.use_denoising = 96, True
    S.view_settings.view_transform = 'Raw'
    S.render.image_settings.file_format, S.render.image_settings.color_mode = 'HDR', 'RGB'
    S.render.filepath = os.path.join(folder, f'around-{mood}.hdr')
    bpy.ops.render.render(write_still=True)
    print('AROUND', round(time.time() - t0, 1), 's', flush=True)
