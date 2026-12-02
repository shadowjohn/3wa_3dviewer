"""
Build E8-PIPE1 Synthetic Underground Pipeline Cutaway Stage & Leak FX GLBs via Blender 5.3 MCP (localhost:9877).
Coordinate contract for 3wa_3dviewer + mountE8DirectorScene:
  - Blender Z=0.0m -> glTF Y=0.0m (Street road surface datum = 0.00 m!)
  - Blender Z < 0  -> glTF Y < 0  (Subsurface burial depth in meters!)
  - Blender X in [-4.8..+4.8], Y in [-3.8..+3.8] -> glTF X in [-4.8..+4.8], Z in [-3.8..+3.8] (all well within +-12 Director limit!)
Outputs 3 self-contained PBR GLBs:
  1. trench_stage.glb       (Road surface + cutaway excavation pit + soil strata + wet seepage wall stains + safety barriers)
  2. utility_pipes.glb      (Yellow 8" Gas Main + Warning Tape + Valve; Blue 1.1x0.9m Storm Box Culvert + Catch Basin + 62% cutaway water surface; Terracotta Ø0.6m Sanitary Gravity Sewer + Manhole + 38% cutaway wastewater surface)
  3. water_leak_burst.glb   (Cyan Ø0.32m Pressurized Water Main crossing + ruptured flange + animated 'Leak_Burst_Loop' jet, crown droplets & expanding floor puddle)
"""

import json
import math
import struct
import zlib
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Vector

OUT_DIR = Path(r"D:\mytools\3wa_3dviewer\examples\e8-pipe1")
TEX_DIR = OUT_DIR / "textures"
OUT_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)


def write_png_rgba(path: Path, width: int, height: int, pixel_fn) -> Path:
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        v = 1.0 - (y + 0.5) / height
        for x in range(width):
            u = (x + 0.5) / width
            r, g, b, a = pixel_fn(u, v, x, y)
            raw.extend((
                max(0, min(255, int(r))),
                max(0, min(255, int(g))),
                max(0, min(255, int(b))),
                max(0, min(255, int(a))),
            ))

    def chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 6)) + chunk(b"IEND", b""))
    return path


