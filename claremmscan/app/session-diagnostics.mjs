const labels = {
  search: 'Consultas de inventario',
  sync: 'Sincronizaciones de captura',
  catalog: 'Envíos de catálogo',
  storage: 'Almacenamiento y fotografías',
  ocr: 'Solicitudes de OCR en la nube',
};

export function createSessionDiagnostics() {
  const counters = new Map();
  function record(key, started, failed) {
    if (!Object.hasOwn(labels, key)) return;
    const row = counters.get(key) || { total: 0, errors: 0, ms: 0 };
    row.total++;
    row.errors += Number(failed);
    row.ms = Math.max(0, Math.round(performance.now() - started));
    counters.set(key, row);
  }
  return {
    async observe(key, task, isFailure = () => false) {
      const start = performance.now();
      try {
        const result = await task();
        record(key, start, isFailure(result));
        return result;
      } catch (error) {
        if (error?.name !== 'AbortError') record(key, start, true);
        throw error;
      }
    },
    snapshot() {
      return [...counters].map(([key, row]) => ({ label: labels[key], ...row }));
    },
  };
}
