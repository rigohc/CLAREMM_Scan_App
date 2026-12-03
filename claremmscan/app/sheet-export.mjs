import { dynamicSizeKey } from './size-runs.mjs';

export function rowsCsv(rows) {
  const escape = value => {
    let text = String(value ?? '');
    if (typeof value !== 'number' && /^[\s\uFEFF]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return new Blob(['\uFEFF', rows.map(row => row.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

const inventoryColumns = [
  ['Estilo','estilo'], ['Color','color'], ['Precio de venta','precio'], ['Marca','marca'], ['Proveedor','proveedor'],
  ['Temporada','temporada'], ['Sublinea','sublinea'], ['Departamento','departamento'], ['Clasificacion','clasificacion'],
  ['Linea','linea'], ['Corrida de tallas','corrida'], ['Material/Acabado','acabado'], ['Suela','suela'], ['Plantillas','plantilla'],
  ['Tacon','tacon'], ['Forro','forro'], ['Catalogo','catalogo'], ['Status','status'], ['Observaciones','observaciones'], ['Costo','costo'],
];
const baseSizes = ['1.0', ...Array.from({ length: 45 }, (_, index) => (9 + index / 2).toFixed(1)), '32.0', '34.0', '36.0', '38.0', '40.0', '42.0'];
const compare = new Intl.Collator('es-MX', { numeric: true, sensitivity: 'base' }).compare;
const sizeOrder = (left, right) => {
  const [a, b] = [left, right].map(Number);
  if (Number.isFinite(a) && Number.isFinite(b)) return a - b;
  if (Number.isFinite(a) !== Number.isFinite(b)) return Number.isFinite(a) ? -1 : 1;
  return compare(left, right);
};
const amount = value => value == null || value === '' ? '' : Number(value);
const roundMoney = value => Math.round(value * 100) / 100;

export function structuredStockWorkbook(rows, records, sdk) {
  const book = sdk.utils.book_new();
  const quantities = new Map(records.map(record => [record.id, { record, sizes: new Map(), total: 0 }]));
  const sizes = new Set(baseSizes);
  for (const row of rows) {
    const size = dynamicSizeKey(row.size);
    const item = quantities.get(row.product);
    const count = Number(row.pairs);
    if (!item || !size || !Number.isSafeInteger(count) || count < 0) throw Error('El reporte contiene una ficha, talla o cantidad inválida.');
    sizes.add(size);
    item.sizes.set(size, (item.sizes.get(size) || 0) + count);
    item.total += count;
  }
  const sizeColumns = [...sizes].sort(sizeOrder);
  if (sizeColumns.length + inventoryColumns.length + 1 > 16_384) throw Error('Las tallas del reporte exceden el límite de columnas de Excel.');
  const inventory = [...quantities.values()].sort((a,b) => compare(a.record.estilo,b.record.estilo) ||
    compare(a.record.color,b.record.color) || compare(a.record.corrida,b.record.corrida));
  const firstSize = sdk.utils.encode_col(inventoryColumns.length);
  const finalSize = sdk.utils.encode_col(inventoryColumns.length + sizeColumns.length - 1);
  const totalColumn = sdk.utils.encode_col(inventoryColumns.length + sizeColumns.length);
  const inventorySheet = sdk.utils.aoa_to_sheet([
    [...inventoryColumns.map(([name]) => name), ...sizeColumns, 'Total Existencia'],
    ...inventory.map(({ record, sizes: values, total }, index) => {
      const excelRow = index + 2;
      return [...inventoryColumns.map(([, key]) => ['precio','costo'].includes(key) ? amount(record[key]) : String(record[key] ?? '')),
        ...sizeColumns.map(size => values.get(size) || ''),
        { t: 'n', v: total, f: `SUM(${firstSize}${excelRow}:${finalSize}${excelRow})` }];
    }),
  ]);
  inventorySheet['!autofilter'] = { ref: inventorySheet['!ref'] };
  inventorySheet['!cols'] = [...inventoryColumns.map(([name]) => ({ wch: Math.max(16, name.length + 2) })),
    ...sizeColumns.map(size => ({ wch: Math.max(6, size.length + 2) })), { wch: 18 }];
  sdk.utils.book_append_sheet(book, inventorySheet, 'Inventario Calzado');

  const summary = [['RESUMEN DE INVENTARIO CAPTURADO - CLAREMM 26'], []];
  const entries = rows.every(row => row.unit === 'pieza') ? 'Total Piezas' : 'Total Unidades';
  const stockRange = column => `'Inventario Calzado'!$${column}$2:$${column}$${inventory.length + 1}`;
  function summarize(label, key, column, average) {
    summary.push([label, 'Estilos Registrados', entries, 'Valor Inventario (Precio Venta)', ...(average ? ['Precio Promedio'] : [])]);
    const first = summary.length + 1;
    const groups = new Map();
    for (const { record, total } of inventory) {
      const name = String(record[key] ?? '').trim().replace(/ +/g, ' ').toUpperCase();
      const group = groups.get(name) || { count: 0, units: 0, value: 0 };
      group.count++;
      group.units += total;
      group.value += total * Number(record.precio || 0);
      groups.set(name, group);
    }
    const totals = { count: 0, units: 0, value: 0 };
    for (const [name, group] of [...groups].sort(([a], [b]) => compare(a,b))) {
      const row = summary.length + 1;
      const matches = `--(UPPER(TRIM(${stockRange(column)}))=${name ? 'A' + row : '""'})`;
      summary.push([name || 'Sin especificar',
        { t: 'n', v: group.count, f: `SUMPRODUCT(${matches})` },
        { t: 'n', v: group.units, f: `SUMPRODUCT(${matches},${stockRange(totalColumn)})` },
        { t: 'n', z: '#,##0.00', v: roundMoney(group.value), f: `SUMPRODUCT(${matches},${stockRange('C')},${stockRange(totalColumn)})` },
        ...(average ? [{ t: 'n', z: '#,##0.00', v: group.units ? roundMoney(group.value / group.units) : 0, f: `IF(C${row}>0,D${row}/C${row},0)` }] : []),
      ]);
      totals.count += group.count;
      totals.units += group.units;
      totals.value += group.value;
    }
    const last = summary.length;
    const total = (letter, value, z) => ({ t: 'n', v: value, z, ...(groups.size && { f: `SUM(${letter}${first}:${letter}${last})` }) });
    summary.push(['TOTAL', total('B',totals.count), total('C',totals.units), total('D',roundMoney(totals.value),'#,##0.00'),
      ...(average ? [{ t: 'n', z: '#,##0.00', v: totals.units ? roundMoney(totals.value / totals.units) : 0,
        f: `IF(C${last + 1}>0,D${last + 1}/C${last + 1},0)` }] : [])]);
  }
  summarize('Sublínea', 'sublinea', 'G', true);
  summary.push([], []);
  summarize('Marca', 'marca', 'D', false);
  const summarySheet = sdk.utils.aoa_to_sheet(summary);
  summarySheet['!merges'] = [sdk.utils.decode_range('A1:E1')];
  summarySheet['!cols'] = [26, 21, 19, 31, 19].map(wch => ({ wch }));
  sdk.utils.book_append_sheet(book, summarySheet, 'Resumen Inventario');
  return sdk.write(book, { type: 'array', bookType: 'xlsx' });
}
