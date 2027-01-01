"""The title screen's hall: the game's hieroglyph wall, carved in relief from its own
height map, lit by two bronze torches standing in front of it; and the gold beam
Press Start hangs from, with the collars its chains hold on by.

The wall is seen square-on and exactly fills the picture, so a render lies over
/ui/walls/bg-wall.webp pixel for pixel (the phone's wall is the middle of the same
picture): the title can fade from one to the other. Built with the rewards altar's kit
(render_relics.py), so the gold is the same gold.

    blender -b --factory-startup -P tools/blender/render_title.py -- [--out DIR] [--only NAME] [--draft]

`hall-wide` has its torches out at the sides, `hall-tall` close to the middle (what a
phone or an upright tablet sees of the wall). Writes PNGs to DIR (default
tools/blender/out/title, not committed); web/scripts/images/title-art.mjs packs them.
"""

import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render_relics as R  # noqa: E402

rad, lin = math.radians, R.lin
TEX = R.REPO / "web/public/ui/bots-arena/3d"
W, H = 19.2, 10.72          # the wall, in units of 100 of its picture's pixels
# where each picture's torches stand: how far from the middle, the flame's foot (up from the middle), size
HALLS = {"hall-wide": (6.3, 0.15, 1.2), "hall-tall": (1.86, 2.05, 0.62)}


def image(name: str, colour: bool):
    im = bpy.data.images.load(str(TEX / name))
    im.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    return im


def wall() -> None:
    m, nt, bsdf = R._mat("wall")
    for name, colour, sock in (("wall-albedo.webp", True, "Base Color"), ("wall-normal.webp", False, "Normal")):
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = image(name, colour)
        t.interpolation = "Cubic"
        out = t.outputs["Color"]
        if sock == "Normal":
            n = nt.nodes.new("ShaderNodeNormalMap")
            n.inputs["Strength"].default_value = 0.8
            nt.links.new(out, n.inputs["Color"])
            out = n.outputs["Normal"]
        nt.links.new(out, bsdf.inputs[sock])
    R._set(bsdf, Roughness=0.8)
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=1400, y_subdivisions=780, size=1, rotation=(rad(90), 0, 0))
    ob = bpy.context.object
    ob.scale = (W, H, 1)
    bpy.ops.object.transform_apply(scale=True, rotation=False)
    ob.data.materials.append(m)
    bpy.ops.object.shade_smooth()
    tex = bpy.data.textures.new("relief", "IMAGE")
    tex.image = image("wall-height.webp", False)
    d = ob.modifiers.new("relief", "DISPLACE")
    d.texture, d.texture_coords, d.strength, d.mid_level = tex, "UV", 0.2, 1.0


def revolve(name, profile, mat, parent, lobes=0, depth=0.0, seg=192, z=0.0, pointed=False):
    """A lathed shape whose skin is gathered into `lobes` reeds or petals. `profile`: (radius, height, how lobed 0-1)."""
    bm = bmesh.new()
    rows = []
    for r, h, k in profile:
        row = []
        for i in range(seg):
            a = 2 * math.pi * i / seg
            c = abs(math.cos(a * lobes / 2)) if lobes else 1
            dip = (1 - c) if not pointed else (1 - c) ** 0.7
            row.append(bm.verts.new((math.cos(a) * r * (1 - depth * k * dip), math.sin(a) * r * (1 - depth * k * dip), h)))
        rows.append(row)
    for a, b in zip(rows, rows[1:]):
        for i in range(seg):
            bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    return R._finish(bm, name, mat, (0, 0, z), parent=parent, sharp=70)


def smooth(points, n=10):
    """A Catmull-Rom curve through the profile's points."""
    out = []
    p = [points[0], *points, points[-1]]
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        for i in range(n):
            t = i / n
            out.append(tuple(0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3) for k in range(len(b))))
    return [*out, points[-1]]


