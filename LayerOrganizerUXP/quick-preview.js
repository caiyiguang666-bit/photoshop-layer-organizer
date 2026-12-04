// Read-only thumbnails. Composite only normal layers whose appearance can be reproduced here.
const {area,intersection,surfaces}=require('./model.js');
const {isolationPlan,pngPicture}=require('./resource.js');

const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;
  return n>>>0;
});
function png(rgba,w,h){
  const raw=new Uint8Array((w*4+1)*h);
  for(let y=0;y<h;y++)raw.set(rgba.subarray(y*w*4,(y+1)*w*4),y*(w*4+1)+1);
  const def=new Uint8Array(6+raw.length+Math.ceil(raw.length/65535)*5);
  def.set([120,1]);let pos=2,a=1,b=0;
  for(let start=0;start<raw.length;start+=65535){
    const n=Math.min(65535,raw.length-start);
    def.set([start+n===raw.length?1:0,n&255,n>>>8,(~n)&255,((~n)>>>8)&255],pos);
    def.set(raw.subarray(start,start+n),pos+5);pos+=5+n;
  }
  for(let i=0;i<raw.length;i++){a=(a+raw[i])%65521;b=(b+a)%65521;}
  new DataView(def.buffer).setUint32(pos,b*65536+a);
  const ih=new Uint8Array(13),iv=new DataView(ih.buffer);
  iv.setUint32(0,w);iv.setUint32(4,h);ih.set([8,6],8);
  const bytes=new Uint8Array(8+3*12+13+def.length),view=new DataView(bytes.buffer);
  bytes.set([137,80,78,71,13,10,26,10]);pos=8;
  function chunk(name,data){
    view.setUint32(pos,data.length);pos+=4;
    const at=pos;
    for(const c of name)bytes[pos++]=c.charCodeAt(0);
    bytes.set(data,pos);pos+=data.length;
    let crc=0xffffffff;
    for(let i=at;i<pos;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);
    view.setUint32(pos,(crc^0xffffffff)>>>0);pos+=4;
  }
  chunk('IHDR',ih);chunk('IDAT',def);chunk('IEND',[]);return pngPicture(bytes.buffer);
}
function create(imaging){
  if(!imaging || typeof imaging.getPixels!=='function')return null;
  let scope=null,cache=new Map(),bytes=0;
  const limit=320;
  return async function quick(doc,request,wanted){
    if(scope!==doc){scope=doc;cache=new Map();bytes=0;}
    const plan=isolationPlan(doc,request),visibleParts=surfaces(doc);
    const layers=[];
    for(const r of doc.rows){
      if(!plan.keep.has(r.id))continue;
      if(r.hasEffects||r.hasMask||r.clipped||!['normal','passThrough',undefined].includes(r.blend)||
        (r.opacity!==undefined&&r.opacity!==255)||(r.fillOpacity!==undefined&&r.fillOpacity!==255))return null;
      if(r.group)continue;
      if(![1,3,4,5].includes(r.kind))return null;
      const parts=visibleParts(r,r.bounds);
      if(parts.length>1)return null;
      if(parts.length)layers.push({r,bounds:parts[0]});
    }
    if(!layers.length)return null;
    const box=layers.reduce((a,{bounds:b})=>({left:Math.min(a.left,b.left),top:Math.min(a.top,b.top),
      right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)}),layers[0].bounds);
    const scale=Math.min(1,limit/Math.max(box.right-box.left,box.bottom-box.top));
    const w=Math.max(1,Math.ceil((box.right-box.left)*scale)),h=Math.max(1,Math.ceil((box.bottom-box.top)*scale));
    const rgba=new Uint8ClampedArray(w*h*4);
    for(let i=layers.length-1;i>=0;i--){
      if(!wanted())return null;
      const {r,bounds}=layers[i];
      let tile=cache.get(r.id);
      if(!tile){
        const wide=bounds.right-bounds.left>=bounds.bottom-bounds.top;
        const length=Math.ceil(wide?bounds.right-bounds.left:bounds.bottom-bounds.top);
        const out=await imaging.getPixels({documentID:doc.id,layerID:r.id,sourceBounds:bounds,
          targetSize:wide?{width:Math.min(limit,length)}:{height:Math.min(limit,length)},
          colorSpace:'RGB',colorProfile:'sRGB IEC61966-2.1',componentSize:8,applyAlpha:false});
        const im=out.imageData;
        try{
          if(!wanted()||![3,4].includes(im.components)||!out.sourceBounds)return null;
          const m=Math.pow(2,out.level||0),b=out.sourceBounds,data=Uint8Array.from(await im.getData({chunky:true}));
          if(!im.width||!im.height||data.length!==im.width*im.height*im.components)return null;
          tile={data,w:im.width,h:im.height,c:im.components,
            b:{left:b.left*m,top:b.top*m,right:b.right*m,bottom:b.bottom*m}};
        }finally{im.dispose();}
        if(!wanted())return null;
        while(bytes+tile.data.length>12*1024*1024 && cache.size){
          const id=cache.keys().next().value;bytes-=cache.get(id).data.length;cache.delete(id);
        }
        cache.set(r.id,tile);bytes+=tile.data.length;
      }
      const b=tile.b,cut=intersection(bounds,b);
      if(!area(cut))continue;
      const xMin=Math.max(0,Math.floor((cut.left-box.left)*scale)),xMax=Math.min(w,Math.ceil((cut.right-box.left)*scale));
      const yMin=Math.max(0,Math.floor((cut.top-box.top)*scale)),yMax=Math.min(h,Math.ceil((cut.bottom-box.top)*scale));
      for(let y=yMin;y<yMax;y++)for(let x=xMin;x<xMax;x++){
        const dx=box.left+(x+.5)/scale,dy=box.top+(y+.5)/scale;
        if(dx<cut.left||dx>=cut.right||dy<cut.top||dy>=cut.bottom)continue;
        const sx=Math.min(tile.w-1,Math.floor((dx-b.left)*tile.w/(b.right-b.left)));
        const sy=Math.min(tile.h-1,Math.floor((dy-b.top)*tile.h/(b.bottom-b.top)));
        const s=(sy*tile.w+sx)*tile.c,d=(y*w+x)*4,sa=tile.c===4?tile.data[s+3]/255:1,da=rgba[d+3]/255;
        if(!sa)continue;
        const alpha=sa+da*(1-sa);
        for(let c=0;c<3;c++)rgba[d+c]=(tile.data[s+c]*sa+rgba[d+c]*da*(1-sa))/alpha;
        rgba[d+3]=alpha*255;
      }
      if(i%8===0)await new Promise(resolve=>setTimeout(resolve,0));
    }
    return wanted()?png(rgba,w,h):null;
  };
}
module.exports=create;
