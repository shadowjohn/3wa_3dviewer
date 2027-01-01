import {referenceLayers} from './reference-layers.mjs';
import {evidenceImages} from './capture-evidence.mjs';
import turntablePolicy from './turntable-policy.cjs';
import modelNotesPolicy from './model-notes-policy.cjs';
import pathPolicy from './camera-path.cjs';
import {createDirectorStage,directorEnvironment} from './director-stage.mjs';
import captionsPolicy from './timed-captions.cjs';
import {pickModelNote,projectedModelNotes,drawModelNotes,drawTimedCaption} from './model-notes.mjs';
import {buildTileset,updateTileset} from './tileset-renderer.mjs';
import {metricOverlay} from './metric-overlay.mjs';
import {metricGridStep} from './metric-measure.mjs';
import {parseMesh} from './mesh-loaders.mjs';
import {inspectGeometry} from './model-geometry.mjs';
import {captureClipStates,playClips,disposeModelResources} from './blend-view-state.mjs';
import * as THREE from 'three';
import './settings.js';
import {VRMLoaderPlugin,VRMUtils} from '@pixiv/three-vrm';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
const $=id=>document.getElementById(id),viewport=$('viewport');
let vrm=null,tilesRuntime=null,turntableRender=false,notes=[],picking=false,noteTick=0;
let metric;let renderer,controls,model,grid,mixer,seq=0,radius=1,meta,frames=0,animationCount=0,draco,ktx;
let activeClips=[],uiRecording=false,deferredBlendPayload=null,smokeSyncListener=null,smokeProbe=null,smokeCancelStage=null,currentBlendAutoSync=null;
const scene=new THREE.Scene();scene.background=new THREE.Color('#19212c');
const avatarLight=new THREE.DirectionalLight(0xffffff,1.2);avatarLight.position.set(1,2,3);avatarLight.visible=false;scene.add(avatarLight);
// CAD 白色構件保留原色，降低室內環境光並以斜射光分辨相鄰曲面。
const cadKey=new THREE.DirectionalLight(0xfff5e8,2.05);cadKey.position.set(-4,6,4);cadKey.visible=false;scene.add(cadKey);
const camera=new THREE.PerspectiveCamera(45,1,.01,1000);camera.position.set(4,3,5);
const container=new THREE.Group();scene.add(container);
const noteOverlay=document.createElement('canvas');noteOverlay.id='modelNoteOverlay';noteOverlay.hidden=true;noteOverlay.setAttribute('aria-hidden','true');viewport.append(noteOverlay);
const timer=new THREE.Timer();timer.connect(document);const materials=new Map();
const clay=new THREE.MeshStandardMaterial({color:0xb5bfc9,roughness:.65});
const wire=new THREE.MeshBasicMaterial({color:0x67dfc3,wireframe:true});
function hideLoading(){$('loading').hidden=true;$('blendCancel').hidden=true;}
function error(e,sync=false){$('errorText').textContent=String(e?.message||e).replace(/^Error invoking remote method '[^']+': Error: /,'');$('error').hidden=false;$('status').textContent=sync&&model?'同步失敗，保留上次成功畫面':'載入失敗，可選擇其他模型';hideLoading();}
function info(items){$('info').replaceChildren();for(const [k,v] of items){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=k;dd.textContent=v;$('info').append(dt,dd);}}
const reservedMaterials=new Set([clay,wire]);
function dispose(root){disposeModelResources(root,materials,reservedMaterials);}
const sourceId=payload=>payload.blend?.sourceId||payload.sourceId||null;
function sameBlend(payload){const id=sourceId(payload);return !!(payload.sync&&model&&meta?.kind==='blend'&&(id?meta.sourceId===id:meta.name===payload.name));}
async function acknowledge(payload,accepted){
 if(payload.kind!=='blend'||!Number.isInteger(payload.loadId))return true;
 try{return await window.viewer.blendAccept(payload.loadId,accepted)===true;}
 catch(err){if(accepted)throw err;return false;}
}
function updateBlendControls(blend){
 $('blendTools').hidden=!blend;
 if(blend)$('blendSync').checked=!!blend.autoSync;
}
function blendDuration(ms){return Number.isFinite(ms)?(ms/1000).toFixed(2)+' 秒':'—';}
function blendInfo(blend){
 if(!blend)return [];
 return [['Blender 版本',String(blend.version||'未知')],['GLB 大小',(Number(blend.glbSize||0)/1048576).toFixed(2)+' MB'],['轉換 / 快取',blend.cacheHit?'快取命中 · '+blendDuration(blend.elapsedMs):blendDuration(blend.elapsedMs)],...(Array.isArray(blend.warnings)&&blend.warnings.length?[['轉換注意事項',blend.warnings.map(String).join('；')]]:[])];
}
function canRecord(){return !!(model&&(meta?.kind==='blend'||meta?.name?.toLowerCase().endsWith('.glb')));}
function bounds(){container.updateMatrixWorld(true);return new THREE.Box3().setFromObject(container);}
function frame(direction=cadKey.visible?new THREE.Vector3(.46,.4,1):new THREE.Vector3(1,.65,1)){
 if(!model)return;const b=bounds(),sphere=b.getBoundingSphere(new THREE.Sphere());radius=Math.max(sphere.radius,.001);const center=sphere.center;
 const halfV=THREE.MathUtils.degToRad(camera.fov/2),halfH=Math.atan(Math.tan(halfV)*camera.aspect),dist=radius/Math.sin(Math.min(halfV,halfH))*1.15;
 camera.position.copy(center).add(direction.normalize().multiplyScalar(dist));camera.near=Math.max(radius/10000,1e-6);camera.far=radius*1000;camera.updateProjectionMatrix();controls.target.copy(center);controls.minDistance=radius*.01;controls.maxDistance=radius*100;controls.update();
 rebuildGrid(b);}
 function rebuildGrid(b=bounds()){if(grid){scene.remove(grid);grid.geometry.dispose();[].concat(grid.material).forEach(m=>m.dispose());}const center=b.getCenter(new THREE.Vector3());const metricOn=!!metric?.enabled(),step=metricOn?metricGridStep(Math.max(...b.getSize(new THREE.Vector3()).toArray())):radius*4/20,div=metricOn?Math.max(2,Math.ceil(radius*4/step)):20;grid=new THREE.GridHelper(step*div,div,0x4b6076,0x2e3f52);grid.position.set(center.x,b.min.y-radius*.003,center.z);grid.visible=$('grid').checked||!!metric?.enabled();scene.add(grid);metric?.draw(true);
}
function setMaterial(){if(model)model.traverse(o=>{if(o.isMesh)o.material=$('material').value==='clay'?clay:$('material').value==='wire'?wire:materials.get(o);});}
async function load(payload){
 if(!payload)return false;
 if(payload.error){error(payload.error,!!payload.sync);if(payload.sync)return false;throw Error(payload.error);}
 const ticket=++seq,preserve=sameBlend(payload);
 let candidate=null,nextMixer=null,accepted=false,swapped=false;
 $('error').hidden=true;$('loading').hidden=false;$('blendCancel').hidden=payload.kind!=='blend';
 $('progress').textContent=payload.kind==='blend'?'正在載入材質與貼圖…':'解析幾何與材質…';
 $('status').textContent=payload.name+(preserve?' · 同步中':' · 載入中');
 try{
  const manager=new THREE.LoadingManager();manager.setURLModifier(url=>{if(/^(data:|blob:)/.test(url))return url;throw Error('已阻擋模型外部資源。請將資源放在模型資料夾，或匯出完整 GLB。');});
  const loader=new GLTFLoader(manager).setDRACOLoader(draco).setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
  loader.register(parser=>new VRMLoaderPlugin(parser,{autoUpdateHumanBones:false}));
  const supported=new Set(['VRM','VRMC_vrm','VRMC_materials_mtoon','VRMC_springBone','VRMC_node_constraint','VRMC_materials_hdr_emissiveMultiplier','KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_meshopt_compression','KHR_mesh_quantization','KHR_texture_basisu','EXT_texture_webp','KHR_materials_unlit','KHR_materials_clearcoat','KHR_materials_transmission','KHR_materials_volume','KHR_materials_ior','KHR_materials_specular','KHR_materials_sheen','KHR_materials_iridescence','KHR_materials_anisotropy','KHR_materials_emissive_strength','KHR_materials_dispersion','KHR_materials_diffuse_transmission','KHR_texture_transform','KHR_lights_punctual','EXT_mesh_gpu_instancing']);
  const arr=payload.data,data=arr.buffer.slice(arr.byteOffset,arr.byteOffset+arr.byteLength),view=new DataView(data);
  const isMesh=['obj','stl','3mf','ply','dae'].includes(payload.kind);
  const json=(isMesh||payload.kind==='tileset')?{}:payload.kind==='gltf'?JSON.parse(new TextDecoder().decode(data)):JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,view.getUint32(12,true))).trim());
  const unsupported=(json.extensionsRequired||[]).filter(e=>!supported.has(e));if(unsupported.length)throw Error('尚未支援必要擴充：'+unsupported.join(', '));
  const gltf=payload.kind==='tileset'?await buildTileset(payload.tileset,b=>loader.parseAsync(b,''),dispose):isMesh?await parseMesh(payload,manager):await loader.parseAsync(payload.kind==='gltf'?new TextDecoder().decode(data):data,'');
  candidate=gltf.scene;if(ticket!==seq)return false;
  const nextVrm=gltf.userData.vrm;
  if(payload.avatar&&!nextVrm)throw Error('Unable to construct VRM avatar. Check humanoid and metadata.');
  if(nextVrm){VRMUtils.rotateVRM0(nextVrm);nextVrm.update(0);}
  const cadModel=payload.kind==='cad'||json.asset?.generator==='ifc_to_3dtiles cad-preview'||payload.tileset?.cad===true;
  const {meshes,triangles,points,segments}=inspectGeometry(candidate,cadModel);
  if(!meshes&&!points&&!segments)throw Error('模型沒有可顯示的網格、點或線段。');
  const box=new THREE.Box3().setFromObject(candidate);if(box.isEmpty()||![...box.min.toArray(),...box.max.toArray()].every(Number.isFinite))throw Error('模型座標無效。');
  const clips=gltf.animations||[];
  // Stage the new scene and its compatible animation actions before accepting it.
  // Old geometry, material map, camera, controls and grid remain untouched during parse.
  if(clips.length){nextMixer=new THREE.AnimationMixer(candidate);if(preserve&&mixer)nextMixer.time=mixer.time;playClips(nextMixer,clips,preserve?captureClipStates(mixer,activeClips):undefined);if(preserve)nextMixer.update(0);}
  const nextMeta={name:payload.name,kind:payload.kind,sourceId:sourceId(payload),blend:payload.blend?{...payload.blend,autoSync:currentBlendAutoSync??payload.blend.autoSync}:null,bytes:payload.size,meshes,points,segments,triangles:Math.round(triangles),extensions:payload.extensions||[],animations:clips.length,note:payload.note,metric:payload.kind==='3mf'?{unit:'mm',sourceUnit:candidate.userData.sourceUnit,worldSize:box.getSize(new THREE.Vector3()).toArray(),objects:candidate.children.map(x=>x.name||'Unnamed')}:null,vrm:payload.avatar?{...payload.avatar,mtoonMaterials:nextVrm.materials.filter(m=>m.isMToonMaterial).length}:null};
  // The main process pins only renderer-validated GLB snapshots. Reject stale or
  // unrenderable candidates without changing either recording input or current view.
  accepted=await acknowledge(payload,true);if(!accepted||ticket!==seq)return false;
  if(mixer){mixer.stopAllAction();mixer.uncacheRoot(model);}
  if(model)container.remove(model);dispose(model);materials.clear();
  if(!preserve){notes=[];endNotePick();$('noteText').value='';noteStatus();container.rotation.set(0,0,0);}
  else endNotePick();
  tilesRuntime=payload.kind==='tileset'?gltf:null;vrm=nextVrm||null;model=candidate;container.add(model);
  if(!preserve){avatarLight.visible=!!vrm;cadKey.visible=cadModel&&meshes>0;scene.environmentIntensity=cadKey.visible ? .22 : 1;metric?.reset(model.userData.measureUnit==='mm');}
  model.traverse(o=>{if(o.isMesh)materials.set(o,o.material);});
  activeClips=clips;animationCount=clips.length;mixer=nextMixer;meta=nextMeta;if(meta.blend)currentBlendAutoSync=!!meta.blend.autoSync;swapped=true;
  info([['檔案',payload.name],...(payload.avatar?[['VRM',payload.avatar.version],['角色',payload.avatar.name],['作者',payload.avatar.authors]]:[]),['檔案大小',(payload.size/1048576).toFixed(2)+' MB'],...blendInfo(meta.blend),...(segments?[['線段',segments.toLocaleString()]]:[]),['點數',points.toLocaleString()],['三角面',Math.round(triangles).toLocaleString()],['網格 / 動畫',meshes+' / '+animationCount],['擴充',meta.extensions.join(', ')||(payload.kind==='tileset'?'3D Tiles local preview':isMesh?payload.kind.toUpperCase():'標準 glTF 2.0')],['座標 / 資源',payload.note||'glTF 本地座標']]);
  setMaterial();
  // The view stays stationary on Live Sync, including the previous grid plane,
  // clipping settings, zoom/FOV, model orientation and OrbitControls target.
  if(preserve){const newBounds=bounds();radius=Math.max(newBounds.getBoundingSphere(new THREE.Sphere()).radius,.001);}
  else frame();
  drawLiveNotes();updateBlendControls(meta.blend);$('welcome').hidden=true;hideLoading();
  $('status').textContent=(preserve?'同步完成，耗時 '+blendDuration(meta.blend?.elapsedMs)+(meta.blend?.cacheHit?'（快取）':''):meta.blend?.cacheHit?'已從快取載入':payload.status||'已載入')+' · '+payload.name;
  if(payload.kind==='blend'&&Number.isInteger(payload.loadId))await window.viewer.blendPresented(payload.loadId);
  return true;
 }catch(e){if(ticket===seq)error(e,!!payload.sync);if(payload.sync)return false;throw e;}
 finally{
  if(!swapped){
   if(nextMixer&&candidate){nextMixer.stopAllAction();nextMixer.uncacheRoot(candidate);}
   dispose(candidate);await acknowledge(payload,false);
   if(ticket===seq&&$('error').hidden){hideLoading();$('status').textContent=model?'未套用更新，顯示目前模型':'模型未載入';}
  }
 }
}

