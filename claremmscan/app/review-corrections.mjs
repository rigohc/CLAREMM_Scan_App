import { Button, Drawer, h, replaceContents } from './components.mjs';
import { downloadReport, operationsFiles } from './operations-files.mjs';
import { workflowError } from './errors.mjs';

const identification = ['Lectura ID','Sesión ID','Revisión','Versión nube','Sucursal ID'];
const fields = [['Estilo','style'],['Color','color'],['Marca','brand'],['Acabado','material'],
  ['Talla','size'],['Tipo de producto','productType'],['Corrida ID','run'],['Código de barras','barcode'],['Precio','price']];
export const pendingReview = row => ['review','ready'].includes(row.state) && !row.intent && !row.cloudConflict;

export function reviewWorkbookRows(captures) {
  return [[...identification, ...fields.map(([heading]) => heading), 'Incidencia'],
    ...captures.filter(pendingReview).map(row => [
      row.id, row.sessionId, String(row.revision || 0), String(row.cloudVersion ?? ''), row.branch,
      ...fields.map(([,key]) => String(row.reading[key] ?? '')), row.incident || '',
    ])];
}

export function reviewCorrectionPreview(matrix, captures) {
  const [headers, ...rows] = matrix;
  if (!headers || identification.some(name => headers.filter(header => header === name).length !== 1)) {
    throw Error('Usa la plantilla exportada del Centro de revisión y conserva sus identificadores.');
  }
  const indexes = new Map(headers.map((header,index) => [header,index]));
  const current = new Map(captures.map(row => [row.id,row]));
  const ids = rows.map(row => String(row[indexes.get('Lectura ID')] || '').trim());
  const counts = new Map();
  for (const id of ids) counts.set(id,(counts.get(id) || 0) + 1);
  return rows.map((cells,index) => {
    const get = name => String(cells[indexes.get(name)] ?? '').trim();
    const line = index + 2;
    const id = ids[index];
    const row = current.get(id);
    const fail = message => ({ id, line, state: 'Requiere revisión', message });
    if (!id || counts.get(id) > 1) return fail('Lectura vacía o repetida.');
    if (!row || !pendingReview(row) || row.sessionId !== get('Sesión ID') || row.branch !== get('Sucursal ID')) {
      return fail('La lectura ya no está pendiente o está fuera de alcance.');
    }
    const patch = Object.fromEntries(fields.flatMap(([title,key]) => {
      const value = get(title);
      return value && value !== String(row.reading[key] ?? '') ? [[key,value]] : [];
    }));
    if (!Object.keys(patch).length) return { id, line, state: 'Sin cambios' };
    if (get('Revisión') !== String(row.revision || 0) || get('Versión nube') !== String(row.cloudVersion ?? '')) {
      return fail('La lectura cambió después de exportarla.');
    }
    return { id, line, state: 'Actualización', patch, expected: { revision: row.revision, cloudVersion: row.cloudVersion } };
  });
}

export async function exportReviewCorrections(rows) {
  const files = operationsFiles();
  try {
    downloadReport(await files.run('namedXlsx', { rows: reviewWorkbookRows(rows), name: 'Lecturas pendientes' }), 'Rastro_lecturas_pendientes.xlsx');
  } finally { files.close(); }
}

export function openReviewCorrections({ captures, workflow, onApplied }) {
  const files = operationsFiles();
  let preview = [];
  const status = h('p', { role: 'status' }, 'Selecciona el Excel exportado con las correcciones.');
  const rows = h('ul', { class: 'scan-list' });
  const file = h('input', { id: 'review-corrections-file', type: 'file', accept: '.xlsx,.csv', onchange: () => read(file.files[0]) });
  const apply = Button({ label: 'Guardar correcciones', kind: 'primary', disabled: true, onClick: save });
  const dialog = Drawer({ title: 'Reimportar correcciones de lecturas',
    content: h('div', {}, h('label', { for: file.id }, 'Archivo de correcciones'), file, status, rows), actions: [apply] });
  dialog.addEventListener('close', () => files.close(), { once: true });
  function paint() {
    replaceContents(rows, preview.slice(0, 60).map(row => h('li', {}, 'Fila ' + row.line + ' · ' + row.state + (row.message ? ' · ' + row.message : ''))));
  }
  async function read(selected) {
    if (!selected) return;
    apply.disabled = true;
    file.disabled = true;
    try {
      const matrix = await files.run('catalogMatrix', { file: selected });
      if (!dialog.open) return;
      preview = reviewCorrectionPreview(matrix, captures());
      status.textContent = preview.filter(row => row.patch).length + ' lecturas con correcciones de ' + preview.length + ' filas.';
      apply.disabled = !preview.some(row => row.patch);
      paint();
    } catch (error) { status.textContent = workflowError(error, 'leer el archivo'); }
    finally { file.disabled = false; }
  }
  async function save() {
    apply.disabled = file.disabled = true;
    let accepted = 0;
    status.textContent = 'Guardando borradores…';
    for (const row of preview) {
      if (!row.patch || !dialog.open) continue;
      try {
        await workflow.review(row.id, { reading: row.patch, expected: row.expected });
        row.state = 'Guardada';
        delete row.patch;
        accepted++;
      } catch (error) {
        row.state = 'Requiere revisión';
        row.message = workflowError(error, 'guardar la corrección');
        delete row.patch;
      }
    }
    status.textContent = accepted + ' correcciones guardadas. Las lecturas siguen el flujo normal de revisión.';
    file.disabled = false;
    paint();
    await onApplied?.();
  }
  return dialog;
}
