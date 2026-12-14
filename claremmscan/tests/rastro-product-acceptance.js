'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const widths=[360,390,768,1024,1280,1440,1920];
const mobileChecks=[320,375,414,430];
const modules=[
  ['inicio','Inicio','Resumen de inventario','Indicadores calculados a partir del catálogo sintético.'],
  ['escaner','Escáner','Escáner','Sesión de muestra y acceso a captura manual o foto sintética.'],
  ['inventario','Inventario','Inventario','Tabla o tarjetas según la resolución.'],
  ['inventario/cos901-negro','Ficha de producto','COS901','Ficha con corridas y tallas del catálogo de ejemplo.'],
  ['revision','Centro de revisión','Centro de revisión','Lecturas pendientes y capturas confirmadas de muestra.'],
  ['movimientos','Movimientos','Movimientos','Historial, filtros y detalle por sucursal.'],
  ['etiquetas','Etiquetas','Etiquetas','Recorrido con pendientes, diseños y lote simulado.'],
  ['integraciones','Integraciones','Integraciones','Conciliación SAZ sobre archivos de ejemplo.'],
  ['reportes','Reportes','Reportes','Existencias por estilo y talla en una sucursal.'],
  ['configuracion','Configuración','Configuración','Cuenta de demo, sincronización y origen de indicadores.'],
  ['empresa','Administración de empresa','Administración de empresa','Perfil, sucursales, políticas y usuarios de ejemplo.'],
  ['trabajos','Trabajos','Trabajos','Cola de muestra con estados y reportes descargables.'],
  ['plataforma','Administración de plataforma','Administración de plataforma','Administración separada del contenido operativo.'],
];
const roles={admin:'Administración de empresa',branch:'Encargado de sucursal',operator:'Operación de inventario',viewer:'Consulta',platform:'Administración de plataforma'};
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');

async function gallery(directory,pictures,metrics){
  const rows=pictures.map(item=>`<figure data-module="${escape(item.module)}" data-width="${item.width}" data-role="${escape(item.role)}">
    <figcaption><strong>${escape(item.module)}</strong><span>${item.width} px · ${escape(item.role)} · ${escape(item.state)}</span><p>${escape(item.note)}</p></figcaption>
    <a href="${item.file}"><img src="${item.file}" loading="lazy" alt="${escape(item.module+' a '+item.width+' px, '+item.state)}"></a></figure>`).join('');
  const options=key=>[...new Set(pictures.map(item=>item[key]))].map(value=>`<option>${escape(value)}</option>`).join('');
  const html=`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rastro · Galería de aceptación</title>
<style>
:root{--ink:#141714;--surface:#fff;--canvas:#f3f5f0;--accent:#146b53;--edge:#d5dbd2;--font:system-ui,sans-serif}
html,body{margin:0;overflow-x:clip}body{background:var(--canvas);color:var(--ink);font:1rem/1.45 var(--font)}
main{max-width:90rem;margin:auto;padding:clamp(1rem,4vw,3rem)}h1{line-height:1.1;font-size:clamp(2rem,5vw,3.75rem);overflow-wrap:anywhere}
.filters{display:flex;flex-wrap:wrap;gap:1rem;margin-block:1.5rem}label{display:grid;gap:.3rem;min-width:0}
select{min-height:2.75rem;max-width:100%;font:inherit;border:1px solid var(--accent);border-radius:.4rem;background:var(--surface);color:var(--ink)}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px}a{color:var(--accent)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr));gap:1rem}figure{margin:0;min-width:0;border:1px solid var(--edge);background:var(--surface)}
figcaption{display:grid;gap:.25rem;padding:1rem}figcaption p{margin:0}img{display:block;width:100%;max-height:24rem;object-fit:contain;object-position:top;background:var(--canvas)}
</style>
<main><h1>Rastro · Aceptación de producto</h1><p>Capturas completas de Chromium con datos sintéticos. Abre cada captura para verla a tamaño completo.</p>
<p><a href="mediciones.json">Mediciones y resultados originales</a></p>
<div class="filters">
<label>Módulo<select data-filter="module"><option value="">Todos</option>${options('module')}</select></label>
<label>Ancho en píxeles<select data-filter="width"><option value="">Todos</option>${options('width')}</select></label>
<label>Rol<select data-filter="role"><option value="">Todos</option>${options('role')}</select></label>
</div><p id="count" role="status">${pictures.length} capturas</p><div class="grid">${rows}</div></main>
<script>const picks=[...document.querySelectorAll('select[data-filter]')];const cards=[...document.querySelectorAll('figure')];for(const pick of picks)pick.addEventListener('change',()=>{let count=0;for(const card of cards){card.hidden=picks.some(field=>field.value&&card.dataset[field.dataset.filter]!==field.value);count+=!card.hidden;}document.getElementById('count').textContent=count+' capturas';});</script></html>`;
  await fs.writeFile(path.join(directory,'index.html'),html);
  await fs.writeFile(path.join(directory,'mediciones.json'),JSON.stringify(metrics,null,2)+'\n');
}

