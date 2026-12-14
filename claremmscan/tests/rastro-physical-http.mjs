import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import './rastro-identities.mjs';
import { supabaseInventorySource, createInventoryRepository } from '../app/inventory-repository.mjs';

const deps = createRequire(resolve(process.env.RASTRO_TEST_DEPS, 'package.json'));
const { createClient } = deps('@supabase/supabase-js');
const { Client } = deps('pg');
const env = Object.fromEntries((await readFile(process.env.RASTRO_SUPABASE_STATUS_FILE, 'utf8')).split('\n')
  .filter(l => /^[A-Z0-9_]+=/.test(l)).map(l => [l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).replace(/^"|"$/g,'')]));
const api = new URL(env.API_URL), db = new URL(env.DB_URL);
assert.ok([api,db].every(url => ['localhost','127.0.0.1','[::1]'].includes(url.hostname)));
const client = key => createClient(api.href, key, { auth: { persistSession: false, autoRefreshToken: false } });
const service = client(env.SERVICE_ROLE_KEY);
const id = randomUUID;
const [org,other,juarez,nl,foreign,shoe,apparel,sibling,unlocated,run] = Array.from({ length: 10 }, id);
const started = Date.now();
async function ok(query) {
  const { data, error } = await query;
  if (error) throw Error([error.code,error.message,error.details].filter(Boolean).join(' '));
  return data;
}
async function createUser(role) {
  const email = role + '-' + id() + '@rastro.test';
  const password = id() + 'Az!';
  const { user } = await ok(service.auth.admin.createUser({ email,password,email_confirm:true }));
  const connection = client(env.ANON_KEY);
  await ok(connection.auth.signInWithPassword({ email,password }));
  return { id:user.id,role,connection };
}
const [admin,editor,operator,viewer,stranger] = await Promise.all(['admin','editor','operator','viewer','stranger'].map(createUser));
await ok(service.from('organizations').insert([
  { id:org,name:'Inventario físico aislado',created_by:admin.id }, { id:other,name:'Vecino',created_by:stranger.id },
]));
await ok(service.from('organization_members').insert([admin,editor,operator,viewer,stranger].map(member => ({
  organization_id:member===stranger?other:org,user_id:member.id,role:member===stranger?'admin':member.role,
}))));
await ok(service.from('branches').insert([
  { id:juarez,organization_id:org,code:'JUAREZ',name:'Juárez prueba' },
  { id:nl,organization_id:org,code:'NUEVO_LEON',name:'Nuevo León prueba' },
  { id:foreign,organization_id:other,code:'JUAREZ',name:'Sucursal externa' },
]));
const pg = new Client(db.href);
await pg.connect();
try {
  await pg.query('insert into rastro_private.scopes values($1,$2,$3)', [org,operator.id,juarez]);
  await pg.query("insert into public.corridas(id,organization_id,linea,nombre,product_type,incremento,size_values,size_system,size_brand) values ($1,$2,'ROPA','CH a 2XG','ropa',null,array['CH','M','32.0','2XG'],'MX','MUESTRA')",[run,org]);
} finally { await pg.end(); }
await ok(service.from('products').insert([
  { id:shoe,estilo:'000034',color:'NEGRO',corrida:'17.5-21.5',linea:'NIÑAS' },
  { id:sibling,estilo:'000034',color:'BLANCO',corrida:'21.5-27',linea:'NIÑAS' },
  { id:unlocated,estilo:'OTRO01',color:'CAFE',corrida:'18-21.5',linea:'NIÑAS' },
  { id:apparel,estilo:'RTEST',color:'MARINO',corrida:'CH a 2XG',linea:'ROPA',product_type:'ropa',size_run_id:run },
].map(row => ({ ...row, organization_id:org,marca:'MUESTRA',source_system:row.id===apparel?'rastro_dynamic_catalog':'scanner',
  source_id:row.id,match_key:row.estilo+'|'+row.color+'|MUESTRA' })), { defaultToNull:false }));
const previous = id();
await ok(service.from('product_variants').insert({ id:previous,product_id:shoe,size:'18' }));
await ok(service.from('inventory_levels').insert([
  { branch_id:juarez,variant_id:previous,quantity:12 }, { branch_id:nl,variant_id:previous,quantity:4 },
]));

