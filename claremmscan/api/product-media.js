'use strict';

const { createHash } = require('node:crypto');
const { inflateSync } = require('node:zlib');
const { observeResponse } = require('../lib/http-diagnostics.js');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const variantLimits = { original: [30000000, 50000000], detail: [2000000, 1600],
  small: [400000, 640], thumbnail: [102400, 256], export: [102400, 1024] };
const extension = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/heic': 'heic', 'image/heif': 'heif', 'image/bmp': 'bmp', 'image/tiff': 'tiff', 'image/x-icon': 'ico',
};

function issue(code, message, status) {
  return Object.assign(Error(message), { code, status });
}

// Los PNG generados por canvas usan filas sin entrelazado. Comprueba el flujo antes de habilitar SAZ.
function validSazPng(data, { width, height }) {
  const depth = data[24];
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[data[25]];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || data[26] || data[27] || data[28]) return false;
  const rowBytes = 1 + Math.ceil(width * channels * depth / 8);
  const expected = rowBytes * height;
  const imageData = [];
  for (let offset = 8; offset + 12 <= data.length;) {
    const size = data.readUInt32BE(offset);
    const next = offset + 12 + size;
    if (next > data.length) return false;
    const type = data.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') imageData.push(data.subarray(offset + 8, next - 4));
    if (type === 'IEND' && next !== data.length) return false;
    offset = next;
  }
  try {
    const pixels = inflateSync(Buffer.concat(imageData), { maxOutputLength: expected });
    if (pixels.length !== expected) return false;
    for (let offset = 0; offset < expected; offset += rowBytes) {
      if (pixels[offset] > 4) return false;
    }
    return true;
  } catch { return false; }
}

async function verifyVariant({ organization, product, id, fileName, getObject }, kind, variant) {
  const [maximum, maxSide] = variantLimits[kind];
  const { path, mime, bytes, width, height, sha256 } = variant || {};
  const permittedMime = kind === 'original' ? Object.hasOwn(extension, mime)
    : kind === 'export' ? mime === 'image/png' : ['image/jpeg', 'image/webp'].includes(mime);
  const validNumber = (value, cap) => Number.isSafeInteger(value) && value > 0 && value <= cap;
  if (!permittedMime || !validNumber(bytes, maximum) || !validNumber(width, maxSide) || !validNumber(height, maxSide)
    || width * height > 50000000 || !/^[a-f0-9]{64}$/.test(sha256 || '')) {
    throw issue('validation', 'Los datos de la variante son inválidos.', 422);
  }
  const bucket = kind === 'export' ? 'product-images' : 'product-media';
  const expected = kind === 'export' ? `${organization}/products/media/${product}/${id}/${sha256}/${fileName}`
    : `${organization}/media/${product}/photos/${id}/${sha256}/${kind}.${extension[mime]}`;
  if (path !== expected) throw issue('validation', 'Ruta de fotografía fuera de alcance.', 422);
  const response = await getObject(bucket, expected);
  if (!response.ok || !response.body) throw issue('upload', 'Una variante todavía no está disponible.', 409);
  const hash = createHash('sha256');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > bytes) throw issue('validation', 'El tamaño de la variante no coincide.', 422);
      hash.update(value);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const data = Buffer.concat(chunks, total);
  const { rasterMime, rasterSize } = await import('../lib/raster-format.mjs');
  if (total !== bytes || hash.digest('hex') !== sha256 || rasterMime(data) !== mime) {
    throw issue('validation', 'El contenido de la variante no coincide con la fotografía.', 422);
  }
  const measured = rasterSize(data, mime);
  // El original puede llevar orientación EXIF y tener ancho/alto intercambiados.
  if (kind !== 'original' && !(measured?.width === width && measured?.height === height) ||
    kind === 'original' && measured && !(measured.width === width && measured.height === height ||
      measured.width === height && measured.height === width) ||
    kind === 'original' && ['image/png', 'image/jpeg', 'image/webp'].includes(mime) && !measured) {
    throw issue('validation', 'La estructura o resolución del archivo es inválida.', 422);
  }
  if (kind === 'export' && !validSazPng(data, measured)) throw issue('validation', 'El PNG para SAZ está dañado.', 422);
}

