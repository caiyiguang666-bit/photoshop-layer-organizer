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
function frame(box,weights){
  const maskKey=JSON.stringify(Array.from(weights).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
  return Object.assign({},box,{weights,maskKey});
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
async function pixels(imaging,id,rects){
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
// Older hosts expose a channel histogram restricted to the current rectangular selection.
// Read on a temporary alpha channel within one reversible history operation.
async function histograms(id,rects,ctx,play,checkDoc){
  const doc={_ref:'document',_id:id},selection={_ref:'channel',_property:'selection'};
  const name='LO-mask-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  const channel={_ref:'channel',_name:name};
  const px=v=>({_unit:'pixelsUnit',_value:v});
  function pieces(l,r){
    const points=[l,Math.ceil(l),Math.floor(r),r].filter(v=>v>=l&&v<=r);
    const edges=Array.from(new Set(points)).sort((a,b)=>a-b);
    return edges.slice(1).map((end,i)=>({lo:Math.floor(edges[i]),hi:Math.ceil(end),fraction:(end-edges[i])/(Math.ceil(end)-Math.floor(edges[i]))}));
  }
  const samples=new Map(),parts=rects.map(r=>{
    const group=[];
    for(const x of pieces(r.left,r.right))for(const y of pieces(r.top,r.bottom)){
      const box={left:x.lo,right:x.hi,top:y.lo,bottom:y.hi},key=rules.rectKey(box);
      if(!samples.has(key))samples.set(key,{box,value:0});
      group.push({sample:samples.get(key),fraction:x.fraction*y.fraction});
    }
    return group;
  });
  const init=[{_obj:'duplicate',_target:[selection,doc],name},{_obj:'select',_target:[channel,doc],makeVisible:true}];
  const queries=Array.from(samples.values());
  function commands(items){
    const result=[];
    for(const {box:r} of items)result.push(
      {_obj:'set',_target:[selection,doc],to:{_obj:'rectangle',left:px(r.left),right:px(r.right),top:px(r.top),bottom:px(r.bottom)}},
      {_obj:'get',_target:[{_property:'histogram'},channel,doc]});
    return result;
  }
  function collect(items,out){
    items.forEach(({box},i)=>{
      const a=out[2*i+1].histogram;
      if(!a || a.length!==256 || a.reduce((n,v)=>n+v,0)!==rules.area(box))throw new Error('Photoshop 未返回当前矩形的精确蒙版直方图。');
      items[i].value=a.reduce((n,v,j)=>n+v*j,0)/255;
    });
  }
  let ticket,prior,attempted=false;
  const history=async()=>{
    const [state]=await play([{_obj:'get',_target:[{_ref:'historyState',_property:'currentHistoryState'},doc]}]);
    return state.ID || state.historyStateID;
  };
  await checkDoc(id);
  if(ctx)ticket=await ctx.hostControl.suspendHistory({documentID:id,name:'读取选区蒙版'});
  else{prior=await history();if(!Number.isInteger(prior))throw new Error('无法保护当前选区。');}
  try{
    attempted=true;
    if(ctx){
      await play(init);
      for(let i=0;i<queries.length;i+=32){
        const chunk=queries.slice(i,i+32);
        await checkDoc(id);collect(chunk,await play(commands(chunk)));
      }
    }else{
      const out=await play(init.concat(commands(queries)),{historyStateInfo:{name,target:doc},immediateRedraw:false});
      collect(queries,out.slice(init.length));
    }
    return new Map(rects.map((r,i)=>[rules.rectKey(r),parts[i].reduce((n,p)=>n+p.fraction*p.sample.value,0)]));
  }finally{
    if(ticket!==undefined)await ctx.hostControl.resumeHistory(ticket,false);
    else if(attempted && (await history())!==prior){
      await checkDoc(id);await play([{_obj:'select',_target:[{_ref:'historyState',_id:prior},doc]}]);
      if(await history()!==prior)throw new Error('未能恢复读取前的选区，请检查历史记录。');
    }
  }
}
module.exports={regions,frame,pixels,histograms};
