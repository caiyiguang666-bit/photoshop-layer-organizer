const rules=require('./model.js');
const naming=require('./naming.js');

module.exports=function mount(host){
  const el=id=>document.getElementById(id);
  const show=(node,on,type='block')=>{const display=on?type:'none';if(node.style.display!==display)node.style.display=display;};
  const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const button=(cls,text,title,click)=>{const n=make('button',cls,text);n.setAttribute('title',title);n.setAttribute('aria-label',title);n.addEventListener('click',click);return n;};
  // Some UXP builds hit the visible icon/text even over a native button.
  for(const cell of document.querySelectorAll('.command-cell')){
    const control=cell.querySelector('button');
    cell.addEventListener('click',e=>{if(e.target!==control&&!control.disabled)control.click();});
  }
  const status=(text='',err=false)=>{el('status').textContent=text;el('status').className=err?'error':'';};
  let doc=null,rows=[],checked=new Set(),closed=new Set(),focus=null,hasRead=false,busy=false,visible=false,timer;
  let candidates=[],blankIds=new Set(),blankKey='',dismissed=false,created=null,editing=null,batch=null,popup=null,dialog=null,scroll=0;
  let picture=null,zoom=1,panX=0,panY=0,drag=null,previewTicket=0,readTicket=0,lastWidth=0;

  let tab='organize',anchor=null,heldShift=false;
  const shiftPressed=e=>heldShift||!!e.shiftKey||(typeof e.getModifierState==='function'&&e.getModifierState('Shift'));
  function clearModifiers(){heldShift=false;}
  function trackKey(e){heldShift=e.key==='Shift'?e.type==='keydown':!!e.shiftKey;}
  document.addEventListener('keydown',trackKey);document.addEventListener('keyup',trackKey);
  window.addEventListener('blur',clearModifiers);
  const sessionKey=Date.now().toString(36)+Math.random().toString(36).slice(2),docKeys=new Map();
  function keyFor(d){
    const prior=docKeys.get(d.id),key=d.filePath?'path:'+String(d.filePath).replace(/\\/g,'/').toLowerCase():prior||'session:'+sessionKey+':'+d.id;
    if(prior&&prior.startsWith('session:')&&prior!==key){
      const old=localStorage.getItem('xkh.colors.'+prior);
      if(old){const list=Object.assign({},JSON.parse(localStorage.getItem('xkh.colors.'+key)||'{}'),JSON.parse(old));
        localStorage.setItem('xkh.colors.'+key,JSON.stringify(list));localStorage.removeItem('xkh.colors.'+prior);}
    }
    docKeys.set(d.id,key);return 'xkh.colors.'+key;
  }
  function labels(){return JSON.parse(localStorage.getItem(keyFor(doc))||'{}');}
  function saveLabel(id,value){const k=keyFor(doc),map=labels();if(value==='none')delete map[id];else map[id]=value;localStorage.setItem(k,JSON.stringify(map));}
  function paintCheck(input,img){
    if(!img)return;
    const state=input.indeterminate?'partial':input.checked?'check':'empty';
    const src=input.disabled&&!input.checked?'icons/check-disabled.png':'icons/box-'+state+'.png';
    if(img.getAttribute('src')!==src)img.setAttribute('src',src);
  }
  const excluded=new Set();
  let normalTotal=0,skipTotal=0,renameCount=0,pendingCount=0;
  let nodes=new Map(),focusedNode=null;
  let marked=null,scanError=null;
  let rowDrag=null,skipClick=null,lastNameClick=null,nextHistoryCheck=0;
  const canMark=id=>checked.has(id)||!!groupScopes.get(id)?.count;
  let previewSource=null,pictureFrame=null,images=new Map(),lastImageKey=null;
  const groupScopes=new Map(),dirtyGroups=new Set();
  function paintGroup(id){
    const n=nodes.get(id),group=groupScopes.get(id);
    if(!n||!n.box||!group)return;
    const all=group.count===group.members.length,mixed=group.count>0&&!all;
    n.box.checked=all;n.box.indeterminate=mixed;n.box.setAttribute('aria-checked',mixed?'mixed':String(all));
    paintCheck(n.box,n.checkImage);
    const tally=group.count+' / '+group.members.length;
    if(n.tally)n.tally.textContent=tally;
    const label=n.r.name+' · 已勾选 '+tally;
    n.box.setAttribute('aria-label',label);n.box.setAttribute('title',label);
  }
  function chooseRow(r,on){
    if(r.group||r.disabled||checked.has(r.id)===on)return false;
    if(on)excluded.delete(r.id);else excluded.add(r.id);
    const change=on?1:-1;
    if(on)checked.add(r.id);else checked.delete(r.id);
    const n=nodes.get(r.id);
    if(n){if(n.box){n.box.checked=on;paintCheck(n.box,n.checkImage);}if(on)n.row.classList.add('is-checked');else n.row.classList.remove('is-checked');}
    if(canRename(r))renameCount+=change;

    if(r.pending)pendingCount+=change;
    else for(const id of r.parents){const group=groupScopes.get(id);if(group){group.count+=change;dirtyGroups.add(id);}}
    return true;
  }
  function indexRows(){
    normalTotal=0;skipTotal=0;renameCount=0;pendingCount=0;
    groupScopes.clear();dirtyGroups.clear();
    for(const r of rows){
      if(r.group)continue;
      if(!r.disabled&&!r.pending){
        normalTotal++;
        for(const id of r.parents){
          if(!groupScopes.has(id))groupScopes.set(id,{members:[],count:0});
          const group=groupScopes.get(id);group.members.push(r);if(checked.has(r.id))group.count++;
        }
      }
      if(!r.contextOnly&&r.disabled)skipTotal++;
      if(checked.has(r.id)){if(canRename(r))renameCount++;if(r.pending)pendingCount++;}
    }
  }
  function reset(){
    excluded.clear();lastNameClick=null;skipClick=null;
    clearModifiers();anchor=null;marked=null;scanError=null;rows=[];checked.clear();closed.clear();hasRead=false;focus=null;nativeActive=null;focusEpoch++;created=null;editing=null;batch=null;popup=null;dialog=null;
    candidates=[];blankIds.clear();blankKey='';dismissed=false;picture=null;previewTicket++;
    groupScopes.clear();dirtyGroups.clear();normalTotal=skipTotal=renameCount=pendingCount=0;nodes.clear();images.clear();previewSource=null;lastImageKey=null;clearTimeout(previewTimer);
    el('scroll').scrollTop=0;show(el('veil'),false);show(el('inline-options'),false);fit();
  }
  function fit(){endPan();zoom=1;panX=panY=0;draw();}
  function limitPan(offset,image,viewport){
    // Keep a small part of the resource on screen, even when it fits within one axis.
    const edge=(viewport+image)/2-Math.min(18,image/2,viewport/2);
    return Math.max(-edge,Math.min(edge,offset));
  }
  function draw(){
    const stage=el('stage'),img=el('resource');
    el('fit').disabled=!picture;
    function clearMark(){show(el('focus-outline'),false);show(el('focus-label'),false);}
    show(img,!!picture);show(el('empty-preview'),!picture);
    if(!picture){clearMark();return;}
    const w=stage.clientWidth,h=stage.clientHeight;
    const scale=Math.min(1,(w-12)/picture.width,(h-12)/picture.height)*zoom;
    const iw=picture.width*scale,ih=picture.height*scale;
    panX=limitPan(panX,iw,w);
    panY=limitPan(panY,ih,h);
    img.style.width=iw+'px';img.style.height=ih+'px';img.style.left=((w-iw)/2+panX)+'px';img.style.top=((h-ih)/2+panY)+'px';
    stage.style.cursor=drag?'grabbing':'grab';
    const bounds=picture.locations&&picture.locations.get(marked),row=nodes.get(marked);
    if(!bounds||!row||!canMark(marked)){clearMark();return;}
    const left=(w-iw)/2+panX+bounds.left*scale,top=(h-ih)/2+panY+bounds.top*scale;
    const right=(w-iw)/2+panX+bounds.right*scale,bottom=(h-ih)/2+panY+bounds.bottom*scale;
    if(right<=0||bottom<=0||left>=w||top>=h){clearMark();return;}
    const outline=el('focus-outline'),label=el('focus-label');
    outline.style.left=left+'px';outline.style.top=top+'px';outline.style.width=(right-left)+'px';outline.style.height=(bottom-top)+'px';show(outline,true);
    label.textContent=row.r.name;label.style.maxWidth=w+'px';show(label,true);
    label.style.left=Math.max(0,Math.min(w-label.offsetWidth,left))+'px';label.style.top=Math.max(0,Math.min(h-16,top-16))+'px';
  }
  let previewTimer,autoAttempt=null,autoRetryAt=0,polling=false;
  let nativeActive=null,focusEpoch=0;
  function setFocus(id,locate=false){
    if(locate)marked=canMark(id)?id:null;
    if(focus===id){draw();return;}
    if(focusedNode)focusedNode.classList.remove('focus');
    focus=id;focusEpoch++;focusedNode=el('row-'+id);
    if(focusedNode)focusedNode.classList.add('focus');
    draw();
  }
  function previewChecks(){
    draw();preview();
  }
  function preview(exact=false){
    const ticket=++previewTicket;clearTimeout(previewTimer);
    if(previewSource!==doc){
      const sameView=previewSource&&doc&&previewSource.id===doc.id&&rules.sameFrame(previewSource.frame,doc.frame);
      if(!sameView){if(!previewSource||!doc||previewSource.id!==doc.id)picture=null;fit();}
      previewSource=doc;images.clear();lastImageKey=null;
    }
    const source=doc,count=checked.size,key=Array.from(checked).sort((a,b)=>a-b).join(',');
    const state=el('preview-state'),empty=el('empty-preview');
    function describe(p){state.textContent=p?[p.note,p.detail].filter(Boolean).join(' · '):'';
      const translucent=!!p&&rows.some(r=>checked.has(r.id)&&(r.opacity<255||r.fillOpacity<255));
      show(el('proof'),!!p&&!!p.approximate);
      stage.classList[translucent?'add':'remove']('alpha-preview');state.setAttribute('title',p&&p.detail||state.textContent);}
    empty.setAttribute('title','');show(el('retry'),!!scanError);show(el('proof'),false);
    if(scanError&&source&&source.frame&&picture&&count){
      state.textContent=scanError;state.setAttribute('title',scanError);draw();return;
    }
    if(scanError||!source||!hasRead||!source.frame||!count){
      picture=null;lastImageKey=null;fit();describe(null);
      empty.textContent=scanError?'选区读取失败':!source?'请先打开文档':!hasRead||!source.frame?'请先在画布上框选':!rows.some(r=>!r.group&&!r.disabled)?'框内没有可选图层':'请勾选要预览的图层';
      if(scanError){empty.setAttribute('title',scanError);state.textContent=scanError;}
      return;
    }
    if(!exact&&lastImageKey===key&&picture){describe(picture);return;}
    function apply(p){
      if(picture&&rules.sameFrame(pictureFrame,source.frame)&&picture.sourceBounds&&p.sourceBounds){
        const old=picture.sourceBounds,next=p.sourceBounds,w=stage.clientWidth-12,h=stage.clientHeight-12;
        const pixelsPerUnit=pic=>Math.min(1,w/pic.width,h/pic.height)*pic.width/(pic.sourceBounds.right-pic.sourceBounds.left);
        const before=pixelsPerUnit(picture)*zoom;
        panX+=(next.left+next.right-old.left-old.right)*before/2;
        panY+=(next.top+next.bottom-old.top-old.bottom)*before/2;
        zoom=before/pixelsPerUnit(p);
      }
      picture=p;pictureFrame=source.frame;lastImageKey=key;describe(p);const img=el('resource');if(img.getAttribute('src')!==p.src)img.setAttribute('src',p.src);draw();
    }
    function unavailable(message,detail=''){
      picture=null;lastImageKey=null;describe(null);fit();empty.textContent=message;empty.setAttribute('title',detail);
    }
    if(!exact&&images.has(key)){apply(images.get(key));return;}
    if(!picture)empty.textContent='正在合成勾选资源…';
    else state.textContent='正在更新预览…';
    const wanted=()=>ticket===previewTicket&&visible&&tab==='organize'&&!busy&&!batch&&!dialog&&doc===source;
    previewTimer=setTimeout(async()=>{
      if(!wanted())return;
      try{
        const subject=rows.filter(r=>checked.has(r.id));
        const p=await host.focusResource(source,subject,wanted,exact);
        if(!wanted())return;
        if(!p){unavailable('勾选资源在选区内没有可预览像素');return;}
        if(p.src.length<4000000){
          if(!images.has(key)&&images.size>=8)images.delete(images.keys().next().value);
          images.set(key,p);
        }
        apply(p);
      }catch(error){
        if(wanted()){
          if(error.code==='STALE_PREVIEW'){await work(()=>refresh(true));return;}
          if(!picture)unavailable('当前无法只读预览',error.message||String(error));
          show(el('proof'),true);
          state.textContent=error.message||String(error);
        }
      }
    },160);
  }
  const previewArea=el('preview-area'),stage=el('stage'),zoomInput=el('zoom-input');
  let scrollOrigin=null,scrollMonitor=null,lastWheel=0,lastWheelType='',pointer=null;
  function zoomBy(pixels,point){
    if(!picture||!pixels)return;
    const b=stage.getBoundingClientRect();
    const inside=point&&point.x>=b.left&&point.x<=b.right&&point.y>=b.top&&point.y<=b.bottom;
    const x=inside?point.x-b.left-b.width/2:0,y=inside?point.y-b.top-b.height/2:0;
    const old=zoom;
    zoom=Math.max(.125,Math.min(16,old*Math.exp(-Math.max(-500,Math.min(500,pixels))*.0023)));
    if(zoom===old)return;
    panX=x-(x-panX)*zoom/old;panY=y-(y-panY)*zoom/old;draw();
  }
  function centerScroll(){
    if(zoomInput.clientHeight<=0){scrollOrigin=null;return;}
    zoomInput.scrollTop=4096;scrollOrigin=zoomInput.scrollTop;
  }
  function nativeZoom(){
    if(!visible||tab!=='organize'||batch||dialog||zoomInput.clientHeight<=0)return;
    if(scrollOrigin===null){centerScroll();return;}
    const delta=zoomInput.scrollTop-scrollOrigin;
    if(!delta)return;
    centerScroll();
    if(!drag&&Date.now()-lastWheel>100)zoomBy(delta,pointer);
  }
  function stopMonitoring(){
    if(scrollMonitor!==null)clearInterval(scrollMonitor);
    scrollMonitor=null;pointer=null;
  }
  function trackPointer(e){
    pointer={x:e.clientX,y:e.clientY};
    if(scrollMonitor===null){
      if(scrollOrigin===null)centerScroll();
      scrollMonitor=setInterval(nativeZoom,60);
    }
  }
  zoomInput.addEventListener('scroll',nativeZoom);
  stage.addEventListener('pointerenter',trackPointer);stage.addEventListener('pointermove',trackPointer);
  stage.addEventListener('pointerleave',()=>{nativeZoom();stopMonitoring();});
  function wheelPixels(e){
    if(Number.isFinite(e.deltaY)&&e.deltaY)return e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?Math.max(1,stage.clientHeight):1);
    return -(e.wheelDeltaY||e.wheelDelta||0);
  }
  function previewWheel(e){
    e.preventDefault();e.stopPropagation();
    const delta=wheelPixels(e),now=Date.now();
    if(!delta)return;
    if(e.type!==lastWheelType&&now-lastWheel<60)return;
    lastWheel=now;lastWheelType=e.type;
    zoomBy(delta,{x:e.clientX,y:e.clientY});
  }
  function routeWheel(e){
    const list=el('scroll');
    if(dialog)return;
    if(tab==='gradient')return;
    if(tab==='clean'){if(!el('clean-scroll').contains(e.target)){el('clean-scroll').scrollTop+=wheelPixels(e);e.preventDefault();}return;}
    if(!batch){
      const b=previewArea.getBoundingClientRect();
      if(previewArea.contains(e.target)||(e.clientX>=b.left&&e.clientX<b.right&&e.clientY>=b.top&&e.clientY<b.bottom)){
        previewWheel(e);return;
      }
    }
    if(e.type==='wheel'&&!list.contains(e.target)){list.scrollTop+=wheelPixels(e);e.preventDefault();}
  }
  // Listen on the surface itself as well as the panel. Some UXP versions retarget wheel input.
  for(const name of ['wheel','mousewheel']){
    previewArea.addEventListener(name,previewWheel,{passive:false});
    el('panel').addEventListener(name,routeWheel,{passive:false});
  }
  el('fit').addEventListener('click',fit);
  function beginPan(e){
    if(!picture||drag||dialog||batch||tab!=='organize'||(e.button!=null&&e.button!==0))return;
    const coords=['client','page','screen'].find(key=>Number.isFinite(e[key+'X'])&&Number.isFinite(e[key+'Y']));
    if(!coords)return;
    e.preventDefault();e.stopPropagation();
    const surface=e.currentTarget;
    drag={coords,x:e[coords+'X'],y:e[coords+'Y'],px:panX,py:panY,id:e.pointerId,surface};
    if(e.pointerId!=null&&surface.setPointerCapture){
      try{surface.setPointerCapture(e.pointerId);}catch(_){/* Document listeners continue the gesture. */}
    }
    stage.style.cursor='grabbing';
  }
  function movePan(e){
    if(!drag||(e.pointerId!=null&&drag.id!=null&&e.pointerId!==drag.id))return;
    const x=e[drag.coords+'X'],y=e[drag.coords+'Y'];
    if(!Number.isFinite(x)||!Number.isFinite(y))return;
    e.preventDefault();e.stopPropagation();
    const px=drag.px+x-drag.x,py=drag.py+y-drag.y;
    if(px!==panX||py!==panY){panX=px;panY=py;draw();}
  }
  function endPan(e){
    if(!drag||(e&&e.pointerId!=null&&drag.id!=null&&e.pointerId!==drag.id))return;
    const {surface,id}=drag;drag=null;
    if(id!=null&&surface.releasePointerCapture){
      try{surface.releasePointerCapture(id);}catch(_){/* Capture may already be released. */}
    }
    stage.style.cursor=picture?'grab':'default';
  }
  // Receive gestures directly on the wheel surface. Native scroll views may consume
  // pointer transitions before they bubble to the stage or the document.
  for(const surface of [el('zoom-track'),zoomInput,stage]){
    for(const type of ['pointerdown','mousedown'])surface.addEventListener(type,beginPan);
    for(const type of ['pointermove','mousemove'])surface.addEventListener(type,movePan);
    for(const type of ['pointerup','mouseup','pointercancel','lostpointercapture'])surface.addEventListener(type,endPan);
    surface.addEventListener('dragstart',e=>e.preventDefault());
  }
  for(const type of ['pointermove','mousemove'])document.addEventListener(type,movePan);
  for(const type of ['pointerup','mouseup','pointercancel'])document.addEventListener(type,endPan);
  window.addEventListener('blur',()=>{endPan();stopMonitoring();});

  function clearFrame(current,message){
    reset();
    doc={id:current.id,name:current.name,width:current.width,height:current.height,rows:[],containers:[],frame:null};
    render();preview();
    el('empty-preview').textContent=message;status();
  }
  async function refresh(explicit=false){
    const ticket=++readTicket,prior=doc,oldRows=new Map(rows.map(r=>[r.id,r]));
    const current=await host.current();if(ticket!==readTicket)return;
    if(!current){reset();doc=null;status();render();preview();return;}
    const same=prior&&prior.id===current.id;
    const read=explicit||!!(same&&hasRead);
    if(read){scanError=null;status();}
    let fresh;
    try{
      fresh=read?await host.readFrame(current):{id:current.id,name:current.name,width:current.width,height:current.height,rows:[],containers:[],frame:null};
    }catch(error){
      if(ticket!==readTicket)return;
      const active=await host.current();
      if(ticket!==readTicket)return;
      if(!active||active.id!==current.id){await refresh(false);return;}
      const message='请重新读取选区。';
      if(!same||!hasRead||!prior.frame){
        clearFrame(active,message);
      }else{
        // Keep the last successful checkbox draft on a temporary failure. Discard
        // it only if Photoshop positively reports a different marquee.
        let stamp;
        try{stamp=await host.marqueeStamp(current);}catch(_){}
        if(ticket!==readTicket)return;
        if(stamp!==undefined&&stamp!==prior.marqueeStamp)clearFrame(current,'选框已变化，等选框稳定后重新读取。');
      }
      if(Number(error.number)===9)autoRetryAt=Date.now()+1500;
      const reason=Number(error.number)===9?'Photoshop 正在执行其他操作。':(error.message||String(error));
      scanError=reason;preview();return;
    }
    if(ticket!==readTicket)return;
    const active=await host.current();if(ticket!==readTicket)return;
    if(!active||active.id!==current.id){await refresh(false);return;}
    if(!fresh){clearFrame(current,'选框已变化，等选框稳定后重新读取。');autoAttempt=null;return;}
    if(read){autoAttempt=current.id+'|'+fresh.marqueeStamp;autoRetryAt=0;}
    if(!same)reset();
    const keep=same&&rules.sameFrame(prior.frame,fresh.frame);
    if(!keep)excluded.clear();
    const next=rules.readRows(fresh);
    const live=new Set(next.map(r=>r.id));for(const id of excluded)if(!live.has(id))excluded.delete(id);
    checked=new Set(next.filter(r=>!r.group&&!r.disabled&&(keep&&oldRows.has(r.id)?checked.has(r.id)&&(!r.pending||oldRows.get(r.id).pending):!r.pending)).map(r=>r.id));
    if(!keep){clearModifiers();anchor=null;marked=null;closed.clear();if(explicit||!same)created=null;editing=null;popup=null;focus=null;}
    doc=fresh;hasRead=read;rows=next;indexRows();
    candidates=rules.relatedEmpties(doc,rows);
    const key=JSON.stringify([doc.id,doc.frame&&[rules.rectKey(doc.frame),doc.frame.maskKey],candidates.map(r=>[r.id,r.path,r.leftHit,r.rightHit,r.beforeId,r.afterId])]);
    if(key!==blankKey){blankIds=new Set(candidates.map(r=>r.id));blankKey=key;dismissed=false;}
    if(created){const g=doc.rows.find(r=>r.group&&r.id===created.id);created=g?{id:g.id,name:g.name,locked:g.locked}:null;}
    if(!rows.some(r=>r.id===focus))focus=null;
    if(!canMark(marked))marked=null;
    if(anchor&&!rows.some(r=>r.id===anchor.id&&!r.group&&!r.disabled&&!r.pending&&!r.parents.some(id=>closed.has(id))))anchor=null;
    nativeActive=read?fresh.activeID:null;focusEpoch++;
    render();preview();
  }
  async function work(action, allowNewDocument=false){
    if(busy)return;finishRowDrag();busy=true;previewTicket++;clearTimeout(previewTimer);footer();
    try{
      const active=await host.current();
      if(!allowNewDocument&&(!doc||!active||active.id!==doc.id)){await refresh();status('当前文档已切换，请在新文档重新确认。',true);return;}
      await action();
    }catch(error){
      const message=error.message||String(error);
      if(error.code==='STALE_SCOPE'||error.code==='STALE_NAMES'){
        if(dialog)closeDialog(false);
        if(batch)endBatch();
        stopEdit();
        await refresh(true);
      }
      status(message,true);
      if(dialog==='group'||dialog==='color'){el('dialog-info').className='dialog-error';el('dialog-info').textContent=message;}
    }
    finally{
      busy=false;
      footer();counts();if(!dialog&&!batch&&hasRead)preview();
      if(!batch){
        for(const n of nodes.values()){
          if(n.box){n.box.disabled=!n.r.group&&!!n.r.disabled;paintCheck(n.box,n.checkImage);}
          if(n.lock)n.lock.setAttribute('aria-disabled',String(!!(n.r.inherited||(n.r.selfLocked&&!n.r.fullyLocked))));
        }
        if(editing&&el('inline-name')){closeOptions();el('inline-name').focus();}
      }
    }
  }
  function footer(){

    const reason=!doc?'请先读取画布框选':!checked.size?'请先勾选要整理的资源。':'';
    el('retry').disabled=busy||!doc;
    el('select-ps').disabled=busy||!checked.size;el('rename-many').disabled=busy||!renameCount;
    el('create').disabled=busy||(created?created.locked:!!reason);
    el('create-label').textContent=created?'定位新组':'打组';
    el('create').setAttribute('aria-label',created?'在 PS 中定位':'创建分组');
    el('create').setAttribute('title',created?(created.locked?'先解锁新组':'定位新组'):reason||'创建分组');
    el('created').textContent=created?'已创建「'+created.name+'」':checked.size&&reason?reason:'';
    if(created&&created.locked){el('created').appendChild(button('flat','解锁','解锁新组',()=>work(async()=>{await host.setLock(doc.id,created.id,false);await refresh();})));}
    show(el('main-actions'),!batch,'flex');show(el('batch-actions'),!!batch,'flex');if(batch)validateBatch();
  }
  const selectedRows=()=>rows.filter(r=>checked.has(r.id));
  const canRename=r=>(!r.contextOnly||r.group)&&!r.artboard&&!r.locked&&!r.background;
  const manual=()=>selectedRows().filter(r=>r.pending).map(r=>r.id);
  function counts(){
    for(const id of dirtyGroups)paintGroup(id);dirtyGroups.clear();
    const confirmed=checked.size-pendingCount,skip=skipTotal;
    const a=el('all');a.checked=normalTotal>0&&confirmed===normalTotal;a.indeterminate=confirmed>0&&confirmed<normalTotal;

    a.setAttribute('aria-checked',a.indeterminate?'mixed':String(a.checked));
    a.disabled=busy||!normalTotal;el('all-label').disabled=a.disabled;paintCheck(a,el('all-image'));
    el('count').textContent='已选 '+checked.size+' 层'+(skip?'　跳过 '+skip+' 层':'');
  }
  function render(){

    show(el('preview-area'),!batch);show(el('organize'),!batch);show(el('batch'),!!batch);
    show(el('blanks'),!!candidates.length&&!dismissed,'flex');el('blank-count').textContent='ⓘ　发现 '+candidates.length+' 个空白层';
    counts();renderRows();footer();draw();
  }
  function selectionChanged(){
    if(!canMark(marked))marked=null;
    created=null;counts();footer();previewChecks();
  }
  function resourceCheck(r,on,shift){
    if(r.pending){
      if(!shift&&chooseRow(r,on))selectionChanged();
      return;
    }
    let span=[];
    if(shift&&anchor)span=require('./cleanup.js').range(rows,closed,anchor.id,r.id);
    if(span.length)on=anchor.on;
    else{anchor={id:r.id,on};span=[r];}
    let changed=false;
    for(const item of span)if(chooseRow(item,on))changed=true;
    const control=nodes.get(r.id);if(control&&control.box)control.box.checked=checked.has(r.id);
    if(changed)selectionChanged();
  }
  function groupCheck(r){
    const group=groupScopes.get(r.id);
    if(!group)return;
    const on=group.count!==group.members.length;
    for(const item of group.members)chooseRow(item,on);
    selectionChanged();
  }
  function attachCheck(controls,slot){
    const {r}=controls,box=make('input');box.setAttribute('type','checkbox');
    box.className=r.group?'group-check':'resource-check';
    box.setAttribute('aria-label','勾选 '+r.name);box.disabled=busy||(!r.group&&r.disabled);
    box.checked=checked.has(r.id);controls.box=box;slot.appendChild(box);
    const img=make('img','check-image');img.setAttribute('alt','');slot.appendChild(img);controls.checkImage=img;paintCheck(box,img);
    if(r.group)paintGroup(r.id);
    // UXP hosts can deliver change alone, click alone, or both in either order.
    // Both routes use the same pre-gesture state and apply the command once.
    let gesture=null;
    const begin=e=>{gesture={done:false,shift:shiftPressed(e),on:!checked.has(r.id)};};
    function apply(e){
      const g=gesture||{done:false,shift:false,on:r.group?false:box.checked};
      gesture=g;
      if(g.done){if(r.group)paintGroup(r.id);else box.checked=checked.has(r.id);return;}
      g.done=true;
      if(!busy&&!dialog&&nodes.get(r.id)===controls){
        if(r.group)groupCheck(r);
        else if(!r.disabled)resourceCheck(r,g.on,shiftPressed(e)||g.shift);
      }
      if(r.group)paintGroup(r.id);else box.checked=checked.has(r.id);
      setTimeout(()=>{if(gesture===g)gesture=null;},0);
    }
    box.addEventListener('pointerdown',begin);
    box.addEventListener('keydown',e=>{if(e.key===' '||e.code==='Space')begin(e);});
    box.addEventListener('click',e=>{e.stopPropagation();apply(e);});
    box.addEventListener('change',apply);
    slot.addEventListener('click',e=>{
      if(e.target===box||box.disabled||busy||dialog)return;
      begin(e);apply(e);e.stopPropagation();
    });
  }
  function focusName(r,event){
    if(busy||dialog||batch)return;
    if(skipClick&&skipClick.id===r.id&&Date.now()<skipClick.until){skipClick=null;return;}
    if(editing)stopEdit();
    const now=Date.now(),last=lastNameClick;
    lastNameClick={id:r.id,time:now};
    setFocus(r.id,true);
    if(event.detail>=2||last&&last.id===r.id&&now-last.time<400)startEdit(r);
  }
  function point(e){
    for(const prefix of ['client','page']){
      const x=e[prefix+'X'],y=e[prefix+'Y'];
      if(Number.isFinite(x)&&Number.isFinite(y))return {x,y};
    }
    return null;
  }
  function startRowDrag(e,r){
    const p=point(e);
    if(!p||!host.moveToFolder||r.group||r.disabled||busy||dialog||batch||editing||rowDrag||
       (e.button!=null&&e.button>0)||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey)return;
    rowDrag={r,x:p.x,y:p.y,source:doc,pointer:e.pointerId,surface:e.currentTarget,active:false,target:null};
    const d=rowDrag;
    d.arm=setTimeout(()=>{
      if(rowDrag!==d)return;
      d.ready=true;
      nodes.get(d.r.id)?.row.classList.add('drag-ready');
      if(d.lastPoint)trackRowDrag(d,d.lastPoint);
    },300);
  }
  function destinations(r){
    const by=new Map(doc.rows.map(item=>[item.id,item])),board=item=>item.parents.find(id=>by.get(id)?.artboard);
    return doc.rows.filter(f=>f.group&&!f.artboard&&!f.locked&&f.id!==rules.parentOf(r)&&board(f)===board(r));
  }
  function prepareDropRows(d){
    d.targets=new Map();
    for(const folder of destinations(d.r)){
      const existing=nodes.get(folder.id);
      if(existing&&!folder.parents.some(id=>closed.has(id))){
        d.targets.set(folder.id,existing.row);
        continue;
      }
      // Empty, folded and off-selection groups have no visible row to drop onto.
      if(!d.extra){d.extra=make('div','drop-folders');el('rows').appendChild(d.extra);}
      const row=make('div','layer-row group-row');
      row.appendChild(icon('folder'));row.appendChild(make('span','layer-name',folder.path));
      d.extra.appendChild(row);d.targets.set(folder.id,row);
    }
  }
  function folderAt(x,y,fresh=false){
    const viewport=el('scroll').getBoundingClientRect();
    if(x<viewport.left||x>=viewport.right||y<viewport.top||y>=viewport.bottom)return null;
    // Captured events retain the source as their target in some hosts.
    const d=rowDrag,offset=el('scroll').scrollTop||0;
    if(fresh||!d.rects||d.viewportWidth!==viewport.width){
      d.viewportWidth=viewport.width;
      d.rects=[];
      for(const [id,row] of d.targets){
        const b=row.getBoundingClientRect();
        d.rects.push({id,left:b.left-viewport.left,right:b.right-viewport.left,
          top:b.top-viewport.top+offset,bottom:b.bottom-viewport.top+offset});
      }
    }
    const localX=x-viewport.left,localY=y-viewport.top+offset;
    for(const b of d.rects)if(localX>=b.left&&localX<b.right&&localY>=b.top&&localY<b.bottom)return b.id;
    return null;
  }
  function openDestinations(){
    const r=nodes.get(focus)?.r,source=doc;
    if(!r||busy||dialog||r.group||r.disabled)return;
    const folders=destinations(r);
    scroll=el('scroll').scrollTop;
    const body=el('dialog-body');body.innerHTML='';dialog='move';
    el('dialog-title').textContent='移入文件夹';el('dialog-info').textContent=r.path;
    el('cancel').textContent='取消';show(el('confirm'),false);
    if(!folders.length)body.appendChild(make('span','muted','同画板内没有其他可用文件夹'));
    for(const folder of folders)body.appendChild(button('destination',folder.path,folder.path,()=>{
      if(busy||doc!==source)return;
      closeDialog(false);moveResource(r,folder.id);
    }));
    el('veil').className='';show(el('veil'),true,'flex');
  }
  function moveResource(r,id){
    const target=doc.rows.find(item=>item.id===id);
    if(!target)return;
    work(async()=>{
      if(await host.moveToFolder(doc.id,r.id,id,doc.frame,manual(),rules.parentOf(r))){
        for(const k of [...target.parents,id])closed.delete(k);
        await refresh();status('已移入「'+target.name+'」。'+(target.hasEffects||target.hasMask?'外观随目标文件夹变化。':''));
      }
    });
  }
  function paintDrop(d,target){
    if(d.target===target)return;
    if(d.target!==null)d.targets.get(d.target)?.classList.remove('drop-target');
    d.target=target;
    if(target!==null)d.targets.get(target)?.classList.add('drop-target');
    const folder=target===null?null:doc.rows.find(r=>r.id===target);
    el('drag-hint').textContent=folder?d.r.name+' → '+folder.path:'';
  }
  function moveRowDrag(e){
    const d=rowDrag;
    if(!d||e.pointerId!=null&&d.pointer!=null&&d.pointer!==e.pointerId)return;
    const p=point(e);if(!p)return;
    if(d.lastPoint&&p.x===d.lastPoint.x&&p.y===d.lastPoint.y)return;
    d.lastPoint=p;trackRowDrag(d,p);
    if(d.active)e.preventDefault();
  }
  function trackRowDrag(d,p){
    if(!d.active){
      if(!d.ready||Math.hypot(p.x-d.x,p.y-d.y)<7)return;
      if(d.r.clipped||d.r.linked){status('存在剪切或链接依赖，不能单独移动。',true);finishRowDrag();return;}
      d.active=true;prepareDropRows(d);
      if(d.pointer!=null&&d.surface.setPointerCapture){
        try{d.surface.setPointerCapture(d.pointer);}catch(_){}
      }
      const sourceNode=nodes.get(d.r.id);
      if(sourceNode){sourceNode.row.classList.add('drag-source');d.badge=icon('drag');d.badge.className='type-icon';sourceNode.row.appendChild(d.badge);}
      lastNameClick=null;
      d.edgeTimer=setInterval(()=>{
        if(!rowDrag||!d.edge)return;
        el('scroll').scrollTop+=d.edge;
        paintDrop(d,folderAt(d.lastX,d.lastY));
      },38);
    }
    d.lastX=p.x;d.lastY=p.y;
    const rect=el('scroll').getBoundingClientRect();
    d.edge=p.x<rect.left||p.x>=rect.right||p.y<rect.top||p.y>=rect.bottom?0:
      p.y<rect.top+24?-9:p.y>rect.bottom-24?9:0;
    paintDrop(d,folderAt(p.x,p.y));
  }
  function finishRowDrag(e,drop=false){
    const d=rowDrag;
    if(!d||e&&e.pointerId!=null&&d.pointer!=null&&d.pointer!==e.pointerId)return;
    const p=d.active&&drop&&point(e),id=p?folderAt(p.x,p.y,true):null;
    rowDrag=null;
    if(d.extra)d.extra.parentNode.removeChild(d.extra);
    clearTimeout(d.arm);clearInterval(d.edgeTimer);if(d.badge&&d.badge.parentNode)d.badge.parentNode.removeChild(d.badge);
    nodes.get(d.r.id)?.row.classList.remove('drag-ready');
    nodes.get(d.r.id)?.row.classList.remove('drag-source');
    if(!d.active)return;
    if(d.pointer!=null&&d.surface.releasePointerCapture){
      try{d.surface.releasePointerCapture(d.pointer);}catch(_){}
    }
    paintDrop(d,null);
    skipClick={id:d.r.id,until:Date.now()+280};
    if(d.source!==doc||tab!=='organize')return;
    if(id===null){if(drop)status('请松开在其他可用文件夹上，或按 Alt+M 选择目标。');return;}
    e.preventDefault();moveResource(d.r,id);
  }
  for(const type of ['pointermove','mousemove'])document.addEventListener(type,moveRowDrag);
  for(const type of ['pointerup','mouseup'])document.addEventListener(type,e=>finishRowDrag(e,true));
  document.addEventListener('pointercancel',e=>finishRowDrag(e));
  window.addEventListener('blur',()=>finishRowDrag());
  function icon(name){const img=make('img');img.setAttribute('src','icons/'+name+'.png');img.setAttribute('alt','');return img;}
  function renderRows(){
    finishRowDrag();
    const list=el('rows');list.innerHTML='';nodes.clear();focusedNode=null;
    const containers=new Map(),maxDepth=rows.reduce((depth,row)=>Math.max(depth,row.depth),1);
    const indentStep=Math.min(18,el('panel').clientWidth*.33/maxDepth);
    const localLabels=doc?labels():{};
    for(const r of rows){
      const parent=containers.get(rules.parentOf(r))||list;
      const row=make('div','layer-row'+(r.id===focus?' focus':'')+(r.disabled?' protected':''));row.id='row-'+r.id;const controls={r,row};if(checked.has(r.id))row.classList.add('is-checked');nodes.set(r.id,controls);if(r.id===focus)focusedNode=row;
      if(r.group)row.classList.add('group-row');
      const slot=make('span','check-slot');
      const indent=make('span','indent');if(r.depth)indent.classList.add('branch');indent.style.width=r.depth*indentStep+'px';row.appendChild(slot);row.appendChild(indent);
      if(r.group){
        const children=make('div','folder-children');containers.set(r.id,children);
        const toggle=iconAction('folder-toggle','展开或折叠 '+r.name,()=>{
          if(closed.has(r.id))closed.delete(r.id);else{
            closed.add(r.id);const start=anchor&&nodes.get(anchor.id);if(start&&start.r.parents.includes(r.id))anchor=null;
          }
          paintFolder();
        });
        const arrow=icon('caret-open');toggle.appendChild(arrow);
        function paintFolder(){const open=!closed.has(r.id);show(children,open);arrow.setAttribute('src','icons/caret-'+(open?'open':'closed')+'.png');toggle.setAttribute('aria-expanded',String(open));}
        paintFolder();row.appendChild(toggle);
      }
      if(r.group?groupScopes.has(r.id):!r.contextOnly)attachCheck(controls,slot);
      if(r.group){
        const value=localLabels[r.id]||'none',preset=colors.find(v=>v[0]===value);
        const folder=colorControl('swatch folder-icon','修改「'+r.name+'」的色标（'+(preset?preset[1]:value)+'）',
          preset?preset[2]:value,()=>openDialog('color',r));
        folder.appendChild(icon('folder'));row.appendChild(folder);
      }else if(r.clipped){
        const clip=icon('clip');clip.className='type-icon';clip.setAttribute('title','剪切蒙版');row.appendChild(clip);
      }
      if(!r.group){
        const kind=r.hasEffects?'layer-effects':r.kind===3?'layer-text':'layer-image';
        const img=icon(kind);img.className='type-icon'+(r.hasEffects?' fx-mark':'');img.setAttribute('title',r.hasEffects?'图层样式':r.kind===3?'文字图层':'图像图层');row.appendChild(img);
      }
      const frame=make('span','row-frame');row.appendChild(frame);
      {
        const name=make('div','layer-name',r.name);
        name.setAttribute('role','button');name.setAttribute('tabindex','0');name.setAttribute('title',r.path);
        name.addEventListener('click',e=>{e.stopPropagation();focusName(r,e);});
        name.addEventListener('dblclick',e=>{e.stopPropagation();if(!editing)startEdit(r);});
        name.addEventListener('keydown',e=>{
          if(e.key==='Enter'&&!editing){e.preventDefault();setFocus(r.id,true);startEdit(r);}
        });
        for(const type of ['pointerdown','mousedown']){
          name.addEventListener(type,e=>startRowDrag(e,r));
          if(!r.group)row.addEventListener(type,e=>{
            if(!slot.contains(e.target)&&!(controls.lock&&controls.lock.contains(e.target)))startRowDrag(e,r);
          });
        }
        for(const type of ['pointermove','mousemove'])name.addEventListener(type,moveRowDrag);
        for(const type of ['pointerup','mouseup'])name.addEventListener(type,e=>finishRowDrag(e,true));
        name.addEventListener('dragstart',e=>e.preventDefault());
        controls.name=name;row.appendChild(name);
        if(editing&&editing.id===r.id)mountEditor(controls);
      }
      if(r.group){
        const label=(r.locked?'解锁 ':'锁定 ')+r.name;
        const lock=iconAction('lock',label,toggleLock);
        lock.setAttribute('aria-pressed',String(!!r.locked));lock.appendChild(icon(r.locked?'lock-closed':'lock-open'));
        function toggleLock(){
          if(busy||lock.getAttribute('aria-disabled')==='true')return;
          work(async()=>{
            await host.setLock(doc.id,r.id,!r.fullyLocked);await refresh();
            status(r.fullyLocked?'已解锁，可重新勾选。':'已锁定，组内图层已跳过。');
          });
        }
        controls.lock=lock;lock.setAttribute('aria-disabled',String(!!(busy||r.inherited||(r.selfLocked&&!r.fullyLocked))));row.appendChild(lock);
        if(controls.box){controls.tally=make('span','scope-count');row.appendChild(controls.tally);paintGroup(r.id);}
      }
      const mark=r.inherited?'上级已锁定':r.locked?'已锁定':r.pending?'待核对':r.clipped?'剪切蒙版':r.transparencyLocked?'透明像素锁定':'';
      if(r.transparencyLocked){
        const badge=icon('lock-transparency');badge.className='type-icon';badge.setAttribute('title','仅锁定透明像素');row.appendChild(badge);
      }
      if(r.inherited){
        row.appendChild(button('mark',mark,'定位到锁定的父文件夹',()=>{
          const id=r.parents.slice().reverse().find(k=>nodes.has(k)&&nodes.get(k).r.selfLocked);
          if(id===undefined)return;
          const group=nodes.get(id).r;group.parents.forEach(k=>closed.delete(k));
          renderRows();setFocus(id);const target=el('row-'+id);
          if(target.scrollIntoView)target.scrollIntoView({block:'nearest'});
          const control=nodes.get(id).lock;if(control)control.focus();
        }));
      }else if(mark)row.appendChild(make('span','mark',mark));
      else if(r.visibility==='unverified'){
        const badge=make('span','mark','遮挡未确认');
        badge.setAttribute('title','已按选区命中，可通过复选框调整。当前无法核实遮挡。');row.appendChild(badge);
      }
      else if(!r.group&&Number.isFinite(r.opacity)&&r.opacity<255)row.appendChild(make('span','mark',Math.round(100*r.opacity/255)+'%'));
      parent.appendChild(row);if(r.group)parent.appendChild(containers.get(r.id));
    }
  }
  function toggleAll(){
    if(busy)return;
    const on=checked.size-pendingCount<normalTotal;
    for(const r of rows){
      if(r.group||r.disabled||r.pending)continue;
      chooseRow(r,on);
    }
    selectionChanged();
  }
  el('all').addEventListener('change',toggleAll);el('all-label').addEventListener('click',toggleAll);
  el('proof').addEventListener('click',()=>{if(!busy&&!dialog&&!batch)preview(true);});
  el('retry').addEventListener('click',()=>work(()=>refresh(true),true));
  el('select-ps').addEventListener('click',()=>work(async()=>{
    const n=await host.pick(doc.id,selectedRows().map(r=>r.id),doc.frame,manual());status('已在 PS 中选中 '+n+' 层。');
  }));
  function closeOptions(){popup=null;show(el('inline-options'),false);}
  function openOptions(input,mode){
    const items=naming.suggestions(input.value).filter(term=>term.prefix);
    popup=input.value.trim()?{mode,input,items,active:0}:null;
    paintOptions();
  }
  function paintOptions(){
    const inline=el('inline-options');
    inline.innerHTML='';show(inline,false);
    if(!popup)return;
    const {input,items,mode}=popup,box=inline;
    const list=make('div','options');list.setAttribute('role','listbox');
    if(!items.length)list.appendChild(make('span','muted','未匹配到规范'));
    items.forEach((item,i)=>{
      const opt=button('option','',item.stem+' '+item.label,()=>choose(item));opt.setAttribute('role','option');opt.setAttribute('aria-selected',String(i===popup.active));
      opt.appendChild(make('b','',item.stem));opt.appendChild(make('span','',item.label));list.appendChild(opt);
    });box.appendChild(list);
    if(mode==='inline'){
      show(inline,true);
      const p=el('panel').getBoundingClientRect(),r=input.getBoundingClientRect(),bottom=el('main-actions').getBoundingClientRect().top;
      const h=Math.min(146,Math.max(32,items.length*28+5)),width=Math.min(Math.max(170,r.width),p.width-16);
      inline.style.width=width+'px';inline.style.left=Math.max(4,Math.min(r.left-p.left,p.width-width-4))+'px';
      inline.style.top=(r.bottom+h>bottom && r.top-p.top>h? r.top-p.top-h:r.bottom-p.top)+'px';
    }
  }
  function choose(item){
    if(!popup)return;const {mode,input}=popup;input.value=item.stem;
    if(mode==='inline')editing.value=item.stem;
    closeOptions();input.focus();if(input.setSelectionRange)input.setSelectionRange(input.value.length,input.value.length);
  }
  function editKey(e,input,mode){
    if(e.isComposing||e.keyCode===229)return;
    if(popup&&popup.mode===mode){
      const list=popup.items;
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeOptions();return;}
      if(list.length&&['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();popup.active=(popup.active+(e.key==='ArrowDown'?1:-1)+list.length)%list.length;paintOptions();return;}
      if(list.length&&e.key==='Enter'){e.preventDefault();e.stopPropagation();choose(list[popup.active]);return;}
    }
    if(mode==='inline'&&e.key==='Enter'){e.preventDefault();e.stopPropagation();commitEdit();}
    if(mode==='inline'&&e.key==='Escape'){e.preventDefault();e.stopPropagation();stopEdit();}
    if(e.key==='ArrowDown'&&!popup){e.preventDefault();openOptions(input,mode);}
  }
  function mountEditor(controls){
    const input=make('input','inline-input');
    input.id='inline-name';input.setAttribute('type','text');input.setAttribute('aria-label','图层新名称');input.value=editing.value;
    controls.row.insertBefore(input,controls.name);show(controls.name,false);
    input.addEventListener('input',()=>{editing.value=input.value;openOptions(input,'inline');});
    input.addEventListener('keydown',e=>editKey(e,input,'inline'));
    return input;
  }
  function stopEdit(){
    if(editing){
      const control=nodes.get(editing.id),input=el('inline-name');
      if(input&&input.parentNode)input.parentNode.removeChild(input);
      if(control&&control.name)control.name.style.display='';
    }
    editing=null;closeOptions();
  }
  function startEdit(r){
    if(!canRename(r)||busy||dialog||batch)return;
    lastNameClick=null;
    stopEdit();const control=nodes.get(r.id);if(!control)return;
    setFocus(r.id);editing={id:r.id,old:r.name,value:r.name};const inp=mountEditor(control);inp.focus();if(inp.select)inp.select();
  }
  function commitEdit(){
    if(!editing)return;
    const e=editing,next=(el('inline-name')?.value??e.value).trim();if(!next){status('名称不能为空。',true);return;}
    if(next===e.old){stopEdit();return;}
    work(async()=>{await host.rename(doc.id,[{id:e.id,name:e.old,nextName:next}],false,doc.frame,manual());editing=null;closeOptions();await refresh();status('已修改图层名称。');});
  }
  document.addEventListener('keydown',e=>{
    if(tab!=='organize')return;
    if(e.key==='Escape'&&rowDrag){e.preventDefault();finishRowDrag();return;}
    if(e.altKey&&(e.key==='m'||e.key==='M')&&!batch&&!dialog&&!editing){e.preventDefault();openDestinations();return;}
    if(e.key==='F2'&&!batch&&!dialog&&!editing){const r=rows.find(v=>v.id===focus);if(r){e.preventDefault();startEdit(r);}}
    if(e.key==='Escape'&&dialog&&!busy){e.preventDefault();closeDialog(false);}
  });
  el('scroll').addEventListener('scroll',()=>{if(popup&&popup.mode==='inline')paintOptions();});
  function startBatch(){
    if(busy||dialog)return;
    const target=selectedRows().filter(canRename);
    if(!target.length)return;
    previewTicket++;clearTimeout(previewTimer);stopEdit();scroll=el('scroll').scrollTop;
    batch={rows:target.map(r=>({id:r.id,name:r.name,nextName:r.name})),mode:'standard',frame:doc.frame,manual:manual()};
    el('prefix').value='ui';el('name-type').value='icon';el('separator').value='_';
    el('template').value='活动入口-{序号}';el('code').value='01';el('batch-count').textContent='已勾选 '+target.length+' 层';
    status();render();batchMode('standard');el('scroll').scrollTop=0;el('prefix').focus();
  }
  function endBatch(){
    batch=null;closeOptions();render();el('scroll').scrollTop=scroll;preview();
  }
  function recompute(){
    if(!batch)return;
    try{
      const names=naming.batchNames(batch.rows.length,{mode:batch.mode,code:el('code').value,
        prefix:el('prefix').value,type:el('name-type').value,separator:el('separator').value,template:el('template').value});
      batch.rows.forEach((r,i)=>r.nextName=names[i]);batch.error='';status();
    }catch(e){batch.error=e.message;status(e.message,true);}
    renderDrafts();
  }
  function renderDrafts(){
    const box=el('drafts');box.innerHTML='';
    for(const r of batch.rows){
      const row=make('div','draft-row');row.appendChild(make('span','',r.name));const inp=make('input');inp.setAttribute('type','text');inp.value=r.nextName;
      inp.setAttribute('aria-label','新名称 '+r.name);inp.addEventListener('input',()=>{r.nextName=inp.value;validateBatch();});
      row.appendChild(inp);box.appendChild(row);const note=make('div','validation');box.appendChild(note);r.input=inp;r.note=note;
    }
    validateBatch();
  }
  function validateBatch(){
    if(!batch)return;
    const ids=new Set(batch.rows.map(r=>r.id)),counts=new Map();
    for(const r of doc.rows)if(!ids.has(r.id)){const k=r.name.toLowerCase();counts.set(k,(counts.get(k)||0)+1);}
    for(const r of batch.rows){const k=r.nextName.trim().toLowerCase();counts.set(k,(counts.get(k)||0)+1);}
    let changed=false,valid=!batch.error;
    for(const r of batch.rows){
      const n=r.nextName.trim(),diff=n!==r.name;let error='';
      if(!n)error='名称不能为空';else if(/[\u0000-\u001f\u007f]/.test(n))error='名称含控制字符';
      else if(diff&&counts.get(n.toLowerCase())>1)error='名称已被占用';
      if(r.input){r.input.setAttribute('aria-invalid',String(!!error));r.note.textContent=error;show(r.note,!!error);}
      valid=valid&&!error;changed=changed||diff;
    }
    el('apply').disabled=busy||!valid||!changed;
  }
  el('rename-many').addEventListener('click',startBatch);
  for(const [id,label] of naming.resourceTypes){
    const opt=make('option','',id+' · '+label);opt.setAttribute('value',id);el('name-type').appendChild(opt);
  }
  function batchMode(mode){
    batch.mode=mode;
    const standard=mode==='standard';
    show(el('norm-fields'),standard,'flex');show(el('sep-field'),standard,'flex');show(el('free-fields'),!standard,'flex');
    el('norm-mode').setAttribute('aria-pressed',String(standard));el('free-mode').setAttribute('aria-pressed',String(!standard));recompute();
  }
  el('norm-mode').addEventListener('click',()=>batchMode('standard'));
  el('free-mode').addEventListener('click',()=>batchMode('free'));
  for(const id of ['prefix','template','code'])el(id).addEventListener('input',recompute);
  for(const id of ['name-type','separator'])el(id).addEventListener('change',recompute);
  el('cancel-batch').addEventListener('click',()=>{if(!busy){status();endBatch();}});
  el('apply').addEventListener('click',()=>work(async()=>{
    const data=batch.rows.map(r=>({id:r.id,name:r.name,nextName:r.nextName.trim()}));
    const n=await host.rename(doc.id,data,true,batch.frame,batch.manual);
    endBatch();await refresh();status('已命名 '+n+' 层。');
  }));
  function closeDialog(keep){
    if(dialog==='move')show(el('confirm'),true);
    if(dialog==='blanks'&&keep)dismissed=true;
    dialog=null;show(el('veil'),false);render();el('scroll').scrollTop=scroll;if(!busy)preview();
  }
  function blankCount(){
    el('dialog-info').textContent='已选 '+blankIds.size+' / '+candidates.length+' 层';
    el('confirm').textContent='删除 '+blankIds.size+' 层';el('confirm').disabled=!blankIds.size||busy;
  }
  const colors=[
    ['none','无色','transparent'],['red','红色','#df6662'],['orange','橙色','#ea9c53'],['yellowColor','黄色','#e8ca60'],
    ['grain','绿色','#71b478'],['blue','蓝色','#58a0e0'],['violet','紫色','#a38bd8'],['gray','灰色','#939699'],
    ['magenta','洋红','#d769ab'],['seafoam','海绿','#67bfac'],['indigo','靛蓝','#7974be'],['fuchsia','紫红','#c975d5']
  ];
  function iconAction(cls,title,onClick){
    const chip=make('div',cls);
    chip.setAttribute('role','button');chip.setAttribute('tabindex','0');
    chip.setAttribute('title',title);chip.setAttribute('aria-label',title);
    chip.addEventListener('click',e=>{e.stopPropagation();onClick();});
    chip.addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();if(!e.repeat)onClick();}
    });
    return chip;
  }
  function colorControl(cls,title,hex,onClick){
    const chip=iconAction(cls,title,onClick);
    chip.style.backgroundColor=hex;
    if(hex==='transparent')chip.classList.add('no-color');
    return chip;
  }
  function markColor(chip,selected){
    chip.setAttribute('aria-pressed',String(selected));
    chip.textContent=selected?'✓':chip.classList.contains('no-color')?'∅':'';
  }
  let dialogColor='none',groupMode='loose',colorFolder=null;
  function palette(body,initial){
    dialogColor=initial;
    const label=make('div','group-summary','插件色标'),bar=make('div','palette');body.appendChild(label);body.appendChild(bar);
    const custom=make('input');custom.id='custom-color';custom.setAttribute('type','text');custom.setAttribute('placeholder','自定义色 #RRGGBB');
    custom.setAttribute('aria-label','自定义色');custom.value=initial.startsWith('#')?initial:'';
    const buttons=new Map();
    function paint(){
      for(const [key,b] of buttons)markColor(b,key===dialogColor);
      const preset=colors.find(c=>c[0]===dialogColor);
      label.textContent='插件色标 · '+(preset?preset[1]:dialogColor);
    }
    for(const [value,name,hex] of colors){
      const b=colorControl('color-chip',value==='none'?'清除色标':name,hex,()=>{dialogColor=value;custom.value='';paint();});
      bar.appendChild(b);buttons.set(value,b);
    }
    paint();body.appendChild(custom);custom.addEventListener('input',()=>{dialogColor=custom.value.trim()||'none';paint();});
    const line=make('label','review-line'),check=make('input');check.id='sync-color';check.setAttribute('type','checkbox');
    line.appendChild(check);line.appendChild(make('span','','同步到 PS'));body.appendChild(line);
    const native=make('div','palette');native.id='native-color';body.appendChild(native);show(native,false);
    const choices=new Map();
    for(const [value,name,hex] of colors.slice(0,doc.hostMajor>=25?colors.length:8)){
      const b=colorControl('color-chip','PS '+name,hex,()=>{native.setAttribute('data-value',value);for(const [k,v] of choices)markColor(v,k===value);});
      markColor(b,false);native.appendChild(b);choices.set(value,b);
    }
    if(dialog==='color'){
      show(line,false);
      const sync=button('sync-step','同步到 PS','核对要同步的 Photoshop 色标',()=>{
        check.checked=true;show(el('sync-step'),false);
        for(const node of [custom,bar])show(node,false);
        el('dialog-title').textContent='同步 PS 色标';el('confirm').textContent='同步到 PS';
        const initial=choices.has(dialogColor)?dialogColor:colorFolder.color;
        if(choices.has(initial)){
          native.setAttribute('data-value',initial);
          for(const [key,chip] of choices)markColor(chip,key===initial);
        }
        show(native,true,'flex');show(restore,true);
      });
      sync.id='sync-step';body.appendChild(sync);
      const restore=button('flat','返回色标','返回文件夹色标',()=>{
        check.checked=false;show(native,false);show(restore,false);show(sync,true);
        show(custom,true);show(bar,true,'flex');el('dialog-title').textContent='文件夹颜色标签';el('confirm').textContent='应用';
      });body.appendChild(restore);show(restore,false);
    }else check.addEventListener('change',()=>show(native,check.checked,'flex'));
  }
  function colorChoice(){
    if(!colors.some(x=>x[0]===dialogColor)&&!/^#[a-f0-9]{6}$/i.test(dialogColor))throw Error('请输入六位十六进制颜色，如 #429BCA。');
    const sync=el('sync-color').checked,native=el('native-color').getAttribute('data-value');
    if(sync&&!native)throw Error('请明确选择要同步的 Photoshop 色标。');return sync?native:null;
  }
  function openDialog(type,folder=null){
    if(busy||!doc)return;scroll=el('scroll').scrollTop;stopEdit();previewTicket++;clearTimeout(previewTimer);dialog=type;el('dialog-info').className='';const body=el('dialog-body');body.innerHTML='';
    el('veil').className=type==='group'||type==='color'?'detail-page':'';
    el('confirm').className=type==='blanks'?'danger':'primary';show(el('veil'),true,'flex');
    if(type==='color'){
      colorFolder=folder;el('dialog-title').textContent='文件夹颜色标签';el('dialog-info').textContent=folder.name;
      el('cancel').textContent='取消';el('confirm').textContent='应用';el('confirm').disabled=false;palette(body,labels()[folder.id]||'none');
    }else if(type==='blanks'){
      el('dialog-title').textContent='删除空白图层？';el('cancel').textContent='全部保留';
      for(const r of candidates){
        const label=make('label','review-line'),c=make('input');c.setAttribute('type','checkbox');c.checked=blankIds.has(r.id);
        c.addEventListener('change',()=>{c.checked?blankIds.add(r.id):blankIds.delete(r.id);blankCount();});label.appendChild(c);label.appendChild(make('span','',r.path));body.appendChild(label);
      }
      blankCount();el('cancel').focus();
    }else{
      groupMode='loose';
      el('dialog-title').textContent='创建分组';
      el('cancel').textContent='取消';el('confirm').textContent='创建分组';
      body.appendChild(make('label','tree-heading','新文件夹名称'));
      const field=make('input');field.id='group-name';field.setAttribute('type','text');field.setAttribute('aria-label','组名');field.value='图层组';
      body.appendChild(field);
      field.addEventListener('keydown',e=>{
        if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();submitDialog();}
      });
      const modes=make('div','group-modes'),options=new Map(),plans=new Map();body.appendChild(modes);
      for(const [mode,name] of [['loose','资源打组'],['whole','保留文件夹打组']]){
        const b=button('',name,name,()=>{groupMode=mode;describe();});modes.appendChild(b);options.set(mode,b);
      }
      const refs=new Map(doc.rows.map(r=>[r.id,r])),summary=make('div','group-summary');
      const tree=make('div','group-tree');body.appendChild(tree);body.appendChild(summary);
      palette(body,'none');
      const label=make('label','review-line'),c=make('input');c.id='group-lock';c.setAttribute('type','checkbox');label.appendChild(c);label.appendChild(make('span','','创建后锁定'));body.appendChild(label);
      function describe(){
        if(!plans.has(groupMode))plans.set(groupMode,rules.groupPlan(doc,checked,groupMode,excluded));
        const plan=plans.get(groupMode),names=ids=>ids.map(k=>refs.get(k).name).join('、');
        for(const [m,b] of options)b.setAttribute('aria-pressed',String(m===groupMode));
        el('dialog-info').textContent=groupMode==='loose'?'将打组 '+plan.ids.length+' 个散层，保留 '+plan.groups.length+' 个已有组':
          '将加入 '+plan.ids.length+' 项';
        tree.innerHTML='';const roots=new Set(plan.ids);
        tree.appendChild(make('strong','tree-heading',field.value.trim()||'新建分组'));
        for(const item of doc.rows){
          const parentRoot=item.parents.find(id=>roots.has(id));
          if(!roots.has(item.id)&&parentRoot===undefined)continue;
          const line=make('div','tree-node'),level=parentRoot===undefined?0:item.parents.length-item.parents.indexOf(parentRoot);
          line.style.paddingLeft=(8+Math.min(5,level)*14)+'px';
          line.appendChild(icon(item.group?'folder':item.kind===3?'layer-text':'layer-image'));
          line.appendChild(make('span','',item.name));tree.appendChild(line);
        }
        const notes=[];
        if(plan.groups.length&&groupMode==='loose')notes.push('原位保留：'+names(plan.groups));
        if(plan.groups.length&&groupMode==='whole')notes.push('整组加入（含框外子层）：'+names(plan.groups));
        if(plan.extra&&plan.extra.length)notes.push('随文件夹进入：'+names(plan.extra));
        if(excluded.size)notes.push('手动排除：'+names([...excluded].filter(id=>refs.has(id))));
        if(plan.retained.length)notes.push('共享基底留在原位：'+names(plan.retained));
        if(plan.mask)notes.push('将添加画布蒙版');
        if(plan.mattes.length)notes.push('剪切基底（依赖）：'+names(plan.mattes));
        if(plan.reason)notes.push(plan.reason);
        summary.textContent=notes.join('；');el('confirm').disabled=!field.value.trim()||!!plan.reason||busy;
      }
      field.addEventListener('input',describe);describe();
      field.focus();if(field.select)field.select();
    }
  }
  function groupResult(group){
    dialog='created';el('veil').className='detail-page';show(el('veil'),true,'flex');
    el('dialog-title').textContent='分组已创建';el('dialog-info').textContent='已创建「'+group.name+'」';
    const body=el('dialog-body');body.innerHTML='';
    const visibleRows=doc.rows.filter(r=>r.id===group.id||r.parents.includes(group.id));
    const base=visibleRows.find(r=>r.id===group.id);
    for(const r of visibleRows){
      const line=make('div','tree-node');line.style.paddingLeft=(r.depth-base.depth)*14+'px';
      line.appendChild(icon(r.group?'folder':r.kind===3?'layer-text':'layer-image'));line.appendChild(make('span','',r.name));body.appendChild(line);
    }
    el('cancel').textContent='返回';el('confirm').textContent='定位到新组';el('confirm').disabled=false;
  }
  el('blanks').addEventListener('click',()=>openDialog('blanks'));
  el('cancel').addEventListener('click',()=>{if(!busy)closeDialog(true);});
  el('create').addEventListener('click',()=>{if(created){work(async()=>{await host.locateGroup(doc.id,created.id);status('已在 PS 中定位「'+created.name+'」。');});}else openDialog('group');});
  async function submitDialog(){
    if(busy || !dialog || el('confirm').disabled)return;
    const type=dialog;
    if(type==='created'){
      const group=created;if(!group){closeDialog(false);return;}
      await work(async()=>{await host.locateGroup(doc.id,group.id,true);closeDialog(false);status('已定位「'+group.name+'」。');});return;
    }
    const name=type==='group'?el('group-name').value.trim():'';
    const lock=type==='group'&&!!el('group-lock').checked;
    el('confirm').disabled=true;el('cancel').disabled=true;
    if(type==='group'){el('confirm').textContent='创建中…';el('dialog-info').textContent='正在 Photoshop 中创建分组…';}
    try{
      await work(async()=>{
        if(dialog==='color'){
          const native=colorChoice();
          if(native&&native!==colorFolder.color)await host.setColor(doc.id,colorFolder.id,native,colorFolder.color);
          saveLabel(colorFolder.id,dialogColor);closeDialog(false);if(native)await refresh();status('已更新文件夹色标。');
        }else if(dialog==='blanks'){
          const chosen=candidates.filter(r=>blankIds.has(r.id));
          try{const n=await host.deleteEmpty(doc.id,chosen,doc.frame);closeDialog(false);await refresh();status('已删除 '+n+' 个空白层。');}
          catch(e){closeDialog(false);await refresh();throw e;}
        }else if(dialog==='group'){
          const plan=rules.groupPlan(doc,checked,groupMode,excluded);if(plan.reason)throw new Error(plan.reason);
          const result=await host.group(doc.id,plan.requested,name,lock,{mode:groupMode,excluded:[...excluded],color:colorChoice()||'none',frame:doc.frame,manualPending:manual(),shape:plan.key});
          if(dialogColor!=='none')saveLabel(result.id,dialogColor);created=result;closeDialog(false);await refresh();if(created)groupResult(created);status('已创建「'+result.name+'」。');
        }
      });
    }finally{
      el('cancel').disabled=false;
      if(dialog==='group'){el('confirm').textContent='创建分组';el('confirm').disabled=!el('group-name').value.trim()||!!rules.groupPlan(doc,checked,groupMode,excluded).reason;}
      else if(dialog==='blanks')blankCount();else if(dialog==='color')el('confirm').disabled=false;
    }
  }
  let pointerSubmitTimer;
  el('confirm').addEventListener('click',()=>{clearTimeout(pointerSubmitTimer);submitDialog();});
  el('confirm').addEventListener('pointerup',e=>{
    if(dialog!=='group' || (e.button!==0&&e.button!==undefined))return;
    const field=el('group-name');
    clearTimeout(pointerSubmitTimer);
    pointerSubmitTimer=setTimeout(()=>{if(dialog==='group'&&field===el('group-name'))submitDialog();},120);
  });
  function layout(){
    const w=el('panel').clientWidth,h=el('panel').clientHeight,key=w+'x'+h;if(lastWidth===key)return;lastWidth=key;el('panel').className=w<=300?'narrow':'';centerScroll();draw();
  }
  async function followActive(){
    if(tab!=='organize'||!doc||dialog||editing||batch||busy||rowDrag)return;
    const source=doc,epoch=focusEpoch;
    const stamp=await host.marqueeStamp(source);
    if(!visible||busy||doc!==source||editing||rowDrag||dialog||batch)return;
    if(stamp==='none'){
      autoAttempt=null;autoRetryAt=0;
      if(source.frame||scanError)clearFrame(source,'请先在画布上框选');
      return;
    }
    if(!hasRead||stamp!==source.marqueeStamp){
      const key=source.id+'|'+stamp;
      if(autoAttempt===key&&(!autoRetryAt||Date.now()<autoRetryAt))return;
      autoAttempt=key;autoRetryAt=0;
      clearTimeout(previewTimer);previewTicket++;
      lastImageKey=null;if(!picture)el('empty-preview').textContent='正在读取画布选区…';
      await work(()=>refresh(true));
      return;
    }
    if(Number.isInteger(source.historyStateID)&&Date.now()>=nextHistoryCheck){
      nextHistoryCheck=Date.now()+1400;
      let state;
      try{state=await host.historyState(source.id);}catch(_){/* Selection polling can continue. */}
      if(doc!==source||editing||busy||rowDrag||dialog||batch)return;
      if(state&&state.id!==source.historyStateID){await work(()=>refresh());return;}
    }
    let id;
    try{id=await host.activeLayerID(source.id);}catch(_){return;}
    if(!visible||busy||doc!==source||editing||rowDrag||dialog||batch||epoch!==focusEpoch)return;
    const previous=nativeActive;nativeActive=id;
    if(previous!==null&&id!==previous&&nodes.has(id))setFocus(id);
  }
  function schedule(delay){
    clearTimeout(timer);
    if(visible&&!polling)timer=setTimeout(poll,delay);
  }
  async function poll(){
    if(!visible||polling)return;
    polling=true;
    try{
      if(tab==='gradient'){gradient.poll();return;}
      layout();
      if(!busy&&!cleaner.busy()){
        const active=await host.current();
        if(!busy&&!cleaner.busy()&&(active&&active.id)!==(doc&&doc.id))await refresh();
        if(!busy&&!cleaner.busy()){if(tab==='clean')cleaner.documentChanged(active);if(tab==='organize')await followActive();}
      }
    }catch(e){if(visible&&!busy)status(e.message||String(e),true);}
    finally{polling=false;schedule(600);}
  }
  const cleaner=require('./clean-panel.js')(host,{el,make,button,show});
  const gradient=require('./gradient-panel.js')(host,el);
  function switchTab(next){
    if(tab===next||busy||dialog||cleaner.busy()||gradient.busy())return;
    finishRowDrag();clearModifiers();closeOptions();
    if(tab==='gradient')gradient.hide();
    tab=next;const clean=tab==='clean',organize=tab==='organize';
    show(el('workspace'),organize,'flex');show(el('clean-page'),clean,'flex');show(el('gradient-page'),tab==='gradient','flex');
    for(const id of ['organize','clean','gradient'])el(id+'-tab').setAttribute('aria-selected',String(tab===id));
    if(tab==='gradient'){endPan();stopMonitoring();previewTicket++;clearTimeout(previewTimer);gradient.show();schedule(0);return;}

    if(clean){endPan();stopMonitoring();previewTicket++;clearTimeout(previewTimer);cleaner.documentChanged(doc);}
    else{centerScroll();schedule(0);if(doc&&hasRead)preview();}
  }
  el('organize-tab').addEventListener('click',()=>switchTab('organize'));
  el('clean-tab').addEventListener('click',()=>switchTab('clean'));
  el('gradient-tab').addEventListener('click',()=>switchTab('gradient'));
  paintCheck(el('all'),el('all-image'));
  host.onMarqueeChange(()=>schedule(180));
  return {show(){if(visible)return;visible=true;if(tab==='gradient'){gradient.show();schedule(0);return;}layout();schedule(0);if(doc&&hasRead)preview();},
    hide(){if(tab==='gradient')gradient.hide();finishRowDrag();endPan();stopMonitoring();clearModifiers();visible=false;clearTimeout(timer);clearTimeout(previewTimer);previewTicket++;}};
};
