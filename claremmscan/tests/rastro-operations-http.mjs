import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadContext } from '../app/data.mjs';
import { operationsService } from '../app/operations-service.mjs';
import { movementFilters } from '../app/operations-domain.mjs';

const signal = () => AbortSignal.timeout(30_000);
const meta = (file, mode = 'sum') => ({ kind:'import', file, hash:'a'.repeat(64), mode });
const line = (style, color, size, quantity, extra = {}) => ({ style,color,size,quantity,...extra });
function memory() {
  const states = new Map();
  return { getItem:key => states.get(key), setItem:(key,value) => states.set(key,value), removeItem:key => states.delete(key) };
}

export async function operationsTests({ service, operator, viewer, outsider, valid, user, org, branch, product }) {
  const north = randomUUID();
  const peer = await user('carga-peer');
  const neighborContext = await loadContext(outsider.client,outsider.session);
  const neighbor = neighborContext.organization.id;
  const otherBranch = randomUUID();
  const otherProduct = randomUUID();
  const blank = randomUUID();
  const unavailable = await valid(service.from('products').select('id').eq('organization_id',org).eq('estilo','RI-380').single());
  await valid(service.from('organization_members').insert({ organization_id:org,user_id:peer.user.id,role:'editor',is_default:true }));
  await valid(service.from('branches').insert([
    { id:north,organization_id:org,code:'NUEVO_LEON',name:'Nuevo León de prueba' },
    { id:otherBranch,organization_id:neighbor,code:'NUEVO_LEON',name:'Norte externo sintético' },
  ]));
  await valid(service.from('products').update({ codigo_barras:'097640000340' }).in('id',[product,unavailable.id]));
  await valid(service.from('products').insert([
    { id:blank,organization_id:org,source_id:blank,source_system:'saz_precargado',match_key:'PRE06|ROJO',
      estilo:'PRE06',color:'ROJO',corrida:'21-22' },
    { id:otherProduct,organization_id:neighbor,source_id:otherProduct,source_system:'scanner',match_key:'000034|CAFE',
      estilo:'000034',color:'CAFE',corrida:'21-22' },
  ]));
  const [context, peerContext, viewerContext, foreignContext] = await Promise.all([
    loadContext(operator.client,operator.session),loadContext(peer.client,peer.session),
    loadContext(viewer.client,viewer.session),loadContext(outsider.client,outsider.session),
  ]);
  const store = memory();
  let invalidations = 0;
  const ops = operationsService(operator.client,context,{storage:store,onChange:()=>invalidations++});
  const second = operationsService(peer.client,peerContext,{storage:memory()});
  const foreign = operationsService(outsider.client,foreignContext,{storage:memory()});
  const view = operationsService(viewer.client,viewerContext,{storage:memory()});
  const snapshot = async branchId => ({
    stock:await valid(service.from('inventory_levels').select('variant_id,quantity').eq('branch_id',branchId).order('variant_id')),
    moves:await valid(service.from('inventory_movements_relational').select('id,previous_quantity,new_quantity').eq('branch_id',branchId).order('id')),
  });

  await assert.rejects(ops.prepare(branch,meta('juarez.xlsx'),[line('000034','CAFE','21.5',2)],signal()),{code:'42501'});
  await assert.rejects(view.prepare(north,meta('viewer.xlsx'),[line('000034','CAFE','21.5',2)],signal()),/permisos/);
  const cannotWrite = await viewer.client.rpc('rastro_ops_prepare',{p_org:org,p_branch:north,p_id:randomUUID(),p_meta:meta('denied.xlsx'),p_rows:[line('034','CAFE','21.5',1)]});
  assert.equal(cannotWrite.error.code,'42501');
  const request = [
    line('000034','CAFÉ','21.50',3,{ row:2,externalRef:'entrada-001' }),
    line('034','CAFE','21,5',2,{ row:3 }),
    line('NO-EXISTE','NEGRO','21.5',1,{ row:4 }),
    line('','',21.5,1,{ barcode:'097640000340',row:5 }),
    line('000034','CAFE','21.7',1,{ row:6 }),
    line('000034','CAFE','28.5',1,{ row:7 }),
    line('000034','CAFE','21.0',null,{ row:8 }),
  ];
  const initial = await snapshot(north);
  const preview = await ops.prepare(north,meta('carga-prueba.xlsx'),request,signal());
  assert.equal(preview.summary.ready,1);
  assert.equal(preview.summary.issues,5);
  const rows = await ops.lines(north,preview.id,null,signal());
  assert.deepEqual(rows.find(row=>row.verdict==='Lista').source_rows,[2,3]);
  assert.equal(rows.find(row=>row.verdict==='Lista').proposed,5);
  assert.ok(rows.some(row=>row.verdict==='Identidad ambigua'));
  assert.deepEqual(initial,await snapshot(north));
  assert.equal((await view.batch(north,preview.id,signal())).id,preview.id);
  assert.equal(await ops.batch(branch,preview.id,signal()),null);
  assert.equal(await foreign.batch(otherBranch,preview.id,signal()),null);
  const otherAccess = await outsider.client.rpc('rastro_ops_lines',{p_org:org,p_branch:north,p_id:preview.id,p_after:0,p_limit:30});
  assert.equal(otherAccess.error.code,'42501');

  let lost = false;
  const transport = {
    rpc: (method, params) => {
      const original = operator.client.rpc(method,params);
      if (method !== 'rastro_ops_commit' || lost) return original;
      return { abortSignal:async abort => {
        await valid(original.abortSignal(abort));
        lost = true;
        throw Error('Respuesta de red perdida');
      } };
    },
  };
  const unpredictable = operationsService(transport,context,{storage:store});
  await assert.rejects(unpredictable.commit(north,preview.id,'Conteo verificado',signal()),/perdida/);
  assert.equal(ops.pending().id,preview.id);
  const receipt = await ops.recover(signal());
  assert.equal(receipt.movements,1);
  assert.equal(receipt.netPairs,5);
  assert.equal(await ops.commit(north,preview.id,'Conteo verificado',signal()).then(result=>result.run),receipt.run);
  assert.ok(invalidations>=1);
  assert.equal(ops.pending(),null);
  assert.equal((await snapshot(north)).moves.length,1);
  assert.equal((await ops.lines(north,preview.id,null,signal())).find(row=>row.verdict==='Lista').movement_id,
    (await snapshot(north)).moves[0].id);
  assert.equal((await ops.movements(north,{ ...movementFilters({ query:'000034' }),reference:'entrada-001' },null,signal()))[0].next,5);

  const previousBeforeRace = await snapshot(north);
  const a = await ops.prepare(north,meta('set-A.xlsx','set'),[line('000034','CAFE','21.5',1)],signal());
  const b = await second.prepare(north,meta('set-B.xlsx','set'),[line('000034','CAFE','21.5',3)],signal());
  const t0 = performance.now();
  const race = await Promise.allSettled([ops.commit(north,a.id,'Operador A verificó',signal()),
    second.commit(north,b.id,'Operador B verificó',signal())]);
  const sameOrgMs = +(performance.now()-t0).toFixed(1);
  assert.equal(race.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(race.find(result=>result.status==='rejected').reason.code,'40001');
  assert.equal((await snapshot(north)).moves.length,previousBeforeRace.moves.length+1);

  const northWork = await ops.prepare(north,meta('nuevo-A.xlsx'),[line('000034','CAFE','21.5',2)],signal());
  const foreignWork = await foreign.prepare(otherBranch,meta('nuevo-B.xlsx'),[line('000034','CAFE','21.5',3)],signal());
  const t1 = performance.now();
  const parallel = await Promise.all([ops.commit(north,northWork.id,'Conteo de Norte A',signal()),
    foreign.commit(otherBranch,foreignWork.id,'Conteo de Norte B',signal())]);
  const separateOrgMs = +(performance.now()-t1).toFixed(1);
  assert.deepEqual(parallel.map(row=>row.netPairs),[2,3]);

  const newSize = await ops.prepare(north,meta('talla-nueva.xlsx'),[line('000034','CAFE','20.5',2)],signal());
  assert.equal((await ops.lines(north,newSize.id,null,signal()))[0].variant_id,null);
  await ops.commit(north,newSize.id,'Talla incluida en corrida',signal());
  assert.ok((await ops.lines(north,newSize.id,null,signal()))[0].variant_id);

  const beforeCut = await snapshot(north);
  const readRegistry = () => valid(service.from('saz_product_registry').select('id,lookup_key').eq('organization_id',org).order('id'));
  const beforeRegistry = await readRegistry();
  const cutoff = new Date(Date.now()-60_000).toISOString();
  const cut = await ops.prepare(north,{kind:'cut',provider:'saz',file:'corte-sintetico.xlsx',hash:'b'.repeat(64),cutoff},[
    line('000034','CAFÉ','21.5',0,{externalRef:'SAZ-01'}),
    line('000034','BLANCO','21.5',6,{externalRef:'SAZ-02'}),
    line('DESCONOCIDO','ROJO','21.5',6),
    line('ERR10','ROJO','',null,{issue:'El total del reporte no cuadra'}),
  ],signal());
  const differences = await ops.lines(north,cut.id,null,signal());
  assert.ok(differences.some(row=>row.verdict==='Rastro mayor'));
  assert.ok(differences.some(row=>row.verdict==='SAZ mayor'));
  assert.ok(differences.some(row=>row.verdict==='Producto sin correspondencia'));
  assert.ok(differences.some(row=>row.verdict==='Sin fila externa' && row.size==='20.5' && row.quantity===null));
  assert.equal(await ops.review(north,cut.id,'Verificar con el equipo',signal()).then(row=>row.actor),operator.user.id);
  await assert.rejects(second.review(north,cut.id,'Anotación competidora',signal()),{code:'40001'});
  await assert.rejects(ops.commit(north,cut.id,'Un corte no aplica stock',signal()),{code:'42501'});
  assert.deepEqual(beforeCut,await snapshot(north));
  assert.deepEqual(beforeRegistry,await readRegistry());
  assert.ok((await ops.registry(north,null,signal())).some(row=>row.product===blank && !row.registered));
  assert.ok((await ops.stock(north,null,signal())).some(row=>row.product===product && row.pairs>0));

  const revoked = await second.prepare(north,meta('revocado.xlsx'),[line('034','CAFE','21.5',1)],signal());
  await valid(service.from('organization_members').update({role:'viewer'}).eq('organization_id',org).eq('user_id',peer.user.id));
  await assert.rejects(second.commit(north,revoked.id,'Usuario revocado',signal()),{code:'42501'});
  assert.deepEqual(beforeCut,await snapshot(north));
  console.log(JSON.stringify({ operationsHTTP:'carga, respuesta perdida, concurrencia, permisos, corte y trazabilidad',
    sameOrgMs,separateOrgMs,cutStockUnchanged:true,northMovements:beforeCut.moves.length }));
  return { north, operationsCut:cut.id, operationsJuarez:branch };
}
