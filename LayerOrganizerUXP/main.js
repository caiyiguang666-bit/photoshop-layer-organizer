function createPhotoshopHost(photoshop) {
  let imaging;
  try { imaging=photoshop.imaging; } catch (_) {}
  if(!imaging)try { imaging=photoshop.imaging_beta; } catch (_) {}
  const apiVersion=Number(document.getElementById('panel').getAttribute('data-api-version'));
  const storage=require('uxp').storage;
  let marqueeListener=null;
  const actions=require('./actions.js')(photoshop,{imaging,marqueeChanged:()=>{if(marqueeListener)marqueeListener();},signature:doc=>require('./grouping.js').capture(photoshop,storage,imaging,doc)},apiVersion);
  const preview=require('./focus.js')(imaging);
  let tail=Promise.resolve();
  function enqueue(operation){
    const result=tail.then(operation);
    tail=result.catch(()=>{});return result;
  }
  const host={};
  for(const name of Object.keys(actions))host[name]=(...args)=>enqueue(()=>actions[name](...args));
  delete host.runCommand;
  host.onMarqueeChange=listener=>{marqueeListener=listener;};
  host.marqueeStamp=doc=>enqueue(async()=>{
    try{return await actions.marqueeStamp(doc);}
    catch(error){
      if(apiVersion!==2||!/modal scope|executeasmodal|模态/i.test(error.message||''))throw error;
      return actions.runCommand('核对画布选区',()=>actions.marqueeStamp(doc));
    }
  });
  host.focusResource=(doc,subject,wanted)=>enqueue(()=>{
    if(!wanted())return null;
    return actions.runCommand('读取图层预览',async ctx=>{
      const valid=()=>wanted()&&!(ctx&&ctx.isCancelled);
      const current=async()=>valid()&&(await actions.marqueeStamp(doc))===doc.marqueeStamp;
      if(!await current())return null;
      const result=await preview(doc,subject,valid);
      return await current()?result:null;
    });
  });
  const meta=()=>require('./metadata.js').adapter(storage,actions.documentPath,async id=>{
    const doc=await actions.current();if(!doc||doc.id!==id)throw Error('当前文档已切换。');return doc;
  });
  host.inspectMetadata=id=>enqueue(()=>meta().examine(id));
  host.saveMetadata=(id,review,ids)=>enqueue(()=>meta().save(id,review,ids));
  host.groupThumbnail=(s,r,wanted)=>enqueue(()=>actions.runCommand('读取文件夹缩略图',async()=>{
    if(!wanted()||!r.bounds||(await actions.current()||{}).id!==s.id)return null;
    return preview(Object.assign({},s,{frame:r.bounds}),s.rows.filter(l=>!l.group&&l.visible&&l.parents.includes(r.id)),wanted);
  }));
  return host;
}

const { entrypoints } = require('uxp');
let panel;
entrypoints.setup({panels:{layerOrganizer:{
  show() {
    if (!panel) panel = require('./panel.js')(createPhotoshopHost(require('photoshop')));
    panel.show();
  },
  hide() { if (panel) panel.hide(); }
}}});
