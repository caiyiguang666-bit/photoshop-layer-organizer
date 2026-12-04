// Preview is a read-only capability. This module has no Photoshop actions, filesystem or document handles.
const {area,intersection,surfaces,combine,parentOf,readRows}=require('./model.js');
const encodePNG=require('./quick-preview.js');
const limit=320;

function numericBox(b){
  return b&&['left','top','right','bottom'].every(k=>Number.isFinite(b[k]))&&area(b)>0;
}
function at(tile,x,y){
  const b=tile.box;
  if(x<b.left||y<b.top||x>=b.right||y>=b.bottom)return -1;
  const col=Math.floor((x-b.left)*tile.width/(b.right-b.left));
  const row=Math.floor((y-b.top)*tile.height/(b.bottom-b.top));
  return (row*tile.width+col)*tile.components;
}
// Small resources are sampled at full resolution to avoid cache-level rounding at off-origin selections.
async function tileFrom(imaging,documentID,layerID,box,mask){
  if(!Number.isInteger(documentID)||documentID<0||!Number.isInteger(layerID)||layerID<0)throw Error('图层编号已失效。');
  const sourceBounds={left:Math.floor(box.left),top:Math.floor(box.top),right:Math.ceil(box.right),bottom:Math.ceil(box.bottom)};
  const opts={documentID,layerID,sourceBounds};
  const wide=sourceBounds.right-sourceBounds.left,high=sourceBounds.bottom-sourceBounds.top;
  const scaled=area(sourceBounds)>512*512||Math.max(wide,high)>4096;
  if(scaled)opts.targetSize=wide>=high?{width:limit}:{height:limit};
  const out=mask?await imaging.getLayerMask({...opts,kind:mask}):
    await imaging.getPixels({...opts,colorSpace:'RGB',colorProfile:'sRGB IEC61966-2.1',componentSize:8,applyAlpha:false});
  const im=out&&out.imageData;
  if(!im)throw Error('Photoshop 未返回图层像素。');
  try{
    if(!im.width||!im.height)return null;
    const {width,height,components}=im,b=out.sourceBounds;
    if(!numericBox(b)||!(mask?components===1:components===3||components===4))throw Error('图层像素格式不符。');
    const level=out.level===undefined?0:out.level;
    if(!Number.isInteger(level)||level<0||level>20||(!scaled&&level!==0))throw Error('读取比例不符。');
    const m=Math.pow(2,level),actual={left:b.left*m,top:b.top*m,right:b.right*m,bottom:b.bottom*m};
    const aw=actual.right-actual.left,ah=actual.bottom-actual.top;
    // Pyramid levels may round a requested edge outwards by less than one cache pixel.
    if(actual.left<=sourceBounds.left-m||actual.top<=sourceBounds.top-m||actual.right>=sourceBounds.right+m||
      actual.bottom>=sourceBounds.bottom+m||!intersection(actual,sourceBounds)||
      (!scaled&&(width!==aw||height!==ah))||
      (scaled&&(Math.max(width,height)>limit+1||Math.abs(width*ah-height*aw)>2*Math.max(aw,ah))))
      throw Error('Photoshop 返回的像素超出所选资源。');
    const raw=await im.getData({chunky:true});
    if(raw.length!==width*height*components)throw Error('图层像素尺寸不符。');
    const depth=im.componentSize||raw.BYTES_PER_ELEMENT*8;
    if(!mask&&depth!==8)throw Error('缩略图位深不符。');
    const max=depth===32?1:depth===16?32768:depth===8?255:0;
    if(!max)throw Error('蒙版位深不符。');
    const data=max===255?Uint8Array.from(raw):Uint8Array.from(raw,v=>Math.round(255*Math.min(1,Math.max(0,v/max))));
    return {box:actual,width,height,components,data};
  }finally{im.dispose();}
}

