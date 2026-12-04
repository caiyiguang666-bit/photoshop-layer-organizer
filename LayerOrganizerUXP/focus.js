const {isolationPlan,pngPicture}=require('./resource.js');
const {area,parentOf}=require('./model.js');

module.exports=function focusReader(ps,storage,actions,imaging){
  const quick=require('./quick-preview.js')(imaging);
  const doc=id=>({_ref:'document',_id:id}),layer=id=>({_ref:'layer',_id:id});
  const px=n=>({_unit:'pixelsUnit',_value:n});
  let serial=0;
  const token=()=>'LO-focus-'+Date.now().toString(36)+'-'+(++serial);
  async function play(commands){
    const out=await ps.action.batchPlay(commands.map(c=>Object.assign({_options:{dialogOptions:'dontDisplay'}},c)),{immediateRedraw:false});
    const e=out.find(x=>x._obj==='error');if(e)throw Error(e.message||'无法读取资源。');
    return out;
  }
  async function ensure(id){
    const active=await actions.current();
    if(!active||active.id!==id)throw Error('文档已切换。');
  }
  async function pngFile(f){
    if(f.getMetadata && (await f.getMetadata()).size>24000000)throw Error('资源太大，无法载入面板。');
    return pngPicture(await f.read({format:storage.formats.binary}),300000);
  }
  async function hidden(source,request,wanted){
    const plan=isolationPlan(source,request);if(!area(plan.bounds))return null;
    const result=await ps.core.createTemporaryDocument({documentID:source.id});
    const id=typeof result==='number'?result:result&&(result.documentID||result.id||result._id);
    if(!Number.isInteger(id)||id===source.id)throw Error('无法建立独立的后台预览。');
    let out;
    try{
      if(!wanted())return null;
      const copy=await actions.snapshot({...source,id},source.id);
      if(copy.rows.length!==source.rows.length||copy.rows.some((r,i)=>r.name!==source.rows[i].name||r.depth!==source.rows[i].depth||r.kind!==source.rows[i].kind))
        throw Error('图层结构已变化。');
      const ids=new Map(source.rows.map((r,i)=>[r.id,copy.rows[i].id]));
      const ref=k=>[layer(ids.get(k)),doc(id)],visible=(k,on)=>({_obj:on?'show':'hide',_target:ref(k)});
      const keep=new Set(plan.keep),mattes=new Set(plan.clips.map(c=>c.base.id)),changes=[];
      for(const c of plan.clips){keep.add(c.base.id);for(const p of c.base.parents)keep.add(p);}
      for(const r of source.rows){
        if(keep.has(r.id)){
          if(!r.ownVisible)changes.push(visible(r.id,true));
          if(r.artboard)changes.push({_obj:'editArtboardEvent',_target:ref(r.id),artboard:{_obj:'artboard',artboardBackgroundType:3},changeBackground:1});
          if(mattes.has(r.id)){
            if(r.group||r.hasEffects||r.clipped)throw Error('无法隔离该剪切基底。');
            changes.push({_obj:'set',_target:ref(r.id),to:{_obj:'layer',fillOpacity:{_unit:'percentUnit',_value:0},blendOptions:{_obj:'blendOptions',blendClipped:false}}});
          }
        }else if(r.ownVisible&&(!r.parents.length||keep.has(parentOf(r))))changes.push(visible(r.id,false));
      }
      for(let i=0;i<changes.length;i+=64){
        if(!wanted())return null;
        await play(changes.slice(i,i+64));
      }
      if(!wanted())return null;
      const b=plan.bounds,box={_obj:'rectangle',left:px(Math.floor(b.left)),top:px(Math.floor(b.top)),right:px(Math.ceil(b.right)),bottom:px(Math.ceil(b.bottom))};
      // Every operation addresses the owned background document, including crop, resize and save.
      await play([{_obj:'crop',_target:[doc(id)],to:box,angle:{_unit:'angleUnit',_value:0},delete:true}]);
      const width=box.right._value-box.left._value,height=box.bottom._value-box.top._value;
      if(Math.max(width,height)>512){
        const size={_obj:'imageSize',_target:[doc(id)],constrainProportions:true,scaleStyles:true};
        size[width>=height?'width':'height']=px(512);await play([size]);
      }
      if(!wanted())return null;
      const fs=storage.localFileSystem;out=await (await fs.getTemporaryFolder()).createFile(token()+'.png',{overwrite:false});
      await play([{_obj:'save',_target:[doc(id)],as:{_obj:'PNGFormat',method:{_enum:'PNGMethod',_value:'quick'}},
        in:{_path:fs.createSessionToken(out),_kind:'local'},documentID:id,copy:true,lowerCase:true}]);
      return wanted()?await pngFile(out):null;
    }finally{
      try{await ps.core.deleteTemporaryDocument({documentID:id});}finally{if(out)await out.delete();}
    }
  }
  async function exportSingle(source,row,wanted){
    const fs=storage.localFileSystem,id=source.id;
    const [s,a]=await play([{_obj:'get',_target:[{_property:'targetLayersIDs'},doc(id)]},
      {_obj:'get',_target:[{_property:'layerID'},{_ref:'layer',_enum:'ordinal',_value:'targetEnum'},doc(id)]}]);
    if(!Array.isArray(s.targetLayersIDs))throw Error('无法核对当前图层。');
    const before=s.targetLayersIDs.map(r=>r._id),active=a.layerID;
    const ordered=before.filter(k=>k!==active).concat(before.includes(active)?[active]:[]);
    const select=(k,i)=>Object.assign({_obj:'select',_target:[layer(k),doc(id)],makeVisible:false},i?{selectionModifier:{_enum:'selectionModifierType',_value:'addToSelection'}}:{});
    const restore=ordered.length?ordered.map(select):[{_obj:'selectNoLayers',_target:[{_ref:'layer',_enum:'ordinal',_value:'targetEnum'},doc(id)]}];
    const switched=before.length!==1||before[0]!==row.id;
    const folder=await (await fs.getTemporaryFolder()).createFolder(token());
    try{
      await ensure(id);if(!wanted())return null;
      const exportCmd={_obj:'exportSelectionAsFileTypePressed',_target:[layer(row.id),doc(id)],fileType:'png',quality:32,metadata:0,
        destFolder:folder.nativePath,sRGB:true,openWindow:false};
      try{await play(switched?[select(row.id,0),exportCmd,...restore]:[exportCmd]);}
      catch(e){if(switched){await ensure(id);await play(restore);}throw e;}
      for(let i=0;i<15&&wanted();i++){
        const files=(await folder.getEntries()).filter(f=>f.isFile&&/\.png$/i.test(f.name));
        if(files.length===1)return await pngFile(files[0]);
        if(files.length>1)throw Error('导出返回了多个资源。');
        await new Promise(r=>setTimeout(r,60));
      }
      if(wanted())throw Error('Photoshop 未返回图层预览。');return null;
    }finally{for(const f of await folder.getEntries())if(f.isFile)await f.delete();await folder.delete();}
  }
  return async(source,row,wanted)=>{
    const request={ids:[row.id],listed:[row.id],focus:true};
    if(!wanted())return null;
    await ensure(source.id);
    if(quick){try{const pic=await quick(source,request,wanted);if(pic||!wanted())return pic;}catch(_){}}
    return actions.runCommand('读取图层预览',async()=>{
      if(!wanted())return null;await ensure(source.id);
      if(ps.core&&ps.core.createTemporaryDocument&&ps.core.deleteTemporaryDocument){
        try{return await hidden(source,request,wanted);}catch(e){if(!wanted())return null;}
      }
      const chain=[row,...row.parents.map(k=>source.rows.find(r=>r.id===k))];
      if(chain.some(r=>r.clipped)||chain.slice(1).some(r=>!r.artboard&&(r.hasMask||r.hasEffects||r.opacity<255||!['normal','passThrough',undefined].includes(r.blend))))
        throw Error('宿主无法独立读取剪切或父级效果。');
      return exportSingle(source,row,wanted);
    });
  };
};