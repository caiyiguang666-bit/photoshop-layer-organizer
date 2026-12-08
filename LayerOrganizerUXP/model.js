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
// Resolve clipping bases before filtering so a hidden base never binds its clips to the next layer.
function hiddenLayers(rows){
  const by=new Map(rows.map(r=>[r.id,r])),bases=new Map(),next=new Map(),hidden=new Set(),known=new Map();
  for(let i=rows.length-1;i>=0;i--){
    const r=rows[i],parent=parentOf(r);
    if(r.clipped)bases.set(r.id,next.get(parent));else next.set(parent,r);
  }
  function invisible(r){
    if(!r)return false;
    if(known.has(r.id))return known.get(r.id);
    const off=r.visible===false||r.ownVisible===false||r.opacity===0||
      (!r.group&&r.fillOpacity===0&&!(r.hasEffects&&r.fxVisible!==false))||
      invisible(by.get(parentOf(r)))||invisible(bases.get(r.id));
    known.set(r.id,off);return off;
  }
  for(const r of rows)if(invisible(r))hidden.add(r.id);
  return hidden;
}
function readRows(snapshot, coverage=coversParts) {
  if (!area(snapshot.frame)) return [];
  const hidden=hiddenLayers(snapshot.rows);
  const bases=new Map(), ancestors=new Set(), result=[],visibleParts=surfaces(snapshot);
  for (let i=snapshot.rows.length-1;i>=0;i--) {
    const row=snapshot.rows[i], parent=parentOf(row);
    const raw=area(row.effectBounds) ? row.effectBounds : row.bounds;
    const base=row.clipped ? bases.get(parent) : null;
    if (!row.clipped) bases.set(parent,{id:row.id,bounds:raw});
    const visibility=snapshot.visibility&&snapshot.visibility.get(row.id);
    if (hidden.has(row.id)||visibility==='hidden')continue;
    const parts=visibleParts(row,base?intersection(raw,base.bounds):raw);
    const effective=parts.reduce(combine,null);
    // Occlusion checks can veto a geometric hit only when the pixels prove it.
    // A clipping layer without usable geometry still needs an explicit selection.
    const pending=!!(row.clipped && !area(raw) && base && coverage(snapshot.frame,visibleParts(row,base.bounds)));
    const hit=!row.artboard && coverage(snapshot.frame,parts);
    if (!hit && !pending && !ancestors.has(row.id)) continue;
    for (const id of row.parents) ancestors.add(id);
    const contextOnly=!hit && !pending;
    result.push(Object.assign({},row,{effective,pending,contextOnly,visibility,
      disabled:contextOnly || row.inherited || row.selfLocked,baseId:base ? base.id : null}));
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

const groupPlan=require('./grouping.js').plan;
module.exports={hiddenLayers,area,intersection,rectKey,covers,coversParts,surfaces,combine,sameItems,readRows,groupPlan,parentOf,sameFrame,relatedEmpties};
