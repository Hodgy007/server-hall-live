"""Builds the 42U cabinet in Blender and exports it as models/cabinet.glb.

Run it with Blender's Python, either Blender itself or the bpy package from PyPI:

    blender --background --python tools/blender/cabinet.py
    python tools/blender/cabinet.py            # with `pip install bpy` (Blender 4.2 or later)

It writes three meshes, all at true size in metres and laid out the way js/racks.js expects (three.js axes: y up,
the cabinet's front towards +z, centred on x and z with its foot at y = 0):

  Body    the welded frame with bevelled edges, side panels set into it, the roof panel and the dark inside.
          Material slots, in order: side, top, inside. The UVs on the side and roof panels are laid out like a
          three.js BoxGeometry's, so the painted canvas textures (js/textures.js) land where they did on the box.
  Door    the perforated sheet inside a folded, bevelled rim, hinged at x = 0 and opening to +x. Slot: door.
          The sheet's UVs cover the door texture; the rim maps to its solid border.
  Handle  the swing handle on its escutcheon, and the three hinges. Slot: handle.

Ambient occlusion is baked into each mesh's vertex colours (COLOR_0) with Cycles, so seams, recesses and the inside
of the rim stay darker under any light. Dimensions come from js/site.js and js/core.js; change them here too.
"""
import math
import os

import bpy  # first: importing the bpy package is what makes bmesh available
import bmesh

# ---- Sizes in metres (js/site.js, js/core.js) ----
W, H, D = 0.6, 2.08, 1.0                     # RACK_W, RACK_H, RACK_D
U, U0 = 0.0445, 0.075
U_TOP = U0 + 42 * U
POST = 0.045                                 # frame tube
RECESS = 0.004                               # side and roof panels sit this far inside the frame
PANEL_T = 0.002
DOOR_W, DOOR_Y0 = 0.585, 0.07
DOOR_H = U_TOP + 0.01 - DOOR_Y0
RIM_W, RIM_FRONT, RIM_BACK, SHEET_T = 0.024, 0.010, 0.012, 0.012

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'models', 'cabinet.glb')


def V(x, y, z):
    """three.js coordinates (y up, front +z) to Blender's (z up, front -y)."""
    return (x, -z, y)


def T(co):
    """Blender coordinates back to three.js."""
    return co.x, co.z, -co.y


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'
    s.cycles.samples = 128
    s.world = bpy.data.worlds.new('World')


def material(name):
    return bpy.data.materials.get(name) or bpy.data.materials.new(name)


def new_object(name, bm, mats):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    for m in mats:
        me.materials.append(material(m))
    return ob


def box(bm, x0, x1, y0, y1, z0, z1, mat=0):
    """Axis-aligned box in three.js coordinates."""
    vs = [bm.verts.new(V(x, y, z)) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    idx = lambda i, j, k: vs[i * 4 + j * 2 + k]
    quads = [((0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)), ((1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)),
             ((0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)), ((0, 1, 0), (0, 1, 1), (1, 1, 1), (1, 1, 0)),
             ((0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)), ((0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1))]
    for q in quads:
        f = bm.faces.new([idx(*c) for c in q])
        f.material_index = mat
    return vs


def ticks(lo, hi):
    """Vertex positions across a panel: close together near its edges, where the occlusion changes fastest, and
    about every 0.3 m in the middle."""
    near = [0, 0.012, 0.03, 0.06, 0.11]
    t = {lo + d for d in near if lo + d < hi} | {hi - d for d in near if hi - d > lo}
    a, b = lo + near[-1], hi - near[-1]
    n = max(1, round((b - a) / 0.3))
    t |= {a + (b - a) * i / n for i in range(n + 1)} if b > a else set()
    return sorted(t)


def grid_box(bm, x0, x1, y0, y1, z0, z1, axis, outer, mat_out, mat_in, fine_in=False):
    """A thin panel; axis is its thin direction (0 = x, 1 = y, 2 = z) and outer (+1 or -1) the way its show face
    looks. The show face gets mat_out and is subdivided (ticks) so the baked occlusion has vertices to land on;
    the face behind gets mat_in and is one quad unless fine_in. The edges are left open: every panel tucks under
    the frame or the rim, where they are never seen."""
    lo, hi = [x0, y0, z0], [x1, y1, z1]
    a, b = [i for i in range(3) if i != axis]

    def pt(ta, tb, t):
        p = [0, 0, 0]
        p[axis] = t; p[a] = ta; p[b] = tb
        return V(*p)
    for top in (True, False):
        show = top == (outer > 0)
        fine = show or fine_in
        ta = ticks(lo[a], hi[a]) if fine else [lo[a], hi[a]]
        tb = ticks(lo[b], hi[b]) if fine else [lo[b], hi[b]]
        t = hi[axis] if top else lo[axis]
        flip = (axis == 1) == top        # winding so the face at hi looks towards +axis, the one at lo towards -axis
        rows = [[bm.verts.new(pt(u, v, t)) for v in tb] for u in ta]
        for i in range(len(ta) - 1):
            for j in range(len(tb) - 1):
                q = [rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]]
                f = bm.faces.new(q[::-1] if flip else q)
                f.material_index = mat_out if show else mat_in
    bm.normal_update()


