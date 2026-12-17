import { readingFromLabel, text } from './scan-domain.mjs';
import { barcodeStatus, dynamicSizeKey, labelPrice, productTypes } from './size-runs.mjs';

const maxOriginal = 30 * 1024 * 1024;
const maxEvidence = 2_000_000;
const engineUrl = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

export const canvasBlob = (canvas, quality = .86) => new Promise((resolve, reject) =>
  canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('No se pudo preparar la foto.')), 'image/jpeg', quality));

export async function sha256(blob) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function jpegEvidence(blob) {
  if (!blob || blob.size < 4 || blob.size > maxEvidence || blob.type !== 'image/jpeg') return false;
  const start = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
  const end = new Uint8Array(await blob.slice(-2).arrayBuffer());
  return start[0] === 255 && start[1] === 216 && start[2] === 255 && end[0] === 255 && end[1] === 217;
}

function imageDifferenceHash(bitmap) {
  const canvas = document.createElement('canvas');
  canvas.width = 9;
  canvas.height = 8;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, 9, 8);
  const rgba = context.getImageData(0, 0, 9, 8).data;
  const gray = pixel => rgba[pixel * 4] * 299 + rgba[pixel * 4 + 1] * 587 + rgba[pixel * 4 + 2] * 114;
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) bits = (bits << 1n) | (gray(y * 9 + x) > gray(y * 9 + x + 1) ? 1n : 0n);
  }
  return bits.toString(16).padStart(16, '0');
}

export function similarFingerprint(first, second, limit = 6) {
  if (![first, second].every(hash => typeof hash === 'string' && /^[0-9a-f]{16}$/.test(hash))) return false;
  let difference = BigInt('0x' + first) ^ BigInt('0x' + second);
  for (let distance = 0; difference; distance++) {
    if (distance >= limit) return false;
    difference &= difference - 1n;
  }
  return true;
}

export async function prepareEvidence(file) {
  if (!file.size || file.size > maxOriginal) throw Error('Selecciona una imagen de hasta 30 MB.');
  const fingerprint = await sha256(file);
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let blob = await canvasBlob(canvas);
    for (const quality of [.74, .62, .50]) {
      if (blob.size <= maxEvidence) break;
      blob = await canvasBlob(canvas, quality);
    }
    if (blob.size > maxEvidence) throw Error('La foto supera el límite para evidencia.');
    return { blob, fingerprint, evidenceHash: await sha256(blob), perceptual: imageDifferenceHash(bitmap) };
  } finally {
    bitmap.close();
  }
}

const asDataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