module.exports=async ({send,evaluate,go,click,until,viewport,screenshotsDir,traffic})=>{
  const pictures=[], measurements=[], layoutChecks=[], accessibility=[];
  const axe=process.env.RASTRO_AXE_SCRIPT;
  if(axe) await send('Page.addScriptToEvaluateOnNewDocument',{source:await fs.readFile(axe,'utf8')});
  const entry=(role,route)=>'/app/?demo=1&rol='+role+'#/'+route;
  const seen=selector=>evaluate('Boolean(document.querySelector('+JSON.stringify(selector)+'))');
  const title=heading=>until(()=>evaluate('document.querySelector("h1")?.textContent==='+JSON.stringify(heading)));
  const route=async(page,heading)=>{await evaluate('location.hash='+JSON.stringify('#/'+page));await title(heading);};
  const set=async(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const button=label=>`[...([...document.querySelectorAll('dialog[open]')].at(-1)||document.querySelector('main')).querySelectorAll('button')].find(el=>el.textContent.trim()===${JSON.stringify(label)}&&!el.disabled)`;
  const tap=async(label)=>{await until(()=>evaluate('Boolean('+button(label)+')'));await evaluate(button(label)+'.click()');};
  const capture=async(module,width,role,state,note)=>{
    await evaluate('document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
    const layout=await evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,main:Math.round(document.querySelector('main').getBoundingClientRect().right),mobile:getComputedStyle(document.querySelector('.mobile-navigation')).display!=='none', controls:[...document.querySelectorAll('.mobile-navigation a,.mobile-navigation button')].filter(e=>e.offsetWidth).map(e=>Math.round(e.getBoundingClientRect().height))})`);
    assert.equal(layout.width,width);
    assert.ok(layout.scroll<=width+1&&layout.main<=width+1,JSON.stringify({module,width,layout}));
    assert.equal(layout.mobile,width<768);
    layoutChecks.push({module,width,minMobileTarget:layout.controls.length?Math.min(...layout.controls):null});
    if(axe&&width===390){
      const violations=await evaluate(`axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa']}).then(({violations})=>violations.map(({id,impact,nodes})=>({id,impact,targets:nodes.map(node=>node.target)})))`);
      accessibility.push({module,state,violations});
    }
    if(mobileChecks.includes(width)) return;
    const metrics=await send('Page.getLayoutMetrics');
    const height=Math.ceil(Math.max(metrics.cssContentSize.height,metrics.cssLayoutViewport.clientHeight));
    const file=String(pictures.length+1).padStart(2,'0')+'-'+width+'.png';
    const image=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,fromSurface:true,clip:{x:0,y:0,width,height,scale:1}});
    await fs.writeFile(path.join(screenshotsDir,file),Buffer.from(image.data,'base64'));
    pictures.push({module,width,role:roles[role],state,note,file,height});
  };

  for(const width of [...widths,...mobileChecks]){
    await viewport(width);
    await go(entry('admin','inicio'));
    await title('Resumen de inventario');
    for(const [page,module,heading,note] of modules.slice(0,-1)){
      await route(page,heading);
      await until(()=>seen('main h1'));
      if(page==='inventario') await until(()=>seen('.inventory-open-product'));
      if(page==='escaner') await until(()=>seen('#scan-demo-photo'));
      if(page==='etiquetas') await until(()=>seen('.label-panel'));
      if(page==='movimientos') await until(()=>seen('.operations-table tbody tr'));
      if(page==='reportes') {await set('#ops-branch','demo-nl');await until(()=>seen('.operations-table tbody tr'));}
      if(page==='empresa') await until(()=>evaluate("document.querySelector('main').textContent.includes('Perfil empresarial')"));
      if(page==='trabajos') await until(()=>evaluate("document.querySelector('main').textContent.includes('Validación de archivo')"));
      await capture(module,width,'admin','Vista operativa',note);
    }
    const [page,module,heading,note]=modules.at(-1);
    await go(entry('platform',page));
    await title(heading);
    await until(()=>evaluate("document.querySelector('main').textContent.includes('Calzado Sendero')"));
    await capture(module,width,'platform','Observación',note);
  }

  async function measure(role,name,actions,verify){
    const start=performance.now(), initial=traffic.length;
    try {
      for(const action of actions) await action();
      await verify();
    } catch(error) {
      error.details={name,screen:await evaluate("document.querySelector('main').innerText.slice(0,1200)")};
      throw error;
    }
    const requests=traffic.slice(initial);
    measurements.push({role:roles[role],operation:name,steps:actions.length,ms:+(performance.now()-start).toFixed(1),
      requests:requests.filter(url=>/^https?:/.test(url)).length,
      apiRequests:requests.filter(url=>/\/(api|rest|auth|storage)\//.test(url)).length,errors:0});
  }
  async function dashboardPairs(){
    await route('inicio','Resumen de inventario');
    if(await evaluate("document.querySelector('#active-branch').value!=='all'")) await set('#active-branch','all');
    return until(()=>evaluate("Number(document.querySelector('.metric-value')?.textContent.replace(/[^0-9]/g,''))"));
  }
  await viewport(390);
  await go(entry('admin','inicio'));await title('Resumen de inventario');
  const initialPairs=await dashboardPairs();
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert.ok(await evaluate("document.activeElement.matches('.skip-link')"));
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  assert.ok(await evaluate("document.activeElement.matches('main')"));
  await evaluate("document.querySelector('#more-menu').focus()");
  await click('#more-menu');await until(()=>seen('dialog[open]'));
  await capture('Navegación',390,'admin','Menú Más','El panel reúne todos los módulos disponibles para el rol.');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await until(async()=>!(await seen('dialog[open]')));
  await until(()=>evaluate("document.activeElement.matches('#more-menu')"));

  await click('#demo-guide');
  await until(()=>seen('dialog[open] .demo-guide'));
  await capture('Guía de la demo',390,'admin','Recorridos y reinicio','La guía enlaza acciones de muestra y conserva el flujo dentro de la misma pestaña.');
  await click('.demo-guide a[href^="/demo/inventario/cos901-negro?"]');
  await title('COS901');
  await until(async()=>!(await seen('dialog[open]')));
  await measure('admin','Cambiar el precio de una corrida de muestra',[
    ()=>tap('Actualizar precio'),()=>set('#edit-value','649'),()=>tap('Guardar precio'),()=>tap('Aplicar precio'),
  ],()=>until(()=>evaluate("document.querySelector('.product-price strong')?.textContent.includes('649')")));
  await route('inventario','Inventario');
  await set('#inventory-query','COS901');
  await until(()=>evaluate("[...document.querySelectorAll('.inventory-price-action')].some(button=>button.textContent.includes('649'))"));
  await click('#demo-guide');
  await click('.demo-guide a[href^="/demo/reportes"]');
  await title('Reportes');
  await until(()=>seen('.operations-table tbody tr'));
  await evaluate(`(() => {
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download === 'rastro-existencias.csv') {
        HTMLAnchorElement.prototype.click = original;
        fetch(this.href).then(response => response.text()).then(value => { window.demoCsv = value; });
      } else original.call(this);
    };
  })()`);
  await measure('admin','Descargar el CSV de inventario de muestra',[
    ()=>tap('Descargar CSV'),
  ],()=>until(()=>evaluate("window.demoCsv?.includes('Existencia Rastro') && window.demoCsv.includes('COS901') && window.demoCsv.includes('649')")));
  await capture('Reportes',390,'admin','Reporte exportado','El CSV usa el saldo de la sucursal seleccionada y refleja el cambio de precio de muestra.');

  await route('movimientos/carga','Movimientos');
  await measure('admin','Preparar y confirmar una carga de muestra',[
    ()=>set('#ops-branch','demo-nl'),()=>tap('Usar carga de muestra'),
    async()=>{await until(()=>seen('#ops-reason'));await set('#ops-reason','Conteo de aceptación');},
    ()=>tap('Confirmar carga'),()=>tap('Confirmar existencias'),
  ],()=>until(()=>evaluate("document.querySelector('main').textContent.includes('Recibo de inventario')")));
  await capture('Movimientos',390,'admin','Recibo de carga','La confirmación actualiza el saldo de muestra y genera un movimiento por talla.');
  const importedPairs=await dashboardPairs();
  assert.equal(importedPairs-initialPairs,8);
  await route('integraciones/nuevo','Integraciones');
  await set('#ops-branch','demo-nl');
  await measure('admin','Comparar y revisar un corte SAZ de muestra',[
    ()=>tap('Usar corte de muestra'),async()=>{await until(()=>seen('#ops-reason'));await set('#ops-reason','Diferencia verificada');},
    ()=>tap('Marcar revisado'),()=>tap('Confirmar revisión'),
  ],()=>until(()=>evaluate("document.querySelector('main').textContent.includes('Nota de revisión')")));
  await capture('Integraciones',390,'admin','Corte revisado','El corte registra una nota y conserva el saldo de la sucursal.');
  assert.equal(await dashboardPairs(),importedPairs);

  await go(entry('branch','inventario'));await title('Inventario de sucursal');
  await measure('branch','Consultar una talla por estilo exacto',[
    ()=>set('#tenant-stock-style','000034'),()=>tap('Consultar'),
  ],()=>until(()=>evaluate("document.querySelector('main').textContent.includes('034 · NEGRO')")));
  await capture('Inventario',390,'branch','Filtro de sucursal','Contexto limitado a Nuevo León de muestra.');

  await go(entry('operator','inicio'));await title('Resumen de inventario');
  const operatorPairs=await dashboardPairs();
  await route('escaner','Escáner');
  await measure('operator','Cargar una etiqueta y simular reconocimiento',[
    ()=>tap('Usar foto de muestra'),()=>tap('Procesar fotos'),
  ],()=>until(()=>evaluate("[...document.querySelectorAll('.scan-history .scan-list-row')].some(row=>row.innerText.includes('etiqueta-demo.jpg')&&row.innerText.includes('Por revisar'))")));
  await capture('Escáner',390,'operator','Reconocimiento simulado','La foto sintética y la lectura de ejemplo quedan en la sesión local.');
  await measure('operator','Validar y confirmar la lectura de muestra',[
    ()=>click('#scan-review-session'),async()=>{await title('Revisión de captura');await until(()=>seen('#scan-review-style'));},
    ()=>evaluate("{const input=document.querySelector('.scan-check input');if(input){input.checked=true;input.dispatchEvent(new Event('change'));}}"),
    ()=>tap('Validar lectura'),
    async()=>{await until(()=>evaluate("document.querySelector('#scan-queue-ready')?.textContent.includes('(1)')"));await click('#scan-queue-ready');},
    ()=>tap('Confirmar pares'),()=>tap('Confirmar pares'),
    async()=>{await until(()=>evaluate("!document.querySelector('.scan-review-list .scan-row-button')"));await click('#scan-queue-history');},
  ],()=>until(()=>evaluate("document.querySelector('main').textContent.includes('Recibo de muestra')")));
  await capture('Centro de revisión',390,'operator','Captura confirmada de muestra','La captura pasa de revisión a confirmada y tiene un recibo de demostración.');
  assert.equal(await dashboardPairs(),operatorPairs+1);
  await route('etiquetas','Etiquetas');
  await measure('operator','Simular impresión y colocación de un lote',[
    ()=>tap('Lotes'),async()=>{const value=await until(()=>evaluate("document.querySelector('#label-batch option[value]:not([value=\"\"])')?.value"));await set('#label-batch',value);},
    ()=>tap('Enviar a impresión'),()=>tap('Verificar impresión'),()=>tap('Confirmar impresión'),
    ()=>tap('Confirmar colocación'),()=>tap('Confirmar colocación'),
  ],()=>until(()=>evaluate("document.querySelector('main').textContent.includes('Colocada')")));
  await capture('Etiquetas',390,'operator','Colocación simulada','La demostración avanza el lote sin abrir una impresora ni registrar etiquetas oficiales.');
  assert.equal(await dashboardPairs(),operatorPairs+1);

  await go(entry('viewer','escaner'));await title('Escáner');
  await measure('viewer','Comprobar el límite de operación',[
    ()=>route('revision','Centro de revisión'),
  ],()=>until(()=>evaluate("[...document.querySelectorAll('main button')].filter(e=>e.textContent.includes('Confirmar pares')&&!e.disabled).length===0")));
  await capture('Centro de revisión',390,'viewer','Solo consulta','El rol de consulta carece de confirmación de existencias.');

  await go(entry('platform','plataforma'));await title('Administración de plataforma');
  await measure('platform','Inspeccionar el estado de una empresa',[
    ()=>route('inicio','Administración de plataforma'),()=>route('plataforma','Administración de plataforma'),
  ],()=>until(()=>evaluate("document.querySelector('main').textContent.includes('Empresas administradas')")));

  // Start from the public landing, then share one synthetic session across the complete commercial journey.
  const guard = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.pathname.startsWith('/demo')) {
      if (!sessionStorage.getItem('rastro-private-fixture-seeded')) {
        localStorage.setItem('sb-fixture-private-auth-token', 'privado-fixture');
        sessionStorage.setItem('rastro-private-fixture-seeded', '1');
      }
      globalThis.supabase = { createClient() { throw Error('La demo intentó abrir un cliente real'); } };
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, ...args) {
        if (/^rastro-(scan-v1|catalog-outbox)/.test(name)) throw Error('La demo intentó abrir un almacén operativo');
        return open.call(this, name, ...args);
      };
    }` });
  const reload = async heading => {
    const started = await evaluate('performance.timeOrigin');
    await send('Page.reload');
    await until(()=>evaluate(`performance.timeOrigin!==${started}`));
    await title(heading);
  };
  await go('/');
  await until(()=>seen('.hero .button[href^="/demo"]'));
  await click('.hero .button[href^="/demo"]');
  await title('Resumen de inventario');
  const beforeReset = await evaluate('performance.timeOrigin');
  await click('#demo-guide');
  await click('#demo-reset');
  await tap('Restablecer');
  await until(()=>evaluate(`performance.timeOrigin!==${beforeReset}`));
  await title('Resumen de inventario');
  const beforeCapture = await dashboardPairs();
  const beforeCounts = await evaluate("[...document.querySelectorAll('.chart-lines span')].map(node=>Number(node.textContent))");
  assert.ok(beforeCounts[0] <= 4, 'Escala legible en actividad de muestra');
  await measure('admin','Recorrido comercial con recarga y una sola entrada',[
    ()=>click('.dashboard .page-actions a[href^="/demo/escaner"]'),
    async()=>{await title('Escáner');await tap('Usar foto de muestra');},
    ()=>tap('Procesar fotos'),
    async()=>{await tap('Revisar captura actual');await title('Revisión de captura');},
    ()=>reload('Revisión de captura'),
    async()=>{
      await until(()=>seen('#scan-review-style'));
      await evaluate(`{const input=document.querySelector('.scan-check input');if(input){input.checked=true;input.dispatchEvent(new Event('change'));}}`);
      await tap('Validar lectura');
      await until(()=>evaluate("document.querySelector('#scan-queue-ready')?.textContent.includes('(1)')"));
      await click('#scan-queue-ready');
    },
    ()=>tap('Confirmar pares'),()=>tap('Confirmar pares'),
  ],async()=>{
    await until(()=>evaluate("document.querySelector('.scan-feedback')?.textContent.includes('Existencia confirmada.')"));
    await click('#scan-queue-history');
    await until(()=>evaluate("document.querySelector('.scan-detail')?.textContent.includes('Recibo de muestra')"));
  });
  await reload('Revisión de captura');
  await until(()=>evaluate("document.querySelector('.scan-detail')?.textContent.includes('Recibo de muestra')"));
  assert.equal(await dashboardPairs(),beforeCapture+1);
  await capture('Inicio',390,'admin','Después de recargar','Existencia y gráfica coinciden con el movimiento confirmado.');
  await click('.dashboard .page-actions a[href^="/demo/inventario"]');
  await title('Inventario');
  await set('#inventory-query','COS901');
  await until(()=>seen('.inventory-card #inventory-select-cos901-negro'));
  await evaluate("document.querySelector('#inventory-select-cos901-negro').closest('.inventory-card').querySelector('.inventory-open-product').click()");
  await title('COS901');
  await until(()=>evaluate("document.querySelector('.branch-stock-total strong')?.textContent==='5'"));
  await tap('Actualizar precio');
  await set('#edit-value','659');
  await tap('Guardar precio');
  await tap('Aplicar precio');
  await until(()=>evaluate("document.querySelector('.product-price strong')?.textContent.includes('659')"));
  await tap('Agregar talla');
  await until(()=>seen('#physical-size'));
  await set('#physical-size','13.5');
  await tap('Agregar talla');
  await until(()=>evaluate("document.querySelector('#toast-root').textContent.includes('existencia cero')"));
  await click('#product-content-locations');
  await tap('Asignar ubicación');
  await until(()=>seen('#physical-shelf'));
  await set('#physical-room','04');
  await set('#physical-zone','Resguardo');
  await set('#physical-shelf','QA-1051');
  await set('#physical-position','Nivel 1');
  await tap('Asignar ubicación');
  await until(()=>evaluate("document.querySelector('.physical-locations')?.textContent.includes('QA-1051')"));
  await route('inventario/cos901-negro/ubicaciones','COS901');
  await reload('COS901');
  await until(()=>evaluate(`document.querySelector('.physical-locations')?.textContent.includes('QA-1051') &&
    document.querySelector('.product-price strong')?.textContent.includes('659')`));
  await tap('Agregar talla');
  await until(()=>seen('#physical-size'));
  await set('#physical-size','13.5');
  await tap('Agregar talla');
  await until(()=>evaluate("document.querySelector('.physical-editor[open]')?.textContent.includes('ya existe')"));
  await click('.physical-editor[open] .overlay-heading button');
  await click('#demo-guide');
  await click('.demo-guide a[href^="/demo/reportes"]');
  await title('Reportes');
  await until(()=>seen('.operations-table tbody tr'));
  await reload('Reportes');
  await until(()=>seen('.operations-table tbody tr'));
  await evaluate(`(() => {
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download !== 'rastro-existencias.csv') return original.call(this);
      HTMLAnchorElement.prototype.click = original;
      fetch(this.href).then(response => response.text()).then(value => { window.commercialCsv = value; });
    };
  })()`);
  await tap('Descargar CSV');
  await until(()=>evaluate("window.commercialCsv?.split(/\\r?\\n/).some(line=>line.includes('COS901')&&line.includes('659'))"));
  await route('movimientos','Movimientos');
  await until(()=>evaluate("[...document.querySelectorAll('.operations-table tbody tr')].some(row=>row.textContent.includes('COS901'))"));
  assert.equal(await dashboardPairs(),beforeCapture+1);
  assert.equal(await evaluate("localStorage.getItem('sb-fixture-private-auth-token')"),'privado-fixture');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: guard.identifier });
  assert.ok(!traffic.some(url=>/\/(api|rest|auth|storage)\//.test(url)));
  assert.ok(!traffic.some(url=>/^https?:\/\/(?!127\.0\.0\.1:)/.test(url)));
  await gallery(screenshotsDir,pictures,{pictures:pictures.length,layoutChecks,measurements,accessibility,keyboard:{skipLink:true,drawerEscape:true,restoreFocus:true},remoteRequests:0,apiRequests:0});
  console.log(JSON.stringify({pictures:pictures.length,layoutChecks:layoutChecks.length,measurements,accessibility:accessibility.length,remoteRequests:0}));
};
