import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const source = dirname(fileURLToPath(import.meta.url));
const staticPaths = [
  'app', 'rastro', 'v2', 'saz-catalog', 'lib/corridas-core.js', 'lib/workbook-reader.js', 'lib/raster-format.mjs',
  'index.html', 'manifest.webmanifest', 'robots.txt', 'inventory-search.js',
  'saz-prep-excel.js', 'saz-reconcile.js', 'saz-catalog.js',
];

async function filesAt(root, path, directory = !path.includes('.')) {
  if (!directory) return [[path, await readFile(resolve(root, path))]];
  const entries = await readdir(resolve(root, path), { withFileTypes: true });
  const visible = entries.filter(entry => !entry.name.startsWith('.') && (entry.isDirectory() || entry.isFile()));
  return (await Promise.all(visible.map(entry => filesAt(root, path + '/' + entry.name, entry.isDirectory())))).flat();
}

function commitSha() {
  const supplied = process.env.VERCEL_GIT_COMMIT_SHA;
  if (/^[a-f0-9]{40}$/.test(supplied || '')) return supplied;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return null; }
}

export async function rastroBuild({ root = source, output, development = false } = {}) {
  const files = new Map((await Promise.all(staticPaths.map(path => filesAt(root, path)))).flat());
  const worker = await readFile(resolve(root, 'sw.js'), 'utf8');
  const build = await readFile(resolve(source, 'build-rastro.mjs'));
  const sha = commitSha();
  const hash = createHash('sha256').update(build).update(worker).update(sha || '');
  for (const path of [...files.keys()].sort()) hash.update('\n' + path + '\0').update(files.get(path));
  const release = hash.digest('hex').slice(0, 32);
  const version = { release, sha, version: '10.3.1' };
  const prefix = development ? '' : '/rastro-assets/' + release;
  const assets = [...files.keys()].filter(path => !path.startsWith('v2/') && path !== 'robots.txt' && path !== 'manifest.webmanifest').sort();
  const assetSet = new Set(assets);
  const toVersioned = value => assetSet.has(value.slice(1).split('?')[0]) ? prefix + '/' + value.slice(1).split('?')[0] : value;
  const html = path => {
    const original = files.get(path).toString('utf8');
    const stamped = path === 'app/index.html' && !development
      ? original.replace('<head>', '<head>\n  <meta name="rastro-release" content="' + release + '">\n  <meta name="rastro-sha" content="' +
        (sha || '') + '">\n  <meta name="rastro-version" content="' + version.version + '">')
      : original;
    return stamped.replace(/\b(src|href|srcset)="(\/[^"]+)"/g, (_, attribute, value) => attribute + '="' + toVersioned(value) + '"');
  };
  const paths = ['/manifest.webmanifest', ...assets.map(path => prefix + '/' + path)];
  if (development) paths.push('/inventory-search.js?v=54', '/saz-prep-excel.js?v=56', '/saz-reconcile.js?v=50-estados-saz', '/lib/corridas-core.js?v=53');
  const manifest = { ...version, assets: paths, entry: prefix + '/app/index.html', landing: prefix + '/index.html' };
  const serviceWorker = worker.replace('const BUILD = null;', 'const BUILD = ' + JSON.stringify(manifest) + ';');

  if (output) {
    async function save(path, bytes) {
      const target = resolve(output, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
    for (const [path, bytes] of files) {
      const content = path.endsWith('.html') ? html(path) : bytes;
      await save(path, content);
      if (prefix && assetSet.has(path)) await save(prefix.slice(1) + '/' + path, content);
    }
    await save('version.json', JSON.stringify(version));
    await save('sw.js', serviceWorker);
  }
  return { version, serviceWorker };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { version } = await rastroBuild({ output: resolve(source, 'dist') });
  console.log('Rastro · ' + version.release);
}
