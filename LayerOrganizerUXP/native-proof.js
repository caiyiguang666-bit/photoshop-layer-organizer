// The caller enters a modal scope. All visibility and canvas commands target the disposable copy.
const {pngPicture}=require('./resource.js');

module.exports=async function nativeProof(ps,actions,storage,ctx,source,rows,box,width,height,readPixels,wanted,cleanComposite=false){
  const original=ps.app.activeDocument;
  if(!ctx||!original||original.id!==source.id||typeof original.duplicate!=='function')
    throw Error('当前宿主无法在临时副本中核对原样式。');
  const selected=new Set(rows.map(r=>r.id)),keep=new Set(selected);
  for(const r of rows)for(const p of r.parents)keep.add(p);
  const bases=new Map();
  for(const r of source.rows.slice().reverse()){
    const p=r.parents[r.parents.length-1];
    if(r.clipped&&keep.has(r.id)&&!keep.has(bases.get(p)))throw Error('请同时勾选剪切基底，再核对原样式。');
    if(!r.clipped)bases.set(p,r.id);
  }
  if(!wanted())return null;
  if(!readPixels&&(source.frame.alphaAt||source.rows.some(r=>r.artboard&&keep.has(r.id))))
    throw Error('此选区或画板需要支持像素读取的 Photoshop。');
  const tmp=await original.duplicate('小葵花-原样式核对',cleanComposite);
  if(!tmp||tmp.id===source.id)throw Error('未取得独立的核对副本。');
  const target={_ref:'document',_id:tmp.id};
  async function play(commands){
    if(ps.app.activeDocument.id!==tmp.id)throw Error('预览副本已切换。');
    const result=await ps.action.batchPlay(commands.map(c=>({...c,_options:{dialogOptions:'dontDisplay'}})),{});
    const err=result.find(r=>r._obj==='error');if(err)throw Error(err.message||'无法读取原样式。');
  }
  try{
    if(ctx.hostControl.registerAutoCloseDocument)await ctx.hostControl.registerAutoCloseDocument(tmp.id);
    if(!wanted())return null;
    if(!cleanComposite){
      const snapshot=await actions.snapshot(tmp),copy=snapshot.rows;
      if(copy.length!==source.rows.length||copy.some((r,i)=>r.path!==source.rows[i].path||r.kind!==source.rows[i].kind||r.depth!==source.rows[i].depth))
        throw Error('副本的图层结构已变化，请重新框选。');
      const hide=[],show=[],boards=[];
      for(let i=0;i<copy.length;i++){
        const r=copy[i],on=keep.has(source.rows[i].id);
        if(on&&r.artboard)boards.push(r);
        if(on!==r.ownVisible)(on?show:hide).push({_ref:'layer',_id:r.id});
      }
      for(const [verb,list] of [['show',show],['hide',hide]]){
        for(let i=0;i<list.length;i+=100){
          if(!wanted())return null;
          await play(list.slice(i,i+100).map(layer=>({_obj:verb,_target:[layer,target]})));
        }
      }
      for(const board of boards){
        if(board.boardBackground===3)continue;
        await play([{_obj:'editArtboardEvent',_target:[{_ref:'layer',_id:board.id},target],
          artboard:{_obj:'artboard',artboardBackgroundType:3}}]);
      }
      const verified=await actions.snapshot(tmp);
      if(verified.rows.length!==copy.length||verified.rows.some((r,i)=>r.id!==copy[i].id||
          r.visible!==keep.has(source.rows[i].id)||(r.artboard&&r.visible&&r.boardBackground!==3)))
        throw Error('未能隔离勾选资源，请核对图层可见性。');
    }
    if(!wanted())return null;
    if(readPixels){
      const state=await actions.historyState(tmp.id);
      return {tile:await readPixels(tmp.id,state.id)};
    }
    // Merge the visible result before resizing so style sizes match the full-size image.
    if(!cleanComposite){
      await tmp.createLayer({name:'预览透明层'});
      await tmp.mergeVisibleLayers();
    }
    await tmp.crop(box);
    if(tmp.width!==width||tmp.height!==height)await tmp.resizeImage(width,height);
    const folder=await storage.localFileSystem.getTemporaryFolder();
    const file=await folder.createFile('xkh-proof-'+tmp.id+'.png',{overwrite:true});
    try{
      await tmp.saveAs.png(file,{},true);
      return {picture:pngPicture(await file.read({format:storage.formats.binary}))};
    }finally{await file.delete();}
  }finally{await tmp.closeWithoutSaving();}
};
