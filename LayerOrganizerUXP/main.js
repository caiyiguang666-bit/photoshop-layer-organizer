function rectArea(rect) {
  return rect ? Math.max(0, rect.right - rect.left) * Math.max(0, rect.bottom - rect.top) : 0;
}

function overlap(a, b) {
  return rectArea({
    left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom)
  });
}

function combinedBounds(layers) {
  const bounds = layers.map(layer => layer.bounds).filter(Boolean);
  if (!bounds.length) return null;
  return {
    left: Math.min(...bounds.map(rect => rect.left)),
    top: Math.min(...bounds.map(rect => rect.top)),
    right: Math.max(...bounds.map(rect => rect.right)),
    bottom: Math.max(...bounds.map(rect => rect.bottom))
  };
}

function clippingChain(layers) {
  const blocked = new Set();
  for (let index = 0; index < layers.length; index += 1) {
    if (!layers[index].clipped) continue;
    blocked.add(layers[index].id);
    if (layers[index + 1]) blocked.add(layers[index + 1].id);
  }
  return blocked;
}

function eligible(layer, blocked) {
  return layer.visible && !layer.locked && !layer.background && layer.movable && !blocked.has(layer.id);
}

function groupName(layers, index) {
  const label = layers.find(layer => layer.label)?.label;
  return label || `图层组 ${String(index + 1).padStart(2, '0')}`;
}

function makePlan(snapshot, selectedOnly) {
  const candidates = [];
  const selected = new Set(snapshot.selected);
  for (const { parent, layers } of snapshot.containers) {
    const blocked = clippingChain(layers);
    const canUse = layer => eligible(layer, blocked);
    if (selectedOnly) {
      // An explicit selection expresses intent, provided the selected layers form a contiguous run.
      let start = 0;
      while (start < layers.length) {
        let end = start;
        while (end < layers.length && canUse(layers[end]) && selected.has(layers[end].id)) end += 1;
        if (end - start >= 2) candidates.push({ parent, layers: layers.slice(start, end), reason: '相邻选中图层' });
        start = Math.max(start + 1, end);
      }
      continue;
    }

    const local = [];
    for (let index = 1; index < layers.length; index += 1) {
      const base = layers[index];
      const area = rectArea(base.bounds);
      if (!canUse(base) || base.text || !area || area >= snapshot.width * snapshot.height * 0.68) continue;
      let start = index;
      while (start > 0 && index - start < 10) {
        const layer = layers[start - 1];
        const layerArea = rectArea(layer.bounds);
        if (!canUse(layer) || !layerArea || layerArea > area * 0.9 || overlap(layer.bounds, base.bounds) < layerArea * 0.88) break;
        start -= 1;
      }
      if (start < index) {
        local.push({ parent, start, area, layers: layers.slice(start, index + 1), reason: '覆盖同一底图 · 堆叠连续' });
      }
    }
    // Resolve nested suggestions in favor of the more specific base.
    local.sort((a, b) => a.area - b.area || a.start - b.start);
    const used = new Set();
    const disjoint = local.filter(candidate => {
      if (candidate.layers.some(layer => used.has(layer.id))) return false;
      candidate.layers.forEach(layer => used.add(layer.id));
      return true;
    });
    candidates.push(...disjoint.sort((a, b) => a.start - b.start));
  }
  return candidates.map((candidate, index) => ({
    ...candidate, name: groupName(candidate.layers, index), included: true
  }));
}

