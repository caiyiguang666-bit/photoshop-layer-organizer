const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const rules = require('../LayerOrganizerUXP/model.js');

const pixel = n => ({as: () => n});
const box = (left, right) => ({left, top:0, right, bottom:20});
const frame = box(0, 10);
const partial = box(9,109);
const children = Array.from({length:509}, (_,i) => ({id:i+1000,box:partial}));
const fixture = [
  // Layer 395 clips to 394. Only the stroke of the base intersects the first marquee.
  {id:395,box:partial,clipped:true}, {id:394,box:box(11,109),effects:box(9,110)},
  {id:2,box:box(0,100),background:true,locked:true},
  {id:3,box:box(10,15)}, {id:4,box:box(3,3)},
  {id:5,children:[{id:6,box:partial}],locked:true},
  {id:7,children:[{id:8,box:partial},...children],hidden:true}
];
const expected = [395,394,2,8,...children.map(r=>r.id)];

function descriptors(nodes) {
  const rows=[];
  for (const node of nodes) {
    rows.push({layerID:node.id,name:String(node.id),layerSection:{_value:node.children?'layerSectionStart':'layerSectionContent'},
      layerKind:node.children?7:1,visible:!node.hidden,background:!!node.background,group:!!node.clipped,
      layerLocking:{protectAll:!!node.locked},bounds:node.effects || node.box,boundsNoEffects:node.box});
    if (node.children) rows.push(...descriptors(node.children),{layerSection:{_value:'layerSectionEnd'}});
  }
  return rows;
}

async function checkSelectionHost(){
  const create=require('../LayerOrganizerUXP/actions.js');
  const doc={id:4,name:'actual-document',width:200,height:160};
  const area={left:12,top:15,right:100,bottom:93};
  let selection=area, calls=0;
  const ps={app:{activeDocument:doc,documents:[doc]},core:{},action:{async batchPlay([cmd]){
    calls++;
    if(cmd._target[1]._id||!selection)return [{_obj:'error',result:-25920,message:'unavailable'}];
    return [{selection:{...Object.fromEntries(Object.entries(selection).map(([key,value])=>[key,{_unit:'pixelsUnit',_value:value}])),solid:true}}];
  }}};
  const host=create(ps,{},2);
  assert.deepEqual(await host.selectionBounds(doc),area);assert.equal(calls,2);
  selection=null;assert.equal(await host.selectionBounds(doc),null);
  doc.selection={bounds:area,solid:true};const previous=calls;
  assert.deepEqual(await host.selectionBounds(doc),area);assert.equal(calls,previous);
}
async function checkUxp(major) {
  const doc={id:140,name:'fixture',width:500,height:200};
  let selected=[3], failBatch=false, region=box(0,85);
  const many=Array.from({length:510},(_,i)=>({id:i+1000,box:box(0,100)}));
  const tested=[{id:396,clipped:true},{id:395,clipped:true,box:box(-50,100)},{id:394,box:box(0,100)},
    {id:2,box:box(75,85)},{id:3,box:box(1,101)},{id:4,box:box(1,1)},
    {id:5,children:[{id:6,box:box(0,100)}],locked:true},{id:7,children:many}];
  let modal=false;
  const batches=[];
  const ps={app:{documents:[doc],activeDocument:doc},
    core:{async executeAsModal(fn){assert.ok(major>=23);modal=true;try{return await fn({});}finally{modal=false;}}},
    action:{async batchPlay(commands) {
      if(commands[0]._obj==='select') {
        assert.equal(modal,major>=23,'a real API 2 host rejects select outside executeAsModal');
        batches.push(commands.length);
        if(failBatch && commands[0].selectionModifier) {
          failBatch=false;return [{_obj:'error',message:'test interrupted selection'}];
        }
      }
      return commands.map(c=>{
        if(c._obj==='multiGet')return {list:descriptors(tested).reverse()};
        const first=c._target[0];
        if(c._obj==='select') {
          selected=c.selectionModifier ? selected.concat(first._id) : [first._id];return {};
        }
        const props={documentID:doc.id,hasBackgroundLayer:true,selection:{...region,solid:true},targetLayersIDs:selected.map(_id=>({_id}))};
        assert.ok(first._property in props);return {[first._property]:props[first._property]};
      });
    }}};
  const host=require('../LayerOrganizerUXP/actions.js')(ps,{},major>=23?2:1);
  const snap=await host.snapshot(doc);snap.frame=region;
  const rows=rules.readRows(snap);
  const ids=rows.filter(r=>!r.pending && !r.disabled).map(r=>r.id);
  assert.equal(ids.length,513);
  assert.deepEqual(ids,[395,394,2,...many.map(r=>r.id)]);
  assert.equal(rows.find(r=>r.id===396).pending,true);
  assert.equal(rows.find(r=>r.id===395).effective.left,0);
  assert.ok(rows.find(r=>r.id===6).disabled);
  assert.ok(!rows.some(r=>r.id===3),'84 percent is below the threshold');
  assert.deepEqual(rules.groupPlan(snap,new Set([395,394])).retained,[394]);
  assert.deepEqual(rules.groupPlan(snap,new Set([396,395,394])).ids,[396,395,394]);
  assert.equal(rules.groupPlan(snap,new Set([396,395,394])).reason,'');
  failBatch=true;
  await assert.rejects(host.pick(doc.id,ids,region,ids),/interrupted/);
  assert.deepEqual(selected,[3]);
  batches.length=0;
  assert.equal(await host.pick(doc.id,ids,region,ids),513);
  assert.deepEqual(selected,ids);
  assert.ok(batches.length>1 && batches.reduce((n,k)=>n+k,0)===513);
  await assert.rejects(host.pick(doc.id,[396,394],region),/清单已变化/);
  await host.pick(doc.id,[396,394],region,[396,394]);
  assert.deepEqual(selected,[396,394]);
  const oldFrame=region;region=box(101,120);
  await assert.rejects(host.pick(doc.id,ids,oldFrame),/选区已变化/);
}

