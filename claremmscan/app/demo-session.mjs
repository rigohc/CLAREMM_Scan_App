import { catalogOutbox } from './catalog-outbox.mjs';

const databaseName = 'rastro-demo-session-v1';
const storeName = 'snapshots';
const maxAge = 7 * 86_400_000;

export function createDemoSession(role) {
  const key = databaseName + ':' + role;
  let id = crypto.randomUUID();
  let durable = true;
  try {
    id = sessionStorage.getItem(key) || id;
    sessionStorage.setItem(key, id);
  } catch { durable = false; }

  const scope = role + ':' + id;
  const outbox = catalogOutbox({ organization: { id: 'demo' }, user: { id: scope } }, 'rastro-demo-outbox');
  let opening;
  let revision = 0;

  function database() {
    return opening ||= new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(storeName).createIndex('savedAt', 'savedAt');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(Error('El almacenamiento de la demostración está ocupado.'));
    });
  }

  async function run(mode, action) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = mode === 'readwrite' ? db.transaction(storeName, mode, { durability: 'strict' })
        : db.transaction(storeName, mode);
      let result;
      let reason;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(reason || transaction.error || Error('No se guardaron los cambios de la demostración.'));
      action(transaction.objectStore(storeName), value => { result = value; }, error => {
        reason = error;
        transaction.abort();
      });
    });
  }

  function update(snapshot, remove = false) {
    if (!durable) return Promise.resolve();
    return run('readwrite', (store, done, fail) => {
      const read = store.get(scope);
      read.onsuccess = () => {
        const saved = read.result;
        if ((saved?.revision ?? 0) !== revision) {
          fail(Object.assign(Error('La demo cambió en otra pestaña. Recarga para continuar.'), { code: 'demo_session' }));
          return;
        }
        if (remove) store.delete(scope);
        else store.put({ snapshot, revision: revision + 1, savedAt: Date.now() }, scope);
        done(remove ? 0 : revision + 1);
      };
    }).then(next => { revision = next; }).catch(error => {
      if (error.code === 'demo_session') throw error;
      throw Object.assign(Error('No se pudieron guardar los cambios de la demo. Libera espacio o vuelve a intentarlo.'), { code: 'local_storage' });
    });
  }

  return {
    scope,
    outbox,
    get durable() { return durable; },
    branch(value) {
      try {
        const preference = key + ':branch';
        if (value === undefined) return sessionStorage.getItem(preference);
        sessionStorage.setItem(preference, value);
      } catch { /* The active view still retains its selection. */ }
      return null;
    },
    async load() {
      if (!durable) return null;
      try {
        return await run('readwrite', (store, done) => {
          const expired = store.index('savedAt').getAllKeys(IDBKeyRange.upperBound(Date.now() - maxAge));
          expired.onsuccess = () => {
            expired.result.forEach(expiredKey => store.delete(expiredKey));
            const read = store.get(scope);
            read.onsuccess = () => {
              revision = read.result?.revision ?? 0;
              done(read.result?.snapshot ?? null);
            };
          };
        });
      } catch {
        durable = false;
        return null;
      }
    },
    save: snapshot => update(snapshot),
    async reset() {
      if (durable) {
        await update(null, true);
        await outbox.clear().catch(() => {});
      }
      try {
        sessionStorage.removeItem(key);
        sessionStorage.removeItem(key + ':branch');
      } catch { /* A temporary demo has nothing to restore. */ }
    },
  };
}
