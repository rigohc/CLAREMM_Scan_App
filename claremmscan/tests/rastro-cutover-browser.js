'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async ({ send, evaluate, go, until, viewport, screenshotsDir, traffic, sdk, fixture }) => {
  const heading = title => until(() => evaluate('document.querySelector("h1")?.textContent === '+JSON.stringify(title)));
  const owner = fixture?.login?.id || 'actor-prueba';
  const original = 'claremmscan-relational-captures-v1:' + owner + ':antes-del-corte';
  const unrelated = 'claremmscan-relational-captures-v1:otra-cuenta:objeto';
  const sample = JSON.stringify([{id:'captura-evento-sintetico',row:{estilo:'000034',color:'CAFE',talla:'21.5',cantidad:1}}]);
  const serviceWorker = await fs.readFile(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const cache = serviceWorker.match(/const CACHE = '(rastro-shell-(\d+))'/);
  assert.ok(cache, 'El service worker debe declarar la versión de caché.');
  const previousCache = 'rastro-shell-' + (Number(cache[2]) - 1);
  const registrations = () => evaluate("navigator.serviceWorker.getRegistrations().then(items=>items.map(item=>new URL(item.scope).pathname))");
  await viewport(390);
  await go('/');
  await until(() => evaluate("Boolean(document.getElementById('hero-title'))"));
  assert.equal(await evaluate("document.querySelector('link[rel=manifest]').getAttribute('href')"),'/manifest.webmanifest');
  await evaluate(`(async () => {
    localStorage.setItem(${JSON.stringify(original)}, ${JSON.stringify(sample)});
    localStorage.setItem(${JSON.stringify(unrelated)}, '[]');
    for (const key of ['claremmscan-v58-release','rastro-v2-shell-10',${JSON.stringify(previousCache)},'independiente']) await caches.open(key);
    await navigator.serviceWorker.register('/sw.js?fixture=before');
    await navigator.serviceWorker.register('/v2/sw.js?fixture=before');
    await navigator.serviceWorker.ready;
    await new Promise((resolve,reject)=>{
      const request=indexedDB.open('claremmscan-images-v1',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('images');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result;
        const transaction=db.transaction('images','readwrite');
        transaction.objectStore('images').put('evidencia anterior','muestra.jpg');
        transaction.oncomplete=()=>{db.close();resolve();};
        transaction.onerror=()=>reject(transaction.error);
      };
    });
  })()`);
  assert.ok((await registrations()).includes('/v2/'));
  await go('/v2/?demo=1&rol=operator&origen=comercial#/inventario/cos901-negro');
  await heading('COS901');
  assert.equal(await evaluate('location.pathname'),'/demo/inventario/cos901-negro');
  assert.ok(await evaluate("new URLSearchParams(location.search).get('rol')==='operator'"));
  await until(async()=>JSON.stringify(await registrations()) === JSON.stringify(['/']));
  await until(()=>evaluate("navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js')"));
  assert.deepEqual((await evaluate('caches.keys()')).sort(), ['claremmscan-v58-release','independiente',previousCache,cache[1],'rastro-v2-shell-10'].sort());
  assert.equal(await evaluate('localStorage.getItem('+JSON.stringify(original)+')'),sample);
  assert.equal(await evaluate('localStorage.getItem('+JSON.stringify(unrelated)+')'),'[]');
  assert.equal(await evaluate(`new Promise((resolve,reject)=>{
    const request=indexedDB.open('claremmscan-images-v1');
    request.onsuccess=()=>{
      const db=request.result;
      const value=db.transaction('images').objectStore('images').get('muestra.jpg');
      value.onsuccess=()=>{db.close();resolve(value.result);};
      value.onerror=()=>reject(value.error);
    };
    request.onerror=()=>reject(request.error);
  })`),'evidencia anterior');
  const controls = [
    ['inicio','Resumen de inventario'],['escaner','Escáner'],['inventario','Inventario'],['revision','Centro de revisión'],
    ['etiquetas','Etiquetas'],['movimientos','Movimientos'],['integraciones','Integraciones'],['reportes','Reportes'],['configuracion','Configuración'],
  ];
  for (const [route,title] of controls) {
    await go(route==='inicio'?'/demo':'/demo/'+route);
    await heading(title);
    assert.ok(await evaluate("Boolean(document.querySelector('.demo-note'))"));
  }
  assert.ok(!traffic.some(url=>/\/(api|rest|auth|storage)\//.test(url)||/^https?:\/\/(?!127\.0\.0\.1:)/.test(url)));
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await go('/demo/escaner');
  await heading('Escáner');
  assert.equal(await evaluate('navigator.onLine'),false);
  await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await go('/#cloudCard');
  await heading('Iniciar sesión');
  assert.equal(await evaluate('location.pathname'),'/login');
  assert.ok(await evaluate("Boolean(document.querySelector('#login-email'))"));
  const shot = await send('Page.captureScreenshot',{format:'png'});
  await fs.writeFile(path.join(screenshotsDir,'rastro-login-390.png'),Buffer.from(shot.data,'base64'));

  let realLogin = false;
  if (sdk && fixture?.login) {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:sdk});
    await go('/login?scan-cloud=1&next='+encodeURIComponent('/app/configuracion?scan-cloud=1'));
    await heading('Iniciar sesión');
    await until(()=>evaluate("document.querySelector('.login-form button[type=submit]')?.disabled === false"));
    const submit = async password=>{
      await evaluate(`document.querySelector('#login-email').value=${JSON.stringify(fixture.login.email)};
        document.querySelector('#login-password').value=${JSON.stringify(password)};
        document.querySelector('.login-form').requestSubmit();`);
    };
    await submit(fixture.login.password+'-incorrecta');
    await until(()=>evaluate("document.getElementById('login-status').textContent.includes('Revisa tus credenciales')"));
    await submit(fixture.login.password);
    await heading('Configuración');
    await until(()=>evaluate("document.querySelector('#rastro-main').textContent.includes('Descargar capturas pendientes')"));
    assert.equal(await evaluate('localStorage.getItem('+JSON.stringify(original)+')'),sample);
    await evaluate("[...document.querySelectorAll('main button')].find(button=>button.textContent==='Cerrar sesión').click()");
    await heading('Iniciar sesión');
    realLogin = true;
  }
  await go('/platform');
  await heading('Plataforma');
  assert.ok(await evaluate("document.querySelector('#rastro-main').textContent.includes('Inicia sesión en Rastro')"));
  console.log(JSON.stringify({deepLinks:controls.length,legacyAlias:true,offline:true,legacyCachesPreserved:true,
    indexedDBPreserved:true,queuesPreserved:true,realLogin,platformProtected:true}));
};