def petals(parent, mat, n, z, r0, r1, height, width, turn=0.0):
    """A ring of leaves laid against the bowl, each a pointed leaf with a raised rib."""
    for i in range(n):
        a = 2 * math.pi * (i + turn) / n
        bm = bmesh.new()
        cols, rows = 8, 14
        grid = []
        for j in range(rows + 1):
            t = j / rows
            half = width * math.sin(math.pi * min(1, 0.16 + t * 0.84)) ** 0.75 if t < 1 else 0.0
            rr = r0 + (r1 - r0) * t ** 0.75
            line = []
            for i2 in range(cols + 1):
                u = i2 / cols * 2 - 1
                lift = 0.03 * (1 - abs(u)) + 0.018 * (1 - u * u)
                line.append(bm.verts.new((rr + lift + 0.07 * t ** 5, u * half, z + height * t)))
            grid.append(line)
        for p, q in zip(grid, grid[1:]):
            for k in range(cols):
                bm.faces.new((p[k], p[k + 1], q[k + 1], q[k]))
        ob = R._finish(bm, "petal", mat, (0, 0, 0), (0, 0, a), parent=parent, sharp=80)
        s = ob.modifiers.new("thick", "SOLIDIFY")
        s.thickness = 0.02


def coals(parent, r, z):
    m, nt, bsdf = R._mat("coal")
    co = R._coord(nt)
    hot = R._range(nt, R._noise(nt, 7.0, 4.0, 0.6, coord=co), 0.42, 0.62, 0.0, 1.0)
    nt.links.new(R._mix(nt, hot, lin("#070403"), lin("#2a0c04")), bsdf.inputs["Base Color"])
    nt.links.new(R._mix(nt, hot, lin("#2a0500"), lin("#ff3200")), bsdf.inputs["Emission Color"])
    nt.links.new(R._range(nt, hot, 0, 1, 0.03, 0.9), bsdf.inputs["Emission Strength"])
    rnd = random.Random(7)
    for _ in range(90):
        a, d = rnd.random() * 6.283, r * math.sqrt(rnd.random())
        s = rnd.uniform(0.07, 0.13)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=s, location=(math.cos(a) * d, math.sin(a) * d, z + rnd.uniform(-0.03, 0.09) + 0.1 * (1 - d / r)), rotation=(rnd.random() * 6, rnd.random() * 6, rnd.random() * 6))
        ob = bpy.context.object
        ob.data.materials.append(m)
        ob.parent = parent


