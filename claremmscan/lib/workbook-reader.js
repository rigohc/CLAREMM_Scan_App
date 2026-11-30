(function (root, factory) {
  const reader = factory();
  if (typeof module === 'object' && module.exports) module.exports = reader;
  else root.ClaremmWorkbookReader = reader;
}(globalThis, function () {
  'use strict';

  function readExcel(bytes, xlsx) {
    if (!xlsx) throw Error('No se cargó el lector de Excel/CSV.');
    return xlsx.read(bytes, { type: 'array', raw: true });
  }

  function sheetRows(workbook, xlsx, name = workbook.SheetNames[0], options = {}) {
    const sheet = workbook.Sheets[name];
    if (!sheet) throw Error('El archivo no contiene una hoja legible.');
    return xlsx.utils.sheet_to_json(sheet, { defval: '', ...options });
  }

  function jsonRows(source) {
    const data = JSON.parse(source);
    const rows = Array.isArray(data) ? data : data?.rows || data?.items || data?.records;
    if (!Array.isArray(rows)) throw Error('El JSON debe contener una lista de filas.');
    return rows;
  }

  return { readExcel, sheetRows, jsonRows };
}));
