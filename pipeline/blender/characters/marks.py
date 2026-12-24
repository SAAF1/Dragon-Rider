"""Where the features of each head are, in millimetres of the finished model, read off straight views of it.

    .venv/bin/python pipeline/blender/characters/marks.py kael 1450 1580 [middle]     draws such a view: painted, as clay, and from the side

x: to the figure's left. y: backwards. z: up.
"""
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Marks:
    lids: dict      # {"L" or "R": (upper edge, lower edge)}, each from the nose outwards, as (x, z)
    iris: dict      # its middle (x, z)
    corners: tuple  # of the mouth: left, right (x, z)
    lips: list      # the line between the closed lips (x, z)
    brows: dict     # ((x at the inner end, x at the outer end), (z, z))
    brow_low: dict  # {side: lower edge of the brow (x, z)}, above which nothing moves with the lid
    nose: tuple     # middle of the tip (x, z)
    chin: float     # lowest z of the chin
    front: float    # y of the lips
    hinge: tuple    # of the jaw (y, z)
    throat: float   # z below which the jaw takes nothing along
    brow_top: float
    ball: float = 14.6        # radius of the eyeball
    iris_size: float = 6.8
    eye_colour: tuple = (0.215, 0.235, 0.20)
    eye_warm: float = 0.30
    teeth: tuple = (0.80, 0.75, 0.66)
    lip_fat: tuple = (7.0, 9.0)  # height of the red of the upper and the lower lip in the middle
    lip_depth: float = 8.5       # how far the teeth stand behind the front of the lips
    bite: float = -1.0           # lower edge of the upper teeth against the line of the lips
    rest: tuple = (0.22, 0.04)   # how far the lids close at rest, against the sculpt
    lash_line: float = 1.0       # thickness of the dark line along the upper lid
    lash_dark: float = 0.93
    lid_tone: tuple = (0.97, 0.92, 0.90)  # lids are a little darker and redder than the skin around them
    cheek: float = 60.0          # half the width of the face
    lid_clean: float = 5.5       # how far above the edge the lid gets fresh skin
    smile: float = 1.0           # deep folds beside the mouth tear if they are pushed too far
    chin_dark: bool = False      # the picture shows a scarf where the underside of the chin is
    mend: tuple = ()             # spots (x, z, radius) where the paint is wrong
    blind: str = ""              # side of an eye that is clouded over
    crowd: int = 0               # triangles of the version for crowds in the background
    beard: tuple | None = None   # heights between which hair on the face starts to move with the skin