const facts = (member,product=shoe,branch=juarez) => member.connection.rpc('rastro_physical_facts',{ p_org:org,p_product:product,p_branch:branch });
const command = (member,p_command) => member.connection.rpc('rastro_physical_command',{ p_org:org,p_command });
const base = (data,op,extra={}) => ({ productId:data.product.id,revision:data.revision,op,branch:juarez,eventId:id(),...extra });
const levels = () => ok(service.from('inventory_levels').select('branch_id,variant_id,quantity').in('branch_id',[juarez,nl]).order('branch_id').order('variant_id'));
const before = await levels();
const initial = await ok(facts(admin));
const placed = await ok(command(admin,base(initial,'assign',{ place:{room:'Cuarto A',zone:'Zapatos',shelf:'E-01'},position:'Nivel 2' })));
await ok(command(editor,base(initial,'assign',{place:{room:'Cuarto B',zone:'Zapatos',shelf:'E-03'}})));
await ok(command(admin,base(initial,'assign',{branch:nl,place:{room:'Almacén',zone:'Resguardo',shelf:'N-02'}})));
assert.equal((await ok(facts(viewer,shoe,null))).locations.length,3);
assert.equal((await ok(facts(operator))).locations.length,2);
assert.equal((await facts(operator,shoe,nl)).error?.code,'42501');
assert.equal((await facts(stranger)).error?.code,'42501');
assert.equal((await command(viewer,base(initial,'assign',{place:{room:'Uno',shelf:'A'}}))).error?.code,'42501');
assert.equal((await command(operator,base(initial,'assign',{branch:foreign,place:{room:'Uno',shelf:'A'}}))).error?.code,'42501');
const first = (await ok(facts(admin))).locations.find(row=>row.id===placed.assignment);
await ok(command(admin,base(initial,'edit',{assignment:first.id,assignmentRevision:first.revision,place:{room:'Cuarto A',zone:'Zapatos',shelf:'E-02'},variant:previous})));
assert.equal((await command(admin,base(initial,'retire',{assignment:first.id,assignmentRevision:first.revision}))).error?.code,'40001');
const after = await ok(facts(admin));
assert.equal(after.locations.find(row=>row.id===first.id).shelf,'E-02');
assert.equal(after.locations.find(row=>row.id===first.id).size,'18.0');
assert.deepEqual(await levels(),before);

const context = { organization:{id:org}, user:{id:admin.id}, branches:[{id:juarez,code:'JUAREZ'},{id:nl,code:'NUEVO_LEON'}] };
const source = supabaseInventorySource(admin.connection, context, { normalizedKeys:true });
assert.equal(await source.physicalReady(),true);
const repo = createInventoryRepository({ context, source, isOnline: () => true });
const search = await repo.list({ branch:juarez,filters:{ query:'000034',shelf:'e-02' },mode:'catalog' });
assert.deepEqual(search.rows.map(row=>row.id),[shoe]);
assert.equal((await repo.list({ branch:nl,filters:{ query:'000034',shelf:'E-02' } })).rows.length,0);
assert.deepEqual((await repo.list({ branch:'all',filters:{ query:'OTRO01',unlocated:true } })).rows.map(row=>row.id),[unlocated]);
assert.ok((await repo.list({ branch:juarez,filters:{query:'00',shelf:'e-02'} })).wait);
const compatible = createInventoryRepository({ context, source: supabaseInventorySource(admin.connection, context), isOnline: () => true });
const stockBySize = await compatible.list({ branch:juarez,filters:{ query:'Talla 18' } });
assert.deepEqual(stockBySize.rows.map(row => [row.id,row.requestedSize,row.requestedPairs]), [[shoe,'18.0',12]]);
const combined = await compatible.list({ branch:juarez,filters:{ query:'MUESTRA NEGRO',availability:'positive' } });
assert.deepEqual(combined.rows.map(row => row.id),[shoe]);
assert.equal(combined.readStats.requests,1);
assert.deepEqual((await compatible.list({ branch:juarez,filters:{ query:'Estante E-02' } })).rows.map(row => row.id),[shoe]);
const report = await ok(admin.connection.rpc('rastro_physical_report',{ p_org:org,p_branch:juarez,p_after:null,p_limit:20 }));
assert.equal(report.find(row=>row.id===first.id).shelf,'E-02');
assert.equal((await repo.physicalCards([shoe],juarez,{shelf:'e-02'}))[0].shelf,'E-02');

