// Shared Action Manager adapter for Photoshop 22 (API 1) and 23+ (API 2).
function createActionHost(ps, helpers, apiVersion) {
  const { app, action, core } = ps;
  if (apiVersion !== 1 && apiVersion !== 2) throw new Error('安装包的 Photoshop API 配置无效。');
  const modern = apiVersion === 2;
  async function runCommand(name, operation) {
    if (!modern) return operation(null);
    if (!core || typeof core.executeAsModal !== 'function')
      throw new Error('当前 Photoshop 无法进入命令执行模式，请检查安装包与版本是否匹配。');
    // Adobe specifies Promise<void> for executeAsModal. Carry the operation's
    // data out of its callback explicitly, including on hosts which return void.
    let result;
    await core.executeAsModal(async context => { result=await operation(context); }, {commandName:name});
    return result;
  }
  const ordinal = { _enum: 'ordinal', _value: 'targetEnum' };
  const docRef = id => ({ _ref: 'document', _id: id });
  const layerRef = id => ({ _ref: 'layer', _id: id });
  const props = ['color','layerID','linkedLayerIDs','name','layerSection','layerKind','visible','background','group','layerLocking',
    'blendOptions','blendRange','knockout','bounds','boundsNoEffects','boundsNoMask','hasUserMask','hasVectorMask','userMaskEnabled','vectorMaskEnabled','hasFilterMask','layerEffects','layerFXVisible','mode','opacity','fillOpacity','artboardEnabled','artboard'];
  const rules = require('./model.js');
  function staleScope(message){const error=new Error(message);error.code='STALE_SCOPE';return error;}
  async function current() {
    if (!app.documents.length) return null;
    const doc = app.activeDocument;
    if (modern && Number.isInteger(doc.id)) return doc;
    const [r] = await play([{_obj:'get',_target:[{_property:'documentID'},Object.assign({_ref:'document'},ordinal)]}]);
    if (!Number.isInteger(r.documentID)) throw new Error('无法读取当前文档编号。');
    return {id:r.documentID,name:doc.title || doc.name,width:doc.width,height:doc.height};
  }
  async function checkDoc(id) {
    const doc = await current();
    if (!doc || doc.id !== id) throw staleScope('当前文档已切换，请重新确认。');
    return doc;
  }
  async function play(commands, options) {
    const out = await action.batchPlay(commands.map(c => Object.assign({_options:{dialogOptions:'dontDisplay'}}, c)), options || {});
    const failed = out.findIndex(item => item._obj === 'error');
    if (failed>=0) {
      const error=new Error(out[failed].message || 'Photoshop 无法完成操作，请重新扫描。');
      error.command=commands[failed];throw error;
    }
    return out;
  }
  function bounds(raw) {
    if (!raw) return null;
    const box = {};
    for (const key of ['left','top','right','bottom']) {
      const v = raw[key];
      box[key] = typeof v === 'number' ? v : v && v._value;
      if (!Number.isFinite(box[key])) return null;
    }
    return box;
  }
  function customBlend(d){
    const options=d.blendOptions||{},ranges=d.blendRange||options.blendRange;
    const knockout=d.knockout||options.knockout;
    if(knockout&&!['none','knockoutNone'].includes(knockout._value||knockout))return true;
    if(!ranges)return false;
    if(!Array.isArray(ranges))return true;
    return ranges.some(r=>['srcBlackMin','srcBlackMax','destBlackMin','destBlackMax'].some(k=>r[k]!=null&&r[k]!==0)||
      ['srcWhiteMin','srcWhiteMax','destWhiteMin','destWhiteMax','desaturate'].some(k=>r[k]!=null&&r[k]!==255));
  }
  function opacity(value) {
    const amount=typeof value==='number'?value:value&&value._value;
    if(!Number.isFinite(amount))return undefined;
    const byte=value&&value._unit==='percentUnit'?amount*255/100:amount;
    return Math.max(0,Math.min(255,Math.round(byte)));
  }
  function zero(raw) {
    const box = bounds(raw);
    return box && box.left <= box.right && box.top <= box.bottom && (box.left === box.right || box.top === box.bottom);
  }
  async function documentPath(doc){
    let path;
    try{path=app.activeDocument.path;}catch(_){}
    if(typeof path==='string'&&/[\\/]/.test(path)&&/\.(psd|psb)$/i.test(path))return path;
    try{const [v]=await play([{_obj:'get',_target:[{_property:'fileReference'},docRef(doc.id)]}]);
      const f=v.fileReference;return (typeof f==='string'?f:f&&f._path)||null;
    }catch(_){return null;}
  }
  async function completeBounds(list, docId) {
    // Some hosts omit geometry from multiGet even though the layer's own descriptor has it.
    const missing=list.filter(d=>d.layerSection?._value==='layerSectionContent'&&Number.isInteger(d.layerID)&&
      (d.layerKind==null||d.layerKind===1&&![d.bounds,d.boundsNoEffects,d.boundsNoMask].some(b=>bounds(b))));
    for(let i=0;i<missing.length;i+=32){
      const chunk=missing.slice(i,i+32);
      let full;
      try{
        full=await action.batchPlay(chunk.map(d=>({_obj:'get',_target:[layerRef(d.layerID),docRef(docId)],
          _options:{dialogOptions:'dontDisplay'}})),{continueOnError:true});
      }catch(_){continue;}
      chunk.forEach((d,j)=>{
        const layer=full[j];
        if(!layer||layer.layerID!==d.layerID||layer._obj==='error')return;
        for(const k of ['layerKind','bounds','boundsNoEffects','boundsNoMask']){
          if(layer[k]!=null)d[k]=layer[k];
        }
      });
    }
  }
  async function snapshot(doc,owner=doc.id) {
    await checkDoc(owner);
    const target = docRef(doc.id);
    const [bg] = await play([{ _obj: 'get', _target: [{_property:'hasBackgroundLayer'}, target] }]);
    const [all, selected={targetLayersIDs:[]}] = await play([
      {_obj:'multiGet',_target:{_ref:[target]},extendedReference:[props,{_obj:'layer',index:bg.hasBackgroundLayer ? 0 : 1,count:-1}],
        options:{failOnMissingProperty:false,failOnMissingElement:false}},
      ...(owner===doc.id?[{_obj:'get',_target:[{_property:'targetLayersIDs'},target]}]:[])
    ]);
    await checkDoc(owner);
    if (!Array.isArray(all.list) || !Array.isArray(selected.targetLayersIDs)) throw new Error('无法读取 Photoshop 图层列表。');
    await completeBounds(all.list,doc.id);
    await checkDoc(owner);
    const root = {parent:null,layers:[],hidden:false,locked:false,unsafe:false,path:[],parents:[]};
    const containers = [root], stack = [root], rows = [];
    for (const d of all.list.slice().reverse()) {
      const section = d.layerSection && d.layerSection._value;
      if (section === 'layerSectionEnd') {
        if (stack.length < 2) throw new Error('图层组结构已变化，请重新扫描。');
        stack.pop(); continue;
      }
      const folder = section === 'layerSectionStart', parent = stack[stack.length-1];
      if ((!folder && section !== 'layerSectionContent') || !Number.isInteger(d.layerID)) throw new Error('无法识别图层结构。');
      const locks = d.layerLocking || {};
      const transparencyLocked=locks.protectTransparency===true;
      const selfLocked=Object.keys(locks).some(k=>!['protectNone','protectArtboardAutonest','protectTransparency'].includes(k)&&locks[k]===true);
      const path = parent.path.concat([d.name]);
      const clipped = d.group === true, previous = parent.layers[parent.layers.length-1];
      const clipChain = clipped || !!(previous && previous.clipped);
      const visible = d.visible === true && !parent.hidden;
      const locked = selfLocked || parent.locked;
      // An empty effects descriptor can contain just its type, scale and master switch.
      const effects = d.layerEffects;
      const hasEffects = !!effects && Object.keys(effects).some(key =>
        !['_obj','scale','masterFXSwitch','_class'].includes(key) &&
        (Array.isArray(effects[key]) ? effects[key].length > 0 : !!effects[key]));
      const pixelBounds = [d.bounds,d.boundsNoEffects,d.boundsNoMask].filter(v=>bounds(v));
      const blankPixels = !folder && d.layerKind===1 && pixelBounds.length>0 && pixelBounds.every(zero);
      const record = {id:d.layerID,name:d.name,color:d.color&&d.color._value||'none',path:path.join(' / '),parents:parent.parents,depth:stack.length-1,
        artboardBounds:bounds(d.artboard && d.artboard.artboardRect),artboard:folder&&!!(d.artboardEnabled||d.artboard&&d.artboard.artboardRect),group:folder,selfLocked,transparencyLocked,fullyLocked:locks.protectAll === true,inherited:parent.locked,locked,visible,ownVisible:d.visible===true,
        fullBounds:bounds(d.boundsNoMask),userMask:!!d.hasUserMask,vectorMask:!!d.hasVectorMask,userMaskEnabled:d.userMaskEnabled,vectorMaskEnabled:d.vectorMaskEnabled,filterMask:!!d.hasFilterMask,
        advancedBlend:customBlend(d),effects,fxVisible:d.layerFXVisible!==false,appearanceKey:JSON.stringify(effects||null),kind:d.layerKind,hasEffects,hasMask:!!(d.hasUserMask||d.hasVectorMask||d.hasFilterMask),
        opacity:opacity(d.opacity),fillOpacity:opacity(d.fillOpacity),blend:d.mode && d.mode._value,
        links:Array.isArray(d.linkedLayerIDs)?d.linkedLayerIDs:[],linked:!!(d.linkedLayerIDs&&d.linkedLayerIDs.length),clipped,background:!!d.background,bounds:bounds(d.boundsNoEffects || d.bounds),effectBounds:bounds(d.bounds),
        boardBackground:d.artboard&&d.artboard.artboardBackgroundType,
        blankPixels,unknownPixels:!folder&&d.layerKind===1&&!blankPixels&&
          !pixelBounds.some(b=>rules.area(bounds(b))>0),
        empty:blankPixels && visible && !locked && !transparencyLocked && !parent.unsafe && !(d.linkedLayerIDs&&d.linkedLayerIDs.length) && !clipChain && !d.background &&
          !d.hasUserMask && !d.hasVectorMask && !d.hasFilterMask && !hasEffects};
      parent.layers.push(record); rows.push(record);
      if (folder) {
        const nested = {parent:record.id,layers:[],locked,hidden:!visible,unsafe:parent.unsafe || clipChain || record.hasMask || record.hasEffects || record.linked,
          path,parents:parent.parents.concat(record.id)};
        stack.push(nested); containers.push(nested);
      }
    }
    if (stack.length !== 1) throw new Error('图层组结构已变化，请重新扫描。');
    return {id:doc.id,name:doc.name,filePath:await documentPath(doc),width:doc.width,height:doc.height,hostMajor:parseInt(app.version,10)||0,containers,rows,
      selected:selected.targetLayersIDs.map(r=>r._id)};
  }
  const selectable = row => !row.locked && !row.background;
  const select = (ids, docId, append = false) => ids.map((id,i) => Object.assign({_obj:'select',_target:[layerRef(id),docRef(docId)],makeVisible:false},
    i || append ? {selectionModifier:{_enum:'selectionModifierType',_value:'addToSelection'}} : {}));
  async function historyState(id){
    for(const t of [[{_ref:'historyState',_enum:'ordinal',_value:'targetEnum'},docRef(id)],[{_ref:'historyState',_property:'currentHistoryState'},docRef(id)]]){
      try{const [r]=await play([{_obj:'get',_target:t}]);const state=r.currentHistoryState||r;
        const key=state.ID||state.historyStateID||state._id;if(Number.isInteger(key))return {id:key,name:state.name};}catch(_){}
    }
    throw Error('Photoshop 未返回当前历史记录。');
  }
  // A write plan produces one command batch so API 1 can also make a single undo step.
  async function edit(id, name, build) {
    async function run(ctx) {
      const doc = await checkDoc(id), before = await snapshot(doc);
      const plan = await build(before,doc,ctx);
      if (!plan.apply && !plan.commands.length) return plan.result;
      let ticket, prior, attempted = false;
      if (ctx) ticket = await ctx.hostControl.suspendHistory({documentID:id,name});
      if (!ctx) {
        prior=(await historyState(id)).id;
      }
      try {
        await checkDoc(id); attempted = true;
        if(plan.apply)await plan.apply();
        else {const out=await play(plan.commands,!ctx?{historyStateInfo:{name,target:docRef(id)},continueOnError:false}:{});if(plan.observe)plan.observe(out);}
        const result = plan.verify ? await plan.verify(await snapshot(await checkDoc(id))) : plan.result;
        if (ticket !== undefined) await ctx.hostControl.resumeHistory(ticket,true);
        return result;
      } catch (error) {
        if (ticket !== undefined) await ctx.hostControl.resumeHistory(ticket,false);
        else if (prior && attempted && ((await current()) || {}).id === id) {
          const state=await historyState(id);
          if(state.id!==prior)await play([{_obj:'select',_target:[{_ref:'historyState',_id:prior},docRef(id)]}]);

        }
        throw error;
      }
    }
    return runCommand(name,run);
  }
  // Old hosts may omit the solid flag. Remember an actual, unfeathered Replace
  // Rectangle notification only while the same document history state is current.
  let observedRectangle=null, observation=0;
  async function observeMarquee(event,d){
    const refs=Array.isArray(d&&d._target)?d._target:[d&&d._target];
    if(!refs.some(r=>r&&r._ref==='channel'&&r._property==='selection'))return;
    const epoch=++observation;observedRectangle=null;
    if(helpers.marqueeChanged)helpers.marqueeChanged();
    if(helpers.imaging&&typeof helpers.imaging.getSelection==='function')return;
    const shape=d.to;
    if(event!=='set'||!shape||shape._obj!=='rectangle'||d.selectionModifier||d.by||
      (d.feather&&Number(d.feather._value||d.feather)>0)||(shape.feather&&Number(shape.feather._value||shape.feather)>0))return;
    const box=bounds(shape);
    if(!rules.area(box))return;
    try{
      const currentDoc=await current();if(!currentDoc)return;
      const declared=refs.find(r=>r&&r._ref==='document');
      if(declared&&declared._id!==undefined&&declared._id!==currentDoc.id)return;
      const state=await historyState(currentDoc.id);
      if(epoch===observation)observedRectangle={doc:currentDoc.id,state:state.id,box};
    }catch(_){}
  }
  if(action&&typeof action.addNotificationListener==='function'){
    const events=['set','addTo','subtractFrom','intersectWith'];
    Promise.resolve().then(()=>action.addNotificationListener(events,observeMarquee))
      .catch(()=>Promise.resolve().then(()=>action.addNotificationListener(events.map(event=>({event})),observeMarquee)).catch(()=>{}));
  }
  async function selectionDescriptor(doc) {
    const active = await checkDoc(doc.id);
    if (modern) {
      try {
        if (active.selection) {
          const native = active.selection.bounds;
          if (native === null) return null;
          const result = bounds(native);
          if (result && typeof active.selection.solid==='boolean') return {box:result,solid:active.selection.solid};
        }
      } catch (_) { /* Earlier Photoshop versions only expose the Action Manager property. */ }
    }
    let lastError, unavailable=0;
    for (const target of [docRef(doc.id), Object.assign({_ref:'document'},ordinal)]) {
      await checkDoc(doc.id);
      try {
        const [result] = await action.batchPlay([{_obj:'get',_target:[{_property:'selection'},target],_options:{dialogOptions:'dontDisplay'}}],{});
        await checkDoc(doc.id);
        if (result._obj === 'error') {
          if (result.result === -25920) {unavailable++;continue;}
          throw new Error(result.message || '读取选区失败。');
        }
        if (result.selection === null) return null;
        const box = bounds(result.selection) || bounds(result.bounds) || bounds(result);
        if (box) return {box,solid:result.selection && result.selection.solid};
        if (result.selection === undefined && !Object.keys(result).length) return null;
        throw new Error('Photoshop 返回的选区边界格式无法识别。');
      } catch (error) { lastError=error; }
    }
    if (unavailable===2) return null;
    throw lastError || new Error('无法读取选区。');
  }
  async function marqueeStamp(doc){
    const desc=await selectionDescriptor(doc);
    return desc?[observation,rules.rectKey(desc.box),desc.solid].join('|'):'none';
  }
  async function selectionBounds(doc,snap,ctx) {
    const desc=await selectionDescriptor(doc);
    if(!desc)return null;
    let imaging=helpers.imaging;
    if(!imaging)try{imaging=ps.imaging||ps.imaging_beta;}catch(_){}
    if(imaging&&typeof imaging.getSelection==='function'){
      // Ask for the selection itself (no source rectangle) to resolve a ruler/artboard
      // origin in document pixel coordinates without allocating a full-size mask.
      let sample;
      try{
        sample=await imaging.getSelection({documentID:doc.id,targetSize:{width:1,height:1}});
        const b=bounds(sample.sourceBounds),m=Math.pow(2,sample.level||0);
        if(b&&rules.area(b)){
          const real={left:b.left*m,top:b.top*m,right:b.right*m,bottom:b.bottom*m};
          if(real.right-real.left===desc.box.right-desc.box.left&&real.bottom-real.top===desc.box.bottom-desc.box.top)desc.box=real;
          else desc.solid=false;
        }
      }catch(_){}finally{if(sample&&sample.imageData)sample.imageData.dispose();}
    }
    await checkDoc(doc.id);
    if(desc.solid===true)return desc.box;
    const snapshotData=snap||await snapshot(doc);
    const measure=require('./selection.js');
    const request=measure.regions(snapshotData,desc.box);
    if(!request.length)return Object.assign({},desc.box,{weights:new Map(),maskKey:'empty'});
    if(!imaging||typeof imaging.getSelection!=='function'){
      const observed=observedRectangle;
      if(desc.solid!==false&&observed&&observed.doc===doc.id&&rules.sameFrame(observed.box,desc.box)){
        const state=await historyState(doc.id);
        if(observedRectangle===observed&&state.id===observed.state)return desc.box;
      }
      // Some hosts expose the native selection as a readable channel. Its count of
      // fully selected pixels proves a solid rectangle when it equals the bounding area.
      try{
        const [mask]=await play([{_obj:'get',_target:[{_property:'histogram'},{_ref:'channel',_property:'selection'},docRef(doc.id)]}]);
        if(mask.histogram&&mask.histogram.length===256&&mask.histogram[255]===rules.area(desc.box)&&desc.solid!==false)
          return desc.box;
      }catch(_){}
      throw Error('此版本无法只读核对选区形状。可在面板打开时用矩形选框工具重新拖选。');
    }
    const measured=await measure.readFrame(imaging,doc.id,request,desc.box);
    await checkDoc(doc.id);
    return measured;
  }
  async function frameVisibility(doc,data,ctx){
    data.frame=await selectionBounds(doc,data,ctx);
    let imaging=helpers.imaging;
    if(!imaging)try{imaging=ps.imaging||ps.imaging_beta;}catch(_){}
    data.visibility=await require('./visibility.js').inspect(data,imaging,ctx);
  }
  // Keep one host scope for the entire scan, including all asynchronous mask reads.
  // Write operations already have their own scope and call selectionBounds directly.
  function readFrame(doc){
    return runCommand('读取画布框选',async ctx=>{
      const stamp=await marqueeStamp(doc);
      let sampledHistory;
      try{sampledHistory=(await historyState(doc.id)).id;}catch(_){/* Per-layer reads remain available. */}
      const fresh=await snapshot(doc);
      await frameVisibility(doc,fresh,ctx);
      if(ctx&&ctx.isCancelled)throw Error('已取消读取画布框选。');
      fresh.marqueeStamp=await marqueeStamp(doc);
      if(stamp!==fresh.marqueeStamp)return null;
      if(sampledHistory!==undefined){
        const after=(await historyState(doc.id)).id;
        if(after!==sampledHistory)return null;
        fresh.historyStateID=after;
      }
      try{fresh.activeID=await activeLayerID(doc.id);}catch(_){fresh.activeID=null;}
      return fresh;
    });
  }
  async function selectAllIds(docId, ids) {
    // Start a fresh selection once. Every later batch appends to that selection.
    const size = 128;
    for (let start = 0; start < ids.length; start += size) {
      await checkDoc(docId);
      await play(select(ids.slice(start, start + size), docId, start > 0));
    }
  }

  async function validateScope(doc, snapshot, requested, shownFrame, manualPending, ctx, allowFolders=false) {
    await frameVisibility(doc,snapshot,ctx);
    if (!rules.sameFrame(snapshot.frame,shownFrame))
      throw staleScope('画布选区已变化，请核对新结果后重试。');
    const approved = new Set(manualPending);
    const allowed = new Set(rules.readRows(snapshot)
      .filter(row=>(!row.disabled||allowFolders&&row.group&&!row.artboard&&!row.locked)&&(!row.pending||approved.has(row.id))).map(row=>row.id));
    if (!requested.length || requested.some(id=>!allowed.has(id)))
      throw staleScope('图层清单已变化，请核对图层和锁定状态后重试。');
  }
  async function pick(id, ids, shownFrame, manualPending) {
    async function run(ctx) {
      const doc = await checkDoc(id);
      const before = await snapshot(doc);
      await validateScope(doc,before,ids,shownFrame,manualPending,ctx);
      try {
        await selectAllIds(id, ids);
        const [result] = await play([{_obj:'get',_target:[{_property:'targetLayersIDs'},docRef(id)]}]);
        const actual = new Set(result.targetLayersIDs.map(ref => ref._id));
        if (actual.size !== ids.length || ids.some(k => !actual.has(k))) throw new Error('Photoshop 返回的选中图层与清单不一致。');
      } catch (error) {
        if (((await current()) || {}).id === id) {
          if (before.selected.length) await selectAllIds(id, before.selected);
          else await play([{_obj:'selectNoLayers',_target:[Object.assign({_ref:'layer'},ordinal),docRef(id)]}]);
        }
        throw error;
      }
      return ids.length;
    }
    return runCommand('选中图层',run);
  }
  function setName(id,name,docId) { return {_obj:'set',_target:[layerRef(id),docRef(docId)],to:{_obj:'layer',name}}; }
  function rename(id,rows,unique,frame,approvedPending) {
    return edit(id,unique?'批量重命名图层':'修改图层名称',async (before,doc,ctx)=>{
      const ids=rows.map(r=>r.id);
      // An inline edit is allowed on a pending clipping layer even when its checkbox is off.
      await validateScope(doc,before,ids,frame,unique?approvedPending:ids,ctx,!unique);
      const index=new Map(before.rows.map(r=>[r.id,r]));
      if (new Set(ids).size!==ids.length || rows.some(r=>{
        const live=index.get(r.id);return !live || !selectable(live) || live.name!==r.name;
      })) {
        const error=new Error('图层名称或锁定状态已变化，请重新读取。');
        error.code='STALE_NAMES';throw error;
      }
      const changed = rows.filter(r=>r.nextName!==r.name);
      const names = new Map(changed.map(r=>[r.id,r.nextName]));
      const counts = new Map();
      for (const r of before.rows) {
        const key=(names.get(r.id)||r.name).toLowerCase();
        counts.set(key,(counts.get(key)||0)+1);
      }
      for (const r of changed) {
        if (!r.nextName.trim() || /[\u0000-\u001f\u007f]/.test(r.nextName) || (unique && counts.get(r.nextName.toLowerCase())>1))
          throw new Error('名称无效或已被占用，请检查命名预览。');
      }
      return {commands:changed.map(r=>setName(r.id,r.nextName,before.id)),result:0,verify(after) {
        if (changed.some(r=>!after.rows.some(a=>a.id===r.id && a.name===r.nextName))) throw new Error('Photoshop 未接受新名称。');
        return changed.length;
      }};
    });
  }
  function clipBaseMap(snapshot) {
    const bases=new Map();
    for(const container of snapshot.containers){
      let base=null;
      for(const row of container.layers.slice().reverse()){
        if(row.clipped)bases.set(row.id,base);else base=row.id;
      }
    }
    return bases;
  }

  function moveToFolder(id,layerId,folderId,frame,manualPending,expectedParent) {
    return edit(id,'移动图层到文件夹',async (before,doc,ctx)=>{
      await validateScope(doc,before,[layerId],frame,manualPending,ctx);
      const indexed=new Map(before.rows.map(r=>[r.id,r]));
      const layer=indexed.get(layerId),folder=indexed.get(folderId);
      if(!layer||layer.group||!selectable(layer)||!folder||!folder.group||folder.artboard||folder.locked)
        throw staleScope('图层或目标文件夹已变化，请重试。');
      if(rules.parentOf(layer)!==expectedParent)throw staleScope('图层已被移动，请重新核对。');
      if(expectedParent===folderId)return {commands:[],result:false};
      const board=row=>row.parents.find(k=>indexed.get(k).artboard);
      if(board(layer)!==board(folder))throw Error('不能拖到另一个画板。');
      const clips=clipBaseMap(before);
      const affected=[layer,...layer.parents.map(k=>indexed.get(k)),folder,...folder.parents.map(k=>indexed.get(k))];
      const bases=new Set(clips.values());
      if(affected.some(r=>r.linked||clips.has(r.id)||bases.has(r.id)))
        throw Error('存在剪切或链接依赖，无法单独移动此图层。');
      // Follow the known parent IDs. Only groups have a readable child collection on every host.
      const resolve=row=>{
        let list=app.activeDocument.layers;
        for(const id of row.parents){
          const parent=Array.from(list).find(item=>item.id===id);
          if(!parent)return null;
          list=parent.layers;
        }
        return Array.from(list).find(item=>item.id===row.id);
      };
      const item=resolve(layer),target=resolve(folder);
      const placement=ps.constants&&ps.constants.ElementPlacement&&ps.constants.ElementPlacement.PLACEINSIDE;
      if(!item||!target||!(placement&&typeof item.move==='function')&&typeof target.addLayers!=='function')
        throw Error('此 Photoshop 版本无法拖拽移入文件夹。');
      return {
        apply:async ()=>{
          if(placement&&typeof item.move==='function')await item.move(target,placement);
          else await target.addLayers([item]);
        },
        verify(after){
          const next=new Map(after.rows.map(r=>[r.id,r]));
          const moved=next.get(layerId);
          if(!moved||rules.parentOf(moved)!==folderId||next.size!==indexed.size||
             moved.transparencyLocked!==layer.transparencyLocked||
             after.rows.some(r=>r.id!==layerId&&(!indexed.has(r.id)||!rules.sameItems(r.parents,indexed.get(r.id).parents)))||
             !rules.sameItems(after.rows.filter(r=>r.id!==layerId).map(r=>r.id),before.rows.filter(r=>r.id!==layerId).map(r=>r.id))||
             !rules.sameItems([...clipBaseMap(after)].map(pair=>pair.join(':')),[...clips].map(pair=>pair.join(':'))))
            throw Error('Photoshop 返回的图层结构与预期不一致，移动已撤回。');
          return true;
        }
      };
    });
  }

  function lockCommand(target,on) { return {_obj:'set',_target:target,to:{_obj:'layer',layerLocking:{_obj:'layerLocking',protectAll:on}}}; }
  async function setLock(id,groupId,on){
    const target=[Object.assign({_ref:'layer'},ordinal),docRef(id)];
    // Older hosts accept a set descriptor for an inactive group but leave the
    // group unchanged. Make it the sole target, then restore PS's selection.
    async function attempt(useApply){
      let previous;
      try{return await edit(id,'锁定或解锁文件夹',async before=>{
        const group=before.rows.find(r=>r.id===groupId);
        if(!group||!group.group||group.inherited||(group.selfLocked&&!group.fullyLocked))throw Error('文件夹已变化或有其他锁定，请在图层面板中检查。');
        if(group.fullyLocked===on)return {commands:[]};
        const ids=before.selected.slice();
        if(ids.length>1){
          const active=await activeLayerID(id),i=ids.indexOf(active);
          if(i>=0)ids.push(ids.splice(i,1)[0]);
        }
        previous=ids;
        const restore=ids.length?select(ids,id):[{_obj:'selectNoLayers',_target:target}];
        const lock=useApply?{_obj:'applyLocking',_target:target,layerLocking:{_obj:'layerLocking',[on?'protectAll':'protectNone']:true}}:lockCommand(target,on);
        const alreadyActive=ids.length===1&&ids[0]===groupId;
        return {commands:alreadyActive?[lock]:[...select([groupId],id),lock,...restore],verify(after){
          if(after.selected.length!==ids.length||ids.some(k=>!after.selected.includes(k)))throw Error('未能恢复 Photoshop 原选中图层。');
          const by=new Map(after.rows.map(r=>[r.id,r]));
          for(const r of before.rows){
            const next=by.get(r.id);
            if(!next||r.id!==groupId&&(next.fullyLocked!==r.fullyLocked||next.selfLocked!==r.selfLocked))
              throw Error('其他图层的锁状态发生变化，已撤回。');
          }
          if(by.get(groupId).fullyLocked!==on){
            const error=Error('Photoshop 未确认「'+group.name+'」的锁状态。');error.code='LOCK_IGNORED';throw error;
          }
        }};
      });}catch(error){
        // Selection is a UI state and some hosts do not restore it on undo.
        if(previous)await runCommand('恢复原选中图层',async()=>{
          const active=await current();if(!active||active.id!==id)return;
          const live=await snapshot(active);
          const same=live.selected.length===previous.length&&previous.every(k=>live.selected.includes(k));
          if(same&&(previous.length<2||await activeLayerID(id)===previous[previous.length-1]))return;
          if(previous.length)await selectAllIds(id,previous);
          else await play([{_obj:'selectNoLayers',_target:target}]);
        });
        throw error;
      }
    }
    try{return await attempt(false);}
    catch(error){
      if(error.code!=='LOCK_IGNORED'&&!(error.command&&error.command.to&&error.command.to.layerLocking))throw error;
      return attempt(true);
    }
  }
  function deleteEmpty(id,rows,shownFrame) {
    return edit(id,'删除勾选的空白图层', async (before,doc,ctx) => {
      await frameVisibility(doc,before,ctx);
      if (!rules.sameFrame(before.frame,shownFrame)) throw new Error('画布选区已变化，请重新读取。');
      const live=new Map(rules.relatedEmpties(before,rules.readRows(before)).map(r=>[r.id,r]));
      for (const row of rows) {
        const r=live.get(row.id);
        if (!r || r.path!==row.path || !rules.sameItems(r.parents,row.parents) ||
            ['beforeId','afterId','leftHit','rightHit'].some(k=>r[k]!==row[k]))
          throw new Error('空白图层的内容、位置或关联已变化，请重新读取。');
      }
      const remove = new Set(rows.map(r=>r.id));
      const remaining = before.rows.filter(r=>!remove.has(r.id)).map(r=>r.id);
      if (!remaining.length) throw new Error('Photoshop 需要至少保留一个图层，请取消勾选一层。');
      return {commands:rows.map(r=>({_obj:'delete',_target:[layerRef(r.id),docRef(id)]})),result:0,verify(after) {
        if (!rules.sameItems(remaining,after.rows.map(r=>r.id))) throw new Error('删除结果与勾选清单不一致。');
        return rows.length;
      }};
    });
  }
  function colorCommand(refs,color){
    return {_obj:'set',_target:refs,to:{_obj:'layer',color:{_enum:'color',_value:color}}};
  }
  async function setColor(id,folderId,color,previous){
    return edit(id,'文件夹颜色标签',async before=>{
      const r=before.rows.find(r=>r.id===folderId);
      if(!r||!r.group||r.locked||r.color!==previous)throw Error('文件夹或色标已变化，请重新读取。');
      return {commands:[colorCommand([layerRef(folderId),docRef(id)],color)],verify:after=>{
        const next=after.rows.find(r=>r.id===folderId);
        if(!next||next.color!==color)throw Error('Photoshop 未确认此颜色标签。');
      }};
    });
  }
  async function group(id,requested,title,locked,context){
    const engine=require('./grouping.js');
    return edit(id,'创建分组',async(before,doc,ctx)=>{
      const name=title.trim();
      if(!name||/[\u0000-\u001f\u007f]/.test(name))throw Error('请输入有效组名。');
      await validateScope(doc,before,requested,context.frame,context.manualPending,ctx);
      const p=engine.plan(before,new Set(requested),context.mode,new Set(context.excluded||[]));
      if(p.reason)throw staleScope(p.reason);
      if(p.key!==context.shape)throw staleScope('图层位置、边界或依赖已变化，请核对后重新建组。');
      const original=new Map(before.rows.map(r=>[r.id,r])),D=docRef(id),target=Object.assign({_ref:'layer'},ordinal);
      const names=p.ids.map(k=>original.get(k).name).join('、');
      const signature=p.checkPixels?await helpers.signature(doc):null;
      if(p.checkPixels&&!signature)throw Error('无法读取「'+names+'」的画布外观，无法核对拆分后的叠放和剪切。');
      const unique='LO-group-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
      const make=(groupName,from)=>Object.assign({_obj:'make',_target:[{_ref:'layerSection'}],using:{_obj:'layerSection',name:groupName}},from?{from:target}:{});
      const activeRef=[target,D],ref=k=>[layerRef(k),D];
      const prop=(refs,values)=>({_obj:'set',_target:refs,to:Object.assign({_obj:'layer'},values)});
      const matteProps=n=>({name:n,fillOpacity:{_unit:'percentUnit',_value:0},blendOptions:{_obj:'blendOptions',blendClipped:false}});
      const px=v=>({_unit:'pixelsUnit',_value:v});
      const selection={_ref:'channel',_property:'selection'},channel={_ref:'channel',_name:unique};
      const groupMask=b=>[
        {_obj:'duplicate',_target:[selection,D],name:unique},
        {_obj:'set',_target:[selection,D],to:{_obj:'rectangle',left:px(b.left),right:px(b.right),top:px(b.top),bottom:px(b.bottom)}},
        {_obj:'make',new:{_class:'channel'},at:{_ref:'channel',_enum:'channel',_value:'mask'},using:{_enum:'userMaskEnabled',_value:'revealSelection'}},
        {_obj:'set',_target:[selection,D],to:channel},{_obj:'delete',_target:[channel,D]}];
      let result;
      const color=context.color||'none';
      const assembleSimple=()=>select(p.ids,id).concat(make(name,true),prop(activeRef,{name}),color!=='none'?[colorCommand(activeRef,color)]:[],p.mask?groupMask(p.mask):[],
        locked?[lockCommand(activeRef,true)]:[]);
      async function simple(){
        await selectAllIds(id,p.ids);
        try{await play([make(name,true)]);}
        catch(error){
          const now=await snapshot(await checkDoc(id));
          if(!rules.sameItems(now.rows.map(r=>r.id),before.rows.map(r=>r.id)))throw error;
          if(typeof app.activeDocument.createLayerGroup!=='function')throw error;
          const selection=Array.from(app.activeDocument.activeLayers);
          if(!rules.sameItems(selection.map(l=>l.id).sort((a,b)=>a-b),p.ids.slice().sort((a,b)=>a-b)))throw error;
          await app.activeDocument.createLayerGroup({name,fromLayers:selection});
        }
        const outer=await activeLayerID(id);
        if(!Number.isInteger(outer)||original.has(outer))throw Error('未取得新组 ID。');
        result={outer,copies:new Map(),mattes:new Map(),expected:new Map([[outer,p.ids]])};
      }
      function node(k){
        const walk=layers=>{
          for(const r of Array.from(layers||[])){
            if((r.id||r._id)===k)return r;
            const known=original.get(r.id||r._id);
            if(known&&!known.group)continue;
            const kind=ps.constants&&ps.constants.LayerKind;
            if(!known&&kind&&r.kind!==kind.GROUP)continue;
            const found=walk(r.layers);
            if(found)return found;
          }
        };
        const found=walk(app.activeDocument.layers);
        if(!found)throw Error('无法定位「'+(original.get(k)||{}).name+'」的图层对象。');return found;
      }
      async function nativeMove(k,destination,where){
        await checkDoc(id);const layer=node(k),dest=node(destination);
        if(typeof layer.move==='function')await layer.move(dest,where==='inside'?ps.constants.ElementPlacement.PLACEINSIDE:ps.constants.ElementPlacement.PLACEBEFORE);
        else if(where==='inside'&&typeof dest.addLayers==='function')await dest.addLayers([layer]);
        else if(where==='before'&&typeof layer.moveAbove==='function')await layer.moveAbove(dest);
        else throw Error('宿主无法在此位置移动「'+layer.name+'」。');
      }
      async function apply(){
        let stage='建立新组';
        try{
          if(!p.advanced)await simple();
          else{
            const ops={
              async empty(anchor){
                await selectAllIds(id,[anchor]);await play([make(unique,false)]);
                const k=await activeLayerID(id);
                if(!Number.isInteger(k)||original.has(k))throw Error('未取得空组 ID。');
                const s=await snapshot(await checkDoc(id)),c=s.containers.find(v=>v.parent===p.parent);
                if(!c||c.layers.findIndex(v=>v.id===k)+1!==c.layers.findIndex(v=>v.id===anchor)||!c.layers.some(v=>v.id===k))await nativeMove(k,anchor,'before');
                return k;
              },
              async clone(k){
                stage='复制「'+original.get(k).name+'」的外观';await checkDoc(id);
                await play([{_obj:'duplicate',_target:ref(k),name:unique+'-'+k}]);
                const copy=await activeLayerID(id);
                if(!Number.isInteger(copy)||original.has(copy))throw Error('宿主未返回独立副本。');return copy;
              },
              async children(k){const s=await snapshot(await checkDoc(id));const c=s.containers.find(v=>v.parent===k);if(!c)throw Error('副本不是文件夹。');return c.layers.map(r=>r.id);},
              async remove(k){if(original.has(k))throw Error('不能清理原图层。');await play([{_obj:'delete',_target:ref(k)}]);},
              rename:(k,n)=>play([setName(k,n,id)]),matte:(k,n)=>play([prop(ref(k),matteProps(n))]),
              async place(k,target,above){stage='移动「'+(original.get(k)||{name:'依赖容器'}).name+'」';await nativeMove(k,above||target,above?'before':'inside');},
              async clip(k,on){
                stage='恢复「'+(original.get(k)||{name:'文件夹'}).name+'」的剪切关系';
                const [r]=await play([{_obj:'get',_target:[{_property:'group'},...ref(k)]}]);
                if((r.group===true)!==on){await selectAllIds(id,[k]);await play([{_obj:on?'groupEvent':'ungroup',_target:ref(k)}]);}
              }
            };
            result=await engine.assemble(before,p,ops);
          }
          stage='设置组名';await selectAllIds(id,[result.outer]);await play([setName(result.outer,name,id)]);
          if(p.mask){stage='添加画布蒙版';await play(groupMask(p.mask));}
          if(color!=='none')await play([colorCommand(ref(result.outer),color)]);
          if(p.mode==='copy')await play([{_obj:'hide',null:ref(result.outer)}]);
          if(locked){stage='锁定新组';await play([lockCommand(ref(result.outer),true)]);}
        }catch(e){throw Error(stage+'失败（'+names+'）：'+(e.message||String(e)));}
      }
      let commands=[],legacy;
      if(!modern){
        if(p.advanced){legacy=engine.compile(before,p,unique,name,locked,groupMask,lockCommand,matteProps,color);commands=legacy.commands;}
        else commands=assembleSimple();
      }
      return {commands,apply:modern?apply:null,observe:legacy?out=>{result=legacy.observeResult(out);}:null,verify:async after=>{
        if(!result){
          const g=after.rows.find(r=>!original.has(r.id)&&r.group&&r.name===name);
          if(!g)throw Error('Photoshop 未返回新组。');
          const c=after.containers.find(v=>v.parent===g.id);
          if(!c)throw Error('Photoshop 未返回新组的子层。');
          result={outer:g.id,copies:new Map(),mattes:new Map(),expected:new Map([[g.id,p.ids]])};
        }
        if(after.rows.find(r=>r.id===result.outer).color!==color)throw Error('新组颜色标签与选择不符。');
        const final=engine.verify(before,after,p,result,name,locked);
        if(signature){const next=await helpers.signature(doc);
          if(!next||!rules.sameItems(signature.dimensions,next.dimensions)||!rules.sameItems(signature.data,next.data))
            throw Error('「'+names+'」拆分后画布内的合成发生变化，已撤回。请检查中间层的遮挡、混合与剪切关系。');
        }
        return final;
      }};
    });
  }
  async function locateGroup(id,groupId,inspectOnly=false) {
    async function locate() {
      const s=await snapshot(await checkDoc(id)), row=s.rows.find(r=>r.id===groupId && r.group && (inspectOnly||selectable(r)));
      if (!row) throw new Error('文件夹已锁定或已删除。');
      let expanded=false;
      try {
        await play(row.parents.concat(groupId).map(k=>({_obj:'set',_target:[{_property:'layerSectionExpanded'},layerRef(k),docRef(id)],to:true})));
        expanded=true;
      } catch (_) { /* Some versions can only select the group. */ }
      await play(select([groupId],id));
      const [actual] = await play([{_obj:'get',_target:[{_property:'targetLayersIDs'},docRef(id)]}]);
      if (!actual.targetLayersIDs || actual.targetLayersIDs.length!==1 || actual.targetLayersIDs[0]._id!==groupId)
        throw new Error('Photoshop 未确认选中新组，请重试。');
      return {name:row.name,expanded};
    }
    return runCommand('定位新组',locate);
  }
  async function activeLayerID(id){
    await checkDoc(id);
    const [r]=await play([{_obj:'get',_target:[{_property:'layerID'},Object.assign({_ref:'layer'},ordinal),docRef(id)]}]);
    return r.layerID;
  }
  const clean=require('./cleanup.js');
  function assertStamp(s,stamp){if(clean.signature(s)!==stamp)throw Error('文档结构已变化，请重新检查。');}
  async function scanClean(id){return runCommand('检查当前文档',async()=>{
    const data=await snapshot(await checkDoc(id));
    if(!data.rows.length)throw Error('Photoshop 未返回图层清单。');
    const report=clean.scan(data);
    try{
      const [r]=await play([{_obj:'get',_target:[{_property:'XMPMetadataAsUTF8'},docRef(id)]}]);
      if(typeof r.XMPMetadataAsUTF8==='string')report.metaCount=r.XMPMetadataAsUTF8.trim()?require('./metadata.js').xmlFields(r.XMPMetadataAsUTF8).known.size:0;
    }catch(_){/* The saved file can be inspected separately on earlier hosts. */}
    await checkDoc(id);return report;
  });}
  async function removeClean(id,category,ids,stamp){
    if(!['empty','folders'].includes(category)||!ids.length)throw Error('请选择清洁项。');
    return edit(id,'清洁空图层或文件夹',async before=>{
      assertStamp(before,stamp);
      const allowed=new Set(clean.scan(before)[category].map(r=>r.id));
      if(ids.some(k=>!allowed.has(k))||new Set(ids).size!==ids.length)throw Error('候选已变化，请重新检查。');
      const removed=new Set(ids);if(removed.size===before.rows.length)throw Error('至少保留一个图层。');
      return {commands:ids.map(k=>({_obj:'delete',_target:[layerRef(k),docRef(id)]})),verify:after=>{
        if(clean.signature({rows:before.rows.filter(r=>!removed.has(r.id))})!==clean.signature(after))throw Error('删除结果与确认列表不符。');
        return ids.length;
      }};
    });
  }
  function equalImage(a,b){return !!a&&!!b&&rules.sameItems(a.dimensions,b.dimensions)&&rules.sameItems(a.data,b.data);}
  async function moveNested(doc,before,k){
    const {outer,inner}=clean.inspectNested(before,k);
    const target=id=>[layerRef(id),docRef(doc.id)];
    const layers=new Map(),groups=new Set(before.rows.filter(r=>r.group).map(r=>r.id));
    function walk(list){for(const l of list){layers.set(l.id,l);if(groups.has(l.id))walk(l.layers);}}
    walk(doc.layers);
    const l=layers.get(inner.id),o=layers.get(outer.id);
    if(!l||!o||typeof l.move!=='function')throw Error('宿主无法整体移动原子组。');
    await l.move(o,ps.constants.ElementPlacement.PLACEBEFORE);
    const between=await snapshot(await checkDoc(doc.id)),old=between.containers.find(v=>v.parent===outer.id);
    const moved=between.rows.find(v=>v.id===inner.id);
    if(!old||old.layers.length||!moved||rules.parentOf(moved)!==rules.parentOf(outer))throw Error('外组非空或内组位置异常。');
    await play([{_obj:'delete',_target:target(outer.id)}]);
    clean.verifyMove(before,await snapshot(await checkDoc(doc.id)),k);
  }
  let proven=null;
  async function trialNested(id,k,stamp){
    return runCommand('在临时副本核对嵌套',async ctx=>{
      const doc=await checkDoc(id),s=await snapshot(doc);assertStamp(s,stamp);clean.inspectNested(s,k);
      if(!ctx||typeof doc.duplicate!=='function'||!helpers.signature)throw Error('此版本无法在副本中核对并原子撤销。');
      let historyID;
      try{historyID=(await historyState(id)).id;}catch(_){/* Hosts without a history ID must run the trial again. */}
      if(proven&&Number.isInteger(historyID)&&proven.historyID===historyID&&
         proven.id===id&&proven.k===k&&proven.stamp===stamp)return true;
      proven=null;
      const position=s.rows.findIndex(r=>r.id===k);let verifiedImage;
      const tmp=await doc.duplicate('小葵花-嵌套核对');
      if(!tmp||tmp.id===id)throw Error('未取得独立副本。');
      try{
        if(ctx.hostControl.registerAutoCloseDocument)await ctx.hostControl.registerAutoCloseDocument(tmp.id);
        const base=await snapshot(await checkDoc(tmp.id)),row=base.rows[position];
        if(!row||row.path!==s.rows[position].path||base.rows.length!==s.rows.length)throw Error('副本结构与原件不一致。');
        const prior=await helpers.signature(tmp);if(!prior)throw Error('无法读取完整画布。');
        verifiedImage=prior;await moveNested(tmp,base,row.id);
        if(!equalImage(prior,await helpers.signature(tmp)))throw Error('预演前后画布不一致。');
      }finally{await tmp.closeWithoutSaving();}
      assertStamp(await snapshot(await checkDoc(id)),stamp);proven={id,k,stamp,historyID,image:verifiedImage};return true;
    });
  }
  async function applyNested(id,k,stamp){
    if(!modern)throw Error('此版本仅支持检查。');
    return edit(id,'精简已核对的嵌套',async (before,doc)=>{
      assertStamp(before,stamp);clean.inspectNested(before,k);
      const trial=proven;proven=null;
      if(!trial||trial.id!==id||trial.k!==k||trial.stamp!==stamp)throw Error('请重新进行临时副本核对。');
      const image=await helpers.signature(doc);if(!equalImage(image,trial.image))throw Error('原件画面与预演时不同，请重新核对。');
      return {apply:()=>moveNested(doc,before,k),verify:async after=>{
        clean.verifyMove(before,after,k);if(!equalImage(image,await helpers.signature(doc)))throw Error('画布复核失败，已撤回。');return true;
      }};
    });
  }
  return {runCommand,current,documentPath,scanClean,removeClean,trialNested,applyNested,snapshot,activeLayerID,historyState,marqueeStamp,readFrame,selectionBounds,rename,moveToFolder,group,pick,setLock,setColor,deleteEmpty,locateGroup};
}
module.exports = createActionHost;
