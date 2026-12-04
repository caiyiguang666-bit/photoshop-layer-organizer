const assert=require('node:assert/strict');
const reader=require('../LayerOrganizerUXP/focus.js');
const {isolationPlan}=require('../LayerOrganizerUXP/resource.js');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kW7sAAAAASUVORK5CYII=','base64');
const box={left:2,top:3,right:12,bottom:13};
const row=(id,extra={})=>({id,name:'层 '+id,kind:1,depth:0,parents:[],ownVisible:true,bounds:box,effectBounds:box,...extra});
const rows=[row(1,{clipped:true}),row(2),row(3)];
const doc={id:11,width:120,height:80,rows,containers:[{parent:null,layers:rows}]};
async function checkHidden(failSave){
  const hidden=doc.rows.map(r=>({...r,id:r.id+100})),writes=[],closed=[];
  const file={read:async()=>png.buffer.slice(png.byteOffset,png.byteOffset+png.length),async delete(){this.removed=true;}};
  const storage={formats:{binary:'binary'},localFileSystem:{getTemporaryFolder:async()=>({createFile:async()=>file}),createSessionToken:()=>'png'}};
  const ps={core:{createTemporaryDocument:async({documentID})=>{assert.equal(documentID,11);return {documentID:44};},
    deleteTemporaryDocument:async({documentID})=>closed.push(documentID)},action:{async batchPlay(cs){
      return cs.map(c=>{writes.push(c);assert.equal(c._target.at(-1)._id,44,'never edit the source');
        if(failSave&&c._obj==='save')return {_obj:'error',message:'unsupported'};
        return {};});}}};
  const o={current:async()=>doc,runCommand:async(_,f)=>f(),snapshot:async(d,owner)=>{assert.equal(d.id,44);assert.equal(owner,11);return {...doc,id:44,rows:hidden};}};
  const fn=reader(ps,storage,o,null);
  if(failSave)await assert.rejects(fn(doc,rows[0],()=>true),/剪切/);
  else{const p=await fn(doc,rows[0],()=>true);assert.equal(p.width,1);
    assert(writes.find(c=>c._obj==='set'&&c._target[0]._id===102&&c.to.blendOptions.blendClipped===false));
    assert(writes.find(c=>c._obj==='hide'&&c._target[0]._id===103));}
  assert.deepEqual(closed,[44]);assert(file.removed);
}
async function checkExport(fail){
  const ids=[3,1];let active=1,exported=false,removed=false;
  const file={isFile:true,name:'层 2.png',read:async()=>png.buffer.slice(png.byteOffset,png.byteOffset+png.length),async delete(){exported=false;}};
  const folder={nativePath:'temp',getEntries:async()=>exported?[file]:[],delete:async()=>{removed=true;}};
  const storage={formats:{binary:'binary'},localFileSystem:{getTemporaryFolder:async()=>({createFolder:async()=>folder})}};
  const ps={action:{batchPlay:async cs=>{
    const results=[];
    for(const c of cs){const t=c._target[0];
      if(c._obj==='get')results.push({targetLayersIDs:ids.map(_id=>({_id})),layerID:active});
      else if(c._obj==='select'){if(!c.selectionModifier)ids.length=0;active=t._id;ids.push(active);results.push({});}
      else{assert.equal(c._obj,'exportSelectionAsFileTypePressed');assert.deepEqual(ids,[2]);
        if(fail){results.push({_obj:'error'});break;}exported=true;results.push({});}
    }return results;
  }}};
  const fn=reader(ps,storage,{current:async()=>doc,runCommand:async(_,fn)=>fn()},null);
  if(fail)await assert.rejects(fn(doc,rows[1],()=>true));else assert((await fn(doc,rows[1],()=>true)).src.startsWith('data:image/png;'));
  assert.deepEqual(ids,[3,1]);assert.equal(active,1);assert(removed);
}
(async()=>{assert.deepEqual([...isolationPlan(doc,{ids:[2],listed:[2],focus:true}).keep],[2]);
  for(const fail of [false,true]){await checkHidden(fail);await checkExport(fail);}
  console.log('PASS single focus, hidden-only clipping/background isolation, legacy export selection restored, cancelled/failing exports cleaned up');})().catch(e=>{console.error(e);process.exitCode=1;});