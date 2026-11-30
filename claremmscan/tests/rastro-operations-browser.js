'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function ({ entry, send, evaluate, go, click, until, fixture, viewport, screenshotsDir }) {
  const nav = route => go(entry + '#/' + route);
  const label = text => '[...document.querySelectorAll("h1,h2,button")].some(el=>el.textContent===' + JSON.stringify(text) + ')';
  const contains = (selector,text) => evaluate('document.querySelector(' + JSON.stringify(selector) + ')?.textContent.includes(' + JSON.stringify(text) + ')');
  const choose = (id,value,event = 'change') => evaluate(`{
    const field=document.getElementById(${JSON.stringify(id)});
    field.value=${JSON.stringify(value)};field.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));
  }`);
  const capture = async (width,name) => {
    await viewport(width);
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth+1'), 'Desborde a ' + width);
    if (name) {
      const {data} = await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});
      await fs.writeFile(path.join(screenshotsDir,name),Buffer.from(data,'base64'));
    }
  };
  const upload = async name => {
    const base64 = (await fs.readFile(path.join(screenshotsDir,name))).toString('base64');
    await evaluate(`{
      const data=new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(${JSON.stringify(base64)}),char=>char.charCodeAt(0))],${JSON.stringify(name)}));
      const input=document.querySelector('#ops-file');input.files=data.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    }`);
  };
  const run = async () => {
    await nav('movimientos');
    await until(() => contains('.operations-page','Historial de inventario'));
    await until(() => evaluate("Boolean(document.querySelector('.operations-table tbody tr'))"));
    await choose('ops-query','00','input');
    await click('.operations-page button[type=submit]');
    await until(() => contains('.operations-page','Sigue escribiendo el estilo'));
    await choose('ops-query','000034','input');
    await click('.operations-page button[type=submit]');
    await until(() => contains('.operations-table','000034'));
    await capture(1440,'rastro-movimientos-desktop.png');
    await evaluate("[...document.querySelectorAll('.operations-table button')].find(el=>el.textContent==='Ver movimiento').click()");
    await until(() => contains('dialog[open]','Detalle del movimiento'));
    assert.ok(await contains('dialog[open]','Recibo') || await contains('dialog[open]','Referencia'));
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});

    await nav('movimientos/carga');
    await until(() => evaluate("Boolean(document.getElementById('ops-file')) && !document.querySelector('.operations-progress')"));
    await choose('ops-branch',fixture.branch || fixture.operationsJuarez);
    await until(() => contains('.operations-page','JUÁREZ admite'));
    assert.ok(await evaluate("document.getElementById('ops-file').disabled"));
    await choose('ops-branch',fixture.north);
    await until(() => evaluate("!document.getElementById('ops-file').disabled"));
    await upload('rastro-carga-sintetica.xlsx');
    await until(() => contains('.operations-page','Correspondencia de columnas'));
    await choose('ops-mode','set');
    await click('#ops-prepare');
    await until(() => contains('.operations-page','Vista previa por talla'),25_000);
    assert.ok(await contains('.operations-page','Producto sin correspondencia'));
    await capture(768,'rastro-importacion-tablet.png');
    await choose('ops-reason','Conteo navegado sintético','input');
    await click('#ops-confirm');
    await click('dialog[open] .button--primary');
    await until(() => contains('.operations-page','Recibo de inventario'),20_000);
    const receiptRoute = await evaluate('location.pathname');
    assert.match(receiptRoute, /^\/app\/movimientos\/recibo\//);
    await send('Page.reload');
    await until(() => contains('.operations-page','Recibo de inventario'),20_000);
    assert.equal(await evaluate('location.pathname'),receiptRoute);

    await nav('integraciones/nuevo');
    await until(() => evaluate("Boolean(document.getElementById('ops-cutoff')) && !document.querySelector('.operations-progress')"));
    await choose('ops-branch',fixture.north);
    await until(() => evaluate("!document.getElementById('ops-file').disabled"));
    await upload('rastro-corte-saz-sintetico.xlsx');
    await until(() => contains('.operations-page','rastro-corte-saz-sintetico.xlsx'));
    await choose('ops-cutoff','2026-11-28T08:00','input');
    await click('#ops-prepare');
    await until(() => contains('.operations-page','Comparación por talla'),25_000);
    assert.ok(await contains('.operations-table','SAZ mayor'));
    await capture(320);
    await capture(375,'rastro-conciliacion-mobile.png');
    await capture(414);
    await evaluate("[...document.querySelectorAll('.operations-table button')].find(el=>el.textContent==='Ver talla').click()");
    await until(() => contains('dialog[open]','Acción propuesta'));
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await choose('ops-reason','Revisión sintética por talla','input');
    await click('#ops-confirm');
    await click('dialog[open] .button--primary');
    await until(() => contains('.operations-page','Revisión registrada.'),20_000);

    await nav('reportes/saz');
    await until(() => evaluate(label('Fichas vinculadas y precargadas')));
    if (await evaluate("document.getElementById('ops-branch').value==='all'")) await choose('ops-branch',fixture.north);
    await until(() => contains('.operations-table','Precargada'));
    await choose('ops-report','stock');
    await until(() => contains('.operations-table','Pares Rastro'));
    console.log(JSON.stringify({ operationsBrowser:['historial','00','000034','Excel','Nuevo León','JUÁREZ protegido','recibo tras recargar','corte','registro SAZ'],
      widths:[320,375,414,768,1440] }));
  };
  try { await run(); }
  catch (error) {
    error.detail = await evaluate("({url:location.hash,text:document.querySelector('.operations-page')?.innerText.slice(0,1100),overlay:document.querySelector('dialog[open]')?.innerText.slice(0,240)})");
    throw error;
  }
};
