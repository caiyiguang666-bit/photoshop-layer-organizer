const assert=require('node:assert/strict');
const root=require('node:path').resolve(__dirname,'../LayerOrganizerUXP');
const build=require(root+'/gradient-host.js');
const PNG=require(root+'/quick-preview.js'),UPNG=require(root+'/gradient-libs/upng.js').default;
const rgba=Uint8Array.from([0,0,0,255,240,80,22,128,0,255,0,0]);
const encoded=Buffer.from(PNG(rgba,3,1).src.split(',')[1],'base64');
const buffer=encoded.buffer.slice(encoded.byteOffset,encoded.byteOffset+encoded.byteLength);
async function run(path){
 const target={id:1,title:'海报.psd',activeLayers:[{id:30}]};
 const ref={id:2,title:'晚霞.jpg',width:3,height:1};
 const app={documents:[target,ref],activeDocument:ref};
 const folder={delete:async()=>{},createFile:async()=>({read:async()=>buffer,delete:async()=>{}})};
 const storage={localFileSystem:{getTemporaryFolder:async()=>({createFolder:async()=>folder})},formats:{binary:'binary'}};
 let disposed=0,dups=0,written,history=[];
 const ps={app,constants:{DocumentMode:{RGB:'rgb'},BitsPerChannelType:{EIGHT:8}},action:{async batchPlay([cmd]){
  if(cmd._obj==='select'){app.activeDocument=target;return [{}];}
  if(cmd._obj==='make'){written=cmd.using.type;target.activeLayers=[{id:97}];return [{}];}
  if(cmd._obj==='get')return [{adjustment:[written]}];throw Error(cmd._obj);
 }}};
 ref.duplicate=async()=>{dups++;return {id:8,width:3,height:1,mode:'rgb',bitsPerChannel:8,colorProfileName:'sRGB IEC61966-2.1',saveAs:{png:async()=>{}},closeWithoutSaving:async()=>{}};};
 const imaging=path==='modern'?{getPixels:async()=>({imageData:{width:3,height:1,components:4,getData:async()=>rgba,dispose(){disposed++;}}})}:null;
 const ctx={hostControl:{async suspendHistory(){return 1},async resumeHistory(_,ok){history.push(ok)}}};
 const result=await build(ps,storage,imaging).generate(1,{id:2},ctx,()=>true);
 const b=Buffer.from(result.thumbnail.split(',')[1],'base64'), decoded=UPNG.decode(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
 assert.deepEqual([...new Uint8Array(UPNG.toRGBA8(decoded)[0])],[...rgba]);
 assert.equal(result.refName,'晚霞.jpg');assert.equal(result.name,'渐变映射 · 晚霞');assert.equal(result.stops.at(-1).at,4096);
 assert.equal(app.activeDocument.id,1);assert.equal(app.documents.length,2);assert.deepEqual(history,[true]);
 assert.equal(disposed,path==='modern'?1:0);assert.equal(dups,path==='modern'?0:1);
}
(async()=>{await run('modern');await run('legacy');console.log('PASS imaging and PNG fallback: real RGBA thumbnail pixels, stops, adjustment verification and restored target');})().catch(e=>{console.error(e);process.exitCode=1;});
