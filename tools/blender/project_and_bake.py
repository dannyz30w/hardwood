import json
import math
import os
import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ATLAS_SIZE = 2048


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

        # Precompute vertex world positions and vertex normals
        v_pos = np.array([(world_mat @ v.co)[:] for v in mesh.vertices], dtype=np.float32)
        v_nrm = np.array([(nrm_mat @ v.normal).normalized()[:] for v in mesh.vertices], dtype=np.float32)

        for poly in mesh.polygons:
            loops = poly.loop_indices
            n_verts = len(loops)
            if n_verts < 3:
                continue
            # Fan triangulate polygons (quads -> 2 tris)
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

    # Warm key + cool rim studio lights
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

    add_light((2.8, -3.5, 3.2), (1.0, 0.92, 0.82), 320.0)
    add_light((-3.0, 2.5, 2.8), (0.65, 0.82, 1.0), 220.0)
    add_light((0.0, -3.0, 1.2), (1.0, 1.0, 1.0), 110.0)

    # Duplicate character into 3 turnaround clones (front, 3/4, back) side by side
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

    # Load painted images and create exact symmetric mirrors for missing opposite 3/4 views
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
        mask = load_eroded_mask(mask_path, radius=4)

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

        # Restrict head close-ups to ears/sides/hairline; let pixel-locked 01_front/05/06 paint eyes, nose & lips
        if cam["is_head_closeup"]:
            cand &= (pts[:, 2] > 1.54)
            cand &= ~((np.abs(pts[:, 0]) < 0.055) & (pts[:, 1] < -0.045))
        if name in ("07_back_right_34", "08_back_left_34"):
            cand &= (pts[:, 2] < 1.58)
        # Prevent arm-in-profile ghosting onto shorts/torso from side orthographic views (3/4 views cover shorts sides cleanly)
        if name in ("03_right", "04_left"):
            cand &= ~((tags == 1) & (pts[:, 2] > 0.65) & (pts[:, 2] < 1.35))
            cand &= ~((tags == 0) & (np.abs(pts[:, 0]) < 0.23) & (pts[:, 2] > 0.65) & (pts[:, 2] < 1.55))

        cand_idx = np.where(cand)[0]
        if len(cand_idx) == 0:
            continue

        # Sample eroded clay silhouette mask
        m_vals = bilinear_sample(mask, u_cam[cand_idx], v_cam[cand_idx])
        cand_idx = cand_idx[m_vals > 0.5]
        if len(cand_idx) == 0:
            continue

        # Occlusion raycast check via BVHTree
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

        rgb = bilinear_sample(img, u_cam[vis_idx], v_cam[vis_idx])
        # Guard against pure white background bleed on non-uniform/non-sock pixels
        is_skin_or_hair = (tags[vis_idx] == 0) & (pts[vis_idx, 2] > 0.25)
        bg_bleed = is_skin_or_hair & (rgb[:, 0] > 0.94) & (rgb[:, 1] > 0.94) & (rgb[:, 2] > 0.94)
        vis_idx = vis_idx[~bg_bleed]
        rgb = rgb[~bg_bleed]
        if len(vis_idx) == 0:
            continue

        w = (ndotl[vis_idx] ** 4)
        if cam["is_head_closeup"]:
            w *= 1.2
        elif name == "01_front":
            w *= 3.0
        elif name == "02_back":
            w *= 1.6

        color_acc[vis_idx] += rgb * w[:, None]
        weight_acc[vis_idx] += w
        print(f"Projected {name}: {len(vis_idx)} visible texels")

    # Resolve colors + clean zone fallbacks for any occluded/underside texels
    resolved = np.zeros((n_texels, 3), dtype=np.float32)
    hit = weight_acc > 1e-6
    resolved[hit] = color_acc[hit] / weight_acc[hit, None]

    miss = ~hit
    if np.any(miss):
        # Hair crown fallback
        miss_hair = miss & (tags == 0) & (pts[:, 2] > 1.80)
        miss_sock = miss & (tags == 0) & (pts[:, 2] <= 0.23)
        miss_skin = miss & (tags == 0) & ~miss_hair & ~miss_sock
        miss_unif = miss & (tags == 1)
        miss_sole = miss & (tags == 2) & (pts[:, 2] <= 0.024)
        miss_shoe = miss & (tags == 2) & (pts[:, 2] > 0.024)

        resolved[miss_hair] = np.array([0.13, 0.09, 0.07], dtype=np.float32)
        resolved[miss_sock] = np.array([0.90, 0.90, 0.91], dtype=np.float32)
        resolved[miss_skin] = np.array([0.50, 0.29, 0.18], dtype=np.float32)
        resolved[miss_unif] = np.array([0.91, 0.90, 0.88], dtype=np.float32)
        resolved[miss_sole] = np.array([0.74, 0.58, 0.34], dtype=np.float32)
        resolved[miss_shoe] = np.array([0.15, 0.30, 0.65], dtype=np.float32)
        print(f"Fallback filled {int(np.sum(miss))} underside/crevice texels")

    atlas_rgb = np.zeros((ATLAS_SIZE, ATLAS_SIZE, 3), dtype=np.float32)
    atlas_rgb[valid_y, valid_x] = np.clip(resolved, 0.0, 1.0)
    atlas_rgb = dilate_atlas(atlas_rgb, cov_buf, iterations=14)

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

    # Wire packed 2K texture into PBR materials
    rough_map = {"Mat_Hero_Body": 0.52, "Mat_Hero_Uniform": 0.78, "Mat_Hero_Shoes": 0.38}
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

    tex_blend = os.path.join(out_dir, "hero_textured.blend")
    bpy.ops.wm.save_as_mainfile(filepath=tex_blend)
    print(f"Saved {tex_blend}")

    preview_path = os.path.join(out_dir, "hero_baked_preview.png")
    render_baked_preview(objs, preview_path)
    print(f"Rendered studio turnaround preview to {preview_path}")


if __name__ == "__main__":
    main()
