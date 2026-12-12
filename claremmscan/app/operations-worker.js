/* global ClaremmWorkbookReader */
'use strict';
importScripts('../lib/workbook-reader.js', '../inventory-search.js', '../saz-reconcile.js', '../saz-prep-excel.js');

const ready = Promise.all([import('./operations-domain.mjs'), import('./integration-service.mjs'), import('./sheet-export.mjs')]);
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
let workbook;
let json;
let matrix;
let file;
let hash;

function excel() {
  if (!self.XLSX) importScripts('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');
  return self.XLSX;
}

self.onmessage = async event => {
  const { id, task, args } = event.data;
  try {
    const [domain, integration, exports] = await ready;
    let result;
    switch (task) {
      case 'open': {
        file = args.file;
        if (!file.size || file.size > domain.MAX_FILE_SIZE) throw Error('Selecciona un archivo de hasta 24 MB.');
        const bytes = await file.arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        hash = [...new Uint8Array(digest)].map(number => number.toString(16).padStart(2, '0')).join('');
        const jsonFile = /\.json$/i.test(file.name);
        json = jsonFile ? ClaremmWorkbookReader.jsonRows(new TextDecoder().decode(bytes)) : null;
        if (json?.length > domain.MAX_OPERATION_ROWS) throw Error('El archivo excede los 50 000 registros.');
        workbook = jsonFile ? null : ClaremmWorkbookReader.readExcel(bytes, excel());
        result = { file: file.name, hash, sheets: workbook?.SheetNames || ['JSON'] };
        break;
      }
      case 'sheet': {
        if (json) {
          const headers = [...new Set(json.slice(0, 100).flatMap(row => Object.keys(row || {})))];
          matrix = [headers, ...json.map(row => headers.map(key => row?.[key] ?? ''))];
        } else {
          const sdk = excel();
          const sheet = workbook.Sheets[args.sheet];
          const range = sheet?.['!ref'] && sdk.utils.decode_range(sheet['!ref']);
          if (!range || range.e.r > domain.MAX_OPERATION_ROWS || range.e.c >= 256) throw Error('La hoja debe contener hasta 50 000 filas de datos y 256 columnas.');
          matrix = ClaremmWorkbookReader.sheetRows(workbook, sdk, args.sheet, { header: 1, range: 0, raw: args.cut, blankrows: true });
        }
        if (!matrix.length || !matrix[0]?.some(Boolean)) throw Error('La primera fila debe contener los encabezados.');
        if (matrix.length - 1 > domain.MAX_OPERATION_ROWS) throw Error('La hoja excede los 50 000 registros.');
        const headers = matrix[0].map(value => String(value ?? ''));
        result = { headers, mapping: domain.detectColumns(headers), length: matrix.length - 1 };
        break;
      }
      case 'stock':
        result = domain.normalizeStockRows(matrix, args.mapping, args.mode);
        break;
      case 'cut':
        result = integration.sazAdapter.prepareImport(matrix, args.branch, file.name);
        break;
      case 'csv':
        result = exports.rowsCsv(args.rows);
        break;
      case 'structuredStock':
        result = new Blob([exports.structuredStockWorkbook(args.rows, args.records, excel())], { type: mime });
        break;
      case 'sazExport': {
        const output = integration.sazAdapter.prepareExport(args.rows, excel());
        result = { file: new Blob([output.bytes], { type: mime }), excluded: output.excluded };
        break;
      }
      case 'catalogMatrix': {
        const file = args.file;
        if (!file.size || file.size > domain.MAX_FILE_SIZE) throw Error('Selecciona un archivo de hasta 24 MB.');
        const sdk = excel();
        const book = ClaremmWorkbookReader.readExcel(await file.arrayBuffer(), sdk);
        const sheet = book.Sheets[book.SheetNames[0]];
        const range = sheet?.['!ref'] && sdk.utils.decode_range(sheet['!ref']);
        if (!range || range.e.r > 5000 || range.e.c > 100) throw Error('Usa una hoja con hasta 5000 filas y 101 columnas.');
        result = ClaremmWorkbookReader.sheetRows(book, sdk, book.SheetNames[0], { header: 1, range: 0, raw: false, blankrows: false });
        break;
      }
      case 'namedXlsx':
      case 'sazUpdate': {
        const sdk = excel();
        const book = sdk.utils.book_new();
        sdk.utils.book_append_sheet(book, sdk.utils.aoa_to_sheet(args.rows), args.name || 'Por cargar');
        result = new Blob([sdk.write(book, { bookType: 'xlsx', type: 'array' })], { type: mime });
        break;
      }
      default: throw Error('Operación de archivo desconocida.');
    }
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: error.message || 'No se pudo procesar el archivo.' });
  }
};
