import json
import math
import os
import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for col in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.lights, bpy.data.cameras):
        for item in list(col):
            if item.users == 0:
                col.remove(item)


def make_clay_material(name):
    mat = bpy.data.materials.new(name=name)
    if not mat.use_nodes:
        mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.56
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.36

    ao = nodes.new(type="ShaderNodeAmbientOcclusion")
    ao.samples = 8
    ao.inputs["Distance"].default_value = 0.14
    ao.inputs["Color"].default_value = (0.66, 0.66, 0.68, 1.0)

    ramp = nodes.new(type="ShaderNodeMix")
    ramp.data_type = 'RGBA'
    ramp.inputs["A"].default_value = (0.30, 0.30, 0.33, 1.0)
    ramp.inputs["B"].default_value = (0.68, 0.68, 0.70, 1.0)
    links.new(ao.outputs["AO"], ramp.inputs["Factor"])
    links.new(ramp.outputs["Result"], bsdf.inputs["Base Color"])
    return mat


def add_loft_tube(bm, rings, cap_bottom=True, cap_top=True):
    n_pts = len(rings[0])
    vert_rings = [[bm.verts.new(Vector(p)) for p in ring] for ring in rings]

    for r in range(len(vert_rings) - 1):
        r0 = vert_rings[r]
        r1 = vert_rings[r + 1]
        for i in range(n_pts):
            ni = (i + 1) % n_pts
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    if n_pts >= 4:
        if cap_bottom:
            c0 = sum((v.co for v in vert_rings[0]), Vector()) / n_pts
            vc0 = bm.verts.new(c0)
            for i in range(n_pts):
                ni = (i + 1) % n_pts
                bm.faces.new((vert_rings[0][ni], vert_rings[0][i], vc0))
        if cap_top:
            c1 = sum((v.co for v in vert_rings[-1]), Vector()) / n_pts
            vc1 = bm.verts.new(c1)
            for i in range(n_pts):
                ni = (i + 1) % n_pts
                bm.faces.new((vert_rings[-1][i], vert_rings[-1][ni], vc1))
    return vert_rings


def anatomical_torso_ring(
    z,
    cy,
    rx,
    ry,
    n=24,
    pec_shelf=0.0,
    ab_relief=0.0,
    lat_wing=0.0,
    scm_neck=0.0,
):
    pts = []
    for i in range(n):
        a = (i / n) * math.pi * 2.0
        ca = math.cos(a)
        sa = math.sin(a)
        lx = ca * rx
        ly = sa * ry
        lz = z

        # Anterior (-Y, sa < 0): sculpted pectoral plates & sternum channel + rectus abdominis
        if sa < 0:
            if pec_shelf > 0:
                pec_lobe = math.sin(min(1.0, abs(ca) * 1.38) * math.pi) * pec_shelf
                sternum_cleft = max(0.0, 1.0 - abs(ca) * 7.5) * pec_shelf * 0.65
                ly -= (pec_lobe - sternum_cleft) * abs(sa)
            if ab_relief > 0 and abs(ca) < 0.55:
                ab_col = math.sin(min(1.0, abs(ca) * 2.1) * math.pi) * ab_relief
                linea_alba = max(0.0, 1.0 - abs(ca) * 8.0) * ab_relief * 0.55
                ly -= (ab_col - linea_alba) * abs(sa)

        # Posterior (+Y, sa > 0): erector spinae channel & shoulder blade scapulae relief
        if sa > 0 and pec_shelf > 0:
            spine_furrow = max(0.0, 1.0 - abs(ca) * 4.5) * pec_shelf * 0.62
            ly -= spine_furrow * sa

        # Latissimus wing flare
        if lat_wing != 0 and 0.45 < abs(ca) < 0.96:
            lx += math.copysign(lat_wing * (1.0 - abs(abs(ca) - 0.72) * 2.2), ca)

        # Sternocleidomastoid / collarbone slope on neck
        if scm_neck > 0 and sa < 0 and 0.12 < abs(ca) < 0.68:
            ly -= scm_neck * abs(sa)

        pts.append((lx, cy + ly, lz))
    return pts


def oriented_ring(center, axis_dir, ref_fwd, rx, ry, n=10, bulge=0.0):
    fwd = Vector(axis_dir).normalized()
    right = (Vector(ref_fwd) - fwd * Vector(ref_fwd).dot(fwd)).normalized()
    up = fwd.cross(right).normalized()
    c = Vector(center)
    pts = []
    for i in range(n):
        a = (i / n) * math.pi * 2.0
        ca = math.cos(a)
        sa = math.sin(a)
        r_f = rx + (bulge if ca > 0 else bulge * 0.45 if ca < -0.2 else 0.0)
        p = c + right * (ca * r_f) + up * (sa * ry)
        pts.append((p.x, p.y, p.z))
    return pts


