'use strict';

// Sample a composite in sRGB. Use a real, commonly occurring colour within
// each lightness band so unrelated colours of equal brightness do not mix.
function extractStops(pixels, channels) {
  if ((channels !== 3 && channels !== 4) || pixels.length % channels) throw Error('参考图像素格式无效。');
  const bands = Array.from({length: 32}, () => ({weight: 0, cells: new Map()}));
  let total = 0;
  for (let i = 0; i < pixels.length; i += channels) {
    const weight = channels === 4 ? pixels[i+3] / 255 : 1;
    if (!weight) continue;
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
    const y = 0.2126*r + 0.7152*g + 0.0722*b;
    const band = bands[Math.min(31, Math.floor(y / 8))];
    const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
    let cell = band.cells.get(key);
    if (!cell) { cell = {w:0,r:0,g:0,b:0}; band.cells.set(key, cell); }
    cell.w += weight; cell.r += weight*r; cell.g += weight*g; cell.b += weight*b;
    band.weight += weight; total += weight;
  }
  if (!total) throw Error('参考图全部透明，请换一张有可见颜色的图片。');
  const populated = bands.filter(band => band.weight > 0);
  const picked = new Set();
  for (const q of [0.01, 0.16, 0.33, 0.5, 0.67, 0.84, 0.99]) {
    let sum = 0;
    for (const band of populated) {
      sum += band.weight;
      if (sum >= q * total) { picked.add(band); break; }
    }
  }
  const stops = [];
  for (const band of picked) {
    let top;
    for (const c of band.cells.values()) if (!top || c.w > top.w) top = c;
    const rgb = [top.r,top.g,top.b].map(v => Math.round(v/top.w));
    const lum = 0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2];
    stops.push({at:Math.round(lum*4096/255), rgb});
  }
  if (stops.length === 1) return [{at:0,rgb:stops[0].rgb.slice()},{at:4096,rgb:stops[0].rgb.slice()}];
  stops[0].at=0; stops[stops.length-1].at=4096;
  return stops;
}
function gradientCommand(stops, name) {
  const colors=stops.map(s=>({
    _obj:'colorStop',color:{_obj:'RGBColor',red:s.rgb[0],grain:s.rgb[1],blue:s.rgb[2]},
    type:{_enum:'colorStopType',_value:'userStop'},location:s.at,midpoint:50
  }));
  const transparency=[0,4096].map(location=>({_obj:'transferSpec',opacity:{_unit:'percentUnit',_value:100},location,midpoint:50}));
  return {_obj:'make',_target:[{_ref:'adjustmentLayer'}],using:{_obj:'adjustmentLayer',name,
    type:{_obj:'gradientMapClass',reverse:false,dither:true,gradient:{_obj:'gradientClassEvent',name,
      gradientForm:{_enum:'gradientForm',_value:'customStops'},interfaceIconFrameDimmed:4096,colors,transparency}}}};
}
const supported=name=>/\.(?:png|jpe?g)$/i.test(name||'');
module.exports={extractStops, gradientCommand, supported};

