const assert=require('node:assert/strict');
const createActions=require('../LayerOrganizerUXP/actions.js');
const rules=require('../LayerOrganizerUXP/model.js');

async function check(major,includeRelated) {
  const box={left:0,top:0,right:10,bottom:10};
  const row=(id,kids,clipped=false)=>({id,name:String(id),kids,clipped,locked:false,mode:'passThrough'});
  let tree=[row(10,[row(350,null,true),row(254)]),row(20,[row(246,null,true),row(239,null,true),row(352,null,true),row(202,null,true),row(199)])];
  let selection=[],modal=false;
  function parentList(id,nodes=tree){
    if(nodes.some(r=>r.id===id))return nodes;
    for(const r of nodes){if(r.kids){const found=parentList(id,r.kids);if(found)return found;}}
  }
  const find=id=>parentList(id).find(r=>r.id===id);
  const children=nodes=>nodes.map(r=>({id:r.id,get layers(){return r.kids?children(r.kids):undefined;},
    async moveBefore(other){
      const src=parentList(r.id);src.splice(src.indexOf(r),1);
      const dest=parentList(other.id);dest.splice(dest.findIndex(n=>n.id===other.id),0,r);
    },
    move(other,where){assert.equal(where,'placeBefore');return this.moveBefore(other);},
    moveAbove(other){return this.moveBefore(other);}
  }));
  function group(name){
    const src=parentList(selection[0]),at=src.findIndex(n=>n.id===selection[0]);
    const kids=src.filter(n=>selection.includes(n.id));
    assert.equal(kids.length,selection.length);
    const g=row(700,kids);g.name=name;
    kids.forEach(n=>src.splice(src.indexOf(n),1));src.splice(at,0,g);selection=[g.id];return g;
  }
  const doc={id:1,width:10,height:10,name:'test.psd',get layers(){return children(tree);},
    get activeLayers(){return selection.map(id=>({id}));},
    async createLayerGroup({fromLayers,name}){assert(modal);assert.deepEqual(fromLayers.map(x=>x.id),selection);return group(name);}
  };
  function dump(nodes){
    const all=[];for(const r of nodes){
      all.push({layerID:r.id,name:r.name,layerKind:r.kids?7:1,group:r.clipped,layerSection:{_value:r.kids?'layerSectionStart':'layerSectionContent'},layerLocking:{protectAll:r.locked},mode:{_value:r.mode},visible:true,bounds:box});
      if(r.kids)all.push(...dump(r.kids),{layerSection:{_value:'layerSectionEnd'}});
    }return all;
  }
  const ps={app:{activeDocument:doc,documents:[doc]},constants:{ElementPlacement:{PLACEBEFORE:'placeBefore'}},
    core:{async executeAsModal(fn){modal=true;try{return await fn({hostControl:{suspendHistory:async()=>1,resumeHistory:async()=>{}}});}finally{modal=false;}}},
    action:{async batchPlay(cmds){return cmds.map(c=>{
      if(c._obj==='multiGet')return {list:dump(tree).reverse()};
      const t=c._target[0],id=t._id||selection[0];
      if(c._obj==='get'){
        if(t._ref==='historyState')return {ID:1};
        return {[t._property]:{layerID:selection[0],hasBackgroundLayer:false,targetLayersIDs:selection.map(_id=>({_id})),selection:{...box,solid:true},documentID:1}[t._property]};
      }
      assert.equal(modal,major>=23);
      if(c._obj==='select')selection=c.selectionModifier?selection.concat(id):[id];
      else if(c._obj==='groupEvent'||c._obj==='ungroupEvent')find(id).clipped=c._obj==='groupEvent';
      else if(c._obj==='make')group(c.using.name);
      else if(c._obj==='set'){if(c.to.name)find(id).name=c.to.name;if(c.to.mode)find(id).mode=c.to.mode._value;if(c.to.layerLocking)find(id).locked=c.to.layerLocking.protectAll;}
      else throw Error(c._obj);return {};
    });}}
  };
  const api=createActions(ps,{signature:async()=>null},major>=23?2:1);
  const chosen=[350,254,246,239,202,199],snapshot=await api.snapshot(await api.current());
  const plan=rules.groupPlan(snapshot,new Set(chosen),includeRelated);
  assert.equal(plan.reason,'');assert(plan.relocate);assert.deepEqual(plan.missing,[352]);
  const shape=JSON.stringify([plan.ids,plan.paths,plan.parent,plan.anchor,plan.affected,plan.missing]);
  const result=await api.group(1,chosen,'飞船',true,{frame:box,manualPending:[],includeRelated,shape});
  assert.equal(result.id,700);assert(result.locked);assert.deepEqual(tree.map(n=>n.id),[700,10,20]);
  assert.deepEqual(find(700).kids.map(r=>r.id),plan.ids);
  assert.equal(find(352).clipped,includeRelated);assert.equal(parentList(352),includeRelated?find(700).kids:find(20).kids);
}
(async()=>{for(const v of [22,24])for(const related of [false,true])await check(v,related);console.log('PASS six layers across two folders, pending clip 352 opt-in, order, naming and lock on both APIs');})().catch(e=>{console.error(e);process.exitCode=1;});