MARKS = {
    "kael": Marks(
        lids={"L": ([(17, 1562.9), (18.6, 1566), (21, 1569.5), (25, 1573.0), (30, 1575.5), (35, 1576.2), (40, 1575.5), (45, 1573), (49, 1569.7), (51.6, 1566.6)],
                    [(17, 1562.9), (22, 1562.0), (27, 1561.0), (32, 1560.4), (37, 1560.7), (42, 1561.9), (47, 1563.3), (51.6, 1566.6)]),
              "R": ([(-18.8, 1562.9), (-20.2, 1566.5), (-22, 1570.0), (-25, 1573.0), (-30, 1575.2), (-35, 1575.8), (-40, 1574.7), (-45, 1572.6), (-49.5, 1569), (-51.5, 1565.6)],
                    [(-18.8, 1562.9), (-24, 1560.6), (-29, 1559.9), (-35, 1559.8), (-40, 1560.0), (-44, 1560.6), (-48.5, 1562.6), (-51.5, 1565.6)])},
        iris={"L": (34.2, 1568.0), "R": (-32.8, 1568.0)}, corners=((30.5, 1497.6), (-29.0, 1497.4)),
        lips=[(-29, 1497.4), (-20, 1497.9), (-10, 1497.6), (0, 1496.8), (6, 1496.9), (15, 1497.5), (24, 1497.8), (30.5, 1497.6)],
        brows={"L": ((17, 48), (1581, 1587)), "R": ((-17, -48), (1581, 1587))}, brow_low={"L": [(8, 1580), (18, 1579), (25, 1580.5), (32, 1582), (40, 1583.5), (48, 1585), (55, 1585)], "R": [(-8, 1580), (-18, 1578.5), (-25, 1580.5), (-32, 1581.5), (-40, 1583), (-48, 1584), (-55, 1585)]},
        nose=(1, 1530), chin=1456, front=-103, hinge=(-18, 1540), throat=1452, brow_top=1612, chin_dark=True, mend=((-52.6, 1585, 1.3), (-50.5, 1585.9, 2.1), (-48.4, 1586.2, 2.2), (-46.4, 1586.6, 1.8))),
    "halvard": Marks(
        lids={"L": ([(19.5, 1711), (22, 1714.6), (26, 1717.4), (30, 1718), (35, 1717.2), (40, 1715.3), (44, 1712.8), (47.5, 1709.8)],
                    [(19.5, 1711), (24, 1709), (29, 1707.4), (34, 1707), (39, 1707.3), (43, 1708.1), (47.5, 1709.8)]),
              "R": ([(-21.5, 1713.2), (-24, 1716.8), (-28, 1719.6), (-32, 1720.2), (-37, 1719.4), (-42, 1717.5), (-46, 1715), (-49.5, 1712)],
                    [(-21.5, 1713.2), (-26, 1711.2), (-31, 1709.6), (-36, 1709.2), (-41, 1709.5), (-45, 1710.3), (-49.5, 1712)])},
        iris={"L": (32.8, 1712.6), "R": (-34.8, 1714.8)}, corners=((33, 1634.3), (-33, 1634.2)),
        lips=[(-33, 1634.2), (-29.5, 1636), (-17, 1639.5), (-6, 1642), (0, 1642.2), (9, 1641.4), (19, 1638.6), (29.5, 1636), (33, 1634.3)],
        brows={"L": ((12, 45), (1733, 1734)), "R": ((-12, -45), (1733, 1735))},
        brow_low={"L": [(8, 1728), (20, 1727.5), (30, 1726.5), (40, 1727), (52, 1727)], "R": [(-8, 1729), (-20, 1729), (-30, 1729), (-40, 1729.5), (-52, 1729)]},
        nose=(0, 1682), chin=1590, front=-147, hinge=(-60, 1685), throat=1545, brow_top=1768, ball=12.4, iris_size=5.9, eye_colour=(0.165, 0.175, 0.145), eye_warm=0.35, rest=(-0.02, 0),
        lash_line=0.7, lash_dark=0.72, lid_clean=8, lid_tone=(0.90, 0.86, 0.85), teeth=(0.66, 0.58, 0.46), lip_fat=(4.5, 7.5), bite=-2.6, smile=1.9, beard=(1530, 1575)),
    "soren": Marks(
        lids={"L": ([(20, 1682.3), (22.5, 1685.5), (26, 1687.8), (31, 1688.3), (36, 1687), (41, 1685), (45, 1683), (48, 1681.3)],
                    [(20, 1682.3), (25, 1680.6), (30, 1679.1), (35, 1678.8), (40, 1679.5), (44, 1680.6), (48, 1681.3)]),
              "R": ([(-22.5, 1682.8), (-25, 1686), (-29, 1688.6), (-33, 1688.6), (-38, 1687.2), (-43, 1685.4), (-47, 1683.2), (-50.5, 1681)],
                    [(-22.5, 1682.8), (-27, 1681), (-32, 1679.8), (-37, 1679.3), (-42, 1679.5), (-46, 1680.0), (-50.5, 1681)])},
        iris={"L": (33.8, 1683.2), "R": (-36.6, 1684.2)}, corners=((30, 1608), (-30, 1608.8)),
        lips=[(-30, 1608.8), (-27, 1610.6), (-19, 1612), (-10, 1613), (0, 1612.7), (6, 1612.9), (14, 1613), (22, 1611.5), (27, 1609.6), (30, 1608)],
        brows={"L": ((12, 45), (1703, 1698)), "R": ((-12, -45), (1703, 1697))},
        brow_low={"L": [(8, 1696), (20, 1695), (30, 1694), (40, 1692.5), (52, 1689.5)], "R": [(-8, 1696), (-20, 1695), (-30, 1694), (-40, 1692.5), (-52, 1690)]},
        nose=(0, 1655), chin=1553, front=-114, hinge=(-27, 1655), throat=1547, brow_top=1738, ball=12.4, iris_size=6.0, eye_colour=(0.15, 0.16, 0.14), eye_warm=0.35, rest=(-0.14, 0),
        lash_line=0.7, lash_dark=0.72, lid_tone=(0.92, 0.88, 0.87), teeth=(0.70, 0.62, 0.50), lip_fat=(5, 6.5), beard=(1540, 1556), blind="L", bite=-2.6, smile=1.35),
    "astrid": Marks(
        lids={"L": ([(22.5, 1609), (25, 1613.5), (29, 1617.5), (34, 1620), (39, 1621), (45, 1620.7), (50, 1619.3), (55, 1616.7), (59, 1612.7), (61, 1609.5)],
                    [(22.5, 1609), (27, 1606), (33, 1604), (39, 1603), (45, 1602.9), (52, 1603.4), (57, 1605), (61, 1609.5)]),
              "R": ([(-12.5, 1609), (-14.5, 1613.5), (-17.5, 1617.6), (-21, 1620.3), (-25, 1621.5), (-30, 1621.2), (-35, 1619.6), (-40, 1617.2), (-45, 1614), (-49.2, 1609.6)],
                    [(-12.5, 1609), (-15, 1607), (-18, 1605), (-22, 1603.8), (-27, 1603), (-33, 1603), (-38, 1603.4), (-43, 1604.4), (-46.5, 1606.5), (-49.2, 1609.6)])},
        iris={"L": (41.8, 1612.6), "R": (-29.5, 1612.6)}, corners=((33.5, 1537.6), (-24.5, 1537.8)),
        lips=[(-24.5, 1537.8), (-21, 1538.6), (-17, 1540.3), (-6, 1543.2), (0, 1543.7), (9, 1543.2), (19, 1542.2), (27, 1540), (33.5, 1537.6)],
        brows={"L": ((20, 50), (1631, 1636)), "R": ((-12, -44), (1631, 1635))},
        brow_low={"L": [(12, 1629), (20, 1628.5), (30, 1630), (40, 1631), (50, 1632), (62, 1631)], "R": [(-4, 1628), (-12, 1627.5), (-20, 1630), (-30, 1631), (-40, 1631), (-50, 1629)]},
        nose=(4, 1583), chin=1502, front=-123, hinge=(-38, 1585), throat=1497, brow_top=1664, ball=15.6, iris_size=6.9, eye_colour=(0.215, 0.275, 0.32), eye_warm=0.10, rest=(0.13, 0.15), cheek=64, lash_line=1.1),
    "villager_a": Marks(
        lids={"L": ([(22.5, 1681), (25, 1684.3), (29, 1686.8), (34, 1687.1), (39, 1685.9), (44, 1684), (48, 1681.8), (50.5, 1679.8)],
                    [(22.5, 1681), (27, 1678.8), (32, 1677), (37, 1676.4), (42, 1676.9), (46, 1678), (50.5, 1679.8)]),
              "R": ([(-20, 1680), (-22.5, 1683.3), (-26, 1685.6), (-31, 1685.6), (-36, 1684.3), (-41, 1682.4), (-45, 1680.4), (-48, 1678.5)],
                    [(-20, 1680), (-24, 1677.8), (-28, 1676), (-33, 1675.2), (-38, 1675.6), (-43, 1676.8), (-48, 1678.5)])},
        iris={"L": (36.8, 1681.6), "R": (-33.6, 1680.4)}, corners=((31, 1605.6), (-31, 1605.6)),
        lips=[(-31, 1605.6), (-28, 1606.8), (-23, 1608.6), (-10, 1609.5), (0, 1608.8), (11.5, 1608.7), (24, 1608.6), (28, 1607), (31, 1605.6)],
        brows={"L": ((12, 45), (1697, 1695)), "R": ((-12, -45), (1697, 1694))},
        brow_low={"L": [(8, 1693), (20, 1693), (30, 1692), (40, 1691), (52, 1689)], "R": [(-8, 1693), (-20, 1692), (-30, 1691.5), (-40, 1690), (-52, 1688)]},
        nose=(0, 1650), chin=1552, front=-139, hinge=(-52, 1652), throat=1545, brow_top=1738, ball=12.2, iris_size=5.9, eye_colour=(0.19, 0.20, 0.18), eye_warm=0.25, rest=(-0.02, 0),
        lash_line=0.7, lash_dark=0.7, lid_clean=8, lid_tone=(0.94, 0.89, 0.88), teeth=(0.72, 0.65, 0.54), lip_fat=(4, 6.5), smile=1.1, beard=(1535, 1555), crowd=2000),
    "villager_b": Marks(
        lids={"L": ([(21.5, 1554), (24, 1557.6), (28, 1560.2), (33, 1561.4), (38, 1561.2), (43, 1559.6), (47, 1557.2), (50, 1554.6)],
                    [(21.5, 1554), (26, 1551.6), (31, 1549.9), (36, 1549.2), (41, 1549.8), (46, 1551.8), (50, 1554.6)]),
              "R": ([(-20, 1554), (-22.5, 1557.6), (-26.5, 1560.2), (-31, 1561.2), (-36, 1561), (-41, 1559.6), (-45, 1557.4), (-48.5, 1554.6)],
                    [(-20, 1554), (-24, 1551.4), (-29, 1549.6), (-34, 1549), (-39, 1549.6), (-44, 1551.8), (-48.5, 1554.6)])},
        iris={"L": (35.8, 1555.4), "R": (-34.2, 1555.2)}, corners=((28.5, 1494.6), (-29, 1495.2)),
        lips=[(-29, 1495.2), (-20, 1496.4), (-11, 1496.2), (0, 1496), (11, 1496), (20, 1495.6), (28.5, 1494.6)],
        brows={"L": ((13, 46), (1574, 1574)), "R": ((-13, -46), (1574, 1573))},
        brow_low={"L": [(8, 1569), (20, 1569), (30, 1569), (40, 1568.5), (52, 1566)], "R": [(-8, 1569), (-20, 1569), (-30, 1569), (-40, 1567.5), (-52, 1565)]},
        nose=(0, 1533), chin=1452, front=-110, hinge=(-23, 1540), throat=1448, brow_top=1606, ball=12.6, iris_size=6.0, eye_colour=(0.16, 0.16, 0.145), eye_warm=0.35, rest=(0.06, 0.02),
        lash_line=0.8, lash_dark=0.8, lid_clean=7, lid_tone=(0.95, 0.90, 0.89), teeth=(0.74, 0.68, 0.58), lip_fat=(5.5, 6), smile=0.68, crowd=2000),
}


