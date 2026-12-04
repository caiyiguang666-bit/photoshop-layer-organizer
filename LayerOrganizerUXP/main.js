function createPhotoshopHost(photoshop) {
  let imaging;
  try { imaging=photoshop.imaging; } catch (_) {}
  if(!imaging)try { imaging=photoshop.imaging_beta; } catch (_) {}
  const apiVersion=Number(document.getElementById('panel').getAttribute('data-api-version'));
  const storage=require('uxp').storage;
  const actions=require('./actions.js')(photoshop,{imaging,signature:doc=>require('./grouping.js').capture(photoshop,storage,imaging,doc)},apiVersion);
  const preview=require('./focus.js')(imaging);
  let tail=Promise.resolve();
  function enqueue(operation){
    const result=tail.then(operation);
    tail=result.catch(()=>{});return result;
  }
  const host={};
  for(const name of Object.keys(actions))host[name]=(...args)=>enqueue(()=>actions[name](...args));
  delete host.runCommand;
  host.focusResource=(doc,row,wanted)=>enqueue(async()=>{
    const stillCurrent=async()=>wanted()&&(await actions.marqueeStamp(doc))===doc.marqueeStamp;
    if(!await stillCurrent())return null;
    const result=await preview(doc,row,wanted);
    return await stillCurrent()?result:null;
  });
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
