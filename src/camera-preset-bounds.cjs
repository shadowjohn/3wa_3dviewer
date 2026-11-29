const {validateGlb}=require('./core.cjs');

const NODE_LIMIT=32768;
const DEPTH_LIMIT=128;
const PRIMITIVE_LIMIT=131072;
const IDENTITY=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const INTEGER_RANGES=new Map([
 [5120,[-128,127]], [5121,[0,255]], [5122,[-32768,32767]], [5123,[0,65535]]
]);

const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const vector=(value,length)=>Array.isArray(value)&&value.length===length&&value.every(Number.isFinite);
function at(items,index,name){
 if(!Array.isArray(items)||!Number.isSafeInteger(index)||index<0||!object(items[index])){
  throw Error('Invalid GLB '+name+' reference for camera preset.');
 }
 return items[index];
}

function nodeMatrix(node){
 if(node.matrix!==undefined){
  const m=node.matrix;
  if(node.translation!==undefined||node.rotation!==undefined||node.scale!==undefined||
     !vector(m,16)||m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1){
   throw Error('Invalid affine GLB node matrix for camera preset.');
  }
  // GLTFLoader decomposes node matrices to TRS. Reject shear or zero axes
  // here so the bounds use the same transform as the renderer.
  const columns=[m.slice(0,3),m.slice(4,7),m.slice(8,11)];
  const axes=columns.map(column=>{
   const norm=Math.hypot(...column);
   if(!Number.isFinite(norm)||norm===0)throw Error('Invalid singular GLB node matrix for camera preset.');
   return column.map(value=>value/norm);
  });
  for(const [a,b] of [[0,1],[0,2],[1,2]]){
   if(Math.abs(axes[a].reduce((dot,value,i)=>dot+value*axes[b][i],0))>1e-5){
    throw Error('GLB node matrix shear is not supported by camera presets.');
   }
  }
  return m;
 }
 const t=node.translation??[0,0,0], q=node.rotation??[0,0,0,1], s=node.scale??[1,1,1];
 if(!vector(t,3)||!vector(q,4)||!vector(s,3)||Math.abs(Math.hypot(...q)-1)>1e-5){
  throw Error('Invalid GLB node translation, rotation, or scale for camera preset.');
 }
 const [x,y,z,w]=q,[sx,sy,sz]=s;
 return [
  (1-2*(y*y+z*z))*sx, 2*(x*y+w*z)*sx, 2*(x*z-w*y)*sx, 0,
  2*(x*y-w*z)*sy, (1-2*(x*x+z*z))*sy, 2*(y*z+w*x)*sy, 0,
  2*(x*z+w*y)*sz, 2*(y*z-w*x)*sz, (1-2*(x*x+y*y))*sz, 0,
  t[0],t[1],t[2],1
 ];
}

function worldMatrix(parent,local){
 const out=new Array(16);
 for(let col=0;col<16;col+=4){
  for(let axis=0;axis<4;axis++){
   out[col+axis]=parent[axis]*local[col]+parent[axis+4]*local[col+1]+
    parent[axis+8]*local[col+2]+parent[axis+12]*local[col+3];
  }
 }
 if(!out.every(Number.isFinite))throw Error('GLB node transform overflow for camera preset.');
 return out;
}

function positionBounds(accessor){
 const {min,max,componentType,type,count,normalized=false}=accessor,range=INTEGER_RANGES.get(componentType);
 if(type!=='VEC3'||!Number.isSafeInteger(count)||count<1||!vector(min,3)||!vector(max,3)||
    min.some((value,i)=>value>max[i])||typeof normalized!=='boolean'||
    (!range&&(componentType!==5126||normalized))){
  throw Error('Camera presets require valid POSITION min/max for each GLB primitive.');
 }
 if(range&&[...min,...max].some(value=>!Number.isInteger(value)||value<range[0]||value>range[1])){
  throw Error('Invalid quantized GLB POSITION min/max for camera preset.');
 }
 if(!normalized)return {min,max};
 // POSITION limits for normalized accessors refer to the stored values.
 const unit=value=>Math.max(-1,value/range[1]);
 return {min:min.map(unit),max:max.map(unit)};
}

