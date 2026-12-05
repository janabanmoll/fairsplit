const MAX_IMAGE_BYTES = 900 * 1024;
const MAX_DIMENSION = 1600;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => resolve({ image, url });
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image format could not be opened. Choose a JPEG, PNG, or WebP image.'));
    };
    image.src = url;
  });
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the compressed receipt image'));
    reader.readAsDataURL(blob);
  });
}

export async function compressReceiptImage(file) {
  if (!file?.type.startsWith('image/')) throw new Error('Choose an image file for the receipt');

  let source;
  let cleanup;
  if (typeof createImageBitmap === 'function') {
    try {
      source = await createImageBitmap(file);
      cleanup = () => source.close();
    } catch {
      const loaded = await loadImage(file);
      source = loaded.image;
      cleanup = () => URL.revokeObjectURL(loaded.url);
    }
  } else {
    const loaded = await loadImage(file);
    source = loaded.image;
    cleanup = () => URL.revokeObjectURL(loaded.url);
  }

  try {
    const scale = Math.min(1, MAX_DIMENSION / Math.max(source.width, source.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not prepare the receipt image');
    context.drawImage(source, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.82, 0.72, 0.62, 0.52, 0.42]) {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!blob) throw new Error('Could not compress the receipt image');
      if (blob.size <= MAX_IMAGE_BYTES) {
        return (await readAsDataUrl(blob)).split(',')[1];
      }
    }
    throw new Error('Receipt image is still too large after compression. Choose a smaller image.');
  } finally {
    cleanup();
  }
}