// Cache only pixels from this particular read of the document and marquee.
function tileCache(imaging,source){
  const tiles=new Map(),budget=12*1024*1024;
  let used=0;
  return async function get(id,box,kind){
    const key=[id,kind||'rgb',box.left,box.top,box.right,box.bottom].join(',');
    if(tiles.has(key)){
      const value=tiles.get(key);tiles.delete(key);tiles.set(key,value);return value;
    }
    const tile=await tileFrom(imaging,source.id,id,box,kind);
    if(tile&&tile.data.byteLength<=budget){
      while(used+tile.data.byteLength>budget){
        const first=tiles.keys().next().value;used-=tiles.get(first).data.byteLength;tiles.delete(first);
      }
      tiles.set(key,tile);used+=tile.data.byteLength;
    }
    return tile;
  };
}
function indexSource(source,imaging){
  const byId=new Map(),bases=new Map(),lastBase=new Map();
  for(let i=source.rows.length-1;i>=0;i--){
    const r=source.rows[i],parent=parentOf(r);
    byId.set(r.id,r);
    if(r.clipped)bases.set(r.id,lastBase.get(parent));else lastBase.set(parent,r);
  }
  return {byId,bases,parts:surfaces(source),get:tileCache(imaging,source)};
}
function geometry(source,index,row){
  const focus=index.byId.get(row.id);
  if(!focus)throw Error('图层已变化，请重新读取。');
  const chain=[focus,...focus.parents.map(id=>index.byId.get(id))],clipping=[];
  if(chain.some(r=>!r))throw Error('父图层已变化。');
  const bounds=r=>area(r.effectBounds)?r.effectBounds:r.bounds;
  let pixelsBox=bounds(focus);
  for(const r of chain){
    if(!r.clipped)continue;
    const base=index.bases.get(r.id);
    if(!base)throw Error('无法核对剪切基底。');
    clipping.push(base);
    pixelsBox=area(pixelsBox)?intersection(pixelsBox,bounds(base)):bounds(base);
    if(!area(pixelsBox))return null;
  }
  const local=intersection(source.frame,intersection(row.effective||pixelsBox,pixelsBox));
  const parts=index.parts(focus,local),box=parts.reduce(combine,null);
  return area(box)?{focus,chain,clipping,parts,box}:null;
}
async function channels(plan,get,wanted){
  const {focus,chain,clipping,box}=plan,masks=[];
  const color=await get(focus.id,box);
  if(!color||!wanted())return null;
  for(const base of clipping){
    const tile=await get(base.id,box);
    if(!tile||!wanted())return null;
    masks.push(tile);
  }
  for(const r of new Set([...chain,...clipping])){
    for(const [enabled,kind] of [[r.userMask&&r.userMaskEnabled!==false,'user'],[r.vectorMask&&r.vectorMaskEnabled!==false,'vector']]){
      if(!enabled)continue;
      const mask=await get(r.id,box,kind);
      if(!mask||!wanted())return null;
      masks.push(mask);
    }
  }
  return {color,masks};
}
function paint(plan,tiles,canvas){
  const {rgba,width,height,box,stepX,stepY}=canvas,{color,masks}=tiles,b=plan.box;
  const x0=Math.max(0,Math.floor((b.left-box.left)/stepX)),x1=Math.min(width,Math.ceil((b.right-box.left)/stepX));
  const y0=Math.max(0,Math.floor((b.top-box.top)/stepY)),y1=Math.min(height,Math.ceil((b.bottom-box.top)/stepY));
  let extent=null;
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const dx=box.left+(x+.5)*stepX,dy=box.top+(y+.5)*stepY;
    if(!plan.parts.some(p=>dx>=p.left&&dx<p.right&&dy>=p.top&&dy<p.bottom))continue;
    const s=at(color,dx,dy);if(s<0)continue;
    let a=color.components===4?color.data[s+3]:255;
    for(const mask of masks){
      const j=at(mask,dx,dy);if(j<0){a=0;break;}
      if(mask.components!==3)a*=mask.data[j+mask.components-1]/255;
    }
    if(!a)continue;
    if(!canvas.frame.alphaAt||canvas.frame.alphaAt(dx,dy)>0){
      if(!extent)extent={left:x,top:y,right:x+1,bottom:y+1};
      else{extent.left=Math.min(extent.left,x);extent.right=Math.max(extent.right,x+1);extent.bottom=y+1;}
    }
    const dst=(y*width+x)*4,under=rgba[dst+3]*(1-a/255),out=a+under;
    for(let c=0;c<3;c++)rgba[dst+c]=Math.round((color.data[s+c]*a+rgba[dst+c]*under)/out);
    rgba[dst+3]=Math.round(out);
  }
  return extent;
}
// A listed child has its own checkbox. A selected folder may supply implicit
// contents only when no descendant has its own eligible row in the list.
function leaves(source,index,selected){
  const picked=new Map(selected.filter(r=>!r.disabled&&!r.contextOnly).map(r=>[r.id,r]));
  const groups=new Set([...picked.values()].filter(r=>r.group).map(r=>r.id));
  if(groups.size){
    if(!index.listedParents){
      index.listedParents=new Set();
      for(const r of readRows(source))if(!r.contextOnly)for(const id of r.parents)index.listedParents.add(id);
    }
    for(const id of index.listedParents)groups.delete(id);
  }
  return source.rows.filter(r=>!r.group&&!r.artboard&&!r.empty&&!r.inherited&&!r.selfLocked&&
    (picked.has(r.id)||(r.visible&&!r.locked&&r.parents.some(id=>groups.has(id))))).map(r=>picked.get(r.id)||r);
}
module.exports=function focusReader(imaging){
  let prior,index;
  return async function read(source,subject,wanted){
    if(!wanted()||!source.frame||!subject)return null;
    if(!imaging||typeof imaging.getPixels!=='function')throw Error('此版本未提供只读图层预览。');
    if(prior!==source){index=indexSource(source,imaging);prior=source;}
    const current=index,multi=Array.isArray(subject);
    const rows=multi?leaves(source,current,subject):[subject];
    const plans=[],failed=[];let box=null,approximate=false;
    for(const r of rows){
      if(r.contextOnly||r.empty||r.artboard)continue;
      try{
        if(multi&&r.kind===2){failed.push(r.name);continue;}
        const p=geometry(source,current,r);if(!p)continue;
        plans.push(p);box=combine(box,p.box);
      }catch(e){if(!multi)throw e;failed.push(r.name);}
    }
    if(!box){if(failed.length)throw Error('无法读取：'+failed.join('、'));return null;}
    const spanX=box.right-box.left,spanY=box.bottom-box.top,scale=Math.min(1,limit/Math.max(spanX,spanY));
    const width=Math.max(1,Math.ceil(spanX*scale)),height=Math.max(1,Math.ceil(spanY*scale));
    const rgba=new Uint8Array(width*height*4),stepX=spanX/width,stepY=spanY/height;
    const locations=new Map(),canvas={rgba,width,height,box,stepX,stepY,frame:source.frame};
    for(let i=plans.length-1;i>=0;i--){
      if(!wanted())return null;
      const plan=plans[i];
      try{
        const tiles=await channels(plan,current.get,wanted);
        if(!wanted())return null;
        if(!tiles){failed.push(plan.focus.name);continue;}
        const extent=paint(plan,tiles,canvas);
        if(extent){
          locations.set(plan.focus.id,extent);
          for(const id of plan.focus.parents)locations.set(id,combine(locations.get(id),extent));
        }
        approximate=approximate||[...plan.chain,...plan.clipping].some(r=>r.hasEffects||r.filterMask||
          (r.opacity!==undefined&&r.opacity!==255)||(r.fillOpacity!==undefined&&r.fillOpacity!==255)||
          !['normal','passThrough',undefined].includes(r.blend));
      }catch(e){if(!multi)throw e;failed.push(plan.focus.name);}
      if(i&&i%16===0)await new Promise(resolve=>setTimeout(resolve,0));
    }
    let filled=false;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=(y*width+x)*4;
      if(source.frame.alphaAt&&rgba[i+3])rgba[i+3]=Math.round(rgba[i+3]*source.frame.alphaAt(box.left+(x+.5)*stepX,box.top+(y+.5)*stepY)/255);
      if(rgba[i+3])filled=true;else rgba[i]=rgba[i+1]=rgba[i+2]=0;
    }
    if(!wanted())return null;
    if(!filled){if(failed.length)throw Error('无法读取：'+failed.join('、'));return null;}
    const result=encodePNG(rgba,width,height);result.locations=locations;
    if(failed.length){result.note=failed.length+' 层无法预览';result.detail=failed.join('、');}
    else if(approximate)result.note='样式以画布为准';
    return result;
  };
};