function sameItems(a, b) {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function insideFrame(layer, frame) {
  const area = rectArea(layer.bounds);
  return area > 0 && overlap(layer.bounds, frame) >= area * 0.85;
}

function canCrossLayers(layers, target) {
  return !layers.length || (target.plainStack && rectArea(target.effectBounds) > 0 && layers.every(layer =>
    layer.plainStack && rectArea(layer.effectBounds) > 0 && !overlap(layer.effectBounds, target.effectBounds)));
}

function makeFramePlan(snapshot, frame) {
  const candidates = [];
  const hits = [];
  for (const { parent, layers } of snapshot.containers) {
    const blocked = clippingChain(layers);
    let run = [];
    let intervening = [];
    function finishRun() {
      if (run.length > 1) candidates.push({ parent, layers: run, frame, reason: '来自矩形选区 · 保留画面叠放' });
      run = [];
      intervening = [];
    }
    for (const layer of layers) {
      if (!eligible(layer, blocked) || !insideFrame(layer, frame)) {
        if (run.length) intervening.push(blocked.has(layer.id) ? { ...layer, plainStack: false } : layer);
        continue;
      }
      hits.push(layer);
      if (!canCrossLayers(intervening, layer)) finishRun();
      run.push(layer);
    }
    finishRun();
  }
  return { hits, plans: candidates.map((candidate, index) => ({
    ...candidate, name: groupName(candidate.layers, index), included: true
  })) };
}

function locateFrameGroup(container, plan) {
  const blocked = clippingChain(container);
  const first = container.findIndex(layer => layer.id === plan.layers[0].id);
  const wanted = new Set(plan.layers.map(layer => layer.id));
  const intervening = [];
  let next = 0;
  if (first >= 0) {
    for (const layer of container.slice(first)) {
      if (layer.id === plan.layers[next].id) {
        if (!eligible(layer, blocked) || !insideFrame(layer, plan.frame) || !canCrossLayers(intervening, layer)) break;
        if (++next === plan.layers.length) return first;
      } else {
        if (wanted.has(layer.id)) break;
        intervening.push(blocked.has(layer.id) ? { ...layer, plainStack: false } : layer);
      }
    }
  }
  throw new Error('框内图层或叠放关系已变化，请重新扫描框选。');
}

function locateRun(container, layers) {
  const first = container.findIndex(item => item.id === layers[0].id);
  if (first === -1 || !sameItems(container.slice(first, first + layers.length).map(item => item.id), layers.map(item => item.id))) {
    throw new Error('图层顺序已变化，请重新扫描。');
  }
  return first;
}

function createPhotoshopHost(photoshop, scriptContext) {
  const { app, constants, core, imaging, action } = photoshop;
  const { LayerKind } = constants;
  const movableKinds = new Set([LayerKind.NORMAL, LayerKind.TEXT, LayerKind.SMARTOBJECT,
    LayerKind.SOLIDFILL, LayerKind.GRADIENTFILL, LayerKind.PATTERNFILL]);
  const historyName = '整理图层';

  function plainBounds(bounds) {
    if (!bounds) return null;
    return { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom };
  }

  function snapshot(doc) {
    const containers = [];
    function walk(collection, parent) {
      const records = [];
      containers.push({ parent, layers: records });
      for (const layer of Array.from(collection)) {
        const kind = layer.kind;
        const group = kind === LayerKind.GROUP;
        const visible = layer.visible;
        const locked = layer.locked;
        const text = kind === LayerKind.TEXT;
        let label = '';
        if (text) {
          try { label = (layer.textItem.contents || '').replace(/\s+/g, ' ').trim().slice(0, 26); } catch (_) { /* Older text APIs. */ }
        }
        const movable = movableKinds.has(kind);
        records.push({ id: layer.id, name: layer.name, label, text, visible, locked, movable,
          clipped: layer.isClippingMask, background: layer.isBackgroundLayer,
          bounds: movable ? plainBounds(layer.boundsNoEffects) : null,
          effectBounds: movable ? plainBounds(layer.bounds) : null,
          plainStack: movable && visible && constants.BlendMode?.NORMAL !== undefined && layer.blendMode === constants.BlendMode.NORMAL });
        if (group && visible && !locked && !layer.isClippingMask) walk(layer.layers, layer.id);
      }
    }
    walk(doc.layers, null);
    return { id: doc.id, name: doc.name, width: doc.width, height: doc.height, containers,
      selected: Array.from(doc.activeLayers).map(layer => layer.id) };
  }

  function current() {
    return app.documents.length ? app.activeDocument : null;
  }

  async function selectionBounds(doc) {
    function decode(raw) {
      if (!raw) return null;
      const values = ['left', 'top', 'right', 'bottom'].map(side => raw[side]?._value ?? raw[side]);
      const [left, top, right, bottom] = values;
      return values.every(Number.isFinite) && right > left && bottom > top ? { left, top, right, bottom } : null;
    }
    if (doc.selection) return decode(doc.selection.bounds);
    const [result] = await action.batchPlay([{ _obj: 'get',
      _target: [{ _property: 'selection' }, { _ref: 'document', _enum: 'ordinal', _value: 'targetEnum' }],
      _options: { dialogOptions: 'dontDisplay' } }], {});
    if (current()?.id !== doc.id) throw new Error('当前文档已切换，请重新扫描。');
    return decode(result?.selection);
  }

  function selectCommand(id, add = false) {
    return { _obj: 'select', _target: [{ _ref: 'layer', _id: id }], makeVisible: false,
      ...(add ? { selectionModifier: { _enum: 'selectionModifierType', _value: 'addToSelection' } } : {}),
      _options: { dialogOptions: 'dontDisplay' } };
  }

  async function selectLayers(docId, layers, frame) {
    async function select() {
      const doc = current();
      if (!doc || doc.id !== docId) throw new Error('当前文档已切换，请重新扫描。');
      const ids = new Set(makeFramePlan(snapshot(doc), frame).hits.map(layer => layer.id));
      if (layers.some(layer => !ids.has(layer.id))) throw new Error('框内图层已变化，请重新扫描框选。');
      const commands = layers.map((layer, index) => selectCommand(layer.id, index > 0));
      const results = await action.batchPlay(commands, {});
      if (results.some(result => result._obj === 'error')) throw new Error('Photoshop 未能选中所有图层，请重新扫描。');
      return commands.length;
    }
    return scriptContext ? select() : core.executeAsModal(select, { commandName: '选中框内图层' });
  }

  async function locateGroup(docId, groupId) {
    async function locate() {
      const doc = current();
      if (!doc || doc.id !== docId) throw new Error('请切回刚刚建组的 Photoshop 文档。');
      const group = indexLive(doc).get(groupId);
      if (!group || group.kind !== LayerKind.GROUP) throw new Error('找不到这个组，可能已撤销、删除或合并。');

      const ids = [group.id];
      for (let parent = group.parent; parent?.kind === LayerKind.GROUP; parent = parent.parent) ids.unshift(parent.id);
      let expanded = false;
      try {
        const results = await action.batchPlay(ids.map(id => ({ _obj: 'set',
          _target: { _ref: [{ _property: 'layerSectionExpanded' }, { _ref: 'layer', _id: id }] },
          to: true, _options: { dialogOptions: 'dontDisplay' } })), { continueOnError: true });
        expanded = results.length === ids.length && results.every(result => result._obj !== 'error');
      } catch (_) { /* The folder can still be selected if expansion is unavailable. */ }
      const [result] = await action.batchPlay([selectCommand(group.id)], {});
      if (result?._obj === 'error' || !Array.from(doc.activeLayers).some(layer => layer.id === group.id)) {
        throw new Error('Photoshop 未能在图层面板选中这个组。');
      }
      return { name: group.name, expanded };
    }
    return scriptContext ? locate() : core.executeAsModal(locate, { commandName: '定位新组' });
  }

  async function pixels(doc, limit, alpha) {
    const targetSize = doc.width >= doc.height ? { width: Math.min(doc.width, limit) } : { height: Math.min(doc.height, limit) };
    return imaging.getPixels({ documentID: doc.id, targetSize, colorSpace: 'RGB', componentSize: 8, applyAlpha: alpha });
  }

  async function preview(doc) {
    if (!imaging) return null;
    try {
      const image = await pixels(doc, 540, true);
      try {
        const data = await imaging.encodeImageData({ imageData: image.imageData, base64: true });
        const scale = 2 ** (image.level || 0);
        const bounds = image.sourceBounds;
        return { src: `data:image/jpeg;base64,${data}`, bounds: {
          left: bounds.left * scale, right: bounds.right * scale, top: bounds.top * scale, bottom: bounds.bottom * scale
        } };
      } finally {
        image.imageData.dispose();
      }
    } catch (error) {
      console.warn('Photoshop preview unavailable', error);
      return null;
    }
  }

  async function signature(doc) {
    const image = await pixels(doc, 1200, false);
    try {
      const data = await image.imageData.getData({ chunky: true });
      return { data: Uint8Array.from(data), dimensions: [image.level, image.imageData.width, image.imageData.height,
        image.imageData.components, image.sourceBounds.left, image.sourceBounds.top, image.sourceBounds.right, image.sourceBounds.bottom] };
    } finally {
      image.imageData.dispose();
    }
  }

  function indexLive(doc) {
    const index = new Map();
    function walk(collection) {
      for (const layer of Array.from(collection)) {
        index.set(layer.id, layer);
        if (layer.kind === LayerKind.GROUP) walk(layer.layers);
      }
    }
    walk(doc.layers);
    return index;
  }

  function renameSelection() {
    const doc = current();
    if (!doc) return null;
    const selected = new Set(Array.from(doc.activeLayers).map(layer => layer.id));
    const layers = Array.from(indexLive(doc).values())
      .filter(layer => selected.has(layer.id) && !layer.isBackgroundLayer)
      .map(layer => ({ id: layer.id, name: layer.name }));
    return { docId: doc.id, layers };
  }

  async function renameLayers(selection, rows, unique) {
    const name = '批量重命名图层';
    async function mutate(context) {
      const fresh = renameSelection();
      if (!fresh || fresh.docId !== selection.docId || !sameItems(fresh.layers.map(layer => layer.id), rows.map(row => row.id)) ||
          !sameItems(fresh.layers.map(layer => layer.name), rows.map(row => row.name))) {
        throw new Error('图层选取、顺序或名称已变化，请重新读取选中图层。');
      }

      const changes = new Map(rows.filter(row => row.nextName !== row.name).map(row => [row.id, row.nextName]));
      if (!changes.size) return 0;
      const live = indexLive(current());
      const finalCounts = new Map();
      if (unique) {
        for (const layer of live.values()) {
          const key = (changes.get(layer.id) ?? layer.name).toLowerCase();
          finalCounts.set(key, (finalCounts.get(key) ?? 0) + 1);
        }
      }
      for (const nextName of changes.values()) {
        if (!nextName.trim() || /[\u0000-\u001f\u007f]/.test(nextName)) throw new Error('图层名称需要有内容，并且不能包含换行或控制字符。');
        if (unique && finalCounts.get(nextName.toLowerCase()) > 1) throw new Error(`名称「${nextName}」已被占用，请换一个起始代号。`);
      }

      const history = await context.hostControl.suspendHistory({ documentID: fresh.docId, name });
      try {
        for (const [id, nextName] of changes) {
          const layer = live.get(id);
          layer.name = nextName;
          if (layer.name !== nextName) throw new Error(`Photoshop 未接受名称「${nextName}」。已撤回这次修改。`);
        }
        await context.hostControl.resumeHistory(history, true);
      } catch (error) {
        await context.hostControl.resumeHistory(history, false);
        throw error;
      }
      return changes.size;
    }
    return scriptContext ? mutate(scriptContext) : core.executeAsModal(mutate, { commandName: name });
  }

  function uniqueName(name, siblings, group) {
    const used = new Set(siblings.filter(layer => layer.id !== group.id).map(layer => layer.name));
    const base = name.trim().slice(0, 64) || '图层组';
    let next = base;
    for (let index = 2; used.has(next); index += 1) next = `${base} ${index}`;
    return next;
  }

  async function commit(docId, plans) {
    async function mutate(context) {
      const doc = current();
      if (!doc || doc.id !== docId) throw new Error('当前文档已切换，请重新扫描。');
      const fresh = new Map(snapshot(doc).containers.map(container => [container.parent, container.layers]));
      for (const plan of plans) {
        const layers = fresh.get(plan.parent) || [];
        if (plan.frame) {
          locateFrameGroup(layers, plan);
          continue;
        }
        const index = locateRun(layers, plan.layers);
        const blocked = clippingChain(layers);
        if (layers.slice(index, index + plan.layers.length).some(layer => !eligible(layer, blocked))) {
          throw new Error('图层状态已变化，请重新扫描。');
        }
      }
      let before = null;
      if (imaging) {
        try { before = await signature(doc); } catch (error) { console.warn('Composite check unavailable', error); }
      }
      const history = await context.hostControl.suspendHistory({ documentID: docId, name: historyName });
      const createdGroups = [];
      try {
        const live = indexLive(doc);
        for (const plan of plans) {
          const parent = plan.parent === null ? doc : live.get(plan.parent);
          const layers = Array.from(parent.layers);
          const start = layers.findIndex(layer => layer.id === plan.layers[0].id);
          const ids = new Set(plan.layers.map(layer => layer.id));
          const members = layers.filter(layer => ids.has(layer.id));
          if (start < 0 || !sameItems(members.map(layer => layer.id), plan.layers.map(layer => layer.id))) {
            throw new Error('图层顺序已变化，请重新扫描。');
          }
          const group = await doc.groupLayers(members);
          const updated = Array.from(parent.layers);
          const expected = layers.filter(layer => !ids.has(layer.id)).map(layer => layer.id);
          expected.splice(start, 0, group.id);
          if (!sameItems(updated.map(layer => layer.id), expected) ||
              !sameItems(Array.from(group.layers).map(layer => layer.id), plan.layers.map(layer => layer.id))) {
            throw new Error('Photoshop 返回的堆叠顺序有变化，已回退。');
          }
          group.name = uniqueName(plan.name, updated, group);
          createdGroups.push({ id: group.id, name: group.name });
        }
        if (before) {
          const after = await signature(doc);
          if (!sameItems(before.dimensions, after.dimensions) || !sameItems(before.data, after.data)) {
            throw new Error('检测到合成画面变化，已回退这次整理。');
          }
        }
        await context.hostControl.resumeHistory(history, true);
      } catch (error) {
        await context.hostControl.resumeHistory(history, false);
        throw error;
      }
      return { count: createdGroups.length, groups: createdGroups, verified: Boolean(before) };
    }

    return scriptContext ? mutate(scriptContext) : core.executeAsModal(mutate, { commandName: historyName });
  }

  return { current, snapshot, preview, commit, renameSelection, renameLayers,
    ...(action ? { selectionBounds, selectLayers, locateGroup } : {}) };
}

function mountOrganizer(root, host, selectionChanged) {
  const part = name => root.querySelector(`[data-part="${name}"]`);
  const canvas = part('canvas');
  const summary = part('summary');
  const groups = part('groups');
  const status = part('status');
  const apply = part('apply');
  const scanAll = part('scan');
  const scanSelection = part('selection');
  const scanFrame = part('frame');
  const selectHits = part('select-hits');
  let snapshot = null;
  let picture = null;
  let plans = [];
  let frame = null;
  let frameHits = [];
  let createdGroups = [];
  let active = -1;
  let busy = false;

  function make(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content !== undefined) element.textContent = content;
    return element;
  }

  function button(className, content, click) {
    const element = make('button', className, content);
    element.setAttribute('type', 'button');
    element.addEventListener('click', click);
    return element;
  }

  function say(message, error) {
    status.textContent = message;
    status.className = error ? 'error' : '';
  }

  function refreshActions() {
    const count = plans.filter(plan => plan.included).length;
    scanAll.disabled = busy;
    scanSelection.disabled = busy;
    scanFrame.disabled = busy;
    selectHits.style.display = frameHits.length ? 'block' : 'none';
    selectHits.disabled = busy || !frameHits.length;
    selectHits.textContent = `在图层面板选中 ${frameHits.length} 层`;
    apply.disabled = busy || !count;
    apply.textContent = count ? `应用 ${count} 个分组` : '应用所选分组';
  }

  function position(element, bounds) {
    const left = Math.max(0, bounds.left);
    const top = Math.max(0, bounds.top);
    const right = Math.min(snapshot.width, bounds.right);
    const bottom = Math.min(snapshot.height, bounds.bottom);
    if (right <= left || bottom <= top) return;
    element.style.left = `${left / snapshot.width * 100}%`;
    element.style.top = `${top / snapshot.height * 100}%`;
    element.style.width = `${(right - left) / snapshot.width * 100}%`;
    element.style.height = `${(bottom - top) / snapshot.height * 100}%`;
    canvas.appendChild(element);
  }

  function drawPreview() {
    part('preview').style.display = createdGroups.length ? 'none' : 'flex';
    if (createdGroups.length) return;
    canvas.innerHTML = '';
    canvas.style.display = snapshot ? 'block' : 'none';
    if (!snapshot) return;
    const scale = Math.min((canvas.parentNode.clientWidth - 10) / snapshot.width, 198 / snapshot.height);
    if (scale > 0) {
      canvas.style.width = `${Math.max(1, Math.round(snapshot.width * scale))}px`;
      canvas.style.height = `${Math.max(1, Math.round(snapshot.height * scale))}px`;
    }
    if (picture) {
      const image = make('img');
      image.src = picture.src;
      image.setAttribute('alt', '当前文档合成预览');
      position(image, picture.bounds);
    }
    if (frame) {
      position(make('div', 'frame-outline'), frame);
      if (!plans.length) frameHits.forEach(layer => position(make('div', 'frame-layer'), layer.bounds));
    }
    plans.forEach((plan, index) => {
      const bounds = combinedBounds(plan.layers);
      if (!bounds) return;
      const overlay = make('div', 'bounds');
      overlay.style.opacity = index === active ? '1' : '.33';
      overlay.addEventListener('click', () => { active = index; render(); });
      position(overlay, bounds);
    });
  }

  function render() {
    groups.innerHTML = '';
    refreshActions();
    drawPreview();
    for (const group of createdGroups) {
      const card = make('div', 'candidate row created-group');
      const label = make('span', 'group-label', group.name);
      card.appendChild(label);
      const locate = button('locate', '定位新组', async () => {
        if (busy) return;
        busy = true;
        locate.disabled = true;
        refreshActions();
        try {
          const result = await host.locateGroup(snapshot.id, group.id);
          group.name = result.name;
          label.textContent = group.name;
          locate.setAttribute('aria-label', `定位组 ${group.name}`);
          selectionChanged();
          say(result.expanded ? `已选中并展开「${result.name}」。` : `已在 Photoshop 图层面板选中「${result.name}」。`);
        } catch (error) { say(error.message || String(error), true); }
        finally {
          busy = false;
          locate.disabled = false;
          refreshActions();
        }
      });
      locate.setAttribute('aria-label', `定位组 ${group.name}`);
      card.appendChild(locate);
      groups.appendChild(card);
    }
    plans.forEach((plan, index) => {
      const card = make('div', index === active ? 'candidate active' : 'candidate');
      const row = make('div', 'row');
      const include = button(plan.included ? 'include included' : 'include', plan.included ? '选中' : '跳过', () => {
        plan.included = !plan.included;
        render();
      });
      include.setAttribute('aria-pressed', String(plan.included));
      row.appendChild(include);
      row.appendChild(button('details', plan.name, () => { active = active === index ? -1 : index; render(); }));
      row.appendChild(make('span', 'qty', `${plan.layers.length} 层`));
      card.appendChild(row);
      if (index === active) {
        const expanded = make('div', 'expanded');
        const name = make('input');
        name.setAttribute('type', 'text');
        name.setAttribute('aria-label', '分组名称');
        name.value = plan.name;
        name.addEventListener('input', () => { plan.name = name.value; row.querySelector('.details').textContent = name.value || '图层组'; });
        expanded.appendChild(make('label', '', '分组名称'));
        expanded.appendChild(name);
        expanded.appendChild(make('p', 'reason', plan.reason));
        plan.layers.forEach((layer, layerIndex) => {
          const member = make('div', 'member');
          member.appendChild(make('span', '', layer.name));
          if (plan.layers.length > 2 && (layerIndex === 0 || layerIndex === plan.layers.length - 1)) {
            member.appendChild(button('', '移出', () => { plan.layers.splice(layerIndex, 1); render(); }));
          }
          expanded.appendChild(member);
        });
        card.appendChild(expanded);
      }
      groups.appendChild(card);
    });
  }

  async function scan(selectedOnly, useFrame = false) {
    if (busy) return;
    busy = true;
    plans = [];
    createdGroups = [];
    frame = null;
    frameHits = [];
    picture = null;
    snapshot = null;
    summary.textContent = '正在扫描…';
    say('正在读取图层和画面。');
    render();
    try {
      const doc = await host.current();
      if (!doc) {
        part('filename').textContent = '没有打开的文档';
        summary.textContent = '请先打开一份 PSD。';
        say('打开 PSD 后再运行图层整理。');
        return;
      }
      snapshot = await host.snapshot(doc);
      part('filename').textContent = snapshot.name;
      if (useFrame) {
        frame = await host.selectionBounds(doc);
        if (!frame) {
          summary.textContent = '当前画布没有选区';
          say('按 M 用矩形选框框住区域，再点「按框选整理」。');
          return;
        }
        const result = makeFramePlan(snapshot, frame);
        frameHits = result.hits;
        plans = result.plans;
      } else {
        plans = makePlan(snapshot, selectedOnly);
      }
      active = plans.length ? 0 : -1;
      picture = await host.preview(doc);
      if (useFrame) {
        summary.textContent = `框内 ${frameHits.length} 层 · ${plans.length} 个分组`;
        const count = plans.reduce((total, plan) => total + plan.layers.length, 0);
        say(!frameHits.length ? '框内没有可独立整理的图层。可扩大选区后再试。' :
          (count < frameHits.length ? '部分命中层需要保留原叠放位置。可以仍在图层面板选中所有命中层。' : '查看建议分组后应用，或先在图层面板选中这些层。'));
        return;
      }
      const scope = selectedOnly ? '选中图层' : '整张图';
      summary.textContent = `${scope} · ${plans.length} 个建议组`;
      const noGroups = selectedOnly ? '请选中至少两个可移动、同级且堆叠相邻的可见图层。' : '可选中同级相邻图层，再点击「只整理选中层」。';
      say(plans.length ? (picture ? '点分组查看成员，应用前可改名或跳过。' : '当前文档仅显示图层位置。可改名或跳过。') : noGroups);
    } catch (error) {
      plans = [];
      frameHits = [];
      summary.textContent = '扫描未完成';
      say(error.message || String(error), true);
    } finally {
      busy = false;
      render();
      selectionChanged();
    }
  }

  scanAll.addEventListener('click', () => scan(false));
  scanSelection.addEventListener('click', () => scan(true));
  if (host.selectionBounds && host.selectLayers) {
    scanFrame.style.display = 'block';
    scanFrame.addEventListener('click', () => scan(false, true));
    selectHits.addEventListener('click', async () => {
      if (busy || !frameHits.length) return;
      busy = true;
      refreshActions();
      try {
        const count = await host.selectLayers(snapshot.id, frameHits, frame);
        selectionChanged();
        say(`已在图层面板选中 ${count} 层。`);
      } catch (error) {
        say(error.message || String(error), true);
      } finally {
        busy = false;
        refreshActions();
      }
    });
  }
  apply.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    refreshActions();
    say('正在建组并核对堆叠顺序…');
    try {
      const result = await host.commit(snapshot.id, plans.filter(plan => plan.included));
      const message = `已整理 ${result.count} 组。${result.verified ? '合成预览一致。' : '已核对堆叠顺序。'}按 Ctrl+Z 可撤销。`;
      plans = [];
      createdGroups = host.locateGroup ? result.groups || [] : [];
      frame = null;
      frameHits = [];
      summary.textContent = createdGroups.length ? `刚创建的 ${createdGroups.length} 个组` : '整理完成';
      selectionChanged();
      say(message);
    } catch (error) {
      say(error.message || String(error), true);
    } finally {
      busy = false;
      render();
    }
  });
  function updateNames(docId, rows) {
    if (snapshot?.id !== docId) return;
    const names = new Map(rows.map(row => [row.id, row.nextName]));
    for (const { layers } of snapshot.containers) {
      for (const layer of layers) {
        if (names.has(layer.id)) layer.name = names.get(layer.id);
      }
    }
    for (const group of createdGroups) {
      if (names.has(group.id)) group.name = names.get(group.id);
    }
    render();
  }

  return { scan, updateNames };
}

