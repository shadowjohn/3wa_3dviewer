import * as THREE from 'three';
import {metricGridStep,measureDistance} from './metric-measure.mjs';
export function metricOverlay({viewport,camera,container,getModel,getControls,getRenderer,getBounds,refreshGrid}){
 const $=id=>document.getElementById(id),ruler=$('metricRuler'),pick=$('metricPick'),clear=$('metricClear'),label=$('metricStatus');
 const canvas=document.createElement('canvas');canvas.id='metricOverlay';canvas.hidden=true;canvas.setAttribute('aria-hidden','true');viewport.append(canvas);
 let unit=false,active=false,points=[],last=0;
 function finish(){if(active){active=false;getControls().enabled=true;getRenderer().domElement.classList.remove('metric-picking');}pick.textContent='兩點量距';}
 function reset(known){finish();unit=known;$('metricTools').hidden=!unit;points=[];ruler.checked=false;ruler.disabled=!unit;pick.disabled=!unit;clear.disabled=true;label.textContent=unit?'已按 3MF 單位換算為 mm。':'需有明確單位的 3MF；不猜測 STL 或其他模型的單位。';canvas.hidden=true;}
 ruler.onchange=()=>{refreshGrid();draw(true);};
 pick.onclick=()=>{if(!unit||!getModel())return;if(active){finish();label.textContent='已取消量距。';draw(true);return;}points=[];active=true;getControls().enabled=false;getRenderer().domElement.classList.add('metric-picking');pick.textContent='取消量距';clear.disabled=false;label.textContent='請點選第一個模型表面。';draw(true);};
 clear.onclick=()=>{finish();points=[];clear.disabled=true;label.textContent='已清除量距。';draw(true);};
 window.addEventListener('keydown',e=>{if(e.key==='Escape'&&active){finish();draw(true);}});
 getRenderer().domElement.addEventListener('click',e=>{
  if(!active)return;const rc=getRenderer().domElement.getBoundingClientRect(),ray=new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX-rc.left)/rc.width*2-1,1-(e.clientY-rc.top)/rc.height*2),camera);
  const hit=ray.intersectObject(getModel(),true).find(h=>h.object.isMesh);if(!hit){label.textContent='沒有點到模型表面，請再試一次。';return;}
  points.push(container.worldToLocal(hit.point.clone()));if(points.length===2){finish();label.textContent='兩點直線距離 '+measureDistance(points[0].toArray(),points[1].toArray()).toFixed(2)+' mm';}else label.textContent='請點選第二個模型表面。';draw(true);
 });
 function draw(force=false){
  canvas.hidden=!unit||!container.visible||(!(ruler.checked||points.length));if(canvas.hidden||!getModel())return;
  const now=performance.now();if(!force&&now-last<50)return;last=now;
  const w=viewport.clientWidth,h=viewport.clientHeight;if(!w||!h)return;if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;const ctx=canvas.getContext('2d');ctx.clearRect(0,0,w,h);const occupied=[];
  function project(v){const p=v.clone().project(camera);return [(p.x+1)*w/2,(1-p.y)*h/2,p.z];}
  function mark(a,b,text,color='#65dbbe'){const pa=project(a),pb=project(b);if(pa[2]<-1||pa[2]>1||pb[2]<-1||pb[2]>1)return;ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(pa[0],pa[1]);ctx.lineTo(pb[0],pb[1]);ctx.stroke();for(const q of [pa,pb]){ctx.beginPath();ctx.arc(q[0],q[1],3.5,0,Math.PI*2);ctx.fill();}const midX=(pa[0]+pb[0])/2,midY=(pa[1]+pb[1])/2-8;ctx.font='bold 13px Segoe UI';const tw=ctx.measureText(text).width;let x=Math.max(tw/2+6,Math.min(w-tw/2-6,midX)),y=midY;for(const offset of [0,-24,24,-48,48,-72,72]){const next=Math.max(22,Math.min(h-8,midY+offset)),rect=[x-tw/2-5,next-15,x+tw/2+5,next+6];if(!occupied.some(r=>rect[0]<r[2]+3&&rect[2]>r[0]-3&&rect[1]<r[3]+3&&rect[3]>r[1]-3)){y=next;occupied.push(rect);break;}}if(Math.abs(y-midY)>12){ctx.beginPath();ctx.moveTo(midX,midY+8);ctx.lineTo(x,y);ctx.stroke();}ctx.fillStyle='#101720e8';ctx.fillRect(x-tw/2-5,y-15,tw+10,21);ctx.fillStyle=color;ctx.textAlign='center';ctx.fillText(text,x,y);}
  if(ruler.checked){const b=getBounds(),s=b.getSize(new THREE.Vector3()),a=b.min,z=b.max;const V=(x,y,z)=>new THREE.Vector3(x,y,z);mark(V(a.x,a.y,z.z),V(z.x,a.y,z.z),s.x.toFixed(2)+' mm');mark(V(z.x,a.y,a.z),V(z.x,a.y,z.z),s.z.toFixed(2)+' mm');mark(V(z.x,a.y,z.z),V(z.x,z.y,z.z),s.y.toFixed(2)+' mm');const step=metricGridStep(Math.max(s.x,s.y,s.z));const t='3MF · '+s.x.toFixed(2)+' × '+s.z.toFixed(2)+' × '+s.y.toFixed(2)+' mm ｜ 格距 '+step+' mm';ctx.font='bold 13px Segoe UI';ctx.textAlign='left';ctx.fillStyle='#101720e8';ctx.fillRect(12,12,ctx.measureText(t).width+18,26);ctx.fillStyle='#65dbbe';ctx.fillText(t,21,30);}
  if(points.length===1){const p=project(container.localToWorld(points[0].clone()));ctx.fillStyle='#ffc961';ctx.beginPath();ctx.arc(p[0],p[1],5,0,Math.PI*2);ctx.fill();}
  if(points.length===2)mark(container.localToWorld(points[0].clone()),container.localToWorld(points[1].clone()),measureDistance(points[0].toArray(),points[1].toArray()).toFixed(2)+' mm','#ffc961');
 }
 function smokeCheck(){
  const rc=getRenderer().domElement.getBoundingClientRect(),hits=[],ray=new THREE.Raycaster();
  ruler.checked=true;ruler.dispatchEvent(new Event('change'));draw(true);const visible=!canvas.hidden;
  ruler.checked=false;ruler.dispatchEvent(new Event('change'));const hidden=canvas.hidden;
  ruler.checked=true;ruler.dispatchEvent(new Event('change'));
  camera.updateMatrixWorld(true);container.updateMatrixWorld(true);
  for(let y=-.7;y<=.7;y+=.07)for(let x=-.7;x<=.7;x+=.07){ray.setFromCamera(new THREE.Vector2(x,y),camera);const hit=ray.intersectObject(getModel(),true).find(h=>h.object.isMesh);if(hit)hits.push({x,y,point:hit.point.clone()});}
  if(hits.length<2)return {ok:false,visible,hidden,reason:'no two surface hits'};
  const a=hits[0],b=hits.reduce((best,p)=>p.point.distanceTo(a.point)>best.point.distanceTo(a.point)?p:best,hits[1]);
  pick.click();for(const h of [a,b])getRenderer().domElement.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:rc.left+(h.x+1)*rc.width/2,clientY:rc.top+(1-h.y)*rc.height/2}));
  const expected=a.point.distanceTo(b.point),measured=points.length===2?measureDistance(points[0].toArray(),points[1].toArray()):null,text=label.textContent;
  draw(true);return {ok:visible&&hidden&&measured!==null&&Math.abs(expected-measured)<.05&&text.includes('mm')&&!active,visible,hidden,expected,measured,text};
 }
 reset(false);return {reset,draw,smokeCheck,enabled:()=>unit&&ruler.checked,active:()=>active};
}