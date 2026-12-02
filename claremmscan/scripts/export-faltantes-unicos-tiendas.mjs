#!/usr/bin/env node
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const workspaceDir = path.resolve(scriptDir, '../..');
const XLSX = require(path.join(workspaceDir, 'CLAREMM Zapateria/backend/node_modules/xlsx'));

function readEnv(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).flatMap(line => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1].startsWith('#')) return [];
    return [[match[1], match[2].replace(/^(['"])(.*)\1$/, '$2')]];
  }));
}

const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
const text = value => String(value ?? '').trim();
const estiloText = value => (typeof value === 'number' && Number.isFinite(value) ? String(Math.trunc(value)) : text(value));
const compactEstilo = value => normalize(estiloText(value)).replace(/\s+/g, '').replace(/^0+(?=\d)/, '');
const estiloKeys = value => {
  const raw = normalize(estiloText(value));
  const compact = compactEstilo(raw);
  const hyphenless = compact.replace(/-/g, '');
  const keys = [raw, compact, hyphenless];
  if (/^\d+$/.test(hyphenless)) {
    for (let length = hyphenless.length; length <= Math.max(6, hyphenless.length); length += 1) {
      keys.push(hyphenless.padStart(length, '0'));
    }
  }
  return [...new Set(keys.filter(Boolean))];
};
const colorKey = value => {
  const spaced = normalize(value).replace(/[\/]+/g, ' ').replace(/\s+/g, ' ');
  if (spaced === 'N B' || spaced === 'NB') return 'NEGRO BLANCO';
  if (spaced === 'B N' || spaced === 'BN') return 'BLANCO NEGRO';
  if (spaced === 'FUCSIA' || spaced === 'FUCHSIA') return 'FIUSHA';
  return spaced;
};
const sizeKey = value => {
  const parsed = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed.toFixed(1) : '';
};
const chunks = (values, size = 60) => Array.from({ length: Math.ceil((values || []).length / size) }, (_, i) => values.slice(i * size, i * size + size));

const SIZE_HEADERS = [];
for (let size = 10; size <= 31 + 1e-9; size += 0.5) SIZE_HEADERS.push(size.toFixed(1));
const HEADERS = [
  'Estilo', 'Color', 'Tienda', 'Acabado', 'Descripcion', 'Corrida', 'Estado', 'Fecha Alta',
  'Linea', 'Sublinea', 'Plantilla', 'Suela', 'Departamento', 'Tacon', 'Forro', 'Temporada',
  'Clasificacion', 'Marca', 'Proveedor', 'Costo', 'Precio', 'Status', 'Observaciones',
  'Catalogo', 'Comprador', 'Pagina', 'imagen', ...SIZE_HEADERS, 'Total Existencia', 'Tiene existencia',
];
const PRODUCT_SELECT = 'id,estilo,color,marca,proveedor,temporada,sublinea,departamento,clasificacion,linea,corrida,acabado,precio,estado,imagen,descripcion,activo,created_at,source_system';

const sourcePath = '/Users/laclavees12345/Downloads/Estilos_No_Existentes_SAZ.xlsx';
const wbIn = XLSX.readFile(sourcePath, { raw: true });
const sheet = wbIn.Sheets['Faltantes Únicos'] || wbIn.Sheets['Faltantes Unicos'];
if (!sheet) throw new Error('No está la pestaña Faltantes Únicos');
const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
const estilos = [];
for (const row of matrix) {
  const marker = String(row[0] ?? '').trim();
  const estilo = estiloText(row[1]);
  if (!/^\d+$/.test(marker) || !estilo) continue;
  estilos.push({
    n: Number(marker),
    estilo,
    compact: compactEstilo(estilo),
    apariciones: Number(row[2] || 0) || 0,
    estatus: String(row[4] ?? '').trim(),
  });
}
if (!estilos.length) throw new Error('No se leyeron estilos de Faltantes Únicos');
console.error(`Estilos únicos: ${estilos.length}`);

const env = { ...readEnv(path.join(scriptDir, '../.env.local')), ...process.env };
const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
const apiKey = env.SUPABASE_PUBLISHABLE_KEY || '';
const email = String(env.SUPABASE_MIGRATION_EMAIL || '').trim();
const password = String(env.SUPABASE_MIGRATION_PASSWORD || '').trim();
const authResponse = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: 'POST', headers: { apikey: apiKey, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
const auth = await authResponse.json();
if (!authResponse.ok || !auth.access_token) throw new Error(`Auth: ${auth.error_description || auth.message || authResponse.status}`);
const httpHeaders = { apikey: apiKey, Authorization: `Bearer ${auth.access_token}` };

async function rest(resource) {
  const response = await fetch(`${url}/rest/v1/${resource}`, { headers: { ...httpHeaders, Prefer: 'count=none' } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${resource.split('?')[0]}: ${body?.message || body?.hint || response.status}`);
  return body || [];
}

async function allRows(resource, pageSize = 1000) {
  const result = [];
  for (let offset = 0; ; offset += pageSize) {
    const separator = resource.includes('?') ? '&' : '?';
    const rows = await rest(`${resource}${separator}limit=${pageSize}&offset=${offset}`);
    result.push(...rows);
    if (rows.length < pageSize) return result;
  }
}

const memberships = await rest(`organization_members?select=organization_id&user_id=eq.${encodeURIComponent(auth.user.id)}`);
const organization = (await rest(`organizations?select=id,name&id=in.(${memberships.map(row => row.organization_id).join(',')})`)).find(row => normalize(row.name) === 'CLAREMM');
if (!organization) throw new Error('No está la org CLAREMM');
const branches = (await rest(`branches?select=id,code,name,active&organization_id=eq.${organization.id}&active=eq.true`)).filter(Boolean);
const juarez = branches.find(row => normalize(row.code).replace(/ /g, '_') === 'JUAREZ');
const nl = branches.find(row => normalize(row.code).replace(/ /g, '_') === 'NUEVO_LEON');
const storeOrder = [juarez, nl].filter(Boolean);
console.error(`Tiendas: ${storeOrder.map(row => row.code).join(', ')}`);

const wantedKeys = [...new Set(estilos.flatMap(row => estiloKeys(row.estilo)))];
const compactWanted = new Set(estilos.map(row => row.compact));
const products = [];
const seen = new Set();
console.error(`Buscando ${wantedKeys.length} claves de estilo…`);
for (const group of chunks(wantedKeys, 40)) {
  const encoded = group.map(value => `"${String(value).replace(/"/g, '')}"`).join(',');
  const rows = await rest(`products?select=${PRODUCT_SELECT}&organization_id=eq.${organization.id}&estilo=in.(${encoded})&limit=1000`);
  for (const product of rows) {
    if (!compactWanted.has(compactEstilo(product.estilo)) || seen.has(product.id)) continue;
    seen.add(product.id);
    products.push(product);
  }
}
console.error(`Fichas encontradas: ${products.length}`);

const variants = [];
for (const group of chunks(products.map(row => row.id), 50)) {
  if (!group.length) continue;
  variants.push(...await rest(`product_variants?select=id,product_id,size&product_id=in.(${group.join(',')})&limit=1000`));
}
console.error(`Variantes: ${variants.length}`);
const variantById = new Map(variants.map(row => [row.id, row]));
const qty = new Map();
let levelCalls = 0;
for (const group of chunks(variants.map(row => row.id), 80)) {
  if (!group.length) continue;
  levelCalls += 1;
  const levels = await rest(`inventory_levels?select=branch_id,variant_id,quantity&quantity=gt.0&variant_id=in.(${group.join(',')})&limit=1000`);
  for (const level of levels) {
    const variant = variantById.get(level.variant_id);
    const size = sizeKey(variant?.size);
    const quantity = Math.trunc(Number(level.quantity) || 0);
    if (!variant || !size || quantity <= 0) continue;
    const key = `${variant.product_id}|${level.branch_id}|${size}`;
    qty.set(key, (qty.get(key) || 0) + quantity);
  }
}
console.error(`Existencias leídas (${levelCalls} lotes)`);

function storeName(branch) {
  const code = normalize(branch.code).replace(/ /g, '_');
  if (code === 'JUAREZ') return 'JUAREZ';
  if (code === 'NUEVO_LEON') return 'NUEVO_LEON';
  return branch.name || branch.code;
}
function emptySizeBag() {
  return Object.fromEntries(SIZE_HEADERS.map(size => [size, '']));
}
function productToBase(product, requested) {
  return {
    Estilo: product?.estilo || requested?.estilo || '',
    Color: product?.color || '',
    Acabado: product?.acabado || '',
    Descripcion: '',
    Corrida: product?.corrida || '',
    Estado: product ? (product.activo === false ? 'INACTIVO' : (product.estado || '')) : 'NO EXISTE EN SUPABASE',
    'Fecha Alta': product?.created_at ? String(product.created_at).slice(0, 10) : '',
    Linea: product?.linea || '',
    Sublinea: product?.sublinea || '',
    Plantilla: '',
    Suela: '',
    Departamento: product?.departamento || 'CALZADO',
    Tacon: '',
    Forro: '',
    Temporada: product?.temporada || 'CLAREMM 26',
    Clasificacion: product?.clasificacion || '',
    Marca: product?.marca || '',
    Proveedor: product?.proveedor || '',
    Costo: '',
    Precio: product?.precio || '',
    Status: 1,
    Observaciones: product ? '' : 'El estilo de Faltantes Únicos no está en Supabase',
    Catalogo: '',
    Comprador: '',
    Pagina: '',
    imagen: product?.imagen || '',
  };
}
function sizeRow(productId, branchId) {
  const bag = emptySizeBag();
  let total = 0;
  for (const size of SIZE_HEADERS) {
    const quantity = qty.get(`${productId}|${branchId}|${size}`) || 0;
    if (quantity > 0) {
      bag[size] = quantity;
      total += quantity;
    }
  }
  return { bag, total };
}

const productsByCompact = new Map();
for (const product of products) {
  const key = compactEstilo(product.estilo);
  if (!productsByCompact.has(key)) productsByCompact.set(key, []);
  productsByCompact.get(key).push(product);
}

const inventoryRows = [];
const missingEstilos = [];
const foundEstilos = [];
for (const requested of estilos) {
  const all = productsByCompact.get(requested.compact) || [];
  const list = all.filter(product => product.activo !== false);
  const use = list.length ? list : all;
  if (!use.length) {
    missingEstilos.push(requested);
    const base = productToBase(null, requested);
    for (const branch of storeOrder) {
      inventoryRows.push({ ...base, Tienda: storeName(branch), ...emptySizeBag(), 'Total Existencia': 0, 'Tiene existencia': 'NO' });
    }
    continue;
  }
  foundEstilos.push(requested.estilo);
  for (const product of use.sort((a, b) => colorKey(a.color).localeCompare(colorKey(b.color), 'es'))) {
    for (const branch of storeOrder) {
      const { bag, total } = sizeRow(product.id, branch.id);
      inventoryRows.push({
        ...productToBase(product, requested),
        Tienda: storeName(branch),
        ...bag,
        'Total Existencia': total,
        'Tiene existencia': total > 0 ? 'SI' : 'NO',
      });
    }
  }
}

inventoryRows.sort((a, b) =>
  compactEstilo(a.Estilo).localeCompare(compactEstilo(b.Estilo), 'es')
  || colorKey(a.Color).localeCompare(colorKey(b.Color), 'es')
  || String(a.Tienda).localeCompare(String(b.Tienda), 'es')
);

const withStock = inventoryRows.filter(row => row['Tiene existencia'] === 'SI');
const juarezPairs = inventoryRows.filter(row => row.Tienda === 'JUAREZ').reduce((sum, row) => sum + Number(row['Total Existencia'] || 0), 0);
const nlPairs = inventoryRows.filter(row => row.Tienda === 'NUEVO_LEON').reduce((sum, row) => sum + Number(row['Total Existencia'] || 0), 0);

const porTienda = estilos.map(requested => {
  const group = (productsByCompact.get(requested.compact) || []).filter(product => product.activo !== false);
  const juarezQty = juarez ? group.reduce((sum, product) => sum + sizeRow(product.id, juarez.id).total, 0) : 0;
  const nlQty = nl ? group.reduce((sum, product) => sum + sizeRow(product.id, nl.id).total, 0) : 0;
  return {
    Estilo: requested.estilo,
    'Fichas en Supabase': group.length,
    'Pares JUAREZ': juarezQty,
    'Pares NUEVO_LEON': nlQty,
    'Tiene JUAREZ': juarezQty > 0 ? 'SI' : 'NO',
    'Tiene NUEVO_LEON': nlQty > 0 ? 'SI' : 'NO',
    'Dónde tiene existencia': [juarezQty > 0 ? 'JUAREZ' : null, nlQty > 0 ? 'NUEVO_LEON' : null].filter(Boolean).join(', ') || 'NINGUNA',
    'Dónde NO tiene': [juarezQty > 0 ? null : 'JUAREZ', nlQty > 0 ? null : 'NUEVO_LEON'].filter(Boolean).join(', ') || '—',
  };
});

const resumen = [
  { Métrica: 'Estilos únicos pedidos (Faltantes Únicos)', Cantidad: estilos.length },
  { Métrica: 'Estilos encontrados en Supabase', Cantidad: foundEstilos.length },
  { Métrica: 'Estilos NO encontrados en Supabase', Cantidad: missingEstilos.length },
  { Métrica: 'Fichas activas', Cantidad: products.filter(product => product.activo !== false).length },
  { Métrica: 'Filas exportadas (ficha × tienda)', Cantidad: inventoryRows.length },
  { Métrica: 'Filas CON existencia', Cantidad: withStock.length },
  { Métrica: 'Pares JUAREZ', Cantidad: juarezPairs },
  { Métrica: 'Pares NUEVO_LEON', Cantidad: nlPairs },
];
const noEncontrados = missingEstilos.map(row => ({
  Estilo: row.estilo,
  Compacto: row.compact,
  Apariciones: row.apariciones,
  'Estatus SAZ origen': row.estatus,
  Resultado: 'No existe en Supabase',
}));

function sheetFrom(rows, header) {
  return XLSX.utils.json_to_sheet(rows, { header });
}

const out = XLSX.utils.book_new();
const inventarioSheet = sheetFrom(inventoryRows, HEADERS);
inventarioSheet['!cols'] = HEADERS.map(name => ({ wch: Math.min(22, Math.max(10, name.length + 2)) }));
XLSX.utils.book_append_sheet(out, inventarioSheet, 'Inventario');
XLSX.utils.book_append_sheet(out, sheetFrom(porTienda, Object.keys(porTienda[0] || {})), 'Por estilo y tienda');
XLSX.utils.book_append_sheet(out, sheetFrom(resumen, ['Métrica', 'Cantidad']), 'Resumen');
if (noEncontrados.length) XLSX.utils.book_append_sheet(out, sheetFrom(noEncontrados, Object.keys(noEncontrados[0])), 'No encontrados');

const stamp = new Date().toISOString().slice(0, 10);
const fileName = `CLAREMM_Faltantes_Unicos_SAZ_por_tienda_${stamp}.xlsx`;
const dest1 = path.join(workspaceDir, 'entregables', fileName);
const dest2 = path.join('/Users/laclavees12345/Downloads', fileName);
fs.mkdirSync(path.dirname(dest1), { recursive: true });
XLSX.writeFile(out, dest1);
fs.copyFileSync(dest1, dest2);
console.log(JSON.stringify({
  ok: true,
  file: dest2,
  also: dest1,
  estilos: estilos.length,
  encontrados: foundEstilos.length,
  no_encontrados: missingEstilos.map(row => row.estilo),
  fichas: products.filter(product => product.activo !== false).length,
  filas: inventoryRows.length,
  con_existencia: withStock.length,
  pares_juarez: juarezPairs,
  pares_nl: nlPairs,
  tiendas: storeOrder.map(row => storeName(row)),
}, null, 2));
