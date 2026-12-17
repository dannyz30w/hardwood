"""
Builds public/assets/court_indoor_gym.glb in headless Blender 5.3.
Classic high-gloss urban indoor gym: hydraulic stanchion, padded baseline crash wall,
LED wall scoreboard, double exit doors, left/right 4-tier bleachers, exposed overhead steel
trusses + high-bay fixtures positioned safely outside camera sightlines (high_arc & sideline).
"""
import os
import bpy
import bmesh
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
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = base_rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission[:3], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_box(bm, center, size, mat_index=0, rot_euler=(0, 0, 0)):
    sx, sy, sz = size
    mat = (
        Matrix.Translation(center)
        @ Matrix.Rotation(rot_euler[2], 4, "Z")
        @ Matrix.Rotation(rot_euler[1], 4, "Y")
        @ Matrix.Rotation(rot_euler[0], 4, "X")
        @ Matrix.Diagonal((sx, sy, sz, 1.0))
    )
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = ret["verts"]
    for f in bm.faces:
        if all(v in verts for v in f.verts):
            f.material_index = mat_index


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
    q = vec.normalized().to_track_quat("Z", "Y").to_matrix().to_4x4()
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


def finalize_bmesh_object(name, bm, materials, col, uv_scale=1.0):
    mesh = bpy.data.meshes.new(name + "Mesh")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    for m in materials:
        obj.data.materials.append(m)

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
    return obj


