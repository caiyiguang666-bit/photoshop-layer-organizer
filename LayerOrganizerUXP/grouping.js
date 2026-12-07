// Layers run from top to bottom in each container. Selected ancestors own their descendants.
const parent=r=>r.parents.length?r.parents[r.parents.length-1]:null;
const area=b=>b&&b.right>b.left&&b.bottom>b.top;
const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function styled(r){
  return r&&(r.hasMask||r.hasEffects||r.clipped||r.ownVisible===false||
    (r.blend&&!['passThrough','normal'].includes(r.blend))||r.blend==='normal'&&r.group||
    r.opacity!==undefined&&r.opacity<255||r.fillOpacity!==undefined&&r.fillOpacity<255);
}
function plan(s,checks,mode='loose',excluded=new Set()){
  const index=new Map(s.rows.map(r=>[r.id,r]));
  const selected=s.rows.filter(r=>checks.has(r.id));
  const common=selected.length?selected[0].parents.filter((id,i)=>selected.every(r=>r.parents[i]===id)):[];
  const depth=common.length,scope=depth?common[depth-1]:null;
  const direct=new Set(selected.map(r=>r.parents[depth]||r.id));
  const groups=s.rows.filter(r=>direct.has(r.id)&&r.group);
  const selectedParents=new Set();
  for(const r of selected)for(const id of r.parents)selectedParents.add(id);
  let roots;
  if(mode==='loose')roots=selected.filter(r=>!r.group&&parent(r)===scope);
  else if(mode==='whole')roots=s.rows.filter(r=>direct.has(r.id));
  else if(mode==='copy')roots=selected.filter(r=>!r.group||!selectedParents.has(r.id));
  else throw Error('请重新选择建组方式。');
  const ids=roots.map(r=>r.id),chosen=new Set(ids),copy=mode==='copy';
  const p={ids,requested:selected.map(r=>r.id),mode,groups:groups.map(r=>r.id),reason:'',shells:[],mattes:[],retained:[],edges:[],mask:null,parent:scope,anchor:null,advanced:false,gaps:false};
  const reject=reason=>Object.assign(p,{reason});
  if(mode==='whole'){
    const pickedGroups=new Set(groups.map(r=>r.id));
    p.extra=s.rows.filter(r=>!r.group&&!checks.has(r.id)&&r.parents.some(id=>pickedGroups.has(id))).map(r=>r.id);
    const conflict=p.extra.find(id=>excluded.has(id));
    if(conflict!==undefined)return reject('整组加入会带入已排除的「'+index.get(conflict).name+'」，请重新勾选或改用资源打组。');
  }
  if(mode==='loose'&&!ids.length&&new Set(selected.filter(r=>!r.group).map(parent)).size>1)
    return reject('勾选的散层跨父级，请收窄到同一父级，或选择「保留文件夹打组」。');
  if(!ids.length)return reject(groups.length?'此范围只有已有组或组内资源，可选择「保留文件夹打组」。':'请先勾选要整理的资源。');
  const locked=s.rows.find(r=>(chosen.has(r.id)||r.parents.some(k=>chosen.has(k)))&&(r.locked||r.background||r.artboard));
  if(locked)return reject('「'+locked.name+'」受保护，请检查锁定状态或所在画板。');
  const board=r=>r.parents.find(k=>index.get(k).artboard);
  if(roots.some(r=>board(r)!==board(roots[0])))return reject('「'+roots.map(r=>r.name).join('、')+'」分属不同画板。');
  let containerDepth=depth;
  if(copy&&depth&&styled(index.get(scope))&&!index.get(scope).artboard)containerDepth--;
  p.parent=containerDepth?common[containerDepth-1]:null;p.anchor=roots[0].parents[containerDepth]||roots[0].id;
  const shellIds=new Set();for(const r of roots)for(const k of r.parents.slice(containerDepth))shellIds.add(k);
  p.shells=s.rows.filter(r=>shellIds.has(r.id)).map(r=>r.id);
  if(p.shells.some(k=>index.get(k).clipped))return reject('文件夹「'+index.get(p.shells.find(k=>index.get(k).clipped)).name+'」自身也被剪切，无法独立拆出。');
  const included=new Set([...ids,...p.shells]);
  for(const c of s.containers){
    let clips=[];
    for(const r of c.layers){
      if(r.clipped){clips.push(r);continue;}
      const inside=clips.filter(x=>included.has(x.id)),outside=clips.filter(x=>!included.has(x.id));
      if(inside.length||included.has(r.id)&&clips.length){
        if(!copy&&included.has(r.id)&&outside.length){
          if(!inside.length)return reject('「'+r.name+'」仍是「'+outside.map(x=>x.name).join('、')+'」的剪切基底。请保留原底层，或同时勾选要拆出的剪切层。');
          p.retained.push(r.id);
        }
        if(inside.length&&(!included.has(r.id)||p.retained.includes(r.id))){
          if(r.group||r.hasEffects||r.background||r.locked)return reject('「'+r.name+'」的剪切基底含有无法独立隐藏的样式、文件夹或保护状态。');
          p.mattes.push(r.id);
        }
        for(const x of inside)p.edges.push({id:x.id,base:r.id});
      }
      clips=[];
    }
    if(clips.some(r=>included.has(r.id)))return reject('「'+clips.find(r=>included.has(r.id)).name+'」缺少可识别的剪切基底。');
  }
  const art=index.get(board(roots[0]));
  const canvas=art&&art.artboardBounds||{left:0,top:0,right:s.width,bottom:s.height};
  const boundsOf=r=>[r.bounds,r.effectBounds,r.fullBounds].filter(area);
  const relevant=s.rows.filter(r=>included.has(r.id)||r.parents.some(k=>chosen.has(k)));
  if(area(canvas)&&relevant.some(r=>boundsOf(r).some(b=>b.left<canvas.left||b.top<canvas.top||b.right>canvas.right||b.bottom>canvas.bottom)))p.mask=canvas;
  const siblings=s.containers.find(c=>c.parent===p.parent)||{layers:[]};
  const start=siblings.layers.findIndex(r=>r.id===ids[0]);
  p.gaps=!equal(siblings.layers.slice(start,start+ids.length).map(r=>r.id),ids);
  p.advanced=copy||!!(p.shells.length||p.mattes.length);
  p.checkPixels=p.advanced||p.gaps;
  const stamp=r=>[r.id,r.parents,r.clipped,r.ownVisible,r.blend,r.opacity,r.fillOpacity,r.hasMask,r.appearanceKey||'',r.bounds,r.effectBounds,r.fullBounds];
  p.key=JSON.stringify([mode,p.requested,p.groups,ids,p.parent,p.anchor,p.mask,p.mattes,p.retained,p.edges,p.shells,relevant.map(stamp),p.mattes.map(k=>stamp(index.get(k)))]);
  return p;
}
function clipBases(s){
  const map=new Map();
  for(const c of s.containers){let base;for(let i=c.layers.length-1;i>=0;i--){const r=c.layers[i];if(!r.clipped)base=r.id;else map.set(r.id,base);}}
  return map;
}

