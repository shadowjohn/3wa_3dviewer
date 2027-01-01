"""Trusted offline .blend -> GLB export. No model scripts are executed.

This is a best-effort application boundary, not an OS sandbox. Blender must
parse the .blend (and may resolve linked libraries) before bpy can enumerate
its dependencies. Never open unknown/untrusted .blend files with this tool.
"""
import json
import math
import os
import struct
import shutil
import stat
import sys
from pathlib import Path

import bpy

MAX_BYTES = 1024 ** 3
MAX_DEPS = 4096
MAX_VERTICES = 10_000_000
MAX_OBJECTS = 100_000


def fail(message):
    raise RuntimeError(message)


def inside(root, candidate):
    try:
        return os.path.normcase(os.path.commonpath([str(root), str(candidate)])) == os.path.normcase(str(root))
    except ValueError:
        return False


def local_absolute(file):
    val = os.fspath(file)
    if not os.path.isabs(val) or val.startswith(("//", "\\\\")) or "\x00" in val:
        fail("Only local absolute Blender paths are permitted")
    if os.name == "nt" and (len(val) < 3 or val[1] != ":" or ":" in val[2:]):
        fail("Network and device paths are not permitted")
    return Path(os.path.abspath(val))


def checked_dependency(root, value, owner=None, library=None):
    if not value or value == "<builtin>":
        return None
    # Blender // means relative to the source/library, not a network path.
    # Ordinary UNC paths, device paths and non-file URL schemes are rejected.
    if value.startswith("\\\\") or "://" in value:
        fail("Network resources are not permitted")
    raw = bpy.path.abspath(value, library=library or getattr(owner, "library", None))
    file = local_absolute(raw)
    if not inside(root, file) or file == root:
        fail("External resource is outside the source folder")
    resolved = file.resolve(strict=False)
    if not inside(root, resolved) or resolved == root:
        fail("External resource link leaves the source folder")
    return file


