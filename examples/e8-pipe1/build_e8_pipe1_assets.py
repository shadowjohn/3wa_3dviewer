"""
Build E8-PIPE1 Synthetic Underground Pipeline, Realistic 72m x 46m Streetscape,
High-Metallic PBR Openable Taiwan Storm Drain Grates, Double-Leaf Rectangular Vault Cover,
Round Manhole Cover & Interior Climb Ladders via Blender 5.3 MCP (localhost:9877).
"""

import json
import math
import struct
import zlib
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler

OUT_DIR = Path(r"D:\mytools\3wa_3dviewer\examples\e8-pipe1")
TEX_DIR = OUT_DIR / "textures"
OUT_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)


def purge_all_blender_data():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block_col in (
        bpy.data.meshes,
        bpy.data.materials,
        bpy.data.actions,
        bpy.data.images,
    ):
        for item in list(block_col):
            block_col.remove(item)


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
    # 1. Trench Strata, Multi-Lane Urban Asphalt, Sidewalk Pavers & Seepage Stain Atlas (768x768)
    def trench_px(u, v, x, y):
        n_fine = (hash2d(x, y) - 0.5) * 16.0
        n_coarse = (hash2d(x // 4, y // 4) - 0.5) * 14.0
        n = n_fine * 0.65 + n_coarse * 0.55

        if v >= 0.74:
            if u >= 0.85:
                stripe = ((x + y) // 16) % 2 == 0
                return (244, 104, 22, 255) if stripe else (246, 248, 250, 255)
            if u >= 0.74:
                if v >= 0.89:
                    in_slot_row = (0.912 <= v <= 0.936) or (0.952 <= v <= 0.976)
                    in_slot_col = (x % 9 < 3) and (0.755 <= u <= 0.835)
                    if in_slot_row and in_slot_col:
                        return (26, 29, 33, 255)
                    return (154 + n * 0.5, 156 + n * 0.5, 158 + n * 0.5, 255)
                return (168 + n * 0.55, 171 + n * 0.55, 174 + n * 0.55, 255)
            if u >= 0.50:
                if v >= 0.945:
                    bump = ((x % 8 in (2, 3, 4)) and (y % 8 in (2, 3, 4)))
                    yb = 14 if bump else 0
                    return (236 + yb, 186 + yb, 26, 255)
                row = y // 14
                ox = (row % 2) * 11
                joint = ((x + ox) % 22 < 2) or (y % 14 < 2)
                if joint:
                    return (92 + n * 0.3, 94 + n * 0.3, 98 + n * 0.3, 255)
                tile_hash = hash2d((x + ox) // 22, row)
                if tile_hash > 0.62:
                    return (152 + n * 0.45, 118 + n * 0.4, 104 + n * 0.35, 255)
                elif tile_hash > 0.25:
                    return (138 + n * 0.45, 141 + n * 0.45, 145 + n * 0.45, 255)
                else:
                    return (124 + n * 0.45, 128 + n * 0.45, 134 + n * 0.45, 255)

            rut = math.exp(-((v - 0.815) / 0.028) ** 2) + math.exp(-((v - 0.920) / 0.028) ** 2)
            base_c = 58.0 - 7.5 * rut + n * 0.72
            if 0.962 <= v <= 0.970 or 0.978 <= v <= 0.986:
                return (234 + n * 0.3, 182 + n * 0.3, 28, 255)
            if 0.756 <= v <= 0.766:
                return (232 + n * 0.3, 235 + n * 0.3, 238 + n * 0.3, 255)
            if 0.866 <= v <= 0.878 and ((x // 34) % 2 == 0):
                return (236 + n * 0.3, 239 + n * 0.3, 242 + n * 0.3, 255)
            return (base_c, base_c + 3.0, base_c + 7.5, 255)
        else:
            dv = v / 0.74
            if dv > 0.90:
                base = (88 + n, 90 + n, 95 + n)
            elif dv > 0.52:
                base = (146 + n, 112 + n * 0.8, 78 + n * 0.6)
            else:
                base = (102 + n * 0.8, 76 + n * 0.7, 56 + n * 0.6)

            if u >= 0.55:
                su = (u - 0.55) / 0.45
                dist = math.hypot((su - 0.5) * 1.5, (dv - 0.52) * 1.35)
                wet = max(0.0, min(1.0, 1.15 - dist * 1.45 + (hash2d(x // 5, y // 5) - 0.5) * 0.25))
                r = base[0] * (1.0 - 0.58 * wet) + 26 * (0.30 * wet)
                g = base[1] * (1.0 - 0.52 * wet) + 74 * (0.30 * wet)
                b = base[2] * (1.0 - 0.42 * wet) + 98 * (0.30 * wet)
                return (r, g, b, 255)
            return (base[0], base[1], base[2], 255)

    # 2. Utility Pipes, Climb Ladder Safety Yellow/Orange & Liquid Atlas (512x512)
    def pipes_px(u, v, x, y):
        n = (hash2d(x // 3, y // 3) - 0.5) * 14.0
        rib = math.sin(u * math.pi * 24.0) * 8.0
        if v >= 0.75:
            if u > 0.82:
                st = ((x + y) // 10) % 2 == 0
                return (245, 196, 24, 255) if st else (28, 30, 34, 255)
            if u > 0.62:
                knurl = 14 if ((x + y) % 6 < 3) else -6
                return (252, 182 + knurl, 16, 255)
            return (242 + n * 0.5, 188 + n * 0.5, 24, 255)
        elif v >= 0.50:
            if u > 0.86:
                return (56 + n * 0.6, 60 + n * 0.6, 66 + n * 0.6, 255)
            if u > 0.70:
                return (152 + n + rib * 0.4, 158 + n + rib * 0.4, 164 + n + rib * 0.4, 255)
            return (30 + n * 0.5, 126 + n * 0.5 + rib * 0.4, 198 + n * 0.5, 255)
        elif v >= 0.25:
            if u > 0.74:
                return (152 + n * 0.7, 158 + n * 0.7, 166 + n * 0.7, 255)
            return (192 + n * 0.6 + rib, 86 + n * 0.5 + rib * 0.5, 38 + n * 0.4, 255)
        else:
            wave = math.sin(u * 28.0 + math.sin(v * 18.0) * 2.0) * 16.0
            if u < 0.50:
                return (24 + wave * 0.6, 188 + wave, 226 + wave * 0.8, 232)
            else:
                return (118 + wave * 0.6, 86 + wave * 0.5, 42 + wave * 0.3, 242)

    # 3. High-Metallic Galvanized / Ductile Iron Storm Grate PBR Maps (256x256)
    def grate_color_px(u, v, x, y):
        brush = math.sin(x * 0.85 + hash2d(x, y // 6) * 2.5) * 9.0
        patina = max(0.0, hash2d(x // 8, y // 8) - 0.74) * 2.2
        r = (194 + brush) * (1 - patina) + 148 * patina
        g = (202 + brush) * (1 - patina) + 112 * patina
        b = (212 + brush) * (1 - patina) + 78 * patina
        return (r, g, b, 255)

    def grate_orm_px(u, v, x, y):
        # R=AO(255), G=Roughness(54 -> 0.21 shiny brushed steel!), B=Metallic(238 -> 0.93 true metal!)
        patina = max(0.0, hash2d(x // 8, y // 8) - 0.74) * 2.2
        rough = 54 + int(patina * 95)
        metal = 238 - int(patina * 55)
        return (245, rough, metal, 255)

    # 4. High-Metallic Taiwanese Rectangular Embossed Diamond-Lug Vault Cover PBR Maps (384x384)
    #    Single-leaf UV layout [0..1]x[0..1] with heavy brushed steel rim, raised diamond checker tread, and keyhole slot!
    def rect_vault_height(x, y, w=384, h=384):
        u, v = (x + 0.5) / w, (y + 0.5) / h
        # Outer polished steel border frame
        if u < 0.065 or u > 0.935 or v < 0.055 or v > 0.945:
            return 0.88
        # Inner bevel groove
        if u < 0.095 or u > 0.905 or v < 0.085 or v > 0.915:
            return 0.15
        # Pry-bar keyhole slot near center-inner edge (u in [0.76, 0.84], v in [0.44, 0.56])
        if 0.75 <= u <= 0.84 and 0.43 <= v <= 0.57:
            if 0.77 <= u <= 0.82 and 0.45 <= v <= 0.55:
                return 0.0  # Deep dark keyhole
            return 0.95     # Raised collar around keyhole
        # Embossed Taiwanese diamond / checker anti-slip lugs!
        gx = (x % 24) - 12
        gy = (y % 24) - 12
        d_diamond = abs(gx) * 0.9 + abs(gy) * 0.9
        if d_diamond < 6.2:
            return 0.96
        elif d_diamond < 8.4:
            return 0.55
        return 0.25

    def rect_vault_color_px(u, v, x, y):
        h_val = rect_vault_height(x, y)
        grain = (hash2d(x, y) - 0.5) * 10.0
        if h_val < 0.05:
            return (18, 20, 24, 255)
        if h_val > 0.80:
            # Polished worn silver-steel top lugs & frame rim!
            return (206 + grain, 214 + grain, 224 + grain, 255)
        if h_val < 0.20:
            return (72 + grain * 0.5, 76 + grain * 0.5, 82 + grain * 0.5, 255)
        # Cast-iron / gunmetal recessed deck with subtle warm oxide
        ox = max(0.0, hash2d(x // 7, y // 7) - 0.65) * 28.0
        return (116 + ox + grain * 0.6, 118 + ox * 0.5 + grain * 0.6, 124 + grain * 0.6, 255)

    def rect_vault_orm_px(u, v, x, y):
        h_val = rect_vault_height(x, y)
        if h_val > 0.80:
            return (255, 48, 242, 255)   # Roughness=0.19, Metallic=0.95 (bright gleaming metal lugs!)
        if h_val < 0.20:
            return (175, 165, 150, 255)
        return (225, 118, 208, 255)      # Roughness=0.46, Metallic=0.82

    def rect_vault_norm_px(u, v, x, y):
        hl = rect_vault_height(max(0, x - 1), y)
        hr = rect_vault_height(min(383, x + 1), y)
        hd = rect_vault_height(x, max(0, y - 1))
        hu = rect_vault_height(x, min(383, y + 1))
        nx = (hl - hr) * 2.4
        ny = (hu - hd) * 2.4
        nz = 1.0
        inv = 1.0 / math.hypot(nx, ny, nz)
        return (int((nx * inv * 0.5 + 0.5) * 255), int((ny * inv * 0.5 + 0.5) * 255), int((nz * inv * 0.5 + 0.5) * 255), 255)

    # 5. Round Spiderweb Cast-Iron Manhole Cover Metallic PBR Maps (384x384)
    def round_mh_height(x, y, w=384, h=384):
        cx, cy = (x + 0.5) / w - 0.5, (y + 0.5) / h - 0.5
        r = math.hypot(cx, cy) * 2.0
        if r > 0.98:
            return 0.2
        if r > 0.90:
            return 0.92  # Outer polished cast-iron rim
        if r > 0.85:
            return 0.12  # Rim seat groove
        # Pry slots on left/right
        if 0.70 < abs(cx * 2.0) < 0.82 and abs(cy * 2.0) < 0.08:
            return 0.0
        # Concentric rings + 16 spiderweb radial ribs + center badge!
        if r < 0.18:
            return 0.90
        ring = any(abs(r - rr) < 0.024 for rr in (0.32, 0.50, 0.68, 0.82))
        ang = (math.atan2(cy, cx) + math.pi) / (2 * math.pi)
        spoke = abs((ang * 16.0) - round(ang * 16.0)) < (0.018 / max(0.22, r))
        return 0.94 if (ring or spoke) else 0.26

    def round_mh_color_px(u, v, x, y):
        hv = round_mh_height(x, y)
        grain = (hash2d(x, y) - 0.5) * 10.0
        if hv < 0.05:
            return (18, 20, 22, 255)
        if hv > 0.80:
            return (198 + grain, 204 + grain, 212 + grain, 255)  # Gleaming worn iron ribs!
        rust = max(0.0, hash2d(x // 6, y // 6) - 0.56) * 42.0
        return (94 + rust + grain * 0.5, 92 + rust * 0.55 + grain * 0.5, 94 + grain * 0.5, 255)

    def round_mh_orm_px(u, v, x, y):
        hv = round_mh_height(x, y)
        if hv > 0.80:
            return (255, 52, 238, 255)   # Roughness=0.20, Metallic=0.93!
        return (215, 140, 185, 255)

    def round_mh_norm_px(u, v, x, y):
        hl = round_mh_height(max(0, x - 1), y)
        hr = round_mh_height(min(383, x + 1), y)
        hd = round_mh_height(x, max(0, y - 1))
        hu = round_mh_height(x, min(383, y + 1))
        nx, ny, nz = (hl - hr) * 2.4, (hu - hd) * 2.4, 1.0
        inv = 1.0 / math.hypot(nx, ny, nz)
        return (int((nx * inv * 0.5 + 0.5) * 255), int((ny * inv * 0.5 + 0.5) * 255), int((nz * inv * 0.5 + 0.5) * 255), 255)

    # 6. Water Main Cyan & Burst Spray / Foam Atlas (256x256)
    def burst_px(u, v, x, y):
        if v >= 0.50:
            if u > 0.80:
                return (52, 62, 72, 255)
            return (10, 168, 196, 255)
        streak = 0.65 + 0.35 * math.sin(u * 36.0 + hash2d(x // 2, y // 4) * 4.0)
        return (165 + 88 * streak, 232 + 22 * streak, 252, 228)

    return {
        "trench": write_png_rgba(TEX_DIR / "trench_strata_atlas.png", 768, 768, trench_px),
        "pipes": write_png_rgba(TEX_DIR / "utility_pipes_atlas.png", 512, 512, pipes_px),
        "grate_col": write_png_rgba(TEX_DIR / "metal_grate_color.png", 256, 256, grate_color_px),
        "grate_orm": write_png_rgba(TEX_DIR / "metal_grate_orm.png", 256, 256, grate_orm_px),
        "rv_col": write_png_rgba(TEX_DIR / "rect_vault_color.png", 384, 384, rect_vault_color_px),
        "rv_orm": write_png_rgba(TEX_DIR / "rect_vault_orm.png", 384, 384, rect_vault_orm_px),
        "rv_nrm": write_png_rgba(TEX_DIR / "rect_vault_normal.png", 384, 384, rect_vault_norm_px),
        "mh_col": write_png_rgba(TEX_DIR / "round_manhole_color.png", 384, 384, round_mh_color_px),
        "mh_orm": write_png_rgba(TEX_DIR / "round_manhole_orm.png", 384, 384, round_mh_orm_px),
        "mh_nrm": write_png_rgba(TEX_DIR / "round_manhole_normal.png", 384, 384, round_mh_norm_px),
        "burst": write_png_rgba(TEX_DIR / "water_burst_atlas.png", 256, 256, burst_px),
    }


def make_mat(name: str, png_path: Path, roughness=0.45, metallic=0.10, blend=False, emission=0.0, orm_path: Path = None, normal_path: Path = None):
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
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if orm_path is not None:
        tex_orm = nt.nodes.new("ShaderNodeTexImage")
        img_orm = bpy.data.images.load(str(orm_path), check_existing=True)
        img_orm.colorspace_settings.name = "Non-Color"
        img_orm.pack()
        tex_orm.image = img_orm
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    else:
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic

    if normal_path is not None:
        tex_nrm = nt.nodes.new("ShaderNodeTexImage")
        img_nrm = bpy.data.images.load(str(normal_path), check_existing=True)
        img_nrm.colorspace_settings.name = "Non-Color"
        img_nrm.pack()
        tex_nrm.image = img_nrm
        nrm_node = nt.nodes.new("ShaderNodeNormalMap")
        nrm_node.inputs["Strength"].default_value = 1.15
        nt.links.new(tex_nrm.outputs["Color"], nrm_node.inputs["Color"])
        nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    if blend:
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    if emission > 0 and "Emission Color" in bsdf.inputs:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def add_uv_box(bm, uv, center, size, top_uv, side_uv=None, mat_idx=0):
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
        f.material_index = mat_idx
        for lp, p in zip(f.loops, [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]):
            lp[uv].uv = p


def subtract_holes_2d(rect, holes):
    pieces = [rect]
    for hx0, hy0, hx1, hy1 in holes:
        next_pieces = []
        for x0, y0, x1, y1 in pieces:
            if x1 <= hx0 + 1e-4 or x0 >= hx1 - 1e-4 or y1 <= hy0 + 1e-4 or y0 >= hy1 - 1e-4:
                next_pieces.append((x0, y0, x1, y1))
                continue
            if y0 < hy0 - 1e-4:
                next_pieces.append((x0, y0, x1, hy0))
            if y1 > hy1 + 1e-4:
                next_pieces.append((x0, hy1, x1, y1))
            ym0, ym1 = max(y0, hy0), min(y1, hy1)
            if ym1 > ym0 + 1e-4:
                if x0 < hx0 - 1e-4:
                    next_pieces.append((x0, ym0, hx0, ym1))
                if x1 > hx1 + 1e-4:
                    next_pieces.append((hx1, ym0, x1, ym1))
        pieces = next_pieces
    return pieces


def add_tiled_slab_grid(bm, uv, x0, x1, y0, y1, z_top, thickness, step_x, uv_rect, side_uv, holes=None, flip_v=False):
    u0, v0, u1, v1 = uv_rect
    if flip_v:
        v0, v1 = v1, v0
    nx = max(1, round((x1 - x0) / step_x))
    dx = (x1 - x0) / nx
    cz = z_top - thickness * 0.5
    hole_list = holes or []
    for ix in range(nx):
        sx0 = x0 + ix * dx
        sx1 = sx0 + dx
        for px0, py0, px1, py1 in subtract_holes_2d((sx0, y0, sx1, y1), hole_list):
            ua = u0 + (u1 - u0) * ((px0 - sx0) / dx)
            ub = u0 + (u1 - u0) * ((px1 - sx0) / dx)
            va = v0 + (v1 - v0) * ((py0 - y0) / (y1 - y0))
            vb = v0 + (v1 - v0) * ((py1 - y0) / (y1 - y0))
            add_uv_box(bm, uv, ((px0 + px1) * 0.5, (py0 + py1) * 0.5, cz), (px1 - px0, py1 - py0, thickness), (ua, va, ub, vb), side_uv)


def add_3d_slotted_grate_in_place(bm, uv, cx, cy, z_top, length_x, width_y, height_z, n_bars, iron_uv, mat_idx=0, well_mat_idx=None, well_uv=None):
    ft = 0.028
    cz = z_top - height_z * 0.5
    if well_mat_idx is not None and well_uv is not None:
        add_uv_box(bm, uv, (cx, cy, z_top - height_z - 0.008), (length_x - 0.01, width_y - 0.01, 0.012), well_uv, well_uv, well_mat_idx)
    add_uv_box(bm, uv, (cx, cy - width_y * 0.5 + ft * 0.5, cz), (length_x, ft, height_z), iron_uv, iron_uv, mat_idx)
    add_uv_box(bm, uv, (cx, cy + width_y * 0.5 - ft * 0.5, cz), (length_x, ft, height_z), iron_uv, iron_uv, mat_idx)
    add_uv_box(bm, uv, (cx - length_x * 0.5 + ft * 0.5, cy, cz), (ft, width_y - 2 * ft, height_z), iron_uv, iron_uv, mat_idx)
    add_uv_box(bm, uv, (cx + length_x * 0.5 - ft * 0.5, cy, cz), (ft, width_y - 2 * ft, height_z), iron_uv, iron_uv, mat_idx)
    inner_l = length_x - 2 * ft
    inner_w = width_y - 2 * ft
    for i in range(n_bars):
        bx = cx - inner_l * 0.5 + (i + 0.5) * (inner_l / n_bars)
        add_uv_box(bm, uv, (bx, cy, z_top - height_z * 0.36), (0.017, inner_w, height_z * 0.72), iron_uv, iron_uv, mat_idx)
    for ty in (-inner_w * 0.24, inner_w * 0.24):
        add_uv_box(bm, uv, (cx, cy + ty, z_top - height_z * 0.52), (inner_l, 0.014, height_z * 0.45), iron_uv, iron_uv, mat_idx)


def add_climb_ladder_rungs(bm, uv, wall_x, wall_y, z_top_first, z_bottom_last, step_dz, rung_width, protrude_dy, rung_uv):
    z = z_top_first
    half_w = rung_width * 0.5
    bar_t = 0.026
    while z >= z_bottom_last - 1e-4:
        leg_cy = wall_y + protrude_dy * 0.5
        leg_len = abs(protrude_dy)
        for sx in (-half_w, half_w):
            add_uv_box(bm, uv, (wall_x + sx, leg_cy, z), (bar_t, leg_len, bar_t), rung_uv, rung_uv)
            add_uv_box(bm, uv, (wall_x + sx, wall_y + protrude_dy * 0.06, z), (0.055, 0.02, 0.055), rung_uv, rung_uv)
        front_y = wall_y + protrude_dy
        add_uv_box(bm, uv, (wall_x, front_y, z), (rung_width + bar_t, bar_t * 1.25, bar_t * 1.15), rung_uv, rung_uv)
        for stop_x in (-half_w + 0.01, half_w - 0.01):
            add_uv_box(bm, uv, (wall_x + stop_x, front_y, z + 0.022), (0.024, bar_t * 1.25, 0.024), rung_uv, rung_uv)
        z -= step_dz


def add_cone(bm, uv, cx, cy, z_base, r_bot, r_top, height, segs, uv_rect):
    u0, v0, u1, v1 = uv_rect
    b_ring = [bm.verts.new((cx + math.cos(2 * math.pi * i / segs) * r_bot, cy + math.sin(2 * math.pi * i / segs) * r_bot, z_base)) for i in range(segs)]
    t_ring = [bm.verts.new((cx + math.cos(2 * math.pi * i / segs) * r_top, cy + math.sin(2 * math.pi * i / segs) * r_top, z_base + height)) for i in range(segs)]
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new([b_ring[i], b_ring[ni], t_ring[ni], t_ring[i]])
        for lp, p in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
            lp[uv].uv = p


def add_disc(bm, uv, cx, cy, cz, radius, thickness, segs, top_uv, side_uv, mat_idx=0):
    u0, v0, u1, v1 = top_uv
    uc, vc = (u0 + u1) * 0.5, (v0 + v1) * 0.5
    ur, vr = (u1 - u0) * 0.5, (v1 - v0) * 0.5
    su0, sv0, su1, sv1 = side_uv
    z0, z1 = cz - thickness * 0.5, cz + thickness * 0.5
    top_c = bm.verts.new((cx, cy, z1))
    bot_c = bm.verts.new((cx, cy, z0))
    t_ring = [bm.verts.new((cx + math.cos(2 * math.pi * i / segs) * radius, cy + math.sin(2 * math.pi * i / segs) * radius, z1)) for i in range(segs)]
    b_ring = [bm.verts.new((cx + math.cos(2 * math.pi * i / segs) * radius, cy + math.sin(2 * math.pi * i / segs) * radius, z0)) for i in range(segs)]
    for i in range(segs):
        ni = (i + 1) % segs
        a0, a1 = 2 * math.pi * i / segs, 2 * math.pi * ni / segs
        ft = bm.faces.new([top_c, t_ring[i], t_ring[ni]])
        ft.material_index = mat_idx
        for lp, p in zip(ft.loops, [(uc, vc), (uc + math.cos(a0) * ur, vc + math.sin(a0) * vr), (uc + math.cos(a1) * ur, vc + math.sin(a1) * vr)]):
            lp[uv].uv = p
        fb = bm.faces.new([bot_c, b_ring[ni], b_ring[i]])
        fb.material_index = mat_idx
        for lp, p in zip(fb.loops, [(uc, vc), (uc + math.cos(a1) * ur, vc + math.sin(a1) * vr), (uc + math.cos(a0) * ur, vc + math.sin(a0) * vr)]):
            lp[uv].uv = p
        fs = bm.faces.new([b_ring[i], b_ring[ni], t_ring[ni], t_ring[i]])
        fs.material_index = mat_idx
        for lp, p in zip(fs.loops, [(su0, sv0), (su1, sv0), (su1, sv1), (su0, sv1)]):
            lp[uv].uv = p


def add_cylinder_along_x(bm, uv, x0, x1, cy0, cz0, cy1, cz1, radius, segs, uv_rect, angle_span=None):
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

    cnt = segs
    for i in range(cnt):
        ni = (i + 1) % len(angs) if closed else i + 1
        f = bm.faces.new([r0[i], r1[i], r1[ni], r0[ni]])
        va = v0 + (v1 - v0) * (i / cnt)
        vb = v0 + (v1 - v0) * ((i + 1) / cnt)
        for lp, p in zip(f.loops, [(u0, va), (u1, va), (u1, vb), (u0, vb)]):
            lp[uv].uv = p


def add_pipe_between(bm, uv, p0, p1, radius, segs, uv_rect):
    """Round pipe between two arbitrary Blender-space points (used for elbows / connectors)."""
    from mathutils import Vector
    a, b = Vector(p0), Vector(p1)
    axis = (b - a).normalized()
    helper = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((1, 0, 0))
    n1 = axis.cross(helper).normalized()
    n2 = axis.cross(n1).normalized()
    u0, v0, u1, v1 = uv_rect
    ra, rb = [], []
    for i in range(segs):
        ang = 2 * math.pi * i / segs
        off = n1 * (math.cos(ang) * radius) + n2 * (math.sin(ang) * radius)
        ra.append(bm.verts.new(a + off))
        rb.append(bm.verts.new(b + off))
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new([ra[i], rb[i], rb[ni], ra[ni]])
        va, vb = v0 + (v1 - v0) * i / segs, v0 + (v1 - v0) * (i + 1) / segs
        for lp, p in zip(f.loops, [(u0, va), (u1, va), (u1, vb), (u0, vb)]):
            lp[uv].uv = p


def finalize_obj(name: str, bm, mats, parent=None, loc=(0.0, 0.0, 0.0), smooth=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    for m in (mats if isinstance(mats, (list, tuple)) else [mats]):
        me.materials.append(m)
    obj = bpy.data.objects.new(name, me)
    obj.location = loc
    bpy.context.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def export_glb(root_obj, out_path: Path, export_anims=False, merged_anim_name="Leak_Burst_Loop"):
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
        export_nla_strips_merged_animation_name=merged_anim_name,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )


# ---------------------------------------------------------------------------
# Build 1: trench_stage.glb (72m x 46m Realistic Urban Street + Metallic Grates & Rect Vaults)
# ---------------------------------------------------------------------------
def build_trench_stage(mat_trench, mat_manhole, mat_grate, mat_rect_vault):
    root = bpy.data.objects.new("ROOT_TrenchStage", None)
    bpy.context.collection.objects.link(root)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    asphalt_half_uv = (0.02, 0.750, 0.48, 0.990)
    paver_tile_uv = (0.51, 0.748, 0.73, 0.935)
    tactile_uv = (0.51, 0.946, 0.73, 0.992)
    curb_concrete_uv = (0.75, 0.752, 0.84, 0.880)
    gutter_slab_uv = (0.75, 0.895, 0.84, 0.990)
    barrier_uv = (0.86, 0.800, 0.99, 0.990)
    soil_dry_uv = (0.04, 0.02, 0.50, 0.73)
    soil_wet_uv = (0.56, 0.02, 0.98, 0.73)
    full_uv = (0.0, 0.0, 1.0, 1.0)

    # Three openings in the asphalt roadway:
    #   1) Central 7.0m x 5.0m excavation pit: [-3.50, -2.50, +3.50, +2.50]
    #   2) West curbside twin storm-drain inspection pit: [-5.25, +1.35, -3.85, +2.05]
    #   3) East double-leaf rectangular metallic utility vault pit: [+3.92, +1.24, +5.38, +2.16]
    road_holes = [
        (-3.50, -2.50, 3.50, 2.50),
        (-5.25, 1.35, -3.85, 2.05),
        (3.92, 1.24, 5.38, 2.16),
    ]

    # 1. EXPANSIVE 4-LANE ASPHALT ROADWAY: X in [-36.0, +36.0], Y in [-9.20, +9.20]
    add_tiled_slab_grid(bm, uv, -36.0, 36.0, -9.20, 3.10, 0.00, 0.22, 6.0, asphalt_half_uv, soil_dry_uv, holes=road_holes, flip_v=False)
    add_tiled_slab_grid(bm, uv, -36.0, 36.0, 3.10, 9.20, 0.00, 0.22, 6.0, asphalt_half_uv, soil_dry_uv, holes=None, flip_v=True)

    # 2. PAINTED ZEBRA CROSSWALKS & STOP LINES
    for cw_x in (-15.2, 15.2):
        for cy in [y * 0.95 for y in range(-8, 9)]:
            add_uv_box(bm, uv, (cw_x, cy, 0.005), (3.6, 0.44, 0.010), (0.865, 0.955, 0.895, 0.985), curb_concrete_uv, mat_idx=0)
        stop_x = -11.8 if cw_x < 0 else 11.8
        add_uv_box(bm, uv, (stop_x, -2.8, 0.005), (0.38, 10.8, 0.010), (0.865, 0.955, 0.895, 0.985), curb_concrete_uv, mat_idx=0)

    # 3. CONTINUOUS TC-S1 CURBSIDE PRECAST GUTTER SLABS + HIGH-METALLIC 3D SLOTTED STORM GRATES!
    for gy in (-8.94, 8.94):
        for gx in [x * 1.0 for x in range(-35, 36)]:
            if abs(abs(gx) - 15.2) < 2.2:
                continue
            if int(round(gx)) % 5 == 0:
                add_3d_slotted_grate_in_place(bm, uv, gx, gy, 0.018, 0.84, 0.42, 0.026, 11, full_uv, mat_idx=2, well_mat_idx=0, well_uv=(0.76, 0.915, 0.78, 0.93))
            else:
                add_uv_box(bm, uv, (gx, gy, 0.010), (0.97, 0.42, 0.022), gutter_slab_uv, curb_concrete_uv, mat_idx=0)

    # 4. METALLIC ROUND MANHOLE COVERS & METALLIC RECTANGULAR DOUBLE-LEAF HANDHOLE VAULT COVERS along outer street & sidewalks!
    for mhx, mhy in [(-22.0, -1.35), (-10.2, -1.35), (10.5, -1.35), (22.0, -1.35), (-18.0, 5.4), (16.5, 5.4)]:
        add_disc(bm, uv, mhx, mhy, 0.013, 0.44, 0.024, 20, full_uv, (0.02, 0.02, 0.12, 0.12), mat_idx=1)

    for rvx, rvy, rvz in [
        (-8.6, 5.8, 0.014), (8.8, 5.8, 0.014),
        (-13.5, 10.1, 0.148), (13.5, 10.1, 0.148),
        (-6.2, -10.1, 0.148), (6.2, -10.1, 0.148),
    ]:
        # Double-leaf rectangular metallic utility vault cover (`矩形雙扇金屬井蓋`, mat_idx=3)
        add_uv_box(bm, uv, (rvx - 0.34, rvy, rvz), (0.66, 0.82, 0.024), full_uv, (0.01, 0.01, 0.06, 0.06), mat_idx=3)
        add_uv_box(bm, uv, (rvx + 0.34, rvy, rvz), (0.66, 0.82, 0.024), (1.0, 0.0, 0.0, 1.0), (0.01, 0.01, 0.06, 0.06), mat_idx=3)

    # 5. RAISED CONCRETE CURBS (+0.14m) & BRICK-TILED SIDEWALKS + YELLOW TACTILE STRIPS + PLANTERS
    for sign in (-1.0, 1.0):
        curb_y = sign * 9.34
        add_tiled_slab_grid(bm, uv, -36.0, 36.0, curb_y - 0.14, curb_y + 0.14, 0.14, 0.24, 6.0, curb_concrete_uv, curb_concrete_uv)
        y_a, y_b = sorted((sign * 9.48, sign * 10.65))
        add_tiled_slab_grid(bm, uv, -36.0, 36.0, y_a, y_b, 0.135, 0.23, 4.5, paver_tile_uv, curb_concrete_uv)
        yt_a, yt_b = sorted((sign * 10.65, sign * 11.07))
        add_tiled_slab_grid(bm, uv, -36.0, 36.0, yt_a, yt_b, 0.142, 0.23, 3.0, tactile_uv, curb_concrete_uv)
        yo_a, yo_b = sorted((sign * 11.07, sign * 19.50))
        add_tiled_slab_grid(bm, uv, -36.0, 36.0, yo_a, yo_b, 0.135, 0.23, 5.0, paver_tile_uv, curb_concrete_uv)
        yb_a, yb_b = sorted((sign * 19.50, sign * 23.00))
        add_tiled_slab_grid(bm, uv, -36.0, 36.0, yb_a, yb_b, 0.20, 0.30, 6.0, curb_concrete_uv, curb_concrete_uv)

        for px in (-27.0, -18.5, -9.8, 9.8, 18.5, 27.0):
            py = sign * 12.8
            add_uv_box(bm, uv, (px, py, 0.24), (2.60, 1.35, 0.22), curb_concrete_uv, curb_concrete_uv)
            add_uv_box(bm, uv, (px, py, 0.31), (2.24, 0.98, 0.10), soil_dry_uv, soil_dry_uv)

    # 6. EXCAVATION TRENCH SUBSURFACE WALLS & FLOOR
    add_uv_box(bm, uv, (0.0, 2.62, -2.35), (7.24, 0.24, 4.30), soil_dry_uv, soil_wet_uv)
    add_uv_box(bm, uv, (-3.62, 0.0, -2.35), (0.24, 5.00, 4.30), soil_dry_uv, soil_dry_uv)
    add_uv_box(bm, uv, (3.62, 0.0, -2.35), (0.24, 5.00, 4.30), soil_dry_uv, soil_dry_uv)
    add_uv_box(bm, uv, (0.0, 0.0, -4.58), (7.48, 5.24, 0.18), soil_wet_uv, soil_dry_uv)
    add_uv_box(bm, uv, (0.0, -2.56, -4.25), (7.24, 0.18, 0.52), soil_dry_uv, soil_dry_uv)

    # 7. STREET-LEVEL SAFETY EXCAVATION BARRIERS & REFLECTIVE TRAFFIC CONES
    for bx in (-2.4, 0.0, 2.4):
        add_uv_box(bm, uv, (bx, 2.82, 0.58), (1.85, 0.08, 0.28), barrier_uv, barrier_uv)
        for leg_x in (bx - 0.82, bx + 0.82):
            add_uv_box(bm, uv, (leg_x, 2.82, 0.36), (0.07, 0.07, 0.72), barrier_uv, barrier_uv)
    for side_x in (-3.82, 3.82):
        add_uv_box(bm, uv, (side_x, -0.20, 0.58), (0.08, 1.85, 0.28), barrier_uv, barrier_uv)
        for leg_y in (-0.95, 0.55):
            add_uv_box(bm, uv, (side_x, leg_y, 0.36), (0.07, 0.07, 0.72), barrier_uv, barrier_uv)

    for cx, cy in [(-8.8, -1.2), (-6.8, -1.9), (-5.5, -2.5), (-7.2, 2.5), (5.8, -2.4), (7.6, -1.8), (9.2, -1.1), (6.8, 2.5)]:
        add_uv_box(bm, uv, (cx, cy, 0.025), (0.38, 0.38, 0.05), curb_concrete_uv, barrier_uv)
        add_cone(bm, uv, cx, cy, 0.05, 0.14, 0.035, 0.66, 10, barrier_uv)

    finalize_obj("SM_TrenchStage", bm, [mat_trench, mat_manhole, mat_grate, mat_rect_vault], parent=root)
    return root


# ---------------------------------------------------------------------------
# Build 2: utility_pipes.glb (Pipes + 4 Hollow Climb-Ladder Shafts + Hinged Grates, Rect Vault & Manhole!)
# ---------------------------------------------------------------------------
def build_hinged_rect_grate_obj(name: str, length_x: float, width_y: float, n_bars: int, mat_grate, parent, hinge_loc):
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    add_3d_slotted_grate_in_place(
        bm, uv,
        cx=0.0, cy=-width_y * 0.5, z_top=0.016,
        length_x=length_x, width_y=width_y, height_z=0.030,
        n_bars=n_bars,
        iron_uv=(0.05, 0.05, 0.95, 0.95),
        mat_idx=0,
    )
    for hx in (-length_x * 0.34, length_x * 0.34):
        add_uv_box(bm, uv, (hx, -0.01, 0.010), (0.065, 0.045, 0.034), (0.1, 0.1, 0.4, 0.4), mat_idx=0)
    return finalize_obj(name, bm, mat_grate, parent=parent, loc=hinge_loc)


def build_hinged_round_manhole_obj(name: str, radius: float, mat_manhole, parent, hinge_loc):
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    add_disc(bm, uv, 0.0, -radius, 0.016, radius, 0.032, 24, (0.0, 0.0, 1.0, 1.0), (0.02, 0.02, 0.12, 0.12), mat_idx=0)
    # Underside cast-iron structural waffle ribs (visible when swung open!)
    for ry in (-radius * 0.55, -radius * 1.0, -radius * 1.45):
        add_uv_box(bm, uv, (0.0, ry, -0.012), (radius * 1.45, 0.035, 0.026), (0.02, 0.02, 0.12, 0.12), mat_idx=0)
    add_uv_box(bm, uv, (0.0, -0.02, 0.016), (0.15, 0.08, 0.038), (0.02, 0.02, 0.12, 0.12), mat_idx=0)
    return finalize_obj(name, bm, mat_manhole, parent=parent, loc=hinge_loc)


def build_hinged_rect_vault_leaf_obj(name: str, leaf_w_x: float, depth_y: float, side_sign: int, mat_rect_vault, parent, hinge_loc):
    """Build Left (`side_sign=+1`, extends +X from West hinge) or Right (`side_sign=-1`, extends -X from East hinge)
    embossed metallic rectangular utility vault door leaf (`矩形雙開式金屬防滑菱格紋井蓋`)!
    """
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    cx = side_sign * (leaf_w_x * 0.5)
    top_uv = (0.0, 0.0, 1.0, 1.0) if side_sign > 0 else (1.0, 0.0, 0.0, 1.0)
    add_uv_box(bm, uv, (cx, 0.0, 0.016), (leaf_w_x, depth_y, 0.030), top_uv, (0.01, 0.01, 0.06, 0.06), mat_idx=0)
    # Underside steel stiffener cross-ribs (gleaming metal grid visible when vault doors open!)
    for ry in (-depth_y * 0.30, 0.0, depth_y * 0.30):
        add_uv_box(bm, uv, (cx, ry, -0.012), (leaf_w_x * 0.88, 0.034, 0.028), (0.01, 0.01, 0.06, 0.06), mat_idx=0)
    add_uv_box(bm, uv, (cx, 0.0, -0.012), (0.036, depth_y * 0.88, 0.028), (0.01, 0.01, 0.06, 0.06), mat_idx=0)
    # Heavy outer steel hinge barrels
    for hy in (-depth_y * 0.32, depth_y * 0.32):
        add_uv_box(bm, uv, (side_sign * 0.015, hy, 0.016), (0.055, 0.085, 0.038), (0.01, 0.01, 0.06, 0.06), mat_idx=0)
    return finalize_obj(name, bm, mat_rect_vault, parent=parent, loc=hinge_loc)


def build_utility_pipes(mat_pipes, mat_grate, mat_manhole, mat_rect_vault):
    root = bpy.data.objects.new("ROOT_UtilityPipes", None)
    bpy.context.collection.objects.link(root)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    gas_uv = (0.04, 0.78, 0.58, 0.97)
    ladder_yellow_uv = (0.64, 0.78, 0.80, 0.97)
    hazard_uv = (0.83, 0.78, 0.98, 0.97)
    storm_blue_uv = (0.04, 0.53, 0.68, 0.73)
    concrete_uv = (0.71, 0.53, 0.84, 0.73)
    dark_shaft_uv = (0.87, 0.53, 0.98, 0.73)
    sewer_orange_uv = (0.04, 0.28, 0.72, 0.48)
    storm_water_uv = (0.04, 0.03, 0.46, 0.22)
    sewer_liquid_uv = (0.54, 0.03, 0.96, 0.22)
    full_uv = (0.05, 0.05, 0.95, 0.95)

    # 1. SAFETY YELLOW GAS MAIN (80501, extending into East Rectangular Valve Vault!)
    add_cylinder_along_x(bm, uv, -3.55, 5.20, 1.55, -1.21, 1.55, -1.21, 0.115, 16, gas_uv)
    add_cylinder_along_x(bm, uv, -2.02, -1.68, 1.55, -1.21, 1.55, -1.21, 0.185, 14, hazard_uv)
    add_uv_box(bm, uv, (-1.85, 1.55, -0.82), (0.12, 0.12, 0.62), gas_uv, gas_uv)
    add_uv_box(bm, uv, (-1.85, 1.55, -0.48), (0.42, 0.42, 0.07), hazard_uv, hazard_uv)
    add_uv_box(bm, uv, (0.35, 1.55, -0.65), (4.60, 0.26, 0.02), hazard_uv, gas_uv)
    # Secondary valve manifold inside the East Rectangular Metallic Vault (`X = +4.65, Y = +1.55, Z = -1.21`)!
    add_cylinder_along_x(bm, uv, 4.45, 4.85, 1.55, -1.21, 1.55, -1.21, 0.19, 14, hazard_uv)
    add_uv_box(bm, uv, (4.65, 1.55, -0.95), (0.36, 0.36, 0.06), gas_uv, hazard_uv)

    # 2. CERULEAN BLUE STORM DRAIN BOX CULVERT (80402)
    # Continuous enclosed west (-4.45..-2.94) & east (+1.60..+3.56) runs + continuous hollow cutaway (-2.94..+1.60)
    # so stormwater flows seamlessly straight beneath the Catch Basin Shaft through the full culvert pipe!
    add_uv_box(bm, uv, (-3.695, 0.10, -2.50), (1.51, 1.12, 0.92), storm_blue_uv, storm_blue_uv)
    add_uv_box(bm, uv, (2.58, 0.10, -2.50), (1.96, 1.12, 0.92), storm_blue_uv, storm_blue_uv)
    # Continuous hollow middle section (-2.94..+1.60, length 4.54m): floor, back wall, front sill lip & crown roof
    add_uv_box(bm, uv, (-0.67, 0.10, -2.90), (4.54, 1.12, 0.12), concrete_uv, storm_blue_uv)
    add_uv_box(bm, uv, (-0.67, 0.60, -2.50), (4.54, 0.12, 0.68), storm_blue_uv, concrete_uv)
    add_uv_box(bm, uv, (-0.67, -0.41, -2.79), (4.54, 0.10, 0.10), storm_blue_uv, storm_blue_uv)
    # Continuous culvert crown roof: full width east of catch basin (-2.12..+1.60) + front/back shoulders around shaft throat
    add_uv_box(bm, uv, (-0.26, 0.10, -2.10), (3.72, 1.12, 0.12), storm_blue_uv, storm_blue_uv)
    add_uv_box(bm, uv, (-2.53, -0.34, -2.10), (0.82, 0.24, 0.12), storm_blue_uv, storm_blue_uv)
    add_uv_box(bm, uv, (-2.53, 0.54, -2.10), (0.82, 0.24, 0.12), storm_blue_uv, storm_blue_uv)
    # Single continuous stormwater body passing from west culvert, under catch basin throat, through cutaway into east culvert
    add_uv_box(bm, uv, (-0.67, 0.09, -2.61), (4.58, 0.90, 0.46), storm_water_uv, storm_water_uv)

    # SHAFT #1: HOLLOW STORM CATCH BASIN (`雨水集水井` at X = -2.55, Y = +0.10) + 6 Climb Rungs + Metallic Frame
    cb_x, cb_y = -2.55, 0.10
    add_uv_box(bm, uv, (cb_x, cb_y + 0.34, -1.03), (0.98, 0.11, 2.06), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (cb_x - 0.435, cb_y, -1.03), (0.11, 0.57, 2.06), storm_blue_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (cb_x + 0.435, cb_y, -1.03), (0.11, 0.57, 2.06), storm_blue_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (cb_x, cb_y - 0.34, -1.03), (0.98, 0.11, 2.06), storm_blue_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (cb_x, cb_y + 0.35, 0.010), (1.04, 0.09, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (cb_x, cb_y - 0.35, 0.010), (1.04, 0.09, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (cb_x - 0.47, cb_y, 0.010), (0.10, 0.62, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (cb_x + 0.47, cb_y, 0.010), (0.10, 0.62, 0.032), full_uv, full_uv, mat_idx=1)
    add_climb_ladder_rungs(bm, uv, wall_x=cb_x, wall_y=cb_y + 0.28, z_top_first=-0.22, z_bottom_last=-1.78, step_dz=0.30, rung_width=0.36, protrude_dy=-0.17, rung_uv=ladder_yellow_uv)

    # SHAFT #2: WEST ROADWAY TWIN METALLIC STORM GRATE PIT (`路邊雙連式水溝格柵井` at X = -4.55, Y = +1.70) + 6 Climb Rungs
    rg_x, rg_y = -4.55, 1.70
    add_uv_box(bm, uv, (rg_x, rg_y + 0.33, -0.98), (1.44, 0.10, 1.96), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rg_x, rg_y - 0.33, -0.98), (1.44, 0.10, 1.96), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rg_x - 0.67, rg_y, -0.98), (0.10, 0.56, 1.96), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rg_x + 0.67, rg_y, -0.98), (0.10, 0.56, 1.96), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rg_x, rg_y, -1.92), (1.36, 0.58, 0.10), dark_shaft_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rg_x, rg_y, -1.78), (1.22, 0.52, 0.16), storm_water_uv, storm_water_uv)
    # Properly connected lateral: pit wall -> elbow -> down into extended culvert west end (no floating stub)
    add_pipe_between(bm, uv, (-3.95, 1.70, -1.70), (-4.30, 1.70, -1.70), 0.16, 12, storm_blue_uv)
    add_pipe_between(bm, uv, (-4.30, 1.70, -1.70), (-4.30, 0.10, -1.70), 0.16, 12, storm_blue_uv)
    add_pipe_between(bm, uv, (-4.30, 0.10, -1.70), (-4.30, 0.10, -2.40), 0.16, 12, storm_blue_uv)
    add_uv_box(bm, uv, (-4.30, 1.70, -1.70), (0.36, 0.36, 0.36), concrete_uv, concrete_uv)
    add_uv_box(bm, uv, (-4.30, 0.10, -1.70), (0.36, 0.36, 0.36), concrete_uv, concrete_uv)
    # West drop pipe enters the continuous west box culvert (-4.45..-2.94) seamlessly
    add_uv_box(bm, uv, (rg_x, rg_y + 0.33, 0.010), (1.46, 0.08, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (rg_x, rg_y - 0.33, 0.010), (1.46, 0.08, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (rg_x - 0.69, rg_y, 0.010), (0.08, 0.58, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (rg_x + 0.69, rg_y, 0.010), (0.08, 0.58, 0.032), full_uv, full_uv, mat_idx=1)
    add_3d_slotted_grate_in_place(bm, uv, rg_x - 0.33, rg_y, 0.020, 0.64, 0.56, 0.028, 10, full_uv, mat_idx=1)
    add_climb_ladder_rungs(bm, uv, wall_x=rg_x + 0.33, wall_y=rg_y + 0.27, z_top_first=-0.20, z_bottom_last=-1.65, step_dz=0.28, rung_width=0.34, protrude_dy=-0.16, rung_uv=ladder_yellow_uv)

    # SHAFT #3: EAST ROADWAY RECTANGULAR DOUBLE-LEAF METALLIC UTILITY VAULT (`矩形雙開式金屬防滑井蓋與閥井` at X = +4.65, Y = +1.70)!
    rv_x, rv_y = 4.65, 1.70
    add_uv_box(bm, uv, (rv_x, rv_y + 0.44, -1.02), (1.52, 0.11, 2.04), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rv_x, rv_y - 0.44, -1.02), (1.52, 0.11, 2.04), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rv_x - 0.71, rv_y, -1.02), (0.11, 0.78, 2.04), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rv_x + 0.71, rv_y, -1.02), (0.11, 0.78, 2.04), concrete_uv, dark_shaft_uv)
    add_uv_box(bm, uv, (rv_x, rv_y, -2.02), (1.48, 0.88, 0.10), dark_shaft_uv, dark_shaft_uv)
    # Brushed steel rectangular vault collar frame at road level (mat_idx=1)
    add_uv_box(bm, uv, (rv_x, rv_y + 0.45, 0.010), (1.56, 0.09, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (rv_x, rv_y - 0.45, 0.010), (1.56, 0.09, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (rv_x - 0.735, rv_y, 0.010), (0.09, 0.82, 0.032), full_uv, full_uv, mat_idx=1)
    add_uv_box(bm, uv, (rv_x + 0.735, rv_y, 0.010), (0.09, 0.82, 0.032), full_uv, full_uv, mat_idx=1)
    # 6 Bright Safety-Yellow Climb Ladder Rungs on the front/back wall inside the Rectangular Vault!
    add_climb_ladder_rungs(bm, uv, wall_x=rv_x - 0.22, wall_y=rv_y + 0.38, z_top_first=-0.22, z_bottom_last=-1.76, step_dz=0.30, rung_width=0.38, protrude_dy=-0.17, rung_uv=ladder_yellow_uv)

    # 3. TERRACOTTA GRAVITY SANITARY SEWER + SHAFT #4 HOLLOW CYLINDRICAL MANHOLE WITH 12 CLIMB RUNGS!
    add_cylinder_along_x(bm, uv, -3.55, -1.10, -1.35, -3.74, -1.35, -3.81, 0.32, 18, sewer_orange_uv)
    add_cylinder_along_x(bm, uv, -1.10, 1.75, -1.35, -3.81, -1.35, -3.90, 0.32, 14, sewer_orange_uv, angle_span=(-math.pi * 0.82, math.pi * 0.22))
    add_cylinder_along_x(bm, uv, 1.75, 2.35, -1.35, -3.90, -1.35, -3.93, 0.32, 18, sewer_orange_uv)
    add_uv_box(bm, uv, (0.55, -1.35, -3.94), (3.30, 0.46, 0.16), sewer_liquid_uv, sewer_liquid_uv)

    mh_x, mh_y = 2.65, -1.35
    segs_arc = 16
    r_out, r_in = 0.62, 0.48
    angs = [-0.18 * math.pi + (1.36 * math.pi) * i / segs_arc for i in range(segs_arc + 1)]
    ro0 = [bm.verts.new((mh_x + math.cos(a) * r_out, mh_y + math.sin(a) * r_out, -4.38)) for a in angs]
    ro1 = [bm.verts.new((mh_x + math.cos(a) * r_out, mh_y + math.sin(a) * r_out, -0.55)) for a in angs]
    ri0 = [bm.verts.new((mh_x + math.cos(a) * r_in, mh_y + math.sin(a) * r_in, -4.38)) for a in angs]
    ri1 = [bm.verts.new((mh_x + math.cos(a) * r_in, mh_y + math.sin(a) * r_in, -0.55)) for a in angs]
    for i in range(segs_arc):
        f_out = bm.faces.new([ro0[i], ro0[i + 1], ro1[i + 1], ro1[i]])
        f_in = bm.faces.new([ri0[i + 1], ri0[i], ri1[i], ri1[i + 1]])
        for lp, p in zip(f_out.loops, [(0.72, 0.54), (0.83, 0.54), (0.83, 0.72), (0.72, 0.72)]):
            lp[uv].uv = p
        for lp, p in zip(f_in.loops, [(0.88, 0.54), (0.97, 0.54), (0.97, 0.72), (0.88, 0.72)]):
            lp[uv].uv = p

    c_segs = 20
    ca = [2 * math.pi * i / c_segs for i in range(c_segs)]
    co0 = [bm.verts.new((mh_x + math.cos(a) * 0.58, mh_y + math.sin(a) * 0.58, -0.55)) for a in ca]
    co1 = [bm.verts.new((mh_x + math.cos(a) * 0.54, mh_y + math.sin(a) * 0.54, 0.012)) for a in ca]
    ci0 = [bm.verts.new((mh_x + math.cos(a) * 0.44, mh_y + math.sin(a) * 0.44, -0.55)) for a in ca]
    ci1 = [bm.verts.new((mh_x + math.cos(a) * 0.42, mh_y + math.sin(a) * 0.42, 0.012)) for a in ca]
    for i in range(c_segs):
        ni = (i + 1) % c_segs
        fo = bm.faces.new([co0[i], co0[ni], co1[ni], co1[i]])
        fi = bm.faces.new([ci0[ni], ci0[i], ci1[i], ci1[ni]])
        ft = bm.faces.new([ci1[i], co1[i], co1[ni], ci1[ni]])
        ft.material_index = 1  # Gleaming metallic cast-iron collar rim!
        for lp, p in zip(fo.loops, [(0.72, 0.54), (0.83, 0.54), (0.83, 0.72), (0.72, 0.72)]):
            lp[uv].uv = p
        for lp, p in zip(fi.loops, [(0.88, 0.54), (0.97, 0.54), (0.97, 0.72), (0.88, 0.72)]):
            lp[uv].uv = p
        for lp, p in zip(ft.loops, [(0.1, 0.1), (0.9, 0.1), (0.9, 0.9), (0.1, 0.9)]):
            lp[uv].uv = p

    add_disc(bm, uv, mh_x, mh_y, -4.35, 0.62, 0.10, 18, dark_shaft_uv, concrete_uv)
    add_climb_ladder_rungs(bm, uv, wall_x=mh_x, wall_y=mh_y + 0.44, z_top_first=-0.26, z_bottom_last=-3.78, step_dz=0.32, rung_width=0.36, protrude_dy=-0.18, rung_uv=ladder_yellow_uv)

    finalize_obj("SM_UtilityPipes", bm, [mat_pipes, mat_grate], parent=root, smooth=False)

    # 4. CREATE ALL 5 HINGED METALLIC COVERS (Storm Grates + Round Manhole + Double-Leaf Rectangular Vault!)
    lid_storm = build_hinged_rect_grate_obj(
        "Lid_StormGrate",
        length_x=0.82, width_y=0.62, n_bars=13,
        mat_grate=mat_grate, parent=root, hinge_loc=(cb_x, cb_y + 0.31, 0.016),
    )
    lid_road_gutter = build_hinged_rect_grate_obj(
        "Lid_RoadGutterGrate",
        length_x=0.64, width_y=0.56, n_bars=10,
        mat_grate=mat_grate, parent=root, hinge_loc=(rg_x + 0.33, rg_y + 0.28, 0.016),
    )
    lid_manhole = build_hinged_round_manhole_obj(
        "Lid_ManholeRound",
        radius=0.45, mat_manhole=mat_manhole, parent=root, hinge_loc=(mh_x, mh_y + 0.45, 0.016),
    )
    lid_rect_l = build_hinged_rect_vault_leaf_obj(
        "Lid_RectVault_L",
        leaf_w_x=0.69, depth_y=0.82, side_sign=1,
        mat_rect_vault=mat_rect_vault, parent=root, hinge_loc=(rv_x - 0.69, rv_y, 0.016),
    )
    lid_rect_r = build_hinged_rect_vault_leaf_obj(
        "Lid_RectVault_R",
        leaf_w_x=0.69, depth_y=0.82, side_sign=-1,
        mat_rect_vault=mat_rect_vault, parent=root, hinge_loc=(rv_x + 0.69, rv_y, 0.016),
    )

    # Author 60-frame NLA Animation Clip `Grate_Open_Inspect`
    scn = bpy.context.scene
    scn.frame_start = 1
    scn.frame_end = 60
    scn.render.fps = 30

    hinge_specs = [
        (lid_storm, "X", -106.0),
        (lid_road_gutter, "X", -108.0),
        (lid_manhole, "X", -102.0),
        (lid_rect_l, "Y", -104.0),   # Swings West/Upward!
        (lid_rect_r, "Y", 104.0),    # Swings East/Upward!
    ]
    for lid_obj, axis_name, max_deg in hinge_specs:
        lid_obj.animation_data_create()
        act = bpy.data.actions.new(name=f"Act_{lid_obj.name}")
        lid_obj.animation_data.action = act
        for fr, deg in [(1, 0.0), (10, 0.0), (22, max_deg * 0.35), (36, max_deg * 0.88), (46, max_deg), (60, max_deg)]:
            r_rad = math.radians(deg)
            lid_obj.rotation_euler = Euler((r_rad, 0.0, 0.0) if axis_name == "X" else (0.0, r_rad, 0.0), "XYZ")
            lid_obj.keyframe_insert(data_path="rotation_euler", frame=fr)
        track = lid_obj.animation_data.nla_tracks.new()
        track.name = "Grate_Open_Inspect"
        strip = track.strips.new("Grate_Open_Inspect", 1, act)
        strip.name = "Grate_Open_Inspect"
        lid_obj.animation_data.action = None

    return root


# ---------------------------------------------------------------------------
# Build 3: water_leak_burst.glb
# ---------------------------------------------------------------------------
def build_water_leak_burst(mat_solid, mat_spray):
    root = bpy.data.objects.new("ROOT_WaterLeakBurst", None)
    bpy.context.collection.objects.link(root)

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    segs = 16
    r = 0.16
    r0 = [bm.verts.new((-0.55 + math.cos(2 * math.pi * i / segs) * r, -2.52, -1.58 + math.sin(2 * math.pi * i / segs) * r)) for i in range(segs)]
    r1 = [bm.verts.new((-0.55 + math.cos(2 * math.pi * i / segs) * r, 2.62, -1.58 + math.sin(2 * math.pi * i / segs) * r)) for i in range(segs)]
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new([r0[i], r1[i], r1[ni], r0[ni]])
        for lp, p in zip(f.loops, [(0.04, 0.55), (0.76, 0.55), (0.76, 0.95), (0.04, 0.95)]):
            lp[uv].uv = p
    add_uv_box(bm, uv, (-0.55, 0.85, -1.58), (0.44, 0.24, 0.44), (0.82, 0.55, 0.98, 0.95))
    # Neat wall sleeve collars where the water main enters the south & north trench walls
    add_uv_box(bm, uv, (-0.55, -2.48, -1.58), (0.42, 0.10, 0.42), (0.82, 0.55, 0.98, 0.95))
    add_uv_box(bm, uv, (-0.55, 2.48, -1.58), (0.42, 0.10, 0.42), (0.82, 0.55, 0.98, 0.95))
    finalize_obj("SM_WaterMainPipe", bm, mat_solid, parent=root, smooth=True)

    bm_jet = bmesh.new()
    uv_jet = bm_jet.loops.layers.uv.new("UVMap")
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
        track = obj.animation_data.nla_tracks.new()
        track.name = "Leak_Burst_Loop"
        strip = track.strips.new("Leak_Burst_Loop", 1, act)
        strip.name = "Leak_Burst_Loop"
        obj.animation_data.action = None

    return root


def main():
    purge_all_blender_data()

    tex = build_textures()
    mat_trench = make_mat("MAT_Pipe1_Trench", tex["trench"], roughness=0.85, metallic=0.02)
    mat_manhole = make_mat("MAT_Pipe1_ManholeRound", tex["mh_col"], orm_path=tex["mh_orm"], normal_path=tex["mh_nrm"])
    mat_grate = make_mat("MAT_Pipe1_MetalGrate", tex["grate_col"], orm_path=tex["grate_orm"])
    mat_rect_vault = make_mat("MAT_Pipe1_RectVault", tex["rv_col"], orm_path=tex["rv_orm"], normal_path=tex["rv_nrm"])
    mat_pipes = make_mat("MAT_Pipe1_Utilities", tex["pipes"], roughness=0.36, metallic=0.22)
    mat_wmain = make_mat("MAT_Pipe1_WaterMain", tex["burst"], roughness=0.26, metallic=0.45)
    mat_spray = make_mat("MAT_Pipe1_BurstSpray", tex["burst"], roughness=0.12, metallic=0.05, blend=True, emission=0.32)

    r_trench = build_trench_stage(mat_trench, mat_manhole, mat_grate, mat_rect_vault)
    export_glb(r_trench, OUT_DIR / "trench_stage.glb", export_anims=False)

    r_pipes = build_utility_pipes(mat_pipes, mat_grate, mat_manhole, mat_rect_vault)
    export_glb(r_pipes, OUT_DIR / "utility_pipes.glb", export_anims=True, merged_anim_name="Grate_Open_Inspect")

    r_burst = build_water_leak_burst(mat_wmain, mat_spray)
    export_glb(r_burst, OUT_DIR / "water_leak_burst.glb", export_anims=True, merged_anim_name="Leak_Burst_Loop")

    summary = {
        f: (OUT_DIR / f).stat().st_size
        for f in ("trench_stage.glb", "utility_pipes.glb", "water_leak_burst.glb")
    }
    print(json.dumps(summary, indent=2))


main()
