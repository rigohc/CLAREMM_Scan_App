'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const scanner = path.resolve(__dirname, '..');
const serve = process.argv[2] === '--serve';
const screenshotsDir = process.argv[2] || path.resolve(scanner, '..', 'entregables/rastro-v2-preview');
const chromeBinary = process.env.RASTRO_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sizes = [320, 360, 375, 390, 414, 768, 1024, 1280, 1440, 1920];
const screenshots = new Set([360, 390, 768, 1024, 1280, 1440, 1920]);
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  if (pathname === '/v2') {
    res.writeHead(308, { Location: '/v2/' + new URL(req.url, 'http://127.0.0.1').search });
    return res.end();
  }
  if (pathname === '/api/supabase-config') {
    if (serve) {
      res.writeHead(503);
      return res.end();
    }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ url: 'https://example.invalid', publishableKey: 'fixture' }));
  }
  if (pathname.split('/').some(segment => segment.startsWith('.'))) {
    res.writeHead(404);
    return res.end();
  }
  const filename = path.join(scanner, pathname.endsWith('/') ? pathname + 'index.html' : pathname);
  const mime = {
    '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.woff2': 'font/woff2',
  };
  const contentType = mime[path.extname(filename)];
  if (!contentType) {
    res.writeHead(404);
    return res.end();
  }
  try {
    const body = await fs.readFile(filename);
    res.setHeader('Content-Type', contentType);
    return res.end(body);
  } catch {
    res.writeHead(404);
    return res.end();
  }
});

function stubSupabase() {
  const now = new Date().toISOString();
  const state = { requests: [], auth: null };
  window.fixture = state;
  const branches = [{ id: 'j', code: 'JUAREZ', name: 'Juárez fixture' }, { id: 'n', code: 'NUEVO_LEON', name: 'Nuevo León fixture' }];
  const levels = [
    { branch_id: 'j', quantity: 4, product_variants: { id: 'v1', size: '21', products: { estilo: '000034', color: 'NEGRO', marca: 'Marca de prueba' } } },
    { branch_id: 'j', quantity: 3, product_variants: { id: 'v2', size: '21.0', products: { estilo: '034', color: 'NEGRO', marca: 'Marca de prueba' } } },
    { branch_id: 'n', quantity: 5, product_variants: { id: 'v3', size: '22', products: { estilo: '0900', color: 'CAFÉ', marca: 'Marca de prueba' } } },
  ];
  const review = [{ id: 'p1', descripcion: 'CLAREMM_REVIEW:{"status":"Pendiente","branch_code":"Juárez"}' }];
  const movements = [{
    id: 'm1', branch_id: 'j', operation: 'add', created_at: now, quantity: 4, previous_quantity: 0, new_quantity: 4,
    reason: 'Captura scanner', product_variants: { size: '21.0', products: { estilo: '000034', color: 'NEGRO' } },
  }];
  const session = { user: { id: 'test-user', email: 'pruebas@example.invalid' } };
  window.supabase = { createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: listener => { state.auth = listener; },
    },
    from(table) {
      let selected;
      let head;
      let scoped;
      const query = {
        select(value, options) { selected = value; head = options?.head; return query; },
        eq() { return query; }, gt() { return query; }, like() { return query; }, gte() { return query; },
        in(field, values) { if (field === 'branch_id') scoped = values; return query; },
        order() { return query; }, limit() { return query; }, range() { return query; }, abortSignal() { return query; },
        // oxlint-disable-next-line unicorn/no-thenable -- Emula la ejecución diferida de las consultas Supabase.
        then(resolve) {
          state.requests.push({ table, selected, scoped });
          const data = {
            organization_members: [{ role: 'operator', organizations: { id: 'test-company', name: 'Cuenta de pruebas' } }],
            branches, products: review,
            inventory_levels: levels, inventory_movements_relational: movements,
          }[table];
          return Promise.resolve(resolve(head ? { data: null, count: 2 }
            : { data: scoped ? data.filter(row => scoped.includes(row.branch_id)) : data }));
        },
      };
      return query;
    },
  }) };
}

