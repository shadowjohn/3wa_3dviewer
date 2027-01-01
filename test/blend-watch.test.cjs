const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {watchBlend,readFingerprint}=require('../src/blend-watch.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function eventually(fn,timeout=4000){const until=Date.now()+timeout;while(Date.now()<until){if(fn())return;await delay(20);}assert.fail('Watcher did not signal stable file in time');}
test('watcher debounces edits, replacement, missing source and ignores backups',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-watch-')),source=path.join(dir,'模型 檔.blend'),texture=path.join(dir,'tex.png');
 await fs.writeFile(source,'a');await fs.writeFile(texture,'red');const calls=[];
 const fingerprints=await Promise.all([source,texture].map(readFingerprint));
 const w=watchBlend({source,fingerprints,pollMs:30,stableMs:100,onChange:changed=>calls.push(changed)});
 t.after(async()=>{w.close();await fs.rm(dir,{recursive:true,force:true})});
 await delay(80);await fs.writeFile(source+'1','backup');await delay(200);assert.equal(calls.length,0);
 await fs.writeFile(source,'ab');await delay(30);await fs.writeFile(source,'abc');await delay(30);await fs.unlink(source);await delay(180);assert.equal(calls.length,0);
 await fs.writeFile(source,'abcd');await eventually(()=>calls.length===1);assert.deepEqual(calls[0],[source]);
 await fs.writeFile(texture,'blue');await eventually(()=>calls.length===2);assert.deepEqual(calls[1],[texture]);
 w.close();await fs.writeFile(source,'abcde');await delay(220);assert.equal(calls.length,2);
});
test('watcher starts from converted fingerprints and does not miss save before registration',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-watch-')),source=path.join(dir,'a.blend');await fs.writeFile(source,'first');
 const old=await readFingerprint(source);await fs.writeFile(source,'second-longer');const calls=[];
 const w=watchBlend({source,fingerprints:[old],pollMs:30,stableMs:80,onChange:changes=>calls.push(changes)});
 t.after(async()=>{w.close();await fs.rm(dir,{recursive:true,force:true})});await eventually(()=>calls.length===1);assert.deepEqual(calls[0],[source]);
});
test('reconfiguring dependencies preserves conversion fingerprints for subsequent edits',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-watch-')),source=path.join(dir,'a.blend'),dep=path.join(dir,'new.png');await fs.writeFile(source,'first');await fs.writeFile(dep,'v1');const calls=[];
 const w=watchBlend({source,fingerprints:[await readFingerprint(source)],pollMs:35,stableMs:100,onChange:x=>calls.push(x)});
 t.after(async()=>{w.close();await fs.rm(dir,{recursive:true,force:true})});const fingerprints=await Promise.all([source,dep].map(readFingerprint));await fs.writeFile(dep,'v2-new');w.setFingerprints(fingerprints);await eventually(()=>calls.length===1);assert.deepEqual(calls[0],[dep]);
});
