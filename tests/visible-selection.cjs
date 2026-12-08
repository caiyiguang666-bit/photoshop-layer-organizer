const assert=require('node:assert/strict');
const {inspect}=require('../LayerOrganizerUXP/visibility.js');
const {readRows}=require('../LayerOrganizerUXP/model.js');
const {range}=require('../LayerOrganizerUXP/cleanup.js');
const b=(left=0,right=8)=>({left,top:0,right,bottom:6});
function row(id,extra={}){
  return {id,name:'层'+id,parents:[],kind:1,visible:true,opacity:255,fillOpacity:255,
    bounds:b(),blend:'normal',...extra};
}
// Crop responses exactly like the host. A readable mask is independent of a layer's raw alpha.
function pixels(alphas={},masks={}){
  function read(req,mask){
    const frame=req.sourceBounds,fn=(mask?masks:alphas)[req.layerID]||(()=>255);
    const width=frame.right-frame.left,height=frame.bottom-frame.top,components=mask?1:4;
    const data=new Uint8Array(width*height*components);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      data[(y*width+x+1)*components-1]=fn(x+frame.left,y+frame.top);
    }
    return {sourceBounds:frame,imageData:{width,height,components,componentSize:8,getData:()=>data,dispose(){}}};
  }
  return {getPixels:r=>read(r,false),getLayerMask:r=>read(r,true)};
}
async function select(rows,imaging=pixels(),frame=b()){
  const source={id:9,rows,frame,width:32,height:6};
  source.visibility=await inspect(source,imaging);
  const listed=readRows(source);
  return {listed,auto:listed.filter(r=>!r.group&&!r.pending&&!r.disabled).map(r=>r.id)};
}
(async()=>{
  const top=row(1),under=row(2);
  assert.deepEqual((await select([top,under])).auto,[1]);
  assert.deepEqual((await select([row(1,{bounds:b(0,20)}),under])).auto,[],
    'a larger non-candidate in front can still fully cover the current candidate');
  assert.deepEqual((await select([row(1,{bounds:b(0,4)}),row(3,{bounds:b(4,8)}),under])).auto,[1,3]);
  assert.deepEqual((await select([top,under],pixels({1:x=>x===3?0:255}))).auto,[1,2],
    'one exposed pixel column keeps the lower resource');
  assert.deepEqual((await select([top,under],pixels({1:x=>x===3?0:255,2:x=>x===3?0:255}))).auto,[1]);
  assert.deepEqual((await select([row(1,{opacity:120}),under])).auto,[1,2]);
  assert.deepEqual((await select([row(1,{userMask:true}),under],pixels({},{1:x=>x<4?255:0}))).auto,[1,2]);
  const eye=row(3,{group:true,kind:7,ownVisible:false});
  assert.deepEqual((await select([eye,row(4,{parents:[3]}),row(5,{opacity:0}),row(6,{clipped:true}),
    row(7,{visible:false}),under])).auto,[2]);
  const legacy=await select([top,under],{});
  assert.deepEqual(legacy.auto,[1,2]);assert.equal(legacy.listed[1].visibility,'unverified');
  assert.deepEqual(range(legacy.listed,new Set(),1,2).map(r=>r.id),[1,2]);
  const mask={...b(),weights:new Map([['0,0,8,6',42]]),alphaAt:x=>x<7?255:0};
  assert.deepEqual((await select([top,under],pixels({1:x=>x<7?255:0}),mask)).auto,[1]);
  const locked=row(1,{selfLocked:true});assert.deepEqual((await select([locked,under])).auto,[]);
  console.log('PASS hidden eyes, parents and clipping bases, locked and out-of-frame blockers, combined occlusion, alpha holes, partial exposure, translucency, layer and selection masks, legacy geometric fallback');
})().catch(e=>{console.error(e);process.exitCode=1;});
