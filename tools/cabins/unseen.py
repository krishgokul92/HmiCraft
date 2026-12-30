"""Finds the faces nobody sees from the seats. The head turns in the in-vehicle view, but the eyes stay where
they are, or within the reach that typed-in numbers of a vehicle give them; so the backs of keys, the outside of
the sheet metal and the like are never drawn.

A face counts as unseen only if it is turned away from all eyes and no ray from them reaches it: a surface
without thickness can be seen from its back.
"""
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def eyes_of(N, reach=None):
    """All places of the eyes: short, average and tall in the first seat, and the second seat. reach: also the
    corners of the field they can move in, `cars.REACH`."""
    out = []
    for seat in ('driver', 'passenger'):
        s = N[seat]
        out += [Vector((s['x'], *s[k])) for k in ('eye', 'short', 'tall') if k in s]
        if reach:
            out += [Vector((s['x'], s['eye'][0] + y, s['eye'][1] + z)) for y in reach['forward'] for z in reach['up']]
    return out


def unseen(o, eyes):
    """For every face of the object: True if nobody sees it."""
    me, M = o.data, np.array(o.matrix_world)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
    me.calc_loop_triangles()
    tri = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get('vertices', tri)
    tri = tri.reshape(-1, 3)
    face = np.empty(len(tri), np.int32)
    me.loop_triangles.foreach_get('polygon_index', face)
    a, b, c = (co[tri[:, i]] for i in range(3))
    n = np.cross(b - a, c - a)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    away = np.ones(len(tri), bool)
    for e in eyes:
        away &= ((np.array(e) - a) * n).sum(1) < -1e-5
    gone = np.ones(len(me.polygons), bool)
    np.logical_and.at(gone, face, away)
    tree = BVHTree.FromPolygons([Vector(p) for p in co], [tuple(map(int, t)) for t in tri])
    mid = (a + b + c) / 3
    for t in np.nonzero(gone[face])[0]:
        f = face[t]
        if not gone[f]:
            continue
        edge = (a[t], b[t], c[t], (a[t] + b[t]) / 2, (b[t] + c[t]) / 2, (c[t] + a[t]) / 2)
        for p in (mid[t], *(mid[t] + (q - mid[t]) * k for k in (0.97, 0.6) for q in edge)):
            p = Vector(p)
            for e in eyes:
                d = p - e
                l = d.length
                if tree.ray_cast(e, d / l, l - 1e-4)[0] is None:
                    gone[f] = False
                    break
            if not gone[f]:
                break
    return gone


def drop(o, gone, keep=None):
    """Takes these faces out; the rest is lit as before. keep: a name for an object with what was taken out."""
    import bpy

    if not gone.any():
        return
    me = o.data
    n = np.empty(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get('vector', n)
    d = me.attributes.new('corner', 'FLOAT_VECTOR', 'CORNER')
    d.data.foreach_set('vector', n)
    parts = [(o, gone)]
    if keep:
        q = o.copy()
        q.data = me.copy()
        q.name = keep
        bpy.context.scene.collection.objects.link(q)
        parts.append((q, ~gone))
    for x, out in parts:
        bm = bmesh.new()
        bm.from_mesh(x.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[int(i)] for i in np.nonzero(out)[0]], context='FACES')
        bm.to_mesh(x.data)
        bm.free()
        m = x.data
        n = np.empty(len(m.loops) * 3, np.float32)
        m.attributes['corner'].data.foreach_get('vector', n)
        m.attributes.remove(m.attributes['corner'])
        m.normals_split_custom_set(n.reshape(-1, 3).tolist())
