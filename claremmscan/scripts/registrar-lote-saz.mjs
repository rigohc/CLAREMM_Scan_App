import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { supabaseSession } = require('../api/v1.js');
const { lookupKey, normalize, estiloKeys } = require('../lib/branch-upload-core.js');
const { parseCorridaText, validateCorrida, canonicalKey, corridaContainsSize } = require('../lib/corridas-core.js');
const [file, flag] = process.argv.slice(2);
if (!file || (flag && flag !== '--apply')) throw Error('Uso: node registrar-lote-saz.mjs lote.json [--apply]');
const apply = flag === '--apply';
const bytes = fs.readFileSync(file);
const manifest = JSON.parse(bytes);
assert.equal(manifest.kind, 'saz_worklist_planned');
const workHash = createHash('sha256').update(bytes).digest('hex');
const batchId = `saz-plan-juarez:${workHash.slice(0, 24)}`;
const session = await supabaseSession();

async function rest(table, params, options = {}) {
  const response = await fetch(`${session.url}/rest/v1/${table}?${new URLSearchParams(params)}`, {
    method: options.method || 'GET',
    headers: { apikey: session.apiKey, Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json',
      ...(options.prefer ? { Prefer: options.prefer } : {}) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  if (!response.ok) throw Error(`${table}: HTTP ${response.status} ${(await response.json()).message}`);
  return response.json();
}
async function allRows(table, params) {
  const rows = [];
  const limit = 1000;
  for (let offset = 0; ; offset += limit) {
    const page = await rest(table, { ...params, limit, offset });
    rows.push(...page);
    if (page.length < limit) return rows;
  }
}
function chunks(values, size) {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size));
}
const arrayLiteral = values => `{${values.map(value => JSON.stringify(value)).join(',')}}`;
const quotedIn = values => `in.(${values.map(value => JSON.stringify(value)).join(',')})`;
const excelKey = row => lookupKey(row.Estilo, row.Color);
const productKey = row => lookupKey(row.estilo, row.color);
const fingerprint = (brand, finish) => `${normalize(brand)}|${normalize(finish)}`;
const isSusuki = value => /\bSU[ZS]UKI\b/.test(normalize(value));
function groupedBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const lookup = key(row);
    const group = groups.get(lookup) || [];
    group.push(row);
    groups.set(lookup, group);
  }
  return groups;
}

const orgs = await rest('organizations', { select: 'id', name: 'eq.CLAREMM' });
assert.equal(orgs.length, 1, 'No se pudo identificar CLAREMM');
const org = orgs[0].id;
const scope = { organization_id: `eq.${org}` };
const branches = await rest('branches', { ...scope, select: 'id', code: 'eq.JUAREZ', active: 'eq.true' });
assert.equal(branches.length, 1, 'No se pudo identificar JUÁREZ');
const branch = branches[0].id;
const proofByKey = groupedBy(manifest.proofs.filter(row => Number(row.Status) === 1 && !isSusuki(row.Marca)
  && parseCorridaText(row['Corrida SAZ'], row['Línea SAZ']).valid), excelKey);
const revisions = manifest.relaciones || [];
const estilos = [...new Set([...proofByKey.values()].flat().concat(revisions)
  .flatMap(row => [String(row.Estilo), ...estiloKeys(row.Estilo)]))];
const [existing, products] = await Promise.all([
  allRows('saz_product_registry', { ...scope, select: 'id,estilo,color,product_id,lookup_key,source_files', order: 'id' }),
  (async () => {
    const rows = [];
    for (const part of chunks(estilos, 50)) {
      rows.push(...await allRows('products', { ...scope, select: 'id,estilo,color,marca,proveedor,acabado,estado,linea,corrida,updated_at',
        activo: 'eq.true', estilo: quotedIn(part), order: 'id' }));
    }
    return [...new Map(rows.map(row => [row.id, row])).values()];
  })(),
]);
const productsByKey = groupedBy(products, productKey);
const existingByKey = groupedBy(existing, productKey);
const upserts = [];
const patches = [];
let verified = 0;
let skipped = 0;
const targets = new Map();
for (const [key, proofs] of proofByKey) {
  const candidates = productsByKey.get(key) || [];
  const known = existingByKey.get(key) || [];
  const [match] = candidates;
  if (candidates.length !== 1 || isSusuki(match.marca) || isSusuki(match.proveedor) || known.length > 1
    || !proofs.some(row => fingerprint(row.Marca, row.Acabado) === fingerprint(match.marca, match.acabado))
    || (known.length === 1 && known[0].product_id !== match.id)) {
    skipped++;
    continue;
  }
  targets.set(key, match.id);
  const registry = known[0];
  if (registry?.source_files.includes(manifest.catalog)) {
    verified++;
  } else if (registry) {
    patches.push({
      id: registry.id, product_id: match.id, previous: registry.source_files,
      next: [...registry.source_files, manifest.catalog],
    });
  } else {
    upserts.push({
      organization_id: org, product_id: match.id, lookup_key: key, estilo: match.estilo,
      color: match.color, source_files: [manifest.catalog],
    });
  }
}

