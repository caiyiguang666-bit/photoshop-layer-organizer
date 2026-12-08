function windowsHost() {
    var fs = new ActiveXObject("Scripting.FileSystemObject");
    var shell = new ActiveXObject("WScript.Shell");
    var xml = new ActiveXObject("Msxml2.DOMDocument.6.0");
    var binary = xml.createElement("binary");
    binary.dataType = "bin.base64";
    function collect(items, callback) {
        for (var e = new Enumerator(items); !e.atEnd(); e.moveNext()) callback(e.item());
    }
    function read(path, text) {
        var stream = new ActiveXObject("ADODB.Stream");
        stream.Type = text ? 2 : 1;
        if (text) stream.Charset = "utf-8";
        stream.Open();
        try {
            stream.LoadFromFile(path);
            if (text) return stream.ReadText();
            if (!stream.Size) return "";
            binary.nodeTypedValue = stream.Read();
            return binary.text.replace(/\s/g, "");
        } finally {stream.Close();}
    }
    var io = {
        join:function(a,b){return fs.BuildPath(a,b);}, parent:function(p){return fs.GetParentFolderName(p);},
        isFile:function(p){return fs.FileExists(p);}, isDir:function(p){return fs.FolderExists(p);},
        directories:function(dir){var a=[];collect(fs.GetFolder(dir).SubFolders,function(f){a.push(f.Path);});return a;},
        empty:function(dir){var f=fs.GetFolder(dir);return !f.Files.Count && !f.SubFolders.Count;},
        mkdir:function(p){fs.CreateFolder(p);}, rmdir:function(p){fs.DeleteFolder(p,false);},
        remove:function(p){fs.DeleteFile(p,false);},text:function(p){return read(p,true);},read64:function(p){return read(p,false);},
        write64:function(p,data){
            var stream=new ActiveXObject("ADODB.Stream");stream.Type=1;stream.Open();
            try {if(data.length){binary.text=data;stream.Write(binary.nodeTypedValue);}stream.SaveToFile(p,2);}
            finally{stream.Close();}
        }
    };
    function normalized(raw) {
        var s = shell.ExpandEnvironmentStrings(String(raw)).replace(/^\s+|\s+$/g,"");
        var quoted=/^"([^"]+)"/.exec(s);
        return (quoted?quoted[1]:s.replace(/,\s*-?\d+$/,"")).replace(/\//g,"\\");
    }
    var windows = shell.ExpandEnvironmentStrings("%SystemRoot%").toLowerCase();
    var os = {
        normalize:normalized,version:function(p){return fs.GetFileVersion(p);},
        registered:function(probe) {
            var hives=["HKLM","HKCU"],views=["SOFTWARE\\","SOFTWARE\\WOW6432Node\\"];
            function reg(key){try{return shell.RegRead(key);}catch(e){return "";}}
            for(var h=0;h<hives.length;h++)for(var v=0;v<views.length;v++){
                var prefix=hives[h]+"\\"+views[v];
                probe(reg(prefix+"Microsoft\\Windows\\CurrentVersion\\App Paths\\Photoshop.exe\\"));
                for(var major=22;major<=24;major++)for(var minor=0;minor<=9;minor++){
                    var k=prefix+"Adobe\\Photoshop\\"+major+"."+minor+"\\";
                    probe(reg(k+"ApplicationPath"));
                }
            }
            try {
                var provider=GetObject("winmgmts:\\\\.\\root\\default:StdRegProv");
                var ids=[0x80000002,0x80000001];
                var key="Microsoft\\Windows\\CurrentVersion\\Uninstall";
                for(h=0;h<ids.length;h++)for(v=0;v<views.length;v++){
                    var method=provider.Methods_.Item("EnumKey"),args=method.InParameters.SpawnInstance_();
                    args.hDefKey=ids[h];args.sSubKeyName=views[v]+key;
                    var names=provider.ExecMethod_("EnumKey",args).sNames;
                    if(names==null)continue;
                    var sub=new VBArray(names).toArray();
                    for(var i=0;i<sub.length;i++){
                        var base=hives[h]+"\\"+views[v]+key+"\\"+sub[i]+"\\";
                        if(/photoshop/i.test(reg(base+"DisplayName"))){probe(reg(base+"InstallLocation"));probe(reg(base+"DisplayIcon"));}
                    }
                }
            } catch(ignored) {}
        },
        processes:function(probe){try{
            var service=GetObject("winmgmts:\\\\.\\root\\cimv2");
            collect(service.ExecQuery("SELECT ExecutablePath FROM Win32_Process WHERE Name='Photoshop.exe'"),
                function(p){if(p.ExecutablePath)probe(p.ExecutablePath);});
        }catch(ignored){}},
        shortcuts:function(probe){
            function walk(dir,depth){try{
                var f=fs.GetFolder(dir);
                collect(f.Files,function(link){if(/photoshop.*\.lnk$/i.test(link.Name))try{probe(shell.CreateShortcut(link.Path).TargetPath);}catch(ignored){}});
                if(depth>0)collect(f.SubFolders,function(child){if(!(child.Attributes&1024))walk(child.Path,depth-1);});
            }catch(ignored){}}
            var keys=["Programs","AllUsersPrograms"];
            for(var i=0;i<keys.length;i++)try{walk(shell.SpecialFolders(keys[i]),2);}catch(ignored){}
        },
        driveRoots:function(){
            var roots=[];
            collect(fs.Drives,function(d){try{
                if((d.DriveType===1||d.DriveType===2) && d.IsReady) roots.push(d.RootFolder.Path);
            }catch(ignored){}});
            return roots;
        },
        searchChildren:function(dir){
            var children=[];
            collect(fs.GetFolder(dir).SubFolders,function(f){try{
                if(f.Attributes&1024 || /^(?:\$Recycle\.Bin|System Volume Information)$/i.test(f.Name) ||
                    f.Path.toLowerCase()===windows)return;
                children.push(f.Path);
            }catch(ignored){}});
            return children;
        },
        locations:function(){
            var a=[],keys=["%ProgramW6432%","%ProgramFiles%","%ProgramFiles(x86)%","%LOCALAPPDATA%\\Programs"];
            for(var i=0;i<keys.length;i++)a.push(io.join(shell.ExpandEnvironmentStrings(keys[i]),"Adobe"));
            collect(fs.Drives,function(d){try{
                if(d.DriveType!==2 || !d.IsReady)return;
                var r=d.RootFolder.Path;
                a.push(io.join(r,"Adobe"),io.join(r,"Program Files\\Adobe"),io.join(r,"Apps\\Adobe"),io.join(r,"Software\\Adobe"));
                collect(d.RootFolder.SubFolders,function(f){if(/photoshop/i.test(f.Name))a.push(f.Path);});
            }catch(ignored){}});
            return a;
        }
    };
    var userRoot=fs.BuildPath(shell.SpecialFolders("AppData"),"Adobe\\UXP");
    var pluginRoot=fs.BuildPath(userRoot,"Plugins\\External");
    var env=shell.Environment("PROCESS");
    var agent=env("XKH_UPIA");
    function registerPackage(pkg){
        var dirs=io.isDir(pluginRoot)?io.directories(pluginRoot):[];
        for(var i=0;i<dirs.length;i++){
            var m=io.join(dirs[i],"manifest.json");
            if(!io.isFile(m))continue;
            var raw=io.text(m), id=/"id"\s*:\s*"([^"]+)"/.exec(raw), ver=/"version"\s*:\s*"(\d+\.\d+\.\d+)"/.exec(raw);
            if(!id||id[1]!==pkg.id||!ver)continue;
            var current=ver[1].split("."), next=pkg.version.split(".");
            for(var k=0;k<3;k++){
                if(+current[k]>+next[k])return {ok:true,message:"已保留较新版本 v"+ver[1]};
                if(+current[k]<+next[k])break;
            }
        }
        var file=env(pkg.version==="0.17.4"?"XKH_LEGACY":"XKH_MODERN");
        var rc=shell.Run('"'+agent+'" /install "'+file+'"',0,true);
        return {ok:rc===0,message:rc===0?"Adobe 已完成安装 v"+pkg.version:"Adobe 安装返回错误码 "+rc};
    }
    return {io:io,os:os,folder:pluginRoot,managed:!!agent,registerPackage:registerPackage,
        indexed:fs.FileExists(fs.BuildPath(userRoot,"PluginsInfo\\v1\\PS.json")),
        notify:function(message,success){shell.Popup(message,success?20:0,"小葵花 · Windows 安装",success?64:16);}};
}
