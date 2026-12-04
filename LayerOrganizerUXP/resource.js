// Render the marquee composite or one isolated resource, including on Photoshop 22.x.
// All visibility, clipping, sizing and file operations target a uniquely named temporary copy.
const {area, intersection, parentOf} = require('./model.js');

function pngPicture(buffer) {
  const bytes=new Uint8Array(buffer), view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<33 || view.getUint32(0)!==0x89504e47 || view.getUint32(4)!==0x0d0a1a0a || view.getUint32(12)!==0x49484452)
    throw new Error('Photoshop 未生成有效的 PNG 预览。');
  const width=view.getUint32(16),height=view.getUint32(20);
  if(!width || !height || Math.max(width,height)>1024) throw new Error('预览尺寸异常。');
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

module.exports = function createResourceRenderer(ps,storage,actions){
  const docRef=id=>({_ref:'document',_id:id}), layerRef=id=>({_ref:'layer',_id:id});
  const activeLayer={_ref:'layer',_enum:'ordinal',_value:'targetEnum'};
  const selection={_ref:'channel',_property:'selection'};
  const px=n=>({_unit:'pixelsUnit',_value:n});
  let serial=0;

  async function play(commands){
    const out=await ps.action.batchPlay(commands.map(c=>Object.assign({_options:{dialogOptions:'dontDisplay'}},c)),{});
    const err=out.find(item=>item._obj==='error');
    if(err)throw new Error(err.message||'当前无法预览此图层。');
    return out;
  }

  async function directPixels(doc,layer,bounds){
    const imaging=ps.imaging;
    if(!imaging || !imaging.getPixels || !imaging.createImageDataFromBuffer)return null;
    const width=bounds.right-bounds.left,height=bounds.bottom-bounds.top;
    const targetSize=width>=height?{width:Math.min(768,Math.ceil(width))}:{height:Math.min(768,Math.ceil(height))};
    const raw=await imaging.getPixels({documentID:doc.id,...(layer?{layerID:layer.id}:{}),sourceBounds:bounds,targetSize,
      colorSpace:'RGB',colorProfile:'sRGB IEC61966-2.1',componentSize:8,applyAlpha:false});
    const data=raw.imageData;
    try {
      if(data.components!==3 && data.components!==4)return null;
      // Imaging can trim transparent edges. Keep the full marquee's framing via the PNG path in that case.
      if(!layer && raw.sourceBounds && (!['left','top','right','bottom'].every(k=>raw.sourceBounds[k]===bounds[k])))return null;
      let output=data;
      if(data.components===4){
        const rgba=await data.getData({chunky:true}),rgb=new Uint8Array(data.width*data.height*3);
        for(let i=0,j=0;i<rgba.length;i+=4){
          const a=rgba[i+3]/255;
          for(let k=0;k<3;k++)rgb[j++]=Math.round(rgba[i+k]*a+119*(1-a));
        }
        output=await imaging.createImageDataFromBuffer(rgb,{width:data.width,height:data.height,components:3,colorSpace:'RGB',colorProfile:'sRGB IEC61966-2.1'});
      }
      try{
        const encoded=await imaging.encodeImageData({imageData:output,base64:true});
        return {src:'data:image/jpeg;base64,'+encoded,width:data.width,height:data.height};
      }finally{if(output!==data)output.dispose();}
    }finally{data.dispose();}
  }

  async function render(source,row,stillWanted,execution){
    const current=await actions.current();
    if(!current || current.id!==source.id || !stillWanted())return null;
    const original=row?await actions.snapshot(current):null;
    const target=row?original.rows.find(r=>r.id===row.id):null;
    if(row&&(!target || target.empty || (!target.group && target.kind===2)))return null;
    const byId=new Map(original?original.rows.map((r,i)=>[r.id,i]):[]);
    const path=target?target.parents.concat(target.id):[];
    const clips=[];
    for(const id of path){
      const member=original.rows[byId.get(id)];
      if(!member.clipped)continue;
      const siblings=original.containers.find(c=>c.parent===parentOf(member)).layers;
      const base=siblings.slice(siblings.findIndex(r=>r.id===id)+1).find(r=>!r.clipped);
      if(!base)throw new Error('无法确定剪切底层。');
      clips.push({member,base});
    }
    const layerBounds=r=>area(r.effectBounds)?r.effectBounds:r.bounds;
    let bounds=target?layerBounds(target):source.frame;
    if(target && !area(bounds) && clips.length)bounds=layerBounds(clips[clips.length-1].base);
    for(const {base} of clips)bounds=intersection(bounds,layerBounds(base));
    bounds=intersection(bounds,{left:0,top:0,right:source.width,bottom:source.height});
    if(!area(bounds))return null;

    if(!target || (target.kind===1 && !target.group && !target.parents.length && !target.clipped && !target.hasEffects && !target.hasMask &&
        target.opacity===255 && target.fillOpacity===255 && target.blend==='normal')){
      try{const fast=await directPixels(source,target,bounds);if(fast)return fast;}catch(_){/* Use the native PNG renderer when imaging is unavailable. */}
    }
    const token='LO-preview-'+Date.now().toString(36)+'-'+(++serial);
    const temp=await storage.localFileSystem.getTemporaryFolder();
    let copyId=null,file=null;
    const assertCopy=async()=>{
      const active=await actions.current();
      if(!active || active.id!==copyId || copyId===source.id)throw new Error('预览文档已切换。');
    };
    const inCopy=async commands=>{await assertCopy();return play(commands);};
    const targetRef=id=>[layerRef(id),docRef(copyId)];
    const select=id=>({_obj:'select',_target:targetRef(id),makeVisible:false});
    const visible=(id,on)=>({_obj:on?'show':'hide',null:[layerRef(id)]});
    const noSelection=()=>({_obj:'set',_target:[selection,docRef(copyId)],to:{_enum:'ordinal',_value:'none'}});
    const smart=async id=>{
      await inCopy([select(id),{_obj:'newPlacedLayer'}]);
      const [out]=await inCopy([{_obj:'get',_target:[{_property:'layerID'},activeLayer,docRef(copyId)]}]);
      if(!Number.isInteger(out.layerID))throw new Error('未获取到预览图层。');
      return out.layerID;
    };
    try{
      if(!stillWanted() || (await actions.current()).id!==source.id)return null;
      let ownedId;
      if(typeof current.duplicate==='function'){
        const duplicate=await current.duplicate(token,!target);
        ownedId=duplicate && duplicate.id;
      }else{
        await play([{_obj:'duplicate',_target:[docRef(source.id)],name:token,...(!target?{merged:true}:{})}]);
      }
      const copy=await actions.current();
      if(!copy || copy.id===source.id || !(Number.isInteger(ownedId)?copy.id===ownedId:
        [copy.name,copy.title].some(n=>typeof n==='string' && n.split('.')[0]===token)))
        throw new Error('无法确认独立预览文档。');
      copyId=copy.id;
      if(execution && execution.hostControl && typeof execution.hostControl.registerAutoCloseDocument==='function')
        await execution.hostControl.registerAutoCloseDocument(copyId);
      if(!stillWanted())return null;
      if(target){
        const snap=await actions.snapshot(copy);
        if(original.rows.length!==snap.rows.length || original.rows.some((v,i)=>{
          const c=snap.rows[i];return v.name!==c.name || v.group!==c.group || v.depth!==c.depth || v.clipped!==c.clipped;
        }))throw new Error('图层结构发生变化。');
        const copied=id=>snap.rows[byId.get(id)].id;
        const keep=new Set(path), ops=[noSelection()];
        // Hide only sibling branches of the focus path. Group descendants retain their own visibility.
        for(const r of original.rows){
          if(keep.has(r.id)){
            if(!r.ownVisible)ops.push(visible(copied(r.id),true));
          }else if(r.ownVisible && (!r.parents.length || (keep.has(parentOf(r)) && parentOf(r)!==target.id))){
            ops.push(visible(copied(r.id),false));
          }
        }
        for(let i=0;i<ops.length;i+=128){if(!stillWanted())return null;await inCopy(ops.slice(i,i+128));}
        for(const {member,base} of clips.reverse()){
          if(!stillWanted())return null;
          const memberId=copied(member.id),baseId=copied(base.id);
          await inCopy([select(memberId),{_obj:'ungroupEvent',_target:targetRef(memberId)}]);
          if(base.background)continue;
          // Bake each object's own masks and styles before using the base alpha as a mask.
          const isolated=await smart(memberId);
          await inCopy([visible(baseId,true)]);
          const matte=await smart(baseId);
          await inCopy([
            {_obj:'set',_target:[selection,docRef(copyId)],to:{_ref:'channel',_enum:'channel',_value:'transparencyEnum'}},
            visible(matte,false),select(isolated),
            {_obj:'make',new:{_class:'channel'},at:{_ref:'channel',_enum:'channel',_value:'mask'},
              using:{_enum:'userMaskEnabled',_value:'revealSelection'}},noSelection()
          ]);
        }
      }
      if(!stillWanted())return null;
      const left=Math.floor(bounds.left),top=Math.floor(bounds.top),right=Math.ceil(bounds.right),bottom=Math.ceil(bounds.bottom);
      if(typeof copy.crop==='function'){await assertCopy();await copy.crop({left,top,right,bottom});}
      else await inCopy([{_obj:'crop',to:{_obj:'rectangle',left:px(left),top:px(top),right:px(right),bottom:px(bottom)},angle:{_unit:'angleUnit',_value:0},delete:true}]);
      const width=right-left,height=bottom-top;
      if(Math.max(width,height)>768){
        const size={_obj:'imageSize',constrainProportions:true,scaleStyles:true,interpolation:{_enum:'interpolationType',_value:'bicubicAutomatic'}};
        size[width>=height?'width':'height']=px(768);await inCopy([size]);
      }
      const [info]=await inCopy([{_obj:'get',_target:[{_property:'mode'},docRef(copyId)]}]);
      if(info.mode && !['RGBColor','grayscale','indexedColor'].includes(info.mode._value))
        await inCopy([{_obj:'convertMode',to:{_class:'RGBColorMode'},merge:false}]);
      file=await temp.createFile(token+'.png',{overwrite:false});
      if(copy.saveAs && typeof copy.saveAs.png==='function'){
        await assertCopy();
        await copy.saveAs.png(file,{},true);
      }else{
        const fileToken=storage.localFileSystem.createSessionToken(file);
        await inCopy([{_obj:'save',as:{_obj:'PNGFormat',method:{_enum:'PNGMethod',_value:'quick'},PNGInterlaceType:{_enum:'PNGInterlaceType',_value:'PNGInterlaceNone'}},
        in:{_path:fileToken,_kind:'local'},documentID:copyId,copy:true,lowerCase:true}]);
      }
      if(!stillWanted())return null;
      return pngPicture(await file.read({format:storage.formats.binary}));
    }finally{
      try{if(copyId!==null)await play([{_obj:'close',_target:[docRef(copyId)],documentID:copyId,saving:{_enum:'yesNo',_value:'no'}}]);}
      finally{if(file)await file.delete();}
    }
  }
  return (source,row,stillWanted=()=>true)=>actions.runCommand('读取预览',ctx=>render(source,row,stillWanted,ctx));
};
