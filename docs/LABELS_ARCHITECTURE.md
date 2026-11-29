# Arquitectura de Etiquetas

## Auditoría

El módulo Etiquetas era un puente hacia las exportaciones de la PWA. Inventario conserva `products.codigo_barras` como código comercial existente y no tiene un campo SKU independiente en el esquema actual. `source_id` identifica un registro de origen y no es un SKU. Las exportaciones para SAZ implementan sus formatos y reglas propias. El flujo de evidencia privada, captura confirmada y movimientos ya existe en Supabase. La nueva fase usa `scanCloudSource.labels` y `labelQueue` para el recorrido. El recibo confirmado es la autoridad sobre la cantidad y las unidades.

## Componentes y modelo

| Capa | Implementación |
| --- | --- |
| Ruta y flujo | `v2/labels.mjs` registra el espacio de trabajo por empresa y actor y consume los componentes de Rastro |
| Datos de adquisición | `scanCloudSource.labels(sessionId, signal)` reusa `labelQueue`, permite reabrir el recorrido y conserva recibos, fotografía y posición original |
| Catálogo vigente | `Unified Inventory Repository.labelFacts` carga únicamente las fichas encontradas en los recibos y sus corridas. El servidor vuelve a validar el alcance, movimiento, variante, talla y ficha actual |
| Dominio | `labels-domain.mjs` adapta las unidades a la vista, filtra, conserva el orden y valida plantillas |
| Renderizado | `labels-symbols.mjs`, `labels-render.mjs` y `labels-export.mjs` comparten una instantánea para previsualización, PDF, navegador y control Excel/CSV |
| Almacenamiento | `rastro-labels.sql` crea plantillas, lotes, unidades físicas referenciadas, solicitudes individuales y eventos de operación |

`rastro_label_units` conserva la identidad existente `<captura>/<número de unidad>` y asigna una referencia interna estable. El vínculo a captura aporta el movimiento de origen. `rastro_label_batches` guarda versión, orden, plantilla, actor, tipo y motivo. `rastro_label_items` registra posición, estado, intento e instantánea por unidad y lote. `rastro_label_events` guarda el actor autenticado, hora oficial, operación, resultado y comando idempotente. Un intento es un evento de envío con número incremental por unidad. Una incidencia registra observaciones bajo la misma auditoría.

El mismo lote admite resultados parciales por unidad. Una reimpresión autorizada crea otro lote con la misma unidad. Si reemplaza una solicitud previa todavía activa, la operación registra la sustitución y conserva su historial. Si la etiqueta previa ya estaba colocada, su registro permanece. El índice parcial impide dos solicitudes activas simultáneas para una misma unidad.

## RLS y concurrencia

Las tablas habilitan RLS. La política de lectura exige la misma empresa, sucursal activa y permiso de operación según `rastro_scan_can_access`. El esquema vigente asigna roles por empresa. Las escrituras directas se revocan para cuentas autenticadas. `rastro_label_command` aplica permisos vigentes, toma un bloqueo por empresa, valida la versión del lote y ejecuta el cambio y la auditoría en una sola transacción. Las páginas del lote usan la posición registrada e incluyen una validación de pertenencia al lote antes de leer sus filas. El cliente recupera lotes grandes con tres solicitudes en paralelo y verifica que el número de unidades coincida. Un identificador de operación impide repetir el efecto. El reintento retorna el mismo resultado para el mismo actor y comando. Un comando de otra cuenta o con carga distinta se rechaza.

El catálogo se lee de las tablas relacionales vigentes. El módulo de etiquetas solo escribe en sus propias tablas. Las etiquetas se asignan a unidades respaldadas por un movimiento oficial de entrada y una variante válida. Los reportes controlan solicitudes e impresión. SAZ conserva sus exportaciones y reglas actuales.
