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
  }});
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


const { entrypoints } = require('uxp');
let panel;
entrypoints.setup({panels:{layerOrganizer:{
  show() {
    if (!panel) panel = require('./panel.js')(createPhotoshopHost(require('photoshop')),resourceTypes,standardNames);
    panel.show();
  },
  hide() { if (panel) panel.hide(); }
}}});
