const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {blendSettings,saveBlendSettings,validateBlendSettings,createBlendSession}=require('../src/blend-session.cjs');
test('settings persist only validated fields and default to automatic detection, sync off',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-settings-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 assert.deepEqual(await blendSettings(dir),{blenderPath:'',autoSync:false});
 const exe=path.resolve('Blender Foundation/blender.exe');
 const wanted={blenderPath:exe,autoSync:true};assert.deepEqual(await saveBlendSettings(dir,wanted),wanted);
 assert.deepEqual(await blendSettings(dir),wanted);
 for(const invalid of [{blenderPath:'relative',autoSync:true},{blenderPath:'//server/share/blender.exe',autoSync:true},{blenderPath:exe,autoSync:'yes'},{blenderPath:exe,autoSync:true,other:1}])assert.throws(()=>validateBlendSettings(invalid));
});
test('display snapshots are session-owned and retained while a recording pins one',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-snapshot-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const session=createBlendSession(dir);
 const a=await session.create(1,Buffer.from('first'));const b=await session.create(2,Buffer.from('second'));assert.notEqual(a,b);
 assert.equal(await fs.readFile(a,'utf8'),'first');const release=session.pin(a);
 await session.retire(a);assert.equal(await fs.readFile(a,'utf8'),'first');
 await release();await assert.rejects(fs.stat(a),{code:'ENOENT'});
 await assert.rejects(session.retire(path.join(dir,'other.glb')),/owned/);
 await session.close();await assert.rejects(fs.stat(b),{code:'ENOENT'});
});