try{
 renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;viewport.prepend(renderer.domElement);
 renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();error('GPU 顯示環境中斷，請重開 viewer。');});
 controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.dampingFactor=.08;
 window.addEventListener('pagehide',directorEnvironment(renderer,scene),{once:true});
 draco=new DRACOLoader().setDecoderPath('decoders/draco/');draco.setWorkerLimit(2);ktx=new KTX2Loader().setTranscoderPath('decoders/basis/').detectSupport(renderer);ktx.setWorkerLimit(2);
 new ResizeObserver(()=>{if(turntableRender)return;camera.aspect=viewport.clientWidth/viewport.clientHeight;camera.updateProjectionMatrix();renderer.setSize(viewport.clientWidth,viewport.clientHeight);}).observe(viewport);
 renderer.setAnimationLoop(()=>{if(turntableRender)return;timer.update();const dt=Math.min(timer.getDelta(),.1);if($('animation').checked){if(mixer)mixer.update(dt);vrm?.update(dt);}controls.autoRotate=$('rotate').checked;controls.update(dt);if(tilesRuntime){container.updateMatrixWorld(true);updateTileset(tilesRuntime.root,camera,viewport.clientHeight,16,container.matrixWorld);}renderer.render(scene,camera);metric?.draw();if(notes.length&&performance.now()-noteTick>65)drawLiveNotes();frames++;});
}catch(e){error(e);}
if(renderer)metric=metricOverlay({viewport,camera,container,getModel:()=>model,getControls:()=>controls,getRenderer:()=>renderer,getBounds:bounds,refreshGrid:()=>{if(model)rebuildGrid();}});
const references=referenceLayers({viewport,canvas:renderer?.domElement,getCamera:()=>{camera.updateMatrixWorld(true);return {position:camera.position.toArray(),target:controls.target.toArray(),fov:camera.fov,near:camera.near,far:camera.far,aspect:camera.aspect,matrixWorld:camera.matrixWorld.toArray(),projectionMatrix:camera.projectionMatrix.toArray()};},setCamera:p=>{controls.enableDamping=false;controls.autoRotate=false;$('rotate').checked=false;camera.position.fromArray(p.position);controls.target.fromArray(p.target);camera.fov=p.fov;camera.near=p.near;camera.far=p.far;camera.updateProjectionMatrix();controls.update();camera.updateMatrixWorld(true);controls.enableDamping=true;},onModelVisible:visible=>{container.visible=visible;},status:text=>{$('status').textContent=text;}});
async function action(fn){try{await fn();}catch(e){error(e);}}
window.viewer.onCadLoading?.(name=>{
 ++seq;$('error').hidden=true;$('loading').hidden=false;$('blendCancel').hidden=true;$('progress').textContent='正在轉換 CAD 圖元…';$('status').textContent=name+' · 本機預覽';
});
window.viewer.onBlendLoading?.(state=>{
 if(state.sync&&smokeProbe){smokeProbe.loadingEvents++;smokeProbe.retained&&=model===smokeProbe.previousModel;if(uiRecording)smokeProbe.loadingWhileRecording++;}
 ++seq;$('error').hidden=true;$('loading').hidden=false;$('blendCancel').hidden=false;
 const stage=String(state.stage||'').toLowerCase(),detect=stage.includes('detect')||stage.includes('version');
 if(smokeCancelStage&&stage.includes('convert'))smokeCancelStage();
 $('progress').textContent=detect?'正在偵測 Blender…':state.sync?'偵測到 Blender 存檔，正在同步…':'正在轉換 Blender 模型…';
 $('status').textContent=state.name+(state.sync?' · 更新中（保留目前畫面）':' · 本機預覽');
});
async function receiveBlendUpdate(payload){
 if(uiRecording){if(deferredBlendPayload)await acknowledge(deferredBlendPayload,false);deferredBlendPayload=payload;return;}
 try{const ok=await load(payload);if(smokeSyncListener)smokeSyncListener({ok,payload});}
 catch(e){error(e,true);if(smokeSyncListener)smokeSyncListener({ok:false,error:e.message});}
}
window.viewer.onBlendUpdate?.(payload=>receiveBlendUpdate(payload));
async function reloadBlend(force){
 ++seq;
 try{return await load(await window.viewer.blendReload(force));}
 catch(e){error(e,true);return false;}
}
$('blendSync').onchange=async()=>{
 const before=!!meta?.blend?.autoSync;
 try{const config=await window.viewer.blendSync($('blendSync').checked);currentBlendAutoSync=!!config.autoSync;if(meta?.blend)meta.blend.autoSync=currentBlendAutoSync;updateBlendControls(meta?.blend);}
 catch(e){$('blendSync').checked=before;error(e,true);}
};
window.addEventListener('blend-settings-changed',event=>{currentBlendAutoSync=!!event.detail.autoSync;if(meta?.blend){meta.blend.autoSync=currentBlendAutoSync;updateBlendControls(meta.blend);}});
$('blendReload').onclick=()=>reloadBlend(false);
$('blendForce').onclick=()=>reloadBlend(true);
$('blendEdit').onclick=()=>action(async()=>{if(await window.viewer.blendEdit())$('status').textContent='已交由 Blender 開啟原始模型';});
$('blendSaveGlb').onclick=()=>action(async()=>{if(await window.viewer.blendSaveGlb())$('status').textContent='轉換後 GLB 已儲存';});
$('blendCancel').onclick=()=>action(async()=>{++seq;await window.viewer.blendCancel();hideLoading();$('status').textContent=model?'已取消轉檔，保留目前畫面':'已取消轉檔';});
$('open').onclick=()=>action(async()=>load(await window.viewer.open()));$('save').onclick=()=>action(async()=>{if(await window.viewer.snapshot())$('status').textContent='截圖已儲存';});$('dismiss').onclick=()=>{$('error').hidden=true;};$('frame').onclick=()=>frame();
const dirs={front:[0,0,1],back:[0,0,-1],left:[-1,0,0],right:[1,0,0],top:[0,1,.00001],iso:[1,.65,1]};document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>frame(new THREE.Vector3(...dirs[b.dataset.view])));
$('background').onchange=()=>scene.background.set($('background').value);$('material').onchange=setMaterial;$('grid').onchange=()=>{if(grid)grid.visible=$('grid').checked||!!metric?.enabled();};$('exposure').oninput=()=>{renderer.toneMappingExposure=Number($('exposure').value);$('exposureValue').textContent=Number($('exposure').value).toFixed(1);};$('rotateX').onclick=()=>{container.rotation.x+=Math.PI/2;frame();};$('reset').onclick=()=>{container.rotation.set(0,0,0);frame();};
window.addEventListener('keydown',e=>{if(e.ctrlKey&&e.key.toLowerCase()==='o'){e.preventDefault();$('open').click();}if(e.key.toLowerCase()==='f'&&!e.ctrlKey)frame();});
window.addEventListener('dragover',e=>{e.preventDefault();document.body.classList.add('drag');});window.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drag');});window.addEventListener('drop',e=>{e.preventDefault();document.body.classList.remove('drag');const files=Array.from(e.dataTransfer.files);const media=files.filter(f=>references.isMedia(f));if(media.length)references.addFiles(media);const f=files.find(f=>!references.isMedia(f));if(f){++seq;action(async()=>load(await window.viewer.drop(f)));}});window.viewer.onOpen(p=>action(()=>load(p)));
$('updates').onclick=async()=>{const b=$('updates');b.disabled=true;b.textContent='檢查中…';$('updateProgress').hidden=false;$('updateResult').hidden=true;$('aboutDialog').setAttribute('aria-busy','true');$('release').hidden=true;try{const r=await window.viewer.checkUpdates();$('status').textContent=r.error||(r.version?(r.available?'有新版本 '+r.version+'，可開啟版本頁自行下載。':'目前已是最新穩定版 '+r.current):'目前尚無已發布的穩定版本。');$('release').hidden=!r.url;}catch(e){$('status').textContent='更新查詢失敗；離線瀏覽不受影響。';}finally{$('updateProgress').hidden=true;$('aboutDialog').setAttribute('aria-busy','false');$('updateResult').textContent=$('status').textContent;$('updateResult').hidden=false;b.disabled=false;b.textContent='檢查更新';}};
$('release').onclick=()=>action(()=>window.viewer.releasePage());
function noteStatus(message){
 $('noteStatus').textContent=message||(notes.length?notes.length+'／4 則註記 · 匯出時會保留':'最多 4 則；會跟著模型，並隨遮蔽隱藏。');
 $('noteUndo').disabled=!notes.length;
}
function endNotePick(){if(picking){picking=false;controls.enabled=true;renderer.domElement.classList.remove('note-picking');}}
function drawLiveNotes(){
 noteTick=performance.now();noteOverlay.hidden=!notes.length;
 if(!notes.length||!model)return;
 const width=viewport.clientWidth,height=viewport.clientHeight;
 if(noteOverlay.width!==width)noteOverlay.width=width;if(noteOverlay.height!==height)noteOverlay.height=height;
 const ctx=noteOverlay.getContext('2d');ctx.clearRect(0,0,width,height);
 drawModelNotes(ctx,projectedModelNotes(notes,model,camera,radius),{x:0,y:0,width,height});
}
$('notePick').onclick=()=>{
 if(metric?.active()){noteStatus('Finish measurement first.');return;}if(!canRecord()){noteStatus('請先開啟 GLB 或 .blend。');return;}
 try{modelNotesPolicy.modelNotes([...notes,{text:$('noteText').value,point:[0,0,0]}]);}
 catch(e){noteStatus(e.message);return;}
 picking=true;controls.enabled=false;renderer.domElement.classList.add('note-picking');noteStatus('請點選模型表面；Esc 取消。');
};
$('noteUndo').onclick=()=>{endNotePick();notes=notes.slice(0,-1);noteStatus();drawLiveNotes();};
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&picking){endNotePick();noteStatus();}});
renderer?.domElement.addEventListener('click',e=>{
 if(!picking)return;
 const area=renderer.domElement.getBoundingClientRect(),x=(e.clientX-area.left)/area.width*2-1,y=1-(e.clientY-area.top)/area.height*2;
 const point=pickModelNote(x,y,model,camera);
 if(!point){noteStatus('沒有點到模型表面，請再試一次；Esc 取消。');return;}
 try{notes=modelNotesPolicy.modelNotes([...notes,{text:$('noteText').value,point}]);endNotePick();$('noteText').value='';noteStatus();drawLiveNotes();}
 catch(error){endNotePick();noteStatus(error.message);}
});
function noteCanvas(width,height){
 const c=document.createElement('canvas');c.width=width;c.height=height;return c;
}
function compositeNotes(c,overlays,caption=null){
 const ctx=c.getContext('2d');ctx.drawImage(renderer.domElement,0,0);
 for(const {notes,viewport} of overlays)drawModelNotes(ctx,notes,viewport);
 drawTimedCaption(ctx,caption,c.width,c.height);return c;
}
function directorLayout(preview){
 for(const el of document.querySelectorAll('header,aside,footer'))el.style.visibility='hidden';
 viewport.style.cssText='position:fixed;inset:0;width:100vw;height:100vh;z-index:9999';
 $('welcome').hidden=true;$('loading').hidden=true;if(grid)grid.visible=false;
 if(!preview)return null;
 const panel=document.createElement('div'),button=document.createElement('button'),seek=document.createElement('input'),clock=document.createElement('span');
 panel.style.cssText='position:absolute;inset:auto 10px 10px;z-index:10;background:#172132eb;padding:6px;display:flex;gap:10px;align-items:center;border-radius:7px';
 button.textContent='Pause';button.type='button';seek.type='range';seek.min='0';seek.step='1';seek.style.flex='1';seek.setAttribute('aria-label','Scene frame');clock.setAttribute('aria-live','off');
 panel.append(button,seek,clock);viewport.append(panel);
 return {element:panel,button,seek,clock};
}
async function renderDirector(cfg){
 const job=cfg.director;turntableRender=true;renderer.setAnimationLoop(null);controls.enabled=false;
 if(!cfg.preview)renderer.setPixelRatio(1);
 const panel=directorLayout(cfg.preview);
 const manager=new THREE.LoadingManager();manager.setURLModifier(url=>{if(/^(data:|blob:)/.test(url))return url;throw Error('Director GLB must contain its resources.');});
 const loader=new GLTFLoader(manager).setDRACOLoader(draco).setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
 const stage=await createDirectorStage({job,renderer,scene,loader,readModel:async i=>(await window.viewer.directorModel(i)).data});
 if(panel){
  let base=performance.now(),index=0,playing=true;
  panel.seek.max=String(job.frameCount-1);
  panel.button.onclick=()=>{playing=!playing;base=performance.now()-1000*index/job.fps;panel.button.textContent=playing?'Pause':'Play';};
  panel.seek.oninput=()=>{index=Number(panel.seek.value);base=performance.now()-1000*index/job.fps;};
  window.addEventListener('pagehide',()=>{renderer.setAnimationLoop(null);stage.dispose();},{once:true});
  renderer.setAnimationLoop(now=>{
   if(playing)index=Math.max(0,Math.floor((now-base)*job.fps/1000))%job.frameCount;
   const w=viewport.clientWidth,h=viewport.clientHeight-panel.element.offsetHeight-10;if(w<=0||h<=0)return;
   stage.draw(index,w,h,noteOverlay);
   panel.seek.value=String(index);panel.clock.textContent=(index/job.fps).toFixed(2)+' s';
  });
  return;
 }
 let surfaceVisible;
 const checkSurface=notes=>{surfaceVisible=notes.length>0;};
 try{
  for(let i=0;i<job.frameCount;i++){
   const frame=stage.capture(i,job.width,job.height,i===cfg.probeFrame?checkSurface:undefined);
   await window.viewer.turntableFrame(i,frame.toDataURL('image/png'));
  }
 }finally{stage.dispose();}
 await window.viewer.captureFinish({ok:true,...(surfaceVisible!==undefined&&{surfaceVisible})});
}
async function renderTurntable(cfg){
 const job=cfg.turntable;turntableRender=true;renderer.setAnimationLoop(null);
 controls.enabled=false;controls.autoRotate=false;controls.enableDamping=false;
 renderer.setPixelRatio(1);renderer.setSize(job.width,job.height,false);
 renderer.toneMappingExposure=job.exposure;scene.background.set(job.background);
 if(grid)grid.visible=false;
 $('material').value=job.material;setMaterial();
 container.quaternion.fromArray(job.orientation).normalize();
 const holders=[container],roots=[model];
 if(cfg.secondModel){
  const p=await window.viewer.turntableSecond(),a=p.data;
  const manager=new THREE.LoadingManager();manager.setURLModifier(url=>{if(/^(data:|blob:)/.test(url))return url;throw Error('External model resources are unavailable in offline recording.');});
  const loader=new GLTFLoader(manager).setDRACOLoader(draco).setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
  const gltf=await loader.parseAsync(a.buffer.slice(a.byteOffset,a.byteOffset+a.byteLength),'');
  const holder=new THREE.Group();holder.quaternion.copy(container.quaternion);holder.add(gltf.scene);
  if(job.material!=='original')gltf.scene.traverse(o=>{if(o.isMesh)o.material=job.material==='clay'?clay:wire;});
  scene.add(holder);holders.push(holder);roots.push(gltf.scene);
 }
 const spheres=holders.map(holder=>{
  holder.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(holder);
  if(box.isEmpty()||![...box.min.toArray(),...box.max.toArray()].every(Number.isFinite))throw Error('Invalid model bounds for rotation recording.');
  return box.getBoundingSphere(new THREE.Sphere());
 });
 const sharedRadius=Math.max(.001,...spheres.map(s=>s.radius)),pane=job.width/holders.length;
 const v=THREE.MathUtils.degToRad(job.fov/2),h=Math.atan(Math.tan(v)*pane/job.height);
 const distance=sharedRadius/Math.sin(Math.min(v,h))*1.15;
 const view=new THREE.PerspectiveCamera(job.fov,pane/job.height,Math.max(sharedRadius/10000,1e-6),distance+sharedRadius*100);
 const start=new THREE.Vector3(...job.direction).normalize().multiplyScalar(distance);
 view.position.copy(start);view.up.set(0,1,0);view.lookAt(0,0,0);
 const initial=view.quaternion.clone();
 const axis=job.axis==='vertical'?new THREE.Vector3(1,0,0).applyQuaternion(initial):new THREE.Vector3(0,1,0);
 const motion=new THREE.Quaternion(),offset=new THREE.Vector3(),aim=new THREE.Vector3(),up=new THREE.Vector3(0,1,0),forward=new THREE.Vector3();
 const right=new THREE.Vector3(),levelRight=new THREE.Vector3();
 renderer.autoClear=false;renderer.setScissorTest(true);
 const annotated=(job.notes.length||job.captions.length)?noteCanvas(job.width,job.height):null;
 for(let i=0;i<job.frameCount;i++){
  motion.setFromAxisAngle(axis,turntablePolicy.angleAt(i,job.frameCount));
  offset.copy(start).applyQuaternion(motion);
  view.quaternion.copy(motion).multiply(initial);const overlays=[];
  for(let j=0;j<holders.length;j++){
   for(let k=0;k<holders.length;k++)holders[k].visible=k===j;
   if(job.cameraPath){
    const pose=pathPolicy.poseAt(job.cameraPath,turntablePolicy.frameTime(i,job));
    // Center plus radius-scaled XYZ in the unrotated viewer axes.
    view.position.fromArray(pose.position).multiplyScalar(sharedRadius).add(spheres[j].center);
    aim.fromArray(pose.lookAt).multiplyScalar(sharedRadius).add(spheres[j].center);
    forward.copy(aim).sub(view.position).normalize();
    levelRight.crossVectors(forward,up);
    if(levelRight.lengthSq()>=1e-6)right.copy(levelRight);
    else{
     // If looking almost vertically, retain the prior horizontal orientation.
     right.addScaledVector(forward,-right.dot(forward));
     if(right.lengthSq()<1e-10)right.crossVectors(forward,new THREE.Vector3(1,0,0));
    }
    right.normalize();view.up.crossVectors(right,forward).normalize();view.lookAt(aim);
    view.fov=pose.fov;view.updateProjectionMatrix();
   }else view.position.copy(spheres[j].center).add(offset);
   view.updateMatrixWorld(true);
   renderer.setViewport(j*pane,0,pane,job.height);renderer.setScissor(j*pane,0,pane,job.height);
   renderer.setClearColor(scene.background,1);renderer.clear(true,true,true);renderer.render(scene,view);
   if(job.notes.length)overlays.push({notes:projectedModelNotes(job.notes,roots[j],view,spheres[j].radius,j),viewport:{x:j*pane,y:0,width:pane,height:job.height}});
  }
  const caption=captionsPolicy.captionAt(job.captions,turntablePolicy.frameTime(i,job));
  const image=annotated?compositeNotes(annotated,overlays,caption):renderer.domElement;
  await window.viewer.turntableFrame(i,image.toDataURL('image/png'));
 }
 await window.viewer.captureFinish({ok:true});
}
const publicPresetSelect=$('publicE8Preset');
window.viewer.publicE8Presets?.().then(items=>{
 for(const item of items)publicPresetSelect.add(new Option(item.label,item.id));
 $('openPublicICC').disabled=!items.length;
}).catch(e=>{$('status').textContent=e.message;});
$('openPublicICC').onclick=()=>window.viewer.openPublicICC(publicPresetSelect.value).catch(e=>{$('status').textContent=e.message;});
$('openDirector').onclick=()=>window.viewer.openDirector().catch(e=>{$('status').textContent=e.message;});
$('record').onclick=()=>{const d=$('recordDialog');if(metric?.active()){noteStatus('Finish measurement first.');return;}if(!canRecord()){$('status').textContent='請先開啟要錄影的 GLB 或 .blend 模型。';return;}d.showModal();};
$('recordStart').onclick=async()=>{
 if(uiRecording)return;
 uiRecording=true;$('recordStart').disabled=true;$('recordClose').disabled=true;$('recordCancel').disabled=false;
 const status=$('recordStatus');status.textContent='選擇輸出位置…';
 try{
  const seconds=Number($('recordSeconds').value),captionText=$('captionText').value.trim();
  const captions=captionText?[{text:captionText,start:Number($('captionStart').value),end:$('captionEnd').value===''?seconds:Number($('captionEnd').value)}]:[];
  const result=await window.viewer.recordTurntable({
   compare:$('recordCompare').checked,
   settings:{seconds,captions,axis:$('recordAxis').value,format:$('recordFormat').value,direction:camera.position.clone().sub(controls.target).normalize().toArray(),fov:camera.fov,orientation:container.quaternion.toArray(),background:$('background').value,material:$('material').value,exposure:renderer.toneMappingExposure,notes}
  });
  status.textContent=result?result.format.toUpperCase()+' 已儲存：'+result.file:'未儲存錄影。';
 }catch(e){status.textContent=e.message;}finally{uiRecording=false;$('recordStart').disabled=false;$('recordClose').disabled=false;$('recordCancel').disabled=true;if(deferredBlendPayload){const payload=deferredBlendPayload;deferredBlendPayload=null;await receiveBlendUpdate(payload);}}
};
$('recordDialog').addEventListener('cancel',e=>{if(uiRecording){e.preventDefault();window.viewer.cancelTurntable();}});
$('recordCancel').onclick=()=>{window.viewer.cancelTurntable().catch(e=>{$('recordStatus').textContent=e.message;});};
window.viewer.onTurntableProgress(stage=>{if(uiRecording)$('recordStatus').textContent=stage==='render'?'正在逐幀繪製…':'正在編碼輸出…';});
// This probe runs only with the main process's --smoke-blend-sync option.
// Its fixture is edited externally by the smoke runner, never by the renderer.
function liveViewSnapshot(){
 return {position:camera.position.toArray(),rotation:camera.quaternion.toArray(),target:controls.target.toArray(),fov:camera.fov,zoom:camera.zoom,near:camera.near,far:camera.far,modelOrientation:container.quaternion.toArray(),gridVisible:grid?.visible,gridPosition:grid?.position.toArray(),background:scene.background.getHex(),exposure:renderer.toneMappingExposure,material:$('material').value,animation:$('animation').checked,environment:scene.environmentIntensity,shadow:renderer.shadowMap.enabled,lights:scene.children.filter(o=>o.isLight).map(o=>({type:o.type,position:o.position.toArray(),intensity:o.intensity,visible:o.visible,color:o.color?.getHex()}))};
}
function stateMatches(a,b){
 if(typeof a==='number'&&typeof b==='number')return Math.abs(a-b)<1e-8*Math.max(1,Math.abs(a),Math.abs(b));
 if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((x,i)=>stateMatches(x,b[i]));
 if(a&&b&&typeof a==='object'&&typeof b==='object')return Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>stateMatches(a[k],b[k]));
 return a===b;
}
function expectSmokeSync(){
 smokeProbe={previousModel:model,loadingEvents:0,loadingWhileRecording:0,retained:true};
 let deadline;
 const promise=new Promise(resolve=>{smokeSyncListener=resolve;deadline=setTimeout(()=>resolve({ok:false,error:'Timed out waiting for real Blender save'}),75000);});
 return {promise,finish(){clearTimeout(deadline);smokeSyncListener=null;const probe=smokeProbe;smokeProbe=null;return probe;}};
}
async function runBlendSyncSmoke(){
 if(!meta?.blend)throw Error('Live Sync smoke requires a .blend model.');
 const initialMeta={...meta.blend},beforeModel=model,originalSourceId=meta.sourceId,initialGeometry={meshes:meta.meshes,triangles:meta.triangles};
 controls.enableDamping=false;controls.autoRotate=false;$('rotate').checked=false;$('animation').checked=false;
 camera.position.add(new THREE.Vector3(radius*.17,radius*.09,radius*.13));controls.target.add(new THREE.Vector3(radius*.07,0,0));camera.zoom=1.15;camera.fov=41;camera.updateProjectionMatrix();controls.update();
 container.rotation.x=.37;$('background').value='#e5e7eb';scene.background.set('#e5e7eb');$('exposure').value='1.7';renderer.toneMappingExposure=1.7;
 $('grid').checked=false;if(grid)grid.visible=false;$('material').value='clay';setMaterial();
 renderer.render(scene,camera);const before=liveViewSnapshot();
 // Even malformed renderer input must leave the live scene and view unchanged.
 const rejectedRenderer=!(await load({kind:'blend',name:meta.name,blend:meta.blend,sync:true,data:new Uint8Array([1,2,3])}))&&model===beforeModel&&stateMatches(before,liveViewSnapshot());
 $('error').hidden=true;
 let failure,failureProbe,wait=expectSmokeSync();
 try{
  const config=await window.viewer.blendSync(true);currentBlendAutoSync=!!config.autoSync;meta.blend.autoSync=currentBlendAutoSync;updateBlendControls(meta.blend);
  await window.viewer.blendSmokeReady();failure=await wait.promise;
 }finally{failureProbe=wait.finish();}
 const rejectedReal=!failure.ok&&!!failure.payload?.error&&failure.payload.sync===true&&model===beforeModel&&stateMatches(before,liveViewSnapshot())&&failureProbe.loadingEvents>0&&failureProbe.retained;
 if(!rejectedReal)throw Error(failure.error||'Corrupt source did not retain the live snapshot.');
 $('error').hidden=true;
 wait=expectSmokeSync();let update,probe;
 try{await window.viewer.blendSmokeMark('failure-retained');update=await wait.promise;}finally{probe=wait.finish();}
 if(!update.ok)throw Error(update.error||update.payload?.error||'Real Live Sync event did not load a model.');
 renderer.render(scene,camera);
 const after=liveViewSnapshot(),viewStable=stateMatches(before,after),recoveredGeometry={meshes:meta.meshes,triangles:meta.triangles};
 const geometryChanged=meta.meshes!==initialGeometry.meshes||meta.triangles!==initialGeometry.triangles;
 const actualSync=update.payload.sync===true&&model!==beforeModel&&meta.blend.cacheHit===false&&meta.sourceId===originalSourceId&&probe.loadingEvents>0&&probe.retained&&geometryChanged;
 const afterMeta={...meta.blend};
 // Cancel a real forced conversion after the main process reports conversion.
 const cancelModel=model;let convertDeadline,convertStarted=false,cancelPayload,cancelResult;
 const converting=new Promise(resolve=>{smokeCancelStage=()=>{convertStarted=true;resolve(true);};convertDeadline=setTimeout(()=>resolve(false),25000);});
 ++seq;const forceJob=window.viewer.blendReload(true);
 try{
  if(await converting){++seq;cancelResult=await window.viewer.blendCancel();}
  cancelPayload=await forceJob;
 }finally{clearTimeout(convertDeadline);smokeCancelStage=null;}
 if(cancelPayload)await acknowledge(cancelPayload,false);
 hideLoading();const cancelled=convertStarted&&cancelResult===true&&!cancelPayload&&model===cancelModel&&stateMatches(before,liveViewSnapshot());
 if(!cancelled)throw Error('Forced conversion was not cancelled while retaining the previous snapshot.');
 renderer.render(scene,camera);
 const memorySamples=[{...renderer.info.memory}],cacheHits=[];
 for(let n=0;n<2;n++){
  if(!(await reloadBlend(false)))throw Error('Blend cached reload failed.');
  renderer.render(scene,camera);memorySamples.push({...renderer.info.memory});cacheHits.push(meta.blend.cacheHit===true);
 }
 const stableMemory=memorySamples.slice(1).every(m=>m.textures===memorySamples[0].textures&&m.geometries===memorySamples[0].geometries);
 const cachedViewStable=stateMatches(before,liveViewSnapshot());
 // Real turntable output is produced from the pinned GLB in the main process.
 // Change the fixture during the recording and check only the post-recording
 // event replaces the interactive display. The current model cannot jump ahead.
 const recordingModel=model,recordingGeometry={meshes:meta.meshes,triangles:meta.triangles};
 wait=expectSmokeSync();let recording,recordingHeld,recordingUpdate,recordingProbe;
 try{
  uiRecording=true;
  try{recording=await window.viewer.blendSmokeRecord();recordingHeld=model===recordingModel&&stateMatches(before,liveViewSnapshot());}
  finally{uiRecording=false;}
  if(deferredBlendPayload){const deferred=deferredBlendPayload;deferredBlendPayload=null;await receiveBlendUpdate(deferred);}
  recordingUpdate=await wait.promise;
 }finally{recordingProbe=wait.finish();}
 if(!recordingUpdate.ok)throw Error(recordingUpdate.error||recordingUpdate.payload?.error||'No post-recording Live Sync update.');
 renderer.render(scene,camera);
 const deferredSync=recordingHeld&&model!==recordingModel&&recordingUpdate.payload?.sync===true&&recordingProbe.retained&&meta.sourceId===originalSourceId&&(meta.meshes!==recordingGeometry.meshes||meta.triangles!==recordingGeometry.triangles);
 const finalViewStable=stateMatches(before,liveViewSnapshot()),recordingVerified=!!recording?.file&&Number(recording.frameCount)>0&&recording.unchanged===true&&/^[a-f0-9]{64}$/i.test(recording.snapshotHash||'');
 const afterRecordingMeta={...meta.blend},lastFirstModel=model;
 // Switch to a second synthetic model while a forced conversion of the first
 // is running. Any stale result must be discarded, and the first watcher stops.
 let switchDeadline,switchStage=false,stalePayload,otherPayload,otherLoaded=false;
 const switchConverting=new Promise(resolve=>{smokeCancelStage=()=>{switchStage=true;resolve(true);};switchDeadline=setTimeout(()=>resolve(false),25000);});
 ++seq;const staleJob=window.viewer.blendReload(true);
 try{
  if(await switchConverting){
   ++seq;otherPayload=await window.viewer.blendSmokeOpenOther();otherLoaded=await load(otherPayload);
  }
  stalePayload=await staleJob;
 }finally{clearTimeout(switchDeadline);smokeCancelStage=null;}
 if(stalePayload)await acknowledge(stalePayload,false);
 const rapidSwitch=switchStage&&!stalePayload&&otherLoaded&&model!==lastFirstModel&&meta.kind==='blend'&&meta.sourceId!==originalSourceId&&meta.sourceId===sourceId(otherPayload)&&meta.name.toLowerCase()==='other.blend';
 if(!rapidSwitch)throw Error('A rapid model switch did not discard the previous conversion.');
 const otherModel=model,otherView=liveViewSnapshot();let oldWatcherDetached=false;
 let switchProbe=expectSmokeSync(),quietTimer;
 try{
  await window.viewer.blendSmokeMark('switched');
  const result=await Promise.race([switchProbe.promise,new Promise(resolve=>{quietTimer=setTimeout(()=>resolve({quiet:true}),3500);})]);
  oldWatcherDetached=result.quiet===true&&smokeProbe.loadingEvents===0&&model===otherModel&&stateMatches(otherView,liveViewSnapshot());
 }finally{clearTimeout(quietTimer);switchProbe.finish();}
 const rejected=rejectedRenderer&&rejectedReal;
 await window.viewer.smokeFinish({ok:actualSync&&viewStable&&cachedViewStable&&finalViewStable&&stableMemory&&rejected&&cancelled&&cacheHits.every(Boolean)&&deferredSync&&recordingVerified&&rapidSwitch&&oldWatcherDetached,actualSync,viewStable,cachedViewStable,finalViewStable,rejected,rejectedRenderer,rejectedReal,failureMessage:failure.payload?.error,cancelled,stableMemory,memorySamples,cacheHits,initialMeta,afterMeta,initialGeometry,recoveredGeometry,recordingGeometry,recording,recordingVerified,afterRecordingMeta,deferredSync,rapidSwitch,oldWatcherDetached,recordingLoadingWhileRecording:recordingProbe.loadingWhileRecording,meta,before,after,frames});
}
async function boot(){const cfg=await window.viewer.config();$('version').textContent='3wa_3dviewer · '+cfg.version+' · VRM preview';try{
 if(cfg.cad)$('welcome').querySelector('p').textContent='拖曳 GLB、glTF、.blend、b3dm、VRM 或 CAD 圖檔（DWG／DGN）到這裡';
 if(cfg.director){await renderDirector(cfg);return;}
 await load(await window.viewer.initial());if(cfg.blendSmoke){await runBlendSyncSmoke();return;}if(cfg.turntable){await renderTurntable(cfg);return;}if(cfg.capture){
 if(cfg.referencesData?.length){const files=cfg.referencesData.map(r=>new File([Uint8Array.from(atob(r.data),c=>c.charCodeAt(0))],r.name));const result=await references.addFiles(files);if(result.errors.length)throw Error(result.errors.join('; '));await references.configure(cfg.referencesData.map(r=>r.settings),cfg.referenceMode,cfg.selectedReference);}
 for(const el of document.querySelectorAll('header,aside'))el.style.visibility='hidden';
 viewport.style.cssText='position:fixed;inset:0;width:100vw;height:100vh;z-index:9999';
 $('animation').checked=false;$('rotate').checked=false;controls.enableDamping=false;controls.autoRotate=false;
 $('material').value=cfg.material;setMaterial();scene.background.set(cfg.background==='light'?'#e8edf2':'#19212c');
 await new Promise(r=>setTimeout(r,200));
 camera.aspect=cfg.width/cfg.height;renderer.setPixelRatio(1);renderer.setSize(cfg.width,cfg.height);
 let reference=null;if(cfg.referenceData){reference=new Image();reference.src=cfg.referenceData;await reference.decode();}
 const box=bounds(),size=box.getSize(new THREE.Vector3()),poses=[],caption=captionsPolicy.captionAt(cfg.captions??[],cfg.captionTime??0),noteImage=(cfg.notes?.length||caption)?noteCanvas(cfg.width,cfg.height):null;
 for(const view of cfg.views){
  camera.fov=45;
  let direction=new THREE.Vector3(...(dirs[view]||dirs.iso));
  if(view==='custom'){const a=THREE.MathUtils.degToRad(cfg.camera.azimuth),e=THREE.MathUtils.degToRad(cfg.camera.elevation);direction.set(Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e));camera.fov=cfg.camera.fov;}
  if(cfg.forwardAxis==='-Z'){direction.x*=-1;direction.z*=-1;}frame(direction);
  if(view==='custom'){const displacement=camera.position.clone().sub(controls.target).multiplyScalar(cfg.camera.distanceScale),offset=new THREE.Vector3(...cfg.camera.targetOffset).multiplyScalar(radius);controls.target.add(offset);controls.maxDistance=Math.max(radius*100,displacement.length()*1.1);camera.position.copy(controls.target).add(displacement);controls.update();}
  camera.updateMatrixWorld(true);renderer.render(scene,camera);
  const canvas=noteImage?compositeNotes(noteImage,[{notes:projectedModelNotes(cfg.notes,model,camera,radius),viewport:{x:0,y:0,width:cfg.width,height:cfg.height}}],caption):renderer.domElement;
  const images=evidenceImages(canvas,cfg,reference);if(cfg.referencesData?.length)images.layers=evidenceImages(references.composite(canvas),cfg,null)[cfg.grid?'grid':'original'];
  const pose={view,position:camera.position.toArray(),target:controls.target.toArray(),fov:camera.fov,near:camera.near,far:camera.far,aspect:camera.aspect,matrixWorld:camera.matrixWorld.toArray(),projectionMatrix:camera.projectionMatrix.toArray()};poses.push(pose);
  await window.viewer.captureFrame({view,images});
 }
 await window.viewer.captureFinish({ok:true,meta,frames,forwardAxis:cfg.forwardAxis,worldBounds:{min:box.min.toArray(),max:box.max.toArray(),size:size.toArray(),units:'model units; not verified real-world measurement'},poses});return;
 }if(cfg.smoke){const memorySamples=[];for(let i=0;i<3;i++){await load(await window.viewer.initial());renderer.render(scene,camera);memorySamples.push({...renderer.info.memory});}const stableMemory=memorySamples.slice(1).every(m=>m.textures===memorySamples[0].textures&&m.geometries===memorySamples[0].geometries);await new Promise(r=>setTimeout(r,800));const before=camera.position.clone();frame(new THREE.Vector3(-1,.2,1));const orbitMoved=camera.position.distanceTo(before)>0;camera.position.lerp(controls.target,.15);controls.update();const zoomChanged=camera.position.distanceTo(before)>0;$('material').value='clay';setMaterial();renderer.render(scene,camera);$('material').value='original';setMaterial();frame();await new Promise(r=>setTimeout(r,500));const metricCheck=meta?.metric?metric.smokeCheck():null;if(metricCheck)await new Promise(r=>setTimeout(r,350));await window.viewer.smokeFinish({ok:!!model&&frames>2&&orbitMoved&&zoomChanged&&stableMemory&&(!metricCheck||metricCheck.ok),metricCheck,stableMemory,memorySamples,version:cfg.version,meta,frames,orbitMoved,zoomChanged,renderer:renderer.info.render,memory:renderer.info.memory});}
 }catch(e){error(e);if(cfg.capture||cfg.turntable||cfg.director)await window.viewer.captureFinish({ok:false,error:e.message});if(cfg.smoke){
  // 讓錯誤訊息完成重繪，避免失敗截圖仍停留在轉檔進度。
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  await window.viewer.smokeFinish({ok:false,error:e.message});
 }}}
boot();