def build_arm_continuous(bm, side_sign):
    """
    8-head athletic arm with full 3-head deltoid, bicep/tricep separation, tapered forearm,
    sculpted palm, thumb, and 4 articulated 2-segment fingers.
    """
    s = side_sign
    p0 = Vector((s * 0.135, -0.004, 1.445))     # deep inside pectoral/ribcage
    p_sh = Vector((s * 0.205, -0.004, 1.462))   # blended deltoid shoulder
    p_el = Vector((s * 0.345, 0.014, 1.225))    # natural slight forward elbow
    p_wr = Vector((s * 0.460, -0.030, 0.980))   # wrist
    p_kn = Vector((s * 0.490, -0.046, 0.895))   # knuckles

    ref_fwd = Vector((0.0, -1.0, 0.0))

    def interp_arm(t):
        if t < 0.16:
            u = t / 0.16
            return p0.lerp(p_sh, u), (p_sh - p0).normalized()
        if t < 0.54:
            u = (t - 0.16) / 0.38
            return p_sh.lerp(p_el, u), (p_el - p_sh).normalized()
        if t < 0.87:
            u = (t - 0.54) / 0.33
            return p_el.lerp(p_wr, u), (p_wr - p_el).normalized()
        u = (t - 0.87) / 0.13
        return p_wr.lerp(p_kn, u), (p_kn - p_wr).normalized()

    stations = [
        (0.00, 0.088, 0.078, 0.000),  # inside ribcage/clavicle
        (0.15, 0.078, 0.074, 0.006),  # deltoid cap
        (0.28, 0.064, 0.061, 0.010),  # deltoid insertion
        (0.41, 0.061, 0.058, 0.012),  # bicep/tricep peak
        (0.54, 0.046, 0.045, 0.000),  # elbow joint
        (0.67, 0.054, 0.049, 0.006),  # brachioradialis peak
        (0.79, 0.040, 0.036, 0.000),  # mid forearm
        (0.87, 0.033, 0.025, 0.000),  # crisp wrist
        (0.94, 0.045, 0.021, 0.000),  # muscular palm
        (1.00, 0.043, 0.016, 0.000),  # knuckle line
    ]
    rings = []
    for t, rx, ry, bulge in stations:
        pos, axis = interp_arm(t)
        rings.append(oriented_ring(pos, axis, ref_fwd, rx, ry, n=10, bulge=bulge))
    add_loft_tube(bm, rings, cap_bottom=True, cap_top=True)

    # 4 articulated fingers (2 segments each, slightly cupped forward)
    inward1 = Vector((-s * 0.18, -0.22, -0.96)).normalized()
    inward2 = Vector((-s * 0.34, -0.35, -0.87)).normalized()
    finger_specs = [
        (-0.026, 0.066, 0.0092),
        (-0.008, 0.075, 0.0096),
        (0.010, 0.069, 0.0090),
        (0.026, 0.055, 0.0080),
    ]
    for y_off, f_len, f_rad in finger_specs:
        base = p_kn + Vector((0.0, y_off, 0.006))
        mid = base + inward1 * (f_len * 0.54)
        tip = mid + inward2 * (f_len * 0.46)
        f_rings = [
            oriented_ring(base, inward1, ref_fwd, f_rad, f_rad * 0.9, n=6),
            oriented_ring(mid, (inward1 + inward2).normalized(), ref_fwd, f_rad * 0.86, f_rad * 0.82, n=6),
            oriented_ring(tip, inward2, ref_fwd, f_rad * 0.68, f_rad * 0.66, n=6),
        ]
        add_loft_tube(bm, f_rings, cap_bottom=True, cap_top=True)

    # Articulated thumb
    thumb_base = p_wr.lerp(p_kn, 0.44) + Vector((-s * 0.010, -0.036, -0.004))
    tdir1 = Vector((-s * 0.14, -0.52, -0.84)).normalized()
    tdir2 = Vector((-s * 0.25, -0.45, -0.85)).normalized()
    t_mid = thumb_base + tdir1 * 0.034
    t_tip = t_mid + tdir2 * 0.028
    t_rings = [
        oriented_ring(thumb_base, tdir1, ref_fwd, 0.013, 0.012, n=6),
        oriented_ring(t_mid, (tdir1 + tdir2).normalized(), ref_fwd, 0.010, 0.010, n=6),
        oriented_ring(t_tip, tdir2, ref_fwd, 0.008, 0.007, n=6),
    ]
    add_loft_tube(bm, t_rings, cap_bottom=True, cap_top=True)


