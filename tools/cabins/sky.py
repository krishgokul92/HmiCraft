# The light of a mood, for look.py and light.py (needs S, N, MOOD).
#   day, dusk, night  what comes from outside
#   ambient         the lines of light in the cabin, white
#   glowIc, glowIvi a white cluster or center screen
# The last three are layers of their own: HmiCraft adds them in the color it needs.
STREET = os.environ.get({'night': 'CABIN_STREET_NIGHT', 'dusk': 'CABIN_STREET_DUSK'}.get(MOOD, 'CABIN_STREET'), '')
w = bpy.data.worlds.new('Sky')
S.world = w
w.use_nodes = True
nt = w.node_tree
bg = nt.nodes['Background']
if MOOD in ('day', 'dusk', 'night'):
    tc, sp, mr, cr = (nt.nodes.new(k) for k in ('ShaderNodeTexCoord', 'ShaderNodeSeparateXYZ', 'ShaderNodeMapRange', 'ShaderNodeValToRGB'))
    mr.inputs['From Min'].default_value = -0.3
    mr.inputs['From Max'].default_value = 1
    nt.links.new(tc.outputs['Generated'], sp.inputs[0])
    nt.links.new(sp.outputs['Z'], mr.inputs['Value'])
    nt.links.new(mr.outputs[0], cr.inputs[0])
    nt.links.new(cr.outputs[0], bg.inputs[0])
    ground, haze, top, strength = {
        'day': ((0.17, 0.17, 0.17, 1), (0.72, 0.74, 0.77, 1), (0.95, 1.0, 1.08, 1), 2.6),
        'dusk': ((0.050, 0.044, 0.048, 1), (0.62, 0.36, 0.25, 1), (0.13, 0.18, 0.34, 1), 0.85),
        'night': ((0.012, 0.010, 0.008, 1), (0.055, 0.040, 0.028, 1), (0.005, 0.007, 0.016, 1), 1.0),
    }[MOOD]
    e = cr.color_ramp.elements
    e[0].position, e[0].color = 0.15, ground
    e[1].position, e[1].color = 1, top
    cr.color_ramp.elements.new(0.24).color = haze
    bg.inputs[1].default_value = strength
    if MOOD != 'night':
        sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
        if MOOD == 'day':
            sun.data.energy, sun.data.angle, sun.data.color = 2.0, math.radians(16), (1, 0.965, 0.91)
            sun.rotation_euler = (math.radians(-50), 0, math.radians(-34))
        else:  # it has just set ahead; its glow comes in low through the windshield
            sun.data.energy, sun.data.angle, sun.data.color = 0.55, math.radians(50), (1, 0.55, 0.30)
            sun.rotation_euler = (math.radians(-74), 0, math.radians(-10))
        S.collection.objects.link(sun)
    if MOOD != 'day':
        for x, y, z, k in ((-4.2, 5.0, 4.6, 1.0), (4.6, 3.2, 4.6, 0.8), (-4.2, -3.5, 4.6, 0.6)):
            l = bpy.data.objects.new('Lamp', bpy.data.lights.new('Lamp', 'AREA'))
            l.data.energy, l.data.size, l.data.color = (26 if MOOD == 'night' else 16) * k, 0.7, (1, 0.72, 0.42)
            l.location = (x, y, z)
            l.rotation_euler = (Vector((0, 0.4, 0.7)) - Vector((x, y, z))).to_track_quat('-Z', 'Y').to_euler()
            S.collection.objects.link(l)
else:
    bg.inputs[1].default_value = 0
if STREET and MOOD in ('day', 'dusk', 'night'):
    img = bpy.data.images.load(STREET)
    m = bpy.data.materials.new('Street')
    m.use_nodes = True
    q = m.node_tree
    q.nodes.clear()
    o_, em, tx = q.nodes.new('ShaderNodeOutputMaterial'), q.nodes.new('ShaderNodeEmission'), q.nodes.new('ShaderNodeTexImage')
    tx.image = img
    em.inputs[1].default_value = {'day': 3.0, 'dusk': 1.1, 'night': 0.55}[MOOD]
    q.links.new(tx.outputs[0], em.inputs[0])
    q.links.new(em.outputs[0], o_.inputs[0])
    from outside import OPEN_RADIUS, road, surroundings
    HZ_ = {'day': 0.476, 'dusk': 0.534, 'night': 0.534}[MOOD]
    EYE_ = (N['driver']['x'], 0, N['driver']['eye'][1])
    if N.get('kind') == 'cycle':  # a street all around, and its road as ground that throws light back
        TURN_ = math.degrees(0.025)
        surroundings(img.size, m, EYE_, horizon=HZ_, radius=OPEN_RADIUS, turn=TURN_)
        k = bpy.data.materials.new('Road')
        k.use_nodes = True
        tx = k.node_tree.nodes.new('ShaderNodeTexImage')
        tx.image = bpy.data.images.load(os.path.join(os.environ['CABIN_GROUND'], f'ground-{MOOD}.jpg'))
        b_ = k.node_tree.nodes['Principled BSDF'].inputs
        k.node_tree.links.new(tx.outputs[0], b_['Base Color'])
        b_['Roughness'].default_value = 0.9
        b_['Specular IOR Level'].default_value = 0.1
        if MOOD != 'day':  # the lamps of the street are in the picture already
            k.node_tree.links.new(tx.outputs[0], b_['Emission Color'])
            b_['Emission Strength'].default_value = {'dusk': 0.5, 'night': 0.3}[MOOD]
        road(k, EYE_, TURN_, name='StreetRoad')
    else:
        surroundings(img.size, m, EYE_, horizon=HZ_)


def shine(material, light, color=(1, 1, 1)):
    b = material.node_tree.nodes['Principled BSDF'].inputs
    b['Emission Color'].default_value = (*color, 1)
    b['Emission Strength'].default_value = light


if MOOD == 'ambient':
    shine(bpy.data.materials['Ambient'], 1)
if MOOD in ('glowIc', 'glowIvi'):
    gm = bpy.data.materials.new('Glow')
    gm.use_nodes = True
    shine(gm, 1)
    so = bpy.data.objects[{'glowIc': 'IcScreen', 'glowIvi': 'IviScreen'}[MOOD]]
    so.data.materials.clear()
    so.data.materials.append(gm)
