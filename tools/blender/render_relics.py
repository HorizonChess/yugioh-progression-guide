"""Renders the rewards altar's art: one relic per prize kind, the padlock, and
the stone altar they rest on. (Snatch Steal's relic is the one exception: a
redraw of the card's scene from the image generator, tools/comfy.)

Procedural models, no external assets: everything is built here from boxes,
lathed profiles and extruded outlines, with node materials (gold, wood,
parchment, wax, enamel, sandstone). Each relic is rendered as a still on a
transparent background, and, when it has an opening (the chest's lid, the
envelope's flap, the wheel's spin), as a short run of frames with motion blur.

    blender -b --factory-startup -P tools/blender/render_relics.py -- [--out DIR] [--only NAME] [--stills] [--draft]

Writes PNGs to DIR (default tools/blender/out, not committed).
web/scripts/images/relic-art.mjs then packs them into the WebP files the app
serves (web/public/ui/rewards). Deterministic: fixed seeds, fixed angles.
"""

import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

REPO = Path(__file__).resolve().parents[2]
SIZE = 512          # a still, in px
FRAME_SIZE = 640    # one frame of an opening; it shows FRAME_SCALE times the still's view
FRAME_SCALE = 1.5   # (so a lid has room to swing up); relic-art.mjs and rewards.css use the same number
FRAMES = 10
SAMPLES = 160
rad = math.radians


def args() -> dict:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {"out": REPO / "tools/blender/out", "only": None, "stills": "--stills" in argv, "draft": "--draft" in argv}
    for i, a in enumerate(argv):
        if a == "--out":
            out["out"] = Path(argv[i + 1])
        if a == "--only":
            out["only"] = argv[i + 1]
    return out


# ---------------------------------------------------------------- scene

