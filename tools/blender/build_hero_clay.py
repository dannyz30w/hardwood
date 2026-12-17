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
    bsdf.inputs["Roughness"].default_value = 0.62
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.32

    # Subtle Ambient Occlusion node mixed into clay Base Color so sculpted creases read clearly
    ao = nodes.new(type="ShaderNodeAmbientOcclusion")
    ao.samples = 16
    ao.inputs["Distance"].default_value = 0.16
    ao.inputs["Color"].default_value = (0.62, 0.62, 0.63, 1.0)

    ramp = nodes.new(type="ShaderNodeMix")
    ramp.data_type = 'RGBA'
    ramp.inputs["A"].default_value = (0.34, 0.34, 0.36, 1.0)
    ramp.inputs["B"].default_value = (0.64, 0.64, 0.65, 1.0)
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


def anatomical_torso_ring(z, cy, rx, ry, n=24, chest_relief=0.0, trap_shoulder=0.0):
    pts = []
    for i in range(n):
        a = (i / n) * math.pi * 2.0
        ca = math.cos(a)
        sa = math.sin(a)
        lx = ca * rx
        ly = sa * ry
        # Front (-Y, sa < 0): pecs & sternum groove
        if sa < 0 and chest_relief > 0:
            pec_bump = math.sin(min(1.0, abs(ca) * 1.45) * math.pi) * chest_relief
            ly -= pec_bump * abs(sa)
        # Back (+Y, sa > 0): spine furrow
        if sa > 0 and chest_relief > 0:
            spine_dip = max(0.0, 1.0 - abs(ca) * 3.5) * chest_relief * 0.55
            ly -= spine_dip * sa
        lz = z
        if trap_shoulder != 0 and abs(ca) > 0.35:
            lz -= trap_shoulder * (abs(ca) - 0.35)
        pts.append((lx, cy + ly, lz))
    return pts


def oriented_ring(center, axis_dir, ref_fwd, rx, ry, n=14, bicep_bulge=0.0):
    fwd = Vector(axis_dir).normalized()
    right = (Vector(ref_fwd) - fwd * Vector(ref_fwd).dot(fwd)).normalized()
    up = fwd.cross(right).normalized()
    c = Vector(center)
    pts = []
    for i in range(n):
        a = (i / n) * math.pi * 2.0
        ca = math.cos(a)
        sa = math.sin(a)
        r_fwd = rx + (bicep_bulge if ca > 0 else 0.0)
        p = c + right * (ca * r_fwd) + up * (sa * ry)
        pts.append((p.x, p.y, p.z))
    return pts


