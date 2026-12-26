const {inflateRawSync}=require('node:zlib');
const MAX=64*1024**2,MAX_ENTRIES=256;
function fail(s){throw Error('Invalid/unsupported 3MF: '+s);}
function crc32(b){let c=0xffffffff;for(const v of b){c^=v;for(let i=0;i<8;i++)c=(c>>>1)^(0xedb88320&-(c&1));}return (c^0xffffffff)>>>0;}
function prepareThreeMF(b){
 if(!Buffer.isBuffer(b))b=Buffer.from(b);
 if(b.length<22||b.length>MAX)fail('ZIP file size');
 let e=b.length-22;while(e>=Math.max(0,b.length-65557)&&(b.readUInt32LE(e)!==0x06054b50||e+22+b.readUInt16LE(e+20)!==b.length))e--;
 if(e<Math.max(0,b.length-65557))fail('ZIP end record missing');
 const count=b.readUInt16LE(e+10),start=b.readUInt32LE(e+16),size=b.readUInt32LE(e+12);
 if(b.readUInt32LE(e+4)||count!==b.readUInt16LE(e+8)||!count||count>MAX_ENTRIES||start+size!==e)fail('ZIP directory limits');
 let p=start,total=0;const files=new Map(),ranges=[];
 for(let i=0;i<count;i++){
  if(p+46>e||b.readUInt32LE(p)!==0x02014b50)fail('ZIP central record');
  const flags=b.readUInt16LE(p+8),method=b.readUInt16LE(p+10),crc=b.readUInt32LE(p+16),packed=b.readUInt32LE(p+20),raw=b.readUInt32LE(p+24),n=b.readUInt16LE(p+28),extra=b.readUInt16LE(p+30),comment=b.readUInt16LE(p+32),local=b.readUInt32LE(p+42);
  if(flags&~0x080e||![0,8].includes(method)||raw>MAX||(total+=raw)>MAX||p+46+n+extra+comment>e||local+30>start)fail('ZIP entry limits');
  const name=b.toString('utf8',p+46,p+46+n);p+=46+n+extra+comment;
  if(!name||name.length>256||/^[\\/]|[\\:\0]|(?:^|\/)\.\.?(?:\/|$)/.test(name)||files.has(name.toLowerCase()))fail('unsafe ZIP entry name');
  if(b.readUInt32LE(local)!==0x04034b50||b.readUInt16LE(local+6)!==flags||b.readUInt16LE(local+8)!==method)fail('ZIP local header mismatch');
  const ln=b.readUInt16LE(local+26),le=b.readUInt16LE(local+28),off=local+30+ln+le;
  if(off+packed>start||b.toString('utf8',local+30,local+30+ln)!==name)fail('ZIP local length');
  if(!(flags&8)&&(b.readUInt32LE(local+14)!==crc||b.readUInt32LE(local+18)!==packed||b.readUInt32LE(local+22)!==raw))fail('ZIP local metadata mismatch');
  for(const [a,z] of ranges)if(local<z&&off+packed>a)fail('overlapping ZIP entries');ranges.push([local,off+packed]);
  const data=method===0?b.subarray(off,off+packed):inflateRawSync(b.subarray(off,off+packed),{maxOutputLength:Math.max(1,raw)});
  if(data.length!==raw||crc32(data)!==crc)fail('ZIP data length or CRC');
  files.set(name.toLowerCase(),{name,data});
 }
 if(p!==e)fail('ZIP central size');
 const models=[...files.values()].filter(x=>x.name.toLowerCase().endsWith('.model'));
 if(models.length!==1||!/^3D\/[^/]+\.model$/.test(models[0].name))fail('only one local root model supported');
 const rel=files.get('_rels/.rels')?.data.toString('utf8'),model=models[0].data.toString('utf8');
 if(!rel||!files.has('[content_types].xml'))fail('missing package metadata');
 for(const xml of [rel,model])if(/<!DOCTYPE|<!ENTITY/i.test(xml))fail('XML declarations not permitted');
 if(/TargetMode\s*=\s*["']External["']/i.test(rel)||!rel.includes('/'+models[0].name)&&!rel.includes('"'+models[0].name+'"'))fail('external or missing model relationship');
 for(const attr of rel.matchAll(/\bTarget\s*=\s*["']([^"']+)["']/gi)){const target=attr[1].replace(/^\//,'');if(!files.has(target.toLowerCase())||/[:\\]|(?:^|\/)\.\.?(?:\/|$)/.test(target))fail('external/missing relationship');}
 if([...files.keys()].some(n=>n.endsWith('.rels')&&n!=='_rels/.rels'))fail('external/submodel relationships not supported');
 return {model};
}
module.exports={prepareThreeMF,MAX};