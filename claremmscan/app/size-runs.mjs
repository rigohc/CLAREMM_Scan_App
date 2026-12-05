export const productTypes = { calzado: 'Calzado', ropa: 'Ropa', accesorios: 'Accesorios', otros: 'Otros' };
export const inventoryUnit = type => type && type !== 'calzado' ? 'pieza' : 'par';
export const isDynamicType = type => Object.hasOwn(productTypes, type) && type !== 'calzado';
export const productCategory = product => product?.product_type ||
  (product?.source_system === 'rastro_dynamic_catalog' ? product.linea.toLowerCase() : 'calzado');
export const referenceKey = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().replace(/\s+/gu, ' ').toUpperCase();
export const matchesSizeRunBrand = (run, brand) => !run.size_brand || run.size_brand === referenceKey(brand);

export function dynamicSizeKey(value) {
  const raw = referenceKey(value).replace(/^([.,])(?=[0-9])/, '0$1');
  if (/^[0-9]{1,6}(?:[.,][0-9]{1,3})?$/.test(raw)) {
    const numeric = Number(raw.replace(',', '.'));
    if (numeric <= 0) return '';
    return Number.isInteger(numeric) ? numeric.toFixed(1) : String(numeric);
  }
  return /^[A-Z0-9][A-Z0-9/.-]{0,23}$/.test(raw) && /[A-Z]/.test(raw) ? raw : '';
}

export function orderedSizes({ mode, list, start, end, step }) {
  if (mode === 'range') {
    const parts = [start, end, step].map(dynamicSizeKey);
    const [first, last, increment] = parts.map(value => Math.round(Number(value) * 1000));
    const width = (last - first) / increment;
    if (parts.some(value => !value || !Number.isFinite(Number(value))) || first > last ||
      !Number.isInteger(width) || width >= 100) throw Error('El rango debe terminar en una talla de la secuencia y admitir hasta 100 tallas.');
    return Array.from({ length: width + 1 }, (_, index) => dynamicSizeKey((first + index * increment) / 1000));
  }
  const values = String(list ?? '').split(/[;\n]+/).map(dynamicSizeKey);
  if (values.length > 100 || values.some(value => !value) || new Set(values).size !== values.length) {
    throw Error('Escribe de 1 a 100 tallas distintas, separadas por punto y coma.');
  }
  return values;
}

export function barcodeStatus(value, format = '') {
  const code = String(value ?? '').trim();
  if (!code) return '';
  const known = { ean_13: 13, ean_8: 8, upc_a: 12, itf_14: 14 };
  if (format && !Object.hasOwn(known, format)) return 'unchecked';
  const length = known[format] || code.length;
  if (!Object.values(known).includes(length) || (!format && !/^\d+$/.test(code))) return 'unchecked';
  if (!/^\d+$/.test(code) || code.length !== length) return 'invalid';
  const digits = [...code].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - sum % 10) % 10 === check ? 'valid' : 'invalid';
}

export function labelPrice(value) {
  const raw = String(value ?? '').trim();
  if (!/^\$?\s*(?:\d{1,8}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(raw)) return '';
  return Number(raw.replace(/[$,\s]/g, '')).toFixed(2);
}
