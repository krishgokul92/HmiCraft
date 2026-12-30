# The center screen: free-standing on a foot, or built into the dashboard. Part of build.py.
T_ = N['center']
CW0, CH0 = T_['modeled']  # the size it is modeled for
tab = empty('IviPose', (T_['x'], T_['y'], T_['z']), (-T_['tilt'], 0, -T_['yaw']))
bpy.context.view_layer.update()
TM = np.array(tab.matrix_world)


def tab_pt(x, y, z):
    return tuple(TM[:3, :3] @ np.array([x, y, z]) + TM[:3, 3])


def tab_ring(o, d, n=8):
    q = rrect(CW0 / 2 + o, CH0 / 2 + o, max(0.002, 0.004 + o), n)
    return [tab_pt(x, -d, z) for x, z in q]


# from the glass outward: offset, depth to the driver, material (glass rim, metal, back)
FREE = [(-0.0002, 0.0, 0), (0.0078, 0.0, 0), (0.0088, -0.0004, 0), (0.0094, -0.0012, 0), (0.0097, -0.0014, 1), (0.0104, -0.0022, 1), (0.0106, -0.0042, 1), (0.0102, -0.0064, 1), (0.0096, -0.0070, 2), (0.0040, -0.0115, 2), (-0.0300, -0.0140, 2)]


def tablet(edge=FREE, foot=True):
    loft('IviFrame', [tab_ring(o, d) for o, d, _ in edge], ['Gloss', 'Alu', 'Plastic'], [m for _, _, m in edge][1:], cap1=True, sharp=42, parent=WITH)
    if foot:
        ft = []
        for y, a, b, dz in ((0.0135, 0.062, 0.034, -0.030), (0.030, 0.056, 0.030, -0.034), (0.060, 0.056, 0.026, -0.040), (0.090, 0.060, 0.024, -0.044)):
            ft.append([tab_pt(x, y, z + dz) for x, z in rrect(a, b, 0.012, 5)])
        loft('IviFoot', ft, ['Plastic'], sharp=50, parent=WITH)
    s2 = mesh('IviScreen', SCREEN, [(0, 1, 2, 3)], ['Gloss'], smooth=False, fix=False, parent=WITH)
    uv = s2.data.uv_layers.new(name='UVMap')
    for l, c in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        l.uv = c
    s2.location = tab_pt(0, -0.0006, 0)
    s2.rotation_euler = tab.rotation_euler
    s2.scale = (CW0, 1, CH0)
