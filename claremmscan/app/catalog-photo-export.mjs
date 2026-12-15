import { Button, Drawer, Select, h } from './components.mjs';
import { zipFiles } from './labels-export.mjs';
import { downloadReport } from './operations-files.mjs';
import { rowsCsv } from './sheet-export.mjs';
import { rasterMime, rasterSize } from '../lib/raster-format.mjs';
import { workflowError } from './errors.mjs';

const kinds = [{ id:'export',name:'Fotografías para SAZ' },{ id:'base',name:'Fotografías principales' },
  { id:'missing',name:'Manifiesto de faltantes e incompatibles' }];
const scopes = [{ id:'all',name:'Catálogo autorizado' },{ id:'filters',name:'Resultados de los filtros' }];
const extensions = { 'image/png':'png', 'image/jpeg':'jpg', 'image/webp':'webp' };
const partBytes = 96 * 1024 * 1024;
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
const filenamePart = value => value.replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
// Mismos alias y formato que rastro_private.media_filename.
const colorAliases = new Map([['NB','NEGRO BLANCO'], ['N/B','NEGRO BLANCO'], ['BN','BLANCO NEGRO'],
  ['B/N','BLANCO NEGRO'], ['FUCSIA','FIUSHA'], ['FUCHSIA','FIUSHA']]);

function sazName(row) {
  const style = filenamePart(normalize(row.estilo));
  const rawColor = normalize(row.color);
  const color = filenamePart(colorAliases.get(rawColor) || rawColor);
  return style && color ? style + '-' + color + '.png' : '';
}

export async function catalogPhotoGroups(repository, { ids, scope, kind, filters, branch }, signal) {
  const groups = new Map();
  function add(rows) {
    for (const row of rows) {
      const name = kind === 'base' ? '' : sazName(row);
      const key = name || row.id;
      if (!groups.has(key)) groups.set(key, { name, rows: [] });
      groups.get(key).rows.push(row);
    }
  }
  if (scope === 'selection') {
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      const rows = await repository.catalogRows({ ids: batch }, signal);
      const byId = new Map(rows.map(row => [row.id, row]));
      add(batch.map(id => byId.get(id) || { id }));
    }
  } else {
    let cursor = null;
    do {
      signal?.throwIfAborted();
      const response = scope === 'all' && kind === 'export' && repository.catalogPhotoPage
        ? await repository.catalogPhotoPage(cursor, signal)
        : await repository.list({ branch: scope === 'all' ? 'all' : branch, filters: scope === 'all' ? undefined : filters,
          pageSize: 100, cursor, mode: 'catalog' }, signal);
      if (response.wait) throw Object.assign(Error(response.wait), { code: 'validation' });
      add(response.rows);
      cursor = response.next;
    } while (cursor);
  }
  return [...groups.values()];
}

async function readPhoto(path, repository, kind, signal, fetcher) {
  if (!path) return { error:'Sin fotografía' };
  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted();
    try {
      const timeout = AbortSignal.timeout(20_000);
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const { url } = await repository.photo(path, requestSignal, attempt > 0);
      const response = await fetcher(url, { signal: requestSignal });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 429 || response.status >= 500) continue;
        break;
      }
      const blob = await response.blob();
      if (blob.size > (kind === 'base' ? 2_000_000 : 102_400)) return { error:'Excede el tamaño autorizado' };
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const mime = rasterMime(bytes);
      if ((kind === 'base' ? !extensions[mime] : mime !== 'image/png') || !rasterSize(bytes, mime)) {
        return { error:'Formato incompatible o archivo incompleto' };
      }
      return { bytes, extension: extensions[mime] };
    } catch {
      signal?.throwIfAborted();
    }
  }
  return { error:'Fotografía no disponible' };
}

async function collectGroup({ name, rows }, repository, assets, kind, signal, fetcher) {
  const byPath = new Map();
  const variants = [];
  const results = [];
  for (const row of rows) {
    const path = kind === 'base' ? assets?.get(row.id)?.detail || row.imagen : row.imagen;
    if (!byPath.has(path)) byPath.set(path, await readPhoto(path, repository, kind, signal, fetcher));
    const { bytes, extension, error } = byPath.get(path);
    if (error || (kind !== 'base' && !name)) {
      results.push({ row, error: error || 'Falta estilo o color para nombrar el PNG' });
      continue;
    }
    let variant = variants.find(item => item.bytes === bytes ||
      (item.bytes.length === bytes.length && item.bytes.every((byte, index) => byte === bytes[index])));
    if (!variant) {
      const id = filenamePart(normalize(row.id));
      const mainName = [row.estilo, row.color, row.id].map(value => filenamePart(normalize(value))).join('-');
      variant = { bytes, name: name || mainName + '.' + extension, id };
      variants.push(variant);
    }
    results.push({ row, variant });
  }
  if (variants.length > 1) {
    for (const variant of variants) variant.name = 'revisar-coincidencias/' + variant.id + '/' + variant.name;
    for (const item of results) if (item.variant) item.error = 'Varias fotos diferentes para el mismo nombre SAZ';
  }
  return results;
}

