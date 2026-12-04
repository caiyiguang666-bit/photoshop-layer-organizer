// Preview is a read-only capability. This module has no Photoshop actions, filesystem or document handles.
const {area,intersection,surfaces,combine}=require('./model.js');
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

module.exports=function focusReader(imaging){
  return async function read(source,row,wanted){
    if(!wanted()||!source.frame||!row||row.contextOnly||row.empty||row.artboard)return null;
    if(!imaging||typeof imaging.getPixels!=='function')throw Error('此版本未提供只读图层预览。');
    const byId=new Map(source.rows.map(r=>[r.id,r])),focus=byId.get(row.id);
    if(!focus)throw Error('图层已变化，请重新读取。');
    const chain=[focus,...focus.parents.map(k=>byId.get(k))];
    if(chain.some(r=>!r))throw Error('父图层已变化。');
    const clipping=[];
    let pixelsBox=focus.effectBounds&&area(focus.effectBounds)?focus.effectBounds:focus.bounds;
    for(const r of chain){
      if(!r.clipped)continue;
      const parent=r.parents.length?r.parents[r.parents.length-1]:null;
      const container=source.containers.find(c=>c.parent===parent);
      const index=container?container.layers.findIndex(item=>item.id===r.id):-1;
      const base=index>=0&&container.layers.slice(index+1).find(item=>!item.clipped);
      if(!base)throw Error('无法核对剪切基底。');
      clipping.push(base);
      const b=area(base.effectBounds)?base.effectBounds:base.bounds;
      pixelsBox=area(pixelsBox)?intersection(pixelsBox,b):b;
      if(!area(pixelsBox))return null;
    }
    const local=intersection(source.frame,intersection(row.effective||pixelsBox,pixelsBox));
    if(!local)return null;
    const parts=surfaces(source)(focus,local),box=parts.reduce(combine,null);
    if(!area(box))return null;
    const color=await tileFrom(imaging,source.id,focus.id,box);
    if(!color||!wanted())return null;
    const masks=[];
    for(const r of clipping){
      if(!wanted())return null;
      const base=await tileFrom(imaging,source.id,r.id,box);
      if(!base)return null;
      masks.push(base);
    }
    for(const r of new Set([...chain,...clipping])){
      for(const [enabled,kind] of [[r.userMask&&r.userMaskEnabled!==false,'user'],[r.vectorMask&&r.vectorMaskEnabled!==false,'vector']]){
        if(!enabled)continue;
        if(!wanted())return null;
        if(typeof imaging.getLayerMask!=='function')throw Error('此版本无法只读取得图层蒙版。');
        const mask=await tileFrom(imaging,source.id,r.id,box,kind);
        if(!mask)return null;
        masks.push(mask);
      }
    }
    if(!wanted())return null;
    const width=box.right-box.left,height=box.bottom-box.top,scale=Math.min(1,limit/Math.max(width,height));
    const w=Math.max(1,Math.ceil(width*scale)),h=Math.max(1,Math.ceil(height*scale));
    const rgba=new Uint8Array(w*h*4);
    let filled=false;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const dx=box.left+(x+.5)*width/w,dy=box.top+(y+.5)*height/h;
      if(parts.length>1&&!parts.some(b=>dx>=b.left&&dx<b.right&&dy>=b.top&&dy<b.bottom))continue;
      const s=at(color,dx,dy);if(s<0)continue;
      let alpha=color.components===4?color.data[s+3]:255;
      if(source.frame.alphaAt)alpha*=source.frame.alphaAt(dx,dy)/255;
      for(const mask of masks){
        const j=at(mask,dx,dy);
        if(j<0){alpha=0;break;}
        if(mask.components!==3)alpha*=mask.data[j+mask.components-1]/255;
      }
      const i=(y*w+x)*4;
      rgba[i+3]=Math.round(alpha);if(!rgba[i+3])continue;
      filled=true;rgba[i]=color.data[s];rgba[i+1]=color.data[s+1];rgba[i+2]=color.data[s+2];
    }
    if(!filled||!wanted())return null;
    const result=encodePNG(rgba,w,h);
    if([...chain,...clipping].some(r=>r.hasEffects||r.filterMask||(r.opacity!==undefined&&r.opacity!==255)||
      (r.fillOpacity!==undefined&&r.fillOpacity!==255)||!['normal','passThrough',undefined].includes(r.blend)))
      result.note='图层像素 · 样式以画布为准';
    return result;
  };
};
