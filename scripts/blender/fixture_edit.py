"""Synthetic QA fixture edit; only accepts a scene created by fixture.py."""
import bpy
import sys
from pathlib import Path

args = sys.argv[sys.argv.index("--") + 1:]
source, target, tag = args
assert tag in {"first", "second", "detached"}
bpy.ops.wm.open_mainfile(filepath=source, use_scripts=False)
assert bpy.data.objects.get("UnicodeParent") and bpy.data.objects.get("MorphCube")
bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=6, radius=.65, location=(0, 2, 1))
obj = bpy.context.object
obj.name = "SyntheticLiveEdit-" + tag
# Use the same normal save operation, including Blender's backup rotation.
bpy.ops.wm.save_as_mainfile(filepath=target)
