'use strict';

const assert = require('node:assert/strict');
const ocr = require('../api/ocr.js');

const fixture = { labels: [{ style: 'RI-380', color: 'NEGRO', size: '9.5', quantity: 1 }], raw_text: 'RI-380 NEGRO 9.5' };
const image = 'data:image/png;base64,AA==';

async function request(body) {
  const response = { setHeader() {}, status(value) { this.code = value; return this; }, json(data) { this.data = data; } };
  await ocr({ method: 'POST', body }, response);
  return response;
}

async function run() {
  process.env.GEMINI_API_KEY = 'gemini-fixture';
  process.env.OPENAI_API_KEY = 'openai-fixture';
  const requests = [];
  let fallback = false;
  global.fetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    if (fallback && url.includes('googleapis')) return Response.json({ error: { code: 404 } }, { status: 404 });
    return Response.json({ output_text: JSON.stringify(fixture) });
  };

  const previous = await request({ image });
  assert.equal(previous.data.labels[0].style, 'RI380');
  assert.equal(previous.data.requests, undefined);
  const literal = await request({ image, preserveTranscription: true });
  assert.equal(literal.data.labels[0].style, 'RI-380');
  assert.equal(literal.data.labels[0].size, '9.5');
  assert.deepEqual(literal.data.requests, { gemini: 1, openai: 0 });
  assert.match(requests[1].body.input[0].text, /ceros iniciales/);
  fallback = true;
  const alternative = await request({ image, preserveTranscription: true });
  assert.equal(alternative.data.provider, 'openai');
  assert.equal(alternative.data.labels[0].style, 'RI-380');
  assert.deepEqual(alternative.data.requests, { gemini: 1, openai: 1 });
  assert.match(requests[3].body.instructions, /ceros iniciales/);
  assert.equal((await request({ image: 'malformada' })).code, 400);
  console.log('OCR · contratos anterior y literal, Gemini, OpenAI, conteo de intentos y validación, con proveedores simulados.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