async function run() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'rastro-chrome-'));
  await fs.mkdir(screenshotsDir, { recursive: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = 'http://127.0.0.1:' + server.address().port;
  const chrome = spawn(chromeBinary, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  let socket;
  async function until(fn, timeout = 8000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const result = await fn();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw Error('Tiempo agotado en prueba de navegador');
  }

  try {
    const port = await until(async () => {
      try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; }
    });
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const pending = new Map();
    const exceptions = [];
    let count = 0;
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      const command = pending.get(message.id);
      if (!command) return;
      pending.delete(message.id);
      if (message.error) command.reject(Error(message.error.message));
      else command.resolve(message.result);
    };
    function send(method, params) {
      const id = ++count;
      return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    }
    async function evaluate(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    }
    const go = async url => { await send('Page.navigate', { url: site + url }); };
    const ready = heading => until(() => evaluate(`document.querySelector('h1')?.textContent === ${JSON.stringify(heading)}`));
    const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const viewport = width => send('Emulation.setDeviceMetricsOverride', {
      width, height: width < 600 ? 850 : width < 1100 ? 1050 : 1080, deviceScaleFactor: 1, mobile: width < 600,
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['https://*'] });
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
      escaner: 'Escanear', inventario: 'Inventario', revision: 'Centro de revisión', movimientos: 'Movimientos',
      etiquetas: 'Etiquetas', integraciones: 'Integraciones', reportes: 'Reportes', configuracion: 'Configuración',
    })) {
      await evaluate(`location.hash='#/${key}'`);
      await ready(title);
    }
    await evaluate("location.hash='#/movimientos'");
    await ready('Movimientos');
    await evaluate("const filter=document.querySelector('#movement-filter');filter.value='COS901';filter.dispatchEvent(new Event('input'))");
    assert.equal(await evaluate("document.querySelectorAll('.table-action').length"), 1);
    await click('.table-action');
    assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('Cantidad nueva')"));
    await click('dialog .overlay-heading button');
    await viewport(390);
    await click('#more-menu');
    assert.equal(await evaluate("document.querySelectorAll('dialog nav a').length"), 9);
    await click('dialog a[href="#/inicio"]');
    await ready('Resumen de inventario');
    await click('#mobile-filters');
    assert.ok(await evaluate("document.querySelector('dialog #drawer-branch')"));
    await click('dialog .overlay-heading button');
    await click('.demo-note button');
    assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('Salir de la demostración')"));
    await click('dialog .overlay-actions button');

    await until(() => evaluate("navigator.serviceWorker.controller?.scriptURL.endsWith('/v2/sw.js')"));
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await go('/v2/?demo=1&offline=1#/inicio');
    await ready('Resumen de inventario');
    assert.ok(await evaluate("!navigator.onLine && new URLSearchParams(location.search).has('offline')"));
    assert.ok(await evaluate("document.querySelector('.demo-note') && document.querySelector('.metric-value').textContent !== '—'"));
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + stubSupabase.toString() + ')()' });
    await viewport(1440);
    await go('/v2/#/inicio');
    await until(() => evaluate("document.querySelector('.metric-value')?.textContent === '12'"));
    assert.equal(await evaluate("document.querySelectorAll('.metric-value')[2].textContent"), '2');
    assert.ok(await evaluate("document.body.textContent.includes('Cuenta de pruebas') && !document.querySelector('.demo-note')"));
    await evaluate("{const branch=document.querySelector('#active-branch');branch.value='j';branch.dispatchEvent(new Event('change'))}");
    await until(() => evaluate("document.querySelector('.metric-value')?.textContent === '7'"));
    assert.equal(await evaluate("document.querySelectorAll('.metric-value')[4].textContent"), '1');
    assert.ok(await evaluate("window.fixture.requests.every(x=>['organization_members','branches','inventory_levels','inventory_movements_relational','products'].includes(x.table))"));
    const reads = await evaluate('window.fixture.requests.length');
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await until(() => evaluate("document.querySelector('.offline-note')?.textContent.includes('última lectura')"));
    await evaluate("{const branch=document.querySelector('#active-branch');branch.value='all';branch.dispatchEvent(new Event('change'))}");
    await until(() => evaluate("document.querySelector('.metric-value')?.textContent === '12'"));
    assert.equal(await evaluate('window.fixture.requests.length'), reads);
    await click('.table-action');
    assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('Cantidad nueva')"));
    await evaluate("window.fixture.auth('SIGNED_OUT',null)");
    await until(() => evaluate("!document.querySelector('.metric-value') && document.body.textContent.includes('Inicia sesión para ver tus datos')"));
    assert.ok(await evaluate("!document.querySelector('dialog[open]')"));
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await go('/');
    await until(() => evaluate("document.querySelector('h1')?.textContent.includes('CLAREMM Scan')"));
    assert.ok(await evaluate("document.getElementById('scanCard') && document.getElementById('inventoryCard')"));
    assert.deepEqual(exceptions, []);
    console.log(JSON.stringify({ widths: sizes, screenshots: [...screenshots], routes: 9, liveAdapter: 'fixture read-only', pwaOffline: true, v1: true }));
  } finally {
    socket?.close();
    const stopped = new Promise(resolve => chrome.once('exit', resolve));
    chrome.kill();
    await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 1600))]);
    if (chrome.exitCode !== null || chrome.signalCode !== null) await fs.rm(profile, { recursive: true, force: true });
    await new Promise(resolve => server.close(resolve));
  }
}

if (serve) {
  const port = Number(process.env.RASTRO_PORT || 8765);
  server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/v2/?demo=1`));
} else {
  run().catch(error => { console.error(error); process.exitCode = 1; });
}
