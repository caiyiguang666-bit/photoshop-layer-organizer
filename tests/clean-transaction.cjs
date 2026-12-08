const assert=require('node:assert/strict'),actions=require('../LayerOrganizerUXP/actions.js');
const nodes=(id,kids=null,attrs={})=>({id,kids,...attrs});
const clone=v=>JSON.parse(JSON.stringify(v));
function mock(){
  let active,history=0,copies=0,stampID=10,saved,fail=false;
  const all=[],docs=new Map(),box={top:1,left:1,bottom:5,right:8},zero={top:0,left:0,bottom:0,right:0};
  function makeDoc(id,tree){
    const doc={id,name:'界面.psd',width:32,height:32,tree};
    const find=(k,list=doc.tree)=>{for(const item of list){if(item.id===k)return {list,item};if(item.kids){const match=find(k,item.kids);if(match)return match;}}};
    function layer(r){
      return {id:r.id,get layers(){return (r.kids||[]).map(layer);},async move(other){
        const a=find(r.id),b=find(other.id);a.list.splice(a.list.indexOf(a.item),1);b.list.splice(b.list.indexOf(b.item),0,r);
      }};
    }
    Object.defineProperty(doc,'layers',{get:()=>doc.tree.map(layer)});
    doc.find=find;doc.duplicate=async()=>{copies++;const copy=clone(doc.tree);function bump(items){items.forEach(r=>{r.id+=100;if(r.kids)bump(r.kids);});}bump(copy);
      active=makeDoc(88,copy);return active;};
    doc.closeWithoutSaving=async()=>{assert.equal(id,88);docs.delete(id);all.pop();active=docs.get(77);};
    all.push(doc);docs.set(id,doc);return doc;
  }
  active=makeDoc(77,[nodes(1,[nodes(2,[nodes(3)])]),nodes(4),nodes(5,[]),nodes(6,null,{empty:true})]);
  const getRows=()=>{
    const rows=[];function walk(list){for(const r of list){const b=r.empty?zero:box;
      rows.push({layerID:r.id,name:'层'+(r.id%100),layerKind:r.kids?7:1,layerSection:{_value:r.kids?'layerSectionStart':'layerSectionContent'},
        mode:{_value:r.kids?'passThrough':'normal'},visible:true,bounds:b,boundsNoEffects:r.empty?{...b,right:b.left+8}:b,boundsNoMask:{_obj:'unavailable'},opacity:255,fillOpacity:255,layerLocking:{},hasUserMask:r.mask});
      if(r.kids){walk(r.kids);rows.push({layerSection:{_value:'layerSectionEnd'}});}
    }}walk(active.tree);return rows.reverse();
  };
  const native={app:{get activeDocument(){return active;},documents:all},constants:{ElementPlacement:{PLACEBEFORE:'before'}},
    core:{executeAsModal:async fn=>fn({hostControl:{async suspendHistory(){saved=clone(active.tree);return 9;},async resumeHistory(k,ok){if(ok)history++;else active.tree=saved;}}})},
    action:{batchPlay:async cmds=>cmds.map(c=>{
      if(c._obj==='get'&&c._target[0]._ref==='historyState')return {ID:stampID};
      if(c._obj==='multiGet')return {list:getRows().map(r=>r.layerID===6?{...r,bounds:undefined,boundsNoMask:undefined,boundsNoEffects:undefined}:r)};
      if(c._obj==='get'&&c._target[0]._ref==='layer')return getRows().find(r=>r.layerID===c._target[0]._id);
      if(c._obj==='get')return {hasBackgroundLayer:false,targetLayersIDs:[]};
      if(c._obj==='delete'){const r=active.find(c._target[0]._id);
        assert(!r.item.kids||r.item.kids.length===0,'outer may be removed only after promoting its child');
        r.list.splice(r.list.indexOf(r.item),1);if(fail&&active.id===77)throw Error('模拟提交失败');return {};}
      throw Error('unexpected '+c._obj);
    })}};
  return {api:actions(native,{signature:async()=>({dimensions:[32,32],data:[7]})},2),get doc(){return active;},
    history:()=>history,copies:()=>copies,bump:()=>stampID++,setFail:()=>fail=true,docs};
}
(async()=>{
  const m=mock(),api=m.api;let report=await api.scanClean(77);
  assert.deepEqual(report.folders.map(r=>r.id),[5]);assert.deepEqual(report.empty.map(r=>r.id),[6]);
  m.doc.find(5).item.kids.push(nodes(9));await assert.rejects(()=>api.removeClean(77,'folders',[5],report.stamp),/变化/);assert.equal(m.history(),0);
  report=await api.scanClean(77);await api.removeClean(77,'empty',[6],report.stamp);assert.equal(m.history(),1);assert(!m.doc.find(6));
  report=await api.scanClean(77);const prior=clone(m.doc.tree);
  await assert.rejects(()=>api.applyNested(77,1,report.stamp),/核对/);
  await api.trialNested(77,1,report.stamp);assert.equal(m.docs.size,1);assert.deepEqual(m.doc.tree,prior);
  await api.trialNested(77,1,report.stamp);assert.equal(m.copies(),1);
  m.bump();await api.trialNested(77,1,report.stamp);assert.equal(m.copies(),2);
  await api.applyNested(77,1,report.stamp);assert.equal(m.history(),2);assert.equal(m.doc.tree[0].id,2);assert.equal(m.doc.tree[0].kids[0].id,3);
  const fail=mock(),before=clone(fail.doc.tree),scan=await fail.api.scanClean(77);
  await fail.api.trialNested(77,1,scan.stamp);fail.setFail();
  await assert.rejects(()=>fail.api.applyNested(77,1,scan.stamp),/模拟/);assert.deepEqual(fail.doc.tree,before);assert.equal(fail.history(),0);
  console.log('PASS stale empty group, confirmed delete, isolated duplicate preflight, retained original IDs, rollback on post-move failure');
})().catch(e=>{console.error(e);process.exitCode=1;});
