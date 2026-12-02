#target photoshop

var LayerOrganizerCompat = (function () {
    function sid(name) { return stringIDToTypeID(name); }
    function trim(text) { return String(text).replace(/^\s+|\s+$/g, ""); }
    function key(id) { return "$" + id; }
    function nowDoc() {
        if (!app.documents.length) throw new Error("请先打开一个 Photoshop 文档。");
        return app.activeDocument;
    }
    function idOf(layer) {
        var id = Number(layer.id);
        if (!id) throw new Error("Photoshop 未返回可用的图层 ID。");
        return id;
    }
    function idsOf(layers) {
        var ids = [];
        for (var i = 0; i < layers.length; i++) ids.push(idOf(layers[i]));
        return ids;
    }
    function same(a, b) {
        if (a.length !== b.length) return false;
        for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
    }
    function bounds(values) {
        var b = [];
        for (var i = 0; i < 4; i++) b.push(values[i].as("px"));
        return area(b) ? b : null;
    }
    function pixels(fn) {
        var original = app.preferences.rulerUnits;
        try {
            app.preferences.rulerUnits = Units.PIXELS;
            return fn();
        } finally { app.preferences.rulerUnits = original; }
    }
    function area(b) { return b ? Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]) : 0; }
    function overlap(a, b) {
        if (!a || !b) return 0;
        return area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
    }
    function docProperty(name) {
        var ref = new ActionReference();
        ref.putProperty(sid("property"), sid(name));
        ref.putEnumerated(sid("document"), sid("ordinal"), sid("targetEnum"));
        return executeActionGet(ref);
    }
    function selectedIds(doc) {
        var names = ["targetLayersIDs", "targetLayers"];
        for (var i = 0; i < names.length; i++) {
            try {
                var prop = sid(names[i]), descriptor = docProperty(names[i]), selected = [];
                if (!descriptor.hasKey(prop)) continue;
                var list = descriptor.getList(prop);
                for (var j = 0; j < list.count; j++) {
                    var ref = list.getReference(j);
                    selected.push(i === 0 ? ref.getIdentifier() : executeActionGet(ref).getInteger(sid("layerID")));
                }
                if (selected.length) return selected;
            } catch (unsupported) {}
        }
        return [idOf(doc.activeLayer)];
    }
    function selectIds(ids) {
        for (var i = 0; i < ids.length; i++) {
            var desc = new ActionDescriptor(), ref = new ActionReference();
            ref.putIdentifier(sid("layer"), ids[i]);
            desc.putReference(sid("null"), ref);
            if (i) desc.putEnumerated(sid("selectionModifier"), sid("selectionModifierType"), sid("addToSelection"));
            desc.putBoolean(sid("makeVisible"), false);
            executeAction(sid("select"), desc, DialogModes.NO);
        }
    }
    function isMovable(layer) {
        if (layer.typename !== "ArtLayer" || !layer.visible || layer.allLocked || layer.isBackgroundLayer) return false;
        var kind = layer.kind;
        if (kind === LayerKind.NORMAL && (layer.positionLocked || layer.pixelsLocked || layer.transparentPixelsLocked)) return false;
        return kind === LayerKind.NORMAL || kind === LayerKind.TEXT || kind === LayerKind.SMARTOBJECT ||
            kind === LayerKind.SOLIDFILL || kind === LayerKind.GRADIENTFILL || kind === LayerKind.PATTERNFILL;
    }
    function isClipped(layer) {
        if (layer.typename === "ArtLayer") return Boolean(layer.grouped);
        var prop = sid("group"), ref = new ActionReference();
        ref.putProperty(sid("property"), prop);
        ref.putIdentifier(sid("layer"), idOf(layer));
        try {
            var desc = executeActionGet(ref);
            return desc.hasKey(prop) && desc.getBoolean(prop);
        } catch (unsupported) { return true; }
    }
    function layerBounds(layer) {
        var values;
        try { values = layer.boundsNoEffects; } catch (unsupported) {}
        try { return bounds(values || layer.bounds); } catch (unavailable) { return null; }
    }
    function scanDocument(doc, mode) {
        return pixels(function () {
            var containers = [], chosen = {}, hits = [], suggestions = [];
            var frame = null;
            if (mode === "frame") {
                try { frame = bounds(doc.selection.bounds); } catch (empty) {}
                if (!frame) throw new Error("请先在画布上用矩形选框工具框选区域。");
            }
            if (mode === "selected") {
                var active = selectedIds(doc);
                for (var j = 0; j < active.length; j++) chosen[key(active[j])] = true;
            }
            function collect(parent) {
                var rows = [];
                containers.push(rows);
                for (var i = 0; i < parent.layers.length; i++) {
                    var layer = parent.layers[i], movable = isMovable(layer), clipped = isClipped(layer);
                    var b = null, label = "";
                    if (movable && mode !== "selected") {
                        b = layerBounds(layer);
                    }
                    if (movable && layer.kind === LayerKind.TEXT) {
                        try { label = trim(layer.textItem.contents.replace(/\s+/g, " ")).slice(0, 26); } catch (unavailableText) {}
                    }
                    rows.push({id: idOf(layer), name: layer.name, valid: movable && !clipped, clipped: clipped, b: b, label: label, layer: layer});
                    if (layer.typename === "LayerSet" && layer.visible && !layer.allLocked && !clipped) collect(layer);
                }
                for (var k = 0; k < rows.length - 1; k++) if (rows[k].clipped) rows[k + 1].valid = false;
            }
            function add(rows, start, end, reason) {
                if (end - start < 2) return;
                var members = rows.slice(start, end), name = "";
                for (var i = 0; i < members.length; i++) if (members[i].label) { name = members[i].label; break; }
                var n = suggestions.length + 1;
                suggestions.push({members: members, parent: members[0].layer.parent, name: name || "图层组 " + (n < 10 ? "0" : "") + n, reason: reason});
            }
            collect(doc);
            var documentArea = doc.width.as("px") * doc.height.as("px");
            for (var c = 0; c < containers.length; c++) {
                var rows = containers[c], start = -1, i;
                if (mode === "all") {
                    var candidates = [], used = {};
                    for (i = 1; i < rows.length; i++) {
                        var base = rows[i], size = area(base.b);
                        if (!base.valid || base.label || !size || size >= documentArea * 0.68) continue;
                        start = i;
                        while (start > 0 && i - start < 10) {
                            var prior = rows[start - 1], priorSize = area(prior.b);
                            if (!prior.valid || !priorSize || priorSize > size * 0.9 || overlap(prior.b, base.b) < priorSize * 0.88) break;
                            start--;
                        }
                        if (start < i) candidates.push({start:start,end:i + 1,size:size});
                    }
                    candidates.sort(function (a, b) { return a.size - b.size || a.start - b.start; });
                    var accepted = [];
                    for (i = 0; i < candidates.length; i++) {
                        var candidate = candidates[i], available = true;
                        for (var k = candidate.start; k < candidate.end; k++) if (used[k]) available = false;
                        if (!available) continue;
                        for (k = candidate.start; k < candidate.end; k++) used[k] = true;
                        accepted.push(candidate);
                    }
                    accepted.sort(function (a, b) { return a.start - b.start; });
                    for (i = 0; i < accepted.length; i++) add(rows, accepted[i].start, accepted[i].end, "覆盖同一底图");
                    continue;
                }
                for (i = 0; i <= rows.length; i++) {
                    var row = rows[i];
                    var inScope = row && row.valid && (mode === "frame" ? area(row.b) > 0 && overlap(row.b, frame) >= area(row.b) * 0.85 : chosen[key(row.id)]);
                    if (inScope) {
                        if (start < 0) start = i;
                        if (mode === "frame") hits.push(row.id);
                    } else if (start >= 0) {
                        add(rows, start, i, mode === "frame" ? "框内相邻图层" : "相邻选中图层");
                        start = -1;
                    }
                }
            }
            return {plans:suggestions,hits:hits};
        });
    }
    function atomic(doc, title, fn) {
        var previous = doc.activeHistoryState, dialogs = app.displayDialogs, result, error;
        var taskKey = "__LayerOrganizerCompatHistoryTask";
        var oldTask = $.global[taskKey];
        $.global[taskKey] = function () {
            try { result = fn(); } catch (e) { error = e; }
        };
        try {
            app.displayDialogs = DialogModes.NO;
            doc.suspendHistory(title, "$.global.__LayerOrganizerCompatHistoryTask()");
            if (error) throw error;
            return result;
        } catch (failure) {
            doc.activeHistoryState = previous;
            throw failure;
        } finally {
            $.global[taskKey] = oldTask;
            app.displayDialogs = dialogs;
        }
    }
    function group(doc, plans) {
        return atomic(doc, "整理图层", function () {
            var result = [];
            for (var i = 0; i < plans.length; i++) {
                var plan = plans[i], parent = plan.parent, oldOrder = idsOf(parent.layers);
                var ids = [], labels = {};
                for (var k = 0; k < plan.members.length; k++) ids.push(plan.members[k].id);
                var start = -1;
                for (k = 0; k < oldOrder.length; k++) {
                    if (oldOrder[k] === ids[0]) start = k;
                    labels[key(parent.layers[k].name)] = true;
                }
                if (ids.length < 2 || start < 0 || !same(oldOrder.slice(start, start + ids.length), ids)) throw new Error("图层位置已改变，请重新扫描。");
                for (k = start; k < start + ids.length; k++) {
                    if (!isMovable(parent.layers[k]) || isClipped(parent.layers[k]) || (k && isClipped(parent.layers[k - 1]))) throw new Error("图层锁定或剪贴状态已改变，请重新扫描。");
                }
                selectIds(ids);
                var selected = selectedIds(doc), selectedMap = {};
                if (selected.length !== ids.length) throw new Error("Photoshop 没有选中全部待分组图层。");
                for (k = 0; k < selected.length; k++) selectedMap[key(selected[k])] = true;
                for (k = 0; k < ids.length; k++) if (!selectedMap[key(ids[k])]) throw new Error("选中图层与分组预览不一致。");
                app.runMenuItem(sid("groupLayersEvent"));
                var created = doc.activeLayer;
                if (created.typename !== "LayerSet" || created.blendMode !== BlendMode.PASSTHROUGH ||
                    !same(idsOf(created.layers), ids)) throw new Error("Photoshop 返回的分组结果有变化，已撤回。");
                oldOrder.splice(start, ids.length, idOf(created));
                if (!same(idsOf(parent.layers), oldOrder)) throw new Error("检测到堆叠顺序变化，已撤回。");
                var base = trim(plan.name).slice(0, 64) || "图层组";
                var next = base, suffix = 2;
                while (labels[key(next)]) next = base + " " + suffix++;
                created.name = next;
                result.push({id:idOf(created),name:created.name});
            }
            return result;
        });
    }
    function indexLayers(doc) {
        var rows = [];
        function walk(parent) {
            for (var i = 0; i < parent.layers.length; i++) {
                var layer = parent.layers[i];
                rows.push(layer);
                if (layer.typename === "LayerSet") walk(layer);
            }
        }
        walk(doc);
        return rows;
    }
    function currentNames(doc) {
        var selected = selectedIds(doc), match = {}, list = [], all = indexLayers(doc);
        for (var i = 0; i < selected.length; i++) match[key(selected[i])] = true;
        for (i = 0; i < all.length; i++) {
            var layer = all[i], id = idOf(layer);
            if (match[key(id)] && !(layer.typename === "ArtLayer" && layer.isBackgroundLayer)) list.push({id:id,old:layer.name,next:layer.name,layer:layer});
        }
        return list;
    }
    var kinds = [
        ["btn","按钮",true],["tab","页签",true],["tanchuang","弹窗"],["title_di","标题底图"],
        ["huadong","滑动底图"],["frame","滑动条目底图"],["black","深色拉伸底图"],["input","输入框"],
        ["jindu","进度条",true],["gouxuan","勾选框",true],["bg","大背景／插图"],["icon","非按钮图标"],
        ["diwen","底纹／装饰"],["title","图片字标题"],["img","其他图片"]
    ];
    function pad(n, width) { var text = String(n); while (text.length < width) text = "0" + text; return text; }
    function standard(count, prefix, kind, code, separator) {
        prefix = trim(prefix); code = trim(code);
        var valid = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i;
        if (!valid.test(prefix) || (code && !valid.test(code))) throw new Error("文件缩写和代号可用字母、数字、下划线或短横线。");
        var rx = /^(.*?)([0-9]+)$/.exec(code), first = rx ? Number(rx[2]) : 1, output = [];
        if (count > 1 && first + count > 9007199254740991) throw new Error("起始编号过长，请缩短后重试。");
        for (var i = 0; i < count; i++) {
            var suffix = count === 1 ? code : rx ? rx[1] + pad(first + i, rx[2].length) : code + pad(i + 1, 2);
            output.push(prefix + separator + kind[0] + (suffix && kind[2] ? separator : "") + suffix);
        }
        return output;
    }
    function rename(doc, rows, unique) {
        var actual = currentNames(doc), changes = {}, total = 0, i;
        var selection = selectedIds(doc), activeId = idOf(doc.activeLayer);
        if (actual.length !== rows.length) throw new Error("图层选择已变化，请重新读取。");
        for (i = 0; i < rows.length; i++) {
            var row = rows[i];
            if (row.id !== actual[i].id || row.old !== actual[i].old) throw new Error("图层顺序或原名已变化，请重新读取。");
            if (row.old === row.next) continue;
            if (!trim(row.next) || /[\u0000-\u001f\u007f]/.test(row.next)) throw new Error("请输入有效的图层名称。");
            changes[key(row.id)] = row.next;
            total++;
        }
        if (!total) return 0;
        if (unique) {
            var all = indexLayers(doc), counts = {};
            for (i = 0; i < all.length; i++) {
                var seen = key((changes[key(idOf(all[i]))] || all[i].name).toLowerCase());
                counts[seen] = (counts[seen] || 0) + 1;
            }
            for (var id in changes) if (counts[key(changes[id].toLowerCase())] > 1) throw new Error("名称「" + changes[id] + "」已被占用。");
        }
        return atomic(doc, "批量重命名图层", function () {
            for (var i = 0; i < actual.length; i++) {
                var next = changes[key(actual[i].id)];
                if (next) {
                    actual[i].layer.name = next;
                    if (actual[i].layer.name !== next) throw new Error("Photoshop 未接受新名称，已撤回。");
                }
            }
            if (!same(selectedIds(doc).sort(), selection.slice(0).sort()) || idOf(doc.activeLayer) !== activeId) {
                var ordered = [];
                for (var j = 0; j < selection.length; j++) if (selection[j] !== activeId) ordered.push(selection[j]);
                ordered.push(activeId);
                selectIds(ordered);
                if (!same(selectedIds(doc).sort(), selection.slice(0).sort())) throw new Error("Photoshop 未能恢复原图层选择，已撤回改名。");
            }
            return total;
        });
    }

    function listBox(parent, multi, height) {
        var list = parent.add("listbox", undefined, [], {multiselect:multi});
        list.alignment = ["fill","top"];
        list.preferredSize = [580,height];
        return list;
    }
    function main() {
        var doc = nowDoc();
        var win = new Window("dialog", "整理图层  ·  Photoshop 2018–2023");
        win.alignChildren = ["fill","top"];
        win.add("statictext", undefined, doc.name);
        var bar = win.add("group");
        var all = bar.add("button", undefined, "扫描整张图");
        var selected = bar.add("button", undefined, "只整理选中层");
        var frame = bar.add("button", undefined, "按框选整理");
        var scope = win.add("panel", undefined, "建议分组");
        scope.alignChildren = ["fill","top"];
        var groups = listBox(scope, true, 128);
        var groupButtons = scope.add("group");
        groupButtons.add("statictext", undefined, "组名");
        var groupName = groupButtons.add("edittext", undefined, "");
        groupName.characters = 25;
        groupName.helpTip = "选中一个建议分组后可编辑组名";
        var selectFrame = groupButtons.add("button", undefined, "选中框内图层");
        var applyGroup = groupButtons.add("button", undefined, "应用所选分组");
        var locate = groupButtons.add("button", undefined, "定位新组");
        var panel = win.add("panel", undefined, "批量命名");
        panel.alignChildren = ["fill","top"];
        var fields = panel.add("group");
        var mode = fields.add("dropdownlist", undefined, ["规范命名","自由命名"]);
        mode.selection = 0;
        fields.add("statictext",undefined,"文件缩写");
        var prefix = fields.add("edittext", undefined, "");
        prefix.characters = 10;
        var options = [], i;
        for (i = 0; i < kinds.length; i++) options.push(kinds[i][0] + " · " + kinds[i][1]);
        var kindField = fields.add("dropdownlist", undefined, options);
        kindField.selection = 11;
        var separator = fields.add("dropdownlist", undefined, ["_","-",".","无"]);
        separator.selection = 0;
        var code = fields.add("edittext", undefined, "01");
        code.characters = 6;
        code.helpTip = "起始编号或代号，例如 02、A1";
        panel.add("statictext", undefined, "Photoshop 原名  →  新名称");
        var names = listBox(panel, false, 132);
        var renameBar = panel.add("group");
        var read = renameBar.add("button",undefined,"读取选中图层");
        var freeField = renameBar.add("edittext",undefined,"");
        freeField.characters = 25;
        freeField.helpTip = "自由命名模式下，选择一行并编辑名称";
        var applyNames = renameBar.add("button",undefined,"应用命名");
        var footer = win.add("group");
        var status = footer.add("statictext", undefined, "请选择扫描范围。");
        status.characters = 52;
        footer.add("button", undefined, "关闭", {name:"cancel"});
        var scan = {plans:[],hits:[]}, created = [], rows = [], previews = [], freeNames = {};
        function say(message) { status.text = message; }
        function guard(fn) {
            return function () { try { fn(); } catch (e) { say(e.message || String(e)); } };
        }
        function listSelection(list) { return list.selection || []; }
        function groupText(group) {
            return (group.name || "图层组") + (group.members ? "  ·  " + group.members.length + " 层  ·  " + group.reason : "  ·  已创建");
        }
        function renameText(row, next) {
            return row.old + "  →  " + (next === undefined ? "填写文件缩写" : next);
        }
        function refreshGroupButtons() {
            var picked = listSelection(groups);
            groupName.enabled = !created.length && picked.length === 1;
            groupName.text = groupName.enabled ? scan.plans[picked[0].index].name : "";
            applyGroup.enabled = !created.length && picked.length > 0;
            locate.enabled = created.length > 0 && picked.length === 1;
            selectFrame.enabled = scan.hits.length > 0;
        }
        function showGroups() {
            groups.removeAll();
            var items = created.length ? created : scan.plans, indexes = [];
            for (var j = 0; j < items.length; j++) {
                groups.add("item", groupText(items[j]));
                indexes.push(j);
            }
            if (indexes.length) groups.selection = created.length ? [0] : indexes;
            refreshGroupButtons();
        }
        function updateNameApply() {
            var changed = false, valid = rows.length > 0 && previews.length === rows.length;
            for (var j = 0; j < previews.length; j++) {
                if (!trim(previews[j])) valid = false;
                if (previews[j] !== rows[j].old) changed = true;
            }
            applyNames.enabled = valid && changed;
        }
        function showNames() {
            var item = names.selection, at = item ? item.index : 0, free = mode.selection.index === 1;
            prefix.enabled = kindField.enabled = separator.enabled = code.enabled = !free;
            names.removeAll();
            previews = [];
            if (!free && trim(prefix.text)) {
                try { previews = standard(rows.length,prefix.text,kinds[kindField.selection.index],code.text,["_","-",".",""][separator.selection.index]); }
                catch (error) { say(error.message); }
            }
            for (var j = 0; j < rows.length; j++) {
                if (free) previews[j] = freeNames[key(rows[j].id)] === undefined ? rows[j].old : freeNames[key(rows[j].id)];
                names.add("item", renameText(rows[j], previews[j]));
            }
            if (rows.length) names.selection = Math.min(at,rows.length - 1);
            syncFree();
            updateNameApply();
        }
        function syncFree() {
            freeField.enabled = mode.selection.index === 1 && names.selection !== null;
            freeField.text = freeField.enabled ? previews[names.selection.index] : "";
        }
        function readNames() { rows = currentNames(doc); freeNames = {}; showNames(); }
        function runScan(which) {
            return guard(function () {
                scan = scanDocument(doc,which);
                created = [];
                showGroups();
                var hint = which === "frame" ? "框内 " + scan.hits.length + " 层 · " : "";
                say(hint + scan.plans.length + " 个建议分组。");
            });
        }
        all.onClick = runScan("all");
        selected.onClick = runScan("selected");
        frame.onClick = runScan("frame");
        groups.onChange = refreshGroupButtons;
        groupName.onChanging = function () {
            var picked = listSelection(groups);
            if (groupName.enabled && picked.length === 1) {
                scan.plans[picked[0].index].name = groupName.text;
                picked[0].text = groupText(scan.plans[picked[0].index]);
            }
        };
        selectFrame.onClick = guard(function () {
            selectIds(scan.hits);
            readNames();
            say("已选中框内 " + scan.hits.length + " 层，可预览命名。");
        });
        applyGroup.onClick = guard(function () {
            var picked = listSelection(groups), plans = [];
            for (var j = 0; j < picked.length; j++) plans.push(scan.plans[picked[j].index]);
            created = group(doc, plans);
            scan = {plans:[],hits:[]};
            showGroups();
            readNames();
            say("已建 " + created.length + " 个组。Ctrl+Z 可撤销。");
        });
        locate.onClick = guard(function () {
            var item = listSelection(groups)[0], id = created[item.index].id;
            selectIds([id]);
            if (idOf(doc.activeLayer) !== id) throw new Error("Photoshop 未选中该组。");
            try {
                var desc = new ActionDescriptor(), ref = new ActionReference();
                ref.putProperty(sid("property"), sid("layerSectionExpanded"));
                ref.putIdentifier(sid("layer"), id);
                desc.putReference(sid("null"),ref);
                desc.putBoolean(sid("to"),true);
                executeAction(sid("set"),desc,DialogModes.NO);
            } catch (unsupported) {}
            win.close();
        });
        read.onClick = guard(function () { readNames(); say("已读取 " + rows.length + " 层。"); });
        mode.onChange = kindField.onChange = separator.onChange = showNames;
        prefix.onChanging = code.onChanging = showNames;
        names.onChange = syncFree;
        freeField.onChanging = function () {
            if (!freeField.enabled) return;
            var j = names.selection.index;
            freeNames[key(rows[j].id)] = previews[j] = freeField.text;
            names.selection.text = renameText(rows[j], freeField.text);
            updateNameApply();
        };
        applyNames.onClick = guard(function () {
            for (var j = 0; j < rows.length; j++) rows[j].next = previews[j];
            var changed = rename(doc, rows, mode.selection.index === 0);
            for (j = 0; j < created.length; j++) {
                for (var k = 0; k < rows.length; k++) if (created[j].id === rows[k].id) created[j].name = rows[k].next;
            }
            if (created.length) showGroups();
            readNames();
            say("已修改 " + changed + " 个名称。Ctrl+Z 可撤销。");
        });
        showGroups();
        readNames();
        return win.show();
    }
    return {run:main,scan:scanDocument,group:group,select:selectIds,names:currentNames,standard:standard,rename:rename,resourceTypes:kinds};
})();
if (typeof LayerOrganizerCompatTest === "undefined") {
    try { LayerOrganizerCompat.run(); }
    catch (error) { alert("整理图层：" + (error.message || String(error))); }
}
