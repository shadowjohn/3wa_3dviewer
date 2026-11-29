const test=require('node:test');
const assert=require('node:assert/strict');
const {glbStaticBounds}=require('../src/camera-preset-bounds.cjs');

function glb(json){
 const content=Buffer.from(JSON.stringify({asset:{version:'2.0'},...json}));
 const size=Math.ceil(content.length/4)*4,bytes=Buffer.alloc(20+size,32);
 bytes.write('glTF');bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(bytes.length,8);
 bytes.writeUInt32LE(size,12);bytes.writeUInt32LE(0x4e4f534a,16);content.copy(bytes,20);
 return bytes;
}

const accessor=(min,max,extra={})=>({type:'VEC3',componentType:5126,count:8,min,max,...extra});
const scene=(extra={})=>({
 scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],
 accessors:[accessor([0,0,0],[1,2,3])],...extra
});
const near=(a,b)=>a.every((value,i)=>Math.abs(value-b[i])<1e-12);

test('selected scene unions all primitives through nested rotation, scale and matrix transforms',()=>{
 const q=Math.SQRT1_2;
 const bounds=glbStaticBounds(glb(scene({
  scene:1,scenes:[{nodes:[3]},{nodes:[0,2]}],
  nodes:[{translation:[10,0,0],rotation:[0,0,q,q],children:[1]},
   {mesh:0,translation:[2,0,0],scale:[-2,3,1]},
   {mesh:1,matrix:[1,0,0,0,0,1,0,0,0,0,-1,0,-5,-1,5,1]},
   {mesh:1,translation:[500,500,500]}],
  meshes:[{primitives:[{attributes:{POSITION:0}},{attributes:{POSITION:1}}]},
   {primitives:[{attributes:{POSITION:2},mode:0}]}],
  accessors:[accessor([0,0,0],[1,2,3]),accessor([1,1,-2],[2,2,1]),accessor([0,0,0],[1,2,1])]
 })));
 assert.ok(near(bounds.min,[-5,-2,-2]),JSON.stringify(bounds));
 assert.ok(near(bounds.max,[10,2,5]),JSON.stringify(bounds));
});

test('position metadata allows embedded compressed static and normalized integer accessors',()=>{
 const source=scene({
  extensionsRequired:['KHR_draco_mesh_compression','KHR_mesh_quantization'],
  meshes:[{primitives:[{attributes:{POSITION:0},extensions:{KHR_draco_mesh_compression:{bufferView:0,attributes:{POSITION:2}}}}]}],
  accessors:[accessor([-128,0,-127],[127,64,127],{componentType:5120,normalized:true})]
 });
 assert.deepEqual(glbStaticBounds(glb(source)),{min:[-1,0,-1],max:[1,64/127,1]});
});

test('fails clearly for malformed topology, unsupported deformation and uncertain bounds',()=>{
 for(const entry of [
  {config:{nodes:[{mesh:0,children:[0]}]},pattern:/cyclic/i},
  {config:{nodes:[{mesh:0,children:[1,1]},{mesh:0}]},pattern:/repeated/i},
  {config:{nodes:[{mesh:2}]},pattern:/mesh reference/i},
  {config:{nodes:[{mesh:0,skin:0}]},pattern:/skins/i},
  {config:{nodes:[{mesh:0,extensions:{EXT_mesh_gpu_instancing:{attributes:{TRANSLATION:0}}}}]},pattern:/GPU instancing/i},
  {config:{nodes:[{mesh:0,matrix:[1,0,0,0,1,1,0,0,0,0,1,0,0,0,0,1]}]},pattern:/shear/i},
  {config:{meshes:[{primitives:[{attributes:{POSITION:0},targets:[{POSITION:0}]}]}]},pattern:/morph/i},
  {config:{meshes:[{primitives:[{attributes:{POSITION:0},mode:7}]}]},pattern:/primitive mode/i},
  {config:{accessors:[accessor(undefined,[1,2,3])]},pattern:/min\/max/i},
  {config:{accessors:[accessor([0,0,0],[0,0,0])]},pattern:/nonzero geometry/i}
 ]){
  assert.throws(()=>glbStaticBounds(glb(scene(entry.config))),entry.pattern);
 }
});

test('traversal depth is explicitly bounded',()=>{
 const nodes=Array.from({length:129},(_,i)=>i<128?{children:[i+1]}:{mesh:0});
 assert.throws(()=>glbStaticBounds(glb(scene({nodes}))),/hierarchy exceeds/i);
});
