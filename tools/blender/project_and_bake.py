import json
import math
import os
import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ATLAS_SIZE = 2048
BAKE_SIZE = 1024


def load_image_rgb(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    arr = np.array(img.pixels[:], dtype=np.float32).reshape((h, w, 4))[:, :, :3]
    bpy.data.images.remove(img)
    return arr


def load_eroded_mask(path, radius=3):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    arr = np.array(img.pixels[:], dtype=np.float32).reshape((h, w, 4))[:, :, 0]
    bpy.data.images.remove(img)

    binary = (arr > 0.5)
    eroded = binary.copy()
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dx == 0 and dy == 0:
                continue
            shifted = np.roll(np.roll(binary, dy, axis=0), dx, axis=1)
            eroded &= shifted
    return eroded.astype(np.float32)


def compute_mask_bbox(binary_mask):
    """Returns normalized (u0, u1, v0, v1) bounding box of True pixels in (H, W) array."""
    ys, xs = np.where(binary_mask)
    if len(xs) == 0:
        return (0.0, 1.0, 0.0, 1.0)
    h, w = binary_mask.shape
    return (
        float(xs.min()) / max(1, w - 1),
        float(xs.max()) / max(1, w - 1),
        float(ys.min()) / max(1, h - 1),
        float(ys.max()) / max(1, h - 1),
    )


def remap_bbox_uv(u, v, src_box, dst_box):
    """Affinely remaps normalized (u, v) from clay silhouette bbox into painted image bbox."""
    su0, su1, sv0, sv1 = src_box
    du0, du1, dv0, dv1 = dst_box
    u_norm = (u - su0) / max(1e-4, su1 - su0)
    v_norm = (v - sv0) / max(1e-4, sv1 - sv0)
    return (
        np.clip(du0 + u_norm * (du1 - du0), 0.0, 1.0),
        np.clip(dv0 + v_norm * (dv1 - dv0), 0.0, 1.0),
    )


def bilinear_sample(img, u, v):
    """Samples float32 (H, W, C) image at normalized coords u,v in [0,1]."""
    h, w = img.shape[0], img.shape[1]
    x = np.clip(u * (w - 1), 0.0, w - 1.0001)
    y = np.clip(v * (h - 1), 0.0, h - 1.0001)
    x0 = np.floor(x).astype(np.int32)
    y0 = np.floor(y).astype(np.int32)
    x1 = np.minimum(x0 + 1, w - 1)
    y1 = np.minimum(y0 + 1, h - 1)
    fx = (x - x0)[..., None] if img.ndim == 3 else (x - x0)
    fy = (y - y0)[..., None] if img.ndim == 3 else (y - y0)

    c00 = img[y0, x0]
    c10 = img[y0, x1]
    c01 = img[y1, x0]
    c11 = img[y1, x1]
    return (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy


def build_combined_bvh(objs):
    bm = bmesh.new()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in objs:
        temp = bmesh.new()
        temp.from_object(obj, depsgraph)
        temp.transform(obj.matrix_world)
        mesh_tmp = bpy.data.meshes.new("TmpBvh")
        temp.to_mesh(mesh_tmp)
        temp.free()
        bm.from_mesh(mesh_tmp)
        bpy.data.meshes.remove(mesh_tmp)
    bvh = BVHTree.FromBMesh(bm)
    bm.free()
    return bvh


def rasterize_geometry_buffers(objs):
    """
    Rasterizes all hero UV triangles into 2048x2048 world position, world normal,
    valid coverage mask, and object tag buffers (0=body, 1=uniform, 2=shoes).
    """
    pos_buf = np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.float32)
    nrm_buf = np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.float32)
    cov_buf = np.zeros((ATLAS_SIZE, ATLAS_SIZE), dtype=bool)
    tag_buf = np.zeros((ATLAS_SIZE, ATLAS_SIZE), dtype=np.uint8)

    tag_map = {"HeroBody": 0, "HeroUniform": 1, "HeroShoes": 2}

    for obj in objs:
        tag = tag_map.get(obj.name, 0)
        mesh = obj.data
        uv_layer = mesh.uv_layers.active.data
        world_mat = obj.matrix_world
        nrm_mat = world_mat.to_3x3().inverted().transposed()

        v_pos = np.array([(world_mat @ v.co)[:] for v in mesh.vertices], dtype=np.float32)
        v_nrm = np.array([(nrm_mat @ v.normal).normalized()[:] for v in mesh.vertices], dtype=np.float32)

        for poly in mesh.polygons:
            loops = poly.loop_indices
            n_verts = len(loops)
            if n_verts < 3:
                continue
            l0 = loops[0]
            v0_idx = mesh.loops[l0].vertex_index
            uv0 = uv_layer[l0].uv
            for k in range(1, n_verts - 1):
                l1 = loops[k]
                l2 = loops[k + 1]
                v1_idx = mesh.loops[l1].vertex_index
                v2_idx = mesh.loops[l2].vertex_index
                uv1 = uv_layer[l1].uv
                uv2 = uv_layer[l2].uv

                ax, ay = uv0[0] * (ATLAS_SIZE - 1), uv0[1] * (ATLAS_SIZE - 1)
                bx, by = uv1[0] * (ATLAS_SIZE - 1), uv1[1] * (ATLAS_SIZE - 1)
                cx, cy = uv2[0] * (ATLAS_SIZE - 1), uv2[1] * (ATLAS_SIZE - 1)

                min_x = max(0, int(math.floor(min(ax, bx, cx))))
                max_x = min(ATLAS_SIZE - 1, int(math.ceil(max(ax, bx, cx))))
                min_y = max(0, int(math.floor(min(ay, by, cy))))
                max_y = min(ATLAS_SIZE - 1, int(math.ceil(max(ay, by, cy))))
                if max_x < min_x or max_y < min_y:
                    continue

                denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
                if abs(denom) < 1e-8:
                    continue

                xs = np.arange(min_x, max_x + 1, dtype=np.float32) + 0.5
                ys = np.arange(min_y, max_y + 1, dtype=np.float32) + 0.5
                gx, gy = np.meshgrid(xs, ys)

                w0 = ((by - cy) * (gx - cx) + (cx - bx) * (gy - cy)) / denom
                w1 = ((cy - ay) * (gx - cx) + (ax - cx) * (gy - cy)) / denom
                w2 = 1.0 - w0 - w1

                inside = (w0 >= -0.002) & (w1 >= -0.002) & (w2 >= -0.002)
                if not np.any(inside):
                    continue

                iy, ix = np.where(inside)
                py = min_y + iy
                px = min_x + ix
                bw0 = w0[iy, ix][:, None]
                bw1 = w1[iy, ix][:, None]
                bw2 = w2[iy, ix][:, None]

                p_interp = bw0 * v_pos[v0_idx] + bw1 * v_pos[v1_idx] + bw2 * v_pos[v2_idx]
                n_interp = bw0 * v_nrm[v0_idx] + bw1 * v_nrm[v1_idx] + bw2 * v_nrm[v2_idx]
                n_len = np.linalg.norm(n_interp, axis=1, keepdims=True)
                n_interp = np.divide(n_interp, np.maximum(n_len, 1e-6))

                pos_buf[py, px] = p_interp
                nrm_buf[py, px] = n_interp
                cov_buf[py, px] = True
                tag_buf[py, px] = tag

    return pos_buf, nrm_buf, cov_buf, tag_buf


