// RGBA thumbnails are encoded in panel memory.
const {pngPicture}=require('./resource.js');
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;
  return n>>>0;
});
function png(rgba,w,h){
  const raw=new Uint8Array((w*4+1)*h);
  for(let y=0;y<h;y++)raw.set(rgba.subarray(y*w*4,(y+1)*w*4),y*(w*4+1)+1);
  const def=new Uint8Array(6+raw.length+Math.ceil(raw.length/65535)*5);
  def.set([120,1]);let pos=2,a=1,b=0;
  for(let start=0;start<raw.length;start+=65535){
    const n=Math.min(65535,raw.length-start);
    def.set([start+n===raw.length?1:0,n&255,n>>>8,(~n)&255,((~n)>>>8)&255],pos);
    def.set(raw.subarray(start,start+n),pos+5);pos+=5+n;
  }
  for(let i=0;i<raw.length;i++){a=(a+raw[i])%65521;b=(b+a)%65521;}
  new DataView(def.buffer).setUint32(pos,b*65536+a);
  const ih=new Uint8Array(13),iv=new DataView(ih.buffer);
  iv.setUint32(0,w);iv.setUint32(4,h);ih.set([8,6],8);
  const bytes=new Uint8Array(8+3*12+13+def.length),view=new DataView(bytes.buffer);
  bytes.set([137,80,78,71,13,10,26,10]);pos=8;
  function chunk(name,data){
    view.setUint32(pos,data.length);pos+=4;
    const at=pos;
    for(const c of name)bytes[pos++]=c.charCodeAt(0);
    bytes.set(data,pos);pos+=data.length;
    let crc=0xffffffff;
    for(let i=at;i<pos;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);
    view.setUint32(pos,(crc^0xffffffff)>>>0);pos+=4;
  }
  chunk('IHDR',ih);chunk('IDAT',def);chunk('IEND',[]);return pngPicture(bytes.buffer);
}
module.exports=png;
