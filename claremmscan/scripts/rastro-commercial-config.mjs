import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  root: { type: 'string' }, origin: { type: 'string' }, contact: { type: 'string' }, index: { type: 'boolean' },
} });
if (!values.root) throw Error('Indica --root con la ruta a una copia exportada de claremmscan.');
const root = await realpath(values.root);
const source = await realpath(fileURLToPath(new URL('../', import.meta.url)));
if (root === source) throw Error('Usa una copia de claremmscan para preparar un artefacto comercial.');

const origin = values.origin && new URL(values.origin);
if (origin && (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' ||
    origin.search || origin.hash || origin.port)) throw Error('Usa un origen HTTPS sin ruta, credenciales ni puerto.');
if (values.index && !origin) throw Error('Para activar indexación indica --origin.');
const contact = values.contact;
if (contact && !/^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(contact)) throw Error('El correo comercial no es válido.');

const landing = join(root, 'rastro/index.html');
let html = await readFile(landing, 'utf8');
const marker = '<!-- commercial metadata -->';
const robots = '<meta name="robots" content="noindex, nofollow">';
if (!html.includes(marker) || !html.includes(robots)) throw Error('Usa una copia sin configurar de la landing.');
const robotsPath = join(root, 'robots.txt');
const rules = await readFile(robotsPath, 'utf8');
const privateApp = await readFile(join(root, 'v2/index.html'), 'utf8');
if (!privateApp.includes(robots)) throw Error('El artefacto debe conservar noindex en Rastro V2.');

if (origin) {
  const canonical = new URL('/rastro/', origin).href;
  const image = new URL('/rastro/media/inicio.webp', origin).href;
  const metadata = [
    ...(values.index ? [`<link rel="canonical" href="${canonical}">`] : []),
    `<meta property="og:url" content="${canonical}">`,
    `<meta property="og:image" content="${image}">`,
    '<meta property="og:image:width" content="1440">',
    '<meta property="og:image:height" content="945">',
    '<meta property="og:image:alt" content="Panel de Rastro con un inventario de demostración">',
  ];
  html = html.replace(marker, metadata.join('\n  '));
  if (values.index) {
    html = html.replace(robots, '<meta name="robots" content="index, follow">');
    const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${canonical}</loc></url></urlset>\n`;
    await writeFile(join(root, 'rastro/sitemap.xml'), sitemap);
    await writeFile(robotsPath, rules.trimEnd() + '\n\nSitemap: ' + new URL('/rastro/sitemap.xml', origin).href + '\n');
  }
}
if (contact) {
  const mailto = 'mailto:' + contact + '?subject=' + encodeURIComponent('Demostración de Rastro');
  html = html.replace(/<!-- commercial contact -->[\s\S]+?<!-- commercial contact end -->/,
    `<p>Escríbenos con el giro de tu negocio y los flujos que quieres probar. Se abrirá tu aplicación de correo.</p>
          <a class="button button-solid" href="${mailto}">Abrir correo comercial</a>`);
}
await writeFile(landing, html);
console.log(values.index ? 'Artefacto comercial con indexación habilitada.' : 'Artefacto comercial de previsualización con noindex.');
