import math
import os
import bpy
from mathutils import Vector


def create_master_armature():
    """
    Creates the canonical HARDWOOD Master Skeleton (35 bones <= 70 max in ASSET_SPEC.md).
    Character in Blender Z-up faces -Y: character's LEFT is +X, RIGHT is -X.
    Aligned to the v2 8-head athletic hero mesh landmarks.
    """
    arm_data = bpy.data.armatures.new("HeroRigData")
    arm_obj = bpy.data.objects.new("HeroRig", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')

    eb = arm_data.edit_bones

    def add_bone(name, head, tail, parent_name=None, roll_axis=Vector((1, 0, 0)), deform=True, connected=False):
        b = eb.new(name)
        b.head = Vector(head)
        b.tail = Vector(tail)
        b.use_deform = deform
        if parent_name:
            b.parent = eb[parent_name]
            b.use_connect = connected
        b.align_roll(roll_axis)
        return b

    # Spine & head chain (align roll to +X so local Z pitches forward/back matching verified v1 rig axes)
    add_bone("root", (0, 0, 0.0), (0, -0.25, 0.0), None, Vector((0, 0, 1)), deform=False)
    add_bone("hips", (0, 0, 0.98), (0, 0, 1.10), "root", Vector((1, 0, 0)))
    add_bone("spine", (0, 0, 1.10), (0, -0.004, 1.24), "hips", Vector((1, 0, 0)), connected=True)
    add_bone("spine1", (0, -0.004, 1.24), (0, -0.008, 1.38), "spine", Vector((1, 0, 0)), connected=True)
    add_bone("chest", (0, -0.008, 1.38), (0, -0.004, 1.54), "spine1", Vector((1, 0, 0)), connected=True)
    add_bone("neck", (0, 0.002, 1.54), (0, 0.006, 1.66), "chest", Vector((1, 0, 0)), connected=True)
    add_bone("head", (0, 0.006, 1.66), (0, -0.006, 1.96), "neck", Vector((1, 0, 0)), connected=True)

    # Arms (A-pose matching v2 build_hero_clay.py landmarks)
    for side, s in (("l", 1.0), ("r", -1.0)):
        p_clav = (s * 0.05, -0.004, 1.49)
        p_sh = (s * 0.205, -0.004, 1.462)
        p_el = (s * 0.345, 0.014, 1.225)
        p_wr = (s * 0.460, -0.030, 0.980)
        p_kn = (s * 0.490, -0.046, 0.895)

        add_bone(f"clavicle_{side}", p_clav, p_sh, "chest", Vector((0, -1, 0)))
        add_bone(f"upperarm_{side}", p_sh, p_el, f"clavicle_{side}", Vector((0, -1, 0)), connected=True)
        add_bone(f"forearm_{side}", p_el, p_wr, f"upperarm_{side}", Vector((0, -1, 0)), connected=True)
        add_bone(f"hand_{side}", p_wr, p_kn, f"forearm_{side}", Vector((0, -1, 0)), connected=True)

        # Ball grip socket bone (non-deforming helper for procedural ball-hand attachment)
        grip_pos = Vector(p_kn) + Vector((0.0, -0.05, -0.03))
        add_bone(
            f"ball_grip_{side}",
            grip_pos,
            grip_pos + Vector((0, -0.08, 0)),
            f"hand_{side}",
            Vector((0, 0, 1)),
            deform=False,
        )

        # 5 finger bones for ball grip
        for fname, y_off, flen in [
            ("thumb", -0.035, 0.055),
            ("index", -0.025, 0.062),
            ("middle", -0.008, 0.070),
            ("ring", 0.010, 0.064),
            ("pinky", 0.025, 0.052),
        ]:
            fhead = Vector(p_kn) + Vector((0, y_off, 0))
            ftail = fhead + Vector((-s * 0.015, -0.015, -flen))
            add_bone(f"{fname}_{side}", fhead, ftail, f"hand_{side}", Vector((0, -1, 0)))

    # Legs (vertical chain aligned to +X roll matching v2 knees/calves/ankles)
    for side, s in (("l", 1.0), ("r", -1.0)):
        cx = s * 0.122
        add_bone(f"thigh_{side}", (cx, 0.0, 0.96), (cx + s * 0.004, -0.012, 0.54), "hips", Vector((1, 0, 0)))
        add_bone(f"calf_{side}", (cx + s * 0.004, -0.012, 0.54), (cx + s * 0.004, 0.002, 0.115), f"thigh_{side}", Vector((1, 0, 0)), connected=True)
        add_bone(f"foot_{side}", (cx + s * 0.004, 0.002, 0.115), (cx + s * 0.004, -0.10, 0.025), f"calf_{side}", Vector((1, 0, 0)), connected=True)
        add_bone(f"toe_{side}", (cx + s * 0.004, -0.10, 0.025), (cx + s * 0.004, -0.185, 0.015), f"foot_{side}", Vector((1, 0, 0)), connected=True)

    bpy.ops.object.mode_set(mode='OBJECT')
    return arm_obj


def bind_and_clean_weights(arm_obj, objs):
    """
    Zero-bulge skinning:
    - HeroBody via ARMATURE_AUTO + rigid head above z>1.685 + strict L/R leg separation below z<0.92.
    - HeroUniform via DATA_TRANSFER from HeroBody with ALL arm/shoulder/hand/neck/head groups stripped!
    - HeroShoes bound strictly to foot_l/toe_l and foot_r/toe_r.
    """
    body = bpy.data.objects.get("HeroBody")
    uniform = bpy.data.objects.get("HeroUniform")
    shoes = bpy.data.objects.get("HeroShoes")

    # 1. Bind & clean HeroBody
    if body:
        bpy.ops.object.select_all(action='DESELECT')
        body.select_set(True)
        arm_obj.select_set(True)
        bpy.context.view_layer.objects.active = arm_obj
        bpy.ops.object.parent_set(type='ARMATURE_AUTO')

        head_vg = body.vertex_groups.get("head") or body.vertex_groups.new(name="head")
        for v in body.data.vertices:
            if v.co.z > 1.685:
                for vg in body.vertex_groups:
                    vg.remove([v.index])
                head_vg.add([v.index], 1.0, 'REPLACE')
            elif v.co.z < 0.92:
                wrong_suffix = "_r" if v.co.x >= 0.0 else "_l"
                for vg in body.vertex_groups:
                    if vg.name.endswith(wrong_suffix):
                        vg.remove([v.index])

        bpy.context.view_layer.objects.active = body
        bpy.ops.object.vertex_group_normalize_all(lock_active=False)

    # 2. Bind HeroUniform via clean torso/hip Data Transfer (zero arm/deltoid pull!)
    if uniform and body:
        bpy.ops.object.select_all(action='DESELECT')
        uniform.select_set(True)
        arm_obj.select_set(True)
        bpy.context.view_layer.objects.active = arm_obj
        bpy.ops.object.parent_set(type='ARMATURE_NAME')

        dt_mod = uniform.modifiers.new("DataTransferWeights", 'DATA_TRANSFER')
        dt_mod.object = body
        dt_mod.use_vert_data = True
        dt_mod.data_types_verts = {'VGROUP_WEIGHTS'}
        dt_mod.vert_mapping = 'POLYINTERP_NEAREST'

        bpy.context.view_layer.objects.active = uniform
        bpy.ops.object.modifier_apply(modifier=dt_mod.name)

        strip_prefixes = (
            "clavicle_", "upperarm_", "forearm_", "hand_",
            "thumb_", "index_", "middle_", "ring_", "pinky_",
            "neck", "head",
        )
        for vg in list(uniform.vertex_groups):
            if vg.name == "neck" or vg.name == "head" or vg.name.startswith(strip_prefixes):
                uniform.vertex_groups.remove(vg)

        # Prevent cross-leg bleed on shorts below z=0.92 & ensure zero orphan vertices
        spine1_vg = uniform.vertex_groups.get("spine1") or uniform.vertex_groups.new(name="spine1")
        hips_vg = uniform.vertex_groups.get("hips") or uniform.vertex_groups.new(name="hips")
        for v in uniform.data.vertices:
            if v.co.z < 0.92:
                wrong_suffix = "_r" if v.co.x >= 0.0 else "_l"
                for vg in uniform.vertex_groups:
                    if vg.name.endswith(wrong_suffix):
                        vg.remove([v.index])
            total_w = sum(g.weight for g in v.groups)
            if total_w < 1e-4:
                (spine1_vg if v.co.z >= 1.04 else hips_vg).add([v.index], 1.0, 'REPLACE')

        bpy.context.view_layer.objects.active = uniform
        bpy.ops.object.vertex_group_normalize_all(lock_active=False)

    # 3. Bind HeroShoes strictly to foot/toe bones
    if shoes:
        bpy.ops.object.select_all(action='DESELECT')
        shoes.select_set(True)
        arm_obj.select_set(True)
        bpy.context.view_layer.objects.active = arm_obj
        bpy.ops.object.parent_set(type='ARMATURE_NAME')

        for v in shoes.data.vertices:
            side = "l" if v.co.x >= 0.0 else "r"
            for vg in shoes.vertex_groups:
                vg.remove([v.index])
            foot_vg = shoes.vertex_groups.get(f"foot_{side}") or shoes.vertex_groups.new(name=f"foot_{side}")
            toe_vg = shoes.vertex_groups.get(f"toe_{side}") or shoes.vertex_groups.new(name=f"toe_{side}")
            if v.co.y < -0.115:
                toe_vg.add([v.index], 1.0, 'REPLACE')
            else:
                foot_vg.add([v.index], 1.0, 'REPLACE')

        bpy.context.view_layer.objects.active = shoes
        bpy.ops.object.vertex_group_normalize_all(lock_active=False)


def deg(x, y, z):
    return (math.radians(x), math.radians(y), math.radians(z))


def author_animations(arm_obj):
    """
    Authors 21 expressive 30fps basketball animation clips stored as NLA tracks
    so glTF exports all of them (including idle_dribble_r/l & rebound_jump).
    """
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')

    for pb in arm_obj.pose.bones:
        pb.rotation_mode = 'XYZ'

    if not arm_obj.animation_data:
        arm_obj.animation_data_create()

    def clear_pose():
        for pb in arm_obj.pose.bones:
            pb.location = (0.0, 0.0, 0.0)
            pb.rotation_euler = (0.0, 0.0, 0.0)

    def set_bone(name, rot_deg=None, loc=None):
        pb = arm_obj.pose.bones.get(name)
        if not pb:
            return
        if rot_deg is not None:
            pb.rotation_euler = deg(*rot_deg)
        if loc is not None:
            pb.location = Vector(loc)

    def key_all(frame):
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path="rotation_euler", frame=frame)
            if pb.name in ("hips", "root"):
                pb.keyframe_insert(data_path="location", frame=frame)

    def apply_relaxed_athletic_base(crouch=0.0):
        set_bone("hips", (0, 0, crouch * 8.0), (0, 0, -crouch * 0.065))
        set_bone("spine", (0, 0, crouch * 11.0))
        set_bone("chest", (0, 0, crouch * 7.0))
        set_bone("head", (0, 0, -crouch * 13.0))
        set_bone("upperarm_l", (14, 0, -24))
        set_bone("upperarm_r", (14, 0, 24))
        set_bone("forearm_l", (28, 0, 0))
        set_bone("forearm_r", (28, 0, 0))
        set_bone("thigh_l", (0, 0, -crouch * 26.0))
        set_bone("thigh_r", (0, 0, -crouch * 26.0))
        set_bone("calf_l", (0, 0, crouch * 46.0))
        set_bone("calf_r", (0, 0, crouch * 46.0))
        set_bone("foot_l", (0, 0, -crouch * 18.0))
        set_bone("foot_r", (0, 0, -crouch * 18.0))

    clips = []

    def build_clip(name, total_frames, frame_fn):
        action = bpy.data.actions.new(name=name)
        arm_obj.animation_data.action = action
        for f in range(1, total_frames + 1):
            clear_pose()
            t = (f - 1) / max(1, total_frames - 1)
            frame_fn(t, f)
            key_all(f)
        track = arm_obj.animation_data.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, 1, action)
        strip.action_frame_start = 1
        strip.action_frame_end = total_frames
        track.mute = True
        clips.append(name)

    # 1. Idle (athletic breathing & poised arms)
    def anim_idle(t, _f):
        b = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.20 + b * 0.04)
        set_bone("chest", (0, 0, 5.5 + b * 2.5))

    build_clip("idle", 31, anim_idle)

    # 2. Idle with ball (triple-threat ready)
    def anim_idle_ball(t, _f):
        b = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.35 + b * 0.04)
        set_bone("upperarm_r", (44, 14, -10))
        set_bone("forearm_r", (58, 0, 0))
        set_bone("upperarm_l", (38, -14, 10))
        set_bone("forearm_l", (54, 0, 0))

    build_clip("idle_ball", 31, anim_idle_ball)

    # 3 & 4. Standing Live Dribble (idle_dribble_r / idle_dribble_l, phase-locked to dribblePhase)
    def make_idle_dribble_fn(side):
        def fn(t, _f):
            # t=0/1: ball high at waist (hand cupped); t=0.35: palm pushes sharply down;
            # t=0.50: lowest follow-through; t=0.75..1.0: palm rises smoothly to meet ball
            a = t * math.pi * 2.0
            s = math.sin(a)
            push = max(0.0, math.sin(t * math.pi))  # peaks at 0.5
            wrist_snap = max(0.0, math.sin(min(1.0, t / 0.55) * math.pi))
            apply_relaxed_athletic_base(0.36 + push * 0.08)
            set_bone("hips", (0, (-4 if side == "r" else 4) + s * 3.0, 14.0 + push * 3.0), (0, 0, -0.055 - push * 0.025))
            set_bone("spine", (0, (4 if side == "r" else -4), 14.0))
            if side == "r":
                set_bone("upperarm_r", (46.0 - push * 26.0, 12, 16))
                set_bone("forearm_r", (72.0 - push * 48.0, 0, 0))
                set_bone("hand_r", (wrist_snap * 42.0, 0, 0))
                set_bone("upperarm_l", (34, -18, -18))
                set_bone("forearm_l", (64, 0, 0))
            else:
                set_bone("upperarm_l", (46.0 - push * 26.0, -12, -16))
                set_bone("forearm_l", (72.0 - push * 48.0, 0, 0))
                set_bone("hand_l", (wrist_snap * 42.0, 0, 0))
                set_bone("upperarm_r", (34, 18, 18))
                set_bone("forearm_r", (64, 0, 0))
        return fn

    build_clip("idle_dribble_r", 19, make_idle_dribble_fn("r"))
    build_clip("idle_dribble_l", 19, make_idle_dribble_fn("l"))

    # 5. Jog
    def anim_jog(t, _f):
        a = t * math.pi * 2.0
        s = math.sin(a)
        c = math.cos(a)
        apply_relaxed_athletic_base(0.18)
        set_bone("hips", (0, s * 5, 10), (0, 0, -0.04 + abs(c) * 0.035))
        set_bone("spine", (0, -s * 6, 12))
        set_bone("thigh_l", (0, 0, -18 - s * 32))
        set_bone("calf_l", (0, 0, 26 + max(0, -c) * 38))
        set_bone("thigh_r", (0, 0, -18 + s * 32))
        set_bone("calf_r", (0, 0, 26 + max(0, c) * 38))
        set_bone("upperarm_l", (22 + s * 24, 0, -24))
        set_bone("upperarm_r", (22 - s * 24, 0, 24))
        set_bone("forearm_l", (56, 0, 0))
        set_bone("forearm_r", (56, 0, 0))

    build_clip("jog", 25, anim_jog)

    # 6. Sprint
    def anim_sprint(t, _f):
        a = t * math.pi * 2.0
        s = math.sin(a)
        c = math.cos(a)
        apply_relaxed_athletic_base(0.28)
        set_bone("hips", (0, s * 8, 18), (0, 0, -0.06 + abs(c) * 0.045))
        set_bone("spine", (0, -s * 9, 18))
        set_bone("head", (0, 0, -22))
        set_bone("thigh_l", (0, 0, -24 - s * 44))
        set_bone("calf_l", (0, 0, 32 + max(0, -c) * 50))
        set_bone("thigh_r", (0, 0, -24 + s * 44))
        set_bone("calf_r", (0, 0, 32 + max(0, c) * 50))
        set_bone("upperarm_l", (28 + s * 34, 0, -22))
        set_bone("upperarm_r", (28 - s * 34, 0, 22))
        set_bone("forearm_l", (72, 0, 0))
        set_bone("forearm_r", (72, 0, 0))

    build_clip("sprint", 19, anim_sprint)

    # 7. Defensive stance
    def anim_defense(t, _f):
        s = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.68)
        set_bone("thigh_l", (14 + s * 5, 0, -34))
        set_bone("thigh_r", (-14 - s * 5, 0, -34))
        set_bone("upperarm_l", (34, 0, 34))
        set_bone("upperarm_r", (34, 0, -34))
        set_bone("forearm_l", (48, 0, 0))
        set_bone("forearm_r", (48, 0, 0))

    build_clip("defensive_stance", 25, anim_defense)

    # 8 & 9. Running Dribble Right & Left (phase-locked to dribblePhase)
    def make_dribble_fn(side):
        def fn(t, _f):
            a = t * math.pi * 2.0
            s = math.sin(a)
            c = math.cos(a)
            push = max(0.0, math.sin(t * math.pi))
            wrist_snap = max(0.0, math.sin(min(1.0, t / 0.55) * math.pi))
            apply_relaxed_athletic_base(0.32)
            set_bone("hips", (0, s * 6, 16), (0, 0, -0.055 + abs(c) * 0.03))
            set_bone("spine", (0, -s * 6, 16))
            set_bone("thigh_l", (0, 0, -22 - s * 34))
            set_bone("calf_l", (0, 0, 30 + max(0, -c) * 38))
            set_bone("thigh_r", (0, 0, -22 + s * 34))
            set_bone("calf_r", (0, 0, 30 + max(0, c) * 38))
            if side == "r":
                set_bone("upperarm_r", (58.0 - push * 36.0, 14, 16))
                set_bone("forearm_r", (78.0 - push * 52.0, 0, 0))
                set_bone("hand_r", (wrist_snap * 40.0, 0, 0))
                set_bone("upperarm_l", (32 - s * 16, -14, -22))
                set_bone("forearm_l", (62, 0, 0))
            else:
                set_bone("upperarm_l", (58.0 - push * 36.0, -14, -16))
                set_bone("forearm_l", (78.0 - push * 52.0, 0, 0))
                set_bone("hand_l", (wrist_snap * 40.0, 0, 0))
                set_bone("upperarm_r", (32 + s * 16, 14, 22))
                set_bone("forearm_r", (62, 0, 0))
        return fn

    build_clip("dribble_r", 19, make_dribble_fn("r"))
    build_clip("dribble_l", 19, make_dribble_fn("l"))

    # 10. Crossover
    def anim_crossover(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.62)
        set_bone("hips", (s * 12, s * 16, 18), (0, 0, -0.09))
        set_bone("spine", (-s * 10, -s * 14, 16))
        set_bone("upperarm_r", (52, 22, 8))
        set_bone("forearm_r", (68, 0, 0))
        set_bone("upperarm_l", (52, -22, -8))
        set_bone("forearm_l", (68, 0, 0))

    build_clip("crossover", 13, anim_crossover)

    # 11. Step back
    def anim_step_back(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.52)
        set_bone("hips", (0, 0, -6 * s), (0, 0, -0.06))
        set_bone("spine", (0, 0, -8 * s))
        set_bone("thigh_l", (0, 0, -34 * s))
        set_bone("thigh_r", (0, 0, -12))
        set_bone("upperarm_r", (48, 10, 14))
        set_bone("forearm_r", (60, 0, 0))

    build_clip("step_back", 15, anim_step_back)

    # 12. Spin move
    def anim_spin(t, _f):
        apply_relaxed_athletic_base(0.50)
        set_bone("hips", (0, t * 360.0, 14), (0, 0, -0.06))
        set_bone("upperarm_r", (48, 14, 12))
        set_bone("forearm_r", (68, 0, 0))

    build_clip("spin", 15, anim_spin)

    # 13. Pump fake
    def anim_pump_fake(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.42 - s * 0.22)
        set_bone("upperarm_r", (48 + s * 68, 10, 10))
        set_bone("upperarm_l", (48 + s * 68, -10, -10))
        set_bone("forearm_r", (56 - s * 15, 0, 0))
        set_bone("forearm_l", (56 - s * 15, 0, 0))

    build_clip("pump_fake", 13, anim_pump_fake)

    # 14. Shoot gather (0..0.35 deep squat load -> 0.35..1.0 explosive leg extension + toes pointed + high pocket)
    def anim_shoot_gather(t, _f):
        if t < 0.35:
            u = math.sin((t / 0.35) * math.pi * 0.5)
            apply_relaxed_athletic_base(0.32 + u * 0.42)
            set_bone("upperarm_r", (48 + u * 18, 8, 10))
            set_bone("forearm_r", (66 + u * 16, 0, 0))
            set_bone("upperarm_l", (44 + u * 16, -10, -10))
            set_bone("forearm_l", (64 + u * 14, 0, 0))
        else:
            u = (t - 0.35) / 0.65
            crouch = 0.74 * max(0.0, 1.0 - u * 1.15)
            apply_relaxed_athletic_base(crouch)
            # Full leg extension & ankle plantar-flexion as jumper leaves the hardwood
            set_bone("thigh_l", (0, 0, -crouch * 26.0))
            set_bone("thigh_r", (0, 0, -crouch * 26.0))
            set_bone("calf_l", (0, 0, crouch * 46.0 + (1.0 - u) * 6.0))
            set_bone("calf_r", (0, 0, crouch * 46.0 + (1.0 - u) * 6.0))
            set_bone("foot_l", (0, 0, u * 32.0))
            set_bone("foot_r", (0, 0, u * 32.0))
            set_bone("upperarm_r", (66 + u * 68, 6, 8))
            set_bone("forearm_r", (82 - u * 16, 0, 0))
            set_bone("upperarm_l", (60 + u * 62, -10, -10))
            set_bone("forearm_l", (78 - u * 20, 0, 0))

    build_clip("shoot_gather", 19, anim_shoot_gather)

    # 15. Shoot release (0..0.48 full airborne jump-shot hang + gooseneck wrist snap -> 0.48..1.0 soft landing)
    def anim_shoot_release(t, _f):
        if t < 0.48:
            u = t / 0.48
            apply_relaxed_athletic_base(0.02)
            # Classic scissored midair jumper silhouette
            set_bone("hips", (0, 0, -4.0), (0, 0, 0.02))
            set_bone("spine", (0, 0, -6.0 * (1.0 - u * 0.4)))
            set_bone("thigh_r", (0, 0, -14.0))
            set_bone("thigh_l", (0, 0, 6.0))
            set_bone("calf_r", (0, 0, 12.0))
            set_bone("calf_l", (0, 0, 8.0))
            set_bone("foot_r", (0, 0, 36.0))
            set_bone("foot_l", (0, 0, 34.0))
            set_bone("upperarm_r", (138.0 + u * 8.0, 4, 6))
            set_bone("forearm_r", (18.0 - u * 10.0, 0, 0))
            set_bone("hand_r", (48.0 * min(1.0, 0.35 + u * 0.9), 0, 0))
            set_bone("upperarm_l", (118.0, -12, -10))
            set_bone("forearm_l", (30.0, 0, 0))
        else:
            u = (t - 0.48) / 0.52
            land = math.sin(u * math.pi) * 0.52 + (1.0 - math.sin(u * math.pi)) * 0.14
            apply_relaxed_athletic_base(land)
            set_bone("upperarm_r", (142.0 - u * 112.0, 4, 12))
            set_bone("forearm_r", (12.0 + u * 26.0, 0, 0))
            set_bone("hand_r", (42.0 * (1.0 - u), 0, 0))
            set_bone("upperarm_l", (114.0 - u * 88.0, -10, -16))
            set_bone("forearm_l", (30.0 + u * 10.0, 0, 0))

    build_clip("shoot_release", 19, anim_shoot_release)

    # 16. Dunk slam (explosive knee tuck + arched chest + violent rim flush)
    def anim_dunk(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.08)
        set_bone("spine", (0, 0, -14.0 * s + 16.0 * t))
        set_bone("thigh_l", (0, 0, -44.0 * s))
        set_bone("calf_l", (0, 0, 78.0 * s))
        set_bone("thigh_r", (0, 0, -24.0 * s))
        set_bone("calf_r", (0, 0, 56.0 * s))
        set_bone("foot_l", (0, 0, 28.0 * s))
        set_bone("foot_r", (0, 0, 32.0 * s))
        set_bone("upperarm_r", (158.0 - t * 54.0, 4, 8))
        set_bone("forearm_r", (14.0 + t * 18.0, 0, 0))
        set_bone("upperarm_l", (142.0 - t * 44.0, -8, -10))

    build_clip("dunk_slam", 17, anim_dunk)

    # 17. Steal swipe
    def anim_steal(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.52)
        set_bone("spine", (0, -24 * s, 20 * s))
        set_bone("upperarm_r", (72 * s, 0, 10))
        set_bone("forearm_r", (24, 0, 0))

    build_clip("steal_swipe", 11, anim_steal)

    # 18. Block jump (0..0.18 crouch load -> 0.18..0.80 vertical airborne stretch -> 0.80..1.0 landing)
    def anim_block(t, _f):
        if t < 0.18:
            u = t / 0.18
            apply_relaxed_athletic_base(0.32 + u * 0.48)
            set_bone("upperarm_r", (24, 0, 22))
            set_bone("upperarm_l", (24, 0, -22))
        elif t < 0.80:
            u = (t - 0.18) / 0.62
            s = math.sin(u * math.pi)
            apply_relaxed_athletic_base(0.02)
            set_bone("spine", (0, 0, -6.0 * s))
            set_bone("thigh_l", (0, 0, -8.0 * s))
            set_bone("thigh_r", (0, 0, 4.0 * s))
            set_bone("calf_l", (0, 0, 10.0 * s))
            set_bone("calf_r", (0, 0, 6.0))
            set_bone("foot_l", (0, 0, 35.0 * s))
            set_bone("foot_r", (0, 0, 35.0 * s))
            set_bone("upperarm_r", (40.0 + 116.0 * s, 0, 8))
            set_bone("upperarm_l", (36.0 + 106.0 * s, 0, -10))
            set_bone("forearm_r", (10.0, 0, 0))
            set_bone("forearm_l", (14.0, 0, 0))
        else:
            u = (t - 0.80) / 0.20
            apply_relaxed_athletic_base(0.15 + math.sin(u * math.pi) * 0.45)

    build_clip("block_jump", 19, anim_block)

    # 19. Rebound jump (crouch load -> explosive 2-hand overhead glass snatch + knee tuck -> balanced landing)
    def anim_rebound(t, _f):
        if t < 0.18:
            u = t / 0.18
            apply_relaxed_athletic_base(0.36 + u * 0.46)
        elif t < 0.80:
            u = (t - 0.18) / 0.62
            s = math.sin(u * math.pi)
            apply_relaxed_athletic_base(0.05)
            set_bone("thigh_l", (0, 0, -28.0 * s))
            set_bone("thigh_r", (0, 0, -24.0 * s))
            set_bone("calf_l", (0, 0, 54.0 * s))
            set_bone("calf_r", (0, 0, 48.0 * s))
            set_bone("foot_l", (0, 0, 30.0 * s))
            set_bone("foot_r", (0, 0, 30.0 * s))
            set_bone("upperarm_l", (38.0 + 110.0 * s, -12, -16))
            set_bone("upperarm_r", (38.0 + 110.0 * s, 12, 16))
            set_bone("forearm_l", (22.0, 0, 0))
            set_bone("forearm_r", (22.0, 0, 0))
        else:
            u = (t - 0.80) / 0.20
            apply_relaxed_athletic_base(0.18 + math.sin(u * math.pi) * 0.45)

    build_clip("rebound_jump", 19, anim_rebound)

    # 20. Stumble (ankle breaker reaction)
    def anim_stumble(t, _f):
        s = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.42)
        set_bone("hips", (s * 14, s * 12, -10), (0, 0, -0.07))
        set_bone("spine", (-s * 10, 0, -14))
        set_bone("upperarm_l", (34, 0, 42))
        set_bone("upperarm_r", (34, 0, -42))

    build_clip("stumble", 17, anim_stumble)

    # 21. Celebrate
    def anim_celebrate(t, _f):
        s = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.14)
        set_bone("chest", (s * 6, 0, -8))
        set_bone("upperarm_l", (135, 0, 22))
        set_bone("upperarm_r", (135, 0, -22))

    build_clip("celebrate", 21, anim_celebrate)

    arm_obj.animation_data.action = None
    bpy.ops.object.mode_set(mode='OBJECT')
    print(f"Authored {len(clips)} animation clips: {', '.join(clips)}")


def main():
    root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "out"))
    tex_blend = os.path.join(out_dir, "hero_textured.blend")
    glb_dir = os.path.join(root_dir, "public", "assets")
    os.makedirs(glb_dir, exist_ok=True)
    glb_path = os.path.join(glb_dir, "hero_base.glb")

    bpy.ops.wm.open_mainfile(filepath=tex_blend)
    objs = [bpy.data.objects[n] for n in ("HeroBody", "HeroUniform", "HeroShoes")]

    arm_obj = create_master_armature()
    bind_and_clean_weights(arm_obj, objs)
    author_animations(arm_obj)

    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        use_selection=True,
        export_format='GLB',
        export_yup=True,
        export_apply=False,
        export_skins=True,
        export_animations=True,
        export_animation_mode='NLA_TRACKS',
        export_nla_strips=True,
        export_image_format='AUTO',
    )
    print(f"Exported master rigged & animated hero GLB to {glb_path}")


if __name__ == "__main__":
    main()
