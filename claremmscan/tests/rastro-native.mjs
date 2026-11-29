import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { installRastroFixture } from './rastro-sql-fixture.mjs';
import { verifyIdentities } from './rastro-identities.mjs';

const dependencies = createRequire(join(resolve(process.env.RASTRO_TEST_DEPS || '.'), 'package.json'));
const { default: EmbeddedPostgres } = await import(dependencies.resolve('embedded-postgres'));
const port = await new Promise((resolvePort, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port: localPort } = server.address();
    server.close(() => resolvePort(localPort));
  });
});
const scratch = await mkdtemp(join(tmpdir(), 'rastro-pg17-'));
const cluster = new EmbeddedPostgres({
  databaseDir: join(scratch, 'db'), port, user: 'postgres', password: randomUUID(), persistent: false,
  initdbFlags: ['--locale=C', '--encoding=UTF8'],
  postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'unix_socket_directories=' + scratch],
  onLog: () => {}, onError: error => console.error(String(error).trim()),
});
const clients = [];
let started = false;

const orgA = randomUUID();
const orgB = randomUUID();
const first = randomUUID();
const second = randomUUID();
const outsider = randomUUID();
const priceId = randomUUID();
const styleId = randomUUID();
const foreignId = randomUUID();
const branchId = randomUUID();
const sizeId = randomUUID();
const pendingResponse = promise => promise.then(result => ({ receipt: result.rows[0].receipt }), error => ({ error }));
const uuid = randomUUID;

