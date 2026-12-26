import {ThreeMFLoader} from 'three/addons/loaders/3MFLoader.js';
import {unitToMM} from './metric-measure.mjs';
const MAX=2_000_000;
export function parseThreeMF(payload,manager){
 const xml=new DOMParser().parseFromString(payload.threeMF.model,'application/xml'),root=xml.documentElement;
 if(root.localName!=='model'||xml.querySelector('parsererror')||root.namespaceURI!=='http://schemas.microsoft.com/3dmanufacturing/core/2015/02')throw Error('Invalid 3MF model XML');
 if(root.getAttribute('requiredextensions')?.trim())throw Error('Required 3MF extensions are not supported in this preview');
 const ns=root.namespaceURI;if(Array.from(root.getElementsByTagName('*')).some(e=>e.namespaceURI!==ns))throw Error('3MF extensions are not yet supported by this preview');const all=(e,n)=>Array.from(e.getElementsByTagNameNS(ns,n)),direct=(e,n)=>Array.from(e.children).filter(x=>x.namespaceURI===ns&&x.localName===n);
 const fail=()=>{throw Error('Invalid or unsupported 3MF geometry');};
 const number=(s)=>s!==null&&s.trim()!==''&&Number.isFinite(Math.fround(Number(s)))&&Math.abs(Number(s))<=1e9;
 const index=(s,max)=>/^\d+$/.test(s||'')&&Number(s)<max;
 const transform=e=>{const t=e.getAttribute('transform');if(t!==null){const values=t.trim().split(/\s+/);if(values.length!==12||!values.every(number))fail();}};
 const resources=direct(root,'resources'),build=direct(root,'build');if(resources.length!==1||build.length!==1)fail();
 const allowed=new Set(['model','metadata','resources','object','mesh','vertices','vertex','triangles','triangle','components','component','build','item','basematerials','base']);if(Array.from(root.getElementsByTagName('*')).some(e=>!allowed.has(e.localName)))fail();const ids=new Set();for(const r of resources[0].children){if(!['object','basematerials'].includes(r.localName))fail();const id=r.getAttribute('id');if(!/^\d+$/.test(id||'')||ids.has(id))fail();ids.add(id);if(r.localName==='basematerials'&&(direct(r,'base').length>4096||direct(r,'base').some(m=>!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(m.getAttribute('displaycolor')||''))))fail();}const objects=new Map();let totalV=0,totalT=0;
 for(const o of direct(resources[0],'object')){
  const id=o.getAttribute('id'),meshes=direct(o,'mesh'),components=direct(o,'components');
  if(!/^\d+$/.test(id||'')||objects.has(id)||objects.size>=4096||meshes.length+components.length!==1||meshes.length>1||components.length>1)fail();
  if(meshes.length){const m=meshes[0],vs=all(m,'vertex'),ts=all(m,'triangle');if(!vs.length||!ts.length||(totalV+=vs.length)>MAX||(totalT+=ts.length)>MAX)fail();
   if(vs.some(v=>!['x','y','z'].every(a=>number(v.getAttribute(a))))||ts.some(t=>!['v1','v2','v3'].every(a=>index(t.getAttribute(a),vs.length))))fail();
   objects.set(id,{triangles:ts.length,refs:[]});
  }else{const refs=direct(components[0],'component');if(!refs.length||refs.length>4096)fail();refs.forEach(transform);objects.set(id,{triangles:0,refs:refs.map(c=>c.getAttribute('objectid'))});}
 }
 const items=direct(build[0],'item');if(!objects.size||!items.length||items.length>4096)fail();
 let nodes=0,triangles=0;function visit(id,stack){if(stack.size>32||stack.has(id)||!objects.has(id)||++nodes>16384)fail();const o=objects.get(id);triangles+=o.triangles;if(triangles>MAX)fail();const next=new Set(stack).add(id);o.refs.forEach(ref=>visit(ref,next));}
 for(const id of objects.keys())visit(id,new Set());nodes=0;triangles=0;
 items.forEach(i=>{transform(i);visit(i.getAttribute('objectid'),new Set());});
 const unit=root.getAttribute('unit')||'millimeter',factor=unitToMM(unit),a=payload.data;
 const group=new ThreeMFLoader(manager).parse(a.buffer.slice(a.byteOffset,a.byteOffset+a.byteLength));
 group.scale.setScalar(factor);group.rotation.x=-Math.PI/2;group.updateMatrixWorld(true);group.userData.measureUnit='mm';group.userData.sourceUnit=unit;
 return group;
}