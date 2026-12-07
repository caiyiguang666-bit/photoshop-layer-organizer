// Isolated thumbnail fallback for solid strokes and drop shadows. Photoshop's
// own composite takes precedence wherever the checked resources can be isolated.
const number=(v,fallback)=>Number.isFinite(v)?v:v&&Number.isFinite(v._value)?v._value:fallback;
function effects(row){
  const descriptor=row.effects;
  if(!descriptor||row.fxVisible===false)return [];
  const result=[],scale=number(descriptor.scale,100)/100;
  for(const [key,kind] of [['dropShadow','shadow'],['frameFX','stroke'],['solidFill','overlay']]){
    const multi=descriptor[key+'Multi'];
    const entries=Array.isArray(multi)?multi:[descriptor[key]];
    for(const e of entries){
      if(!e||e.enabled===false||e.present===false||e.paintType&&e.paintType._value!=='solidColor')continue;
      if(kind==='overlay'&&e.mode&&e.mode._value!=='normal')continue;
      const c=e.color;
      if(!c||!Number.isFinite(c.red)||!Number.isFinite(c.blue)||!Number.isFinite(number(c.green,c.grain)))continue;
      result.push({kind,color:[c.red,number(c.green,c.grain),c.blue],opacity:number(e.opacity,100)/100,
        size:number(e.size,0)*scale,position:e.style&&e.style._value||'outsetFrame',
        distance:number(e.distance,0)*scale,angle:number(e.localLightingAngle,120),
        blur:number(e.blur,0)*scale,spread:number(e.chokeMatte,0)/100});
    }
  }
  return result;
}
function over(buffer,k,rgb,a){
  if(a<=0)return;
  const under=buffer[k+3]*(1-a/255),total=a+under;
  for(let c=0;c<3;c++)buffer[k+c]=Math.round((rgb[c]*a+buffer[k+c]*under)/total);
  buffer[k+3]=Math.round(total);
}
function distances(alpha,w,h,inside){
  const d=new Float32Array(alpha.length),inf=w+h+1,diag=Math.SQRT2;
  for(let i=0;i<d.length;i++)d[i]=(alpha[i]>=128)===inside?0:inf;
  for(const step of [1,-1]){
    for(let y=step>0?0:h-1;y>=0&&y<h;y+=step)for(let x=step>0?0:w-1;x>=0&&x<w;x+=step){
      const i=y*w+x,prev=x-step,py=y-step;
      if(prev>=0&&prev<w)d[i]=Math.min(d[i],d[i-step]+1);
      if(py>=0&&py<h){
        const j=py*w+x;
        d[i]=Math.min(d[i],d[j]+1);
        if(prev>=0&&prev<w)d[i]=Math.min(d[i],d[j-step]+diag);
        if(x+step>=0&&x+step<w)d[i]=Math.min(d[i],d[j+step]+diag);
      }
    }
  }
  return d;
}
function blurAxis(input,w,h,r,vertical){
  const out=new Float32Array(input.length),count=vertical?w:h,length=vertical?h:w,stride=vertical?w:1;
  for(let n=0;n<count;n++){
    const start=vertical?n:n*w;
    let sum=0;
    for(let j=0;j<=Math.min(r,length-1);j++)sum+=input[start+j*stride];
    for(let j=0;j<length;j++){
      out[start+j*stride]=sum/(2*r+1);
      if(j-r>=0)sum-=input[start+(j-r)*stride];
      if(j+r+1<length)sum+=input[start+(j+r+1)*stride];
    }
  }
  return out;
}
function composite(source,canvas,styles,opacity=255,fillOpacity=255){
  if(opacity===0)return;
  const {rgba,width:w,height:h,stepX,stepY}=canvas;
  const out=opacity===255?rgba:new Uint8Array(rgba.length);
  const alpha=Uint8Array.from({length:w*h},(_,i)=>source[i*4+3]);
  const unit=(stepX+stepY)/2;let fromInk,fromClear;
  const distance=inside=>inside?(fromInk||(fromInk=distances(alpha,w,h,true))):(fromClear||(fromClear=distances(alpha,w,h,false)));
  for(const e of styles.filter(s=>s.kind==='shadow')){
    const theta=e.angle*Math.PI/180,dx=Math.round(-Math.cos(theta)*e.distance/stepX),dy=Math.round(Math.sin(theta)*e.distance/stepY);
    const grow=e.blur*e.spread/unit;
    let mask=alpha;
    if(grow>0)mask=Uint8Array.from(distance(true),(v,i)=>Math.max(alpha[i],255*Math.min(1,Math.max(0,grow+.5-v))));
    const r=Math.min(Math.max(w,h),Math.round(e.blur*(1-e.spread)/(unit*2)));
    if(r)for(let pass=0;pass<3;pass++)mask=blurAxis(blurAxis(mask,w,h,r,false),w,h,r,true);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const sx=x-dx,sy=y-dy;
      if(sx>=0&&sx<w&&sy>=0&&sy<h)over(out,(y*w+x)*4,e.color,mask[sy*w+sx]*e.opacity);
    }
  }
  const overlays=styles.filter(s=>s.kind==='overlay');
  for(let k=0;k<source.length;k+=4){
    const a=source[k+3];
    if(!a)continue;
    if(!overlays.length){
      over(out,k,source.subarray(k,k+3),a*fillOpacity/255);
      continue;
    }
    const ink=new Uint8Array([source[k],source[k+1],source[k+2],fillOpacity]);
    for(const e of overlays)over(ink,0,e.color,255*e.opacity);
    over(out,k,ink,a*ink[3]/255);
  }
  for(const e of styles.filter(s=>s.kind==='stroke'&&s.size>0)){
    const size=e.size/unit,inner=e.position==='insetFrame'?size:e.position==='centeredFrame'?size/2:0,outer=size-inner;
    const outside=outer>0?distance(true):null,inside=inner>0?distance(false):null;
    for(let i=0;i<alpha.length;i++){
      const a=alpha[i]/255;
      const coverage=(outside?(1-a)*Math.max(0,Math.min(1,outer+.5-outside[i])):0)+
        (inside?a*Math.max(0,Math.min(1,inner+.5-inside[i])):0);
      over(out,i*4,e.color,255*e.opacity*coverage);
    }
  }
  if(out!==rgba)for(let k=0;k<out.length;k+=4){
    if(out[k+3])over(rgba,k,out.subarray(k,k+3),out[k+3]*opacity/255);
  }
}
module.exports={effects,composite};
