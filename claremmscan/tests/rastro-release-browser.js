'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function testRelease({ send, evaluate, go, click, until, site, root, profile, stubSupabase, initialTarget, serve }) {
  const { rastroBuild } = await import('../build-rastro.mjs');
  const a = { output: path.join(profile, 'release-a'), failed: 0 };
  const b = { output: path.join(profile, 'release-b'), failed: 0 };
  const sourceB = path.join(profile, 'source-b');
  await fs.mkdir(sourceB);
  for (const entry of ['app', 'rastro', 'v2', 'saz-catalog', 'lib', 'index.html', 'manifest.webmanifest',
    'robots.txt', 'inventory-search.js', 'saz-prep-excel.js', 'saz-reconcile.js', 'saz-catalog.js', 'sw.js']) {
    await fs.cp(path.join(root, entry), path.join(sourceB, entry), { recursive: true });
  }
  const bMessage = path.join(sourceB, 'app/release-updates.mjs');
  await fs.writeFile(bMessage, (await fs.readFile(bMessage, 'utf8')).replace(/h\('h2', \{\}, 'Versión[^']*'\)/, "h('h2', {}, 'Versión de Rastro · prueba B')"));
  const versionA = (await rastroBuild({ root, output: a.output })).version.release;
  const versionB = (await rastroBuild({ root: sourceB, output: b.output })).version.release;
  const asset = (release, file) => '/rastro-assets/' + release + '/app/' + file;
  assert.notEqual(versionA, versionB);
  assert.deepEqual((await rastroBuild({ root })).version.release, versionA);
  serve(a);
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + stubSupabase.toString() + ')("release-user"); sessionStorage.setItem("rastro-test-loads",Number(sessionStorage.getItem("rastro-test-loads")||0)+1);',
  });
  await go('/');
  const obsolete = 'rastro-shell-release-' + 'f'.repeat(32);
  await evaluate('Promise.all(["cache-independiente","rastro-shell-26",' + JSON.stringify(obsolete) +
    '].map(name=>caches.open(name))).then(()=>true)');
  await go('/app/configuracion');
  const checkRelease = (evaluateOn, id) => evaluateOn('document.querySelector("meta[name=rastro-release]")?.content===' + JSON.stringify(id));
  await until(() => checkRelease(evaluate, versionA));
  await until(() => evaluate("navigator.serviceWorker.controller && document.body.textContent.includes('Cuenta de pruebas')"));
  await evaluate(`(async () => {
    localStorage.setItem('rastro-test-session', 'session-a');
    const { openScanStore } = await import(${JSON.stringify(asset(versionA, 'scan-store.mjs'))});
    const store = await openScanStore('test-company', 'release-user');
    await store.write(['captures','evidence','runs'], async tx => {
      await tx.put('captures',{id:'release-draft',state:'review',reading:{style:'000034',size:'22.5'}});
      await tx.put('captures',{id:'release-receipt',state:'confirmed',receipt:{movement_id:'once'}});
      await tx.put('evidence',{id:'release-photo',blob:new Blob(['photo'],{type:'image/png'})});
      await tx.put('runs',{id:'release-run',name:'21–26',state:'draft'});
    });
    store.close();
    const { catalogOutbox } = await import(${JSON.stringify(asset(versionA, 'catalog-outbox.mjs'))});
    const outbox = catalogOutbox({organization:{id:'test-company'},user:{id:'release-user'}});
    await outbox.keep({eventId:'release-price',kind:'price',value:399,records:[{id:'demo'}]},'n');
    await outbox.keep({eventId:'release-gallery',kind:'gallery',revision:2,records:[{id:'demo'}],
      photos:[{id:'gallery-test',roles:['base','export']}]},'n',
      {'gallery-test':{original:new Blob(['original'],{type:'image/jpeg'}),thumbnail:{blob:new Blob(['thumbnail'],{type:'image/webp'})}}});
    await catalogOutbox({organization:{id:'test-company'},user:{id:'physical-owner'}}).keep(
      {eventId:'release-physical',kind:'physical',op:'assign',branch:'n',revision:'fixture',
        records:[{id:'demo'}],place:{room:'01',zone:'Piso',shelf:'F-07'}},'n');
    const branch = document.querySelector('#active-branch');
    branch.value='n';
    branch.dispatchEvent(new Event('change'));
    location.hash='#/inventario';
  })()`);
  await until(() => evaluate("document.querySelector('.inventory-open-product')"));
  await click('#inventory-open-filters');
  await evaluate("document.querySelector('#inventory-filter-color').value='borrador sin aplicar'");
  const before = Number(await evaluate("sessionStorage.getItem('rastro-test-loads')"));

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const other = (method, params) => send(method, params, sessionId);
  const otherEvaluate = async expression => {
    const { result, exceptionDetails } = await other('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const network = (session, offline) => session('Network.emulateNetworkConditions', {
    offline, latency: 0, downloadThroughput: offline ? 0 : -1, uploadThroughput: offline ? 0 : -1,
  });
  await other('Page.enable');
  await other('Network.enable');
  await other('Page.navigate', { url: site + '/demo/configuracion' });
  await until(() => checkRelease(otherEvaluate, versionA));
  await until(() => otherEvaluate("navigator.serviceWorker.controller && document.querySelector('.release-status')"));
  await send('Target.activateTarget', { targetId });

  b.blockedAsset = asset(versionB, 'inventory.css');
  serve(b);
  await otherEvaluate("window.dispatchEvent(new Event('online'))");
  await until(() => b.failed > 0);
  assert.ok(await checkRelease(otherEvaluate, versionA));
  await network(other, true);
  await other('Page.navigate', { url: site + '/demo/configuracion' });
  try {
    await until(() => otherEvaluate("!navigator.onLine && document.querySelector('.release-status')?.textContent.includes('Sin conexión')"));
  } catch (error) {
    const snapshot = await otherEvaluate("({href:location.href,online:navigator.onLine,status:document.querySelector('.release-status')?.textContent,body:document.body?.innerText.slice(0,220),failed:performance.getEntriesByType('resource').filter(r=>r.responseStatus>=400).map(r=>[r.name,r.responseStatus])})");
    throw Error('Apertura offline durante actualización: ' + JSON.stringify(snapshot), { cause: error });
  }
  assert.ok(await checkRelease(otherEvaluate, versionA));
  b.blockedAsset = null;
  await otherEvaluate(`(async () => {
    const { protectReleaseWork } = await import(${JSON.stringify(asset(versionA, 'release-work.mjs'))});
    void protectReleaseWork(() => new Promise(resolve => { window.finishFixtureOperation = resolve; }));
  })()`);
  await network(other, false);
  await otherEvaluate("window.dispatchEvent(new Event('online'))");
  await until(() => otherEvaluate("document.querySelector('.release-status')?.textContent.includes('Nueva versión lista')"));
  assert.ok(await checkRelease(otherEvaluate, versionA));
  await otherEvaluate('window.finishFixtureOperation()');
  await until(() => checkRelease(otherEvaluate, versionB), 25000);
  await until(() => otherEvaluate("document.body.textContent.includes('Versión de Rastro · prueba B')"));

  assert.ok(await checkRelease(evaluate, versionA));
  assert.equal(await evaluate("document.querySelector('#inventory-filter-color')?.value"), 'borrador sin aplicar');
  assert.ok(await evaluate('fetch(' + JSON.stringify(asset(versionA, 'labels-worker.mjs')) + ').then(response=>response.ok)'));
  await send('Target.activateTarget', { targetId: initialTarget });
  await click('dialog .overlay-heading button');
  await until(() => checkRelease(evaluate, versionB), 25000);
  await until(() => evaluate("document.querySelector('#inventory-branch')?.value==='n' && document.body.textContent.includes('Cuenta de pruebas')"));
  assert.equal(Number(await evaluate("sessionStorage.getItem('rastro-test-loads')")), before + 1);
  const preserved = await evaluate(`(async () => {
    const { openScanStore } = await import(${JSON.stringify(asset(versionB, 'scan-store.mjs'))});
    const store = await openScanStore('test-company', 'release-user');
    const tuple = await store.read(['captures','evidence','runs'], async tx => [
      (await tx.get('captures','release-draft')).reading.style,
      (await tx.get('captures','release-receipt')).receipt.movement_id,
      (await tx.get('evidence','release-photo')).blob,
      (await tx.get('runs','release-run')).name,
    ]);
    store.close();
    tuple[2] = await tuple[2].text();
    const { catalogOutbox } = await import(${JSON.stringify(asset(versionB, 'catalog-outbox.mjs'))});
    const pending = await catalogOutbox({organization:{id:'test-company'},user:{id:'release-user'}}).list();
    const media = pending.find(row => row.intent.kind === 'gallery');
    const price = pending.find(row => row.intent.kind === 'price');
    const [placement] = await catalogOutbox({organization:{id:'test-company'},user:{id:'physical-owner'}}).list();
    return [...tuple, placement.intent.place.shelf, placement.intent.branch, placement.intent.revision, pending.length, price.intent.eventId, price.intent.value, localStorage.getItem('rastro-test-session'),
      media.intent.eventId, media.intent.photos[0].roles, media.intent.revision, await media.media['gallery-test'].original.text(),
      await media.media['gallery-test'].thumbnail.blob.text()];
  })()`);
  assert.deepEqual(preserved, ['000034', 'once', 'photo', '21–26', 'F-07', 'n', 'fixture', 2, 'release-price', 399, 'session-a', 'release-gallery', ['base', 'export'], 2, 'original', 'thumbnail']);
  await until(() => evaluate('caches.keys().then(keys=>!keys.includes(' + JSON.stringify(obsolete) + '))'));
  assert.ok(await evaluate('caches.keys().then(keys=>keys.includes("cache-independiente")&&keys.includes("rastro-shell-26")&&keys.includes(' +
    JSON.stringify('rastro-shell-release-' + versionA) + '))'));
  await send('Target.closeTarget', { targetId });
  await network(send, true);
  await go('/demo/configuracion');
  await until(() => evaluate("!navigator.onLine && document.querySelector('.release-status')?.textContent.includes('Sin conexión')"));
  assert.ok(await checkRelease(evaluate, versionB));
  await network(send, false);
  const { installabilityErrors } = await send('Page.getInstallabilityErrors');
  assert.deepEqual(installabilityErrors, []);
  console.log(JSON.stringify({ automaticRelease: { interruptedInstall: true, tabs: 2, heldDraft: true, heldOperation: true,
    reloads: 1, preserved: true, opensOffline: true, installable: true, cleanedOwnedCache: true } }));
};
