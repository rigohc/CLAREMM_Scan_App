# Rastro V2 · Inventario y ficha de producto

La [Fase 3.1](INVENTORY_HARDENING.md) amplía este contrato con paginación completa, identidades compartidas, confirmación por ficha, controles de caché y pruebas concurrentes. Las mediciones de este documento son la línea base histórica de la Fase 3.

## Auditoría previa

La revisión usa los contratos SQL y JavaScript del repositorio. El esquema y los datos desplegados en producción requieren una comprobación autorizada aparte.

| Fuente | Relación, clave y alcance |
| --- | --- |
| `organizations`, `organization_members`, `branches` | La membresía usa la PK empresa–usuario. El código de sucursal es único por empresa. La RLS de lectura exige membresía. `claremm_can_edit_org` admite admin, editor y operator. |
| `products` | Ficha física por UUID. Unicidad de empresa, sistema e ID del origen. Índices de empresa con estilo/color y match key. La identidad compacta de negocio carece de restricción única global. El campo escalar `corrida` participa en la regla de precio. |
| `product_variants`, `inventory_levels` | La primera tabla vincula producto y talla textual. El saldo oficial tiene PK sucursal–variante y cantidad no negativa. Históricos como 21 y 21.0 pueden coexistir. La lectura cruza ambas referencias en la empresa autenticada. |
| `inventory_movements_relational` | Historial por variante y sucursal. Conserva actor, motivo, anterior, nuevo y clave de importación única. `claremm_increase_stock` confirma saldo y recibo en una transacción y reutiliza tallas equivalentes. El trigger protege actualizaciones descendentes de JUÁREZ. |
| `estilo_corridas`, `corridas`, `corrida_fuentes`, `corrida_events` | Relación por empresa y estilo normalizado. Contiene rango, paso y orden. Los IDs externos son alias. La RLS verifica empresa en corridas y eventos. |
| `saz_product_registry`, `saz_registered_stock`, `saz_registration_batches` | El registro apunta a la ficha física. Los cortes confirman cantidades por talla y sucursal. El estado explícito pendiente puede prevalecer sobre el registro. |
| Bucket privado `product-images` | PNG hasta 100 KB. Policies por empresa en la ruta. Las fichas de estilo y color comparten la imagen. Las capturas tienen una cola local por usuario, separada del saldo oficial. |

[SQL relacional](../claremmscan/supabase/relational-schema.sql) · [RPC de stock](../claremmscan/supabase/relational-stock-increase.sql) · [Corridas](../claremmscan/supabase/corridas-schema.sql) · [Registro SAZ](../claremmscan/supabase/saz-registered-schema.sql) · [Storage](../claremmscan/supabase/relational-product-images.sql)

La búsqueda vigente aplica `ClaremmInventorySearch.plan`, usa una lista acotada de candidatos, enriquece corridas y agrupa fichas físicas con identidad equivalente. La edición de precio vigente ejecuta lecturas y lotes de actualizaciones separados. Storage y la actualización de la referencia también son pasos distintos. El PATCH del agente comprueba colisiones antes de escribir y registra auditoría después, por lo que existe una ventana de concurrencia. Una corrección de estilo debe considerar los links por clave en `estilo_corridas`, los IDs físicos citados por el historial, y la identidad externa del registro SAZ. La cola del escáner conserva la clave de idempotencia hasta que la RPC confirma. [Servicio PWA](../claremmscan/supabase-sync.js) · [API del agente](../claremmscan/api/v1.js)

## Matriz de reglas para la V2

| Operación | Regla y tratamiento |
| --- | --- |
| Buscar ficha | R-SE-01 a 07. Plan de búsqueda compartido, igualdad para estilo numérico y código de barras, prefijo de estilo solo para código alfanumérico permitido. Página acotada y aborto de lecturas anteriores. |
| Identificar y navegar | R-ID-01 a 04. El UUID distingue registros físicos. La ficha reúne las presentaciones del estilo y conserva el orden del color. |
| Consultar corrida | R-CO-01 a 05 y 08. Rango canónico inclusivo. Una media talla compartida se contabiliza una vez. Los saldos fuera de las corridas se identifican. |
| Precio | `PriceConfirmed` corresponde a estilo y corrida escalar equivalente. Alcance y confirmación previa para precio existente. Una corrida relacionada sin ficha de origen propia no demuestra el precio de esa corrida. |
| Imagen | `ImageAttached` corresponde al estilo y color y requiere confirmación de reemplazo. Se valida PNG y 100 KB. Una foto no modifica cantidad. |
| Corrección de estilo | `CatalogProductUpdated` conserva referencias físicas y relaciones por estilo. Se detecta la colisión de destino. Los vínculos SAZ requieren revisión de su identidad externa antes de habilitar una corrección que los afecte. |
| Existencias | R-ST-01, R-ST-11 y R-ST-12. El saldo proviene de la variante y sucursal. Tallas equivalentes se suman. `StockIncreased` y `StockSet` corresponden a las operaciones vigentes auditables. |
| Offline | La captura vigente sigue usando su cola durable. Las consultas recientes de la V2 viven en memoria, separadas por sesión. Se invalidan al reconectar. |

