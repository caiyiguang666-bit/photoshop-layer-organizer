function createPhotoshopHost(photoshop) {
  let imaging;
  try { imaging = photoshop.imaging; } catch (_) { /* Optional on older hosts. */ }
  async function pixels(doc, limit, alpha) {
    const targetSize = doc.width >= doc.height ? { width: Math.min(doc.width, limit) } : { height: Math.min(doc.height, limit) };
    return imaging.getPixels({ documentID: doc.id, targetSize, colorSpace: 'RGB', componentSize: 8, applyAlpha: alpha });
  }

  async function signature(doc) {
    const image = await pixels(doc, 1200, false);
    try {
      const data = await image.imageData.getData({ chunky: true });
      return { data: Uint8Array.from(data), dimensions: [image.level, image.imageData.width, image.imageData.height,
        image.imageData.components, image.sourceBounds.left, image.sourceBounds.top, image.sourceBounds.right, image.sourceBounds.bottom] };
    } finally {
      image.imageData.dispose();
    }
  }

  const apiVersion = Number(document.getElementById('panel').getAttribute('data-api-version'));
  const actions=require('./actions.js')(photoshop, {signature:async doc=>{
    if (!imaging || !imaging.getPixels) return null;
    try {return await signature(doc);} catch (_) {return null;}
  }},apiVersion);
  const render=require('./resource.js')(photoshop,require('uxp').storage,actions);
  // Temporary document rendering and commands from the panel must never interleave.
  let tail=Promise.resolve(), latest=0;
  function enqueue(operation){
    const result=tail.then(operation);
    tail=result.catch(()=>{});return result;
  }
  const quick=require('./quick-preview.js')(imaging);
  const host={};
  for(const name of Object.keys(actions))host[name]=(...args)=>enqueue(()=>actions[name](...args));
  delete host.runCommand;
  host.quickResource=quick?(doc,request,wanted)=>enqueue(()=>wanted()?quick(doc,request,wanted):null):null;
  host.resource=(doc,request,wanted)=>{
    const ticket=++latest;
    const current=()=>ticket===latest&&wanted();
    return enqueue(()=>current()?render(doc,request,current):null);
  };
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
