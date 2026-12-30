"""Builds a cabin from its numbers (the environment variable CABIN_CAR says which: sedan, suv, coupe).

  blender -b --factory-startup -P tools/cabins/build.py -- <out.blend>

The parts all cars share are functions in dash.py, center.py, console.py, wheel.py and body.py; the car's
own script (sedan.py …) calls them and adds what only this car has.
"""
import bmesh, bpy, json, math, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cars import CAR, N
from lib import *

OUT = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
WITH = empty('WithCenter')  # what belongs to a cabin with a center screen
WITHOUT = empty('WithoutCenter')  # and to one without
XC = N['driver']['x']
CYCLE = N.get('kind') == 'cycle'  # two wheels: no cabin, a handlebar instead
HW = N.get('halfWidth')
W0, H0 = 0.29203, 0.10951  # the housing is modeled for a 12.3 inch display

material('Pad', (0.026, 0.027, 0.030), 0.55, grain=700)
material('Lower', (0.235, 0.215, 0.190), 0.58, grain=700)
material('Band', (0.016, 0.0165, 0.018), 0.42, grain=900)
material('Alu', (0.66, 0.67, 0.69), 0.30, metal=1)
material('Plastic', (0.013, 0.0133, 0.0145), 0.48, grain=1100)
material('Gloss', (0.004, 0.004, 0.005), 0.08)
material('Leather', (0.021, 0.0215, 0.0235), 0.43, grain=800)
material('Thread', (0.42, 0.41, 0.39), 0.8)
material('Cloth', (0.36, 0.345, 0.32), 0.95)
material('SeatCloth', (0.034, 0.035, 0.038), 0.9)
material('Dark', (0.006, 0.006, 0.0065), 0.75)
material('Gap', (0.002, 0.002, 0.002), 0.9)
material('Carpet', (0.020, 0.020, 0.0215), 0.97)
material('Red', (0.55, 0.012, 0.008), 0.4)
material('Mark12', (0.33, 0.010, 0.008), 0.5, grain=800)
material('Mark', (0.62, 0.63, 0.65), 0.6)
material('Mirror', (0.85, 0.87, 0.88), 0.03, metal=1)
material('Body', (0.10, 0.105, 0.115), 0.22, coat=1)
material('Ambient', (0.30, 0.30, 0.31), 0.5)  # a line of light; its color is chosen in HmiCraft
material('Wood', (0.112, 0.069, 0.045), 0.50)
material('Carbon', (0.050, 0.052, 0.056), 0.35, coat=1)
material('Seat', (0.330, 0.282, 0.220), 0.48, grain=800)
material('SeatMid', (0.300, 0.255, 0.198), 0.60, grain=800)
material('Perf', (0.021, 0.0215, 0.0235), 0.50, grain=800)
material('Grain', (0, 0, 0), 0.9)
material('Weave', (0, 0, 0), 0.9)
if CYCLE:
    import lib

    lib.ICONS = lib.CYCLE_ICONS
    material('Paint', (0.10, 0.105, 0.115), 0.34, coat=1)
    material('Panel', (0.020, 0.0205, 0.022), 0.50, grain=1100)
    material('Bar', (0.014, 0.0145, 0.016), 0.36, metal=0.4)
    material('Cast', (0.060, 0.062, 0.066), 0.42, metal=0.75)
    material('Steel', (0.46, 0.47, 0.49), 0.26, metal=1)
    material('Fork', (0.012, 0.0125, 0.014), 0.28, metal=0.5)
    material('Gold', (0.62, 0.40, 0.13), 0.30, metal=1)
    material('Rubber', (0.0115, 0.0118, 0.0125), 0.72)
    material('Tire', (0.0135, 0.0135, 0.014), 0.86)
    material('Cap', (0.0125, 0.013, 0.014), 0.42)
    material('Key', (0.019, 0.0195, 0.021), 0.46)
    material('RedKey', (0.50, 0.012, 0.010), 0.38)
    material('Smoke', (0.060, 0.040, 0.020), 0.12, coat=1)
    material('Fluid', (0.30, 0.17, 0.05), 0.20)
for n_, c_ in N.get('colors', {}).items():
    if n_ not in MATS:  # one of its own, made in its script
        continue
    MATS[n_].node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*c_, 1)
VENEERS = {'Wood': 'Grain', 'Carbon': 'Weave'}  # the pattern that lies over a material, see textures.py

for part in ('bars.py', CAR + '.py', 'rig2.py') if CYCLE else ('dash.py', 'center.py', 'console.py', 'wheel.py', 'body.py', CAR + '.py', 'rig.py'):
    exec(compile(open(os.path.join(HERE, part), encoding='utf-8').read(), part, 'exec'))
decals(mirrored=not CYCLE)
orient(('MirrorShell', 'MirrorInShell', 'IviFrame', 'ConsoleNose', 'RailL', 'RailR', 'GearKnob', 'GearBoot', 'HandleLever') if not CYCLE else CLOSED, outer=() if CYCLE else ('AmbientConsole',), eye=(0, 0, N['driver']['eye'][1]) if CYCLE else (0, 0, 1))
bpy.ops.wm.save_as_mainfile(filepath=OUT)
print('OBJECTS', len(bpy.data.objects), 'TRIANGLES', sum(len(o.data.loop_triangles) or (o.data.calc_loop_triangles() or len(o.data.loop_triangles)) for o in bpy.data.objects if o.type == 'MESH'))
