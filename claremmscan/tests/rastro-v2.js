'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vercelHeaders = require('../vercel.json').headers;

const scanner = path.resolve(__dirname, '..');
const serve = process.argv[2] === '--serve';
const screenshotsDir = process.argv[2] || path.resolve(scanner, '..', 'entregables/rastro-v2-preview');
const chromeBinary = process.env.RASTRO_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
let cloudFixture;
let saasFixture;
let developmentWorker;
let releaseFixture;
const sizes = [320, 360, 375, 390, 414, 430, 768, 1024, 1280, 1440, 1920];
const screenshots = new Set([360, 390, 768, 1024, 1280, 1440, 1920]);
function isolatedConfig() {
  const url = process.env.RASTRO_LOCAL_SUPABASE_URL;
  const publishableKey = process.env.RASTRO_LOCAL_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) return null;
  try {
    const parsed = new URL(url);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) return null;
    return { url, publishableKey, rastroCatalogWrites: process.env.RASTRO_LOCAL_CATALOG_WRITES === '1',
      rastroInventoryKeys: process.env.RASTRO_LOCAL_INVENTORY_KEYS === '1', rastroScanWrites: process.env.RASTRO_LOCAL_SCAN_WRITES === '1', rastroScanCloud: process.env.RASTRO_LOCAL_SCAN_CLOUD === '1', rastroLabelPilot: process.env.RASTRO_LOCAL_LABELS === '1', rastroOperationsPilot: process.env.RASTRO_LOCAL_OPERATIONS === '1', rastroTenantPilot: process.env.RASTRO_LOCAL_TENANTS === '1' };
  } catch { return null; }
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pathname = url.pathname;
  if (process.env.RASTRO_SECURITY_BROWSER === '1' && !serve) {
    for (const { key, value } of vercelHeaders.find(rule => rule.source === '/(.*)').headers) res.setHeader(key, value);
    if (/^\/(app|demo|login|platform)(\/|$)/.test(pathname)) {
      const reportOnly = vercelHeaders.flatMap(rule => rule.headers).find(header => header.key === 'Content-Security-Policy-Report-Only');
      res.setHeader(reportOnly.key, reportOnly.value);
    }
  }
  const testWorkbook = !serve && process.env.RASTRO_OPERATIONS_BROWSER_XLSX;
  if (testWorkbook && pathname === '/operations-test-xlsx.js') {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(await fs.readFile(testWorkbook));
  }
  if (/^\/rastro\/?$/.test(pathname)) {
    res.writeHead(307, { Location: '/' + url.search });
    return res.end();
  }
  if (process.env.RASTRO_CUTOVER_ACCEPTANCE === '1' && url.searchParams.get('fixture') === 'before' &&
      (pathname === '/sw.js' || pathname === '/v2/sw.js')) {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end("self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));");
  }
  if (pathname === releaseFixture?.blockedAsset) {
    releaseFixture.failed++;
    res.writeHead(503);
    return res.end();
  }
  if (pathname === '/sw.js' && !releaseFixture) {
    developmentWorker ||= import('../build-rastro.mjs').then(({ rastroBuild }) => rastroBuild({ development: true }));
    res.setHeader('Content-Type', 'text/javascript');
    res.setHeader('Cache-Control', 'no-cache');
    return res.end((await developmentWorker).serviceWorker);
  }
  const drafts = !serve && req.headers.referer?.includes('scan-drafts=1');
  if (pathname === '/api/ocr' && drafts && req.method === 'POST') {
    req.resume();
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ provider: 'fixture', labels: [{ style: 'LIBETY', productType: 'ropa', confidence: .82 }],
      rawText: 'LIBETY GRIS TEXTILOCMI\n40.0\n$1999.0\nCódigo de barras: 0000569764009' }));
  }
  if (pathname === '/api/supabase-config') {
    const scanPilot = req.headers.referer?.includes('scan-pilot=1');
    const cloud = !serve && cloudFixture && req.headers.referer?.includes('scan-cloud=1');
    const saas = !serve && saasFixture && req.headers.referer?.includes('saas-pilot=1');
    const config = serve ? isolatedConfig() : saas
      ? {url:saasFixture.url,publishableKey:saasFixture.publishableKey,rastroTenantPilot:true,rastroOperationsPilot:true,
        rastroScanWrites:true,rastroScanCloud:true,rastroLabelPilot:true,rastroCatalogWrites:true}
      : cloud
      ? { url: cloudFixture.url, publishableKey: cloudFixture.publishableKey,
        rastroScanWrites: true, rastroScanCloud: true, rastroInventoryKeys: true, rastroLabelPilot: Boolean(process.env.RASTRO_TEST_LABELS), rastroOperationsPilot: Boolean(process.env.RASTRO_TEST_OPERATIONS) }
      : { url: scanPilot || drafts || req.headers.referer?.includes('reports-pilot=1') ? 'http://127.0.0.1:54321' : 'https://example.invalid',
        publishableKey: 'fixture', rastroScanWrites: scanPilot, rastroScanDrafts: drafts,
        rastroReportsPilot: Boolean(req.headers.referer?.includes('reports-pilot=1')) };
    res.setHeader('Cache-Control', 'no-store');
    if (!config) {
      res.writeHead(503);
      return res.end();
    }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(config));
  }
  if (pathname.split('/').some(segment => segment.startsWith('.'))) {
    res.writeHead(404);
    return res.end();
  }
  const sections = /^(inicio|inventario|escaner|revision|etiquetas|movimientos|integraciones|reportes|configuracion|empresa|trabajos|plataforma)(\/|$)/;
  const shell = /^\/(login|platform)\/?$|^\/demo(?:\/|$)|^\/app\/?$/.test(pathname) ||
    pathname.startsWith('/app/') && sections.test(pathname.slice(5));
  const formerShell = /^\/v2\/?$/.test(pathname) || pathname.startsWith('/v2/') && sections.test(pathname.slice(4));
  const filename = path.join(releaseFixture?.output ?? scanner, shell ? '/app/index.html' : formerShell ? '/v2/index.html' :
    pathname.endsWith('/') ? pathname + 'index.html' : pathname);
  const mime = {
    '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml': 'application/xml',
  };
  const contentType = mime[path.extname(filename)];
  if (!contentType) {
    res.writeHead(404);
    return res.end();
  }
  try {
    let body = await fs.readFile(filename);
    if (testWorkbook && pathname === '/app/operations-worker.js') {
      body = body.toString().replace("'use strict';", "'use strict';\nimportScripts('/operations-test-xlsx.js');");
    }
    res.setHeader('Content-Type', contentType);
    if (pathname === '/sw.js' || pathname === '/v2/sw.js' || pathname === '/version.json') res.setHeader('Cache-Control', 'no-store');
    return res.end(body);
  } catch {
    res.writeHead(404);
    return res.end();
  }
});

