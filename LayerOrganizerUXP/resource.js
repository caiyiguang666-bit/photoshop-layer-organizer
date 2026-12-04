function pngPicture(buffer,maxDimension=1024) {
  const bytes=new Uint8Array(buffer), view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<33 || view.getUint32(0)!==0x89504e47 || view.getUint32(4)!==0x0d0a1a0a || view.getUint32(12)!==0x49484452)
    throw new Error('Photoshop 未生成有效的 PNG 预览。');
  const width=view.getUint32(16),height=view.getUint32(20);
  if(!width || !height || Math.max(width,height)>maxDimension) throw new Error('预览尺寸异常。');
  const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const parts=[];
  for(let start=0;start<bytes.length;start+=12288){
    let part='';
    for(let i=start,end=Math.min(start+12288,bytes.length);i<end;i+=3){
      const value=(bytes[i]<<16)|((bytes[i+1]||0)<<8)|(bytes[i+2]||0);
      part+=chars[value>>>18]+chars[(value>>>12)&63]+(i+1<bytes.length?chars[(value>>>6)&63]:'=')+(i+2<bytes.length?chars[value&63]:'=');
    }
    parts.push(part);
  }
  return {width,height,src:'data:image/png;base64,'+parts.join('')};
}

module.exports={pngPicture};
