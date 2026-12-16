export function inspectGeometry(scene,cad=false){
 let meshes=0,triangles=0,points=0,segments=0;
 scene.traverse(o=>{
  if(!o.geometry)return;
  const count=o.geometry.index?.count??o.geometry.attributes.position?.count??0;
  if(o.isPoints)points+=o.geometry.attributes.position?.count||0;
  if(o.isMesh){meshes++;triangles+=count/3;}
  if(o.isLine)segments+=o.isLineSegments?Math.floor(count/2):o.isLineLoop?count:Math.max(0,count-1);
  // CAD 的 COLOR_0 已是線性 RGB，沿用 glTF 解碼和螢幕 sRGB 輸出，略過場景曝光與色調映射。
  if(cad)for(const m of [].concat(o.material||[]))m.toneMapped=false;
 });
 return {meshes,triangles,points,segments};
}
