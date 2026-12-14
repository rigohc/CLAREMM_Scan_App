import { Button, Drawer, Input, h, replaceContents } from './components.mjs';
import { colorKey, fieldsForQuery, styleKey } from './inventory-domain.mjs';
import { labelPrice, referenceKey } from './size-runs.mjs';
import { prepareEvidence } from './recognition.mjs';
import { userError } from './errors.mjs';

export async function findPhotographedProducts(labels, repository, branch, signal) {
  const found = new Map();
  const collect = (row, score, reading) => {
    if (!found.has(row.id) || found.get(row.id).score < score) found.set(row.id, { row, score, reading });
  };
  const pending = new Map();
  const once = (kind, key, load) => {
    const cacheKey = JSON.stringify([kind, key]);
    if (!pending.has(cacheKey)) pending.set(cacheKey, load());
    return pending.get(cacheKey);
  };
  async function match(label) {
    signal?.throwIfAborted();
    const code = [label.decodedBarcode, label.barcode].find(value => value && !fieldsForQuery(value).wait);
    const exact = code ? await once('barcode', code, () => repository.barcodeMatch(code, signal)) : [];
    if (exact.length) return exact.map(row => [row, 10, label]);
    if (label.style && !fieldsForQuery(label.style).wait) {
      const style = styleKey(label.style);
      const { products } = await once('style', style, () => repository.captureLookup(label.style, signal));
      const rows = products.filter(row => styleKey(row.estilo) === style);
      if (rows.length) return rows.map(row => {
        const correctBrand = label.brand && referenceKey(row.marca) === referenceKey(label.brand);
        const correctColor = label.color && colorKey(row.color) === colorKey(label.color);
        return [row, 5 + Number(Boolean(correctBrand)) + Number(Boolean(correctColor)), label];
      });
    }
    const primary = label.style || label.brand;
    const query = primary && [primary, label.color].filter(Boolean).join(' ');
    if (!query || fieldsForQuery(query).wait) return [];
    const matches = await once('list', query, () => repository.list({ filters: { query }, branch, mode: 'suggestions' }, signal));
    return matches.rows.map(row => [row, 1, label]);
  }
  const candidates = labels.slice(0, 5);
  for (let index = 0; index < candidates.length; index += 2) {
    const batch = await Promise.all(candidates.slice(index, index + 2).map(match));
    for (const reading of batch.flat()) collect(...reading);
  }
  return [...found.values()].sort((a,b) => b.score - a.score).slice(0, 20);
}

export function openPhotoSearch({ recognition, repository, context, branch, onOpen }) {
  let current;
  const origin = branch === 'all' ? context.branches[0]?.id : branch;
  const matches = h('div', { class: 'scan-list' });
  const notice = h('p', { role: 'status' });
  const code = Input({ id: 'inventory-photo-code', label: 'Código de barras', placeholder: 'Escanea o escribe el código' });
  const search = Button({ label: 'Buscar código', onClick: () => runCode() });
  code.querySelector('input').addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); void runCode(); }
  });
  const picker = (id, capture) => h('input', { id, type: 'file', accept: 'image/*', hidden: true,
    ...(capture && { capture: 'environment' }), onchange: event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (file) void read(file);
    } });
  const camera = picker('inventory-camera-file', true);
  const file = picker('inventory-photo-file', false);
  const dialog = Drawer({ title: 'Buscar por foto o código', content: h('div', { class: 'product-tab-content' },
    h('div', { class: 'scan-actions' }, camera, file,
      Button({ label: 'Tomar foto', icon: 'camera', onClick: () => camera.click() }),
      Button({ label: 'Elegir imagen', icon: 'upload', onClick: () => file.click() }),
      context.demo && Button({ label: 'Buscar etiqueta de ejemplo', onClick: () => read(null) })),
    h('div', { class: 'scan-actions' }, code, search), notice, matches) });
  dialog.addEventListener('close', () => current?.abort(), { once: true });

  function begin(label) {
    current?.abort();
    current = new AbortController();
    current.queryId = crypto.randomUUID();
    notice.textContent = label;
    matches.replaceChildren();
    return current;
  }
  async function runCode() {
    const entered = code.querySelector('input').value.trim();
    const task = begin('Buscando código…');
    try { await complete([{ barcode: entered }], task); }
    catch (error) { if (!task.signal.aborted) notice.textContent = userError(error, 'buscar el código'); }
  }
  function measure(task, phase, start) {
    if (performance.getEntriesByName('rastro:foto-busqueda').length >= 100) performance.clearMeasures('rastro:foto-busqueda');
    performance.measure('rastro:foto-busqueda', { start, detail: { queryId: task.queryId, phase, cancelled: task.signal.aborted } });
  }
  async function read(blob) {
    const task = begin('Leyendo etiqueta…');
    try {
      const prepared = blob && !context.demo ? await prepareEvidence(blob) : null;
      const start = performance.now();
      const result = await recognition.read(prepared?.blob || blob, task.signal, {
        name: blob?.name || 'etiqueta-demo.jpg', organization: context.organization.id, branch: origin,
      }).finally(() => measure(task, 'recognition', start));
      await complete(result.labels, task);
    } catch (error) { if (!task.signal.aborted) notice.textContent = userError(error, 'leer la etiqueta'); }
  }
  async function complete(labels, task) {
    const start = performance.now();
    const signal = AbortSignal.any([task.signal, AbortSignal.timeout(8000)]);
    const rows = await findPhotographedProducts(labels, repository, branch, signal)
      .finally(() => measure(task, 'catalog', start));
    if (task.signal.aborted) return;
    notice.textContent = rows.length ? (rows.length === 1 ? 'Una coincidencia' : rows.length + ' coincidencias') : 'No encontré coincidencias.';
    replaceContents(matches, rows.map(({ row, score, reading }) => {
      const readPrice = labelPrice(reading.price);
      let proposed = readPrice && Number(row.precio) !== Number(readPrice) ? readPrice : '';
      return h('section', { class: 'inventory-pending-item' },
        h('strong', {}, [row.estilo, row.color, row.marca, row.corrida].filter(Boolean).join(' · ')),
        h('p', { class: 'product-help' }, score === 10 ? 'Código de barras exacto' : score >= 5 ? 'Estilo exacto' : 'Coincidencia alternativa'),
        proposed && Input({ id:'inventory-photo-price-' + row.id,label: 'Precio leído (MXN)', value: proposed,
          onInput: value => { proposed = labelPrice(value); } }),
        Button({ label: 'Abrir ficha', kind: 'primary', onClick: () => { dialog.close(); onOpen(row.id, proposed); } }));
    }));
  }
  return dialog;
}
