const {prepareTileset}=require('./tileset.cjs');
const {prepareDae}=require('./dae-assets.cjs');
const {app,BrowserWindow,ipcMain,dialog,session,shell}=require('electron');
app.setName('3wa_3dviewer');if(process.platform==='win32')app.setAppUserModelId('tw.3wa.3dviewer');
const fs=require('node:fs/promises'), path=require('node:path');
const {pathToFileURL}=require('node:url');
const {glbArgument,validateGlb,unpackB3dm,embedGltf,vrmInfo,SUPPORTED,CAD_FORMATS}=require('./core.cjs');
const {cadHelper,prepareCad}=require('./cad-preview.cjs');
const {validateObj,validateStl}=require('./input-validation.cjs');
const {validatePly}=require('./ply.cjs');const {prepareThreeMF,MAX:THREE_MF_LIMIT}=require('./three-mf.cjs');
const {prepareObj}=require('./obj-assets.cjs');
const {DISPLAY_VERSION,checkUpdates}=require('./version.cjs');
const {FORMATS,registerSelected}=require('./associations.cjs');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const smokeIndex=process.argv.indexOf('--smoke');
const smokeFile=smokeIndex>=0?process.argv[smokeIndex+1]:null;
const log=(...args)=>{if(smokeFile)require('node:fs').appendFileSync(smokeFile+'.log',args.map(String).join(' ')+'\n');};
const base=app.isPackaged?path.dirname(process.execPath):path.resolve(__dirname,'..');
const cadResources=app.isPackaged?process.resourcesPath:null;
const hasCad=()=>require('node:fs').existsSync(cadHelper(cadResources));
const availableFormats=()=>hasCad()?FORMATS:FORMATS.filter(ext=>!CAD_FORMATS.includes(ext));
const pendingCad=new Set();
let cadJob;
const cache=smokeFile?path.join(path.dirname(smokeFile),'cache-'+process.pid):path.join(base,'portable-data');
try{require('node:fs').mkdirSync(cache,{recursive:true});app.setPath('userData',cache);}catch{}
let win,selected=glbArgument(process.argv.slice(1)),loadedPath,ready=false,loadRequest=0,releaseURL=null,turntableJob;
const html=path.join(__dirname,'../web/index.html');
function trusted(e){return e.sender===win?.webContents&&e.senderFrame?.url===pathToFileURL(html).href;}
function handle(name,fn){ipcMain.handle(name,(e,...args)=>{if(!trusted(e))throw Error('Unauthorized sender');return fn(...args);});}
async function model(file){
 const request=++loadRequest;
 cadJob?.abort();
 if(typeof file!=='string'||!path.isAbsolute(file)||!(SUPPORTED.includes(path.extname(file).toLowerCase())||path.basename(file).toLowerCase()==='tileset.json'))throw Error('請選擇 GLB、glTF、b3dm、VRM、OBJ、STL、3MF、PLY、DAE、DWG、DGN 或 tileset.json。');
 if(file.startsWith('\\\\')||file.startsWith('//'))throw Error('第一版僅讀取本機磁碟模型，請先複製網路分享檔案到本機。');
 const real=await fs.realpath(file);if(real.startsWith('\\\\')||real.startsWith('//'))throw Error('Network target is not permitted.');
 const stat=await fs.stat(file);if(!stat.isFile())throw Error('不是檔案。');if(stat.size>1024**3)throw Error('單檔上限為 1 GB，請先簡化模型。');
 if(['.obj','.stl','.ply'].includes(path.extname(file).toLowerCase())&&stat.size>256*1024**2)throw Error('Mesh preview limit: 256 MB.');if(path.extname(file).toLowerCase()==='.dae'&&stat.size>32*1024**2)throw Error('DAE preview limit: 32 MB.');
 if(path.extname(file).toLowerCase()==='.3mf'&&stat.size>THREE_MF_LIMIT)throw Error('3MF file limit: 64 MiB.');if(path.extname(file).toLowerCase()==='.json'&&stat.size>8*1024**2)throw Error('Tileset JSON limit: 8 MB.');
 const ext=path.extname(file).toLowerCase(),cad=CAD_FORMATS.includes(ext);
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
 selected=file;loadedPath=real;win.setTitle(path.basename(file)+' · 3WA 3D Viewer');
 return {name:path.basename(file),size:tileset?.total||stat.size,kind,note,status,avatar,obj,dae,tileset,threeMF,data:new Uint8Array(bytes),extensions:json.extensionsUsed||[]};
}
handle('initial',()=>selected?model(path.resolve(selected)):null);
handle('open',async()=>{
 const filters=[{name:'3D 模型',extensions:availableFormats().map(x=>x.slice(1))}];
 if(hasCad())filters.push({name:'CAD 預覽',extensions:CAD_FORMATS.map(x=>x.slice(1))});
 filters.push({name:'3D Tiles (tileset.json)',extensions:['json']});
 const r=await dialog.showOpenDialog(win,{filters,properties:['openFile']});
 return r.canceled?null:model(r.filePaths[0]);
});
handle('drop',file=>model(file));
handle('snapshot',async()=>{const r=await dialog.showSaveDialog(win,{defaultPath:'model-view.png',filters:[{name:'PNG',extensions:['png']}]});if(r.canceled)return false;await fs.writeFile(r.filePath,(await win.webContents.capturePage()).toPNG());return true;});
handle('turntable-record',async args=>{
 if(turntableJob)throw Error('Another recording is already running.');
 const modelPath=loadedPath;
 if(!modelPath||path.extname(modelPath).toLowerCase()!=='.glb')throw Error('Open a GLB model first.');
 if(!args||Object.keys(args).sort().join(',')!=='compare,settings'||typeof args.compare!=='boolean')throw Error('Invalid recording request');
 const {format}=require('./turntable-policy.cjs').options(args.settings,args.compare);
 const job=new AbortController();turntableJob=job;
 const sameWindow=win,closed=()=>job.abort();sameWindow.once('closed',closed);
 try{
  let secondPath;
  if(args.compare){
   const r=await dialog.showOpenDialog(win,{title:'選擇右側 GLB 模型',filters:[{name:'GLB',extensions:['glb']}],properties:['openFile']});
   if(r.canceled)return null;
   secondPath=await fs.realpath(r.filePaths[0]);
  }
  if(job.signal.aborted)return null;
  const prefix=path.basename(modelPath,path.extname(modelPath))+(secondPath?'-compare':'-turntable');
  const r=await dialog.showSaveDialog(win,{title:'儲存旋轉錄影',defaultPath:prefix+'.'+format,filters:[{name:format.toUpperCase(),extensions:[format]}]});
  if(r.canceled||job.signal.aborted)return null;
  return await require('./turntable-job.cjs').exportTurntable({
   modelPath,secondPath,roots:(secondPath?[modelPath,secondPath]:[modelPath]).map(x=>path.dirname(x)),
   settings:args.settings,signal:job.signal,output:r.filePath,electronPath:process.execPath,packaged:app.isPackaged,
   onProgress:stage=>{if(!sameWindow.isDestroyed())sameWindow.webContents.send('turntable-progress',stage);}
  });
 }finally{sameWindow.removeListener('closed',closed);if(turntableJob===job)turntableJob=null;}
});
handle('turntable-cancel',()=>{turntableJob?.abort();return !!turntableJob;});
let directorPreview;
handle('open-director',async()=>{
 if(directorPreview)throw Error('A director preview is already open.');
 const d=await dialog.showOpenDialog(win,{title:'開啟導演腳本',properties:['openFile'],filters:[{name:'Scene JSON',extensions:['json']}]});
 if(d.canceled||directorPreview)return;
 const job=new AbortController(),owner=win;directorPreview=job;const stop=()=>job.abort();owner.once('closed',stop);
 try{
  const scenePath=await fs.realpath(d.filePaths[0]);
  return await require('./director-job.cjs').directorJob({scenePath,roots:[path.dirname(scenePath)],electronPath:process.execPath,packaged:app.isPackaged,signal:job.signal,preview:true});
 }finally{owner.removeListener('closed',stop);directorPreview=null;}
});
handle('open-public-icc',id=>require('./web-preview.cjs').openDesktop(id));
handle('public-e8-presets',()=>require('./web-presets.cjs').publicPresets());
handle('config',()=>({smoke:!!smokeFile,version:DISPLAY_VERSION,cad:hasCad()}));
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
handle('smoke-finish',async report=>{if(!smokeFile)return;await fs.mkdir(path.dirname(smokeFile),{recursive:true});try{await fs.writeFile(smokeFile+'.png',(await win.webContents.capturePage()).toPNG());}catch(e){report.screenshotError=e.message;}await fs.writeFile(smokeFile,JSON.stringify(report,null,2));app.exit(report.ok?0:2);});
handle('check-updates',async()=>{releaseURL=null;const result=await checkUpdates();releaseURL=result.url||null;return result;});
handle('release-page',async()=>{if(!releaseURL)return false;await shell.openExternal(releaseURL);return true;});
if(!smokeFile&&!app.requestSingleInstanceLock()){app.quit();}else{
 app.on('second-instance',(_e,args)=>{const file=glbArgument(args);if(win){win.show();win.focus();if(file){selected=path.resolve(file);if(ready)win.webContents.send('open-path',selected);}}});
 app.whenReady().then(()=>{
  session.defaultSession.setPermissionRequestHandler((_w,_p,done)=>done(false));
  session.defaultSession.webRequest.onBeforeRequest((d,done)=>done({cancel:/^https?:|^wss?:/i.test(d.url)}));
  win=new BrowserWindow({width:1280,height:850,minWidth:850,minHeight:560,title:'3WA 3D Viewer',backgroundColor:'#141a23',autoHideMenuBar:true,webPreferences:{backgroundThrottling:!smokeFile,preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.on('did-finish-load',()=>{ready=true;});
  win.webContents.on('console-message',(_e,...d)=>log('console',JSON.stringify(d)));
  win.webContents.on('render-process-gone',(_e,d)=>{if(smokeFile)fs.writeFile(smokeFile,JSON.stringify({ok:false,error:d.reason})).finally(()=>app.exit(2));else dialog.showErrorBox('3WA 3D Viewer','渲染程序已停止。模型可能超過顯示記憶體限制，請重新開啟或簡化模型。');});
  win.loadFile(html).catch(e=>log('load-failed',e.message));
  if(smokeFile)setTimeout(()=>{fs.writeFile(smokeFile,JSON.stringify({ok:false,error:'120s timeout'})).finally(()=>app.exit(2));},120000).unref();
 });
 app.on('window-all-closed',async()=>{++loadRequest;cadJob?.abort();await Promise.allSettled(pendingCad);app.quit();});
}