const zero = base(initial,'size',{size:'17.5'});
const result = await ok(command(operator,zero));
assert.equal(result.quantity,0);
assert.equal((await ok(command(operator,zero))).variant,result.variant);
assert.deepEqual((await compatible.list({ branch:juarez,filters:{ query:'17.5',availability:'empty' } })).rows
  .map(row => [row.id,row.requestedPairs]), [[shoe,0]]);
compatible.close();
assert.deepEqual(await levels(),before);
assert.equal((await command(admin,base(initial,'size',{size:'18.0'}))).error?.code,'23505');
assert.equal((await command(admin,base(initial,'size',{size:'28'}))).error?.code,'22023');
assert.equal((await command(admin,base(initial,'entry',{size:'17.5',quantity:-1,reason:'Cantidad inválida'}))).error?.code,'22023');
const manual = base(initial,'entry',{size:'17.5',quantity:3,reason:'Entrada de prueba'});
const one = await ok(command(operator,manual));
assert.equal(one.event,'StockIncreased'); assert.equal(one.balance,3);
assert.equal((await ok(command(operator,manual))).movement,one.movement);
assert.equal((await command(operator,{...manual,quantity:4})).error?.code,'23505');
assert.equal((await ok(service.from('inventory_movements_relational').select('id').eq('id',one.movement))).length,1);
const clothing = await ok(facts(editor,apparel));
for (const size of ['32','2XG','M']) await ok(command(editor,base(clothing,'size',{ size })));
assert.equal((await ok(facts(admin,apparel))).variants.length,3);
assert.equal((await command(admin,base(clothing,'size',{ size:'27.5' }))).error?.code,'22023');
const newApparel = await ok(command(editor,base(clothing,'run',{ size:'XXG',confirmRun:true,
  definition:{name:'CH a XXG',system:'MX',sizes:['CH','M','32','2XG','XXG']} })));
assert.ok(newApparel.run);
assert.equal((await command(editor,base(clothing,'size',{size:'XXG'}))).error?.code,'40001');
const revised = await ok(facts(editor,apparel));
await ok(command(editor,base(revised,'size',{size:'XXG'})));
const apparelEntry = await ok(command(editor,base(revised,'entry',{size:'2XG',quantity:2,reason:'Recepción de ropa de prueba'})));
assert.equal(apparelEntry.balance,2);

const session = id();
const scan = async (size,shelf,sequence) => ok(admin.connection.rpc('rastro_confirm_scan',{ p_intent:{
  organization:org,branch:juarez,product:shoe,style:'34',color:'NEGRO',size,quantity:1,session,capture:id(),event:id(),ordinal:1,sequence,
  capturedAt:new Date().toISOString(),receivedAt:new Date().toISOString(),source:'manual',location:{room:'01',zone:'Escáner',shelf},
} }));
await scan('17.5','S-01',1);
await scan('18.0','S-02',2);
let scanPlaces = (await ok(facts(admin))).locations.filter(row=>row.source==='capture');
assert.deepEqual(scanPlaces.map(row=>row.shelf),['S-01','S-02']);
const place = scanPlaces[0];
await ok(command(admin,base(initial,'retire',{assignment:place.id,assignmentRevision:place.revision})));
scanPlaces = (await ok(facts(admin))).locations.filter(row=>row.source==='capture');
assert.equal(scanPlaces.length,1);
assert.deepEqual((await ok(facts(admin))).history.map(row=>row.location.shelf).sort(),['S-01','S-02']);
const shoeRun = await ok(command(admin,base(initial,'run',{size:'22.5',confirmRun:true,
  definition:{start:'17.5',end:'22.5',step:'0.5'}})));
assert.ok(shoeRun.run);
assert.equal((await ok(facts(admin,sibling))).product.corrida,'21.5-27');
const receipts = await ok(service.from('rastro_scan_receipts').select('intent').eq('organization_id',org));
assert.deepEqual(receipts.map(row=>row.intent.location.shelf).sort(),['S-01','S-02']);

assert.equal((await ok(service.from('inventory_levels').select('quantity').eq('variant_id',previous).eq('branch_id',nl).single())).quantity,4);
assert.equal((await admin.connection.from('rastro_product_locations').insert({ organization_id:org,branch_id:juarez })).error?.code,'42501');
console.log(JSON.stringify({ isolation:true, branchFilter:true, locationCrud:true, captureHistory:true, zeroStock:true, shirtSizes:true,
  dedup:true, physicalStockReceipt:one.movement, existingStockPreserved:true, elapsedMs:Date.now()-started }));