async function assemble(before,p,ops){
  const index=new Map(before.rows.map(r=>[r.id,r])),original=new Set(index.keys());
  const shells=new Set(p.shells),items=new Set(p.ids.filter(k=>!p.retained.includes(k))),bases=new Set(p.mattes);
  const copies=new Map(),mattes=new Map(),expected=new Map();
  const containers=new Map(before.containers.map(c=>[c.parent,c.layers]));
  async function arrange(sourceParent,target){
    const children=containers.get(sourceParent)||[];
    const order=[];
    for(const r of children.slice().reverse()){
      let item;
      if(shells.has(r.id)){
        item=await ops.clone(r.id);
        if(original.has(item))throw Error('未能确认独立的父文件夹副本。');
        const cloned=await ops.children(item);
        if(cloned.some(k=>original.has(k)))throw Error('无法核对父文件夹副本。');
        for(const k of cloned)await ops.remove(k);
        await ops.rename(item,r.name);
        copies.set(r.id,item);
      }else if(items.has(r.id)){
        item=r.id;
        if(p.mode==='copy'){
          item=await ops.clone(r.id);
          if(original.has(item))throw Error('未取得「'+r.name+'」的独立副本。');
          copies.set(r.id,item);await ops.rename(item,r.name);
        }
        if(r.clipped)await ops.clip(item,false);
      }else if(bases.has(r.id)){
        item=await ops.clone(r.id);
        if(original.has(item))throw Error('未能确认独立的剪切基底。');
        await ops.matte(item,r.name+' · 剪切基底（依赖）');mattes.set(r.id,item);
      }else continue;
      await ops.place(item,target,order[0]);
      order.unshift(item);
      if(shells.has(r.id))await arrange(r.id,item);
    }
    expected.set(target,order);
  }
  const outer=await ops.empty(p.anchor);
  if(original.has(outer))throw Error('未返回独立的新组。');
  await arrange(p.parent,outer);
  // Establish links from the base upward. The event acts on Photoshop's active layer.
  for(const e of p.edges.slice().reverse())await ops.clip(copies.get(e.id)||e.id,true);
  return {outer,copies,mattes,expected};
}
function verify(before,after,p,result,name,locked){
  const byId=new Map(after.rows.map(r=>[r.id,r])),children=new Map(after.containers.map(c=>[c.parent,c.layers.map(r=>r.id)]));
  const {outer,copies,mattes,expected}=result,folder=byId.get(outer);
  const fail=(r,msg)=>{throw Error('「'+(r&&r.name||name)+'」'+msg+'，已撤回。');};
  if(!folder||!folder.group||folder.name!==name||parent(folder)!==p.parent||folder.fullyLocked!==locked)fail(folder,'的新组位置、组名或锁状态不符');
  if(p.mask&&!folder.userMask)fail(folder,'缺少画布蒙版');
  if(p.mode==='copy'&&folder.ownVisible!==false)fail(folder,'的副本组应初始隐藏');
  const added=new Set([outer,...copies.values(),...mattes.values()]);
  const original=new Map(before.rows.map(r=>[r.id,r]));
  // Group copies carry their own subtree. Pair each child by stacking order and
  // verify properties and clipping below using the same original-to-copy map.
  const priorChildren=new Map(before.containers.map(c=>[c.parent,c.layers]));
  function pairChildren(src,dst){
    const left=priorChildren.get(src)||[],right=children.get(dst)||[];
    if(left.length!==right.length)fail(original.get(src),'的副本子层数量不符');
    left.forEach((r,i)=>{
      const k=right[i],next=byId.get(k);
      if(original.has(k)||added.has(k)||!next||next.name!==r.name||next.group!==r.group)fail(r,'的副本结构不符');
      added.add(k);copies.set(r.id,k);if(r.group)pairChildren(r.id,k);
    });
  }
  if(p.mode==='copy')for(const k of p.ids)if(original.get(k).group)pairChildren(k,copies.get(k));
  if(after.rows.length!==before.rows.length+added.size||before.rows.some(r=>!byId.has(r.id)))fail(folder,'的图层数量或原始 ID 不符');
  const moving=new Set(p.mode==='copy'?[]:p.ids.filter(k=>!p.retained.includes(k)));
  for(const c of before.containers){
    const stable=c.layers.filter(r=>!moving.has(r.id)).map(r=>r.id);
    const actual=(children.get(c.parent)||[]).filter(k=>!added.has(k)&&!moving.has(k));
    if(!equal(actual,stable))fail(byId.get(c.parent),'的未勾选资源移位');
  }
  const start=before.containers.find(c=>c.parent===p.parent).layers;
  const at=start.findIndex(r=>r.id===p.anchor);
  const stableBefore=start.slice(0,at).filter(r=>!moving.has(r.id)).map(r=>r.id);
  const siblings=children.get(p.parent)||[],position=siblings.indexOf(outer);
  if(position<0||!equal(siblings.slice(0,position).filter(k=>!added.has(k)&&!moving.has(k)),stableBefore))fail(folder,'的新组堆叠位置不符');
  for(const [id,list] of expected)if(!equal(children.get(id)||[],list))fail(byId.get(id),'的子层堆叠与计划不符');
  const looks=(a,b)=>a.hasMask===b.hasMask&&a.userMask===b.userMask&&a.vectorMask===b.vectorMask&&a.appearanceKey===b.appearanceKey&&
    a.blend===b.blend&&a.opacity===b.opacity&&a.fillOpacity===b.fillOpacity&&a.ownVisible===b.ownVisible;
  for(const r of before.rows){
    const next=byId.get(r.id);
    if(!looks(r,next)||next.name!==r.name||next.color!==r.color||next.selfLocked!==r.selfLocked)fail(r,'的原名称、色标、锁或外观已变化');
    if(!moving.has(r.id)&&!r.parents.some(k=>moving.has(k))&&!equal(r.parents,next.parents))fail(r,'的原父级已变化');
  }
  for(const [src,newId] of copies)if(!looks(original.get(src),byId.get(newId)))fail(original.get(src),'的父级样式未完整继承');
  const oldBases=clipBases(before),newBases=clipBases(after);
  for(const r of before.rows){
    const old=oldBases.get(r.id),target=moving.has(r.id)&&mattes.has(old)?mattes.get(old):old;
    if(byId.get(r.id).clipped!==r.clipped || newBases.get(r.id)!==target)fail(r,'的剪切基底不一致');
  }
  if(p.mode==='copy')for(const [src,dst] of copies){
    const r=original.get(src),b=oldBases.get(src);
    if(byId.get(dst).clipped!==r.clipped||(r.clipped&&newBases.get(dst)!==(mattes.get(b)||copies.get(b))))fail(r,'的副本剪切依赖不符');
    if(byId.get(dst).name!==r.name)fail(r,'的副本名称不符');
  }
  for(const [src,id] of mattes){
    const r=byId.get(id);
    if(!r||r.fillOpacity!==0||!r.name.includes('剪切基底（依赖）'))fail(original.get(src),'的独立剪切依赖未正确隐藏');
  }
  return {id:outer,name:folder.name,locked:folder.fullyLocked};
}

