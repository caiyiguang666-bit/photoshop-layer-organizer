// Preview is a read-only capability. This module has no Photoshop actions, filesystem or document handles.
const {area,intersection,surfaces,combine,parentOf,readRows}=require('./model.js');
const encodePNG=require('./quick-preview.js');
const fx=require('./preview-fx.js');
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
async function tileFrom(imaging,documentID,layerID,box,mask,historyStateID){
  if(!Number.isInteger(documentID)||documentID<0||(layerID!==null&&(!Number.isInteger(layerID)||layerID<0)))throw Error('图层编号已失效。');
  const sourceBounds={left:Math.floor(box.left),top:Math.floor(box.top),right:Math.ceil(box.right),bottom:Math.ceil(box.bottom)};
  const opts={documentID,sourceBounds};
  if(layerID!==null)opts.layerID=layerID;
  else if(Number.isInteger(historyStateID))opts.historyStateID=historyStateID;
  else throw Error('未取得与图层清单对应的历史记录。');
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
    const tile=await tileFrom(imaging,source.id,id,box,kind,source.historyStateID);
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
function paint(plan,tiles,canvas,applyOpacity=true){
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
    if(applyOpacity)a*=(plan.focus.opacity??255)*(plan.focus.fillOpacity??255)/(255*255);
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
  const hidden=require('./model.js').hiddenLayers(source.rows);
  return source.rows.filter(r=>!hidden.has(r.id)&&source.visibility?.get(r.id)!=='hidden'&&!r.group&&!r.artboard&&!r.empty&&!r.inherited&&!r.selfLocked&&
    (picked.has(r.id)||(r.visible&&!r.locked&&r.parents.some(id=>groups.has(id))))).map(r=>picked.get(r.id)||r);
}
function styled(r){
  if(!r)return false;
  return r.kind===2||r.hasEffects||r.filterMask||(r.opacity!==undefined&&r.opacity!==255)||
    (r.fillOpacity!==undefined&&r.fillOpacity!==255)||!['normal','passThrough',undefined].includes(r.blend);
}
const visualBounds=r=>area(r.effectBounds)?r.effectBounds:r.bounds;

// Only borrow Photoshop's rendered pixels where no unchecked visible content
// can affect them. An adjustment without local bounds can affect its whole scope.
function nativeRegion(source,index,rows,box,strict=false){
  if(!box||!Number.isInteger(source.historyStateID)||rows.some(r=>!r.visible))return null;
  const picked=new Set(rows.map(r=>r.id)),parents=new Set(),partial=new Set();
  for(const r of rows)for(const id of r.parents)parents.add(id);
  if(!strict&&!source.visibility&&!rows.some(r=>styled(r)||r.parents.some(id=>styled(index.byId.get(id)))))return null;
  if(source.rows.some(r=>r.artboard))return null; // Artboard backdrop may itself contribute color.
  const blocked=[];
  for(const r of source.rows){
    if(!r.visible||r.group||r.empty||picked.has(r.id)||(!strict&&source.visibility?.get(r.id)==='hidden'))continue;
    let b=visualBounds(r);
    if(!area(b)&&r.clipped&&index.bases.get(r.id))b=visualBounds(index.bases.get(r.id));
    if(!area(b))b=source.frame;
    blocked.push(b);
    for(const id of r.parents)partial.add(id);
  }
  for(const r of source.rows){
    if(!r.visible||!r.group||!(r.hasEffects||r.filterMask))continue;
    const b=visualBounds(r);
    if(!area(b))return null;
    if(parents.has(r.id)&&!partial.has(r.id))box=combine(box,intersection(source.frame,b));
    else blocked.push(b);
  }
  const longest=Math.max(box.right-box.left,box.bottom-box.top);
  const pad=area(box)>512*512||longest>4096?Math.ceil(longest/limit)+1:0;
  const sample={left:box.left-pad,top:box.top-pad,right:box.right+pad,bottom:box.bottom+pad};
  const overlap=blocked.filter(b=>intersection(sample,b));
  if(overlap.some(b=>b.left<=box.left&&b.top<=box.top&&b.right>=box.right&&b.bottom>=box.bottom))return null;
  return {box,overlap};
}
function overlayNative(tile,canvas,exclude){
  const {width,height,box,stepX,stepY,rgba}=canvas;
  // Protect neighboring pixels when Photoshop returns downsampled cache levels.
  const padX=Math.max(0,(tile.box.right-tile.box.left)/tile.width-1);
  const padY=Math.max(0,(tile.box.bottom-tile.box.top)/tile.height-1);
  const safe=new Uint8Array(width*height).fill(1);
  for(const b of exclude){
    const x0=Math.max(0,Math.floor((b.left-padX-box.left)/stepX)),x1=Math.min(width,Math.ceil((b.right+padX-box.left)/stepX));
    const y0=Math.max(0,Math.floor((b.top-padY-box.top)/stepY)),y1=Math.min(height,Math.ceil((b.bottom+padY-box.top)/stepY));
    if(x0>=x1||y0>=y1)continue;
    for(let y=y0;y<y1;y++)safe.fill(0,y*width+x0,y*width+x1);
  }
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const pixel=y*width+x;if(!safe[pixel])continue;
    const k=at(tile,box.left+(x+.5)*stepX,box.top+(y+.5)*stepY),dst=pixel*4;
    if(k<0){rgba.fill(0,dst,dst+4);continue;}
    rgba[dst]=tile.data[k];rgba[dst+1]=tile.data[k+1];rgba[dst+2]=tile.data[k+2];
    rgba[dst+3]=tile.components===4?tile.data[k+3]:255;
  }
}
module.exports=function focusReader(imaging){
  let prior,index;
  return async function read(source,subject,wanted,proof,forceProof=false){
    if(!wanted()||!source.frame||!subject)return null;
    const canRead=imaging&&typeof imaging.getPixels==='function';
    if(!canRead&&!proof)throw Error('此版本未提供只读图层预览。');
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
    // Group effects may extend beyond every child layer.
    const ancestors=new Set();for(const r of rows)for(const id of r.parents)ancestors.add(id);
    for(const id of ancestors){
      const group=current.byId.get(id);
      if(group&&group.hasEffects&&group.fxVisible!==false){
        const b=intersection(source.frame,visualBounds(group));
        // A partial group can only cast effects around its checked contents.
        if(b&&area(box)){
          const raw=group.bounds;
          if(area(raw))box=combine(box,intersection(b,{left:box.left-Math.max(0,raw.left-b.left),top:box.top-Math.max(0,raw.top-b.top),
            right:box.right+Math.max(0,b.right-raw.right),bottom:box.bottom+Math.max(0,b.bottom-raw.bottom)}));
        }
      }
    }
    const native=nativeRegion(source,current,rows,box,forceProof);
    if(native)box=native.box;
    if(!box){if(failed.length)throw Error('无法读取：'+failed.join('、'));return null;}
    const spanX=box.right-box.left,spanY=box.bottom-box.top,scale=Math.min(1,limit/Math.max(spanX,spanY));
    const width=Math.max(1,Math.ceil(spanX*scale)),height=Math.max(1,Math.ceil(spanY*scale));
    const rgba=new Uint8Array(width*height*4),stepX=spanX/width,stepY=spanY/height;
    const locations=new Map(),canvas={rgba,width,height,box,stepX,stepY,frame:source.frame};
    let rendered=null,proofPicture=null,isolated=false,proofError='';
    const needsComposite=rows.some(r=>styled(r)||r.parents.some(id=>styled(current.byId.get(id))));
    const cleanComposite=!!native&&!native.overlap.length;
    if(native&&wanted()&&(!forceProof||cleanComposite)&&canRead){
      try{rendered=await current.get(null,box);}catch(_){/* Try the native duplicate or the thumbnail fallback. */}
      if(!wanted())return null;
    }
    if(proof&&wanted()&&!(cleanComposite&&rendered)&&(forceProof||needsComposite||!canRead)){
      try{
        const out=await proof(rows,box,width,height,canRead?((id,state)=>tileFrom(imaging,id,null,box,null,state)):null,cleanComposite);
        if(!wanted())return null;
        if(out&&(out.tile||out.picture)){
          rendered=out.tile;proofPicture=out.picture;isolated=true;
        }else if(forceProof)return null;
      }catch(error){
        if(forceProof)throw error;
        proofError=error.message||String(error);
      }
    }
    const exact=isolated||!!(rendered&&!native.overlap.length);
    if(!canRead&&!exact)throw Error(proofError||'此版本未提供只读图层预览。');
    const track=(r,extent)=>{
      if(!extent)return;
      locations.set(r.id,extent);
      for(const id of r.parents)locations.set(id,combine(locations.get(id),extent));
    };
    if(!exact){
      const compositedGroups=new Map();
      for(const id of ancestors){
        const row=current.byId.get(id);
        if(!row)continue;
        const styles=fx.effects(row);
        if(styles.length||(row.opacity??255)<255||(row.fillOpacity??255)<255)compositedGroups.set(id,{row,styles});
      }
      const stack=[];
      const target=()=>stack.length?stack[stack.length-1].canvas:canvas;
      function exitGroup(){
        const group=stack.pop(),{row,styles}=compositedGroups.get(group.id);
        fx.composite(group.canvas.rgba,target(),styles,row.opacity,row.fillOpacity);
      }
      for(let i=plans.length-1;i>=0;i--){
        if(!wanted())return null;
        const plan=plans[i],path=plan.focus.parents.filter(id=>compositedGroups.has(id));
        let depth=0;
        while(depth<stack.length&&depth<path.length&&stack[depth].id===path[depth])depth++;
        while(stack.length>depth)exitGroup();
        for(const id of path.slice(depth))stack.push({id,canvas:{...canvas,rgba:new Uint8Array(rgba.length)}});
        try{
          const tiles=await channels(plan,current.get,wanted);
          if(!wanted())return null;
          if(!tiles){failed.push(plan.focus.name);continue;}
          const styles=fx.effects(plan.focus),dest=target();
          if(styles.length){
            const plane={...canvas,rgba:new Uint8Array(rgba.length)};
            const ink=paint(plan,tiles,plane,false),raw=plan.focus.bounds;
            // Some hosts already return a styled layer. Do not grow its outline again.
            const baked=ink&&area(raw)&&(box.left+(ink.left+.5)*stepX<raw.left||box.top+(ink.top+.5)*stepY<raw.top||
              box.left+(ink.right-.5)*stepX>raw.right||box.top+(ink.bottom-.5)*stepY>raw.bottom);
            track(plan.focus,ink);fx.composite(plane.rgba,dest,baked?[]:styles,plan.focus.opacity,plan.focus.fillOpacity);
          }else track(plan.focus,paint(plan,tiles,dest));
          approximate=approximate||[...plan.chain,...plan.clipping].some(styled);
        }catch(e){if(!multi)throw e;failed.push(plan.focus.name);}
        if(i&&i%16===0)await new Promise(resolve=>setTimeout(resolve,0));
      }
      while(stack.length)exitGroup();
    }
    if(rendered||proofPicture){
      if(rendered)overlayNative(rendered,canvas,isolated?[]:native.overlap);
      if(exact)failed.length=0;
      for(const r of rows){
        if(locations.has(r.id))continue;
        const base=r.clipped&&current.bases.get(r.id);
        const bound=area(r.effective)?r.effective:area(visualBounds(r))?visualBounds(r):base&&visualBounds(base);
        const b=intersection(box,bound);
        if(b)track(r,{left:(b.left-box.left)/stepX,top:(b.top-box.top)/stepY,right:(b.right-box.left)/stepX,bottom:(b.bottom-box.top)/stepY});
      }
    }
    if(proofPicture)return Object.assign(proofPicture,{locations,sourceBounds:box,note:'Photoshop 原样式'});
    let filled=false;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=(y*width+x)*4;
      if(source.frame.alphaAt&&rgba[i+3])rgba[i+3]=Math.round(rgba[i+3]*source.frame.alphaAt(box.left+(x+.5)*stepX,box.top+(y+.5)*stepY)/255);
      if(rgba[i+3])filled=true;else rgba[i]=rgba[i+1]=rgba[i+2]=0;
    }
    if(!wanted())return null;
    if(!filled){if(failed.length)throw Error('无法读取：'+failed.join('、'));return null;}
    const result=encodePNG(rgba,width,height);result.locations=locations;result.sourceBounds=box;
    if(failed.length){result.note=failed.length+' 层无法预览'+(approximate?' · 部分样式近似':'');result.detail=failed.join('、');}
    else if(approximate)result.note='部分样式近似，外观以画布为准';
    result.approximate=approximate||!!failed.length;
    if(isolated||forceProof&&exact)result.note='Photoshop 原样式';
    if(proofError)result.detail=[result.detail,proofError].filter(Boolean).join(' · ');
    return result;
  };
};

module.exports.tileFrom=tileFrom;