const rules = new Map();
const styleLinks = new Map();
const unresolvedRevisions = [];
const singleTargets = [];
for (const [identity, rows] of groupedBy(revisions, excelKey)) {
  const candidates = productsByKey.get(identity) || [];
  const additions = rows.filter(row => row.Uso === 'alta');
  const registered = rows.filter(row => row.Uso === 'existencia');
  const candidatesByRun = candidates.map(product => ({ product, run: parseCorridaText(product.corrida, product.linea) }));
  const primary = candidates.length === 1 ? candidates[0] : candidatesByRun
    .filter(({ run }) => additions.length && additions.every(row => corridaContainsSize(run, row.Inicial) && corridaContainsSize(run, row.Final)))
    .filter(({ product }) => candidatesByRun.filter(other => other.product.id !== product.id).every(({ run }) =>
      registered.some(row => canonicalKey(run) === canonicalKey({ linea: row.Linea, inicial: row.Inicial, final: row.Final, incremento: row.Incremento }))))
    .map(({ product }) => product);
  const match = Array.isArray(primary) ? (primary.length === 1 ? primary[0] : null) : primary;
  if (!match || isSusuki(match.marca) || isSusuki(match.proveedor)) {
    unresolvedRevisions.push(identity);
    continue;
  }
  for (const row of rows) {
    const checked = validateCorrida({ linea: row.Linea, inicial: row.Inicial, final: row.Final, incremento: row.Incremento });
    assert.ok(checked.valid, `Corrida inválida ${identity}`);
    const signature = canonicalKey(checked);
    rules.set(signature, checked);
    const style = identity.split('|')[0];
    const link = styleLinks.get(style) || new Map();
    const assignments = link.get(signature) || [];
    assignments.push({ color: match.color, uso: row.Uso, origen: row.Origen });
    link.set(signature, assignments);
    styleLinks.set(style, link);
    if (rows.length === 1 && row.Uso === 'alta' && /indicada por CLAREMM/.test(row.Origen)) {
      singleTargets.push({ product: match, run: checked });
    }
  }
}

const [master, oldLinks, variants] = revisions.length ? await Promise.all([
  allRows('corridas', { ...scope, select: 'id,linea,talla_inicial,talla_final,incremento,activa,fuente', order: 'id' }),
  allRows('estilo_corridas', { ...scope, select: 'estilo_key,corrida_id,orden,fuente,notas', order: 'estilo_key,orden,corrida_id' }),
  (async () => {
    const rows = [];
    for (const group of chunks(singleTargets.map(row => row.product.id), 50)) {
      rows.push(...await allRows('product_variants', { select: 'product_id,size', product_id: quotedIn(group), order: 'id' }));
    }
    return rows;
  })(),
]) : [[], [], []];
const masterByRun = new Map(master.map(row => [canonicalKey(row), row]));
for (const signature of rules.keys()) {
  assert.notEqual(masterByRun.get(signature)?.activa, false, `La corrida ${signature} está inactiva`);
}
const variantsByProduct = groupedBy(variants, row => row.product_id);
const catalogUpdates = singleTargets.filter(({ product, run }) => {
  const sizes = variantsByProduct.get(product.id) || [];
  return sizes.length > 0 && sizes.every(row => corridaContainsSize(run, row.size))
    && canonicalKey(parseCorridaText(product.corrida, product.linea)) !== canonicalKey(run);
});

const runScope = { ...scope, branch_id: `eq.${branch}`, 'source_summary->>batch_id': `eq.${batchId}` };
const before = await rest('inventory_migration_runs', { ...runScope, select: 'id,source_summary->>work_hash' });
assert.ok(before.length <= 1, 'Ya hay más de un lote con la misma huella');
console.log(JSON.stringify({ mode: apply ? 'apply' : 'preview', batchId, matches: targets.size, alreadyVerified: verified, toRegister: upserts.length,
  toAddSource: patches.length, ambiguous: skipped, totals: manifest.totals, existingPlan: before[0]?.id || null,
  sizesToDefine: [...rules.keys()].filter(signature => !masterByRun.has(signature)), stylesWithRelations: styleLinks.size,
  catalogUpdates: catalogUpdates.map(row => row.product.estilo + ' | ' + row.product.color), unresolvedRevisions }));

