const capturePrefix = 'claremmscan-relational-captures-v1:';

export function legacyRecovery(owner, storage = globalThis.localStorage) {
  if (!owner) return [];
  const prefix = capturePrefix + owner + ':';
  try {
    return Object.keys(storage).filter(key => key.startsWith(prefix)).flatMap(key => {
      const value = storage.getItem(key);
      if (!value) return [];
      try {
        const rows = JSON.parse(value);
        if (Array.isArray(rows)) return rows.length ? [{ key, rows }] : [];
      } catch { /* Conserva el valor original para cotejo manual. */ }
      return [{ key, unparsed: value }];
    });
  } catch { return []; }
}