// Compare the complete rendered canvas, including alpha. Keep a short digest per tile rather than a full image.
async function capture(ps,storage,imaging,doc){
  function digest(bytes,from,to){
    let a=2166136261,b=5381;
    for(let i=from;i<to;i++){a=Math.imul(a^bytes[i],16777619);b=(Math.imul(b,33)^bytes[i])>>>0;}
    return [a>>>0,b>>>0];
  }
  if(imaging&&imaging.getPixels){
    try{
      const data=[];
      for(let y=0;y<doc.height;y+=512)for(let x=0;x<doc.width;x+=512){
        const bounds={left:x,top:y,right:Math.min(doc.width,x+512),bottom:Math.min(doc.height,y+512)};
        const out=await imaging.getPixels({documentID:doc.id,sourceBounds:bounds,colorSpace:'RGB',applyAlpha:false});
        const im=out.imageData;
        try{
          const v=await im.getData({chunky:true}),bytes=new Uint8Array(v.buffer,v.byteOffset,v.byteLength),b=out.sourceBounds;
          if(out.level>0||!b)throw Error('不是完整像素。');
          data.push(b.left,b.top,b.right,b.bottom,im.components,im.componentSize,bytes.length,...digest(bytes,0,bytes.length));
        }finally{im.dispose();}
      }
      return {dimensions:[doc.width,doc.height],data};
    }catch(_){/* Older builds can export the composite as a copy. */}
  }
  const fs=storage&&storage.localFileSystem;
  if(!fs)return null;
  let file;
  try{
    file=await (await fs.getTemporaryFolder()).createFile('LO-compare-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+'.png',{overwrite:false});
    const [r]=await ps.action.batchPlay([{_obj:'save',_target:[{_ref:'document',_id:doc.id}],as:{_obj:'PNGFormat',method:{_enum:'PNGMethod',_value:'quick'}},
      in:{_path:fs.createSessionToken(file),_kind:'local'},documentID:doc.id,copy:true,lowerCase:true,_options:{dialogOptions:'dontDisplay'}}],{});
    if(r._obj==='error')return null;
    const a=new Uint8Array(await file.read({format:storage.formats.binary})),v=new DataView(a.buffer,a.byteOffset,a.byteLength),data=[];
    if(a.length<33||v.getUint32(0)!==0x89504e47)return null;
    let images=0,end=false;
    for(let i=8;i+12<=a.length;){
      const n=v.getUint32(i),kind=v.getUint32(i+4);
      if(i+n+12>a.length)return null;
      if([0x49484452,0x504c5445,0x74524e53,0x49444154].includes(kind))data.push(kind,n,...digest(a,i+8,i+8+n));
      if(kind===0x49444154)images++;if(kind===0x49454e44){end=true;break;}i+=n+12;
    }
    return images&&end?{dimensions:[doc.width,doc.height],data}:null;
  }catch(_){return null;}finally{if(file)await file.delete();}
}

// API 1 can coalesce one batch. Use private named placeholders inside each destination so no mutable
// Photoshop stack indices or future layer IDs have to be predicted. Resolve the actual IDs in the same batch.
function compile(before,p,unique,name,locked,maskSteps,lock,matteProps,color){
  const D={_ref:'document',_id:before.id},active={_ref:'layer',_enum:'ordinal',_value:'targetEnum'};
  const index=new Map(before.rows.map(r=>[r.id,r])),containers=new Map(before.containers.map(c=>[c.parent,c.layers]));
  if(before.rows.some(r=>r.name.indexOf(unique)===0))throw Error('请再次创建分组。');
  const commands=[],lookups=new Map(),tShell=new Map(),tMatte=new Map(),tItem=new Map();
  const outer=unique+'-outer',marker=k=>unique+'-mark-'+k;
  const ref=k=>typeof k==='number'?{_ref:'layer',_id:k}:{_ref:'layer',_name:k};
  const pick=k=>commands.push({_obj:'select',_target:[ref(k),D],makeVisible:false});
  const update=(k,v)=>commands.push({_obj:'set',_target:[ref(k),D],to:Object.assign({_obj:'layer'},v)});
  const rename=(k,n)=>update(k,{name:n});
  const duplicate=(k,n)=>commands.push({_obj:'duplicate',_target:[ref(k),D],name:n});
  const remove=k=>commands.push({_obj:'delete',_target:[ref(k),D]});
  const observe=k=>{lookups.set(k,commands.length);commands.push({_obj:'get',_target:[{_property:'layerID'},ref(k),D]});};
  function asMarker(src,n,isGroup){
    if(isGroup){pick(src);commands.push({_obj:'newPlacedLayer'},{_obj:'set',_target:[active,D],to:{_obj:'layer',name:n}});}
    else rename(src,n);
  }
  duplicate(p.anchor,unique+'-anchor');asMarker(unique+'-anchor',marker('outer'),index.get(p.anchor).group);
  pick(marker('outer'));commands.push({_obj:'make',_target:[{_ref:'layerSection'}],from:active,using:{_obj:'layerSection',name:outer}});
  observe(outer);
  for(const k of p.shells){
    const src=containers.get(k);if(!src||!src.length)throw Error('源文件夹已变更。');
    const temp=unique+'-shell-'+k;tShell.set(k,temp);
    const owned=r=>unique+'-child-'+k+'-'+r.id;
    for(const r of src)rename(r.id,owned(r));
    duplicate(k,temp);
    for(const r of src)rename(r.id,r.name);
    // The named children now exist only in our copy. All deletes target private names.
    asMarker(owned(src[0]),marker(k),src[0].group);
    for(const r of src.slice(1))remove(owned(r));
    observe(temp);
  }
  for(const k of p.mattes){
    const tmp=unique+'-matte-'+k;tMatte.set(k,tmp);duplicate(k,tmp);update(tmp,matteProps(tmp));observe(tmp);
  }
  if(p.mode==='copy')for(const id of p.ids){
    const tmp=unique+'-copy-'+id;tItem.set(id,tmp);duplicate(id,tmp);observe(tmp);
  }
  const edgeRef=id=>tItem.get(id)||tShell.get(id)||id;
  for(const edge of p.edges){const k=edgeRef(edge.id);pick(k);commands.push({_obj:'ungroup',_target:[ref(k),D]});}
  const items=new Set(p.ids),layout=new Map();
  function arrange(k,target,slot){
    const desired=[];
    for(const r of containers.get(k)||[]){
      const item=tShell.get(r.id)||tMatte.get(r.id)||tItem.get(r.id)||(items.has(r.id)?r.id:null);
      if(item===null)continue;
      commands.push({_obj:'move',_target:[ref(item),D],to:ref(slot),adjustment:false,version:5});
      desired.push(item);
      if(tShell.has(r.id))arrange(r.id,item,marker(r.id));
    }
    remove(slot);layout.set(target,desired);
  }
  arrange(p.parent,outer,marker('outer'));
  for(const edge of p.edges.slice().reverse()){const k=edgeRef(edge.id);pick(k);commands.push({_obj:'groupEvent',_target:[ref(k),D]});}
  for(const [id,k] of [...tShell,...tItem])rename(k,index.get(id).name);
  for(const [id,k] of tMatte)rename(k,index.get(id).name+' · 剪切基底（依赖）');
  pick(outer);rename(outer,name);
  if(p.mask)commands.push(...maskSteps(p.mask));
  if(color&&color!=='none')commands.push({_obj:'set',_target:[active,D],to:{_obj:'layer',color:{_enum:'color',_value:color}}});
  if(p.mode==='copy')commands.push({_obj:'hide',null:[active]});
  if(locked)commands.push(lock([active,D],true));
  function observeResult(out){
    function resolve(k){
      if(typeof k==='number')return k;
      const id=out[lookups.get(k)].layerID;
      if(!Number.isInteger(id)||index.has(id))throw Error('无法确认独立的新组或依赖副本。');return id;
    }
    const mapped=m=>new Map(Array.from(m,([src,k])=>[src,resolve(k)]));
    return {outer:resolve(outer),copies:mapped(new Map([...tShell,...tItem])),mattes:mapped(tMatte),expected:new Map(Array.from(layout,([k,v])=>[resolve(k),v.map(resolve)]))};
  }
  return {commands,observeResult};
}
module.exports={plan,clipBases,styled,assemble,verify,capture,compile};