const resourceTypes = [
  ['btn', '按钮／图标按钮', true], ['tab', '页签', true], ['tanchuang', '弹窗'],
  ['title_di', '标题底图'], ['huadong', '滑动底图'], ['frame', '滑动条目底图'],
  ['black', '深色拉伸底图'], ['input', '输入框'], ['jindu', '进度条', true],
  ['gouxuan', '勾选框', true], ['bg', '大背景／插图'], ['icon', '非按钮图标'],
  ['diwen', '底纹／装饰'], ['title', '图片字标题'], ['img', '其他图片']
];

function standardNames(count, fields) {
  const prefix = fields.prefix.trim();
  const code = fields.code.trim();
  const type = resourceTypes.find(item => item[0] === fields.type);
  if (!/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i.test(prefix)) throw new Error('文件缩写可用字母、数字、下划线或短横线，如 wwmm。');
  if (!type || !['_', '-', '.', ''].includes(fields.separator)) throw new Error('请选择资源类型和分隔符。');
  if (code && !/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i.test(code)) throw new Error('代号可填写 02、A1 或 huitui，也可以留空。');

  const numeric = code.match(/^(.*?)([0-9]+)$/);
  const start = numeric ? Number(numeric[2]) : 1;
  if (count > 1 && !Number.isSafeInteger(start + count - 1)) throw new Error('起始编号过长，请缩短后重试。');
  const stem = `${prefix}${fields.separator}${type[0]}`;
  return Array.from({ length: count }, (_, index) => {
    const suffix = count === 1 ? code : numeric
      ? `${numeric[1]}${String(start + index).padStart(numeric[2].length, '0')}`
      : `${code}${String(index + 1).padStart(2, '0')}`;
    return `${stem}${suffix && type[2] ? fields.separator : ''}${suffix}`;
  });
}


