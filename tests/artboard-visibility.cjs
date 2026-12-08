const assert=require('node:assert/strict');
const path=require('node:path');
const root=process.argv[2]?path.resolve(process.argv[2]):path.resolve(__dirname,'../LayerOrganizerUXP');
const {inspect}=require(path.join(root,'visibility.js'));
const {readRows,intersection}=require(path.join(root,'model.js'));
const preview=require(path.join(root,'focus.js'));
const {range}=require(path.join(root,'cleanup.js'));
const box=(left,top,right,bottom)=>({left,top,right,bottom});
const stage=box(0,0,380,650),copy=box(420,0,800,650),strip=box(0,280,380,335);
const parts=[
  [11,'消耗体力提升庆典指南等级',box(70,290,280,302),{kind:3,hasEffects:true}],
  [12,'购买等级',box(293,303,350,315),{kind:3}],
  [13,'btn_com_C1',box(284,297,362,323),{}],
  [14,'2',box(16,292,47,320),{kind:3,hasEffects:true}],
  [15,'xhyld_icon1',box(9,288,55,323),{}],
  [16,'huobi_1',box(57,297,78,319),{}],
  [17,'80/100',box(150,308,195,321),{kind:3,hasEffects:true}]
];
function row(id,name,bounds,parents=[],props={}){
 return {id,name,path:name,parents,depth:parents.length,bounds,effectBounds:bounds,kind:1,visible:true,
   ownVisible:true,opacity:255,fillOpacity:255,blend:'normal',...props};
}
const group={group:true,kind:7,blend:'passThrough'};
const layers=[
 row(1,'战令',stage,[],{...group,artboard:true,artboardBounds:stage}),
 row(2,'等级',strip,[1],{...group,userMask:true}),
 ...parts.map(([id,name,b,props])=>row(id,name,b,[1,2],props)),
 row(18,'已关眼睛',strip,[1,2],{ownVisible:false}),
 row(19,'完整盖板',box(370,298,377,310),[1,2]),
 row(20,'盖板下的星形',box(370,298,377,310),[1,2]),
 row(21,'范围未知的剪切层',null,[1,2],{clipped:true}),
 row(22,'剪切基底',box(370,315,377,323),[1,2]),
 row(3,'战令 拷贝',copy,[],{...group,artboard:true,artboardBounds:copy}),
 row(31,'购买等级',box(713,303,770,315),[3],{kind:3})
];
function imaging(fail){
 const by=new Map(layers.map(r=>[r.id,r]));
 const sample=(req,mask)=>{
   if(fail)throw Error('宿主像素暂不可读');
   const layer=by.get(req.layerID);assert(layer);
   const clip=intersection(layer.bounds,req.sourceBounds);
   if(!clip)return {imageData:{width:0,height:0,dispose(){}}};
   const width=clip.right-clip.left,height=clip.bottom-clip.top,components=mask?1:4;
   return {sourceBounds:clip,imageData:{width,height,components,componentSize:8,
     getData:()=>new Uint8Array(width*height*components).fill(255),dispose(){}}};
 };
 return {getPixels:r=>sample(r,false),getLayerMask:r=>sample(r,true)};
}
async function scan(api){
 const source={id:42,rows:layers,width:800,height:650,frame:strip};
 source.visibility=await inspect(source,api);
 const listed=readRows(source);
 return {source,listed,eligible:listed.filter(r=>!r.group&&!r.pending&&!r.disabled).map(r=>r.id)};
}
module.exports={scan,imaging};
if(require.main===module)(async()=>{
 const named=parts.map(p=>p[0]);
 for(const [mode,api] of [['像素缺失',{}],['像素读取失败',imaging(true)],['像素可读',imaging(false)]]){
   const {source,eligible,listed}=await scan(api);
   const got=eligible.filter(id=>named.includes(id));
   console.log(mode+' 实际自动勾选 '+got.length+' / '+named.length+' 个正常资源');
   assert.deepEqual(got,named);
   assert(!listed.some(r=>r.id===18||r.id===31));
   assert(listed.find(r=>r.id===21).pending);
   if(mode==='像素可读'){
     assert(!listed.some(r=>r.id===20),'confirmed fully covered layer');
     const picked=listed.filter(r=>eligible.includes(r.id));
     const picture=await preview(api)(source,picked,()=>true);
     assert(picture&&picture.src.startsWith('data:image/png;base64,'));
     for(const id of named)assert(picture.locations.has(id),'missing from preview: '+id);
     for(const id of [18,20,31])assert(!picture.locations.has(id),'unexpected preview layer: '+id);
   }else{
     assert(eligible.includes(20),'without pixel evidence a bounds match cannot prove full occlusion');
     assert.equal(listed.find(r=>r.id===20).visibility,'unverified');
   }
   assert.deepEqual(range(listed,new Set(),11,17).map(r=>r.id),named);
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
