const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
const {validateGlb}=require('./core.cjs');
const MAX=1024**3, CACHE_LIMIT=2*MAX, DEP_LIMIT=4096, TIMEOUT=180000;
const OWNED='blend-v1', OPTIONS='glb-yup-animations-skins-morphs-v1';
const inFlight=new Map(), knownVersions=new Map();
const executable=process.platform==='win32'?'blender.exe':'blender';
const script=path.resolve(__dirname,'../scripts/blender/export_glb.py');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const random=()=>crypto.randomUUID();
const delay=ms=>new Promise(r=>setTimeout(r,ms));

function localPath(v){
 if(typeof v!=='string'||!path.isAbsolute(v)||/^[\\/]{2}/.test(v)||v.includes('\0')||
   (process.platform==='win32'&&!/^[a-z]:[\\/][^:]*$/i.test(v)))throw Error('請使用本機絕對路徑。');
 return path.normalize(v);
}
function within(root,file){
 const rel=path.relative(root,file);return rel!==''&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);
}
function canceled(signal){if(signal?.aborted)throw Error('Blender 轉檔已取消 (aborted)。');}
async function fingerprint(file){
 try{
  const st=await fs.stat(file);
  if(!st.isFile())throw Error('Blender 資源不是一般檔案。');
  return {path:file,size:st.size,mtimeMs:Math.trunc(st.mtimeMs),ctimeMs:Math.trunc(st.ctimeMs),ino:st.ino};
 }catch(err){if(err.code==='ENOENT')return {path:file,size:null,mtimeMs:null,ctimeMs:null,ino:null};throw err;}
}
function same(a,b){return a?.path===b?.path&&a?.size===b?.size&&a?.mtimeMs===b?.mtimeMs&&a?.ctimeMs===b?.ctimeMs&&a?.ino===b?.ino;}
async function atomicJson(file,obj){
 const temp=path.join(path.dirname(file),'.write-'+random());
 try{await fs.writeFile(temp,JSON.stringify(obj),'utf8');await fs.rename(temp,file);}
 finally{await fs.unlink(temp).catch(()=>{});}
}
async function readJson(file,limit=2*1024**2){
 const st=await fs.lstat(file);if(!st.isFile()||st.nlink>1||st.size>limit)throw Error('Invalid Blender metadata');
 return JSON.parse(await fs.readFile(file,'utf8'));
}
function fallbackDir(env=process.env){
 return process.platform==='win32'?path.join(env.LOCALAPPDATA||os.homedir(),'3wa_3dviewer','cache'):
  path.join(env.XDG_CACHE_HOME||path.join(os.homedir(),'.cache'),'3wa_3dviewer');
}
function defaultBlendCacheDir(){
 const appRoot=path.resolve(__dirname,'..');
 const portable=path.basename(appRoot)==='app'&&path.basename(path.dirname(appRoot))==='resources'?
   path.resolve(appRoot,'../..'):appRoot;
 return path.join(portable,'portable-data');
}
async function cacheRoot(cacheDir){
 const base=localPath(cacheDir||defaultBlendCacheDir());
 if(base===path.parse(base).root)throw Error('無效 Blender 快取目錄。');
 for(const candidate of new Set([base,localPath(fallbackDir())])){
  try{
   await fs.mkdir(candidate,{recursive:true,mode:0o700});
   const real=await fs.realpath(candidate);localPath(real);
   const root=path.join(real,OWNED);await fs.mkdir(root,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
   const st=await fs.lstat(root);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Blender 快取目錄不得是連結。');
   const probe=path.join(root,'.write-'+random());await fs.writeFile(probe,'',{flag:'wx'});await fs.unlink(probe);
   return root;
  }catch(err){if(!['EACCES','EPERM','EROFS','ENOENT','ENOSPC'].includes(err.code)||candidate===fallbackDir())throw err;}
 }
 throw Error('找不到可寫入的 Blender 快取。');
}
function isolatedEnv(env,dir){
 // Only normal OS/runtime paths are inherited. Do not expose app tokens, proxy
 // credentials or arbitrary BLENDER_*/PYTHON* overrides to an asset parser.
 const out={};
 for(const [key,value] of Object.entries(env))if(/^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|PROGRAMDATA|USERPROFILE|APPDATA|LOCALAPPDATA|HOME|USER|LOGNAME|TMP|TEMP|TMPDIR|LANG|LC_[A-Z_]+|XDG_RUNTIME_DIR|XDG_DATA_DIRS|DISPLAY|WAYLAND_DISPLAY|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key))out[key]=value;
 if(dir){for(const key of ['CONFIG','SCRIPTS','DATAFILES','EXTENSIONS'])out['BLENDER_USER_'+key]=path.join(dir,key.toLowerCase());
  out.TMP=out.TEMP=out.TMPDIR=dir;}
 out.PYTHONNOUSERSITE='1';return out;
}
function runProcess(exe,args,{cwd,env,signal,timeout=TIMEOUT,maxOutput=1024**2}={}){
 return new Promise((resolve,reject)=>{
  try{canceled(signal);}catch(e){reject(e);return;}
  let child,problem,done=false,stdout=[],stderr=[],outSize=0,errSize=0,timer,killTimer;
  function finish(err,value){
   if(done)return;done=true;clearTimeout(timer);clearTimeout(killTimer);signal?.removeEventListener('abort',abort);err?reject(err):resolve(value);
  }
  function stop(err){
   if(done||problem)return;problem=err;if(!child?.pid){finish(err);return;}
   if(process.platform==='win32'){
    // Only the spawned Blender PID/tree is terminated, never a user's GUI Blender.
    const killer=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,shell:false,stdio:'ignore'});
    killer.once('error',()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
    killer.once('close',()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
   }else{try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}}
   killTimer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');child.stdout?.destroy();child.stderr?.destroy();finish(problem);},5000);
  }
  function abort(){stop(Error('Blender 轉檔已取消 (aborted)。'));}
  try{child=spawn(exe,args,{cwd,env,windowsHide:true,shell:false,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});}catch(err){finish(err);return;}
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  timer=setTimeout(()=>stop(Error('Blender 執行逾時 (timeout)。')),timeout);
  child.stdout.on('data',b=>{outSize+=b.length;if(outSize>maxOutput)stop(Error('Blender 輸出超過限制。'));else stdout.push(b);});
  child.stderr.on('data',b=>{errSize+=b.length;if(errSize>maxOutput)stop(Error('Blender 輸出超過限制。'));else stderr.push(b);});
  child.on('error',err=>finish(problem||err));
  child.on('close',code=>{
   if(problem)return finish(problem);
   const a=Buffer.concat(stdout).toString('utf8'),b=Buffer.concat(stderr).toString('utf8');
   if(code!==0)return finish(Error('Blender 執行失敗 ('+code+')：'+(b||a).trim().slice(-1000)));
   finish(null,{stdout:a,stderr:b});
  });
 });
}
async function usableCandidate(candidate){
 try{
  let file=localPath(candidate);const st=await fs.stat(file);
  if(st.isDirectory())file=path.join(file,executable);
  if(path.basename(file).toLowerCase()!==executable)return null;
  const stat=await fs.stat(file);if(!stat.isFile())return null;
  const real=localPath(await fs.realpath(file));
  if(process.platform==='win32'&&!/\.exe$/i.test(file))return null;
  return {path:file,real,stamp:await fingerprint(real)};
 }catch{return null;}
}
async function candidates(env){
 const result=[];
 for(const folder of (env.PATH||env.Path||'').split(path.delimiter).filter(Boolean)){
  if(path.isAbsolute(folder))result.push(path.join(folder,executable));
 }
 const roots=process.platform==='win32'?
  [env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs')].filter(Boolean).map(d=>path.join(d,'Blender Foundation')):
  ['/opt','/usr/local','/usr/local/lib',path.join(os.homedir(),'.local','opt')];
 for(const root of roots){
  try{for(const ent of await fs.readdir(root,{withFileTypes:true})){
   if(ent.isDirectory()&&/^blender/i.test(ent.name))result.push(path.join(root,ent.name,executable));
  }}catch{}
 }
 if(process.platform!=='win32')result.push('/usr/bin/blender','/usr/local/bin/blender','/snap/bin/blender',path.join(os.homedir(),'.local','bin','blender'));
 return result;
}
function parseVersion(text){
 const m=/^Blender\s+(\d+)\.(\d+)(?:\.(\d+))?/m.exec(text);
 if(!m)return null;
 const parts=[+m[1],+m[2],+(m[3]||0)];
 if(parts[0]<3||(parts[0]===3&&parts[1]<6))return null;
 return {version:parts.join('.'),parts};
}
function compareVersion(a,b){for(let i=0;i<3;i++){const n=b.parts[i]-a.parts[i];if(n)return n;}return 0;}
async function probeVersion(candidate,root,env,signal){
 canceled(signal);
 const key=hash(JSON.stringify([candidate.path,candidate.real,candidate.stamp]));
 const manifest=root&&path.join(root,'.version-'+key+'.json');
 if(manifest)try{const m=await readJson(manifest,4096);const version=parseVersion('Blender '+m.version);if(version&&m.key===key&&m.path===candidate.path)return {...candidate,...version};}catch{}
 let version=knownVersions.get(key);
 if(!version){
  const {stdout}=await runProcess(candidate.path,['--version'],{timeout:10000,maxOutput:65536,env:isolatedEnv(env),signal});
  version=parseVersion(stdout);if(!version)throw Error('Blender 需為 3.6 或以上版本。');
  knownVersions.set(key,version);
 }
 const info={...candidate,...version};
 if(manifest)await atomicJson(manifest,{version:info.version,path:info.path,key}).catch(()=>{});
 return info;
}
async function findBlender({blenderPath,env=process.env,root,signal}={}){
 canceled(signal);
 if(typeof blenderPath==='string'&&blenderPath.trim()){
  const c=await usableCandidate(blenderPath.trim());if(!c)throw Error('找不到指定的 Blender 執行檔。');
  try{return await probeVersion(c,root,env,signal);}catch(err){canceled(signal);throw Error('指定的 Blender 無法執行或不相容。'+err.message);}
 }
 if(typeof env.BLENDER_PATH==='string'&&env.BLENDER_PATH.trim()){
  const c=await usableCandidate(env.BLENDER_PATH.trim());if(c)try{return await probeVersion(c,root,env,signal);}catch{canceled(signal);}
 }
 const all=[];
 for(const file of new Set(await candidates(env))){canceled(signal);const c=await usableCandidate(file);if(c)try{all.push(await probeVersion(c,root,env,signal));}catch{canceled(signal);}}
 if(!all.length)throw Error('找不到相容的 Blender（3.6 或以上）。請安裝 Blender 或在設定中指定 blender.exe / blender。');
 return all.sort(compareVersion)[0];
}
async function detectBlender(opts={}){const {path,version}=await findBlender(opts);return {path,version};}
async function sourceInfo(file){
 const abs=localPath(file);if(path.extname(abs).toLowerCase()!=='.blend')throw Error('請選擇 .blend 檔案。');
 const real=localPath(await fs.realpath(abs));if(path.extname(real).toLowerCase()!=='.blend')throw Error('Blender 檔案連結目標不符。');
 const stamp=await fingerprint(real);if(!stamp.size||stamp.size>MAX)throw Error('Blender 單檔上限為 1 GB。');
 // Do not read the entire .blend into Node; Blender handles compressed files too.
 return {sourcePath:real,root:path.dirname(real),stamp};
}
async function safeDependency(root,file){
 const abs=localPath(file);if(!within(root,abs))throw Error('Blender 依賴超出模型目錄。');
 try{const real=localPath(await fs.realpath(abs));if(!within(root,real))throw Error('Blender 依賴連結超出模型目錄。');}
 catch(err){
  if(err.code!=='ENOENT')throw err;
  // Validate existing ancestor so a missing dependency through a symlink is not trusted.
  let current=path.dirname(abs);
  while(current!==root){try{const real=localPath(await fs.realpath(current));if(real!==root&&!within(root,real))throw Error('Blender 依賴連結超出模型目錄。');break;}
   catch(e){if(e.code!=='ENOENT')throw e;current=path.dirname(current);}}
 }
 return abs;
}
async function depsFromReport(root,rows){
 if(!Array.isArray(rows)||rows.length>DEP_LIMIT)throw Error('Blender 外部資源數量超出限制。');
 const out=[];let total=0;
 for(const row of rows){
  const file=await safeDependency(root,row.path),f=await fingerprint(file);
  if(f.size!==row.size||f.mtimeMs!==row.mtimeMs||(row.ino!==undefined&&f.ino!==row.ino))throw Error('轉檔時外部資源異動，請重新載入。');
  total+=f.size||0;if(total>MAX)throw Error('Blender 外部資源總量超過 1 GB。');out.push(f);
 }
 return out;
}
async function checkedGlb(file,digest){
 const st=await fs.lstat(file);if(!st.isFile()||!st.size||st.size>MAX||st.nlink>1)throw Error('Blender GLB 快取無效或超出限制。');
 const bytes=await fs.readFile(file);if(bytes.length>MAX||(digest&&hash(bytes)!==digest))throw Error('Blender GLB 快取損毀。');
 return {bytes,json:validateGlb(bytes)};
}
const ownedGlb=name=>/^glb-[a-f0-9]{64}-[a-f0-9-]{36}\.glb$/.test(name);
async function checkCache(root,index,info,key,progress){
 try{
  const m=await readJson(index);if(m.key!==key||!same(m.fingerprints?.[0],info.stamp)||!ownedGlb(m.glb)||!/^([a-f0-9]{64})$/.test(m.digest)||!m.glb.startsWith('glb-'+m.digest+'-')||!Array.isArray(m.warnings)||m.warnings.some(w=>typeof w!=='string')||!Array.isArray(m.fingerprints)||m.fingerprints.length>DEP_LIMIT+1)return null;
  let total=0;
  for(const old of m.fingerprints.slice(1)){
   const dep=await safeDependency(info.root,old.path),f=await fingerprint(dep);if(!same(old,f))return null;
   total+=f.size||0;if(total>MAX)return null;
  }
  const glbPath=path.join(root,m.glb),read=await checkedGlb(glbPath,m.digest);
  for(const old of m.fingerprints)if(!same(old,await fingerprint(old.path)))return null;
  const now=new Date();await fs.utimes(index,now,now).catch(()=>{});await fs.utimes(glbPath,now,now).catch(()=>{});
  progress('cache-hit');return {...read,glbPath,fingerprints:m.fingerprints,warnings:m.warnings,cacheHit:true};
 }catch{return null;}
}
async function acquireLock(file,signal){
 const start=Date.now(),token=random();
 for(;;){
  canceled(signal);
  try{const h=await fs.open(file,'wx');try{await h.writeFile(JSON.stringify({pid:process.pid,token}));}finally{await h.close();}
   return async()=>{try{const m=await readJson(file,4096);if(m.token===token)await fs.unlink(file);}catch{}};
  }catch(err){if(err.code!=='EEXIST')throw err;}
  try{
   const st=await fs.lstat(file);
   if(!st.isFile())throw Error('Invalid Blender lock');
   let stale=Date.now()-st.mtimeMs>TIMEOUT+120000;
   if(stale){let owner=null;try{owner=await readJson(file,4096);}catch{}
    if(Number.isSafeInteger(owner?.pid)&&owner.pid>0){try{process.kill(owner.pid,0);stale=false;}catch(e){if(e.code!=='ESRCH')stale=false;}}
    if(stale){await fs.unlink(file).catch(()=>{});continue;}
   }
  }catch(err){if(err.code==='ENOENT')continue;throw err;}
  if(Date.now()-start>TIMEOUT+15000)throw Error('等待相同 Blender 轉檔逾時。');
  await delay(200);
 }
}
async function prune(root,keep=new Set()){
 const entries=[];let total=0;
 for(const ent of await fs.readdir(root,{withFileTypes:true})){
  if(!ent.isFile()||!ownedGlb(ent.name))continue;
  const file=path.join(root,ent.name),st=await fs.stat(file).catch(()=>null);if(!st)continue;
  total+=st.size;entries.push({file,size:st.size,mtime:st.mtimeMs});
 }
 entries.sort((a,b)=>a.mtime-b.mtime);let count=entries.length;
 for(const ent of entries){
  if(keep.has(ent.file)||Date.now()-ent.mtime<60000)continue;
  if(total<=CACHE_LIMIT&&count<=120&&Date.now()-ent.mtime<30*864e5)continue;
  if(await fs.unlink(ent.file).then(()=>true,()=>false)){total-=ent.size;count--;}
 }
 // Remove stale index metadata (never arbitrary files or directories).
 for(const ent of await fs.readdir(root,{withFileTypes:true})){
  if(!ent.isFile()||!/^entry-[a-f0-9]{64}\.json$/.test(ent.name))continue;
  const file=path.join(root,ent.name);
  try{const m=await readJson(file);if(ownedGlb(m.glb))await fs.lstat(path.join(root,m.glb));else throw Error('Invalid index');}
  catch{await fs.unlink(file).catch(()=>{});}
 }
}
async function convert(info,root,opts,signal,progress){
 canceled(signal);progress('detecting');
 const blender=await findBlender({blenderPath:opts.blenderPath,root,env:opts.env||process.env,signal});
 canceled(signal);
 const scriptHash=hash(await fs.readFile(script));
 const key=hash(JSON.stringify([info.sourcePath,blender.real,blender.stamp,blender.version,scriptHash,OPTIONS]));
 const index=path.join(root,'entry-'+key+'.json');
 const release=await acquireLock(path.join(root,'lock-'+key+'.json'),signal);
 let temp;
 try{
  canceled(signal);
  const latest=await fingerprint(info.sourcePath);if(!same(info.stamp,latest))throw Error('Blender 原檔已異動，請再載入。');
  if(!opts.force){const hit=await checkCache(root,index,info,key,progress);if(hit)return {...hit,version:blender.version};}
  temp=await fs.mkdtemp(path.join(root,'.job-'));
  const output=path.join(temp,'preview.glb'),report=path.join(temp,'report.json');
  const args=['--background','--factory-startup','--disable-autoexec'];
  if(blender.parts[0]>4||blender.parts[0]===4&&blender.parts[1]>=2)args.push('--offline-mode');
  args.push('--python-exit-code','1','--python',script,'--',info.sourcePath,output,report);
  progress('converting');
  await runProcess(blender.path,args,{cwd:temp,env:isolatedEnv(opts.env||process.env,temp),signal,timeout:opts.timeout||TIMEOUT});
  canceled(signal);progress('validating');
  const meta=await readJson(report);
  if(!Array.isArray(meta.warnings)||meta.warnings.some(w=>typeof w!=='string')||meta.warnings.length>100)throw Error('Blender 轉檔報告無效。');
  const dependencies=await depsFromReport(info.root,meta.dependencies);
  if(!same(info.stamp,await fingerprint(info.sourcePath)))throw Error('Blender 原檔轉檔時已異動，請再載入。');
  const read=await checkedGlb(output),digest=hash(read.bytes);
  for(const old of [info.stamp,...dependencies])if(!same(old,await fingerprint(old.path)))throw Error('Blender 資源轉檔時已異動，請再載入。');
  canceled(signal);
  const basename='glb-'+digest+'-'+random()+'.glb',glbPath=path.join(root,basename);
  await fs.rename(output,glbPath);const fingerprints=[info.stamp,...dependencies];
  await atomicJson(index,{key,glb:basename,digest,fingerprints,warnings:meta.warnings});
  await prune(root,new Set([glbPath])).catch(()=>{});
  return {...read,glbPath,fingerprints,warnings:meta.warnings,cacheHit:false,version:blender.version};
 }finally{
  if(temp&&within(root,temp)&&path.basename(temp).startsWith('.job-'))await fs.rm(temp,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
  await release();
 }
}
function subscribe(entry,signal,onProgress){
 return new Promise((resolve,reject)=>{
  const abortError=()=>Error('Blender 轉檔已取消 (aborted)。');
  const stopIfLast=()=>{
   const error=abortError();
   if(entry.subscribers.size){reject(error);return;}
   // Last subscriber owns cleanup: settle only when child, temporary files
   // and key lock are gone. Other subscribers may continue their shared work.
   entry.ctl.abort();entry.promise.then(()=>reject(error),()=>reject(error));
  };
  if(signal?.aborted){stopIfLast();return;}
  let done=false;
  const listener={progress:onProgress};
  function detach(){if(done)return false;done=true;entry.subscribers.delete(listener);signal?.removeEventListener('abort',abort);return true;}
function abort(){if(detach())stopIfLast();}
  entry.subscribers.add(listener);signal?.addEventListener('abort',abort,{once:true});
  entry.promise.then(value=>{if(detach())resolve(value);},err=>{if(detach())reject(err);});
 });
}
async function prepareBlend(file,opts={}){
 const start=Date.now();canceled(opts.signal);
 const info=await sourceInfo(file),root=await cacheRoot(opts.cacheDir);canceled(opts.signal);
 const join=JSON.stringify([root,info.sourcePath,info.stamp,opts.blenderPath||'',(opts.env||process.env).BLENDER_PATH||'',!!opts.force]);
 let entry=inFlight.get(join);
 if(!entry||entry.ctl.signal.aborted){
  entry={root,subscribers:new Set(),ctl:new AbortController()};
  const progress=stage=>{for(const s of entry.subscribers)try{s.progress?.(stage);}catch{}};
  entry.promise=Promise.resolve().then(()=>convert(info,root,opts,entry.ctl.signal,progress)).finally(()=>{if(inFlight.get(join)===entry)inFlight.delete(join);});
  // All subscribers may cancel before the child settles; still handle rejection.
  entry.promise.catch(()=>{});inFlight.set(join,entry);
 }
 const value=await subscribe(entry,opts.signal,opts.onProgress);
 const dependencies=value.fingerprints.slice(1).map(x=>x.path);
 const elapsedMs=Date.now()-start;
 return {...value,sourcePath:info.sourcePath,dependencies,elapsedMs,
  status:value.cacheHit?'已從快取載入':'Blender 轉換完成',
  note:'Blender '+value.version+' · GLB '+(value.bytes.length/1048576).toFixed(2)+' MiB · '+elapsedMs+' ms'+
   (value.warnings.length?' · '+value.warnings.join('；'):'')};
}
async function clearBlendCache(cacheDir){
 const root=await cacheRoot(cacheDir);
 if([...inFlight.values()].some(e=>e.root===root))throw Error('Blender 正在轉檔，請稍後清除快取。');
 const entries=await fs.readdir(root,{withFileTypes:true});
 if(entries.some(e=>/^lock-[a-f0-9]{64}\.json$/.test(e.name)))throw Error('Blender 快取有轉檔工作，請稍後清除。');
 for(const ent of entries)if(ent.isFile()&&(ownedGlb(ent.name)||/^entry-[a-f0-9]{64}\.json$/.test(ent.name)||/^\.version-[a-f0-9]{64}\.json$/.test(ent.name)))await fs.unlink(path.join(root,ent.name));
}
module.exports={detectBlender,prepareBlend,clearBlendCache,defaultBlendCacheDir,fingerprint,runProcess};