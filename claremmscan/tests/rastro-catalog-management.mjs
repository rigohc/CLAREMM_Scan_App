import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import './rastro-identities.mjs';
import { catalogValues } from '../app/catalog-management.mjs';
import { parseCatalogRows, previewCatalog } from '../app/bulk-catalog.mjs';
import { catalogPhotoGroups, photoArchive } from '../app/catalog-photo-export.mjs';
import { findPhotographedProducts } from '../app/inventory-photo-search.mjs';
import { reviewCorrectionPreview, reviewWorkbookRows } from '../app/review-corrections.mjs';
import { styleKey } from '../app/inventory-domain.mjs';
import { createInventoryRepository,supabaseInventorySource } from '../app/inventory-repository.mjs';

const scope={organization:{id:'org'},user:{id:'editor'},canOperate:true,branches:[]};
const referenceChecks=[];
const supabase={
  rpc(name,params) {
    referenceChecks.push({name,params});
    return {abortSignal:async()=>({data:[]})};
  },
};
const bulkRepository=createInventoryRepository({context:scope,source:supabaseInventorySource(supabase,scope),
  isOnline:()=>true,writer:{managementAllowed:true}});
assert.equal(await bulkRepository.bulkCatalogReady(),true);
assert.deepEqual(referenceChecks,[{name:'rastro_catalog_references',params:{
  p_org:'org',p_field:'marca',p_prefix:'',p_after:'',p_all:false,
}}]);
bulkRepository.close();

const report = {};
const time = async (name,run) => {
  const start=performance.now();
  const result=await run();
  report[name]=Number((performance.now()-start).toFixed(2));
  return result;
};
const data = [
  { id:'a',estilo:'000034',color:'NEGRO',marca:'MUESTRA',corrida:'21.5-27',product_type:'calzado',linea:'DAMA',precio:399,updated_at:'revision-a',imagen:'a.png' },
  { id:'b',estilo:'0034',color:'BLANCO',marca:'MUESTRA',corrida:'21.50-27.0',product_type:'calzado',linea:'DAMA',precio:449,updated_at:'revision-b' },
  { id:'c',estilo:'000034',color:'BLANCO',marca:'MUESTRA',corrida:'15-21.5',product_type:'calzado',linea:'DAMA',precio:549,updated_at:'revision-c' },
];
const query = `000034`;
const calls=[];
const repository = {
  async barcodeMatch(code){calls.push(['barcode',code]);return code==='0000000120123'?[data[1]]:[];},
  async captureLookup(style){calls.push(['style',style]);return { products:data };},
  async list(){calls.push(['alternative']);return { rows:[] };},
  async catalogRows({ ids,styles }){return data.filter(row => ids ? ids.includes(row.id) : styles.includes(styleKey(row.estilo)));},
  async mediaCards(){return new Map();},
  async photo(){return { url:'synthetic://a.png' };},
};
const {values,sizes}=await time('prepararAltaMs',() => catalogValues({ estilo:'000034',color:'NEGRO',marca:'MUESTRA',
  product_type:'ropa',run:'R1',sizes:'2XG; 34',precio:'399' }));
assert.equal(values.estilo,'000034');
assert.deepEqual(sizes,['2XG','34.0']);
assert.throws(()=>catalogValues({...values,run:'',sizes:'2XG; 2XG'}),/distintas/);

const exact=await time('buscarEtiquetaMs',()=>findPhotographedProducts([{ style:query,brand:'MUESTRA',color:'NEGRO' }],repository,'all'));
assert.equal(exact[0].row.id,'a');
assert.equal((await findPhotographedProducts([{ barcode:'0000000120123',style:query }],repository,'all'))[0].row.id,'b');
const beforeBarcode = calls.length;
const duplicateLabels = [{ barcode: '0000000120123', style: query }, { decodedBarcode: '0000000120123', style: query }];
assert.deepEqual((await findPhotographedProducts(duplicateLabels, repository, 'all')).map(value => value.row.id), ['b']);
assert.deepEqual(calls.slice(beforeBarcode), [['barcode','0000000120123']]);
const queries=calls.length;
assert.deepEqual(await findPhotographedProducts([{ style:'00',barcode:'00' }],repository,'all'),[]);
assert.equal(calls.length,queries);

const prices=parseCatalogRows([['Estilo','Color','Precio','Ficha ID'],['000034','NEGRO','479','a']],'price');
assert.equal(prices[0].input.estilo,'000034');
assert.throws(()=>parseCatalogRows([['Ficha ID','Pares'],['a','0']],'price'),/existencias/);
const compiled=await time('previsualizarPrecioMs',()=>previewCatalog(prices,{ kind:'price',repository,branch:'nl' }));
assert.deepEqual(compiled[0].intents[0].records.map(row=>row.id),['a','b']);
assert.equal(compiled[0].diff.length,2);
const conflict=await previewCatalog(prices.concat({ line:3,input:{ id:'b',precio:'799' } }),{ kind:'price',repository,branch:'nl' });
assert.deepEqual(conflict.map(row=>row.state),['Conflicto','Conflicto']);
const empty=await previewCatalog([{input:{id:'a',marca:''}}],{kind:'patch',repository,branch:'nl'});
assert.equal(empty[0].state,'Sin cambios');

const bulk=Array.from({length:200},(_,i)=>({ line:i+2,input:{ estilo:'QACAT-'+(i+200),color:'AZUL',marca:'MUESTRA',product_type:'ropa',run:'R1',sizes:'2XG' } }));
const imported=await time('previsualizar200AltasMs',()=>previewCatalog(bulk,{ kind:'create',repository,branch:'nl' }));
assert.ok(imported.every(row=>row.state==='Nueva'&&row.intents[0].sizes[0]==='2XG'&&!row.intents[0].quantity));

const reading={id:'capture-1',sessionId:'session-1',branch:'nl',state:'review',revision:7,cloudVersion:3,reading:{style:'000034',color:'NEGRO'}};
const matrix=reviewWorkbookRows([reading]);
matrix[1][matrix[0].indexOf('Color')]='BLANCO';
const corrected=reviewCorrectionPreview(matrix,[reading])[0];
assert.deepEqual(corrected.patch,{color:'BLANCO'});
assert.equal(corrected.id,reading.id);
assert.equal(reviewCorrectionPreview(matrix,[{...reading,revision:8,reading:{...reading.reading,color:'BLANCO'}}])[0].state,'Sin cambios');
assert.equal(reviewCorrectionPreview(matrix,[{...reading,revision:8}])[0].state,'Requiere revisión');
assert.ok(reviewCorrectionPreview([matrix[0],matrix[1],matrix[1]],[reading]).every(row=>row.state==='Requiere revisión'));

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7N0AAAAASUVORK5CYII=','base64');
const signal=new AbortController().signal;
const groups=await catalogPhotoGroups(repository,{ scope:'selection', kind:'export', ids:data.map(row=>row.id) },signal);
const zip=await time('prepararZipMs',()=>photoArchive(groups,repository,'export',signal,{ fetcher:async()=>new Response(png) }));
assert.equal(zip.missing,2);
const contents=Buffer.from(await zip.archive.arrayBuffer());
assert.equal(contents.subarray(0,2).toString(),'PK');
assert.ok(contents.includes(Buffer.from('manifiesto.csv')));
assert.ok(contents.includes(Buffer.from('000034-NEGRO.png')));
console.log(JSON.stringify({ synthetic:true, checks:'catálogo, búsqueda, carga, precio, correcciones y ZIP SAZ', ...report },null,2));