try {
  await cluster.initialise();
  await cluster.start();
  started = true;
  async function connect() {
    const client = cluster.getPgClient('postgres', '127.0.0.1');
    await client.connect();
    clients.push(client);
    return client;
  }
  const [admin, a, b] = await Promise.all([connect(), connect(), connect()]);
  await installRastroFixture(admin);
  await verifyIdentities(admin);
  await admin.query('insert into auth.users values($1),($2),($3)', [first, second, outsider]);
  await admin.query("insert into public.organizations(id,name,created_by) values($1,'A prueba',$3),($2,'B prueba',$4)", [orgA, orgB, first, outsider]);
  await admin.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'operator'),($1,$3,'editor'),($4,$5,'operator')",
    [orgA, first, second, orgB, outsider]);
  await admin.query("insert into public.branches(id,organization_id,code,name) values($1,$2,'JUAREZ','Juárez de prueba')", [branchId, orgA]);

  function product(client, id, org, style, color = 'NEGRO') {
    return client.query(`insert into public.products(id,organization_id,source_system,source_id,match_key,estilo,color,marca,linea,corrida,precio)
      values($1::uuid,$2,'scanner',$1::uuid::text,public.rastro_match_key($3,$4,'MIRLO'),$3,$4,'MIRLO','NIÑAS','18-21.5',450)`,
    [id, org, style, color]);
  }
  await product(admin, priceId, orgA, '000034');
  await product(admin, styleId, orgA, 'RI7060');
  await product(admin, foreignId, orgB, '000034');
  const corrida = (await admin.query("insert into public.corridas(organization_id,linea,nombre,talla_inicial,talla_final,incremento) values ($1,'NIÑAS','18–21.5',18,21.5,0.5) returning id", [orgA])).rows[0].id;
  await admin.query("insert into public.estilo_corridas(organization_id,estilo_key,corrida_id) values($1,'RI7060',$2)", [orgA, corrida]);

  async function beginAs(client, user) {
    await client.query('begin');
    await client.query("set local role authenticated; set local statement_timeout='8s'");
    await client.query("select set_config('rastro_fixture.user_id',$1,true)", [user]);
  }
  async function intent(kind, productId, value) {
    const revision = (await admin.query('select updated_at::text from public.products where id=$1', [productId])).rows[0].updated_at;
    return { kind, productId, value, reason: 'Ensayo concurrente aislado', confirmed: true, eventId: uuid(), records: [{ id: productId, revision }] };
  }
  const rpc = (client, org, command) => client.query('select public.rastro_apply_catalog_command($1,$2) receipt', [org, JSON.stringify(command)]);
  const eventCount = async id => (await admin.query('select count(*)::int n from public.rastro_catalog_events where event_id=$1', [id])).rows[0].n;
  async function seeBlock(waiting, blocking) {
    const end = Date.now() + 3500;
    while (Date.now() < end) {
      const { rows } = await admin.query('select pg_blocking_pids($1) pids', [waiting.processID]);
      if (rows[0].pids.includes(blocking.processID)) return;
      await wait(15);
    }
    assert.fail('La segunda conexión no esperó el bloqueo esperado.');
  }
  async function overlap({ aUser = first, bUser = second, aOrg = orgA, bOrg = orgA, issued, competitor }) {
    await beginAs(a, aUser);
    await beginAs(b, bUser);
    const result = await rpc(a, aOrg, issued);
    const competing = pendingResponse(rpc(b, bOrg, competitor));
    await seeBlock(b, a);
    await a.query('commit');
    const resolved = await competing;
    await b.query(resolved.error ? 'rollback' : 'commit');
    return { initial: result.rows[0].receipt, ...resolved };
  }

  const priceA = await intent('price', priceId, 500);
  const priceB = { ...priceA, eventId: uuid(), value: 501 };
  assert.equal((await overlap({ issued: priceA, competitor: priceB })).error.code, '40001');
  assert.equal(await eventCount(priceB.eventId), 0);

  const replay = await intent('price', priceId, 510);
  const retried = await overlap({ bUser: first, issued: replay, competitor: replay });
  assert.deepEqual(retried.initial, retried.receipt);
  assert.equal(await eventCount(replay.eventId), 1);

  const rename = await intent('style', styleId, 'RI7230');
  assert.equal((await overlap({ issued: rename, competitor: { ...rename, eventId: uuid(), value: 'RI7240' } })).error.code, '40001');
  assert.equal((await admin.query('select estilo_key from public.estilo_corridas where corrida_id=$1', [corrida])).rows[0].estilo_key, 'RI7230');

  const simultaneous = await intent('style', styleId, 'RI7250');
  await beginAs(a, first);
  await beginAs(b, second);
  await rpc(a, orgA, simultaneous);
  const insertion = b.query("insert into public.product_variants(id,product_id,size) values($1,$2,'21.5') returning id", [sizeId, styleId]);
  await seeBlock(b, a);
  await a.query('commit');
  assert.equal((await insertion).rows[0].id, sizeId);
  const legacyWrite = await b.query("select * from public.claremm_increase_stock($1,$2,'21.5',3,'captura de prueba',$3)", [styleId, branchId, uuid()]);
  assert.equal(legacyWrite.rows.length, 1);
  await b.query('commit');

  const collision = await intent('style', styleId, 'RI7270');
  await beginAs(a, first);
  await beginAs(b, second);
  await product(a, uuid(), orgA, 'RI7270', 'BLANCO');
  const pending = pendingResponse(rpc(b, orgA, collision));
  await seeBlock(b, a);
  await a.query('commit');
  assert.equal((await pending).error.code, '23505');
  await b.query('rollback');
  assert.equal((await admin.query('select estilo from public.products where id=$1', [styleId])).rows[0].estilo, 'RI7250');

  const quarantined = await intent('style', styleId, 'RI7280');
  await product(admin, uuid(), orgA, 'RI-7250', 'BLANCO');
  await beginAs(a, first);
  const ambiguous = await pendingResponse(rpc(a, orgA, quarantined));
  assert.equal(ambiguous.error.code, '22023');
  await a.query('rollback');

  const sameOrg = await intent('price', priceId, 525);
  const otherOrg = await intent('price', foreignId, 812);
  const mixed = await overlap({ bUser: outsider, bOrg: orgB, issued: sameOrg, competitor: otherOrg });
  assert.equal(mixed.receipt.updated, 1);
  assert.equal(await eventCount(otherOrg.eventId), 1);
  await beginAs(b, outsider);
  const hidden = await b.query('select id from public.products where id=$1', [priceId]);
  assert.equal(hidden.rows.length, 0);
  const forbidden = await pendingResponse(rpc(b, orgA, sameOrg));
  assert.equal(forbidden.error.code, '42501');
  await b.query('rollback');
  assert.equal((await admin.query('select quantity from public.inventory_levels where variant_id=$1', [sizeId])).rows[0].quantity, 3);
  console.log('PostgreSQL 17 · conexiones distintas, versiones, idempotencia, colisiones, sucursal, stock vigente y RLS verificados.');

  const pilot = process.env.RASTRO_BENCH_PILOT === '1';
  if (pilot) {
    const sql = await readFile(new URL('../supabase/rastro-inventory-read-pilot.sql', import.meta.url), 'utf8');
    await admin.query(sql);
    const reader = uuid();
    await admin.query('insert into auth.users values($1)', [reader]);
    await admin.query("insert into public.organization_members(organization_id,user_id,role) values($1,$2,'viewer')", [orgA, reader]);
    await beginAs(a, reader);
    const localViewer = await a.query('select id from public.products where id in ($1,$2)', [priceId, foreignId]);
    assert.deepEqual(localViewer.rows.map(row => row.id), [priceId]);
    assert.equal((await a.query('update public.products set precio=1 where id=$1', [priceId])).rowCount, 0);
    assert.equal((await a.query('delete from public.products where id=$1', [priceId])).rowCount, 0);
    await assert.rejects(product(a, uuid(), orgA, 'NO100'), { code: '42501' });
    await a.query('rollback');
    await admin.query('delete from public.organization_members where user_id=$1', [reader]);
    await beginAs(a, reader);
    assert.equal((await a.query('select id from public.products where id=$1', [priceId])).rowCount, 0);
    await a.query('rollback');
    await beginAs(b, second);
    const controlId = uuid();
    await product(b, controlId, orgA, 'QA100');
    assert.equal((await b.query('update public.products set precio=720 where id=$1', [controlId])).rowCount, 1);
    assert.equal((await b.query('delete from public.products where id=$1', [controlId])).rowCount, 1);
    await b.query('commit');
    console.log('Piloto RLS · lectura equivalente, revocación de membresía y permisos de escritura verificados.');
  }

  if (process.env.RASTRO_BENCH === '1') {
    const { benchmark } = await import('./rastro-native-benchmark.mjs');
    await benchmark(admin, a, { user: first, org: uuid(), branch: uuid(), beginAs, pilot });
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(clients.map(client => client.end()));
  if (started) await cluster.stop();
  await rm(scratch, { recursive: true, force: true });
}