function mountNaming(root, host, namesChanged) {
  const part = key => root.querySelector(`[data-naming="${key}"]`);
  const separatorChoices = [['_', '_ 下划线'], ['-', '- 短横线'], ['.', '. 点号'], ['', '无分隔符']];
  const freeNames = new Map();
  const fields = { separator: '_', type: 'icon' };
  const toggle = part('toggle');
  let selection;
  let mode = 'standard';
  let busy = false;
  let expanded = false;

  function element(tag, className, text) {
    const item = document.createElement(tag);
    item.className = className;
    item.textContent = text;
    return item;
  }

  function say(text, error = false) {
    part('status').textContent = text;
    part('status').className = error ? 'error' : '';
  }

  function dropdown(control, choices, field) {
    const menu = document.createElement('sp-menu');
    menu.setAttribute('slot', 'options');
    choices.forEach(([value, label]) => {
      const item = element('sp-menu-item', '', label);
      if (fields[field] === value) item.setAttribute('selected', '');
      menu.appendChild(item);
    });
    control.appendChild(menu);
    control.addEventListener('change', event => {
      const index = event.target.selectedIndex;
      if (!choices[index]) return;
      fields[field] = choices[index][0];
      render();
    });
  }

  function rowsForCurrentMode() {
    const layers = selection?.layers || [];
    if (!layers.length) return [];
    const names = mode === 'standard'
      ? standardNames(layers.length, { ...fields, prefix: part('prefix').value, code: part('code').value })
      : layers.map(layer => freeNames.get(layer.id) ?? layer.name);
    return layers.map((layer, index) => ({ ...layer, nextName: names[index] }));
  }

  function updateApply(rows) {
    const changedCount = rows.filter(row => row.nextName !== row.name).length;
    part('apply').disabled = busy || !changedCount || rows.some(row => !row.nextName.trim());
    part('apply').textContent = changedCount ? `应用 ${changedCount} 个名称` : '应用命名';
  }

  function render() {
    part('fields').style.display = mode === 'standard' ? 'block' : 'none';
    const list = part('rows');
    list.innerHTML = '';
    const layers = selection?.layers || [];
    part('count').textContent = layers.length ? `已读取 ${layers.length} 层` : '未读取图层';
    part('example').textContent = mode === 'standard' ? '名称预览 · wwmm_icon02' : '逐层填写新名称';
    let rows = [];
    try { rows = rowsForCurrentMode(); }
    catch (error) {
      if (part('prefix').value.trim()) say(error.message, true);
    }
    updateApply(rows);
    layers.forEach((layer, index) => {
      const row = element('div', 'rename-row', '');
      row.appendChild(element('div', 'old-name', layer.name));
      if (mode === 'free') {
        const input = document.createElement('input');
        input.setAttribute('type', 'text');
        input.setAttribute('aria-label', `修改图层 ${layer.name} 的名称`);
        input.value = rows[index].nextName;
        input.addEventListener('input', () => {
          freeNames.set(layer.id, input.value);
          updateApply(rowsForCurrentMode());
        });
        row.appendChild(input);
      } else {
        row.appendChild(element('div', 'new-name', rows[index]?.nextName || '填写规范命名信息'));
      }
      list.appendChild(row);
    });
  }

  function loadSelection(preserveDraft = false) {
    if (busy) return;
    try {
      const fresh = host.renameSelection();
      const previousLayers = selection?.layers || [];
      const nextLayers = fresh?.layers || [];
      if (preserveDraft && selection !== undefined && fresh?.docId === selection?.docId &&
          previousLayers.length === nextLayers.length &&
          previousLayers.every((layer, index) => layer.id === nextLayers[index].id && layer.name === nextLayers[index].name)) return;
      selection = fresh;
      freeNames.clear();
      say(selection?.layers.length ? '按图层面板从上到下预览。' : '先在 Photoshop 的图层面板中选中要改名的图层。');
      render();
    } catch (error) {
      selection = undefined;
      freeNames.clear();
      say(error.message, true);
      render();
    }
  }

  function refreshSelection() {
    if (expanded) loadSelection(true);
  }

  function switchMode(next) {
    if (busy) return;
    mode = next;
    for (const key of ['standard', 'free']) {
      part(key).className = key === mode ? 'chosen' : '';
      part(key).setAttribute('aria-pressed', String(key === mode));
    }
    say(next === 'standard' ? '编号按图层面板从上到下递增。' : '原名已填入，直接修改你想改的那一层。');
    render();
  }

  dropdown(part('separator'), separatorChoices, 'separator');
  dropdown(part('kind'), resourceTypes.map(([type, label]) => [type, `${type} · ${label}`]), 'type');
  for (const key of ['prefix', 'code']) part(key).addEventListener('input', () => { say('应用前可检查名称预览。'); render(); });
  part('reload').addEventListener('click', () => loadSelection());
  part('standard').addEventListener('click', () => switchMode('standard'));
  part('free').addEventListener('click', () => switchMode('free'));
  toggle.addEventListener('click', () => {
    expanded = !expanded;
    toggle.setAttribute('aria-expanded', String(expanded));
    part('content').style.display = expanded ? 'block' : 'none';
    part('indicator').textContent = expanded ? '收起' : '展开';
    refreshSelection();
  });
  part('apply').addEventListener('click', async () => {
    if (busy || !selection) return;
    busy = true;
    part('apply').disabled = true;
    part('reload').disabled = true;
    try {
      const rows = rowsForCurrentMode();
      const result = await host.renameLayers(selection, rows, mode === 'standard');
      if (result) namesChanged(selection.docId, rows);
      loadUpdated(result);
    } catch (error) { say(error.message, true); }
    finally { busy = false; part('reload').disabled = false; render(); }
  });

  function loadUpdated(result) {
    selection = host.renameSelection();
    freeNames.clear();
    say(`已修改 ${result} 个名称。可用 Ctrl+Z 撤销整批命名。`);
  }

  return { refreshSelection };
}

const { entrypoints } = require('uxp');
let mountedRoot;
entrypoints.setup({ panels: { layerOrganizer: {
  show() {
    const root = document.getElementById('organizer-root');
    if (!root || root === mountedRoot) return;
    const host = createPhotoshopHost(require('photoshop'));
    const organizer = mountOrganizer(root, host, () => naming.refreshSelection());
    const naming = mountNaming(root, host, organizer.updateNames);
    mountedRoot = root;
    organizer.scan(false);
  }
} } });
