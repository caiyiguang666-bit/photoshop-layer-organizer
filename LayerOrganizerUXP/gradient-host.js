'use strict';
const {extractStops,gradientCommand,supported}=require('./gradient-colors.js');
module.exports=function gradientHost(ps,storage,imaging) {
  const fs=storage.localFileSystem;
  const encodePNG=require('./quick-preview.js');
  function context() {
    const docs=Array.from(ps.app.documents), active=docs.length ? ps.app.activeDocument : null;
    return {ids:docs.map(d=>d.id),id:active&&active.id,name:active&&(active.title||active.name)||''};
  }
  function get(id) { return Array.from(ps.app.documents).find(d=>d.id===id); }
  async function play(cmd) {
    const [result]=await ps.action.batchPlay([Object.assign({_options:{dialogOptions:'dontDisplay'}},cmd)],{});
    if (!result || result._obj==='error') throw Error(result&&result.message||'Photoshop 未完成操作。');
    return result;
  }
  async function activate(id) {
    if (!get(id)) throw Error('目标文档已关闭。');
    if (ps.app.activeDocument.id!==id) await play({_obj:'select',_target:[{_ref:'document',_id:id}]});
    if (ps.app.activeDocument.id!==id) throw Error('无法定位目标文档。');
  }
  function size(doc) {
    const scale=Math.min(1,144/Math.max(doc.width,doc.height));
    return {width:Math.max(1,Math.round(doc.width*scale)),height:Math.max(1,Math.round(doc.height*scale))};
  }
  async function legacySample(doc,ctx,tempFolder) {
    const original=doc.id, duplicate=await doc.duplicate('小葵花-参考图取色',true);
    if (!duplicate || duplicate.id===original) throw Error('无法创建临时取色副本。');
    try {
      if(ctx.hostControl.registerAutoCloseDocument) await ctx.hostControl.registerAutoCloseDocument(duplicate.id);
      const sz=size(duplicate);
      if(duplicate.width!==sz.width || duplicate.height!==sz.height) await duplicate.resizeImage(sz.width,sz.height);
      if(duplicate.mode!==ps.constants.DocumentMode.RGB) await duplicate.changeMode(ps.constants.ChangeMode.RGB);
      if(duplicate.colorProfileName!=='sRGB IEC61966-2.1') {
        await duplicate.convertProfile('sRGB IEC61966-2.1',ps.constants.Intent.RELATIVECOLORIMETRIC,true,false);
      }
      if(duplicate.bitsPerChannel!==ps.constants.BitsPerChannelType.EIGHT) duplicate.bitsPerChannel=ps.constants.BitsPerChannelType.EIGHT;
      const png=await (await tempFolder()).createFile('sample-'+duplicate.id+'.png');
      try {
        await duplicate.saveAs.png(png,{},true);
        const upng=require('./gradient-libs/upng.js').default;
        const raw=await png.read({format:storage.formats.binary});
        const data=new Uint8Array(upng.toRGBA8(upng.decode(raw))[0]);
        return {stops:extractStops(data,4),thumbnail:require('./resource.js').pngPicture(raw).src};
      } finally {await png.delete();}
    } finally {await duplicate.closeWithoutSaving();}
  }
  async function sample(doc,ctx,tempFolder) {
    if (imaging && typeof imaging.getPixels==='function') {
      let imageData,bytes;
      try {
        ({imageData}=await imaging.getPixels({documentID:doc.id,targetSize:size(doc),colorSpace:'RGB',colorProfile:'sRGB IEC61966-2.1',componentSize:8,applyAlpha:false}));
        if(imageData.components===3 || imageData.components===4) {
          const components=imageData.components;
          bytes=await imageData.getData({chunky:true});
          if(bytes.length){
            const stops=extractStops(bytes,components);
            let rgba=bytes;
            if(components===3){
              rgba=new Uint8Array(imageData.width*imageData.height*4);
              for(let i=0,j=0;i<bytes.length;i+=3,j+=4){
                rgba[j]=bytes[i];rgba[j+1]=bytes[i+1];rgba[j+2]=bytes[i+2];rgba[j+3]=255;
              }
            }
            return {stops,thumbnail:encodePNG(rgba,imageData.width,imageData.height).src};
          }
        }
      } catch(e) {if(ctx.isCancelled || String(e.message).includes('全部透明')) throw e;}
      finally {if(imageData) imageData.dispose();}
    }
    return legacySample(doc,ctx,tempFolder);
  }
  // Only close files opened by this import. A reference opened by an OS drop remains a user document.
  async function generate(targetID,source,ctx,valid) {
    if(ctx.isCancelled || !valid()) throw Error('已取消生成。');
    const now=context(),target=get(targetID),entry=source.entry;
    if(!target || now.id!==(entry?targetID:source.id)) throw Error('活动文档已切换，请回到目标 PSD 后重新导入。');
    const refName=entry?entry.name:now.name;
    if(!supported(refName)) throw Error('请选择一张 PNG 或 JPEG 图片。');
    let folder,own,copy,palette;
    async function tempFolder(){
      if(!folder)folder=await (await fs.getTemporaryFolder()).createFolder('xkh-gmap-'+Date.now()+'-'+Math.random().toString(36).slice(2));
      return folder;
    }
    try {
      let doc;
      if(entry){
        // Photoshop may return an existing, edited document when the file is already open.
        // In that case sample an independent copy of the chosen on-disk file.
        const mayBeOpen=Array.from(ps.app.documents).some(d=>String(d.title||d.name||'').toLowerCase()===entry.name.toLowerCase());
        if(!mayBeOpen)doc=await ps.app.open(entry);
        if(!doc||now.ids.includes(doc.id)){
          const dir=await tempFolder();
          copy=await entry.copyTo(dir);
          if(!copy||typeof copy.delete!=='function')copy=await dir.getEntry(entry.name);
          doc=await ps.app.open(copy);
        }
        if(!doc||now.ids.includes(doc.id))throw Error('未能独立打开参考图。');
        own=doc;
        if(ctx.hostControl.registerAutoCloseDocument)await ctx.hostControl.registerAutoCloseDocument(own.id);
      }else doc=get(source.id);
      if(!doc||doc.id===targetID)throw Error('参考图与目标文档必须分别打开。');
      palette=await sample(doc,ctx,tempFolder);
    }finally{
      try{
        try{if(own&&get(own.id))await own.closeWithoutSaving();}
        finally{if(copy)await copy.delete();}
      }finally{
        try{if(folder)await folder.delete();}finally{if(get(targetID))await activate(targetID);}
      }
    }
    if(ctx.isCancelled || !valid()) throw Error('已取消生成。');
    const {stops,thumbnail}=palette;
    const name='渐变映射 · '+refName.replace(/\.[^.]+$/,'').slice(0,110);
    const ticket=await ctx.hostControl.suspendHistory({documentID:targetID,name:'从参考图生成渐变映射'});
    let layerId;
    try {
      const old=Array.from(target.activeLayers).map(layer=>layer.id);
      await play(gradientCommand(stops,name));
      const layer=target.activeLayers[0];
      if(!layer || old.includes(layer.id)) throw Error('未能核对新建调整层。');
      const desc=await play({_obj:'get',_target:[{_ref:'layer',_id:layer.id},{_ref:'document',_id:targetID}]});
      const adj=desc.adjustment && desc.adjustment[0];
      const written=adj && adj.gradient && adj.gradient.colors;
      if(!adj || adj._obj!=='gradientMapClass' || !Array.isArray(written) || written.length!==stops.length ||
         written.some((stop,i)=>Math.abs(stop.location-stops[i].at)>1)) throw Error('调整层色标未通过核对。');
      layerId=layer.id;
      await ctx.hostControl.resumeHistory(ticket,true);
    } catch(e) {await ctx.hostControl.resumeHistory(ticket,false);throw e;}
    return {stops,thumbnail,refName,name,layerId,documentName:target.title||target.name};
  }
  return {context,generate,pick:()=>fs.getFileForOpening({types:['png','jpg','jpeg'],allowMultiple:false})};
};