## Implementación

- `inventory-domain.mjs` reutiliza el plan de búsqueda, las llaves de tallas y colores y el validador de corridas existentes. La proyección de la matriz asigna cada talla a una sola corrida dentro de un color. Prefiere la ficha física de esa corrida y después el orden oficial. Las tallas compartidas con datos ambiguos y las tallas fuera de rango aparecen en la sección de verificación.
- `inventory-repository.mjs` consulta Supabase con RLS. Obtiene 20 filas por página y una fila de anticipación para saber si hay otra página. El cursor combina el campo de orden y el UUID. Desde la Fase 3.1, las sugerencias llegan a 40 coincidencias y la búsqueda completa tiene paginación por cursor. `00` espera sin solicitudes y `000034` usa las equivalencias exactas. Barra de códigos busca por igualdad. El filtro talla + sucursal se aplica sobre la misma variante.
- Las consultas usan caché en memoria por sesión, empresa, selección y parámetros. Se comparten las solicitudes en curso. Una tecla nueva cancela la consulta que dejó de usarse. Al reconectar se revalidan los resultados. Cerrar sesión retira la ficha, el contenido firmado y las consultas de esa cuenta.
- `inventory.mjs` conserva filtros y página al regresar de una ficha. Tabla y tarjetas usan la misma proyección. El listado muestra el saldo dentro del rango escalar de la ficha si es válido e indica los pares fuera de él. La ficha relaciona este rango histórico con las corridas canónicas.
- `product.mjs` implementa `ProductDetail`, `ProductSummary`, `ProductEditor`, `ProductVariantSelector`, `ProductRunSelector`, `ProductSizeMatrix`, `BranchStockSummary`, `ProductImageManager`, `ProductHistory` y `ProductIntegrationStatus`. Reutiliza Button, Drawer, DataTable, Select, BranchSelector, Tabs, ConfirmDialog, StatusBadge, Skeleton, EmptyState, ErrorState y Toast del App Shell.
- `#/inventario/<id>` abre la ficha a pantalla completa. La vista rápida se abre en escritorio y tablet. Dashboard y Movimientos enlazan la ficha cuando el movimiento incluye el ID relacional. El historial muestra los últimos 20 movimientos de la selección.