def build_leg(bm, side_sign):
    """
    Powerful basketball quad, defined patella knee, diamond gastrocnemius calf,
    crisp ankle, and ribbed crew sock cuff at z=0.30.
    """
    s = side_sign
    cx = s * 0.120
    stations = [
        (0.99, 0.000, 0.000, 0.070, 0.076, 0.000),   # pelvis hip joint strictly inside shorts
        (0.79, 0.002 * s, -0.008, 0.072, 0.078, 0.005),  # upper quad strictly inside shorts
        (0.62, 0.004 * s, -0.012, 0.068, 0.072, 0.005),  # lower quad / teardrop
        (0.54, 0.005 * s, -0.014, 0.059, 0.062, 0.005),  # defined kneecap (exits cleanly below 0.555 shorts hem)
        (0.45, 0.006 * s, 0.004, 0.063, 0.067, 0.000),   # upper calf transition
        (0.36, 0.006 * s, 0.012, 0.067, 0.073, 0.000),   # diamond gastrocnemius peak
        (0.302, 0.006 * s, 0.006, 0.054, 0.057, 0.000),  # bare leg entering sock
        (0.296, 0.006 * s, 0.006, 0.059, 0.061, 0.000),  # crisp ribbed sock cuff lip
        (0.22, 0.006 * s, 0.003, 0.049, 0.051, 0.000),   # ribbed sock shaft
        (0.115, 0.006 * s, 0.000, 0.042, 0.044, 0.000),  # ankle cleanly inside sneaker collar
    ]
    rings = []
    for z, ox, oy, rx, ry, q_relief in stations:
        r = anatomical_torso_ring(z, oy, rx, ry, n=14, pec_shelf=q_relief)
        rings.append([(p[0] + cx + ox, p[1], p[2]) for p in r])
    add_loft_tube(bm, rings, cap_bottom=True, cap_top=True)


def build_sculpted_head_and_hair(bm):
    """
    Heroic 8-head scale sculpted head (0.28 m tall) with crisp brow, deep sockets,
    eyeball mounds, nasal bridge + nostril wings, cheekbones, sculpted upper/lower lips,
    strong jaw/chin, layered ears, and crisp athletic low-fade hair profile.
    """
    center = Vector((0.0, -0.014, 1.788))
    ret = bmesh.ops.create_uvsphere(
        bm,
        u_segments=28,
        v_segments=18,
        radius=0.122,
        matrix=Matrix.Translation(center),
    )
    for v in ret["verts"]:
        p = v.co - center
        p.x *= 0.84
        p.y *= 1.04
        p.z *= 1.21

        # Strong athletic jawline & chin taper
        if p.z < -0.005:
            t = min(1.0, (-0.005 - p.z) / 0.138)
            p.x *= 1.0 - 0.33 * (t ** 1.12)
            if p.y > 0:
                p.y *= 1.0 - 0.42 * t
            if 0.034 < abs(p.x) < 0.080 and -0.084 < p.z < -0.024:
                p.y -= 0.011
            if p.y < -0.032 and p.z < -0.078:
                p.y -= 0.020 * (1.0 - min(1.0, abs(p.x) / 0.050))

        # Defined athletic brow ridge
        if 0.006 < p.z < 0.044 and p.y < -0.045 and abs(p.x) < 0.072:
            p.y -= 0.021 * (1.0 - abs(p.x) / 0.076)

        # Deep orbital eye sockets + crisp eyelid/eyeball ridges
        if -0.024 < p.z < 0.012 and p.y < -0.054 and 0.013 < abs(p.x) < 0.060:
            eu = max(0.0, 1.0 - abs(abs(p.x) - 0.035) / 0.023)
            ev = max(0.0, 1.0 - abs(p.z + 0.006) / 0.017)
            p.y += 0.018 * eu * ev
            if eu > 0.42 and ev > 0.35:
                p.y -= 0.007 * (eu - 0.42)

        # Sculpted nose bridge, tip & nostrils
        if -0.048 < p.z < 0.024 and p.y < -0.065 and abs(p.x) < 0.025:
            nx = max(0.0, 1.0 - abs(p.x) / 0.022)
            nz = max(0.0, 1.0 - abs(p.z + 0.016) / 0.038)
            tip_boost = 1.48 if -0.040 < p.z < -0.012 else 0.96
            p.y -= 0.034 * nx * nz * tip_boost
            if -0.044 < p.z < -0.022 and 0.010 < abs(p.x) < 0.023:
                p.y -= 0.010

        # Chiseled cheekbones
        if -0.046 < p.z < -0.008 and p.y < -0.044 and 0.032 < abs(p.x) < 0.078:
            p.y -= 0.013

        # Sculpted upper & lower lips with clear mouth groove
        if -0.080 < p.z < -0.044 and p.y < -0.062 and abs(p.x) < 0.034:
            lx = max(0.0, 1.0 - abs(p.x) / 0.034)
            lip_seam = abs(p.z + 0.061)
            if lip_seam < 0.0045:
                p.y += 0.008 * lx
            else:
                p.y -= 0.015 * lx

        v.co = p + center

    # Sculpted ears at realistic eye-nose level (z ~ 1.780)
    for s in (-1.0, 1.0):
        e_center = Vector((s * 0.100, 0.008, 1.780))
        ear_ret = bmesh.ops.create_uvsphere(
            bm, u_segments=10, v_segments=8, radius=0.028, matrix=Matrix.Translation(e_center)
        )
        for v in ear_ret["verts"]:
            lp = v.co - e_center
            lp.x *= 0.36
            lp.y *= 0.72
            lp.z *= 1.32
            if abs(lp.z) < 0.015 and lp.y < 0.0:
                lp.x -= s * 0.005
            v.co = lp + e_center

    # Clean athletic tapered fade hair cap aligned to z = 1.788 head center
    h_center = Vector((0.0, 0.000, 1.836))
    hair_ret = bmesh.ops.create_uvsphere(
        bm, u_segments=24, v_segments=14, radius=0.116, matrix=Matrix.Translation(h_center)
    )
    for v in hair_ret["verts"]:
        hp = v.co - h_center
        hp.x *= 0.86
        hp.y *= 1.05
        hp.z *= 1.04
        if hp.y < -0.042 and hp.z < 0.032:
            hp.y += 0.026
        if hp.z < -0.018:
            hp.z = -0.018 + (hp.z + 0.018) * 0.20
        if hp.z > 0.016:
            bump = math.sin(hp.x * 240.0) * math.cos(hp.y * 240.0) * 0.0022
            hp += hp.normalized() * bump
        v.co = hp + h_center


