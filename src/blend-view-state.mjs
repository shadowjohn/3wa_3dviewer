// Keep Live Sync state independent of the glTF parser and its resource ownership.
function uniqueNames(clips){
 const counts=new Map();for(const clip of clips)counts.set(clip.name,(counts.get(clip.name)||0)+1);
 return counts;
}
function signature(clip){
 return JSON.stringify(clip.tracks.map(track=>[track.name,track.ValueTypeName,track.getValueSize()]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
export function captureClipStates(mixer,clips=[]){
 const states=new Map();if(!mixer)return states;
 const counts=uniqueNames(clips);
 for(const clip of clips){
  if(!clip.name||counts.get(clip.name)!==1)continue;
  const action=mixer.existingAction(clip);if(!action)continue;
  states.set(clip.name,{signature:signature(clip),time:action.time,paused:action.paused,enabled:action.enabled,weight:action.weight,timeScale:action.timeScale,loop:action.loop,repetitions:action.repetitions,clampWhenFinished:action.clampWhenFinished,zeroSlopeAtStart:action.zeroSlopeAtStart,zeroSlopeAtEnd:action.zeroSlopeAtEnd});
 }
 return states;
}
export function playClips(mixer,clips,states=new Map()){
 const counts=uniqueNames(clips);
 for(const clip of clips){
  const action=mixer.clipAction(clip).play(),state=counts.get(clip.name)===1?states.get(clip.name):null;
  if(!state||state.signature!==signature(clip))continue;
  action.setLoop(state.loop,state.repetitions);
  action.setEffectiveWeight(state.weight);action.setEffectiveTimeScale(state.timeScale);
  action.clampWhenFinished=state.clampWhenFinished;action.zeroSlopeAtStart=state.zeroSlopeAtStart;action.zeroSlopeAtEnd=state.zeroSlopeAtEnd;
  action.time=Math.min(Math.max(state.time,0),clip.duration);action.paused=state.paused;action.enabled=state.enabled;
 }
}
export function disposeModelResources(root,originalMaterials=new Map(),reservedMaterials=new Set()){
 if(!root)return;
 const geometries=new Set(),textures=new Set(),mats=new Set(),skeletons=new Set(),bitmaps=new Set();
 root.traverse(o=>{
  if(o.geometry)geometries.add(o.geometry);if(o.skeleton)skeletons.add(o.skeleton);
  for(const material of [].concat(originalMaterials.get(o)||o.material||[])){
   if(!material||reservedMaterials.has(material))continue;mats.add(material);
   for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
   for(const uniform of Object.values(material.uniforms||{}))if(uniform.value?.isTexture)textures.add(uniform.value);
  }
 });
 geometries.forEach(g=>g.dispose());skeletons.forEach(s=>s.dispose());
 textures.forEach(texture=>{if(typeof ImageBitmap!=='undefined'&&texture.source?.data instanceof ImageBitmap)bitmaps.add(texture.source.data);texture.dispose();});
 bitmaps.forEach(bitmap=>bitmap.close());mats.forEach(material=>material.dispose());
}
