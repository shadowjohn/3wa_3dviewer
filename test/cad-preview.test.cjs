const {test}=require('node:test');
const assert=require('node:assert/strict');
const {glbArgument,SUPPORTED}=require('../src/core.cjs');
const fs=require('node:fs/promises'),path=require('node:path');
const {cadHelper,prepareCad,cadSummary}=require('../src/cad-preview.cjs');

test('DWG and DGN are accepted by the same filters and CLI as existing models',()=>{
 for(const ext of ['.dwg','.dgn']){
  const file='D:/圖檔/my bridge'+ext.toUpperCase();
  assert.ok(SUPPORTED.includes(ext));
  assert.equal(glbArgument(['.','--smoke',file]),file);
 }
 assert.equal(glbArgument(['./model.dwg.exe']),undefined);
});

// Two line vertices or one triangle. Keep a non-sRGB colour to catch accidental conversion.
function drawing(mode){
 const count=mode===1?2:3,byteLength=count*12;
 const positions=[0,0,0,1,0,0,0,1,0].slice(0,count*3);
 const colors=[1,1,1,.25,.5,1,0,1,0].slice(0,count*3);
 const bin=Buffer.from(new Float32Array([...positions,...colors]).buffer);
 const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
  meshes:[{primitives:[{attributes:{POSITION:0,COLOR_0:1},mode,material:0}]}],
  extensionsUsed:['KHR_materials_unlit'],materials:[mode===1?{extensions:{KHR_materials_unlit:{}}}:
   {doubleSided:true,pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.8}}],
  buffers:[{byteLength:bin.length}],bufferViews:[0,byteLength].map(byteOffset=>({buffer:0,byteOffset,byteLength})),
  accessors:[{bufferView:0,componentType:5126,type:'VEC3',count,min:[0,0,0],max:[1,count-2,0]},
             {bufferView:1,componentType:5126,type:'VEC3',count}]};
 const json=JSON.stringify(doc),chunk=Buffer.from(json.padEnd(Math.ceil(json.length/4)*4));
 const words=(...values)=>Buffer.from(new Uint32Array(values).buffer);
 return Buffer.concat([words(0x46546c67,2,28+chunk.length+bin.length,chunk.length,0x4e4f534a),
  chunk,words(bin.length,0x004e4942),bin]);
}

test('local CAD files use a fixed executable and isolated outputs, preserving colours and counts',async()=>{
 const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
 const {inspectGeometry}=await import('../src/model-geometry.mjs');
 const resources=path.resolve('portable/resources');
 assert.equal(cadHelper(resources),path.join(resources,'cad/ifc_to_3dtiles.exe'));
 assert.equal(cadHelper(null),path.resolve(__dirname,'../../rvt_to_glb/ifc_to_3dtiles/target/release/ifc_to_3dtiles.exe'));
 const dirs=new Set();
 for(const [ext,mode,unsupported] of [['DWG',1,0],['dgn',4,2]]){
  const file=path.resolve('圖資 & cad (1).'+ext);
  const result=await prepareCad(file,resources,null,async (exe,args,opts)=>{
   const dir=args[4];
   assert.equal(exe,cadHelper(resources));assert.deepEqual(args,['cad-preview','--input',file,'--output',dir]);
   assert.equal(opts.cwd,dir);assert.equal(opts.shell,false);assert.equal(opts.windowsHide,true);assert.ok(opts.timeout>0);
   assert.deepEqual(await fs.readdir(dir),[]);dirs.add(dir);
   await fs.writeFile(path.join(dir,ext.toLowerCase()+'_report.json'),JSON.stringify({entity_count:1+unsupported,rendered_count:1,unsupported_count:unsupported}));
   await fs.writeFile(path.join(dir,'linework.glb'),drawing(mode));
  });
  assert.equal(result.partial,!!unsupported);assert.match(result.note,unsupported?/未支援 2/:/顯示 1 \/ 1/);
  const data=Uint8Array.from(result.bytes).buffer;
  const {scene}=await new GLTFLoader().parseAsync(data,'');
  const info=inspectGeometry(scene,true),obj=scene.children[0];
  assert.deepEqual(info,{meshes:mode===4?1:0,triangles:mode===4?1:0,points:0,segments:mode===1?1:0});
  assert.equal(obj.material.toneMapped,false);assert.equal(obj.material.vertexColors,true);
  if(mode===4){
   assert.ok(obj.material.isMeshStandardMaterial);assert.ok(obj.material.flatShading);
   assert.equal(obj.material.metalness,0);assert.equal(obj.material.roughness,.8);
  }
  assert.deepEqual(Array.from(obj.geometry.attributes.color.array.slice(0,6)),[1,1,1,.25,.5,1]);
 }
 assert.equal(dirs.size,2);
 for(const dir of dirs)await assert.rejects(fs.stat(dir),{code:'ENOENT'});
});

