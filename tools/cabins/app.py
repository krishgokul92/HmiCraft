"""Writes a cabin for the in-vehicle view of the editor: the model and its light in layers.

  python app.py <work folder> <out folder> [blender.exe]     (CABIN_CAR says which car)
  python app.py streets <work folder> <out folder>           (the streets, which all vehicles share)

The work folder holds what prepare.py and light.py made (<car>-groups.blend, light-<car>/), the pictograms,
the pictures of textures.py, the leather grain and the street pictures.
"""
import json, os, shutil, subprocess, sys
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cars import CAR, CYCLE, N, REACH, ROOFED
from compact import compact

STREETS = sys.argv[1] == 'streets'
if STREETS:
    del sys.argv[1]
work, out = (os.path.abspath(p) for p in sys.argv[1:3])
blender = sys.argv[3] if len(sys.argv) > 3 else r'C:\Program Files\Blender Foundation\Blender 4.4\blender.exe'
light = os.path.join(work, 'light-' + CAR)
os.makedirs(out, exist_ok=True)
GROUPS = ('Body', 'Cluster', 'Wheel_', 'With', 'Without', 'Center')
HORIZON = {'day': 0.476, 'dusk': 0.534, 'night': 0.534}  # height of the horizon in the street pictures
rng = np.random.default_rng(7)


def calm(a):
    """Takes out dots that the calculation left where everything around them is smooth."""
    v = a.max(2)
    m = cv2.medianBlur(cv2.medianBlur(v, 5), 5)
    k = np.ones((15, 15), np.uint8)
    dot = (v > 1.1 * m) & (cv2.erode(m, k) > 0.6 * m) & (cv2.dilate(m, k) < 1.6 * m)
    return a * np.where(dot, m / np.maximum(v, 1e-9), 1)[..., None]


def srgb(x):
    x = np.clip(x, 0, 1)
    s = np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(np.maximum(x, 1e-9), 1 / 2.4) - 0.055) * 255
    # a little noise keeps slow gradients from showing steps
    return np.clip(s + rng.random(x.shape) + rng.random(x.shape) - 0.5, 0, 255).astype(np.uint8)


if STREETS:  # all with the horizon of the day, because there is one model
    for mood, h in HORIZON.items():
        im = cv2.imread(f'{work}/street-{mood}.jpg')
        up = round((h - HORIZON['day']) * im.shape[0])
        if up:
            im = cv2.copyMakeBorder(im[up:], 0, up, 0, 0, cv2.BORDER_REFLECT)
        cv2.imwrite(f'{out}/street-{mood}.jpg', im, [cv2.IMWRITE_JPEG_QUALITY, 90])
        shutil.copy(f'{work}/ground/ground-{mood}.jpg', out)  # the road below a rider: ground.py
    sys.exit()

# the light: every layer with a scale of its own, so that dark parts keep their detail
layers = {}
for mood in ('day', 'dusk', 'night', 'ambient', 'glowIc', 'glowIvi'):
    for g in GROUPS:
        p = f'{light}/{g}-light-{mood}.npy'
        if not os.path.exists(p):
            continue
        a = calm(np.maximum(np.load(p), 0).astype(np.float32))
        if mood not in ('day', 'dusk', 'night'):  # white light: one channel is enough, and it is soft
            a = a.max(2, keepdims=True)
            if mood == 'ambient' and CAR == 'coupe':  # its line lies on the carbon: without steps along it
                a = cv2.GaussianBlur(a, (0, 0), 2.2)[..., None]
            if a.shape[0] > 512 and not CYCLE:
                a = cv2.resize(a, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)[..., None]
        v = a.max(2)
        if v.max() < 1e-5:
            continue
        k = float(np.percentile(v[v > 1e-5], 99.8))
        name = f'{mood}-{g.strip("_").lower()}.jpg'
        im = srgb(a / k)
        cv2.imwrite(f'{out}/{name}', im[:, :, ::-1] if im.shape[2] == 3 else im[..., 0], [cv2.IMWRITE_JPEG_QUALITY, 90 if CYCLE else 95, cv2.IMWRITE_JPEG_SAMPLING_FACTOR, cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444])
        layers.setdefault(g, {})[mood] = {'file': name, 'scale': round(k, 5)}

# how open each place is: shiny parts mirror less in corners
for g in GROUPS:
    if os.path.exists(f'{light}/{g}-open-day.npy'):
        b = np.load(f'{light}/{g}-open-day.npy').mean(2)
        cv2.imwrite(f'{light}/{g}-open.jpg', (np.clip(b, 0, 1) * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 88])