def fix_normals(ob):
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    ob.select_set(False)


def cut(ob, x0, x1, y0, y1, z0, z1):
    """Boolean a box (three.js coordinates) out of ob."""
    bm = bmesh.new()
    box(bm, x0, x1, y0, y1, z0, z1)
    cutter = new_object('cutter', bm, [ob.data.materials[0].name])   # cut faces take the object's own material
    fix_normals(cutter)
    mod = ob.modifiers.new('cut', 'BOOLEAN')
    mod.operation = 'DIFFERENCE'; mod.solver = 'EXACT'; mod.object = cutter
    apply_modifiers(ob)
    bpy.data.objects.remove(cutter)


def bevel(ob, width, segments=2):
    mod = ob.modifiers.new('bevel', 'BEVEL')
    mod.width = width; mod.segments = segments; mod.limit_method = 'ANGLE'; mod.angle_limit = math.radians(40)
    mod.harden_normals = True
    apply_modifiers(ob)


def apply_modifiers(ob):
    bpy.context.view_layer.objects.active = ob
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def join(objs, name):
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = name
    ob.select_set(False)
    return ob


def merge_slots(ob, order):
    """Give the joined mesh one slot per material name, in the order given."""
    me = ob.data
    names = [m.name for m in me.materials]
    remap = [order.index(n.split('.')[0]) for n in names]
    polys = [remap[p.material_index] for p in me.polygons]
    me.materials.clear()
    for n in order:
        me.materials.append(material(n))
    for p, m in zip(me.polygons, polys):
        p.material_index = m


def uv_layout(ob, fn):
    """Set each face corner's UV from fn(material name, face normal, point), all in three.js coordinates."""
    me = ob.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    uv = me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        n = T(p.normal)
        mat = me.materials[p.material_index].name
        for li in p.loop_indices:
            co = T(me.vertices[me.loops[li].vertex_index].co)
            uv.data[li].uv = fn(mat, n, co)


def bake_ao(ob):
    """Ambient occlusion into a colour attribute that becomes the glTF COLOR_0."""
    me = ob.data
    attr = me.color_attributes.new('AO', 'BYTE_COLOR', 'CORNER')
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = me.color_attributes.active_color_index
    for o in bpy.context.selected_objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    s = bpy.context.scene
    s.render.bake.target = 'VERTEX_COLORS'
    s.world.light_settings.distance = 0.25          # only nearby geometry darkens a corner
    bpy.ops.object.bake(type='AO')
    # occlusion is gentle in a lit room: lift the floor so the deepest corners stay readable
    for d in attr.data:
        a = d.color[0]
        v = 0.35 + 0.65 * a
        d.color = (v, v, v, 1.0)
    ob.select_set(False)


# ---------------------------------------------------------------- Body
def build_body():
    hw, hd = W / 2, D / 2
    bm = bmesh.new()
    box(bm, -hw, hw, 0, H, -hd, hd)
    frame = new_object('Frame', bm, ['side'])
    fix_normals(frame)
    # open the four sides and the roof, leaving welded tube along every edge
    cut(frame, -hw - 1, hw + 1, POST, H - POST, -hd + POST, hd - POST)       # sides
    cut(frame, -hw + POST, hw - POST, POST, H - POST, -hd - 1, hd + 1)       # front and rear
    cut(frame, -hw + POST, hw - POST, -1, H + 1, -hd + POST, hd - POST)      # roof and floor
    bevel(frame, 0.004, 3)

    parts = [frame]
    o = POST * 0.6        # panels tuck under the tube
    for s in (-1, 1):     # side panels, outer face towards ±x
        bm = bmesh.new()
        x1 = s * (hw - RECESS)
        x0 = x1 - s * PANEL_T
        grid_box(bm, min(x0, x1), max(x0, x1), POST - o, H - POST + o, -hd + POST - o, hd - POST + o, 0, s, 0, 1)
        parts.append(new_object(f'Side{s}', bm, ['side', 'inside']))
    bm = bmesh.new()      # roof panel
    grid_box(bm, -hw + POST - o, hw - POST + o, H - RECESS - PANEL_T, H - RECESS, -hd + POST - o, hd - POST + o, 1, 1, 0, 1)
    parts.append(new_object('Roof', bm, ['top', 'inside']))
    # dark faces behind the mounted gear, front and rear, so the gaps between servers read as the inside
    for s in (-1, 1):
        bm = bmesh.new()
        z = s * (hd - 0.03)
        box(bm, -hw + POST, hw - POST, POST, H - POST, z - 0.001, z + 0.001)
        parts.append(new_object(f'Inner{s}', bm, ['inside']))
    for p in parts:
        if p.name.startswith('Inner'):
            fix_normals(p)
    body = join(parts, 'Body')
    merge_slots(body, ['side', 'top', 'inside'])

    def uv(mat, n, p):
        x, y, z = p
        if mat == 'top':
            return (x / W + 0.5, 1 - (0.5 - z / D))
        if mat == 'side':
            v = y / H
            if abs(n[0]) > 0.7:
                return ((0.5 - z / D) if n[0] > 0 else (z / D + 0.5), v)
            # front and rear faces of the tubes take the painted edge strip of the side texture
            return (0.008, v)
        return (0.5, 0.5)
    uv_layout(body, uv)
    return body


