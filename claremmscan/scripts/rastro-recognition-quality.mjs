import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { styleKey, colorKey, sizeKey } from '../app/inventory-domain.mjs';

const require = createRequire(import.meta.url);
globalThis.ClaremmInventorySearch ||= require('../inventory-search.js');
globalThis.ClaremmSazPrepExcel ||= require('../saz-prep-excel.js');

const metrics = { style: styleKey, color: colorKey, size: sizeKey };
const nonNegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const rate = (num, den) => den ? num / den : null;

export function scoreRecognition(manifest) {
  if (!manifest || !Array.isArray(manifest.samples) || !['autorizado', 'sintetico'].includes(manifest.dataset)) {
    throw Error('Indica procedencia del conjunto y una lista de muestras.');
  }
  const groups = new Map();
  for (const sample of manifest.samples) {
    if (typeof sample.provider !== 'string' || !sample.provider.trim() || !Array.isArray(sample.expected) ||
      !Array.isArray(sample.observed) || !sample.photoId) throw Error('La foto necesita proveedor, identidad y ambas listas de cajas.');
    const entries = groups.get(sample.provider) || [];
    entries.push(sample);
    groups.set(sample.provider, entries);
  }
  const providers = {};
  for (const [provider, samples] of groups) {
    let boxes = 0, omitted = 0, ambiguous = 0, extras = 0, correct = 0, counts = 0;
    const hits = { style: 0, color: 0, size: 0 };
    for (const { expected, observed } of samples) {
      const matched = new Map();
      const known = new Map();
      for (const reference of expected) {
        if (!reference.id || known.has(reference.id) || Object.entries(metrics).some(([field, key]) => !key(reference[field]))) {
          throw Error('Cada caja de referencia necesita identidad única, estilo, color y talla válidos.');
        }
        known.set(reference.id, reference);
      }
      for (const entry of observed) {
        if (!known.has(entry.boxId) || matched.has(entry.boxId)) extras++;
        else matched.set(entry.boxId, entry);
      }
      if (observed.length === expected.length) counts++;
      boxes += expected.length;
      for (const [id, reference] of known) {
        const result = matched.get(id);
        if (!result) { omitted++; continue; }
        if (result.ambiguous) ambiguous++;
        const matching = Object.entries(metrics).map(([field, key]) => {
          const equal = key(result[field]) === key(reference[field]);
          hits[field] += Number(equal);
          return equal;
        });
        if (matching.every(Boolean) && !result.ambiguous) correct++;
      }
    }
    const measured = samples.filter(entry => nonNegative(entry.latencyMs)).map(entry => entry.latencyMs).sort((a, b) => a - b);
    const percentile = value => measured.length ? measured[Math.ceil(measured.length * value) - 1] : null;
    const costs = samples.map(entry => entry.costUsd);
    const hasCosts = costs.every(nonNegative);
    const cost = hasCosts ? costs.reduce((sum, value) => sum + value, 0) : null;
    Object.defineProperty(providers, provider, { enumerable: true, value: {
      photos: samples.length, expectedBoxes: boxes, omissions: omitted, extras, ambiguousBoxes: ambiguous, correctlyRecognizedBoxes: correct,
      exactness: Object.fromEntries(Object.entries(hits).map(([field, count]) => [field, rate(count, boxes)])),
      exactBoxCountRate: rate(counts, samples.length), omissionRate: rate(omitted, boxes), ambiguousRate: rate(ambiguous, boxes),
      latency: { observedSamples: measured.length, medianMs: percentile(.5), p95Ms: percentile(.95) },
      costUsd: { perPhoto: hasCosts ? rate(cost, samples.length) : null, perCorrectBox: hasCosts ? rate(cost, correct) : null },
    } });
  }
  return { dataset: manifest.dataset, providers };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(await readFile(process.argv[2], 'utf8'));
    console.log(JSON.stringify(scoreRecognition(input), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
