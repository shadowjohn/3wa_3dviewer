const fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const {detectBlender,runProcess}=require('../src/blend-preview.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms)),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const run=async()=>{
 const blender=await detectBlender(),packaged=process.argv.includes('--packaged'),exe=packaged?path.resolve(process.argv[2]):require('electron');
 await fs.mkdir(path.join(root,'qa'),{recursive:true});
 const dir=await fs.mkdtemp(path.join(root,'qa','blend-sync-')),folder=path.join(dir,'模型 測試');
 await fs.mkdir(folder);const source=path.join(folder,'車殼 & 測試.blend'),good=path.join(folder,'known-good.blend'),other=path.join(folder,'other.blend'),report=path.join(dir,'sync-result.json'),log=report+'.log';
 const hash=async file=>createHash('sha256').update(await fs.readFile(file)).digest('hex');
 const fixture=path.join(root,'scripts/blender/fixture.py'),edit=path.join(root,'scripts/blender/fixture_edit.py');
 const bargs=['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python'];
 const make=()=>runProcess(blender.path,[...bargs,fixture,'--',source],{timeout:60000,cwd:folder});
 const change=(input,dest,tag)=>runProcess(blender.path,[...bargs,edit,'--',input,dest,tag],{timeout:60000,cwd:folder});
 await make();await fs.copyFile(source,good);await fs.copyFile(source,other);
 const initialHash=await hash(source),timeline=[];
 const env={...process.env,BLENDER_PATH:blender.path};delete env.ELECTRON_RUN_AS_NODE;if(process.argv.includes('--auto-detect'))delete env.BLENDER_PATH;
 let outcome=null;const ctl=new AbortController();
 const task=runProcess(exe,[...(packaged?[]:['.']),source,'--smoke',report,'--smoke-blend-sync'],{cwd:root,env,signal:ctl.signal,timeout:300000}).then(()=>outcome={ok:true},error=>outcome={ok:false,error:error.message});
 const waitMarker=async(marker,limit=90000)=>{
  const start=Date.now();
  while(Date.now()-start<limit){
   const text=await fs.readFile(log,'utf8').catch(()=> '');if(text.split(/\r?\n/).includes(marker)){timeline.push({marker,ms:Date.now()-start});return;}
   if(outcome)throw Error('Viewer exited before '+marker+' '+JSON.stringify(outcome)+' '+await fs.readFile(report,'utf8').catch(()=>text.slice(-2000)));
   await delay(100);
  }
  throw Error('Timed out waiting for '+marker+' '+await fs.readFile(log,'utf8').catch(()=> ''));
 };
 try{
  await waitMarker('blend-smoke-ready');assert.equal(await hash(source),initialHash,'initial viewer mutated source');
  const broken=source+'.replacement';await fs.writeFile(broken,'synthetic corrupt Blender data');await fs.rename(broken,source);const brokenHash=await hash(source);
  await waitMarker('blend-smoke-failure-retained');assert.equal(await hash(source),brokenHash,'failed preview modified corrupt file');
  await change(good,source,'first');const firstHash=await hash(source);assert.notEqual(firstHash,initialHash);
  await waitMarker('blend-smoke-recording');assert.equal(await hash(source),firstHash,'recovery conversion mutated source');
  await change(source,source,'second');const secondHash=await hash(source);assert.notEqual(secondHash,firstHash);
  await waitMarker('blend-smoke-switched');assert.equal(await hash(source),secondHash,'recording or sync mutated source');
  const touched=new Date(Date.now()+1000);await fs.utimes(source,touched,touched);
  // Immediate metadata change guarantees an event during detached-watcher observation,
  // even on a slow CPU while the next real Blender save is starting.
  await change(source,source,'detached');const finalHash=await hash(source);assert.notEqual(finalHash,secondHash);
  await task;
  const result=JSON.parse(await fs.readFile(report,'utf8'));
  assert.ok(result.ok,JSON.stringify(result));assert.equal(await hash(source),finalHash,'viewer mutated source after switch');
  const summary={ok:true,blenderVersion:blender.version,packaged,exe,report,sourceHashes:{initialHash,brokenHash,firstHash,secondHash,finalHash},timeline,...result};
  await fs.writeFile(path.join(dir,'summary.json'),JSON.stringify(summary,null,2));console.log(JSON.stringify({dir,...summary},null,2));
 }catch(error){ctl.abort();await task;console.error('QA evidence:',dir);throw error;}
};
run().catch(error=>{console.error(error);process.exitCode=1});
