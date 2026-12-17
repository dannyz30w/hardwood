import math
import os
import bpy
from mathutils import Euler, Vector


def create_master_armature():
    """
    Creates the canonical HARDWOOD Master Skeleton (35 bones <= 70 max in ASSET_SPEC.md).
    Character in Blender Z-up faces -Y: character's LEFT is +X, RIGHT is -X.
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

    # Spine & head chain (align roll to +X so local X rotation pitches forward/back)
    add_bone("root", (0, 0, 0.0), (0, -0.25, 0.0), None, Vector((0, 0, 1)), deform=False)
    add_bone("hips", (0, 0, 0.94), (0, 0, 1.06), "root", Vector((1, 0, 0)))
    add_bone("spine", (0, 0, 1.06), (0, -0.005, 1.22), "hips", Vector((1, 0, 0)), connected=True)
    add_bone("spine1", (0, -0.005, 1.22), (0, -0.010, 1.38), "spine", Vector((1, 0, 0)), connected=True)
    add_bone("chest", (0, -0.010, 1.38), (0, -0.008, 1.54), "spine1", Vector((1, 0, 0)), connected=True)
    add_bone("neck", (0, -0.008, 1.54), (0, -0.010, 1.68), "chest", Vector((1, 0, 0)), connected=True)
    add_bone("head", (0, -0.010, 1.68), (0, -0.010, 1.92), "neck", Vector((1, 0, 0)), connected=True)

    # Arms (A-pose matching build_hero_clay.py)
    for side, s in (("l", 1.0), ("r", -1.0)):
        p_clav = (s * 0.05, -0.005, 1.48)
        p_sh = (s * 0.225, 0.0, 1.47)
        p_el = (s * 0.365, 0.012, 1.215)
        p_wr = (s * 0.495, -0.025, 0.965)
        p_kn = (s * 0.530, -0.032, 0.875)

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

    # Legs (vertical chain aligned to +X roll so +X rotation swings leg forward/back cleanly)
    for side, s in (("l", 1.0), ("r", -1.0)):
        cx = s * 0.135
        add_bone(f"thigh_{side}", (cx, 0.0, 0.94), (cx + s * 0.006, -0.010, 0.50), "hips", Vector((1, 0, 0)))
        add_bone(f"calf_{side}", (cx + s * 0.006, -0.010, 0.50), (cx + s * 0.008, 0.002, 0.11), f"thigh_{side}", Vector((1, 0, 0)), connected=True)
        add_bone(f"foot_{side}", (cx + s * 0.008, 0.002, 0.11), (cx + s * 0.008, -0.10, 0.025), f"calf_{side}", Vector((1, 0, 0)), connected=True)
        add_bone(f"toe_{side}", (cx + s * 0.008, -0.10, 0.025), (cx + s * 0.008, -0.18, 0.015), f"foot_{side}", Vector((1, 0, 0)), connected=True)

    bpy.ops.object.mode_set(mode='OBJECT')
    return arm_obj


def bind_and_clean_weights(arm_obj, objs):
    """Binds HeroBody, HeroUniform, HeroShoes via heat weights + rigid head/shoe cleanup."""
    for obj in objs:
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        arm_obj.select_set(True)
        bpy.context.view_layer.objects.active = arm_obj
        bpy.ops.object.parent_set(type='ARMATURE_AUTO')

    # Clean head rigidity on HeroBody (prevent jaw/ear distortion) & clean shoe feet binding
    body = bpy.data.objects.get("HeroBody")
    if body:
        head_vg = body.vertex_groups.get("head") or body.vertex_groups.new(name="head")
        for v in body.data.vertices:
            if v.co.z > 1.67:
                for vg in body.vertex_groups:
                    vg.remove([v.index])
                head_vg.add([v.index], 1.0, 'REPLACE')

    shoes = bpy.data.objects.get("HeroShoes")
    if shoes:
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

    # Ensure normalized weights everywhere
    for obj in objs:
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.vertex_group_normalize_all(lock_active=False)


def deg(x, y, z):
    return (math.radians(x), math.radians(y), math.radians(z))


def author_animations(arm_obj):
    """
    Authors 18 clean 30fps basketball animation clips stored as NLA tracks so glTF exports all of them.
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
        # Verified bone local axes:
        #   spine/hips/chest/head/thigh/calf/foot: +Z pitches forward (-Y), thigh -Z raises knee forward, calf +Z bends knee back
        #   upperarm/forearm/hand: +X raises/bends forward (-Y); upperarm_l -Z / upperarm_r +Z relaxes elbows down toward sides
        set_bone("hips", (0, 0, crouch * 8.0), (0, 0, -crouch * 0.065))
        set_bone("spine", (0, 0, crouch * 12.0))
        set_bone("chest", (0, 0, crouch * 8.0))
        set_bone("head", (0, 0, -crouch * 14.0))
        set_bone("upperarm_l", (14, 0, -24))
        set_bone("upperarm_r", (14, 0, 24))
        set_bone("forearm_l", (30, 0, 0))
        set_bone("forearm_r", (30, 0, 0))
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
        # Push to NLA track so glTF exports all clips cleanly
        track = arm_obj.animation_data.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, 1, action)
        strip.action_frame_start = 1
        strip.action_frame_end = total_frames
        track.mute = True
        clips.append(name)

    # 1. Idle (subtle breathing & athletic sway)
    def anim_idle(t, _f):
        b = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.22 + b * 0.04)
        set_bone("chest", (0, 0, 6.0 + b * 2.5))

    build_clip("idle", 31, anim_idle)

    # 2. Idle with ball (triple-threat ready, ball tucked in front)
    def anim_idle_ball(t, _f):
        b = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.35 + b * 0.04)
        set_bone("upperarm_r", (44, 14, -10))
        set_bone("forearm_r", (58, 0, 0))
        set_bone("upperarm_l", (38, -14, 10))
        set_bone("forearm_l", (54, 0, 0))

    build_clip("idle_ball", 31, anim_idle_ball)

    # 3. Jog (smooth athletic forward/back stride & natural arm pump)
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
        # Natural forward athletic pump (+X is forward!)
        set_bone("upperarm_l", (22 + s * 24, 0, -24))
        set_bone("upperarm_r", (22 - s * 24, 0, 24))
        set_bone("forearm_l", (56, 0, 0))
        set_bone("forearm_r", (56, 0, 0))

    build_clip("jog", 25, anim_jog)

    # 4. Sprint (aggressive forward lean + high knee drive)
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

    # 5. Defensive stance (wide low stance, arms active out front)
    def anim_defense(t, _f):
        s = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.68)
        set_bone("thigh_l", (14 + s * 5, 0, -34))
        set_bone("thigh_r", (-14 - s * 5, 0, -34))
        set_bone("upperarm_l", (32, 0, 34))
        set_bone("upperarm_r", (32, 0, -34))
        set_bone("forearm_l", (48, 0, 0))
        set_bone("forearm_r", (48, 0, 0))

    build_clip("defensive_stance", 25, anim_defense)

    # 6 & 7. Dribble Right & Dribble Left
    def make_dribble_fn(side):
        def fn(t, _f):
            a = t * math.pi * 2.0
            s = math.sin(a)
            bounce = math.sin(t * math.pi * 2.0)
            apply_relaxed_athletic_base(0.36)
            set_bone("hips", (0, s * 4, 14), (0, 0, -0.05 + abs(s) * 0.02))
            set_bone("thigh_l", (0, 0, -24 - s * 22))
            set_bone("thigh_r", (0, 0, -24 + s * 22))
            set_bone("calf_l", (0, 0, 38))
            set_bone("calf_r", (0, 0, 38))
            if side == "r":
                set_bone("upperarm_r", (36 - bounce * 14, 12, 12))
                set_bone("forearm_r", (52 - bounce * 22, 0, 0))
                set_bone("upperarm_l", (26 + s * 10, -10, -22))
                set_bone("forearm_l", (46, 0, 0))
            else:
                set_bone("upperarm_l", (36 - bounce * 14, -12, -12))
                set_bone("forearm_l", (52 - bounce * 22, 0, 0))
                set_bone("upperarm_r", (26 - s * 10, 10, 22))
                set_bone("forearm_r", (46, 0, 0))
        return fn

    build_clip("dribble_r", 19, make_dribble_fn("r"))
    build_clip("dribble_l", 19, make_dribble_fn("l"))

    # 8. Crossover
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

    # 9. Step back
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

    # 10. Spin move
    def anim_spin(t, _f):
        apply_relaxed_athletic_base(0.50)
        set_bone("hips", (0, t * 360.0, 14), (0, 0, -0.06))
        set_bone("upperarm_r", (48, 14, 12))
        set_bone("forearm_r", (68, 0, 0))

    build_clip("spin", 15, anim_spin)

    # 11. Pump fake
    def anim_pump_fake(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.42 - s * 0.22)
        set_bone("upperarm_r", (48 + s * 68, 10, 10))
        set_bone("upperarm_l", (48 + s * 68, -10, -10))
        set_bone("forearm_r", (56 - s * 15, 0, 0))
        set_bone("forearm_l", (56 - s * 15, 0, 0))

    build_clip("pump_fake", 13, anim_pump_fake)

    # 12. Shoot gather (rising overhead into high shooting pocket)
    def anim_shoot_gather(t, _f):
        apply_relaxed_athletic_base(0.50 * (1.0 - t * 0.85))
        set_bone("upperarm_r", (48 + t * 82, 6, 8))
        set_bone("forearm_r", (62 + t * 22, 0, 0))
        set_bone("upperarm_l", (44 + t * 72, -10, -10))
        set_bone("forearm_l", (58 + t * 14, 0, 0))

    build_clip("shoot_gather", 16, anim_shoot_gather)

    # 13. Shoot release (high follow-through wrist flick)
    def anim_shoot_release(t, _f):
        apply_relaxed_athletic_base(0.08)
        set_bone("upperarm_r", (134 + t * 12, 4, 6))
        set_bone("forearm_r", (22 - t * 14, 0, 0))
        set_bone("hand_r", (35 * min(1.0, t * 2.0), 0, 0))
        set_bone("upperarm_l", (118, -10, -10))
        set_bone("forearm_l", (34, 0, 0))

    build_clip("shoot_release", 13, anim_shoot_release)

    # 14. Dunk slam
    def anim_dunk(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.15)
        set_bone("spine", (0, 0, 14 - s * 18))
        set_bone("upperarm_r", (152 - t * 42, 4, 8))
        set_bone("forearm_r", (18, 0, 0))
        set_bone("upperarm_l", (135 - t * 32, -8, -10))
        set_bone("thigh_l", (0, 0, -28 * s))
        set_bone("calf_l", (0, 0, 50 * s))

    build_clip("dunk_slam", 15, anim_dunk)

    # 15. Steal swipe
    def anim_steal(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.52)
        set_bone("spine", (0, -24 * s, 20 * s))
        set_bone("upperarm_r", (72 * s, 0, 10))
        set_bone("forearm_r", (24, 0, 0))

    build_clip("steal_swipe", 11, anim_steal)

    # 16. Block jump
    def anim_block(t, _f):
        s = math.sin(t * math.pi)
        apply_relaxed_athletic_base(0.12)
        set_bone("upperarm_r", (20 + 132 * s, 0, 12))
        set_bone("upperarm_l", (20 + 132 * s, 0, -12))
        set_bone("forearm_r", (14, 0, 0))
        set_bone("forearm_l", (14, 0, 0))

    build_clip("block_jump", 15, anim_block)

    # 17. Stumble (ankle breaker reaction)
    def anim_stumble(t, _f):
        s = math.sin(t * math.pi * 2.0)
        apply_relaxed_athletic_base(0.42)
        set_bone("hips", (s * 14, s * 12, -10), (0, 0, -0.07))
        set_bone("spine", (-s * 10, 0, -14))
        set_bone("upperarm_l", (34, 0, 42))
        set_bone("upperarm_r", (34, 0, -42))

    build_clip("stumble", 17, anim_stumble)

    # 18. Celebrate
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

    # Select only HeroRig + the 3 hero meshes (exclude preview lights/camera)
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
        export_image_format='JPEG',
        export_jpeg_quality=88,
    )
    print(f"Exported master rigged & animated hero GLB to {glb_path}")


if __name__ == "__main__":
    main()
