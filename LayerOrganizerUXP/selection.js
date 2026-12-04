// Measure only the pieces of the active mask that can change a layer's 85% result.
const rules=require('./model.js');
function regions(snapshot,frame){
  const unique=new Map();
  rules.readRows(Object.assign({},snapshot,{frame}),(f,parts)=>{
    if(!rules.coversParts(f,parts))return false;
    for(const r of parts){
      const cut=rules.intersection(f,r);
      if(cut)unique.set(rules.rectKey(cut),cut);
    }
    return true;
  });
  return Array.from(unique.values());
}
function frame(box,weights,alphaAt){
  const maskKey=JSON.stringify(Array.from(weights).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
  return Object.assign({},box,{weights,maskKey,alphaAt});
}
function tiles(rects){
  const map=new Map(),size=256;
  for(let i=0;i<rects.length;i++){
    const r=rects[i];
    for(let y=Math.floor(r.top/size);y<Math.ceil(r.bottom/size);y++)
      for(let x=Math.floor(r.left/size);x<Math.ceil(r.right/size);x++){
        const key=x+','+y,cell={left:x*size,top:y*size,right:(x+1)*size,bottom:(y+1)*size};
        const b=rules.intersection(r,cell);
        let entry=map.get(key);
        if(!entry){entry={bounds:Object.assign({},b),pieces:[]};map.set(key,entry);}
        const u=entry.bounds;
        u.left=Math.min(u.left,b.left);u.top=Math.min(u.top,b.top);
        u.right=Math.max(u.right,b.right);u.bottom=Math.max(u.bottom,b.bottom);
        entry.pieces.push({i,b});
      }
  }
  return map;
}
async function pixels(imaging,id,rects,remember){
  const sums=new Float64Array(rects.length);
  for(const tile of tiles(rects).values()){
    const t=tile.bounds,sourceBounds={left:Math.floor(t.left),top:Math.floor(t.top),right:Math.ceil(t.right),bottom:Math.ceil(t.bottom)};
    const out=await imaging.getSelection({documentID:id,sourceBounds});
    const im=out.imageData;
    try{
      const b=out.sourceBounds, w=im.width,h=im.height;
      if(!b || im.components!==1 || w!==b.right-b.left || h!==b.bottom-b.top ||
        b.left<sourceBounds.left || b.top<sourceBounds.top || b.right>sourceBounds.right || b.bottom>sourceBounds.bottom)
        throw new Error('选区蒙版尺寸不一致。');
      if(!w||!h)continue;
      const data=await im.getData({chunky:true}),depth=im.componentSize || data.BYTES_PER_ELEMENT*8;
      const max=depth===8?255:depth===16?32768:depth===32?1:0;
      if(!max||data.length!==w*h)throw new Error('选区蒙版格式无效。');
      if(remember)remember(b,w,h,data,max);
      const stride=w+1,table=new Float64Array(stride*(h+1));
      for(let y=0;y<h;y++){
        let sum=0;
        for(let x=0;x<w;x++){
          sum+=Math.min(max,Math.max(0,data[y*w+x]));
          table[(y+1)*stride+x+1]=sum+table[y*stride+x+1];
        }
      }
      function integral(x,y){
        x-=b.left;y-=b.top;
        const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;
        const k=iy*stride+ix;
        let n=table[k];
        if(fx)n+=fx*(table[k+1]-table[k]);
        if(fy)n+=fy*(table[k+stride]-table[k]);
        if(fx&&fy)n+=fx*fy*(table[k+stride+1]-table[k+stride]-table[k+1]+table[k]);
        return n;
      }
      for(const part of tile.pieces){
        const c=rules.intersection(b,part.b);if(!c)continue;
        sums[part.i]+=(integral(c.right,c.bottom)-integral(c.left,c.bottom)-integral(c.right,c.top)+integral(c.left,c.top))/max;
      }
    }finally{im.dispose();}
  }
  return new Map(rects.map((r,i)=>[rules.rectKey(r),sums[i]]));
}

// Keep the exact mask fragments measured at scan time. Empty or uniform tiles need no pixel buffer.
async function readFrame(imaging,id,rects,box){
  const fragments=new Map();
  function remember(b,w,h,data,max){
    const first=data[0];
    const uniform=data.every(v=>v===first);
    if(uniform&&first===0)return;
    const alpha=v=>Math.round(255*Math.min(1,Math.max(0,v/max)));
    const key=Math.floor(b.left/256)+','+Math.floor(b.top/256);
    fragments.set(key,{b,w,value:uniform?alpha(first):null,data:uniform?null:Uint8Array.from(data,alpha)});
  }
  const weights=await pixels(imaging,id,rects,remember);
  function alphaAt(x,y){
    const t=fragments.get(Math.floor(x/256)+','+Math.floor(y/256));
    if(!t||x<t.b.left||y<t.b.top||x>=t.b.right||y>=t.b.bottom)return 0;
    return t.value===null?t.data[(Math.floor(y)-t.b.top)*t.w+Math.floor(x)-t.b.left]:t.value;
  }
  return frame(box,weights,alphaAt);
}
module.exports={regions,frame,pixels,readFrame};
