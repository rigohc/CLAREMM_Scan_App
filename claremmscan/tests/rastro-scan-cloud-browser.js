'use strict';

const assert = require('node:assert/strict');

module.exports = async function cloudBrowser({ send, evaluate, go, click, until, fixture, sdk, viewport, screenshotsDir }) {
  const { url, publishableKey, product, capture, movement, organization, sessionAuthor, sessionPeer } = fixture;
  const entry = '/app/?scan-cloud=1';
  const storageKey = 'sb-' + new URL(url).hostname.split('.')[0] + '-auth-token';
  const auth = session => send('Page.addScriptToEvaluateOnNewDocument', { source: sdk +
    '\nif (location.search.includes("scan-cloud=1")) localStorage.setItem(' + JSON.stringify(storageKey) + ',' +
    JSON.stringify(JSON.stringify(session)) + ');' });
  let injection = await auth(sessionAuthor);

  await go(entry + '#/inventario/' + product);
  await until(() => evaluate("[...document.querySelectorAll('[role=tab]')].some(el=>el.textContent==='Trazabilidad')"));
  await evaluate("[...document.querySelectorAll('[role=tab]')].find(el=>el.textContent==='Trazabilidad').click()");
  const evidenceSelector = '.product-tab-content a[href^="/app/revision/' + capture + '?"]';
  await until(() => evaluate('Boolean(document.querySelector(' + JSON.stringify(evidenceSelector) + '))'));
  assert.ok(await evaluate("document.querySelector('.product-tab-content').textContent.includes('Sin fotografía registrada')"));
  await click(evidenceSelector);
  await until(() => evaluate("document.querySelector('.scan-detail img')?.naturalWidth > 0"));
  await until(() => evaluate("document.querySelector('.scan-detail')?.textContent.includes('Historial de correcciones')"));
  assert.ok(await evaluate("document.querySelector('.trace-metadata').textContent.includes('Recibida por Supabase')"));
  await evaluate("location.hash='#/inventario/" + product + "'");
  await until(() => evaluate("[...document.querySelectorAll('[role=tab]')].some(el=>el.textContent==='Historial')"));
  await evaluate("[...document.querySelectorAll('[role=tab]')].find(el=>el.textContent==='Historial').click()");
  const movementSelector = '.product-tab-content a[href^="/app/revision/movimiento/' + movement + '?"]';
  await until(() => evaluate('Boolean(document.querySelector(' + JSON.stringify(movementSelector) + '))'));
  await click(movementSelector);
  await until(() => evaluate("document.querySelector('.scan-detail img')?.naturalWidth > 0"));
  await evaluate("location.hash='#/revision/movimiento/' + crypto.randomUUID()");
  await until(() => evaluate("document.querySelector('.scan-review-grid')?.textContent.includes('Sin evidencia registrada')"));
  await evaluate("location.hash='#/escaner'");
  await until(() => evaluate("[...document.querySelectorAll('button')].some(el=>el.textContent==='Nueva sesión')"));
  await evaluate("[...document.querySelectorAll('button')].find(el=>el.textContent==='Nueva sesión').click()");
  await evaluate(`{const room=document.querySelector('#scan-new-room');room.value='Recarga 4.1';room.dispatchEvent(new Event('input'))}`);
  const scopePresentAtDisconnect = await evaluate("Boolean(localStorage.getItem('rastro-verified-scan-scope-v1'))");
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await click('.scan-side form button[type=submit]');
  await until(() => evaluate("document.querySelector('#scan-open-camera')?.disabled === false"));
  await evaluate(`(async()=>{
    const canvas=document.createElement('canvas'); canvas.width=160;canvas.height=100;
    const context=canvas.getContext('2d');context.fillStyle='#ece8dc';context.fillRect(0,0,160,100);
    context.fillStyle='#252520';context.font='20px sans-serif';context.fillText('000034 21.5',20,50);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    const files=new DataTransfer();files.items.add(new File([blob],'rastro41-sin-red.png',{type:'image/png'}));
    const input=document.getElementById('scan-file-multi');input.files=files.files;input.dispatchEvent(new Event('change'));
  })()`);
  await until(() => evaluate("document.querySelector('.scan-history')?.textContent.includes('rastro41-sin-red.png')"));
  await evaluate("[...document.querySelectorAll('button')].find(button=>button.textContent==='Leer a mano').click()");
  await evaluate(`{for(const [key,value] of Object.entries({style:'000034',color:'CAFÉ',size:'21.5'})){
    const input=document.getElementById('scan-manual-'+key); input.value=value; input.dispatchEvent(new Event('input'));
  }}`);
  await click('.scan-history form button[type=submit]');
  await until(() => evaluate("document.querySelector('#scan-review-size')?.value==='21.5'"));
  for (const size of ['21.0', '21.5']) {
    await evaluate(`{const input=document.getElementById('scan-review-size');input.value=${JSON.stringify(size)};input.dispatchEvent(new Event('input'));}`);
    await click('.scan-detail form button[type=submit]');
    await until(() => evaluate("document.querySelector('.scan-validation-status')?.textContent.includes('Lectura guardada') && document.querySelector('#scan-review-primary')?.disabled === false"));
  }
  const scopePresentBeforeReload = await evaluate("Boolean(localStorage.getItem('rastro-verified-scan-scope-v1'))");
  await send('Page.reload');
  try {
    await until(() => evaluate("document.querySelector('.scan-list')?.textContent.includes('000034')"));
  } catch (error) {
    error.details = await evaluate(`(()=>{
      const saved=JSON.parse(localStorage.getItem('rastro-verified-scan-scope-v1')||'null');
      const session=JSON.parse(localStorage.getItem(saved?.authStorageKey)||'null');
      return { path:location.pathname, online:navigator.onLine, cachedScope:Boolean(saved), cachedToken:Boolean(session),
        matchingActor:session?.user?.id===saved?.context?.user?.id, expiresIn:Number(session?.expires_at)*1000-Date.now(),
        age:Date.now()-saved?.checkedAt, page:document.querySelector('main')?.innerText.slice(0,380) };
    })()`);
    Object.assign(error.details,{scopePresentAtDisconnect,scopePresentBeforeReload});
    throw error;
  }
  assert.ok(await evaluate("document.querySelector('.scan-feedback').textContent.includes('Sin conexión')"));
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await evaluate("location.hash='#/escaner'");
  await until(() => evaluate("document.querySelector('.scan-history')?.textContent.includes('Evidencia respaldada')"), 25_000);

  const recovered = await evaluate(`(async()=>{
    const {openScanStore}=await import('/app/scan-store.mjs');
    const {createScanCloud,scanCloudSource}=await import('/app/scan-cloud.mjs');
    const {stockIntent}=await import('/app/scan-domain.mjs');
    const cfg=${JSON.stringify({ url, publishableKey, organization })};
    const auth=window.supabase.createClient(cfg.url,cfg.publishableKey);
    const {data:{session}}=await auth.auth.getSession();
    const context={organization:{id:cfg.organization},user:session.user};
    const store=await openScanStore(cfg.organization,session.user.id+'-second-device');
    const source=scanCloudSource(auth,context);
    const cloud=createScanCloud({store,source,context,isOnline:()=>true});
    const before=await store.read(['sessions'],tx=>tx.all('sessions'));
    await cloud.sync();
    const restored=await store.read(['photos'],tx=>tx.all('photos'));
    const found=restored.find(photo=>photo.name==='rastro41-sin-red.png');
    const backed=found && await cloud.evidence(found.id);
    const box=found && (await store.read(['captures'],tx=>tx.all('captures'))).find(capture=>capture.photoId===found.id);
    const edits=box && (await cloud.audit(box.id)).flatMap(entry=>entry.after_data?.offlineEdits || []);
    const request=()=>AbortSignal.timeout(15000);
    const ready=await source.save('captures',box.cloudVersion,{...box.cloudBody,state:'ready',candidate:${JSON.stringify(product)}},request());
    await cloud.sync();
    const local=await store.read(['captures'],tx=>tx.get('captures',box.id));
    const intent=stockIntent(local);
    await store.write(['captures'],tx=>tx.put('captures',{...local,state:'pending',intent}));
    const peer=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const established=await peer.auth.setSession(${JSON.stringify({ access_token: sessionPeer.access_token, refresh_token: sessionPeer.refresh_token })});
    if(established.error)throw established.error;
    const peerSource=scanCloudSource(peer,context);
    await peerSource.save('captures',ready.version,{...ready.body,reading:{...ready.body.reading,size:'21.0'}},request());
    let preserved=false;
    try { await cloud.commit(intent,request()); }
    catch(error) {
      const draft=await store.read(['captures'],tx=>tx.get('captures',box.id));
      preserved=error.code==='40001' && draft.intent.size==='21.5' && draft.cloudConflict.body.reading.size==='21.0';
    }
    await cloud.adopt('captures',box.id);
    const adopted=await store.read(['captures'],tx=>tx.get('captures',box.id));
    const verifiedIntent=stockIntent(adopted);
    const receipt=await cloud.commit(verifiedIntent,request());
    const replay=await cloud.commit(verifiedIntent,request());
    cloud.close();store.close();
    return { empty:before.length===0, backed:backed?.type==='image/jpeg', separateBlob:found?.bytes===0,
      edits:edits?.map(edit=>edit.reading.size), preserved, confirmed:receipt.size==='21.0' && receipt.movement_id===replay.movement_id };
  })()`);
  assert.deepEqual(recovered, { empty: true, backed: true, separateBlob: true, edits: ['21.0', '21.5'], preserved: true, confirmed: true });

  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injection.identifier });
  injection = await auth(sessionPeer);
  // A new query loads a fresh document and applies the peer's authentication fixture.
  const peerEntry = entry + '&operator=peer';
  await go(peerEntry + '#/revision/' + capture);
  await until(() => evaluate("document.querySelector('.scan-detail img')?.naturalWidth > 0"));
  await until(() => evaluate("document.querySelector('.scan-detail')?.textContent.includes('Confirmada')"));
  if (process.env.RASTRO_TEST_LABELS === '1' && fixture.labelSession) await require('./rastro-labels-browser.js')({
    entry: peerEntry, send, evaluate, go, click, until, fixture, viewport, screenshotsDir,
  });
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injection.identifier });
  console.log(JSON.stringify({ cloudBrowser: 'foto capturada y recuperada offline, otro almacén y otro operador, ficha a evidencia privada' }));
};
