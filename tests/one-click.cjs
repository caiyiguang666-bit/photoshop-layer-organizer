const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const windows = path.win32;
const file = path.join(__dirname, '../packages/Install-XiaoKuiHua-Windows.cmd');
const source = fs.readFileSync(file, 'ascii');
assert.ok(source.includes('\r\n') && !/(?<!\r)\n/.test(source));
const parts = source.split(/^@@XKH_(?:PS|JS|LEGACY|MODERN|END)@@\r?$/m);
assert.equal(parts.length, 6);
assert.ok(!parts[0].includes('*/') && !parts[1].includes('*/'));
const code = parts[2].trim().replace(/^\*\//, '').replace(/\/\*$/, '').replace('WScript.Quit(main());', '');
const context = vm.createContext({});
vm.runInContext(code, context);
const transport = [];
for (const [index, family] of ['legacy', 'modern'].entries()) {
    const archive = Buffer.from(parts[index + 3], 'base64');
    assert.ok(parts[1].includes(crypto.createHash('sha256').update(archive).digest('hex')));
    const unpack = [
        'import zipfile,io,sys,base64',
        'z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
        'assert z.testzip() is None',
        'for name in sorted(z.namelist(),key=lambda n:n=="manifest.json"):',
        ' data=z.read(name);print("|".join([sys.argv[1],name,str(len(data)),base64.b64encode(data).decode()]))'
    ].join('\n');
    const lines = execFileSync('python3', ['-c', unpack, family], {input:archive, maxBuffer:8e6}).toString().trim().split('\n');
    transport.push(...lines);
}
transport.push('END');
function stream(lines) {
    let cursor = 0;
    return {get AtEndOfStream(){return cursor >= lines.length}, ReadLine(){return lines[cursor++]}};
}
const packages = context.readPackages(stream(transport));
assert.deepEqual(Array.from(packages, p=>p.files.length), [63,94]);
assert.throws(()=>context.readPackages(stream(transport.slice(0,-1))));
assert.throws(()=>context.readPackages(stream(['legacy|../bad|0|',...transport])));
const key = p=>windows.normalize(p).toLowerCase();
function fixture() {
    const files = new Map(), dirs = new Set(), versions = new Map();
    const io = {join:windows.join, parent:windows.dirname,
        mkdir(p){dirs.add(key(p))}, rmdir(p){dirs.delete(key(p))},
        isDir:p=>dirs.has(key(p)), isFile:p=>files.has(key(p)),
        directories:p=>Array.from(dirs).filter(d=>key(windows.dirname(d))===key(p) && d!==key(p)),
        empty:p=>!Array.from([...dirs, ...files.keys()]).some(d=>key(windows.dirname(d))===key(p) && d!==key(p)),
        text:p=>Buffer.from(files.get(key(p)),'base64').toString('utf8'),
        read64:p=>files.get(key(p)), write64(p,s){ files.set(key(p),s) },remove(p){files.delete(key(p))}
    };
    function mkdirs(p){if(!io.isDir(p)){if(key(p)!==key(io.parent(p)))mkdirs(io.parent(p));io.mkdir(p)}}
    for(const drive of ['C','D','E']) mkdirs(drive+':\\');
    function photoshop(dir, version) {
        mkdirs(dir);
        const p=windows.join(dir,'Photoshop.exe');
        versions.set(key(p),version);io.write64(p,'');
        return p;
    }
    const os = {normalize:p=>windows.normalize(p),version:p=>versions.get(key(p)),
        registered(){},shortcuts(){},processes(){},locations:()=>[],
        driveRoots:()=>['C:\\','D:\\','E:\\'],searchChildren:p=>io.directories(p)
    };
    let message, success;
    const host = {os,io,folder:'D:\\Profiles\\小葵花\\Adobe\\UXP\\Plugins\\External',
        notify(m,s){message=m;success=s}};
    function run(){
        context.windowsHost=()=>host;
        context.WScript={StdIn:stream(transport), Echo(){}};
        const rc=context.main();
        return {message,success,rc};
    }
    return {files,dirs,host,io,os,photoshop,mkdirs,run};
}
const machine=fixture();
const app1=machine.photoshop('C:\\Program Files\\Adobe\\PS 2021','22.5.0');
const app2=machine.photoshop('D:\\设计工具\\Adobe\\PS 2022','23.4.1');
const app3=machine.photoshop('E:\\工作室\\软件\\备用\\绘图 A','24.5.0');
const app4=machine.photoshop('D:\\版本存档\\长目录\\另一套绘图工具','24.5.0');
machine.os.registered=probe=>{probe(app1);probe(app2);probe(app1.toLowerCase())};
machine.os.shortcuts=()=>{throw Error('access denied')};
assert.equal(context.detectPhotoshop(machine.os,machine.io).length,4);
let result=machine.run();
assert.equal(result.rc,0);
for(const p of [app1,app2,app3,app4])assert.ok(result.message.toLowerCase().includes(p.toLowerCase()));
for (const p of packages) {
    for (const [name,,data] of p.files) assert.equal(machine.io.read64(windows.join(machine.host.folder,p.folder,name)),data.join(''));
}
let writes=0;
const write=machine.io.write64;
machine.io.write64=(p,b)=>{writes++;write(p,b)};
assert.equal(machine.run().rc,0);
assert.equal(writes,0);
const newer=windows.join(machine.host.folder,packages[1].folder,'manifest.json');
write(newer,Buffer.from(JSON.stringify({id:packages[1].id,version:'0.20.0'})).toString('base64'));
assert.match(machine.run().message,/保留 v0\.20\.0/);
assert.equal(writes,0);

const rollback=fixture();
rollback.photoshop('C:\\PS2021','22.0');rollback.photoshop('E:\\a\\PS2023','24.0');
const beforeFiles=new Map(rollback.files), beforeDirs=new Set(rollback.dirs);
const realWrite=rollback.io.write64;
let steps=0;
rollback.io.write64=(p,b)=>{realWrite(p,b);if(++steps===75)throw Error('disk full')};
assert.equal(rollback.run().rc,1);
assert.deepEqual(rollback.files,beforeFiles);assert.deepEqual(rollback.dirs,beforeDirs);

const managed=fixture();
managed.photoshop('E:\\custom\\portable','24.5');
managed.host.managed=true;
const calls=[];
managed.host.registerPackage=p=>{calls.push(p.version);return {ok:true,message:'registered'}};
assert.equal(managed.run().rc,0);assert.deepEqual(calls,['0.18.2']);
managed.photoshop('D:\\2021','22.0');
managed.host.registerPackage=p=>({ok:p.version==='0.17.4',message:p.version==='0.17.4'?'registered':'error 42'});
result=managed.run();assert.equal(result.rc,1);assert.match(result.message,/registered/);assert.match(result.message,/error 42/);
managed.host.managed=false;managed.host.indexed=true;
assert.equal(managed.run().rc,1);assert.ok(!managed.io.isDir(managed.host.folder));
assert.equal(fixture().run().rc,1);
console.log('PASS: hashes and 157 archived files, 3 drives, 4 installs, same-version copies, closed hosts, denied registry source, redirected profile, upgrades, repair, rollback, managed registration and failures.');
