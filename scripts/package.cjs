const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const pkg=require('../package.json'),{DISPLAY_VERSION}=require('../src/version.cjs'),{outputPath}=require('./package-path.cjs');
const working=process.argv.includes('--working'),preview=process.argv.find(a=>a.startsWith('--preview='))?.slice(10)??null,out=outputPath(DISPLAY_VERSION,working,preview);
const includeCad=process.argv.includes('--include-cad')||process.env.VIEWER_INCLUDE_CAD==='1';
const cadExe=require('../src/cad-preview.cjs').cadHelper();
if(includeCad&&!fs.existsSync(cadExe))throw Error('Build the CAD preview helper first: '+cadExe);
if(fs.existsSync(out)&&!working)throw Error('Release exists. Never overwrite a published release.');
if(working&&process.platform==='win32'){
 const result=cp.execFileSync('powershell.exe',['-NoProfile','-Command',"$p=$env:VIEWER_PACKAGE_PATH;$running=Get-CimInstance Win32_Process | Where-Object {$_.ExecutablePath -and $_.ExecutablePath.StartsWith($p+'\\',[StringComparison]::OrdinalIgnoreCase)};if($running){exit 23}"],{env:{...process.env,VIEWER_PACKAGE_PATH:out},windowsHide:true});
}
fs.mkdirSync(out,{recursive:true});fs.cpSync('node_modules/electron/dist',out,{recursive:true});
fs.copyFileSync(path.join(out,'electron.exe'),path.join(out,'3wa_3dviewer.exe'));fs.unlinkSync(path.join(out,'electron.exe'));
cp.execFileSync(process.execPath,[path.join(__dirname,'brand-exe.mjs'),path.join(out,'3wa_3dviewer.exe'),DISPLAY_VERSION]);
const app=path.join(out,'resources/app');fs.mkdirSync(app,{recursive:true});for(const f of ['src','web'])fs.cpSync(f,path.join(app,f),{recursive:true});
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:pkg.name,version:pkg.version,main:'src/packaged-entry.cjs',productName:'3wa_3dviewer'},null,2));
fs.mkdirSync(path.join(app,'scripts'),{recursive:true});fs.copyFileSync('scripts/mcp-server.cjs',path.join(app,'scripts/mcp-server.cjs'));
// The trusted script is a normal local file (not inside ASAR) so Blender can execute it.
fs.mkdirSync(path.join(app,'scripts/blender'),{recursive:true});fs.copyFileSync('scripts/blender/export_glb.py',path.join(app,'scripts/blender/export_glb.py'));
for(const f of ['README.md','LICENSE','Register-OpenWith.ps1','Unregister-OpenWith.ps1'])if(fs.existsSync(f))fs.copyFileSync(f,path.join(out,f));
fs.mkdirSync(path.join(out,'docs'),{recursive:true});for(const f of ['VALIDATION.md','RELEASE.md','VRM.md','SETTINGS.md','TASKS.md','mcp-capture.md','REFERENCE-LAYERS.md','DIRECTOR.md','BLEND.md'])if(fs.existsSync(path.join('docs',f)))fs.copyFileSync(path.join('docs',f),path.join(out,'docs',f));
fs.copyFileSync('docs/CAD.md',path.join(out,'docs/CAD.md'));
if(includeCad){
 const dest=path.join(out,'resources/cad');
 fs.mkdirSync(dest,{recursive:true});
 fs.copyFileSync(cadExe,path.join(dest,path.basename(cadExe)));
 for(const file of ['MPL-2.0.txt','parasolid-core-MIT.txt','parasolid-core-Apache-2.0.txt'])fs.copyFileSync(path.join('docs',file),path.join(out,'docs',file));
}
if(preview)fs.writeFileSync(path.join(out,'PREVIEW.txt'),'Isolated '+(includeCad?'CAD + Blender':'Blender / reference-media')+' preview '+preview+'; MCP 0.3.0. No existing installation changed.');
console.log(out);
