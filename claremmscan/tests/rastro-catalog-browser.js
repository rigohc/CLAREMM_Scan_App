'use strict';
const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

module.exports = async ({ send,evaluate,go,click,until,viewport,screenshotsDir }) => {
  await mkdir(screenshotsDir,{ recursive:true });
  const timings = {};
  let started;
  const pause = expression => until(() => evaluate(expression));
  const pressed = (label, scope = 'body') => evaluate(`[...document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button')]
    .find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled&&b.offsetWidth)?.click()`);
  const fill = (id,value) => evaluate(`{const f=document.getElementById(${JSON.stringify(id)});f.value=${JSON.stringify(value)};
    f.dispatchEvent(new Event('input'));f.dispatchEvent(new Event('change'));}`);
  const using = (index=1) => evaluate(`[...document.querySelector('#catalog-management-run').options][${index}]?.value`);
  const dismiss = () => click('dialog[open] .overlay-heading button');
  const snap = async name => {
    const { data } = await send('Page.captureScreenshot',{ format:'png' });
    await writeFile(join(screenshotsDir,name+'.png'),Buffer.from(data,'base64'));
  };
  await viewport(1440);
  await go('/demo/inventario');
  await pause("document.querySelector('#inventory-new-product')?.offsetWidth>0");
  await click('#inventory-photo-search');
  await pause("document.querySelector('dialog[open] #inventory-photo-code')");
  started=performance.now();
  await pressed('Buscar etiqueta de ejemplo','dialog[open]');
  await pause("document.querySelector('dialog[open]')?.textContent.includes('COS901')");
  timings.busquedaEtiquetaMs=Math.round(performance.now()-started);
  await snap('01-busqueda-foto');
  await dismiss();
  await pressed('Exportar fotografías');
  await pause("document.querySelector('dialog[open] #catalog-photo-scope')");
  assert.equal(await evaluate("document.querySelector('#catalog-photo-scope').value"), 'all');
  await dismiss();
  const photoExport = await evaluate(`(async () => {
    const { openCatalogPhotoExport } = await import('/app/catalog-photo-export.mjs');
    const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
    const paint = canvas.getContext('2d');
    paint.fillRect(0, 0, 1, 1);
    const png = canvas.toDataURL('image/png');
    paint.fillStyle = 'red';
    paint.fillRect(0, 0, 1, 1);
    const red = canvas.toDataURL('image/png');
    const rows = Array.from({ length: 123 }, (_, i) => ({
      id: 'ficha-' + i, estilo: String(i).padStart(6, '0'), color: 'N/B', imagen: png,
    }));
    rows.push({ ...rows[0], id: 'misma-foto' }, { ...rows[1], id: 'otro-png', imagen: red },
      { id: 'sin-png', estilo: 'NO-PNG', color: 'NEGRO', imagen: 'data:text/plain,no-es-png' });
    const cursors = [];
    openCatalogPhotoExport({ repository: {
      async catalogPhotoPage(after) {
        cursors.push(after);
        return after ? { rows: rows.slice(100), next: null } : { rows: rows.slice(0, 100), next: 'página-2' };
      },
      async photo(url) { return { url }; },
    } });
    const original = HTMLAnchorElement.prototype.click;
    const report = new Promise(resolve => {
      HTMLAnchorElement.prototype.click = function () {
        HTMLAnchorElement.prototype.click = original;
        resolve(fetch(this.href).then(async response => ({ name: this.download, buffer: await response.arrayBuffer() })));
      };
      document.querySelector('dialog .overlay-actions button').click();
    });
    try {
      const { name, buffer } = await Promise.race([report, new Promise((_, reject) => {
        setTimeout(() => reject(Error(document.querySelector('dialog [role=status]').textContent)), 8_000);
      })]);
      const files = new Map();
      const view = new DataView(buffer);
      const decode = new TextDecoder();
      for (let offset = 0; view.getUint32(offset, true) === 0x04034b50;) {
        const length = view.getUint16(offset + 26, true);
        const size = view.getUint32(offset + 18, true);
        const file = decode.decode(new Uint8Array(buffer, offset + 30, length));
        offset += 30 + length;
        files.set(file, new Uint8Array(buffer, offset, size));
        offset += size;
      }
      return { name, cursors, count: files.size, first: files.has('000000-NEGRO-BLANCO.png'),
        last: files.has('000122-NEGRO-BLANCO.png'),
        unchanged: btoa(String.fromCharCode(...files.get('000000-NEGRO-BLANCO.png'))) === png.split(',')[1],
        conflicts: [...files.keys()].filter(file => file.startsWith('revisar-coincidencias/')).length,
        manifest: decode.decode(files.get('manifiesto.csv')).includes('Formato incompatible'),
        status: document.querySelector('dialog [role=status]').textContent };
    } finally {
      HTMLAnchorElement.prototype.click = original;
      document.querySelector('dialog[open]').close();
    }
  })()`);
  assert.deepEqual(photoExport, { name:'Rastro_Fotografias_export.zip', cursors:[null,'página-2'], count:125,
    first:true, last:true, unchanged:true, conflicts:2, manifest:true,
    status:'126 de 126 fichas revisadas. 124 archivos preparados. 3 fichas con incidencias en el manifiesto.' });
  await pause("!document.querySelector('dialog[open]')");
  await click('#inventory-new-product');
  await pause("document.querySelector('#catalog-management-run')?.options.length>1");
  await fill('catalog-management-estilo','QA-CATALOGO');
  await fill('catalog-management-color','VERDE');
  await fill('catalog-management-marca','SENDERO');
  const runOptions = await evaluate("[...document.querySelector('#catalog-management-run').options].slice(1).map(row=>({id:row.value,name:row.textContent}))");
  const run = runOptions.find(item => /13[.\-–]/.test(item.name)) || runOptions[0];
  assert.ok(run?.id);
  await fill('catalog-management-run',run.id);
  await fill('catalog-management-sizes',run.name.match(/\d+(?:\.\d+)?/)?.[0]);
  await fill('catalog-management-precio','399');
  await pressed('Guardar borrador','dialog[open]');
  await pause("document.querySelector('dialog[open]')?.textContent.includes('Borrador guardado')");
  await snap('02-nuevo-producto');
  await dismiss();
  await click('#inventory-new-product');
  await pause("document.querySelector('#catalog-management-estilo')?.value==='QA-CATALOGO' && document.querySelector('#catalog-management-run')?.value");
  started=performance.now();
  await pressed('Crear con saldo cero','dialog[open]');
  await pause("!document.querySelector('dialog[open]') && document.querySelector('.product-summary h1')?.textContent==='QA-CATALOGO'");
  await pause("document.querySelector('.branch-stock-total strong')?.textContent==='0'");
  timings.crearCalzadoMs=Math.round(performance.now()-started);
  await pressed('Duplicar presentación');
  await pause("document.querySelector('#catalog-management-estilo')?.value==='QA-CATALOGO'");
  await fill('catalog-management-color','MORADO');
  await snap('03-duplicar-presentacion');
  started=performance.now();
  await pressed('Duplicar con saldo cero','dialog[open]');
  await pause("!document.querySelector('dialog[open]') && document.querySelector('#product-color')?.selectedOptions[0]?.textContent==='MORADO'");
  await pause("document.querySelector('.branch-stock-total strong')?.textContent==='0'");
  timings.duplicacionMs=Math.round(performance.now()-started);
  await pressed('Desactivar presentación');
  await fill('catalog-status-reason','Prueba sintética');
  await pressed('Desactivar presentación','dialog[open]');
  await pause("document.querySelector('#inventory-new-product')?.offsetWidth && !document.querySelector('dialog[open]')");
  await pressed('Productos inactivos');
  await pause("document.querySelector('dialog[open]')?.textContent.includes('MORADO')");
  await pressed('Reactivar','dialog[open]');
  await fill('catalog-status-reason','Prueba de reactivación');
  await pressed('Reactivar presentación','dialog[open]:last-of-type');
  await pause("document.querySelector('dialog[open]')?.textContent.includes('Sin fichas inactivas')");
  await dismiss();
  await pressed('Referencias de catálogo');
  await pause("document.querySelector('#catalog-master-value')");
  await fill('catalog-master-value','MARCA DE PRUEBA');
  await pressed('Agregar referencia','dialog[open]');
  await pause("document.querySelector('dialog[open] .scan-list')?.textContent.includes('MARCA DE PRUEBA')");
  await dismiss();
  await click('#inventory-new-product');
  await pause("document.querySelector('#catalog-management-type')");
  await fill('catalog-management-type','ropa');
  started=performance.now();
  await fill('catalog-management-marca','MARCA DE');
  await pause("[...document.querySelectorAll('#catalog-management-marca-options option')].some(row=>row.value==='MARCA DE PRUEBA')");
  timings.autocompletadoMs=Math.round(performance.now()-started);
  await fill('catalog-management-estilo','QA-ROPA');
  await fill('catalog-management-color','GRIS');
  await fill('catalog-management-marca','SENDERO');
  const apparel = await using();
  assert.ok(apparel);
  await fill('catalog-management-run',apparel);
  await fill('catalog-management-sizes','M; XG');
  await pressed('Crear con saldo cero','dialog[open]');
  await pause("document.querySelector('.product-summary h1')?.textContent==='QA-ROPA'");
  await pause("!document.querySelector('dialog[open]') && document.querySelector('.size-matrix')?.textContent.includes('XG')");
  if (process.env.RASTRO_OPERATIONS_BROWSER_XLSX) {
    await evaluate("import('/app/navigation.mjs').then(({navigate})=>navigate('#/inventario'))");
    await pause("[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Importar catálogo')");
    await pressed('Importar catálogo');
    const csv='\uFEFFEstilo,Color,Tipo de producto,Marca,Corrida ID,Tallas\r\nQA-CSV,ROJO,ropa,SENDERO,'+apparel+',M';
    await evaluate(`{const input=document.querySelector('#catalog-bulk-file');const payload=new DataTransfer();
      payload.items.add(new File([${JSON.stringify(csv)}],'catalogo.csv',{type:'text/csv'}));input.files=payload.files;input.dispatchEvent(new Event('change'));}`);
    await pause("document.querySelector('dialog[open]')?.textContent.includes('Archivo leído')");
    await pressed('Vista previa','dialog[open]');
    await pause("document.querySelector('dialog[open] .scan-list')?.textContent.includes('Nueva') && document.querySelector('dialog[open] .scan-list')?.textContent.includes('QA-CSV')");
    await snap('04-importacion-vista-previa');
    started=performance.now();
    await pressed('Aplicar cambios de catálogo','dialog[open]');
    await pause("document.querySelector('dialog[open]')?.textContent.includes('1 cambios confirmados')");
    timings.aplicarImportacionMs=Math.round(performance.now()-started);
    await dismiss();
    await fill('inventory-query','QA-CSV');
    await pause("document.querySelector('.inventory-results')?.textContent.includes('QA-CSV')");
    await click('.inventory-results [data-product-id]');
    await pressed('Editar selección');
    await fill('catalog-bulk-temporada','PRUEBA OTOÑO');
    await pressed('Vista previa','dialog[open]');
    await pause("document.querySelector('dialog[open] .scan-list')?.textContent.includes('PRUEBA OTOÑO')");
    started=performance.now();
    await pressed('Aplicar cambios de catálogo','dialog[open]');
    await pause("document.querySelector('dialog[open]')?.textContent.includes('1 cambios confirmados')");
    timings.aplicarEdicionMs=Math.round(performance.now()-started);
    await dismiss();
  }
  await evaluate("import('/app/navigation.mjs').then(({navigate})=>navigate('#/inventario'))");
  await pause("document.querySelector('#inventory-new-product')?.offsetWidth");
  await click('#inventory-new-product');
  await pause("document.querySelector('#catalog-management-type')");
  await fill('catalog-management-type','ropa');
  await fill('catalog-management-estilo','QA-OFFLINE');
  await fill('catalog-management-color','GRIS');
  await fill('catalog-management-marca','SENDERO');
  await fill('catalog-management-run',apparel);
  await send('Network.emulateNetworkConditions',{ offline:true,latency:0,downloadThroughput:0,uploadThroughput:0 });
  await pause('!navigator.onLine');
  await pressed('Crear con saldo cero','dialog[open]');
  await pause("!document.querySelector('dialog[open]')");
  const pending = () => evaluate(`import('/app/demo-session.mjs').then(({createDemoSession})=>
    createDemoSession('admin').outbox.list()).then(rows=>rows.filter(row=>row.intent.values?.estilo==='QA-OFFLINE'))`);
  assert.equal((await pending()).length,1);
  await send('Network.emulateNetworkConditions',{ offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1 });
  await evaluate("dispatchEvent(new Event('online'))");
  await until(async () => !(await pending()).length);
  await fill('inventory-query','QA-OFFLINE');
  await pause("document.querySelector('.inventory-results')?.textContent.includes('QA-OFFLINE')");
  await evaluate("import('/app/navigation.mjs').then(({navigate})=>navigate('#/escaner'))");
  await pause("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Captura manual'&&!b.disabled)");
  await pressed('Captura manual');
  await fill('scan-manual-type','ropa');
  await fill('scan-manual-style','QA-LECTURA-NUEVA');
  await fill('scan-manual-color','AZUL');
  await fill('scan-manual-brand','SENDERO');
  await fill('scan-manual-size','M');
  await fill('scan-manual-material','TEXTIL');
  await pressed('Guardar lectura');
  await pause("document.querySelector('#scan-review-style')?.value==='QA-LECTURA-NUEVA'");
  const original=await evaluate("document.querySelector('#scan-reading-detail')?.dataset.capture");
  assert.ok(original);
  await pressed('Crear producto desde la lectura');
  await pause("document.querySelector('#catalog-management-run')?.options.length>1");
  await fill('catalog-management-run',apparel);
  await pressed('Crear con saldo cero','dialog[open]');
  await pause("!document.querySelector('dialog[open]') && document.body.textContent.includes('Ficha creada. Revisa la lectura')").catch(async error => {
    console.error(await evaluate(`({dialog:document.querySelector('dialog[open]')?.innerText,
      issues:[...document.querySelectorAll('[role=alert],.scan-error,.scan-notice')].map(row=>row.textContent).filter(Boolean),
      excerpt:document.querySelector('#scan-reading-detail')?.innerText.slice(-600)})`));
    throw error;
  });
  await click('#scan-queue-ready');
  await pause("[...document.querySelectorAll('.scan-row-button')].some(b=>b.textContent.includes('QA-LECTURA-NUEVA'))");
  await evaluate("[...document.querySelectorAll('.scan-row-button')].find(b=>b.textContent.includes('QA-LECTURA-NUEVA')).click()");
  await pause('document.querySelector("#scan-reading-detail")?.dataset.capture === '+JSON.stringify(original));
  assert.ok(await evaluate("document.querySelector('#scan-reading-detail').textContent.includes('Lista para confirmar')"));
  await writeFile(join(screenshotsDir,'mediciones-chrome.json'),JSON.stringify({synthetic:true,...timings},null,2)+'\n');
  console.log('Catálogo demo: etiqueta, borrador, calzado, duplicación, ropa, baja, reactivación, referencias, alta offline y lectura desconocida.'
    +(process.env.RASTRO_OPERATIONS_BROWSER_XLSX?' También importación y edición por selección.':''));
};
