# Retiro de la interfaz histórica

El cambio pertenece al shell, autenticación y sincronización. Las reglas de identidad, corridas, precios y movimientos siguen en [REGLAS.md](REGLAS.md). La revisión inicial comparó `origin/main` en `53cb9332a4aab4a10ebfd207ae8c463652c4caad` con la candidata comercial en `d1ae05c`.

| Archivo o contrato | Clasificación | Dependencia y destino |
| --- | --- | --- |
| `claremmscan/index.html` | Reemplazar | La raíz pasa a la landing comercial. El acceso y el catálogo pasan a rutas Rastro. |
| `claremmscan/app.js`, `tokens.css`, `icons/` | Eliminar | Interfaz, estilos e iconos anteriores. Rastro trae sus propios tokens, iconos y escáner. |
| `supabase-sync.js` | Eliminar interfaz y migrar recuperación | Rastro usa su sesión Supabase y repositorios relacionales. Recuperación local acotada al usuario, con los ID originales, sin retransmitir. |
| `branch-stock.js`, `review-queue.js`, `saz-reconcile-ui.js` | Eliminar interfaz | Ficha, revisión, operaciones y conciliación se abren en Rastro. La API de agente queda vigente. |
| `lib/branch-upload-core.js`, `lib/corridas-core.js`, `lib/workbook-reader.js` | Compartir | Contratos de inventario, cuadrícula de tallas y lectura de archivos. |
| `inventory-search.js`, `saz-reconcile.js`, `saz-prep-excel.js` | Compartir | Plan de búsqueda, normalizadores exactos, formatos y trabajo de conciliación en el navegador y CLI. |
| `saz-catalog.js`, `saz-catalog/` | Conservar como dependencias de herramientas | Los scripts de operaciones conservan catálogos y normalización SAZ. |
| `api/ocr.js`, `api/v1.js`, `api/v1/[...path].js` | Conservar y reforzar acceso piloto | OCR y agentes tienen contratos externos. La transición de cualquier escritor se coteja antes de adoptar la empresa. |
| Service worker y manifest anterior | Refactorizar | Una PWA canónica en la raíz. El registro anterior de `/v2/` se retira al actualizar. |
| IndexedDB y LocalStorage | Migrar por contrato | La sesión, el outbox Rastro y la ubicación de trabajo conservan sus claves. Las capturas e imágenes históricas se preservan para cotejo local. |
| Exportaciones | Conservar por dominio | Rastro conserva reportes y PDF de etiquetas. Scripts y planeadores SAZ mantienen sus formatos para el agente. |
| SQL y Worker | Conservar | No se requiere una migración para reorganizar la interfaz. Las capacidades dependen del esquema y del Worker verificados. |

La recuperación local de una captura histórica debe comparar el ID original con el recibo o movimiento oficial. Una captura migrada al escáner con un nuevo recibo podría duplicar pares. Por ello la transición ofrece un archivo de recuperación y deja la conciliación y cualquier confirmación bajo control operativo.

Se retiraron las pruebas de tarjetas, carga y conciliación enfocadas en el HTML anterior, el ensayo de autenticación del script eliminado y el capturador de su interfaz. La cobertura vigente usa `rastro-cutover.mjs`, `rastro-cutover-browser.js` y los flujos de inventario, SAZ y escáner para las rutas finales. El historial de Git conserva la implementación retirada en el SHA de recuperación.
