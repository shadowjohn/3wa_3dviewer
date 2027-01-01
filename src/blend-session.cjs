const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');

const defaults=()=>({blenderPath:'',autoSync:false});
function validateBlendSettings(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='autoSync,blenderPath'||typeof value.autoSync!=='boolean'||typeof value.blenderPath!=='string')throw Error('Blender 設定格式無效。');
 const blenderPath=value.blenderPath.trim();
 if(blenderPath&&(blenderPath.length>4096||!path.isAbsolute(blenderPath)||/^[\\/]{2}/.test(blenderPath)||/[\u0000\r\n]/.test(blenderPath)||(process.platform==='win32'&&!/^[a-z]:[\\/][^:]*$/i.test(blenderPath))))throw Error('請指定本機 Blender 執行檔的完整路徑。');
 return {blenderPath,autoSync:value.autoSync};
}
async function blendSettings(userData){
 try{const file=path.join(userData,'blend-settings.json'),st=await fs.lstat(file);if(!st.isFile()||st.size>32768)return defaults();return validateBlendSettings(JSON.parse(await fs.readFile(file,'utf8')));}catch{return defaults();}
}
async function saveBlendSettings(userData,value){
 const validated=validateBlendSettings(value),target=path.join(userData,'blend-settings.json'),part=target+'.'+randomUUID()+'.part';
 await fs.mkdir(userData,{recursive:true});
 try{await fs.writeFile(part,JSON.stringify(validated,null,2),{flag:'wx'});await fs.rename(part,target);}finally{await fs.unlink(part).catch(()=>{});}
 return validated;
}

// One independently owned directory, never part of the evictable transform cache.
// File leases protect a displayed generation while an output job reads it.
function createBlendSession(userData){
 let created,closed=false;
 const files=new Map();
 async function directory(){
  if(!created)created=(async()=>{await fs.mkdir(userData,{recursive:true});return fs.mkdtemp(path.join(userData,'3wa-blend-session-'+process.pid+'-'));})();
  return created;
 }
 async function removeIfIdle(file,item){
  if(item.retired&&!item.pins){
   files.delete(file);await fs.unlink(file).catch(err=>{if(err.code!=='ENOENT')throw err;});
   if(closed&&!files.size&&created)await fs.rmdir(await created).catch(()=>{});
  }
 }
 return {
  async create(id,bytes){
   if(closed||!Number.isSafeInteger(id)||id<1)throw Error('Invalid display snapshot');
   const file=path.join(await directory(),'model-'+id+'.glb');
   await fs.writeFile(file,bytes,{flag:'wx'});
   files.set(file,{pins:0,retired:closed});
   if(closed){await removeIfIdle(file,files.get(file));throw Error('Display session closed');}
   return file;
  },
  pin(file){
   const item=files.get(file);
   if(!item||item.retired)throw Error('Display snapshot not owned or retired');
   item.pins++;let released=false;
   return async()=>{if(!released){released=true;item.pins--;await removeIfIdle(file,item);}};
  },
  async retire(file){
   const item=files.get(file);if(!item)throw Error('Display snapshot not owned');
   item.retired=true;await removeIfIdle(file,item);
  },
  async close(){
   closed=true;await Promise.all([...files].map(([file,item])=>{item.retired=true;return removeIfIdle(file,item);}));
   if(!files.size&&created)await fs.rmdir(await created).catch(()=>{});
  }
 };
}
module.exports={blendSettings,saveBlendSettings,validateBlendSettings,createBlendSession};
