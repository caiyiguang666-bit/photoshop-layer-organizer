// Determine whether a geometrically matched layer contributes any pixel inside the marquee.
// Only full-resolution, fully opaque normal paint proves that a lower pixel is covered.
const rules=require('./model.js');
const {tileFrom}=require('./focus.js');
const side=128;
const intersects=(a,b)=>a&&b&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
const contains=(a,b)=>a.left<=b.left&&a.right>=b.right&&a.top<=b.top&&a.bottom>=b.bottom;
const bounds=r=>rules.area(r.effectBounds)?r.effectBounds:r.bounds;

function pixelReader(imaging,doc){
  const cache=new Map();
  let remaining=2048;
  async function read(id,box,kind){
    const key=[id,box.left,box.top,box.right,box.bottom,kind].join('/');
    if(cache.has(key))return cache.get(key);
    if(!imaging||remaining<=0||typeof imaging[kind?'getLayerMask':'getPixels']!=='function')return undefined;
    remaining--;
    let tile;
    try{tile=await tileFrom(imaging,doc,id,box,kind);}catch(_){/* An unreadable layer is not proof of opacity. */}
    if(cache.size>=96)cache.delete(cache.keys().next().value);
    cache.set(key,tile);return tile;
  }
  read.available=!!imaging&&typeof imaging.getPixels==='function';
  read.work=16*1024*1024;
  return read;
}
function alpha(tile,x,y){
  if(tile===undefined)return -1;
  if(!tile||x<tile.box.left||x>=tile.box.right||y<tile.box.top||y>=tile.box.bottom)return 0;
  if(tile.components===3)return 255;
  const i=(Math.floor(y-tile.box.top)*tile.width+Math.floor(x-tile.box.left)+1)*tile.components;
  return tile.data[i-1];
}
function advanced(r){
  return r.advancedBlend||r.hasEffects&&r.fxVisible!==false||r.filterMask||r.clipped||
    !['normal','passThrough',undefined].includes(r.blend);
}
async function samples(item,tile,read){
  const color=await read(item.r.id,tile,null),masks=[];
  for(const r of item.chain){
    if(r.userMask&&r.userMaskEnabled!==false)masks.push(await read(r.id,tile,'user'));
    if(r.vectorMask&&r.vectorMaskEnabled!==false)masks.push(await read(r.id,tile,'vector'));
  }
  return (x,y)=>{
    let a=alpha(color,x,y);
    for(const mask of masks){
      const v=alpha(mask,x,y);
      if(v===0||a===0)return 0;
      if(a<0||v<0)a=-1;
      else if(v<255)a=Math.min(a,v);
    }
    return a;
  };
}
function tiles(parts){
  const found=new Map();
  for(const part of parts){
    for(let y=Math.floor(part.top/side);y<Math.ceil(part.bottom/side);y++){
      for(let x=Math.floor(part.left/side);x<Math.ceil(part.right/side);x++){
        const key=x+','+y;
        if(!found.has(key))found.set(key,{left:x*side,top:y*side,right:(x+1)*side,bottom:(y+1)*side});
        if(found.size>2048)return null;
      }
    }
  }
  return found.values();
}
async function classify(item,parts,above,source,read,ctx){
  if(!parts.length)return 'hidden';
  const blockers=[];
  for(const other of above){
    if(!parts.some(p=>intersects(p,other.box)))continue;
    // A group's own effects can affect lower groups, but do not sit above its own children.
    if(other.r.group&&item.r.parents.includes(other.r.id))continue;
    const outer=other.chain.filter(r=>!item.r.parents.includes(r.id));
    const complex=other.r.group||other.r.kind===2||outer.some(advanced)||other.board!==item.board;
    if(!complex&&outer.some(r=>r.opacity<255||r.fillOpacity<255))continue;
    blockers.push({other,complex,outer});
  }
  if(!blockers.length&&!item.masked&&item.trustBounds&&
     !source.frame.alphaAt&&parts.length===1&&contains(parts[0],item.box))return 'visible';
  if(!read.available||read.work<=0)return 'unverified';
  const sections=tiles(parts);
  if(!sections)return 'unverified';
  // Tile-local offsets fit in 14 bits. Reuse both buffers across the footprint.
  const points=new Uint16Array(side*side),cover=new Uint8Array(side*side);
  let uncertain=false,fullyCovered=true;
  for(const tile of sections){
    if(ctx&&ctx.isCancelled)throw Error('已取消读取画布框选。');
    const regions=parts.map(p=>rules.intersection(p,tile)).filter(Boolean);
    let count=0;
    cover.fill(0);
    read.work-=regions.reduce((sum,b)=>sum+Math.ceil(b.right-b.left)*Math.ceil(b.bottom-b.top),0);
    if(read.work<0)return 'unverified';
    for(const region of regions){
      for(let y=Math.floor(region.top);y<Math.ceil(region.bottom);y++)for(let x=Math.floor(region.left);x<Math.ceil(region.right);x++){
        const offset=(y-tile.top)*side+x-tile.left;
        if(!cover[offset]&&(!source.frame.alphaAt||source.frame.alphaAt(x+.5,y+.5)>0)){
          points[count++]=offset;cover[offset]=1;
        }
      }
    }
    if(!count)continue;
    cover.fill(0,0,count);let left=count;
    for(const {other,complex,outer} of blockers){
      if(!intersects(other.box,tile))continue;
      read.work-=count;
      if(read.work<0)return 'unverified';
      const opacity=complex?null:await samples({...other,chain:outer},tile,read);
      for(let i=0;i<count;i++){
        if(cover[i]===2)continue;
        const offset=points[i],x=tile.left+offset%side,y=tile.top+Math.floor(offset/side);
        if(x+.5<other.box.left||x+.5>=other.box.right||y+.5<other.box.top||y+.5>=other.box.bottom)continue;
        const a=opacity?opacity(x,y):-1;
        if(a===255){cover[i]=2;left--;}
        else if(a<0)cover[i]=1;
      }
      if(!left)break;
    }
    if(!left)continue;
    fullyCovered=false;
    const own=await samples(item,tile,read);
    for(let i=0;i<count;i++){
      if(cover[i]===2)continue;
      const offset=points[i],x=tile.left+offset%side,y=tile.top+Math.floor(offset/side),a=own(x,y);
      if(a>0&&cover[i]===0&&item.inkProvesVisible)return 'visible';
      if(a!==0||item.uncertainInk)uncertain=true;
    }
  }
  return fullyCovered?'covered':uncertain?'unverified':'hidden';
}
async function inspect(source,imaging,ctx){
  const result=new Map();if(!source.frame)return result;
  const hits=new Map(rules.readRows(source).filter(r=>!r.group&&!r.contextOnly&&!r.pending).map(r=>[r.id,r]));
  const hidden=rules.hiddenLayers(source.rows),by=new Map(source.rows.map(r=>[r.id,r]));
  const surface=rules.surfaces(source),read=pixelReader(imaging,source.id),above=[],covered=new Set();
  for(const r of source.rows){
    if(hidden.has(r.id)||r.empty)continue;
    if(r.group&&!(r.hasEffects||r.advancedBlend||r.filterMask))continue;
    const chain=[r,...r.parents.map(id=>by.get(id))];
    const raw=bounds(r),box=rules.area(raw)?raw:(r.kind===2||r.group?source.frame:null);
    if(!rules.area(box))continue;
    const masked=chain.some(a=>a.userMask&&a.userMaskEnabled!==false||a.vectorMask&&a.vectorMaskEnabled!==false);
    const trustBounds=r.kind!==2&&chain.every(a=>!a.clipped&&!a.filterMask&&!a.advancedBlend&&['normal','passThrough',undefined].includes(a.blend));
    // Raw ink can prove exposure through an ordinary layer style. Missing raw ink
    // cannot rule out the style itself (for example a stroke on a zero-fill layer).
    const inkProvesVisible=trustBounds&&chain.every(a=>a.fillOpacity!==0);
    const item={r,chain,box,masked,trustBounds,inkProvesVisible,board:r.parents.find(id=>by.get(id).artboard),
      uncertainInk:chain.some(advanced)||r.kind===2};
    const hit=hits.get(r.id);
    if(hit){
      const parts=surface(r,hit.effective).map(p=>rules.intersection(source.frame,p)).filter(Boolean);
      // A fully covered marquee footprint stays covered further down the same sibling stack.
      const key=[rules.parentOf(r),...parts.map(rules.rectKey)].join('|');
      const state=covered.has(key)?'covered':await classify(item,parts,above,source,read,ctx);
      if(state==='covered')covered.add(key);
      result.set(r.id,state==='covered'?'hidden':state);
    }
    if(intersects(source.frame,box)){
      for(const part of surface(r,box))above.push({...item,box:part});
    }
  }
  return result;
}
module.exports={inspect};
