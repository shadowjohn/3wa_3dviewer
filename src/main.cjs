const {prepareTileset}=require('./tileset.cjs');
const {prepareDae}=require('./dae-assets.cjs');
const {app,BrowserWindow,ipcMain,dialog,session,shell}=require('electron');
app.setName('3wa_3dviewer');if(process.platform==='win32')app.setAppUserModelId('tw.3wa.3dviewer');
const fs=require('node:fs/promises'), path=require('node:path');
const {pathToFileURL}=require('node:url');
const {glbArgument,validateGlb,unpackB3dm,embedGltf,vrmInfo,SUPPORTED,CAD_FORMATS}=require('./core.cjs');
const {cadHelper,prepareCad}=require('./cad-preview.cjs');
const {prepareBlend,detectBlender,clearBlendCache}=require('./blend-preview.cjs');
const {watchBlend}=require('./blend-watch.cjs');
const {blendSettings,saveBlendSettings,validateBlendSettings,createBlendSession}=require('./blend-session.cjs');
const {createHash,randomUUID}=require('node:crypto');
const {validateObj,validateStl}=require('./input-validation.cjs');
const {validatePly}=require('./ply.cjs');const {prepareThreeMF,MAX:THREE_MF_LIMIT}=require('./three-mf.cjs');
const {prepareObj}=require('./obj-assets.cjs');
const {DISPLAY_VERSION,checkUpdates}=require('./version.cjs');
const {FORMATS,registerSelected}=require('./associations.cjs');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const smokeIndex=process.argv.indexOf('--smoke');
const smokeFile=smokeIndex>=0?process.argv[smokeIndex+1]:null;
const blendSmoke=!!smokeFile&&process.argv.includes('--smoke-blend-sync');
const log=(...args)=>{if(smokeFile)require('node:fs').appendFileSync(smokeFile+'.log',args.map(String).join(' ')+'\n');};
const base=app.isPackaged?path.dirname(process.execPath):path.resolve(__dirname,'..');
const cadResources=app.isPackaged?process.resourcesPath:null;
const hasCad=()=>require('node:fs').existsSync(cadHelper(cadResources));
const availableFormats=()=>hasCad()?FORMATS:FORMATS.filter(ext=>!CAD_FORMATS.includes(ext));
const pendingCad=new Set();
let cadJob;
const cache=smokeFile?path.join(path.dirname(smokeFile),'cache-'+process.pid):path.join(base,'portable-data');
// Use existing portable data when writable; otherwise Electron's per-user data.
try{const f=require('node:fs');f.mkdirSync(cache,{recursive:true});const probe=path.join(cache,'.write-'+randomUUID());f.closeSync(f.openSync(probe,'wx'));f.unlinkSync(probe);app.setPath('userData',cache);}catch{}
const userData=app.getPath('userData'),blendCache=userData,displaySession=createBlendSession(userData);
let settings={blenderPath:'',autoSync:false};
const readSettings=blendSettings(userData).then(value=>{settings=value;});
let settingsQueue=Promise.resolve();const settingsAbort=new AbortController();
let activeBlend=null,pendingBlend=null,blendApproval=null,blendJob=null,blendWatcher=null,syncQueued=false,closing=false;
const pendingConversions=new Set(),pendingExports=new Set();
let loadingRequest=0;
const blendOptions=()=>({cacheDir:blendCache,resourcesPath:cadResources,blenderPath:settings.blenderPath||undefined});
let win,selected=glbArgument(process.argv.slice(1)),loadedPath,ready=false,loadRequest=0,releaseURL=null,turntableJob;
const html=path.join(__dirname,'../web/index.html');
function trusted(e){return e.sender===win?.webContents&&e.senderFrame?.url===pathToFileURL(html).href;}
function handle(name,fn){ipcMain.handle(name,(e,...args)=>{if(!trusted(e))throw Error('Unauthorized sender');return fn(...args);});}
function stopBlendWatch(){blendWatcher?.close();blendWatcher=null;syncQueued=false;}
async function retire(snapshot){if(snapshot?.renderPath)await displaySession.retire(snapshot.renderPath).catch(()=>{});}
function dropPending(){const old=pendingBlend;pendingBlend=null;if(old)void retire(old);}
function watchActive(reset=false){
 if(!settings.autoSync||!activeBlend||closing){stopBlendWatch();return;}
 if(reset||!blendWatcher){
  stopBlendWatch();
  const source=activeBlend.sourcePath;
  blendWatcher=watchBlend({source,fingerprints:activeBlend.fingerprints,onChange:()=>{
   if(activeBlend?.sourcePath!==source||closing||!settings.autoSync)return;
   syncQueued=true;drainSync();
  }});
 }else blendWatcher.setFingerprints(activeBlend.fingerprints);
}
function drainSync(){
 if(closing||!syncQueued||!settings.autoSync||!activeBlend||loadingRequest||blendJob||pendingBlend||blendApproval||turntableJob)return;
 syncQueued=false;const source=activeBlend.sourcePath;
 const operation=model(source,{sync:true}).then(payload=>{
  if(payload&&!closing&&!win?.isDestroyed())win.webContents.send('blend-update',payload);
 }).catch(err=>{
  if(!closing&&activeBlend?.sourcePath===source&&!blendJob)win.webContents.send('blend-update',{error:err.message,sync:true});
 }).finally(()=>{pendingConversions.delete(operation);if(!pendingBlend)drainSync();});
 pendingConversions.add(operation);
}
function syncAfterFailedOpen(request){if(request===loadRequest&&activeBlend&&!blendWatcher)watchActive(true);}
async function model(file,{sync=false,force=false}={}){
 const request=++loadRequest;loadingRequest=request;
 cadJob?.abort();blendJob?.abort();dropPending();
 if(!sync)stopBlendWatch();
 try{return await loadModel(file,request,sync,force);}catch(err){if(request!==loadRequest)return null;if(!sync)syncAfterFailedOpen(request);throw err;}
 finally{if(loadingRequest===request){loadingRequest=0;if(!pendingBlend)setImmediate(drainSync);}}
}
async function loadModel(file,request,sync,force){
 if(typeof file!=='string'||!path.isAbsolute(file)||!(SUPPORTED.includes(path.extname(file).toLowerCase())||path.basename(file).toLowerCase()==='tileset.json'))throw Error('請選擇 GLB、glTF、b3dm、VRM、OBJ、STL、3MF、PLY、DAE、BLEND、DWG、DGN 或 tileset.json。');
 if(file.startsWith('\\\\')||file.startsWith('//'))throw Error('第一版僅讀取本機磁碟模型，請先複製網路分享檔案到本機。');
 const real=await fs.realpath(file);if(real.startsWith('\\\\')||real.startsWith('//'))throw Error('Network target is not permitted.');
 const stat=await fs.stat(file);if(!stat.isFile())throw Error('不是檔案。');if(stat.size>1024**3)throw Error('單檔上限為 1 GB，請先簡化模型。');
 if(['.obj','.stl','.ply'].includes(path.extname(file).toLowerCase())&&stat.size>256*1024**2)throw Error('Mesh preview limit: 256 MB.');if(path.extname(file).toLowerCase()==='.dae'&&stat.size>32*1024**2)throw Error('DAE preview limit: 32 MB.');
 if(path.extname(file).toLowerCase()==='.3mf'&&stat.size>THREE_MF_LIMIT)throw Error('3MF file limit: 64 MiB.');if(path.extname(file).toLowerCase()==='.json'&&stat.size>8*1024**2)throw Error('Tileset JSON limit: 8 MB.');
 if(request!==loadRequest||closing)return null;
 const ext=path.extname(file).toLowerCase(),cad=CAD_FORMATS.includes(ext);
 if(ext==='.blend'){
  if(request!==loadRequest)return null;
  if(path.extname(real).toLowerCase()!=='.blend')throw Error('Blender 連結目標副檔名不符。');
  if(turntableJob)throw Error('錄影中，請完成錄影後再重新載入。');
  const job=new AbortController();blendJob=job;
  let snapshot;
  const notify=stage=>{if(request===loadRequest&&!win?.isDestroyed())win.webContents.send('blend-loading',{name:path.basename(file),stage:String(stage),sync});};
  notify('detect');
  const operation=(async()=>{
   await readSettings;
   const converted=await prepareBlend(real,{...blendOptions(),signal:job.signal,force,onProgress:notify});
   if(job.signal.aborted||request!==loadRequest)return null;
   // The renderer receives validated GLB bytes, while recording holds our private
   // immutable snapshot even if the user clears/prunes the transformation cache.
   const renderPath=await displaySession.create(request,converted.bytes);
   snapshot={renderPath,sourcePath:real,sourceFile:sync&&activeBlend?.sourcePath===real?activeBlend.sourceFile:file,request,fingerprints:converted.fingerprints,version:converted.version};
   if(job.signal.aborted||request!==loadRequest){await retire(snapshot);snapshot=null;return null;}
   pendingBlend=snapshot;
   return {name:path.basename(snapshot.sourceFile),size:converted.fingerprints?.[0]?.size??stat.size,kind:'blend',note:converted.note,status:converted.cacheHit?'已從快取載入':'轉換完成',sync,loadId:request,
    blend:{sourceId:createHash('sha256').update(real).digest('hex'),version:converted.version,cacheHit:converted.cacheHit,elapsedMs:converted.elapsedMs,glbSize:converted.bytes.length,autoSync:settings.autoSync,warnings:converted.warnings||[]},
    data:new Uint8Array(converted.bytes),extensions:converted.json.extensionsUsed||[]};
  })();
  pendingConversions.add(operation);
  try{return await operation;}catch(err){if(snapshot&&pendingBlend!==snapshot)await retire(snapshot);if(job.signal.aborted||request!==loadRequest)return null;throw err;}
  finally{pendingConversions.delete(operation);if(blendJob===job)blendJob=null;}
 }
 let bytes=cad?null:await fs.readFile(file),json={},obj,dae,tileset,threeMF,note='',kind='glb',status;
 if(cad){
  if(request!==loadRequest)return null;
  if(stat.size>256*1024**2)throw Error('CAD 預覽單檔上限為 256 MiB。');
  if(path.extname(real).toLowerCase()!==ext)throw Error('CAD 連結目標副檔名不符。');
  const job=new AbortController();cadJob=job;
  win.webContents.send('cad-loading',path.basename(file));
  const conversion=prepareCad(real,cadResources,job.signal);
  pendingCad.add(conversion);
  try{
   ({bytes,json,note,status}=await conversion);
   kind='cad';
  }catch(err){if(job.signal.aborted)return null;throw err;}
  finally{pendingCad.delete(conversion);if(cadJob===job)cadJob=null;}
 }
 else if(ext==='.json'){tileset=await prepareTileset(file,bytes);kind='tileset';note=tileset.note;if(tileset.partial)status='部分預覽';bytes=Buffer.alloc(0);}
 else if(ext==='.dae'){dae=await prepareDae(file,bytes);kind='dae';note=dae.note;}
 else if(ext==='.ply'){const p=validatePly(bytes);kind='ply';note='PLY '+p.format+' · '+p.vertices+' vertices; mesh/points only, not Gaussian Splat.';}
 else if(ext==='.obj'){validateObj(bytes);obj=await prepareObj(file,bytes);kind='obj';note=obj.note;}
 else if(ext==='.stl'){validateStl(bytes);kind='stl';note='STL 不含標準貼圖/單位；以原始座標顯示。';}
 else if(ext==='.3mf'){threeMF=prepareThreeMF(bytes);kind='3mf';note='3MF Core / mm; local print objects.';}else if(ext==='.gltf'){const b=await embedGltf(file,bytes);bytes=b.bytes;json=b.json;kind='gltf';note='外部資源僅讀取模型所在目錄內的檔案。';}
 else if(ext==='.b3dm'){const b=unpackB3dm(bytes);bytes=b.bytes;json=b.json;note=b.note;}
 else json=validateGlb(bytes);
 const avatar=vrmInfo(json);if(ext==='.vrm'&&!avatar)throw Error('VRM extension missing: this file is not a VRM avatar.');
 if(request!==loadRequest)return null;
 const old=activeBlend;activeBlend=null;void retire(old);
 if(blendApproval){void retire(blendApproval.previous);blendApproval=null;}
 selected=file;loadedPath=real;win.setTitle(path.basename(file)+' · 3WA 3D Viewer');
 return {name:path.basename(file),size:tileset?.total||stat.size,kind,note,status,avatar,obj,dae,tileset,threeMF,data:new Uint8Array(bytes),extensions:json.extensionsUsed||[]};
}
handle('initial',()=>selected?model(path.resolve(selected)):null);
handle('blend-accept',async(id,accepted)=>{
 if(!Number.isSafeInteger(id)||typeof accepted!=='boolean')throw Error('Invalid Blender acknowledgement');
 if(!accepted&&blendApproval?.id===id&&activeBlend===blendApproval.candidate){
  const approved=blendApproval;blendApproval=null;activeBlend=approved.previous;
  selected=approved.previousSelected;loadedPath=approved.previousLoadedPath;
  if(selected)win.setTitle(path.basename(selected)+' · 3WA 3D Viewer');
  else win.setTitle('3WA 3D Viewer');
  void retire(approved.candidate);
  if(!loadingRequest&&!blendWatcher)watchActive(true);
  setImmediate(drainSync);return false;
 }
 const candidate=pendingBlend;
 if(!candidate||candidate.request!==id||loadRequest!==id)return false;
 pendingBlend=null;
 if(!accepted){await retire(candidate);if(activeBlend&&!blendWatcher)watchActive(true);setImmediate(drainSync);return false;}
 // No cache path is promoted until the candidate is parsed. Retain previous
 // displayed snapshot until the renderer confirms it actually swapped scenes.
 if(blendApproval){void retire(blendApproval.previous);blendApproval=null;}
 blendApproval={id,candidate,previous:activeBlend,previousSelected:selected,previousLoadedPath:loadedPath};
 activeBlend=candidate;selected=candidate.sourceFile;loadedPath=candidate.renderPath;
 return true;
});
handle('blend-presented',id=>{
 if(!Number.isSafeInteger(id))throw Error('Invalid Blender presentation acknowledgement');
 if(blendApproval?.id!==id||activeBlend!==blendApproval.candidate)return false;
 const old=blendApproval.previous;blendApproval=null;
 win.setTitle(path.basename(selected)+' · 3WA 3D Viewer');log('blend-accepted',id);
 const newer=!!loadingRequest||id!==loadRequest;
 if(!newer)watchActive(old?.sourcePath!==activeBlend.sourcePath||!blendWatcher);
 void retire(old);setImmediate(drainSync);return true;
});
handle('blend-settings',async()=>{await readSettings;return settings;});
function configureBlend(value){
 const validated=validateBlendSettings(value);
 const operation=settingsQueue.then(async()=>{
  await readSettings;
  if(validated.blenderPath&&settings.blenderPath!==validated.blenderPath)await detectBlender({blenderPath:validated.blenderPath,signal:settingsAbort.signal});
  settings=await saveBlendSettings(userData,validated);
  if(settings.autoSync)watchActive(!blendWatcher);else stopBlendWatch();
  return settings;
 });
 settingsQueue=operation.catch(()=>{});return operation;
}
handle('blend-configure',configureBlend);
handle('blend-sync',async enabled=>{if(typeof enabled!=='boolean')throw Error('Invalid sync setting');await readSettings;return configureBlend({...settings,autoSync:enabled});});
handle('blend-browse',async()=>{
 const r=await dialog.showOpenDialog(win,{title:'選擇 Blender 執行檔',properties:['openFile'],...(process.platform==='win32'&&{filters:[{name:'Blender',extensions:['exe']}]})});
 return r.canceled?null:r.filePaths[0];
});
handle('blend-detect',trackedExport(async value=>{await readSettings;const blenderPath=value==null?settings.blenderPath:validateBlendSettings({blenderPath:value,autoSync:settings.autoSync}).blenderPath;return detectBlender({blenderPath:blenderPath||undefined,signal:settingsAbort.signal});}));
handle('blend-clear-cache',()=>clearBlendCache(blendCache));
handle('blend-reload',force=>{if(typeof force!=='boolean')throw Error('Invalid reload option');if(!activeBlend)throw Error('請先開啟 Blender 模型。');if(blendApproval)throw Error('模型正在更新。');if(turntableJob)throw Error('錄影中，請稍後再重新載入。');return model(activeBlend.sourcePath,{sync:true,force});});
handle('blend-cancel',()=>{const busy=!!(blendJob||pendingBlend||blendApproval);if(busy){++loadRequest;blendJob?.abort();dropPending();syncQueued=false;if(activeBlend&&!blendWatcher)watchActive(true);}return busy;});
handle('blend-edit',trackedExport(async()=>{
 if(blendApproval)throw Error('模型正在更新。');if(!activeBlend)throw Error('請先開啟 Blender 模型。');const source=activeBlend.sourcePath;await readSettings;
 const {path:exe}=await detectBlender({blenderPath:settings.blenderPath||undefined,signal:settingsAbort.signal});
 return new Promise((resolve,reject)=>{const child=require('node:child_process').spawn(exe,['--disable-autoexec',source],{shell:false,detached:true,stdio:'ignore',windowsHide:false});child.once('error',reject);child.once('spawn',()=>{child.unref();resolve(true);});});
}));
handle('blend-save-glb',trackedExport(async()=>{
 if(blendApproval)throw Error('模型正在更新。');if(!activeBlend)throw Error('請先開啟 Blender 模型。');const snapshot=activeBlend,release=displaySession.pin(snapshot.renderPath);
 try{
  const r=await dialog.showSaveDialog(win,{title:'另存 GLB',defaultPath:path.basename(snapshot.sourcePath,'.blend')+'.glb',filters:[{name:'GLB',extensions:['glb']}]});
  if(r.canceled)return false;
  if(!path.isAbsolute(r.filePath)||/^[\\/]{2}/.test(r.filePath)||path.extname(r.filePath).toLowerCase()!=='.glb')throw Error('請選擇本機 GLB 路徑。');
  const parent=await fs.realpath(path.dirname(r.filePath));if(/^[\\/]{2}/.test(parent))throw Error('請選擇本機資料夾。');
  const target=path.join(parent,path.basename(r.filePath)),part=path.join(parent,'.viewer-'+randomUUID()+'.glb.part');
  const existing=await fs.lstat(target).catch(err=>{if(err.code==='ENOENT')return null;throw err;});
  if(existing&&(!existing.isFile()||existing.isSymbolicLink()||existing.nlink>1))throw Error('輸出檔不得為連結或其他特殊檔案。');
  // A confirmed Save As may replace that chosen regular GLB; never follow
  // links or overwrite a .blend source from the conversion operation.
  try{await fs.copyFile(snapshot.renderPath,part,require('node:fs').constants.COPYFILE_EXCL);await fs.rename(part,target);return true;}
  finally{await fs.unlink(part).catch(()=>{});}
 }finally{await release();}
}));
handle('blend-smoke-ready',()=>{if(!blendSmoke)throw Error('Unavailable');log('blend-smoke-ready');return true;});
handle('blend-smoke-open-other',async()=>{
 if(!blendSmoke||!activeBlend)throw Error('Unavailable');
 const root=await fs.realpath(path.dirname(smokeFile)),other=await fs.realpath(path.join(path.dirname(activeBlend.sourcePath),'other.blend'));
 const relative=path.relative(root,other);
 if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)||path.basename(other)!=='other.blend')throw Error('Unavailable synthetic fixture');
 return model(other);
});
handle('blend-smoke-mark',stage=>{if(!blendSmoke||!['failure-retained','cancelled','sync-wait','switched'].includes(stage))throw Error('Unavailable');log('blend-smoke-'+stage);return true;});
handle('open',async()=>{
 const filters=[{name:'3D 模型',extensions:availableFormats().map(x=>x.slice(1))}];
 if(hasCad())filters.push({name:'CAD 預覽',extensions:CAD_FORMATS.map(x=>x.slice(1))});
 filters.push({name:'3D Tiles (tileset.json)',extensions:['json']});
 const r=await dialog.showOpenDialog(win,{filters,properties:['openFile']});
 return r.canceled?null:model(r.filePaths[0]);
});
handle('drop',file=>model(file));
handle('snapshot',async()=>{const r=await dialog.showSaveDialog(win,{defaultPath:'model-view.png',filters:[{name:'PNG',extensions:['png']}]});if(r.canceled)return false;await fs.writeFile(r.filePath,(await win.webContents.capturePage()).toPNG());return true;});
function trackedExport(fn){return (...args)=>{const p=fn(...args);pendingExports.add(p);p.then(()=>pendingExports.delete(p),()=>pendingExports.delete(p));return p;};}
function beginRecording(){
 if(turntableJob)throw Error('Another recording is already running.');
 if(blendApproval)throw Error('模型正在更新，請稍後再開始錄影。');
 const modelPath=loadedPath,blendSnapshot=activeBlend;
 if(!modelPath||path.extname(modelPath).toLowerCase()!=='.glb')throw Error('Open a GLB or Blender model first.');
 const release=blendSnapshot?displaySession.pin(blendSnapshot.renderPath):async()=>{};
 const job=new AbortController();turntableJob=job;
 // Freeze accepted GLB throughout recording; queue any subsequent save.
 if(blendJob||pendingBlend){++loadRequest;blendJob?.abort();dropPending();syncQueued=!!blendSnapshot&&settings.autoSync;}
 const sameWindow=win,closed=()=>job.abort();sameWindow.once('closed',closed);
 return {modelPath,blendSnapshot,job,sameWindow,closed,release};
}
async function finishRecording(record){
 record.sameWindow.removeListener('closed',record.closed);
 await record.release();if(turntableJob===record.job)turntableJob=null;setImmediate(drainSync);
}
handle('turntable-record',trackedExport(async args=>{
 if(!args||Object.keys(args).sort().join(',')!=='compare,settings'||typeof args.compare!=='boolean')throw Error('Invalid recording request');
 const {format}=require('./turntable-policy.cjs').options(args.settings,args.compare);
 const record=beginRecording(),{modelPath,blendSnapshot,job,sameWindow}=record;
 try{
  let secondPath;
  if(args.compare){
   const r=await dialog.showOpenDialog(win,{title:'選擇右側模型',filters:[{name:'GLB / Blender',extensions:['glb','blend']}],properties:['openFile']});
   if(r.canceled)return null;
   secondPath=await fs.realpath(r.filePaths[0]);
  }
  if(job.signal.aborted)return null;
  const sourceName=blendSnapshot?path.basename(blendSnapshot.sourcePath):path.basename(modelPath);
  const prefix=path.basename(sourceName,path.extname(sourceName))+(secondPath?'-compare':'-turntable');
  const r=await dialog.showSaveDialog(win,{title:'儲存旋轉錄影',defaultPath:prefix+'.'+format,filters:[{name:format.toUpperCase(),extensions:[format]}]});
  if(r.canceled||job.signal.aborted)return null;
  return await require('./turntable-job.cjs').exportTurntable({
   modelPath,secondPath,roots:(secondPath?[modelPath,secondPath]:[modelPath]).map(x=>path.dirname(x)),
   settings:args.settings,signal:job.signal,output:r.filePath,electronPath:process.execPath,packaged:app.isPackaged,sourceName,blendOptions:blendOptions(),
   onProgress:stage=>{if(!sameWindow.isDestroyed())sameWindow.webContents.send('turntable-progress',stage);}
  });
 }finally{await finishRecording(record);}
}));
handle('turntable-cancel',()=>{turntableJob?.abort();return !!turntableJob;});
// Synthetic fixture smoke only; real user recording always uses the OS save dialog.
handle('blend-smoke-record',trackedExport(async()=>{
 if(!blendSmoke||!activeBlend)throw Error('Unavailable');
 const record=beginRecording(),{modelPath,blendSnapshot,job}=record;
 try{
  const snapshotHash=createHash('sha256').update(await fs.readFile(modelPath)).digest('hex');
  log('blend-smoke-recording');
  const result=await require('./turntable-job.cjs').exportTurntable({modelPath,sourceName:path.basename(blendSnapshot.sourcePath),roots:[path.dirname(modelPath)],settings:{seconds:1,format:'mp4'},signal:job.signal,output:smokeFile+'.mp4',electronPath:process.execPath,packaged:app.isPackaged,blendOptions:blendOptions()});
  const unchanged=snapshotHash===createHash('sha256').update(await fs.readFile(modelPath)).digest('hex');
  return {...result,snapshotHash,unchanged};
 }finally{log('blend-smoke-recording-done');await finishRecording(record);}
}));
let directorPreview;
handle('open-director',trackedExport(async()=>{
 if(directorPreview)throw Error('A director preview is already open.');
 const d=await dialog.showOpenDialog(win,{title:'開啟導演腳本',properties:['openFile'],filters:[{name:'Scene JSON',extensions:['json']}]});
 if(d.canceled||directorPreview)return;
 const job=new AbortController(),owner=win;directorPreview=job;const stop=()=>job.abort();owner.once('closed',stop);
 try{
  const scenePath=await fs.realpath(d.filePaths[0]);
  return await require('./director-job.cjs').directorJob({scenePath,roots:[path.dirname(scenePath)],electronPath:process.execPath,packaged:app.isPackaged,signal:job.signal,preview:true,blendOptions:blendOptions()});
 }finally{owner.removeListener('closed',stop);directorPreview=null;}
}));
handle('open-public-icc',id=>require('./web-preview.cjs').openDesktop(id));
handle('public-e8-presets',()=>require('./web-presets.cjs').publicPresets());
handle('config',()=>({smoke:!!smokeFile,blendSmoke,version:DISPLAY_VERSION,cad:hasCad()}));
handle('association-options',()=>({formats:availableFormats(),available:process.platform==='win32'&&app.isPackaged,exe:app.isPackaged?process.execPath:null}));
handle('association-register',async values=>{
 if(process.platform!=='win32'||!app.isPackaged)throw Error('請從 Windows portable 執行檔設定。');
 if(!hasCad()&&Array.isArray(values)&&values.some(ext=>CAD_FORMATS.includes(ext)))throw Error('此版本未附 CAD 預覽工具。');
 const reg=path.join(process.env.SystemRoot||'C:\\Windows','System32','reg.exe');
 return registerSelected(values,process.execPath,args=>execFile(reg,args,{windowsHide:true,timeout:10000}));
});
handle('association-settings',()=>shell.openExternal('ms-settings:defaultapps'));
handle('author-site',()=>shell.openExternal('https://3wa.tw'));
handle('project-site',()=>shell.openExternal('https://github.com/shadowjohn/3wa_3dviewer'));
handle('smoke-finish',async report=>{if(!smokeFile)return;await fs.mkdir(path.dirname(smokeFile),{recursive:true});try{await fs.writeFile(smokeFile+'.png',(await win.webContents.capturePage()).toPNG());}catch(e){report.screenshotError=e.message;}await fs.writeFile(smokeFile,JSON.stringify(report,null,2));await shutdownBlend();app.exit(report.ok?0:2);});
handle('check-updates',async()=>{releaseURL=null;const result=await checkUpdates();releaseURL=result.url||null;return result;});
handle('release-page',async()=>{if(!releaseURL)return false;await shell.openExternal(releaseURL);return true;});
if(!smokeFile&&!app.requestSingleInstanceLock()){app.quit();}else{
 app.on('second-instance',(_e,args)=>{const file=glbArgument(args);if(win){win.show();win.focus();if(file){const source=path.resolve(file);if(ready)win.webContents.send('open-path',source);else selected=source;}}});
 app.whenReady().then(()=>{
  session.defaultSession.setPermissionRequestHandler((_w,_p,done)=>done(false));
  session.defaultSession.webRequest.onBeforeRequest((d,done)=>done({cancel:/^https?:|^wss?:/i.test(d.url)}));
  win=new BrowserWindow({width:1280,height:850,minWidth:850,minHeight:560,title:'3WA 3D Viewer',backgroundColor:'#141a23',autoHideMenuBar:true,webPreferences:{backgroundThrottling:!smokeFile,preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.on('did-finish-load',()=>{ready=true;});
  win.webContents.on('console-message',(_e,...d)=>log('console',JSON.stringify(d)));
  win.webContents.on('render-process-gone',(_e,d)=>{if(smokeFile)fs.writeFile(smokeFile,JSON.stringify({ok:false,error:d.reason})).finally(()=>app.exit(2));else dialog.showErrorBox('3WA 3D Viewer','渲染程序已停止。模型可能超過顯示記憶體限制，請重新開啟或簡化模型。');});
  win.loadFile(html).catch(e=>log('load-failed',e.message));
  if(smokeFile)setTimeout(async()=>{await fs.writeFile(smokeFile,JSON.stringify({ok:false,error:'Smoke timeout'}));await shutdownBlend();app.exit(2);},blendSmoke?300000:120000).unref();
 });
 app.on('window-all-closed',async()=>{await shutdownBlend();app.quit();});
}

async function shutdownBlend(){
 if(closing)return;
 closing=true;++loadRequest;stopBlendWatch();settingsAbort.abort();cadJob?.abort();blendJob?.abort();turntableJob?.abort();directorPreview?.abort();dropPending();
 await Promise.allSettled([settingsQueue,...pendingCad,...pendingConversions,...pendingExports]);
 await displaySession.close().catch(()=>{});
}