def draw(name, low, high, middle=0.0):
    """A view of the model in .cache/characters with a grid over it, to renders/characters/<name>_marks.jpg. Close views have a line for each millimetre."""
    import bpy
    import numpy as np
    from mathutils import Matrix
    from PIL import Image, ImageDraw
    root = Path(__file__).resolve().parents[3]
    out = root / "renders/characters"
    out.mkdir(parents=True, exist_ok=True)
    close = high - low < 50
    scale, half, step = (30, 22, 1) if close else (8, 55, 5)  # pixels in a mm, mm to each side, mm between lines
    bpy.ops.wm.open_mainfile(filepath=str(root / f".cache/characters/{name}_model.blend"))
    scene, obj = bpy.context.scene, bpy.data.objects[f"{name}_LOD0"]
    for o in scene.objects:
        o.hide_render = o is not obj
    for m in obj.modifiers:
        m.show_render = False
    scene.render.engine, scene.cycles.use_denoising, scene.view_settings.view_transform = "CYCLES", False, "Standard"
    scene.world = scene.world or bpy.data.worlds.new("world")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.3
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.rotation_euler = 2.5, np.radians([50, -10, -35])
    scene.collection.objects.link(sun)
    data = bpy.data.cameras.new("view")
    data.type, data.ortho_scale = "ORTHO", max(high - low, 2 * half) / 1000
    camera = bpy.data.objects.new("view", data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.resolution_x, scene.render.resolution_y = 2 * half * scale, round((high - low) * scale)
    up = (low + high) / 2000
    views = [("front", False)] if close else [("front", False), ("front", True), ("side", True)]
    pictures = []
    for view, clay in views:
        for m in obj.data.materials:
            tree = m.node_tree
            bsdf, end = (next(n for n in tree.nodes if n.type == kind) for kind in ("BSDF_PRINCIPLED", "OUTPUT_MATERIAL"))
            node = tree.nodes.new("ShaderNodeBsdfDiffuse" if clay else "ShaderNodeEmission")
            source = [l.from_socket for l in tree.links if l.to_socket == bsdf.inputs["Base Color"]]
            if not clay and source:
                tree.links.new(source[0], node.inputs[0])
            elif not clay:
                node.inputs[0].default_value = bsdf.inputs["Base Color"].default_value
            tree.links.new(node.outputs[0], end.inputs[0])
        sun.rotation_euler[2] = np.radians(-35 if view == "front" else 60)
        x0 = middle if view == "front" else -50
        camera.matrix_world = Matrix([[1, 0, 0, middle / 1000], [0, 0, -1, -1], [0, 1, 0, up], [0, 0, 0, 1]]) if view == "front" else Matrix([[0, 0, 1, 1], [1, 0, 0, -0.05], [0, 1, 0, up], [0, 0, 0, 1]])
        scene.cycles.samples = 16 if clay else 4
        scene.render.filepath = str(out / f"_marks_{name}_{middle:.0f}_{low:.0f}.png")
        bpy.ops.render.render(write_still=True)
        image = Image.open(scene.render.filepath).convert("RGB")
        ink = ImageDraw.Draw(image)
        for k in range(int(x0 - half) // step, int(x0 + half) // step + 1):
            x, strong = (k * step - x0 + half) * scale, k % (5 if close else 2) == 0
            ink.line([(x, 0), (x, image.height)], fill=(0, 255, 255) if strong else (0, 110, 110))
            if strong:
                ink.text((x + 2, 2), str(k * step), fill=(255, 255, 0))
        for k in range(int(low) // step, int(high) // step + 1):
            y, strong = (high - k * step) * scale, k % (5 if close else 2) == 0
            ink.line([(0, y), (image.width, y)], fill=(0, 255, 255) if strong else (0, 110, 110))
            if strong:
                ink.text((2, y + 2), str(k * step), fill=(255, 255, 0))
        pictures.append(image)
    sheet = Image.new("RGB", (sum(i.width for i in pictures), pictures[0].height))
    for i, image in enumerate(pictures):
        sheet.paste(image, (i * image.width, 0))
    path = out / f"{name}_marks{f"_{middle:.0f}" if middle else ""}{f"_{low:.0f}" if not close else ""}.jpg"
    sheet.save(path, quality=90)
    print(path)


if __name__ == "__main__":
    draw(sys.argv[1], *map(float, sys.argv[2:5]))