// OCR works on the oriented image. Resolve concatenation only at a recognizable finish boundary.
const finish = /(?:^|\s)(TEXTIL|SINT[EÉ]TICO|PIEL|MEZCLILLA|GAMUZA|CHAROL)(\S*)/i;
const printedCode = /^(?:C[ÓO]DIGO(?: DE BARRAS)?\s*[:#]?\s*)?(\d{8}|\d{12,14})$/i;

function literalLabel(value) {
  const lines = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const first = lines[0] || '';
  const fieldLine = /^(?:TALLA|MARCA|PRECIO|CORRIDA|COLOR|ACABADO|C[ÓO]DIGO)\b/i;
  const heading = fieldLine.test(first) ? null : first.match(/^([A-Z0-9]+(?:-[A-Z0-9]+)*)\s+(.+)$/i);
  const tail = heading?.[2] || '';
  const material = tail.match(finish);
  const fields = heading ? lines.slice(1) : lines;
  const priceLine = fields.find(line => line.startsWith('$'));
  const sizeLine = fields.map(line => line.match(/^(?:TALLA\s*[:#]?\s*)?(\d{1,6}(?:[.,]\d{1,3})?|\d{1,3}x\d{1,3}|(?:[2-9])?X{0,4}[SL]|M|UNITALLA)$/i)?.[1]).find(Boolean);
  const barcode = fields.map(line => line.match(printedCode)?.[1]).find(Boolean);
  const explicitType = fields.find(line => Object.hasOwn(productTypes, line.toLowerCase()));
  const clothingLayout = material?.[1].toUpperCase() === 'TEXTIL' && !/\d/.test(heading[1]) && sizeLine;
  const type = explicitType?.toLowerCase() || (clothingLayout ? 'ropa' : '');
  const unresolved = material?.[2] || '';
  return {
    style: heading?.[1] || '', color: (material ? tail.slice(0, material.index) : tail).trim(),
    material: material?.[1] || '', unresolved, brandCandidate: /^O[A-Z]{2,8}$/.test(unresolved) ? unresolved.slice(1) : '',
    size: sizeLine || '', barcode: barcode || '', productType: type, explicitType: Boolean(explicitType), price: labelPrice(priceLine),
  };
}

export function localLabels(rawText) {
  const labels = [];
  const lines = rawText.split(/\r?\n/);
  const heading = /^\s*((?:[A-Z]{1,8}[- ]?\d{2,8}[A-Z]?|\d{5,8}[A-Z]?|(?:GO)?UNGOLD))\b[ \t]+(.+)$/i;
  const sections = [];
  let section;
  for (const line of lines) {
    if (!printedCode.test(line.trim()) && (heading.test(line) || (
      /^[A-Z][A-Z0-9-]+\s+\S+\s+/.test(line.trim()) && finish.test(line) && !/^C[ÓO]DIGO/i.test(line)))) {
      section = [line]; sections.push(section);
    } else if (section) section.push(line);
  }
  for (const lines of sections.slice(0, 40)) {
    const exact = literalLabel(lines.join('\n'));
    const legacy = lines[0].match(heading);
    if (legacy && !exact.productType && !exact.material) {
      exact.style = legacy[1]; exact.color = legacy[2].trim();
    }
    labels.push({ ...exact, labelText: lines.join('\n') });
  }
  return labels;
}

async function decodeBarcodes(blob) {
  if (!globalThis.BarcodeDetector) return [];
  let image;
  try {
    image = await createImageBitmap(blob);
    return await new globalThis.BarcodeDetector().detect(image);
  } catch { return []; }
  finally { image?.close(); }
}

// Normalize small angular and shear distortion for a single detected label.
async function orientedAnalysis(blob, detected) {
  const points = detected.length === 1 && detected[0].cornerPoints;
  if (!points || points.length !== 4 || !points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) return blob;
  const [tl, tr, br, bl] = points;
  const horizontal = [tr.x - tl.x + br.x - bl.x, tr.y - tl.y + br.y - bl.y];
  const vertical = [bl.x - tl.x + br.x - tr.x, bl.y - tl.y + br.y - tr.y];
  const width = Math.hypot(...horizontal);
  const height = Math.hypot(...vertical);
  if (width < 40 || height < 20) return blob;
  const [ux, uy] = horizontal.map(value => value / width);
  const [vx, vy] = vertical.map(value => value / height);
  const determinant = ux * vy - uy * vx;
  if (determinant < .85 || ux < .85 || vy < .85 || Math.max(Math.abs(uy), Math.abs(vx)) < .025) return blob;
  let image;
  try {
    image = await createImageBitmap(blob);
    const [a,b,c,d] = [vy,-uy,-vx,ux].map(value => value / determinant);
    const xs = [0, a * image.width, c * image.height, a * image.width + c * image.height];
    const ys = [0, b * image.width, d * image.height, b * image.width + d * image.height];
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(Math.max(...xs) - left);
    canvas.height = Math.ceil(Math.max(...ys) - top);
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.setTransform(a, b, c, d, -left, -top);
    context.drawImage(image, 0, 0);
    const corrected = await canvasBlob(canvas);
    return corrected.size <= maxEvidence ? corrected : blob;
  } catch { return blob; }
  finally { image?.close(); }
}

export function interpretedLabel(label, transcript, symbols, single = true) {
  const literal = literalLabel(label.labelText || (single ? transcript : ''));
  const unresolved = label.unresolved || literal.unresolved;
  const runHint = label.runHint || (label.labelText || (single ? transcript : '')).match(/(?:^|\n)\s*CORRIDA\s*[:#]\s*([^\r\n]+)/i)?.[1] || '';
  const brand = unresolved ? '' : label.brand;
  const garmentSize = literal.productType === 'ropa' && (Number(literal.size.replace(',', '.')) > 32 || /[A-Z]/i.test(literal.size));
  const preferLiteral = literal.explicitType || (label.productType === 'calzado' && garmentSize);
  const type = preferLiteral ? literal.productType : label.productType || literal.productType;
  const printed = String(label.barcode || literal.barcode || '').trim();
  const decoded = symbols.find(symbol => symbol.rawValue === printed) || (single && symbols.length === 1 ? symbols[0] : null);
  const mismatch = Boolean(decoded && printed && decoded.rawValue !== printed);
  const barcode = printed || decoded?.rawValue || '';
  const value = { ...label, style: label.style || literal.style, color: label.color || literal.color,
    size: label.size || literal.size, material: label.material || literal.material, productType: type,
    price: labelPrice(label.price) || literal.price, brand, runHint, currency: 'MXN', unresolved,
    brandCandidate: literal.brandCandidate || (unresolved ? label.brand : ''),
    barcode, barcodeFormat: decoded?.format || '', barcodeWarning: mismatch ? 'mismatch' : barcodeStatus(barcode, decoded?.format),
    decodedBarcode: decoded?.rawValue || '' };
  if (type && type !== 'calzado') value.size = dynamicSizeKey(value.size) ? value.size : label.size || '';
  const provenance = {};
  for (const field of ['style', 'color', 'size', 'material', 'productType', 'price', 'brand', 'barcode']) {
    if (!value[field]) continue;
    const source = field === 'productType' ? 'inferred' : field === 'barcode' && decoded && !mismatch ? 'decoded' : 'ocr';
    const confidence = source === 'decoded' ? .99 : source === 'inferred' ? .55 : label.fieldConfidence?.[field] ?? label.confidence ?? .6;
    provenance[field] = { source, confidence };
  }
  return readingFromLabel({ ...value, provenance });
}

function localEngine() {
  if (globalThis.Tesseract) return Promise.resolve(globalThis.Tesseract);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => { script.remove(); reject(Error('El OCR local necesita sus recursos de idioma.')); };
    const timer = setTimeout(fail, 10_000);
    script.src = engineUrl;
    script.onload = () => { clearTimeout(timer); resolve(globalThis.Tesseract); };
    script.onerror = () => { clearTimeout(timer); fail(); };
    document.head.append(script);
  });
}

function waitForPace(delay, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
    function abort() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function recognitionService({ remote, isOnline = () => navigator.onLine, fetcher = fetch, authorize, diagnostics } = {}) {
  let workerPromise;
  let nextVisionRequest = 0;
  const local = async blob => {
    if (!workerPromise) {
      workerPromise = localEngine().then(engine => engine.createWorker('eng', 1, { errorHandler() {} }))
        .then(async worker => {
          await worker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' });
          return worker;
        }).catch(error => { workerPromise = null; throw error; });
    }
    const result = await (await workerPromise).recognize(blob);
    const rawText = result.data.text || '';
    return { provider: 'ocr-local', rawText, labels: localLabels(rawText) };
  };

  return {
    async read(blob, signal, scope) {
      const attempts = [];
      const requests = { vision: 0, gemini: 0, openai: 0, local: 0 };
      const detected = await decodeBarcodes(blob);
      const analysis = await orientedAnalysis(blob, detected);
      signal.throwIfAborted();
      let result;
      let fallbackError;
      if (remote && isOnline()) {
        try {
          const remaining = nextVisionRequest - Date.now();
          if (remaining > 0) await waitForPace(remaining, signal);
          const image = await asDataUrl(analysis);
          signal.throwIfAborted();
          attempts.push('vision');
          requests.vision++;
          const token = authorize ? await authorize() : '';
          const read = () => fetcher('../api/ocr', {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
            body: JSON.stringify({ image, preserveTranscription: true, organization: scope?.organization, branch: scope?.branch }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
          });
          const response = await (diagnostics ? diagnostics.observe('ocr', read, result => !result.ok) : read());
          const body = await response.json();
          for (const provider of ['gemini', 'openai']) requests[provider] = Number(body.requests?.[provider]) || 0;
          if (requests.gemini || body.provider === 'gemini') nextVisionRequest = Date.now() + 6500;
          if (!response.ok) throw Error(body.message || 'Visión no disponible.');
          result = body;
        } catch (error) { fallbackError = error.message; signal.throwIfAborted(); }
      }
      let localTimer;
      if (!result?.labels?.some(label => label.style)) {
        attempts.push('ocr-local');
        requests.local++;
        try {
          const timeout = new Promise((_, reject) => {
            localTimer = setTimeout(() => reject(Error('El OCR local tardó demasiado.')), 45_000);
          });
          const read = await Promise.race([local(analysis), timeout]);
          if (read.labels.length || !result) result = { ...read,
            rawText: [result?.rawText, read.rawText].filter(Boolean).join('\n\n') };
        } catch (error) {
          if (error.message === 'El OCR local tardó demasiado.') {
            workerPromise?.then(worker => worker.terminate()).catch(() => {});
            workerPromise = null;
          }
          if (!result && !detected.length) throw Object.assign(Error(fallbackError || error.message), { attempts, requests });
          if (!result) result = { provider: 'barcode', labels: detected.map(symbol => ({ barcode: symbol.rawValue })) };
        } finally { clearTimeout(localTimer); }
      }
      signal.throwIfAborted();
      const detectedLabels = (result.labels || []).slice(0, 40);
      const raw = { labels: detectedLabels.map(label => Object.fromEntries(
        ['style', 'color', 'brand', 'size', 'material', 'price', 'barcode', 'productType', 'unresolved', 'runHint']
          .filter(field => label[field]).map(field => [field, text(label[field], 60)]))),
      text: text(result.rawText, 12_000) };
      const labels = detectedLabels.length ? detectedLabels : detected.length || raw.text ? [{}] : [];
      return { provider: text(result.provider, 30), raw,
        labels: labels.map(label => interpretedLabel(label, raw.text, detected, labels.length === 1)), attempts, requests };
    },
    close() { workerPromise?.then(worker => worker.terminate()).catch(() => {}); },
  };
}
