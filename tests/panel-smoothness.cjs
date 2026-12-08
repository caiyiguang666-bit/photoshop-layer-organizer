const assert=require('node:assert/strict'),fs=require('fs');
const html=fs.readFileSync(require('path').join(__dirname,'../LayerOrganizerUXP/index.html'),'utf8');
class Element{
 constructor(tag){this.tag=tag;this.scrollTop=0;this.children=[];this.attributes={};this.style={};this.className='';this.handlers={};this.clientWidth=330;this.clientHeight=480;this.classList={
 add:name=>{if(!this.classList.contains(name))this.className+=' '+name;},
 remove:name=>this.className=this.className.split(' ').filter(x=>x!==name).join(' '),
 contains:name=>this.className.split(' ').includes(name)};}
 insertBefore(n,b){this.children.splice(this.children.indexOf(b),0,n);n.parentNode=n.parentElement=this;return n;}
 get firstChild(){return this.children[0];}
 contains(n){return this.all().includes(n);}
 querySelectorAll(q){return this.all().filter(n=>q[0]==="."?n.classList.contains(q.slice(1)):n.tag===q);}
 querySelector(q){return this.querySelectorAll(q)[0];}
 all(){return [this,...this.children.flatMap(c=>c.all())];}
 set innerHTML(v){assert.equal(v,'');this.children=[];}
 appendChild(n){this.children.push(n);n.parentNode=n.parentElement=this;return n;}
 removeChild(n){this.children.splice(this.children.indexOf(n),1);n.parentNode=null;}
 setAttribute(k,v){this.attributes[k]=String(v);}
 getAttribute(k){return this.attributes[k]??null;}
 addEventListener(t,f){(this.handlers[t]??=[]).push(f);}
 fire(type,props={}){const e={type,target:this,preventDefault(){},stopPropagation(){this.stopped=true;},...props};for(let n=this;n;n=n.parentNode){e.currentTarget=n;for(const f of n.handlers[type]||[])f(e);if(e.stopped)break;}}
 focus(){} select(){}
 getBoundingClientRect(){if(this.classList.contains('group-row'))metrics++;let top=this.id==='row-20'?90:this.id==='row-11'?130:0;return {left:0,right:330,top,bottom:this.id==='scroll'?460:top+35,width:330,height:this.id==='scroll'?460:35};}
}
const docUI=global.document=new Element('document');global.window=new Element('window');global.localStorage={getItem:()=>null};
docUI.createElement=t=>new Element(t);const $=docUI.getElementById=id=>docUI.all().find(e=>e.id===id)||null;
const stack=[docUI],voids=['img','input','link','meta','br'];
for(const m of html.matchAll(/<(\/?)([\w-]+)([^>]*)>/g)){
 const [,end,tag,attrs]=m;if(end){if(!voids.includes(tag))stack.pop();continue;}
 const el=stack.at(-1).appendChild(new Element(tag));for(const a of attrs.matchAll(/([\w-]+)="([^"]*)"/g)){el.setAttribute(a[1],a[2]);if(a[1]==='id')el.id=a[2];if(a[1]==='class')el.className=a[2];}
 if(!voids.includes(tag))stack.push(el);
}
const box={left:0,top:0,right:80,bottom:50};
const rows=[{id:20,name:'界面',group:true,parents:[]},{id:10,name:'图标',parents:[20]}, {id:11,name:'主标题',parents:[]},{id:21,name:'空组',group:true,parents:[]}];
for(let id=100;id<600;id++)rows.push({id,name:'资源'+id,parents:[]});
for(const r of rows)Object.assign(r,{path:r.name,visible:true,kind:r.group?7:1,depth:r.parents.length,bounds:r.id===21?null:box,effectBounds:r.id===21?null:box});
const native={id:1,name:'test.psd',frame:box,rows,width:100,height:100,activeID:11,marqueeStamp:'scope',containers:[null,20,21].map(parent=>({parent,layers:rows.filter(r=>(r.parents.at(-1)??null)===parent)}))};
let moves=[],checks=[],renames=[],metrics=0,reads=0,proofs=0;
let state={id:1,ids:[1],name:'海报.psd'};
const host={current:async()=>native,readFrame:async()=>({...native}),marqueeStamp:async()=>'scope',activeLayerID:async()=>11,onMarqueeChange(){},
 gradientContext:()=>state,gradientPick:async()=>({name:'晚霞.jpg'}),gradientGenerate:async()=>({refName:'晚霞.jpg',name:'渐变映射 · 晚霞',documentName:'海报.psd',thumbnail:'data:image/png;base64,123',stops:[{at:0,rgb:[0,0,0]},{at:4096,rgb:[255,255,255]}]}),
 focusResource:async(d,items,wanted,exact)=>{reads++;if(exact)proofs++;checks=items.map(i=>i.id);return {approximate:!exact,width:8,height:5,src:'data:image/png;base64,abc',locations:new Map(items.map(i=>[i.id,box]))};},
 rename:async(d,changes)=>{renames.push(changes[0].id);rows.find(r=>r.id===changes[0].id).name=changes[0].nextName;},
 moveToFolder:async(d,id,to,frame,approved,parent)=>{moves.push([id,to,parent]);return true;}};
