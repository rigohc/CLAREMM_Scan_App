import { protectReleaseWork } from './release-work.mjs';

const STORE = 'changes';
const DATABASE = 'rastro-catalog-outbox';

export function catalogOutbox(context, databaseName = DATABASE) {
  const organization = context.organization.id;
  const actor = context.user.id;
  const owner = [organization, actor];
  let opening;

  function database() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('owner', 'owner');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = null; };
        resolve(db);
      };
    }).catch(error => { opening = null; throw error; });
    return opening;
  }

  function run(mode, action) {
    return database().then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      let data;
      transaction.oncomplete = () => resolve(data);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
      action(transaction.objectStore(STORE), value => { data = value; });
    }));
  }

  const key = id => [...owner, id];
  function modify(id, transform) {
    return protectReleaseWork(() => run('readwrite', (store, result) => {
      const read = store.get(key(id));
      read.onsuccess = () => {
        const next = transform(read.result);
        if (next) store.put(next);
        result(next);
      };
    }));
  }

  return {
    clear: () => protectReleaseWork(() => run('readwrite', store => {
      const request = store.index('owner').getAllKeys(owner);
      request.onsuccess = () => request.result.forEach(entry => store.delete(entry));
    })),
    list: () => run('readonly', (store, result) => {
      const request = store.index('owner').getAll(owner);
      request.onsuccess = () => result(request.result.filter(row => row.state !== 'draft').sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    }),
    drafts: () => run('readonly', (store, result) => {
      const request=store.index('owner').getAll(owner);
      request.onsuccess=() => result(request.result.filter(row=>row.state==='draft').map(row=>row.values));
    }),
    draft: id => run('readonly', (store, result) => {
      const request = store.get(key('draft:' + id));
      request.onsuccess = () => result(request.result?.values ?? null);
    }),
    saveDraft: (id, values) => modify('draft:' + id, () => ({
      key: key('draft:' + id), owner, state: 'draft', values,
    })),
    removeDraft: id => protectReleaseWork(() => run('readwrite', store => store.delete(key('draft:' + id)))),
    keep: (intent, branch, media) => modify(intent.eventId, row => row || {
      key: key(intent.eventId), owner, organization, actor, branch, intent,
      createdAt: new Date().toISOString(), state: 'pending', attempts: 0,
      ...(media && { media }),
    }),
    attempt: id => modify(id, row => row && { ...row, attempts: row.attempts + 1, state: 'pending' }),
    mark: (id, state) => modify(id, row => row && { ...row, state }),
    remove: id => protectReleaseWork(() => run('readwrite', store => store.delete(key(id)))),
  };
}
