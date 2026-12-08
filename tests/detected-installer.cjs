// Exercise the distributed JSX, with temporary directories standing in for Windows drives.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname,'../packages/XiaoKuiHua-AutoDetect-Windows.jsx'),'utf8')
  .replace(/^\uFEFF?#target photoshop\s*/,'');
const root = fs.mkdtempSync(path.join(os.tmpdir(),'xkh-multi-'));
const operations = { writes:0, fail:'', listing:'', result:'' };
class Entry {
  constructor(p){this.fullName=this.fsName=path.resolve(p);this.name=path.basename(this.fsName);}
  get parent(){return new Folder(path.dirname(this.fsName));}
  remove(){if(this instanceof Folder)fs.rmdirSync(this.fsName);else fs.unlinkSync(this.fsName);return true;}
}
class Folder extends Entry {
  get exists(){return fs.existsSync(this.fsName)&&fs.statSync(this.fsName).isDirectory();}
  create(){fs.mkdirSync(this.fsName);return true;}
  getFiles(){return fs.readdirSync(this.fsName,{withFileTypes:true}).map(e=>new (e.isDirectory()?Folder:File)(path.join(this.fsName,e.name)));}
}
class File extends Entry {
  get exists(){return fs.existsSync(this.fsName)&&fs.statSync(this.fsName).isFile();}
  get length(){return fs.statSync(this.fsName).size;}
  open(mode){this.pos=0;if(mode==='w')fs.writeFileSync(this.fsName,'');return true;}
  seek(pos){this.pos=pos;return true;}
  read(n){const b=fs.readFileSync(this.fsName).subarray(this.pos,n===undefined?undefined:this.pos+n);this.pos+=b.length;return b.toString(this.encoding==='BINARY'?'latin1':'utf8');}
  write(s){if(this.fsName.includes(operations.fail)&&operations.fail){operations.fail='';throw Error('injected');}
    operations.writes++;fs.writeFileSync(this.fsName,s,'latin1');return true;}
  close(){return true;}
}
function executable(dir,major,plus=true){
  const b=Buffer.alloc(1536),u=(p,v)=>b.writeUInt32LE(v,p),w=(p,v)=>b.writeUInt16LE(v,p);
  b.write('MZ');u(60,128);b.write('PE\0\0',128);w(134,1);const opt=152,size=plus?240:224,dirs=plus?112:96;
  w(148,size);w(opt,plus?523:267);u(opt+dirs+16,4096);u(opt+dirs+20,512);
  const sec=opt+size;u(sec+12,4096);u(sec+16,512);u(sec+20,512);
  for(const [r,id,child] of [[0,16,0x80000020],[32,1,0x80000040],[64,1033,96]]){
    w(512+r+14,1);u(512+r+16,id);u(512+r+20,child);}
  u(608,4096+128);u(612,92);w(640,92);w(642,52);b.write('VS_VERSION_INFO\0',646,'utf16le');u(680,0xFEEF04BD);u(688,major*65536+5);
  fs.mkdirSync(dir,{recursive:true});const p=path.join(dir,'Photoshop.exe');fs.writeFileSync(p,b);return p;
}
function run(current,version,{registry={},pf='',extra='',cancel=false}={}){
  Folder.selectDialog=()=>new Folder(extra);
  class Window {
    add(type,unused,text){
      const el=new Window();if(type==='edittext')this.textbox=el;
      if(type==='group')this.bar=el;if(text==='补充查找目录…')this.extra=el;
      if(text==='安装检测到的版本')this.ok=el;return el;
    }
    show(){if(extra)this.bar.extra.onClick();operations.listing=this.textbox.text;return !cancel&&this.bar.ok.enabled?1:0;}
  }
  operations.result='';
  vm.runInNewContext(source,{File,Folder,Window,$:{os:'Windows',getenv:()=>pf},app:{path:new Folder(path.dirname(current)),version},
    BridgeTalk:{getTargets:()=>Object.keys(registry),getAppPath:key=>registry[key]},alert:m=>{operations.result=m;}});
}
const origin=path.join(root,'D','Applications','Custom'),user=path.join(root,'C','User');
const old=executable(origin,22,false);
const modern=executable(path.join(root,'C','Programs','Adobe','renamed'),23);
const current=executable(path.join(root,'D','Suite','PS'),24);
Folder.userData=new Folder(user);
const base=path.join(user,'Adobe/UXP/Plugins/External');
const manifest=dir=>JSON.parse(fs.readFileSync(path.join(base,dir,'manifest.json')));
try{
  const prefs={pf:path.join(root,'C','Programs'),registry:{'photoshop-22.5':old,'photoshop-24.5':current,'photoshop-23.3':path.join(root,'stale','Photoshop.exe')}};
  run(current,'24.5',{...prefs,cancel:true});assert(!fs.existsSync(base));assert.equal(operations.writes,0);
  run(current,'24.5',prefs);
  assert(operations.listing.includes('2021')&&operations.listing.includes('2022')&&operations.listing.includes('2023'));
  assert.equal(operations.listing.match(/当前运行/g).length,1);assert(!operations.listing.includes('stale'));
  assert.equal(operations.listing.split('→').length,4);assert.equal(operations.writes,157);
  assert.equal(manifest('LayerOrganizerUXP2021').host.data.apiVersion,1);assert.equal(manifest('LayerOrganizerUXP').version,'0.18.2');
  run(current,'24.5',prefs);assert.equal(operations.writes,157);assert(operations.result.includes('已是此版本'));
  const legacyManifest=path.join(base,'LayerOrganizerUXP2021/manifest.json');
  fs.writeFileSync(legacyManifest,fs.readFileSync(legacyManifest,'utf8').replace('0.17.4','0.17.9'));
  run(old,'22.5',{extra:path.join(root,'D','Suite')});assert(operations.listing.includes('2023'));assert.equal(manifest('LayerOrganizerUXP2021').version,'0.17.9');
  assert(operations.result.includes('较新'));
  fs.rmSync(base,{recursive:true});run(old,'22.5');assert(fs.existsSync(legacyManifest));assert(!fs.existsSync(path.join(base,'LayerOrganizerUXP')));
  fs.rmSync(base,{recursive:true});run(current,'24.5');assert(!fs.existsSync(legacyManifest));assert.equal(manifest('LayerOrganizerUXP').version,'0.18.2');
  fs.rmSync(base,{recursive:true});operations.fail=path.join('LayerOrganizerUXP2021','index.html');
  run(current,'24.5',prefs);assert(operations.result.includes('安装未完成'));assert(!fs.existsSync(base));
  console.log('PASS 2021 alone, 2023 alone, 3 versions together, dedup, stale registration, custom drive, PE32/PE32+, add folder, cancel, repeat, downgrade, rollback across both families.');
}finally{fs.rmSync(root,{recursive:true,force:true});}