def lin(hex_: str) -> tuple:
    """An sRGB hex colour as the linear RGB Blender's nodes work in."""
    h = hex_.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def reset_scene(samples: int) -> bpy.types.Scene:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    try:
        sc.render.engine = "CYCLES"
    except TypeError as e:
        raise SystemExit(f"no Cycles: {e}")
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == kind
                sc.cycles.device = "GPU"
                break
        except TypeError:
            continue
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    # Standard keeps the gold and the wax as saturated as the app's own colours
    # (the enum is dynamic, so it can only be tried).
    try:
        sc.view_settings.view_transform = "Standard"
        sc.view_settings.look = "Medium High Contrast"
    except TypeError:
        pass
    sc.frame_start, sc.frame_end = 1, FRAMES
    sc.render.motion_blur_shutter = 0.6

    # The room the metal reflects: dark below, warm and brighter above.
    world = bpy.data.worlds.new("temple")
    world.use_nodes = True
    nt = world.node_tree
    bg = next(n for n in nt.nodes if n.type == "BACKGROUND")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = -0.2 + 0.5
    ramp.color_ramp.elements[0].color = (0.035, 0.02, 0.01, 1)
    ramp.color_ramp.elements[1].position = 0.95
    ramp.color_ramp.elements[1].color = (0.75, 0.5, 0.26, 1)
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = -1.0
    nt.links.new(sep.outputs["Z"], mr.inputs["Value"])
    nt.links.new(mr.outputs["Result"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 0.9
    sc.world = world

    def area(name, loc, size, energy, colour):
        d = bpy.data.lights.new(name, "AREA")
        d.size, d.energy, d.color = size, energy, colour
        ob = bpy.data.objects.new(name, d)
        ob.location = loc
        ob.rotation_euler = (-Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(ob)

    area("key", (-3.2, -4.0, 4.6), 3.0, 900, (1.0, 0.88, 0.7))      # torchlight from the upper left
    area("fill", (4.2, -3.4, 0.8), 5.0, 160, (0.75, 0.82, 1.0))     # a faint cool fill, so shadows keep shape
    area("rim", (2.4, 3.8, 3.6), 2.5, 900, (1.0, 0.8, 0.5))         # a warm edge from behind
    area("under", (0.0, -2.6, -2.6), 3.0, 110, (1.0, 0.6, 0.25))    # the altar's glow from below
    return sc


def camera(sc, extent: float, centre=(0, 0, 0), elev: float = 12.0, aspect: float = 1.0) -> None:
    """A long lens `elev` degrees above the horizon, showing `extent` units across."""
    cam = sc.camera
    if cam is None:
        cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
        sc.collection.objects.link(cam)
        sc.camera = cam
    cam.data.lens = 110
    cam.data.sensor_fit = "HORIZONTAL"
    dist = (extent / 2) / (18 / 110)
    e = rad(elev)
    c = Vector(centre)
    cam.location = c + Vector((0, -dist * math.cos(e), dist * math.sin(e)))
    cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.clip_end = 100
    sc["_extent"], sc["_aspect"] = extent, aspect


# ---------------------------------------------------------------- materials

def _mat(name: str):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    return m, nt, next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")


def _set(bsdf, **kw):
    for k, v in kw.items():
        bsdf.inputs[k.replace("_", " ")].default_value = v


def _noise(nt, scale, detail=3.0, rough=0.5, coord=None):
    n = nt.nodes.new("ShaderNodeTexNoise")
    n.inputs["Scale"].default_value = scale
    n.inputs["Detail"].default_value = detail
    n.inputs["Roughness"].default_value = rough
    if coord is not None:
        nt.links.new(coord, n.inputs["Vector"])
    return n.outputs["Fac"]


def _range(nt, value, lo, hi, to_lo, to_hi):
    n = nt.nodes.new("ShaderNodeMapRange")
    for k, v in (("From Min", lo), ("From Max", hi), ("To Min", to_lo), ("To Max", to_hi)):
        n.inputs[k].default_value = v
    nt.links.new(value, n.inputs["Value"])
    return n.outputs["Result"]


def _mix(nt, fac, a, b):
    n = nt.nodes.new("ShaderNodeMix")
    n.data_type = "RGBA"
    for sock, v in ((n.inputs["Factor"], fac), (n.inputs["A"], a), (n.inputs["B"], b)):
        if isinstance(v, (int, float)):
            sock.default_value = v
        elif isinstance(v, tuple):
            sock.default_value = v + (1.0,) if len(v) == 3 else v
        else:
            nt.links.new(v, sock)
    return n.outputs["Result"]


def _bump(nt, bsdf, height, strength, distance=0.02):
    b = nt.nodes.new("ShaderNodeBump")
    b.inputs["Strength"].default_value = strength
    b.inputs["Distance"].default_value = distance
    nt.links.new(height, b.inputs["Height"])
    nt.links.new(b.outputs["Normal"], bsdf.inputs["Normal"])


def _coord(nt):
    return nt.nodes.new("ShaderNodeTexCoord").outputs["Object"]


def _crevice(nt, distance=0.12):
    """0 in tight corners, 1 in the open: where dirt and tarnish gather."""
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.inputs["Distance"].default_value = distance
    ao.samples = 8
    return ao.outputs["AO"]


def metal(name: str, hex_: str = "#f2c35a", rough: float = 0.24) -> bpy.types.Material:
    """Worn, hand-beaten metal: uneven polish, tarnish in the corners."""
    m, nt, bsdf = _mat(name)
    co = _coord(nt)
    base = lin(hex_)
    dark = tuple(c * 0.22 for c in base)
    open_ = _range(nt, _crevice(nt), 0.55, 0.95, 0.0, 1.0)
    nt.links.new(_mix(nt, open_, dark, base), bsdf.inputs["Base Color"])
    _set(bsdf, Metallic=1.0)
    nt.links.new(_range(nt, _noise(nt, 6.0, 4.0, coord=co), 0.3, 0.7, rough * 0.85, rough * 1.3), bsdf.inputs["Roughness"])
    _bump(nt, bsdf, _noise(nt, 22.0, 2.0, coord=co), 0.12, 0.01)
    return m


def wood(name: str = "wood", planks: float = 4.5, grain_scale=(0.6, 6.0, 9.0)) -> bpy.types.Material:
    """Dark oiled planks, grain along x, a groove between planks (stacked in
    z; planks 0: none). `grain_scale` stretches the grain: small along it."""
    m, nt, bsdf = _mat(name)
    co = _coord(nt)
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = grain_scale
    nt.links.new(co, mp.inputs["Vector"])
    grain = _noise(nt, 5.0, 6.0, 0.65, coord=mp.outputs["Vector"])
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(co, sep.inputs[0])
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    mul.inputs[1].default_value = planks
    nt.links.new(sep.outputs["Z"], mul.inputs[0])
    fr = nt.nodes.new("ShaderNodeMath")
    fr.operation = "FRACT"
    nt.links.new(mul.outputs[0], fr.inputs[0])
    groove = _range(nt, fr.outputs[0], 0.0, 0.07, 0.0 if planks else 1.0, 1.0)      # 0 in the groove
    # each plank its own shade
    fl = nt.nodes.new("ShaderNodeMath")
    fl.operation = "FLOOR"
    nt.links.new(mul.outputs[0], fl.inputs[0])
    wn = nt.nodes.new("ShaderNodeTexWhiteNoise")
    wn.noise_dimensions = "1D"
    nt.links.new(fl.outputs[0], wn.inputs["W"])
    shade = _range(nt, wn.outputs["Value"], 0, 1, 0.75, 1.15)
    col = _mix(nt, _range(nt, grain, 0.3, 0.7, 0, 1), lin("#3a1c0b"), lin("#8a4f26"))
    v = nt.nodes.new("ShaderNodeVectorMath")
    v.operation = "SCALE"
    nt.links.new(col, v.inputs[0])
    nt.links.new(shade, v.inputs["Scale"])
    col = _mix(nt, _range(nt, _crevice(nt, 0.1), 0.5, 0.95, 0, 1), lin("#160903"), v.outputs["Vector"])
    nt.links.new(_mix(nt, groove, lin("#0d0502"), col), bsdf.inputs["Base Color"])
    nt.links.new(_range(nt, grain, 0.2, 0.8, 0.38, 0.62), bsdf.inputs["Roughness"])
    add = nt.nodes.new("ShaderNodeMath")
    add.operation = "MULTIPLY"
    nt.links.new(_range(nt, grain, 0, 1, 0.75, 1.0), add.inputs[0])
    nt.links.new(groove, add.inputs[1])
    _bump(nt, bsdf, add.outputs[0], 0.6, 0.03)
    return m


def parchment(name: str = "parchment", hex_: str = "#ecd9a8", half=None) -> bpy.types.Material:
    """Aged paper: stained, fibrous, a fine tooth; darker toward the borders
    of a sheet whose half size (x, z) is `half`."""
    m, nt, bsdf = _mat(name)
    co = _coord(nt)
    base = lin(hex_)
    blot = _range(nt, _noise(nt, 2.2, 6.0, 0.65, coord=co), 0.38, 0.68, 0.0, 1.0)
    col = _mix(nt, blot, tuple(c * 0.5 for c in base), base)
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (3.0, 3.0, 60.0)
    nt.links.new(co, mp.inputs["Vector"])
    fibre = _range(nt, _noise(nt, 6.0, 4.0, 0.7, coord=mp.outputs["Vector"]), 0.4, 0.75, 0.0, 0.3)
    col = _mix(nt, fibre, col, lin("#7a5a2a"))
    if half is not None:
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(co, sep.inputs[0])
        edge = None
        for axis, h in (("X", half[0]), ("Z", half[1])):
            ab = nt.nodes.new("ShaderNodeMath")
            ab.operation = "ABSOLUTE"
            nt.links.new(sep.outputs[axis], ab.inputs[0])
            ragged = nt.nodes.new("ShaderNodeMath")
            ragged.operation = "ADD"
            nt.links.new(ab.outputs[0], ragged.inputs[0])
            nt.links.new(_range(nt, _noise(nt, 7.0, 3.0, coord=co), 0, 1, -0.05, 0.05), ragged.inputs[1])
            e = _range(nt, ragged.outputs[0], h - 0.16, h, 0.0, 1.0)
            if edge is None:
                edge = e
            else:
                mx = nt.nodes.new("ShaderNodeMath")
                mx.operation = "MAXIMUM"
                nt.links.new(edge, mx.inputs[0])
                nt.links.new(e, mx.inputs[1])
                edge = mx.outputs[0]
        col = _mix(nt, _range(nt, edge, 0, 1, 0, 0.7), col, lin("#6b4718"))
    col = _mix(nt, _range(nt, _crevice(nt, 0.2), 0.45, 0.95, 0, 1), lin("#4a2e10"), col)
    nt.links.new(col, bsdf.inputs["Base Color"])
    _set(bsdf, Roughness=0.82)
    h = nt.nodes.new("ShaderNodeMath")
    h.operation = "ADD"
    nt.links.new(_noise(nt, 70.0, 3.0, coord=co), h.inputs[0])
    nt.links.new(_range(nt, _noise(nt, 4.0, 4.0, coord=co), 0, 1, 0, 3.0), h.inputs[1])
    _bump(nt, bsdf, h.outputs[0], 0.35, 0.006)
    return m


def wax(name: str, hex_: str) -> bpy.types.Material:
    """Sealing wax: glossy, pigment swirled through it, dark where the die pressed deep."""
    m, nt, bsdf = _mat(name)
    co = _coord(nt)
    base = lin(hex_)
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1.0, 1.0, 0.2)
    nt.links.new(co, mp.inputs["Vector"])
    n = nt.nodes.new("ShaderNodeTexNoise")
    for k, val in (("Scale", 5.0), ("Detail", 5.0), ("Distortion", 2.5)):
        n.inputs[k].default_value = val
    nt.links.new(mp.outputs["Vector"], n.inputs["Vector"])
    col = _mix(nt, _range(nt, n.outputs["Fac"], 0.35, 0.7, 0, 1), tuple(c * 0.6 for c in base), tuple(min(1.0, c * 1.15 + 0.02) for c in base))
    col = _mix(nt, _range(nt, _crevice(nt, 0.035), 0.45, 0.9, 0, 1), tuple(c * 0.18 for c in base), col)
    col = _mix(nt, _range(nt, _crevice(nt, 0.15), 0.5, 0.95, 0, 1), tuple(c * 0.45 for c in base), col)
    nt.links.new(col, bsdf.inputs["Base Color"])
    _set(bsdf, Roughness=0.22, Subsurface_Weight=0.15, Subsurface_Scale=0.03, Coat_Weight=0.8, Coat_Roughness=0.1)
    _bump(nt, bsdf, _noise(nt, 30.0, 4.0, coord=co), 0.12, 0.004)
    return m


def enamel(name: str, hex_: str, rough: float = 0.14) -> bpy.types.Material:
    """Fired enamel or glazed inlay: deep colour under a clear coat."""
    m, nt, bsdf = _mat(name)
    base = lin(hex_)
    shade = _range(nt, _noise(nt, 3.0, 3.0, coord=_coord(nt)), 0.3, 0.7, 0.7, 1.1)
    v = nt.nodes.new("ShaderNodeVectorMath")
    v.operation = "SCALE"
    v.inputs[0].default_value = base
    nt.links.new(shade, v.inputs["Scale"])
    nt.links.new(v.outputs["Vector"], bsdf.inputs["Base Color"])
    _set(bsdf, Roughness=rough, Coat_Weight=1.0, Coat_Roughness=0.05)
    return m


def plain(name: str, hex_: str, rough: float = 0.5, metallic: float = 0.0) -> bpy.types.Material:
    m, nt, bsdf = _mat(name)
    _set(bsdf, Base_Color=lin(hex_) + (1.0,), Roughness=rough, Metallic=metallic)
    return m


def glow(name: str, hex_: str, strength: float) -> bpy.types.Material:
    m, nt, bsdf = _mat(name)
    _set(bsdf, Base_Color=(0, 0, 0, 1), Emission_Color=lin(hex_) + (1.0,), Emission_Strength=strength)
    return m


def starlight(name: str = "starlight") -> bpy.types.Material:
    """The Starlight foil: a mirror that turns cyan, white, pink, violet with the angle."""
    m, nt, bsdf = _mat(name)
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.55
    swirl = nt.nodes.new("ShaderNodeMath")
    swirl.operation = "ADD"
    nt.links.new(lw.outputs["Facing"], swirl.inputs[0])
    nt.links.new(_range(nt, _noise(nt, 2.2, 2.0, coord=_coord(nt)), 0, 1, -0.35, 0.35), swirl.inputs[1])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.0, lin("#ffffff") + (1,)
    els[1].position, els[1].color = 1.0, lin("#7a5cff") + (1,)
    for pos, hex_ in ((0.25, "#aef6ff"), (0.5, "#fff3d6"), (0.72, "#ffb3ea")):
        e = els.new(pos)
        e.color = lin(hex_) + (1,)
    nt.links.new(swirl.outputs[0], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Emission Color"])
    _set(bsdf, Metallic=1.0, Roughness=0.22, Emission_Strength=0.12)
    return m


def night(name: str = "night") -> bpy.types.Material:
    """Deep blue enamel with pin-point stars in it."""
    m, nt, bsdf = _mat(name)
    co = _coord(nt)
    v = nt.nodes.new("ShaderNodeTexVoronoi")
    v.inputs["Scale"].default_value = 16.0
    nt.links.new(co, v.inputs["Vector"])
    stars = _range(nt, v.outputs["Distance"], 0.0, 0.09, 1.0, 0.0)
    cloud = _range(nt, _noise(nt, 2.0, 4.0, coord=co), 0.35, 0.75, 0.0, 1.0)
    nt.links.new(_mix(nt, cloud, lin("#070618"), lin("#2a1f6e")), bsdf.inputs["Base Color"])
    nt.links.new(stars, bsdf.inputs["Emission Strength"])
    _set(bsdf, Emission_Color=lin("#dff3ff") + (1,), Roughness=0.1, Coat_Weight=1.0, Coat_Roughness=0.04)
    return m


def sandstone(name: str = "sandstone", painted: bool = False) -> bpy.types.Material:
    """Carved sandstone: layered colour, pits and chips. `painted` adds the
    upright stripes Egyptian cornices were painted with, mostly worn away."""
    m, nt, bsdf = _mat(name)
    co = _coord(nt)
    big = _noise(nt, 1.6, 5.0, 0.6, coord=co)
    fine = _noise(nt, 40.0, 4.0, 0.6, coord=co)
    col = _mix(nt, _range(nt, big, 0.3, 0.7, 0, 1), lin("#7a5a34"), lin("#c79f66"))
    col = _mix(nt, _range(nt, fine, 0.35, 0.7, 0, 0.35), col, lin("#4a3520"))
    if painted:
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(co, sep.inputs[0])
        w = nt.nodes.new("ShaderNodeMath")
        w.operation = "MULTIPLY"
        w.inputs[1].default_value = 7.0
        nt.links.new(sep.outputs["X"], w.inputs[0])
        fr = nt.nodes.new("ShaderNodeMath")
        fr.operation = "FRACT"
        nt.links.new(w.outputs[0], fr.inputs[0])
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.interpolation = "CONSTANT"
        els = ramp.color_ramp.elements
        els[0].position, els[0].color = 0.0, lin("#1f3f86") + (1,)
        els[1].position, els[1].color = 0.25, lin("#d8a93c") + (1,)
        for pos, hex_ in ((0.5, "#8a2416"), (0.75, "#d8a93c")):
            e = els.new(pos)
            e.color = lin(hex_) + (1,)
        nt.links.new(fr.outputs[0], ramp.inputs["Fac"])
        worn = _range(nt, _noise(nt, 5.0, 5.0, 0.7, coord=co), 0.38, 0.6, 0.0, 0.85)
        col = _mix(nt, worn, col, ramp.outputs["Color"])
    col = _mix(nt, _range(nt, _crevice(nt, 0.25), 0.45, 0.95, 0, 1), lin("#24170a"), col)
    nt.links.new(col, bsdf.inputs["Base Color"])
    _set(bsdf, Roughness=0.86)
    v = nt.nodes.new("ShaderNodeTexVoronoi")
    v.inputs["Scale"].default_value = 9.0
    nt.links.new(co, v.inputs["Vector"])
    pits = _range(nt, v.outputs["Distance"], 0.0, 0.25, 0.0, 1.0)
    h = nt.nodes.new("ShaderNodeMath")
    h.operation = "ADD"
    nt.links.new(_range(nt, fine, 0, 1, 0, 0.5), h.inputs[0])
    nt.links.new(pits, h.inputs[1])
    h2 = nt.nodes.new("ShaderNodeMath")
    h2.operation = "ADD"
    nt.links.new(h.outputs[0], h2.inputs[0])
    nt.links.new(_range(nt, big, 0, 1, 0, 2.0), h2.inputs[1])
    _bump(nt, bsdf, h2.outputs[0], 0.5, 0.03)
    return m


# ---------------------------------------------------------------- shapes

def empty(name: str, loc=(0, 0, 0), rot=(0, 0, 0), parent=None) -> bpy.types.Object:
    ob = bpy.data.objects.new(name, None)
    ob.location, ob.rotation_euler = loc, rot
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = parent
    return ob


def _finish(bm, name, mat, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, sharp=32.0) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    me.set_sharp_from_angle(angle=rad(sharp))
    ob = bpy.data.objects.new(name, me)
    ob.location, ob.rotation_euler = loc, rot
    bpy.context.scene.collection.objects.link(ob)
    if mat is not None:
        me.materials.append(mat)
    ob.parent = parent
    wn = ob.modifiers.new("wn", "WEIGHTED_NORMAL")  # flat faces stay flat next to a bevel
    wn.keep_sharp = True
    return ob


def _bevel(bm, offset, seg=3):
    if offset > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=offset, segments=seg, profile=0.5, affect="EDGES",
                        clamp_overlap=True)


def box(name, size, mat, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.02, parent=None) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts[:])
    _bevel(bm, bevel)
    return _finish(bm, name, mat, loc, rot, parent)


def prism(name, pts, depth, mat, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.012, parent=None, sharp=32.0) -> bpy.types.Object:
    """The outline `pts` (x, z) given thickness `depth` along y, centred on y = 0."""
    bm = bmesh.new()
    f = bm.faces.new([bm.verts.new((x, -depth / 2, z)) for x, z in pts])
    r = bmesh.ops.extrude_face_region(bm, geom=[f])
    bmesh.ops.translate(bm, vec=(0, depth, 0), verts=[v for v in r["geom"] if isinstance(v, bmesh.types.BMVert)])
    _bevel(bm, bevel, 2)
    return _finish(bm, name, mat, loc, rot, parent, sharp)


def lathe(name, profile, mat, loc=(0, 0, 0), rot=(0, 0, 0), seg=72, parent=None, sharp=32.0) -> bpy.types.Object:
    """The profile [(radius, z)] turned round the z axis. Start and end on the
    axis (radius 0) for a closed solid."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        rings.append([bm.verts.new((r * math.cos(2 * math.pi * j / seg), r * math.sin(2 * math.pi * j / seg), z))
                      for j in range(seg)])
    for a, b in zip(rings, rings[1:]):
        for j in range(seg):
            bm.faces.new((a[j], a[(j + 1) % seg], b[(j + 1) % seg], b[j]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
    return _finish(bm, name, mat, loc, rot, parent, sharp)


def disc(name, r, depth, mat, bevel=0.02, **kw) -> bpy.types.Object:
    """A coin: radius r, thickness `depth` along z."""
    h, b = depth / 2, min(bevel, depth / 2.2)
    prof = [(0, -h), (r - b, -h), (r - b * 0.3, -h + b * 0.3), (r, -h + b), (r, h - b), (r - b * 0.3, h - b * 0.3), (r - b, h), (0, h)]
    return lathe(name, prof, mat, **kw)


def ring(name, r, tube, mat, squash=1.0, **kw) -> bpy.types.Object:
    """A torus round z: ring radius r, tube radius `tube` (flattened in z by `squash`)."""
    n = 16
    prof = [(r + tube * math.cos(2 * math.pi * k / n), tube * squash * math.sin(2 * math.pi * k / n)) for k in range(n + 1)]
    return lathe(name, prof, mat, **kw)


def ball(name, r, mat, loc=(0, 0, 0), scale=(1, 1, 1), parent=None) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=r)
    ob = _finish(bm, name, mat, loc, (0, 0, 0), parent, 180.0)
    ob.scale = scale
    return ob


def gem(name, pts, height, mat, loc=(0, 0, 0), rot=(0, 0, 0), parent=None) -> bpy.types.Object:
    """A cut stone: the outline `pts` (x, z) rising to a ridge point `height`
    toward the camera, every facet flat."""
    bm = bmesh.new()
    base = [bm.verts.new((x, 0, z)) for x, z in pts]
    top = bm.verts.new((0, -height, 0))
    for a, b in zip(base, base[1:] + base[:1]):
        bm.faces.new((a, b, top))
    bm.faces.new(base)
    return _finish(bm, name, mat, loc, rot, parent, sharp=1.0)


FACE = (rad(90), 0, 0)   # turns a lathed shape's axis from z to y: a disc facing the camera


def key(ob, frame: int, **kw) -> None:
    """Keys loc / rot / scale (and `energy` on a light) at a frame."""
    for k, path in (("loc", "location"), ("rot", "rotation_euler"), ("scale", "scale")):
        if k in kw:
            setattr(ob, path, kw[k])
            ob.keyframe_insert(path, frame=frame)
    if "energy" in kw:
        ob.data.energy = kw["energy"]
        ob.data.keyframe_insert("energy", frame=frame)


# ---------------------------------------------------------------- relics

def chest(sc, band_hex: str) -> bool:
    """A banded chest; the lid swings up and light spills out."""
    W, D, H = 1.7, 1.1, 0.8
    T = 0.07
    root = empty("root", rot=(0, 0, rad(-22)))
    wd, mt = wood(), metal("bands", band_hex)
    dark = plain("dark", "#0b0502", 0.9)
    for name, size, loc in (("front", (W, T, H), (0, -D / 2 + T / 2, H / 2)), ("back", (W, T, H), (0, D / 2 - T / 2, H / 2)),
                            ("left", (T, D, H), (-W / 2 + T / 2, 0, H / 2)), ("right", (T, D, H), (W / 2 - T / 2, 0, H / 2))):
        box(name, size, wd, loc, bevel=0.02, parent=root)
    box("floor", (W - 0.02, D - 0.02, T), dark, (0, 0, T / 2), bevel=0.0, parent=root)
    # what is inside: a glow, a little below the rim
    box("hoard", (W - 2 * T, D - 2 * T, 0.02), glow("hoard", "#ffd27a", 9.0), (0, 0, H * 0.62), bevel=0.0, parent=root)
    lamp = bpy.data.objects.new("lamp", bpy.data.lights.new("lamp", "POINT"))
    lamp.data.color, lamp.data.shadow_soft_size = (1.0, 0.78, 0.4), 0.3
    lamp.location, lamp.parent = (0, 0, H * 0.8), root
    sc.collection.objects.link(lamp)

    def rivets(xs, y, zs, parent):
        for x in xs:
            for z in zs:
                ball("rivet", 0.028, mt, (x, y, z), (1, 0.6, 1), parent)

    # straps and rims on the body
    for x in (-0.5, 0.5):
        box("strap", (0.15, 0.03, H - 0.02), mt, (x, -D / 2 - 0.012, H / 2), bevel=0.012, parent=root)
        box("strap", (0.15, 0.03, H - 0.02), mt, (x, D / 2 + 0.012, H / 2), bevel=0.012, parent=root)
        rivets((x,), -D / 2 - 0.03, (0.2, 0.4, 0.6), root)
    for z, h in ((H - 0.05, 0.1), (0.045, 0.09)):
        box("rim", (W + 0.05, 0.035, h), mt, (0, -D / 2 - 0.015, z), bevel=0.012, parent=root)
        box("rim", (W + 0.05, 0.035, h), mt, (0, D / 2 + 0.015, z), bevel=0.012, parent=root)
        for x in (-W / 2 - 0.015, W / 2 + 0.015):
            box("rim", (0.035, D + 0.05, h), mt, (x, 0, z), bevel=0.012, parent=root)
        rivets([-0.74, -0.25, 0.25, 0.74], -D / 2 - 0.035, (z,), root)
        for y in (-0.36, 0.0, 0.36):
            ball("rivet", 0.028, mt, (W / 2 + 0.035, y, z), (0.6, 1, 1), root)
    # the lock
    box("plate", (0.3, 0.04, 0.3), mt, (0, -D / 2 - 0.035, H - 0.2), bevel=0.015, parent=root)
    disc("keyhole", 0.042, 0.02, dark, 0.004, loc=(0, -D / 2 - 0.056, H - 0.2), rot=FACE, parent=root, seg=24)
    box("keyslot", (0.03, 0.02, 0.09), dark, (0, -D / 2 - 0.056, H - 0.26), bevel=0.004, parent=root)

    # the lid, hinged along the back's top edge
    hinge = empty("hinge", (0, D / 2, H), parent=root)
    LH = 0.44

    def arc(ry, rz, n=28):
        return [(-ry * math.cos(math.pi * k / n), rz * math.sin(math.pi * k / n)) for k in range(n + 1)]

    turn = (0, 0, rad(90))  # a prism's x runs along y here, its thickness along x
    prism("lid", arc(D / 2, LH), W, wood("lidwood", 0.0, (9.0, 0.6, 9.0)), (0, -D / 2, 0.0), turn, bevel=0.015, parent=hinge)
    for x in (-0.5, 0.5):
        prism("lidstrap", arc(D / 2 + 0.028, LH + 0.028), 0.15, mt, (x, -D / 2, 0.0), turn, bevel=0.01, parent=hinge)
        for k in (0.2, 0.38, 0.62):
            a = math.pi * k
            ball("rivet", 0.028, mt, (x, -D / 2 - (D / 2 + 0.04) * math.cos(a), (LH + 0.04) * math.sin(a)), parent=hinge)
    for x in (-W / 2 - 0.012, W / 2 + 0.012):
        prism("lidend", arc(D / 2 + 0.028, LH + 0.028), 0.03, mt, (x, -D / 2, 0.0), turn, bevel=0.008, parent=hinge)
    box("lidrim", (W + 0.05, 0.035, 0.09), mt, (0, -D - 0.015, 0.05), bevel=0.012, parent=hinge)
    box("lidrim", (W + 0.05, 0.035, 0.09), mt, (0, 0.015, 0.05), bevel=0.012, parent=hinge)
    rivets([-0.74, -0.25, 0.25, 0.74], -D - 0.035, (0.05,), hinge)
    box("hasp", (0.13, 0.035, 0.24), mt, (0, -D - 0.045, -0.02), bevel=0.012, parent=hinge)

    for f, a, e in ((1, 0, 0), (3, -8, 40), (8, -80, 700), (FRAMES, -74, 600)):
        key(hinge, f, rot=(rad(a), 0, 0))
        key(lamp, f, energy=e)
    camera(sc, 2.3, (0.05, 0, 0.6))
    return True


def card_back(parent, loc=(0, 0, 0), rot=(0, 0, 0)) -> bpy.types.Object:
    """A face-down card: dark, with a gold frame and a gold oval."""
    m, nt, bsdf = _mat("cardback")
    co = _coord(nt)
    wv = nt.nodes.new("ShaderNodeTexWave")
    wv.wave_type, wv.rings_direction = "RINGS", "Y"
    for k, val in (("Scale", 3.2), ("Distortion", 5.0), ("Detail", 3.0), ("Detail Scale", 1.4)):
        wv.inputs[k].default_value = val
    nt.links.new(co, wv.inputs["Vector"])
    nt.links.new(_mix(nt, wv.outputs["Fac"], lin("#30160a"), lin("#4d260f")), bsdf.inputs["Base Color"])
    _set(bsdf, Roughness=0.3, Coat_Weight=1.0, Coat_Roughness=0.08)
    c = box("card", (1.0, 0.03, 1.46), m, loc, rot, bevel=0.012, parent=parent)
    g = metal("cardgold", "#e9bd55", 0.3)
    for size, at in (((0.86, 0.012, 0.035), (0, 0, 0.64)), ((0.86, 0.012, 0.035), (0, 0, -0.64)),
                     ((0.035, 0.012, 1.31), (-0.41, 0, 0)), ((0.035, 0.012, 1.31), (0.41, 0, 0))):
        box("frame", size, g, (at[0], -0.018, at[2]), bevel=0.004, parent=c)
    o = ring("oval", 0.2, 0.022, g, loc=(0, -0.018, 0), rot=FACE, parent=c, seg=48)
    o.scale = (1.0, 1.0, 1.0)
    disc("eye", 0.07, 0.02, g, 0.006, loc=(0, -0.02, 0), rot=FACE, parent=c, seg=32)
    return c


def _step(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def _poly_sdf(px: float, py: float, pts: list) -> float:
    """The distance from a point to an outline, negative inside it."""
    d, inside, n = 1e9, False, len(pts)
    for i in range(n):
        ax, ay = pts[i]
        bx, by = pts[(i + 1) % n]
        ex, ey, wx, wy = bx - ax, by - ay, px - ax, py - ay
        t = max(0.0, min(1.0, (wx * ex + wy * ey) / (ex * ex + ey * ey)))
        d = min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2)
        if (ay > py) != (by > py) and px < (bx - ax) * (py - ay) / (by - ay) + ax:
            inside = not inside
    return -math.sqrt(d) if inside else math.sqrt(d)


def seal(name, mat, r=0.26, emboss="star", parent=None, loc=(0, 0, 0)) -> bpy.types.Object:
    """A pressed wax seal facing the camera, sculpted point by point: the wax
    squeezed out into a thick uneven lip with a run in it, and the die's
    print inside (a grooved border, a ring of beads, the mark standing up
    with cut faces: a four-point star, or a cross for a ban)."""
    rnd = random.Random(7)
    lobes = [(rnd.uniform(0, 6.28), rnd.uniform(0.015, 0.045), k) for k in (2, 3, 5, 7)]
    run = rnd.uniform(3.6, 5.4)   # where one fat run of wax leaves the seal (downward)
    star = [((0.4 if k % 2 == 0 else 0.11) * math.sin(math.pi * k / 4), (0.4 if k % 2 == 0 else 0.11) * math.cos(math.pi * k / 4))
            for k in range(8)]
    bar = [(-0.36, -0.075), (0.36, -0.075), (0.36, 0.075), (-0.36, 0.075)]
    F, L = 0.17, 0.38   # the field's and the lip's height, in radii
    BEADS = 26

    def edge(a):
        da = (a - run + math.pi) % (2 * math.pi) - math.pi
        return 1 + sum(amp * math.sin(k * a + ph) for ph, amp, k in lobes) + 0.17 * math.exp(-(da / 0.33) ** 2)

    def height(rho, a, x, y):
        if rho >= 0.72:
            t = (rho - 0.72) / 0.28
            lip = 1 + 0.14 * math.sin(5 * a + 1.0) + 0.1 * math.sin(9 * a + 4.0)
            return (F + (L * lip - F) * math.sin(math.pi * min(t * 1.2, 1.0)) ** 0.8) * math.sqrt(max(0.0, 1 - t ** 4))
        h = F - 0.035 * math.exp(-((rho - 0.665) / 0.018) ** 2)
        # the ring of beads
        ba = (a / (2 * math.pi) * BEADS) % 1.0 - 0.5
        d = math.hypot(rho - 0.575, ba * 2 * math.pi / BEADS * rho)
        h += 0.06 * math.sqrt(max(0.0, 1 - (d / 0.04) ** 2))
        h += 0.02 * math.exp(-((rho - 0.49) / 0.012) ** 2)
        if emboss == "star":
            sd = _poly_sdf(x, y, star)
            sd2 = math.hypot(abs(x) - 0.27, abs(y) - 0.27) - 0.035   # a dot between the points
            h += 0.045 * _step(0.012, -0.012, sd) + 0.075 * min(1.0, max(0.0, -sd) / 0.09)
            h += 0.045 * _step(0.012, -0.012, sd2)
        elif emboss == "cross":
            c, s_ = math.cos(math.pi / 4), math.sin(math.pi / 4)
            sd = min(_poly_sdf(x * c + y * s_, -x * s_ + y * c, bar), _poly_sdf(x * c - y * s_, x * s_ + y * c, bar))
            h += 0.05 * _step(0.012, -0.012, sd) + 0.05 * min(1.0, max(0.0, -sd) / 0.06)
        return h

    RINGS, SEG = 120, 240
    verts, faces = [(0.0, 0.0, r * height(0.0, 0.0, 0.0, 0.0))], []
    for i in range(1, RINGS + 1):
        rho = i / RINGS
        for j in range(SEG):
            a = 2 * math.pi * j / SEG
            k = 1 + (edge(a) - 1) * _step(0.6, 1.0, rho)
            x, y = rho * k * math.cos(a), rho * k * math.sin(a)
            verts.append((x * r, y * r, r * height(rho, a, x, y)))
    for j in range(SEG):
        faces.append((0, 1 + j, 1 + (j + 1) % SEG))
    for i in range(RINGS - 1):
        a0, b0 = 1 + i * SEG, 1 + (i + 1) * SEG
        for j in range(SEG):
            faces.append((a0 + j, b0 + j, b0 + (j + 1) % SEG, a0 + (j + 1) % SEG))
    last = 1 + (RINGS - 1) * SEG
    faces.append(tuple(last + j for j in range(SEG))[::-1])
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    for p in me.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    ob.location, ob.rotation_euler, ob.parent = loc, FACE, parent
    bpy.context.scene.collection.objects.link(ob)
    me.materials.append(mat)
    return ob


def wildcard(sc, seal_hex: str) -> bool:
    """A face-down card in an envelope sealed with wax in the rarity's colour.
    The seal comes away, the flap lifts, the card slides up."""
    root = empty("root", rot=(rad(-6), 0, rad(-14)))
    EW, EH = 1.56, 1.04
    pap, pap2 = parchment("env", "#ecd9a8", (EW / 2, EH / 2)), parchment("flap", "#dcc189")
    card = card_back(root, (0, 0.05, 0.3))
    box("back", (EW, 0.03, EH), pap, (0, 0.085, -0.25), bevel=0.01, parent=root)
    box("pocket", (EW, 0.03, EH), pap, (0, 0.0, -0.25), bevel=0.01, parent=root)
    # the folds: side flaps and the bottom flap, under the top one
    top, bot = EH / 2 - 0.25, -EH / 2 - 0.25
    prism("fold", [(-EW / 2, top), (-0.06, -0.28), (-EW / 2, bot)], 0.012, pap2, (0, -0.02, 0), bevel=0.003, parent=root)
    prism("fold", [(EW / 2, top), (EW / 2, bot), (0.06, -0.28)], 0.012, pap2, (0, -0.02, 0), bevel=0.003, parent=root)
    prism("fold", [(-EW / 2, bot), (EW / 2, bot), (0, -0.2)], 0.012, pap, (0, -0.03, 0), bevel=0.003, parent=root)
    hinge = empty("flaphinge", (0, -0.04, top), parent=root)
    prism("flap", [(-EW / 2, 0), (EW / 2, 0), (0.07, -0.6), (-0.07, -0.6)], 0.014, pap2, bevel=0.004, parent=hinge)
    s = seal("seal", wax("wax", seal_hex), 0.31, "star", root, (0, -0.05, top - 0.56))

    key(s, 1, loc=s.location.copy(), scale=(1, 1, 1), rot=FACE)
    key(s, 2, loc=(0.0, -0.12, top - 0.56), scale=(1.08, 1.08, 1.08))
    key(s, 5, loc=(0.25, -0.7, top - 1.0), scale=(0.6, 0.6, 0.6), rot=(rad(160), rad(30), rad(40)))
    key(s, 7, loc=(0.4, -0.9, top - 1.9), scale=(0.0, 0.0, 0.0), rot=(rad(240), rad(60), rad(80)))
    for f, a in ((1, 0), (2, 0), (7, 168), (FRAMES, 160)):
        key(hinge, f, rot=(rad(a), 0, 0))
    for f, z in ((1, 0.3), (4, 0.3), (FRAMES, 0.74)):
        key(card, f, loc=(0, 0.05, z))
    camera(sc, 2.05, (0, 0, 0.07))
    return True


def starlight_medal(sc) -> bool:
    """A night-sky medallion with a four-point star in Starlight foil; it turns like a coin."""
    tilt = empty("tilt", rot=(rad(-7), 0, 0))
    root = empty("root", parent=tilt)
    g = metal("platinum", "#e4e7ee", 0.2)
    disc("body", 0.93, 0.12, g, 0.02, rot=FACE, parent=root)
    foil = starlight()
    for side in (-1, 1):
        y = side * 0.062
        flip = (rad(90), 0, 0) if side < 0 else (rad(-90), 0, 0)
        disc("sky", 0.78, 0.02, night(), 0.004, loc=(0, y, 0), rot=flip, parent=root)
        ring("rim", 0.86, 0.075, g, 0.8, loc=(0, y, 0), rot=flip, parent=root)
        ring("inner", 0.76, 0.022, g, loc=(0, y * 1.25, 0), rot=flip, parent=root)
        for k in range(28):
            a = 2 * math.pi * k / 28
            ball("bead", 0.03, g, (0.86 * math.cos(a), y * 2.1, 0.86 * math.sin(a)), parent=root)
        turn = (0, 0, 0) if side < 0 else (0, 0, rad(180))
        big = [((0.72 if k % 2 == 0 else 0.16) * math.sin(math.pi * k / 4), (0.72 if k % 2 == 0 else 0.16) * math.cos(math.pi * k / 4))
               for k in range(8)]
        small = [((0.34 if k % 2 == 0 else 0.09) * math.sin(math.pi * (k + 1) / 4), (0.34 if k % 2 == 0 else 0.09) * math.cos(math.pi * (k + 1) / 4))
                 for k in range(8)]
        gem("star2", small, 0.05, foil, (0, y * 1.1, 0), turn, root)
        gem("star", big, 0.13, foil, (0, y * 1.1, 0), turn, root)
    for f, a in ((1, 0), (FRAMES - 1, 352), (FRAMES, 360)):
        key(root, f, rot=(0, 0, rad(a)))
    camera(sc, 2.1, (0, 0, 0))
    return True


def decree(sc, broken: bool) -> bool:
    """A decree on a scroll with gilded rods: sealed in red wax (a ban), or
    with the seal broken (a ban lifted)."""
    root = empty("root", rot=(rad(-6), 0, rad(-13)))
    SW, SH = 1.12, 1.5
    pap, g = parchment("roll", "#e2cb96"), metal("gold", "#e9bd55")
    ink = plain("ink", "#2a1606", 0.7)
    box("sheet", (SW, 0.02, SH), parchment("sheet", "#ecd9a8", (SW / 2, SH / 2 + 0.2)), (0, 0, 0), bevel=0.006, parent=root)
    for z in (SH / 2, -SH / 2):
        disc("roll", 0.105, SW + 0.02, pap, 0.01, loc=(0, 0, z), rot=(0, rad(90), 0), parent=root, seg=32)
        disc("rod", 0.06, SW + 0.36, g, 0.01, loc=(0, 0, z), rot=(0, rad(90), 0), parent=root, seg=32)
        for side in (-1, 1):
            knob = [(0, 0), (0.07, 0), (0.085, 0.02), (0.06, 0.05), (0.1, 0.1), (0.11, 0.15), (0.08, 0.2), (0.035, 0.23), (0, 0.235)]
            lathe("knob", knob, g, loc=(side * (SW / 2 + 0.16), 0, z), rot=(0, rad(90 * side), 0), parent=root, seg=32)
    # the writing: broken strokes, a heading, a ruled border
    rnd = random.Random(11)
    box("heading", (0.5, 0.006, 0.05), ink, (0, -0.012, 0.5), bevel=0.0, parent=root)
    for i in range(6):
        z = 0.36 - i * 0.105
        x = -0.4
        while x < 0.4:
            w = rnd.uniform(0.05, 0.17)
            if x + w > 0.42:
                break
            box("stroke", (w, 0.006, 0.028), ink, (x + w / 2, -0.012, z + rnd.uniform(-0.004, 0.004)), bevel=0.0, parent=root)
            x += w + rnd.uniform(0.025, 0.05)
    red = wax("wax", "#a81c12")
    z0 = -0.42
    if not broken:
        # the ribbon under the seal
        rib = enamel("ribbon", "#7d1410", 0.45)
        prism("ribbon", [(-0.09, 0), (0.03, 0), (0.0, -0.36), (-0.07, -0.3), (-0.15, -0.38)], 0.012, rib, (-0.04, -0.016, z0), bevel=0.003, parent=root)
        prism("ribbon", [(-0.03, 0), (0.09, 0), (0.17, -0.34), (0.1, -0.28), (0.03, -0.37)], 0.012, rib, (0.05, -0.02, z0), bevel=0.003, parent=root)
        s = seal("seal", red, 0.27, "cross", root, (0, -0.02, z0))
        key(s, 1, loc=s.location.copy(), scale=(1, 1, 1), rot=FACE)
        key(s, 3, loc=(0, -0.3, z0 + 0.05), scale=(1.25, 1.25, 1.25), rot=(rad(100), 0, rad(20)))
        key(s, 7, loc=(0.2, -0.9, z0 - 1.0), scale=(0.0, 0.0, 0.0), rot=(rad(250), rad(40), rad(90)))
    else:
        # the seal snapped in two, the halves slipped apart; crumbs of wax
        halves = []
        for side in (-1, 1):
            s = seal("half", red, 0.27, "cross", root, (side * 0.05, -0.02, z0 + side * 0.02))
            bm = bmesh.new()
            bm.from_mesh(s.data)
            geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
            cut = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, 0), plane_no=(side, 0.35 * side, 0),
                                         clear_inner=True, clear_outer=False)
            edges = [e for e in cut["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
            bmesh.ops.edgeloop_fill(bm, edges=edges)
            bm.to_mesh(s.data)
            bm.free()
            s.rotation_euler = (rad(90), 0, rad(side * -9))
            halves.append((s, side))
        for k in range(5):
            ball("crumb", rnd.uniform(0.012, 0.03), red, (rnd.uniform(-0.2, 0.2), -0.02, z0 - 0.22 - rnd.uniform(0, 0.12)), (1, 0.6, 0.8), root)
        for s, side in halves:
            key(s, 1, loc=s.location.copy(), rot=tuple(s.rotation_euler), scale=(1, 1, 1))
            key(s, 2, loc=s.location.copy(), rot=tuple(s.rotation_euler), scale=(1, 1, 1))
            key(s, 8, loc=(side * 0.5, -0.5, z0 - 1.3), rot=(rad(90 + side * 120), rad(40), rad(side * -80)), scale=(0.2, 0.2, 0.2))
            key(s, 9, loc=(side * 0.55, -0.5, z0 - 1.6), scale=(0.0, 0.0, 0.0))
    camera(sc, 2.05, (0, 0, 0))
    return True


def wheel(sc) -> bool:
    """The Winner's Wheel as a token: enamel wedges in a gold rim, under a pointer. It spins."""
    root = empty("root", rot=(rad(-8), 0, rad(-12)))
    g = metal("gold", "#f2c35a")
    R = 0.9
    ring("rim", R, 0.085, g, 0.9, loc=(0, -0.02, 0), rot=FACE, parent=root)
    disc("backplate", R, 0.1, g, 0.02, loc=(0, 0.03, 0), rot=FACE, parent=root)
    for k in range(16):
        a = 2 * math.pi * (k + 0.5) / 16
        ball("peg", 0.036, g, (R * math.cos(a), -0.09, R * math.sin(a)), parent=root)
    spin = empty("spin", parent=root)
    cols = ["#b3261a", "#1d4f9c", "#2f8a45", "#6b2f9c"]
    mats = [enamel(f"wedge{i}", c) for i, c in enumerate(cols)]
    for i in range(8):
        a0, a1 = 2 * math.pi * i / 8 + 0.035, 2 * math.pi * (i + 1) / 8 - 0.035
        pts = [(0.13 * math.cos(a1), 0.13 * math.sin(a1)), (0.13 * math.cos(a0), 0.13 * math.sin(a0))]
        pts += [((R - 0.1) * math.cos(a0 + (a1 - a0) * t / 10), (R - 0.1) * math.sin(a0 + (a1 - a0) * t / 10)) for t in range(11)]
        prism("wedge", pts, 0.05, mats[i % 4], (0, -0.04, 0), bevel=0.012, parent=spin)
        a = 2 * math.pi * i / 8
        box("spoke", (R - 0.1, 0.05, 0.035), g, ((R - 0.1) / 2 * math.cos(a), -0.045, (R - 0.1) / 2 * math.sin(a)), (0, -a, 0), bevel=0.01, parent=spin)
        am = a + math.pi / 8
        ball("stud", 0.03, g, (0.55 * math.cos(am), -0.07, 0.55 * math.sin(am)), (1, 0.5, 1), spin)
    hub = [(0, 0), (0.17, 0), (0.18, 0.03), (0.15, 0.07), (0.1, 0.1), (0.06, 0.14), (0, 0.15)]
    lathe("hub", hub, g, loc=(0, -0.04, 0), rot=FACE, parent=spin, seg=48)
    # the pointer
    prism("pointer", [(-0.13, 0.2), (0.13, 0.2), (0.0, -0.16)], 0.07, g, (0, -0.13, R + 0.02), bevel=0.02, parent=root)
    ball("gem", 0.055, enamel("gem", "#d0281c", 0.05), (0, -0.17, R + 0.12), (1, 0.6, 1), root)
    for f, a in ((1, 0), (FRAMES - 2, 500), (FRAMES, 540)):
        key(spin, f, rot=(0, rad(a), 0))
    camera(sc, 2.25, (0, 0, 0.08))
    return True


def ticket(sc) -> bool:
    """The Redoer ticket: gold foil, a stub, REDO pressed into it."""
    root = empty("root", rot=(rad(-8), rad(9), rad(-16)))
    g = parchment("stock", "#9a1f1a")
    g2 = metal("foil", "#f0c45c", 0.3)
    W, H, N = 1.9, 0.86, 0.13
    pts = [(-W / 2, -H / 2), (W / 2, -H / 2)]
    pts += [(W / 2 - N * math.sin(math.pi * k / 12), -N * math.cos(math.pi * k / 12)) for k in range(13)]
    pts += [(W / 2, H / 2), (-W / 2, H / 2)]
    pts += [(-W / 2 + N * math.sin(math.pi * k / 12), N * math.cos(math.pi * k / 12)) for k in range(13)]
    prism("ticket", pts, 0.035, g, bevel=0.01, parent=root)
    # a raised border on each part, the tear line between them
    cut = 0.42

    def border(x0, x1):
        t, y = 0.022, -0.022
        box("b", (x1 - x0, 0.014, t), g2, ((x0 + x1) / 2, y, H / 2 - 0.09), bevel=0.004, parent=root)
        box("b", (x1 - x0, 0.014, t), g2, ((x0 + x1) / 2, y, -H / 2 + 0.09), bevel=0.004, parent=root)
        box("b", (t, 0.014, H - 0.18 + t), g2, (x0, y, 0), bevel=0.004, parent=root)
        box("b", (t, 0.014, H - 0.18 + t), g2, (x1, y, 0), bevel=0.004, parent=root)

    border(-W / 2 + 0.2, cut - 0.07)
    border(cut + 0.07, W / 2 - 0.2)
    dark = plain("slot", "#2a0806", 0.6)
    for k in range(9):
        box("perf", (0.014, 0.01, 0.045), dark, (cut, -0.019, -H / 2 + 0.07 + k * (H - 0.14) / 8), bevel=0.0, parent=root)
    cu = bpy.data.curves.new("redo", "FONT")
    cu.body, cu.align_x, cu.align_y = "REDO", "CENTER", "CENTER"
    cu.size, cu.extrude, cu.bevel_depth, cu.space_character = 0.36, 0.016, 0.004, 1.12
    txt = bpy.data.objects.new("redo", cu)
    sc.collection.objects.link(txt)
    txt.parent, txt.location, txt.rotation_euler = root, ((-W / 2 + 0.2 + cut - 0.07) / 2, -0.02, 0.0), (rad(90), 0, 0)
    cu.materials.append(g2)
    # the stub: an arrow turning back on itself
    arc = [(0.13 * math.cos(a), 0.13 * math.sin(a)) for a in [rad(60 + 28 * k) for k in range(11)]]
    outer = [(0.185 * math.cos(a), 0.185 * math.sin(a)) for a in [rad(60 + 28 * k) for k in range(11)]]
    cx = (cut + 0.07 + W / 2 - 0.2) / 2
    prism("turn", arc + outer[::-1], 0.03, g2, (cx, -0.024, 0), bevel=0.006, parent=root)
    tip = rad(60)
    c = (0.1575 * math.cos(tip), 0.1575 * math.sin(tip))
    t = (math.sin(tip), -math.cos(tip))   # the way the arrow points
    n = (math.cos(tip), math.sin(tip))
    head = [(c[0] + n[0] * 0.09, c[1] + n[1] * 0.09), (c[0] - n[0] * 0.09, c[1] - n[1] * 0.09), (c[0] + t[0] * 0.14, c[1] + t[1] * 0.14)]
    prism("head", head, 0.03, g2, (cx, -0.024, 0), bevel=0.006, parent=root)
    camera(sc, 2.1, (0, 0, 0))
    return False


def padlock(sc) -> bool:
    """The padlock over a reward that isn't claimed here."""
    root = empty("root", rot=(rad(-5), 0, rad(-14)))
    iron = metal("iron", "#8d8a86", 0.42)
    brass = metal("brass", "#d9ae4e", 0.3)
    box("body", (1.0, 0.36, 0.8), iron, (0, 0, -0.3), bevel=0.07, parent=root)
    box("band", (1.02, 0.38, 0.09), brass, (0, 0, 0.0), bevel=0.02, parent=root)
    box("band", (1.02, 0.38, 0.09), brass, (0, 0, -0.6), bevel=0.02, parent=root)
    disc("plate", 0.19, 0.04, brass, 0.012, loc=(0, -0.185, -0.3), rot=FACE, parent=root, seg=40)
    dark = plain("dark", "#0b0806", 0.8)
    disc("hole", 0.06, 0.02, dark, 0.004, loc=(0, -0.2, -0.27), rot=FACE, parent=root, seg=24)
    box("slot", (0.045, 0.02, 0.13), dark, (0, -0.2, -0.35), bevel=0.004, parent=root)
    # the shackle: two legs and a bow
    n = 24
    path = [(-0.3, 0.0)] + [(-0.3 * math.cos(math.pi * k / n), 0.42 + 0.3 * math.sin(math.pi * k / n)) for k in range(n + 1)] + [(0.3, 0.0)]
    bm = bmesh.new()
    seg, tr = 16, 0.085
    rings = []
    for i, (x, z) in enumerate(path):
        a, b = path[max(i - 1, 0)], path[min(i + 1, len(path) - 1)]
        d = Vector((b[0] - a[0], 0, b[1] - a[1])).normalized()
        side = Vector((0, 1, 0))
        up = d.cross(side)
        rings.append([bm.verts.new(Vector((x, 0, z)) + (side * math.cos(2 * math.pi * j / seg) + up * math.sin(2 * math.pi * j / seg)) * tr)
                      for j in range(seg)])
    for a, b in zip(rings, rings[1:]):
        for j in range(seg):
            bm.faces.new((a[j], a[(j + 1) % seg], b[(j + 1) % seg], b[j]))
    _finish(bm, "shackle", metal("steel", "#c9c6c0", 0.22), (0, 0, 0.05), parent=root, sharp=60)
    for x in (-0.36, 0.36):
        for z in (0.0, -0.6):
            ball("rivet", 0.03, brass, (x, -0.19, z), (1, 0.5, 1), root)
    camera(sc, 1.55, (0, 0, 0.03), aspect=1.2)
    return False


def altar(sc) -> bool:
    """The stone altar: a plinth under an Egyptian cornice (a roll moulding, a
    flared throat with worn painted stripes, a flat top), with a gold sun disc
    set into the top where the relic hovers."""
    stone, paint = sandstone(), sandstone("painted", True)
    g = metal("gold", "#e9bd55", 0.3)

    def sweep(name, hx, hy, profile, mat):
        """`profile` [(out, z)] carried round a rectangle hx by hy (half sizes)."""
        bm = bmesh.new()
        rings = []
        for o, z in profile:
            rings.append([bm.verts.new((sx * (hx + o), sy * (hy + o), z)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        for a, b in zip(rings, rings[1:]):
            for j in range(4):
                bm.faces.new((a[j], a[(j + 1) % 4], b[(j + 1) % 4], b[j]))
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])
        return _finish(bm, name, mat, sharp=40)

    HX, HY = 2.0, 0.62
    sweep("plinth", HX, HY, [(0.05, -0.56), (0.05, -0.5), (0.0, -0.46), (0.0, -0.02)], stone)
    roll = [(0.0 + 0.06 * math.cos(a), 0.04 + 0.06 * math.sin(a)) for a in [rad(-90 + 15 * k) for k in range(13)]]
    sweep("roll", HX, HY, [(-0.05, -0.02)] + roll + [(-0.05, 0.1)], stone)
    throat = [(0.0 + 0.2 * (1 - math.cos(rad(6 * k))), 0.1 + 0.3 * math.sin(rad(6 * k))) for k in range(16)]
    sweep("throat", HX, HY, [(-0.05, 0.1)] + throat, paint)
    sweep("top", HX, HY, [(0.2, 0.4), (0.23, 0.41), (0.23, 0.5), (0.21, 0.52), (-0.3, 0.52)], stone)
    disc("sun", 0.42, 0.02, g, 0.006, loc=(0, 0, 0.525), seg=64)
    ring("sunring", 0.52, 0.018, g, loc=(0, 0, 0.525), seg=64)
    # a gold band and studs along the plinth
    box("band", (2 * HX + 0.012, 2 * HY + 0.012, 0.05), g, (0, 0, -0.1), bevel=0.01)
    for k in range(13):
        x = -HX + 0.25 + k * (2 * HX - 0.5) / 12
        prism("lozenge", [(0, 0.1), (0.06, 0), (0, -0.1), (-0.06, 0)], 0.03, g, (x, -HY - 0.008, -0.29), bevel=0.01)
    camera(sc, 4.75, (0, 0, 0.03), elev=12.0, aspect=1 / 3.75)
    return False


RELICS = {
    "chest-gold": lambda sc: chest(sc, "#f2c35a"),
    "chest-silver": lambda sc: chest(sc, "#cfcac0"),
    "wild-common": lambda sc: wildcard(sc, "#a99d80"),
    "wild-rare": lambda sc: wildcard(sc, "#cdd8ff"),
    "wild-super": lambda sc: wildcard(sc, "#4fc3ff"),
    "wild-ultra": lambda sc: wildcard(sc, "#ffcc33"),
    "wild-secret": lambda sc: wildcard(sc, "#ff6ad5"),
    "star": starlight_medal,
    "decree": lambda sc: decree(sc, False),
    "decree-broken": lambda sc: decree(sc, True),
    "wheel": wheel,
    "ticket": ticket,
    "lock": padlock,
    "altar": altar,
}


def shoot(sc, path: Path, px: int, scale: float = 1.0, blur: bool = False) -> None:
    aspect = sc["_aspect"]
    sc.render.resolution_x = px
    sc.render.resolution_y = round(px * aspect) if aspect < 1 else round(px * aspect)
    cam = sc.camera
    # the view widens by moving nothing: a shorter lens from the same spot
    cam.data.lens = 110 / scale
    sc.render.use_motion_blur = blur
    sc.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    print("wrote", path.name, flush=True)


def main() -> None:
    a = args()
    out: Path = a["out"]
    out.mkdir(parents=True, exist_ok=True)
    for name, build in RELICS.items():
        if a["only"] and not name.startswith(a["only"]):
            continue
        sc = reset_scene(48 if a["draft"] else SAMPLES)
        moves = build(sc)
        sc.frame_set(1)
        size = {"altar": 1200, "lock": 320}.get(name, SIZE)
        shoot(sc, out / f"{name}.png", size)
        if moves and not a["stills"]:
            for f in range(1, FRAMES + 1):
                sc.frame_set(f)
                shoot(sc, out / f"{name}_f{f - 1:02d}.png", FRAME_SIZE, FRAME_SCALE, blur=f > 1)


if __name__ == "__main__":
    main()