const ui=require('../LayerOrganizerUXP/panel.js')(host);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const find=(id,cls)=>$(id).all().find(e=>e.classList.contains(cls));

(async()=>{try{
 ui.show();await wait(300);
 if(!checks.length)await wait(300);assert.equal(checks.length,502,$('status').textContent+' '+$('preview-state').textContent);
 const stable=$('row-599'),g=find('row-20','layer-name'),before=reads;
 g.fire('click');g.fire('click');
 assert($('inline-name'));assert.equal($('row-599'),stable);
 $('inline-name').fire('keydown',{key:'Escape'});
 assert.equal($('row-599'),stable);assert.equal($('inline-name'),null);
 g.fire('dblclick');$('inline-name').value='活动界面';
 $('inline-name').fire('keydown',{key:'Enter'});await wait(60);
 assert.equal(rows[0].name,'活动界面');assert.deepEqual(renames,[20]);await wait(200);
 assert.equal($('proof').style.display,'block');$('proof').fire('click');await wait(200);
 assert.equal(proofs,1);assert.equal($('proof').style.display,'none');
 const n=find('row-11','layer-name');
 n.fire('pointerdown',{clientX:25,clientY:140});n.fire('pointermove',{clientX:25,clientY:99});await wait(320);
 assert($('row-20').classList.contains('drop-target'));const measurements=metrics;
 for(let i=0;i<55;i++)n.fire('pointermove',{clientX:25+i%8,clientY:98+i%3});
 assert.equal(metrics,measurements);
 n.fire('pointerup',{clientX:25,clientY:99});await wait(40);
 assert.deepEqual(moves,[[11,20,null]]);
 $('clean-tab').fire('click');assert.equal($('clean-result').children.length,2);
 $('gradient-tab').fire('click');state={id:null,ids:[],name:''};await wait(650);
 assert($('gradient-drop').disabled&&$('gradient-file').disabled&&$('gradient-arm').disabled);
 state={id:4,ids:[4],name:'海报.psd'};await wait(650);
 $('gradient-arm').fire('click');assert.equal($('gradient-wait').style.display,'flex');assert.equal($('gradient-file').style.display,'none');
 $('gradient-arm').fire('click');assert.equal($('gradient-drop').style.display,'flex');
 $('gradient-drop').fire('click');await wait(20);assert.equal($('gradient-result').style.display,'block');
 assert.equal($('gradient-source').textContent,'晚霞.jpg');assert.equal($('gradient-layer').textContent,'渐变映射 · 晚霞');
 assert.equal($('gradient-ramp').children.length,48);assert($('gradient-thumb').getAttribute('src'));
 console.log('PASS 502 selected resources, stable sibling nodes on start/cancel, group rename with Enter, manual proof, 55 drag moves without remeasuring folders, committed only dragged ID, clean cards, gradient empty/wait/success states.');
}finally{ui.hide();}})().catch(e=>{console.error(e);process.exitCode=1;});
