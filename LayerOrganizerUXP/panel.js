const rules = require('./model.js');

const naming = require('./naming.js');

module.exports = function mountPanel(host) {
  const el = id => document.getElementById(id);
  const show = (node,on,display='block') => {node.style.display=on ? display : 'none';};
  const btn = (node,on) => node.setAttribute('aria-pressed',String(on));
  let tab='layers',doc=null,hasRead=false,rows=[],checked=new Set(),collapsed=new Set();
  let focus=null,picture=null,previewOpen=true,empties=[],ignored=false,created=null,plannedLock=false;
  let nameSelection=null,nameMode='standard',freeNames=new Map(),dirty=false,choice=null,nameStale=false,invalidSnapshot=false;
  let matches=[],listOpen=false,activeMatch=0,allTerms=false;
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
    nameSelection=null;freeNames.clear();dirty=false;nameMode='standard';choice=null;nameStale=false;invalidSnapshot=false;matches=[];listOpen=false;allTerms=false;el('prefix').value='';el('code').value='01';
  }
  function reset() {
    rows=[];checked.clear();collapsed.clear();focus=null;created=null;plannedLock=false;picture=null;empties=[];ignored=false;hasRead=false;el('group-name').value='图层组';
    dialog=null;show(el('veil'),false);resetNames();
  }
  async function refresh(preserve=false,explicit=false) {
    const ticket=++generation,previous=doc,priorRows=new Set(rows.map(r=>r.id));
    busy=true;renderFooter();
    try {
      const current=await host.current();
      if(ticket!==generation)return;
      if(!current){reset();doc=null;say('请先打开 Photoshop 文档。');return;}
      const same=previous && previous.id===current.id;
      const read=!!(same && (hasRead || explicit));
      const fresh=read ? await host.snapshot(current) : {id:current.id,name:current.name,width:current.width,height:current.height,rows:[],containers:[]};
      fresh.frame=read ? await host.selectionBounds(current) : null;
      const initialNames=(!same && tab==='names') ? await host.renameSelection() : null;
      const nextPicture=previewOpen ? await host.preview(current) : null;
      if(ticket!==generation)return;
      const active=await host.current();
      if(ticket!==generation)return;
      if(!active || active.id!==current.id) {return refresh(false);}
      if(!same)reset();
      if(initialNames && initialNames.docId===fresh.id)nameSelection=initialNames;
      hasRead=read;
      const next=rules.readRows(fresh);
      const previousPending=new Set(rows.filter(row=>row.pending).map(row=>row.id));
      const keep=preserve && same && rules.sameFrame(previous.frame,fresh.frame);
      checked=new Set(next.filter(r=>!r.disabled && (keep && priorRows.has(r.id) ? checked.has(r.id) && (!r.pending || previousPending.has(r.id)) : !r.pending)).map(r=>r.id));
      if(!keep){focus=null;collapsed.clear();if(explicit || !same)created=null;ignored=false;}
      if(focus!==null && !next.some(r=>r.id===focus))focus=null;
      doc=fresh;rows=next;picture=nextPicture;
      empties=rules.relatedEmpties(fresh,rows);
      if(created) {
        const live=doc.rows.find(r=>r.group && r.id===created.id);
        if(live)created={id:live.id,name:live.name,locked:live.fullyLocked};
        else created=null;
      }
      if(explicit || !same) say(hasRead && !fresh.frame?'请先在画布上框选。':'');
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
  function switchTab(key) {
    if(dialog || busy)return;
    if(key===tab)return;
    tab=key;el('body-scroll').scrollTop=0;say('');render();
    if(tab==='names' && !dirty && doc)readNames();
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
    const skip=rows.filter(row=>row.disabled && !row.contextOnly).length;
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
      if(row.parents.some(id=>collapsed.has(id)))continue;
      const line=element('div','layer-row'+(row.disabled?' off':'')+(focus===row.id?' focus-row':''));
      const box=element('input');box.setAttribute('type','checkbox');box.setAttribute('aria-label','勾选 '+row.name);
      box.checked=checked.has(row.id);box.disabled=row.disabled||busy;
      box.addEventListener('change',()=>{if(busy)return;if(box.checked)checked.add(row.id);else checked.delete(row.id);changedChecks();});
      line.appendChild(box);
      const depth=row.depth+(row.clipped?1:0);
      const indent=element('span');indent.style.width=Math.min(depth,4)*7+'px';indent.style.flexShrink='0';line.appendChild(indent);
      if(row.group) {
        const toggle=button('switch',collapsed.has(row.id)?'▸':'▾','展开或折叠 '+row.name,()=>{
          if(collapsed.has(row.id))collapsed.delete(row.id);else collapsed.add(row.id);renderRows();
        });toggle.setAttribute('aria-expanded',String(!collapsed.has(row.id)));line.appendChild(toggle);
      }
      const icon=row.group?'▱':row.clipped?'↳':row.kind===3?'T':row.kind===5?'◇':row.kind===2?'◐':'▧';
      line.appendChild(element('span','layer-type',icon));
      const name=button('layer-label',row.name,row.path,()=>{focus=focus===row.id?null:row.id;renderRows();renderCounts();draw();});
      line.appendChild(name);
      if(row.group) {
        const lock=button('lock','','',()=>toggleFolder(row));lockIcon(lock,row.locked,(row.locked?'解锁 ':'锁定 ')+row.name);
        lock.disabled=busy||row.inherited||(row.selfLocked&&!row.fullyLocked);line.appendChild(lock);
      }
      const mark=row.inherited?'上级已锁定':row.group&&row.selfLocked?'已锁定':row.pending?'剪切 · 待核对':row.clipped?'剪切蒙版':row.empty?'空白':row.hasEffects?'fx 图层样式':row.contextOnly?'父文件夹':row.group?'文件夹':'';
      line.appendChild(element('span','row-mark',mark));list.appendChild(line);
    }
    el('list-hint').textContent=rows.length?'':!doc?'请先打开文档':!hasRead?'先在画布框选，再读取':!doc.frame?'请先在画布上框选':'框内没有可选图层';
    show(el('list-hint'),!rows.length);
  }
  function draw() {
    const stage=el('stage');show(stage,previewOpen,'flex');
    el('preview-caret').textContent=previewOpen?'▾':'▸';el('preview-toggle').setAttribute('aria-expanded',String(previewOpen));
    const confirmed=rows.filter(r=>!r.pending&&!r.disabled).length;
    el('preview-meta').textContent=doc&&doc.frame?'框内 '+confirmed+' 层':'';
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
    el('group-hint').textContent=created?'已创建「'+created.name+'」':(checked.size ? plan.reason || '将分组 '+plan.ids.length+' 层' : '');
    missing=plan.missing;show(el('missing'),missing.length>0);
    el('frame').disabled=busy||!doc;
    el('read').disabled=busy||!doc;el('apply-names').disabled=busy||!isNames||!validChanges();
  }
  function render() {
    el('filename').textContent=doc?doc.name:'未打开文档';el('filename').setAttribute('title',doc?doc.name:'');
    show(el('organize'),tab==='layers');show(el('naming'),tab==='names');
    ['layers','names'].forEach(k=>el(k+'-tab').setAttribute('aria-selected',String(k===tab)));
    show(el('blank-notice'),!ignored && empties.length>0,'flex');
    el('blank-caption').textContent='发现 '+empties.length+' 个关联空白层';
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
    const count=await host.pick(doc.id,ids,doc.frame,manualPending());
    say('已在 PS 中选中 '+count+' 层。');
  }
  async function groupOrLocate() {
    if(created){await host.locateGroup(doc.id,created.id);say('已在 PS 中定位「'+created.name+'」。');return;}
    const plan=rules.groupPlan(doc,checked);if(plan.reason)throw new Error(plan.reason);
    created=await host.group(doc.id,plan.ids,el('group-name').value,plannedLock,{frame:doc.frame,manualPending:manualPending(),parent:plan.parent});
    el('group-name').value=created.name;await refresh(true,false);say('分组已创建，Ctrl+Z 可撤销。');
  }
  function nameRows() {
    if(!nameSelection)return [];
    const layers=nameSelection.layers;
    if(nameMode==='standard' && !choice)return [];
    const names=nameMode==='standard'?naming.standardNames(layers.length,Object.assign({},choice,{code:el('code').value})):
      layers.map(r=>freeNames.has(r.id)?freeNames.get(r.id):r.name);
    return layers.map((r,i)=>({id:r.id,name:r.name,nextName:names[i]}));
  }
  function validChanges() {
    if(nameStale)return false;
    try {const a=nameRows();return a.length && a.every(r=>r.nextName.trim()) && a.some(r=>r.name!==r.nextName);}
    catch(_){return false;}
  }
  function renderNames() {
    if(tab!=='names')return;
    const layers=nameSelection?nameSelection.layers:[];
    el('read-count').textContent='已读取 '+layers.length+' 层';show(el('fields'),nameMode==='standard');
    if(nameMode==='standard')renderMatches();
    show(el('name-table'),nameMode==='free' || !!choice);
    btn(el('standard'),nameMode==='standard');btn(el('free'),nameMode==='free');
    let names=[];try{names=nameRows();}catch(error){el('match-hint').textContent=error.message;}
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
  async function loadNames(discard=false) {
    const result=await host.renameSelection();
    if(!doc||!result||result.docId!==doc.id)throw new Error('文档已切换，请重新读取。');
    if(discard)resetNames();
    nameSelection=result;nameStale=false;invalidSnapshot=false;dirty=false;freeNames.clear();say('');
  }
  function readNames() {if(dirty)openDialog('reload');else work(loadNames);}

  function renderMatches() {
    const input=el('prefix'), list=el('matches');
    matches=naming.suggestions(input.value,allTerms);
    activeMatch=Math.max(0,Math.min(activeMatch,matches.length-1));
    const open=listOpen && matches.length>0;
    show(list,open);show(el('key-hint'),open);input.setAttribute('aria-expanded',String(open));
    if(open)input.setAttribute('aria-activedescendant','term-'+activeMatch);
    else input.removeAttribute('aria-activedescendant');
    list.innerHTML='';
    if(open)matches.forEach((item,index)=>{
      const option=button('suggestion','',item.stem+' '+item.label,()=>chooseTerm(item));
      option.id='term-'+index;option.setAttribute('role','option');
      option.setAttribute('aria-selected',String(index===activeMatch));
      option.appendChild(element('span','term',item.stem));
      option.appendChild(element('span','meaning',item.label));list.appendChild(option);
    });
    show(el('sequence'),!!choice,'flex');
    el('type-caption').textContent=choice?choice.label:'';
    el('match-hint').textContent=nameStale?'选中的图层已变化，请重新读取。':
      choice?'':open?(allTerms?'现有规范 · ':'匹配到 ')+matches.length+' 条':
      input.value.trim() && !matches.length?'未匹配到规范':'';
  }
  function chooseTerm(item) {
    if(!item || busy)return;
    if(!item.prefix){
      el('match-hint').textContent='请在类型码前输入文件缩写，如 yyyy-'+item.type;
      el('prefix').focus();return;
    }
    choice=item;el('prefix').value=item.stem;dirty=true;listOpen=false;allTerms=false;
    renderNames();renderFooter();el('prefix').focus();
  }
  el('browse').addEventListener('click',()=>{
    allTerms=true;listOpen=true;activeMatch=0;renderMatches();el('prefix').focus();
  });
  el('prefix').addEventListener('input',()=>{
    choice=null;dirty=true;allTerms=false;activeMatch=0;listOpen=!!el('prefix').value.trim();
    say('');renderNames();renderFooter();
  });
  el('prefix').addEventListener('keydown',event=>{
    if(event.isComposing || event.keyCode===229)return;
    if(event.key==='Escape'){
      if(listOpen){event.preventDefault();listOpen=false;allTerms=false;renderMatches();}
      return;
    }
    if(event.key==='Enter' && listOpen && matches.length){
      event.preventDefault();event.stopPropagation();chooseTerm(matches[activeMatch]);return;
    }
    if(event.key!=='ArrowDown' && event.key!=='ArrowUp')return;
    event.preventDefault();
    if(listOpen && matches.length)activeMatch=(activeMatch+(event.key==='ArrowDown'?1:-1)+matches.length)%matches.length;
    else {listOpen=true;activeMatch=0;}
    renderMatches();
    const list=el('matches'),top=activeMatch*29;
    if(top<list.scrollTop)list.scrollTop=top;
    if(top+29>list.scrollTop+list.clientHeight)list.scrollTop=top+29-list.clientHeight;
  });
  el('filename').addEventListener('click',()=>{if(doc)say(doc.name);});
  el('frame').addEventListener('click',()=>{if(!busy && !dialog){ignored=false;refresh(true,true);}});
  ['layers','names'].forEach(k=>el(k+'-tab').addEventListener('click',()=>switchTab(k)));
  el('preview-toggle').addEventListener('click',()=>{previewOpen=!previewOpen;draw();if(previewOpen && !picture && doc && !busy)refresh(true,false);});
  el('check-all').addEventListener('change',toggleAll);el('all-label').addEventListener('click',toggleAll);
  el('group-name').addEventListener('input',renderFooter);
  el('group-lock').addEventListener('click',()=>{if(created){const r=doc.rows.find(x=>x.id===created.id);if(r)toggleFolder(r);}else{plannedLock=!plannedLock;renderFooter();}});
  el('missing').addEventListener('click',()=>{
    const id=missing[0];
    if(!rows.some(r=>r.id===id)){
      say('关联图层在框外，请扩大画布选区后再读取。');return;
    }
    const row=rows.find(r=>r.id===id);if(row){row.parents.forEach(p=>collapsed.delete(p));focus=id;render();const n=document.querySelector('.focus-row');if(n && n.scrollIntoView)n.scrollIntoView(false);}
  });
  el('select-ps').addEventListener('click',()=>work(selectPS));el('create').addEventListener('click',()=>work(groupOrLocate));
  el('review').addEventListener('click',()=>openDialog('empty'));
  el('cancel-dialog').addEventListener('click',()=>{if(dialog==='empty')ignored=true;closeDialog();render();});
  el('confirm-dialog').addEventListener('click',()=>{
    const kind=dialog,accepted=empties.filter(r=>chosenEmpty.has(r.id));closeDialog();
    if(kind==='reload'){work(()=>loadNames(true));return;}
    work(async()=>{try{const n=await host.deleteEmpty(doc.id,accepted,doc.frame);await refresh(true,false);say('已删除 '+n+' 个空白层，Ctrl+Z 可撤销。');}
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
  el('code').addEventListener('input',()=>{dirty=true;renderNames();renderFooter();});
  el('apply-names').addEventListener('click',()=>work(async()=>{
    let n;
    try { n=await host.renameLayers(nameSelection,nameRows(),nameMode==='standard'); }
    catch(error){if(error.code==='STALE_NAMES'){invalidSnapshot=true;nameStale=true;}throw error;}
    await loadNames();await refresh(true,false);say('已命名 '+n+' 层，Ctrl+Z 可撤销。');
  }));
  function layout() {
    const w=el('panel').clientWidth;if(w===lastWidth)return;lastWidth=w;
    el('panel').className=w<=300?'narrow':'';draw();
  }
  async function poll() {
    if(!visible)return;layout();
    if(!busy){
      try {
        const now=await host.current();
        if(!busy && (now&&now.id)!==(doc&&doc.id))await refresh(false);
        else if(!busy && now && tab==='names' && nameSelection){
          const read=nameSelection;
          const ids=new Set(await host.selectedIds(now.id));
          if(!busy && nameSelection===read && tab==='names'){
            const stale=invalidSnapshot || ids.size!==read.selected.length || read.selected.some(id=>!ids.has(id));
            if(stale!==nameStale){nameStale=stale;if(nameMode==='standard')renderMatches();renderFooter();}
          }
        }
      } catch(_){}
    }
    if(visible)timer=setTimeout(poll,750);
  }
  return {
    show(){if(visible)return;visible=true;layout();refresh(!!doc,false);timer=setTimeout(poll,750);},
    hide(){visible=false;clearTimeout(timer);}
  };
};
