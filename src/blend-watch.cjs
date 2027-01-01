const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');

// Fingerprints describe the source/dependency snapshot Blender actually converted.
// Watching directories (not the inode) also catches Blender's atomic file replacement.
async function readFingerprint(file){
 try{
  const s=await fsp.stat(file);
  if(s.isFile())return {path:file,size:s.size,mtimeMs:Math.trunc(s.mtimeMs),ctimeMs:Math.trunc(s.ctimeMs),ino:s.ino};
 }catch{}
 return {path:file,size:null,mtimeMs:null,ctimeMs:null,ino:null};
}
const same=(a,b)=>!!a&&!!b&&a.path===b.path&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&a.ino===b.ino;
function watchBlend({source,fingerprints,onChange,pollMs=500,stableMs=850}){
 let closed=false,baseline=[],pending=null,pendingSince=0,watchers=[],timer,revision=0,busy=false,rerun=false;
 const norm=s=>process.platform==='win32'?s.toLowerCase():s;
 function rebuild(next){
  revision++;for(const w of watchers)w.close();watchers=[];
  const files=new Map(next.map(f=>[norm(f.path),f]));
  if(!files.has(norm(source)))files.set(norm(source),{path:source,size:null,mtimeMs:null,ctimeMs:null,ino:null});
  baseline=[...files.values()];
  pending=null;pendingSince=0;
  const dirs=new Map();
  for(const {path:file} of baseline){const dir=path.dirname(file);if(!dirs.has(dir))dirs.set(dir,new Set());dirs.get(dir).add(norm(path.basename(file)));}
  for(const [dir,names] of [...dirs].slice(0,128)){
   try{
    const w=fs.watch(dir,{persistent:false},(_event,name)=>{if(!name||names.has(norm(String(name))))void scan();});
    w.on('error',()=>w.close());watchers.push(w);
   }catch{} // polling still catches missing or renamed directories
  }
  void scan();
 }
 async function scan(){
  if(closed)return;
  if(busy){rerun=true;return;}
  busy=true;
  const ver=revision,old=baseline;
  try{
   const now=[];
   // Bound filesystem fan-out even for a texture-heavy scene. For directories
   // above the native watch cap, this periodic scan is still authoritative.
   for(let i=0;i<old.length;i+=64){now.push(...await Promise.all(old.slice(i,i+64).map(f=>readFingerprint(f.path))));if(closed||ver!==revision)return;}
   if(closed||ver!==revision)return;
   const changed=now.filter((f,i)=>!same(f,old[i])).map(f=>f.path);
   // Do not launch Blender until source exists again and its save is stable.
   if(!changed.length||now.find(f=>norm(f.path)===norm(source))?.size===null){pending=null;pendingSince=0;return;}
   if(!pending||!now.every((f,i)=>same(f,pending[i]))){pending=now;pendingSince=Date.now();return;}
   if(Date.now()-pendingSince>=stableMs){
    baseline=now;pending=null;pendingSince=0;
    try{Promise.resolve(onChange(changed)).catch(()=>{});}catch{}
   }
  }finally{busy=false;if(rerun&&!closed){rerun=false;void scan();}}
 }
 rebuild(fingerprints||[]);
 timer=setInterval(scan,pollMs);timer.unref?.();
 return {setFingerprints(next){if(!closed)rebuild(next);},close(){if(closed)return;closed=true;revision++;clearInterval(timer);watchers.forEach(w=>w.close());watchers=[];}};
}
module.exports={watchBlend,readFingerprint};
