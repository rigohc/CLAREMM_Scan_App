# Arquitectura de operaciones de Rastro

## Auditoría de partida

El saldo oficial reside en `inventory_levels` y la historia oficial en `inventory_movements_relational`. `products` y `product_variants` preservan la ficha y la talla. `inventory_items` es histórico. El repositorio unificado ya resuelve la ficha, el catálogo, las relaciones de corrida y la historia por ficha. El dashboard agrega páginas de niveles en el navegador. El orden por marca y la agregación protegida tienen mediciones pendientes en [Endurecimiento de inventario](INVENTORY_HARDENING.md).

| Puerta existente | Autoridad y regla | Implicación |
| --- | --- | --- |
| Escáner V2, captura manual y sincronización | `rastro-scan-confirm.sql`, `rastro-scan-cloud.sql` y `relational-stock-increase.sql`. `StockIncreased` confirma saldo y movimiento en la misma transacción. La captura offline conserva su UUID. | Reutilizar recibos, evidencia y enlaces. La captura conserva su puerta de escritura. |
| Carga PWA y API | `branch-stock.js`, `supabase-sync.js`, `api/v1.js` y `branch-upload-core.js`. El flujo exige vista previa, agrupa estilo, color y talla, y ofrece SET o SUM para Nuevo León. La carga por sucursal rechaza JUÁREZ. La PWA y API históricas tienen caminos que escriben saldo e historial en solicitudes distintas. | Piloto nativo transaccional para los saldos. Altas de fichas y cambios de catálogo permanecen en sus flujos autorizados. |
| Captura/API de tallas | La edición individual puede sumar en JUÁREZ o mantener su saldo. El trigger rechaza una bajada por actualización y el RPC de entrada bloquea la ficha. | El asistente masivo conserva el rechazo íntegro de JUÁREZ. |
| Conciliación de la PWA | `saz-reconcile.js`, `saz-reconcile-ui.js` y `supabase-sync.js` validan totales y negativos por estilo y color. La aplicación histórica puede precargar fichas y elevar saldos en condiciones de [REGLAS](REGLAS.md). | El corte nativo registra comparaciones y revisión. Cualquier aplicación de saldo conserva una autorización independiente. |
| Registro, preparación y exportación SAZ | `saz-registered-schema.sql` conserva fichas y tallas registradas por sucursal. `saz-prep-excel.js` define los formatos establecidos. | Reutilizar registro y exportador. Una referencia externa es independiente del UUID y del código de barras. |
| Comandos de catálogo | `rastro-catalog-commands.sql` bloquea alcance y fichas para correcciones e imágenes. Preserva precio positivo, imagen y pertenencia de empresa. | Los lotes de stock verifican identidad y ámbito. |
| Etiquetas | `rastro-labels.sql` usa las unidades de los recibos, guarda instantáneas y permisos. Impresión y reimpresión solo escriben trazabilidad física. | Los lotes de inventario no sustituyen los lotes de etiquetas. |

La Fase 6 abarca existencias, búsqueda y sincronización de lotes. Usa `StockIncreased` y `StockSet` para los dos modos que ya autoriza el negocio. La validación y la confirmación del archivo son auditables. Transferencias, ventas y ajustes con reglas nuevas quedan fuera del piloto.

## Contratos incorporados

```mermaid
flowchart LR
    A[Archivo del operador] --> W[Worker de lectura y validación]
    W --> P[Vista previa persistida]
    P --> C{Confirmación autorizada}
    C -->|Carga de stock| S[Saldo + movimiento + recibo]
    C -->|Revisión de corte| R[Nota y fecha oficial]
    S --> I[Inventario y ficha compartida]
    S --> H[Historial paginado]
    R --> H2[Historial de cortes]
```

| Operación | Requisito | Resultado |
| --- | --- | --- |
| Consulta oficial | Membresía en empresa y sucursal activa | Movimientos y saldos con cursores. El detalle de evidencia de captura exige permiso operativo. |
| Entrada individual | Escáner, ficha vigente, talla, motivo y recibo | `StockIncreased` por los contratos del escáner. JUÁREZ conserva sus protecciones. |
| Vista previa de carga | Operador, sucursal distinta de JUÁREZ, hoja y modo | Lote con renglones aptos e incidencias, huella y fecha oficial. Equivale a validación de importación. |
| Confirmación de carga | Autor de la vista previa, alcance explícito, motivo, estado vigente | `StockIncreased` para SUM y `StockSet` para SET. Un solo recibo de lote y movimientos para los saldos que cambiaron. |
| Preparación de corte | Operador, sucursal activa y fecha de reporte | Diferencias guardadas para revisión. |
| Revisión de corte | Operador activo y nota | Cotejo revisado con actor y fecha oficial. |
| Transferencia, venta, conteo y ajuste de reglas nuevas | Reglas de negocio pendientes | Historial de operaciones existentes cuando las haya. Las nuevas escrituras requieren definir propósito, autorizaciones y recibos. |

| Evento evaluado | Decisión de dominio |
| --- | --- |
| `StockIncreased` | Cubre entradas del escáner, captura individual y SUM del lote. |
| `StockAdjusted` | SET representa el ajuste de saldo autorizado mediante `StockSet`. Un ajuste genérico requiere una regla aprobada. |
| `StockReceived` | La entrada actual usa `StockIncreased`. Una recepción ligada a compra requiere un contrato de referencia y confirmación de entrega. |
| `StockTransferred` | El historial puede consultar transferencias existentes. La escritura nueva requiere definir origen, destino y tránsito. |
| `InventoryCounted` | Un archivo de conteo puede preparar SET en una sucursal autorizada. Un evento independiente de conteo debe definir su cierre y autoridad. |
| `InventoryReconciled` | El lote revisado guarda actor, nota y fecha. El corte y su revisión preservan el saldo. |
| `ImportValidated` y `ImportCommitted` | La vista previa y el recibo persistidos representan estas transiciones. El movimiento oficial usa `StockIncreased` o `StockSet`. |

`operationsService` conecta pantallas y RPC, administra el identificador persistente y avisa de la invalidación del repositorio de inventario y dashboard. Las dos tablas nuevas guardan cabecera, líneas, resumen y recibo o nota. El libro mayor conserva la autoridad de movimientos. Cada línea se vincula a la clave única del movimiento, compuesta por lote y posición. Los reportes de existencias consultan las relaciones vigentes. Un reporte que pagina existencias en vivo puede observar movimientos ocurridos durante su descarga. El corte persistido fija ambos lados en un mismo snapshot PostgreSQL al prepararlo.

La confirmación bloquea por empresa y sucursal para serializar lotes nativos, bloquea fichas por UUID y niveles por variante, coteja la vista previa y verifica el saldo bajo conflicto de escritura. Se mantiene el bloqueo de la ficha que también usa el escáner. Los caminos REST históricos de carga carecen de un protocolo homogéneo y su migración se debe validar antes de operar ambos sobre la misma sucursal. Se conservan todos los bloqueos actuales, incluida la protección de JUÁREZ. La prueba de dos empresas verifica la separación del alcance de los lotes.

La RLS de las tablas de lote se habilita sin acceso directo desde el cliente. Las RPC acotadas comprueban membresía vigente, empresa y sucursal. Las escrituras requieren permiso de operación. La recuperación repite el mismo comando y devuelve el recibo original. Los datos de cada foto permanecen en el flujo privado de revisión.
