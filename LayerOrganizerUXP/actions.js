// Shared Action Manager adapter for Photoshop 22 (API 1) and 23+ (API 2).
function createActionHost(ps, helpers) {
  const { app, action, core } = ps;
  const modern = parseInt(app.version, 10) >= 23;
  const ordinal = { _enum: 'ordinal', _value: 'targetEnum' };
  const docRef = id => ({ _ref: 'document', _id: id });
  const layerRef = id => ({ _ref: 'layer', _id: id });
  const props = ['layerID','name','layerSection','layerKind','visible','background','group','layerLocking',
    'bounds','boundsNoEffects','boundsNoMask','hasUserMask','hasVectorMask','hasFilterMask','layerEffects','mode'];
  const movable = new Set([1,3,4,5,9,10,11]);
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
        group:folder,selfLocked,fullyLocked:locks.protectAll === true,inherited:parent.locked,locked,visible,
        movable:!folder && !parent.unsafe && movable.has(d.layerKind),text:d.layerKind === 3, label:d.layerKind === 3 ? d.name.slice(0,26) : '',
        clipped,background:!!d.background,bounds:bounds(d.boundsNoEffects || d.bounds),effectBounds:bounds(d.bounds),
        plainStack:!parent.unsafe && movable.has(d.layerKind) && visible && !!d.mode && d.mode._value === 'normal',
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
      const plan = await build(before,doc);
      if (!plan.commands.length) return plan.result;
      let ticket, prior, attempted = false;
      if (ctx) ticket = await ctx.hostControl.suspendHistory({documentID:id,name});
      if (!ctx) {
        const [state] = await play([{_obj:'get',_target:[{_ref:'historyState',_property:'currentHistoryState'},docRef(id)]}]);
        prior = state.ID || state.historyStateID;
        if (!Number.isInteger(prior)) throw new Error('无法读取当前历史记录，请重新打开文档后再试。');
      }
      try {
        await checkDoc(id); attempted = true;
        await play(plan.commands, !ctx ? {historyStateInfo:{name,target:docRef(id)}} : {});
        const result = plan.verify ? await plan.verify(await snapshot(await checkDoc(id))) : plan.result;
        if (ticket !== undefined) await ctx.hostControl.resumeHistory(ticket,true);
        return result;
      } catch (error) {
        if (ticket !== undefined) await ctx.hostControl.resumeHistory(ticket,false);
        else if (prior && attempted && ((await current()) || {}).id === id) {
          const [state] = await play([{_obj:'get',_target:[{_ref:'historyState',_property:'currentHistoryState'},docRef(id)]}]);
          if (state.name === name && (state.ID || state.historyStateID) !== prior)
            await play([{_obj:'select',_target:[{_ref:'historyState',_id:prior},docRef(id)]}]);
        }
        throw error;
      }
    }
    return modern ? core.executeAsModal(run,{commandName:name}) : run(null);
  }
  async function selectionBounds(doc) {
    await checkDoc(doc.id);
    const [r] = await action.batchPlay([{_obj:'get',_target:[{_property:'selection'},docRef(doc.id)]}],{});
    return bounds(r.selection);
  }
  async function selectAllIds(docId, ids) {
    // Start a fresh selection once. Every later batch appends to that selection.
    const size = 128;
    for (let start = 0; start < ids.length; start += size) {
      await checkDoc(docId);
      await play(select(ids.slice(start, start + size), docId, start > 0));
    }
  }

  async function pick(id, requested) {
    async function run() {
      const doc = await checkDoc(id);
      const before = await snapshot(doc);
      let ids = requested, hits, frame;
      if (requested === undefined) {
        frame = await selectionBounds(doc);
        if (!frame) throw new Error('请先在画布上框选区域。');
        hits = helpers.frameHitsFor(before, frame);
        ids = hits.map(layer => layer.id);
        if (!ids.length) throw new Error('当前选框内没有可选图层，请重新扫描。');
      } else {
        const allowed = new Set(before.rows.filter(selectable).map(layer => layer.id));
        if (!ids.length || ids.some(k => !allowed.has(k))) throw new Error('部分图层已锁定或已移除，请重新读取。');
      }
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
      return requested === undefined ? {snapshot:before,frame,hits} : ids.length;
    }
    return modern ? core.executeAsModal(run,{commandName:'选中图层'}) : run();
  }
  function renameView(s) {
    const selected = new Set(s.selected);
    return {docId:s.id,layers:s.rows.filter(r=>selectable(r) && selected.has(r.id)).map(r=>({id:r.id,name:r.name,group:r.group}))};
  }
  async function renameSelection() { const doc=await current(); return doc ? renameView(await snapshot(doc)) : null; }
  function setName(id,name,docId) { return {_obj:'set',_target:[layerRef(id),docRef(docId)],to:{_obj:'layer',name}}; }
  function renameLayers(selection,rows,unique) {
    return edit(selection.docId,'批量重命名图层', before => {
      const live = renameView(before).layers;
      if (live.length!==rows.length || rows.some((r,i)=>live[i].id!==r.id || live[i].name!==r.name))
        throw new Error('图层选取或名称已变化，请重新读取。');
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
  function deleteEmpty(id,rows) {
    return edit(id,'删除勾选的空白图层', before => {
      for (const row of rows) {
        if (!before.rows.some(r=>r.id===row.id && r.empty && r.path===row.path && helpers.sameItems(r.parents,row.parents)))
          throw new Error('空白图层的内容、位置或锁定状态已变化，请重新扫描。');
      }
      const remove = new Set(rows.map(r=>r.id));
      const remaining = before.rows.filter(r=>!remove.has(r.id)).map(r=>r.id);
      if (!remaining.length) throw new Error('Photoshop 需要至少保留一个图层，请取消勾选一层。');
      return {commands:rows.map(r=>({_obj:'delete',_target:[layerRef(r.id),docRef(id)]})),result:0,verify(after) {
        if (!helpers.sameItems(remaining,after.rows.map(r=>r.id))) throw new Error('删除结果与勾选清单不一致。');
        return rows.length;
      }};
    });
  }
  async function commit(id,plans) {
    return edit(id,'整理图层', async (before,doc) => {
      const byParent=new Map(before.containers.map(c=>[c.parent,c.layers]));
      const used=new Map(), claimed=new Set(), groups=[], commands=[];
      for (const plan of plans) {
        const layers=byParent.get(plan.parent)||[];
        const start=plan.frame ? helpers.locateFrameGroup(layers,plan) : helpers.locateRun(layers,plan.layers);
        const ids=plan.layers.map(r=>r.id), blocked=helpers.clippingChain(layers);
        if (ids.some(k=>claimed.has(k) || !helpers.eligible(layers.find(r=>r.id===k),blocked))) throw new Error('分组内的图层已变化，请重新扫描。');
        ids.forEach(k=>claimed.add(k));
        if (!used.has(plan.parent)) used.set(plan.parent,new Set(layers.map(r=>r.name)));
        const names=used.get(plan.parent), base=plan.name.trim().slice(0,64)||'图层组';
        let name=base; for (let n=2;names.has(name);n++) name=base+' '+n;
        names.add(name);
        commands.push(...select(ids,id),{_obj:'make',_target:[{_ref:'layerSection'}],
          from:Object.assign({_ref:'layer'},ordinal),using:{_obj:'layerSection',name}});
        if (plan.locked) commands.push(lockCommand([Object.assign({_ref:'layer'},ordinal),docRef(id)],true));
        groups.push({parent:plan.parent,start,ids,name,locked:!!plan.locked});
      }
      const signature=await helpers.signature(doc);
      return {commands,verify:async after=>{
        const made=[];
        for (const g of groups) {
          const children=after.containers.find(c=>helpers.sameItems(c.layers.map(r=>r.id),g.ids));
          const row=children && after.rows.find(r=>r.id===children.parent);
          const siblings=after.containers.find(c=>c.parent===g.parent);
          if (!row || row.name!==g.name || row.fullyLocked!==g.locked || !siblings || !siblings.layers.includes(row))
            throw new Error('分组结果已变化，已撤回。');
          made.push({id:row.id,name:g.name,locked:g.locked});
        }
        for (const [parent,layers] of byParent) {
          const replacements=new Map();
          groups.forEach((g,i)=>{if(g.parent===parent) replacements.set(g.ids[0],made[i].id);});
          if (!replacements.size) continue;
          const expected=layers.filter(r=>!claimed.has(r.id)||replacements.has(r.id)).map(r=>replacements.get(r.id)||r.id);
          if (!helpers.sameItems(expected,after.containers.find(c=>c.parent===parent).layers.map(r=>r.id))) throw new Error('堆叠顺序已变化，已撤回。');
        }
        if(signature) {
          const next=await helpers.signature(doc);
          if(!next || !helpers.sameItems(signature.dimensions,next.dimensions) || !helpers.sameItems(signature.data,next.data))
            throw new Error('检测到合成画面变化，已撤回。');
        }
        return {count:made.length,groups:made,verified:!!signature};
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
      return {name:row.name,expanded};
    }
    return modern ? core.executeAsModal(locate,{commandName:'定位新组'}) : locate();
  }
  return {current,snapshot,selectionBounds,renameLayers,renameSelection,commit,pick,setLock,deleteEmpty,locateGroup,
    selectLayers:id=>pick(id),preview:helpers.preview};
}
module.exports = createActionHost;