# what shiny parts mirror: calmer than the street itself, and at night cooler, as the light from outside
for mood, tint in (('day', (1, 1, 1)), ('dusk', (1, 1, 1)), ('night', (0.8, 0.98, 1.3))):
    im = cv2.imread(f'{light}/around-{mood}.hdr', cv2.IMREAD_UNCHANGED)
    im = cv2.resize(im, (512, 256), interpolation=cv2.INTER_AREA)
    gray = im @ np.array([0.0722, 0.7152, 0.2126], np.float32)
    cv2.imwrite(f'{out}/around-{mood}.hdr', ((gray[..., None] + (im - gray[..., None]) * 0.4) * np.array(tint[::-1], np.float32)).astype(np.float32))

if CYCLE:
    from shade import shade

    shade(light)

glb = f'{out}/{CAR}.glb'
r = subprocess.run([blender, '-b', '--factory-startup', '-P', f'{HERE}/export.py', '--', f'{work}/{CAR}-groups.blend', light, 'app', f'{work}/' + ('icons-cycle.png' if CYCLE else 'icons.png'), f'{work}/grain.png', f'{work}/street-day.jpg', glb], capture_output=True, text=True, env={**os.environ, 'CABIN_HORIZON': str(HORIZON['day']), 'CABIN_GROUND': f'{work}/ground'})
if not os.path.exists(glb) or 'Traceback' in r.stdout + r.stderr:
    sys.exit(r.stdout[-3000:] + r.stderr[-3000:])
print('\n'.join(l for l in r.stdout.split('\n') if l.startswith(('UNSEEN', 'WHEEL'))))
before = os.path.getsize(glb)
compact(glb)
info = json.load(open(f'{out}/{CAR}.json'))
# x to the right, y up, z to the back, meters, as in the model
turn = lambda p, x: [x, p[1], -p[0]]
eye = lambda s: {k: turn(s[k], s['x']) for k in ('eye', 'short', 'tall') if k in s}
look = {k: {'to': turn(v['to'][1:], v['to'][0]), 'fov': v['fov']} for k, v in N['look'].items()}
fits = {k: {'width': N[p]['width'], 'height': N[p]['height']} for k, p in (('cluster', 'cluster'), ('center', 'center')) if p in N}
modeled = {'cluster': [round(1000 * v, 2) for v in N['cluster'].get('modeled', (0.29203, 0.10951))], **({'center': [round(1000 * v, 2) for v in N['center']['modeled']]} if 'center' in N else {})}
mm = lambda v: round(1000 * v, 1)
at = lambda p: {'ahead': mm(p['y'] - N['driver']['eye'][0]), 'below': mm(N['driver']['eye'][1] - p['z']), 'tilt': p['tilt']}
# where things are for the average driver, mm and degrees; `reach`: how far the eyes can move against the cabin
leans = N['cluster'].get('leans', [-12, 12])  # how much its tilt can change, degrees; null: it lies flush in a cover
numbers = {'cluster': at(N['cluster']), 'reach': {**({'tilt': leans} if leans else {}), 'ahead': [mm(-v) for v in REACH['forward'][::-1]], 'below': [mm(v) for v in REACH['up']]}}
if not CYCLE:
    numbers['wheel'] = {**at(N['wheel']), 'diameter': mm(N['wheel']['diameter'])}
    numbers['center'] = {**at(N['center']), 'side': mm(N['center']['x'] - N['driver']['x']), 'turn': N['center']['yaw']}
info = {'vehicle': N['vehicle'], 'seats': {'driver': eye(N['driver']), 'passenger': eye(N['passenger'])}, 'look': look,
        'fits': fits, 'modeled': modeled, 'numbers': numbers, **({'kind': 'cycle', 'maps': {'Cluster': 512}} if CYCLE else {}), **({'roof': True} if ROOFED else {}), **({'builtIn': True} if N.get('center', {}).get('builtIn') else {}),
        'nightEyes': N.get('nightEyes', {}), 'duskEyes': N.get('duskEyes', 1), **{k: N[k] for k in ('dayEyes', 'shine') if k in N}, 'trims': N['trims'], **info, 'light': layers}
json.dump(info, open(f'{out}/{CAR}.json', 'w', newline='\n'), indent=1)
print('model', round(before / 1e6, 2), '->', round(os.path.getsize(glb) / 1e6, 2), 'MB; all', round(sum(os.path.getsize(os.path.join(out, f)) for f in os.listdir(out)) / 1e6, 2), 'MB')