def build_arm_continuous(bm, side_sign):
    """
    Continuous quad-flow arm embedded deeply into shoulder socket through wrist and palm,
    plus 5 crisp fingers.
    """
    s = side_sign
    # Embed root inside upper torso shoulder (x = s * 0.145) so zero detached shoulder gap!
    p0 = Vector((s * 0.145, 0.005, 1.455))
    p_sh = Vector((s * 0.225, 0.000, 1.470))
    p_el = Vector((s * 0.365, 0.012, 1.215))
    p_wr = Vector((s * 0.495, -0.025, 0.965))
    p_kn = Vector((s * 0.530, -0.032, 0.875))

    ref_fwd = Vector((0.0, -1.0, 0.0))

    def interp_arm(t):
        if t < 0.15:
            return p0.lerp(p_sh, t / 0.15), (p_sh - p0).normalized()
        if t < 0.55:
            u = (t - 0.15) / 0.40
            return p_sh.lerp(p_el, u), (p_el - p_sh).normalized()
        if t < 0.88:
            u = (t - 0.55) / 0.33
            return p_el.lerp(p_wr, u), (p_wr - p_el).normalized()
        u = (t - 0.88) / 0.12
        return p_wr.lerp(p_kn, u), (p_kn - p_wr).normalized()

    stations = [
        (0.00, 0.088, 0.078, 0.000),  # inside torso shoulder joint
        (0.14, 0.076, 0.072, 0.004),  # deltoid peak
        (0.26, 0.062, 0.058, 0.008),  # deltoid insertion
        (0.39, 0.056, 0.054, 0.010),  # bicep peak
        (0.55, 0.046, 0.044, 0.000),  # elbow
        (0.68, 0.050, 0.046, 0.004),  # upper forearm
        (0.80, 0.037, 0.033, 0.000),  # lower forearm
        (0.88, 0.031, 0.023, 0.000),  # wrist
        (0.94, 0.043, 0.020, 0.000),  # mid palm
        (1.00, 0.041, 0.015, 0.000),  # knuckles
    ]
    rings = []
    for t, rx, ry, bulge in stations:
        pos, axis = interp_arm(t)
        rings.append(oriented_ring(pos, axis, ref_fwd, rx, ry, n=12, bicep_bulge=bulge))
    add_loft_tube(bm, rings, cap_bottom=True, cap_top=True)

    # 4 fingers (slight athletic curl inward)
    inward = Vector((-s * 0.22, -0.15, -0.96)).normalized()
    finger_specs = [
        (-0.026, 0.066, 0.0092),
        (-0.008, 0.074, 0.0095),
        (0.010, 0.068, 0.0090),
        (0.026, 0.054, 0.0080),
    ]
    for y_off, f_len, f_rad in finger_specs:
        base = p_kn + Vector((0.0, y_off, 0.008))
        f_rings = [
            oriented_ring(base, inward, ref_fwd, f_rad, f_rad * 0.9, n=8),
            oriented_ring(base + inward * (f_len * 0.55), inward, ref_fwd, f_rad * 0.9, f_rad * 0.85, n=8),
            oriented_ring(base + inward * f_len + Vector((-s * 0.012, 0.0, 0.0)), inward, ref_fwd, f_rad * 0.72, f_rad * 0.7, n=8),
        ]
        add_loft_tube(bm, f_rings, cap_bottom=True, cap_top=True)

    # Thumb
    thumb_base = p_wr.lerp(p_kn, 0.45) + Vector((-s * 0.01, -0.036, -0.005))
    thumb_dir = Vector((-s * 0.14, -0.50, -0.85)).normalized()
    t_rings = [
        oriented_ring(thumb_base, thumb_dir, ref_fwd, 0.013, 0.012, n=8),
        oriented_ring(thumb_base + thumb_dir * 0.034, thumb_dir, ref_fwd, 0.011, 0.010, n=8),
        oriented_ring(thumb_base + thumb_dir * 0.060, thumb_dir, ref_fwd, 0.008, 0.008, n=8),
    ]
    add_loft_tube(bm, t_rings, cap_bottom=True, cap_top=True)


def build_leg(bm, side_sign):
    s = side_sign
    cx = s * 0.132
    stations = [
        (0.96, 0.00, 0.00, 0.082, 0.088),  # deep inside pelvis/shorts (zero poke-through)
        (0.76, 0.004 * s, -0.008, 0.078, 0.084),  # mid thigh inside shorts
        (0.58, 0.008 * s, -0.010, 0.070, 0.072),  # above knee
        (0.50, 0.008 * s, -0.012, 0.060, 0.063),  # kneecap
        (0.39, 0.008 * s, 0.010, 0.067, 0.073),   # gastrocnemius calf
        (0.28, 0.008 * s, 0.005, 0.054, 0.057),   # lower calf
        (0.22, 0.008 * s, 0.002, 0.049, 0.050),   # sock ribbed top edge
        (0.21, 0.008 * s, 0.002, 0.045, 0.046),   # sock ankle body
        (0.11, 0.008 * s, 0.000, 0.042, 0.045),   # inside sneaker collar
    ]
    rings = [
        anatomical_torso_ring(z, oy, rx, ry, n=16)
        for z, ox, oy, rx, ry in stations
    ]
    # Shift rings to leg X
    shifted = [[(p[0] + cx + stations[ri][1], p[1], p[2]) for p in r] for ri, r in enumerate(rings)]
    add_loft_tube(bm, shifted, cap_bottom=True, cap_top=True)


