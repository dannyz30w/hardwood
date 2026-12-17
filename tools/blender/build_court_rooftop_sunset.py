"""
Builds public/assets/court_rooftop_sunset.glb in headless Blender 5.3.
Sunset rooftop park arena: parapet wall with graffiti-inspired color trim blocks,
safety chain-link top rail, stairwell bulkhead, HVAC chillers, water tower, bleachers,
pro stanchion, and Art Deco Midtown skyscrapers bathed in warm golden-hour tones.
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


def load_or_create_chain_tex(out_dir):
    chain_path = os.path.join(out_dir, "chainlink_tex.png")
    if os.path.exists(chain_path):
        return bpy.data.images.load(chain_path)
    size = 512
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / size
    u, v = xx * 4.0, yy * 4.0
    wire = (np.abs(((u + v) % 1.0) - 0.5) < 0.065) | (np.abs(((u - v) % 1.0) - 0.5) < 0.065)
    arr = np.zeros((size, size, 4), dtype=np.float32)
    arr[wire] = [0.64, 0.60, 0.56, 0.88]
    img = bpy.data.images.new("ChainLinkTexRoof", width=size, height=size, alpha=True)
    img.pixels.foreach_set(arr.ravel())
    img.filepath_raw = chain_path
    img.file_format = "PNG"
    img.save()
    return img


def main():
    clear_scene()
    col = ensure_collection("RooftopSunsetArena")
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "out"))
    root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    pub_dir = os.path.join(root_dir, "public", "assets")
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(pub_dir, exist_ok=True)

    chain_tex = load_or_create_chain_tex(out_dir)

    mat_steel = make_pbr_mat("RoofSteelDark", (0.11, 0.10, 0.14, 1.0), roughness=0.40, metallic=0.80)
    mat_galv = make_pbr_mat("RoofGalv", (0.45, 0.44, 0.48, 1.0), roughness=0.35, metallic=0.82)
    mat_pad = make_pbr_mat("RoofPadPlum", (0.24, 0.17, 0.37, 1.0), roughness=0.65, metallic=0.05)
    mat_coral = make_pbr_mat("RoofCoralAccent", (0.94, 0.42, 0.24, 1.0), roughness=0.45, metallic=0.10)
    mat_teal = make_pbr_mat("RoofTealMural", (0.14, 0.56, 0.66, 1.0), roughness=0.58, metallic=0.05)
    mat_concrete = make_pbr_mat("RoofConcrete", (0.26, 0.23, 0.27, 1.0), roughness=0.88, metallic=0.02)
    mat_wood = make_pbr_mat("RoofTimber", (0.48, 0.29, 0.16, 1.0), roughness=0.62, metallic=0.02)
    mat_skyline_warm = make_pbr_mat("MidtownWarmBrick", (0.34, 0.22, 0.22, 1.0), roughness=0.78, metallic=0.08)
    mat_skyline_glass = make_pbr_mat(
        "MidtownSunsetGlass",
        (0.28, 0.24, 0.36, 1.0),
        roughness=0.22,
        metallic=0.45,
        emission=(0.95, 0.52, 0.24),
        emission_strength=0.35,
    )
    mat_led_amber = make_pbr_mat("RoofClockLED", (1.0, 0.46, 0.16, 1.0), roughness=0.2, emission=(1.0, 0.45, 0.15), emission_strength=2.2)

    mat_chain = bpy.data.materials.new(name="RoofChainLinkAlpha")
    mat_chain.blend_method = "CLIP"
    mat_chain.alpha_threshold = 0.35
    nt = mat_chain.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.36
    bsdf.inputs["Metallic"].default_value = 0.72
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = chain_tex
    nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_node.outputs["Alpha"], bsdf.inputs["Alpha"])

    # 1. PRO ROOFTOP STANCHION
    bm_hoop = bmesh.new()
    add_box(bm_hoop, (0, 2.52, 0.08), (1.02, 1.30, 0.16), 0)
    add_box(bm_hoop, (0, 2.38, 1.12), (0.46, 0.56, 1.92), 2)
    add_box(bm_hoop, (0, 2.38, 2.02), (0.48, 0.58, 0.08), 3)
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
        "RooftopStanchion",
        bm_hoop,
        [mat_steel, mat_galv, mat_pad, mat_coral, mat_led_amber],
        col,
        uv_scale=0.5,
    )

    # 2. ROOFTOP PARAPET WALL + BLEACHERS + HVAC + STAIRWELL BULKHEAD + WATER TOWER
    bm_infra = bmesh.new()
    # Hardwood curb
    add_box(bm_infra, (0, 1.69, 0.015), (15.56, 0.18, 0.04), 2)
    add_box(bm_infra, (0, -12.79, 0.015), (15.56, 0.18, 0.04), 2)
    add_box(bm_infra, (-7.69, -5.55, 0.015), (0.18, 14.66, 0.04), 2)
    add_box(bm_infra, (7.69, -5.55, 0.015), (0.18, 14.66, 0.04), 2)

    # Concrete rooftop parapet wall (left/right/baseline) + stone cap + mural color accents
    add_box(bm_infra, (0, 3.25, 0.55), (18.4, 0.36, 1.10), 2)
    add_box(bm_infra, (0, 3.25, 1.13), (18.5, 0.44, 0.08), 5)  # cap ledge
    add_box(bm_infra, (-8.95, -5.25, 0.55), (0.36, 17.2, 1.10), 2)
    add_box(bm_infra, (-8.95, -5.25, 1.13), (0.44, 17.3, 0.08), 5)
    add_box(bm_infra, (8.95, -5.25, 0.55), (0.36, 17.2, 1.10), 2)
    add_box(bm_infra, (8.95, -5.25, 1.13), (0.44, 17.3, 0.08), 5)

    # Street-art mural color panels inlaid on baseline parapet
    add_box(bm_infra, (-5.5, 3.05, 0.56), (3.4, 0.04, 0.68), 4)
    add_box(bm_infra, (5.5, 3.05, 0.56), (3.4, 0.04, 0.68), 3)

    # Fence rails on top of parapet (z=1.15..3.05)
    for sx in (-8.95, 8.95):
        for rz in (1.20, 2.15, 3.05):
            add_cyl(bm_infra, (sx, 3.25, rz), (sx, -13.6, rz), 0.03, 0.03, segs=8, mat_index=1)
        for py in np.linspace(3.25, -13.6, 8):
            add_cyl(bm_infra, (sx, float(py), 1.12), (sx, float(py), 3.08), 0.042, 0.04, segs=8, mat_index=1)
    for rz in (1.20, 2.15, 3.05):
        add_cyl(bm_infra, (-8.95, 3.25, rz), (8.95, 3.25, rz), 0.03, 0.03, segs=8, mat_index=1)
    for px in np.linspace(-8.95, 8.95, 8):
        add_cyl(bm_infra, (float(px), 3.25, 1.12), (float(px), 3.25, 3.08), 0.042, 0.04, segs=8, mat_index=1)

    # Rooftop Stairwell Bulkhead (back-left) & HVAC Chillers + Water Tower (back-right)
    add_box(bm_infra, (-11.2, 1.4, 1.85), (3.2, 3.6, 3.7), 6)
    add_box(bm_infra, (-11.2, 1.4, 3.78), (3.4, 3.8, 0.16), 2)
    add_box(bm_infra, (11.2, 1.8, 0.72), (2.2, 2.0, 1.44), 1)
    # Rooftop water tower
    wt_x, wt_y = 11.4, -2.5
    for lx in (-0.75, 0.75):
        for ly in (-0.75, 0.75):
            add_cyl(bm_infra, (wt_x + lx, wt_y + ly, 0), (wt_x + lx * 0.65, wt_y + ly * 0.65, 2.4), 0.06, 0.05, segs=6, mat_index=0)
    add_cyl(bm_infra, (wt_x, wt_y, 2.4), (wt_x, wt_y, 4.5), 1.1, 1.05, segs=12, mat_index=5)
    add_cyl(bm_infra, (wt_x, wt_y, 4.5), (wt_x, wt_y, 5.25), 1.2, 0.06, segs=12, mat_index=0)

    # Bleachers & Baseline Benches (kept at matching world positions for CrowdCrowd!)
    for side in (-1.0, 1.0):
        for b_start in (-0.8, -6.2):
            b_mid_y = b_start - 2.2
            for tier in range(3):
                step_x = side * (9.75 + tier * 0.48)
                step_z = 0.42 + tier * 0.34
                add_box(bm_infra, (step_x, b_mid_y, step_z), (0.38, 4.1, 0.07), 5)
    for bx in (-4.4, 4.4):
        add_box(bm_infra, (bx, 2.90, 0.44), (2.2, 0.42, 0.06), 5)
        add_box(bm_infra, (bx, 3.06, 0.72), (2.2, 0.06, 0.34), 5)

    finalize_bmesh_object(
        "RooftopInfra",
        bm_infra,
        [mat_steel, mat_galv, mat_concrete, mat_coral, mat_teal, mat_wood, mat_skyline_warm],
        col,
        uv_scale=0.5,
    )

    # 3. SAFETY CHAIN LINK UPPER PANEL
    bm_fence = bmesh.new()
    add_box(bm_fence, (0, 3.25, 2.12), (17.9, 0.012, 1.90), 0)
    add_box(bm_fence, (-8.95, -5.25, 2.12), (0.012, 16.85, 1.90), 0)
    add_box(bm_fence, (8.95, -5.25, 2.12), (0.012, 16.85, 1.90), 0)
    finalize_bmesh_object("RooftopChainLink", bm_fence, [mat_chain], col, uv_scale=1.2)

    # 4. ART DECO MIDTOWN SUNSET SKYLINE (extending below rooftop deck z = -22..+26)
    bm_sky = bmesh.new()
    sky_towers = [
        (-16.0, 14.0, 7.5, 7.0, 36.0, 0),
        (-7.5, 16.5, 8.2, 7.5, 42.0, 1),
        (2.0, 17.0, 7.8, 7.5, 38.0, 0),
        (11.0, 15.0, 8.0, 7.2, 46.0, 1),
        (18.5, 12.5, 7.2, 7.2, 34.0, 0),
        (-18.5, 2.0, 7.0, 9.0, 31.0, 0),
        (-19.0, -10.0, 7.2, 9.5, 35.0, 1),
        (18.5, 1.5, 7.0, 9.0, 33.0, 1),
        (19.0, -10.5, 7.5, 9.5, 30.0, 0),
    ]
    for tx, ty, tw, td, th, mi in sky_towers:
        base_z = -22.0
        add_box(bm_sky, (tx, ty, base_z + th * 0.5), (tw, td, th), mi)
        # Stepped Art Deco crown spire on tall towers
        top_z = base_z + th
        add_box(bm_sky, (tx, ty, top_z + 1.6), (tw * 0.62, td * 0.62, 3.2), mi)
        add_cyl(bm_sky, (tx, ty, top_z + 3.2), (tx, ty, top_z + 6.5), 0.14, 0.04, segs=6, mat_index=0)

    finalize_bmesh_object("RooftopSkyline", bm_sky, [mat_skyline_warm, mat_skyline_glass], col, uv_scale=0.15)

    glb_path = os.path.join(pub_dir, "court_rooftop_sunset.glb")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
    )
    print(f"Exported Rooftop Sunset GLB -> {glb_path}")


if __name__ == "__main__":
    main()
