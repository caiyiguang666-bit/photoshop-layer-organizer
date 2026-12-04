const minimumCoverage = 0.85;

function area(r) {
  return r ? Math.max(0,r.right-r.left) * Math.max(0,r.bottom-r.top) : 0;
}
function intersection(a,b) {
  if (!a || !b) return null;
  const cut = {left:Math.max(a.left,b.left),top:Math.max(a.top,b.top),
    right:Math.min(a.right,b.right),bottom:Math.min(a.bottom,b.bottom)};
  return area(cut) ? cut : null;
}
function rectKey(r) { return [r.left,r.top,r.right,r.bottom].join(','); }
function covered(frame,bounds) {
  const cut=intersection(frame,bounds);
  if(!cut)return 0;
  return frame.weights ? frame.weights.get(rectKey(cut))||0 : area(cut);
}
function coversParts(frame,parts) {
  const size=parts.reduce((n,b)=>n+area(b),0);
  return size>0 && parts.reduce((n,b)=>n+covered(frame,b),0)>=minimumCoverage*size;
}
function covers(frame,bounds) {return coversParts(frame,[bounds]);}
function combine(a,b) {
  if(!a)return b;
  return {left:Math.min(a.left,b.left),top:Math.min(a.top,b.top),
    right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)};
}
function surfaces(snapshot){
  const boards=new Map(snapshot.rows.filter(r=>r.artboard).map(r=>[r.id,r.artboardBounds]));
  const canvas={left:0,top:0,right:snapshot.width,bottom:snapshot.height};
  let union;
  function rootSurfaces(){
    if(union)return union;
    union=[];
    for(const r of boards.values()){
      if(!area(r))continue;
      let pending=[r];
      for(const old of union){
        const next=[];
        for(const a of pending){
          const c=intersection(a,old);
          if(!c){next.push(a);continue;}
          const strips=[{...a,bottom:c.top},{...a,top:c.bottom},
            {left:a.left,right:c.left,top:c.top,bottom:c.bottom},
            {left:c.right,right:a.right,top:c.top,bottom:c.bottom}];
          next.push(...strips.filter(area));
        }
        pending=next;
      }
      union.push(...pending);
    }
    return union;
  }
  return (row,b)=>{
    if(!area(b))return [];
    for(let i=row.parents.length-1;i>=0;i--){
      const board=boards.get(row.parents[i]);if(area(board))return [intersection(b,board)].filter(Boolean);
    }
    if(boards.size && rootSurfaces().length)return union.map(r=>intersection(b,r)).filter(Boolean);
    return area(canvas)?[intersection(b,canvas)].filter(Boolean):[b];
  };
}
function sameItems(a,b) {
  return a.length === b.length && a.every((v,i)=>v === b[i]);
}
function parentOf(r) {
  return r.parents.length ? r.parents[r.parents.length-1] : null;
}
function sameFrame(a,b) {
  return !!a && !!b && ['left','top','right','bottom'].every(k=>a[k]===b[k]) && a.maskKey===b.maskKey;
}
function readRows(snapshot, coverage=coversParts) {
  if (!area(snapshot.frame)) return [];
  const bases=new Map(), ancestors=new Set(), result=[],visibleParts=surfaces(snapshot);
  for (let i=snapshot.rows.length-1;i>=0;i--) {
    const row=snapshot.rows[i], parent=parentOf(row);
    const raw=area(row.effectBounds) ? row.effectBounds : row.bounds;
    const base=row.clipped ? bases.get(parent) : null;
    const parts=visibleParts(row,base?intersection(raw,base.bounds):raw);
    const effective=parts.reduce(combine,null);
    const pending=!!(row.clipped && !area(raw) && base && coverage(snapshot.frame,visibleParts(row,base.bounds)));
    if (!row.clipped) bases.set(parent,{id:row.id,bounds:raw});
    const hit=!row.artboard && coverage(snapshot.frame,parts);
    if (!hit && !pending && !ancestors.has(row.id)) continue;
    for (const id of row.parents) ancestors.add(id);
    const contextOnly=!hit && !pending;
    result.push(Object.assign({},row,{effective,pending,contextOnly,
      disabled:contextOnly || row.inherited || (row.group && row.selfLocked),baseId:base ? base.id : null}));
  }
  return result.reverse();
}

// A blank has no spatial extent. Only a run bounded by two confirmed siblings is associated.
function relatedEmpties(snapshot,hits) {
  const confirmed=new Set(hits.filter(r=>!r.pending && !r.disabled).map(r=>r.id));
  const result=[];
  for (const parent of snapshot.containers) {
    const siblings=parent.layers;
    let lastHit=null, run=[];
    for (let i=0;i<siblings.length;i++) {
      const row=siblings[i];
      if (confirmed.has(row.id)) {
        if (lastHit!==null) {
          for (const index of run) result.push(Object.assign({},siblings[index],{
            beforeId:siblings[index-1].id,afterId:siblings[index+1].id,leftHit:lastHit,rightHit:row.id}));
        }
        lastHit=row.id;run=[];
      } else if (row.empty && lastHit!==null) {
        run.push(i);
      } else {
        lastHit=null;run=[];
      }
    }
  }
  return result;
}

function groupPlan(snapshot, checks, includeRelated=false) {
  const roots=set=>snapshot.rows.filter(r=>set.has(r.id)&&!r.parents.some(id=>set.has(id)));
  const chosen=roots(checks),requested=chosen.map(r=>r.id),chosenIds=new Set(requested),missing=[],affected=[];
  const result={ids:requested,requested,missing,affected,reason:'',relocate:false};
  if(!chosen.length)return {...result,reason:'请先勾选要分组的图层。'};
  for(const container of snapshot.containers){
    let chain=[];
    for(const r of container.layers){
      chain.push(r);
      if(r.clipped)continue;
      if(chain.length>1 && chain.some(row=>chosenIds.has(row.id))){
        affected.push(...chain.slice(0,-1).map(row=>({id:row.id,base:r.id})));
        missing.push(...chain.filter(row=>!chosenIds.has(row.id)).map(row=>row.id));
      }
      chain=[];
    }
  }
  const moved=new Set(includeRelated?requested.concat(missing):requested);
  const items=roots(moved);
  result.ids=items.map(r=>r.id);
  if(items.some(r=>r.locked||r.background||r.artboard) || snapshot.rows.some(r=>r.locked&&r.parents.some(id=>moved.has(id))))
    return {...result,reason:'请取消勾选受保护的图层、画板或含锁定子层的组。'};
  const common=items[0].parents.filter((id,i)=>items.every(r=>r.parents[i]===id));
  result.parent=common.length?common[common.length-1]:null;
  result.anchor=items[0].parents[common.length]||items[0].id;
  const siblings=snapshot.rows.filter(r=>parentOf(r)===result.parent);
  const at=siblings.findIndex(r=>r.id===result.ids[0]);
  result.relocate=items.some(r=>parentOf(r)!==result.parent)||at<0||
    !sameItems(siblings.slice(at,at+items.length).map(r=>r.id),result.ids);
  result.partial=!includeRelated&&missing.length>0;
  result.paths=items.map(r=>[r.id,r.parents.slice()]);
  return result;
}
module.exports={area,intersection,rectKey,covers,coversParts,surfaces,combine,sameItems,readRows,groupPlan,parentOf,sameFrame,relatedEmpties};
