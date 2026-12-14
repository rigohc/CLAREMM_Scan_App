import { exportSelection } from './media-commands.mjs';

const mediaAsset = name => new URL('../rastro/media/' + name + '.webp', import.meta.url).pathname;

export function demoMedia(context, getProduct, { galleries, receipts, blobs }) {
  const urls = new Map();
  const editable = ['admin', 'editor'].includes(context.role) && !context.scoped;
  const nativePhoto = name => ({ path: mediaAsset(name), mime: 'image/webp' });
  function gallery(id) {
    if (galleries.has(id)) return galleries.get(id);
    const row = getProduct(id);
    if (!row) throw Error('Ficha de muestra fuera de alcance.');
    const seeded = row.estilo === 'COS901' && row.color === 'NEGRO';
    const result = {
      revision: 0, image: row.imagen || '', legacy: '', editable,
      identity: { id, style: row.estilo, color: row.color, brand: row.marca, finish: row.acabado,
        type: row.product_type || 'calzado', run: row.corrida, sizeRun: row.size_run_id || null },
      fileName: row.estilo + '-' + row.color + '.png',
      photos: seeded ? [
        { id: 'demo-base', name: 'Bota · perfil', alt: 'Bota sintética de perfil', roles: ['base', 'thumbnail', 'export'],
          variants: { detail: { ...nativePhoto('demo-bota-detail'), width: 1600, height: 1067, bytes: 86126 },
            small: nativePhoto('demo-bota-ficha'), thumbnail: nativePhoto('demo-bota-small') } },
        { id: 'demo-detail', name: 'Costuras y textura', alt: 'Detalle de la bota sintética', roles: ['small'],
          variants: { detail: { ...nativePhoto('demo-bota-costura'), width: 940, height: 765 },
            small: nativePhoto('demo-bota-costura-small'), thumbnail: nativePhoto('demo-bota-costura-small') } },
      ] : [],
    };
    galleries.set(id, result);
    return result;
  }
  return {
    source: {
      async gallery(id) { return structuredClone(gallery(id)); },
      async mediaCards(ids) {
        return ids.flatMap(id => {
          const photos = gallery(id).photos;
          const find = role => photos.find(photo => photo.roles.includes(role));
          const base = find('base');
          return base ? [{ id, thumbnail: (find('thumbnail') || base).variants.thumbnail.path,
            small: (find('small') || base).variants.small.path, detail: base.variants.detail.path }] : [];
        });
      },
      async photo(path) {
        if (blobs.has(path)) {
          if (!urls.has(path)) urls.set(path, URL.createObjectURL(blobs.get(path)));
          return urls.get(path);
        }
        const asset = path.match(/\/rastro\/media\/(demo-bota[\w-]*)\.webp$/);
        return asset ? mediaAsset(asset[1]) : path;
      },
    },
    writer: editable ? {
      galleryOnly: true, galleryAllowed: true,
      async receipt(intent) { return receipts.get(intent.eventId); },
      async commit(intent, _context, guard, files) {
        const prior = receipts.get(intent.eventId);
        if (prior) return prior;
        guard();
        const current = gallery(intent.productId);
        if (current.revision !== intent.revision) throw Object.assign(Error('La galería cambió.'), { code: 'conflict' });
        const photos = intent.photos.map(photo => {
          const previous = current.photos.find(row => row.id === photo.id);
          if (previous) return { ...previous, ...photo };
          for (const [kind, value] of Object.entries(photo.variants)) {
            blobs.set(value.path, files[photo.id][kind].blob);
          }
          return photo;
        });
        const image = exportSelection(photos)?.variants.export?.path || '';
        galleries.set(intent.productId, { ...current, photos, image, revision: current.revision + 1 });
        const receipt = { eventId: intent.eventId, event: intent.event, updated: 1, revision: current.revision + 1 };
        receipts.set(intent.eventId, receipt);
        return receipt;
      },
    } : null,
    close() { for (const url of urls.values()) URL.revokeObjectURL(url); urls.clear(); },
  };
}
