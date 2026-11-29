'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function labelsBrowser({ entry, send, evaluate, go, click, until: poll, fixture, viewport, screenshotsDir }) {
  await go(entry + '#/etiquetas');
  await viewport(1440);
  const contains = (selector, value) =>
    evaluate('document.querySelector(' + JSON.stringify(selector) + ')?.textContent.includes(' + JSON.stringify(value) + ')');
  const choose = (selector, value) => evaluate(`{
    const field=document.querySelector(${JSON.stringify(selector)});field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('change'));
  }`);
  const until = async (condition, timeout) => {
    try { return await poll(condition, timeout); }
    catch (error) {
      const state = await evaluate(`({
        href:location.pathname+location.search+location.hash,
        heading:document.querySelector('h1')?.textContent,
        session:document.querySelector('#label-session')?.value,
        batch:document.querySelector('#label-batch')?.value,
        issue:document.querySelector('.label-error')?.textContent,
        notice:document.querySelector('.label-notice')?.textContent,
        controls:[...document.querySelectorAll('main button')].filter(button=>button.textContent.includes('Guardar')).map(button=>[button.textContent,button.disabled])
      })`);
      error.message += ' ' + JSON.stringify(state);
      throw error;
    }
  };
  const button = async name => evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent===${JSON.stringify(name)}).click()`);
  await until(() => contains('#label-session', 'Selecciona una sesión'));
  const sample = (await fs.readFile(path.join(screenshotsDir, 'rastro-decoder-prueba.png'))).toString('base64');
  const decoded = await evaluate(`(async()=>{
    const image = new Image();
    image.src = 'data:image/png;base64,${sample}';
    await image.decode();
    const detector = new BarcodeDetector({formats:['code_128','qr_code']});
    return (await detector.detect(image)).map(entry => [entry.format, entry.rawValue]);
  })()`);
  assert.ok(decoded.some(([format, value]) => format === 'code_128' && value === 'R000000001'), JSON.stringify(decoded));
  assert.ok(decoded.some(([format, value]) => format === 'qr_code' && value === 'R000000001'), JSON.stringify(decoded));
  const background = await evaluate(`(async()=>{
    const { buildLabelFile } = await import('./labels-export.mjs');
    const { templates } = await import('./labels-domain.mjs');
    const items=Array.from({length:201}, (_,i)=>({
      id:'worker-'+i,code:'R'+String(i+1).padStart(9,'0'),state:'generated',snapshot:{style:'000034',color:'CAFÉ',size:'21.5'}
    }));
    const pdf=await buildLabelFile('pdf',items,templates[0],AbortSignal.timeout(20000));
    return {mime:pdf.type,pages:(await pdf.text()).includes('/Count 201 /Kids')};
  })()`);
  assert.deepEqual(background, { mime:'application/pdf', pages: true });
  console.log(JSON.stringify({ decodedLabels: decoded }));
  await choose('#label-session', fixture.labelSession);
  await until(() => evaluate("!document.querySelector('#label-session')?.disabled && document.querySelectorAll('.label-table tbody tr').length >= 5"), 12_000);
  await click('#label-tab-template');
  await choose('#label-template-preset', 'standard-2');
  await evaluate("[...document.querySelectorAll('label')].find(label=>label.textContent.includes('QR con referencia')).querySelector('input').click()");
  await until(() => evaluate("Boolean(document.querySelector('.label-preview svg')) && [...document.querySelectorAll('button')].some(button=>button.textContent==='Guardar plantilla' && !button.disabled)"));
  await button('Guardar plantilla');
  await until(() => contains('.label-notice', 'Plantilla guardada.'));
  await click('#label-tab-route');
  await button('Seleccionar disponibles');
  await click('#label-generate');
  await until(() => contains('.label-notice', 'Lote preparado.'), 20_000);
  assert.ok(await contains('.label-table', 'Generada'));
  const batch = await evaluate("document.querySelector('#label-batch').value");
  assert.ok(batch);

  await evaluate(`{
    window.labelPrinter={prints:0};
    window.open=()=>{
      const frame=document.createElement('iframe');
      frame.style.cssText='position:fixed;left:-10000px';
      document.body.append(frame);
      const child=frame.contentWindow;
      child.requestAnimationFrame=window.requestAnimationFrame.bind(window);
      child.print=()=>{
        window.labelPrinter.prints++;
        window.labelPrinter.pages=child.document.querySelectorAll('section svg').length;
        window.labelPrinter.css=child.document.querySelector('style').textContent;
      };
      return child;
    };
  }`);
  await click('#label-send');
  await until(() => evaluate("window.labelPrinter.prints===1"));
  assert.ok(await contains('.label-table', 'Enviada'));
  assert.ok(!(await contains('.label-table', 'Impresión verificada')));
  const printer = await evaluate('window.labelPrinter');
  assert.ok(printer.pages >= 1);
  assert.ok(printer.css.includes('@page{size:60mm 40mm;margin:0}'));
  await click('#label-print-verify');
  await click('dialog[open] .button--primary');
  await until(() => contains('.label-table', 'Impresión verificada'));
  const snapshots = async (width, file) => {
    await viewport(width);
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const widths = await evaluate('({ width:innerWidth, scroll:document.documentElement.scrollWidth })');
    assert.ok(widths.scroll <= widths.width + 1, JSON.stringify(widths));
    if (file) {
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true });
      await fs.writeFile(path.join(screenshotsDir, file), Buffer.from(data, 'base64'));
    }
  };
  await snapshots(1440, 'rastro-etiquetas-desktop.png');
  await snapshots(768, 'rastro-etiquetas-tablet.png');
  await button('Modo recorrido');
  await until(() => contains('.label-walk', 'Siguiente unidad'));
  await until(() => evaluate("document.querySelector('.label-walk img')?.naturalWidth > 0"));
  await snapshots(320);
  await snapshots(375, 'rastro-etiquetas-mobile.png');
  await snapshots(414);
  await button('Colocar y continuar');
  await until(() => contains('.label-notice', 'Colocación confirmada.'));
  await viewport(1440);
  await evaluate('window.labelReloadMarker = true');
  await send('Page.reload');
  try {
    await until(() => evaluate("!window.labelReloadMarker && document.querySelector('#label-batch')?.value === " + JSON.stringify(batch)), 14_000);
  } catch (error) {
    const info = await evaluate(`({
      route:location.pathname+location.search+location.hash,
      fresh:!window.labelReloadMarker,
      remembered:Object.entries(localStorage).find(([key])=>key.startsWith('rastro-label-filters-v1:')&&key.endsWith(':scope'))?.[1],
      session:document.querySelector('#label-session')?.value,
      batch:document.querySelector('#label-batch')?.value,
      banner:document.querySelector('.label-error')?.textContent,
      page:document.querySelector('main')?.innerText.slice(0,350)
    })`);
    throw Object.assign(error,{ expectedBatch:batch, details:info });
  }
  await until(() => contains('.label-table', 'Colocada'));
  console.log(JSON.stringify({ labelsBrowser: 'Plantilla, recorrido, impresión del navegador, verificación, colocación y recuperación de lote',
    printCalls: printer.prints, pages: printer.pages, decoded, widths: [320,375,414,768,1440] }));
};
