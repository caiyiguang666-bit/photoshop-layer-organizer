const tools=require('./cleanup.js');
module.exports=function cleanPanel(host,{el,make,button,show}){
  const page=el('clean-page'),result=el('clean-result'),scanButton=el('scan-clean');
  const titles={empty:'空白图层',folders:'空文件夹',nested:'待核对嵌套',duplicates:'疑似重复',meta:'元数据'};
  const units={empty:'层',folders:'组',nested:'处',duplicates:'对',meta:'项'};
  let id=null,report=null,section='',running=false,generation=0,review=null,metaError='',drafts={},verified=new Set(),offset=0;
  let lastScroll=0,renderVersion=0,applied=false;
  const note=s=>{el('clean-status').textContent=s;};
  function documentChanged(doc){
    const next=doc?doc.id:null;
    el('clean-doc').textContent=doc?doc.name:'未打开文档';
    if(next!==id){
      id=next;generation++;report=null;review=null;section='';drafts={};verified.clear();applied=false;running=false;lastScroll=0;offset=0;
      el('clean-scroll').scrollTop=0;note('');render();
    }
    scanButton.disabled=!id||running;
  }
  async function run(fn,refreshOnError=false){
    if(running||!id)return;const ticket=generation;running=true;scanButton.disabled=true;
    try{await fn(()=>ticket===generation);}
    catch(e){if(ticket===generation){
      if(refreshOnError){try{await scan(()=>ticket===generation);}catch(_){}}
      if(ticket===generation)note(e.message||String(e));
    }}finally{if(ticket===generation){running=false;scanButton.disabled=!id;}}
  }
  async function scan(valid){
    const s=await host.scanClean(id);if(!valid())return;
    report=s;drafts={};review=null;verified.clear();section='';metaError='';offset=0;applied=false;lastScroll=0;
    note('已检查 · 尚未应用更改');render();
  }
  scanButton.addEventListener('click',()=>run(scan));scanButton.disabled=true;
  function action(label,fn,cls=''){return button(cls,label,label,()=>{if(!running)fn();});}
  function enter(key){lastScroll=el('clean-scroll').scrollTop;section=key;offset=0;render();el('clean-scroll').scrollTop=0;}
  function back(){section='';render();el('clean-scroll').scrollTop=lastScroll;}
  function line(label,value,fn){
    const row=make('div','clean-row');row.appendChild(make('strong','',label));row.appendChild(make('span','metric',value));
    const b=action(fn.text,fn.click);b.disabled=!!fn.disabled;row.appendChild(b);result.appendChild(row);
  }
  function header(text){const r=make('div','review-head');r.appendChild(action('返回',back,'flat'));r.appendChild(make('strong','',text));result.appendChild(r);}
  function toggle(parent,text,on,fn,disabled=false){
    const line=make('label','review-line'),c=make('input');c.setAttribute('type','checkbox');c.checked=on;c.disabled=disabled;
    c.addEventListener('change',()=>{if(running){c.checked=!c.checked;return;}fn(c.checked);});line.appendChild(c);line.appendChild(make('span','',text));parent.appendChild(line);return c;
  }
  const summary=()=>note(applied?'已应用更改 · 已重新检查':'已检查 · 尚未应用更改');
  function render(){
    renderVersion++;result.innerHTML='';show(scanButton,!section);if(!report)return;
    if(!section){
      for(const k of Object.keys(titles)){
        const n=k==='meta'?(review?review.rows.length:report.metaCount):report[k].length;
        line(titles[k],n==null?'待查看':n+' '+units[k],{text:k==='meta'?'查看':k==='duplicates'?'对照':k==='nested'?'核对':'复核',
          disabled:k!=='meta'&&!n,click:()=>{enter(k);if(k==='meta'&&!review)inspect();}});
      }
      if(!report.empty.length&&!report.folders.length&&!report.nested.length&&!report.duplicates.length&&(review?review.rows.length:report.metaCount)===0)note('未发现可清洁项');
      return;
    }
    if(section==='meta'){metadata();return;}
    if(section==='duplicates'){compare();return;}
    if(section==='nested'){nested();return;}
    const k=section,list=report[k],unit=units[k];header('删除'+titles[k]+'？');
    const chosen=drafts[k]||(drafts[k]=new Set(list.map(r=>r.id))),count=make('div','group-summary');result.appendChild(count);
    const apply=action('',()=>run(async valid=>{
      const n=await host.removeClean(id,k,Array.from(chosen),report.stamp);
      if(!valid())return;await scan(valid);if(valid()){applied=true;note('已删除 '+n+' '+unit+'，已重新检查。');}
    },true),'danger');
    function update(){count.textContent='已选 '+chosen.size+' / '+list.length;apply.textContent='删除 '+chosen.size+' '+unit;apply.disabled=!chosen.size;}
    for(const r of list)toggle(result,r.path,chosen.has(r.id),on=>{on?chosen.add(r.id):chosen.delete(r.id);update();});
    const bar=make('div','actions');bar.appendChild(action('全部保留',()=>{delete drafts[k];back();summary();}));bar.appendChild(apply);result.appendChild(bar);update();
  }
  function pager(list){
    const nav=make('div','compare-nav'),prev=action('上一项',()=>{offset--;render();}),next=action('下一项',()=>{offset++;render();});
    prev.disabled=!offset;next.disabled=offset+1>=list.length;nav.appendChild(prev);nav.appendChild(make('span','',(offset+1)+' / '+list.length));nav.appendChild(next);result.appendChild(nav);
  }
  function nested(){
    const list=report.nested;header(titles.nested);pager(list);
    const outer=list[offset],tree=tools.index(report.snapshot),inner=tree.children.get(outer.id)[0];
    result.appendChild(make('strong','clean-caption','移除外层 · '+outer.path));
    result.appendChild(make('div','clean-detail','保留原组 · '+inner.path+' → '+outer.parents.map(k=>tree.by.get(k).name).concat(inner.name).join(' / ')));
    if(!verified.has(outer.id)){
      result.appendChild(action('在临时副本中核对',()=>run(async valid=>{
        note('正在核对子层、依赖与画布…');await host.trialNested(id,outer.id,report.stamp);
        if(valid()){verified.clear();verified.add(outer.id);note('核对通过，请确认保留路径。');render();}
      })));return;
    }
    const apply=action('确认精简',()=>run(async valid=>{
      await host.applyNested(id,outer.id,report.stamp);if(valid()){await scan(valid);if(valid()){applied=true;note('已精简，原子组已保留。');}}
    },true),'primary');apply.disabled=true;
    toggle(result,'我确认移除「'+outer.name+'」并保留「'+inner.name+'」',false,on=>apply.disabled=!on);result.appendChild(apply);
  }
  function compare(){
    const list=report.duplicates;header('疑似重复对照');pager(list);
    const pair=list[offset],s=report.snapshot,tree=tools.index(s),ticket=renderVersion;
    const info=r=>[r.name,r.kind,r.blend,r.opacity,r.fillOpacity,r.hasMask,r.appearanceKey,r.clipped,r.links,r.ownVisible,r.locked];
    const shape=r=>s.rows.filter(x=>x.parents.includes(r.id)).map(x=>[x.depth-r.depth,...info(x)]);
    const different=JSON.stringify(shape(pair[0]))!==JSON.stringify(shape(pair[1]))||JSON.stringify(info(pair[0]).slice(1))!==JSON.stringify(info(pair[1]).slice(1));
    result.appendChild(make('strong','clean-caption',(pair[0].name===pair[1].name?'同名':'范围重叠')+'，'+(different?'结构不同':'已读结构相同')));
    const cards=make('div','compare-cards');result.appendChild(cards);
    for(const r of pair){
      const card=make('div','compare-card'),kids=tree.children.get(r.id),pic=make('div','clean-thumb','外观未核对完成');
      cards.appendChild(card);card.appendChild(make('b','',r.path));card.appendChild(pic);
      card.appendChild(make('span','',kids.length+' 个直接子层'));
      const flags=[r.hasMask?'有蒙版':'无蒙版',r.hasEffects?'有样式':'无样式',r.clipped?'有剪切':'无剪切',r.linked?'有链接':'无链接'];
      card.appendChild(make('small','',flags.join(' · ')));
      if(r.bounds)card.appendChild(make('small','',Object.values(r.bounds).join(', ')));
      const detail=make('div','compare-tree');show(detail,false);
      card.appendChild(action('展开检查子层',()=>{detail.textContent=s.rows.filter(x=>x.parents.includes(r.id)).map(x=>x.path.slice(r.path.length+3)).join('\n')||'空文件夹';show(detail,detail.style.display==='none');}));
      card.appendChild(detail);card.appendChild(action('在 PS 中定位',()=>run(async valid=>{await host.locateGroup(id,r.id,true);if(valid())note('已定位「'+r.path+'」');})));
      const valid=()=>renderVersion===ticket&&section==='duplicates'&&id===s.id;
      if(host.groupThumbnail)host.groupThumbnail(s,r,valid).then(p=>{if(!p||!valid())return;
        const img=make('img');img.setAttribute('src',p.src);img.setAttribute('alt',r.name);pic.textContent='';pic.appendChild(img);
        if(p.note)pic.appendChild(make('small','',p.note));}).catch(()=>{});
    }
  }
  function inspect(){run(async valid=>{
    note('正在检查已保存的原文件…');
    try{const data=await host.inspectMetadata(id);if(valid()){review=data;metaError='';drafts.meta=new Set();render();summary();}}
    catch(e){if(valid()){metaError=e.message||String(e);render();note(metaError);}}
  });}
  function metadata(){
    header('检查文件元数据');if(!review){result.appendChild(make('div','clean-detail',metaError||'读取原文件中的字段。'));
      result.appendChild(action('读取原文件',inspect));return;}
    const chosen=drafts.meta||(drafts.meta=new Set());
    const explain=make('div','clean-detail','保留色彩配置、版权、内容凭证及其他字段。');result.appendChild(explain);
    if(!review.rows.length){result.appendChild(make('div','clean-detail','未发现可清除字段'));return;}
    const list=make('div','clean-detail'),save=action('另存清理副本',()=>run(async valid=>{
      const r=await host.saveMetadata(id,review,Array.from(chosen));if(r&&valid()){
        note('已保存 '+r.name+' · 原件 '+r.original+' 字节 · 副本 '+r.copy+' 字节 · 减少 '+(r.original-r.copy)+' 字节');
      }
    }),'primary');
    function update(){list.textContent=chosen.size?'将清除：'+review.rows.filter(r=>chosen.has(r.id)).map(r=>r.name).join('、'):'已选 0 项';save.disabled=!chosen.size;}
    for(const r of review.rows)toggle(result,r.name+(r.reason?' · '+r.reason:''),chosen.has(r.id),on=>{on?chosen.add(r.id):chosen.delete(r.id);update();},!!r.reason);
    result.appendChild(list);result.appendChild(save);update();
  }
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&section&&!running&&page.style.display!=='none'){e.preventDefault();back();}});
  return {documentChanged,busy:()=>running};
};
