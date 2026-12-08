const assert=require('node:assert/strict');
const reader=require('../LayerOrganizerUXP/focus.js');
const gradient=require('../LayerOrganizerUXP/gradient-host.js');
const png=require('../LayerOrganizerUXP/quick-preview.js');
const box={left:0,top:0,right:2,bottom:2};
const rgba=new Uint8Array(16).fill(170);
const thumb=png(rgba,2,2);
async function preview(){
  const make=(id,bounds)=>({id,name:'layer'+id,kind:1,parents:[],visible:true,ownVisible:true,bounds,effectBounds:bounds});
  const layer=make(1,box),other=make(2,{left:3,top:3,right:4,bottom:4});
  const source={id:7,width:10,height:10,frame:box,rows:[layer,other],historyStateID:2};
  let reads=0,copies=0;
  const imaging={getPixels:async o=>{assert.equal(o.documentID,7);assert.equal(o.layerID,undefined);reads++;
    return {sourceBounds:box,imageData:{width:2,height:2,components:4,getData:async()=>rgba,dispose(){}}};}};
  const proof=async(items,b,w,h,read,merged)=>{copies++;return {picture:{...thumb,merged}};};
  const direct=await reader(imaging)(source,[layer],()=>true,proof,true);
  assert.equal(direct.src,thumb.src);assert.equal(direct.note,'Photoshop 原样式');assert.equal(reads,1);assert.equal(copies,0);
  const legacy=await reader(null)(source,[layer],()=>true,proof,true);
  assert.equal(legacy.merged,true);
  other.bounds=other.effectBounds=box;source.visibility=new Map([[2,'hidden']]);
  const masked=await reader(imaging)(source,[layer],()=>true,proof,true);
  assert.equal(masked.merged,false);assert.equal(reads,1);
}
async function sample(route,conflict=false,transparent=false){
  const target={id:1,title:'海报.psd',activeLayers:[{id:9}]};
  const previous={id:2,title:'晚霞.jpg'};
  const docs=conflict?[target,previous]:[target];
  let folders=0,files=0,copied=0,closed=0,merged=0,adjustment;
  const tempFiles=new Set();
  function create(name){tempFiles.add(name);return {name,delete:async()=>{assert(tempFiles.delete(name));},
    read:async()=>Buffer.from(thumb.src.split(',')[1],'base64').buffer.slice(0,0)};}
  const entry={name:'晚霞.jpg',async copyTo(){copied++;return create('copy.jpg');}};
  const app={documents:docs,activeDocument:target,async open(file){
    if(conflict)assert.equal(file.name,'copy.jpg');
    const ref={id:3,title:file.name,width:2,height:2,closeWithoutSaving:async()=>{closed++;docs.splice(docs.indexOf(ref),1);app.activeDocument=target;},
      duplicate:async(name,onlyMerged)=>{assert.equal(onlyMerged,true);merged++;
        return {id:4,width:2,height:2,mode:'rgb',bitsPerChannel:8,colorProfileName:'sRGB IEC61966-2.1',
          saveAs:{png:async()=>{}},closeWithoutSaving:async()=>{closed++;}};}};
    docs.push(ref);app.activeDocument=ref;return ref;
  }};
  const fs={getTemporaryFolder:async()=>({async createFolder(){folders++;return {async createFile(){
    files++;const f=create('sample.png'),buf=Buffer.from(thumb.src.split(',')[1],'base64');
    f.read=async()=>buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length);return f;},
    delete:async()=>assert.equal(tempFiles.size,0)};}})};
  const imaging=route==='modern'?{getPixels:async()=>({imageData:{width:2,height:2,components:4,getData:async()=>transparent?new Uint8Array(16):rgba,dispose(){}}})}:null;
  const ps={app,constants:{DocumentMode:{RGB:'rgb'},BitsPerChannelType:{EIGHT:8}},action:{async batchPlay([cmd]){
    if(cmd._obj==='make'){adjustment=cmd.using.type;target.activeLayers=[{id:10}];return [{}];}
    if(cmd._obj==='get')return [{adjustment:[adjustment]}];throw Error(cmd._obj);
  }}};
  const run=()=>gradient(ps,{localFileSystem:fs,formats:{binary:'binary'}},imaging)
    .generate(1,{entry},{hostControl:{suspendHistory:async()=>4,resumeHistory:async()=>{}}},()=>true);
  if(transparent){await assert.rejects(run,/透明/);assert(!adjustment);}
  else {const result=await run();assert(result.thumbnail);assert.equal(result.stops.length,2);}
  assert.equal(copied,Number(conflict));assert.equal(folders,Number(conflict||route==='legacy'));
  assert.equal(tempFiles.size,0);assert.equal(merged,Number(route==='legacy'));assert.equal(files,merged);
  assert.equal(closed,1+merged);assert.equal(app.activeDocument,target);assert.equal(docs.length,conflict?2:1);
}
(async()=>{await preview();await sample('modern');await sample('modern',true);await sample('modern',false,true);await sample('legacy');
 console.log('PASS exact crop: zero document copies; overlap: isolated proof; local gradient: zero temp files; legacy: merged only; collision and failure cleanup');})().catch(e=>{console.error(e);process.exitCode=1;});
