(function () {
    "use strict";
    function byId(id) { return document.getElementById(id); }
    function element(tag, cls, text) {
        var el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text !== undefined) el.textContent = text;
        return el;
    }
    function request(op, args) {
        return new Promise(function (resolve, reject) {
            var cep = window.__adobe_cep__;
            if (!cep || typeof cep.evalScript !== "function") return reject(new Error("请从 Photoshop 的「窗口 → 扩展功能」打开。"));
            var payload = (args || []).map(function (value) { return encodeURIComponent(String(value)); }).join("|");
            cep.evalScript("LayerOrganizerPanel.request(" + JSON.stringify(op) + "," + JSON.stringify(payload) + ")", function (raw) {
                try {
                    var response = JSON.parse(raw);
                    if (response.error) return reject(new Error(response.error));
                    resolve(response.result);
                } catch (invalid) { reject(new Error("Photoshop 扩展脚本未能加载，请重启 Photoshop 后重试。")); }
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
    function status(el, text, error) {
        el.textContent = text;
        el.className = error ? "status error" : "status";
    }
    function refreshButtons() {
        scanButtons.forEach(function (b) { b.disabled = busy; });
        applyGroups.hidden = !!(grouping && grouping.created);
        applyGroups.disabled = busy || !groupPanel.querySelector("input[type=checkbox]:checked");
        frameLayers.hidden = !grouping || !grouping.hits;
        frameLayers.disabled = busy;
        byId("readNames").disabled = busy;
        Array.prototype.forEach.call(groupPanel.querySelectorAll("button,input"), function (control) { control.disabled = busy; });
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
    function setGroup(data) {
        grouping = data;
        byId("document").textContent = data.docName;
        groupPanel.textContent = "";
        data.groups.forEach(function (group) {
            var card = element("div", "card"), row = element("div", "group-row");
            if (data.created) {
                row.appendChild(element("span", "", group.name));
                var locate = element("button", "", "定位新组");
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
    function renderNames() {
        namesPanel.textContent = "";
        if (!naming) return;
        naming.rows.forEach(function (layer, index) {
            var row = element("div", "name-row");
            row.appendChild(element("span", "", layer.name));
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
    scanButtons.forEach(function (button) {
        button.onclick = function () {
            grouping = null;
            groupPanel.textContent = "";
            status(groupStatus, "正在扫描…");
            action("scan", [button.getAttribute("data-scan")], function (data) {
                setGroup(data);
                status(groupStatus, (data.hits ? "框内 " + data.hits + " 层 · " : "") + data.groups.length + " 个建议组");
            });
        };
    });
    frameLayers.onclick = function () {
        action("selectFrame", [grouping.token], function (data) {
            openNaming(true);
            setNames(data);
            status(groupStatus, "已选中框内 " + data.rows.length + " 层");
        });
    };
    applyGroups.onclick = function () {
        var args = [grouping.token];
        Array.prototype.forEach.call(groupPanel.children, function (card, index) {
            if (card.querySelector("input[type=checkbox]").checked) args.push(grouping.groups[index].id, card.querySelector("input[type=text]").value);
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
