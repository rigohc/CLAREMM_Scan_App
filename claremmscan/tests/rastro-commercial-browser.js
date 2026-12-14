'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const captureWidths = [360, 390, 768, 1024, 1440, 1920];
const extraWidths = [320, 375, 414, 430, 1280];
const widths = [...captureWidths, ...extraWidths].sort((a, b) => a - b);
const headings = [
  'Resumen de inventario', 'Inventario', 'Escáner', 'Centro de revisión', 'COS901',
  'Etiquetas', 'Movimientos', 'Integraciones', 'Reportes',
];

module.exports = async ({ send, evaluate, go, click, until, viewport, screenshotsDir, traffic }) => {
  if (process.env.RASTRO_AXE_SCRIPT) {
    const source = await fs.readFile(process.env.RASTRO_AXE_SCRIPT, 'utf8');
    await send('Page.addScriptToEvaluateOnNewDocument', { source });
  }
  const waitForLanding = () => until(() => evaluate("document.querySelector('#hero-title')?.textContent.includes('Bajo control.')"));
  const layoutChecks = [];
  const accessibility = [];
  const files = [];

  for (const width of widths) {
    await viewport(width);
    await go('/');
    await waitForLanding();
    await evaluate(`(async () => {
      await document.fonts.ready;
      for (const img of document.images) { img.loading = 'eager'; await img.decode(); }
    })()`);
    const layout = await evaluate(`({
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      heroImage: document.querySelector('.hero-proof img').currentSrc,
      assets: performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname),
      linksOutside: [...document.querySelectorAll('a:not(.skip)')].filter(link => {
        const box = link.getBoundingClientRect();
        return box.width && (box.left < -1 || box.right > innerWidth + 1 || box.height < 44);
      }).map(link => link.textContent.trim())
    })`);
    assert.equal(layout.width, width);
    assert.ok(layout.scroll <= width + 1 && layout.body <= width + 1, JSON.stringify(layout));
    assert.ok(layout.heroImage.endsWith(width <= 560 ? '/inicio-movil.webp' : '/inicio.webp'));
    assert.ok(layout.assets.includes('/app/fonts/manrope.woff2') && layout.assets.includes('/app/fonts/inter.woff2'));
    assert.deepEqual(layout.linksOutside, []);
    layoutChecks.push({ width, scrollWidth: layout.scroll, heroImage: new URL(layout.heroImage).pathname });
    if ((width === 390 || width === 1440) && process.env.RASTRO_AXE_SCRIPT) {
      const violations = await evaluate(`axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']})
        .then(({violations}) => violations.map(({id,nodes}) => ({id, targets:nodes.map(node=>node.target)})))`);
      accessibility.push({ width, violations });
      assert.deepEqual(violations, []);
    }
    if (!captureWidths.includes(width)) continue;
    const metrics = await send('Page.getLayoutMetrics');
    const height = Math.ceil(metrics.cssContentSize.height);
    const file = `landing-${width}.png`;
    const shot = await send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, fromSurface: true, clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    await fs.writeFile(path.join(screenshotsDir, file), Buffer.from(shot.data, 'base64'));
    files.push({ width, height, file });
  }

  await viewport(390);
  await go('/');
  await waitForLanding();
  const press = async (key, code, keyCode) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
  };
  await press('Tab', 'Tab', 9);
  assert.ok(await evaluate("document.activeElement.matches('.skip')"));
  await press('Enter', 'Enter', 13);
  await until(() => evaluate("document.activeElement.matches('main')"));
  await evaluate("document.querySelector('.guides summary').focus()");
  assert.ok(await evaluate("document.activeElement.matches('.guides summary')"));
  await press(' ', 'Space', 32);
  await until(() => evaluate('document.querySelector(".guides details").open'));
  await click('.guides details a');
  await until(() => evaluate("document.querySelector('h1')?.textContent === 'Escáner' && Boolean(document.querySelector('#scan-demo-photo'))"));
  await until(() => evaluate("navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js')"));
  assert.ok(await evaluate("new URLSearchParams(location.search).get('rol') === 'operator'"));
  await click('#scan-demo-photo');
  await until(() => evaluate("document.querySelector('.scan-history')?.textContent.includes('etiqueta-demo.jpg')"));
  await click('.demo-note a');
  await waitForLanding();
  assert.equal(await evaluate('location.hash'), '#recorridos');
  await click('.header-actions .button');
  await until(() => evaluate("location.pathname==='/demo' && document.querySelector('h1')?.textContent==='Resumen de inventario'"));
  await click('#demo-guide');
  await until(() => evaluate("Boolean(document.querySelector('dialog[open] #demo-role'))"));
  await click('.demo-guide a[href^="/demo/inventario/cos901-negro/fotos"]');
  await until(() => evaluate(" Boolean(document.querySelector('.media-gallery')) && !document.querySelector('dialog[open]') "));
  await click('.demo-note a');
  await waitForLanding();

  const modules = await evaluate("[...document.querySelectorAll('.demo-index a')].map(link => link.getAttribute('href'))");
  assert.equal(modules.length, headings.length);
  assert.equal(new Set(modules).size, modules.length);
  for (const [index, url] of modules.entries()) {
    await go(url);
    await until(() => evaluate('document.querySelector(".demo-note") && document.querySelector("h1")?.textContent === ' +
      JSON.stringify(headings[index])));
  }
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await go('/demo?origen=comercial&offline=1');
  await until(() => evaluate("!navigator.onLine && document.querySelector('h1')?.textContent === 'Resumen de inventario'"));
  assert.ok(await evaluate("document.querySelector('.demo-note a')?.href.includes('/#recorridos')"));
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  assert.ok(!traffic.some(url => /^https?:\/\/(?!127\.0\.0\.1:)/.test(url)));
  assert.ok(!traffic.some(url => /\/(api|rest|auth|storage)\//.test(url)));

  await go('/');
  await waitForLanding();
  const privateRobots = await evaluate("fetch('/app/').then(res=>res.text()).then(html=>new DOMParser().parseFromString(html,'text/html').querySelector('meta[name=robots]').content)");
  assert.equal(privateRobots, 'noindex, nofollow');
  assert.equal(await evaluate("document.querySelector('meta[name=robots]').content"), privateRobots);
  await click('.header-actions .plain');
  await until(() => evaluate("location.pathname==='/login' && Boolean(document.querySelector('#login-email'))"));
  assert.ok(await evaluate("document.querySelector('#login-email').type==='email' && document.querySelector('#login-password').type==='password'"));
  assert.equal(await evaluate("fetch('/manifest.webmanifest').then(res=>res.ok)"), true);

  const report = { files, layoutChecks, accessibility, visitedModules: headings.length, keyboard: true,
    returnToLanding: true, loginRoute: true, offlineDemo: true, publicRequests: 0, apiRequests: 0 };
  await fs.writeFile(path.join(screenshotsDir, 'mediciones.json'), JSON.stringify(report, null, 2) + '\n');
  const links = files.map(({ width, file }) => `<li><a href="${file}">${width} px <img src="${file}" width="290" loading="lazy" alt="Landing de Rastro a ${width} píxeles"></a></li>`);
  const html = `<!doctype html><html lang="es-MX"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Rastro · Evidencia comercial</title><style>body{font:1rem/1.5 system-ui;margin:2rem;color:#141714;background:#f3f5f0}ul{padding:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem}img{display:block;width:100%;height:16rem;object-fit:cover;object-position:top;border:1px solid #146b53}a{color:#146b53}</style>
    <h1>Rastro · Evidencia comercial</h1><p>Capturas completas de la landing local, pruebas de navegación y mediciones Lighthouse.</p>
    <p><a href="mediciones.json">Pruebas de navegador</a> · <a href="lighthouse-mobile.report.html">Lighthouse móvil</a> · <a href="lighthouse-desktop.report.html">Lighthouse escritorio</a></p>
    <ul>${links.join('')}</ul></html>`;
  await fs.writeFile(path.join(screenshotsDir, 'index.html'), html);
  console.log(JSON.stringify(report));
};
