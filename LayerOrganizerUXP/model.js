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
function covers(frame,bounds) {
  const size = area(bounds);
  return size > 0 && area(intersection(frame,bounds)) >= minimumCoverage * size;
}
function sameItems(a,b) {
  return a.length === b.length && a.every((v,i)=>v === b[i]);
}
function parentOf(r) {
  return r.parents.length ? r.parents[r.parents.length-1] : null;
}
function readRows(snapshot, scope, inputIds) {
  const targets = new Set(inputIds || snapshot.selected);
  const baseByParent = new Map();
  const result = [];
  for (let i=snapshot.rows.length-1;i>=0;i--) {
    const row = snapshot.rows[i], parent = parentOf(row);
    const bounds = area(row.effectBounds) ? row.effectBounds : row.bounds;
    const base = row.clipped ? baseByParent.get(parent) : null;
    const validBounds = area(bounds)>0;
    const effective = row.clipped && base ? intersection(bounds,base.bounds) : bounds;
    const pending = !!(row.clipped && !validBounds && base && covers(snapshot.frame,base.bounds));
    if (!row.clipped) baseByParent.set(parent,{id:row.id,bounds});
    if (scope==='selected' && !targets.has(row.id)) continue;
    if (scope==='frame' && (row.group || !snapshot.frame || (!pending && !covers(snapshot.frame,effective)))) continue;
    result.push(Object.assign({},row,{effective, pending:scope==='frame' && pending,
      disabled:row.inherited || (row.group && row.selfLocked),baseId:base ? base.id : null}));
  }
  return result.reverse();
}

function groupPlan(snapshot, checks) {
  const chosen = snapshot.rows.filter(r=>checks.has(r.id) && !r.parents.some(id=>checks.has(id)));
  const ids = chosen.map(r=>r.id);
  const error = (message,missing) => ({ids,reason:message,missing:missing || []});
  if (!chosen.length) return error('请勾选同级图层。');
  const parent=parentOf(chosen[0]);
  if(chosen.some(r=>parentOf(r)!==parent)) return error('所选图层跨父级，请调整勾选。');
  const siblings=snapshot.rows.filter(r=>parentOf(r)===parent);
  const selected=new Set(ids), missing=[];
  let chain=[];
  for(const r of siblings) {
    chain.push(r.id);
    if(!r.clipped) {
      if(chain.length>1 && chain.some(id=>selected.has(id))) missing.push(...chain.filter(id=>!selected.has(id)));
      chain=[];
    }
  }
  if(chain.some(id=>selected.has(id))) return error('剪切关系没有可用底层。',chain);
  if(missing.length) return error('请同时勾选剪切层及其底层。',missing);
  if(chosen.length<2) return error('至少勾选两个可移动项。');
  if(chosen.some(r=>r.locked || r.background) || snapshot.rows.some(r=>r.locked && r.parents.some(id=>selected.has(id))))
    return error('所选图层或其子层受保护，无法移动。');
  const start=siblings.findIndex(r=>r.id===ids[0]);
  if(!sameItems(siblings.slice(start,start+ids.length).map(r=>r.id),ids)) return error('所选图层不连续，请调整勾选。');
  return {ids,start,parent,reason:'',missing:[]};
}
module.exports={area,intersection,covers,sameItems,readRows,groupPlan,parentOf};