function checkSpecRules() {
  const names=require('../LayerOrganizerUXP/naming.js');
  const match=names.suggestions('YY_YY-T');
  assert.deepEqual(match.map(v=>v.type),['tab','tanchuang','title','title_di']);
  assert.equal(match[0].stem,'YY_YY-tab');
  const batch=(term,code='01')=>names.standardNames(3,{...term,code});
  assert.deepEqual(batch(match[0]),['YY_YY-tab-01','YY_YY-tab-02','YY_YY-tab-03']);
  assert.deepEqual(batch(match[2],'A09'),['YY_YY-titleA09','YY_YY-titleA10','YY_YY-titleA11']);
  for(const separator of ['-','_','.','']) {
    const exact=names.suggestions('yyyy'+separator+'TITLE_DI')[0];
    assert.equal(exact.type,'title_di');assert.equal(exact.prefix,'yyyy');assert.equal(exact.separator,separator);
  }
  assert.deepEqual(names.suggestions('yyyy-zzz'),[]);
  assert.equal(names.suggestions('yyyy-zzz',true).length,15);
  const layer=(id,b,extra={})=>({id,parents:[],bounds:b,empty:false,...extra});
  const visible=box(2,8), outside=box(20,40);
  const group=layer(20,outside,{group:true}), child=layer(21,visible,{parents:[20]});
  const siblings=[layer(1,null,{empty:true}),layer(2,visible),layer(3,null,{empty:true}),
    layer(4,null,{empty:true}),layer(5,visible),layer(6,null,{empty:true}),layer(7,outside),group];
  const snap={frame,rows:[...siblings,child],containers:[{layers:siblings},{layers:[child]}]};
  const rows=rules.readRows(snap);
  assert(rows.find(r=>r.id===20).contextOnly);
  assert(rows.find(r=>r.id===20).disabled);
  assert.deepEqual(rows.filter(r=>!r.disabled).map(r=>r.id),[2,5,21]);
  assert.deepEqual(rules.relatedEmpties(snap,rows).map(r=>[r.id,r.leftHit,r.rightHit]),[[3,2,5],[4,2,5]]);
  siblings[3].empty=false;
  assert.deepEqual(rules.relatedEmpties(snap,rows),[]);
  snap.frame=null;assert.deepEqual(rules.readRows(snap),[]);
}

function checkJsx() {
  let selected=[3];
  const rect=b=>[b.left,b.top,b.right,b.bottom].map(pixel);
  const doc={typename:'Document',id:140,width:pixel(500),height:pixel(200),selection:{bounds:rect(frame)}};
  function layers(nodes,parent) {
    return nodes.map(node=>{
      const item={typename:node.children?'LayerSet':'ArtLayer',name:String(node.id),id:node.id,parent,
        kind:'normal',allLocked:!!node.locked,visible:!node.hidden,grouped:!!node.clipped,
        isBackgroundLayer:!!node.background,bounds:rect(node.effects||node.box||box(0,0)),boundsNoEffects:rect(node.box||box(0,0))};
      if (node.children) item.layers=layers(node.children,item);
      return item;
    });
  }
  doc.layers=layers(fixture,doc);
  Object.defineProperty(doc,'activeLayer',{get:()=>({id:selected[selected.length-1]})});
  function Ref(){this.putProperty=(_,prop)=>this.prop=prop;this.putEnumerated=()=>{};this.putIdentifier=(_,id)=>this.id=id;}
  function Desc(){this.putReference=(_,ref)=>this.ref=ref;this.putEnumerated=()=>this.add=true;this.putBoolean=()=>{};}
  const ctx=vm.createContext({LayerOrganizerCompatTest:true,stringIDToTypeID:s=>s,
    Units:{PIXELS:'px'},LayerKind:{NORMAL:'normal'},app:{preferences:{}},DialogModes:{NO:0},
    ActionReference:Ref,ActionDescriptor:Desc,executeActionGet:()=>({hasKey:k=>k==='targetLayersIDs',
      getList:()=>({count:selected.length,getReference:i=>({getIdentifier:()=>selected[i]})})}),
    executeAction:(event,d)=>{assert.equal(event,'select');selected=d.add?selected.concat(d.ref.id):[d.ref.id];}});
  vm.runInContext(read('LayerOrganizerJSX/LayerOrganizer-2018-2023.jsx').replace(/^#target[^\n]*\n/,''),ctx);
  const core=ctx.LayerOrganizerCompat;
  const scan=core.scan(doc,'frame');
  assert.deepEqual(Array.from(scan.hits),expected);
  assert.equal(scan.plans.length,0);
  core.selectChecked(doc,scan.hits);
  assert.deepEqual(selected,expected);
}

(async()=>{
  checkSpecRules();checkJsx();
  await checkSelectionHost();
  for(const major of [22,23,24]) await checkUxp(major);
  console.log('PASS: 513 confirmed picks at 85%, 84% excluded, manual pending clip, folder locks, verified selection and rollback on API 1/2; prior JSX selection preserved');
})().catch(err=>{console.error(err);process.exitCode=1;});