function stubSupabase(userId = 'test-user') {
  const now = new Date().toISOString();
  const state = { requests: [], receipts: [], auth: null, role: 'operator', company: 'test-company', name: 'Cuenta de pruebas', style: '000034',
    catalogReviewReads: 0, catalogReviewRpcMissing: false, shoeIntents: [] };
  const importedShoe = { id: 'fixture-imported-shoe', estilo: 'HR1732', color: 'NEGRO', marca: 'DURAMIL',
    acabado: 'PLASTICO', linea: 'NIÑAS', corrida: '', source_system: 'branch_import' };
  const importedGarment = { id: 'fixture-fase-import', estilo: '304516', color: 'GRIS', marca: 'FASE 2',
    acabado: 'TEXTIL', linea: 'ROPA CABALLERO', corrida: '1.00-7.00', product_type: 'calzado' };
  window.fixture = state;
  const branches = [{ id: 'j', code: 'JUAREZ', name: 'Juárez fixture' }, { id: 'n', code: 'NUEVO_LEON', name: 'Nuevo León fixture' }];
  if (location.search.includes('reports-pilot=1')) branches.push({ id:'online', code:'CLAREM_SHOP_ONLINE', name:'CLAREM SHOP ONLINE' });
  const levels = [
    { branch_id: 'j', quantity: 4, product_variants: { id: 'v1', size: '21', products: { estilo: '000034', color: 'NEGRO', marca: 'Marca de prueba' } } },
    { branch_id: 'j', quantity: 3, product_variants: { id: 'v2', size: '21.0', products: { estilo: '034', color: 'NEGRO', marca: 'Marca de prueba' } } },
    { branch_id: 'n', quantity: 5, product_variants: { id: 'v3', size: '22', products: { estilo: '0900', color: 'CAFÉ', marca: 'Marca de prueba' } } },
  ];
  const review = [{ id: '10000000-0000-0000-0000-000000000000', descripcion: 'CLAREMM_REVIEW:{"status":"Pendiente","branch_code":"Juárez"}' }];
  const inventory = [{ id: 'fixture-product', estilo: '000034', marca: 'Marca de prueba', color: 'NEGRO', precio: 659,
    corrida: '18.0-21.5', linea: 'NIÑAS', estado: 'PENDIENTE EN SAZ', registry: [],
    variants: [{ id: 'v1', size: '21.0', levels: [{ branch_id: 'j', quantity: 4 }] }] }];
  const orderedFixture = location.search.includes('inventory-order=1');
  const northProduct = { ...inventory[0], updated_at: now, variants: [{ id: 'n-v1', size: '21.0', levels: [{ branch_id: 'n', quantity: 2 }] }] };
  const orderedProducts = [northProduct, { ...northProduct, id: 'fixture-price-sibling', color: 'ROSA' },
    { ...northProduct, id: 'fixture-photo-sibling', corrida: '22.0-26.0' },
    ...Array.from({ length: 20 }, (_, i) => ({ ...northProduct, id: 'fixture-excel-' + i, estilo: 'ZZ' + String(i).padStart(2, '0') }))];
  const orderedIds = ['fixture-excel-19', 'fixture-product', 'fixture-product', ...orderedProducts.slice(3,-1).map(row => row.id)];
  const photoScope = [
    { id: 'fixture-product', estilo: '000034', color: 'NEGRO', corrida: '18.0-21.5', imagen: '', updated_at: now },
    { id: 'fixture-photo-sibling', estilo: '034', color: 'NEGRO', corrida: '22.0-26.0', imagen: 'foto-vigente', updated_at: now },
  ];
  const movements = [{
    id: 'm1', branch_id: 'j', operation: 'add', created_at: now, quantity: 4, previous_quantity: 0, new_quantity: 4,
    reason: 'Captura scanner', product_variants: { size: '21.0', products: { estilo: '000034', color: 'NEGRO' } },
  }];
  const session = { user: { id: userId, email: 'pruebas@example.invalid' },expires_at:Math.floor(Date.now()/1000)+3600 };
  state.session = session;
  window.supabase = { createClient: url => ({
    storage: { from: () => ({
      async upload(path, image) { state.photoUpload = { path, size: image.size, type: image.type }; return { error: null }; },
    }) },
    auth: {
      getSession: async () => {
        localStorage.setItem('sb-'+new URL(url).hostname.split('.')[0]+'-auth-token',JSON.stringify(session));
        return { data: { session } };
      },
      getUser: async () => ({ data: { user: state.session.user } }),
      onAuthStateChange: listener => { state.auth = listener; },
    },
    rpc(name, { p_intent: intent, p_style: exactStyle, p_sizes: sizes, p_brand: brand, p_name: runName, p_system: system,
      p_branch: branch, p_value: value, p_definition: definition, p_product: photoProduct, p_after: after }, options) {
      if (['rastro_product_media_cards', 'rastro_product_media_gallery'].includes(name)) return { async abortSignal(signal) {
        signal.throwIfAborted();
        return { error: { code: 'PGRST202' }, status: 404 };
      } };
      if (name === 'rastro_review_photo_scope') return { async abortSignal(signal) {
        signal.throwIfAborted();
        return { data: photoProduct === 'fixture-product' && options?.get ? photoScope : [] };
      } };
      if (name === 'rastro_apply_catalog_command' && intent.kind === 'image') {
        state.photoCommand = intent;
        return Promise.resolve({ data: { eventId: intent.eventId, event: 'ImageAttached', updated: intent.records.length } });
      }
      if (name === 'rastro_apply_catalog_command' && intent.kind === 'price' && orderedFixture) {
        state.priceCommand = intent;
        const ids = new Set(intent.records.map(row => row.id));
        for (const row of orderedProducts) if (ids.has(row.id)) row.precio = intent.value;
        return Promise.resolve({ data: { eventId: intent.eventId, event: 'PriceConfirmed', updated: ids.size } });
      }
      if (name === 'rastro_catalog_review_rows') {
        const query = {
          order() { return query; }, range() { return query; }, abortSignal() { return query; },
          // oxlint-disable-next-line unicorn/no-thenable -- Emula la consulta paginada de Supabase.
          then(resolve) {
            state.catalogReviewReads++;
            if (!options?.get) throw Error('La consulta del tablero debe usar GET.');
            return Promise.resolve(resolve(state.catalogReviewRpcMissing ? { error: { code: 'PGRST202' } } : { data: review }));
          },
        };
        return query;
      }
      return { async abortSignal(signal) {
        signal.throwIfAborted();
        if (name === 'rastro_ops_batches') {
          if (options?.get) throw Error('El primer cursor nulo requiere una solicitud JSON.');
          return { data: orderedFixture && branch === 'n'
            ? [{ id: 'fixture-excel-cut', source_file: 'Orden del Excel · Norte.xlsx', summary: { lines: orderedIds.length + 1 } }] : [] };
        }
        if (name === 'rastro_ops_lines' && orderedFixture) return { data: [
          ...orderedIds.map((id,i) => ({ position: i + 1, product_id: id, source_rows: [i + 2] })),
          { position: orderedIds.length + 1, product_id: 'fixture-photo-sibling', source_rows: [] },
        ].filter(item => item.position > after) };
        if (name === 'rastro_ops_stock') return { data: branch === 'j' ? [{
          product:'fixture-product', style:'000034', color:'NEGRO', size:'44.0', pairs:2, brand:'Marca de prueba', unit:'par',
        }] : [] };
        if (name === 'rastro_scan_define_run' && userId === 'draft-operator' && state.role === 'admin') {
          if (!system) return { error: { code: '22023', message: 'Completa nombre, tipo, sistema y tallas.' } };
          state.masterRun = { id: 'master-ropa-eu', nombre: runName, size_system: system, size_brand: brand,
            product_type: 'ropa', size_values: sizes };
          return { data: state.masterRun };
        }
        if (name === 'rastro_scan_create_presentation' && userId === 'draft-operator' && state.role === 'admin') {
          state.presentation = value;
          return { data: 'fixture-ropa' };
        }
        if (name === 'rastro_scan_create_shoe' && userId === 'draft-operator' && ['admin', 'operator'].includes(state.role)) {
          state.shoeDefinition = definition;
          state.shoe = { id:'fixture-shoe', estilo:value.style, color:value.color, marca:value.brand, acabado:value.material,
            corrida:definition.start + '-' + definition.end, linea:definition.line, product_type:'calzado' };
          return { data:state.shoe.id };
        }
        if (name === 'rastro_scan_presentations') {
          if (exactStyle === '304516') return { data: {
            products: [{ id: 'fixture-chatre', estilo: '304516', color: 'NEGRO', marca: 'CHATRE', acabado: 'TEXTIL',
              size_run_id: 'run-chatre', product_type: 'ropa', corrida: 'XG' }],
            runs: [{ id: 'run-chatre', nombre: 'XG', size_brand: 'CHATRE', size_system: 'MX', product_type: 'ropa',
              size_values: ['CH', 'M', 'G', 'XG'], assigned: true },
            { id: 'run-fase', nombre: 'CH', size_brand: 'FASE 2', size_system: 'LETRAS', product_type: 'ropa',
              size_values: ['CH', 'MD', 'GD', 'XG'] }], complete: true,
          } };
          if (userId === 'draft-operator') return { data: {
            products: state.presentation ? [{ id: 'fixture-ropa', estilo: 'LIBETY', color: 'GRIS', marca: 'OCMI',
              acabado: 'TEXTIL', corrida: state.masterRun.nombre, size_run_id: state.masterRun.id, product_type: 'ropa' }] : [],
            runs: state.masterRun ? [state.masterRun] : [], complete: true,
          } };
          const data = exactStyle === 'LIBETY' ? {
            products: [{ id: 'fixture-ropa', estilo: 'LIBETY', color: 'GRIS', marca: 'CMI', acabado: 'TEXTIL',
              corrida: '36 a 46', size_run_id: 'run-eu', product_type: 'ropa', precio: 1999 }],
            runs: [{ id: 'run-eu', nombre: '36 a 46', size_system: 'EU', size_brand: 'CMI', product_type: 'ropa',
              size_values: ['36.0','38.0','40.0','42.0','44.0','46.0'] }], complete: true,
          } : { products: [], runs: [], complete: true };
          return { data };
        }
        if (name !== 'rastro_confirm_scan' || state.role === 'viewer') return { error: { code: '42501', message: 'Sin permiso' } };
        const previous = state.receipts.find(receipt => receipt.event === intent.event);
        if (previous) return { data: previous };
        const receipt = { movement_id: 'm-fixture-scan', event: intent.event, received_at: new Date().toISOString() };
        state.lastIntent = intent;
        state.receipts.push(receipt);
        if (intent.product === 'fixture-shoe') state.shoeIntents.push(intent);
        const before = levels[0].quantity;
        levels[0].quantity += intent.quantity;
        inventory[0].variants[0].levels[0].quantity += intent.quantity;
        movements.unshift({ id: receipt.movement_id, branch_id: intent.branch, operation: 'add', created_at: receipt.received_at,
          quantity: intent.quantity, previous_quantity: before, new_quantity: levels[0].quantity, reason: 'Captura scanner · Rastro',
          product_variants: { product_id: 'fixture-product', size: intent.size, products: { estilo: state.style, color: 'NEGRO' } } });
        return { data: receipt };
      } };
    },
    from(table) {
      let selected;
      let head;
      let scoped;
      let lower;
      let upper;
      let styles;
      let pickedIds;
      const query = {
        select(value, options) { selected = value; head = options?.head; return query; },
        eq(field, value) { if (field === 'id') pickedIds = [value]; return query; }, neq() { return query; }, gt() { return query; }, lte() { return query; }, like() { return query; }, ilike() { return query; },
        gte(field, value) { if (field === 'id') lower = value; return query; },
        lt(field, value) { if (field === 'id') upper = value; return query; },
        or() { return query; }, contains() { return query; },
        in(field, values) { if (field === 'branch_id') scoped = values; if (field === 'estilo') styles = values; if (field === 'id') pickedIds = values; return query; },
        order() { return query; }, limit() { return query; }, range() { return query; }, abortSignal() { return query; },
        // oxlint-disable-next-line unicorn/no-thenable -- Emula la ejecución diferida de las consultas Supabase.
        then(resolve) {
          state.requests.push({ table, selected, scoped });
          if (table === 'rastro_product_location_rows') return Promise.resolve(resolve({ error: { code: 'PGRST205' }, status: 404 }));
          const data = {
            organization_members: [{ role: state.role, organizations: { id: state.company, name: state.name } }],
            branches, products: (selected.startsWith('id,estilo,color') || orderedFixture && pickedIds) ? (orderedFixture ? orderedProducts.filter(row =>
              (!pickedIds || pickedIds.includes(row.id)) && (!styles || styles.includes(row.estilo))) : styles?.includes('304516') ? [importedGarment] : userId === 'draft-operator'
              ? styles?.includes('HR1732') && state.shoe ? [importedShoe, state.shoe] :
                [{ id:'fixture-libety', estilo:'LIBETY', color:'GRIS', marca:'OCMI', acabado:'TEXTIL', linea:'ROPA CABALLERO DE LA 44 A LA 60', corrida:'44.00-60.00' }]
              : styles?.includes('VI3217') || pickedIds?.includes('fixture-vi3217') ? [{ id: 'fixture-vi3217', estilo: 'VI3217', color: 'CAMEL', corrida: '25.00-31.00',
                variants: [], registry: [{ reported: [{ quantity: 2 }] }] }] : inventory.map(row => ({ ...row, estilo: state.style })))
              : review.filter(row => (!lower || row.id >= lower) && (!upper || row.id < upper)),
            saz_registration_batches: state.sazCut ? [{ source_file: 'Stock.xlsx', registered_on: '2026-12-02' }] : [],
            saz_registered_stock: [{ quantity: 9, size: '21.0', branch_id: 'j', registry_id: 'registration-1',
              saz_product_registry: { estilo: '000034', color: 'NEGRO', products: { marca: 'Marca de prueba' } } }],
            corridas: userId === 'draft-operator' ? [
              { id:'fixture-shoe-run', linea:'NIÑAS', talla_inicial:17.5, talla_final:21, incremento:0.5 },
            ] : [],
            estilo_corridas: [{ corridas: state.shoeDefinition
              ? { id: 'fixture-active-shoe-run', linea: state.shoeDefinition.line, talla_inicial: state.shoeDefinition.start,
                talla_final: state.shoeDefinition.end, incremento: 0.5 }
              : { id: 'fixture-run', linea: 'NIÑAS', talla_inicial: 18, talla_final: 21.5, incremento: 0.5 } }],
            inventory_levels: levels, inventory_movements_relational: movements,
          }[table];
          return Promise.resolve(resolve(head ? { data: null, count: orderedFixture && table === 'products' ? data.length : 2 }
            : { data: scoped ? data.filter(row => scoped.includes(row.branch_id)) : data }));
        },
      };
      return query;
    },
  }) };
}

