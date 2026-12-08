// Runs in Windows Script Host. The builder adds the two verified UXP payloads.
function installPackages(io, root, packages) {
    var jobs = [], changed = [], created = [], notes = [];
    function fields(s) {
        var tokens = /"(?:\\.|[^"\\])*"|[{}\[\]:]/g, depth = 0, m, key, pair, out = {};
        while ((m = tokens.exec(s)) !== null) {
            var t = m[0];
            if (t === "{" || t === "[") depth++;
            else if (t === "}" || t === "]") depth--;
            else if (depth === 1 && (t === '"id"' || t === '"version"')) {
                key = t.slice(1, -1);
                pair = /^\s*:\s*"([^"\\]*)"/.exec(s.substring(tokens.lastIndex));
                if (pair) out[key] = pair[1];
            }
        }
        return out;
    }
    function newer(a, b) {
        if (!/^\d+\.\d+\.\d+$/.test(a || "")) throw Error("已有插件版本号无法识别。");
        var old = a.split("."), next = b.split(".");
        for (var i = 0; i < 3; i++) if (+old[i] !== +next[i]) return +old[i] > +next[i];
        return false;
    }
    function ensure(dir) {
        if (io.isDir(dir)) return;
        ensure(io.parent(dir)); io.mkdir(dir); created.push(dir);
    }
    var children = io.isDir(root) ? io.directories(root) : [];
    for (var f = 0; f < packages.length; f++) {
        var pkg = packages[f], matches = [];
        for (var j = 0; j < children.length; j++) {
            var probe = io.join(children[j], "manifest.json");
            if (io.isFile(probe) && fields(io.text(probe)).id === pkg.id) matches.push(children[j]);
        }
        if (matches.length > 1) throw Error("存在多个相同 ID 的目录：" + pkg.id);
        var dest = matches.length ? matches[0] : io.join(root, pkg.folder);
        var manifest = io.join(dest, "manifest.json");
        if (io.isFile(manifest)) {
            var old = fields(io.text(manifest));
            if (old.id !== pkg.id) throw Error("目录属于其他插件：" + dest);
            if (newer(old.version, pkg.version)) { notes.push(pkg.label + "：已保留 v" + old.version); continue; }
        } else if (io.isDir(dest) && !io.empty(dest)) throw Error("安装目录含有其他文件：" + dest);
        jobs.push({pkg:pkg, dest:dest});
    }
    try {
        for (var n = 0; n < jobs.length; n++) {
            var job = jobs[n], writes = 0;
            for (var k = 0; k < job.pkg.files.length; k++) {
                var item = job.pkg.files[k], path = io.join(job.dest, item[0].replace(/\//g, "\\"));
                var data = item[2].join(""), prior = io.isFile(path) ? io.read64(path) : null;
                if (prior === data) continue;
                ensure(io.parent(path));
                changed.push({path:path, prior:prior});
                io.write64(path, data);
                if (io.read64(path) !== data) throw Error("文件校验失败：" + path);
                writes++;
            }
            notes.push(job.pkg.label + " v" + job.pkg.version + (writes ? "：已安装" : "：已是此版本"));
        }
    } catch (error) {
        var failures = [];
        for (var q = changed.length - 1; q >= 0; q--) {
            try {
                if (changed[q].prior === null) { if (io.isFile(changed[q].path)) io.remove(changed[q].path); }
                else {io.write64(changed[q].path, changed[q].prior);if (io.read64(changed[q].path)!==changed[q].prior) throw Error("校验失败");}
            } catch (rollback) { failures.push(changed[q].path); }
        }
        for (q = created.length - 1; q >= 0; q--) {
            try {if (io.empty(created[q])) io.rmdir(created[q]);} catch (ignore) {}
        }
        throw Error(error.message + (failures.length ? "\n需核对的文件：\n" + failures.join("\n") : ""));
    }
    return notes;
}

function detectPhotoshop(os, io) {
    var found = [], seen = {}, visited = {};
    function probe(path) {
        if (!path) return;
        path = os.normalize(path);
        if (io.isDir(path)) path = io.join(path, "Photoshop.exe");
        var key = "$" + path.toLowerCase();
        if (seen[key] || !/(^|\\)photoshop\.exe$/i.test(path) || !io.isFile(path)) return;
        seen[key] = true;
        try {
            var version = os.version(path), major = parseInt(version, 10);
            if (major > 0) found.push({path:path, version:version, major:major});
        } catch (ignored) {}
    }
    function scan(dir) {
        if (!dir || !io.isDir(dir) || visited["$"+dir.toLowerCase()]) return;
        visited["$"+dir.toLowerCase()] = true;
        probe(dir);
        var children;
        try {children = io.directories(dir);} catch (ignored) {return;}
        for (var i=0; i<children.length; i++) probe(children[i]);
    }
    var sources = ["registered", "processes", "shortcuts"];
    function safeProbe(path) { try { probe(path); } catch (ignored) {} }
    for (var s = 0; s < sources.length; s++) {
        try { os[sources[s]](safeProbe); } catch (ignored) {}
    }
    var locations = [];
    try { locations = os.locations(); } catch (ignored) {}
    for (var i=0; i<locations.length; i++) {
        try { scan(locations[i]); } catch (ignored) {}
    }
    // Search each local disk even after a registry hit: another copy may be unregistered.
    var pending = [];
    try { pending = os.driveRoots(); } catch (ignored) {}
    while (pending.length) {
        var dir = pending.pop();
        try {
            var executable=io.join(dir, "Photoshop.exe");
            if(io.isFile(executable)) safeProbe(executable);
            var sub = os.searchChildren(dir);
            for (var j = 0; j < sub.length; j++) pending.push(sub[j]);
        } catch (ignored) {}
    }
    return found;
}

function readPackages(input) {
    var all = {
        legacy:{id:"com.layerorganizer.photoshop.uxp.ps22",version:"0.17.4",label:"PS 2021 兼容版",folder:"LayerOrganizerUXP2021",files:[],expected:63},
        modern:{id:"com.layerorganizer.photoshop.uxp",version:"0.18.2",label:"PS 2022 及以上版",folder:"LayerOrganizerUXP",files:[],expected:94}
    }, seen={}, end=false;
    while (!input.AtEndOfStream) {
        var line=input.ReadLine();
        if(line==="END"){end=true;break;}
        var bits=line.split("|"), pkg=all[bits[0]], name=bits[1], len=Number(bits[2]), key="$"+bits[0]+":"+String(name).toLowerCase();
        if((bits[0]!=="legacy"&&bits[0]!=="modern")||bits.length!==4||seen[key]||
           !/^[A-Za-z0-9_.@-]+(\/[A-Za-z0-9_.@-]+)*$/.test(name)||/(^|\/)\.{1,2}(\/|$)/.test(name)||
           !/^\d+$/.test(bits[2])||bits[3].length!==4*Math.ceil(len/3))throw Error("安装包条目不完整。");
        seen[key]=true;pkg.files.push([name,len,[bits[3]]]);
    }
    var packs=[all.legacy,all.modern];
    for(var i=0;i<packs.length;i++){
        var p=packs[i];
        if(!end||p.files.length!==p.expected||p.files[p.files.length-1][0]!=="manifest.json")throw Error("安装包未完整读取。");
    }
    return packs;
}

function main() {
    var host;
    try {
        host=windowsHost();
        var packages=readPackages(WScript.StdIn);
        WScript.Echo("Checking Photoshop and installing XiaoKuiHua...");
        var found=detectPhotoshop(host.os,host.io), names=[];
        for(var i=0;i<found.length;i++)names.push("Photoshop "+found[i].version+"   "+found[i].path);
        var needLegacy=false, needModern=false;
        for(i=0;i<found.length;i++){
            if(found[i].major===22) needLegacy=true;
            if(found[i].major>=23) needModern=true;
        }
        if(!needLegacy&&!needModern) throw Error("未找到支持的 Photoshop 2021 或更高版本。");
        var targets=[];
        if(needLegacy) targets.push(packages[0]);
        if(needModern) targets.push(packages[1]);
        var notes=[];
        if(host.managed) {
            for(i=0;i<targets.length;i++){
                var result=host.registerPackage(targets[i]);
                notes.push(targets[i].label+"："+result.message);
                if(!result.ok) throw Error(notes.join("\n"));
            }
        } else {
            if(host.indexed) throw Error("检测到 Creative Cloud 管理的插件列表，但未找到 Adobe 插件安装程序。请修复 Creative Cloud 后重新运行。");
            notes=installPackages(host.io,host.folder,targets);
            notes.push("已写入用户插件目录；载入状态需在 Photoshop 中确认。");
        }
        host.notify(notes.join("\n")+"\n\n找到的 Photoshop：\n"+names.join("\n")+"\n\n下次打开 Photoshop 后，选择「增效工具 → 小葵花插件」。",true);
        return 0;
    } catch(error) {
        var message="安装未完成。\n"+(error.message||error.description||String(error));
        WScript.Echo(message);
        if(host)host.notify(message,false);
        return 1;
    }
}