export async function photoArchive(groups, repository, kind, signal, { offset = 0, onProgress = () => {}, fetcher = fetch } = {}) {
  const images = Object.create(null);
  const manifest = [['Ficha ID','Estilo','Color','Corrida','Archivo','Estado']];
  let bytes = 0, missing = 0, files = 0, processed = 0;
  let index = offset;
  while (index < groups.length && bytes < partBytes) {
    signal?.throwIfAborted();
    const batch = groups.slice(index, index + 12);
    const assets = kind === 'base' ? await repository.mediaCards(batch.flatMap(group => group.rows.map(row => row.id)), signal) : null;
    const results = await Promise.all(batch.map(group => collectGroup(group, repository, assets, kind, signal, fetcher)));
    for (const { row, variant, error } of results.flat()) {
      if (variant && kind !== 'missing' && !images[variant.name]) {
        images[variant.name] = variant.bytes;
        bytes += variant.bytes.length;
        files++;
      }
      if (error) missing++;
      if (kind !== 'missing' || error) manifest.push([row.id,row.estilo,row.color,row.corrida,variant?.name || '',error || 'Disponible']);
      processed++;
    }
    index += batch.length;
    onProgress(processed);
  }
  images['manifiesto.csv'] = new Uint8Array(await rowsCsv(manifest).arrayBuffer());
  return { archive: zipFiles(images), missing, files, processed, next: index < groups.length ? index : null };
}

export function openCatalogPhotoExport({ repository, ids, filters, branch }) {
  let groups;
  let offset = 0;
  let part = 1;
  let processed = 0, files = 0, missing = 0, total = 0;
  let kind = 'export';
  let scope = ids?.length ? 'selection' : 'all';
  const task = new AbortController();
  const intro = 'Reúne las fotografías en un ZIP. Los PNG para SAZ se guardan con su nombre de estilo y color.';
  const status = h('p', { role:'status' }, intro);
  const download = Button({ label:'Descargar ZIP', kind:'primary', onClick:() => run() });
  const scopeField = Select({ id:'catalog-photo-scope', label:'Alcance', current:scope,
    values:ids?.length ? [{ id:'selection', name:'Productos seleccionados' }, ...scopes] : scopes,
    onChange:value => { scope = value; reset(); } });
  const kindField = Select({ id:'catalog-photo-kind', label:'Fotografías', current:kind, values:kinds,
    onChange:value => { kind = value; reset(); } });
  const controls = [scopeField, kindField].map(field => field.querySelector('select'));
  const dialog = Drawer({ title:'Exportar fotografías',
    content:h('div', { class:'product-tab-content' }, scopeField, kindField, status), actions:[download] });
  dialog.addEventListener('close', () => task.abort(), { once:true });

  function reset() {
    groups = undefined;
    offset = processed = files = missing = total = 0;
    part = 1;
    download.disabled = false;
    download.textContent = 'Descargar ZIP';
    status.textContent = intro;
  }

  async function run() {
    download.disabled = true;
    controls.forEach(control => { control.disabled = true; });
    try {
      if (!groups) {
        status.textContent = 'Consultando las fichas del catálogo…';
        groups = await catalogPhotoGroups(repository, { ids, scope, kind, filters, branch }, task.signal);
        total = groups.reduce((count, group) => count + group.rows.length, 0);
      }
      task.signal.throwIfAborted();
      if (!total) {
        status.textContent = 'Sin fichas para exportar en este alcance.';
        download.disabled = false;
        return;
      }
      const progress = count => { status.textContent = `Revisando fotografías · ${processed + count} de ${total} fichas`; };
      progress(0);
      const result = await photoArchive(groups, repository, kind, task.signal, { offset, onProgress: progress });
      task.signal.throwIfAborted();
      downloadReport(result.archive, `Rastro_Fotografias_${kind}${result.next || part > 1 ? '_' + part : ''}.zip`);
      processed += result.processed;
      files += result.files;
      missing += result.missing;
      status.textContent = `${processed} de ${total} fichas revisadas. ${files} archivos preparados. ${missing} fichas con incidencias en el manifiesto.`;
      if (result.next) {
        offset = result.next;
        part++;
        download.textContent = 'Descargar siguiente ZIP';
        download.disabled = false;
      }
    } catch (error) {
      if (!task.signal.aborted) {
        status.textContent = workflowError(error, 'exportar las fotografías');
        download.disabled = false;
      }
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  }
  return dialog;
}
