const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const entry=path.resolve(__dirname,'../LayerOrganizerUXP/main.js');
const fromPlugin=createRequire(entry);
const buildHost=new Function('require','document',fs.readFileSync(entry,'utf8')+'\nreturn createPhotoshopHost;');
const rules=fromPlugin('./model.js');

async function check(api){
  let copies=0,activeScope=false,scopes=0,pixelReads=0,maskReads=0,selectionReads=0,historyWrites=0;
  const selected=[55],area={left:10,top:20,right:30,bottom:40};
  function mustBeScoped(){
    if(api===2&&!activeScope)throw Error('The requested functionality is only allowed from inside a modal scope.');
  }
  function pixels(b,components){
    const width=b.right-b.left,height=b.bottom-b.top;
    return {sourceBounds:b,imageData:{width,height,components,componentSize:8,
      async getData(){await Promise.resolve();mustBeScoped();return new Uint8Array(width*height*components).fill(255);},
      dispose(){mustBeScoped();}
    }};
  }
  const source={id:91,name:'框选.psd',width:90,height:100,async duplicate(){copies++;throw Error('manual proof sentinel');}};
  const layers=[1,2].map(layerID=>({layerID,name:'按钮'+layerID,layerSection:{_value:'layerSectionContent'},layerKind:1,
    opacity:128,bounds:area,boundsNoEffects:area,visible:true,hasUserMask:layerID===1}));
  const ps={app:{documents:[source],activeDocument:source},
    core:{async executeAsModal(f){
      assert.equal(api,2);assert(!activeScope,'nested modal scope');activeScope=true;scopes++;
      try{await f({isCancelled:false});}finally{activeScope=false;}
    }},
    imaging:{async getSelection(o){mustBeScoped();selectionReads++;return pixels(o.sourceBounds||area,1);},
      async getPixels(o){mustBeScoped();assert([1,2].includes(o.layerID));assert.equal(o.documentID,91);pixelReads++;return pixels(o.sourceBounds,4);},
      async getLayerMask(o){mustBeScoped();assert.equal(o.layerID,1);maskReads++;return pixels(o.sourceBounds,1);}},
    action:{async batchPlay(commands,opts){
      if(opts.historyStateInfo)historyWrites++;
      return commands.map(c=>{
        if(c._obj==='multiGet'){mustBeScoped();return {list:layers};}
        const t=c._target[0];
        if(c._obj==='select'){mustBeScoped();if(!c.selectionModifier)selected.length=0;selected.push(t._id);return {};}
        assert.equal(c._obj,'get','no document writes');
        if(t._property==='selection')return {selection:{...area,solid:false}};
        if(t._property==='targetLayersIDs')return {targetLayersIDs:selected.map(_id=>({_id}))};
        if(t._property==='documentID')return {documentID:91};
        if(t._property==='hasBackgroundLayer')return {hasBackgroundLayer:false};
        if(t._property==='layerID')return {layerID:selected.at(-1)};
        throw Error('Unexpected property '+t._property);
      });
    }}};
  const load=id=>id==='uxp'?{entrypoints:{setup(){}},storage:{}}:fromPlugin(id);
  const host=buildHost(load,{getElementById:()=>({getAttribute:()=>String(api)})})(ps);
  const doc=await host.readFrame(source);
  const hits=rules.readRows(doc);assert.deepEqual(hits.map(r=>r.id),[2,1]);
  assert.equal(scopes,api===2?1:0);
  const focus=hits.find(r=>r.id===1);
  assert((await host.focusResource(doc,focus,()=>true)).src.startsWith('data:image/png;'));
  assert.equal(scopes,api===2?2:0);
  assert.equal(await host.focusResource(doc,focus,()=>false),null);
  assert.equal(scopes,api===2?2:0);
  assert.equal(copies,0,'automatic preview must never switch documents');
  assert.deepEqual(selected,[55]);assert.equal(historyWrites,0);
  assert(pixelReads>=1);assert(maskReads>=1);assert(selectionReads>=2);
  assert.equal(await host.pick(doc.id,[1,2],doc.frame,[]),2);
  assert.deepEqual(selected,[1,2]);assert.equal(scopes,api===2?3:0);
  // The front layer was translucent when checked. It is opaque when the user submits.
  layers[1].opacity=255;
  await assert.rejects(host.pick(doc.id,[1],doc.frame,[1]),/图层清单已变化/);
  assert.deepEqual(selected,[1,2]);
  const refreshed=await host.readFrame(source);
  assert.deepEqual(rules.readRows(refreshed).map(r=>r.id),[2]);
  assert.equal(copies,0);assert.equal(historyWrites,0);
  assert.equal(host.proofResource,undefined);
}
(async()=>{await check(2);await check(1);console.log('PASS modal-only selection and preview pixels, standalone legacy reads, independent checks, no document writes or nested scopes');})().catch(e=>{console.error(e);process.exitCode=1;});
