const assert=require('node:assert/strict');
const zlib=require('node:zlib');
const rules=require('../LayerOrganizerUXP/model.js');
const measure=require('../LayerOrganizerUXP/selection.js');
const quick=require('../LayerOrganizerUXP/quick-preview.js');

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
  let selected=null,saved=0,restores=0,dirty=false;
  const ctx={hostControl:{suspendHistory:async()=>13,resumeHistory:async(k,commit)=>{assert.equal(k,13);assert.equal(commit,false);dirty=false;restores++;}}};
  const play=async cmds=>cmds.map(c=>{
    if(c._obj==='duplicate'){saved++;dirty=true;return {};}
    if(c._obj==='set'){selected=Object.fromEntries(['left','top','right','bottom'].map(k=>[k,c.to[k]._value]));return {};}
    if(c._obj==='get'){const a=Array(256).fill(0);for(let y=selected.top;y<selected.bottom;y++)for(let x=selected.left;x<selected.right;x++)a[alpha(x,y)]++;return {histogram:a};}
    return {};
  });
  assert.deepEqual(await measure.histograms(11,r,ctx,play,async()=>{}),weights);
  assert.equal(saved,1);assert.equal(restores,1);assert.equal(dirty,false);
  await assert.rejects(measure.histograms(11,r,ctx,async cmds=>{if(cmds[0]._obj==='set')throw Error('test');return play(cmds);},async()=>{}),/test/);assert.equal(restores,2);
}
async function checkPreview(){
  const a=box(0,0,2,1),b=box(3,0,4,1);
  const layers=[row(1,a,{kind:1,parents:[]}),row(2,b,{kind:1,parents:[]}),row(3,box(1,0,4,1),{kind:1,parents:[]})].map(r=>({...r,ownVisible:true}));
  const doc={id:11,width:5,height:2,rows:layers,containers:[{layers}]};
  const reads=[];const renderer=quick({getPixels:async opts=>{
    assert(opts.layerID);reads.push(opts.layerID);const width=opts.sourceBounds.right-opts.sourceBounds.left;
    const color=opts.layerID===1?[250,5,0,255]:[0,120,0,255];
    return {sourceBounds:opts.sourceBounds,level:0,imageData:{components:4,width,height:1,
      getData:async()=>Uint8Array.from(Array.from({length:width},()=>color).flat()),dispose(){}}};
  }});
  const request=ids=>({ids,listed:[1,2,3]});
  const p=await renderer(doc,request([1,2]),()=>true);assert.equal(p.width,4);
  const bytes=Buffer.from(p.src.split(',')[1],'base64');let data;
  for(let at=8;at<bytes.length;){const n=bytes.readUInt32BE(at);if(bytes.toString('ascii',at+4,at+8)==='IDAT')data=bytes.subarray(at+8,at+8+n);at+=n+12;}
  assert.deepEqual([...zlib.inflateSync(data)],[0,250,5,0,255,250,5,0,255,0,0,0,0,0,120,0,255]);
  assert.equal((await renderer(doc,request([2]),()=>true)).width,1);assert.deepEqual(reads,[2,1]);
  layers[0].hasEffects=true;assert.equal(await renderer(doc,request([1,2]),()=>true),null);assert.deepEqual(reads,[2,1]);
}
(async()=>{await checkMasks();await checkPreview();console.log('PASS six islands, artboard and canvas edges, 85% threshold, stale mask, rollback, transparent checked thumbnails and cache');})().catch(e=>{console.error(e);process.exitCode=1;});
