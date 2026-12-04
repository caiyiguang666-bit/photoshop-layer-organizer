const rules = require('./model.js');

module.exports = function mountPanel(host, resourceTypes, standardNames) {
  const el = id => document.getElementById(id);
  const show = (node,on,display='block') => {node.style.display=on ? display : 'none';};
  const btn = (node,on) => node.setAttribute('aria-pressed',String(on));
  const scopeKeys=['all','selected','frame'];
  let scope='all',tab='layers',doc=null,rows=[],checked=new Set(),inputIds=[],collapsed=new Set();
  let focus=null,picture=null,previewOpen=true,empties=[],ignored=false,created=null,plannedLock=false;
  let nameSelection=null,nameMode='standard',freeNames=new Map(),dirty=false,type='icon',separator='_';
  let generation=0,busy=false,visible=false,timer=null,dialog=null,chosenEmpty=new Set(),missing=[];
  let lastWidth=0,previousActive=null;
  function say(value,error=false) {el('status').textContent=value;el('status').className=error ? 'error' : '';}
  function element(tag,cls,text) {
    const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;
  }
  function button(cls,text,label,click) {
    const b=element('button',cls,text);b.setAttribute('title',label);b.setAttribute('aria-label',label);b.addEventListener('click',click);return b;
  }
  function lockIcon(node,on,label) {
    if (!node.firstChild) {
      node.appendChild(element('span','shackle'));
      node.appendChild(element('span','lock-body'));
    }
    btn(node,on);
    node.setAttribute('title',label);
    node.setAttribute('aria-label',label);
  }
  function resetNames() {
    nameSelection=null;freeNames.clear();dirty=false;nameMode='standard';el('prefix').value='';el('code').value='01';
  }
  function reset() {
    rows=[];checked.clear();collapsed.clear();focus=null;created=null;plannedLock=false;picture=null;empties=[];ignored=false;inputIds=[];el('group-name').value='图层组';
    dialog=null;show(el('veil'),false);resetNames();
  }
  async function refresh(preserve=false,readSelection=true) {
    const ticket=++generation,previous=doc,priorRows=new Set(rows.map(r=>r.id));
    busy=true;renderFooter();
    try {
      const current=await host.current();
      if(ticket!==generation)return;
      if(!current){reset();doc=null;say('请先打开 Photoshop 文档。');return;}
      const fresh=await host.snapshot(current);
      fresh.frame=scope==='frame'?await host.selectionBounds(current):null;
      const nextPicture=previewOpen ? await host.preview(current) : null;
      if(ticket!==generation)return;
      const active=await host.current();
      if(ticket!==generation)return;
      if(!active || active.id!==current.id) {return refresh(false);}
      const same=previous && previous.id===fresh.id;
      if(!same)reset();
      if(!same || readSelection) inputIds=fresh.selected.slice();
      const next=rules.readRows(fresh,scope,inputIds);
      const previousPending=new Set(rows.filter(row=>row.pending).map(row=>row.id));
      const keep=preserve && same;
      checked=new Set(next.filter(r=>!r.disabled && (keep && priorRows.has(r.id) ? checked.has(r.id) && (!r.pending || previousPending.has(r.id)) : !r.pending)).map(r=>r.id));
      if(!keep){focus=null;collapsed.clear();created=null;ignored=false;}
      if(focus!==null && !next.some(r=>r.id===focus))focus=null;
      doc=fresh;rows=next;picture=nextPicture;
      const input=new Set(inputIds);
      empties=doc.rows.filter(r=>r.empty && (scope!=='selected' || input.has(r.id)));
      if(created) {
        const live=doc.rows.find(r=>r.group && r.id===created.id);
        if(live)created={id:live.id,name:live.name,locked:live.fullyLocked};
        else created=null;
      }
      if(!same || !preserve) say(scope==='frame' && !fresh.frame?'请先在画布上框选。':'');
    } catch(error){if(ticket===generation){say(error.message||String(error),true);rows=[];checked.clear();doc=null;picture=null;empties=[];}}
    finally {if(ticket===generation){busy=false;render();}}
  }
  async function work(fn) {
    if(busy)return;
    busy=true;renderFooter();const currentId=doc && doc.id;
    try {
      if(!doc || ((await host.current())||{}).id!==currentId){await refresh(false);return;}
      await fn();
    } catch(error){say(error.message||String(error),true);}
    finally {busy=false;render();}
  }
  function switchScope(key) {
    if(busy || dialog)return;
    const same=scope===key;scope=key;
    ignored=false;refresh(same,true);
  }
  function switchTab(key) {
    if(dialog || busy)return;
    tab=key;say('');render();
    if(tab==='names' && !nameSelection && doc)readNames();
  }
  function changedChecks() {created=null;renderCounts();renderFooter();}
  function toggleAll() {
    if(busy || !doc)return;
    const confirmed=rows.filter(row=>!row.disabled && !row.pending);
    const selectMore=confirmed.some(row=>!checked.has(row.id));
    if (selectMore) {
      for (const row of confirmed) checked.add(row.id);
    } else {
      checked.clear();
    }
    changedChecks();renderRows();
  }
  function renderCounts() {
    const skip=rows.filter(row=>row.disabled).length;
    const total=rows.filter(row=>!row.disabled && (!row.pending || checked.has(row.id))).length;
    el('check-all').checked=total>0 && checked.size===total;
    el('check-all').indeterminate=checked.size>0 && checked.size<total;
    el('check-all').setAttribute('aria-checked',el('check-all').indeterminate?'mixed':String(el('check-all').checked));
    el('check-all').disabled=busy||!total;el('all-label').disabled=busy||!total;
    el('count').textContent='已勾选 '+checked.size+' / '+total+' 层';
    const info=focus!==null?rows.find(r=>r.id===focus):null;
    el('selection-info').textContent=[skip?'跳过 '+skip+' 层':'',info?info.path:''].filter(Boolean).join(' · ');
    show(el('selection-info'),!!el('selection-info').textContent);
    el('selection-info').setAttribute('title',el('selection-info').textContent);
  }
  function renderRows() {
    const list=el('rows');list.innerHTML='';
    for(const row of rows) {
      if(scope==='all' && row.parents.some(id=>collapsed.has(id)))continue;
      const line=element('div','layer-row'+(row.disabled?' off':'')+(focus===row.id?' focus-row':''));
      const box=element('input');box.setAttribute('type','checkbox');box.setAttribute('aria-label','勾选 '+row.name);
      box.checked=checked.has(row.id);box.disabled=row.disabled||busy;
      box.addEventListener('change',()=>{if(busy)return;if(box.checked)checked.add(row.id);else checked.delete(row.id);changedChecks();});
      line.appendChild(box);
      const depth=scope==='all'?row.depth:row.clipped?1:0;
      const indent=element('span');indent.style.width=Math.min(depth,4)*7+'px';indent.style.flexShrink='0';line.appendChild(indent);
      if(row.group && scope==='all') {
        const toggle=button('switch',collapsed.has(row.id)?'▸':'▾','展开或折叠 '+row.name,()=>{
          if(collapsed.has(row.id))collapsed.delete(row.id);else collapsed.add(row.id);renderRows();
        });toggle.setAttribute('aria-expanded',String(!collapsed.has(row.id)));line.appendChild(toggle);
      }
      const icon=row.group?'▱':row.clipped?'↳':row.kind===3?'T':row.kind===5?'◇':row.kind===2?'◐':'▧';
      line.appendChild(element('span','layer-type',icon));
      const name=button('layer-label',row.name,row.path,()=>{focus=focus===row.id?null:row.id;renderRows();renderCounts();draw();});
      line.appendChild(name);
      if(row.group) {
        const lock=button('lock','','',()=>toggleFolder(row));lockIcon(lock,row.disabled,(row.disabled?'解锁 ':'锁定 ')+row.name);
        lock.disabled=busy||row.inherited||(row.selfLocked&&!row.fullyLocked);line.appendChild(lock);
      }
      const mark=row.inherited?'上级已锁定':row.group&&row.selfLocked?'已锁定':row.pending?'剪切 · 待核对':row.clipped?'剪切蒙版':row.empty?'空白':row.hasEffects?'fx 图层样式':'';
      line.appendChild(element('span','row-mark',mark));list.appendChild(line);
    }
    el('list-hint').textContent=rows.length?'':!doc?'请先打开文档':scope==='frame'&&!doc.frame?'请先在画布上框选':'当前范围没有图层';
    show(el('list-hint'),!rows.length);
  }
  function draw() {
    const stage=el('stage');show(stage,previewOpen,'flex');
    el('preview-caret').textContent=previewOpen?'▾':'▸';el('preview-toggle').setAttribute('aria-expanded',String(previewOpen));
    const confirmed=rows.filter(r=>!r.pending&&!r.disabled).length;
    el('preview-meta').textContent=scope==='frame'&&doc&&doc.frame?'框内 '+confirmed+' 层':'';
    if(!previewOpen)return;
    const art=el('art');show(art,!!doc);if(!doc){el('stage-msg').textContent='';return;}
    const scale=Math.min((stage.clientWidth-8)/doc.width,(stage.clientHeight-6)/doc.height);
    if(scale<=0)return;
    art.style.width=doc.width*scale+'px';art.style.height=doc.height*scale+'px';
    function place(node,b) {
      show(node,rules.area(b)>0);if(!rules.area(b))return;
      node.style.left=b.left*scale+'px';node.style.top=b.top*scale+'px';
      node.style.width=(b.right-b.left)*scale+'px';node.style.height=(b.bottom-b.top)*scale+'px';
    }
    if(picture && el('image').getAttribute('src')!==picture.src)el('image').setAttribute('src',picture.src);
    place(el('image'),picture&&picture.bounds);place(el('marquee'),doc.frame);
    const row=rows.find(r=>r.id===focus);
    place(el('outline'),row && row.effective);
    el('stage-msg').textContent=row&&!rules.area(row.effective)?'无可预览范围':!picture?'仅显示范围':'';
  }
  function renderFooter() {
    const plan=doc?rules.groupPlan(doc,checked):{ids:[],reason:'',missing:[]};
    const isNames=tab==='names';show(el('select-ps'),!isNames);show(el('create'),!isNames);show(el('apply-names'),isNames);
    el('select-ps').disabled=busy||!doc||!checked.size;
    el('create').textContent=created?'在 PS 中定位':'创建分组';
    el('create').disabled=busy||!doc||(created?created.locked:!!plan.reason||!el('group-name').value.trim());
    el('group-name').disabled=busy||!!created;
    lockIcon(el('group-lock'),created?created.locked:plannedLock,created?'切换新组锁定状态':'建组后锁定');
    el('group-lock').disabled=busy||!doc;
    el('group-hint').textContent=created?'已创建「'+created.name+'」':plan.reason || '将分组 '+plan.ids.length+' 层';
    missing=plan.missing;show(el('missing'),missing.length>0);
    scopeKeys.forEach(k=>{btn(el(k),k===scope);el(k).disabled=busy;});
    el('read').disabled=busy||!doc;el('apply-names').disabled=busy||!isNames||!validChanges();
  }
  function render() {
    el('filename').textContent=doc?doc.name:'未打开文档';el('filename').setAttribute('title',doc?doc.name:'');
    show(el('organize'),tab==='layers');show(el('naming'),tab==='names');
    ['layers','names'].forEach(k=>el(k+'-tab').setAttribute('aria-selected',String(k===tab)));
    show(el('blank-notice'),!ignored && empties.length>0,'flex');
    el('blank-caption').textContent=(scope==='frame'?'文档空白层 · ':'发现 ')+empties.length+(scope==='frame'?' 层':' 个空白层');
    renderRows();renderCounts();renderNames();renderFooter();draw();
  }
  function toggleFolder(row) {
    work(async()=>{
      await host.setLock(doc.id,row.id,!row.fullyLocked);
      await refresh(true,false);say(row.fullyLocked?'文件夹已解锁，可重新勾选。':'文件夹及子层已从勾选中移除。');
    });
  }
  function openDialog(kind) {
    if(busy || !doc)return;
    previousActive=document.activeElement;dialog=kind;chosenEmpty.clear();
    el('dialog-title').textContent=kind==='empty'?'删除空白图层？':'重新读取选中图层？';
    el('cancel-dialog').textContent=kind==='empty'?'全部保留':'保留草稿';
    const body=el('dialog-rows');body.innerHTML='';
    if(kind==='empty') {
      for(const r of empties) {
        const label=element('label','review-row'),c=element('input');c.setAttribute('type','checkbox');c.checked=false;
        c.addEventListener('change',()=>{if(c.checked)chosenEmpty.add(r.id);else chosenEmpty.delete(r.id);dialogButton();});
        label.appendChild(c);label.appendChild(element('span','',r.path));body.appendChild(label);
      }
    } else body.textContent='重新读取后，将替换当前命名草稿。';
    dialogButton();show(el('veil'),true,'flex');el('cancel-dialog').focus();
  }
  function dialogButton() {
    const b=el('confirm-dialog');b.className=dialog==='empty'?'danger':'primary';
    b.textContent=dialog==='empty'?'删除 '+chosenEmpty.size+' 层':'重新读取';
    b.disabled=dialog==='empty' && !chosenEmpty.size;
  }
  function closeDialog() {dialog=null;show(el('veil'),false);if(previousActive && previousActive.focus)previousActive.focus();}
  function manualPending() {
    return rows.filter(row=>row.pending && checked.has(row.id)).map(row=>row.id);
  }
  async function selectPS() {
    const ids=rows.filter(r=>checked.has(r.id)).map(r=>r.id);
    const count=await host.pick(doc.id,ids,scope,inputIds,doc.frame,manualPending());
    say('已在 PS 中选中 '+count+' 层。');
  }
  async function groupOrLocate() {
    if(created){await host.locateGroup(doc.id,created.id);say('已在 PS 中定位「'+created.name+'」。');return;}
    const plan=rules.groupPlan(doc,checked);if(plan.reason)throw new Error(plan.reason);
    created=await host.group(doc.id,plan.ids,el('group-name').value,plannedLock,{scope,inputIds,frame:doc.frame,manualPending:manualPending(),parent:plan.parent});
    el('group-name').value=created.name;await refresh(true,false);say('分组已创建，Ctrl+Z 可撤销。');
  }
  function nameRows() {
    if(!nameSelection)return [];
    const layers=nameSelection.layers;
    const names=nameMode==='standard'?standardNames(layers.length,{prefix:el('prefix').value,code:el('code').value,type,separator}):
      layers.map(r=>freeNames.has(r.id)?freeNames.get(r.id):r.name);
    return layers.map((r,i)=>({id:r.id,name:r.name,nextName:names[i]}));
  }
  function validChanges() {
    try {const a=nameRows();return a.length && a.every(r=>r.nextName.trim()) && a.some(r=>r.name!==r.nextName);}
    catch(_){return false;}
  }
  function renderNames() {
    if(tab!=='names')return;
    const layers=nameSelection?nameSelection.layers:[];
    el('read-count').textContent='已读取 '+layers.length+' 层';show(el('fields'),nameMode==='standard');
    btn(el('standard'),nameMode==='standard');btn(el('free'),nameMode==='free');
    let names=[];try{names=nameRows();}catch(error){if(el('prefix').value.trim())say(error.message,true);}
    const list=el('name-rows');list.innerHTML='';
    layers.forEach((r,i)=>{
      const row=element('div','name-row');const old=element('span','',r.name);old.setAttribute('title',r.name);row.appendChild(old);
      const value=names[i]?names[i].nextName:'';
      if(nameMode==='free'){
        const field=element('input');field.setAttribute('type','text');field.setAttribute('aria-label','新名称 '+r.name);field.value=value;
        field.addEventListener('input',()=>{dirty=true;freeNames.set(r.id,field.value);renderFooter();});row.appendChild(field);
      } else {const n=element('span','',value||'—');n.setAttribute('title',value);row.appendChild(n);}
      list.appendChild(row);
    });
  }
  async function loadNames() {
    const result=await host.renameSelection();
    if(!doc||!result||result.docId!==doc.id)throw new Error('文档已切换，请重新读取。');
    nameSelection=result;dirty=false;freeNames.clear();say('');
  }
  function readNames() {if(dirty)openDialog('reload');else work(loadNames);}
  function menu(id,choices,initial,change) {
    const control=el(id),options=element('sp-menu');options.setAttribute('slot','options');
    choices.forEach(([v,label])=>{const item=element('sp-menu-item','',label);if(v===initial)item.setAttribute('selected','');options.appendChild(item);});
    control.setAttribute('placeholder',choices.find(pair=>pair[0]===initial)[1]);control.appendChild(options);
    control.addEventListener('change',()=>{if(choices[control.selectedIndex]){change(choices[control.selectedIndex][0]);dirty=true;renderNames();renderFooter();}});
  }
  menu('kind',resourceTypes.map(r=>[r[0],r[0]+' · '+r[1]]),'icon',v=>{type=v;});
  menu('separator',[['_','_ 下划线'],['-','- 短横线'],['.','. 点号'],['','无分隔符']],'_',v=>{separator=v;});
  el('filename').addEventListener('click',()=>{if(doc)say(doc.name);});
  scopeKeys.forEach(k=>el(k).addEventListener('click',()=>switchScope(k)));
  ['layers','names'].forEach(k=>el(k+'-tab').addEventListener('click',()=>switchTab(k)));
  el('preview-toggle').addEventListener('click',()=>{previewOpen=!previewOpen;draw();if(previewOpen && !picture && doc && !busy)refresh(true,false);});
  el('check-all').addEventListener('change',toggleAll);el('all-label').addEventListener('click',toggleAll);
  el('group-name').addEventListener('input',renderFooter);
  el('group-lock').addEventListener('click',()=>{if(created){const r=doc.rows.find(x=>x.id===created.id);if(r)toggleFolder(r);}else{plannedLock=!plannedLock;renderFooter();}});
  el('missing').addEventListener('click',async()=>{
    const id=missing[0];
    if(!rows.some(r=>r.id===id)){
      const retain=new Set(checked), sourceId=doc.id;
      scope='all';await refresh(false);
      if(!doc || doc.id!==sourceId)return;
      checked=new Set(rows.filter(row=>!row.disabled && retain.has(row.id)).map(row=>row.id));
    }
    const row=rows.find(r=>r.id===id);if(row){row.parents.forEach(p=>collapsed.delete(p));focus=id;render();const n=document.querySelector('.focus-row');if(n && n.scrollIntoView)n.scrollIntoView(false);}
  });
  el('select-ps').addEventListener('click',()=>work(selectPS));el('create').addEventListener('click',()=>work(groupOrLocate));
  el('review').addEventListener('click',()=>openDialog('empty'));
  el('cancel-dialog').addEventListener('click',()=>{if(dialog==='empty')ignored=true;closeDialog();render();});
  el('confirm-dialog').addEventListener('click',()=>{
    const kind=dialog,accepted=empties.filter(r=>chosenEmpty.has(r.id));closeDialog();
    if(kind==='reload'){work(loadNames);return;}
    work(async()=>{try{const n=await host.deleteEmpty(doc.id,accepted);await refresh(true,false);say('已删除 '+n+' 个空白层，Ctrl+Z 可撤销。');}
      catch(error){await refresh(true,false);throw error;}});
  });
  document.addEventListener('keydown',e=>{
    if(!dialog)return;
    if(e.key==='Escape'){e.preventDefault();closeDialog();}
    if(e.key==='Tab'){
      const nodes=Array.from(el('veil').querySelectorAll('input,button')).filter(n=>!n.disabled);
      if(!nodes.length)return;
      if(e.shiftKey && document.activeElement===nodes[0]){e.preventDefault();nodes[nodes.length-1].focus();}
      else if(!e.shiftKey && document.activeElement===nodes[nodes.length-1]){e.preventDefault();nodes[0].focus();}
    }
  });
  el('read').addEventListener('click',readNames);
  ['standard','free'].forEach(k=>el(k).addEventListener('click',()=>{nameMode=k;renderNames();renderFooter();}));
  ['prefix','code'].forEach(k=>el(k).addEventListener('input',()=>{dirty=true;renderNames();renderFooter();}));
  el('apply-names').addEventListener('click',()=>work(async()=>{
    const n=await host.renameLayers(nameSelection,nameRows(),nameMode==='standard');
    await loadNames();await refresh(true,false);say('已修改 '+n+' 个名称，Ctrl+Z 可撤销。');
  }));
  function layout() {
    const w=el('panel').clientWidth;if(w===lastWidth)return;lastWidth=w;
    el('panel').className=w<=300?'narrow':'';draw();
  }
  async function poll() {
    if(!visible)return;layout();
    if(!busy){try{const now=await host.current();if(!busy && (now&&now.id)!==(doc&&doc.id))await refresh(false);}catch(_){}}
    if(visible)timer=setTimeout(poll,750);
  }
  return {
    show(){if(visible)return;visible=true;layout();refresh(!!doc,false);timer=setTimeout(poll,750);},
    hide(){visible=false;clearTimeout(timer);}
  };
};
