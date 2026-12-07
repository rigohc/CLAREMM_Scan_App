import { readingKey } from './scan-domain.mjs';
import { protectReleaseWork } from './release-work.mjs';

const STORES = ['sessions', 'photos', 'evidence', 'captures'];
export const PHOTO_LIMIT = 128 * 1024 * 1024;

const response = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export async function openScanStore(organization, actor) {
  const key = JSON.stringify([organization, actor]);
  const opening = indexedDB.open('rastro-scan-v1:' + key, 3);
  opening.onupgradeneeded = event => {
    const db = opening.result;
    const upgrade = opening.transaction;
    if (event.oldVersion === 0) {
      STORES.forEach(name => db.createObjectStore(name, { keyPath: 'id' }));
      upgrade.objectStore('photos').createIndex('fingerprint', 'fingerprint', { unique: true });
      for (const name of ['photos', 'captures']) upgrade.objectStore(name).createIndex('sessionId', 'sessionId');
    }
    db.createObjectStore('runs', { keyPath: 'id' });
    if (event.oldVersion >= 2) return;
    db.createObjectStore('usage', { keyPath: 'id' });
    const captures = upgrade.objectStore('captures');
    captures.createIndex('readingKey', 'readingKey');
    captures.createIndex('state', 'state');
    if (event.oldVersion === 1) {
      const migrate = captures.openCursor();
      migrate.onsuccess = () => {
        const cursor = migrate.result;
        if (!cursor) return;
        const row = cursor.value;
        cursor.update({ ...row, readingKey: row.state === 'rejected' ? null : readingKey(row.reading) });
        cursor.continue();
      };
    }
  };
  const db = await response(opening);
  const changes = new EventTarget();
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('rastro-scan-v1:' + key) : null;
  channel?.addEventListener('message', () => changes.dispatchEvent(new Event('change')));

  async function transaction(names, mode, action) {
    const tx = db.transaction(names, mode, mode === 'readwrite' ? { durability: 'strict' } : {});
    const settled = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('La operación local no se guardó.'));
    });
    settled.catch(() => {});
    const object = name => tx.objectStore(name);
    const api = {
      get: (name, id) => response(object(name).get(id)),
      all: (name, id, index = 'sessionId', limit) =>
        response(id === undefined ? object(name).getAll() : object(name).index(index).getAll(id, limit)),
      fingerprint: hash => response(object('photos').index('fingerprint').get(hash)),
      put: (name, record) => response(object(name).put(record)),
      remove: (name, id) => response(object(name).delete(id)),
    };
    try {
      const result = await action(api);
      await settled;
      if (mode === 'readwrite') {
        channel?.postMessage('change');
        changes.dispatchEvent(new Event('change'));
      }
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* Already settled. */ }
      throw error;
    }
  }

  return {
    changes,
    read: (names, action) => transaction(names, 'readonly', action),
    write: (names, action) => protectReleaseWork(() => transaction(names, 'readwrite', action)),
    close() { channel?.close(); db.close(); },
  };
}
