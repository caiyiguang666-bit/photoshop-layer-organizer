const assert=require('node:assert/strict');
const nativeProof=require('../LayerOrganizerUXP/native-proof.js');
const {scan}=require('../LayerOrganizerUXP/cleanup.js');
const box={left:0,top:0,right:6,bottom:6};
const row=(id,name,parents=[],extra={})=>({id,name,path:name,parents,depth:parents.length,kind:1,ownVisible:true,visible:true,...extra});
const board=row(1,'画板',[],{group:true,kind:7,artboard:true});
const blank=row(2,'隐藏的空图层',[1],{blankPixels:true,visible:false,ownVisible:false});
const folder=row(3,'空文件夹',[1],{kind:7,group:true,visible:false});
const locked=row(4,'受保护的空组',[1],{kind:7,group:true,locked:true});
const unknown=row(5,'像素边界缺失',[1],{unknownPixels:true});
const report=scan({rows:[board,blank,folder,locked,unknown],containers:[
  {parent:null,layers:[board]},{parent:1,layers:[blank,folder,locked,unknown]},{parent:3,layers:[]},{parent:4,layers:[]}]});
assert.deepEqual(report.empty,[blank]);assert.deepEqual(report.folders,[folder]);
assert.deepEqual(report.unknown,[unknown]);assert.equal(report.skipped.folders[0].path,'受保护的空组');

async function proof(fail){
  const gem=row(11,'图标',[],{hasEffects:true}),back=row(12,'背景');
  const source={id:80,rows:[gem,back],frame:box};
  const copy=source.rows.map(r=>({...r,id:r.id+100}));
  let closed=0,registered=0;
  const tmp={id:81,async closeWithoutSaving(){closed++;ps.app.activeDocument=original;}};
  const original={id:80,async duplicate(){ps.app.activeDocument=tmp;return tmp;}};
  const ps={app:{activeDocument:original},action:{async batchPlay(cmds){
    for(const c of cmds){
      assert.equal(ps.app.activeDocument,tmp);assert.equal(c._obj,'hide');
      assert.equal(c._target[1]._id,tmp.id);
      const r=copy.find(r=>r.id===c._target[0]._id);r.visible=r.ownVisible=false;
    }return cmds.map(()=>({}));
  }}};
  const actions={snapshot:async doc=>{assert.equal(doc,tmp);return {rows:copy};},historyState:async()=>({id:7})};
  const ctx={hostControl:{registerAutoCloseDocument:async id=>{assert.equal(id,81);registered++;}}};
  const read=async(id,state)=>{assert.equal(id,81);assert.equal(state,7);assert(!copy[1].visible);
    if(fail)throw Error('像素读取失败');return {data:new Uint8Array([31,45,78,255])};};
  const run=()=>nativeProof(ps,actions,{},ctx,source,[gem],box,6,6,read,()=>true);
  if(fail)await assert.rejects(run,/像素读取失败/);
  else assert.deepEqual([...(await run()).tile.data],[31,45,78,255]);
  assert.equal(closed,1);assert.equal(registered,1);assert.equal(ps.app.activeDocument,original);assert(back.visible);
}
(async()=>{await proof(false);await proof(true);console.log('PASS hidden and artboard cleanup, unknown bounds, protected groups and isolated native proof with cleanup on failure');})().catch(e=>{console.error(e);process.exitCode=1;});