def torch(x: float, foot: float, size: float) -> None:
    """A wall torch: a bundle of reeds bound with enamelled bands, opening into a leafed bowl of coals,
    held off the wall by an arm on a round boss. It leans out at the top, so the coals show."""
    bronze = R.metal("bronze", "#b87a35", 0.3)
    gold = R.metal("gold", "#f2c35a", 0.24)
    red, blue = R.enamel("red", "#8e1f16"), R.enamel("blue", "#15407e")
    at = R.empty("torch", (x, -1.05 * size, foot * 1.0))
    at.scale = (size,) * 3
    lean = R.empty("lean", (0, 0, 0), (rad(15), 0, 0), parent=at)
    # the bowl: its lip at 0, its inside dark with coals
    lip = [(0.50, -0.30, 0), (0.585, -0.10, 0), (0.63, 0.0, 0), (0.665, 0.02, 0), (0.685, 0.0, 0), (0.675, -0.045, 0)]
    shell = smooth([(0.655, -0.05, 0), (0.60, -0.2, 0.3), (0.50, -0.42, 0.8), (0.36, -0.62, 1), (0.23, -0.76, 1), (0.165, -0.86, 0.6)])
    revolve("lip", lip, gold, lean)
    revolve("shell", shell, bronze, lean, lobes=16, depth=0.05)
    petals(lean, gold, 8, -0.84, 0.2, 0.645, 0.6, 0.17)
    petals(lean, bronze, 8, -0.84, 0.185, 0.665, 0.7, 0.15, turn=0.5)
    R.ring("lip-bead", 0.655, 0.022, gold, loc=(0, 0, -0.085), parent=lean)
    coals(lean, 0.5, -0.12)
    # the neck's bands
    for z, r, mat in ((-0.87, 0.19, gold), (-0.93, 0.175, red), (-0.99, 0.185, gold), (-1.05, 0.172, blue), (-1.11, 0.185, gold)):
        R.lathe("band", [(0, 0.028), (r - 0.01, 0.028), (r, 0.018), (r, -0.018), (r - 0.01, -0.028), (0, -0.028)], mat, loc=(0, 0, z), parent=lean)
    # the reeds, narrowing down to a bud
    revolve("reeds", smooth([(0.15, -1.13, 1), (0.158, -1.4, 1), (0.135, -1.9, 1), (0.11, -2.35, 1)]), bronze, lean, lobes=8, depth=0.3)
    for z, r in ((-1.62, 0.172), (-2.1, 0.145)):
        R.lathe("tie", [(0, 0.05), (r - 0.012, 0.05), (r, 0.035), (r, -0.035), (r - 0.012, -0.05), (0, -0.05)], gold, loc=(0, 0, z), parent=lean)
        R.ring("tie-inlay", r - 0.004, 0.018, red if r > 0.15 else blue, loc=(0, 0, z), parent=lean)
    revolve("bud", smooth([(0.115, -2.35, 0), (0.15, -2.42, 0), (0.12, -2.47, 0.2), (0.155, -2.6, 1), (0.10, -2.78, 1), (0.03, -2.93, 0.4), (0.0, -2.97, 0)]), gold, lean, lobes=8, depth=0.16)
    # the arm, and its boss on the wall
    y = 1.05 - 0.12
    plate = R.empty("plate", (0, y, -1.62), R.FACE, parent=at)
    revolve("boss", smooth([(0.40, 0.0, 1), (0.40, 0.05, 1), (0.33, 0.09, 1), (0.2, 0.1, 1), (0.17, 0.13, 0)]), R.metal("old", "#6e421a", 0.42), plate, lobes=12, depth=0.16)
    R.ring("boss-bead", 0.19, 0.03, gold, loc=(0, 0, 0.13), parent=plate)
    R.lathe("arm", [(0.07, 0.0), (0.07, 1.0)], bronze, loc=(0, y, -1.62), rot=R.FACE, parent=at)
    # the flame's light: a small ball of it just over the coals, and a taller, weaker one where the flame stands
    for z, power, r in ((0.6, 120, 0.25), (1.3, 75, 0.35)):
        d = bpy.data.lights.new("flame", "POINT")
        d.energy, d.color, d.shadow_soft_size = power * size ** 2, (1.0, 0.56, 0.24), r * size
        ob = bpy.data.objects.new("flame", d)
        ob.location = (x, (-1.05 - 0.28) * size, foot + z * size)
        bpy.context.scene.collection.objects.link(ob)
    # the metal's own light (it falls on nothing else): a warm key from the room's side, a soft rim from the other
    only = bpy.data.collections.new("torch")
    for ob in at.children_recursive:
        if ob.type == "MESH":
            only.objects.link(ob)
    inward = -1 if x > 0 else 1
    for dx, dy, dz, energy, big, colour in ((2.6 * inward, -3.4, 1.2, 210, 1.6, (1.0, 0.76, 0.46)), (-2.4 * inward, -1.6, 0.2, 120, 1.0, (1.0, 0.5, 0.2)), (0.9 * inward, -4.5, -1.6, 330, 2.2, (1.0, 0.78, 0.5))):
        d = bpy.data.lights.new("metal", "AREA")
        d.size, d.energy, d.color = big * size, energy * size ** 2, colour
        ob = bpy.data.objects.new("metal", d)
        mid = Vector((x, -1.05 * size, foot - 1.1 * size))
        ob.location = mid + Vector((dx, dy, dz)) * size
        ob.rotation_euler = (mid - ob.location).to_track_quat("-Z", "Y").to_euler()
        bpy.context.scene.collection.objects.link(ob)
        ob.light_linking.receiver_collection = only


def ortho(sc, w: float, h: float, px: int) -> None:
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type, cam.data.ortho_scale, cam.data.sensor_fit = "ORTHO", w, "HORIZONTAL"
    cam.location, cam.rotation_euler, cam.data.clip_end = (0, -20, 0), (rad(90), 0, 0), 100
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = px, round(px * h / w), 100


def hall(sc, name: str) -> None:
    for ob in [o for o in sc.objects if o.type == "LIGHT"]:
        bpy.data.objects.remove(ob)
    next(n for n in sc.world.node_tree.nodes if n.type == "BACKGROUND").inputs["Strength"].default_value = 0.035
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = "AgX - Medium High Contrast"
    wall()
    x, foot, size = HALLS[name]
    for side in (-1, 1):
        torch(side * x, foot, size)
    # a breath of warm light from the front, so the torches' near sides aren't lost
    d = bpy.data.lights.new("front", "AREA")
    d.size, d.energy, d.color = 12, 130, (1.0, 0.7, 0.42)
    ob = bpy.data.objects.new("front", d)
    ob.location, ob.rotation_euler = (0, -11, 3), (rad(75), 0, 0)
    sc.collection.objects.link(ob)
    ortho(sc, W, H, 2560)