function expandBounds(out,bounds,matrix){
 for(let axis=0;axis<3;axis++){
  let min=matrix[axis+12],max=min;
  // Each row of the affine matrix gives one world axis. Taking the low
  // and high contributions is equivalent to transforming all eight corners.
  for(let i=0;i<3;i++){
   const coefficient=matrix[4*i+axis];
   const a=coefficient*bounds.min[i],b=coefficient*bounds.max[i];
   min+=Math.min(a,b);max+=Math.max(a,b);
  }
  if(!Number.isFinite(min)||!Number.isFinite(max))throw Error('GLB POSITION bounds overflow for camera preset.');
  out.min[axis]=Math.min(out.min[axis],min);
  out.max[axis]=Math.max(out.max[axis],max);
 }
}

function glbStaticBounds(bytes){
 const gltf=validateGlb(bytes);
 if(gltf.extensions?.CESIUM_RTC||gltf.extensionsUsed?.includes('CESIUM_RTC')||
    gltf.extensionsRequired?.includes('CESIUM_RTC')){
  throw Error('Camera presets do not support GLB CESIUM_RTC transforms.');
 }
 const scene=at(gltf.scenes,gltf.scene??0,'default scene');
 const bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
 const stack=[],seen=new Set(),accessorBounds=new Map();
 let primitiveCount=0;
 function push(indices,parent,depth){
  if(indices===undefined)return;
  if(!Array.isArray(indices))throw Error('Invalid GLB scene hierarchy for camera preset.');
  if(indices.length===0)return;
  if(depth>DEPTH_LIMIT||seen.size+indices.length>NODE_LIMIT){
   throw Error('GLB scene hierarchy exceeds the camera preset budget.');
  }
  for(const index of indices){
   const node=at(gltf.nodes,index,'scene node');
   if(seen.has(index))throw Error('GLB default scene has a cyclic or repeated node reference.');
   seen.add(index);stack.push({node,parent,depth});
  }
 }
 push(scene.nodes,IDENTITY,1);
 while(stack.length){
  const {node,parent,depth}=stack.pop();
  if(node.skin!==undefined||node.weights!==undefined||node.extensions?.EXT_mesh_gpu_instancing!==undefined){
   throw Error('Camera presets require static GLB geometry without skins, morph targets, or GPU instancing.');
  }
  const matrix=worldMatrix(parent,nodeMatrix(node));
  push(node.children,matrix,depth+1);
  if(node.mesh===undefined)continue;
  const mesh=at(gltf.meshes,node.mesh,'mesh');
  if(!Array.isArray(mesh.primitives)||mesh.primitives.length===0)throw Error('Invalid GLB mesh primitives for camera preset.');
  if(mesh.weights!==undefined)throw Error('Camera presets do not support GLB morph targets.');
  primitiveCount+=mesh.primitives.length;
  if(primitiveCount>PRIMITIVE_LIMIT)throw Error('GLB primitives exceed the camera preset budget.');
  for(const primitive of mesh.primitives){
   if(!object(primitive)||(primitive.mode!==undefined&&
      (!Number.isInteger(primitive.mode)||primitive.mode<0||primitive.mode>6))){
    throw Error('Invalid GLB primitive mode for camera preset.');
   }
   if(primitive.targets!==undefined)throw Error('Camera presets do not support GLB morph targets.');
   const index=primitive.attributes?.POSITION;
   if(!accessorBounds.has(index))accessorBounds.set(index,positionBounds(at(gltf.accessors,index,'POSITION accessor')));
   expandBounds(bounds,accessorBounds.get(index),matrix);
  }
 }
 const size=Math.hypot(...bounds.max.map((value,i)=>value-bounds.min[i]));
 if(!primitiveCount||!Number.isFinite(size)||size===0)throw Error('GLB default scene has no finite, nonzero geometry bounds.');
 return bounds;
}

module.exports={glbStaticBounds};
