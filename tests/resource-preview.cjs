const assert=require('node:assert/strict');
const createActions=require('../LayerOrganizerUXP/actions.js');
const renderResource=require('../LayerOrganizerUXP/resource.js');

async function check(major,failSave=false,withBase=false){
  const bounds={left:2,right:12,top:3,bottom:16};
  const source={id:5,name:'fixture.psd',width:120,height:90};
  const make=(id,name,prop={})=>Object.assign({id,name,depth:0,parents:[],ownVisible:true,kind:1,bounds,effectBounds:bounds,clipped:false,group:false},prop);
  const rows=[make(1,'unrelated'),make(2,'highlight',{clipped:true}),make(3,'base')];
  const sourceState=JSON.stringify(rows);
  let inModal=false,active=source,copy=null,selected=0,seq=110,closed=false,deleted=false,visible=new Set(),usedAlpha=false,saved=false;
  const snapshot=d=>{
    const fromCopy=d.id!==source.id;
    const data=fromCopy?rows.map(r=>({...r,id:r.id+100})):rows;
    return {...d,rows:data,containers:[{parent:null,layers:data}]};
  };
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kW7sAAAAASUVORK5CYII=','base64');
  const file={read:async()=>png.buffer.slice(png.byteOffset,png.byteOffset+png.byteLength),delete:async()=>{deleted=true;}};
  const storage={formats:{binary:'binary'},localFileSystem:{getTemporaryFolder:async()=>({createFile:async()=>file}),createSessionToken:()=>'temp-file'}};
  const ps={app:{},core:{executeAsModal:async fn=>{assert(major>=23);inModal=true;try{return await fn({hostControl:{registerAutoCloseDocument:async id=>assert.equal(id,55)}});}finally{inModal=false;}}},
    action:{batchPlay:async commands=>commands.map(c=>{
      assert.equal(inModal,major>=23,'native preview commands must run within the API 2 modal callback');
      if(c._obj==='duplicate'){assert.equal(c._target[0]._id,source.id);active=copy={...source,id:55,name:c.name};visible=new Set([101,102,103]);return {documentID:55};}
      assert.equal(active.id,55,'render commands must only target the scratch document');
      const ref=c._target&&c._target[0];
      if(c._obj==='hide'||c._obj==='show'){const id=c.null[0]._id;c._obj==='hide'?visible.delete(id):visible.add(id);}
      else if(c._obj==='select'){selected=ref._id;assert(selected>100);}
      else if(c._obj==='newPlacedLayer'){visible.delete(selected);selected=++seq;visible.add(selected);}
      else if(c._obj==='get')return ref._property==='mode'?{mode:{_value:'RGBColor'}}:{layerID:selected};
      else if(c._obj==='set' && c.to._value==='transparencyEnum'){assert.equal(selected,112);usedAlpha=true;}
      else if(c._obj==='make'){assert(usedAlpha);assert.equal(selected,111);assert.equal(c.using._value,'revealSelection');}
      else if(c._obj==='save'){
        assert.deepEqual([...visible],withBase?[102,103]:[111]);assert.equal(c.in._path,'temp-file');assert.equal(c.documentID,55);saved=true;
        if(failSave)throw Error('PNG export failed');
      }else if(c._obj==='close'){assert.equal(c.documentID,55);active=source;closed=true;}
      else assert(['crop','set','ungroupEvent'].includes(c._obj),c._obj);
      return {};
    })}};
  const render=renderResource(ps,storage,{runCommand:createActions(ps,{},major>=23?2:1).runCommand,current:async()=>active,snapshot:async d=>snapshot(d)});
  const pending=render(source,{ids:withBase?[2,3]:[2],listed:[2,3]});
  if(failSave)await assert.rejects(pending,/PNG export failed/);
  else{const image=await pending;assert.equal(image.width,1);assert.equal(image.src,'data:image/png;base64,'+png.toString('base64'));}
  assert(saved&&closed&&deleted);assert.equal(usedAlpha,!withBase);assert.equal(active,source);assert.equal(JSON.stringify(rows),sourceState);
}

function checkPositions(){
  const rect=x=>({left:x,right:x+10,top:4,bottom:12});
  const item=(id,x,extra={})=>({id,parents:[],ownVisible:true,bounds:rect(x),...extra});
  const rows=[item(1,0,{group:true,artboard:true}),item(2,10,{parents:[1]}),item(3,30,{parents:[1]}),item(4,95),item(5,60)];
  const snapshot={rows,containers:[{layers:[rows[0],rows[3],rows[4]]},{layers:rows.slice(1,3)}]};
  const plan=renderResource.isolationPlan(snapshot,{ids:[1,2,4],listed:[1,2,3,4,5]});
  assert.deepEqual([...plan.keep].sort(),[1,2,4]);assert.deepEqual(plan.bounds,{left:10,right:105,top:4,bottom:12});
  assert.equal(renderResource.isolationPlan(snapshot,{ids:[],listed:[2,3,4]}).bounds,null);
}
(async()=>{
  checkPositions();
  for(const major of [22,24]){await check(major);await check(major,true);await check(major,false,true);}
  console.log('PASS checked-only rendering, source preserved, shared positions, clipping and PNG cleanup on both APIs');
})().catch(e=>{console.error(e);process.exitCode=1;});
