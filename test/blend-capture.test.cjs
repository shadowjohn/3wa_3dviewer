const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {validateRequest}=require('../src/capture-policy.cjs'),{director}=require('../src/director-policy.cjs'),{readScene}=require('../src/director-job.cjs');
function glb(uri){const json=Buffer.from(JSON.stringify({asset:{version:'2.0'},...(uri?{buffers:[{byteLength:1,uri}]}:{})}));const hdr=Buffer.alloc(20);hdr.write('glTF');hdr.writeUInt32LE(2,4);const size=Math.ceil(json.length/4)*4;hdr.writeUInt32LE(20+size,8);hdr.writeUInt32LE(size,12);hdr.write('JSON',16);return Buffer.concat([hdr,json,Buffer.alloc(size-json.length,32)]);}
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'viewer-blend-snapshot-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:3}));return root;}
const plan=file=>({version:1,seconds:1,camera:[{time:0,position:[0,0,3],lookAt:[0,0,0],fov:45},{time:1,position:[0,0,3],lookAt:[0,0,0],fov:45}],objects:[{id:'model',file}]});
test('capture accepts .blend only within canonical allowed roots',async t=>{
 const root=await fixture(t),other=await fixture(t),input=path.join(root,'test 模型.blend'),outside=path.join(other,'test.blend');
 await fs.writeFile(input,'fixture');await fs.writeFile(outside,'fixture');
 assert.equal((await validateRequest({modelPath:input},[root])).modelPath,await fs.realpath(input));
 await assert.rejects(validateRequest({modelPath:outside},[root]),/allowed roots/i);
});
test('director accepts relative blend input, still rejects traversal and arbitrary external references',async t=>{
 const root=await fixture(t),input=path.join(root,'model file.blend'),scenePath=path.join(root,'scene.json');
 await fs.writeFile(input,'fixture');await fs.writeFile(scenePath,JSON.stringify(plan('model file.blend')));
 assert.equal(director(plan('parts/model.BLEND')).objects[0].file,'parts/model.BLEND');
 for(const bad of ['../m.blend','C:/m.blend','https://example.test/m.blend','//share/m.blend','a/x.py'])assert.throws(()=>director(plan(bad)));
 assert.deepEqual((await readScene(scenePath,[root])).models,[await fs.realpath(input)]);
});
test('stage once in private directory; source edits and cache cleanup cannot change rendered GLB',async t=>{
 const {stageRenderable}=require('../src/blend-snapshot.cjs');
 const root=await fixture(t),stage=await fixture(t),input=path.join(root,'x.blend'),target=path.join(stage,'model-0.glb'),bytes=glb();
 await fs.writeFile(input,'old file');
 let calls=0;
 const result=await stageRenderable(input,{roots:[root],target,blendOptions:{cacheDir:stage}},async source=>{calls++;assert.equal(source,await fs.realpath(input));return {bytes,version:'5.3.1',cacheHit:false};});
 assert.equal(calls,1);assert.equal(result.source.name,'x.blend');assert.equal(result.sha256,createHash('sha256').update(bytes).digest('hex'));
 await fs.writeFile(input,'new file');assert.deepEqual(await fs.readFile(target),bytes);
 await assert.rejects(stageRenderable(input,{roots:[stage],target:path.join(stage,'forbidden.glb')},async()=>{throw Error('must not run Blender');}),/allowed roots/i);
});
test('reject invalid, external-resource, oversized or cancelled converted GLB without publishing anything',async t=>{
 const {stageRenderable}=require('../src/blend-snapshot.cjs'),root=await fixture(t),stage=await fixture(t),input=path.join(root,'x.blend');
 await fs.writeFile(input,'fake');const target=path.join(stage,'model.glb');
 for(const bytes of [Buffer.from('bad'),glb('https://example.invalid/file.bin')]){
  await assert.rejects(stageRenderable(input,{roots:[root],target},async()=>({bytes})));
  assert.deepEqual(await fs.readdir(stage),[]);
 }
 await assert.rejects(stageRenderable(input,{roots:[root],target,maxBytes:32},async()=>({bytes:glb()})),/limit|size/i);
 const ac=new AbortController();ac.abort();
 await assert.rejects(stageRenderable(input,{roots:[root],target,signal:ac.signal},async()=>({bytes:glb()})));
 assert.deepEqual(await fs.readdir(stage),[]);
});
