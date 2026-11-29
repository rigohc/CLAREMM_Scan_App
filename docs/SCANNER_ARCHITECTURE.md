# Arquitectura del escáner de Rastro

## Auditoría del flujo vigente

La PWA raíz captura una ráfaga de fotos con `getUserMedia` o con un selector múltiple. `app.js` reduce las imágenes, llama a `/api/ocr`, recurre a Tesseract con lectura focalizada y ofrece captura manual y revisión en memoria. El endpoint intenta Gemini y después OpenAI. Devuelve proveedor, texto y etiquetas estructuradas. La corrección heurística de códigos del flujo anterior puede unir estilos comerciales distintos. El servidor tiene un plazo de 55 segundos y devuelve errores de cuota, autenticación y disponibilidad. Una llamada HTTP puede consumir hasta tres intentos de Gemini y uno de OpenAI.

`supabase-sync.js` guarda capturas por usuario antes de enviarlas. El RPC `claremm_increase_stock` guarda el movimiento, actualiza stock y aplica el estado de SAZ en una transacción con clave idempotente. La bandeja histórica de `review-queue.js` corresponde a fichas maestras pendientes y conserva su propio flujo de corrección. El catálogo V2 ya tiene repositorio, editor, permisos y caché compartidos. El esquema vigente tiene empresa, membresía, sucursal, productos, variantes, niveles y movimientos. Carece de entidades de sesión física, foto y caja observada.

| Puerta vigente | Efecto y coordinación |
| --- | --- |
| Escáner y captura manual de la PWA | Aumento por RPC y cola de la PWA original |
| Carga por sucursal y API | Reglas de entrada de Juárez y operación de reemplazo o suma para Nuevo León |
| Conciliación SAZ | Cruce de referencia, reglas de estados y flujo de confirmación vigente |
| Editor de catálogo V2 | Comandos del catálogo y validación por empresa. Los cambios de identidad deben coordinarse con stock a través del bloqueo de la ficha |
| Confirmación nativa V2 | Reutiliza el evento `StockIncreased` a través de un adaptador habilitable en Supabase local |

## Componentes implementados

| Componente | Responsabilidad |
| --- | --- |
| `v2/scanner.mjs` y `scanner.css` | Cámara, historial, captura manual, evidencia lado a lado y Centro de revisión responsive |
| `scan-domain.mjs` | Identidad, incidencias, asignación física y contrato de etiquetas |
| `recognition.mjs` | Preparación, motor de visión compartido, Tesseract y extracción literal |
| `scan-store.mjs` y `scan-workflow.mjs` | Sesiones, IndexedDB, permisos, procesamiento, revisión y sincronización |
| `inventory-repository.mjs` | Consulta exacta y acotada, caché y enlace al editor de ficha |
| `rastro-scan-confirm.sql` | Adaptador local aditivo sobre el RPC transaccional de stock y metadatos de recibo |

El Centro de revisión permite escalar el caso de captura, filtrarlo en la sección de catálogo y abrir la ficha de Inventario cuando existe. Los cambios maestros conservan los comandos de Fase 3. El evento solo invalida inventario, ficha, dashboard e historial tras recibir confirmación oficial. V2 difunde la invalidación a las pestañas de la misma empresa.

## Cambios de datos propuestos

El piloto local usa una tabla privada de recibos para detectar reproducciones y conservar la referencia física del movimiento. Una futura sincronización de equipo puede trasladar sesiones, fotos y capturas a entidades relacionales con claves a empresa, actor y sucursal. La foto requerirá Storage privado con retención, cuotas y URLs firmadas. El Centro de revisión compartido requerirá autorización de lectura por empresa y rol, además de una política de asignación para que la misma caja tenga una sola decisión. La cola local sigue funcionando con los UUID actuales.

El adaptador local comprueba de nuevo identidad y corrida y adquiere el bloqueo de la ficha antes del RPC de stock. Este bloqueo comparte la frontera del editor de catálogo. Las puertas antiguas siguen usando sus transacciones y reglas actuales. La evolución del protocolo debe acordar cómo emiten recibos las importaciones y la conciliación SAZ antes de aplicar deduplicación entre flujos distintos.
