import { readingFromLabel, text } from './scan-domain.mjs';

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
  const bitmap = await createImageBitmap(file);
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

// Local OCR proposes only literal codes and text from the same label segment.
export function localLabels(rawText) {
  const labels = [];
  const styleLine = /^[ \t]*((?:[A-Z]{1,8}[- ]?\d{2,8}[A-Z]?|\d{5,8}[A-Z]?|(?:GO)?UNGOLD))\b[ \t]*(.*)$/gim;
  const matches = [...rawText.matchAll(styleLine)].slice(0, 40);
  for (const [index, match] of matches.entries()) {
    const following = rawText.slice(match.index + match[0].length, matches[index + 1]?.index);
    const size = following.match(/\b\d{1,2}[.,][05]\b/)?.[0];
    labels.push({ style: match[1], color: match[2].trim(), size });
  }
  return labels;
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

export function recognitionService({ remote, isOnline = () => navigator.onLine, fetcher = fetch, authorize } = {}) {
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
      let result;
      let fallbackError;
      if (remote && isOnline()) {
        try {
          const remaining = nextVisionRequest - Date.now();
          if (remaining > 0) await waitForPace(remaining, signal);
          const image = await asDataUrl(blob);
          signal.throwIfAborted();
          attempts.push('vision');
          requests.vision++;
          const token = authorize ? await authorize() : '';
          const response = await fetcher('../api/ocr', {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
            body: JSON.stringify({ image, preserveTranscription: true, organization: scope?.organization, branch: scope?.branch }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
          });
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
          const read = await Promise.race([local(blob), timeout]);
          if (read.labels.length || !result) result = read;
        } catch (error) {
          if (error.message === 'El OCR local tardó demasiado.') {
            workerPromise?.then(worker => worker.terminate()).catch(() => {});
            workerPromise = null;
          }
          if (!result) throw Object.assign(Error(fallbackError || error.message), { attempts, requests });
        } finally { clearTimeout(localTimer); }
      }
      signal.throwIfAborted();
      const raw = { labels: (result.labels || []).slice(0, 40), text: text(result.rawText, 12_000) };
      return { provider: text(result.provider, 30), raw, labels: raw.labels.map(readingFromLabel), attempts, requests };
    },
    close() { workerPromise?.then(worker => worker.terminate()).catch(() => {}); },
  };
}
