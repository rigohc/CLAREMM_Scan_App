import { labelStates } from './labels-domain.mjs';
import { labelsPdf } from './labels-render.mjs';

export const controlColumns = ['Fecha y hora', 'Sesión', 'Fotografía', 'Secuencia', 'Ordinal', 'Cuarto', 'Zona', 'Estante',
  'Estilo', 'Color', 'Marca', 'Talla', 'SKU', 'Precio', 'Etiquetas solicitadas', 'Estado', 'Referencia de unidad', 'Observaciones'];

export function labelControlRows(items) {
  return [controlColumns, ...items.map(item => {
    const data = item.snapshot;
    const location = item.location || data.location;
    return [item.capturedAt || data.capturedAt || '', item.session || data.session || '', item.photo || data.photo || '',
      item.sequence ?? data.sequence ?? '', item.boxOrdinal ?? data.boxOrdinal ?? '', location?.room || '', location?.zone || '',
      location?.shelf || '', data.style, data.color, data.brand || '', data.size, data.sku || '', data.price ?? '',
      item.requested ?? (item.batch ? 1 : 0), labelStates[item.state] || item.state, item.id,
      item.note || data.note || (!item.capturedAt && !data.capturedAt ? 'Origen sin fecha verificable' : '')];
  })];
}

export function labelsCsv(items) {
  const escape = value => {
    let text = String(value ?? '');
    if (typeof value !== 'number' && /^[\s\uFEFF]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return new Blob(['\uFEFF', labelControlRows(items).map(row => row.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

// eslint-disable-next-line no-control-regex -- Strip XML 1.0 forbidden control characters.
const xmlEsc = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
const crc32 = bytes => {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255];
  return (value ^ 0xffffffff) >>> 0;
};

function zip(files) {
  const data = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  const header = bytes => new DataView(new ArrayBuffer(bytes));
  const set = (view, groups) => {
    for (const [offset, size, value] of groups) view['setUint' + size](offset, value, true);
    return view.buffer;
  };
  for (const [filename, content] of Object.entries(files)) {
    const path = encoder.encode(filename);
    const bytes = encoder.encode(content);
    const crc = crc32(bytes);
    data.push(set(header(30), [[0, 32, 0x04034b50], [4, 16, 20], [12, 16, 33], [14, 32, crc],
      [18, 32, bytes.length], [22, 32, bytes.length], [26, 16, path.length]]), path, bytes);
    directory.push(set(header(46), [[0, 32, 0x02014b50], [4, 16, 20], [6, 16, 20], [14, 16, 33], [16, 32, crc],
      [20, 32, bytes.length], [24, 32, bytes.length], [28, 16, path.length], [42, 32, offset]]), path);
    offset += 30 + path.length + bytes.length;
    directorySize += 46 + path.length;
  }
  const count = Object.keys(files).length;
  const end = set(header(22), [[0, 32, 0x06054b50], [8, 16, count], [10, 16, count], [12, 32, directorySize], [16, 32, offset]]);
  return new Blob([...data, ...directory, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';

export function labelsXlsx(items) {
  const rows = labelControlRows(items);
  const cells = rows.map((row, index) => '<row r="' + (index + 1) + '">' + row.map((value, col) => {
    const ref = String.fromCharCode(65 + col) + (index + 1);
    return typeof value === 'number' && Number.isFinite(value) ? '<c r="' + ref + '"><v>' + value + '</v></c>'
      : '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(value) + '</t></is></c>';
  }).join('') + '</row>').join('');
  return zip({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="' + packageRel + '"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="' + main + '" xmlns:r="' + rel + '"><sheets><sheet name="Recorrido" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + packageRel + '"><Relationship Id="rId1" Type="' + rel + '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="' + main + '"><dimension ref="A1:R' + rows.length +
      '"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews>' +
      '<cols><col min="1" max="3" width="38" customWidth="1"/><col min="4" max="16" width="20" customWidth="1"/>' +
      '<col min="17" max="18" width="45" customWidth="1"/></cols><sheetData>' + cells + '</sheetData>' +
      '<autoFilter ref="A1:R' + rows.length + '"/></worksheet>',
  });
}

export function buildLabelFile(kind, items, template, signal) {
  if (items.length <= 200 || typeof Worker !== 'function') {
    signal?.throwIfAborted();
    return Promise.resolve(kind === 'pdf' ? labelsPdf(template, items)
      : kind === 'xlsx' ? labelsXlsx(items) : labelsCsv(items));
  }
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./labels-worker.mjs', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => { finish(); reject(signal.reason); };
    worker.onmessage = event => {
      finish();
      if (event.data.error) reject(Error(event.data.error));
      else resolve(event.data.blob);
    };
    worker.onerror = () => { finish(); reject(Error('No se pudo generar el archivo de etiquetas.')); };
    signal?.addEventListener('abort', abort, { once: true });
    worker.postMessage({ kind, items, template });
  });
}