def build_sculpted_head_and_hair(bm):
    """
    Sculpted athletic head seamlessly overlapping neck, with clear brow, eye sockets,
    nose bridge & nostrils, cheekbones, lips, jawline, ears, and tapered curly fade hair.
    """
    center = Vector((0.0, -0.012, 1.765))
    ret = bmesh.ops.create_uvsphere(
        bm,
        u_segments=32,
        v_segments=22,
        radius=0.116,
        matrix=Matrix.Translation(center),
    )
    for v in ret["verts"]:
        p = v.co - center
        p.x *= 0.84
        p.y *= 1.02
        p.z *= 1.19

        # Jawline & chin taper (front -Y)
        if p.z < -0.005:
            t = min(1.0, (-0.005 - p.z) / 0.125)
            p.x *= 1.0 - 0.34 * (t ** 1.15)
            if p.y > 0:
                p.y *= 1.0 - 0.38 * t
            # Defined jaw angle at sides
            if 0.035 < abs(p.x) < 0.075 and -0.075 < p.z < -0.025:
                p.y -= 0.008
            # Chin prominence
            if p.y < -0.035 and p.z < -0.075:
                p.y -= 0.016 * (1.0 - min(1.0, abs(p.x) / 0.045))

        # Brow ridge
        if 0.002 < p.z < 0.035 and p.y < -0.045 and abs(p.x) < 0.068:
            p.y -= 0.014 * (1.0 - abs(p.x) / 0.075)

        # Eye sockets
        if -0.022 < p.z < 0.006 and p.y < -0.055 and 0.015 < abs(p.x) < 0.055:
            eye_u = 1.0 - abs(abs(p.x) - 0.034) / 0.022
            eye_v = 1.0 - abs(p.z + 0.008) / 0.016
            p.y += 0.013 * max(0.0, eye_u) * max(0.0, eye_v)

        # Sculpted nose bridge & tip
        if -0.042 < p.z < 0.018 and p.y < -0.070 and abs(p.x) < 0.019:
            nx = max(0.0, 1.0 - abs(p.x) / 0.019)
            nz = max(0.0, 1.0 - abs(p.z + 0.016) / 0.034)
            tip_boost = 1.35 if p.z < -0.016 else 0.9
            p.y -= 0.026 * nx * nz * tip_boost

        # Cheekbones
        if -0.042 < p.z < -0.010 and p.y < -0.045 and 0.032 < abs(p.x) < 0.074:
            p.y -= 0.010

        # Upper & lower lips
        if -0.072 < p.z < -0.044 and p.y < -0.065 and abs(p.x) < 0.030:
            lx = max(0.0, 1.0 - abs(p.x) / 0.030)
            lip_seam = abs(p.z + 0.058)
            if lip_seam < 0.003:
                p.y += 0.004 * lx
            else:
                p.y -= 0.011 * lx

        v.co = p + center

    # Ears
    for s in (-1.0, 1.0):
        e_center = Vector((s * 0.095, 0.006, 1.755))
        ear_ret = bmesh.ops.create_uvsphere(
            bm, u_segments=12, v_segments=10, radius=0.026, matrix=Matrix.Translation(e_center)
        )
        for v in ear_ret["verts"]:
            lp = v.co - e_center
            lp.x *= 0.38
            lp.y *= 0.72
            lp.z *= 1.28
            v.co = lp + e_center

    # Sculpted tapered athletic fade hair cap
    h_center = Vector((0.0, 0.002, 1.808))
    hair_ret = bmesh.ops.create_uvsphere(
        bm, u_segments=28, v_segments=16, radius=0.112, matrix=Matrix.Translation(h_center)
    )
    for v in hair_ret["verts"]:
        hp = v.co - h_center
        hp.x *= 0.87
        hp.y *= 1.04
        hp.z *= 1.08
        # Crisp hairline forehead framing + temple taper
        if hp.y < -0.045 and hp.z < 0.028:
            hp.y += 0.024
        if hp.z < -0.018:
            hp.z = -0.018 + (hp.z + 0.018) * 0.18
        if hp.z > 0.012:
            bump = math.sin(hp.x * 190.0) * math.cos(hp.y * 190.0) * 0.0055
            hp += hp.normalized() * bump
        v.co = hp + h_center


