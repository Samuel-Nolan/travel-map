const DEFAULT_MAX_EDGE = 1600;
const DEFAULT_QUALITY = 0.8;

function dataUrlToBlob(dataUrl: string): Blob {
  const commaAt = dataUrl.indexOf(',');
  const meta = dataUrl.slice(0, commaAt);
  const base64 = dataUrl.slice(commaAt + 1);
  const mime = meta.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * 把手机原图压到长边 1600px / JPEG 0.8，控制上传体积与磁盘占用。
 * 已经达标且本身是 JPEG 的图原样返回，避免二次有损编码。
 */
export async function compressImageFile(
  file: File,
  maxEdge: number = DEFAULT_MAX_EDGE,
  quality: number = DEFAULT_QUALITY
): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();

    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && file.type === 'image/jpeg') return file;

    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前浏览器不支持图片压缩');

    // PNG 透明底转 JPEG 会变黑，先铺白底
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    return dataUrlToBlob(canvas.toDataURL('image/jpeg', quality));
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('当前浏览器')) throw err;
    throw new Error('图片处理失败，请换一张试试');
  } finally {
    URL.revokeObjectURL(url);
  }
}
