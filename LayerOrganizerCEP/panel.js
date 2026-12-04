(function () {
    "use strict";
    function byId(id) { return document.getElementById(id); }
    function element(tag, cls, text) {
        var el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text !== undefined) el.textContent = text;
        return el;
    }
    // CEP evaluates this ES3 function in Photoshop, in the same call as the command.
    function invokeHost(path, op, payload) {
        try {
            var host = $.global.LayerOrganizerPanel;
            if (!host || host.version !== "0.10.1") {
                var file = new File(path);
                if (!file.exists) return "!" + "未找到扩展脚本 " + file.fsName;
                $.evalFile(file);
                host = $.global.LayerOrganizerPanel;
                if (!host || host.version !== "0.10.1") return "!扩展脚本初始化失败，请检查已安装的版本。";
            }
            return host.request(op, payload);
        } catch (error) {
            return "!" + (error.message || String(error)) + (error.line ? "（行 " + error.line + "）" : "");
        }
    }
    function request(op, args) {
        return new Promise(function (resolve, reject) {
            var cep = window.__adobe_cep__;
            if (!cep || typeof cep.evalScript !== "function") return reject(new Error("请从 Photoshop 的「窗口 → 扩展功能」打开。"));
            var payload = (args || []).map(function (value) { return encodeURIComponent(String(value)); }).join("|");
            var path = new URL("host/panel.jsx", window.location.href).href;
            var call = "(" + invokeHost.toString() + ")(" + [path, op, payload].map(function (s) { return JSON.stringify(s); }).join(",") + ")";
            cep.evalScript(call, function (raw) {
                if (typeof raw === "string" && raw.charAt(0) === "!") return reject(new Error(raw.slice(1)));
                try {
                    var response = JSON.parse(raw);
                    if (response.error) return reject(new Error(response.error));
                    resolve(response.result);
                } catch (invalid) { reject(new Error("Photoshop 未返回有效结果：" + String(raw).slice(0, 100))); }
            });
        });
    }
    var groupPanel = byId("groups"), namesPanel = byId("names");
    var scanButtons = Array.prototype.slice.call(document.querySelectorAll("[data-scan]"));
    var groupStatus = byId("groupStatus"), nameStatus = byId("nameStatus");
    var grouping = null, naming = null, previews = [];
    var busy = false, previewTimer, previewVersion = 0;
    var mode = byId("mode"), prefix = byId("prefix"), kind = byId("resourceType"), code = byId("code"), separator = byId("separator");
    var applyNames = byId("applyNames"), applyGroups = byId("applyGroups");
    var frameLayers = byId("frameLayers"), toggleNaming = byId("toggleNaming");
    var namingBody = byId("namingBody");
    var picker = byId("picker"), togglePicker = byId("togglePicker"), pickAll = byId("pickAll");
    var layerList = byId("layerList"), pickApply = byId("pickApply"), pickerToken, pickedCount = 0;
    var emptyReview = byId("emptyReview"), emptyList = byId("emptyList"), emptyToken;
    var keepEmpty = byId("keepEmpty"), deleteEmpty = byId("deleteEmpty");
    function status(el, text, error) {
        el.textContent = text;
        el.className = error ? "status error" : "status";
    }
    function refreshButtons() {
        scanButtons.forEach(function (b) { b.disabled = busy; });
        togglePicker.disabled = busy;
        keepEmpty.disabled = busy;
        deleteEmpty.disabled = busy || !emptyList.querySelector("input:checked");
        pickApply.disabled = busy || !pickedCount;
        pickAll.disabled = busy || !layerList.children.length;
        applyGroups.hidden = !!(grouping && grouping.created);
        applyGroups.disabled = busy || !groupPanel.querySelector("input[type=checkbox]:checked");
        frameLayers.hidden = !grouping || !grouping.hits;
        frameLayers.disabled = busy;
        byId("readNames").disabled = busy;
        Array.prototype.forEach.call(groupPanel.querySelectorAll("button,input"), function (control) {
            control.disabled = busy || control.getAttribute("data-folder-disabled") === "true";
        });
        var complete = naming && previews.length === naming.rows.length && previews.length > 0;
        var valid = complete && previews.every(function (name) { return typeof name === "string" && name.trim(); });
        var changed = valid && previews.some(function (name, index) { return name !== naming.rows[index].name; });
        applyNames.disabled = busy || !changed;
    }
    function action(op, args, then, report) {
        if (busy) return;
        busy = true;
        refreshButtons();
        request(op, args).then(then).catch(function (error) {
            status(report || groupStatus, error.message, true);
        }).then(function () { busy = false; refreshButtons(); });
    }
    function lockButton(locked, title, click) {
        var button = element("button", "folder-lock", locked ? "🔒" : "🔓");
        button.type = "button";
        button.title = title;
        button.setAttribute("aria-label", title);
        button.setAttribute("aria-pressed", String(locked));
        button.onclick = click;
        return button;
    }
    function changeLock(source, token, id, locked) {
        var previous = {};
        Array.prototype.forEach.call(layerList.querySelectorAll("input:not(:disabled)"), function (box) { previous[box.value] = box.checked; });
        action("folderLock", [source, token, id, locked ? 1 : 0], function (data) {
            if (data.picker) renderPicker(data.picker, previous);
            else closePicker();
            if (data.grouping) setGroup(data.grouping);
            else { grouping = null; groupPanel.textContent = ""; }
            showEmpty(null);
            setNames(data.naming);
            status(groupStatus, locked ? "已锁定文件夹及其子层" : "已解锁文件夹");
        });
    }
    function setGroup(data) {
        grouping = data;
        byId("document").textContent = data.docName;
        groupPanel.textContent = "";
        data.groups.forEach(function (group) {
            var card = element("div", "card"), row = element("div", "group-row");
            if (data.created) {
                row.appendChild(element("span", "", group.name));
                row.appendChild(lockButton(group.locked, (group.locked ? "解锁 " : "锁定 ") + group.name, function () {
                    changeLock("groups",data.token,group.id,!group.locked);
                }));
                var locate = element("button", "", "定位新组");
                locate.setAttribute("data-folder-disabled", String(!!group.locked));
                locate.onclick = function () {
                    action("locate", [data.token, group.id], function (names) {
                        setNames(names);
                        status(groupStatus, "已选中「" + group.name + "」");
                    });
                };
                row.appendChild(locate);
            } else {
                var check = element("input");
                check.type = "checkbox";
                check.checked = true;
                check.setAttribute("aria-label", "包含分组 " + group.name);
                check.onchange = refreshButtons;
                row.appendChild(check);
                var field = element("input");
                field.type = "text";
                field.value = group.name;
                field.setAttribute("aria-label", "组名");
                row.appendChild(field);
                var planned = lockButton(false, "建组后锁定", function () {
                    var on = planned.getAttribute("aria-pressed") !== "true";
                    planned.setAttribute("aria-pressed", String(on));
                    planned.textContent = on ? "🔒" : "🔓";
                });
                row.appendChild(planned);
            }
            card.appendChild(row);
            if (!data.created) {
                card.appendChild(element("p", "group-meta", group.count + " 层 · " + group.reason));
                var details = element("details"), members = element("ul");
                details.appendChild(element("summary", "", "查看组内图层"));
                group.members.forEach(function (name) { members.appendChild(element("li", "", name)); });
                details.appendChild(members);
                card.appendChild(details);
            }
            groupPanel.appendChild(card);
        });
        refreshButtons();
    }
    function showEmpty(review) {
        emptyList.textContent = "";
        emptyReview.hidden = !review || !review.rows.length;
        if (emptyReview.hidden) return;
        emptyToken = review.token;
        byId("emptyQuestion").textContent = "发现 " + review.rows.length + " 个空白像素层，要删除吗？";
        review.rows.forEach(function (row) {
            var label = element("label"), input = element("input");
            input.type = "checkbox";
            input.checked = true;
            input.value = String(row.id);
            label.appendChild(input);
            label.appendChild(element("span", "", row.path));
            emptyList.appendChild(label);
        });
    }
    emptyList.onchange = refreshButtons;
    keepEmpty.onclick = function () { showEmpty(null); };
    deleteEmpty.onclick = function () {
        var args = [emptyToken];
        Array.prototype.forEach.call(emptyList.querySelectorAll("input:checked"), function (box) { args.push(box.value); });
        action("deleteEmpty", args, function (data) {
            showEmpty(null);
            closePicker();
            grouping = null;
            groupPanel.textContent = "";
            setNames(data.naming);
            status(groupStatus, "已删除 " + data.count + " 个空白图层。Ctrl+Z 可撤销。");
        });
    };
    function renderNames() {
        namesPanel.textContent = "";
        if (!naming) return;
        naming.rows.forEach(function (layer, index) {
            var row = element("div", "name-row");
            var original = element("div", "layer-title");
            original.appendChild(element("span", "", layer.name));
            if (layer.group) original.appendChild(lockButton(false, "锁定 " + layer.name, function () {
                changeLock("names",naming.token,layer.id,true);
            }));
            row.appendChild(original);
            if (mode.value === "free") {
                var edited = element("input");
                edited.type = "text";
                edited.value = previews[index];
                edited.setAttribute("aria-label", "新名称 " + layer.name);
                edited.oninput = function () {
                    previews[index] = edited.value;
                    refreshButtons();
                };
                row.appendChild(edited);
            } else {
                row.appendChild(element("span", "next", previews[index] === undefined ? "填写文件缩写以预览" : previews[index]));
            }
            namesPanel.appendChild(row);
        });
    }
    function preview() {
        clearTimeout(previewTimer);
        var version = ++previewVersion;
        previews = [];
        if (naming && mode.value === "free") previews = naming.rows.map(function (row) { return row.name; });
        renderNames();
        refreshButtons();
        if (!naming) return;
        status(nameStatus, naming.rows.length ? "已读取 " + naming.rows.length + " 层" : "请先选中图层");
        if (!naming.rows.length || mode.value === "free" || !prefix.value.trim() || kind.value === "") return;
        previewTimer = setTimeout(function () {
            request("preview", [naming.token, prefix.value, kind.value, code.value, separator.value]).then(function (names) {
                if (version !== previewVersion) return;
                previews = names;
                renderNames();
                refreshButtons();
            }).catch(function (error) {
                if (version === previewVersion) status(nameStatus, error.message, true);
            });
        }, 120);
    }
    function setNames(data) {
        naming = data;
        byId("document").textContent = data.docName;
        preview();
    }
    function openNaming(open) {
        namingBody.hidden = !open;
        toggleNaming.setAttribute("aria-expanded", String(open));
        byId("toggleLabel").textContent = open ? "收起" : "展开";
    }
    function updatePicker() {
        var total = layerList.querySelectorAll("input:not(:disabled)").length;
        pickedCount = layerList.querySelectorAll("input:checked").length;
        pickAll.checked = total > 0 && pickedCount === total;
        pickAll.indeterminate = pickedCount > 0 && pickedCount < total;
        byId("pickCount").textContent = "已勾选 " + pickedCount + " / " + total;
        pickApply.disabled = busy || !pickedCount;
    }
    function closePicker() {
        picker.hidden = true;
        togglePicker.setAttribute("aria-expanded", "false");
        layerList.textContent = "";
        pickedCount = 0;
    }
    function renderPicker(data, previous) {
            showEmpty(null);
            pickerToken = data.token;
            byId("document").textContent = data.docName;
            var fragment = document.createDocumentFragment();
            data.rows.forEach(function (row) {
                var line = element("div","picker-row"), label = element("label"), box = element("input");
                line.style.paddingLeft = Math.min(row.depth, 10) * 10 + "px";
                box.type = "checkbox";
                box.disabled = !!(row.locked || row.inherited);
                box.checked = !box.disabled && (!previous || previous[row.id] !== false);
                box.value = String(row.id);
                label.appendChild(box);
                label.appendChild(element("span", "", (row.group ? "▸ " : "") + row.name));
                line.appendChild(label);
                if (row.group) {
                    var toggle = lockButton(row.locked || row.inherited, (row.inherited ? "上级已锁定 " : row.locked ? "解锁 " : "锁定 ") + row.name, function () {
                        changeLock("picker",data.token,row.id,!row.locked);
                    });
                    toggle.disabled = !!row.inherited;
                    line.appendChild(toggle);
                }
                fragment.appendChild(line);
            });
            layerList.textContent = "";
            layerList.appendChild(fragment);
            picker.hidden = false;
            togglePicker.setAttribute("aria-expanded", "true");
            updatePicker();
    }
    togglePicker.onclick = function () {
        if (!picker.hidden) return closePicker();
        action("layers", [], function (data) { renderPicker(data); });
    };
    layerList.onchange = updatePicker;
    pickAll.onchange = function () {
        var value = pickAll.checked;
        Array.prototype.forEach.call(layerList.querySelectorAll("input:not(:disabled)"), function (box) { box.checked = value; });
        updatePicker();
    };
    pickApply.onclick = function () {
        var args = [pickerToken];
        Array.prototype.forEach.call(layerList.querySelectorAll("input:checked"), function (box) { args.push(box.value); });
        action("pick", args, function (data) {
            closePicker();
            grouping = null;
            groupPanel.textContent = "";
            setNames(data.naming);
            showEmpty(data.empty);
            status(groupStatus, "已在 Photoshop 中选中 " + data.count + " 层");
        });
    };
    scanButtons.forEach(function (button) {
        button.onclick = function () {
            closePicker();
            showEmpty(null);
            grouping = null;
            groupPanel.textContent = "";
            status(groupStatus, "正在扫描…");
            action("scan", [button.getAttribute("data-scan")], function (data) {
                setGroup(data);
                showEmpty(data.empty);
                status(groupStatus, (data.hits ? "框内 " + data.hits + " 层 · " : "") + data.groups.length + " 个建议组");
            });
        };
    });
    frameLayers.onclick = function () {
        action("selectFrame", [grouping.token], function (data) {
            if (data.grouping) setGroup(data.grouping);
            openNaming(true);
            setNames(data.naming);
            status(groupStatus, "已选中框内 " + data.count + " 层");
        });
    };
    applyGroups.onclick = function () {
        var args = [grouping.token,"withLocks"];
        Array.prototype.forEach.call(groupPanel.children, function (card, index) {
            if (card.querySelector("input[type=checkbox]").checked) args.push(grouping.groups[index].id, card.querySelector("input[type=text]").value, card.querySelector(".folder-lock").getAttribute("aria-pressed") === "true" ? 1 : 0);
        });
        action("group", args, function (data) {
            setGroup(data.grouping);
            setNames(data.naming);
            status(groupStatus, "已建 " + data.grouping.groups.length + " 个组。Ctrl+Z 可撤销。");
        });
    };
    function readNames() { action("read", [], setNames, nameStatus); }
    toggleNaming.onclick = function () {
        var open = namingBody.hidden;
        openNaming(open);
        if (open && !naming) readNames();
    };
    byId("readNames").onclick = readNames;
    mode.onchange = function () { byId("standardFields").hidden = mode.value === "free"; preview(); };
    prefix.oninput = code.oninput = preview;
    kind.onchange = separator.onchange = preview;
    applyNames.onclick = function () {
        var args = [naming.token, mode.value].concat(previews);
        action("rename", args, function (data) {
            if (data.grouping) setGroup(data.grouping);
            setNames(data.naming);
            status(nameStatus, "已修改 " + data.count + " 个名称。Ctrl+Z 可撤销。");
        }, nameStatus);
    };
    action("hello", [], function (data) {
        byId("document").textContent = data.docName || "请先打开一个 Photoshop 文档";
        data.types.forEach(function (type, i) {
            var option = element("option", "", type[0] + " · " + type[1]);
            option.value = String(i);
            if (type[0] === "icon") option.selected = true;
            kind.appendChild(option);
        });
    });
})();
