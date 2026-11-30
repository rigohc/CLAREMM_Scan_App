import { checkedRows, sizeKey } from './operations-domain.mjs';
import { colorKey } from './inventory-domain.mjs';

export const sazAdapter = Object.freeze({
  id: 'saz',
  name: 'SAZ All-in-One',
  capabilities: Object.freeze({ cut: true, linkedRecords: true, workbook: true, remoteAPI: false, remoteWrite: false }),

  prepareImport(matrix, branch, file) {
    const parser = globalThis.ClaremmSazReconcile;
    const headers = matrix[0].map(parser.normalize);
    const store = headers.indexOf('TIENDA');
    const first = headers.indexOf('FORRO') + 1;
    const total = headers.indexOf('TOTAL');
    if (store < 0 || first < 1 || total <= first) throw Error('El reporte requiere Tienda, Forro, las tallas y Total.');
    const sizes = headers.slice(first, total).map(header => sizeKey(header.match(/^.+?-(\d+)$/)?.[1] || header));
    if (sizes.some(size => !size)) throw Error('El bloque de tallas del reporte contiene una talla inválida.');
    const storeKey = value => parser.normalize(value).replace(/_/g, ' ');
    const branchKey = storeKey(branch.code);
    const name = storeKey(branch.name);
    const style = headers.indexOf('ESTILO');
    const color = headers.indexOf('COLOR');
    if (style < 0 || color < 0) throw Error('El reporte requiere Estilo y Color.');
    const knownStore = value => {
      const input = storeKey(value);
      if (input === branchKey || input === name) return true;
      const storeWords = ' ' + input.split(/[^A-Z]+/).filter(Boolean).join(' ') + ' ';
      const aliases = ['JUAREZ', 'NUEVO LEON'].filter(alias => storeWords.includes(' ' + alias + ' '));
      return aliases.length === 1 && aliases[0] === branchKey;
    };
    const work = [matrix[0]];
    const invalidNumbers = new Set();
    for (let index = 1; index < matrix.length; index++) {
      const row = matrix[index];
      if ((row[style] || row[color]) && row[store] && !knownStore(row[store])) {
        throw Error('El archivo contiene una tienda distinta de la sucursal seleccionada. Separa el reporte por sucursal.');
      }
      if (row[style] && row[color] && !row[store] && !/SUM\s*=|TOTAL/i.test(String(row[total]))) {
        throw Error('Una ficha del corte carece de tienda. Completa el reporte antes de compararlo.');
      }
      const copy = row.slice();
      for (let column = first; column <= total; column++) {
        if (!inputCount(copy[column], column === total)) {
          invalidNumbers.add(index + 1);
          copy[first] = -1;
          break;
        }
      }
      work.push(copy);
    }
    const parsed = parser.parseMatrix(work, file, colorKey);
    const output = [];
    const reference = headers.findIndex(header => ['REFERENCIA EXTERNA','ID SAZ','REFERENCIA SAZ'].includes(header));
    for (const product of parsed.products) {
      const knownSizes = new Set(Object.keys(product.quantities));
      for (const source of product.sourceRows) {
        const row = matrix[source - 1];
        for (let index = 0; index < sizes.length; index++) {
          if (String(row[first + index] ?? '').trim() && Number(row[first + index]) === 0) knownSizes.add(sizes[index]);
        }
      }
      const refs = new Set(reference < 0 ? [] : product.sourceRows.map(row => String(matrix[row - 1][reference] || '').trim()).filter(Boolean));
      if (refs.size > 1) {
        output.push({ row: product.sourceRows[0], style: product.estilo, color: product.color, size: '', issue: 'Referencias SAZ incompatibles' });
        continue;
      }
      for (const size of knownSizes) output.push({ row: product.sourceRows[0], sourceRows: product.sourceRows, style: product.estilo,
        color: product.color, size, quantity: product.quantities[size] || 0,
        externalRef: refs.values().next().value || '' });
    }
    for (const row of parsed.blockedRows) output.push({ row: row.row, style: row.estilo, color: row.color, size: '',
      quantity: row.declared, issue: invalidNumbers.has(row.row) || row.reason === 'existencia_negativa' ? 'Cantidad negativa o inválida en SAZ'
        : row.reason === 'total_no_cuadra' ? 'El total del reporte no cuadra' : 'Faltan datos de identidad' });
    return checkedRows(output);
  },

  prepareExport(rows, xlsx, { date } = {}) {
    const prep = globalThis.ClaremmSazPrepExcel;
    const groups = new Map();
    const identities = new Map();
    const registered = new Set();
    for (const row of rows) {
      if (!row.record || !row.product) continue;
      const key = prep.fichaKey(row.style, row.color);
      const ids = identities.get(key) || new Set();
      ids.add(row.product);
      identities.set(key, ids);
      if (row.registered) registered.add(row.product);
      if (!groups.has(row.product)) groups.set(row.product, { ...row.record, ambiguous: row.ambiguous, qtyBySize: {} });
      groups.get(row.product).qtyBySize[row.size] = row.pairs;
    }
    const eligible = prep.sortPrepRows([...groups.values()].filter(row => !row.ambiguous
      && identities.get(prep.fichaKey(row.estilo, row.color)).size === 1 && prep.canPrepareNewFicha([row], registered, row))
      .map(row => ({ ...row, sin_imagen: !String(row.imagen || '').trim(), sin_precio: !(Number(row.precio) > 0) })));
    const inventory = prep.toInventoryRows(eligible, date);
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.json_to_sheet(inventory, { header: prep.inventoryHeaders(eligible) }), prep.INVENTORY_SHEET);
    xlsx.utils.book_append_sheet(book, xlsx.utils.json_to_sheet(prep.toResumenRows(inventory), { header: prep.RESUMEN_HEADERS }), prep.RESUMEN_SHEET);
    return { bytes: xlsx.write(book, { bookType: 'xlsx', type: 'array' }), excluded: groups.size - eligible.length };
  },
});

function inputCount(value, mandatory) {
  const text = String(value ?? '').trim();
  return !text ? !mandatory : /^\d{1,9}$/.test(text);
}

export function integrationService(operations, providers = [sazAdapter]) {
  const adapters = new Map(providers.map(adapter => [adapter.id, adapter]));
  return {
    adapter(provider) {
      const adapter = adapters.get(provider);
      if (!adapter) throw Error('La integración seleccionada no está configurada.');
      return adapter;
    },
    prepare(provider, branch, meta, rows, signal) {
      if (!this.adapter(provider).capabilities.cut) throw Error('La integración no acepta cortes.');
      return operations.prepare(branch, { ...meta, provider, kind: 'cut' }, rows, signal);
    },
    history: (provider, branch, cursor, signal) => {
      if (!adapters.has(provider)) throw Error('La integración seleccionada no está configurada.');
      return operations.batches('cut', branch, cursor, signal);
    },
    review: (branch, id, reason, signal) => operations.review(branch, id, reason, signal),
  };
}