def fingerprint(file):
    try:
        st = file.stat()
        if not stat.S_ISREG(st.st_mode):
            fail("External resource is not a regular file")
        return {"path": str(file), "size": st.st_size, "mtimeMs": st.st_mtime_ns // 1_000_000, "ino": st.st_ino, "mtimeNs": str(st.st_mtime_ns), "ctimeNs": str(st.st_ctime_ns)}
    except FileNotFoundError:
        return {"path": str(file), "size": None, "mtimeMs": None, "ino": None, "mtimeNs": None, "ctimeNs": None}


def collect_dependencies(root):
    paths = set()

    def add(value, owner=None, library=None):
        dep = checked_dependency(root, value, owner, library)
        if dep is not None:
            paths.add(dep)
        if len(paths) > MAX_DEPS:
            fail("Too many external resources")

    for library in bpy.data.libraries:
        # Blender already attempted to load this library while opening. Refuse
        # external libraries outside the root from producing a GLB.
        add(library.filepath, library=library.parent)
    for image in bpy.data.images:
        if image.packed_file or len(image.packed_files):
            continue
        if image.source in {"FILE", "MOVIE", "SEQUENCE", "TILED"} and image.filepath:
            if image.source == "TILED":
                for tile in image.tiles:
                    n = tile.number
                    value = image.filepath.replace("<UDIM>", str(n)).replace("<UVTILE>", "u%d_v%d" % ((n - 1001) % 10 + 1, (n - 1001) // 10 + 1))
                    add(value, image)
            else:
                add(image.filepath, image)
    for collection_name in ("movieclips", "sounds", "fonts", "volumes", "cache_files"):
        for resource in getattr(bpy.data, collection_name, ()):
            if getattr(resource, "packed_file", None):
                continue
            add(getattr(resource, "filepath", ""), resource)

    result = [fingerprint(p) for p in sorted(paths, key=str)]
    if sum(x["size"] or 0 for x in result) > MAX_BYTES:
        fail("External resources exceed 1 GiB")
    return result


def modifier_policy(warnings):
    # export_apply=True globally removes/changes morph targets on some Blender
    # glTF exporter versions. Instead let Blender export armatures and morphs
    # directly, applying ordinary modifiers only on non-morph mesh objects.
    # Changes occur in the isolated in-memory scene, never the source file.
    shape_meshes = 0
    rigged_meshes = 0
    failures = 0
    gn_applied = 0
    gn_incomplete = 0
    gn_incompatible = 0
    for obj in tuple(bpy.context.scene.objects):
        if obj.type != "MESH":
            continue
        mods = [m for m in obj.modifiers if m.show_viewport and m.type not in {"ARMATURE", "PARTICLE_SYSTEM", "FLUID", "CLOTH", "SOFT_BODY", "DYNAMIC_PAINT", "OCEAN"}]
        if not mods:
            continue
        has_shape = bool(obj.data.shape_keys)
        has_rig = any(m.type == "ARMATURE" for m in obj.modifiers)
        if has_shape or has_rig:
            shape_meshes += int(has_shape)
            rigged_meshes += int(has_rig)
            # glTF's optional GN evaluation may drop node.skin while retaining
            # JOINTS/WEIGHTS if left on a rigged mesh. Exclude incompatible GN
            # only in this isolated in-memory preview; preserve shape/armature.
            for mod in mods:
                if mod.type != "NODES":
                    continue
                try:
                    obj.modifiers.remove(mod)
                    gn_incompatible += 1
                except RuntimeError:
                    failures += 1
                    gn_incompatible += 1
            continue
        for mod in mods:
            geometry_nodes = mod.type == "NODES"
            try:
                # Avoid changing another object's shared mesh.
                if obj.data.users > 1:
                    obj.data = obj.data.copy()
                # Some exporters omit the evaluated mesh when export_apply is
                # false (even with export_gn_mesh true), especially if the
                # source mesh has no vertices. Materialize safe, static GN
                # outputs only in memory; rigged/morph meshes are kept intact.
                with bpy.context.temp_override(object=obj, active_object=obj):
                    result = bpy.ops.object.modifier_apply(modifier=mod.name)
                if "FINISHED" not in result:
                    failures += 1
                    if geometry_nodes:
                        gn_incomplete += 1
                elif geometry_nodes:
                    gn_applied += 1
                    if not obj.data.vertices:
                        gn_incomplete += 1
            except RuntimeError:
                failures += 1
                if geometry_nodes:
                    gn_incomplete += 1
    if gn_applied:
        warnings.append("Geometry Nodes 以目前影格可轉換的 Mesh 預覽，未保留程序化生成動畫或非網格輸出")
    if gn_incomplete:
        warnings.append("部分 Geometry Nodes 結果未能轉成網格")
    if gn_incompatible:
        warnings.append("為保留 Shape Keys／骨架而略過不相容的 Geometry Nodes")
    if shape_meshes:
        warnings.append("有 Shape Keys 的網格保留形變，未強制套用其他 Modifier")
    if rigged_meshes:
        warnings.append("骨架網格保留蒙皮，未強制套用其他 Modifier")
    if failures:
        warnings.append("部分 Modifier 無法安全套用")


def bounds():
    if len(bpy.data.objects) > MAX_OBJECTS:
        fail("Too many Blender objects")
    if sum(len(m.vertices) for m in bpy.data.meshes) > MAX_VERTICES:
        fail("Blender mesh vertex limit exceeded")


def scene_unit_scale(output, scene):
    # Blender's glTF exporter converts axes but (including 5.3) exports
    # numeric Blender units without applying explicit metric scene scale.
    # Wrap the active scene roots in one uniform scale, leaving every original
    # transform, skin, animation and binary buffer intact.
    if scene.unit_settings.system == "NONE":
        return
    factor = scene.unit_settings.scale_length
    if not math.isfinite(factor) or factor <= 0:
        fail("Invalid Blender scene unit scale")
    if abs(factor - 1.0) < 1e-8:
        return
    temp = output.with_suffix(".units.tmp")
    try:
        with output.open("rb") as original:
            magic, version, length = struct.unpack("<III", original.read(12))
            json_length, chunk_type = struct.unpack("<II", original.read(8))
            if magic != 0x46546c67 or version != 2 or length != output.stat().st_size or chunk_type != 0x4e4f534a or json_length > min(length - 20, 128 * 1024 ** 2):
                fail("Invalid GLB while normalizing scene units")
            data = json.loads(original.read(json_length))
            scenes = data["scenes"]
            # use_active_scene is explicitly set; exactly one scene is expected.
            if len(scenes) != 1:
                fail("Unexpected multiple scenes while normalizing units")
            active = scenes[0]
            children = active.get("nodes", [])
            if not children:
                return
            nodes = data.setdefault("nodes", [])
            active["nodes"] = [len(nodes)]
            nodes.append({"name": "3WA scene unit scale", "scale": [factor] * 3, "children": children})
            encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf8")
            encoded += b" " * (-len(encoded) % 4)
            new_length = length - json_length + len(encoded)
            if new_length > MAX_BYTES:
                fail("Normalized GLB exceeds size limit")
            with temp.open("wb") as result:
                result.write(struct.pack("<III", magic, version, new_length))
                result.write(struct.pack("<II", len(encoded), chunk_type))
                result.write(encoded)
                shutil.copyfileobj(original, result, 1024 * 1024)
        os.replace(temp, output)
    finally:
        temp.unlink(missing_ok=True)


def main():
    if "--" not in sys.argv or len(sys.argv[sys.argv.index("--") + 1:]) != 3:
        fail("Expected source, output and metadata")
    source, output, report = map(local_absolute, sys.argv[sys.argv.index("--") + 1:])
    if source.suffix.lower() != ".blend" or not source.is_file() or source.stat().st_size > MAX_BYTES:
        fail("Invalid source .blend")
    if output.suffix.lower() != ".glb" or report.suffix.lower() != ".json" or output.parent != report.parent or output.parent == source.parent:
        fail("Invalid isolated output")
    root = source.parent.resolve()
    loaded = bpy.ops.wm.open_mainfile(filepath=str(source), use_scripts=False, load_ui=False)
    if "FINISHED" not in loaded or not bpy.data.filepath or Path(bpy.data.filepath).resolve() != source.resolve():
        fail("Blender source did not open")
    bounds()
    before = collect_dependencies(root)
    warnings = []
    if any(row["size"] is None for row in before):
        warnings.append("部分外部資源不存在")
    for obj in bpy.data.objects:
        if obj.type in {"VOLUME", "POINTCLOUD"} or any(m.type in {"PARTICLE_SYSTEM", "FLUID", "CLOTH", "SOFT_BODY", "DYNAMIC_PAINT", "OCEAN"} for m in obj.modifiers) or getattr(obj, "particle_systems", []):
            warnings.append("粒子、模擬、體積或特殊物件僅能部分轉換")
            break
    if any(image.source in {"TILED", "SEQUENCE", "MOVIE"} for image in bpy.data.images):
        warnings.append("UDIM / 動態或序列貼圖可能僅有部分結果")
    supported_nodes = {"OUTPUT_MATERIAL", "BSDF_PRINCIPLED", "TEX_IMAGE", "NORMAL_MAP", "UVMAP", "TEX_COORD", "MAPPING", "SEPRGB", "COMBRGB", "SEPXYZ", "COMBXYZ", "SEPARATE_COLOR", "COMBINE_COLOR", "RGB", "VALUE", "REROUTE"}
    if any(m.use_nodes and m.node_tree and any(n.type not in supported_nodes for n in m.node_tree.nodes) for m in bpy.data.materials):
        warnings.append("程序化材質、特殊 Shader 或節點群組可能不完整，未做材質烘焙")
    modifier_policy(warnings)
    bounds()
    options = dict(export_format="GLB", export_yup=True, export_texcoords=True,
                   export_normals=True, export_materials="EXPORT", export_animations=True,
                   export_skins=True, export_morph=True, export_morph_normal=True,
                   export_apply=False)
    props = bpy.ops.export_scene.gltf.get_rna_type().properties
    if "use_active_scene" in props:
        options["use_active_scene"] = True
    if "export_gn_mesh" in props:
        options["export_gn_mesh"] = True
    elif any(m.type == "NODES" for o in bpy.data.objects for m in o.modifiers):
        warnings.append("這個 Blender 版本可能無法完整轉換 Geometry Nodes")
    if "export_all_vertex_colors" in props:
        options["export_all_vertex_colors"] = True
    elif "export_colors" in props:
        options["export_colors"] = True
    if "export_cameras" in props:
        options["export_cameras"] = False
    if "export_lights" in props:
        options["export_lights"] = False
    result = bpy.ops.export_scene.gltf(filepath=str(output), **options)
    if "FINISHED" not in result or not output.is_file() or output.stat().st_size > MAX_BYTES:
        fail("GLB export failed or exceeds 1 GiB")
    scene_unit_scale(output, bpy.context.scene)
    after = [fingerprint(Path(row["path"])) for row in before]
    if before != after:
        fail("External resource changed during export")
    report.write_text(json.dumps({"dependencies": after, "warnings": list(dict.fromkeys(warnings))}, ensure_ascii=False), encoding="utf8")


if __name__ == "__main__":
    main()