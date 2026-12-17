import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rastroBuild } from '../build-rastro.mjs';

const output = await mkdtemp(join(tmpdir(), 'rastro-build-version-'));
const sha = '7'.repeat(40);
process.env.VERCEL_GIT_COMMIT_SHA = sha;

try {
  const built = await rastroBuild({ output });
  const { release } = built.version;
  assert.match(release, /^[a-f0-9]{32}$/);
  const expected = { version: '10.6.1', sha, release };
  assert.deepEqual(built.version, expected);
  assert.deepEqual(JSON.parse(await readFile(join(output, 'version.json'), 'utf8')), expected);

  const prefix = '/rastro-assets/' + release;
  const primary = await readFile(join(output, 'app/index.html'), 'utf8');
  assert.equal(await readFile(join(output, prefix, 'app/index.html'), 'utf8'), primary);
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(primary.includes(`<meta name="rastro-${key}" content="${value}">`), key);
  }
  assert.ok(primary.includes(`src="${prefix}/app/app.mjs"`));

  const worker = await readFile(join(output, 'sw.js'), 'utf8');
  assert.equal(worker, built.serviceWorker);
  const { assets, entry, landing, ...metadata } = JSON.parse(worker.match(/^const BUILD = (.+);$/m)[1]);
  assert.deepEqual(metadata, expected);
  assert.equal(entry, prefix + '/app/index.html');
  assert.equal(landing, prefix + '/index.html');
  assert.ok(assets.includes(entry) && assets.includes(landing));
  for (const asset of assets) {
    assert.ok(asset === '/manifest.webmanifest' || asset.startsWith(prefix + '/'), asset);
    assert.ok((await stat(join(output, asset))).isFile(), asset);
  }

  process.env.VERCEL_GIT_COMMIT_SHA = '8'.repeat(40);
  const next = await rastroBuild();
  assert.notEqual(next.version.release, release);
  assert.equal(next.version.version, expected.version);
  console.log('Rastro 10.6.1 · manifiesto, HTML, Service Worker y assets corresponden a un solo release.');
} finally {
  await rm(output, { recursive: true, force: true });
}
