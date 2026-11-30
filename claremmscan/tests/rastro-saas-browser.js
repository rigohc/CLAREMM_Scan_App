'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');

module.exports=async ({send,evaluate,go,until,viewport,screenshotsDir,fixture,sdk})=>{
  const entry='/v2/?saas-pilot=1';
  const authKey='sb-'+new URL(fixture.url).hostname.split('.')[0]+'-auth-token';
  const inject=session=>send('Page.addScriptToEvaluateOnNewDocument',{source:sdk+
    '\nif(location.search.includes("saas-pilot=1"))localStorage.setItem('+JSON.stringify(authKey)+','+
    JSON.stringify(JSON.stringify(session))+');'});
  const contains=(selector,value)=>evaluate('document.querySelector('+JSON.stringify(selector)+')?.textContent.includes('+JSON.stringify(value)+')');
  const select=id=>evaluate(`{const picker=document.getElementById('tenant-picker');picker.value=${JSON.stringify(id)};picker.dispatchEvent(new Event('change'));}`);
  const seen=id=>evaluate('document.getElementById("tenant-picker")?.value==='+JSON.stringify(id));
  const screen=async (width,name)=>{
    await viewport(width);
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Vista desborda a '+width);
    if (name) {
      const {data}=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});
      await fs.writeFile(path.join(screenshotsDir,name),Buffer.from(data,'base64'));
    }
  };
  const offline=value=>send('Network.emulateNetworkConditions',{offline:value,latency:0,downloadThroughput:value?0:-1,uploadThroughput:value?0:-1});
  if(fixture.scoped){
    const hook=await inject(fixture.session);
    try {
      await go(entry+'#/inventario');
      await until(()=>contains('main','Existencias de la sucursal'));
      await until(()=>contains('main','000034'));
      assert.equal(await evaluate('Boolean(document.querySelector("#active-branch option[value=all]"))'),false);
      await screen(375,'rc-inventario-sucursal-mobile.png');
      await evaluate("location.hash='#/escaner'");
      await until(()=>contains('main','Captura manual'));
      await screen(768,'rc-escaner-sucursal-tablet.png');
      await evaluate("location.hash='#/etiquetas'");
      await until(()=>contains('main','Etiquetas'));
      assert.ok(!(await contains('main','Esta membresía usa el inventario acotado')));
      await evaluate("location.hash='#/movimientos'");
      await until(()=>contains('main','000034'));
      await screen(1440,'rc-movimientos-sucursal-desktop.png');
      console.log(JSON.stringify({browser:'inventario, escáner, etiquetas y movimientos por sucursal',widths:[375,768,1440]}));
    } finally { await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:hook.identifier}); }
    return;
  }
  const run=async()=>{
    let hook=await inject(fixture.session);
    await go(entry+'#/configuracion');
    await until(()=>seen(fixture.org));
    await until(()=>contains('main','Perfil empresarial'));
    await screen(1440,'rastro-empresa-desktop.png');
    await select(fixture.other);
    await until(()=>seen(fixture.other));
    await until(()=>contains('main','Depósito B · MXN'));
    assert.ok(!(await contains('main','Alta autorizada')));
    await select(fixture.org);
    await until(()=>seen(fixture.org));
    await until(()=>contains('main','Almacén Atlas · USD'));
    await evaluate("location.hash='#/trabajos'");
    await until(()=>contains('main','Confirmación de existencias'));
    await screen(320);
    await screen(375,'rastro-trabajos-mobile.png');
    await screen(414);
    await until(()=>evaluate('Boolean(navigator.serviceWorker.controller)'));
    await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:hook.identifier});
    await evaluate('localStorage.setItem('+JSON.stringify(authKey)+', JSON.stringify({user:{id:"otra-cuenta-local"},expires_at:Math.floor(Date.now()/1000)+3600}))');
    await offline(true);
    await send('Page.reload');
    await until(()=>contains('main','Inicia sesión en el piloto SaaS'));
    assert.ok(!(await contains('main','Confirmación de existencias')));
    await offline(false);

    hook=await inject(fixture.platform);
    await go(entry+'&actor=platform#/plataforma');
    await until(()=>contains('main','Empresas administradas'));
    await until(()=>contains('main','Almacén Atlas'));
    assert.ok(!(await contains('main','000034')));
    await screen(768,'rastro-plataforma-tablet.png');
    await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:hook.identifier});
    console.log(JSON.stringify({browser:'empresa, cambio de alcance, datos offline aislados, trabajos y plataforma',widths:[320,375,414,768,1440]}));
  };
  try { await run(); } catch(error) {
    error.details=await evaluate('({route:location.hash,main:document.querySelector("main")?.innerText.slice(0,380)})');
    throw error;
  }
};
