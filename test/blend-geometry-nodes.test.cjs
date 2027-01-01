const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {detectBlender,prepareBlend,runProcess}=require('../src/blend-preview.cjs');
test('real Blender exports Vertex Color, normals and evaluated Geometry Nodes when supported',{timeout:90000},async t=>{
 let blender;try{blender=await detectBlender();}catch(e){if(process.env.BLENDER_PATH)throw e;return t.skip('No compatible local Blender');}
 if(Number(blender.version.split('.')[0])<4)return t.skip('Geometry Nodes glTF test needs modern Blender');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-blend-gn-'));
 try{
  const source=path.join(root,'color-gn.blend'),script=path.join(root,'make.py');
  await fs.writeFile(script,`import bpy, sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add()
color=bpy.context.object
color.name='ColorCube'
layer=color.data.color_attributes.new(name='Paint', type='FLOAT_COLOR', domain='CORNER')
for element in layer.data:
    element.color=(1.0, .1, .2, 1)
color.data.color_attributes.active_color_index=0
mesh=bpy.data.meshes.new('EmptyBase')
obj=bpy.data.objects.new('EvaluatedGN',mesh)
bpy.context.collection.objects.link(obj)
obj.location.x=3
nodes=bpy.data.node_groups.new('TestGN','GeometryNodeTree')
nodes.interface.new_socket(name='Geometry',in_out='OUTPUT',socket_type='NodeSocketGeometry')
cube=nodes.nodes.new('GeometryNodeMeshCube')
out=nodes.nodes.new('NodeGroupOutput')
nodes.links.new(cube.outputs['Mesh'],out.inputs['Geometry'])
modifier=obj.modifiers.new('EvaluatedGN','NODES');modifier.node_group=nodes
bpy.ops.mesh.primitive_cube_add(location=(-4,0,0))
morph=bpy.context.object; morph.name='MorphWithGN'
morph.shape_key_add(name='Basis')
key=morph.shape_key_add(name='Shape'); key.data[0].co.x+=.3
# A shape-key mesh with GN is exported with base morph rather than evaluated GN.
mod=morph.modifiers.new('DoNotBakeMorph','NODES');mod.node_group=nodes
arm=bpy.data.armatures.new('TestRig')
rig=bpy.data.objects.new('TestRig',arm)
bpy.context.collection.objects.link(rig)
bpy.context.view_layer.objects.active=rig;rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
bone=arm.edit_bones.new('Bone');bone.head=(0,0,0);bone.tail=(0,0,1)
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.mesh.primitive_cube_add(location=(-2,0,0))
skin=bpy.context.object;skin.name='SkinWithGN';skin.parent=rig
group=skin.vertex_groups.new(name='Bone');group.add(list(range(len(skin.data.vertices))),1.0,'REPLACE')
deform=skin.modifiers.new('Armature','ARMATURE');deform.object=rig
mod=skin.modifiers.new('DoNotBakeRig','NODES');mod.node_group=nodes
pose=rig.pose.bones['Bone'];pose.rotation_mode='XYZ'
pose.rotation_euler=(0,0,0);pose.keyframe_insert(data_path='rotation_euler',frame=1)
pose.rotation_euler=(0,.5,0);pose.keyframe_insert(data_path='rotation_euler',frame=20)
bpy.context.scene.frame_end=20;bpy.context.scene.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index('--')+1])
`);
  await runProcess(blender.path,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',script,'--',source],{cwd:root,timeout:30000});
  const {json,warnings}=await prepareBlend(source,{blenderPath:blender.path,cacheDir:path.join(root,'cache')});
  const findMesh=name=>{const n=json.nodes.find(x=>x.name===name);assert.ok(n,'Missing '+name);return json.meshes[n.mesh];};
  const color=findMesh('ColorCube');assert.ok(color?.primitives.some(x=>x.attributes.COLOR_0!==undefined&&x.attributes.NORMAL!==undefined));
  const gn=findMesh('EvaluatedGN');assert.ok(gn?.primitives.some(x=>json.accessors[x.indices]?.count>=36),'evaluated cube geometry missing');
  assert.ok(findMesh('MorphWithGN')?.primitives.some(x=>x.targets?.length),'morph targets must survive GN');
  assert.ok(json.nodes.find(x=>x.name==='SkinWithGN')?.skin!==undefined,'skin must survive GN');
  assert.ok(warnings.some(w=>w.includes('Shape Keys'))&&warnings.some(w=>w.includes('骨架網格')),'warn for incompatible GN/shape and GN/rig combinations');
  t.diagnostic('Blender '+blender.version+' generated vertex colors and evaluated GN geometry'+(warnings.length?' (warnings: '+warnings.join('; ')+')':''));
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:250});}
});