module.exports = observeResponse('product-media', async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ code: 'method_not_allowed' });
  }
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const publishable = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  const service = process.env.RASTRO_MEDIA_SUPABASE_KEY;
  if (!url || !publishable || !service) return res.status(503).json({ code: 'save', message: 'La verificación de medios no está configurada.' });
  const token = req.headers?.authorization;
  if (typeof token !== 'string' || !/^Bearer [A-Za-z0-9_.-]{20,4096}$/.test(token)) return res.status(401).json({ code: 'session' });
  try {
    let body = req.body;
    if (typeof body === 'string') {
      if (body.length > 50000) throw issue('validation', 'Comando de fotografía inválido.', 422);
      try { body = JSON.parse(body); }
      catch { throw issue('validation', 'Comando de fotografía inválido.', 422); }
    }
    const { organization, command } = body || {};
    const product = command?.productId;
    if (![organization, product, command?.eventId].every(value => uuid.test(value || '')) ||
        !Array.isArray(command.photos) || command.photos.length > 24 || command.confirmed !== true ||
        JSON.stringify(body).length > 50000) throw issue('validation', 'Comando de fotografía inválido.', 422);
    const userHeaders = { apikey: publishable, Authorization: token };
    const serviceHeaders = service.startsWith('sb_secret_')
      ? { apikey: service } : { apikey: service, Authorization: 'Bearer ' + service };
    const signal = AbortSignal.timeout(50_000);
    const rpc = async (name, args, headers = userHeaders) => {
      const response = await fetch(url + '/rest/v1/rpc/' + name, { method: 'POST', signal,
        headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
      const data = await response.json();
      if (!response.ok) {
        const mapped = {
          '23505': ['duplicate', 'La operación ya tiene otro resultado.', 409],
          '40001': ['conflict', 'La galería cambió.', 409],
          '42501': ['permission', 'Tu cuenta no tiene acceso a la galería.', 403],
          '22023': ['validation', 'La galería contiene datos inválidos.', 422],
          '55000': ['upload', 'Una variante todavía no está disponible.', 409],
        };
        throw issue(...(mapped[data?.code] || ['save', 'No se pudo guardar la galería.', 503]));
      }
      return data;
    };
    const result = await fetch(url + '/auth/v1/user', { headers: userHeaders, signal });
    const { id: actor } = await result.json();
    if (!result.ok || !uuid.test(actor || '')) throw issue('session', 'Vuelve a iniciar sesión para sincronizar.', 401);
    const gallery = await rpc('rastro_product_media_gallery', { p_org: organization, p_product: product });
    if (!gallery.editable) throw issue('permission', 'Se requiere permiso de edición de catálogo.', 403);
    const saved = await rpc('rastro_product_media_receipt', { p_org: organization, p_event: command.eventId });
    const commit = () => rpc('rastro_apply_media_command', { p_org: organization, p_actor: actor, p_command: command }, serviceHeaders);
    if (saved) return res.status(200).json(await commit());
    if (gallery.revision !== command.revision || gallery.image !== command.image) throw issue('conflict', 'La galería cambió.', 409);
    const fresh = command.photos.filter(photo => photo?.variants);
    if (fresh.length > 3) throw issue('validation', 'Guarda hasta tres fotos nuevas por operación.', 422);
    const getObject = (bucket, path) => fetch(url + '/storage/v1/object/authenticated/' + bucket +
      '/' + path.split('/').map(encodeURIComponent).join('/'), { headers: serviceHeaders, signal, redirect: 'error' });
    for (const { id, variants } of fresh) {
      if (!uuid.test(id || '') || Object.keys(variants).length !== 5) throw issue('validation', 'Variantes incompletas.', 422);
      for (const kind of Object.keys(variantLimits)) await verifyVariant({ organization, product, id,
        fileName: gallery.fileName, getObject }, kind, variants[kind]);
    }
    return res.status(200).json(await commit());
  } catch (error) {
    return res.status(error.status || 503).json({ code: error.status ? error.code : 'save', message: error.status
      ? error.message : 'No se pudo verificar la fotografía. Vuelve a intentar.' });
  }
});
module.exports.verifyVariant = verifyVariant;
