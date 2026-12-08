'use strict';
const {supported}=require('./gradient-colors.js');
module.exports=function gradientPanel(host,el) {
  const drop=el('gradient-drop'), select=el('gradient-file'), arm=el('gradient-arm'), status=el('gradient-status');
  const bar=el('gradient-ramp'), title=el('gradient-source'), target=el('gradient-target');
  let active=false,busy=false,epoch=0,waiting=null, resultDoc=null, targetID=null;
  function say(text) {status.textContent=text;}
  function show(id,on,display='block') {
    const node=el(id),value=on?display:'none';
    if(node.style.display!==value)node.style.display=value;
  }
  function layout(){
    const result=!waiting&&resultDoc!==null&&resultDoc===targetID;
    show('gradient-drop',!waiting&&!result,'flex');show('gradient-wait',!!waiting,'flex');
    show('gradient-result',result);show('gradient-file',!waiting);
    select.disabled=arm.disabled=drop.disabled=busy||!targetID;
    arm.textContent=waiting?'取消接收':'接收拖图';
  }
  function cancelWait(){waiting=null;layout();}
  function buttons(lock){busy=lock;layout();}
  function setTarget(state){
    const name=state.name||'请先打开目标文档';
    if(target.textContent!==name)target.textContent=name;
    if(targetID!==state.id){targetID=state.id;if(resultDoc!==targetID)say('');layout();}
  }
  function paint(stops) {
    while(bar.firstChild) bar.removeChild(bar.firstChild);
    const steps=48;
    for(let i=0;i<steps;i++) {
      const at=4096*i/(steps-1);
      let j=1;while(j<stops.length-1 && stops[j].at<at)j++;
      const a=stops[j-1],b=stops[j],u=(at-a.at)/(b.at-a.at);
      const rgb=a.rgb.map((v,k)=>Math.round(v+(b.rgb[k]-v)*u));
      const tile=document.createElement('div');tile.className='gradient-slice';tile.style.backgroundColor='rgb('+rgb.join(',')+')';bar.appendChild(tile);
    }
  }
  async function run(source,targetID,pick=false) {
    if(!active || busy)return;
    cancelWait();const seq=++epoch;buttons(true);
    try {
      if(!targetID) throw Error('请先打开要应用渐变映射的目标文档。');
      if(pick) {const entry=await host.gradientPick();if(!entry || seq!==epoch)return;source={entry};}
      if(source.entry && !supported(source.entry.name))throw Error('支持 PNG 和 JPEG，一次导入一张。');
      say('正在提取参考色…');
      const result=await host.gradientGenerate(targetID,source,()=>active && epoch===seq);
      if(active && seq===epoch){paint(result.stops);resultDoc=targetID;title.textContent=result.refName;el('gradient-layer').textContent=result.name;
        el('gradient-thumb').setAttribute('src',result.thumbnail);layout();target.textContent=result.documentName;say('已生成可编辑调整层，可在 PS「属性」中调整色标。');}
    } catch(e){if(active && seq===epoch)say(e.message||String(e));}
    finally {buttons(false);}
  }
  const pick=()=>{if(!drop.disabled)run(null,host.gradientContext().id,true);};
  select.addEventListener('click',pick);drop.addEventListener('click',pick);
  function poll() {
    if(!active || busy)return;
    const state=host.gradientContext();
    if(!waiting){setTarget(state);return;}
    if(!state.ids.includes(waiting.id) || Date.now()>waiting.until){cancelWait();setTarget(state);say('接收已结束，可重新点「接收拖图」。');return;}
    if(!state.id || state.id===waiting.id)return;
    if(waiting.ids.includes(state.id)){cancelWait();setTarget(state);say('活动文档已切换，接收已取消。');return;}
    const opened=state.ids.filter(id=>!waiting.ids.includes(id));
    if(opened.length!==1){cancelWait();say('一次只能接收一张参考图，请用本地导入选择其中一张。');return;}
    if(!supported(state.name)){cancelWait();say('打开的文档不是 PNG 或 JPEG，已结束接收。');return;}
    if(waiting.seen!==state.id){waiting.seen=state.id;waiting.since=Date.now();return;}
    if(Date.now()-waiting.since<400)return;
    const id=waiting.id;run({id:state.id},id);
  }
  arm.addEventListener('click',()=>{
    if(waiting){cancelWait();say('已取消接收。');return;}
    const state=host.gradientContext();if(!state.id){say('请先打开目标文档。');return;}
    waiting={id:state.id,ids:state.ids,until:Date.now()+90000};
    setTarget(state);el('gradient-doc-tab').textContent=state.name;layout();say('等待一张新打开的 PNG 或 JPG。');
  });
  drop.addEventListener('dragover',e=>{e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='copy';drop.classList.add('over');});
  drop.addEventListener('dragleave',()=>drop.classList.remove('over'));
  drop.addEventListener('drop',e=>{
    e.preventDefault();e.stopPropagation();drop.classList.remove('over');
    if(!active||busy)return;
    if(!targetID){say('请先打开目标文档。');return;}
    const dt=e.dataTransfer,entries=Array.from((dt&&dt.uxpEntries)||[]);
    if(entries.length!==1 || !entries[0].isFile){say('请一次拖一张本地图片，或点「本地导入」。');return;}
    run({entry:entries[0]},waiting?waiting.id:host.gradientContext().id);
  });
  return {poll,busy:()=>busy,show(){active=true;setTarget(host.gradientContext());layout();},
    hide(){active=false;++epoch;if(waiting)say('已取消接收。');cancelWait();drop.classList.remove('over');}};
};

