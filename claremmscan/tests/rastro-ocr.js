'use strict';

const assert = require('node:assert/strict');
const ocr = require('../api/ocr.js');

const fixture = { labels: [{ style: 'RI-380', color: 'NEGRO', size: '9.5', quantity: 1 }], raw_text: 'RI-380 NEGRO 9.5' };
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXyoAAAAASUVORK5CYII=';

const scope = { organization: '4cba2b7b-b8d1-48ec-8ed3-22dbceef356a', branch: '72d05bcb-ae0f-45ee-bbb0-a71992f0729b' };
const authorization = 'Bearer fixture.valid.token.example';

async function request(body, headers = {}) {
  const response = { headers:{},setHeader(name,value) { this.headers[name]=value; }, status(value) { this.code = value; this.statusCode = value; return this; }, json(data) { this.data = data; } };
  await ocr({ method: 'POST', body, headers }, response);
  return response;
}

async function run() {
  process.env.GEMINI_API_KEY = 'gemini-fixture';
  process.env.OPENAI_API_KEY = 'openai-fixture';
  process.env.SUPABASE_URL = 'http://127.0.0.1:1';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'publishable-fixture';
  const requests = [];
  let admit = true;
  let fallback = false;
  let emitted = fixture;
  global.fetch = async (url, options) => {
    if (new URL(url).pathname.endsWith('rastro_scan_ocr_admit')) {
      assert.equal(options.headers.Authorization, authorization);
      assert.deepEqual(JSON.parse(options.body), { p_org: scope.organization, p_branch: scope.branch });
      return Response.json(admit);
    }
    requests.push({ url, body: JSON.parse(options.body) });
    if (fallback && url.includes('googleapis')) return Response.json({ error: { code: 404 } }, { status: 404 });
    return Response.json({ output_text: JSON.stringify(emitted) });
  };

  assert.equal((await request({ image })).code, 401);
  assert.equal(requests.length, 0);
  const previous = await request({ image, ...scope }, { authorization });
  assert.equal(previous.data.labels[0].style, 'RI380');
  assert.equal(previous.data.requests, undefined);
  const literal = await request({ image, ...scope, preserveTranscription: true }, { authorization });
  assert.equal(literal.data.labels[0].style, 'RI-380');
  assert.equal(literal.data.labels[0].size, '9.5');
  assert.deepEqual(literal.data.requests, { gemini: 1, openai: 0 });
  assert.match(requests[1].body.input[0].text, /ceros iniciales/);
  assert.equal(requests[1].body.response_format.schema.properties.labels.maxItems, undefined);
  fallback = true;
  const alternative = await request({ image, ...scope, preserveTranscription: true }, { authorization });
  assert.equal(alternative.data.provider, 'openai');
  assert.equal(alternative.data.labels[0].style, 'RI-380');
  assert.deepEqual(alternative.data.requests, { gemini: 1, openai: 1 });
  assert.match(requests[3].body.instructions, /ceros iniciales/);
  assert.equal((await request({ image: 'malformada' })).code, 400);
  assert.equal((await request({image:'data:image/png;base64,AA==',...scope},{authorization})).code,400);
  assert.equal((await request({ image, ...scope, preserveTranscription: true })).code, 401);
  admit = false;
  assert.equal((await request({ image, ...scope, preserveTranscription: true }, { authorization })).code, 429);
  assert.equal(requests.length, 4, 'Solicitudes denegadas no deben iniciar proveedores.');
  admit = true;
  const legacyAuthenticated = await request({ image, ...scope }, { authorization });
  assert.equal(legacyAuthenticated.code, 200);
  assert.equal(legacyAuthenticated.data.labels[0].style, 'RI380');
  process.env.RASTRO_SAAS_ENABLED='1';
  const saasDenied=await request({image});
  assert.equal(saasDenied.code,401);
  assert.match(saasDenied.headers['X-Request-Id'],/^[a-f0-9-]{36}$/);
  assert.equal(saasDenied.headers['Cache-Control'],'no-store');
  assert.equal((await request({image,organization:'no-válida',branch:scope.branch},{authorization})).code,400);
  Object.assign(process.env, { RASTRO_ENVIRONMENT: 'pilot', VERCEL_ENV: 'production',
    SUPABASE_URL: 'https://pilot.example.test', RASTRO_PILOT_SUPABASE_HOST: 'pilot.example.test',
    RASTRO_PILOT_ORGANIZATION_ID: scope.organization, RASTRO_PILOT_SCHEMA_READY: '0' });
  assert.equal((await request({image,...scope,preserveTranscription:true},{authorization})).code,200);
  assert.equal((await request({image,...scope,preserveTranscription:true})).code,401);
  assert.equal((await request({image,...scope,organization:scope.branch,preserveTranscription:true},{authorization})).code,403);
  process.env.RASTRO_PILOT_SCAN_DRAFTS='0';
  assert.equal((await request({image,...scope,preserveTranscription:true},{authorization})).code,503);
  process.env.RASTRO_PILOT_SCAN_DRAFTS='1';
  emitted = { ...fixture, labels: Array(41).fill(fixture.labels[0]) };
  assert.equal((await request({image,...scope,preserveTranscription:true},{authorization})).data.labels.length,40);
  const lines = [];
  const write = process.stdout.write;
  const diagnostics = process.env.RASTRO_DIAGNOSTICS;
  try {
    process.env.RASTRO_DIAGNOSTICS = '1';
    process.stdout.write = value => { lines.push(JSON.parse(value)); return true; };
    const response = await request({image,...scope,preserveTranscription:true},{authorization});
    assert.equal(response.code,200);
    assert.deepEqual(lines.map(line=>line.event),['ocr.provider','ocr.provider','http.response']);
    assert.ok(lines.every(line=>line.id===response.headers['X-Request-Id']));
    assert.deepEqual(Object.keys(lines[0]).sort(),['event','id','ms','outcome','provider']);
    assert.deepEqual(Object.keys(lines[2]).sort(),['endpoint','event','id','ms','rssBytes','status']);
  } finally {
    process.stdout.write = write;
    if (diagnostics === undefined) delete process.env.RASTRO_DIAGNOSTICS;
    else process.env.RASTRO_DIAGNOSTICS = diagnostics;
  }
  console.log('OCR · contratos anterior y literal, Gemini, OpenAI, conteo de intentos y validación, con proveedores simulados.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
