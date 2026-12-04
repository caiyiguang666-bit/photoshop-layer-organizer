#target photoshop

$.global.LayerOrganizerPanel = (function () {
    // The release builder inlines the shared JSX here so CEP needs one file at startup.
    var LayerOrganizerCompatTest = true;
    #include "../../LayerOrganizerJSX/LayerOrganizer-2018-2023.jsx"
    var core = LayerOrganizerCompat;
    var scanState = null;
    var renameState = null;
    var pickerState = null;
    var emptyState = null;
    var nextToken = 0;

    function json(value) {
        if (value === null) return "null";
        if (typeof value === "string") {
            return '"' + value.replace(/[\\"\u0000-\u001f\u2028\u2029]/g, function (ch) {
                if (ch === "\\" || ch === '"') return "\\" + ch;
                return "\\u" + ("0000" + ch.charCodeAt(0).toString(16)).slice(-4);
            }) + '"';
        }
        if (typeof value === "number" || typeof value === "boolean") return String(value);
        var result = [], index;
        if (value instanceof Array) {
            for (index = 0; index < value.length; index++) result.push(json(value[index]));
            return "[" + result.join(",") + "]";
        }
        for (index in value) {
            if (Object.prototype.hasOwnProperty.call(value, index)) result.push(json(index) + ":" + json(value[index]));
        }
        return "{" + result.join(",") + "}";
    }
    function active() {
        if (!app.documents.length) throw new Error("请先打开一个 Photoshop 文档。");
        return app.activeDocument;
    }
    function checked(context, token) {
        var doc = active();
        if (!context || String(context.token) !== token || doc.id !== context.docId) {
            throw new Error("文档或预览已变化，请重新扫描或读取图层。");
        }
        return doc;
    }
    function namesFor(doc) {
        var rows = core.names(doc), result = [];
        renameState = {token:++nextToken, docId:doc.id, rows:rows};
        for (var i = 0; i < rows.length; i++) result.push({id:rows[i].id, name:rows[i].old,group:rows[i].layer.typename === "LayerSet"});
        return {token:renameState.token, docName:doc.name, rows:result};
    }
    function reviewEmpty(doc, ids) {
        var matches = core.emptyLayers(doc, ids), rows = [];
        for (var i = 0; i < matches.length; i++) rows.push({id:matches[i].id,path:matches[i].path});
        emptyState = {token:++nextToken,docId:doc.id,rows:rows};
        return {token:emptyState.token,rows:rows};
    }
    function scanView(doc) {
        var output = [];
        if (scanState.created) {
            output = scanState.created;
        } else {
            for (var i = 0; i < scanState.plans.length; i++) {
                var item = scanState.plans[i], members = [];
                for (var j = 0; j < item.members.length; j++) members.push(item.members[j].name);
                output.push({id:i,name:item.name,count:item.members.length,reason:item.reason,members:members});
            }
        }
        return {token:scanState.token,docName:doc.name,groups:output,
            hits:scanState.hits.length,created:Boolean(scanState.created)};
    }
    function expand(id) {
        try {
            var sid = stringIDToTypeID;
            var desc = new ActionDescriptor(), ref = new ActionReference();
            ref.putProperty(sid("property"), sid("layerSectionExpanded"));
            ref.putIdentifier(sid("layer"), id);
            desc.putReference(sid("null"), ref);
            desc.putBoolean(sid("to"), true);
            executeAction(sid("set"), desc, DialogModes.NO);
        } catch (unsupported) {}
    }
    var commands = {
        hello:function () {
            return {docName:app.documents.length ? app.activeDocument.name : "", types:core.resourceTypes};
        },
        layers:function () {
            var doc = active(), rows = core.choices(doc);
            pickerState = {token:++nextToken,docId:doc.id,rows:rows};
            return {token:pickerState.token,docName:doc.name,rows:rows};
        },
        folderLock:function (args) {
            var context = args[0] === "picker" ? pickerState : args[0] === "names" ? renameState : scanState;
            var doc = checked(context,args[1]), id = Number(args[2]), locked = args[3] === "1";
            var source = args[0] === "groups" ? context.created : context.rows, found = false;
            if (source) for (var i = 0; i < source.length; i++) if (source[i].id === id) found = true;
            if (!found || (args[3] !== "0" && args[3] !== "1")) throw new Error("文件夹列表已变化，请重新读取。");
            core.setFolderLock(doc,id,locked);
            emptyState = null;
            if (scanState && scanState.docId === doc.id && scanState.created) {
                for (i = 0; i < scanState.created.length; i++) if (scanState.created[i].id === id) scanState.created[i].locked = locked;
            } else scanState = null;
            return {picker:args[0] === "picker" ? commands.layers() : null,naming:namesFor(doc),grouping:scanState ? scanView(doc) : null};
        },
        pick:function (args) {
            var doc = checked(pickerState, args[0]), ids = [], requested = {};
            for (var i = 1; i < args.length; i++) requested["$" + args[i]] = true;
            for (i = 0; i < pickerState.rows.length; i++) {
                var id = pickerState.rows[i].id;
                if (requested["$" + id]) ids.push(id);
            }
            if (ids.length !== args.length - 1) throw new Error("图层列表已变化，请重新打开多选图层。");
            var count = core.selectChecked(doc, ids);
            scanState = null;
            pickerState = null;
            return {count:count,naming:namesFor(doc),empty:reviewEmpty(doc, ids)};
        },
        deleteEmpty:function (args) {
            var doc = checked(emptyState,args[0]), accepted = [], chosen = {};
            for (var i = 1; i < args.length; i++) chosen["$" + args[i]] = true;
            for (i = 0; i < emptyState.rows.length; i++) if (chosen["$" + emptyState.rows[i].id]) accepted.push(emptyState.rows[i]);
            if (accepted.length !== args.length - 1) throw new Error("空白图层名单已变化，请重新扫描。");
            var count = core.deleteEmpty(doc, accepted);
            emptyState = pickerState = scanState = null;
            return {count:count,naming:namesFor(doc)};
        },
        scan:function (args) {
            var mode = args[0], doc = active();
            if (mode !== "all" && mode !== "selected" && mode !== "frame") throw new Error("未知的扫描范围。");
            scanState = null;
            var found = core.scan(doc, mode);
            scanState = {token:++nextToken,docId:doc.id,plans:found.plans,hits:found.hits.slice(0),created:null};
            var view = scanView(doc);
            emptyState = null;
            if (mode !== "frame") view.empty = reviewEmpty(doc, mode === "selected" ? core.selectedIds(doc) : null);
            return view;
        },
        selectFrame:function (args) {
            var doc = checked(scanState, args[0]);
            var fresh = core.scan(doc, "frame");
            if (!fresh.hits.length) throw new Error("当前选框内没有可选图层，请重新扫描。");
            var count = core.selectChecked(doc, fresh.hits);
            var changed = fresh.hits.join(",") !== scanState.hits.join(",");
            if (changed) scanState = {token:++nextToken,docId:doc.id,plans:fresh.plans,hits:fresh.hits,created:null};
            return {naming:namesFor(doc),count:count,grouping:changed ? scanView(doc) : null};
        },
        group:function (args) {
            var doc = checked(scanState, args[0]), chosen = [], indexes = {};
            var withLocks = args[1] === "withLocks", first = withLocks ? 2 : 1, stride = withLocks ? 3 : 2;
            if (scanState.created || args.length <= first || (args.length - first) % stride) throw new Error("请先选中建议分组。");
            for (var i = first; i < args.length; i += stride) {
                var index = Number(args[i]), item = scanState.plans[index];
                if (!item || indexes[index]) throw new Error("建议分组无效，请重新扫描。");
                indexes[index] = true;
                chosen.push({parent:item.parent,members:item.members,name:args[i+1],lock:withLocks && args[i+2] === "1"});
            }
            scanState.created = core.group(doc, chosen);
            scanState.hits = [];
            return {grouping:scanView(doc),naming:namesFor(doc)};
        },
        locate:function (args) {
            var doc = checked(scanState, args[0]), created = scanState.created || [], id = Number(args[1]);
            for (var i = 0; i < created.length; i++) {
                if (created[i].id !== id) continue;
                core.selectChecked(doc,[id]);
                if (doc.activeLayer.id !== id || doc.activeLayer.typename !== "LayerSet") throw new Error("Photoshop 未选中这一图层组。");
                expand(id);
                return namesFor(doc);
            }
            throw new Error("所选的新组已失效。");
        },
        read:function () { return namesFor(active()); },
        preview:function (args) {
            checked(renameState, args[0]);
            var type = core.resourceTypes[Number(args[2])], separator = args[4];
            if (!type || (separator !== "_" && separator !== "-" && separator !== "." && separator !== "")) throw new Error("请选择资源类型和分隔符。");
            return core.standard(renameState.rows.length, args[1], type, args[3], separator);
        },
        rename:function (args) {
            var doc = checked(renameState, args[0]), rows = renameState.rows;
            if (args.length !== rows.length + 2 || (args[1] !== "standard" && args[1] !== "free")) throw new Error("命名预览已变化。");
            for (var i = 0; i < rows.length; i++) rows[i].next = args[i + 2];
            var count = core.rename(doc, rows, args[1] === "standard");
            var grouping = null;
            if (scanState && scanState.docId === doc.id && scanState.created) {
                for (i = 0; i < scanState.created.length; i++) {
                    var group = scanState.created[i];
                    for (var j = 0; j < rows.length; j++) if (group.id === rows[j].id) group.name = rows[j].next;
                }
                grouping = scanView(doc);
            }
            return {count:count,grouping:grouping,naming:namesFor(doc)};
        }
    };
    return {
        version:"0.10.1",
        request:function (command, payload) {
            try {
                if (!Object.prototype.hasOwnProperty.call(commands, command)) throw new Error("未知的操作。");
                var args = payload ? payload.split("|") : [];
                for (var i = 0; i < args.length; i++) args[i] = decodeURIComponent(args[i]);
                return json({result:commands[command](args)});
            } catch (error) {
                return json({error:String(error.message || error)});
            }
        }
    };
})();
