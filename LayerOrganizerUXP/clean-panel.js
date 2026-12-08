const tools=require('./cleanup.js');
module.exports=function cleanPanel(host,{el,make,button,show}){
  const page=el('clean-page'),result=el('clean-result'),scanButton=el('scan-clean');
  const titles={empty:'空白图层',folders:'空文件夹',nested:'嵌套精简',meta:'元数据'};
  const units={empty:'层',folders:'组',nested:'处',meta:'项'};
  let id=null,report=null,section='',running=false,generation=0,review=null,metaError='',drafts={},verified=new Set(),offset=0;
  let lastScroll=0,applied=false,scanFailed=false;
  const note=s=>{el('clean-status').textContent=s;};
  function documentChanged(doc){
    const next=doc?doc.id:null;
    el('clean-doc').textContent=doc?doc.name:'未打开文档';
    if(next!==id){
      id=next;generation++;scanFailed=false;report=null;review=null;section='';drafts={};verified.clear();applied=false;running=false;lastScroll=0;offset=0;
      el('clean-scroll').scrollTop=0;note(next?'':'请先打开文档');render();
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
    let s;
    try{s=await host.scanClean(id);}
    catch(error){
      if(valid()){report=null;review=null;section='';drafts={};verified.clear();scanFailed=true;render();}
      throw Error('未能检查 · '+(error.message||error));
    }
    if(!valid())return;
    scanFailed=false;
    report=s;drafts={};review=null;verified.clear();section='';metaError='';offset=0;applied=false;lastScroll=0;
    note('已检查 · 尚未应用更改');render();
  }
  scanButton.addEventListener('click',()=>run(scan));scanButton.disabled=true;
  function action(label,fn,cls=''){return button(cls,label,label,()=>{if(!running)fn();});}
  function enter(key){lastScroll=el('clean-scroll').scrollTop;section=key;offset=0;render();el('clean-scroll').scrollTop=0;}
  function back(){section='';render();el('clean-scroll').scrollTop=lastScroll;}
  function header(text){const r=make('div','review-head');r.appendChild(action('返回',back,'flat'));r.appendChild(make('strong','',text));result.appendChild(r);}
  function toggle(parent,text,on,fn,disabled=false){
    const line=make('label','review-line'),c=make('input');c.setAttribute('type','checkbox');c.checked=on;c.disabled=disabled;
    c.addEventListener('change',()=>{if(running){c.checked=!c.checked;return;}fn(c.checked);});line.appendChild(c);line.appendChild(make('span','',text));parent.appendChild(line);return c;
  }
  const summary=()=>note(applied?'已应用更改 · 已重新检查':'已检查 · 尚未应用更改');
  function render(){
    result.innerHTML='';show(el('clean-footer'),!section);show(el('clean-doc').parentElement,!section,'flex');
    scanButton.textContent=report?'重新检查':'检查当前文档';
    if(!section){
      let pair;
      for(const key of Object.keys(titles)){
        if(key==='empty'||key==='nested'){pair=make('div','clean-pair');result.appendChild(pair);}
        const count=!report?null:key==='meta'?(review?review.rows.length:report.metaCount):report[key].length;
        const unknown=key==='empty'&&report&&report.unknown&&report.unknown.length;
        const skipped=report&&report.skipped&&report.skipped[key];
        const total=count==null?null:count+(skipped?skipped.length:0);
        const value=!report?(scanFailed?'未能检查':'待检查'):unknown&&!total?'待核对':total==null?'待查看':total+' '+units[key]+(skipped&&skipped.length?'（含 '+skipped.length+' 个受保护项）':'')+(unknown?' +':'');
        const tile=make('div','clean-tile'),enabled=!!report&&(key==='meta'||count>0||!!unknown||!!(skipped&&skipped.length));
        const title=key==='nested'?'待核对嵌套':titles[key],label=title+' · '+value;
        tile.setAttribute('role','button');tile.setAttribute('tabindex',enabled?'0':'-1');
        tile.setAttribute('aria-label',label);tile.setAttribute('aria-disabled',String(!enabled));
        const open=()=>{if(!enabled||running)return;enter(key);if(key==='meta'&&!review)inspect();};
        tile.addEventListener('click',open);
        tile.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
        const image=make('img');image.setAttribute('alt','');image.setAttribute('src','icons/clean-'+key+'.png');tile.appendChild(image);
        tile.appendChild(make('strong','',titles[key]));
        if(report||scanFailed)tile.appendChild(make('span','metric',value));
        pair.appendChild(tile);
      }
      if(report&&report.unknown&&report.unknown.length)note('有 '+report.unknown.length+' 层未能核对像素边界，请复核。');
      return;
    }
    if(section==='meta'){metadata();return;}
    if(section==='nested'){nested();return;}
    if(section==='deleted'){
      header('清理结果');
      result.appendChild(make('div','clean-detail',el('clean-doc').textContent));
      result.appendChild(make('div','clean-detail',drafts.deletion));
      result.appendChild(action('重新检查',()=>run(scan)));return;
    }
    const k=section,list=report[k],unit=units[k];header(titles[k]+'复核');
    const chosen=drafts[k]||(drafts[k]=new Set(list.map(r=>r.id))),count=make('div','group-summary');result.appendChild(count);
    const apply=action('',()=>run(async valid=>{
      const n=await host.removeClean(id,k,Array.from(chosen),report.stamp);
      if(!valid())return;await scan(valid);if(valid()){applied=true;drafts.deletion='已删除'+titles[k]+' '+n+' '+unit;section='deleted';render();note('已重新检查当前文档。');}
    },true),'danger');
    function update(){count.textContent='已选 '+chosen.size+' / '+list.length;apply.textContent='删除 '+chosen.size+' '+unit;apply.disabled=!chosen.size;}
    for(const r of list)toggle(result,r.path,chosen.has(r.id),on=>{on?chosen.add(r.id):chosen.delete(r.id);update();});
    const skipped=report.skipped&&report.skipped[k]||[];
    const unknown=k==='empty'&&report.unknown||[];
    if(skipped.length||unknown.length)result.appendChild(make('strong','clean-caption','已跳过'));
    for(const r of skipped)result.appendChild(make('div','clean-detail',r.path+' · '+r.reason));
    for(const r of unknown)result.appendChild(make('div','clean-detail',r.path+' · 未能核对像素边界'));
    const bar=make('div','actions');bar.appendChild(action('取消',()=>{delete drafts[k];back();summary();}));bar.appendChild(apply);result.appendChild(bar);update();
  }
  function pager(list){
    const nav=make('div','compare-nav'),prev=action('上一项',()=>{offset--;render();}),next=action('下一项',()=>{offset++;render();});
    prev.disabled=!offset;next.disabled=offset+1>=list.length;nav.appendChild(prev);nav.appendChild(make('span','',(offset+1)+' / '+list.length));nav.appendChild(next);result.appendChild(nav);
  }
  function nested(){
    const list=report.nested;header('嵌套结构对照');if(list.length>1)pager(list);
    const outer=list[offset],tree=tools.index(report.snapshot),inner=tree.children.get(outer.id)[0];
    const passed=verified.has(outer.id),parentPath=outer.parents.map(k=>tree.by.get(k).name).join(' / ')||'文档根目录';
    result.appendChild(make('strong',passed?'trial-passed':'trial-pending',passed?'核对通过':'待核对'));
    result.appendChild(make('div','clean-detail','位置　'+parentPath));
    const comparison=make('div','structure-pair');result.appendChild(comparison);
    for(const before of [true,false]){
      const card=make('div','structure-card');comparison.appendChild(card);
      card.appendChild(make('strong','',before?'调整前':'调整后'));
      const parent=outer.parents.length?tree.by.get(outer.parents[outer.parents.length-1]).name:'文档';
      const lines=[[parent,0]];
      if(before)lines.push([outer.name,1,'拟移除']);
      lines.push([inner.name,before?2:1,before?'':'保留原组']);
      for(const [name,depth,flag] of lines){
        const line=make('div','tree-line');line.style.paddingLeft=(4+depth*7)+'px';
        const node=make('span','',name);node.setAttribute('title',name);line.appendChild(node);
        if(flag)line.appendChild(make('small',before?'remove-label':'retain-label',flag));
        card.appendChild(line);
      }
    }
    result.appendChild(make('div','clean-detail','拟移除：'+outer.name));
    result.appendChild(make('div','clean-detail','保留：'+inner.name+' 与全部子层'));
    if(!passed){
      try{tools.inspectNested(report.snapshot,outer.id);}
      catch(error){result.appendChild(make('div','clean-warning',error.message));return;}
      result.appendChild(action('在临时副本中核对',()=>run(async valid=>{
        note('正在核对子层、依赖与画布…');await host.trialNested(id,outer.id,report.stamp);
        if(valid()){verified.clear();verified.add(outer.id);note('核对通过，请确认保留路径。');render();}
      })));return;
    }
    const apply=action('确认移除外层',()=>run(async valid=>{
      await host.applyNested(id,outer.id,report.stamp);if(valid()){await scan(valid);if(valid()){applied=true;note('已精简，原子组已保留。');}}
    },true),'primary');apply.disabled=true;
    toggle(result,'已核对移除与保留项',false,on=>apply.disabled=!on);
    const bar=make('div','actions');bar.appendChild(action('取消',back));bar.appendChild(apply);result.appendChild(bar);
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
        section='saved';result.innerHTML='';header('清理副本已保存');
        for(const [name,size] of [[review.file.name,r.original],[r.name,r.copy]]){
          result.appendChild(make('div','clean-detail',name+'　'+size+' 字节'));
        }
        note('实际减少 '+(r.original-r.copy)+' 字节');
      }
    }),'primary');
    function update(){list.textContent=chosen.size?'将清除：'+review.rows.filter(r=>chosen.has(r.id)).map(r=>r.name).join('、'):'已选 0 项';save.disabled=!chosen.size;}
    for(const r of review.rows)toggle(result,r.name+(r.reason?' · '+r.reason:''),chosen.has(r.id),on=>{on?chosen.add(r.id):chosen.delete(r.id);update();},!!r.reason);
    result.appendChild(list);result.appendChild(save);update();
  }
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&section&&!running&&page.style.display!=='none'){e.preventDefault();back();}});
  render();note('请先打开文档');
  return {documentChanged,busy:()=>running};
};
