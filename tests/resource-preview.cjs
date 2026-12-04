const assert=require('node:assert/strict');
const zlib=require('node:zlib');
const focusReader=require('../LayerOrganizerUXP/focus.js');
const actions=require('../LayerOrganizerUXP/actions.js');
const rules=require('../LayerOrganizerUXP/model.js');
const rect=(left,top,right,bottom)=>({left,top,right,bottom});
const frame=rect(1113,2200,1500,2318);
const button=rect(1120,2210,1490,2300),page=rect(0,0,1500,2600);
const row=(id,name,b,extra={})=>({id,name,bounds:b,effectBounds:b,kind:1,parents:[],visible:true,ownVisible:true,...extra});
const rows=[row(5,'5',rect(610,1760,650,1800)),row(8,'组队邀请字样',button,{clipped:true}),row(12,'按钮底形',button),row(20,'整页',page)];
const doc={id:11,width:1500,height:2600,frame,rows,containers:[{parent:null,layers:rows}]};
function pixelsFrom(picture){
  const bytes=Buffer.from(picture.src.split(',')[1],'base64');
  for(let i=8;i<bytes.length;){
    const n=bytes.readUInt32BE(i);
    if(bytes.toString('ascii',i+4,i+8)==='IDAT')return zlib.inflateSync(bytes.subarray(i+8,i+8+n));
    i+=n+12;
  }
  throw Error('Missing PNG data');
}
function imageData(b,rgba){
  const width=b.right-b.left,height=b.bottom-b.top,components=rgba(b.left,b.top).length;
  return {width,height,components,componentSize:8,async getData(){
    const data=new Uint8Array(width*height*components);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++)data.set(rgba(b.left+x,b.top+y),(y*width+x)*components);
    return data;
  },dispose(){this.disposed=true;}};
}
async function selectionRead(apiVersion,mode){
  const trace=[],state=JSON.stringify(doc);
  const hostDoc={id:11,name:'5.psd',width:doc.width,height:doc.height};
  const ps={app:{documents:[hostDoc],activeDocument:hostDoc},action:{async batchPlay(commands){
    return commands.map(c=>{
      trace.push(c._obj);
      assert.equal(c._obj,'get','scan must only use get');
      const p=c._target[0]._property;
      if(p==='documentID')return {documentID:11};
      if(p==='selection')return {selection:mode==='solid'?{...frame,solid:true}:mode==='offset'?{...rect(13,20,400,138),solid:true}:frame};
      if(p==='histogram')return {_obj:'error'};
      throw Error('Unexpected request');
    });
  }}};
  if(mode==='offset')ps.imaging={getSelection:async o=>{assert.equal(o.sourceBounds,undefined);return {sourceBounds:frame,imageData:{dispose(){}}};}};
  if(mode==='islands')ps.imaging={async getSelection(o){
    if(!o.sourceBounds)return {sourceBounds:frame,imageData:{dispose(){}}};
    return {sourceBounds:o.sourceBounds,imageData:imageData(o.sourceBounds,(x,y)=>[x<1200||x>1230?255:0])};
  }};
  const host=actions(ps,{},apiVersion);
  if(mode==='unavailable')await assert.rejects(host.selectionBounds(hostDoc,doc),/只读/);
  else{
    const actual=await host.selectionBounds(hostDoc,doc);
    assert.equal(actual.left,frame.left);assert.equal(actual.bottom,frame.bottom);
    if(mode==='islands'){assert.equal(actual.alphaAt(1210,2250),0);assert.equal(actual.alphaAt(1140,2250),255);}
  }
  assert(trace.every(x=>x==='get'));assert.equal(JSON.stringify(doc),state);
}
async function oldMarquee(){
  const hostDoc={id:11,name:'legacy',width:doc.width,height:doc.height};
  let history=9,listener;
  const ps={app:{documents:[hostDoc],activeDocument:hostDoc},action:{
    async addNotificationListener(events,cb){listener=cb;},
    async batchPlay(commands){return commands.map(c=>{
      assert.equal(c._obj,'get');
      const t=c._target[0];
      if(t._property==='documentID')return {documentID:11};
      if(t._property==='selection')return {selection:frame};
      if(t._ref==='historyState')return {ID:history};
      return {_obj:'error'};
    });}
  }};
  const host=actions(ps,{},1);await Promise.resolve();
  const original=await host.marqueeStamp(hostDoc);
  await listener('set',{_target:[{_ref:'channel',_property:'selection'}],to:{_obj:'rectangle',...frame}});
  assert.notEqual(await host.marqueeStamp(hostDoc),original);
  assert.deepEqual(await host.selectionBounds(hostDoc,doc),frame);
  history++;
  await assert.rejects(host.selectionBounds(hostDoc,doc),/只读/);
  await listener('subtractFrom',{_target:[{_ref:'channel',_property:'selection'}],to:{_obj:'rectangle',...frame}});
  await assert.rejects(host.selectionBounds(hostDoc,doc),/只读/);
}
(async()=>{
  await oldMarquee();
  const hits=rules.readRows(doc);assert.deepEqual(hits.map(r=>r.id),[8,12]);
  const reads=[];
  const reader=focusReader({getPixels:async o=>{
    assert.equal(o.documentID,11);assert([8,12].includes(o.layerID));
    assert.deepEqual(o.sourceBounds,button);assert.equal(o.targetSize,undefined);
    reads.push(o.layerID);
    return {sourceBounds:button,imageData:imageData(button,(x,y)=>o.layerID===8?[12,140,23,255]:[240,1,2,x<1200?255:0])};
  }});
  const before=JSON.stringify(doc);
  const pic=await reader(doc,hits[0],()=>true);
  assert.deepEqual(reads,[8,12]);assert.equal(pic.width,320);
  const raw=pixelsFrom(pic);assert.deepEqual([...raw.subarray(1,5)],[12,140,23,255]);assert.equal(raw[1+4*200+3],0);
  const masked=await reader({...doc,frame:{...frame,alphaAt:(x,y)=>x>1140?255:0}},hits[0],()=>true);
  assert.equal(pixelsFrom(masked)[4],0);
  assert.equal(await reader(doc,rows[0],()=>true),null); // out-of-frame layer 5
  assert.equal(await reader(doc,hits[0],()=>false),null);
  let disposed=false;
  const wrong=focusReader({async getPixels(){return {sourceBounds:page,imageData:{width:1500,height:2600,components:4,dispose(){disposed=true;}}};}});
  await assert.rejects(wrong(doc,hits[1],()=>true),/超出/);assert(disposed);
  await assert.rejects(focusReader(null)(doc,hits[0],()=>true),/只读/);
  const maskRow=row(30,'透明图标',button,{userMask:true});
  const maskedDoc={...doc,rows:[maskRow],containers:[{parent:null,layers:[maskRow]}]};
  const maskReader=focusReader({getPixels:async()=>({sourceBounds:button,imageData:imageData(button,()=>[100,110,220,255])}),
    getLayerMask:async o=>{assert.equal(o.layerID,30);assert.equal(o.kind,'user');return {sourceBounds:button,imageData:imageData(button,()=>[100])};}});
  assert.equal(pixelsFrom(await maskReader(maskedDoc,maskRow,()=>true))[4],100);
  assert.equal(JSON.stringify(doc),before);
  for(const api of [1,2])for(const mode of ['solid','offset','islands','unavailable'])await selectionRead(api,mode);
  console.log('PASS offset invite button, layer IDs, clip alpha, masks, whole-page rejection, zero document/selection/history writes on all preview paths');
})().catch(e=>{console.error(e);process.exitCode=1;});
