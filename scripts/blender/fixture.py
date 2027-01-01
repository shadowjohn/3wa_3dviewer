"""Generate a tiny synthetic test scene. Never touches user's Blender sessions."""
import bpy
import sys
from pathlib import Path
from mathutils import Vector

file = Path(sys.argv[sys.argv.index("--") + 1])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def material(name, packed):
    img = bpy.data.images.new(name + "Tex", width=4, height=4)
    rgba = [0.7, 0.3, 0.2, 1] if packed else [0.1, 0.7, 0.3, 1]
    img.pixels[:] = rgba * 16
    img.filepath_raw = str(file.parent / ("packed.png" if packed else "external.png"))
    img.file_format = "PNG"
    img.save()
    if packed:
        img.pack()
    else:
        img.filepath = "//external.png"
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    principled = mat.node_tree.nodes.get("Principled BSDF")
    principled.inputs["Metallic"].default_value = 0.4
    principled.inputs["Roughness"].default_value = 0.3
    tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = img
    mat.node_tree.links.new(tex.outputs["Color"], principled.inputs["Base Color"])
    return mat

m1, m2 = material("External", False), material("Packed", True)
parent = bpy.data.objects.new("UnicodeParent", None)
scene.collection.objects.link(parent)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 1))
cube = bpy.context.object
cube.name = "MorphCube"
cube.parent = parent
cube.data.materials.append(m1)
cube.shape_key_add(name="Basis")
key = cube.shape_key_add(name="Expand")
key.data[0].co += Vector((0.1,0.1,0.0))
key.value = 0
key.keyframe_insert(data_path="value", frame=1)
key.value = 1
key.keyframe_insert(data_path="value", frame=20)

bpy.ops.mesh.primitive_cube_add(size=1, location=(2,0,1))
mod = bpy.context.object
mod.name = "SubdivisionCube"
mod.data.materials.append(m2)
mirror = mod.modifiers.new("Mirror", "MIRROR")
mirror.use_axis[0] = True
sub = mod.modifiers.new("Subdiv", "SUBSURF")
sub.levels = 1

armature = bpy.data.armatures.new("Rig")
rig = bpy.data.objects.new("Rig", armature)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
bone = armature.edit_bones.new("bone")
bone.head = (0,0,0)
bone.tail = (0,0,1)
bpy.ops.object.mode_set(mode="OBJECT")
bpy.ops.mesh.primitive_cube_add(size=1, location=(-2,0,1))
skinned = bpy.context.object
skinned.name = "SkinnedCube"
skinned.parent = rig
group = skinned.vertex_groups.new(name="bone")
group.add(list(range(len(skinned.data.vertices))), 1.0, "REPLACE")
deform = skinned.modifiers.new("Rig", "ARMATURE")
deform.object = rig
pose = rig.pose.bones["bone"]
pose.rotation_mode = "XYZ"
pose.rotation_euler = (0,0,0)
pose.keyframe_insert(data_path="rotation_euler",frame=1)
pose.rotation_euler = (0,0.5,0)
pose.keyframe_insert(data_path="rotation_euler",frame=20)
# A harmless synthetic autoexec module would create a sentinel if run. The
# conversion must never execute it.
text = bpy.data.texts.new("never_execute.py")
text.write("from pathlib import Path\nPath(" + repr(str(file.parent / "embedded-executed.txt")) + ").write_text('unexpected')\n")
text.use_module = True

# Real linked library in the same source directory (no external input).
mesh = bpy.data.meshes.new("LibraryTriangle")
mesh.from_pydata([(0,0,0),(0.2,0,0),(0,0.2,0)],[],[(0,1,2)])
linked_object = bpy.data.objects.new("LinkedObject",mesh)
libfile = file.parent / "part.blend"
bpy.data.libraries.write(str(libfile),{linked_object})
bpy.data.objects.remove(linked_object)
with bpy.data.libraries.load(str(libfile),link=True,relative=True) as (available,result):
    result.objects = ["LinkedObject"]
scene.collection.objects.link(result.objects[0])

scene.unit_settings.system = "METRIC"
scene.unit_settings.scale_length = 0.01
scene.frame_end = 20
scene.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=str(file))