def build_hero_body(mat_body):
    bm = bmesh.new()

    # Muscular V-taper torso + realistic broad traps + natural athletic neck tucked cleanly behind jaw
    torso_stations = [
        (0.96, 0.000, 0.152, 0.112, 0.000, 0.000, 0.000, 0.000),  # pelvis inside waistband
        (1.06, 0.000, 0.144, 0.104, 0.000, 0.006, 0.000, 0.000),  # trim athletic waist (V-taper base)
        (1.20, -0.005, 0.164, 0.112, 0.004, 0.008, 0.010, 0.000), # abs / obliques / lower lats
        (1.36, -0.010, 0.194, 0.122, 0.020, 0.000, 0.012, 0.000), # broad pecs / lat wings (fits cleanly inside jersey)
        (1.48, -0.006, 0.194, 0.112, 0.010, 0.000, 0.004, 0.000), # clavicle / shoulder shelf cleanly inside jersey
        (1.55, -0.003, 0.132, 0.090, 0.002, 0.000, 0.000, 0.000), # high sloped trapezius muscle
        (1.585, 0.000, 0.070, 0.068, 0.000, 0.000, 0.000, 0.004), # neck root
        (1.635, 0.008, 0.056, 0.058, 0.000, 0.000, 0.000, 0.004), # muscular mid neck tucked under jaw
        (1.710, 0.024, 0.048, 0.052, 0.000, 0.000, 0.000, 0.000), # top neck hidden cleanly behind chin inside skull
    ]
    rings = [
        anatomical_torso_ring(
            z, cy, rx, ry, n=24, pec_shelf=ps, ab_relief=ab, lat_wing=lw, scm_neck=scm
        )
        for z, cy, rx, ry, ps, ab, lw, scm in torso_stations
    ]
    add_loft_tube(bm, rings, cap_bottom=True, cap_top=True)

    build_arm_continuous(bm, -1.0)
    build_arm_continuous(bm, 1.0)
    build_leg(bm, -1.0)
    build_leg(bm, 1.0)
    build_sculpted_head_and_hair(bm)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("HeroBodyMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("HeroBody", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_body)
    for poly in obj.data.polygons:
        poly.use_smooth = True

    # Build Subsurf-2 high-poly sculpt twin BEFORE applying Subsurf-1 on game mesh
    hp_obj = obj.copy()
    hp_obj.name = "HeroBody_HP"
    hp_obj.data = obj.data.copy()
    bpy.context.collection.objects.link(hp_obj)
    sub_hp = hp_obj.modifiers.new("SubsurfHP", 'SUBSURF')
    sub_hp.levels = 2
    sub_hp.render_levels = 2
    bpy.context.view_layer.objects.active = hp_obj
    bpy.ops.object.modifier_apply(modifier=sub_hp.name)
    hp_obj.hide_render = True

    sub = obj.modifiers.new("Subsurf", 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sub.name)
    return obj, hp_obj


def build_hero_uniform(mat_uniform):
    """
    Tailored athletic V-neck basketball jersey (tight +7mm drape over V-taper torso,
    tucked inside shorts waistband with zero belly gap or balloon bulge) +
    single-manifold bifurcated basketball shorts with waistband drawstring & vertical folds.
    """
    bm = bmesh.new()

    # 1. Tailored Jersey: rolled inward bottom & top neck rims (clean thickness without Solidify doubling!)
    jersey_stations = [
        (0.97, 0.000, 0.156, 0.116),  # inner tucked edge inside waistband
        (0.955, 0.000, 0.168, 0.125), # crisp bottom hem crease tucked at waistband
        (1.06, 0.000, 0.160, 0.118),  # slim athletic waist drape!
        (1.20, -0.005, 0.178, 0.125), # tapered ribs
        (1.36, -0.010, 0.208, 0.136), # tailored chest wrap
        (1.48, -0.006, 0.206, 0.126), # shoulder strap curve cleanly outside chest/shoulder
        (1.545, -0.004, 0.164, 0.110),# collar rib rim outer
        (1.540, -0.004, 0.150, 0.100),# collar inner tuck (zero floating shell edge)
    ]
    rings = []
    n_j = 28
    for ri, (z, cy, rx, ry) in enumerate(jersey_stations):
        pts = []
        top_w = max(0.0, (ri - 4) / 3.0)
        for i in range(n_j):
            a = (i / n_j) * math.pi * 2.0
            ca = math.cos(a)
            sa = math.sin(a)
            fold = 0.0025 * math.sin(a * 7.0) if 0.96 < z < 1.28 else 0.0
            lz = z
            if top_w > 0.0:
                if abs(ca) > 0.62:
                    arm_t = (abs(ca) - 0.62) / 0.38
                    lz -= 0.135 * top_w * (0.5 - 0.5 * math.cos(arm_t * math.pi))
                if sa < -0.15 and abs(ca) < 0.62:
                    neck_t = 1.0 - abs(ca) / 0.62
                    lz -= 0.105 * top_w * (neck_t ** 1.35)
                if sa > 0.15 and abs(ca) < 0.56:
                    back_t = 1.0 - abs(ca) / 0.56
                    lz -= 0.068 * top_w * (back_t ** 1.50)
            pts.append((ca * (rx + fold), cy + sa * (ry + fold), lz))
        rings.append(pts)
    add_loft_tube(bm, rings, cap_bottom=False, cap_top=False)

    # 2. Single-manifold bifurcated basketball shorts with ribbed waistband + hem tuck
    n_s = 24
    waist_specs = [
        (1.035, 0.158, 0.116), # waistband inner tuck
        (1.040, 0.172, 0.128), # waistband top rib
        (0.965, 0.176, 0.130), # waistband bottom seam
        (0.875, 0.194, 0.136), # tailored hip cleanly outside slim thigh
        (0.795, 0.198, 0.136), # crotch split level
    ]
    hip_rings = []
    for z, rx, ry in waist_specs:
        v_ring = []
        for i in range(n_s):
            a = math.pi * 0.5 + (i / n_s) * math.pi * 2.0
            rib = 0.002 if 0.96 <= z <= 1.04 and (i % 2 == 0) else 0.0
            lx = math.cos(a) * (rx + rib)
            ly = math.sin(a) * (ry + rib)
            v_ring.append(bm.verts.new(Vector((lx, ly, z))))
        hip_rings.append(v_ring)

    for r in range(len(hip_rings) - 1):
        r0 = hip_rings[r]
        r1 = hip_rings[r + 1]
        for i in range(n_s):
            ni = (i + 1) % n_s
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    split_ring = hip_rings[-1]
    c_back = split_ring[0]
    c_front = split_ring[12]
    c_mid_b = bm.verts.new(Vector((0.0, 0.044, 0.775)))
    c_mid_f = bm.verts.new(Vector((0.0, -0.044, 0.775)))
    bm.faces.new((c_back, c_mid_b, c_mid_f, c_front))

    left_top = [split_ring[i] for i in range(0, 13)] + [c_mid_f, c_mid_b]
    right_top = [split_ring[i] for i in range(12, 24)] + [split_ring[0], c_mid_b, c_mid_f]

    def extrude_shorts_leg(top_loop, side_sign):
        prev_loop = top_loop
        cx = side_sign * 0.112
        angles = [math.atan2(v.co.y, v.co.x - cx) for v in top_loop]
        for z, rx, ry in [
            (0.71, 0.096, 0.116),
            (0.62, 0.095, 0.111),
            (0.555, 0.092, 0.105),
            (0.562, 0.082, 0.094),  # inward tucked clean hem thickness
        ]:
            new_loop = []
            for a in angles:
                fold = 0.003 * math.sin(a * 6.0 + side_sign) if z > 0.56 else 0.0
                px = cx + math.cos(a) * (rx + fold)
                py = math.sin(a) * (ry + fold)
                new_loop.append(bm.verts.new(Vector((px, py, z))))
            n_l = len(prev_loop)
            for k in range(n_l):
                nk = (k + 1) % n_l
                bm.faces.new((prev_loop[k], prev_loop[nk], new_loop[nk], new_loop[k]))
            prev_loop = new_loop

    extrude_shorts_leg(left_top, -1.0)
    extrude_shorts_leg(right_top, 1.0)

    # Physical tied drawstring at front waistband center (-Y)
    for cord_s in (-1.0, 1.0):
        c_pts = [
            Vector((cord_s * 0.010, -0.129, 1.002)),
            Vector((cord_s * 0.016, -0.140, 0.968)),
            Vector((cord_s * 0.020, -0.142, 0.928)),
        ]
        c_rings = [oriented_ring(p, (0, 0, -1), (0, -1, 0), 0.0045, 0.0045, n=6) for p in c_pts]
        add_loft_tube(bm, c_rings, cap_bottom=True, cap_top=True)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("HeroUniformMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("HeroUniform", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_uniform)
    for poly in obj.data.polygons:
        poly.use_smooth = True

    hp_obj = obj.copy()
    hp_obj.name = "HeroUniform_HP"
    hp_obj.data = obj.data.copy()
    bpy.context.collection.objects.link(hp_obj)
    sub_hp = hp_obj.modifiers.new("SubsurfHP", 'SUBSURF')
    sub_hp.levels = 2
    sub_hp.render_levels = 2
    bpy.context.view_layer.objects.active = hp_obj
    bpy.ops.object.modifier_apply(modifier=sub_hp.name)
    hp_obj.hide_render = True

    sub = obj.modifiers.new("Subsurf", 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sub.name)
    return obj, hp_obj


def build_hero_shoes(mat_shoes):
    """
    Detailed modern high-top basketball sneakers with flared midsole lip, padded ankle collar,
    sculpted toe box, raised tongue, and physical crisscross lace bars.
    """
    bm = bmesh.new()
    for s in (-1.0, 1.0):
        cx = s * 0.126
        shoe_slices = [
            (0.082, 0.000, 0.145, 0.044),   # heel counter + padded collar
            (0.036, 0.000, 0.162, 0.050),   # high-top ankle + tall tongue
            (-0.024, 0.000, 0.124, 0.054),  # laced eyestay vamp
            (-0.095, 0.000, 0.075, 0.056),  # forefoot
            (-0.156, 0.003, 0.050, 0.046),  # sculpted toe box
            (-0.186, 0.012, 0.032, 0.024),  # rounded toe tip
        ]
        rings = []
        for yc, zb, zt, rx in shoe_slices:
            mid_z = (zb + zt) * 0.5
            rz = (zt - zb) * 0.5
            pts = []
            for i in range(14):
                a = (i / 14) * math.pi * 2.0
                lx = math.cos(a) * rx
                lz = mid_z + math.sin(a) * rz
                if 0.016 < lz < 0.036:
                    lx *= 1.07
                if lz < zb + 0.016:
                    lz = zb + max(0.0, (lz - zb) * 0.14)
                pts.append((cx + lx, yc, lz))
            rings.append(pts)
        add_loft_tube(bm, rings, cap_bottom=True, cap_top=True)

        # 4 physical shoelace bars across upper vamp
        for ly, lz in [(-0.075, 0.084), (-0.048, 0.102), (-0.022, 0.120), (0.005, 0.134)]:
            pL = Vector((cx - 0.024, ly, lz))
            pR = Vector((cx + 0.024, ly, lz))
            l_rings = [
                oriented_ring(pL, (1, 0, 0), (0, -1, 0), 0.0042, 0.0042, n=6),
                oriented_ring(pR, (1, 0, 0), (0, -1, 0), 0.0042, 0.0042, n=6),
            ]
            add_loft_tube(bm, l_rings, cap_bottom=True, cap_top=True)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("HeroShoesMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("HeroShoes", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_shoes)
    for poly in obj.data.polygons:
        poly.use_smooth = True

    hp_obj = obj.copy()
    hp_obj.name = "HeroShoes_HP"
    hp_obj.data = obj.data.copy()
    bpy.context.collection.objects.link(hp_obj)
    sub_hp = hp_obj.modifiers.new("SubsurfHP", 'SUBSURF')
    sub_hp.levels = 2
    sub_hp.render_levels = 2
    bpy.context.view_layer.objects.active = hp_obj
    bpy.ops.object.modifier_apply(modifier=sub_hp.name)
    hp_obj.hide_render = True

    sub = obj.modifiers.new("Subsurf", 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sub.name)
    return obj, hp_obj


def unwrap_combined_uv(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.012, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')


def setup_clay_lighting_and_render():
    scene = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "CYCLES"):
        try:
            scene.render.engine = eng
            break
        except TypeError:
            continue

    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'

    world = bpy.data.worlds.new("ClayWorld")
    scene.world = world
    if not world.use_nodes:
        world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bg.inputs["Strength"].default_value = 0.55

    light_specs = [
        (1.6, -4.5, 3.8, 3.6),
        (-2.8, -3.5, 2.2, 1.8),
        (0.0, 4.5, 3.2, 2.2),
        (0.0, 0.0, -3.0, 0.9),
    ]
    for idx, (x, y, z, energy) in enumerate(light_specs):
        ld = bpy.data.lights.new(name=f"ClayLight_{idx}", type='AREA')
        ld.energy = energy * 45.0
        ld.size = 4.0
        ld.use_shadow = False
        lo = bpy.data.objects.new(name=f"ClayLight_{idx}", object_data=ld)
        bpy.context.collection.objects.link(lo)
        lo.location = (x, y, z)
        direction = Vector((0.0, 0.0, 1.1)) - lo.location
        lo.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()


def composite_on_white(rgba_path, white_path, mask_path):
    img = bpy.data.images.load(rgba_path, check_existing=False)
    w, h = img.size
    arr = np.array(img.pixels[:], dtype=np.float32).reshape((h, w, 4))
    bpy.data.images.remove(img)

    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3:4]
    white_rgb = rgb * alpha + (1.0 - alpha) * 1.0
    out_rgba = np.concatenate([white_rgb, np.ones_like(alpha)], axis=2)

    white_img = bpy.data.images.new("TmpWhite", width=w, height=h, alpha=False)
    white_img.pixels.foreach_set(out_rgba.ravel())
    white_img.filepath_raw = white_path
    white_img.file_format = 'PNG'
    white_img.save()
    bpy.data.images.remove(white_img)

    mask_rgba = np.concatenate([alpha, alpha, alpha, np.ones_like(alpha)], axis=2)
    mask_img = bpy.data.images.new("TmpMask", width=w, height=h, alpha=False)
    mask_img.pixels.foreach_set(mask_rgba.ravel())
    mask_img.filepath_raw = mask_path
    mask_img.file_format = 'PNG'
    mask_img.save()
    bpy.data.images.remove(mask_img)


def render_13_angles(out_dir):
    clay_dir = os.path.join(out_dir, "clay_renders")
    mask_dir = os.path.join(clay_dir, "masks")
    raw_dir = os.path.join(clay_dir, "raw")
    os.makedirs(mask_dir, exist_ok=True)
    os.makedirs(raw_dir, exist_ok=True)

    cam_data = bpy.data.cameras.new("OrthoClayCam")
    cam_data.type = 'ORTHO'
    cam_data.clip_start = 0.05
    cam_data.clip_end = 30.0
    cam_obj = bpy.data.objects.new("OrthoClayCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    bpy.context.scene.camera = cam_obj

    body_center = Vector((0.0, 0.0, 1.00))
    head_center = Vector((0.0, -0.014, 1.788))

    def orbit_pos(center, azim_deg, elev_deg=0.0, dist=4.0):
        az = math.radians(azim_deg)
        el = math.radians(elev_deg)
        x = math.sin(az) * math.cos(el) * dist
        y = -math.cos(az) * math.cos(el) * dist
        z = math.sin(el) * dist
        return center + Vector((x, y, z))

    views = [
        ("01_front", orbit_pos(body_center, 0), body_center, 2.28, Vector((0, 0, 1))),
        ("02_back", orbit_pos(body_center, 180), body_center, 2.28, Vector((0, 0, 1))),
        ("03_right", orbit_pos(body_center, 90), body_center, 2.28, Vector((0, 0, 1))),
        ("04_left", orbit_pos(body_center, -90), body_center, 2.28, Vector((0, 0, 1))),
        ("05_front_right_34", orbit_pos(body_center, 45), body_center, 2.28, Vector((0, 0, 1))),
        ("06_front_left_34", orbit_pos(body_center, -45), body_center, 2.28, Vector((0, 0, 1))),
        ("07_back_right_34", orbit_pos(body_center, 135), body_center, 2.28, Vector((0, 0, 1))),
        ("08_back_left_34", orbit_pos(body_center, -135), body_center, 2.28, Vector((0, 0, 1))),
        ("09_top", Vector((0.0, 0.0, 4.5)), Vector((0.0, 0.0, 1.0)), 1.50, Vector((0, 1, 0))),
        ("10_bottom", Vector((0.0, 0.0, -2.5)), Vector((0.0, 0.0, 1.0)), 1.50, Vector((0, -1, 0))),
        ("11_head_front", orbit_pos(head_center, 0, 0, 2.5), head_center, 0.56, Vector((0, 0, 1))),
        ("12_head_right_34", orbit_pos(head_center, 45, 0, 2.5), head_center, 0.56, Vector((0, 0, 1))),
        ("13_head_left_34", orbit_pos(head_center, -45, 0, 2.5), head_center, 0.56, Vector((0, 0, 1))),
    ]

    cameras_meta = []
    for name, loc, target, ortho_scale, up_hint in views:
        cam_obj.location = loc
        cam_data.ortho_scale = ortho_scale
        fwd = (target - loc).normalized()
        right = fwd.cross(up_hint).normalized()
        up = right.cross(fwd).normalized()

        rot_mat = Matrix((
            (right.x, up.x, -fwd.x),
            (right.y, up.y, -fwd.y),
            (right.z, up.z, -fwd.z),
        ))
        cam_obj.rotation_euler = rot_mat.to_euler()
        bpy.context.view_layer.update()

        raw_path = os.path.join(raw_dir, f"{name}.png")
        white_path = os.path.join(clay_dir, f"{name}.png")
        mask_path = os.path.join(mask_dir, f"{name}.png")

        bpy.context.scene.render.filepath = raw_path
        bpy.ops.render.render(write_still=True)
        composite_on_white(raw_path, white_path, mask_path)

        cameras_meta.append({
            "name": name,
            "ortho_scale": ortho_scale,
            "width": 1024,
            "height": 1024,
            "location": [loc.x, loc.y, loc.z],
            "target": [target.x, target.y, target.z],
            "right": [right.x, right.y, right.z],
            "up": [up.x, up.y, up.z],
            "forward": [fwd.x, fwd.y, fwd.z],
            "is_head_closeup": name.startswith("11_") or name.startswith("12_") or name.startswith("13_"),
        })

    with open(os.path.join(clay_dir, "cameras.json"), "w", encoding="utf-8") as f:
        json.dump(cameras_meta, f, indent=2)


def main():
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "out"))
    os.makedirs(out_dir, exist_ok=True)

    clear_scene()

    mat_body = make_clay_material("Mat_Hero_Body")
    mat_uniform = make_clay_material("Mat_Hero_Uniform")
    mat_shoes = make_clay_material("Mat_Hero_Shoes")

    body, body_hp = build_hero_body(mat_body)
    uniform, uniform_hp = build_hero_uniform(mat_uniform)
    shoes, shoes_hp = build_hero_shoes(mat_shoes)

    objs = [body, uniform, shoes]
    unwrap_combined_uv(objs)

    total_tris = 0
    for o in objs:
        tris = sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)
        total_tris += tris
        print(f"HERO MESH {o.name}: verts={len(o.data.vertices)}, polys={len(o.data.polygons)}, tris={tris}")
    print(f"TOTAL HERO TRIS: {total_tris}")
    for o in (body_hp, uniform_hp, shoes_hp):
        hp_tris = sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)
        print(f"HIGH-POLY SCULPT {o.name}: tris={hp_tris}")

    setup_clay_lighting_and_render()

    blend_path = os.path.join(out_dir, "hero_clay.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    print(f"Saved {blend_path}")

    render_13_angles(out_dir)
    print("Rendered all 13 orthographic clay views + masks + cameras.json")


if __name__ == "__main__":
    main()
