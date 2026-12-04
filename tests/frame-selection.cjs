const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('LayerOrganizerUXP/main.js');
const rules = vm.createContext({});
vm.runInContext(source.slice(0, source.indexOf('function createPhotoshopHost')), rules);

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

async function checkUxp(major) {
  const doc={id:140,name:'fixture',width:500,height:200};
  let selected=[3], failBatch=false, region=frame;
  const batches=[];
  const ps={app:{version:major+'.0',documents:[doc],activeDocument:doc},
    core:{executeAsModal(fn){assert.ok(major>=23);return fn({});}},
    action:{async batchPlay(commands) {
      if(commands[0]._obj==='select') {
        batches.push(commands.length);
        if(failBatch && commands[0].selectionModifier) {
          failBatch=false;return [{_obj:'error',message:'test interrupted selection'}];
        }
      }
      return commands.map(c=>{
        if(c._obj==='multiGet')return {list:descriptors(fixture).reverse()};
        const first=c._target[0];
        if(c._obj==='select') {
          selected=c.selectionModifier ? selected.concat(first._id) : [first._id];return {};
        }
        const props={documentID:doc.id,hasBackgroundLayer:true,selection:region,targetLayersIDs:selected.map(_id=>({_id}))};
        assert.ok(first._property in props);return {[first._property]:props[first._property]};
      });
    }}};
  const host=require('../LayerOrganizerUXP/actions.js')(ps,{frameHitsFor:rules.frameHitsFor});
  const scanned=rules.makeFramePlan(await host.snapshot(doc),frame);
  assert.deepEqual(Array.from(scanned.hits,r=>r.id),expected);
  assert.equal(scanned.plans.length,0);
  failBatch=true;
  await assert.rejects(host.selectLayers(doc.id),/interrupted/);
  assert.deepEqual(selected,[3]);
  batches.length=0;
  const result=await host.selectLayers(doc.id);
  assert.equal(result.hits.length,513);
  assert.deepEqual(selected,expected);
  const after=await host.snapshot(doc);
  const clipped=after.rows.find(layer=>layer.id===395);
  assert.ok(clipped.clipped);
  assert.equal(after.rows[after.rows.indexOf(clipped)+1].id,394);
  assert.equal(after.rows.find(layer=>layer.id===394).effectBounds.left,9);
  assert.ok(batches.length>1 && batches.reduce((n,k)=>n+k,0)===513);
  region=box(11,12);
  await host.selectLayers(doc.id);
  assert.ok(selected.includes(3),'select uses the current canvas marquee');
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
  checkJsx();
  for(const major of [22,23,24]) await checkUxp(major);
  console.log('PASS: 513 intersections including clipped 395 and stroked base 394, protected folders, edge contact, changed marquee and batch rollback');
})().catch(err=>{console.error(err);process.exitCode=1;});
