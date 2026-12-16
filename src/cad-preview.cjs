const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const {CAD_FORMATS,validateGlb}=require('./core.cjs');

// 只從應用程式或開發 checkout 找執行檔。圖檔目錄、PATH 和 IPC 均不可指定轉檔程式。
function cadHelper(resourcesPath){
 return resourcesPath
  ?path.join(resourcesPath,'cad','ifc_to_3dtiles.exe')
  :path.resolve(__dirname,'../../rvt_to_glb/ifc_to_3dtiles/target/release/ifc_to_3dtiles.exe');
}

async function readOutput(dir,name,limit){
 const file=path.join(dir,name);
 const stat=await fs.lstat(file);
 if(!stat.isFile()||!stat.size||stat.size>limit)throw Error('CAD 預覽輸出無效或超出限制：'+name);
 return fs.readFile(file);
}

function cadSummary(ext,report){
 const {entity_count:total,rendered_count:rendered,unsupported_count:unsupported,hidden_count:hidden=0,partial_count:incomplete=0}=report;
 if(![total,rendered,unsupported,hidden,incomplete].every(n=>Number.isSafeInteger(n)&&n>=0)||
    !rendered||incomplete>rendered||rendered+hidden+unsupported>total)throw Error('CAD 預覽報表無效或沒有可顯示的圖元。');
 const skipped=Array.isArray(report.metadata?.skipped_models)?report.metadata.skipped_models.length:0;
 const partial=unsupported>0||incomplete>0||rendered+hidden<total||skipped>0;
 let shaded=false,wire=false;
 // 同一實體可以同時有面和邊。只有完全缺少三角面的實體才標為線框。
 for(const entity of report.entities||[]){
  const boundary=ext==='.dgn'&&entity.details?.geometry==='shared cell boundary graphics';
  if(entity.kind!=='3DSOLID'&&!boundary)continue;
  if(entity.triangle_count>0)shaded=true;
  else if(entity.segment_count>0)wire=true;
  if(shaded&&wire)break;
 }
 const details=[shaded&&'實體著色',wire&&'實體線框',
  hidden&&'隱藏 '+hidden,unsupported&&'未支援 '+unsupported,incomplete&&'部分幾何 '+incomplete,
  skipped&&'略過模型 '+skipped,ext==='.dgn'&&'近似配色'].filter(Boolean);
 const status=[partial?'部分預覽':'已載入',...details].join(' · ');
 const note=[ext.slice(1).toUpperCase(),'局部座標','顯示 '+rendered+' / '+total+' 個圖元',...details].join(' · ');
 return {partial,status,note};
}

async function prepareCad(file,resourcesPath,signal,run=execFile){
 const ext=path.extname(file).toLowerCase();
 if(!CAD_FORMATS.includes(ext)||!path.isAbsolute(file)||/^[\\/]{2}/.test(file)||
    (process.platform==='win32'&&!/^[a-z]:[\\/][^:]*$/i.test(file)))throw Error('請選擇本機 DWG 或 DGN 檔案。');
 const helper=cadHelper(resourcesPath);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'3wa-cad-'));
 try{
  try{
   await run(helper,['cad-preview','--input',file,'--output',dir],{
    cwd:dir,shell:false,windowsHide:true,signal,timeout:120000,maxBuffer:1024*1024
   });
  }catch(err){
   if(err.code==='ENOENT')throw Error('找不到 CAD 預覽工具。請使用附有 ifc_to_3dtiles.exe 的版本。');
   if(err.killed)throw Error('CAD 預覽已超時或超出輸出限制。');
   if(signal?.aborted)throw err;
   const detail=String(err.stderr||err.message).trim();
   if(detail.includes('No supported visible geometry'))throw Error('這份圖檔沒有可預覽的可見圖元。請確認是否只含外部參照、共享元件或未支援的實體。');
   if(ext==='.dgn'&&detail.includes('DGN V8 model decoding failed'))throw Error('無法解析這份 DGN。預覽工具目前只支援部分 V8 圖檔。'+(detail.includes('/Dgn~S')?'檔內缺少 Dgn~S 摘要資料。':''));
   throw Error('CAD 轉檔失敗。'+detail.slice(0,500));
  }
  const report=JSON.parse(await readOutput(dir,ext.slice(1)+'_report.json',64*1024**2));
  const summary=cadSummary(ext,report);
  const bytes=await readOutput(dir,'linework.glb',1024**3);
  const json=validateGlb(bytes);
  return {bytes,json,...summary};
 }finally{
  await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
 }
}
module.exports={cadHelper,prepareCad,cadSummary};
