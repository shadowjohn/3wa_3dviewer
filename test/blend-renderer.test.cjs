const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
let three;test.before(async()=>three=await import('three'));
const helper=()=>import('../src/blend-view-state.mjs');
function fixture(name='Drive',property='.position[x]',duration=4){
 const root=new three.Object3D();
 const clip=new three.AnimationClip(name,duration,[new three.NumberKeyframeTrack(property,[0,duration],[0,2])]);
 const mixer=new three.AnimationMixer(root),action=mixer.clipAction(clip).play();
 return {root,clip,mixer,action};
}
test('matching action resumes time, pause, weight and loop; renamed or incompatible animation starts normally',async()=>{
 const {captureClipStates,playClips}=await helper();
 const old=fixture();old.action.time=2.75;old.action.paused=true;old.action.setEffectiveWeight(.4);old.action.setEffectiveTimeScale(.8);old.action.setLoop(three.LoopPingPong,3);old.action.clampWhenFinished=true;
 const states=captureClipStates(old.mixer,[old.clip]);
 const same=fixture();same.mixer.stopAllAction();playClips(same.mixer,[same.clip],states);
 const restored=same.mixer.existingAction(same.clip);
 assert.equal(restored.time,2.75);assert.equal(restored.paused,true);assert.equal(restored.weight,.4);assert.equal(restored.timeScale,.8);assert.equal(restored.loop,three.LoopPingPong);assert.equal(restored.repetitions,3);assert.equal(restored.clampWhenFinished,true);
 const changed=fixture('Drive','.position[y]');changed.mixer.stopAllAction();playClips(changed.mixer,[changed.clip],states);assert.equal(changed.mixer.existingAction(changed.clip).time,0);
});
test('duplicate clip names and shortened clips do not produce invalid playback times',async()=>{
 const {captureClipStates,playClips}=await helper();
 const old=fixture();old.action.time=3.5;
 const duplicate=new three.AnimationClip(old.clip.name,4,[new three.NumberKeyframeTrack('.scale[x]',[0,4],[1,2])]);old.mixer.clipAction(duplicate).play();
 assert.equal(captureClipStates(old.mixer,[old.clip,duplicate]).size,0);
 const next=fixture('Drive','.position[x]',1);next.mixer.stopAllAction();playClips(next.mixer,[next.clip],captureClipStates(old.mixer,[old.clip]));assert.equal(next.mixer.existingAction(next.clip).time,1);
});
test('disposes shared geometry, original materials, textures once without destroying display override',async()=>{
 const {disposeModelResources}=await helper();
 const geometry=new three.BoxGeometry(),texture=new three.Texture(),original=new three.MeshStandardMaterial({map:texture}),clay=new three.MeshStandardMaterial(),root=new three.Group();
 const a=new three.Mesh(geometry,clay),b=new three.Mesh(geometry,clay);root.add(a,b);
 const count={geometry:0,original:0,texture:0,clay:0};
 for(const [obj,key] of [[geometry,'geometry'],[original,'original'],[texture,'texture'],[clay,'clay']])obj.addEventListener('dispose',()=>count[key]++);
 disposeModelResources(root,new Map([[a,original],[b,original]]),new Set([clay]));
 assert.deepEqual(count,{geometry:1,original:1,texture:1,clay:0});
});
test('blend IPC uses explicit actions, UI includes all sync and settings controls',()=>{
 const source=name=>fs.readFileSync(path.join(__dirname,'..','src',name),'utf8');
 const preload=source('preload.cjs'),html=source('index.html'),settings=source('settings.js');
 for(const channel of ['blend-settings','blend-configure','blend-browse','blend-detect','blend-clear-cache','blend-reload','blend-edit','blend-save-glb','blend-cancel','blend-sync','blend-accept','blend-presented','blend-loading','blend-update','blend-smoke-ready','blend-smoke-mark','blend-smoke-record','blend-smoke-open-other'])assert.ok(preload.includes("'"+channel+"'"),channel);
 for(const id of ['blendTools','blendSync','blendReload','blendForce','blendEdit','blendSaveGlb','blendCancel'])assert.match(html,new RegExp('id="'+id+'"'));
 for(const id of ['blendPath','blendBrowse','blendAutoDetect','blendTest','blendApply','blendSettingSync','blendClearCache','blendResult'])assert.match(settings,new RegExp('id="'+id+'"'));
 assert.match(settings,/#associationFormats input\[type=checkbox\]/);
});
