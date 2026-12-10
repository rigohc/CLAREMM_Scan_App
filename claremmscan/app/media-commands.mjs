export const mediaRoles = { base: 'Principal', small: 'Ficha', thumbnail: 'Miniatura', export: 'Exportación SAZ', swatch: 'Muestra de color' };
export const MEDIA_LIMIT = 24;
const formats = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/heic': 'heic', 'image/heif': 'heif', 'image/bmp': 'bmp', 'image/tiff': 'tiff', 'image/x-icon': 'ico',
};

export function assignMediaRole(photos, id, role, enabled = true) {
  return photos.map(photo => ({ ...photo, roles: [...photo.roles.filter(value => value !== role),
    ...(enabled && photo.id === id ? [role] : !enabled && photo.id !== id && photo.roles.includes(role) ? [role] : [])] }));
}

export function exportSelection(photos) {
  return photos.find(photo => photo.roles.includes('export')) || photos.find(photo => photo.roles.includes('base'));
}

export function retireMediaPhoto(photos, id) {
  const remaining = photos.filter(photo => photo.id !== id);
  return remaining.length && !remaining.some(photo => photo.roles.includes('base'))
    ? assignMediaRole(remaining, remaining[0].id, 'base') : remaining;
}

export async function mediaPayload(organization, gallery, photoId, prepared) {
  const product = gallery.identity.id;
  const blobs = { original: { blob: prepared.original, width: prepared.originalWidth, height: prepared.originalHeight },
    detail: prepared.detail, small: prepared.small, thumbnail: prepared.thumbnail, export: prepared.export };
  const metadata = {};
  // Hash one file at a time to keep memory bounded for high resolution originals.
  for (const [kind, { blob, width, height }] of Object.entries(blobs)) {
    const mime = blob.type;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    const path = kind === 'export' ? `${organization}/products/media/${product}/${photoId}/${sha256}/${gallery.fileName}`
      : `${organization}/media/${product}/photos/${photoId}/${sha256}/${kind}.${formats[mime]}`;
    metadata[kind] = { path, mime, width, height, bytes: blob.size, sha256 };
  }
  return metadata;
}

export function galleryIntent(gallery, photos, eventId, confirmExport) {
  const { identity, image, revision } = gallery;
  return {
    kind: 'gallery', event: 'ProductMediaChanged', eventId, productId: identity.id, style: identity.style,
    records: [{ id: identity.id, color: identity.color, corrida: identity.run }],
    identity, image, revision, confirmExport,
    photos: photos.map(({ id, name, alt, roles, variants, added }) => ({
      id, name: name.trim(), alt: alt.trim(), roles, ...(added && { variants }),
    })),
  };
}

export const mediaNotInstalled = error => ['PGRST202', '42883'].includes(error?.code);
