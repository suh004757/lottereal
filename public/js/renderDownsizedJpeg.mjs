import { readImageDimensions, getOrientedDimensions } from './adminIntakeImageDimensions.mjs';

const LEGACY_SOURCE_BYTES = 20 * 1024 * 1024;

export async function renderDownsizedJpeg(file, maxDimension, quality) {
  const bitmap = await loadBitmap(file, maxDimension);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  return new Promise((resolve, reject) => {
    canvas.toBlob((value) => value ? resolve(value) : reject(new Error('사진을 변환하지 못했습니다.')), 'image/jpeg', quality);
  });
}

async function loadBitmap(file, maxDimension) {
  const sourceDimensions = await readImageDimensions(file);
  const dimensions = getOrientedDimensions(sourceDimensions);
  const scale = Math.min(1, maxDimension / Math.max(dimensions.width, dimensions.height));
  const resizeWidth = Math.max(1, Math.round(dimensions.width * scale));
  const resizeHeight = Math.max(1, Math.round(dimensions.height * scale));
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file, {
      resizeWidth,
      resizeHeight,
      resizeQuality: 'high',
      imageOrientation: 'from-image'
    });
  }
  if (file.size > LEGACY_SOURCE_BYTES) {
    throw new Error('대형 사진을 안전하게 줄이려면 최신 브라우저가 필요합니다.');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('사진을 읽지 못했습니다.'));
      element.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