test('hidden entities do not count as unsupported, partial geometry and approximate DGN colours are explicit',()=>{
 const hidden={entity_count:7,rendered_count:5,hidden_count:2,unsupported_count:0};
 const dgn=cadSummary('.dgn',hidden);
 assert.equal(dgn.partial,false);
 assert.match(dgn.status,/近似配色/);assert.match(dgn.note,/隱藏 2/);assert.doesNotMatch(dgn.note,/未支援/);
 const dwg=cadSummary('.dwg',{...hidden,partial_count:3});
 assert.equal(dwg.partial,true);assert.match(dwg.status,/部分預覽/);assert.match(dwg.note,/部分幾何 3/);
 assert.doesNotMatch(dwg.status,/近似配色/);
 assert.match(cadSummary('.dwg',{...hidden,entities:[{kind:'3DSOLID',segment_count:12}]}).status,/實體線框/);
 assert.throws(()=>cadSummary('.dwg',{...hidden,partial_count:-1}),/圖元/);
});

test('DWG solid labels describe each entity, not the overall mesh and segment counts',()=>{
 const report={entity_count:2,rendered_count:2,unsupported_count:0};
 const shaded={kind:'3DSOLID',triangle_count:24,segment_count:12};
 const wire={kind:'3DSOLID',triangle_count:0,segment_count:8};
 const mesh={kind:'MESH',triangle_count:6,segment_count:3};
 const summary=(...entities)=>cadSummary('.dwg',{...report,entities});
 const full=summary(shaded,mesh);
 assert.match(full.status,/實體著色/);assert.doesNotMatch(full.note,/實體線框/);
 const edges=summary(mesh,wire);
 assert.match(edges.status,/實體線框/);assert.doesNotMatch(edges.note,/實體著色/);
 const both=summary(shaded,wire);
 assert.match(both.status,/實體著色/);assert.match(both.note,/實體線框/);
 assert.doesNotMatch(summary(mesh,mesh).status,/實體/);
 const dgn=cadSummary('.dgn',{...report,partial_count:1,entities:[shaded,
  {kind:'SHARED_CELL_INSTANCE',segment_count:6,details:{geometry:'shared cell boundary graphics'}}]});
 assert.match(dgn.status,/實體著色.*實體線框.*近似配色/);
 const complete=cadSummary('.dgn',{...report,entities:[shaded,mesh]});
 assert.match(complete.status,/實體著色/);assert.doesNotMatch(complete.status,/實體線框/);
 assert.match(cadSummary('.dgn',{...report,metadata:{skipped_models:[1]}}).status,/部分預覽.*略過模型 1/);
});

test('reject nonlocal or unexpected CAD input before launching anything',async()=>{
 for(const file of ['a.dwg','//host/share/model.dgn',path.resolve('file.dwg.exe')]){
  await assert.rejects(prepareCad(file,null,null,()=>assert.fail('unexpected process launch')),/本機 DWG/);
 }
});

test('missing helper, malformed output and conversion failures clean their own directory',async()=>{
 for(const [scenario,message] of [['missing',/找不到 CAD/],['failed',/轉檔失敗/],['empty',/圖元/],['short',/GLB/],['timeout',/超時/],['v8',/缺少 Dgn~S/],['no-visible',/沒有可預覽/]]){
  let dir;
  await assert.rejects(prepareCad(path.resolve('sample.dgn'),null,null,async (_exe,args)=>{
   dir=args[4];
   if(scenario==='missing')throw Object.assign(Error(),{code:'ENOENT'});
   if(scenario==='timeout')throw Object.assign(Error(),{killed:true});
   if(scenario==='failed')throw Error('format');
   if(scenario==='v8')throw Error('DGN V8 model decoding failed: missing /Dgn~S');
   if(scenario==='no-visible')throw Error('No supported visible geometry');
   await fs.writeFile(path.join(dir,'dgn_report.json'),JSON.stringify({entity_count:1,rendered_count:scenario==='empty'?0:1,unsupported_count:0}));
   await fs.writeFile(path.join(dir,'linework.glb'),'bad');
  }),message);
  await assert.rejects(fs.stat(dir),{code:'ENOENT'});
 }
});
