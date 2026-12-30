"""How a cabin is set to its displays; the same numbers go to Blender (look.py) and to HmiCraft."""
from cars import N

CYCLE = N.get('kind') == 'cycle'
MODELED = {'Ic': tuple(N['cluster'].get('modeled', (0.29203, 0.10951)))}
if 'center' in N:
    MODELED['Ivi'] = tuple(N['center']['modeled'])
SIDE = 0.72
PANELS = {'5': (0.1080, 0.0648), '6.5': (0.1428, 0.0804), '8': (0.1771, 0.0996), '7': (0.15408, 0.08592), '10.25': (0.2438, 0.0914), '12.3': (0.29203, 0.10951), '14': (0.333, 0.125),
          '8c': (0.1771, 0.0996), '10.1c': (0.21696, 0.1356), '10.25c': (0.2438, 0.0914), '12.3c': (0.29203, 0.10951), '15.4c': (0.3313, 0.2071)}


def fit(prefix, size):
    """Bone -> (to the right, up) in meters, and the scale of the screen."""
    w0, h0 = MODELED[prefix]
    dx, dz = (size[0] - w0) / 2, (size[1] - h0) / 2
    move = {prefix + 'TR': (dx, dz), prefix + 'TL': (-dx, dz), prefix + 'BL': (-dx, -dz), prefix + 'BR': (dx, -dz)}
    if prefix == 'Ic' and not CYCLE:  # the pocket of a car
        move['IcR'], move['IcL'] = (SIDE * dx, 0), (-SIDE * dx, 0)
    return move, (size[0] / w0, size[1] / h0)
