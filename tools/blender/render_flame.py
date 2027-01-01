"""The title's torch flame: a small fire, simulated (Blender's gas solver) and rendered as a loop.

    blender -b --factory-startup -P tools/blender/render_flame.py -- [--out DIR]

Writes flame_00.png … to DIR (default tools/blender/out/flame, not committed), black behind, for
web/scripts/images/title-art.mjs to key and pack. LOOP frames, plus FADE more that the packer blends into the
first ones, so the loop has no seam.
"""

import sys
import tempfile
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render_relics as R  # noqa: E402

LOOP, FADE, WARM = 48, 12, 50       # frames kept, blended, and run first so the fire is going
CW, CH = 200, 400                   # a frame, in px
RES = 144


def main() -> None:
    a = R.args()
    out = a["out"] if "--out" in sys.argv else R.REPO / "tools/blender/out/flame"
    out.mkdir(parents=True, exist_ok=True)
    sc = R.reset_scene(32)
    for ob in [o for o in sc.objects if o.type == "LIGHT"]:
        bpy.data.objects.remove(ob)
    sc.world = None
    sc.view_settings.view_transform, sc.view_settings.look = "Standard", "None"
    sc.render.film_transparent = False
    sc.render.fps = 24
    sc.frame_start, sc.frame_end = 1, WARM + LOOP + FADE

    bpy.ops.mesh.primitive_cylinder_add(radius=0.25, depth=0.06, location=(0, 0, 0.09))
    src = bpy.context.object
    src.hide_render = True
    fm = src.modifiers.new("fluid", "FLUID")
    fm.fluid_type = "FLOW"
    fs = fm.flow_settings
    fs.flow_type, fs.flow_behavior, fs.fuel_amount, fs.surface_distance = "FIRE", "INFLOW", 1.15, 0.6
    nz = bpy.data.textures.new("lick", "CLOUDS")
    nz.noise_scale = 0.16
    fs.use_texture, fs.noise_texture, fs.texture_size = True, nz, 1.0
    for fr, off in ((1, 0.0), (sc.frame_end, 6.0)):
        fs.texture_offset = off
        fs.keyframe_insert("texture_offset", frame=fr)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 1.0))
    dom = bpy.context.object
    dom.scale = (1.0, 1.0, 2.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    dm = dom.modifiers.new("fluid", "FLUID")
    dm.fluid_type = "DOMAIN"
    d = dm.domain_settings
    d.domain_type, d.resolution_max = "GAS", RES
    d.use_adaptive_domain = False
    d.time_scale, d.vorticity = 0.9, 0.25
    d.alpha, d.beta = 0.6, 2.2
    d.burning_rate, d.flame_vorticity, d.flame_max_temp, d.flame_ignition, d.flame_smoke = 0.95, 0.7, 2.6, 1.3, 0.0
    d.cache_directory = tempfile.mkdtemp(prefix="ygo-flame-")
    d.cache_frame_start, d.cache_frame_end, d.cache_type = 1, sc.frame_end, "ALL"
    bpy.context.view_layer.objects.active = dom
    print("baking", flush=True)
    bpy.ops.fluid.bake_all()
    print("baked", flush=True)

    m = bpy.data.materials.new("fire")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    at = nt.nodes.new("ShaderNodeAttribute")
    at.attribute_name = "flame"
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.02, (0, 0, 0, 1)
    e[1].position, e[1].color = 1.0, (1.0, 0.62, 0.2, 1)
    for p, c in ((0.18, (0.5, 0.05, 0.004, 1)), (0.5, (1.0, 0.24, 0.02, 1))):
        n = e.new(p)
        n.color = c
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(at.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], em.inputs["Color"])
    nt.links.new(em.outputs[0], o.inputs["Volume"])
    em.inputs["Strength"].default_value = 9.0
    dom.data.materials.append(m)

    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type, cam.data.sensor_fit, cam.data.ortho_scale = "ORTHO", "HORIZONTAL", 1.0
    cam.location, cam.rotation_euler = (0, -8, 1.06), (1.5707963, 0, 0)
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = CW, CH, 100
    sc.cycles.volume_step_rate = 0.6
    for i in range(LOOP + FADE):
        sc.frame_set(WARM + 1 + i)
        sc.render.filepath = str(out / f"flame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)
        if i % 12 == 0:
            print("frame", i, flush=True)
    print("done", flush=True)


if __name__ == "__main__":
    main()