Los filtros de sucursal, talla y SAZ usan relaciones embebidas. Los alias permiten aplicar un filtro de presencia y conservar la proyección completa para mostrar el resultado. [Relaciones embebidas en PostgREST](https://docs.postgrest.org/en/v12/references/api/resource_embedding.html#null-filtering-on-embedded-resources)

## Flujo de actualización

```mermaid
flowchart LR
    A[Ficha y versiones leídas] --> B[Armar cambio y alcance]
    B --> C[Confirmación con motivo]
    C --> D{Fotografía}
    D -- Sí --> E[Subir PNG con identificador y huella]
    D -- Otro cambio --> F[RPC de catálogo]
    E --> F
    F --> G{Validar rol, empresa, alcance y versiones}
    G -- Conflicto --> H[Mostrar discrepancia y volver a consultar]
    G -- Válido --> I[Guardar grupo y recibo en una transacción]
    I --> J[Invalidar caché y volver a leer]
```

El SQL de catálogo está preparado para bases de prueba. El editor exige permiso, confirmación y motivo. El servidor recalcula el alcance y compara todos los `updated_at`. Un reintento con el mismo identificador y solicitud devuelve el recibo anterior. Precio, corrección, campos permitidos y referencia de imagen quedan auditados en `rastro_catalog_events`. La corrección conserva IDs, variantes, existencias, movimientos y relaciones de corrida. Un estilo ya presente, inactivo o vinculado a SAZ se detiene para revisión. El archivo físico de una imagen existente conserva su enlace cuando se corrige el estilo.

La imagen se prepara en Storage antes de confirmar su referencia. Su ruta contiene el ID de evento, la huella y el nombre canónico. Un conflicto puede dejar un objeto sin referencia para limpieza controlada. El recibo y la referencia se guardan en la misma transacción. [RPC de catálogo](../claremmscan/supabase/rastro-catalog-commands.sql)

## Diferencias operativas

| Función | PWA en `/` | Rastro V2 |
| --- | --- | --- |
| Catálogo y ficha | Búsqueda y tarjetas de la vista vigente. | Tabla, tarjetas, filtro combinado, cursor, vista rápida y detalle navegable. |
| Saldo y corridas | Captura y operación de existencias vigentes. | Matriz por corrida y sucursal. Incidencias de tallas visibles a un lado del saldo de la corrida. |
| Edición | Flujos operativos vigentes. | Editor y recibos probados en entorno aislado. La conexión habitual está en modo consulta. |
| Offline | Cola durable de capturas y sincronización del escáner. | App Shell y lecturas recientes en memoria. Los cambios de catálogo de prueba requieren conexión. |
| SAZ, cámara y cargas | Operación y conciliación vigentes. | Lectura de estados y accesos a los flujos vigentes en sus módulos. |

## Cómo repetir las pruebas

```sh
node --expose-gc claremmscan/tests/rastro-inventory.mjs
node claremmscan/tests/rastro-v2.js
```

Para el contrato SQL, instala `@electric-sql/pglite@0.6.1` en un directorio temporal, indica con `RASTRO_PGLITE` la ruta a `@electric-sql/pglite/dist/index.js` y ejecuta `node claremmscan/tests/rastro-catalog-sql.mjs`. Añade `RASTRO_SQL_BENCH=1` para medir las consultas equivalentes en PostgreSQL. Auth y el registro de objetos de Storage se sustituyen por servicios de prueba en esa base.

Para probar el editor con un Supabase local aislado, aplica el SQL de catálogo ahí y sirve la aplicación con `node claremmscan/tests/rastro-v2.js --serve`. Configura `RASTRO_LOCAL_SUPABASE_URL`, `RASTRO_LOCAL_SUPABASE_PUBLISHABLE_KEY` y `RASTRO_LOCAL_CATALOG_WRITES=1`. La URL de Supabase y la de la aplicación deben ser de loopback. Usa un usuario de prueba con una empresa y rol asignados.

## Criterios de aceptación

| Criterio | Resultado |
| --- | --- |
| Búsqueda, filtros, sucursal y vista compartida | Verificados con `00`, `000034`, marca/color, código de barras, talla, SAZ, selección y retorno desde ficha. |
| Corrida y stock | El caso de muestra COS901 comprueba tres corridas, variantes, tallas equivalentes, saldo restringido a la corrida, frontera compartida y talla fuera de rango. |
| Escrituras protegidas | PostgreSQL aislado verificó precio por corrida, imagen por color, corrección con relaciones, colisión, idempotencia, revisiones desactualizadas, permiso y aislamiento de empresa. |
| PWA y sesión | Chrome verificó recarga sin conexión, reconexión, inventario nativo con un adaptador autenticado de prueba y limpieza al salir. Se ejecutaron las regresiones de captura, sucursal y conciliación de la PWA vigente. |
| Responsive | Chrome validó 320, 360, 375, 390, 414, 768, 1024, 1280, 1440 y 1920 px. Las capturas están en `entregables/rastro-v2-preview/`. |
| Producción | La verificación usó fixtures y PostgreSQL aislado. Queda pendiente validar latencia, alcance de políticas y carga de Storage en un Supabase de preproducción. |

## Riesgos abiertos

- El índice relacional actual cubre estilo y color. Las consultas de texto amplias, búsquedas de código de barras y ordenamientos distintos requieren revisar `EXPLAIN` con datos y distribución representativos antes de instalar índices adicionales.
- El contrato de edición agrupa los cambios en una transacción y usa un bloqueo de tabla para coordinar escrituras de clientes anteriores. Antes de habilitar el editor fuera del entorno aislado, hay que revisar contención y acordar un protocolo compatible con esos clientes.
- La V2 consulta y reporta el saldo. Los ajustes, la sincronización durable de capturas y la conciliación de cantidades SAZ se siguen operando en los flujos vigentes.

## Mediciones

En milisegundos, con registros sintéticos. Las consultas SQL equivalentes se ejecutaron con RLS en PostgreSQL embebido. Las cifras excluyen internet, Auth de Supabase y procesamiento de PostgREST.

| Fichas | Página inicial SQL | Estilo exacto SQL | Marca y color SQL | Sucursal SQL |
| ---: | ---: | ---: | ---: | ---: |
| 2,500 | 16.81 | 5.13 | 277.85 | 362.14 |
| 10,000 | 16.62 | 4.39 | 1,163.33 | 40.23 |
| 50,000 | 21.39 | 7.19 | 5,740.35 | 55.62 |
| 50,000 con índice experimental | 26.32 | 3.91 | 4,257.85 | 46.89 |

El índice experimental fue `(organization_id, estilo, id) where activo` en la base de prueba. La latencia de texto sigue siendo el principal riesgo. La exactitud del lookup de estilo se validó también en la PWA vigente con 50,000 fichas y `000034` / `00`.

El contrato de respuestas se midió con una carga inicial, dos búsquedas, un cambio de sucursal y una ficha. El fixture devolvió 60,850 bytes en cinco respuestas lógicas. En Supabase, la página usa una solicitud de lectura y el detalle usa la solicitud de anclaje más dos lecturas paralelas. Historial y URL firmada se consultan cuando aplican. El heap del proceso de prueba con la colección sintética precargada fue de 5.5, 15.3 y 84.5 MB adicionales. En la conexión normal el navegador conserva solo páginas y fichas consultadas.

Chrome a 390 px y CPU simulada 4× más lenta. La carga inicial incluye construir el índice sintético en el navegador. La conexión habitual ejecuta esa búsqueda en servidor y recibe una página.

| Fichas sintéticas | Carga inicial | Estilo exacto | Marca y color | Cambio de sucursal | Apertura de ficha |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2,500 | 218.3 | 8.1 | 32.6 | 30.0 | 13.8 |
| 10,000 | 462.1 | 7.3 | 63.3 | 21.9 | 14.2 |
| 50,000 | 2,484.5 | 0.8 | 16.0 | 16.6 | 16.8 |
