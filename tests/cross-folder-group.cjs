const assert=require('node:assert/strict');
const actions=require('../LayerOrganizerUXP/actions.js');
const grouping=require('../LayerOrganizerUXP/grouping.js');
const rect=(left=0,right=35)=>({left,top:0,right,bottom:5});
function fixture(major,fail=false,lockMode=''){
  const item=(id,name,kids,extra={})=>({id,name,kids,blend:kids?'passThrough':'normal',opacity:255,fill:255,box:rect(),...extra});
  let tree=[item(10,'角色效果',[item(350,'高光',null,{clip:true,box:rect(-12,35)}),item(351,'反光',null,{clip:true}),item(254,'主体',null)],
    {fx:{stroke:2},mask:true,opacity:200}),item(20,'装饰',[item(246,'星星',null),item(45,'云',null)]),item(30,'背景',null),item(31,'玩家名字',null),item(32,'进度条',null),item(33,'金币',null)];
  let selected=lockMode?[350,246]:[350],serial=1000,modal=false,ticket=null,history=1,mark=null,backup=null,region=rect(),checkpoint=null,commands=[];
  const clone=x=>JSON.parse(JSON.stringify(x));
  function list(nodes,out=[]){for(const r of nodes){out.push(r);if(r.kids)list(r.kids,out);}return out;}
  const all=()=>list(tree),by=id=>all().find(r=>r.id===id);
  function siblings(id,nodes=tree){
    if(nodes.some(r=>r.id===id))return nodes;
    for(const r of nodes){if(r.kids){const result=siblings(id,r.kids);if(result)return result;}}
  }
  function before(r,anchor){const old=siblings(r.id);if(old)old.splice(old.indexOf(r),1);const dst=siblings(anchor.id);dst.splice(dst.indexOf(anchor),0,r);}
  function dom(r){return {id:r.id,get layers(){return r.kids?r.kids.map(dom):undefined;},async move(dest,where){
    const ref=by(dest.id);if(where==='before')before(r,ref);
    else{assert.equal(where,'inside');const old=siblings(r.id);old.splice(old.indexOf(r),1);ref.kids.unshift(r);}
  }};}
  const doc={id:77,name:'test.psb',width:35,height:10,get layers(){return tree.map(dom);},get activeLayers(){return selected.map(k=>dom(by(k)));}};
  function dump(nodes,out=[]){for(const r of nodes){
    out.push({layerID:r.id,name:r.name,layerKind:r.kids?7:1,layerLocking:{protectAll:!!r.locked},visible:!r.hidden,color:{_value:r.color||'none'},
      layerSection:{_value:r.kids?'layerSectionStart':'layerSectionContent'},group:!!r.clip,bounds:r.box,boundsNoEffects:r.box,boundsNoMask:r.box,
      mode:{_value:r.blend},layerEffects:r.fx,hasUserMask:!!r.mask,opacity:r.opacity,fillOpacity:r.fill});
    if(r.kids){dump(r.kids,out);out.push({layerSection:{_value:'layerSectionEnd'}});}
  }return out;}
  const ref=t=>t&&t._id?by(t._id):t&&t._name?all().find(r=>r.name===t._name):by(selected[selected.length-1]);
  async function batchPlay(cmds,opts){
    if(opts.historyStateInfo){backup={tree:clone(tree),selected:selected.slice(),region:clone(region)};history++;}
    const out=[];
    for(const c of cmds){
      commands.push(c._obj);const t=(c._target||[])[0]||{},r=ref(t);let v={};
      if(c._obj==='multiGet')v.list=dump(tree).reverse();
      else if(c._obj==='get'){
        if(t._ref==='historyState')v.ID=history;
        else {v[t._property]=({documentID:77,hasBackgroundLayer:false,targetLayersIDs:selected.map(_id=>({_id})),selection:{...region,solid:true},
          layerID:(ref(c._target[1])||{}).id,group:(ref(c._target[1])||{}).clip===true})[t._property];}
      }else{
        assert(major===22||modal);
        if(c._obj==='select'){
          if(t._ref==='historyState'){tree=backup.tree;selected=backup.selected;region=backup.region;history=t._id;}
          else{assert(r,'select unresolved');selected=c.selectionModifier?selected.concat(r.id):[r.id];}
        }else if(c._obj==='duplicate'){
          if(t._ref==='channel')mark=clone(region);
          else{const copy=clone(r);list([copy]).forEach(x=>x.id=++serial);copy.name=c.name;before(copy,r);selected=[copy.id];}
        }else if(c._obj==='newPlacedLayer'){r.kids=null;r.fx=undefined;r.mask=false;}
        else if(c._obj==='set'){
          if(t._ref==='channel'){if(c.to._obj==='rectangle')region=Object.fromEntries(['left','top','right','bottom'].map(k=>[k,c.to[k]._value]));else region=clone(mark);}
          else{if(c.to.name)r.name=c.to.name;if(c.to.color)r.color=c.to.color._value;if(c.to.fillOpacity)r.fill=c.to.fillOpacity._value*2.55;if(c.to.layerLocking){
            if(lockMode)assert.deepEqual(selected,[r.id]);
            if(lockMode==='reject')v={_obj:'error',message:'unsupported lock descriptor'};
            else if(lockMode!=='legacy')r.locked=c.to.layerLocking.protectAll;
            if(lockMode==='cascade')r.kids.forEach(k=>k.locked=true);
          }}
        }else if(c._obj==='applyLocking'){
          assert.deepEqual(selected,[r.id]);r.locked=!!c.layerLocking.protectAll;
          if(!r.locked)assert.equal(c.layerLocking.protectNone,true);
        }else if(c._obj==='hide'){ref(c.null[0]).hidden=true;}else if(c._obj==='delete'){
          if(t._ref==='channel')mark=null;else{const s=siblings(r.id);s.splice(s.indexOf(r),1);}
        }else if(c._obj==='make'){
          if(c.new){assert.equal(c.using._value,'revealSelection');r.mask=true;r.maskBox=clone(region);}
          else{const anchor=by(selected[0]),s=siblings(anchor.id),kids=c.from?s.filter(x=>selected.includes(x.id)):[];
            const g=item(++serial,c.using.name,kids);const at=s.indexOf(anchor);for(const kid of kids)s.splice(s.indexOf(kid),1);s.splice(at,0,g);selected=[g.id];}
        }else if(c._obj==='move'){before(r,ref(c.to));}
        else if(c._obj==='groupEvent'||c._obj==='ungroup'){const on=c._obj==='groupEvent';if(!!r.clip===on)throw Error('command unavailable');r.clip=on;}
        else throw Error('unexpected '+c._obj);
      }
      out.push(v);
    }
    return out;
  }
  const ps={app:{activeDocument:doc,documents:[doc]},action:{batchPlay},constants:{ElementPlacement:{PLACEINSIDE:'inside',PLACEBEFORE:'before'}},
    core:{async executeAsModal(fn){modal=true;try{return await fn({hostControl:{
      async suspendHistory(){checkpoint={tree:clone(tree),selected:selected.slice(),region:clone(region)};return ++history;},
      async resumeHistory(k,commit){if(!commit){tree=checkpoint.tree;selected=checkpoint.selected;region=checkpoint.region;history--;}}
    }});}finally{modal=false;}}}};
  let captures=0;
  const api=actions(ps,{signature:async()=>({dimensions:[35,10],data:[fail&&captures++?1:0]})},major===22?1:2);
  return {api,doc,by,all,tree:()=>tree,commands,region:()=>region,history:()=>history};
}
async function run(major,chosen,fail){
  const m=fixture(major,fail),before=await m.api.snapshot(m.doc),initial=JSON.stringify(m.tree());
  const p=grouping.plan(before,new Set(chosen),'copy');assert.equal(p.reason,'');assert(p.mask);
  assert.deepEqual(p.mattes,chosen.includes(254)?[]:[254]);
  const send=()=>m.api.group(77,chosen,'草稚京',true,{frame:rect(),manualPending:chosen,shape:p.key,mode:'copy',color:'blue'});
  if(fail){await assert.rejects(send,/合成发生变化/);assert.equal(JSON.stringify(m.tree()),initial);assert.deepEqual(m.region(),rect());return;}
  const g=await send(),root=m.by(g.id);assert(root.locked&&root.hidden);assert.equal(root.color,'blue');
  assert.deepEqual(root.maskBox,{left:0,top:0,right:35,bottom:10});
  assert.equal(m.tree()[0].id,g.id);assert.deepEqual(m.tree().slice(1),JSON.parse(initial));
  const shell=root.kids[0];assert.equal(shell.name,'角色效果');assert.deepEqual(shell.fx,{stroke:2});assert(shell.mask);assert.equal(shell.opacity,200);
  assert.notEqual(shell.kids[0].id,350);assert.equal(shell.kids[0].name,'高光');assert(shell.kids[0].clip);
  if(chosen.includes(254)){assert.equal(shell.kids[1].name,'主体');assert.equal(shell.kids[1].fill,255);}
  else{assert.equal(shell.kids[1].fill,0);assert(shell.kids[1].name.includes('剪切基底'));}
  assert.notEqual(root.kids[1].kids[0].id,246);assert.equal(root.kids[1].kids[0].name,'星星');
  assert.deepEqual(m.region(),rect());assert.equal(m.history(),2);
}
async function protect(major,mode){
  const m=fixture(major),before=await m.api.snapshot(m.doc),original=JSON.stringify(m.by(10)),chosen=[350,31,32,33];
  const p=grouping.plan(before,new Set(chosen),mode);assert.equal(p.reason,'');assert.deepEqual(p.groups,[10]);
  if(mode==='whole'){
    assert(p.extra.includes(254));
    assert.match(grouping.plan(before,new Set(chosen),mode,new Set([254])).reason,/已排除/);
  }
  assert.deepEqual(p.ids,mode==='whole'?[10,31,32,33]:[31,32,33]);
  const result=await m.api.group(77,chosen,'玩家信息',false,{mode,frame:rect(),manualPending:chosen,shape:p.key,color:'red'});
  assert.deepEqual(m.by(result.id).kids.map(r=>r.id),p.ids);
  assert.equal(JSON.stringify(m.by(10)),original);if(mode==='loose')assert.equal(m.tree()[0].id,10);
  await m.api.setColor(77,result.id,'grain','red');assert.equal(m.by(result.id).color,'grain');
  await m.api.setColor(77,result.id,'none','grain');assert.equal(m.by(result.id).color,'none');
}
async function copyFolder(major){
  const m=fixture(major),before=await m.api.snapshot(m.doc),original=JSON.stringify(m.tree());
  const chosen=[20],p=grouping.plan(before,new Set(chosen),'copy');
  const result=await m.api.group(77,chosen,'装饰副本',false,{mode:'copy',frame:rect(),manualPending:chosen,shape:p.key});
  const folder=m.by(result.id);assert(folder.hidden);assert.deepEqual(folder.kids[0].kids.map(r=>r.name),['星星','云']);
  assert(folder.kids[0].kids.every(r=>r.id!==246&&r.id!==45));
  assert.equal(JSON.stringify(m.tree().filter(r=>r.id!==folder.id)),original);
}
async function folderLock(major){
  const m=fixture(major,false,major===22?'legacy':'active');
  m.by(351).locked=true;
  for(const on of [true,false]){
    await m.api.setLock(77,10,on);
    const state=await m.api.snapshot(m.doc),find=id=>state.rows.find(r=>r.id===id);
    assert.equal(find(10).fullyLocked,on);assert.equal(find(350).inherited,on);
    assert.equal(find(350).selfLocked,false);assert.equal(find(351).selfLocked,true);
    assert.equal(find(246).locked,false);assert.deepEqual(state.selected,[350,246]);
    assert(m.all().every(r=>!r.hidden));
  }
  assert.equal(m.commands.includes('applyLocking'),major===22);
  const refused=fixture(major,false,'reject');await refused.api.setLock(77,10,true);
  assert.equal(refused.by(10).locked,true);assert(refused.commands.includes('applyLocking'));
  const cascade=fixture(major,false,'cascade');
  await assert.rejects(cascade.api.setLock(77,10,true),/其他图层/);
  const original=await cascade.api.snapshot(cascade.doc);
  assert(!original.rows.some(r=>r.locked));assert.deepEqual(original.selected,[350,246]);
}
async function dragAndRename(major){
  const m=fixture(major),folder=m.by(20);
  folder.box=rect(200,220);
  folder.kids=[];
  await m.api.rename(77,[{id:31,name:'玩家名字',nextName:'角色名称'}],false,rect(),[]);
  await m.api.rename(77,[{id:10,name:'角色效果',nextName:'活动界面'}],false,rect(),[]);
  assert.equal(m.by(31).name,'角色名称');assert.equal(m.by(10).name,'活动界面');
  await assert.rejects(m.api.moveToFolder(77,350,20,rect(),[350],10),/剪切或链接/);
  folder.locked=true;
  await assert.rejects(m.api.moveToFolder(77,31,20,rect(),[31],null),/目标文件夹/);
  folder.locked=false;
  await assert.rejects(m.api.moveToFolder(77,31,20,rect(),[31],10),/已被移动/);
  assert.equal(await m.api.moveToFolder(77,31,20,rect(),[31],null),true);
  assert.deepEqual(folder.kids.map(r=>r.id),[31]);assert.equal(m.by(31).name,'角色名称');
}
(async()=>{for(const major of [22,24]){
  await dragAndRename(major);await folderLock(major);
  for(const ids of [[350,246],[350,254,246]])await run(major,ids,false);
  await run(major,[350,246],true);await protect(major,'loose');await protect(major,'whole');await copyFolder(major);
}
console.log('PASS API 1/2 loose siblings, whole groups, hidden copies, intact original tree, editable clipping dependencies, label readback and rollback');
})().catch(e=>{console.error(e);process.exitCode=1;});
