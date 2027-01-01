const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os');
const {detectBlender,prepareBlend,clearBlendCache,runProcess}=require('../src/blend-preview.cjs');
const {validateGlb}=require('../src/core.cjs');
const fixtureScript=path.resolve(__dirname,'../scripts/blender/fixture.py');

test('invalid explicit Blender path fails clearly instead of silently falling back',async()=>{
 await assert.rejects(detectBlender({blenderPath:path.join(os.tmpdir(),'not-a-real-blender.exe')}),/Blender/);
 await assert.rejects(detectBlender({blenderPath:process.execPath}),/Blender/);
});
test('background process cancellation and deadline really terminate child',async()=>{
 const ctl=new AbortController(),t=setTimeout(()=>ctl.abort(),100);
 try{await assert.rejects(runProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{signal:ctl.signal,timeout:5000}),/abort|取消/i);}finally{clearTimeout(t);}
 await assert.rejects(runProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:100}),/timeout|逾時/i);
});
test('corrupt input never produces a committed cache entry, validation precedes export',async(t)=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-blend-test-'));
 try{
  const source=path.join(root,'損毀.blend'),cacheDir=path.join(root,'cache');
  await fs.writeFile(source,'not a Blender file');
  await assert.rejects(prepareBlend(source,{cacheDir,blenderPath:path.join(root,'missing.exe')}),/Blender|blend/i);
  assert.equal((await fs.readFile(source,'utf8')),'not a Blender file');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('actual Blender: Unicode PBR external and packed textures, rig, morph, modifier, cache and dependencies', {timeout:240000}, async(t)=>{
 let blender;try{blender=await detectBlender();}catch(err){if(process.env.BLENDER_PATH)throw err;return t.skip('No compatible local Blender');}
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-blend-real-'));
 try{
  const dir=path.join(root,'模型 測試'); await fs.mkdir(dir);
  const source=path.join(dir,'測試 # model.blend'),cacheDir=path.join(root,'cache');
  const png=path.join(dir,'external.png');
  await runProcess(blender.path,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',fixtureScript,'--',source],{timeout:120000});
  const original=await fs.readFile(source), messages=[];
  const opts={cacheDir,blenderPath:blender.path,onProgress:phase=>messages.push(phase)};
  const a=await prepareBlend(source,opts);
  assert.equal(a.cacheHit,false); assert.equal(a.version,blender.version); assert.deepEqual(await fs.readFile(source),original);
  assert.ok(a.dependencies.includes(png)); assert.ok(a.dependencies.includes(path.join(dir,'part.blend')));validateGlb(a.bytes);
  await assert.rejects(fs.access(path.join(dir,'embedded-executed.txt')));
  assert.ok(a.json.nodes.some(x=>x.name==='UnicodeParent'));
  assert.ok(a.json.nodes.some(x=>x.name==='LinkedObject'));
  const unit=a.json.nodes[a.json.scenes[a.json.scene||0].nodes[0]];assert.equal(unit.name,'3WA scene unit scale');assert.ok(unit.scale.every(v=>Math.abs(v-.01)<1e-7));
  const subdiv=a.json.nodes.find(x=>x.name==='SubdivisionCube');assert.ok(a.json.accessors[a.json.meshes[subdiv.mesh].primitives[0].indices].count>36);
  assert.ok(a.json.skins?.length>0);assert.ok(a.json.animations?.length>0);assert.ok(a.json.meshes.some(x=>x.primitives.some(y=>y.targets?.length>0)));
  assert.ok(a.json.images?.length>=2);assert.ok(a.json.materials.some(x=>x.pbrMetallicRoughness?.baseColorTexture));
  assert.ok(a.json.meshes.some(x=>x.primitives.some(y=>y.attributes.TEXCOORD_0!==undefined)));
  messages.length=0;
  const b=await prepareBlend(source,opts); assert.equal(b.cacheHit,true); assert.equal(a.glbPath,b.glbPath);assert.ok(!messages.includes('converting'));
  // A separate Node process must not even spawn Blender --version on cache hit.
  const prod=path.resolve(__dirname,'../src/blend-preview.cjs');
  const code='const cp=require("node:child_process"); cp.spawn=()=>{throw Error("Unexpected child spawn")}; require('+JSON.stringify(prod)+').prepareBlend('+JSON.stringify(source)+','+JSON.stringify({cacheDir,blenderPath:blender.path})+').then(r=>{if(!r.cacheHit)process.exitCode=1;}).catch(e=>{console.error(e);process.exitCode=1;});';
  await runProcess(process.execPath,['-e',code],{timeout:10000});
  const elapsed=[a.elapsedMs,b.elapsedMs];t.diagnostic('Blender '+a.version+' first/cache '+elapsed.join('/')+' ms');
  const now=new Date(Date.now()+3000); await fs.copyFile(path.join(dir,'packed.png'),png);await fs.utimes(png,now,now);
  const c=await prepareBlend(source,opts);assert.equal(c.cacheHit,false);assert.notEqual(c.glbPath,a.glbPath);assert.notDeepEqual(c.bytes,a.bytes);
  await fs.utimes(path.join(dir,'part.blend'),now,now);
  const linked=await prepareBlend(source,opts);assert.equal(linked.cacheHit,false);assert.notEqual(linked.glbPath,c.glbPath);
  await fs.utimes(source,now,now);
  const [d,e]=await Promise.all([prepareBlend(source,opts),prepareBlend(source,opts)]);assert.equal(d.glbPath,e.glbPath);assert.equal(d.cacheHit,false);
  const f=await prepareBlend(source,{...opts,force:true});assert.equal(f.cacheHit,false);assert.notEqual(f.glbPath,d.glbPath);
  await fs.writeFile(f.glbPath,'broken cache');const g=await prepareBlend(source,opts);assert.equal(g.cacheHit,false);assert.notEqual(g.glbPath,f.glbPath);validateGlb(g.bytes);
  const cancel=new AbortController();let cancelTimer;
  try{
   await assert.rejects(prepareBlend(source,{...opts,force:true,signal:cancel.signal,onProgress:stage=>{if(stage==='converting')cancelTimer=setTimeout(()=>cancel.abort(),50);}}),/abort|取消/);
   const ownFiles=await fs.readdir(path.join(cacheDir,'blend-v1'));
   assert.equal(ownFiles.some(name=>name.startsWith('.job-')||name.startsWith('lock-')),false,'cancelled caller must settle after its owned job and lock are gone');
  }finally{clearTimeout(cancelTimer);}
  await clearBlendCache(cacheDir);
  assert.equal(await fs.readFile(source).then(b=>b.length),original.length);
  const corrupt=path.join(dir,'bad.blend');await fs.writeFile(corrupt,'this is not Blender');
  await assert.rejects(prepareBlend(corrupt,opts),/Blender|blend/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});