def build_hero_body(mat_body):
    bm = bmesh.new()

    # Continuous torso + broad athletic shoulders + crisp neck base
    torso_stations = [
        (0.95, 0.000, 0.160, 0.120, 0.000, 0.000),  # pelvis
        (1.06, 0.000, 0.152, 0.112, 0.004, 0.000),  # athletic taper waist
        (1.19, -0.005, 0.178, 0.124, 0.010, 0.000), # ribs / abs
        (1.34, -0.012, 0.214, 0.134, 0.024, 0.000), # broad pecs / lats
        (1.46, -0.008, 0.224, 0.126, 0.016, 0.000), # broad clavicles / shoulder shelf
        (1.52, -0.004, 0.155, 0.098, 0.004, 0.000), # upper shoulder / traps
        (1.56, -0.004, 0.078, 0.076, 0.000, 0.000), # crisp neck root
        (1.62, -0.006, 0.066, 0.068, 0.000, 0.000), # mid neck
        (1.68, -0.008, 0.064, 0.068, 0.000, 0.000), # upper neck inside skull
    ]
    rings = [
        anatomical_torso_ring(z, cy, rx, ry, n=24, chest_relief=cr, trap_shoulder=ts)
        for z, cy, rx, ry, cr, ts in torso_stations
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

    sub = obj.modifiers.new("Subsurf", 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sub.name)
    return obj


def build_hero_uniform(mat_uniform):
    """
    Single-manifold sleeveless basketball jersey (smooth V-neck & armholes)
    and single-manifold bifurcated basketball shorts (zero intersecting shells).
    """
    bm = bmesh.new()

    # 1. Sleeveless jersey: 7 smooth horizontal rings, V-neck & armhole scoops cleanly outside torso & waistband
    jersey_stations = [
        (0.95, 0.000, 0.190, 0.142),
        (1.06, 0.000, 0.176, 0.132),
        (1.19, -0.005, 0.194, 0.140),
        (1.31, -0.012, 0.226, 0.148),
        (1.40, -0.010, 0.222, 0.144),
        (1.47, -0.007, 0.208, 0.136),
        (1.52, -0.005, 0.186, 0.126),
    ]
    rings = []
    n_j = 32
    for ri, (z, cy, rx, ry) in enumerate(jersey_stations):
        pts = []
        top_w = max(0.0, (ri - 3) / 3.0)
        for i in range(n_j):
            a = (i / n_j) * math.pi * 2.0
            ca = math.cos(a)
            sa = math.sin(a)
            fold = 0.003 * math.sin(a * 6.0) if z < 1.25 else 0.0
            lz = z
            if top_w > 0.0:
                # Smooth cosine armhole dip under arms (|ca| > 0.58)
                if abs(ca) > 0.58:
                    arm_t = (abs(ca) - 0.58) / 0.42
                    lz -= 0.145 * top_w * (0.5 - 0.5 * math.cos(arm_t * math.pi))
                # Smooth V-neck dip at front chest (sa < -0.20)
                if sa < -0.20 and abs(ca) < 0.58:
                    neck_t = 1.0 - abs(ca) / 0.58
                    lz -= 0.135 * top_w * (neck_t ** 1.3)
                # Gentle U-neck dip at back (sa > 0.20)
                if sa > 0.20 and abs(ca) < 0.54:
                    back_t = 1.0 - abs(ca) / 0.54
                    lz -= 0.085 * top_w * (back_t ** 1.5)
            pts.append((ca * (rx + fold), cy + sa * (ry + fold), lz))
        rings.append(pts)
    add_loft_tube(bm, rings, cap_bottom=False, cap_top=False)

    # 2. Single-manifold bifurcated basketball shorts:
    # Build waist ring (24 verts: 12 on -X side, 12 on +X side), loft down to hip z=0.84,
    # then split into left and right 12-vert leg loops plus a clean center crotch bridge!
    n_s = 24
    waist_specs = [
        (1.01, 0.175, 0.128),  # top waistband
        (0.95, 0.184, 0.134),  # bottom waistband
        (0.86, 0.204, 0.142),  # hip / seat
        (0.79, 0.210, 0.142),  # crotch split level
    ]
    hip_rings = []
    for z, rx, ry in waist_specs:
        v_ring = []
        for i in range(n_s):
            # Start angle at +Y (90 deg) going CCW so i=0 is center back, i=12 is center front!
            a = math.pi * 0.5 + (i / n_s) * math.pi * 2.0
            lx = math.cos(a) * rx
            ly = math.sin(a) * ry
            v_ring.append(bm.verts.new(Vector((lx, ly, z))))
        hip_rings.append(v_ring)

    for r in range(len(hip_rings) - 1):
        r0 = hip_rings[r]
        r1 = hip_rings[r + 1]
        for i in range(n_s):
            ni = (i + 1) % n_s
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    # Split hip_rings[-1] at i=0 (back center) and i=12 (front center):
    # Left leg (+X? Wait: a=pi/2 + i*2pi/24 => i=0 is (0, +ry) back, i=6 is (-rx, 0), i=12 is (0, -ry) front, i=18 is (+rx, 0))
    split_ring = hip_rings[-1]
    # Insert 2 central crotch verts at z = 0.77 bridging front (i=12) and back (i=0)
    c_back = split_ring[0]
    c_front = split_ring[12]
    c_mid_b = bm.verts.new(Vector((0.0, 0.045, 0.77)))
    c_mid_f = bm.verts.new(Vector((0.0, -0.045, 0.77)))
    bm.faces.new((c_back, c_mid_b, c_mid_f, c_front))

    # Build left (-X: indices 0..12 + inner crotch c_mid_f, c_mid_b) and right (+X: 12..23, 0 + inner crotch) leg sleeves
    left_top = [split_ring[i] for i in range(0, 13)] + [c_mid_f, c_mid_b]
    right_top = [split_ring[i] for i in range(12, 24)] + [split_ring[0], c_mid_b, c_mid_f]

    def extrude_shorts_leg(top_loop, side_sign):
        prev_loop = top_loop
        cx = side_sign * 0.115
        # Derive exact azimuth angle of every vertex in top_loop relative to leg center (cx, 0)
        angles = [math.atan2(v.co.y, v.co.x - cx) for v in top_loop]
        for z, rx, ry in [(0.71, 0.105, 0.122), (0.63, 0.104, 0.116), (0.56, 0.100, 0.110)]:
            new_loop = []
            for a in angles:
                fold = 0.003 * math.sin(a * 5.0 + side_sign)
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

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("HeroUniformMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("HeroUniform", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_uniform)
    for poly in obj.data.polygons:
        poly.use_smooth = True

    solid = obj.modifiers.new("Solidify", 'SOLIDIFY')
    solid.thickness = 0.006
    solid.offset = 1.0
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=solid.name)
    return obj


def build_hero_shoes(mat_shoes):
    bm = bmesh.new()
    for s in (-1.0, 1.0):
        cx = s * 0.140
        # Sculpted modern high-top basketball sneaker with defined midsole lip, tongue & collar
        shoe_slices = [
            (0.088, 0.000, 0.135, 0.042),   # heel counter + collar
            (0.042, 0.000, 0.152, 0.050),   # high-top ankle + tongue
            (-0.022, 0.000, 0.118, 0.054),  # laced vamp
            (-0.095, 0.000, 0.072, 0.056),  # forefoot
            (-0.155, 0.003, 0.048, 0.046),  # toe box
            (-0.184, 0.012, 0.030, 0.024),  # toe tip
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
                # Subtle midsole flare ridge near z = 0.024
                if 0.016 < lz < 0.034:
                    lx *= 1.06
                if lz < zb + 0.016:
                    lz = zb + max(0.0, (lz - zb) * 0.16)
                pts.append((cx + lx, yc, lz))
            rings.append(pts)
        add_loft_tube(bm, rings, cap_bottom=True, cap_top=True)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("HeroShoesMesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("HeroShoes", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_shoes)
    for poly in obj.data.polygons:
        poly.use_smooth = True

    sub = obj.modifiers.new("Subsurf", 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sub.name)
    return obj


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

    # Balanced soft top-front key + gentle fill so anatomical muscles & face planes read crisply
    light_specs = [
        (1.6, -4.5, 3.8, 3.6),   # soft top-front-right key
        (-2.8, -3.5, 2.2, 1.8),  # front-left fill
        (0.0, 4.5, 3.2, 2.2),    # back fill
        (0.0, 0.0, -3.0, 0.9),   # under bounce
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

    body_center = Vector((0.0, 0.0, 1.01))
    head_center = Vector((0.0, -0.01, 1.76))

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

    body = build_hero_body(mat_body)
    uniform = build_hero_uniform(mat_uniform)
    shoes = build_hero_shoes(mat_shoes)

    objs = [body, uniform, shoes]
    unwrap_combined_uv(objs)

    total_tris = 0
    for o in objs:
        tris = sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)
        total_tris += tris
        print(f"HERO MESH {o.name}: verts={len(o.data.vertices)}, polys={len(o.data.polygons)}, tris={tris}")
    print(f"TOTAL HERO TRIS: {total_tris}")

    setup_clay_lighting_and_render()

    blend_path = os.path.join(out_dir, "hero_clay.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    print(f"Saved {blend_path}")

    render_13_angles(out_dir)
    print("Rendered all 13 orthographic clay views + masks + cameras.json")


if __name__ == "__main__":
    main()
