import { Button, Drawer, Select, h } from './components.mjs';
import { zipFiles } from './labels-export.mjs';
import { downloadReport } from './operations-files.mjs';
import { rowsCsv } from './sheet-export.mjs';
import { rasterMime } from '../lib/raster-format.mjs';
import { workflowError } from './errors.mjs';

const kinds = [{ id:'base',name:'Fotografías principales' },{ id:'export',name:'Fotografías para SAZ' },
  { id:'missing',name:'Manifiesto de faltantes e incompatibles' }];
const scopes = [{ id:'filters',name:'Resultados de los filtros' },{ id:'all',name:'Catálogo autorizado' }];
const filename = text => String(text || '').normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/[^a-z0-9-_]+/gi,'-').slice(0,80);

export async function photoArchive(rows, repository, kind, signal, fetcher = fetch) {
  const assets = await repository.mediaCards(rows.map(row => row.id),signal);
  const images = Object.create(null);
  const manifest = [['Ficha ID','Estilo','Color','Corrida','Archivo','Estado']];
  let missing=0;
  for (let offset=0;offset<rows.length;offset+=5) {
    const replies = await Promise.all(rows.slice(offset,offset+5).map(async row => {
      signal?.throwIfAborted();
      const card = assets.get(row.id);
      const path = kind==='base' && card?.detail ? card.detail : row.imagen;
      if (!path) return { row,error:'Sin fotografía' };
      try {
        const { url } = await repository.photo(path,signal);
        const response = await fetcher(url,{ signal });
        if (!response.ok) return { row,error:'Fotografía no disponible' };
        const blob = await response.blob();
        const limit = kind==='base' ? 2_000_000 : 102_400;
        if (!blob.size || blob.size>limit) return { row,error:'Excede el tamaño autorizado' };
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const mime = rasterMime(bytes);
        if (kind==='base' ? !['image/png','image/webp','image/jpeg'].includes(mime) : mime!=='image/png') {
          return { row,error:'Formato incompatible' };
        }
        const extension={ 'image/png':'png','image/jpeg':'jpg','image/webp':'webp' }[mime];
        return { row,bytes,name:[row.estilo,row.color,row.id].map(filename).join('-')+'.'+extension };
      } catch {
        if (signal?.aborted) throw signal.reason;
        return { row,error:'Fotografía no disponible' };
      }
    }));
    for (const { row,bytes,name,error } of replies) {
      if (bytes && kind!=='missing') images[name]=bytes;
      if (error) missing++;
      if (kind!=='missing' || error) manifest.push([row.id,row.estilo,row.color,row.corrida,name || '',error || 'Disponible']);
    }
  }
  images['manifiesto.csv']=new Uint8Array(await rowsCsv(manifest).arrayBuffer());
  return { archive:zipFiles(images),missing,entries:manifest.length-1 };
}

export function openCatalogPhotoExport({ repository, ids, filters, branch }) {
  let cursor=null;
  let selectedOffset=0;
  let part=1;
  let kind='export';
  let scope=ids?.length?'selection':'filters';
  const task=new AbortController();
  const status=h('p',{ role:'status' },'Cada ZIP contiene hasta 40 fichas e incluye un manifiesto.');
  const download=Button({ label:'Descargar ZIP',kind:'primary',onClick:() => run() });
  const dialog=Drawer({ title:'Exportar fotografías',content:h('div',{ class:'product-tab-content' },
    Select({ id:'catalog-photo-scope',label:'Alcance',current:scope,values:ids?.length?[{ id:'selection',name:'Productos seleccionados' },...scopes]:scopes,
      onChange:value => { scope=value; reset(); } }),
    Select({ id:'catalog-photo-kind',label:'Fotografías',current:kind,values:kinds,onChange:value => { kind=value; reset(); } }),
    status),actions:[download] });
  dialog.addEventListener('close',() => task.abort(),{ once:true });
  function reset() { cursor=null; selectedOffset=0; part=1; download.disabled=false; download.textContent='Descargar ZIP'; }
  async function run() {
    download.disabled=true;
    try {
      const selected = scope==='selection';
      const chunk = selected ? ids.slice(selectedOffset,selectedOffset+40) : null;
      const response = selected ? { rows:await repository.catalogRows({ ids:chunk },task.signal) } :
        await repository.list({ branch:scope==='all'?'all':branch,filters:scope==='all'?undefined:filters,
          pageSize:20,cursor,mode:'catalog' },task.signal);
      const byId = new Map(response.rows.map(row => [row.id,row]));
      const rows = selected ? chunk.map(id => byId.get(id) || { id }) : response.rows;
      if (!rows.length) { status.textContent='Sin fichas para exportar.'; return; }
      const result = await photoArchive(rows,repository,kind,task.signal);
      task.signal.throwIfAborted();
      downloadReport(result.archive,'Rastro_Fotografias_' + kind + '_' + part + '.zip');
      selectedOffset+=rows.length;
      cursor=response.next;
      const more=selected ? selectedOffset<ids.length : Boolean(cursor);
      part++;
      status.textContent=rows.length + ' fichas comprobadas. ' + result.missing + ' con fotografía faltante o incompatible.';
      if (more) { download.textContent='Descargar siguiente ZIP'; download.disabled=false; }
    } catch(error) {
      if (!task.signal.aborted) { status.textContent=workflowError(error,'exportar las fotografías'); download.disabled=false; }
    }
  }
  return dialog;
}