def hash2d(ix: int, iy: int) -> float:
    n = (ix * 374761393 + iy * 668265263) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def build_textures():
    # 1. Trench Strata, Asphalt & Seepage Stain Atlas (512x512)
    #   v in [0.75, 1.00]: Asphalt road deck + white dashed centerline & orange-white barrier stripe
    #   v in [0.00, 0.75]: Geological soil profile (top gravel -> sandy loam -> deep clay)
    #                      u in [0.55, 1.00] includes dark glistening wet seepage stain!
    def trench_px(u, v, x, y):
        n = (hash2d(x // 2, y // 2) - 0.5) * 18.0
        if v >= 0.75:
            if u > 0.85:
                # Orange/white safety barrier diagonal stripes
                stripe = ((x + y) // 14) % 2 == 0
                return (242, 108, 24, 255) if stripe else (245, 247, 250, 255)
            # Dark asphalt + white dashed lane stripe around v=0.875
            if 0.865 < v < 0.888 and ((x // 28) % 2 == 0) and u < 0.78:
                return (236, 238, 240, 255)
            return (54 + n * 0.6, 58 + n * 0.6, 64 + n * 0.6, 255)
        else:
            dv = v / 0.75  # 1.0 = road underside (0m), 0.0 = trench floor (-4.6m)
            if dv > 0.90:
                base = (88 + n, 90 + n, 95 + n)  # Gravel sub-base
            elif dv > 0.52:
                base = (146 + n, 112 + n * 0.8, 78 + n * 0.6)  # Compacted sandy loam
            else:
                base = (102 + n * 0.8, 76 + n * 0.7, 56 + n * 0.6)  # Deep clay stratum

            # Wet seepage zone on u in [0.55, 0.98]
            if u >= 0.55:
                su = (u - 0.55) / 0.45  # centered at su=0.5
                dist = math.hypot((su - 0.5) * 1.5, (dv - 0.52) * 1.35)
                wet = max(0.0, min(1.0, 1.15 - dist * 1.45 + (hash2d(x // 5, y // 5) - 0.5) * 0.25))
                # Dark wet soil + slight cyan water sheen in core
                r = base[0] * (1.0 - 0.58 * wet) + 26 * (0.30 * wet)
                g = base[1] * (1.0 - 0.52 * wet) + 74 * (0.30 * wet)
                b = base[2] * (1.0 - 0.42 * wet) + 98 * (0.30 * wet)
                return (r, g, b, 255)
            return (base[0], base[1], base[2], 255)

    # 2. Utility Pipes, Manhole Concrete & Liquid Surface Atlas (512x512)
    #   Quadrants:
    #   v in [0.75, 1.00]: Safety Yellow Gas Pipe (#f4be18) + black hazard band at u>0.82
    #   v in [0.50, 0.75]: Cerulean Blue Storm Culvert/Pipe (#1d7dc4) + concrete RC ribs
    #   v in [0.25, 0.50]: Terracotta Sanitary Sewer (#bf5526) + dark inner concrete & cast-iron lid (u>0.75)
    #   v in [0.00, 0.25]: u<0.50 = Clean Storm/Potable Water Cyan (#1ecbe6), u>=0.50 = Turbid Sewer Liquid (#7d5628)
    def pipes_px(u, v, x, y):
        n = (hash2d(x // 3, y // 3) - 0.5) * 14.0
        rib = math.sin(u * math.pi * 24.0) * 8.0
        if v >= 0.75:
            if u > 0.82:
                st = ((x + y) // 10) % 2 == 0
                return (245, 196, 24, 255) if st else (28, 30, 34, 255)
            return (242 + n * 0.5, 188 + n * 0.5, 24, 255)
        elif v >= 0.50:
            if u > 0.72:
                # Reinforced concrete culvert outer grey with subtle form lines
                return (156 + n + rib * 0.5, 162 + n + rib * 0.5, 168 + n + rib * 0.5, 255)
            return (30 + n * 0.5, 126 + n * 0.5 + rib * 0.4, 198 + n * 0.5, 255)
        elif v >= 0.25:
            if u > 0.75:
                # Cast-iron manhole cover & dark concrete shaft
                grid = ((x % 12 < 3) ^ (y % 12 < 3))
                c = 64 if grid else 82
                return (c + n * 0.4, c + n * 0.4, c + 4 + n * 0.4, 255)
            return (192 + n * 0.6 + rib, 86 + n * 0.5 + rib * 0.5, 38 + n * 0.4, 255)
        else:
            wave = math.sin(u * 28.0 + math.sin(v * 18.0) * 2.0) * 16.0
            if u < 0.50:
                return (24 + wave * 0.6, 188 + wave, 226 + wave * 0.8, 232)
            else:
                return (118 + wave * 0.6, 86 + wave * 0.5, 42 + wave * 0.3, 242)

    # 3. Water Main Cyan & Burst Spray / Foam Atlas (256x256)
    def burst_px(u, v, x, y):
        if v >= 0.50:
            # Cyan ductile iron pressurized water main (#00acc1) + dark flange bolts
            if u > 0.80:
                return (52, 62, 72, 255)
            return (10, 168, 196, 255)
        else:
            # Glistening white-cyan spray jet & puddle foam
            streak = 0.65 + 0.35 * math.sin(u * 36.0 + hash2d(x // 2, y // 4) * 4.0)
            return (165 + 88 * streak, 232 + 22 * streak, 252, 228)

    return {
        "trench": write_png_rgba(TEX_DIR / "trench_strata_atlas.png", 512, 512, trench_px),
        "pipes": write_png_rgba(TEX_DIR / "utility_pipes_atlas.png", 512, 512, pipes_px),
        "burst": write_png_rgba(TEX_DIR / "water_burst_atlas.png", 256, 256, burst_px),
    }


def make_mat(name: str, png_path: Path, roughness=0.45, metallic=0.10, blend=False, emission=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    if blend and hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tex = nt.nodes.new("ShaderNodeTexImage")
    img = bpy.data.images.load(str(png_path), check_existing=True)
    img.pack()
    tex.image = img
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if blend:
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    if emission > 0 and "Emission Color" in bsdf.inputs:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def add_uv_box(bm, uv, center, size, top_uv, side_uv=None):
    cx, cy, cz = center
    sx, sy, sz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
    su0, sv0, su1, sv1 = side_uv if side_uv else top_uv
    u0, v0, u1, v1 = top_uv
    vs = [
        bm.verts.new((cx - sx, cy - sy, cz - sz)),
        bm.verts.new((cx + sx, cy - sy, cz - sz)),
        bm.verts.new((cx + sx, cy + sy, cz - sz)),
        bm.verts.new((cx - sx, cy + sy, cz - sz)),
        bm.verts.new((cx - sx, cy - sy, cz + sz)),
        bm.verts.new((cx + sx, cy - sy, cz + sz)),
        bm.verts.new((cx + sx, cy + sy, cz + sz)),
        bm.verts.new((cx - sx, cy + sy, cz + sz)),
    ]
    for idxs, (a0, b0, a1, b1) in [
        ((0, 1, 5, 4), (su0, sv0, su1, sv1)),
        ((2, 3, 7, 6), (su0, sv0, su1, sv1)),
        ((1, 2, 6, 5), (su0, sv0, su1, sv1)),
        ((3, 0, 4, 7), (su0, sv0, su1, sv1)),
        ((4, 5, 6, 7), (u0, v0, u1, v1)),
        ((3, 2, 1, 0), (u0, v0, u1, v1)),
    ]:
        f = bm.faces.new([vs[i] for i in idxs])
        for lp, p in zip(f.loops, [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]):
            lp[uv].uv = p


def add_cylinder_along_x(bm, uv, x0, x1, cy0, cz0, cy1, cz1, radius, segs, uv_rect, angle_span=None):
    """Add full or cutaway open-arc cylinder along X axis (supports sloped sewer!)."""
    u0, v0, u1, v1 = uv_rect
    if angle_span is None:
        angs = [2.0 * math.pi * i / segs for i in range(segs)]
        closed = True
    else:
        a_start, a_end = angle_span
        angs = [a_start + (a_end - a_start) * i / segs for i in range(segs + 1)]
        closed = False

    r0, r1 = [], []
    for a in angs:
        dy, dz = math.cos(a) * radius, math.sin(a) * radius
        r0.append(bm.verts.new((x0, cy0 + dy, cz0 + dz)))
        r1.append(bm.verts.new((x1, cy1 + dy, cz1 + dz)))

    cnt = segs if closed else segs
    for i in range(cnt):
        ni = (i + 1) % len(angs) if closed else i + 1
        f = bm.faces.new([r0[i], r1[i], r1[ni], r0[ni]])
        va = v0 + (v1 - v0) * (i / cnt)
        vb = v0 + (v1 - v0) * ((i + 1) / cnt)
        for lp, p in zip(f.loops, [(u0, va), (u1, va), (u1, vb), (u0, vb)]):
            lp[uv].uv = p


def finalize_obj(name: str, bm, mat, parent=None, loc=(0.0, 0.0, 0.0), smooth=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    obj.location = loc
    bpy.context.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def export_glb(root_obj, out_path: Path, export_anims=False):
    bpy.ops.object.select_all(action="DESELECT")
    stk = [root_obj]
    while stk:
        c = stk.pop()
        c.select_set(True)
        stk.extend(c.children)
    bpy.context.view_layer.objects.active = root_obj
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=not export_anims,
        export_animations=export_anims,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips_merged_animation_name="Leak_Burst_Loop",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )


# ---------------------------------------------------------------------------
# Build 1: trench_stage.glb
# ---------------------------------------------------------------------------
def build_trench_stage(mat):
    root = bpy.data.objects.new("ROOT_TrenchStage", None)
    bpy.context.collection.objects.link(root)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    asphalt_uv = (0.04, 0.78, 0.76, 0.98)
    soil_dry_uv = (0.04, 0.02, 0.50, 0.74)
    soil_wet_uv = (0.56, 0.02, 0.98, 0.74)
    barrier_uv = (0.86, 0.78, 0.99, 0.98)

    # Outer street asphalt collar around 7.0m x 5.0m excavation pit (outer 9.6m x 7.6m, Z: -0.22 -> 0.00)
    add_uv_box(bm, uv, (0.0, 3.15, -0.11), (9.6, 1.30, 0.22), asphalt_uv, soil_dry_uv)
    add_uv_box(bm, uv, (0.0, -3.15, -0.11), (9.6, 1.30, 0.22), asphalt_uv, soil_dry_uv)
    add_uv_box(bm, uv, (-4.15, 0.0, -0.11), (1.30, 5.00, 0.22), asphalt_uv, soil_dry_uv)
    add_uv_box(bm, uv, (4.15, 0.0, -0.11), (1.30, 5.00, 0.22), asphalt_uv, soil_dry_uv)

    # Excavation Trench Walls (Back +Y wall has WET SEEPAGE stain near leaking water joint!, Left -X & Right +X walls; Front -Y open cutaway for camera!)
    add_uv_box(bm, uv, (0.0, 2.62, -2.35), (7.24, 0.24, 4.30), soil_dry_uv, soil_wet_uv)
    add_uv_box(bm, uv, (-3.62, 0.0, -2.35), (0.24, 5.00, 4.30), soil_dry_uv, soil_dry_uv)
    add_uv_box(bm, uv, (3.62, 0.0, -2.35), (0.24, 5.00, 4.30), soil_dry_uv, soil_dry_uv)
    # Trench Floor at Z = -4.50m (with wet seepage patch)
    add_uv_box(bm, uv, (0.0, 0.0, -4.58), (7.48, 5.24, 0.18), soil_wet_uv, soil_dry_uv)

    # Low front soil lip (-4.50 -> -3.95) so camera sees full subterranean cross-section cleanly
    add_uv_box(bm, uv, (0.0, -2.56, -4.25), (7.24, 0.18, 0.52), soil_dry_uv, soil_dry_uv)

    # Street-level safety excavation barriers along back & sides (Z: 0.00 -> 0.85)
    for bx in (-2.4, 0.0, 2.4):
        add_uv_box(bm, uv, (bx, 2.75, 0.58), (1.85, 0.08, 0.28), barrier_uv, barrier_uv)
        for leg_x in (bx - 0.82, bx + 0.82):
            add_uv_box(bm, uv, (leg_x, 2.75, 0.36), (0.07, 0.07, 0.72), barrier_uv, barrier_uv)
    for side_x in (-3.72, 3.72):
        add_uv_box(bm, uv, (side_x, 0.4, 0.58), (0.08, 2.20, 0.28), barrier_uv, barrier_uv)

    finalize_obj("SM_TrenchStage", bm, mat, parent=root)
    return root


# ---------------------------------------------------------------------------
# Build 2: utility_pipes.glb (Gas 805 + Storm 80402 + Sanitary Sewer 80401)
# ---------------------------------------------------------------------------
def build_utility_pipes(mat):
    root = bpy.data.objects.new("ROOT_UtilityPipes", None)
    bpy.context.collection.objects.link(root)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    gas_uv = (0.04, 0.78, 0.78, 0.97)
    hazard_uv = (0.83, 0.78, 0.98, 0.97)
    storm_blue_uv = (0.04, 0.53, 0.68, 0.73)
    concrete_uv = (0.74, 0.53, 0.98, 0.73)
    sewer_orange_uv = (0.04, 0.28, 0.72, 0.48)
    manhole_iron_uv = (0.77, 0.28, 0.98, 0.48)
    storm_water_uv = (0.04, 0.03, 0.46, 0.22)
    sewer_liquid_uv = (0.54, 0.03, 0.96, 0.22)

    # 1. SAFETY YELLOW GAS MAIN (80501, 8-inch Ø0.22m, Crown -1.10m -> Center Z = -1.21m, Blender Y = +1.55m -> glTF Z = -1.55m)
    add_cylinder_along_x(bm, uv, -3.55, 3.55, 1.55, -1.21, 1.55, -1.21, 0.115, 16, gas_uv)
    # Flanged Gas Shutoff Valve + Valve Stem & Yellow Handwheel at X = -1.85m
    add_cylinder_along_x(bm, uv, -2.02, -1.68, 1.55, -1.21, 1.55, -1.21, 0.185, 14, hazard_uv)
    add_uv_box(bm, uv, (-1.85, 1.55, -0.82), (0.12, 0.12, 0.62), gas_uv, gas_uv)
    add_uv_box(bm, uv, (-1.85, 1.55, -0.48), (0.42, 0.42, 0.07), hazard_uv, hazard_uv)
    # Buried Yellow Warning Tape ("注意瓦斯管線") above Gas Pipe at Z = -0.65m!
    add_uv_box(bm, uv, (0.35, 1.55, -0.65), (4.60, 0.26, 0.02), hazard_uv, gas_uv)

    # 2. CERULEAN BLUE STORM DRAIN BOX CULVERT (80402, 1.10m W x 0.90m H, Crown -2.05m -> Invert -2.95m, Blender Y = +0.10m)
    # Left & Right complete culvert sections, with a 2.8m front cutaway window X in [-1.20..+1.60] showing 62% cyan stormwater!
    add_uv_box(bm, uv, (-2.38, 0.10, -2.50), (2.36, 1.12, 0.92), storm_blue_uv, storm_blue_uv)
    add_uv_box(bm, uv, (2.58, 0.10, -2.50), (1.96, 1.12, 0.92), storm_blue_uv, storm_blue_uv)
    # Cutaway middle section (-1.20 .. +1.60): bottom slab, back wall, top crown slab (front wall open!)
    add_uv_box(bm, uv, (0.20, 0.10, -2.90), (2.82, 1.12, 0.12), concrete_uv, storm_blue_uv)
    add_uv_box(bm, uv, (0.20, 0.60, -2.50), (2.82, 0.12, 0.90), storm_blue_uv, concrete_uv)
    add_uv_box(bm, uv, (0.20, 0.10, -2.10), (2.82, 1.12, 0.12), storm_blue_uv, storm_blue_uv)
    # Simulated 62% Stormwater Liquid Volume inside cutaway culvert (height = 0.46m -> Z: -2.84 .. -2.38)
    add_uv_box(bm, uv, (0.20, 0.06, -2.61), (2.80, 0.94, 0.46), storm_water_uv, storm_water_uv)
    # Street Catch Basin Drop Shaft (`雨水集水井` at X = -2.55m, rising to Z = 0.00m with grate!)
    add_uv_box(bm, uv, (-2.55, 0.10, -1.02), (0.86, 0.86, 2.04), concrete_uv, storm_blue_uv)
    add_uv_box(bm, uv, (-2.55, 0.10, -0.02), (0.94, 0.94, 0.06), manhole_iron_uv, manhole_iron_uv)

    # 3. TERRACOTTA GRAVITY SANITARY SEWER (80401, Ø0.64m RCP, sloping -3.42m -> -3.64m Crown, Blender Y = -1.35m -> glTF Z = +1.35m)
    # Left closed pipe (-3.55 .. -1.10), Middle longitudinal bottom-cradle cutaway (-1.10 .. +1.70), Right into Sanitary Manhole (+2.45)
    add_cylinder_along_x(bm, uv, -3.55, -1.10, -1.35, -3.74, -1.35, -3.81, 0.32, 18, sewer_orange_uv)
    # Cutaway lower cradle (bottom 215 degrees so front-upper half is open to see flowing wastewater!)
    add_cylinder_along_x(bm, uv, -1.10, 1.75, -1.35, -3.81, -1.35, -3.90, 0.32, 14, sewer_orange_uv, angle_span=(-math.pi * 0.82, math.pi * 0.22))
    add_cylinder_along_x(bm, uv, 1.75, 2.55, -1.35, -3.90, -1.35, -3.93, 0.32, 18, sewer_orange_uv)
    # Simulated 38% Gravity Sanitary Liquid Ribbon inside cutaway sewer cradle!
    add_uv_box(bm, uv, (0.32, -1.35, -3.94), (2.84, 0.46, 0.16), sewer_liquid_uv, sewer_liquid_uv)

    # Cylindrical Concrete Sanitary Manhole Shaft (`汙水人孔陰井` at X = +2.65m, Z: -4.35 -> 0.00m + cast-iron manhole lid!)
    segs = 18
    mh_r = 0.62
    b_ring = [bm.verts.new((2.65 + math.cos(2 * math.pi * i / segs) * mh_r, -1.35 + math.sin(2 * math.pi * i / segs) * mh_r, -4.38)) for i in range(segs)]
    t_ring = [bm.verts.new((2.65 + math.cos(2 * math.pi * i / segs) * (mh_r * 0.82), -1.35 + math.sin(2 * math.pi * i / segs) * (mh_r * 0.82), -0.04)) for i in range(segs)]
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new([b_ring[i], b_ring[ni], t_ring[ni], t_ring[i]])
        for lp, p in zip(f.loops, [(0.75, 0.54), (0.96, 0.54), (0.96, 0.72), (0.75, 0.72)]):
            lp[uv].uv = p
    add_uv_box(bm, uv, (2.65, -1.35, -0.01), (1.06, 1.06, 0.06), manhole_iron_uv, sewer_orange_uv)

    finalize_obj("SM_UtilityPipes", bm, mat, parent=root, smooth=False)
    return root


# ---------------------------------------------------------------------------
# Build 3: water_leak_burst.glb (80301 Water Main + Animated Burst Jet & Puddle)
# ---------------------------------------------------------------------------
def build_water_leak_burst(mat_solid, mat_spray):
    root = bpy.data.objects.new("ROOT_WaterLeakBurst", None)
    bpy.context.collection.objects.link(root)

    # Cross-wise Ø0.32m Pressurized Cyan Water Main along Blender Y (-2.50 .. +2.55) at X = -0.55m, Z = -1.58m!
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    segs = 16
    r = 0.16
    r0 = [bm.verts.new((-0.55 + math.cos(2 * math.pi * i / segs) * r, -2.48, -1.58 + math.sin(2 * math.pi * i / segs) * r)) for i in range(segs)]
    r1 = [bm.verts.new((-0.55 + math.cos(2 * math.pi * i / segs) * r, 2.55, -1.58 + math.sin(2 * math.pi * i / segs) * r)) for i in range(segs)]
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new([r0[i], r1[i], r1[ni], r0[ni]])
        for lp, p in zip(f.loops, [(0.04, 0.55), (0.76, 0.55), (0.76, 0.95), (0.04, 0.95)]):
            lp[uv].uv = p
    # Ruptured Flange Collar at Y = +0.85m (glTF Z = -0.85m, right near wet north trench wall!)
    add_uv_box(bm, uv, (-0.55, 0.85, -1.58), (0.44, 0.24, 0.44), (0.82, 0.55, 0.98, 0.95))
    finalize_obj("SM_WaterMainPipe", bm, mat_solid, parent=root, smooth=True)

    # Animated Node 1: High-Pressure Gushing Water Jet (`Jet_Column` at (-0.55, 0.85, -1.42))
    bm_jet = bmesh.new()
    uv_jet = bm_jet.loops.layers.uv.new("UVMap")
    # Flaring fountain cone shooting up 1.65m from the cracked flange!
    j_segs = 12
    jb = [bm_jet.verts.new((math.cos(2 * math.pi * i / j_segs) * 0.05, math.sin(2 * math.pi * i / j_segs) * 0.05, 0.0)) for i in range(j_segs)]
    jm = [bm_jet.verts.new((math.cos(2 * math.pi * i / j_segs) * 0.16, math.sin(2 * math.pi * i / j_segs) * 0.16 + 0.08, 0.95)) for i in range(j_segs)]
    jt = [bm_jet.verts.new((math.cos(2 * math.pi * i / j_segs) * 0.38, math.sin(2 * math.pi * i / j_segs) * 0.38 + 0.18, 1.55)) for i in range(j_segs)]
    for ring_a, ring_b in [(jb, jm), (jm, jt)]:
        for i in range(j_segs):
            ni = (i + 1) % j_segs
            f = bm_jet.faces.new([ring_a[i], ring_a[ni], ring_b[ni], ring_b[i]])
            for lp, p in zip(f.loops, [(0.05, 0.04), (0.95, 0.04), (0.95, 0.46), (0.05, 0.46)]):
                lp[uv_jet].uv = p
    jet_obj = finalize_obj("Jet_Column", bm_jet, mat_spray, parent=root, loc=(-0.55, 0.85, -1.42), smooth=True)

    # Animated Node 2: Expanding Floor Seepage Puddle (`Seepage_Puddle` at (-0.55, 1.05, -4.46))
    bm_pud = bmesh.new()
    uv_pud = bm_pud.loops.layers.uv.new("UVMap")
    p_segs = 18
    pc = bm_pud.verts.new((0.0, 0.0, 0.02))
    pr = [bm_pud.verts.new((math.cos(2 * math.pi * i / p_segs) * 1.35, math.sin(2 * math.pi * i / p_segs) * 1.05, 0.01)) for i in range(p_segs)]
    for i in range(p_segs):
        ni = (i + 1) % p_segs
        f = bm_pud.faces.new([pc, pr[i], pr[ni]])
        for lp, p in zip(f.loops, [(0.50, 0.25), (0.10, 0.05), (0.90, 0.05)]):
            lp[uv_pud].uv = p
    pud_obj = finalize_obj("Seepage_Puddle", bm_pud, mat_spray, parent=root, loc=(-0.55, 1.05, -4.46), smooth=True)

    # Author 60-frame looping NLA / Action 'Leak_Burst_Loop' on root's children?
    # Note: in glTF, separate actions per object get merged if they share the same Action / NLA track name 'Leak_Burst_Loop'!
    scn = bpy.context.scene
    scn.frame_start = 1
    scn.frame_end = 60
    scn.render.fps = 30

    for obj, scale_fn in [
        (jet_obj, lambda k: (0.88 + 0.26 * math.sin(k * 4 * math.pi), 0.88 + 0.26 * math.cos(k * 4 * math.pi), 0.84 + 0.28 * math.sin(k * 6 * math.pi))),
        (pud_obj, lambda k: (0.92 + 0.14 * math.sin(k * 2 * math.pi), 0.92 + 0.14 * math.sin(k * 2 * math.pi), 1.0)),
    ]:
        obj.animation_data_create()
        act = bpy.data.actions.new(name=f"Act_{obj.name}")
        obj.animation_data.action = act
        for fr in range(1, 61, 5):
            k = (fr - 1) / 59.0
            obj.scale = scale_fn(k)
            obj.rotation_euler = Euler((0.0, 0.0, k * 2 * math.pi if obj == jet_obj else 0.0), "XYZ")
            obj.keyframe_insert(data_path="scale", frame=fr)
            obj.keyframe_insert(data_path="rotation_euler", frame=fr)
        # Push to NLA track with identical name 'Leak_Burst_Loop' so glTF exports one unified clip named 'Leak_Burst_Loop'!
        track = obj.animation_data.nla_tracks.new()
        track.name = "Leak_Burst_Loop"
        strip = track.strips.new("Leak_Burst_Loop", 1, act)
        strip.name = "Leak_Burst_Loop"
        obj.animation_data.action = None

    return root


def main():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)

    tex = build_textures()
    mat_trench = make_mat("MAT_Pipe1_Trench", tex["trench"], roughness=0.86, metallic=0.02)
    mat_pipes = make_mat("MAT_Pipe1_Utilities", tex["pipes"], roughness=0.38, metallic=0.18)
    mat_wmain = make_mat("MAT_Pipe1_WaterMain", tex["burst"], roughness=0.30, metallic=0.28)
    mat_spray = make_mat("MAT_Pipe1_BurstSpray", tex["burst"], roughness=0.12, metallic=0.05, blend=True, emission=0.32)

    r_trench = build_trench_stage(mat_trench)
    export_glb(r_trench, OUT_DIR / "trench_stage.glb", export_anims=False)

    r_pipes = build_utility_pipes(mat_pipes)
    export_glb(r_pipes, OUT_DIR / "utility_pipes.glb", export_anims=False)

    r_burst = build_water_leak_burst(mat_wmain, mat_spray)
    export_glb(r_burst, OUT_DIR / "water_leak_burst.glb", export_anims=True)

    summary = {
        f: (OUT_DIR / f).stat().st_size
        for f in ("trench_stage.glb", "utility_pipes.glb", "water_leak_burst.glb")
    }
    print(json.dumps(summary, indent=2))


main()
