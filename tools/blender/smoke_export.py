import os
import sys
import bpy


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def build_calibration_ball():
    # Regulation basketball: diameter 0.24 m -> radius 0.12 m, centered at (0, 0.12, 0)
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=32,
        ring_count=20,
        radius=0.12,
        location=(0.0, 0.12, 0.0),
    )
    ball = bpy.context.active_object
    ball.name = "CalibrationBall"
    bpy.ops.object.shade_smooth()

    mat = bpy.data.materials.new(name="BasketballLeather")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.85, 0.34, 0.07, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.58
    bsdf.inputs["Metallic"].default_value = 0.02

    ball.data.materials.append(mat)
    return ball


def main():
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "out"))
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "prop_calibration_ball.glb")

    clear_scene()
    build_calibration_ball()

    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
    )
    print(f"Exported calibration GLB to {out_path}")


if __name__ == "__main__":
    main()
