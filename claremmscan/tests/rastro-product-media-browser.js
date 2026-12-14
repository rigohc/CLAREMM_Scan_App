'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async ({ send, evaluate, go, click, until, viewport, screenshotsDir }) => {
  await fs.mkdir(screenshotsDir, { recursive: true });
  const button = label => evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)} && b.offsetWidth && !b.disabled)?.click()`);
  const screenshot = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(path.join(screenshotsDir, name + '.png'), Buffer.from(data, 'base64'));
  };
  await viewport(1280);
  await go('/demo/inventario/cos901-negro/fotos');
  await until(() => evaluate("!!document.querySelector('.media-tile img')"));
  assert.equal(await evaluate("document.querySelectorAll('.media-tile').length"), 2);
  const viewerStarted = Date.now();
  await click('.media-tile .product-photo');
  await until(() => evaluate("document.querySelector('.photo-viewer-stage img')?.naturalWidth >= 1400"));
  const viewerMs = Date.now() - viewerStarted;
  await button('Ampliar zoom');
  assert.ok(await evaluate("document.querySelector('.photo-viewer-stage--zoomed')"));
  await button('Foto siguiente');
  await until(() => evaluate("document.querySelector('.photo-viewer-stage img')?.naturalWidth === 940"));
  await screenshot('02-visor-de-detalle');
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(() => evaluate("!document.querySelector('.photo-viewer[open]')"));
  assert.ok(await evaluate("document.activeElement.classList.contains('product-photo')"));
  await screenshot('01-galeria');

  let baseline = '';
  try {
    baseline = execFileSync('git', ['show', '74a0c8c18d523a082a568700650eff92e95d4476:claremmscan/app/product-photo.mjs'],
      { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });
  } catch { /* Un checkout superficial puede ejecutar el caso sin el archivo de comparación. */ }
  const metric = await evaluate(`(async () => {
    const { prepareProductMedia } = await import('/app/product-photo.mjs');
    const { rasterMime } = await import('/lib/raster-format.mjs');
    const baseline = ${JSON.stringify(baseline)};
    const moduleURL = baseline ? URL.createObjectURL(new Blob([baseline.replaceAll("from './", "from '" + location.origin + '/app/')], {type: 'text/javascript'})) : null;
    const previous = moduleURL ? (await import(moduleURL)).prepareProductMedia : null;
    if (moduleURL) URL.revokeObjectURL(moduleURL);
    const boot = await createImageBitmap(await fetch('/rastro/media/demo-bota-detail.webp').then(r => r.blob()));
    const cases = [
      ['calzado horizontal', 2600, 1750, 'image/webp'], ['textura vertical', 1500, 2500, 'image/jpeg'],
      ['etiqueta y fondo complejo', 1150, 1100, 'image/png'], ['imagen pequeña', 32, 24, 'image/png'],
    ];
    function describe(result) {
      return Object.fromEntries(['detail', 'small', 'thumbnail', 'export'].map(key =>
        [key, { bytes: result[key].blob.size, width: result[key].width, height: result[key].height, mime: result[key].blob.type }]));
    }
    const metrics = [];
    const blobOf = (canvas, mime) => new Promise(resolve => canvas.toBlob(resolve, mime, .96));
    for (const [name, width, height, mime] of cases) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(boot, 0, 0, width, height);
      if (name.startsWith('etiqueta')) {
        for (let y = 5; y < height; y += 11) {
          for (let x = 5; x < width; x += 15) {
            ctx.fillStyle = 'rgb(' + (x*y % 247) + ',' + (x*39 % 247) + ',' + (y*52 % 247) + ')';
            ctx.fillRect(x, y, 13, 6);
          }
        }
        ctx.fillStyle = 'white'; ctx.font = '90px sans-serif'; ctx.fillText('23.5', 450, 550);
      }
      let blob = await blobOf(canvas, mime);
      if (mime === 'image/jpeg') {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const orientation = new Uint8Array([255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,
          1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0]);
        blob = new Blob([bytes.slice(0,2), orientation, bytes.slice(2)], { type: mime });
      }
      const before = performance.now();
      const current = await prepareProductMedia(blob);
      const after = performance.now();
      const old = previous && await previous(blob);
      const ended = performance.now();
      const variants = describe(current);
      if (mime === 'image/jpeg' && current.originalWidth <= current.originalHeight) throw Error('No respetó EXIF.');
      if (current.original.size !== blob.size || variants.export.bytes > 102400 || variants.export.mime !== 'image/png' ||
        rasterMime(new Uint8Array(await current.export.blob.arrayBuffer())) !== 'image/png' ||
        (width < 100 && variants.detail.width !== width)) throw Error('Variante fuera de contrato.');
      metrics.push({ name, inputBytes: blob.size, width: current.originalWidth, height: current.originalHeight,
        current: variants, baseline: old && describe(old), currentMs: Math.round(after - before), baselineMs: old && Math.round(ended - after) });
      canvas.width = canvas.height = 0;
    }
    boot.close();
    const broken = [new Blob(['broken'], {type:'image/jpeg'}), new Blob([new Uint8Array([255,216,255,1])], {type:'image/jpeg'})];
    const corrupt = await Promise.all(broken.map(blob => prepareProductMedia(blob).then(() => false, () => true)));
    return { cases: metrics, corrupt, memory: performance.memory?.usedJSHeapSize };
  })()`);
  assert.deepEqual(metric.corrupt, [true, true]);
  await button('Administrar fotografías');
  await until(() => evaluate("document.querySelector('.media-editor-dialog[open]')"));
  await button('Mover después');
  await evaluate(`{
    const first=document.querySelector('.media-edit-tile');
    first.querySelector('summary').click();
    first.querySelector('[data-media-role=export]').click();
    const input=first.querySelector('input[id^=media-alt-]');
    const current=document.querySelector('.media-edit-tile input[id^=media-alt-]');
    current.value='Textura y costura del modelo';
    current.dispatchEvent(new Event('input'));
  }`);
  await screenshot('03-editor-de-roles');
  await button('Simular sin conexión');
  const localFile = await evaluate(`(async () => {
    const data = await (await fetch('/rastro/media/demo-bota-costura.webp')).blob();
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], 'Foto offline.webp', {type:'image/webp'}));
    const element = document.querySelector('.media-editor-dialog input[type=file]');
    element.files = transfer.files;
    element.dispatchEvent(new Event('change'));
    return data.size;
  })()`);
  await until(() => evaluate("document.querySelectorAll('.media-edit-tile').length === 3"));
  await button('Guardar galería');
  await button('Aplicar a SAZ');
  await until(() => evaluate("!document.querySelector('.media-editor-dialog[open]') && document.querySelector('#toast-root')?.textContent.includes('dispositivo')"));
  const queue = await evaluate(`(async () => {
    const {createDemoSession}=await import('/app/demo-session.mjs');
    const rows=await createDemoSession('admin').outbox.list();
    const row=rows[0];
    return { count: rows.length, role: row.intent.photos[0].roles, bytes: Object.values(row.media)[0].original.size,
      alt: row.intent.photos[0].alt, attempts: row.attempts };
  })()`);
  assert.deepEqual(queue, { count: 1, role: ['small','export'], bytes: localFile, alt: 'Textura y costura del modelo', attempts: 0 });
  await evaluate("location.hash='#/inventario'");
  await until(() => evaluate("document.querySelector('.inventory-open-product')"));
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Cambios pendientes')).click()");
  await until(() => evaluate("document.querySelector('dialog .inventory-pending-item')"));
  await screenshot('04-cambio-pendiente-offline');
  await button('Simular reconexión');
  await until(() => evaluate("document.querySelector('dialog')?.textContent.includes('No hay cambios pendientes')"));
  await click('dialog[open] .overlay-heading button');
  await until(() => evaluate("!document.querySelector('dialog[open]')"));
  await evaluate("location.hash='#/inventario/cos901-negro/fotos'");
  await until(() => evaluate("document.querySelectorAll('.media-tile').length === 3"));
  await viewport(390);
  await evaluate("document.querySelector('.media-gallery').scrollIntoView();");
  await until(() => evaluate("document.querySelector('.media-tile img')?.complete"));
  assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth + 1"));
  await screenshot('05-galeria-movil');
  const photoDocument = await evaluate('performance.timeOrigin');
  await send('Page.reload');
  await until(() => evaluate(`performance.timeOrigin !== ${photoDocument} && document.querySelectorAll('.media-tile').length === 3`));
  await evaluate("document.querySelector('.media-tile:last-child').scrollIntoView({block:'center'})");
  await until(() => evaluate("document.querySelector('.media-tile:last-child img')?.naturalWidth > 0"));
  assert.match(await evaluate("document.querySelector('.media-tile:last-child img').src"), /^blob:/);
  await screenshot('06-galeria-recargada');
  await viewport(1280);
  const paging = await evaluate(`(async () => {
    const { demoContext } = await import('/app/demo.mjs');
    const { demoProducts, memoryInventorySource } = await import('/app/inventory-demo.mjs');
    const { createInventoryRepository } = await import('/app/inventory-repository.mjs');
    const { createInventoryView } = await import('/app/inventory.mjs');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;overflow:auto;background:white;z-index:99';
    document.body.append(host);
    const reports = [], projected = [], requested = [];
    const rows = demoProducts(150);
    const source = { ...memoryInventorySource({ catalog: () => rows }),
      async mediaCards(ids) {
        projected.push(ids.length);
        return ids.map(id => ({ id, thumbnail:'/rastro/media/demo-bota-small.webp?row=' + id,
          small:'/rastro/media/demo-bota-ficha.webp?row=' + id, detail:'/rastro/media/demo-bota-detail.webp?row=' + id }));
      },
      async photo(path) { requested.push(path); return path; },
    };
    const repository = createInventoryRepository({ source, context: demoContext, isOnline: () => true });
    const view = createInventoryView({ repository, context: demoContext, isOnline: () => true });
    host.append(view.mount({ route: { key:'inventario' }, branch:'all', online:true }));
    async function wait(predicate) {
      for (let i=0;i<200;i++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve,10));
      }
      throw Error('No llegaron las filas o las miniaturas.');
    }
    await wait(() => host.querySelector('#inventory-page-size'));
    for (const size of [20,50,100]) {
      const pageStart = performance.now();
      const select = host.querySelector('#inventory-page-size');
      select.value = String(size);
      select.dispatchEvent(new Event('change'));
      await wait(() => host.querySelectorAll('.inventory-open-product').length === size);
      const renderMs = Math.round(performance.now() - pageStart);
      await wait(() => host.querySelector('.inventory-thumbnail img')?.complete);
      await new Promise(resolve => setTimeout(resolve,130));
      reports.push({ size, rows: size, renderMs, thumbnailMs: Math.round(performance.now() - pageStart - 130),
        projected: projected.at(-1), photoRequestsSoFar: requested.length });
    }
    if (requested.some(path => path.includes('detail') || path.includes('original')) || requested.length >= 100) {
      throw Error('Inventario descargó medios fuera de vista o de alta resolución.');
    }
    view.close(); host.remove();
    return reports;
  })()`);
  const samples = { format: metric, viewerMs, paging, offlineQueue: queue, nativeTouchViewport: true };
  await fs.writeFile(path.join(screenshotsDir, 'mediciones.json'), JSON.stringify(samples, null, 2) + '\n');
  console.log(JSON.stringify({ photoGallery: true, ...samples }));
};
