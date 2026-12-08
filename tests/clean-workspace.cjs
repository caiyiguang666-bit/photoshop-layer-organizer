const assert=require('node:assert/strict');
const {scan,signature,inspectNested,verifyMove,range}=require('../LayerOrganizerUXP/cleanup.js');
const {inspect,cleanCopy}=require('../LayerOrganizerUXP/metadata.js');
const rect={left:1,top:2,right:14,bottom:20};
function row(id,parents=[],group=false,extra={}){
  return {id,parents,group,name:'资源'+id,path:[...parents,id].join('/'),kind:group?7:1,bounds:rect,
    visible:true,ownVisible:true,opacity:255,fillOpacity:255,blend:group?'passThrough':'normal',...extra};
}
function snap(rows){return {rows,containers:[null,...rows.filter(r=>r.group).map(r=>r.id)].map(parent=>({
  parent,layers:rows.filter(r=>(r.parents[r.parents.length-1]??null)===parent)
}))};}
const rows=[row(1,[],true),row(2,[1],true),row(3,[1,2]),row(4),row(5,[],true),row(6,[],true,{locked:true}),
  row(7,[],false,{empty:true}),row(8,[],false,{empty:true,linked:true}),row(9,[],false,{empty:true,hasMask:true})];
const s=snap(rows),report=scan(s);
assert.deepEqual(report.empty.map(r=>r.id),[7]);assert.deepEqual(report.folders.map(r=>r.id),[5]);
assert.deepEqual(report.nested.map(r=>r.id),[1]);assert.equal(inspectNested(s,1).inner.id,2);
assert.equal(verifyMove(s,snap(rows.slice(1).map(r=>({...r,parents:r.parents.filter(k=>k!==1)}))),1),2);
assert.throws(()=>verifyMove(s,snap(rows.slice(1)),1));assert.throws(()=>inspectNested(snap([row(10),...rows.map(r=>r.id===1?{...r,hasEffects:true}:r)]),1),/依赖/);
const changed=snap([...rows,row(11,[5])]);assert.notEqual(signature(changed),report.stamp);
assert.equal(scan(changed).folders.length,0);
assert.deepEqual(range([row(20),row(21,[],true,{contextOnly:true}),row(22,[21]),row(23),row(24,[],false,{disabled:true}),row(25)],new Set([21]),20,25).map(r=>r.id),[20,23,25]);
assert.deepEqual(range(rows,new Set([1]),3,4),[]);
const xml='<?xpacket begin="\uFEFF"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
  '<rdf:Description rdf:about="" xmlns:p="http://ns.adobe.com/photoshop/1.0/" xmlns:d="http://purl.org/dc/elements/1.1/" xmlns:custom="urn:other" p:History="记录A &amp; B">'+
  '<d:creator><rdf:Seq><rdf:li>设计师</rdf:li></rdf:Seq></d:creator><d:description><rdf:Alt><rdf:li xml:lang="x-default">说明</rdf:li></rdf:Alt></d:description>'+
  '<d:subject><rdf:Bag><rdf:li>图层</rdf:li></rdf:Bag></d:subject><d:rights>版权所有</d:rights><custom:unknown>原样保留</custom:unknown>'+
  '</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
function u32(n){const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;}
function resource(id,data){
  const b=Buffer.alloc(12);b.write('8BIM');b.writeUInt16BE(id,4);b.writeUInt32BE(data.length,8);
  return Buffer.concat([b,data,Buffer.alloc(data.length%2)]);
}
function file(version,x,iptc=false){
  const head=Buffer.alloc(30);head.write('8BPS');head.writeUInt16BE(version,4);
  const parts=[resource(1039,Buffer.from('sample ICC')),resource(1060,Buffer.from(x))];
  if(iptc)parts.push(resource(1028,Buffer.from('IPTC')));
  const body=Buffer.concat(parts);return Buffer.concat([head,u32(body.length),body,Buffer.from('LAYER-SECTIONS AND IMAGE DATA')]);
}
for(const v of [1,2]){
  const lineage='<p:DocumentAncestors><rdf:Bag><rdf:li>sample</rdf:li></rdf:Bag></p:DocumentAncestors>';
  const withLineage=file(v,xml.replace('</rdf:Description>',lineage+'</rdf:Description>'),true);
  assert.equal(inspect(withLineage).rows.find(r=>r.id==='ancestors').reason,'');
  assert.equal(inspect(cleanCopy(withLineage,['ancestors'])).xml,xml);
  const original=file(v,xml),origCopy=Buffer.from(original),read=inspect(original);
  assert.deepEqual(read.rows.map(r=>r.id),['history','creator','description','subject']);
  const copy=cleanCopy(original,['history','subject']),after=inspect(copy);
  assert.deepEqual(after.rows.map(r=>r.id),['creator','description']);
  assert.deepEqual(original,origCopy);assert(after.xml.includes('版权所有')&&after.xml.includes('原样保留'));
  assert.deepEqual(Buffer.from(copy.subarray(after.info.xmp.next)),original.subarray(read.info.xmp.next));
  assert(Buffer.from(copy).includes(Buffer.from('sample ICC')));
  assert.throws(()=>cleanCopy(file(v,xml,true),['creator']));
  assert.throws(()=>cleanCopy(file(v,xml.replace('<d:creator>','<d:creator custom:important="yes">')),['creator']));
  assert.throws(()=>cleanCopy(file(v,xml.replace('原样保留','c2pa')),['history']));
}
console.log('PASS clean eligibility, stale structure, nested promotion, Shift range, PSD/PSB XMP selective copy and protected fields');