# ---------------------------------------------------------------- Door
def build_door():
    yc = DOOR_H / 2
    bm = bmesh.new()
    box(bm, 0, DOOR_W, -yc, yc, -RIM_BACK, RIM_FRONT)
    rim = new_object('Rim', bm, ['door'])
    fix_normals(rim)
    cut(rim, RIM_W, DOOR_W - RIM_W, -yc + RIM_W, yc - RIM_W, -1, 1)
    # fold the rim back on itself: a channel behind, so it reads as pressed steel rather than a solid bar
    cut(rim, 0.006, DOOR_W - 0.006, -yc + 0.006, yc - 0.006, -RIM_BACK - 1, -RIM_BACK + 0.008)
    bevel(rim, 0.0025, 3)
    bm = bmesh.new()
    # seen from both sides (the door stands open in rack view), so both faces are subdivided
    grid_box(bm, RIM_W - 0.004, DOOR_W - RIM_W + 0.004, -yc + RIM_W - 0.004, yc - RIM_W + 0.004,
             -SHEET_T / 2 + 0.002, SHEET_T / 2 - 0.004, 2, 1, 0, 0, fine_in=True)
    sheet = new_object('Sheet', bm, ['door'])
    door = join([rim, sheet], 'Door')

    def uv(mat, n, p):
        x, y, z = p
        if abs(n[2]) > 0.7 and abs(z) < SHEET_T:
            return (x / DOOR_W, (y + yc) / DOOR_H)
        return (0.012, (y + yc) / DOOR_H)       # the rim: the texture's solid border
    uv_layout(door, uv)
    return door


# ---------------------------------------------------------------- Handle and hinges
def build_handle():
    parts = []
    # escutcheon plate, recessed lever and its cam lock (door-local: the lock strip near x = 0.55)
    specs = [((0.535, 0.565, -0.13, 0.13, RIM_FRONT - 0.004, RIM_FRONT + 0.004), 0.003),
             ((0.541, 0.559, -0.115, 0.075, RIM_FRONT + 0.004, RIM_FRONT + 0.020), 0.004),
             ((0.543, 0.557, 0.09, 0.115, RIM_FRONT + 0.004, RIM_FRONT + 0.010), 0.002)]
    for (x0, x1, y0, y1, z0, z1), bw in specs:
        bm = bmesh.new()
        box(bm, x0, x1, y0, y1, z0, z1)
        ob = new_object('Part', bm, ['handle'])
        fix_normals(ob)
        bevel(ob, bw, 2)
        parts.append(ob)
    # three hinges along the hinged edge, at a quarter, half and three quarters up the door
    for f in (-0.36, 0, 0.36):
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.006, depth=0.05, location=V(-0.003, f * DOOR_H, 0.0))
        c = bpy.context.view_layer.objects.active
        c.rotation_euler = (0, 0, 0)    # Blender's cylinders stand along z, the door's height
        c.data.materials.append(material('handle'))
        bevel(c, 0.0015, 1)
        parts.append(c)
    handle = join(parts, 'Handle')
    uv_layout(handle, lambda m, n, p: (0.5, 0.5))
    return handle


def main():
    reset()
    objs = [build_body(), build_door(), build_handle()]
    for ob in objs:
        bake_ao(ob)
        print(f'{ob.name}: {len(ob.data.vertices)} vertices, {sum(len(p.vertices) - 2 for p in ob.data.polygons)} triangles')
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    for o in bpy.context.scene.objects:
        o.select_set(o in objs)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format='GLB', use_selection=True, export_apply=True,
                              export_yup=True, export_texcoords=True, export_normals=True, export_materials='PLACEHOLDER',
                              export_vertex_color='ACTIVE', export_all_vertex_colors=False)
    print('wrote', os.path.abspath(OUT))


if __name__ == '__main__':
    main()
