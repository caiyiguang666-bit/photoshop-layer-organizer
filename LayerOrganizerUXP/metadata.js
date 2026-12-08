// PSD and PSB share the image resources layout. Edit only verified UTF-8 XMP field spans.
// Everything outside those spans and the two dependent length words is copied verbatim.
const definitions=[
  ['ancestors','文档来源记录','http://ns.adobe.com/photoshop/1.0/','DocumentAncestors'],
  ['history','编辑日志','http://ns.adobe.com/photoshop/1.0/','History'],
  ['creator','作者','http://purl.org/dc/elements/1.1/','creator'],
  ['description','说明','http://purl.org/dc/elements/1.1/','description'],
  ['subject','关键词','http://purl.org/dc/elements/1.1/','subject']
];
const rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#';
function xmlFields(xml){
  const stack=[],fields=[],known=new Set(),xmlNS='http://www.w3.org/XML/1998/namespace';
  const token=/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\/[\w:.-]+\s*>|<[A-Za-z_][\w:.-]*(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
  let end=0,m,root=0;
  function finish(n,to){if(n.field){n.field.end=to;fields.push(n.field);}}
  while((m=token.exec(xml))){
    const gap=xml.slice(end,m.index),raw=m[0],start=m.index;end=token.lastIndex;
    if(gap.includes('<')||(!stack.length&&gap.trim()))throw Error('XMP 结构无法辨认。');
    if(raw.startsWith('<?')||raw.startsWith('<!--'))continue;
    if(raw.startsWith('<!')){if(!stack.length)throw Error('无效 XMP。');continue;}
    if(raw.startsWith('</')){
      const n=stack.pop();if(!n||raw.slice(2,-1).trim()!==n.name)throw Error('XMP 标签未配对。');
      finish(n,end);continue;
    }
    const parent=stack[stack.length-1],name=/^<([^\s/>]+)/.exec(raw)[1],ns=Object.assign(Object.create(null),parent&&parent.ns);
    ns.xml=xmlNS;
    const attrs=[],attr=/\s+([\w:.-]+)\s*=\s*(["'])([\s\S]*?)\2/g;let a,pos=1+name.length;
    while((a=attr.exec(raw))){
      if(raw.slice(pos,a.index).trim())throw Error('无法核对 XMP 属性。');pos=attr.lastIndex;
      if(a[1]==='xmlns')ns['']=a[3];else if(a[1].startsWith('xmlns:'))ns[a[1].slice(6)]=a[3];
      else attrs.push({name:a[1],value:a[3],start:start+a.index,end:start+pos});
    }
    if(!/^\/?>$/.test(raw.slice(pos).trim()))throw Error('无法核对 XMP。');
    const expand=q=>{const p=q.indexOf(':');return [ns[p<0?'':q.slice(0,p)],p<0?q:q.slice(p+1)];};
    const [uri,local]=expand(name),is=q=>definitions.find(d=>d[2]===q[0]&&d[3]===q[1]);
    const desc=uri===rdf&&local==='Description'&&parent&&parent.uri===rdf&&parent.local==='RDF'&&(stack.length===1||stack.length===2&&stack[0].local==='xmpmeta')&&
      !attrs.some(x=>{const q=expand(x.name);return q[0]===rdf&&(q[1]==='nodeID'||q[1]==='about'&&x.value);});
    const n={name,ns,uri,local,desc};if(!parent)root++;
    if(desc)for(const x of attrs){const d=is(expand(x.name));if(d){known.add(d[0]);fields.push(Object.assign({id:d[0],valid:true},x));}}
    const d=parent&&parent.desc&&is([uri,local]);
    if(d){known.add(d[0]);n.field={id:d[0],start,valid:attrs.length===0};n.owner=n.field;}
    else if(parent&&parent.owner){
      n.owner=parent.owner;
      if(!(uri===rdf&&(['Seq','Bag','Alt'].includes(local)&&parent.field&&attrs.length===0||
        local==='li'&&['Seq','Bag','Alt'].includes(parent.local)&&attrs.every(x=>x.name==='xml:lang'))))n.owner.valid=false;
    }
    if(raw.endsWith('/>'))finish(n,end);else stack.push(n);
  }
  if(stack.length||root!==1||xml.slice(end).trim())throw Error('XMP 信息不完整。');
  return {fields,known};
}
function layout(buf){
  const v=new DataView(buf.buffer,buf.byteOffset,buf.byteLength),u32=i=>v.getUint32(i),chars=(i,n)=>String.fromCharCode(...buf.subarray(i,i+n));
  if(buf.length<34||chars(0,4)!=='8BPS'||![1,2].includes(v.getUint16(4)))throw Error('只支持完整 PSD／PSB。');
  const section=30+u32(26),size=u32(section),end=section+4+size;
  if(end>buf.length-4)throw Error('文件的图像资源区不完整。');
  let xmp=null,iptc=false,credential=false;
  for(let i=section+4;i<end;){
    if(i+12>end||chars(i,4)!=='8BIM')throw Error('文件含未识别的图像资源格式，仅可检查。');
    const id=v.getUint16(i+4),len=i+6+((buf[i+6]+2)&~1),n=u32(len),from=len+4,to=from+n,next=to+(n%2);
    if(next>end)throw Error('文件资源长度有误。');
    if(id===1060){if(xmp)throw Error('出现多个 XMP 包，无法单独区分。');xmp={len,from,to,next};}
    if(id===1028&&n)iptc=true;
    // Provenance manifests use JUMBF boxes. A signed or externally referenced asset is inspection-only.
    if(n>=8&&chars(from+4,4)==='jumb')credential=true;
    i=next;
  }
  return {xmp,iptc,credential,section,size};
}
function inspect(buf){
  const info=layout(buf),x=info.xmp;
  if(!x)return {info,rows:[]};
  const raw=buf.subarray(x.from,x.to),xml=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw);
  const round=new TextEncoder().encode(xml);if(!same(raw,round))throw Error('当前 XMP 编码仅可检查。');
  const {fields,known}=xmlFields(xml),signed=info.credential||/c2pa|contentcredentials|contentauthenticity|dcterms:provenance/i.test(xml);
  const rows=definitions.filter(d=>known.has(d[0])).map(d=>{
    const spans=fields.filter(f=>f.id===d[0]);
    const reason=signed?'保留内容凭证，文件仅可检查':info.iptc&&!['history','ancestors'].includes(d[0])?'含 IPTC 镜像，无法单独清除':spans.length!==1||!spans[0].valid?'字段含限定信息或重复，仅可检查':'';
    return {id:d[0],name:d[1],reason,span:spans[0]};
  });
  return {info,xml,rows};
}
function same(a,b){if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true;}
function hasManifest(b){
  for(let i=0;i<b.length-3;i++)if((b[i]===99&&b[i+1]===50&&b[i+2]===112&&b[i+3]===97)||
    (b[i]===106&&b[i+1]===117&&b[i+2]===109&&b[i+3]===98))return true;
  return false;
}
function cleanCopy(bytes,ids){
  const {info,xml,rows}=inspect(bytes),chosen=ids.map(k=>rows.find(r=>r.id===k));
  if(!ids.length||new Set(ids).size!==ids.length||chosen.some(r=>!r||r.reason))throw Error('元数据字段已变化，请重新检查。');
  let next=xml;
  for(const {span} of chosen.sort((a,b)=>b.span.start-a.span.start))next=next.slice(0,span.start)+next.slice(span.end);
  const fragment=new TextEncoder().encode(next),x=info.xmp,delta=fragment.length+(fragment.length%2)-(x.next-x.from);
  const out=new Uint8Array(bytes.length+delta),v=new DataView(out.buffer);
  out.set(bytes.subarray(0,x.from));out.set(fragment,x.from);out.set(bytes.subarray(x.next),x.next+delta);
  v.setUint32(info.section,info.size+delta);v.setUint32(x.len,fragment.length);
  const check=inspect(out);
  if(check.xml!==next||check.rows.some(r=>ids.includes(r.id))||!same(bytes.subarray(x.next),out.subarray(check.info.xmp.next)))throw Error('字段或图层数据回读失败。');
  return out;
}
function normalize(s){return String(s||'').replace(/^file:\/+/i,'').replace(/\\/g,'/').replace(/^\/([a-z]:)/i,'$1').toLowerCase();}
function adapter(storage,pathFor,checkDoc){
  const fs=storage.localFileSystem,binary={format:storage.formats.binary};
  const wholeLimit=48*1024*1024;
  function disk(){
    try{return require('fs');}catch(_){throw Error('此宿主无法分块读取大文件。');}
  }
  function url(file){return fs.getFsUrl?fs.getFsUrl(file):'file:'+file.nativePath.replace(/\\/g,'/');}
  async function withFile(file,flag,fn){
    const io=disk(),fd=await io.open(url(file),flag);
    try{return await fn(io,fd);}finally{await io.close(fd);}
  }
  async function bytes(io,fd,at,len){
    const buffer=new ArrayBuffer(len);
    for(let n=0;n<len;){
      const res=await io.read(fd,buffer,n,len-n,at+n);if(!res.bytesRead)throw Error('文件读取不完整。');n+=res.bytesRead;
    }return new Uint8Array(buffer);
  }
  async function writeAt(io,fd,at,data){
    for(let n=0;n<data.length;){
      const res=await io.write(fd,data.buffer,data.byteOffset+n,data.length-n,at+n);if(!res.bytesWritten)throw Error('副本写入不完整。');n+=res.bytesWritten;
    }
  }
  async function prefix(file,size){
    return withFile(file,'r',async(io,fd)=>{
      const head=await bytes(io,fd,0,30),off=30+new DataView(head.buffer).getUint32(26);
      if(off>size-4)throw Error('图像资源区无效。');
      const len=await bytes(io,fd,off,4),end=off+4+new DataView(len.buffer).getUint32(0);
      if(end>size-4||end>wholeLimit)throw Error('文件头资源过大或不完整，无法核对。');
      return bytes(io,fd,0,end+4);
    });
  }
  async function stream(file,dest,original,out,size,verify){
    let edge=new Uint8Array(0);
    await withFile(file,'r',async(io,input)=>withFile(dest,verify?'r':'w',async(_,output)=>{
      if(!same(original,await bytes(io,input,0,original.length)))throw Error('原件字段已变化。');
      if(verify){
        if(!same(out,await bytes(io,output,0,out.length)))throw Error('元数据副本回读失败。');
      }else await writeAt(io,output,0,out);
      let offset=original.length;
      while(offset<size){
        const data=await bytes(io,input,offset,Math.min(1024*1024,size-offset)),to=offset+out.length-original.length;
        const bridge=new Uint8Array(edge.length+Math.min(3,data.length));bridge.set(edge);bridge.set(data.subarray(0,3),edge.length);
        if(hasManifest(data)||hasManifest(bridge))throw Error('检测到内容凭证标记，文件仅可检查。');
        edge=data.slice(-3);
        if(verify){
          if(!same(data,await bytes(io,output,to,data.length)))throw Error('图层或像素数据回读有差异。');
        }else await writeAt(io,output,to,data);
        offset+=data.length;
      }
    }));
  }
  async function source(id){
    const doc=await checkDoc(id),path=await pathFor(doc);
    if(!path||!/\.(psd|psb)$/i.test(path))throw Error('请先将当前文档保存为 PSD 或 PSB。');
    if(doc.saved===false)throw Error('文档有未保存的修改。保存后可检查文件元数据。');
    return path;
  }
  async function fileFor(path){
    if(fs.getEntryWithUrl)try{return await fs.getEntryWithUrl('file:'+path.replace(/\\/g,'/'));}catch(_){}
    const file=await fs.getFileForOpening({types:['psd','psb']});
    if(!file)throw Error('已取消选择。');
    if(normalize(file.nativePath)!==normalize(path))throw Error('请选择当前打开文档的原文件。');return file;
  }
  async function read(f){
    const stat=await f.getMetadata();
    if(!Number.isSafeInteger(stat.size)||stat.size<34)throw Error('无法读取实际文件大小。');
    if(stat.size>wholeLimit)return prefix(f,stat.size);
    return new Uint8Array(await f.read(binary));
  }
  async function examine(id){
    const path=await source(id),file=await fileFor(path),bytes=await read(file),data=inspect(bytes);
    if(normalize(await source(id))!==normalize(path))throw Error('文档已切换。');
    return {file,path,rows:data.rows,xml:data.xml||'',size:(await file.getMetadata()).size};
  }
  async function save(id,review,ids){
    const path=await source(id);
    if(normalize(path)!==normalize(review.path))throw Error('原件路径已变化。');
    const folder=await fs.getFolder();if(!folder)return null;
    const original=await read(review.file),parsed=inspect(original);
    const stat=await review.file.getMetadata(),large=stat.size>wholeLimit;
    if(parsed.xml!==review.xml||stat.size!==review.size)throw Error('原件已变化，请重新检查。');
    if(hasManifest(original))throw Error('检测到内容凭证标记，文件仅可检查。');
    const out=cleanCopy(original,ids),name=review.file.name,ext=name.match(/\.(psd|psb)$/i)[0],base=name.slice(0,-ext.length)+'-清理副本';
    const entries=new Set((await folder.getEntries()).map(f=>f.name.toLowerCase()));
    let suffix=1,next=base+ext;
    while(entries.has(next.toLowerCase()))next=base+'-'+(++suffix)+ext;
    if(normalize(await source(id))!==normalize(path))throw Error('文档已切换。');
    const file=await folder.createFile(next,{overwrite:false});
    try{
      if(large){
        await stream(review.file,file,original,out,stat.size,false);
        await stream(review.file,file,original,out,stat.size,true);
        const final=await file.getMetadata(),now=await review.file.getMetadata();
        if(final.size!==stat.size+out.length-original.length||now.size!==stat.size||
          String(now.dateModified)!==String(stat.dateModified)||normalize(await source(id))!==normalize(path))throw Error('原件或副本在核对时发生变化。');
        return {name:file.name,original:now.size,copy:final.size};
      }
      await file.write(out.buffer,binary);
      const actual=await read(file);
      if(!same(out,actual)||inspect(actual).rows.some(r=>ids.includes(r.id)))throw Error('清理副本回读失败。');
      if(!same(original,await read(review.file))||normalize(await source(id))!==normalize(path))throw Error('保存时原件发生变化，请重新检查。');
      return {name:file.name,original:original.length,copy:actual.length};
    }catch(e){await file.delete();throw e;}
  }
  return {examine,save};
}
module.exports={inspect,cleanCopy,adapter,xmlFields};
