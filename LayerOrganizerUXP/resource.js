// Render checked resources on a transparent temporary copy, including on Photoshop 22.x.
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

function isolationPlan(snapshot,request){
  const ids=new Set(request.ids),listed=new Set(request.listed),keep=new Set(),wholeGroups=new Set(),parentsWithEntries=new Set();
  const index=new Map(snapshot.rows.map(row=>[row.id,row]));
  if([...ids].some(id=>!index.has(id)))throw new Error('图层列表已变化，请重新读取。');
  for(const r of snapshot.rows)if(listed.has(r.id))for(const id of r.parents)parentsWithEntries.add(id);
  const bases=new Map();
  for(const c of snapshot.containers){
    let base=null;
    for(let i=c.layers.length-1;i>=0;i--){
      const r=c.layers[i];
      if(!r.clipped)base=r;
      else if(base)bases.set(r.id,base);
    }
  }
  const layerBounds=r=>area(r.effectBounds)?r.effectBounds:r.bounds;
  let bounds=null;
  for(const r of snapshot.rows){
    const explicit=ids.has(r.id),inherited=wholeGroups.has(parentOf(r))&&r.ownVisible&&!listed.has(r.id);
    if(r.inherited || !(explicit||inherited))continue;
    if(r.group){
      if(!r.artboard && (inherited||!parentsWithEntries.has(r.id)))wholeGroups.add(r.id);
      continue;
    }
    if(r.empty)continue;
    keep.add(r.id);for(const id of r.parents)keep.add(id);
    let b=layerBounds(r);
    for(const id of [r.id,...r.parents]){
      if(!index.get(id).clipped)continue;
      const base=bases.get(id);
      if(!base)throw new Error('剪切蒙版缺少底层，请重新读取。');
      b=area(b)?intersection(b,layerBounds(base)):layerBounds(base);
      if(!area(b))break;
    }
    if(area(b))bounds=bounds?{left:Math.min(bounds.left,b.left),top:Math.min(bounds.top,b.top),
      right:Math.max(bounds.right,b.right),bottom:Math.max(bounds.bottom,b.bottom)}:b;
  }
  const clips=snapshot.rows.filter(r=>keep.has(r.id)&&r.clipped&&!keep.has(bases.get(r.id).id))
    .map(member=>({member,base:bases.get(member.id)})).sort((a,b)=>b.member.depth-a.member.depth);
  return {keep,bounds,clips};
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

  async function render(source,request,stillWanted,execution){
    if(!request || !request.ids.length || !stillWanted())return null;
    const current=await actions.current();
    if(!current || current.id!==source.id)return null;
    const original=await actions.snapshot(current);
    const plan=isolationPlan(original,request);
    const byId=new Map(original.rows.map((r,i)=>[r.id,i]));
    const hasBoards=original.rows.some(r=>r.artboard);
    const bounds=hasBoards?plan.bounds:intersection(plan.bounds,{left:0,top:0,right:source.width,bottom:source.height});
    if(!area(bounds))return null;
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
        const duplicate=await current.duplicate(token,false);
        ownedId=duplicate && duplicate.id;
      }else{
        await play([{_obj:'duplicate',_target:[docRef(source.id)],name:token}]);
      }
      const copy=await actions.current();
      if(!copy || copy.id===source.id || !(Number.isInteger(ownedId)?copy.id===ownedId:
        [copy.name,copy.title].some(n=>typeof n==='string' && n.split('.')[0]===token)))
        throw new Error('无法确认独立预览文档。');
      copyId=copy.id;
      if(execution && execution.hostControl && typeof execution.hostControl.registerAutoCloseDocument==='function')
        await execution.hostControl.registerAutoCloseDocument(copyId);
      if(!stillWanted())return null;
      const snap=await actions.snapshot(copy);
      if(original.rows.length!==snap.rows.length || original.rows.some((v,i)=>{
        const c=snap.rows[i];return v.name!==c.name || v.group!==c.group || v.depth!==c.depth || v.clipped!==c.clipped;
      }))throw new Error('图层结构发生变化。');
      const copied=id=>snap.rows[byId.get(id)].id;
      const ops=[noSelection()];
      for(const r of original.rows){
        if(plan.keep.has(r.id)){
          if(!r.ownVisible)ops.push(visible(copied(r.id),true));
          if(r.artboard)ops.push({_obj:'editArtboardEvent',_target:targetRef(copied(r.id)),
            artboard:{_obj:'artboard',artboardBackgroundType:3},changeBackground:1});
        }else if(r.ownVisible && (!r.parents.length || plan.keep.has(parentOf(r))))ops.push(visible(copied(r.id),false));
      }
      for(let i=0;i<ops.length;i+=128){if(!stillWanted())return null;await inCopy(ops.slice(i,i+128));}
      const mattes=new Map();
      for(const {member,base} of plan.clips){
        if(!stillWanted())return null;
        const memberId=copied(member.id),baseId=copied(base.id);
        await inCopy([select(memberId),{_obj:'ungroupEvent',_target:targetRef(memberId)}]);
        if(base.background)continue;
        const isolated=await smart(memberId);
        let matte=mattes.get(base.id);
        if(!matte){
          await inCopy([visible(baseId,true)]);
          matte=await smart(baseId);mattes.set(base.id,matte);
        }else await inCopy([visible(matte,true),select(matte)]);
        await inCopy([
          {_obj:'set',_target:[selection,docRef(copyId)],to:{_ref:'channel',_enum:'channel',_value:'transparencyEnum'}},
          visible(matte,false),select(isolated),
          {_obj:'make',new:{_class:'channel'},at:{_ref:'channel',_enum:'channel',_value:'mask'},
            using:{_enum:'userMaskEnabled',_value:'revealSelection'}},noSelection()
        ]);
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
  return (source,request,stillWanted=()=>true)=>actions.runCommand('读取预览',ctx=>render(source,request,stillWanted,ctx));
};

module.exports.isolationPlan=isolationPlan;