def along_x(name, profile, mat, parent, lobes=0, depth=0.0, loc=0.0, flip=False):
    ob = revolve(name, profile, mat, parent, lobes, depth)
    ob.rotation_euler = (0, rad(-90 if flip else 90), 0)
    ob.location = (loc, 0, 0)
    return ob


def beam(sc, _name: str) -> None:
    """The beam: a gilded pole of reeds between enamelled bands, a lotus bud at each end."""
    root = R.empty("root")
    gold, red, blue = R.metal("gold", "#f2c35a", 0.22), R.enamel("red", "#8e1f16"), R.enamel("blue", "#15407e")
    bronze = R.metal("bronze", "#c98f3e", 0.3)
    along_x("pole", [(0.17, -4.5, 1), (0.17, 4.5, 1)], gold, root, lobes=10, depth=0.16)
    for side in (-1, 1):
        for at, r, half, mat in ((4.42, 0.235, 0.05, gold), (4.31, 0.215, 0.06, blue), (4.2, 0.235, 0.05, gold), (4.09, 0.215, 0.06, red), (3.98, 0.235, 0.05, gold), (0.13, 0.215, 0.05, red), (0.0, 0.215, 0.05, red)):
            along_x("band", [(0, -half, 0), (r - 0.015, -half, 0), (r, -half + 0.015, 0), (r, half - 0.015, 0), (r - 0.015, half, 0), (0, half, 0)], mat, root, loc=side * at)
        for at in (0.24,):
            along_x("band", [(0, -0.05, 0), (0.22, -0.05, 0), (0.235, -0.03, 0), (0.235, 0.03, 0), (0.22, 0.05, 0), (0, 0.05, 0)], gold, root, loc=side * at)
        bud = smooth([(0.2, 0.0, 0), (0.15, 0.08, 0), (0.24, 0.24, 0.7), (0.285, 0.42, 1), (0.22, 0.68, 1), (0.09, 0.95, 0.6), (0.0, 1.06, 0)])
        along_x("bud", bud, gold, root, lobes=8, depth=0.2, loc=side * 4.46, flip=side < 0)
        leaf = smooth([(0.2, 0.02, 0), (0.262, 0.2, 1), (0.305, 0.36, 1), (0.29, 0.46, 1)])
        along_x("calyx", leaf, bronze, root, lobes=8, depth=0.12, loc=side * 4.46, flip=side < 0)
    ortho(sc, 11.3, 0.9, 1400)


def collar(sc, _name: str) -> None:
    """What a chain holds on by: a band round the beam, with an eye under it."""
    root = R.empty("root")
    gold = R.metal("gold", "#f2c35a", 0.22)
    along_x("band", [(0.2, -0.16, 0), (0.25, -0.16, 0), (0.27, -0.13, 0), (0.245, -0.09, 0), (0.245, 0.09, 0), (0.27, 0.13, 0), (0.25, 0.16, 0), (0.2, 0.16, 0)], gold, root, loc=0)
    R.ring("eye", 0.12, 0.042, gold, loc=(0, 0, -0.36), rot=R.FACE, parent=root)
    R.ball("stud", 0.06, R.enamel("red", "#8e1f16"), loc=(0, -0.24, 0), parent=root)
    ortho(sc, 1.0, 1.1, 200)


PIECES = {**{k: hall for k in HALLS}, "beam": beam, "collar": collar}


def main() -> None:
    a = R.args()
    out = a["out"] if "--out" in sys.argv else R.REPO / "tools/blender/out/title"
    out.mkdir(parents=True, exist_ok=True)
    for name, build in PIECES.items():
        if a["only"] and not name.startswith(a["only"]):
            continue
        sc = R.reset_scene(40 if a["draft"] else 220)
        build(sc, name)
        if a["draft"]:
            sc.render.resolution_percentage = 50
        sc.render.filepath = str(out / f"{name}.png")
        bpy.ops.render.render(write_still=True)
        print("wrote", name, flush=True)


if __name__ == "__main__":
    main()
