// Removes the background of a product photo in the browser, before it is uploaded.
// The model (ISNet, general-use, Apache-2.0) and ONNX Runtime are served from this site,
// downloaded once and then kept by the browser cache.
const MODEL_URL = '/loja/modelos/isnet-general-use-uint8.onnx';
const ORT_URL = '/loja/ort/ort.wasm.min.mjs';
const SIZE = 1024;
// Final photo: 4:5 portrait, product centered and filling 84% of the frame.
const OUT_WIDTH = 1200;
const OUT_HEIGHT = 1500;
const FILL = 0.84;

let sessionPromise;
function session() {
  sessionPromise ??= (async () => {
    const ort = await import(ORT_URL);
    ort.env.wasm.wasmPaths = '/loja/ort/';
    // Several threads need a cross-origin isolated page; one thread works everywhere.
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    const created = await ort.InferenceSession.create(MODEL_URL, {executionProviders:['wasm'], graphOptimizationLevel:'all'});
    return {ort, session:created};
  })();
  sessionPromise.catch(() => { sessionPromise = undefined; });
  return sessionPromise;
}

// Start downloading the model early, for example when the product editor opens.
export function warmUp() {
  session().catch(() => {});
}

function canvas(width, height) {
  const node = document.createElement('canvas');
  node.width = width;
  node.height = height;
  return node;
}

async function predictMask(bitmap) {
  const {ort, session:model} = await session();
  const input = canvas(SIZE, SIZE);
  const context = input.getContext('2d', {willReadFrequently:true});
  context.drawImage(bitmap, 0, 0, SIZE, SIZE);
  const {data} = context.getImageData(0, 0, SIZE, SIZE);
  const plane = SIZE * SIZE;
  const tensor = new Float32Array(3 * plane);
  const mean = [0.485, 0.456, 0.406];
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) tensor[c * plane + i] = data[i * 4 + c] / 255 - mean[c];
  }
  const feeds = {[model.inputNames[0]]: new ort.Tensor('float32', tensor, [1, 3, SIZE, SIZE])};
  const result = await model.run(feeds, [model.outputNames[0]]);
  const output = result[model.outputNames[0]].data;
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < plane; i++) {
    if (output[i] < min) min = output[i];
    if (output[i] > max) max = output[i];
  }
  const mask = new Uint8ClampedArray(plane);
  const range = max - min || 1;
  for (let i = 0; i < plane; i++) {
    const value = Math.round((output[i] - min) / range * 255);
    // Drop faint haze and make the solid part fully opaque.
    mask[i] = value < 20 ? 0 : value > 235 ? 255 : value;
  }
  return keepMainParts(mask);
}

// Keep the product and the pieces about its size; erase small specks around it.
function keepMainParts(mask) {
  const labels = new Int32Array(mask.length);
  const sizes = [0];
  const stack = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] <= 128 || labels[start]) continue;
    const label = sizes.length;
    let size = 0;
    labels[start] = label;
    stack.push(start);
    while (stack.length) {
      const index = stack.pop();
      size++;
      const x = index % SIZE;
      for (const next of [index - SIZE, index + SIZE, x > 0 ? index - 1 : -1, x < SIZE - 1 ? index + 1 : -1]) {
        if (next >= 0 && next < mask.length && !labels[next] && mask[next] > 128) {
          labels[next] = label;
          stack.push(next);
        }
      }
    }
    sizes.push(size);
  }
  const largest = Math.max(0, ...sizes);
  if (sizes.length <= 2) return mask;
  const keep = sizes.map(size => size >= largest * 0.08);
  // Soft edges next to a kept part stay; everything else that belongs to a removed part goes.
  const radius = 3;
  const near = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!labels[i] || !keep[labels[i]]) continue;
    const x = i % SIZE, y = (i / SIZE) | 0;
    for (let dy = -radius; dy <= radius; dy++) {
      const row = y + dy;
      if (row < 0 || row >= SIZE) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const column = x + dx;
        if (column >= 0 && column < SIZE) near[row * SIZE + column] = 1;
      }
    }
  }
  for (let i = 0; i < mask.length; i++) if (!near[i]) mask[i] = 0;
  return mask;
}

function encode(node) {
  // WebP keeps transparency and stays small. Browsers that cannot write WebP (older Safari)
  // return PNG instead, which is larger, so the photo is made smaller for them.
  const webp = node.toDataURL('image/webp', 0.9);
  if (webp.startsWith('data:image/webp')) return webp;
  const smaller = canvas(Math.round(node.width * 0.8), Math.round(node.height * 0.8));
  smaller.getContext('2d').drawImage(node, 0, 0, smaller.width, smaller.height);
  return smaller.toDataURL('image/png');
}

// Returns a data URL of the product on a transparent background, centered in a 4:5 frame.
export async function removeBackground(file) {
  const bitmap = await createImageBitmap(file, {imageOrientation:'from-image'});
  try {
    const mask = await predictMask(bitmap);
    // Scale the mask back to the photo, at most 2400 pixels on the long side.
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const maskCanvas = canvas(SIZE, SIZE);
    const maskImage = new ImageData(SIZE, SIZE);
    for (let i = 0; i < mask.length; i++) {
      maskImage.data[i * 4 + 3] = mask[i];
    }
    maskCanvas.getContext('2d').putImageData(maskImage, 0, 0);

    const cut = canvas(width, height);
    const context = cut.getContext('2d', {willReadFrequently:true});
    context.drawImage(bitmap, 0, 0, width, height);
    context.globalCompositeOperation = 'destination-in';
    context.imageSmoothingQuality = 'high';
    context.drawImage(maskCanvas, 0, 0, width, height);

    // Bounding box of the product.
    const alpha = context.getImageData(0, 0, width, height).data;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (alpha[(y * width + x) * 4 + 3] > 128) {
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          if (y > bottom) bottom = y;
        }
      }
    }
    if (right < 0) throw new Error('Nenhum produto encontrado na foto.');
    const boxWidth = right - left + 1;
    const boxHeight = bottom - top + 1;
    const fit = Math.min(OUT_WIDTH * FILL / boxWidth, OUT_HEIGHT * FILL / boxHeight);
    const drawWidth = Math.round(boxWidth * fit);
    const drawHeight = Math.round(boxHeight * fit);

    const output = canvas(OUT_WIDTH, OUT_HEIGHT);
    const out = output.getContext('2d');
    out.imageSmoothingQuality = 'high';
    // A touch more contrast and crispness, like the photos already on the site.
    if ('filter' in out) out.filter = 'contrast(1.06) saturate(1.03)';
    out.drawImage(cut, left, top, boxWidth, boxHeight, Math.round((OUT_WIDTH - drawWidth) / 2), Math.round((OUT_HEIGHT - drawHeight) / 2), drawWidth, drawHeight);
    return encode(output);
  } finally {
    bitmap.close();
  }
}