def dilate_atlas(atlas, valid_mask, iterations=14):
    """Spreads valid UV island colors outward into gutter texels to prevent mipmap seams."""
    out = atlas.copy()
    mask = valid_mask.copy()
    for _ in range(iterations):
        inv = ~mask
        if not np.any(inv):
            break
        acc = np.zeros_like(out)
        cnt = np.zeros(mask.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            sm = np.roll(np.roll(mask, dy, axis=0), dx, axis=1)
            sc = np.roll(np.roll(out, dy, axis=0), dx, axis=1)
            acc[sm] += sc[sm]
            cnt[sm] += 1.0
        fill = inv & (cnt > 0)
        out[fill] = acc[fill] / cnt[fill, None]
        mask[fill] = True
    return out


def bake_hp_normal_and_ao(out_dir):
    """
    Bakes 1024x1024 tangent-space Normal map and Ambient Occlusion map from
    Subsurf-2 `_HP` sculpts onto game meshes via Blender Cycles.
    """
    pairs = [
        ("HeroBody_HP", "HeroBody"),
        ("HeroUniform_HP", "HeroUniform"),
        ("HeroShoes_HP", "HeroShoes"),
    ]
    hp_objs = [bpy.data.objects.get(hp_n) for hp_n, _ in pairs]
    lp_objs = [bpy.data.objects.get(lp_n) for _, lp_n in pairs]
    if not all(hp_objs) or not all(lp_objs):
        print("Warning: _HP objects missing; skipping normal/AO bake")
        return None, None

    for hp in hp_objs:
        hp.hide_render = False
        hp.hide_viewport = False

    # Reuse existing HP bakes when unchanged so rapid projection refinements stay fast
    normal_path = os.path.join(out_dir, "hero_normal_1k.png")
    ao_path = os.path.join(out_dir, "hero_ao_1k.png")
    if os.path.exists(normal_path) and os.path.exists(ao_path):
        normal_img = bpy.data.images.load(normal_path, check_existing=False)
        normal_img.name = "HeroNormal1K"
        normal_img.colorspace_settings.name = 'Non-Color'
        normal_img.pack()
        for hp in hp_objs:
            bpy.data.objects.remove(hp, do_unlink=True)
        print("Reusing existing 1K Normal & AO bakes from disk")
        return normal_img, ao_path

    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = False
    scene.render.bake.use_selected_to_active = True
    scene.render.bake.cage_extrusion = 0.035
    scene.render.bake.max_ray_distance = 0.08
    scene.render.bake.margin = 12

    normal_img = bpy.data.images.new("HeroNormal1K", width=BAKE_SIZE, height=BAKE_SIZE, alpha=False)
    normal_img.colorspace_settings.name = 'Non-Color'
    normal_img.generated_color = (0.5, 0.5, 1.0, 1.0)

    ao_img = bpy.data.images.new("HeroAO1K", width=BAKE_SIZE, height=BAKE_SIZE, alpha=False)
    ao_img.colorspace_settings.name = 'Non-Color'
    ao_img.generated_color = (1.0, 1.0, 1.0, 1.0)

    # Create temporary active bake target image nodes on all game materials
    bake_nodes = []
    for lp in lp_objs:
        mat = lp.data.materials[0]
        nt = mat.node_tree
        node = nt.nodes.new(type="ShaderNodeTexImage")
        node.name = "__BakeTarget"
        nt.nodes.active = node
        bake_nodes.append((nt, node))

    # 1. Bake Tangent Normal Map
    for _, node in bake_nodes:
        node.image = normal_img
    scene.cycles.samples = 1
    for idx, (hp, lp) in enumerate(zip(hp_objs, lp_objs)):
        bpy.ops.object.select_all(action='DESELECT')
        hp.select_set(True)
        lp.select_set(True)
        bpy.context.view_layer.objects.active = lp
        scene.render.bake.use_clear = (idx == 0)
        bpy.ops.object.bake(type='NORMAL')
        print(f"Baked NORMAL {hp.name} -> {lp.name}")

    normal_path = os.path.join(out_dir, "hero_normal_1k.png")
    normal_img.filepath_raw = normal_path
    normal_img.file_format = 'PNG'
    normal_img.save()
    normal_img.pack()

    # 2. Bake Ambient Occlusion Map
    for _, node in bake_nodes:
        node.image = ao_img
    scene.cycles.samples = 8
    for idx, (hp, lp) in enumerate(zip(hp_objs, lp_objs)):
        bpy.ops.object.select_all(action='DESELECT')
        hp.select_set(True)
        lp.select_set(True)
        bpy.context.view_layer.objects.active = lp
        scene.render.bake.use_clear = (idx == 0)
        bpy.ops.object.bake(type='AO')
        print(f"Baked AO {hp.name} -> {lp.name}")

    ao_path = os.path.join(out_dir, "hero_ao_1k.png")
    ao_img.filepath_raw = ao_path
    ao_img.file_format = 'PNG'
    ao_img.save()

    for nt, node in bake_nodes:
        nt.nodes.remove(node)

    # Remove HP objects now that maps are baked
    for hp in hp_objs:
        bpy.data.objects.remove(hp, do_unlink=True)

    return normal_img, ao_path


def render_baked_preview(objs, out_path):
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except TypeError:
            continue

    scene.render.resolution_x = 1536
    scene.render.resolution_y = 768
    scene.render.film_transparent = False
    scene.view_settings.view_transform = 'AgX'

    world = scene.world
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0.07, 0.09, 0.14, 1.0)
    bg.inputs["Strength"].default_value = 0.9

    for o in list(bpy.data.objects):
        if o.type == 'LIGHT':
            bpy.data.objects.remove(o, do_unlink=True)

    def add_light(loc, color, energy):
        ld = bpy.data.lights.new("PreviewLight", type='AREA')
        ld.color = color
        ld.energy = energy
        ld.size = 3.0
        lo = bpy.data.objects.new("PreviewLight", ld)
        bpy.context.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 1.05)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()

    add_light((2.8, -3.5, 3.2), (1.0, 0.92, 0.82), 340.0)
    add_light((-3.0, 2.5, 2.8), (0.65, 0.82, 1.0), 220.0)
    add_light((0.0, -3.0, 1.2), (1.0, 1.0, 1.0), 120.0)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_obj.location = (0.0, -5.6, 1.02)
    cam_obj.rotation_euler = (Vector((0, 0, 1.00)) - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam_obj

    clones = []
    placements = [(-0.95, 0.0), (0.0, math.radians(-38.0)), (0.95, math.pi)]
    for idx, (ox, rot_z) in enumerate(placements):
        if idx == 0:
            for o in objs:
                o.location.x = ox
                o.rotation_euler.z = rot_z
        else:
            for o in objs:
                dup = o.copy()
                dup.data = o.data
                bpy.context.collection.objects.link(dup)
                dup.location.x = ox
                dup.rotation_euler.z = rot_z
                clones.append(dup)

    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)

    for c in clones:
        bpy.data.objects.remove(c, do_unlink=True)
    for o in objs:
        o.location.x = 0.0
        o.rotation_euler.z = 0.0


