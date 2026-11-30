export function operationsFiles() {
  let worker;
  let sequence = 0;
  const requests = new Map();
  function close(error = Error('Se cerró la operación de archivo.')) {
    worker?.terminate();
    worker = null;
    for (const request of requests.values()) request.reject(error);
    requests.clear();
  }
  function run(task, args) {
    if (!worker) {
      worker = new Worker(new URL('./operations-worker.js', import.meta.url));
      worker.onerror = () => close(Error('No se pudo abrir el lector de archivos.'));
      worker.onmessage = ({ data }) => {
        const request = requests.get(data.id);
        if (!request) return;
        requests.delete(data.id);
        if (data.error) request.reject(Error(data.error));
        else request.resolve(data.result);
      };
    }
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      requests.set(id, { resolve, reject });
      worker.postMessage({ id, task, args });
    });
  }
  return { run, close };
}

export function downloadReport(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