async function run() {
  if (process.env.RASTRO_SAAS_FIXTURE) {
    saasFixture=JSON.parse(await fs.readFile(process.env.RASTRO_SAAS_FIXTURE,'utf8'));
    assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(saasFixture.url).hostname));
  }
  if (process.env.RASTRO_CLOUD_BROWSER_FIXTURE) {
    cloudFixture = JSON.parse(await fs.readFile(process.env.RASTRO_CLOUD_BROWSER_FIXTURE, 'utf8'));
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(cloudFixture.url).hostname));
  }
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'rastro-chrome-'));
  await fs.mkdir(screenshotsDir, { recursive: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = 'http://127.0.0.1:' + server.address().port;
  const chrome = spawn(chromeBinary, ['--headless=new', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--remote-debugging-port=0',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-precise-memory-info',
    '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let startupError;
  let chromeLog = '';
  chrome.on('error', error => { startupError = error; });
  chrome.stderr.setEncoding('utf8').on('data', chunk => { chromeLog = (chromeLog + chunk).slice(-6000); });
  let socket;
  const navigationInterrupted = error => error.message === 'Inspected target navigated or closed';
  async function until(fn, timeout = 8000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try {
        const result = await fn();
        if (result) return result;
      } catch (error) {
        if (!navigationInterrupted(error)) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw Error('Tiempo agotado en prueba de navegador');
  }

  try {
    let port;
    try {
      port = await until(async () => {
        if (startupError) throw startupError;
        if (chrome.exitCode !== null || chrome.signalCode !== null) {
          throw Error(`Chrome terminó con ${chrome.signalCode || chrome.exitCode}`);
        }
        try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; }
        catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
      }, 30_000);
    } catch (error) {
      throw Error(`Chrome no abrió DevTools: ${error.message}\n${chromeLog.trim()}`, { cause: error });
    }
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(10_000) });
    if (!targets.ok) throw Error(`DevTools no devolvió sus páginas (HTTP ${targets.status})`);
    const target = (await targets.json()).find(page => page.type === 'page');
    if (!target?.webSocketDebuggerUrl) throw Error('DevTools no abrió una página para la prueba');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(Error('DevTools no abrió el WebSocket en 10 segundos')), 10_000);
      socket.onopen = () => { clearTimeout(deadline); resolve(); };
      socket.onerror = () => { clearTimeout(deadline); reject(Error('No se pudo conectar al WebSocket de DevTools')); };
    });
    const pending = new Map();
    const exceptions = [];
    const traffic = [];
    let count = 0;
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      if (message.method === 'Network.requestWillBeSent') traffic.push(message.params.request.url);
      const command = pending.get(message.id);
      if (!command) return;
      pending.delete(message.id);
      clearTimeout(command.deadline);
      if (message.error) command.reject(Error(message.error.message));
      else command.resolve(message.result);
    };
    socket.onclose = () => {
      for (const command of pending.values()) {
        clearTimeout(command.deadline);
        command.reject(Error(`DevTools cerró el WebSocket durante ${command.method}`));
      }
      pending.clear();
    };
    function send(method, params, sessionId) {
      const id = ++count;
      return new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) return reject(Error(`DevTools no está conectado para ${method}`));
        const deadline = setTimeout(() => {
          pending.delete(id);
          reject(Error(`DevTools no respondió a ${method} en 30 segundos`));
        }, 30_000);
        pending.set(id, { method, resolve, reject, deadline });
        try { socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })); }
        catch (error) {
          clearTimeout(deadline);
          pending.delete(id);
          reject(error);
        }
      });
    }
    async function evaluate(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    }
    const go = async url => {
      try { await send('Page.navigate', { url: site + url }); }
      catch (error) { if (!navigationInterrupted(error)) throw error; }
    };
    const ready = heading => until(() => evaluate(`document.querySelector('h1')?.textContent === ${JSON.stringify(heading)}`));
    const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const viewport = width => send('Emulation.setDeviceMetricsOverride', {
      width, height: width < 600 ? 850 : width < 1100 ? 1050 : 1080, deviceScaleFactor: 1, mobile: width < 600,
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['https://*'] });
    if (process.env.RASTRO_SECURITY_BROWSER === '1') {
      const initial = '(' + stubSupabase.toString() + ')(); window.fixture.role="admin";';
      await send('Page.addScriptToEvaluateOnNewDocument', { source: initial });
      await viewport(1440);
      await go('/app/inventario');
      await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent==='000034'"));
      await evaluate("location.hash='#/configuracion'");
      await ready('Configuración');
      const button = text => `[...document.querySelectorAll('button')].find(button=>button.textContent===${JSON.stringify(text)})`;
      await evaluate(button('Diagnóstico de sesión') + '.click()');
      await until(() => evaluate("document.querySelector('dialog[open]')?.textContent.includes('Consultas de inventario')"));
      assert.ok(await evaluate("!document.querySelector('dialog[open]').textContent.includes('000034')"));
      await evaluate("window.fixture.role='viewer'; window.fixture.auth('USER_UPDATED',window.fixture.session)");
      await until(() => evaluate("document.body.textContent.includes('Permiso de la empresa · Consulta') && !document.querySelector('dialog[open]')"));
      assert.ok(!(await evaluate('Boolean(' + button('Diagnóstico de sesión') + ')')));
      const headers = await fetch(site + '/app/escaner');
      assert.match(headers.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.match(headers.headers.get('permissions-policy'), /camera=\(self\)/);
      await until(() => evaluate('navigator.serviceWorker.controller'));
      await evaluate(`(()=>{
        const {authStorageKey}=JSON.parse(localStorage.getItem('rastro-verified-scan-scope-v1'));
        localStorage.setItem(authStorageKey,JSON.stringify({...window.fixture.session,expires_at:Math.floor(Date.now()/1000)-1}));
      })()`);
      await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await go('/app/inventario');
      await until(() => evaluate("document.body?.textContent.includes('Conéctate para validar tu cuenta en este dispositivo.')"));
      assert.ok(!await evaluate("document.querySelector('.inventory-open-product')"));
      await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await go('/demo/escaner');
      await until(() => evaluate("document.querySelector('#scan-demo-photo')"));
      assert.ok(await evaluate("document.permissionsPolicy?.allowsFeature('camera') ?? document.featurePolicy.allowsFeature('camera')"));
      assert.equal(await evaluate(`(async()=>{
        const stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
        try { return stream.getVideoTracks().length; }
        finally { for (const track of stream.getTracks()) track.stop(); }
      })()`),1);
      assert.deepEqual(exceptions, []);
      console.log('Cabeceras candidatas, escáner, sesión vencida offline y diagnóstico con revocación de rol verificados.');
      return;
    }
    if (process.env.RASTRO_CATALOG_BROWSER === '1') {
      await require('./rastro-catalog-browser.js')({ send, evaluate, go, click, until, viewport, screenshotsDir });
      assert.deepEqual(exceptions, []);
      return;
    }
    if (process.env.RASTRO_PHYSICAL_BROWSER === '1') {
      await require('./rastro-physical-browser.js')({ send, evaluate, go, click, until, viewport, screenshotsDir });
      assert.deepEqual(exceptions, []);
      return;
    }
    if (process.env.RASTRO_MEDIA_BROWSER === '1') {
      await require('./rastro-product-media-browser.js')({ send, evaluate, go, click, until, viewport, screenshotsDir });
      assert.deepEqual(exceptions, []);
      return;
    }
    if (process.env.RASTRO_RELEASE_ACCEPTANCE === '1') {
      await require('./rastro-release-browser.js')({
        send, evaluate, go, click, until, site, root: scanner, profile, stubSupabase, initialTarget: target.id,
        serve: fixture => { releaseFixture = fixture; },
      });
      assert.deepEqual(exceptions, []);
      return;
    }
    if (process.env.RASTRO_CUTOVER_ACCEPTANCE === '1') {
      const sdk = cloudFixture && await fs.readFile(process.env.RASTRO_CLOUD_BROWSER_SDK, 'utf8');
      await require('./rastro-cutover-browser.js')({ send,evaluate,go,until,viewport,screenshotsDir,traffic,sdk,fixture:cloudFixture });
      assert.deepEqual(exceptions, []);
      return;
    }
    if (process.env.RASTRO_COMMERCIAL_ACCEPTANCE === '1') {
      await require('./rastro-commercial-browser.js')({ send, evaluate, go, click, until, viewport, screenshotsDir, traffic });
      assert.deepEqual(exceptions, []);
      return;
    }
    if (process.env.RASTRO_PRODUCT_ACCEPTANCE==='1') {
      await require('./rastro-product-acceptance.js')({send,evaluate,go,click,until,viewport,screenshotsDir,traffic});
      assert.deepEqual(exceptions,[]);
      return;
    }
    if (process.env.RASTRO_CLOUD_ACCEPTANCE_ONLY === '1') {
      assert.ok(cloudFixture);
      await require('./rastro-scan-cloud-browser.js')({ send,evaluate,go,click,until,viewport,screenshotsDir,fixture:cloudFixture,
        sdk:await fs.readFile(process.env.RASTRO_CLOUD_BROWSER_SDK,'utf8') });
      assert.deepEqual(exceptions, []);
      return;
    }
    if (saasFixture) {
      const sdk=await fs.readFile(process.env.RASTRO_CLOUD_BROWSER_SDK,'utf8');
      await require('./rastro-saas-browser.js')({send,evaluate,go,click,until,viewport,screenshotsDir,fixture:saasFixture,sdk});
      assert.deepEqual(exceptions,[]);
      return;
    }
    async function operationsBrowser() {
      const { url, sessionAuthor } = cloudFixture;
      const sdk = await fs.readFile(process.env.RASTRO_CLOUD_BROWSER_SDK, 'utf8');
      const storageKey = 'sb-' + new URL(url).hostname.split('.')[0] + '-auth-token';
      const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: sdk +
        '\nif(location.search.includes("operator=operations"))localStorage.setItem(' + JSON.stringify(storageKey) + ',' +
        JSON.stringify(JSON.stringify(sessionAuthor)) + ');' });
      try {
        await require('./rastro-operations-browser.js')({ entry: '/app/?scan-cloud=1&operator=operations',
          send, evaluate, go, click, until, fixture: cloudFixture, viewport, screenshotsDir });
      } finally { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
    }
    if (process.env.RASTRO_TEST_OPERATIONS_ONLY === '1') {
      await operationsBrowser();
      assert.deepEqual(exceptions, []);
      return;
    }
    if (process.env.RASTRO_TEST_LABELS_ONLY === '1') {
      const { url, sessionPeer } = cloudFixture;
      const sdk = await fs.readFile(process.env.RASTRO_CLOUD_BROWSER_SDK, 'utf8');
      const storageKey = 'sb-' + new URL(url).hostname.split('.')[0] + '-auth-token';
      await send('Page.addScriptToEvaluateOnNewDocument', { source: sdk +
        '\nif(location.search.includes("scan-cloud=1"))localStorage.setItem(' + JSON.stringify(storageKey) + ',' +
        JSON.stringify(JSON.stringify(sessionPeer)) + ');' });
      await require('./rastro-labels-browser.js')({ entry: '/app/?scan-cloud=1',
        send, evaluate, go, click, until, fixture: cloudFixture, viewport, screenshotsDir });
      assert.deepEqual(exceptions, []);
      return;
    }
    await viewport(1440);
    await go('/v2?demo=1');
    await ready('Resumen de inventario');
    await until(() => evaluate("document.fonts.status==='loaded' && document.fonts.check('800 28px Manrope')"));
    assert.ok(await evaluate("document.querySelector('.demo-note').textContent.includes('Datos de ejemplo')"));

    for (const width of sizes) {
      await viewport(width);
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      const layout = await evaluate(`({
        width: innerWidth,
        root: document.documentElement.scrollWidth,
        main: document.querySelector('main').getBoundingClientRect().right,
        mobile: getComputedStyle(document.querySelector('.mobile-navigation')).display !== 'none',
        cards: document.querySelectorAll('.metric').length
      })`);
      assert.equal(layout.width, width);
      assert.ok(layout.root <= width + 1 && layout.main <= width + 1, JSON.stringify(layout));
      assert.equal(layout.mobile, width < 768);
      assert.equal(layout.cards, 6);
      assert.ok(await evaluate("!Array.from(document.querySelectorAll('.metric-value')).some(el => el.textContent === '—')"));
      if (screenshots.has(width)) {
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true });
        await fs.writeFile(path.join(screenshotsDir, `rastro-${width}.png`), Buffer.from(shot.data, 'base64'));
      }
    }

    await viewport(1440);
    const pairs = await evaluate("document.querySelector('.metric-value').textContent");
    await evaluate("const s=document.querySelector('#active-branch');s.value='demo-jrz';s.dispatchEvent(new Event('change'))");
    assert.notEqual(await evaluate("document.querySelector('.metric-value').textContent"), pairs);
    await click('#capture-panel-14');
    assert.equal(await evaluate("document.querySelectorAll('.chart-column').length"), 14);
    await click('#distribution-panel-branches');
    assert.ok(await evaluate("document.querySelector('.segments')"));
    await click('#sidebar-toggle');
    assert.ok(await evaluate("document.querySelector('.app-shell').classList.contains('app-shell--compact')"));

    for (const [key, title] of Object.entries({
      escaner: 'Escáner', inventario: 'Inventario', revision: 'Centro de revisión', movimientos: 'Movimientos',
      etiquetas: 'Etiquetas', integraciones: 'Integraciones', reportes: 'Reportes', configuracion: 'Configuración',
    })) {
      await evaluate(`location.hash='#/${key}'`);
      await ready(title);
    }
    await evaluate("location.hash='#/movimientos'");
    await ready('Movimientos');
    await evaluate("{const filter=document.querySelector('#ops-query');filter.value='COS901';filter.dispatchEvent(new Event('input'));filter.form.requestSubmit();}");
    await until(() => evaluate("document.querySelectorAll('.operations-table tbody button').length===1"));
    await click('.operations-table tbody button');
    assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('Existencia posterior')"));
    await click('dialog[open] .overlay-heading button');
    await viewport(390);
    await click('#more-menu');
    assert.equal(await evaluate("document.querySelectorAll('dialog[open] nav a').length"), 11);
    await click('dialog[open] a[href="/demo"]');
    await ready('Resumen de inventario');
    await click('#mobile-filters');
    assert.ok(await evaluate("document.querySelector('dialog[open] #drawer-branch')"));
    await click('dialog[open] .overlay-heading button');
    await until(() => evaluate("!document.querySelector('dialog[open]')"));
    await click('#demo-guide');
    await click('#demo-exit');
    await until(() => evaluate("document.querySelector('dialog[open]')?.textContent.includes('Salir de la demostración')"));
    await click('dialog[open] .overlay-actions button');

    const inventoryQuery = value => evaluate(`{
      const input=document.querySelector('#inventory-query');input.value=${JSON.stringify(value)};
      input.dispatchEvent(new Event('input'));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
    }`);
    const choose = (selector, value) => evaluate(`{
      const control=document.querySelector(${JSON.stringify(selector)});control.value=${JSON.stringify(value)};
      control.dispatchEvent(new Event('change'));
    }`);
    const saveScreen = async name => {
      const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      await fs.writeFile(path.join(screenshotsDir, name + '.png'), Buffer.from(shot.data, 'base64'));
    };
    const resilience = await evaluate(`(async () => {
      const { catalogOutbox } = await import('/app/catalog-outbox.mjs');
      const { createInventoryRepository } = await import('/app/inventory-repository.mjs');
      const { prepareProductMedia } = await import('/app/product-photo.mjs');
      const context = { organization: { id: 'fixture-org' }, user: { id: 'fixture-actor' }, canOperate: true, branches: [{ id: 'fixture-branch' }] };
      const otherUser = { ...context, user: { id: 'other' } };
      const otherOrg = { ...context, organization: { id: 'other' } };
      const intent = { eventId: crypto.randomUUID(), event: 'PriceConfirmed', style: 'VIT811', kind: 'price', value: 399,
        productId: 'fixture-product', records: [{ id: 'fixture-product', revision: 'test', previous: { precio: 390 } }] };
      let online = false, writes = 0, reads = 0, receipt;
      const writer = {
        authorize: async () => {},
        receipt: async () => { reads++; return receipt; },
        async commit(value) {
          writes++;
          receipt = { eventId: value.eventId, event: value.event, updated: 1 };
          throw Error('response lost in fixture');
        },
      };
      const make = (overrides = {}) => createInventoryRepository({ source: {}, context, writer,
        outbox: catalogOutbox(context), isOnline: () => online, ...overrides });
      const first = make();
      const offline = await first.commit(intent, true, 'fixture-branch').catch(error => error.code);
      first.close();
      const second = make();
      const stored = (await second.pendingChanges())[0];
      online = true;
      const disconnected = await second.retryChange(intent.eventId).catch(error => error.code);
      const recovered = await make().retryChange(intent.eventId);
      const isolated = !(await catalogOutbox(otherUser).list()).length && !(await catalogOutbox(otherOrg).list()).length;
      const conflict = { ...intent, eventId: crypto.randomUUID() };
      const refused = make({ writer: { commit: async () => { throw Object.assign(Error('fixture conflict'), { code: 'conflict' }); } } });
      await refused.commit(conflict, true, 'fixture-branch').catch(() => {});
      const pending = await refused.pendingChanges();
      await refused.discardChange(conflict.eventId);
      const sizes = [];
      for (const [type, bytes, vertical] of [['image/jpeg', 5000000, true], ['image/png', 10000000, false], ['image/webp', 0, true]]) {
        const canvas = Object.assign(document.createElement('canvas'), { width: vertical ? 1100 : 1900, height: vertical ? 1900 : 1100 });
        const ctx = canvas.getContext('2d');
        const color = ctx.createLinearGradient(0,0,canvas.width,canvas.height);
        color.addColorStop(0,'#29483b'); color.addColorStop(1,'#abdc53');
        ctx.fillStyle = color; ctx.fillRect(0,0,canvas.width,canvas.height);
        const file = await new Promise(resolve => canvas.toBlob(resolve, type));
        const input = bytes > file.size ? new Blob([file, new Uint8Array(bytes - file.size)], {type}) : file;
        const media = await prepareProductMedia(input);
        sizes.push([media.original.size, media.detail.width, media.detail.height, media.thumbnail.width, media.export.blob.size, media.export.blob.type]);
      }
      return { offline, branch: stored.branch, attempts: stored.attempts, disconnected, writes, reads, recovered: recovered.eventId === intent.eventId,
        isolated, conflict: pending[0].state, cleaned: !(await refused.pendingChanges()).length, sizes };
    })()`);
    assert.deepEqual({ ...resilience, sizes: undefined }, { offline: 'catalog_pending', branch: 'fixture-branch', attempts: 0,
      disconnected: 'catalog_pending', writes: 1, reads: 1, recovered: true, isolated: true, conflict: 'review', cleaned: true, sizes: undefined });
    assert.equal(resilience.sizes[0][0], 5_000_000);
    assert.equal(resilience.sizes[1][0], 10_000_000);
    assert.deepEqual(resilience.sizes.map(size => Math.max(size[1], size[2])), [1600, 1600, 1600]);
    assert.ok(resilience.sizes.every(size => size[4] <= 102_400 && size[5] === 'image/png'));
    console.log(JSON.stringify({ catalogOutbox: resilience }));
    const recoveredPage = await evaluate(`(async () => {
      const { createInventoryView } = await import('/app/inventory.mjs');
      const { createInventoryRepository } = await import('/app/inventory-repository.mjs');
      const { demoProducts, memoryInventorySource } = await import('/app/inventory-demo.mjs');
      const { demoContext } = await import('/app/demo.mjs');
      const context = { ...demoContext, organization: { ...demoContext.organization, id: 'count-refresh-fixture' } };
      const rows = demoProducts(82);
      const base = memoryInventorySource({ catalog: () => rows });
      let counts = 0;
      const source = { ...base, count(options, match, styles, signal) {
        if (++counts > 1) return base.count(options, match, styles, signal);
        return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      } };
      const isOnline = () => true;
      const repository = createInventoryRepository({ source, context, isOnline });
      const view = createInventoryView({ repository, context, isOnline });
      const host = document.createElement('div');
      document.body.append(host);
      host.append(view.mount({ context, branch: 'all', online: true, route: { key: 'inventario' } }));
      async function waitFor(check) {
        for (let attempt = 0; attempt < 160; attempt++) {
          if (check()) return true;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        return false;
      }
      try {
        if (!await waitFor(() => counts === 1)) return { counts, page: null };
        host.querySelector('#inventory-last').click();
        view.refresh();
        await waitFor(() => host.querySelector('.inventory-pages')?.textContent.includes('Página 5 de 5'));
        return { counts, page: host.querySelector('.inventory-pages>span')?.textContent };
      } finally {
        view.close();
        host.remove();
      }
    })()`);
    assert.equal(recoveredPage.counts, 2);
    assert.equal(recoveredPage.page, '81–82 de 82 fichas · Página 5 de 5');
    await viewport(1440);
    await evaluate("location.hash='#/inventario'");
    await ready('Inventario');
    await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length === 20"));
    if (await evaluate("document.querySelector('.app-shell').classList.contains('app-shell--compact')")) await click('#sidebar-toggle');
    await click('#inventory-next');
    await until(() => evaluate("document.querySelector('.inventory-pages')?.textContent.includes('Página 2')"));
    await click('#inventory-previous');
    await until(() => evaluate("document.querySelector('.inventory-pages')?.textContent.includes('Página 1')"));
    await choose('#inventory-page-size', '50');
    await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length === 50"));
    await click('#inventory-last');
    await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length === 33"));
    await choose('#inventory-page-size', '100');
    await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length === 83"));
    await choose('#inventory-page-size', '20');
    await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length === 20"));
    if (!(await evaluate("document.querySelector('.inventory-table') !== null"))) await click('#inventory-table-view');
    await saveScreen('inventario-1440');
    await inventoryQuery('00');
    await until(() => evaluate("document.querySelector('.inventory-results').textContent.includes('Sigue escribiendo')"));
    await inventoryQuery('000034');
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent === '034'"));
    await inventoryQuery('MIRLO ROJO');
    await until(() => evaluate("document.querySelector('.inventory-results').textContent.includes('MIR808')"));
    await inventoryQuery('7501000234567');
    await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length === 1 && document.querySelector('.inventory-open-product strong')?.textContent === 'COS901'"));
    await inventoryQuery('Talla 21.5');
    await until(() => evaluate("[...document.querySelectorAll('.inventory-size-stock')].some(row=>/^Talla 21[.]5 · [12] par/.test(row.textContent))")).catch(async error => {
      const fixture = await evaluate("({branch:document.querySelector('#inventory-branch').value,status:document.querySelector('.inventory-search-status').textContent,rows:[...document.querySelectorAll('.inventory-stock')].map(row=>row.textContent)})");
      throw Error('Inventario por talla en navegador: ' + JSON.stringify(fixture), { cause: error });
    });
    await evaluate("document.querySelector('#inventory-query').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
    assert.ok(await evaluate("document.activeElement.matches('.inventory-open-product')"));
    await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    assert.ok(await evaluate("document.activeElement.matches('#inventory-query')"));
    await inventoryQuery('COS901');
    await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length === 5"));
    await until(() => evaluate("document.querySelector('.inventory-thumbnail img')?.naturalWidth === 256"));
    await click('button.inventory-thumbnail');
    await until(() => evaluate("document.querySelector('.photo-viewer img')?.naturalWidth === 1600"));
    await evaluate("[...document.querySelectorAll('.photo-viewer button')].find(button=>button.textContent==='Ampliar zoom').click()");
    assert.ok(await evaluate("document.querySelector('.photo-viewer [role=status]').textContent.includes('150 %')"));
    await evaluate("document.querySelector('.photo-viewer img').decode().then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))");
    await saveScreen('inventario-zoom-1440');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(() => evaluate("!document.querySelector('.photo-viewer') && document.activeElement.matches('button.inventory-thumbnail')"));
    await click('#inventory-select-all');
    assert.ok(await evaluate("document.querySelector('.inventory-selection').textContent.includes('5 seleccionadas')"));
    await click('#inventory-card-view');
    assert.equal(await evaluate("document.querySelectorAll('.inventory-card input:checked').length"), 5);
    await click('.inventory-open-product');
    await until(() => evaluate("document.querySelector('.inventory-quick[open] .product-title h3')?.textContent === 'COS901'"));
    await choose('#product-color', 'NEGRO');
    await choose('#product-run', 'cos-niñas');
    assert.equal(await evaluate("document.querySelector('.branch-stock-total strong').textContent"), '4');
    assert.ok(await evaluate("!document.querySelector('.size-matrix table').textContent.includes('22.0')"));
    await choose('#product-run', 'cos-mediana');
    assert.ok(await evaluate("document.querySelector('.size-matrix table').textContent.includes('21.5')"));
    const middleTotal = Number(await evaluate("document.querySelector('.branch-stock-total strong').textContent"));
    await choose('#product-branch', 'demo-nl');
    assert.equal(await evaluate("document.querySelector('.branch-stock-total strong').textContent"), '1');
    assert.ok(middleTotal > 1);
    await click('.inventory-quick .product-breadcrumb a');
    await ready('COS901');
    await choose('#product-color', 'NEGRO');
    await choose('#product-run', 'cos-mediana');
    await viewport(768);
    await saveScreen('ficha-768');
    await viewport(390);
    await saveScreen('ficha-390');
    for (const width of [320, 360, 375, 390, 414, 768, 1024, 1440, 1920]) {
      await viewport(width);
      await evaluate('new Promise(resolve => requestAnimationFrame(resolve))');
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'));
    }
    await click('#product-content-photos');
    await until(() => evaluate("document.querySelector('.product-tab-panel .media-tile')"));
    await choose('#product-run', 'cos-niñas');
    await choose('#product-branch', 'demo-jrz');
    await click('#product-content-history');
    await until(() => evaluate("document.querySelector('.product-tab-panel').textContent.includes('Captura de muestra')"));
    await click('.product-breadcrumb a');
    await ready('Inventario');
    assert.equal(await evaluate("document.querySelector('#inventory-query').value"), 'COS901');
    await viewport(390);
    await click('#inventory-open-filters');
    await evaluate("{const field=document.querySelector('#inventory-filter-color');field.value='NEGRO';field.dispatchEvent(new Event('input'));}");
    await click('dialog .overlay-actions button:last-child');
    await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length === 3"));
    await saveScreen('inventario-390');
    await click('.inventory-open-product');
    await ready('COS901');
    assert.ok(await evaluate("!document.querySelector('.inventory-quick[open]')"));
    assert.ok(await evaluate("!Array.from(document.querySelector('.product-detail').childNodes).some(node=>node.textContent==='false')"));

    await send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const mobileInventory = await evaluate(`(async () => {
      const { demoProducts, memoryInventorySource } = await import('/app/inventory-demo.mjs');
      const { createInventoryRepository } = await import('/app/inventory-repository.mjs');
      const { createInventoryView } = await import('/app/inventory.mjs');
      const { ProductDetail } = await import('/app/product.mjs');
      const { demoContext } = await import('/app/demo.mjs');
      const reports = [];
      const host = document.createElement('div');
      host.className = 'mobile-perf-fixture';
      host.style.cssText = 'position:fixed;inset:0;background:white;z-index:99;overflow:auto';
      document.body.append(host);
      const price = (amount) => Number(amount.toFixed(2));
      const measure = (label, trigger, verify) => new Promise((resolve, reject) => {
        const start = performance.now();
        const observer = new MutationObserver(() => {
          if (!verify()) return;
          observer.disconnect();
          clearTimeout(timeout);
          resolve(price(performance.now() - start));
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(Error('Medición sin resultado: ' + label + ' · ' + host.textContent.slice(0,160)));
        }, 10000);
        observer.observe(host, { childList: true, subtree: true });
        trigger();
      });
      for (const count of [2500, 10000, 50000]) {
        const rows = demoProducts(count);
        const data = memoryInventorySource({ catalog: () => rows });
        const repository = createInventoryRepository({ source:data, context:demoContext, isOnline:()=>true });
        const inventoryView = createInventoryView({ repository, context:demoContext, isOnline:()=>true });
        const view = { route:{key:'inventario'}, online:true, branch:'all' };
        const load = await measure('carga '+count, () => host.replaceChildren(inventoryView.mount(view)), () => host.querySelectorAll('.inventory-card').length === 20);
        const search = async value => {
          const input = host.querySelector('input[type=search]');
          const expected = value === '000034' ? '034' : 'MIR808';
          return measure(value+' '+count, () => {
            input.value = value;
            input.dispatchEvent(new Event('input'));
            input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
          }, () => host.querySelector('.inventory-card strong')?.textContent === expected);
        };
        const exact = await search('000034');
        const text = await search('MIRLO ROJO');
        const branch = await measure('sucursal '+count, () => inventoryView.mount({...view, branch:'demo-jrz'}), () => Boolean(host.querySelector('.inventory-card')));
        const reading = new AbortController();
        const detail = await measure('ficha '+count, () => host.replaceChildren(ProductDetail({ id:'cos901-negro', repository, context:demoContext,
          branch:'all', signal:reading.signal, isOnline:()=>true })), () => Boolean(host.querySelector('.size-matrix table')));
        reports.push({ records:count, loadMs:load, exactMs:exact, textMs:text, branchMs:branch, detailMs:detail });
        reading.abort();
        inventoryView.close();
      }
      host.remove();
      return reports;
    })()`);
    await send('Emulation.setCPUThrottlingRate', { rate: 1 });
    console.log(JSON.stringify({ mobile390CPU4: mobileInventory }));

    await evaluate(`(async () => {
      const { demoProducts, memoryInventorySource } = await import('/app/inventory-demo.mjs');
      const { createInventoryRepository } = await import('/app/inventory-repository.mjs');
      const { ProductDetail } = await import('/app/product.mjs');
      const { demoContext } = await import('/app/demo.mjs');
      let rows = demoProducts();
      const source = memoryInventorySource({ catalog: () => rows });
      const context = { ...demoContext, demo:false, canOperate:true };
      const editor = new AbortController();
      const host = document.createElement('div');
      host.id = 'editor-fixture';
      const repository = createInventoryRepository({ source, context, isOnline:()=>true, writer:{ async commit(intent) {
        await new Promise(resolve => { window.confirmEditorFixture = resolve; });
        const ids = new Set(intent.records.map(item => item.id));
        rows = rows.map(row => ids.has(row.id) ? {...row, precio:intent.value} : row);
        return { eventId:intent.eventId, event:intent.event, updated:ids.size };
      } } });
      host.append(ProductDetail({ id:'cos901-negro', repository, context, branch:'all', signal:editor.signal, isOnline:()=>true }));
      document.body.append(host);
      window.closeEditorFixture = () => { editor.abort(); repository.close(); host.remove(); };
    })()`);
    await until(() => evaluate("document.querySelector('#editor-fixture .product-price strong')?.textContent.includes('629')"));
    await click('#editor-fixture .product-edit-actions button:first-child');
    await evaluate("{const input=document.getElementById('edit-value');input.value='679';input.dispatchEvent(new Event('input'))}");
    await click('.product-editor .overlay-actions button');
    assert.ok(await evaluate("Array.from(document.querySelectorAll('dialog[open]')).at(-1).textContent.includes('2 fichas en el alcance')"));
    assert.ok(await evaluate("Array.from(document.querySelectorAll('dialog[open]')).at(-1).textContent.includes('Valor anterior') && Array.from(document.querySelectorAll('dialog[open]')).at(-1).textContent.includes('cos901-rosa')"));
    await click('dialog[open]:last-child .overlay-actions button:last-child');
    await until(() => evaluate("typeof window.confirmEditorFixture === 'function'"));
    assert.ok(await evaluate("document.querySelector('#editor-fixture .product-price strong').textContent.includes('629')"));
    await evaluate('window.confirmEditorFixture()');
    await until(() => evaluate("document.querySelector('#editor-fixture .product-price strong')?.textContent.includes('679')"));
    await evaluate('window.closeEditorFixture()');

    await until(() => evaluate("navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js')"));
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await go('/app/?demo=1&offline=1#/inicio');
    await ready('Resumen de inventario');
    assert.ok(await evaluate("!navigator.onLine && new URLSearchParams(location.search).has('offline')"));
    assert.ok(await evaluate("document.querySelector('.demo-note') && document.querySelector('.metric-value').textContent !== '—'"));
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await evaluate("location.hash='#/escaner'");
    await ready('Escáner');
    await until(() => evaluate("document.querySelector('#scan-demo-apparel')?.disabled === false"));
    await click('#scan-demo-apparel');
    await until(() => evaluate("[...document.querySelectorAll('button')].some(button => button.textContent === 'Procesar fotos' && !button.disabled)"));
    await evaluate("[...document.querySelectorAll('button')].find(button => button.textContent === 'Procesar fotos').click()");
    await until(() => evaluate("document.body.textContent.includes('Terminó el procesamiento')"));
    await evaluate("location.hash='#/revision'");
    await ready('Centro de revisión');
    await until(() => evaluate("document.body.textContent.includes('RS310')"));
    await saveScreen('demo-ropa');
    await click('#demo-guide');
    await click('#demo-reset');
    await until(() => evaluate("[...document.querySelectorAll('dialog[open]')].at(-1)?.textContent.includes('Restablecer demostración')"));
    await click('dialog[open]:last-of-type .overlay-actions button:last-child');
    await ready('Resumen de inventario');
    await evaluate("location.hash='#/revision'");
    await ready('Centro de revisión');
    await until(() => evaluate("document.body.textContent.includes('COS901') && !document.body.textContent.includes('RS310')"));
    assert.ok(await evaluate("performance.getEntriesByType('resource').every(entry => !/supabase[.]co|[/]rest[/]v1[/]|[/]api[/]supabase-config/.test(entry.name))"));

    const cameraScript = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + stubSupabase.toString() + ')("camera-test-user"); window.fixture.role="admin";',
    });
    await go('/app/?scan-pilot=1#/escaner');
    await ready('Escáner');
    await until(() => evaluate("document.querySelector('#scan-new-room')"));
    await evaluate(`{ for (const [id, value] of Object.entries({ room: '01', zone: 'Botas', shelf: 'A3' })) {
      const field = document.getElementById('scan-new-' + id);
      field.value = value;
      field.dispatchEvent(new Event('input'));
    } }`);
    await click('.scan-side form button[type=submit]');
    await until(() => evaluate("document.querySelector('#scan-open-camera')?.disabled === false"));
    await click('#scan-open-camera');
    await until(() => evaluate("document.querySelector('video')?.videoWidth > 0"));
    assert.ok(await evaluate("document.querySelector('.scan-frame') !== null"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Cerrar cámara').click()");
    await evaluate(`(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480; canvas.height = 320;
      const c = canvas.getContext('2d');
      c.fillStyle = '#594f38'; c.fillRect(0,0,480,320);
      c.fillStyle = '#eee9df'; c.fillRect(58,44,364,224);
      c.fillStyle = '#20251d'; c.font = 'bold 29px sans-serif'; c.fillText('000034  NEGRO', 87, 105);
      c.font = 'bold 52px sans-serif'; c.fillText('21.0', 87, 177);
      for (let x=89;x<310;x+=6) c.fillRect(x,204,x%4===0?2:3,30);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'etiqueta-sintetica.png', { type:'image/png' }));
      const input = document.getElementById('scan-file-multi');
      input.files = transfer.files; input.dispatchEvent(new Event('change'));
    })()`);
    await until(() => evaluate("document.querySelector('.scan-evidence img') && document.querySelector('.scan-history').textContent.includes('1 foto')"));
    for (const width of [320, 375, 414, 768, 1440]) {
      await viewport(width);
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Escáner ' + width);
      if ([375, 768, 1440].includes(width)) {
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true });
        await fs.writeFile(path.join(screenshotsDir, `rastro-scanner-${width}.png`), Buffer.from(shot.data, 'base64'));
      }
    }
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Leer a mano').click()");
    await evaluate(`{
      for (const [id, value] of Object.entries({ style:'000034', color:'NEGRO', size:'21.0' })) {
        const field = document.getElementById('scan-manual-'+id);
        field.value = value;
        field.dispatchEvent(new Event('input'));
      }
    }`);
    await click('.scan-history form button[type=submit]');
    await waitForReview();
    async function waitForReview() {
      await ready('Revisión de esta sesión');
      await until(() => evaluate("document.querySelector('#scan-review-style')?.value === '000034'"));
    }
    await evaluate("location.hash='#/escaner'");
    await ready('Escáner');
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Captura manual').click()");
    await evaluate("{const field=document.getElementById('scan-manual-style');field.value='OTRA123';field.dispatchEvent(new Event('input'));}");
    await click('.scan-camera form button[type=submit]');
    await until(() => evaluate("document.querySelector('#scan-review-style')?.value === 'OTRA123'"));
    await evaluate("[...document.querySelectorAll('.scan-review-list .scan-row-button')].find(b=>b.textContent.includes('000034')).click()");
    await click('.scan-detail form button[type=submit]');
    await until(() => evaluate("!document.querySelector('.scan-review-list').textContent.includes('000034') && document.querySelector('#scan-review-style')?.value==='OTRA123'"));
    assert.ok(await evaluate("!document.querySelector('.scan-review-more').open && document.querySelector('#scan-review-primary').textContent==='Validar lectura'"));
    await click('#scan-review-more-toggle');
    assert.ok(await evaluate("document.querySelector('.scan-review-more').open"));
    await click('#scan-review-primary');
    await until(() => evaluate("document.querySelector('.scan-validation-status')?.textContent.includes('Datos incompletos') && document.querySelector('#scan-review-style').value==='OTRA123'"));
    await click('#scan-queue-ready');
    await until(() => evaluate("document.querySelector('.scan-detail')?.textContent.includes('Lista para confirmar')"));
    assert.ok(await evaluate(`document.querySelector('.scan-detail a[href^="/app/inventario/"]') !== null`));
    for (const width of [320, 375, 414, 768, 1440]) {
      await viewport(width);
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Revisión ' + width);
      if ([375, 768, 1440].includes(width)) {
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true });
        await fs.writeFile(path.join(screenshotsDir, `rastro-review-${width}.png`), Buffer.from(shot.data, 'base64'));
      }
    }
    const scanScenarios = await evaluate("import('/tests/rastro-scanner-browser.mjs').then(m=>m.scannerScenarios())");
    console.log(JSON.stringify({ scanScenarios }));
    await viewport(1440);
    await evaluate("document.querySelector('#scan-take-product-photo').scrollIntoView({block:'center'})");
    const photoActionProof = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fs.writeFile(path.join(screenshotsDir, 'rastro-revision-tomar-foto.png'), Buffer.from(photoActionProof.data, 'base64'));
    await viewport(390);
    const takeProductPhoto = async (selector = '#scan-take-product-photo') => {
      await click(selector);
      await until(() => evaluate("document.querySelector('.review-photo video')?.videoWidth > 0 && !document.querySelector('#review-photo-capture').disabled"));
      await click('#review-photo-capture');
      await until(() => evaluate("document.querySelector('#review-photo-preview:not([hidden])')?.naturalWidth > 0 && document.querySelector('#review-photo-save:not(:disabled)')?.textContent==='Reemplazar foto existente'"));
    };
    await takeProductPhoto();
    await click('dialog.review-photo-dialog .overlay-heading button');
    assert.equal(await evaluate('Boolean(window.fixture.photoUpload)'), false);
    await takeProductPhoto();
    assert.ok(await evaluate("document.querySelector('.review-photo-dialog').textContent.includes('2 fichas del mismo estilo y color')"));
    const previewProof = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fs.writeFile(path.join(screenshotsDir, 'rastro-revision-foto-previa.png'), Buffer.from(previewProof.data, 'base64'));
    await click('#review-photo-save');
    await until(() => evaluate("document.querySelector('.review-photo-dialog')?.textContent.includes('Foto guardada en 2 fichas.')"));
    assert.deepEqual(await evaluate('window.fixture.photoCommand.records.map(row=>row.id)'), ['fixture-product','fixture-photo-sibling']);
    assert.equal(await evaluate('window.fixture.photoCommand.imageScope'), 'style-color');
    assert.equal(await evaluate('window.fixture.photoCommand.confirmed'), true);
    assert.ok(await evaluate("window.fixture.photoUpload.type==='image/png' && window.fixture.photoUpload.size<=102400 && window.fixture.photoUpload.path.endsWith('/000034-NEGRO.png')"));
    assert.equal(await evaluate('window.fixture.receipts.length'), 0);
    const savedProof = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fs.writeFile(path.join(screenshotsDir, 'rastro-revision-foto-guardada.png'), Buffer.from(savedProof.data, 'base64'));
    await evaluate("[...document.querySelectorAll('dialog[open] button')].find(button=>button.textContent==='Listo').click()");
    assert.ok(await evaluate("document.querySelector('#scan-review-style').value==='000034'"));
    console.log(JSON.stringify({ reviewProductPhoto: 'cámara, vista previa, cancelación, reemplazo confirmado y regreso a la misma lectura' }));
    const scanBenchmark = process.env.RASTRO_SCAN_BENCHMARK === '1'
      ? await evaluate("import('/tests/rastro-scanner-browser.mjs').then(m=>m.scannerBenchmark())") : null;
    if (scanBenchmark) console.log(JSON.stringify({ scanBenchmark }));

    await viewport(1440);
    await go('/app/?scan-pilot=1&inventory-order=1#/inventario');
    await ready('Inventario');
    await until(() => evaluate("document.querySelector('#inventory-branch option[value=n]')"));
    await evaluate("{const branch=document.querySelector('#inventory-branch');branch.value='n';branch.dispatchEvent(new Event('change'))}");
    await until(() => evaluate("document.querySelector('#inventory-sort').value==='excel:asc' && document.querySelector('.inventory-open-product strong')?.textContent==='ZZ19'"));
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.inventory-open-product strong')].slice(0,3).map(row=>row.textContent)"), ['ZZ19','000034','ZZ00']);
    assert.ok(await evaluate("![...document.querySelector('.inventory-results').childNodes].some(node=>node.nodeType===3&&node.textContent.trim()==='null')"));
    await until(() => evaluate("document.querySelector('.inventory-pages')?.textContent.includes('de 21 fichas')"));
    await click('#inventory-next');
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent==='ZZ18'"));
    await click('#inventory-previous');
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent==='ZZ19'"));
    await click('#inventory-last');
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent==='ZZ18'"));
    await click('#inventory-first');
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent==='ZZ19'"));
    await click('[aria-label="Actualizar precio de 000034 NEGRO"]');
    await until(() => evaluate("document.querySelector('#edit-value')?.value==='659'"));
    await evaluate("{const price=document.querySelector('#edit-value');price.value='689';price.dispatchEvent(new Event('input'))}");
    await click('.product-editor .overlay-actions button');
    await until(() => evaluate("document.querySelector('dialog[open]:last-child')?.textContent.includes('2 fichas en el alcance')"));
    assert.equal(await evaluate('window.fixture.priceCommand'), undefined);
    await click('dialog[open]:last-child .overlay-actions button:last-child');
    await until(() => evaluate("document.querySelector('[aria-label=\"Actualizar precio de 000034 NEGRO\"]')?.textContent.includes('689')"));
    assert.deepEqual(await evaluate('window.fixture.priceCommand.records.map(row=>row.id)'), ['fixture-product','fixture-price-sibling']);
    assert.equal(await evaluate('window.fixture.priceCommand.confirmed'), true);
    await takeProductPhoto('[title="Tomar foto de 000034 NEGRO"]');
    await click('#review-photo-save');
    await until(() => evaluate("document.querySelector('.review-photo-dialog')?.textContent.includes('Foto guardada en 2 fichas.')"));
    assert.deepEqual(await evaluate('window.fixture.photoCommand.records.map(row=>row.id)'), ['fixture-product','fixture-photo-sibling']);
    assert.equal(await evaluate('window.fixture.receipts.length'), 0);
    await click('dialog.review-photo-dialog .overlay-heading button');
    console.log(JSON.stringify({ inventoryQuickActions: 'orden del Excel paginado, precio por corrida y foto por estilo y color desde Inventario' }));

    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: cameraScript.identifier });
    const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + stubSupabase.toString() + ')()' });
    await viewport(1440);
    await go('/app/#/inicio');
    await until(() => evaluate("document.querySelector('.metric-value')?.textContent === '12'"));
    await until(() => evaluate("document.querySelectorAll('.metric-value')[4]?.textContent === '1'"));
    assert.equal(await evaluate('window.fixture.catalogReviewReads'), 1);
    assert.equal(await evaluate("document.querySelectorAll('.metric-value')[2].textContent"), '2');
    assert.ok(await evaluate("document.body.textContent.includes('Cuenta de pruebas') && !document.querySelector('.demo-note')"));
    await evaluate("{window.fixture.catalogReviewRpcMissing=true;window.fixture.sazCut=true;const branch=document.querySelector('#active-branch');branch.value='j';branch.dispatchEvent(new Event('change'))}");
    await until(() => evaluate("document.querySelector('.metric-value')?.textContent === '9' && document.querySelectorAll('.metric-value')[4]?.textContent === '1'"));
    assert.ok(await evaluate("document.querySelector('.metrics-topline').textContent.includes('Corte SAZ')"));
    assert.equal(await evaluate("document.querySelectorAll('.metric-value')[4].textContent"), '1');
    assert.ok(await evaluate("window.fixture.requests.some(x=>x.table==='products' && x.selected==='id,descripcion')"));
    assert.ok(await evaluate("window.fixture.requests.some(x=>x.table==='saz_registered_stock')"));
    const reads = await evaluate('window.fixture.requests.length');
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await until(() => evaluate("document.querySelector('.offline-note')?.textContent.includes('última lectura')"));
    await evaluate("{const branch=document.querySelector('#active-branch');branch.value='all';branch.dispatchEvent(new Event('change'))}");
    await until(() => evaluate("document.querySelector('.metric-value')?.textContent === '12'"));
    assert.equal(await evaluate('window.fixture.requests.length'), reads);
    await click('.table-action');
    assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('Cantidad nueva')"));
    await click('dialog .overlay-heading button');
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await evaluate("location.hash='#/inventario'");
    await ready('Inventario');
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent === '000034'"));
    await click('.inventory-open-product');
    await until(() => evaluate("document.querySelector('.inventory-quick[open] .product-title h3')?.textContent === '000034'"));
    assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('Solo consulta')"));
    await evaluate("window.fixture.role='viewer'; window.fixture.auth('USER_UPDATED',window.fixture.session)");
    await until(() => evaluate("!document.querySelector('dialog[open]') && document.querySelector('.inventory-open-product strong')?.textContent === '000034'"));
    await evaluate("{const input=document.getElementById('inventory-query');input.value='vi3217';input.dispatchEvent(new Event('input'))}");
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent === 'VI3217'"));
    assert.ok(await evaluate("document.querySelector('.inventory-stock').textContent.includes('2 en SAZ')"));
    await evaluate("{const input=document.getElementById('inventory-query');input.value='';input.dispatchEvent(new Event('input'))}");
    await evaluate("location.hash='#/configuracion'");
    await ready('Configuración');
    await until(() => evaluate("document.body.textContent.includes('Permiso de la empresa · Consulta')"));
    await evaluate("location.hash='#/inventario'");
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent === '000034'"));
    await evaluate(`{
      const broadcast = new BroadcastChannel('rastro-catalog-v1'); window.fixture.style = 'RI380';
      broadcast.postMessage({organization:'another-company'});broadcast.close();
    }`);
    await evaluate('new Promise(resolve => setTimeout(resolve, 120))');
    assert.equal(await evaluate("document.querySelector('.inventory-open-product strong')?.textContent"), '000034');
    await evaluate("{const channel=new BroadcastChannel('rastro-catalog-v1');channel.postMessage({organization:'test-company'});channel.close()}");
    await until(() => evaluate("document.querySelector('.inventory-open-product strong')?.textContent === 'RI380'"));
    await evaluate("Object.assign(window.fixture,{ company:'another-company', name:'Segunda cuenta de prueba', style:'RIK478' }); window.fixture.auth('USER_UPDATED',window.fixture.session)");
    await until(() => evaluate("document.body.textContent.includes('Segunda cuenta de prueba') && document.querySelector('.inventory-open-product strong')?.textContent === 'RIK478'"));
    assert.ok(!(await evaluate("document.body.textContent.includes('RI380')")));
    await evaluate("window.fixture.auth('SIGNED_OUT',null)");
    await until(() => evaluate("!document.querySelector('.inventory-open-product') && document.body.textContent.includes('Inicia sesión para consultar el inventario')"));
    assert.ok(await evaluate("!document.querySelector('dialog[open]')"));
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    await go('/app/?reports-pilot=1#/reportes');
    await ready('Reportes');
    const reportBranch = branch => evaluate(`{
      const field = document.getElementById('ops-branch');
      field.value = ${JSON.stringify(branch)}; field.dispatchEvent(new Event('change'));
    }`);
    await until(() => evaluate("document.querySelector('#ops-branch option[value=online]')?.textContent === 'CLAREM SHOP ONLINE'"));
    await reportBranch('j');
    await until(() => evaluate("document.querySelector('.operations-table')?.textContent.includes('44.0')"));
    if (process.env.RASTRO_OPERATIONS_BROWSER_XLSX) {
      const download = () => evaluate(`new Promise(resolve => {
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = async function () {
          HTMLAnchorElement.prototype.click = click;
          const file = await fetch(this.href).then(response => response.arrayBuffer());
          resolve({ name: this.download, signature: new Uint8Array(file,0,2).join(',') });
        };
        [...document.querySelectorAll('button')].find(b=>b.textContent==='Descargar Excel estructurado').click();
      })`);
      assert.deepEqual(await download(), { name:'Inventario_Estructurado_JUAREZ.xlsx', signature:'80,75' });
      await reportBranch('online');
      await until(() => evaluate("document.querySelector('.operations-page')?.textContent.includes('Sin registros en este alcance')"));
      assert.deepEqual(await download(), { name:'Inventario_Estructurado_CLAREM_SHOP_ONLINE.xlsx', signature:'80,75' });
    }
    assert.equal(await evaluate("document.querySelector('#ops-report')"), null);
    await reportBranch('all');

    // The loopback fixture exercises the app wiring and reloads through the V2 service worker.
    await go('/app/?scan-pilot=1#/escaner');
    await until(() => evaluate("document.querySelector('#scan-new-room')"));
    await click('.scan-side form button[type=submit]');
    await until(() => evaluate("document.querySelector('#scan-open-camera')?.disabled === false"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Captura manual').click()");
    await evaluate(`{
      for (const [id, value] of Object.entries({ style:'000034', color:'NEGRO', size:'21,0' })) {
        const field = document.getElementById('scan-manual-'+id);
        field.value = value;
        field.dispatchEvent(new Event('input'));
      }
    }`);
    await click('.scan-camera form button[type=submit]');
    await ready('Revisión de esta sesión');
    await until(() => evaluate("document.querySelector('#scan-review-style')?.value === '000034'"));
    await click('.scan-detail form button[type=submit]');
    await until(() => evaluate("document.querySelector('#scan-queue-ready')?.textContent.includes('(1)') && !document.querySelector('.scan-review-list .scan-row-button')"));
    assert.equal(await evaluate('window.fixture.receipts.length'), 0);
    await click('#scan-queue-ready');
    await until(() => evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent==='Confirmar pares' && !b.disabled)"));
    await evaluate(`{
      const input = document.querySelector('#scan-review-price');
      const previous = input.value;
      input.value = '10'; input.dispatchEvent(new Event('input', { bubbles: true }));
      if (document.querySelector('#scan-review-primary').textContent !== 'Validar lectura') throw Error('La edición requiere validar de nuevo.');
      input.value = previous; input.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await until(() => evaluate("document.querySelector('.scan-feedback')?.textContent.includes('Sin conexión')"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Confirmar pares').click()");
    await click('dialog .button--primary');
    await until(() => evaluate("!document.querySelector('.scan-review-list .scan-row-button') && !document.querySelector('#scan-queue-history').disabled"));
    await click('#scan-queue-history');
    await until(() => evaluate("document.querySelector('.scan-detail')?.textContent.includes('Pendiente de sincronización')"));
    assert.equal(await evaluate('window.fixture.receipts.length'), 0);
    await send('Page.reload');
    await until(() => evaluate("document.querySelector('#scan-queue-history')"));
    await click('#scan-queue-history');
    await until(() => evaluate("document.querySelector('.scan-list')?.textContent.includes('Pendiente de sincronización')"));
    assert.equal(await evaluate('window.fixture.receipts.length'), 0);
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await until(() => evaluate("window.fixture.receipts.length===1 && document.querySelector('.scan-list')?.textContent.includes('Confirmada')"));
    await evaluate("location.hash='#/inicio'");
    await until(() => evaluate("Number(document.querySelector('.metric-value')?.textContent) === 13"));
    await evaluate("location.hash='#/movimientos'");
    await ready('Movimientos');
    await until(() => evaluate("document.querySelectorAll('.table-action').length === 2"));
    await click('.table-action');
    assert.ok(await evaluate("document.querySelector('dialog[open]')?.textContent.includes('Captura scanner · Rastro')"));
    await click('dialog .overlay-heading button');
    await evaluate("location.hash='#/inventario/fixture-product'");
    await until(() => evaluate("document.querySelector('.product-title')?.textContent.includes('000034')"));
    await evaluate("[...document.querySelectorAll('[role=tab]')].find(tab=>tab.textContent==='Historial').click()");
    await until(() => evaluate("document.querySelector('.product-tab-content')?.textContent.includes('Captura scanner · Rastro')"));
    console.log(JSON.stringify({ scannerPilot: 'recarga offline, recibo único y vistas actualizadas' }));
    await evaluate("location.hash='#/escaner'");
    await ready('Escáner');
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Captura manual').click()");
    await evaluate(`{
      const type = document.getElementById('scan-manual-type');
      type.value = 'ropa';
      type.dispatchEvent(new Event('change'));
      for (const [id, value] of Object.entries({ style:'LIBETY', color:'GRIS', size:'40.0', brand:'CMI', material:'TEXTIL', barcode:'0000569764009' })) {
        const field = document.getElementById('scan-manual-'+id);
        field.value = value;
        field.dispatchEvent(new Event('input'));
      }
    }`);
    await click('.scan-camera form button[type=submit]');
    await ready('Revisión de esta sesión');
    await until(() => evaluate("document.querySelector('#scan-review-style')?.value === 'LIBETY'"));
    await click('.scan-detail form button[type=submit]');
    await until(() => evaluate("document.querySelector('#scan-review-run:not(:disabled) optgroup[label=\"Corridas registradas\"] option[value=run-eu]') && document.querySelector('#scan-review-primary:not(:disabled)')"));
    const editReviewSize = size => evaluate(`{
      const field = document.getElementById('scan-review-size');
      field.focus(); field.value = ${JSON.stringify(size)}; field.dispatchEvent(new Event('input'));
      [Boolean(document.querySelector('#scan-review-run option[value=run-eu]')), document.activeElement.id];
    }`);
    assert.deepEqual(await editReviewSize('48.0'), [false, 'scan-review-size']);
    await editReviewSize('40.0');
    await evaluate("{const run=document.getElementById('scan-review-run');run.value='run-eu';run.dispatchEvent(new Event('change'))}");
    assert.ok(await evaluate("document.querySelector('.scan-detail').textContent.includes('36.0 · 38.0 · 40.0')"));
    await click('.scan-detail form button[type=submit]');
    await until(() => evaluate("document.querySelector('#scan-queue-ready')?.textContent.includes('(1)')"));
    await click('#scan-queue-ready');
    await until(() => evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent==='Confirmar piezas' && !b.disabled)"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Confirmar piezas').click()");
    await click('dialog .button--primary');
    await until(() => evaluate("window.fixture.lastIntent?.productType==='ropa' && !document.querySelector('.scan-review-list .scan-row-button') && !document.querySelector('#scan-queue-history')?.disabled"));
    await click('#scan-queue-history');
    await until(() => evaluate("document.querySelector('.scan-detail')?.textContent.includes('Confirmada')"));
    assert.deepEqual(await evaluate("[window.fixture.lastIntent.size, window.fixture.lastIntent.quantity, window.fixture.lastIntent.run]"), ['40.0',1,'run-eu']);
    console.log(JSON.stringify({ scannerClothing: 'talla exacta, corrida elegida y confirmación en piezas desde el navegador' }));
    await evaluate("location.hash='#/escaner'");
    await ready('Escáner');
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Captura manual').click()");
    await evaluate(`{
      const type = document.getElementById('scan-manual-type');
      type.value = 'ropa'; type.dispatchEvent(new Event('change'));
      for (const [id, value] of Object.entries({ style:'304516', color:'GRIS', size:'M', brand:'CHATRE', material:'TEXTIL', barcode:'0000521580302' })) {
        const field = document.getElementById('scan-manual-'+id);
        field.value = value; field.dispatchEvent(new Event('input'));
      }
    }`);
    await click('.scan-camera form button[type=submit]');
    await ready('Revisión de esta sesión');
    await until(() => evaluate("document.querySelector('#scan-review-run option[value=run-chatre]')"));
    await evaluate("{const run=document.getElementById('scan-review-run');run.value='run-chatre';run.dispatchEvent(new Event('change'))}");
    await evaluate("{const brand=document.getElementById('scan-review-brand');brand.value='FASE 2';brand.dispatchEvent(new Event('input'))}");
    await click('#scan-review-primary');
    await until(() => evaluate("document.querySelector('.scan-validation-status')?.textContent.includes('La corrida pertenece a otra marca')"));
    assert.ok(await evaluate("!document.querySelector('#scan-review-run option[value=run-chatre]') && document.querySelector('#scan-review-runs').textContent.includes('CH · MD · GD · XG')"));
    await editReviewSize('MD');
    await until(() => evaluate("document.querySelector('#scan-review-run option[value=run-fase]')"));
    await evaluate("{const run=document.getElementById('scan-review-run');run.value='run-fase';run.dispatchEvent(new Event('change'))}");
    await click('#scan-review-primary');
    await until(() => evaluate("document.querySelector('.scan-validation-status')?.textContent.includes('Falta la ficha para esta corrida')"));
    console.log(JSON.stringify({ scannerClothingBrand: '304516 GRIS conserva la talla capturada y muestra la corrida de FASE 2' }));
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    const draftsScript = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + stubSupabase.toString() + ')("draft-operator"); if (location.search === "?scan-pilot=1") window.fixture.role="admin";',
    });
    await go('/app/?scan-drafts=1#/escaner');
    await until(() => evaluate("document.querySelector('#scan-new-room')"));
    await click('.scan-side form button[type=submit]');
    await until(() => evaluate("document.querySelector('#scan-open-camera')?.disabled === false"));
    await evaluate(`(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 650; canvas.height = 460;
      const c = canvas.getContext('2d');
      c.fillStyle = '#625f59'; c.fillRect(0,0,650,460);
      c.translate(55,95); c.rotate(-.12);
      c.fillStyle = '#fff'; c.fillRect(0,0,548,330);
      c.fillStyle = '#20251d'; c.font = 'bold 27px sans-serif'; c.fillText('LIBETY GRIS TEXTILOCMI', 32, 57);
      c.font = 'bold 55px sans-serif'; c.fillText('40.0', 32, 134);
      c.font = 'bold 34px sans-serif'; c.fillText('$1999.0', 32, 188);
      c.font = '26px monospace'; c.fillText('0000569764009', 32, 260);
      c.font = '20px sans-serif'; c.fillText('ETIQUETA SINTÉTICA · PRUEBA LOCAL', 32, 301);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      window.fixture.uploadPhoto = () => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([blob], 'libety-prueba-local.png', {type:'image/png'}));
        const input = document.getElementById('scan-file-multi');
        input.files = transfer.files; input.dispatchEvent(new Event('change'));
      };
      window.fixture.uploadPhoto();
    })()`);
    await until(() => evaluate("document.querySelector('.scan-history').textContent.includes('1 foto')"));
    assert.ok(await evaluate(`(()=>{
      const card = document.querySelector('.scan-photo-card').getBoundingClientRect();
      const button = document.querySelector('button[aria-label="Eliminar foto 1"]');
      const target = button.getBoundingClientRect();
      return button.querySelector('svg') && target.width >= 44 && target.height >= 44 &&
        target.right <= card.right && target.top >= card.top && card.right - target.right <= 8 && target.top - card.top <= 8;
    })()`));
    const askToRemovePhoto = () => click('.scan-photo-card button[aria-label="Eliminar foto 1"]');
    await askToRemovePhoto();
    await click('dialog[open] .overlay-actions .button--secondary');
    assert.equal(await evaluate("document.querySelectorAll('.scan-history .scan-row-button').length"), 1);
    await askToRemovePhoto();
    await click('dialog[open] .button--danger');
    await until(() => evaluate("document.querySelector('.scan-feedback').textContent.includes('Foto eliminada.') && !document.querySelector('.scan-history .scan-row-button')"));
    await evaluate('window.fixture.uploadPhoto()');
    await until(() => evaluate("document.querySelector('.scan-history .scan-row-button')?.textContent.includes('Foto 2')"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Procesar fotos').click()");
    await until(() => evaluate("document.querySelector('.scan-history').textContent.includes('Por revisar')"));
    await click('#scan-review-session');
    await ready('Revisión de captura');
    await click('.scan-review-list .scan-row-button');
    assert.deepEqual(await evaluate("['style','color','size','material','barcode','price'].map(k=>document.getElementById('scan-review-'+k).value)"),
      ['LIBETY','GRIS','40.0','TEXTIL','0000569764009','1999.00']);
    assert.ok(await evaluate("document.querySelector('.scan-detail').textContent.includes('OCMI · TEXTIL · 44.00-60.00')"));
    await evaluate("{const field=document.getElementById('scan-review-brand');field.value='OCM';field.dispatchEvent(new Event('input'))}");
    await until(() => evaluate("document.querySelector('#scan-review-brand-options option[value=OCMI]')"));
    assert.ok(await evaluate("document.querySelector('#scan-review-color-options option[value=GRIS]')"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Usar marca OCMI').click()");
    assert.equal(await evaluate("document.querySelector('#scan-review-brand').value"), 'OCMI');
    const editReviewType = type => evaluate(`{
      const field = document.getElementById('scan-review-type');
      field.value = ${JSON.stringify(type)}; field.dispatchEvent(new Event('change'));
    }`);
    await editReviewType('calzado');
    await click('#scan-review-primary');
    await until(() => evaluate("document.getElementById('scan-review-runs')?.textContent.includes('Corrida de referencia · 44.00-60.00')"));
    await until(() => evaluate("document.querySelector('#scan-candidate:not(:disabled) option[value=\"type:ropa\"]')"));
    assert.ok(await evaluate("document.getElementById('scan-review-runs').textContent.includes('Talla fuera de corrida')"));
    assert.deepEqual(await evaluate(`(() => {
      const select = document.getElementById('scan-candidate');
      return [select.labels[0].textContent, select.disabled, select.options.length];
    })()`), ['Corrida', false, 2]);
    await evaluate("{const field=document.getElementById('scan-candidate');field.value='type:ropa';field.dispatchEvent(new Event('change'))}");
    assert.equal(await evaluate("document.getElementById('scan-review-type').value"), 'ropa');
    await until(() => evaluate("document.querySelector('#scan-review-run:not(:disabled) optgroup[label=\"Corridas base CLAREMM\"] option[value=\"base:24.0–48.0\"]')"));
    assert.equal(await evaluate("document.getElementById('scan-run-name')"), null);
    assert.ok(await evaluate("Array.from(document.getElementById('scan-review-run').options).every(o=>!['base:44.0–60.0','base:21.5–27.0'].includes(o.value))"));
    await evaluate("{const field=document.getElementById('scan-review-run');field.value='new-run';field.dispatchEvent(new Event('change'))}");
    assert.ok(await evaluate("document.getElementById('scan-run-name')"));
    const chooseBase = () => evaluate("{const run=document.getElementById('scan-review-run');run.value='base:24.0–48.0';run.dispatchEvent(new Event('change'))}");
    await chooseBase();
    assert.deepEqual(await evaluate("['start','end','step'].map(k=>document.getElementById('scan-run-'+k).value)"), ['24.0','48.0','']);
    assert.ok(await evaluate("document.querySelector('.scan-detail form button[type=submit]').disabled"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Cancelar nueva corrida').click()");
    assert.equal(await evaluate("document.getElementById('scan-review-run').value"), '');
    assert.equal(await evaluate("document.getElementById('scan-run-name')"), null);
    await chooseBase();
    const editRunField = (id, value) => evaluate(`{
      const field=document.getElementById('scan-run-'+${JSON.stringify(id)});
      field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('input'));
    }`);
    await editRunField('step', '0.5');
    await click('#scan-save-run');
    assert.ok(await evaluate("document.querySelector('#scan-run-system-error')?.textContent.includes('Indica el sistema de tallas')"));
    assert.equal(await evaluate("document.activeElement.id"), 'scan-run-system');
    assert.equal(await evaluate("document.getElementById('scan-run-step').value"), '0.5');
    await editRunField('system', 'Sin especificar');
    await click('#scan-save-run');
    await until(() => evaluate(`document.querySelector('#scan-review-run')?.value.startsWith('draft:') &&
      document.querySelector('.scan-detail').textContent.includes('39.5 · 40.0 · 40.5')`));
    assert.ok(await evaluate("![...document.querySelectorAll('button')].some(b=>/^Confirmar (pares|piezas)$/.test(b.textContent))"));
    assert.equal(await evaluate('window.fixture.receipts.length'),0);
    for (const width of [375, 1440]) {
      await viewport(width);
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Revisión de ropa en modo borrador ' + width);
      const proof = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true });
      await fs.writeFile(path.join(screenshotsDir, `rastro-libety-borrador-${width}.png`), Buffer.from(proof.data, 'base64'));
    }
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await send('Page.reload');
    await until(() => evaluate("document.querySelector('.scan-review-list')?.textContent.includes('LIBETY')"));
    await click('.scan-review-list .scan-row-button');
    assert.ok(await evaluate("document.querySelector('#scan-review-run').value.startsWith('draft:')"));
    assert.ok(await evaluate("document.querySelector('#scan-review-run option[value=\"base:24.0–48.0\"]')"));
    assert.equal(await evaluate('window.fixture.receipts.length'),0);
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const readDraft = () => evaluate(`(async () => {
      const {openScanStore} = await import('/app/scan-store.mjs');
      const db = await openScanStore('test-company','draft-operator');
      try {
        const stored = await db.read(['captures','photos','evidence','runs'], async tx => {
          const [row] = await tx.all('captures');
          const photo = await tx.get('photos',row.photoId);
          const evidence = await tx.get('evidence',row.photoId);
          const {id,eventId,sessionId,photoId,branch,actor,capturedAt,quantity,original} = row;
          return {id,eventId,sessionId,photoId,branch,actor,capturedAt,quantity,original,brand:row.reading.brand,raw:photo.raw,runs:await tx.all('runs'),blob:evidence.blob};
        });
        const {blob,...result}=stored;
        result.evidence = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())));
        return result;
      } finally { db.close(); }
    })()`);
    const beforeActivation = await readDraft();
    await go('/app/?scan-pilot=1#/revision');
    await ready('Centro de revisión');
    await until(() => evaluate("document.querySelector('.scan-review-list')?.textContent.includes('LIBETY')"));
    await click('.scan-review-list .scan-row-button');
    await until(() => evaluate("document.querySelector('#scan-review-run')?.value.startsWith('draft:')"));
    assert.ok(await evaluate("document.querySelector('.scan-detail').textContent.includes('Borrador local en este dispositivo')"));
    assert.deepEqual(await readDraft(), beforeActivation);
    await click('.scan-detail form button[type=submit]');
    await until(() => evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent==='Publicar propuesta en el catálogo'&&!b.disabled)"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Publicar propuesta en el catálogo').click()");
    await until(() => evaluate("document.querySelector('dialog[open] .button--primary')"));
    await click('dialog[open] .button--primary');
    await until(() => evaluate("document.querySelector('#scan-review-primary:not(:disabled)')?.textContent==='Crear ficha y validar'"));
    assert.deepEqual(await evaluate("[window.fixture.masterRun.size_system,window.fixture.masterRun.size_values.length,window.fixture.presentation ?? null]"),
      ['SIN ESPECIFICAR',49,null]);
    await click('#scan-review-primary');
    await click('dialog[open] .button--primary');
    await until(() => evaluate("document.querySelector('#scan-queue-ready')?.textContent.includes('(1)')"));
    await click('#scan-queue-ready');
    await until(() => evaluate("document.querySelector('#scan-review-run')?.value==='master-ropa-eu'"));
    assert.deepEqual(await readDraft(), beforeActivation);
    assert.equal(await evaluate('window.fixture.receipts.length'),0);
    await click('#scan-review-primary');
    await click('dialog[open] .button--primary');
    await until(() => evaluate("window.fixture.receipts.length === 1"));
    assert.deepEqual(await evaluate("[window.fixture.lastIntent.size,window.fixture.lastIntent.quantity,window.fixture.lastIntent.product]"),
      ['40.0',1,'fixture-ropa']);
    console.log(JSON.stringify({ scannerRecovery: 'validación junto al campo, misma evidencia, alta de ficha y recibo de una pieza sintética' }));
    await go('/app/?scan-pilot=1&shoe-operator=1#/escaner');
    for (const size of ['19', '19.5', '19.0']) {
      await ready('Escáner');
      await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Captura manual').click()");
      await evaluate(`{
        const type = document.getElementById('scan-manual-type');
        type.value = 'calzado'; type.dispatchEvent(new Event('change'));
        for (const [id,value] of Object.entries({style:'HR1732', color:'NEGRO', size:${JSON.stringify(size)}, brand:'DURAMIL', material:'PLASTICO', price:'450'})) {
          const field=document.getElementById('scan-manual-'+id); field.value=value; field.dispatchEvent(new Event('input'));
        }
      }`);
      await click('.scan-camera form button[type=submit]');
      await ready('Revisión de esta sesión');
      await until(() => evaluate(`document.querySelector('#scan-review-size')?.value === ${JSON.stringify(size)}`));
      if (size !== '19.0') await evaluate("location.hash='#/escaner'");
    }
    assert.equal(await evaluate('window.fixture.role'), 'operator');
    await until(() => evaluate("document.querySelector('#scan-candidate:not(:disabled) option[value=\"shoe:fixture-shoe-run\"]')"));
    await evaluate("{const field=document.getElementById('scan-candidate');field.value='shoe-custom';field.dispatchEvent(new Event('change'))}");
    await editRunField('line','NIÑAS');
    await editRunField('range','17.5-21.5');
    await evaluate("[...document.querySelectorAll('#scan-review-runs button')].find(b=>b.textContent==='Guardar corrida y validar').click()");
    await click('dialog[open] .button--primary');
    await until(() => evaluate("window.fixture.shoeDefinition?.end==='21.5' && document.querySelector('#scan-review-batch:not(:disabled)') && document.querySelector('.scan-group-button')?.textContent.includes('2 tallas · 3 pares')"));
    assert.equal(await evaluate("document.querySelectorAll('.scan-reading-group').length"), 1);
    assert.ok(await evaluate("document.querySelector('.scan-group-button').textContent.includes('17.5-21.5') && !document.querySelector('.scan-group-readings').open"));
    const groupProof = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fs.writeFile(path.join(screenshotsDir, 'rastro-revision-tallas-agrupadas.png'), Buffer.from(groupProof.data, 'base64'));
    await click('.scan-group-readings summary');
    assert.equal(await evaluate("document.querySelectorAll('.scan-group-readings[open] .scan-row-button').length"), 3);
    assert.equal(await evaluate('window.fixture.shoeIntents.length'), 0);
    await click('.scan-reading-group > .button');
    assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('2 tallas · 3 pares por validar')"));
    await click('dialog[open] .button--primary');
    await until(() => evaluate("document.querySelector('#scan-review-primary:not(:disabled)')?.textContent==='Confirmar lote (3 cajas)'"));
    await click('.scan-reading-group > .button');
    assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('2 tallas · 3 pares') && document.querySelector('dialog[open]').textContent.includes('caja física distinta')"));
    await click('dialog[open] .button--primary');
    await until(() => evaluate("document.querySelector('.scan-feedback')?.textContent.includes('3 cajas confirmadas')"));
    assert.deepEqual(await evaluate('window.fixture.shoeIntents.map(item => [item.size, item.quantity])'), [['19.0',1],['19.5',1],['19.0',1]]);
    assert.equal(await evaluate('new Set(window.fixture.shoeIntents.map(item => item.event)).size'), 3);
    console.log(JSON.stringify({ scannerShoeBatch: 'corrida confirmada pese a ficha importada sin corrida, tres cajas en dos tallas' }));
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: draftsScript.identifier });
    console.log(JSON.stringify({ scannerDraft: 'OCR de referencia, propuesta local, recarga offline y cero recibos de stock' }));
    if (cloudFixture) await require('./rastro-scan-cloud-browser.js')({
      send, evaluate, go, click, until, viewport, screenshotsDir, fixture: cloudFixture, sdk: await fs.readFile(process.env.RASTRO_CLOUD_BROWSER_SDK, 'utf8'),
    });
    if (cloudFixture?.north && process.env.RASTRO_TEST_OPERATIONS === '1') await operationsBrowser();
    await go('/');
    await until(() => evaluate("document.querySelector('#hero-title')?.textContent.includes('Bajo control.')"));
    assert.ok(await evaluate("document.querySelector('.header-actions a[href=\"/login\"]')"));
    assert.deepEqual(exceptions, []);
    console.log(JSON.stringify({ widths: sizes, screenshots: [...screenshots], routes: 9, liveAdapter: 'fixture read-only', pwaOffline: true, commercialRoot: true }));
  } finally {
    socket?.close();
    if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) {
      const stopped = new Promise(resolve => chrome.once('exit', resolve));
      chrome.kill();
      await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 1600))]);
    }
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    if (!chrome.pid || chrome.exitCode !== null || chrome.signalCode !== null) {
      await fs.rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

if (serve) {
  const port = Number(process.env.RASTRO_PORT || 8765);
  server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/demo`));
} else {
  run().catch(error => { console.error(error); process.exitCode = 1; });
}
