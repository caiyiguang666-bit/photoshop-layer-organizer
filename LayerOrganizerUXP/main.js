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
  function readPreview(doc,subject,wanted,proof=false){return enqueue(()=>{
    if(!wanted())return null;
    return actions.runCommand('读取图层预览',async ctx=>{
      const valid=()=>wanted()&&!(ctx&&ctx.isCancelled);
      const current=async()=>valid()&&(await actions.marqueeStamp(doc))===doc.marqueeStamp;
      if(!await current())return null;
      if(Number.isInteger(doc.historyStateID)&&(await actions.historyState(doc.id)).id!==doc.historyStateID){
        const error=Error('文档已编辑，正在刷新预览。');error.code='STALE_PREVIEW';throw error;
      }
      const isolate=proof&&apiVersion===2?(...args)=>require('./native-proof.js')(photoshop,actions,storage,ctx,doc,...args,valid):null;
      const result=await preview(doc,subject,valid,isolate,proof);
      return await current()?result:null;
    });
  });}
  host.focusResource=(doc,subject,wanted)=>readPreview(doc,subject,wanted);
  if(apiVersion===2)host.proofResource=(doc,subject,wanted)=>readPreview(doc,subject,wanted,true);
  const meta=()=>require('./metadata.js').adapter(storage,actions.documentPath,async id=>{
    const doc=await actions.current();if(!doc||doc.id!==id)throw Error('当前文档已切换。');return doc;
  });
  host.inspectMetadata=id=>enqueue(()=>meta().examine(id));
  host.saveMetadata=(id,review,ids)=>enqueue(()=>meta().save(id,review,ids));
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
