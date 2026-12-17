"""
Builds public/assets/court_night_park.glb in headless Blender 5.3.
Coordinate system before glTF Y-up export (Three.js world = (X_b, Z_b, -Y_b)):
  - Rim center is at Three.js (0, 3.05, 0) -> Blender (0, 0, 3.05).
  - Baseline Z = -1.6 m -> Blender Y = +1.6 m; Half-court ends Z = +12.7 m -> Blender Y = -12.7 m.
  - Hardwood floor & glass backboard/rim are rendered dynamically by Three.js; this arena provides
    everything surrounding & framing the court: pro stanchion, floodlight towers, chain-link fence
    with procedural alpha diamond mesh, bleachers, urban brownstones, trees, and lit night skyline.
"""
import math
import os
import random
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def ensure_collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def link_obj(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def make_pbr_mat(name, base_rgba, roughness=0.5, metallic=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = base_rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission[:3], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def generate_chainlink_texture(out_path, size=512):
    """Generates a seamless diamond wire chain-link texture with clean alpha cutout."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / size
    # Tile 4 diamonds per texture tile
    freq = 4.0
    u = xx * freq
    v = yy * freq
    d1 = np.abs(((u + v) % 1.0) - 0.5)
    d2 = np.abs(((u - v) % 1.0) - 0.5)
    wire = (d1 < 0.065) | (d2 < 0.065)

    img_arr = np.zeros((size, size, 4), dtype=np.float32)
    img_arr[wire, 0] = 0.58
    img_arr[wire, 1] = 0.63
    img_arr[wire, 2] = 0.70
    img_arr[wire, 3] = 0.88
    # Subtle wire metallic shimmer highlight
    hi = ((d1 < 0.025) | (d2 < 0.025))
    img_arr[hi, :3] = 0.82

    img = bpy.data.images.new("ChainLinkTex", width=size, height=size, alpha=True)
    img.pixels.foreach_set(img_arr.ravel())
    img.filepath_raw = out_path
    img.file_format = "PNG"
    img.save()
    return img


def generate_window_atlas(out_path, size=512):
    """Generates a refined night apartment window facade atlas with warm subtle rooms."""
    rng = np.random.default_rng(77)
    arr = np.zeros((size, size, 4), dtype=np.float32)
    arr[:, :, 0] = 0.045
    arr[:, :, 1] = 0.052
    arr[:, :, 2] = 0.075
    arr[:, :, 3] = 1.0

    rows, cols = 20, 16
    cell_h, cell_w = size // rows, size // cols
    em_arr = np.zeros((size, size, 4), dtype=np.float32)
    em_arr[:, :, 3] = 1.0

    for r in range(rows):
        for c in range(cols):
            y0 = r * cell_h + 6
            y1 = (r + 1) * cell_h - 6
            x0 = c * cell_w + 7
            x1 = (c + 1) * cell_w - 7
            roll = rng.random()
            if roll < 0.22:
                col = np.array([1.0, 0.75, 0.44]) * rng.uniform(0.55, 0.85)
                arr[y0:y1, x0:x1, :3] = col * 0.42
                em_arr[y0:y1, x0:x1, :3] = col * 0.72
            elif roll < 0.30:
                col = np.array([0.52, 0.76, 1.0]) * rng.uniform(0.45, 0.72)
                arr[y0:y1, x0:x1, :3] = col * 0.38
                em_arr[y0:y1, x0:x1, :3] = col * 0.60
            else:
                arr[y0:y1, x0:x1, :3] = [0.022, 0.028, 0.045]

    albedo = bpy.data.images.new("SkylineAlbedo", width=size, height=size, alpha=False)
    albedo.pixels.foreach_set(arr.ravel())
    albedo.filepath_raw = out_path
    albedo.file_format = "PNG"
    albedo.save()

    em_path = out_path.replace(".png", "_emit.png")
    emit = bpy.data.images.new("SkylineEmit", width=size, height=size, alpha=False)
    emit.pixels.foreach_set(em_arr.ravel())
    emit.filepath_raw = em_path
    emit.file_format = "PNG"
    emit.save()
    return albedo, emit


def add_box(bm, center, size, mat_index=0, rot_euler=(0, 0, 0)):
    sx, sy, sz = size
    mat = Matrix.Translation(center) @ Matrix.Rotation(rot_euler[2], 4, 'Z') @ Matrix.Rotation(rot_euler[1], 4, 'Y') @ Matrix.Rotation(rot_euler[0], 4, 'X') @ Matrix.Diagonal((sx, sy, sz, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = ret["verts"]
    for f in bm.faces:
        if all(v in verts for v in f.verts):
            f.material_index = mat_index
    return verts


def add_cyl(bm, p0, p1, r0, r1=None, segs=12, mat_index=0):
    if r1 is None:
        r1 = r0
    v0 = Vector(p0)
    v1 = Vector(p1)
    vec = v1 - v0
    length = vec.length
    if length < 1e-5:
        return
    mid = (v0 + v1) * 0.5
    q = vec.normalized().to_track_quat('Z', 'Y').to_matrix().to_4x4()
    mat = Matrix.Translation(mid) @ q
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r0,
        radius2=r1,
        depth=length,
        matrix=mat,
    )
    verts = ret["verts"]
    for f in bm.faces:
        if all(v in verts for v in f.verts):
            f.material_index = mat_index


def finalize_bmesh_object(name, bm, materials, col, smooth=False, uv_scale=1.0):
    mesh = bpy.data.meshes.new(name + "Mesh")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    for m in materials:
        obj.data.materials.append(m)

    # Box UV projection for crisp tiled textures cleanly in headless Blender
    if mesh.loops:
        uv_layer = mesh.uv_layers.new(name="UVMap")
        for poly in mesh.polygons:
            n = poly.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop_idx in poly.loop_indices:
                co = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
                if az >= ax and az >= ay:
                    u, v = co.x, co.y
                elif ax >= ay and ax >= az:
                    u, v = co.y, co.z
                else:
                    u, v = co.x, co.z
                uv_layer.data[loop_idx].uv = (u * uv_scale, v * uv_scale)

    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    return obj


def main():
    clear_scene()
    col = ensure_collection("NightParkArena")
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "out"))
    root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    os.makedirs(out_dir, exist_ok=True)
    pub_dir = os.path.join(root_dir, "public", "assets")
    os.makedirs(pub_dir, exist_ok=True)

    chain_tex = generate_chainlink_texture(os.path.join(out_dir, "chainlink_tex.png"))
    win_albedo, win_emit = generate_window_atlas(os.path.join(out_dir, "skyline_windows.png"))

    # Core arena PBR materials
    mat_steel = make_pbr_mat("SteelDark", (0.09, 0.11, 0.15, 1.0), roughness=0.38, metallic=0.82)
    mat_galv = make_pbr_mat("GalvanizedSteel", (0.36, 0.40, 0.46, 1.0), roughness=0.32, metallic=0.85)
    mat_pad = make_pbr_mat("StanchionPad", (0.08, 0.16, 0.30, 1.0), roughness=0.68, metallic=0.05)
    mat_orange = make_pbr_mat("AccentOrange", (0.92, 0.32, 0.10, 1.0), roughness=0.40, metallic=0.12)
    mat_concrete = make_pbr_mat("CurbConcrete", (0.14, 0.16, 0.20, 1.0), roughness=0.88, metallic=0.02)
    mat_wood = make_pbr_mat("BleacherTimber", (0.42, 0.25, 0.14, 1.0), roughness=0.64, metallic=0.02)
    mat_led_warm = make_pbr_mat("FloodLED", (1.0, 0.92, 0.78, 1.0), roughness=0.2, emission=(1.0, 0.84, 0.56), emission_strength=3.4)
    mat_led_amber = make_pbr_mat("ShotClockLED", (1.0, 0.38, 0.08, 1.0), roughness=0.2, emission=(1.0, 0.35, 0.06), emission_strength=2.4)
    mat_foliage = make_pbr_mat("NightFoliage", (0.05, 0.14, 0.08, 1.0), roughness=0.88, metallic=0.0)
    mat_brick = make_pbr_mat("BrickDark", (0.16, 0.08, 0.07, 1.0), roughness=0.86, metallic=0.02)

    # Chain-link alpha material
    mat_chain = bpy.data.materials.new(name="ChainLinkAlpha")
    mat_chain.use_nodes = True
    mat_chain.blend_method = "CLIP"
    mat_chain.alpha_threshold = 0.35
    nt = mat_chain.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.35
    bsdf.inputs["Metallic"].default_value = 0.75
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = chain_tex
    nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_node.outputs["Alpha"], bsdf.inputs["Alpha"])

    # Building lit-window material
    mat_skyline = bpy.data.materials.new(name="SkylineFacade")
    mat_skyline.use_nodes = True
    snt = mat_skyline.node_tree
    sbsdf = next(n for n in snt.nodes if n.type == "BSDF_PRINCIPLED")
    sbsdf.inputs["Roughness"].default_value = 0.72
    s_alb = snt.nodes.new("ShaderNodeTexImage")
    s_alb.image = win_albedo
    snt.links.new(s_alb.outputs["Color"], sbsdf.inputs["Base Color"])
    s_em = snt.nodes.new("ShaderNodeTexImage")
    s_em.image = win_emit
    snt.links.new(s_em.outputs["Color"], sbsdf.inputs["Emission Color"])
    if "Emission Strength" in sbsdf.inputs:
        sbsdf.inputs["Emission Strength"].default_value = 0.85

    # 1. PRO HYDRAULIC HOOP STANCHION + SHOT CLOCK (exact alignment with rim at Blender (0, 0, 3.05))
    # Recall glTF Z = -Blender Y. Backboard front at Z_gltf = -0.3785 -> Y_blender = +0.3785..+0.4285.
    bm_hoop = bmesh.new()
    # Heavy base plinth behind baseline (baseline Y_blender = +1.6)
    add_box(bm_hoop, (0, 2.52, 0.08), (1.02, 1.30, 0.16), 0)
    add_box(bm_hoop, (0, 2.38, 1.12), (0.46, 0.56, 1.92), 2)  # midnight pad
    add_box(bm_hoop, (0, 2.38, 2.02), (0.48, 0.58, 0.08), 3)  # orange stripe trim
    # Slanted gooseneck column + horizontal boom arm + V-gusset braces
    add_cyl(bm_hoop, (0, 2.48, 0.16), (0, 2.22, 3.44), 0.14, 0.11, segs=12, mat_index=0)
    add_box(bm_hoop, (0, 1.34, 3.44), (0.20, 1.84, 0.20), 0)
    add_cyl(bm_hoop, (-0.10, 2.22, 2.45), (-0.42, 0.48, 3.35), 0.035, 0.035, segs=8, mat_index=0)
    add_cyl(bm_hoop, (0.10, 2.22, 2.45), (0.42, 0.48, 3.35), 0.035, 0.035, segs=8, mat_index=0)
    # Brushed steel outer frame around Three.js glass backboard (y_blender = 0.41)
    add_box(bm_hoop, (0, 0.41, 3.99), (1.90, 0.065, 0.045), 1)
    add_box(bm_hoop, (0, 0.41, 2.88), (1.90, 0.065, 0.045), 1)
    add_box(bm_hoop, (-0.93, 0.41, 3.435), (0.045, 0.065, 1.11), 1)
    add_box(bm_hoop, (0.93, 0.41, 3.435), (0.045, 0.065, 1.11), 1)
    # 24-second Shot Clock above board
    add_box(bm_hoop, (0, 0.43, 4.18), (0.10, 0.10, 0.36), 0)
    add_box(bm_hoop, (0, 0.42, 4.46), (0.58, 0.20, 0.34), 0)
    add_box(bm_hoop, (0, 0.315, 4.46), (0.46, 0.02, 0.22), 4)
    finalize_bmesh_object(
        "NightParkStanchion",
        bm_hoop,
        [mat_steel, mat_galv, mat_pad, mat_orange, mat_led_amber],
        col,
        smooth=False,
        uv_scale=0.5,
    )

    # 2. COURT CONCRETE CURB + 4 STADIUM FLOODLIGHT TOWERS + PERIMETER FENCE FRAMES + BLEACHERS
    bm_infra = bmesh.new()
    # Apron curb framing 15.2 x 14.3 hardwood rectangle (X: -7.6..7.6, Y_blender: +1.6..-12.7)
    add_box(bm_infra, (0, 1.69, 0.015), (15.56, 0.18, 0.04), 2)
    add_box(bm_infra, (0, -12.79, 0.015), (15.56, 0.18, 0.04), 2)
    add_box(bm_infra, (-7.69, -5.55, 0.015), (0.18, 14.66, 0.04), 2)
    add_box(bm_infra, (7.69, -5.55, 0.015), (0.18, 14.66, 0.04), 2)

    # 4 Tall Gooseneck Stadium Floodlight Towers
    tower_coords = [(-9.1, 2.55), (9.1, 2.55), (-9.1, -13.1), (9.1, -13.1)]
    for tx, ty in tower_coords:
        inward_x = -1.0 if tx > 0 else 1.0
        inward_y = -1.0 if ty > -4.0 else 1.0
        add_box(bm_infra, (tx, ty, 0.22), (0.65, 0.65, 0.44), 2)  # concrete footing
        add_cyl(bm_infra, (tx, ty, 0.44), (tx, ty, 7.6), 0.13, 0.085, segs=10, mat_index=0)
        head_x = tx + inward_x * 0.95
        head_y = ty + inward_y * 0.75
        add_cyl(bm_infra, (tx, ty, 7.55), (head_x, head_y, 8.25), 0.075, 0.065, segs=8, mat_index=0)
        # Light head housing facing court center
        yaw = math.atan2(-head_x, -5.5 - head_y)
        add_box(bm_infra, (head_x, head_y, 8.28), (1.15, 0.26, 0.46), 0, rot_euler=(0.48, 0, yaw))
        # Emissive LED bank (6 bright diodes)
        for row_i in (-0.11, 0.11):
            for col_i in (-0.32, 0.0, 0.32):
                local = Vector((col_i, -0.14, row_i))
                rot_m = Matrix.Rotation(yaw, 3, 'Z') @ Matrix.Rotation(0.48, 3, 'X')
                pos = Vector((head_x, head_y, 8.28)) + rot_m @ local
                add_box(bm_infra, pos, (0.22, 0.04, 0.14), 4, rot_euler=(0.48, 0, yaw))

    # Perimeter Chain-Link Fence Posts & Rails (Left X=-8.85, Right X=+8.85, Baseline Y=+3.15)
    fence_h = 3.10
    # Left & Right X rails (spanning Y=+3.15 to Y=-13.6)
    for sx in (-8.85, 8.85):
        add_box(bm_infra, (sx, -5.225, 0.06), (0.22, 16.9, 0.12), 2)  # concrete curb
        for ry in (0.16, 1.58, fence_h):
            add_cyl(bm_infra, (sx, 3.15, ry), (sx, -13.6, ry), 0.032, 0.032, segs=8, mat_index=1)
        for py in np.linspace(3.15, -13.6, 8):
            add_cyl(bm_infra, (sx, float(py), 0.0), (sx, float(py), fence_h + 0.06), 0.045, 0.042, segs=8, mat_index=1)
    # Baseline back fence (Y=+3.15, X=-8.85..+8.85)
    add_box(bm_infra, (0, 3.15, 0.06), (17.92, 0.22, 0.12), 2)
    for ry in (0.16, 1.58, fence_h):
        add_cyl(bm_infra, (-8.85, 3.15, ry), (8.85, 3.15, ry), 0.032, 0.032, segs=8, mat_index=1)
    for px in np.linspace(-8.85, 8.85, 8):
        add_cyl(bm_infra, (float(px), 3.15, 0.0), (float(px), 3.15, fence_h + 0.06), 0.045, 0.042, segs=8, mat_index=1)

    # Sideline 3-Tier Streetball Bleachers on Left (X=-9.7..-10.9) and Right (X=+9.7..+10.9)
    for side in (-1.0, 1.0):
        for b_start in (-0.8, -6.2):
            b_mid_y = b_start - 2.2
            for tier in range(3):
                step_x = side * (9.75 + tier * 0.48)
                step_z = 0.42 + tier * 0.34
                add_box(bm_infra, (step_x, b_mid_y, step_z), (0.38, 4.1, 0.07), 3)
            # Steel A-frame supports
            for sy in (b_start - 0.5, b_start - 3.9):
                add_box(bm_infra, (side * 10.23, sy, 0.54), (1.35, 0.07, 0.07), 0, rot_euler=(0, side * 0.58, 0))
                add_box(bm_infra, (side * 9.75, sy, 0.21), (0.06, 0.06, 0.42), 0)
                add_box(bm_infra, (side * 10.71, sy, 0.55), (0.06, 0.06, 1.10), 0)

    # Park Benches tucked against baseline fence (Y=2.92 -> z_gltf=-2.92)
    for bx in (-4.4, 4.4):
        add_box(bm_infra, (bx, 2.90, 0.44), (2.2, 0.42, 0.06), 3)
        add_box(bm_infra, (bx, 3.06, 0.72), (2.2, 0.06, 0.34), 3)
        add_box(bm_infra, (bx - 0.85, 2.90, 0.22), (0.08, 0.38, 0.44), 0)
        add_box(bm_infra, (bx + 0.85, 2.90, 0.22), (0.08, 0.38, 0.44), 0)

    finalize_bmesh_object(
        "NightParkInfra",
        bm_infra,
        [mat_steel, mat_galv, mat_concrete, mat_wood, mat_led_warm],
        col,
        smooth=False,
        uv_scale=0.5,
    )

    # 3. CHAIN-LINK MESH PANELS (separate object with tiled diamond alpha UVs!)
    bm_fence = bmesh.new()
    # Baseline wall mesh (-8.85..+8.85, Y=3.15, Z=0.14..3.10)
    add_box(bm_fence, (0, 3.15, 1.62), (17.7, 0.012, 2.96), 0)
    # Left & Right mesh panels
    add_box(bm_fence, (-8.85, -5.225, 1.62), (0.012, 16.75, 2.96), 0)
    add_box(bm_fence, (8.85, -5.225, 1.62), (0.012, 16.75, 2.96), 0)
    finalize_bmesh_object(
        "NightParkChainLink",
        bm_fence,
        [mat_chain],
        col,
        smooth=False,
        uv_scale=1.15,
    )

    # 4. URBAN BROWNSTONES, WATER TOWER, TREES & ILLUMINATED SKYLINE
    bm_city = bmesh.new()
    rng = random.Random(42)

    # Stylized Brick Brownstones behind baseline & outer alleys
    buildings = [
        # (x, y_blender, w, d, h, mat_idx)
        (-13.5, 9.5, 7.0, 6.2, 13.5, 0),
        (-6.2, 11.2, 6.8, 6.5, 15.8, 0),
        (1.0, 12.0, 7.2, 6.8, 13.0, 0),
        (8.4, 10.6, 7.0, 6.4, 17.2, 0),
        (15.2, 8.8, 6.6, 6.2, 14.0, 0),
        # Flank buildings outside bleachers
        (-16.5, -1.2, 6.2, 9.5, 13.0, 1),
        (-17.0, -11.5, 6.8, 9.2, 16.5, 0),
        (16.5, -1.5, 6.2, 9.5, 14.5, 0),
        (17.0, -11.8, 6.8, 9.2, 11.8, 1),
        # Distant tall towers for deep skyline parallax
        (-19.0, 21.0, 8.5, 8.5, 27.0, 0),
        (-8.0, 23.5, 9.0, 8.8, 32.0, 0),
        (4.5, 22.0, 8.2, 8.2, 25.0, 0),
        (16.0, 20.5, 8.8, 8.5, 29.5, 0),
    ]
    for bx, by, bw, bd, bh, mi in buildings:
        add_box(bm_city, (bx, by, bh * 0.5), (bw, bd, bh), mi)
        # Roof parapet ledge
        add_box(bm_city, (bx, by, bh + 0.25), (bw + 0.35, bd + 0.35, 0.50), 1)
        # Rooftop HVAC unit
        add_box(bm_city, (bx + rng.uniform(-1.0, 1.0), by + rng.uniform(-1.0, 1.0), bh + 0.85), (1.4, 1.1, 0.7), 2)

    # Classic Brooklyn wooden water tower on steel stilts atop brownstone (8.4, 10.6, 17.2)
    wt_x, wt_y, wt_z = 8.4, 10.6, 17.7
    for lx in (-0.8, 0.8):
        for ly in (-0.8, 0.8):
            add_cyl(bm_city, (wt_x + lx, wt_y + ly, wt_z), (wt_x + lx * 0.65, wt_y + ly * 0.65, wt_z + 2.2), 0.06, 0.05, segs=6, mat_index=2)
    add_cyl(bm_city, (wt_x, wt_y, wt_z + 2.2), (wt_x, wt_y, wt_z + 4.3), 1.15, 1.12, segs=12, mat_index=4)
    add_cyl(bm_city, (wt_x, wt_y, wt_z + 4.3), (wt_x, wt_y, wt_z + 5.15), 1.24, 0.06, segs=12, mat_index=2)

    # Stylized night park trees outside the chain-link perimeter
    tree_spots = [(-11.8, 4.8), (11.8, 4.8), (-11.6, -5.8), (11.6, -5.8), (-11.5, -13.5), (11.5, -13.5)]
    for tx, ty in tree_spots:
        add_cyl(bm_city, (tx, ty, 0.0), (tx, ty, 2.8), 0.19, 0.12, segs=7, mat_index=4)
        for ox, oy, oz, rad in [(0, 0, 3.8, 1.45), (-0.7, 0.4, 3.3, 1.05), (0.65, -0.35, 3.5, 1.12)]:
            mat = Matrix.Translation((tx + ox, ty + oy, oz))
            ret = bmesh.ops.create_icosphere(bm_city, subdivisions=2, radius=rad, matrix=mat)
            verts = ret["verts"]
            for f in bm_city.faces:
                if all(v in verts for v in f.verts):
                    f.material_index = 3

    finalize_bmesh_object(
        "NightParkSkyline",
        bm_city,
        [mat_skyline, mat_brick, mat_steel, mat_foliage, mat_wood],
        col,
        smooth=False,
        uv_scale=0.14,
    )

    # Export clean GLB for Vite public/assets
    glb_path = os.path.join(pub_dir, "court_night_park.glb")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_image_format="AUTO",
    )
    print(f"Exported Night Park arena GLB -> {glb_path}")


if __name__ == "__main__":
    main()
