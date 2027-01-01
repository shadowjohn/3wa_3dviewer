/* Offline, repeatable source .blend -> MCP -> actual Electron + FFmpeg smoke.
 * Generates its own synthetic model; never uses or edits anyone's real .blend.
 * Requires installed Blender, Electron build (npm run build), ffmpeg/ffprobe.
 */
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn,execFileSync}=require('node:child_process'),{createInterface}=require('node:readline'),{createHash}=require('node:crypto');
const {detectBlender}=require('../src/blend-preview.cjs'),{exportDirectorWeb}=require('./export-director-web.cjs');
const sha=b=>createHash('sha256').update(b).digest('hex');
async function main(){
 const qa=path.resolve(__dirname,'../qa');await fs.mkdir(qa,{recursive:true});
 const root=await fs.mkdtemp(path.join(qa,'blend-capture-')),modelPath=path.join(root,'測試 模型.blend'),generator=path.join(root,'make.py');
 const blender=await detectBlender(await require('../src/blend-snapshot.cjs').localBlendOptions());
 await fs.writeFile(generator,`import bpy, sys
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=2)
bpy.context.object.name="Body"
mat=bpy.data.materials.new("PBR red")
mat.use_nodes=True
mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value=(.7,.05,.12,1)
bpy.context.object.data.materials.append(mat)
parent=bpy.context.object
bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=.35, location=(1.0,0,1.35))
bpy.context.object.name="Child"
world=bpy.context.object.matrix_world.copy()
bpy.context.object.parent=parent
bpy.context.object.matrix_world=world
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index("--")+1])
`,'utf8');
 execFileSync(blender.path,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',generator,'--',modelPath],{windowsHide:true,timeout:120000,maxBuffer:1048576,stdio:['ignore','pipe','pipe']});
 const initial=sha(await fs.readFile(modelPath));
 const scenePath=path.join(root,'scene.json'),cam=(time,position)=>({time,position,lookAt:[0,0,0],fov:45});
 const definition={version:1,seconds:1,camera:[cam(0,[0,2,6]),cam(1,[5,2,3])],objects:[{id:'first',file:path.basename(modelPath),position:[-1.3,0,0]},{id:'second',file:path.basename(modelPath),position:[1.3,0,0]}]};
 await fs.writeFile(scenePath,JSON.stringify(definition));
 const flag=process.argv.indexOf('--packaged'),portable=flag>=0?path.resolve(process.argv[flag+1]):null;
 const serverScript=portable?path.join(portable,'resources/app/scripts/mcp-server.cjs'):path.join(__dirname,'mcp-server.cjs');
 if(portable){assert.ok((await fs.stat(path.join(portable,'3wa_3dviewer.exe'))).isFile());assert.ok((await fs.stat(path.join(portable,'resources/app/scripts/blender/export_glb.py'))).isFile());}
 const spawned=spawn(process.execPath,[serverScript,root,'--reference-root='+root],{stdio:['pipe','pipe','inherit'],windowsHide:true,env:{...process.env,BLENDER_PATH:blender.path}});
 const outstanding=new Map();let id=0;
 createInterface({input:spawned.stdout}).on('line',line=>{const m=JSON.parse(line);outstanding.get(m.id)?.(m.result);outstanding.delete(m.id);});
 function rpc(method,params){return new Promise((resolve,reject)=>{const next=++id,t=setTimeout(()=>reject(Error('MCP timeout '+method)),360000);outstanding.set(next,r=>{clearTimeout(t);resolve(r);});spawned.stdin.write(JSON.stringify({jsonrpc:'2.0',id:next,method,params})+'\n');});}
 async function call(name,arguments_){const started=Date.now(),result=await rpc('tools/call',{name,arguments:arguments_});assert.ok(!result.isError,JSON.stringify(result));const data=JSON.parse(result.content[0].text);summary.timings[name]=Date.now()-started;console.log(name+' passed in '+summary.timings[name]+'ms');return data;}
 function probe(file){const p=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file],{encoding:'utf8',windowsHide:true}));assert.equal(p.streams.length,1);const s=p.streams[0];assert.equal(s.codec_name,'h264');return {frames:Number(s.nb_frames),seconds:Number(s.duration),width:s.width,height:s.height};}
 const summary={root,modelPath,blender:blender.version,portable,timings:{}};
 try{
  summary.inspect=await call('inspect_model',{modelPath});
  assert.equal(summary.inspect.source.name,path.basename(modelPath));assert.equal(summary.inspect.blend.version,blender.version);assert.ok(summary.inspect.counts.nodes>=2);
  const c=await call('capture_model_views',{modelPath,views:['iso'],width:640,height:480,returnImages:'none'});
  assert.equal(c.model.name,path.basename(modelPath));assert.equal(c.modelHash,summary.inspect.sha256);
  assert.ok((await fs.stat(path.join(c.directory,'iso.png'))).size>1000);
  await assert.rejects(fs.stat(path.join(c.directory,'model.glb')),e=>e.code==='ENOENT');
  await fs.copyFile(path.join(c.directory,'iso.png'),path.join(root,'capture.png'));
  summary.capture={directory:c.directory,modelHash:c.modelHash,poses:c.poses,files:c.files};
  for(const [name,args,expectedFrames] of [
   ['record_model_turntable',{modelPath,seconds:1},30],
   ['record_model_camera_path',{modelPath,keyframes:[cam(0,[0,1,3]),cam(1,[3,1,0])]},30],
   ['record_director_scene',{scenePath},30],
   ['record_model_camera_preset',{modelPath,purpose:'overview-orbit'},108],
  ]){
   const result=await call(name,args),data=probe(result.file);assert.equal(data.frames,expectedFrames);
   await fs.copyFile(result.file,path.join(root,name+'.mp4'));summary[name]={...result,...data};
  }
  assert.equal(summary.record_director_scene.modelSources.length,2);
  for(const s of summary.record_director_scene.modelSources){assert.equal(s.name,path.basename(modelPath));assert.equal(s.sha256,summary.inspect.sha256);}
  const web=await exportDirectorWeb({scenePath,roots:[root],destination:path.join(root,'web'),...(portable&&{blendOptions:{cacheDir:path.join(portable,'portable-data'),blenderPath:blender.path}})});
  const staged=JSON.parse(await fs.readFile(path.join(web.folder,'scene.json'),'utf8'));
  assert.ok(staged.objects.every(o=>o.file.endsWith('.glb')));
  for(const o of staged.objects)assert.equal(sha(await fs.readFile(path.join(web.folder,o.file))),summary.inspect.sha256);
  summary.web=web;
  // Existing GLB and reference-layer path, same source data as the converted blend.
  const glbPath=path.join(web.folder,staged.objects[0].file);
  const oldInspect=await call('inspect_model',{modelPath:glbPath});assert.equal(oldInspect.sha256,summary.inspect.sha256);
  const ref=await call('load_reference_layers',{paths:[path.join(root,'capture.png')]});
  const layer=await call('capture_reference_layers',{sessionId:ref.id,modelPath:glbPath,views:['front'],width:640,height:480,returnImages:'none'});
  assert.ok(layer.files.some(f=>f.variant==='layers'));assert.equal(layer.modelHash,summary.inspect.sha256);
  await call('close_reference_layers',{sessionId:ref.id});summary.glbReferenceRegression=true;
  const outside=await fs.mkdtemp(path.join(os.tmpdir(),'viewer-forbidden-blend-'));
  try{const ignored=path.join(outside,'denied.blend');await fs.writeFile(ignored,'fixture');const invalid=await rpc('tools/call',{name:'inspect_model',arguments:{modelPath:ignored}});assert.equal(invalid.isError,true);assert.match(invalid.content[0].text,/allowed roots/i);}finally{await fs.rm(outside,{recursive:true,force:true});}
  assert.equal(sha(await fs.readFile(modelPath)),initial);summary.sourceUnchanged=true;
  await fs.writeFile(path.join(root,'result.json'),JSON.stringify(summary,null,2));
  console.log('PASS offline blend capture smoke: '+path.join(root,'result.json'));
 }finally{spawned.stdin.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