if (apply) {
  for (const group of chunks(upserts, 100)) {
    await rest('saz_product_registry', { on_conflict: 'organization_id,lookup_key' },
      { method: 'POST', body: group, prefer: 'resolution=ignore-duplicates,return=representation' });
  }
  for (const group of chunks(patches, 10)) {
    await Promise.all(group.map(async patch => {
      const saved = await rest('saz_product_registry', {
        ...scope, id: `eq.${patch.id}`, product_id: `eq.${patch.product_id}`, source_files: `eq.${arrayLiteral(patch.previous)}`,
      }, { method: 'PATCH', body: { source_files: patch.next }, prefer: 'return=representation' });
      if (saved.length !== 1 || !saved[0].source_files.includes(manifest.catalog)) {
        throw Error(`El registro ${patch.id} cambió durante la actualización. Reejecutar la vista previa.`);
      }
    }));
  }
  const after = groupedBy(await allRows('saz_product_registry', {
    ...scope, select: 'estilo,color,product_id,source_files', order: 'id',
  }), productKey);
  for (const [key, id] of targets) {
    const records = after.get(key) || [];
    assert.equal(records.length, 1, `El registro de ${key} es ambiguo`);
    assert.ok(records[0].product_id === id && records[0].source_files.includes(manifest.catalog), `Falta evidencia para ${key}`);
  }
  const events = [];
  const newRules = [...rules].filter(([key]) => !masterByRun.has(key)).map(([, run]) => ({
    organization_id: org, linea: run.linea, nombre: run.nombre, talla_inicial: run.inicial, talla_final: run.final,
    incremento: run.incremento, fuente: 'revision_saz_claremm_2026-11-27', created_by: session.userId,
  }));
  for (const group of chunks(newRules, 100)) {
    const saved = await rest('corridas', { on_conflict: 'organization_id,linea,talla_inicial,talla_final,incremento' },
      { method: 'POST', body: group, prefer: 'resolution=ignore-duplicates,return=representation' });
    for (const row of saved) {
      masterByRun.set(canonicalKey(row), row);
      events.push({ organization_id: org, event_type: 'SizeRunDefined', corrida_id: row.id, estilo_key: '',
        motivo: 'Corridas revisadas por CLAREMM para el lote SAZ', created_by: session.userId, payload: { batch_id: batchId } });
    }
  }
  const existingLinks = groupedBy(oldLinks, row => row.estilo_key);
  const pendingLinks = [];
  const expectedLinks = [];
  const linkEvent = row => ({ organization_id: org, event_type: 'StyleSizeRunAssigned', corrida_id: row.corrida_id,
    estilo_key: row.estilo_key, motivo: 'Corridas revisadas por CLAREMM para el lote SAZ', created_by: session.userId,
    payload: { batch_id: batchId, notas: row.notas, fuente: row.fuente, orden: row.orden } });
  const revisedSources = new Set(['catalogo_verificado_2026-11-27', 'alta_planificada_2026-11-27']);
  const recoverAudit = revisions.length > 0 && before.length === 0;
  if (recoverAudit) {
    for (const row of master.filter(row => row.fuente === 'revision_saz_claremm_2026-11-27' && rules.has(canonicalKey(row)))) {
      events.push({ organization_id: org, event_type: 'SizeRunDefined', corrida_id: row.id, estilo_key: '',
        motivo: 'Corridas revisadas por CLAREMM para el lote SAZ', created_by: session.userId, payload: { batch_id: batchId } });
    }
  }
  for (const [estilo_key, confirmed] of styleLinks) {
    const current = existingLinks.get(estilo_key) || [];
    let nextOrder = Math.max(0, ...current.map(row => row.orden)) + 1;
    const sorted = [...confirmed].sort(([a], [b]) => rules.get(a).inicial - rules.get(b).inicial);
    for (const [signature, assignments] of sorted) {
      const saved = masterByRun.get(signature);
      assert.ok(saved?.activa, `Falta la corrida activa ${signature}`);
      expectedLinks.push(`${estilo_key}|${saved.id}`);
      const prior = current.find(row => row.corrida_id === saved.id);
      if (prior) {
        if (recoverAudit && revisedSources.has(prior.fuente)) events.push(linkEvent(prior));
        continue;
      }
      pendingLinks.push({ organization_id: org, estilo_key, corrida_id: saved.id, orden: nextOrder++,
        fuente: assignments.every(row => row.uso === 'existencia') ? 'catalogo_verificado_2026-11-27' : 'alta_planificada_2026-11-27',
        notas: assignments.map(row => `${row.color}: ${row.uso} · ${row.origen}`).join(' / '), created_by: session.userId });
    }
  }
  let assignedLinks = 0;
  for (const group of chunks(pendingLinks, 80)) {
    const saved = await rest('estilo_corridas', { on_conflict: 'organization_id,estilo_key,corrida_id' },
      { method: 'POST', body: group, prefer: 'resolution=ignore-duplicates,return=representation' });
    assignedLinks += saved.length;
    for (const row of saved) events.push(linkEvent(row));
  }
  const eventKey = row => [row.event_type, row.corrida_id, row.estilo_key].join('|');
  const seenEvents = new Set(events.length ? (await allRows('corrida_events', {
    ...scope, 'payload->>batch_id': `eq.${batchId}`, select: 'event_type,corrida_id,estilo_key', order: 'id',
  })).map(eventKey) : []);
  const missingEvents = [...new Map(events.map(row => [eventKey(row), row])).values()].filter(row => !seenEvents.has(eventKey(row)));
  for (const group of chunks(missingEvents, 100)) {
    await rest('corrida_events', { select: 'id' }, { method: 'POST', body: group, prefer: 'return=representation' });
  }
  if (expectedLinks.length) {
    const links = await allRows('estilo_corridas', { ...scope, select: 'estilo_key,corrida_id', order: 'estilo_key,corrida_id' });
    const found = new Set(links.map(row => `${row.estilo_key}|${row.corrida_id}`));
    for (const key of expectedLinks) assert.ok(found.has(key), `Relación no guardada ${key}`);
  }
  const patchedCatalog = [];
  for (const { product, run } of catalogUpdates) {
    const corrida = `${run.inicial.toFixed(2)}-${run.final.toFixed(2)}`;
    const saved = await rest('products', { ...scope, id: `eq.${product.id}`, updated_at: `eq.${product.updated_at}`, activo: 'eq.true',
      select: 'id,linea,corrida' }, { method: 'PATCH', body: { corrida, linea: run.linea }, prefer: 'return=representation' });
    assert.equal(saved.length, 1, `Conflicto al actualizar ${product.estilo} ${product.color}`);
    assert.equal(saved[0].corrida, corrida);
    patchedCatalog.push({ event: 'CatalogProductUpdated', id: product.id, estilo: product.estilo, color: product.color,
      previa: product.corrida, corrida, linea: run.linea });
  }
  if (!before.length) {
    await rest('inventory_migration_runs', { select: 'id' }, {
      method: 'POST', prefer: 'return=representation',
      body: { organization_id: org, branch_id: branch, created_by: session.userId,
        product_count: 0, variant_count: 0, pair_count: 0,
        source_summary: { batch_id: batchId, work_hash: workHash, ...manifest, registry_matches: targets.size,
          catalog_updates: patchedCatalog, verified_relations: expectedLinks.length, unresolved_revisions: unresolvedRevisions } },
    });
  }
  const receipt = await rest('inventory_migration_runs', { ...runScope, select: 'id,source_summary,pair_count' });
  assert.equal(receipt.length, 1);
  assert.equal(receipt[0].pair_count, 0);
  assert.equal(receipt[0].source_summary.work_hash, workHash);
  assert.equal(receipt[0].source_summary.rows.length, manifest.rows.length);
  const stored = receipt[0].source_summary;
  if (before.length && JSON.stringify(stored.unresolved_revisions) !== JSON.stringify(unresolvedRevisions)) {
    const saved = await rest('inventory_migration_runs', { ...runScope, id: `eq.${receipt[0].id}`,
      'source_summary->>work_hash': `eq.${workHash}`, select: 'id,source_summary' }, {
      method: 'PATCH', prefer: 'return=representation',
      body: { source_summary: { ...stored, verified_relations: expectedLinks.length, unresolved_revisions: unresolvedRevisions } },
    });
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].source_summary.unresolved_revisions, unresolvedRevisions);
  }
  console.log(JSON.stringify({ batchId, receipt: receipt[0].id, registryMatched: targets.size, registryAdded: upserts.length,
    sourceAdded: patches.length, definedRuns: events.filter(row => row.event_type === 'SizeRunDefined').length,
    assignedLinks, verifiedLinks: expectedLinks.length, auditedEvents: missingEvents.length, patchedCatalog }));
}
