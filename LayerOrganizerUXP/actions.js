// Shared Action Manager adapter for Photoshop 22 (API 1) and 23+ (API 2).
function createActionHost(ps, helpers, apiVersion) {
  const { app, action, core } = ps;
  if (apiVersion !== 1 && apiVersion !== 2) throw new Error('安装包的 Photoshop API 配置无效。');
  const modern = apiVersion === 2;
  function runCommand(name, operation) {
    if (!modern) return operation(null);
    if (!core || typeof core.executeAsModal !== 'function')
      throw new Error('当前 Photoshop 无法进入命令执行模式，请检查安装包与版本是否匹配。');
    return core.executeAsModal(async context => await operation(context), {commandName:name});
  }
  const ordinal = { _enum: 'ordinal', _value: 'targetEnum' };
  const docRef = id => ({ _ref: 'document', _id: id });
  const layerRef = id => ({ _ref: 'layer', _id: id });
  const props = ['layerID','name','layerSection','layerKind','visible','background','group','layerLocking',
    'bounds','boundsNoEffects','boundsNoMask','hasUserMask','hasVectorMask','hasFilterMask','layerEffects','mode','opacity','fillOpacity','artboardEnabled','artboard'];
  const rules = require('./model.js');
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
    if (!doc || doc.id !== id) throw new Error('当前文档已切换，请重新扫描。');
    return doc;
  }
  async function play(commands, options) {
    const out = await action.batchPlay(commands, options || {});
    const err = out.find(item => item._obj === 'error');
    if (err) throw new Error(err.message || 'Photoshop 无法完成操作，请重新扫描。');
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
  function zero(raw) {
    const box = bounds(raw);
    return box && box.left === box.right && box.top === box.bottom;
  }
  async function snapshot(doc) {
    await checkDoc(doc.id);
    const target = docRef(doc.id);
    const [bg] = await play([{ _obj: 'get', _target: [{_property:'hasBackgroundLayer'}, target] }]);
    const [all, selected] = await play([
      {_obj:'multiGet',_target:{_ref:[target]},extendedReference:[props,{_obj:'layer',index:bg.hasBackgroundLayer ? 0 : 1,count:-1}],
        options:{failOnMissingProperty:false,failOnMissingElement:false}},
      {_obj:'get',_target:[{_property:'targetLayersIDs'},target]}
    ]);
    await checkDoc(doc.id);
    if (!Array.isArray(all.list) || !Array.isArray(selected.targetLayersIDs)) throw new Error('无法读取 Photoshop 图层列表。');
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
      const selfLocked = Object.keys(locks).some(k => locks[k] === true);
      const path = parent.path.concat([d.name]);
      const clipped = d.group === true, previous = parent.layers[parent.layers.length-1];
      const clipChain = clipped || !!(previous && previous.clipped);
      const visible = d.visible === true && !parent.hidden;
      const locked = selfLocked || parent.locked;
      const record = {id:d.layerID,name:d.name,path:path.join(' / '),parents:parent.parents,depth:stack.length-1,
        artboardBounds:bounds(d.artboard && d.artboard.artboardRect),artboard:!!(d.artboardEnabled||d.artboard),group:folder,selfLocked,fullyLocked:locks.protectAll === true,inherited:parent.locked,locked,visible,ownVisible:d.visible===true,
        kind:d.layerKind, hasEffects:!!d.layerEffects, hasMask:!!(d.hasUserMask||d.hasVectorMask||d.hasFilterMask),
        opacity:d.opacity,fillOpacity:d.fillOpacity,blend:d.mode && d.mode._value,
        clipped,background:!!d.background,bounds:bounds(d.boundsNoEffects || d.bounds),effectBounds:bounds(d.bounds),
        empty:!folder && d.layerKind === 1 && visible && !locked && !parent.unsafe && !clipChain && !d.background &&
          !d.hasUserMask && !d.hasVectorMask && !d.hasFilterMask && !d.layerEffects && zero(d.bounds) &&
          (!d.boundsNoMask || zero(d.boundsNoMask)) && (!d.boundsNoEffects || zero(d.boundsNoEffects))};
      parent.layers.push(record); rows.push(record);
      if (folder) {
        const nested = {parent:record.id,layers:[],locked,hidden:!visible,unsafe:parent.unsafe || clipChain,
          path,parents:parent.parents.concat(record.id)};
        stack.push(nested); containers.push(nested);
      }
    }
    if (stack.length !== 1) throw new Error('图层组结构已变化，请重新扫描。');
    return {id:doc.id,name:doc.name,width:doc.width,height:doc.height,containers,rows,
      selected:selected.targetLayersIDs.map(r=>r._id)};
  }
  const selectable = row => !row.locked && !row.background;
  const select = (ids, docId, append = false) => ids.map((id,i) => Object.assign({_obj:'select',_target:[layerRef(id),docRef(docId)],makeVisible:false},
    i || append ? {selectionModifier:{_enum:'selectionModifierType',_value:'addToSelection'}} : {}));
  // A write plan produces one command batch so API 1 can also make a single undo step.
  async function edit(id, name, build) {
    async function run(ctx) {
      const doc = await checkDoc(id), before = await snapshot(doc);
      const plan = await build(before,doc,ctx);
      if (!plan.apply && !plan.commands.length) return plan.result;
      let ticket, prior, attempted = false;
      if (ctx) ticket = await ctx.hostControl.suspendHistory({documentID:id,name});
      if (!ctx) {
        const [state] = await play([{_obj:'get',_target:[{_ref:'historyState',_property:'currentHistoryState'},docRef(id)]}]);
        prior = state.ID || state.historyStateID;
        if (!Number.isInteger(prior)) throw new Error('无法读取当前历史记录，请重新打开文档后再试。');
      }
      try {
        await checkDoc(id); attempted = true;
        if(plan.apply)await plan.apply();
        else await play(plan.commands, !ctx ? {historyStateInfo:{name,target:docRef(id)}} : {});
        const result = plan.verify ? await plan.verify(await snapshot(await checkDoc(id))) : plan.result;
        if (ticket !== undefined) await ctx.hostControl.resumeHistory(ticket,true);
        return result;
      } catch (error) {
        if (ticket !== undefined) await ctx.hostControl.resumeHistory(ticket,false);
        else if (prior && attempted && ((await current()) || {}).id === id) {
          const [state] = await play([{_obj:'get',_target:[{_ref:'historyState',_property:'currentHistoryState'},docRef(id)]}]);
          if ((state.name === name || plan.apply) && (state.ID || state.historyStateID) !== prior)
            await play([{_obj:'select',_target:[{_ref:'historyState',_id:prior},docRef(id)]}]);
        }
        throw error;
      }
    }
    return runCommand(name,run);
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
        const [result] = await action.batchPlay([{_obj:'get',_target:[{_property:'selection'},target]}],{});
        await checkDoc(doc.id);
        if (result._obj === 'error') {
          if (result.result === -25920) {unavailable++;continue;}
          throw new Error(result.message || '读取选区失败。');
        }
        if (result.selection === null) return null;
        const box = bounds(result.selection) || bounds(result.bounds) || bounds(result);
        if (box) return {box,solid:result.selection && result.selection.solid===true};
        if (result.selection === undefined && !Object.keys(result).length) return null;
        throw new Error('Photoshop 返回的选区边界格式无法识别。');
      } catch (error) { lastError=error; }
    }
    if (unavailable===2) return null;
    throw lastError || new Error('无法读取选区。');
  }
  async function selectionBounds(doc,snap,ctx) {
    const desc=await selectionDescriptor(doc);
    if(!desc || desc.solid)return desc && desc.box;
    const snapshotData=snap || await snapshot(doc);
    const measure=require('./selection.js');
    const request=measure.regions(snapshotData,desc.box);
    if(!request.length)return Object.assign({},desc.box,{weights:new Map(),maskKey:'empty'});
    let imaging;
    try{imaging=ps.imaging;}catch(_){}
    let weights;
    if(imaging && typeof imaging.getSelection==='function'){
      try{weights=await measure.pixels(imaging,doc.id,request);}catch(_){/* Try the native alpha channel. */}
    }
    if(!weights){
      const legacy=scope=>measure.histograms(doc.id,request,scope,play,checkDoc);
      weights=ctx!==undefined ? await legacy(ctx) : await runCommand('读取选区蒙版',legacy);
    }
    await checkDoc(doc.id);
    return measure.frame(desc.box,weights);
  }
  async function selectAllIds(docId, ids) {
    // Start a fresh selection once. Every later batch appends to that selection.
    const size = 128;
    for (let start = 0; start < ids.length; start += size) {
      await checkDoc(docId);
      await play(select(ids.slice(start, start + size), docId, start > 0));
    }
  }

  async function validateScope(doc, snapshot, requested, shownFrame, manualPending, ctx) {
    snapshot.frame = await selectionBounds(doc,snapshot,ctx);
    if (!rules.sameFrame(snapshot.frame,shownFrame))
      throw new Error('画布选区已变化，请再次点击「读取画布框选」。');
    const approved = new Set(manualPending);
    const allowed = new Set(rules.readRows(snapshot)
      .filter(row=>!row.disabled && (!row.pending || approved.has(row.id))).map(row=>row.id));
    if (!requested.length || requested.some(id=>!allowed.has(id)))
      throw new Error('图层清单已变化，请重新读取。');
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
      await validateScope(doc,before,ids,frame,unique?approvedPending:ids,ctx);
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
  function lockCommand(target,on) { return {_obj:'set',_target:target,to:{_obj:'layer',layerLocking:{_obj:'layerLocking',protectAll:on}}}; }
  function setLock(id,groupId,on) {
    return edit(id,'锁定或解锁文件夹', before => {
      const group=before.rows.find(r=>r.id===groupId);
      if (!group || !group.group || group.inherited || (group.selfLocked && !group.fullyLocked)) throw new Error('文件夹已变化或有其他锁定，请在图层面板中检查。');
      return {commands:group.fullyLocked===on ? [] : [lockCommand([layerRef(groupId),docRef(id)],on)],
        verify(after) { if (!after.rows.some(r=>r.id===groupId && r.fullyLocked===on)) throw new Error('Photoshop 未更新文件夹锁。'); }};
    });
  }
  function deleteEmpty(id,rows,shownFrame) {
    return edit(id,'删除勾选的空白图层', async (before,doc,ctx) => {
      before.frame=await selectionBounds(doc,before,ctx);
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
  async function group(id, requested, title, locked, context) {
    return edit(id,'整理图层',async (before,doc,ctx)=>{
      const name=title.trim();
      if (!name || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('请输入有效组名。');
      await validateScope(doc,before,requested,context.frame,context.manualPending,ctx);
      const plan=rules.groupPlan(before,new Set(requested),context.includeRelated);
      const shape=p=>JSON.stringify([p.ids,p.paths,p.parent,p.anchor,p.affected,p.missing]);
      if(plan.reason)throw new Error(plan.reason);
      if(shape(plan)!==context.shape)throw new Error('图层位置或剪切关系已变化，请取消后重新读取。');
      const activeTarget=[Object.assign({_ref:'layer'},ordinal),docRef(id)];
      const finish=target=>[{_obj:'set',_target:target,to:{_obj:'layer',name,mode:{_enum:'blendMode',_value:'passThrough'}}}]
        .concat(locked?[lockCommand(target,true)]:[]);
      const commands=select(plan.ids,id).concat([
        {_obj:'make',_target:[{_ref:'layerSection'}],from:Object.assign({_ref:'layer'},ordinal),using:{_obj:'layerSection',name}}
      ],finish(activeTarget));
      let newId;
      const dom=app.activeDocument;
      const apply=plan.relocate||plan.partial||modern&&typeof dom.createLayerGroup==='function'?async()=>{
        await checkDoc(id);
        if(plan.relocate||plan.partial){
          const layers=new Map();
          function collect(items){
            for(const layer of Array.from(items||[])){
              const key=layer.id||layer._id;
              if(layers.has(key))continue;
              layers.set(key,layer);
              if(before.rows.some(r=>r.id===key&&r.group))collect(layer.layers||layer.children);
            }
          }
          collect(dom.layers);
          if(plan.relocate && [plan.anchor,...plan.ids].some(k=>!layers.has(k)))throw new Error('无法读取目标文件夹，请重新读取。');
          for(const edge of plan.affected)await play([{_obj:'ungroupEvent',_target:[layerRef(edge.id),docRef(id)]}]);
          if(plan.relocate){
            let anchor=layers.get(plan.anchor);
            for(const key of plan.ids.slice().reverse()){
              const layer=layers.get(key);
              if(layer!==anchor){
                if(typeof layer.move==='function')await layer.move(anchor,ps.constants.ElementPlacement.PLACEBEFORE);
                else await layer.moveAbove(anchor);
              }
              anchor=layer;
            }
          }
        }
        await selectAllIds(id,plan.ids);
        if(modern && typeof dom.createLayerGroup==='function'){
          const layers=Array.from(dom.activeLayers),selected=new Set(layers.map(layer=>layer.id));
          if(selected.size!==plan.ids.length || plan.ids.some(k=>!selected.has(k)))throw new Error('Photoshop 未选中全部目标图层，请重新读取。');
          const folder=await dom.createLayerGroup({name,fromLayers:layers});
          if(!folder || !Number.isInteger(folder.id))throw new Error('Photoshop 未返回新组编号。');
          newId=folder.id;
        }else{
          await play([{_obj:'make',_target:[{_ref:'layerSection'}],from:Object.assign({_ref:'layer'},ordinal),using:{_obj:'layerSection',name}}]);
          const [res]=await play([{_obj:'get',_target:[{_property:'layerID'},...activeTarget]}]);newId=res.layerID;
          if(!Number.isInteger(newId))throw new Error('无法获取新建组编号。');
        }
        if(plan.relocate||plan.partial){
          const moved=new Set(plan.ids);
          const after=await snapshot(await checkDoc(id));
          for(const edge of plan.affected.slice().reverse()){
            const row=after.rows.find(r=>r.id===edge.id),on=moved.has(edge.id)===moved.has(edge.base);
            if(row.clipped!==on)await play([{_obj:on?'groupEvent':'ungroupEvent',_target:[layerRef(edge.id),docRef(id)]}]);
          }
        }
        await play(finish([layerRef(newId),docRef(id)]));
      }:null;
      const original=plan.relocate||plan.partial?null:await helpers.signature(doc);
      return {commands,apply,verify:async after=>{
        const children=after.containers.find(c=>rules.sameItems(c.layers.map(r=>r.id),plan.ids));
        const folder=children && after.rows.find(r=>r.id===children.parent && r.group);
        if(!folder || (newId!==undefined && folder.id!==newId) || folder.name!==name || rules.parentOf(folder)!==plan.parent || folder.fullyLocked!==locked ||
          (folder.blend && folder.blend!=='passThrough')) throw new Error('分组结果未通过校验，已撤回。');
        const moved=new Set(plan.ids),relations=new Map(plan.affected.map(edge=>[edge.id,edge.base]));
        const outside=r=>r.id!==folder.id&&!moved.has(r.id)&&!r.parents.some(k=>moved.has(k));
        if(after.rows.length!==before.rows.length+1 ||
           !rules.sameItems(before.rows.filter(outside).map(r=>r.id),after.rows.filter(outside).map(r=>r.id)))
          throw new Error('未移动图层的顺序发生变化，已撤回。');
        const byId=new Map(after.rows.map(r=>[r.id,r]));
        for(const r of before.rows){
          const owner=r.parents.find(k=>moved.has(k));
          const parents=moved.has(r.id)?folder.parents.concat(folder.id):owner!==undefined?
            folder.parents.concat(folder.id,r.parents.slice(r.parents.indexOf(owner))):r.parents;
          const next=byId.get(r.id);
          const clipped=relations.has(r.id)?moved.has(r.id)===moved.has(relations.get(r.id)):r.clipped;
          if(!next||next.clipped!==clipped||!rules.sameItems(next.parents,parents))
            throw new Error('图层位置或剪切关系与确认内容不符，已撤回。');
        }
        if(original) {
          const next=await helpers.signature(doc);
          if(!next || !rules.sameItems(original.dimensions,next.dimensions) || !rules.sameItems(original.data,next.data))
            throw new Error('合成外观发生变化，已撤回。');
        }
        return {id:folder.id,name:folder.name,locked:folder.fullyLocked};
      }};
    });
  }
  async function locateGroup(id,groupId) {
    async function locate() {
      const s=await snapshot(await checkDoc(id)), row=s.rows.find(r=>r.id===groupId && r.group && selectable(r));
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
  return {runCommand,current,snapshot,selectionBounds,rename,group,pick,setLock,deleteEmpty,locateGroup};
}
module.exports = createActionHost;
