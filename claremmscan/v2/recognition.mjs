import { readingFromLabel, text } from './scan-domain.mjs';

const maxOriginal = 30 * 1024 * 1024;
const maxEvidence = 2_000_000;
const engineUrl = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

export const canvasBlob = (canvas, quality = .86) => new Promise((resolve, reject) =>
  canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('No se pudo preparar la foto.')), 'image/jpeg', quality));

export async function prepareEvidence(file) {
  if (!file.size || file.size > maxOriginal) throw Error('Selecciona una imagen de hasta 30 MB.');
  const fingerprint = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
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
    return { blob, fingerprint };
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

export function recognitionService({ remote, isOnline = () => navigator.onLine, fetcher = fetch } = {}) {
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
    async read(blob, signal) {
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
          const response = await fetcher('../api/ocr', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image, preserveTranscription: true }),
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
