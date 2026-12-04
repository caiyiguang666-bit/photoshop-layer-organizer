// Determine the pixels and clipping mattes needed for an isolated resource preview.
const {area, intersection, parentOf, surfaces, combine} = require('./model.js');

function pngPicture(buffer,maxDimension=1024) {
  const bytes=new Uint8Array(buffer), view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<33 || view.getUint32(0)!==0x89504e47 || view.getUint32(4)!==0x0d0a1a0a || view.getUint32(12)!==0x49484452)
    throw new Error('Photoshop 未生成有效的 PNG 预览。');
  const width=view.getUint32(16),height=view.getUint32(20);
  if(!width || !height || Math.max(width,height)>maxDimension) throw new Error('预览尺寸异常。');
  const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const parts=[];
  for(let start=0;start<bytes.length;start+=12288){
    let part='';
    for(let i=start,end=Math.min(start+12288,bytes.length);i<end;i+=3){
      const value=(bytes[i]<<16)|((bytes[i+1]||0)<<8)|(bytes[i+2]||0);
      part+=chars[value>>>18]+chars[(value>>>12)&63]+(i+1<bytes.length?chars[(value>>>6)&63]:'=')+(i+2<bytes.length?chars[value&63]:'=');
    }
    parts.push(part);
  }
  return {width,height,src:'data:image/png;base64,'+parts.join('')};
}

function isolationPlan(snapshot,request){
  const ids=new Set(request.ids),listed=new Set(request.listed),keep=new Set(),wholeGroups=new Set(),parentsWithEntries=new Set();
  const index=new Map(snapshot.rows.map(row=>[row.id,row]));
  if([...ids].some(id=>!index.has(id)))throw new Error('图层列表已变化，请重新读取。');
  for(const r of snapshot.rows)if(listed.has(r.id))for(const id of r.parents)parentsWithEntries.add(id);
  const bases=new Map();
  for(const c of snapshot.containers){
    let base=null;
    for(let i=c.layers.length-1;i>=0;i--){
      const r=c.layers[i];
      if(!r.clipped)base=r;
      else if(base)bases.set(r.id,base);
    }
  }
  const layerBounds=r=>area(r.effectBounds)?r.effectBounds:r.bounds;
  const visibleParts=surfaces(snapshot);
  let bounds=null;
  for(const r of snapshot.rows){
    const explicit=ids.has(r.id),inherited=wholeGroups.has(parentOf(r))&&r.ownVisible&&!listed.has(r.id);
    if((r.inherited&&!request.focus) || !(explicit||inherited))continue;
    if(r.group){
      if(!r.artboard && (inherited||!parentsWithEntries.has(r.id)))wholeGroups.add(r.id);
      continue;
    }
    if(r.empty)continue;
    keep.add(r.id);for(const id of r.parents)keep.add(id);
    let b=layerBounds(r);
    for(const id of [r.id,...r.parents]){
      if(!index.get(id).clipped)continue;
      const base=bases.get(id);
      if(!base)throw new Error('剪切蒙版缺少底层，请重新读取。');
      b=area(b)?intersection(b,layerBounds(base)):layerBounds(base);
      if(!area(b))break;
    }
    for(const part of visibleParts(r,b))bounds=combine(bounds,part);
  }
  const clips=snapshot.rows.filter(r=>keep.has(r.id)&&r.clipped&&!keep.has(bases.get(r.id).id))
    .map(member=>({member,base:bases.get(member.id)})).sort((a,b)=>b.member.depth-a.member.depth);
  return {keep,bounds,clips};
}

module.exports={isolationPlan,pngPicture};
