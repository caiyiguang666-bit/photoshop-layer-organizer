function rectArea(rect) {
  return rect ? Math.max(0, rect.right - rect.left) * Math.max(0, rect.bottom - rect.top) : 0;
}

function overlap(a, b) {
  if (!a || !b) return 0;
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
  const label = (layers.find(layer => layer.label) || {}).label;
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

function frameBounds(layer) {
  return rectArea(layer.effectBounds) ? layer.effectBounds : layer.bounds;
}

function frameHitsFor(snapshot, frame) {
  // Selection follows the bounds of each content layer, including hidden and clipped layers.
  // An unlocked folder is traversed, not selected as a single large rectangle.
  return snapshot.rows.filter(layer => !layer.group && !layer.inherited && overlap(frameBounds(layer), frame) > 0);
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
  const hits = frameHitsFor(snapshot, frame);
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

function createPhotoshopHost(photoshop) {
  let imaging;
  try { imaging = photoshop.imaging; } catch (_) { /* Optional on older hosts. */ }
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

  return require('./actions.js')(photoshop, {preview, signature: async doc => {
    if (!imaging || !imaging.getPixels) return null;
    try { return await signature(doc); } catch (_) { return null; }
  }, sameItems, frameHitsFor, locateFrameGroup, locateRun, clippingChain, eligible});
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
  let review = [];
  let pickerOpen = false;
  let picked = new Set();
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
    part('pick').disabled = busy;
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
      if (!plans.length) frameHits.forEach(layer => position(make('div', 'frame-layer'), frameBounds(layer)));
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

  function showChecks(panel, rows, checked, onChange) {
    for (const layer of rows) {
      const row = make('div','row');
      row.style.paddingLeft = String(4 + Math.min(layer.depth,8) * 8) + 'px';
      const box = make('input');
      box.setAttribute('type','checkbox');
      box.setAttribute('aria-label',layer.path);
      box.disabled = busy || layer.locked || layer.background;
      box.checked = !box.disabled && checked(layer);
      box.addEventListener('change', () => onChange(layer,box.checked));
      row.appendChild(box);
      row.appendChild(make('span','group-label',layer.name));
      if (layer.group) row.appendChild(folderLock(layer));
      panel.appendChild(row);
    }
  }
  async function runExtra(work) {
    if (busy) return;
    busy = true; render();
    try { await work(); }
    catch (error) { say(error.message || String(error),true); }
    finally { busy=false; render(); }
  }
  function folderLock(row) {
    const locked = !!(row.fullyLocked || row.locked);
    const title = locked ? '解锁文件夹' : '锁定文件夹';
    const control = button('folder-lock',locked ? '🔒' : '🔓', () => runExtra(async () => {
      await host.setLock(snapshot.id,row.id,!locked);
      const fresh = await host.snapshot(await host.current());
      if (fresh.id !== snapshot.id) throw new Error('请重新扫描当前文档。');
      snapshot=fresh;
      plans=[]; frameHits=[]; review=[];
      for (const member of fresh.rows) if (member.locked) picked.delete(member.id);
      const created=createdGroups.find(g=>g.id===row.id);
      if (created) created.locked=!locked;
      selectionChanged(); say(locked ? '已解锁文件夹。' : '已锁定文件夹及其子层。');
    }));
    control.setAttribute('aria-label',title+' '+row.name);
    control.setAttribute('title',title);
    control.disabled=busy || row.inherited || (row.selfLocked && !row.fullyLocked);
    return control;
  }
  function renderExtras() {
    const picker=part('picker'), empty=part('empty');
    picker.innerHTML=''; empty.innerHTML='';
    picker.style.display=pickerOpen ? 'block' : 'none';
    empty.style.display=review.length ? 'block' : 'none';
    if (pickerOpen && snapshot) {
      const allowed=snapshot.rows.filter(r=>!r.locked && !r.background);
      const all=allowed.length>0 && allowed.every(r=>picked.has(r.id));
      const toggle=button('',all ? '取消全选' : '全选',()=>{
        picked=new Set(all ? [] : allowed.map(r=>r.id)); render();
      });
      toggle.disabled=busy; picker.appendChild(toggle);
      showChecks(picker,snapshot.rows,r=>picked.has(r.id),(r,on)=>{
        if(on) picked.add(r.id); else picked.delete(r.id);
        render();
      });
      const applyPick=button('primary','在 Photoshop 中选中 '+picked.size+' 层',()=>runExtra(async()=>{
        const n=await host.pick(snapshot.id,Array.from(picked));
        const fresh=await host.snapshot(await host.current());
        if (fresh.id!==snapshot.id) throw new Error('请重新扫描当前文档。');
        snapshot=fresh; pickerOpen=false; plans=[]; frameHits=[]; createdGroups=[];
        review=fresh.rows.filter(r=>r.empty && picked.has(r.id)).map(r=>({...r,chosen:true}));
        selectionChanged(); say('已选中 '+n+' 层。');
      }));
      applyPick.disabled=busy || !picked.size; picker.appendChild(applyPick);
    }
    if (review.length) {
      empty.appendChild(make('p','','发现 '+review.length+' 个空白像素层，要删除吗？'));
      showChecks(empty,review,r=>r.chosen,(r,on)=>{r.chosen=on;render();});
      const keep=button('','保留',()=>{review=[];render();});
      const del=button('','删除勾选的空白层',()=>runExtra(async()=>{
        const n=await host.deleteEmpty(snapshot.id,review.filter(r=>r.chosen));
        review=[]; plans=[]; frameHits=[]; pickerOpen=false; createdGroups=[];
        selectionChanged(); say('已删除 '+n+' 个空白层。Ctrl+Z 可撤销。');
      }));
      keep.disabled=busy; del.disabled=busy || !review.some(r=>r.chosen);
      empty.appendChild(keep); empty.appendChild(del);
    }
  }
  part('pick').addEventListener('click',()=>runExtra(async()=>{
    if (pickerOpen) {pickerOpen=false; return;}
    const doc=await host.current(); if(!doc) throw new Error('请先打开 PSD。');
    snapshot=await host.snapshot(doc); plans=[]; frameHits=[]; frame=null; picture=null; createdGroups=[]; review=[];
    part('filename').textContent=snapshot.name;
    picked=new Set(snapshot.rows.filter(r=>!r.locked && !r.background).map(r=>r.id));
    pickerOpen=true; summary.textContent='多选图层'; say('默认全选可选图层，取消勾选即可筛选。');
  }));
  function render() {
    renderExtras();
    groups.innerHTML = '';
    refreshActions();
    drawPreview();
    for (const group of createdGroups) {
      const card = make('div', 'candidate row created-group');
      const label = make('span', 'group-label', group.name);
      card.appendChild(label);
      card.appendChild(folderLock(group));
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
      locate.disabled = busy || group.locked;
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
        const lock=button('folder-lock',plan.locked ? '🔒' : '🔓',()=>{plan.locked=!plan.locked;render();});
        lock.setAttribute('aria-label','建组后锁定');
        lock.setAttribute('aria-pressed',String(!!plan.locked));
        expanded.appendChild(lock);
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
    review = []; pickerOpen = false;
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
      if (!useFrame) review = snapshot.rows.filter(r=>r.empty && (!selectedOnly || snapshot.selected.includes(r.id))).map(r=>({...r,chosen:true}));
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
        say(frameHits.length ? '可一次选中所有与选框相交的图层。' : '选框内未找到有范围的图层，请检查选框位置和文件夹锁。');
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
        const result = await host.selectLayers(snapshot.id);
        const changed = !sameItems(frameHits.map(layer => layer.id), result.hits.map(layer => layer.id)) ||
          ['left','top','right','bottom'].some(side => frame[side] !== result.frame[side]);
        snapshot = result.snapshot;
        frame = result.frame;
        frameHits = result.hits;
        if (changed) {
          plans = makeFramePlan(snapshot,frame).plans;
          active = plans.length ? 0 : -1;
          render();
        }
        summary.textContent = '框内 ' + frameHits.length + ' 层 · ' + plans.length + ' 个分组';
        const count = frameHits.length;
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
    if ((snapshot || {}).id !== docId) return;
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


function mountNaming(root, host, namesChanged, lockChanged) {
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
    const layers = (selection || {}).layers || [];
    if (!layers.length) return [];
    const names = mode === 'standard'
      ? standardNames(layers.length, { ...fields, prefix: part('prefix').value, code: part('code').value })
      : layers.map(layer => freeNames.has(layer.id) ? freeNames.get(layer.id) : layer.name);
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
    const layers = (selection || {}).layers || [];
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
      const oldName = element('div', 'old-name', layer.name);
      if (layer.group) {
        const lock = element('button','folder-lock','🔓');
        lock.setAttribute('aria-label','锁定文件夹 '+layer.name);
        lock.addEventListener('click',async () => {
          if (busy) return;
          busy=true; lock.disabled=true;
          try { await host.setLock(selection.docId,layer.id,true); await lockChanged(); }
          catch (error) { say(error.message,true); }
          finally { busy=false; await loadSelection(); }
        });
        oldName.appendChild(lock);
      }
      row.appendChild(oldName);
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
        row.appendChild(element('div', 'new-name', (rows[index] || {}).nextName || '填写规范命名信息'));
      }
      list.appendChild(row);
    });
  }

  let readGeneration = 0;
  async function loadSelection(preserveDraft = false) {
    if (busy) return;
    try {
      const generation = ++readGeneration;
      const fresh = await host.renameSelection();
      if (generation !== readGeneration || busy) return;
      const previousLayers = (selection || {}).layers || [];
      const nextLayers = (fresh || {}).layers || [];
      if (preserveDraft && selection !== undefined && (fresh || {}).docId === (selection || {}).docId &&
          previousLayers.length === nextLayers.length &&
          previousLayers.every((layer, index) => layer.id === nextLayers[index].id && layer.name === nextLayers[index].name)) return;
      selection = fresh;
      freeNames.clear();
      say(selection && selection.layers.length ? '按图层面板从上到下预览。' : '先在 Photoshop 的图层面板中选中要改名的图层。');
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
      await loadUpdated(result);
    } catch (error) { say(error.message, true); }
    finally { busy = false; part('reload').disabled = false; render(); }
  });

  async function loadUpdated(result) {
    selection = await host.renameSelection();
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
    const naming = mountNaming(root, host, organizer.updateNames, () => organizer.scan(false));
    mountedRoot = root;
    organizer.scan(false);
  }
} } });