def main():
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "out"))
    blend_path = os.path.join(out_dir, "hero_clay.blend")
    clay_dir = os.path.join(out_dir, "clay_renders")
    mask_dir = os.path.join(clay_dir, "masks")
    paint_dir = os.path.join(out_dir, "painted_renders")

    bpy.ops.wm.open_mainfile(filepath=blend_path)
    with open(os.path.join(clay_dir, "cameras.json"), "r", encoding="utf-8") as f:
        cameras = json.load(f)

    objs = [bpy.data.objects[name] for name in ("HeroBody", "HeroUniform", "HeroShoes")]
    print("Building BVHTree & rasterizing UV geometry buffers...")
    bvh = build_combined_bvh(objs)
    pos_buf, nrm_buf, cov_buf, tag_buf = rasterize_geometry_buffers(objs)

    valid_y, valid_x = np.where(cov_buf)
    pts = pos_buf[valid_y, valid_x]
    nrms = nrm_buf[valid_y, valid_x]
    tags = tag_buf[valid_y, valid_x]
    n_texels = len(valid_y)
    print(f"Covered UV texels: {n_texels} / {ATLAS_SIZE * ATLAS_SIZE}")

    painted_cache = {}
    for fname in os.listdir(paint_dir):
        stem = os.path.splitext(fname)[0]
        painted_cache[stem] = load_image_rgb(os.path.join(paint_dir, fname))

    if "07_back_right_34" not in painted_cache and "08_back_left_34" in painted_cache:
        painted_cache["07_back_right_34"] = np.fliplr(painted_cache["08_back_left_34"])
        print("Synthesized 07_back_right_34 mirror from 08_back_left_34")
    if "13_head_left_34" not in painted_cache and "12_head_right_34" in painted_cache:
        painted_cache["13_head_left_34"] = np.fliplr(painted_cache["12_head_right_34"])
        print("Synthesized 13_head_left_34 mirror from 12_head_right_34")

    color_acc = np.zeros((n_texels, 3), dtype=np.float32)
    weight_acc = np.zeros((n_texels,), dtype=np.float32)

    for cam in cameras:
        name = cam["name"]
        if name not in painted_cache:
            print(f"Skipping {name} (not in painted_cache; covered by cardinal/3-4 views)")
            continue

        img = painted_cache[name]
        mask_path = os.path.join(mask_dir, f"{name}.png")
        mask = load_eroded_mask(mask_path, radius=3)

        # Compute v2 clay mask bbox vs painted foreground bbox (+ eroded painted mask to prevent white halos)
        clay_box = compute_mask_bbox(mask > 0.5)
        paint_fg = (img[:, :, 0] < 0.94) | (img[:, :, 1] < 0.94) | (img[:, :, 2] < 0.94)
        paint_box = compute_mask_bbox(paint_fg)
        paint_eroded = paint_fg.copy()
        for dy in range(-5, 6):
            for dx in range(-5, 6):
                if dx == 0 and dy == 0:
                    continue
                paint_eroded &= np.roll(np.roll(paint_fg, dy, axis=0), dx, axis=1)
        paint_mask = paint_eroded.astype(np.float32)

        loc = np.array(cam["location"], dtype=np.float32)
        right = np.array(cam["right"], dtype=np.float32)
        up = np.array(cam["up"], dtype=np.float32)
        fwd = np.array(cam["forward"], dtype=np.float32)
        ortho_scale = float(cam["ortho_scale"])

        rel = pts - loc
        u_cam = np.dot(rel, right) / ortho_scale + 0.5
        v_cam = np.dot(rel, up) / ortho_scale + 0.5

        ndotl = np.dot(nrms, -fwd)
        cand = (
            (ndotl > 0.28)
            & (u_cam > 0.005)
            & (u_cam < 0.995)
            & (v_cam > 0.005)
            & (v_cam < 0.995)
        )

        # Keep front face painted by 01_front; let consistent full-body views wrap smoothly around sides/crown
        if name in ("12_head_right_34", "13_head_left_34"):
            continue
        if name != "01_front":
            cand &= ~((pts[:, 2] > 1.65) & (np.abs(pts[:, 0]) < 0.072) & (pts[:, 1] < -0.025))
        if name in ("07_back_right_34", "08_back_left_34"):
            cand &= ~((pts[:, 2] > 1.65) & (np.abs(pts[:, 0]) < 0.085) & (pts[:, 1] < 0.0))
        if name == "01_front":
            # Smooth coverage across cheekbones & neck
            cand = (
                (ndotl > 0.16)
                & (u_cam > 0.005)
                & (u_cam < 0.995)
                & (v_cam > 0.005)
                & (v_cam < 0.995)
            )
        if name in ("03_right", "04_left"):
            cand &= ~((tags == 1) & (pts[:, 2] > 0.65) & (pts[:, 2] < 1.38))
            cand &= ~((tags == 0) & (np.abs(pts[:, 0]) < 0.21) & (pts[:, 2] > 0.65) & (pts[:, 2] < 1.56))

        cand_idx = np.where(cand)[0]
        if len(cand_idx) == 0:
            continue

        m_vals = bilinear_sample(mask, u_cam[cand_idx], v_cam[cand_idx])
        cand_idx = cand_idx[m_vals > 0.5]
        if len(cand_idx) == 0:
            continue

        ray_offset = fwd * 5.0
        vis_keep = np.zeros(len(cand_idx), dtype=bool)
        for ii, ti in enumerate(cand_idx):
            p = Vector(pts[ti])
            ro = Vector((p.x - ray_offset[0], p.y - ray_offset[1], p.z - ray_offset[2]))
            rd = Vector((fwd[0], fwd[1], fwd[2]))
            hit_loc, _, _, hit_dist = bvh.ray_cast(ro, rd, 6.0)
            if hit_loc is not None and hit_dist >= 4.975:
                vis_keep[ii] = True

        vis_idx = cand_idx[vis_keep]
        if len(vis_idx) == 0:
            continue

        u_s, v_s = remap_bbox_uv(u_cam[vis_idx], v_cam[vis_idx], clay_box, paint_box)
        if name == "01_front":
            # Blend smoothly toward unstretched centered U near face/torso core so facial features never stretch
            core_w = np.clip(1.0 - (np.abs(pts[vis_idx, 0]) - 0.14) / 0.12, 0.0, 1.0)
            u_center = np.clip(0.5 + (u_cam[vis_idx] - 0.5) * 1.01, 0.0, 1.0)
            u_s = u_s * (1.0 - core_w) + u_center * core_w

        # Filter out painted white/jersey bleed on skin & reject skin tones bleeding onto white jersey collar/straps
        pm_vals = bilinear_sample(paint_mask, u_s, v_s)
        rgb = bilinear_sample(img, u_s, v_s)

        is_eye_region = (
            (np.abs(pts[vis_idx, 0]) < 0.058)
            & (pts[vis_idx, 1] < -0.050)
            & (pts[vis_idx, 2] > 1.77)
            & (pts[vis_idx, 2] < 1.84)
        )
        is_body_skin = (tags[vis_idx] == 0) & (pts[vis_idx, 2] > 0.31) & (pts[vis_idx, 2] <= 1.62)
        is_head_skin = (tags[vis_idx] == 0) & (pts[vis_idx, 2] > 1.62) & (pts[vis_idx, 2] < 1.84) & ~is_eye_region
        luma = 0.299 * rgb[:, 0] + 0.587 * rgb[:, 1] + 0.114 * rgb[:, 2]
        is_warm_skin = (rgb[:, 0] > rgb[:, 1] + 0.03) & (rgb[:, 1] > rgb[:, 2] + 0.02) & (rgb[:, 0] < 0.78)
        is_white_hair_bleed = (tags[vis_idx] == 0) & (pts[vis_idx, 2] >= 1.84) & ((pm_vals < 0.5) | (luma > 0.62))
        is_bad_body_skin = is_body_skin & ((pm_vals < 0.5) | ~is_warm_skin)
        is_bad_head_skin = is_head_skin & ((pm_vals < 0.5) | (luma > 0.68) | (rgb[:, 2] > rgb[:, 0] + 0.02))
        is_skin_on_jersey = (tags[vis_idx] == 1) & (luma < 0.74) & (rgb[:, 2] <= rgb[:, 0] + 0.03) & (rgb[:, 0] < 0.70)
        reject = is_white_hair_bleed | is_bad_body_skin | is_bad_head_skin | is_skin_on_jersey
        vis_idx = vis_idx[~reject]
        rgb = rgb[~reject]
        if len(vis_idx) == 0:
            continue

        w = (ndotl[vis_idx] ** 4)
        if cam["is_head_closeup"]:
            w *= 1.2
        elif name == "01_front":
            w *= 3.5
        elif name == "02_back":
            w *= 1.8

        color_acc[vis_idx] += rgb * w[:, None]
        weight_acc[vis_idx] += w
        print(f"Projected {name}: {len(vis_idx)} visible texels")

    resolved = np.zeros((n_texels, 3), dtype=np.float32)
    hit = weight_acc > 1e-6
    resolved[hit] = color_acc[hit] / weight_acc[hit, None]

    miss = ~hit
    if np.any(miss):
        miss_hair = miss & (tags == 0) & (pts[:, 2] > 1.84)
        miss_sock = miss & (tags == 0) & (pts[:, 2] <= 0.30)
        miss_skin = miss & (tags == 0) & ~miss_hair & ~miss_sock
        miss_unif = miss & (tags == 1)
        miss_sole = miss & (tags == 2) & (pts[:, 2] <= 0.024)
        miss_shoe = miss & (tags == 2) & (pts[:, 2] > 0.024)

        resolved[miss_hair] = np.array([0.13, 0.09, 0.07], dtype=np.float32)
        resolved[miss_sock] = np.array([0.91, 0.91, 0.92], dtype=np.float32)
        resolved[miss_skin] = np.array([0.52, 0.30, 0.19], dtype=np.float32)
        resolved[miss_unif] = np.array([0.92, 0.91, 0.89], dtype=np.float32)
        resolved[miss_sole] = np.array([0.74, 0.58, 0.34], dtype=np.float32)
        resolved[miss_shoe] = np.array([0.15, 0.30, 0.65], dtype=np.float32)
        print(f"Fallback filled {int(np.sum(miss))} underside/crevice texels")

    atlas_rgb = np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.float32)
    atlas_rgb[valid_y, valid_x] = np.clip(resolved, 0.0, 1.0)
    atlas_rgb = dilate_atlas(atlas_rgb, cov_buf, iterations=14)

    # Bake 1K high-poly Tangent Normal + AO maps BEFORE saving final albedo atlas
    normal_img, ao_path = bake_hp_normal_and_ao(out_dir)
    if ao_path and os.path.exists(ao_path):
        ao_full = load_image_rgb(ao_path)[:, :, 0]
        if ao_full.shape[0] != ATLAS_SIZE:
            gy, gx = np.meshgrid(
                np.linspace(0, 1, ATLAS_SIZE, dtype=np.float32),
                np.linspace(0, 1, ATLAS_SIZE, dtype=np.float32),
                indexing='ij',
            )
            ao_sampled = bilinear_sample(ao_full, gx, gy)
        else:
            ao_sampled = ao_full
        # Gently fold micro-crease AO (0.80..1.00) into baked albedo for crisp muscle/cloth definition
        ao_factor = (0.80 + 0.20 * np.clip(ao_sampled, 0.0, 1.0))[:, :, None]
        atlas_rgb[valid_y, valid_x] = np.clip(atlas_rgb[valid_y, valid_x] * ao_factor[valid_y, valid_x], 0.0, 1.0)
        atlas_rgb = dilate_atlas(atlas_rgb, cov_buf, iterations=6)

    atlas_rgba = np.concatenate(
        [atlas_rgb, np.ones((ATLAS_SIZE, ATLAS_SIZE, 1), dtype=np.float32)],
        axis=2,
    )
    albedo_path = os.path.join(out_dir, "hero_albedo_2k.png")
    out_img = bpy.data.images.new("HeroAlbedo2K", width=ATLAS_SIZE, height=ATLAS_SIZE, alpha=False)
    out_img.pixels.foreach_set(atlas_rgba.ravel())
    out_img.filepath_raw = albedo_path
    out_img.file_format = 'PNG'
    out_img.save()
    out_img.pack()
    print(f"Saved 2K baked atlas to {albedo_path}")

    rough_map = {"Mat_Hero_Body": 0.48, "Mat_Hero_Uniform": 0.78, "Mat_Hero_Shoes": 0.40}
    for mat_name, rough in rough_map.items():
        mat = bpy.data.materials.get(mat_name)
        if not mat:
            continue
        nt = mat.node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        for n in list(nt.nodes):
            if n != bsdf and n.type != "OUTPUT_MATERIAL":
                nt.nodes.remove(n)
        tex = nt.nodes.new(type="ShaderNodeTexImage")
        tex.image = out_img
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = 0.0

        if normal_img is not None:
            ntex = nt.nodes.new(type="ShaderNodeTexImage")
            ntex.image = normal_img
            nmap = nt.nodes.new(type="ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = 0.80
            nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    tex_blend = os.path.join(out_dir, "hero_textured.blend")
    bpy.ops.wm.save_as_mainfile(filepath=tex_blend)
    print(f"Saved {tex_blend}")

    preview_path = os.path.join(out_dir, "hero_baked_preview.png")
    render_baked_preview(objs, preview_path)
    print(f"Rendered studio turnaround preview to {preview_path}")


if __name__ == "__main__":
    main()
