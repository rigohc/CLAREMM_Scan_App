import { dynamicSizeKey, referenceKey } from './size-runs.mjs';

const fields = ['marca', 'color', 'acabado'];
const limit = 20;
let catalog;
let loading;

export function loadScanReferences(fetcher = fetch) {
  if (catalog) return Promise.resolve(catalog);
  loading ||= fetcher(new URL('../saz-catalog/product-option-values.json', import.meta.url).pathname).then(response => {
    if (!response.ok) throw Error('Catálogo de referencia no disponible.');
    return response.json();
  }).then(options => {
    catalog = new Map(fields.map(field => [field, (options[field] || []).map(value => ({
      value, key: referenceKey(value),
    }))]));
    catalog.set('corrida', options.corrida || []);
    return catalog;
  }).finally(() => { loading = null; });
  return loading;
}

export function scanReferenceHints(field, input, preferred = [], options = catalog) {
  const key = referenceKey(input);
  const matches = items => items.filter(item => item.key.includes(key));
  const referenced = matches(preferred.filter(Boolean).map(value => ({ value, key: referenceKey(value) })));
  const matchesCatalog = matches(options?.get(field) || []);
  const ordered = [...referenced, ...matchesCatalog.filter(item => item.key.startsWith(key)),
    ...matchesCatalog.filter(item => !item.key.startsWith(key))];
  const unique = new Map();
  for (const item of ordered) {
    if (!unique.has(item.key)) unique.set(item.key, item.value);
    if (unique.size === limit) break;
  }
  return [...unique.values()];
}

export function scanRunReferences(preferred = [], capturedSize, options = catalog) {
  const core = globalThis.ClaremmCorridas;
  const byRange = new Map();
  const size = Number(dynamicSizeKey(capturedSize));
  for (const value of [...preferred, ...(options?.get('corrida') || [])]) {
    const run = core.parseCorridaText(value);
    if (!run.valid) continue;
    const start = run.inicial.toFixed(1);
    const end = run.final.toFixed(1);
    const name = start + '–' + end;
    if (byRange.has(name)) continue;
    byRange.set(name, { name, start, end, covers: size > 0 && size >= run.inicial && size <= run.final });
  }
  return [...byRange.values()].sort((a, b) => Number(b.covers) - Number(a.covers));
}
