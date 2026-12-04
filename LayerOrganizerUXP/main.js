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

const { entrypoints } = require('uxp');
let panel;
entrypoints.setup({panels:{layerOrganizer:{
  show() {
    if (!panel) panel = require('./panel.js')(createPhotoshopHost(require('photoshop')));
    panel.show();
  },
  hide() { if (panel) panel.hide(); }
}}});