def main():
    clear_scene()
    col = ensure_collection("IndoorGymArena")
    root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    pub_dir = os.path.join(root_dir, "public", "assets")
    os.makedirs(pub_dir, exist_ok=True)

    mat_steel = make_pbr_mat("GymSteel", (0.10, 0.12, 0.16, 1.0), roughness=0.35, metallic=0.84)
    mat_alu = make_pbr_mat("GymAlu", (0.72, 0.75, 0.80, 1.0), roughness=0.25, metallic=0.86)
    mat_crimson = make_pbr_mat("GymPadCrimson", (0.55, 0.10, 0.13, 1.0), roughness=0.58, metallic=0.05)
    mat_navy = make_pbr_mat("GymBleacherNavy", (0.09, 0.14, 0.26, 1.0), roughness=0.55, metallic=0.08)
    mat_brick = make_pbr_mat("GymBrickWall", (0.28, 0.13, 0.11, 1.0), roughness=0.86, metallic=0.02)
    mat_plaster = make_pbr_mat("GymUpperWall", (0.14, 0.16, 0.22, 1.0), roughness=0.78, metallic=0.02)
    mat_wood = make_pbr_mat("GymTimber", (0.54, 0.34, 0.18, 1.0), roughness=0.45, metallic=0.02)
    mat_gold = make_pbr_mat("GymBannerGold", (0.85, 0.62, 0.18, 1.0), roughness=0.42, metallic=0.25)
    mat_led_amber = make_pbr_mat("GymScoreLED", (1.0, 0.42, 0.10, 1.0), roughness=0.2, emission=(1.0, 0.38, 0.08), emission_strength=2.2)
    mat_bay_led = make_pbr_mat("GymHighBayLED", (1.0, 0.96, 0.86, 1.0), roughness=0.2, emission=(1.0, 0.94, 0.82), emission_strength=3.0)

    # 1. PRO ARENA STANCHION
    bm_hoop = bmesh.new()
    add_box(bm_hoop, (0, 2.52, 0.08), (1.04, 1.32, 0.16), 0)
    add_box(bm_hoop, (0, 2.38, 1.12), (0.48, 0.58, 1.92), 2)
    add_box(bm_hoop, (0, 2.38, 2.02), (0.50, 0.60, 0.08), 3)
    add_cyl(bm_hoop, (0, 2.48, 0.16), (0, 2.22, 3.44), 0.14, 0.11, segs=12, mat_index=0)
    add_box(bm_hoop, (0, 1.34, 3.44), (0.20, 1.84, 0.20), 0)
    add_cyl(bm_hoop, (-0.10, 2.22, 2.45), (-0.42, 0.48, 3.35), 0.035, 0.035, segs=8, mat_index=0)
    add_cyl(bm_hoop, (0.10, 2.22, 2.45), (0.42, 0.48, 3.35), 0.035, 0.035, segs=8, mat_index=0)
    add_box(bm_hoop, (0, 0.41, 3.99), (1.90, 0.065, 0.045), 1)
    add_box(bm_hoop, (0, 0.41, 2.88), (1.90, 0.065, 0.045), 1)
    add_box(bm_hoop, (-0.93, 0.41, 3.435), (0.045, 0.065, 1.11), 1)
    add_box(bm_hoop, (0.93, 0.41, 3.435), (0.045, 0.065, 1.11), 1)
    add_box(bm_hoop, (0, 0.43, 4.18), (0.10, 0.10, 0.36), 0)
    add_box(bm_hoop, (0, 0.42, 4.46), (0.58, 0.20, 0.34), 0)
    add_box(bm_hoop, (0, 0.315, 4.46), (0.46, 0.02, 0.22), 4)
    finalize_bmesh_object(
        "IndoorGymStanchion",
        bm_hoop,
        [mat_steel, mat_alu, mat_crimson, mat_gold, mat_led_amber],
        col,
        uv_scale=0.5,
    )

    # 2. INDOOR GYM WALLS, PADDING, SCOREBOARD, TRUSSES & BLEACHERS
    bm_gym = bmesh.new()
    # Hardwood perimeter trim
    add_box(bm_gym, (0, 1.69, 0.015), (15.56, 0.18, 0.04), 3)
    add_box(bm_gym, (0, -12.79, 0.015), (15.56, 0.18, 0.04), 3)
    add_box(bm_gym, (-7.69, -5.55, 0.015), (0.18, 14.66, 0.04), 3)
    add_box(bm_gym, (7.69, -5.55, 0.015), (0.18, 14.66, 0.04), 3)

    # Baseline Wall (Y_blender = +3.9 -> z_gltf = -3.9, brick lower + slate upper + steel columns)
    add_box(bm_gym, (0, 4.05, 2.2), (24.4, 0.45, 4.4), 4)
    add_box(bm_gym, (0, 4.05, 6.8), (24.4, 0.45, 4.8), 5)
    # Left Wall (X = -12.0, kept clear on Right X > +11.5 so Sideline Broadcast camera has clear view!)
    add_box(bm_gym, (-12.0, -5.0, 2.2), (0.45, 18.4, 4.4), 4)
    add_box(bm_gym, (-12.0, -5.0, 6.8), (0.45, 18.4, 4.8), 5)
    # Far Right Wall outside Sideline camera X = +14.6
    add_box(bm_gym, (14.6, -5.0, 2.2), (0.45, 18.4, 4.4), 4)
    add_box(bm_gym, (14.6, -5.0, 6.8), (0.45, 18.4, 4.8), 5)

    # Vertical steel I-columns along walls
    for px in (-11.75, -5.8, 0.0, 5.8):
        add_box(bm_gym, (px, 3.76, 4.6), (0.28, 0.24, 9.2), 0)
    for py in (2.0, -3.5, -9.0):
        add_box(bm_gym, (-11.72, py, 4.6), (0.24, 0.28, 9.2), 0)

    # Padded baseline wall mats (crimson cushions behind stanchion & baseline)
    for mx in (-6.8, -4.4, -2.0, 2.0, 4.4, 6.8):
        add_box(bm_gym, (mx, 3.78, 1.25), (2.25, 0.14, 2.3), 2)
    # Exit doors + illuminated frames
    for dx in (-9.6, 9.6):
        add_box(bm_gym, (dx, 3.80, 1.15), (1.85, 0.12, 2.3), 0)
        add_box(bm_gym, (dx, 3.73, 2.45), (0.52, 0.08, 0.18), 8)  # Exit sign

    # Wall Scoreboard above baseline padding (centered X=0, Y=3.74, Z=6.3)
    add_box(bm_gym, (0, 3.74, 6.2), (4.4, 0.22, 1.65), 0)
    add_box(bm_gym, (-1.1, 3.62, 6.25), (0.95, 0.04, 0.72), 8)
    add_box(bm_gym, (1.1, 3.62, 6.25), (0.95, 0.04, 0.72), 8)
    add_box(bm_gym, (0.0, 3.62, 6.42), (0.72, 0.04, 0.36), 8)

    # Championship Banners along left upper wall & baseline
    for bi, bx in enumerate((-8.2, -5.8, 5.8, 8.2)):
        add_box(bm_gym, (bx, 3.74, 7.35), (1.15, 0.05, 1.95), 3 if bi % 2 == 0 else 2)
        add_box(bm_gym, (bx, 3.71, 7.35), (0.85, 0.03, 0.24), 7)

    # Exposed Overhead Steel Roof Trusses & High-Bay Lamps (Z = 8.9..9.9 so well above High Arc Y=8.6!)
    for ty in (1.2, -3.5, -8.2):
        add_box(bm_gym, (1.3, ty, 8.95), (26.8, 0.20, 0.24), 0)
        add_box(bm_gym, (1.3, ty, 9.75), (26.8, 0.18, 0.20), 0)
        for sx in (-9.0, -4.5, 0.0, 4.5, 9.0):
            add_cyl(bm_gym, (sx, ty, 8.95), (sx + 2.2, ty, 9.75), 0.05, 0.05, segs=6, mat_index=0)
            # High-bay light fixtures
            add_box(bm_gym, (sx, ty, 8.70), (0.68, 0.42, 0.18), 0)
            add_box(bm_gym, (sx, ty, 8.60), (0.56, 0.32, 0.04), 9)

    # Indoor 3-Tier Cushioned Bleachers on both Left & Right sidelines (exact match for CourtCrowd!)
    for side in (-1.0, 1.0):
        for b_start in (-0.8, -6.2):
            b_mid_y = b_start - 2.2
            for tier in range(3):
                step_x = side * (9.75 + tier * 0.48)
                step_z = 0.42 + tier * 0.34
                add_box(bm_gym, (step_x, b_mid_y, step_z), (0.42, 4.15, 0.10), 3)
                add_box(bm_gym, (step_x + side * 0.18, b_mid_y, step_z - 0.16), (0.06, 4.15, 0.26), 6)
    # Baseline benches
    for bx in (-4.4, 4.4):
        add_box(bm_gym, (bx, 2.90, 0.44), (2.2, 0.44, 0.07), 6)
        add_box(bm_gym, (bx, 3.08, 0.72), (2.2, 0.06, 0.34), 3)

    finalize_bmesh_object(
        "IndoorGymArena",
        bm_gym,
        [mat_steel, mat_alu, mat_crimson, mat_navy, mat_brick, mat_plaster, mat_wood, mat_gold, mat_led_amber, mat_bay_led],
        col,
        uv_scale=0.35,
    )

    glb_path = os.path.join(pub_dir, "court_indoor_gym.glb")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
    )
    print(f"Exported Indoor Gym GLB -> {glb_path}")


if __name__ == "__main__":
    main()
