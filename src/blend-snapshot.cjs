const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {allowedFile}=require('./capture-policy.cjs'),{validateGlb}=require('./core.cjs');
const MB=1024**2,MAX_BLEND_BYTES=1024*MB,MAX_GLB_BYTES=256*MB;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
// Read a bounded snapshot, not a source path which may be replaced mid-recording.
async function readStable(file,maxBytes,signal){
 const fd=await fs.open(file,'r');
 try{
  const stat=await fd.stat({bigint:true});
  if(!stat.isFile()||stat.size<20n||stat.size>BigInt(maxBytes))throw Error('Invalid render model size or outside limit.');
  const bytes=Buffer.alloc(Number(stat.size));
  for(let offset=0;offset<bytes.length;){
   signal?.throwIfAborted();
   const {bytesRead}=await fd.read(bytes,offset,Math.min(4*MB,bytes.length-offset),offset);
   if(!bytesRead)throw Error('Model changed while reading.');
   offset+=bytesRead;
  }
  const end=await fd.stat({bigint:true});
  if(end.size!==stat.size||end.mtimeNs!==stat.mtimeNs||end.ctimeNs!==stat.ctimeNs)throw Error('Model changed while reading.');
  signal?.throwIfAborted();
  return bytes;
 }finally{await fd.close();}
}
function safeSourceName(name,file){
 return typeof name==='string'&&name.length>0&&name.length<256&&path.basename(name)===name&&!/[\r\n\0\\/]/.test(name)?name:path.basename(file);
}
// Headless uses the same local preferences as the corresponding portable Viewer.
async function localBlendOptions(overrides={}){
 if(Object.hasOwn(overrides,'blenderPath'))return overrides;
 const {defaultBlendCacheDir}=require('./blend-preview.cjs'),{blendSettings}=require('./blend-session.cjs');
 const portable=overrides.cacheDir||defaultBlendCacheDir();
 const base=process.platform==='win32'?(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming')):
    process.platform==='darwin'?path.join(os.homedir(),'Library','Application Support'):
    (process.env.XDG_CONFIG_HOME||path.join(os.homedir(),'.config'));
 const candidates=overrides.cacheDir?[portable]:[portable,path.join(base,'3wa_3dviewer')];
 for(const dir of candidates){
  try{if(!(await fs.stat(path.join(dir,'blend-settings.json'))).isFile())continue;}catch{continue;}
  const {blenderPath}=await blendSettings(dir);
  return {...overrides,cacheDir:dir,blenderPath:blenderPath||undefined};
 }
 return overrides;
}
// No caller controls the output location through a model request: only the trusted
// job orchestrator chooses it. Source permission is checked BEFORE invoking Blender.
// Renderer jobs then read immutable snapshots inside that one private job directory.
async function readRenderable(file,{roots,extensions=['.glb','.blend'],maxBytes=MAX_GLB_BYTES,blendOptions={},signal,sourceName}={},convert){
 signal?.throwIfAborted();
 const ext=path.extname(typeof file==='string'?file:'').toLowerCase();
 const real=await allowedFile(file,roots,extensions,ext==='.blend'?MAX_BLEND_BYTES:maxBytes);
 if(path.extname(real).toLowerCase()!==ext)throw Error('Model link target has a different extension.');
 const source={name:safeSourceName(sourceName,file)};
 let bytes,blend;
 if(ext==='.blend'){
  source.bytes=(await fs.stat(real)).size;
  const config=convert?blendOptions:await localBlendOptions(blendOptions);
  const result=await (convert||require('./blend-preview.cjs').prepareBlend)(real,{...config,signal});
  signal?.throwIfAborted();
  bytes=Buffer.isBuffer(result.bytes)?result.bytes:Buffer.from(result.bytes);
  blend={version:result.version,cacheHit:result.cacheHit,elapsedMs:result.elapsedMs,warnings:result.warnings};
 }else bytes=await readStable(real,maxBytes,signal);
 if(bytes.length<20||bytes.length>maxBytes)throw Error('Converted model size exceeds render limit.');
 const json=validateGlb(bytes);
 signal?.throwIfAborted();
 return {bytes,json,sha256:hash(bytes),source,...(blend&&{blend})};
}
async function stageRenderable(file,{target,...options},convert){
 const rendered=await readRenderable(file,options,convert);
 options.signal?.throwIfAborted();
 await fs.writeFile(target,rendered.bytes,{flag:'wx'});
 return {...rendered,glbPath:target};
}
module.exports={readRenderable,stageRenderable,MAX_BLEND_BYTES,MAX_GLB_BYTES,safeSourceName,localBlendOptions};
