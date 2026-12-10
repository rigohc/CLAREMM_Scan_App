'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async ({ send, evaluate, go, click, until, viewport, screenshotsDir }) => {
  await fs.mkdir(screenshotsDir, { recursive: true });
  const choose = (selector, value) => evaluate(`{
    const input=document.querySelector(${JSON.stringify(selector)}); input.value=${JSON.stringify(value)};
    input.dispatchEvent(new Event('input'));input.dispatchEvent(new Event('change'));
  }`);
  const button = (label, scope = 'body') => evaluate(`[...document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button')]
    .find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled&&b.offsetWidth)?.click()`);
  const snap = async name => {
    const { data } = await send('Page.captureScreenshot',{format:'png'});
    await fs.writeFile(path.join(screenshotsDir,name+'.png'),Buffer.from(data,'base64'));
  };
  const drawer = '.physical-editor[open]';
  const saved = () => until(() => evaluate(`!document.querySelector('${drawer}')`));
  const loaded = id => until(() => evaluate(`document.querySelector(${JSON.stringify(drawer + ' ' + id)})`));
  const pending = async () => evaluate(`(async()=>{
    const {catalogOutbox}=await import('/app/catalog-outbox.mjs');
    return (await catalogOutbox({organization:{id:'demo'},user:{id:'demo'}}).list()).filter(row=>row.intent.kind==='physical');
  })()`);
  await viewport(1440);
  await go('/demo/inventario/cos901-negro/ubicaciones');
  await until(() => evaluate("document.querySelectorAll('.physical-locations li').length>=3"));
  await snap('01-ficha-ubicaciones');
  await button('Asignar ubicación','.physical-panel');
  await loaded('#physical-shelf');
  await choose('#physical-room','04');
  await choose('#physical-zone','Resguardo');
  await choose('#physical-shelf','PH-07');
  await choose('#physical-position','Nivel 2');
  await button('Asignar ubicación',drawer);
  await saved();
  await until(() => evaluate("document.querySelector('.physical-locations').textContent.includes('PH-07')"));
  await evaluate(`[...document.querySelectorAll('.physical-locations li')].find(row=>row.textContent.includes('PH-07')).querySelector('button').click()`);
  await loaded('#physical-shelf');
  await choose('#physical-shelf','PH-08');
  await button('Editar ubicación',drawer);
  await saved();
  await until(() => evaluate("document.querySelector('.physical-locations').textContent.includes('PH-08')"));

  await button('Agregar talla','.product-edit-actions');
  await loaded('#physical-size');
  await choose('#physical-size','13.5');
  await snap('02-agregar-media-talla');
  await button('Agregar talla',drawer);
  await saved();
  await button('Registrar entrada','.product-edit-actions');
  await loaded('#physical-size');
  await choose('#physical-size','13.5');
  await choose('#physical-quantity','2');
  await choose('#physical-reason','Prueba de recepción');
  await button('Registrar entrada',drawer);
  await button('Confirmar','dialog[open]:last-of-type');
  await saved();
  await click('#product-content-stock');
  await until(() => evaluate(`[...document.querySelectorAll('.size-matrix tr')].some(row=>row.firstElementChild?.textContent.includes('13.5')&&row.textContent.includes('2'))`));

  await button('Agregar talla','.product-edit-actions');
  await loaded('#physical-size');
  await choose('#physical-size','19.5');
  await until(() => evaluate("document.querySelector('.physical-editor').textContent.includes('fuera de la corrida')"));
  await button('Cambiar corrida',drawer);
  await loaded('#physical-run');
  await choose('#physical-start','12');
  await choose('#physical-end','20');
  await button('Cambiar corrida',drawer);
  await button('Confirmar','dialog[open]:last-of-type');
  await saved();
  await until(() => evaluate("document.querySelector('.product-summary').textContent.includes('20')"));

  await button('Agregar talla','.product-edit-actions');
  await loaded('#physical-size');
  await choose('#physical-size','19.5');
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await until(() => evaluate('navigator.onLine===false'));
  await button('Agregar talla',drawer);
  await saved();
  assert.equal((await pending())[0].intent.size,'19.5');
  await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await evaluate("dispatchEvent(new Event('online'))");
  await until(async () => !(await pending()).length);

  await evaluate("location.hash='#/inventario'");
  await until(() => evaluate("document.querySelector('#inventory-location-column')"));
  await click('#inventory-location-column');
  await click('#inventory-open-filters');
  await choose('#inventory-filter-shelf','PH-08');
  await button('Aplicar filtros','dialog[open]');
  await until(() => evaluate("document.querySelectorAll('.inventory-open-product').length===1 && document.querySelector('.physical-location-cell').textContent.includes('PH-08')"));
  await snap('03-filtro-estante');
  await viewport(390);
  await until(() => evaluate("document.documentElement.scrollWidth<=innerWidth+1"));
  await click('.physical-location-cell a');
  await until(() => evaluate("document.querySelector('.physical-locations').textContent.includes('PH-08')"));
  await evaluate("document.querySelector('.physical-panel').scrollIntoView()");
  await snap('04-ubicaciones-movil');
  console.log(JSON.stringify({ manualSize:true, halfSize:true, physicalEntry:true, runValidation:true, offlineReplay:true,
    twoBranches:true, quickFilter:true, responsive:true }));
};
