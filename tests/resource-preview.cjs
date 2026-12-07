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
async function styledPreview(){
  const unit=rect(0,0,1,1);
  const parent=row(14,'半透明组',unit,{group:true,opacity:128});
  const children=[row(15,'上层',unit,{parents:[14]}),row(16,'下层',unit,{parents:[14]})];
  const sample={id:4,width:1,height:1,frame:unit,rows:[parent,...children]};
  const reader50=focusReader({getPixels:async()=>({sourceBounds:unit,imageData:imageData(unit,()=>[12,24,36,255])})});
  const group50=await reader50(sample,children,()=>true);
  assert.equal(pixelsFrom(group50)[4],128,'overlapping children share one group opacity');
  const painted=await reader50(sample,children,()=>true,async()=>({tile:{box:unit,width:1,height:1,components:4,data:new Uint8Array([33,66,99,128])}}));
  assert.deepEqual([...pixelsFrom(painted).subarray(1,5)],[33,66,99,128],'native isolation supplies styled and translucent pixels');
  const ink=rect(3,3,7,7),outer=rect(0,0,10,10);
  const shape=row(3,'名牌',ink,{effectBounds:outer,hasEffects:true,effects:{
    frameFX:{style:{_value:'outsetFrame'},size:{_value:2},color:{red:198,grain:142,blue:70}},
    dropShadow:{distance:{_value:3},localLightingAngle:{_value:180},color:{red:20,green:12,blue:5}}
  }});
  const checked=[row(1,'色阶',ink,{kind:2,clipped:true}),row(2,'曲线',ink,{kind:2,clipped:true}),shape];
  const document={id:10,width:100,height:100,historyStateID:27,frame:outer,rows:checked};
  const calls=[],reader=focusReader({async getPixels(o){
    calls.push(o.layerID);assert.equal(o.documentID,10);assert.deepEqual(o.sourceBounds,outer);
    if(o.layerID===undefined)assert.equal(o.historyStateID,27);else assert.equal(o.layerID,3);
    return {sourceBounds:outer,imageData:imageData(outer,(x,y)=>{
      if(o.layerID===undefined)return x===0&&y===0?[0,0,0,0]:[202,147,71,255];
      return x>=3&&x<7&&y>=3&&y<7?[65,41,23,255]:[0,0,0,0];
    })};
  }});
  function pixel(pic,x,y){const k=y*(1+pic.width*4)+1+x*4;return [...pixelsFrom(pic).subarray(k,k+4)];}
  const exact=await reader(document,checked,()=>true);
  assert.deepEqual(calls,[undefined]);assert.equal(exact.note,undefined);
  for(const r of checked)assert(exact.locations.has(r.id));
  assert.deepEqual(pixel(exact,2,4),[202,147,71,255]);assert.deepEqual(pixel(exact,0,0),[0,0,0,0]);
  calls.length=0;
  const isolated=await reader({...document,rows:[...checked,row(9,'未勾选的背景',outer)]},checked,()=>true);
  assert.deepEqual(calls,[3]);assert.match(isolated.note,/部分样式近似/);
  assert.deepEqual(pixel(isolated,2,4),[198,142,70,255]);
  assert.deepEqual(pixel(isolated,9,4),[20,12,5,255]);assert.deepEqual(pixel(isolated,0,0),[0,0,0,0]);
  calls.length=0;
  const mixed=await reader({...document,rows:[...checked,row(9,'局部遮挡',rect(2,3,3,5))]},checked,()=>true);
  assert.deepEqual(calls,[undefined,3]);assert.deepEqual(pixel(mixed,2,4),pixel(isolated,2,4));
  assert.deepEqual(pixel(mixed,8,5),pixel(exact,8,5));
}
async function checkedPreview(){
  const frame=rect(100,20,107,22);
  frame.alphaAt=(x)=>x<101?128:x<106?255:0;
  const folder=row(9,'父组',frame,{group:true});
  const red=row(10,'标志',rect(100,20,103,22),{parents:[9]});
  const blue=row(11,'文字',rect(101,20,105,22),{parents:[9]});
  const chest=row(12,'宝箱',rect(105,20,107,22),{parents:[9]});
  const locked=row(13,'锁定',frame,{selfLocked:true,locked:true,parents:[9]});
  const rows=[folder,red,blue,chest,locked];
  const doc={id:4,width:108,height:24,rows,frame};
  const calls=[];
  const reader=focusReader({async getPixels(o){
    calls.push(o.layerID);assert([10,11,12].includes(o.layerID));
    if(o.layerID===12&&doc.fail)throw Error('unavailable');
    const b=o.sourceBounds;
    return {sourceBounds:b,imageData:imageData(b,()=>o.layerID===10?[255,0,0,128]:o.layerID===11?[0,0,255,255]:[0,255,0,255])};
  }});
  const read=(subject,source=doc)=>reader(source,subject,()=>true);
  const whole=await read([chest,red,folder,blue]);
  assert.deepEqual(whole.locations.get(10),rect(0,0,3,2));
  assert.deepEqual(whole.locations.get(12),rect(5,0,6,2));
  assert.deepEqual(whole.locations.get(9),rect(0,0,6,2));
  assert(!whole.locations.has(13));
  const color=(pic,x)=>Array.from(pixelsFrom(pic).subarray(1+x*4,5+x*4));
  assert.deepEqual(color(whole,0),[255,0,0,64]);
  assert.deepEqual(color(whole,1),[128,0,127,255]);
  assert.deepEqual(color(whole,5),[0,255,0,255]);
  assert.deepEqual(color(whole,6),[0,0,0,0]);
  const fewer=await read([folder,red,chest]);assert.deepEqual(color(fewer,3),[0,0,0,0]);
  assert.deepEqual(calls,[12,11,10],'a checked parent must not restore an unchecked child or a locked sibling');
  assert.equal((await read([red,chest,blue])).src,whole.src);
  assert.equal(await read([]),null);
  const feathered=await read([red,blue],{...doc,frame:{...frame,alphaAt:()=>128}});
  assert.deepEqual(color(feathered,1),[128,0,127,128],'marquee alpha is applied to the final stack');
  doc.fail=true;const partial=await read([chest,red,blue],{...doc});
  assert.equal(partial.note,'1 层无法预览');assert.equal(partial.detail,'宝箱');assert.deepEqual(color(partial,1),[128,0,127,255]);
  let live=true,readCount=0;
  const cancelled=focusReader({async getPixels(o){readCount++;live=false;return {sourceBounds:o.sourceBounds,imageData:imageData(o.sourceBounds,()=>[1,1,1,255])};}});
  assert.equal(await cancelled(doc,[red,blue,chest],()=>live),null);assert.equal(readCount,1);
}
(async()=>{
  await checkedPreview();await styledPreview();await oldMarquee();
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
