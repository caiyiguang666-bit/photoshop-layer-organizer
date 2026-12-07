const {parentOf}=require('./model.js');

function index(snapshot){
  return {by:new Map(snapshot.rows.map(r=>[r.id,r])),children:new Map(snapshot.containers.map(c=>[c.parent,c.layers]))};
}
function plain(r){
  return !!r&&r.visible&&!r.locked&&!r.transparencyLocked&&!r.artboard&&!r.background&&!r.hasMask&&!r.hasEffects&&
    !r.clipped&&!r.linked&&r.opacity===255&&(r.fillOpacity===255||r.group&&r.fillOpacity===undefined)&&
    (r.blend==='normal'||r.group&&r.blend==='passThrough');
}
function safe(r,tree){
  return [r,...r.parents.map(k=>tree.by.get(k))].every(item=>{
    if(!plain(item))return false;
    const siblings=tree.children.get(parentOf(item)),idx=siblings.indexOf(item);
    return idx>=0&&!(idx>0&&siblings[idx-1].clipped);
  });
}
function signature(s){
  return JSON.stringify(s.rows.map(r=>[r.id,r.parents,r.name,r.kind,r.group,r.visible,r.locked,r.color,r.bounds,r.fullBounds,
    r.effectBounds,r.appearanceKey,r.hasMask,r.userMask,r.vectorMask,r.filterMask,r.artboard,r.selfLocked,r.transparencyLocked,r.fullyLocked,r.linked,r.userMaskEnabled,r.vectorMaskEnabled,r.blend,r.opacity,r.fillOpacity,r.clipped,r.links,r.empty,r.blankPixels,r.unknownPixels]));
}
function protection(row,tree){
  for(const item of [row,...row.parents.map(id=>tree.by.get(id))]){
    if(item.locked||item.transparencyLocked)return row.inherited?'上级已锁定':'已锁定';
    if(item.background||item===row&&item.artboard)return '背景或画板';
    if(item.hasMask||item.hasEffects||item.linked)return '含蒙版、样式或链接依赖';
    const siblings=tree.children.get(parentOf(item)),i=siblings.indexOf(item);
    if(item.clipped||i>0&&siblings[i-1].clipped)return '属于剪切关系';
  }
  return '';
}
function scan(s){
  const tree=index(s),empty=[],folders=[],nested=[];
  const skipped={empty:[],folders:[]},unknown=[];
  for(const r of s.rows){
    if(r.unknownPixels){unknown.push(r);continue;}
    const kids=r.group?tree.children.get(r.id):null;
    if(r.group&&!kids)throw Error('未能读取文件夹内容：'+r.path);
    if(r.group&&!r.artboard&&kids.length===1&&kids[0].group)nested.push(r);
    if(r.group?(r.artboard||kids.length):!(r.blankPixels||r.empty))continue;
    const reason=protection(r,tree);
    if(reason)skipped[r.group?'folders':'empty'].push({path:r.path,reason});
    else (r.group?folders:empty).push(r);
  }
  return {snapshot:s,stamp:signature(s),empty,folders,nested,skipped,unknown};
}
function inspectNested(s,id){
  const tree=index(s),outer=tree.by.get(id),kids=tree.children.get(id)||[];
  if(!outer||kids.length!==1||!kids[0].group)throw Error('外层已不再只含一个子组。');
  const inner=kids[0],neighbors=new Set([outer,inner,...outer.parents.map(k=>tree.by.get(k))]);
  for(const item of Array.from(neighbors)){
    const sib=tree.children.get(parentOf(item)),i=sib.indexOf(item);
    if(i>0)neighbors.add(sib[i-1]);if(i+1<sib.length)neighbors.add(sib[i+1]);
  }
  for(const item of neighbors)if(!safe(item,tree))throw Error('「'+item.path+'」有外观、锁定或剪切等依赖，无法精简。');
  return {outer,inner};
}
function verifyMove(before,after,id){
  const pair=inspectNested(before,id);
  const expected=before.rows.filter(r=>r.id!==id).map(r=>Object.assign({},r,{parents:r.parents.filter(k=>k!==id)}));
  if(signature({rows:expected})!==signature(after))throw Error('移动后图层身份、顺序或属性发生变化。');
  return pair.inner.id;
}
function range(rows,closed,anchor,end){
  const visible=rows.filter(r=>!r.group&&!r.disabled&&!r.pending&&!r.contextOnly&&!r.parents.some(k=>closed.has(k)));
  const a=visible.findIndex(r=>r.id===anchor),b=visible.findIndex(r=>r.id===end);
  return a<0||b<0?[]:visible.slice(Math.min(a,b),Math.max(a,b)+1);
}
module.exports={scan,index,signature,inspectNested,verifyMove,range};
