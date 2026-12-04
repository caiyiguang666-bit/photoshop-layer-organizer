const assert=require('node:assert/strict');
const rules=require('../LayerOrganizerUXP/model.js');
const measure=require('../LayerOrganizerUXP/selection.js');

const box=(left,top,right,bottom)=>({left,top,right,bottom});
const regions=[box(-8,2,2,12),box(40,40,50,50),box(100,5,110,15),box(220,75,230,85),box(286,23,296,33),box(360,60,370,70)];
const board=box(-8,0,405,100), frame=box(-8,2,370,85);
const row=(id,bounds,props={})=>({id,bounds,effectBounds:bounds,parents:[900],...props});
const stars=regions.map((b,i)=>row(i+1,b));
const rows=[row(900,board,{group:true,artboard:true,artboardBounds:board,parents:[]}),...stars,
  row(80,box(60,20,80,36)),row(81,box(145,15,190,43)),row(82,box(-24,2,2,12)),
  row(83,box(-22,1,-9,8)),row(84,box(-15,2,-10,7),{clipped:true}),row(85,regions[0])];
const snap={width:500,height:100,rows,containers:[{layers:rows}],frame};
const hits=f=>rules.readRows({...snap,frame:f}).filter(r=>!r.disabled&&!r.pending).map(r=>r.id);
const alpha=(x,y)=>regions.some(r=>x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom)?255:0;
function imagingMask(pixel){
  const api={read:0,released:0,getSelection:async({sourceBounds:b,documentID})=>{
    assert.equal(documentID,11);api.read++;
    const w=b.right-b.left,h=b.bottom-b.top;
    return {sourceBounds:b,imageData:{width:w,height:h,components:1,componentSize:8,
      getData:async()=>Uint8Array.from({length:w*h},(_,k)=>pixel(b.left+k%w,b.top+Math.floor(k/w))),dispose(){api.released++;}}};
  }};return api;
}
async function checkMasks(){
  const r=measure.regions(snap,frame),im=imagingMask(alpha);
  const weights=await measure.pixels(im,11,r),f=measure.frame(frame,weights);
  assert.deepEqual(hits(f),[1,2,3,4,5,6,82,85]);assert.equal(im.read,im.released);
  const next=await measure.pixels(imagingMask((x,y)=>x>=40&&x<50?0:alpha(x,y)),11,r);
  assert(!rules.sameFrame(f,measure.frame(frame,next)));
  const span=box(0,0,100,1),p=async(n)=>measure.frame(span,await measure.pixels(imagingMask((x)=>x<n?255:0),11,[span]));
  assert(rules.covers(await p(85),span));assert(!rules.covers(await p(84),span));
  const plain={width:10,height:10,frame:box(0,0,9,10),rows:[row(1,box(-12,0,10,10),{parents:[]}),row(2,box(-15,0,-1,5),{parents:[]})]};
  assert.deepEqual(rules.readRows(plain).map(r=>r.id),[1]);
  const board1=box(-40,0,0,40),board2=box(10,0,50,40);
  const boardRows=[row(901,board1,{parents:[],group:true,artboard:true,artboardBounds:board1}),
    row(902,board2,{parents:[],group:true,artboard:true,artboardBounds:board2}),
    row(90,box(-80,0,-10,10),{parents:[901]}),row(91,box(45,0,70,10),{parents:[902]}),
    row(92,box(3,0,8,10),{parents:[]}),row(93,box(-12,0,16,10),{parents:[]})];
  assert.deepEqual(rules.readRows({width:90,height:40,rows:boardRows,frame:box(-40,0,50,10)})
    .filter(r=>!r.disabled).map(r=>r.id),[90,91,93]);
  const captured=await measure.readFrame(imagingMask(alpha),11,r,frame);
  assert.deepEqual(hits(captured),[1,2,3,4,5,6,82,85]);
  assert.equal(captured.alphaAt(-7,4),255);
  assert.equal(captured.alphaAt(45,45),255);
  assert.equal(captured.alphaAt(75,25),0);
}
checkMasks().then(()=>console.log('PASS actual marquee islands, artboards, off-canvas and 85% threshold from read-only mask pixels')).catch(e=>{console.error(e);process.exitCode=1;});
