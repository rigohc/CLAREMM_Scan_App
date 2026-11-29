# Datos, consistencia y seguridad de Rastro

## Fuente de cada dato

| Dato | Autoridad actual | Lecturas auxiliares |
| --- | --- | --- |
| Ficha y variante | Supabase `products` y `product_variants`. | Caché de consultas, snapshots de preparación y archivo SQLite. |
| Existencia oficial | `inventory_levels`, por variante y sucursal. | `inventory_movements_relational` audita cambios. La vista `product_stock_by_branch` proyecta niveles. |
| Corrida | `corridas` con fuentes en `corrida_fuentes` y asociaciones en `estilo_corridas`. | `products.corrida` es el rango escalar usado en ficha, precios y compatibilidad. |
| Confirmación SAZ | `saz_product_registry` para el registro de ficha y `saz_registered_stock` para el corte por talla. | `products.estado` y el snapshot de preparación presentan parte del estado. |
| Imagen de producto | Ruta referenciada por la ficha y objeto en el bucket privado `product-images`. | IndexedDB de imágenes y URL firmada de lectura. |
| Cambios por sincronizar | Cola local por usuario, con UUID por evento. | Borradores OCR y fotos pendientes del dispositivo. Los pares en cola se muestran aparte de la existencia oficial. |
| Histórico y lote | `inventory_migration_runs`, `saz_registration_batches`, evidencia operativa y `sqlite_local_*`. | `inventory_items` conserva el historial plano con acceso de clientes retirado por su script de corte. |

Los esquemas versionados definen estas fuentes y su alcance. [Modelo relacional](../claremmscan/supabase/relational-schema.sql), [corridas](../claremmscan/supabase/corridas-schema.sql), [registro SAZ](../claremmscan/supabase/saz-registered-schema.sql), [archivo SQLite](../claremmscan/supabase/sqlite-local-archive-schema.sql), [retiro del acceso plano](../claremmscan/supabase/retire-legacy-inventory-access.sql).

## Relaciones declaradas

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : autoriza
  AUTH_USERS ||--o{ ORGANIZATION_MEMBERS : integra
  ORGANIZATIONS ||--o{ BRANCHES : contiene
  ORGANIZATIONS ||--o{ PRODUCTS : posee
  PRODUCTS ||--o{ PRODUCT_VARIANTS : tiene
  BRANCHES ||--o{ INVENTORY_LEVELS : registra
  PRODUCT_VARIANTS ||--o{ INVENTORY_LEVELS : cuantifica
  BRANCHES ||--o{ INVENTORY_MOVEMENTS_RELATIONAL : registra
  PRODUCT_VARIANTS ||--o{ INVENTORY_MOVEMENTS_RELATIONAL : cambia
  ORGANIZATIONS ||--o{ CORRIDAS : define
  CORRIDAS ||--o{ ESTILO_CORRIDAS : asigna
  CORRIDAS ||--o{ CORRIDA_FUENTES : documenta
  PRODUCTS ||--o{ SAZ_PRODUCT_REGISTRY : referencia
  SAZ_PRODUCT_REGISTRY ||--o{ SAZ_REGISTERED_STOCK : declara
  BRANCHES ||--o{ SAZ_REGISTERED_STOCK : ubica
  PRODUCT_VARIANTS ||--o{ SAZ_REGISTERED_STOCK : refiere
```

La identidad de negocio es **organización + estilo compacto + color exacto**. El índice único actual de `products` protege origen e identificador de origen dentro de la organización. `match_key` está indexada y no es una restricción única de la identidad de negocio. Por eso existen caminos de resolución canónica, detección de conflictos y consolidación de resultados en lectura. `product_variants` tiene unicidad de `product_id + size` textual. El trigger/RPC reutiliza equivalencias como `21`, `21.0` y `21.00`, y las lecturas de inventario agrupan variantes históricas equivalentes sin perder sus movimientos. [Productos y variantes](../claremmscan/supabase/relational-schema.sql#L35), [reuse y captura](../claremmscan/supabase/relational-stock-increase.sql).

`estilo_corridas.estilo_key` identifica un estilo dentro de la empresa y se relaciona por FK con `corridas`. Puede abarcar varios colores de una ficha lógica por presentación. Tiene orden y fuente. `corrida_import_issues` conserva casos inválidos y `corrida_events` guarda hechos y motivos. Los lotes usan referencias de organización y sucursal. La API consulta recibos en `inventory_migration_runs.source_summary`. El SQL define además `branch_upload_batches` con clave única por empresa, sucursal y lote. La existencia de esa tabla no implica que la API actual la utilice para confirmar una transacción. [Asociaciones](../claremmscan/supabase/corridas-schema.sql#L37), [lotes](../claremmscan/supabase/branch-upload-api.sql), [lectura de recibo](../claremmscan/api/v1.js#L289).

## Reglas que deben conservarse

| Tema | Regla vigente y efecto en el diseño |
| --- | --- |
| Identidad | Ceros iniciales equivalentes en el estilo. Color conserva el orden, especialmente NEGRO BLANCO frente a BLANCO NEGRO. Alias conforme a reglas. Proveedor permanece abierto y se canónica cuando aplica. Empates requieren revisión. |
| Precio | Existente positivo se cambia con confirmación explícita. La acción de estilo aplica a colores de la misma corrida. Para una ficha nueva prevalece el precio explícito de Excel, seguido de la herencia de la corrida y del valor cero sujeto a revisión. Los valores distintos por talla o tramo en entradas AIO se preservan como evidencia hasta definir un contrato aprobado. |
| Material y línea | Respetar acabado existente. Etiqueta PIEL frente a SINTETICO abre revisión. Línea informada prevalece sobre inferencia. Conservar reglas de inferencia y material por defecto de carga cuando correspondan. |
| Imagen | Confirmar reemplazo si existe. PNG hasta 100 KB y nombre canónico por estilo y color. La fotografía de evidencia de una lectura tiene un ciclo distinto al de la foto vigente del producto. |
| Corridas | Línea, inicio, fin e incremento definen la regla. Preferir 0.5 y usar 1.0 cuando exista evidencia. Extremos inclusivos. Varias corridas conservan una ficha y su historial. Una talla compartida se asigna una sola vez al mostrar o preparar el saldo. Rango confirmado conserva sus extremos aun con stock parcial. |
| Stock | JUÁREZ solo aumenta o queda igual. La API masiva rechaza su carga y la corrección individual protege el saldo. Nuevo León admite establecer o sumar. Talla ausente no implica cero. Agrupar duplicados de estilo, color y talla antes de escribir. |
| Captura y reintento | El mismo evento vuelve con el mismo identificador. El recibo oficial confirma cantidad y movimiento. Una respuesta perdida se consulta o reintenta con el mismo UUID. |
| SAZ | Registro de ficha, stock en corte y saldo por cargar representan etapas distintas. Un saldo se compara por estilo, color y talla. Las incidencias de total, cantidad negativa o presentación ambigua se apartan. La conciliación no reemplaza precio ni imagen. Una ficha precargada solo adopta las cantidades del corte cuando su existencia JUÁREZ inicial es cero según la regla vigente. |

Reglas normativas y ejemplos verificados en [Reglas CLAREMM](REGLAS.md) y [Corridas](CORRIDAS.md). La documentación histórica de una relación requiere comparación con el maestro vigente antes de usar sus rangos en una operación.

## Revisión de RLS y límites de autorización

La revisión siguiente se basa en SQL del repositorio. El piloto debe comparar las políticas y grants desplegados mediante introspección autorizada de solo lectura, y ejecutar pruebas de acceso con dos empresas aisladas.

| Superficie | Control declarado | Brecha antes de multiempresa |
| --- | --- | --- |
| Membresías, sucursales y catálogo | Usuarios autenticados. Lectura por membresía. `claremm_can_edit_org` incluye admin, editor y operator. Membresías y otros objetos reutilizan permisos de escritura amplios. | Separar gestión de miembros, edición de catálogo, captura e integraciones. Establecer alcance de sucursales cuando se apruebe el modelo de operación. |
| Niveles, movimientos y lotes | Niveles autorizados por la sucursal. Movimientos y lotes autorizados por su `organization_id`. Varias referencias son FKs independientes. | Reforzar coherencia empresa–sucursal–variante en escrituras y recibos. Las políticas de niveles no comprueban juntas ambas referencias en el SQL revisado. Validar con pruebas de aislamiento, sin usar datos reales. |
| Operaciones protegidas | La RPC `claremm_increase_stock` es `security invoker`, comprueba pertenencia, exige cantidad entera positiva y escribe recibo con el saldo. El trigger protege actualizaciones descendentes en JUÁREZ. | La regla de actualización no sustituye controles sobre borrado físico o escrituras de otras rutas. Revisar permisos de escritura directa, cascadas y edición/eliminación del historial antes de comercializar. |
| Corridas, SAZ y vistas | Lectura por organización. Escritura según el permiso común. Eventos de corridas con política de inserción y lectura. Vistas operativas declaradas `security_invoker`. | Garantizar coherencia de empresa en cada asociación y proyección. Revisar estado de aplicación real, grants y eventos de cada ruta. |
| Storage | Bucket privado con límite de 102400 bytes y MIME PNG. Permisos por UUID de empresa en ruta y rol. URLs firmadas para lectura. | Probar aislamiento también en listado y firma. Verificar bytes de archivo, límites y retención. Separar evidencia de captura con política propia y revocar acceso a previews en cambios de sesión. |
| API del agente | Una `X-API-Key` del lado servidor, contexto global de CLAREMM y sesión Supabase de integración. Si está configurado, puede usar `service_role` y el actor de usuario queda nulo. | Credencial rotatoria con empresa, capacidades y principal auditables. Validar contexto en servidor y separar los caches por organización y principal. No se verificó qué variante de credencial está desplegada. |
| Visión y sistema local | El handler OCR limita tamaño, método y tiempo, con claves en servidor. El handler versionado no verifica sesión o cuota por empresa. La app local QA LAN documenta que carece de autenticación. | Antes de habilitar nuevos clientes, autenticar OCR, limitar consumo, definir tratamiento de fotos y excluir la app local sin autenticación de una exposición comercial. |

Las revisiones de acceso se apoyan en los siguientes contratos versionados. [RLS relacional](../claremmscan/supabase/relational-schema.sql#L152), [RPC](../claremmscan/supabase/relational-stock-increase.sql#L30), [Storage](../claremmscan/supabase/relational-product-images.sql), [API](../claremmscan/api/v1.js#L121), [OCR](../claremmscan/api/ocr.js#L214), [QA local](../CLAREMM%20Zapateria/README.md).

## Inconsistencias verificables en el código

1. **Lote y saldo confirmados en momentos distintos.** El agente escribe movimientos y luego niveles. La carga PWA aplica niveles y luego movimientos. Una escritura parcial, un reintento o dos ediciones concurrentes pueden divergir. El flujo de cámara ya tiene el patrón de transacción e idempotencia que se puede extender. [Agente](../claremmscan/api/v1.js#L839), [carga PWA](../claremmscan/supabase-sync.js#L1213).
2. **Protección de campos desigual.** El PATCH del agente valida motivo y confirmación de precio existente. La captura normal preserva precio positivo y fotografía previa. La edición en línea PWA puede guardar por Enter o al salir del campo, y propagar precio por el rango escalar. Validar confirmación y grupo afectado en todos los accesos. [PATCH](../claremmscan/api/v1.js#L901), [ficha](../claremmscan/branch-stock.js#L988), [precio PWA](../claremmscan/supabase-sync.js#L853).
3. **Estados SAZ derivados con reglas distintas.** PWA y agente combinan registro, origen y texto de estado. La revisión de catálogo guarda JSON en `products.descripcion` con prefijo `CLAREMM_REVIEW:`. Proponer una proyección compartida con causas y fuentes, conservando el lector histórico mientras se compara. [Estado API](../claremmscan/api/v1.js#L239), [estado PWA](../claremmscan/supabase-sync.js#L88).
4. **Persistencia local con distintos alcances.** Borradores OCR están en memoria. Capturas confirmadas para envío están en `localStorage` y fotos en IndexedDB. La cola identifica usuario, pero no fija explícitamente empresa en su clave. El estado relacional de búsquedas se cachea en memoria. El service worker precachea recursos locales y las bibliotecas de CDN se deben probar en arranque offline. [Borradores](../claremmscan/app.js), [cola](../claremmscan/supabase-sync.js#L1290), [service worker](../claremmscan/sw.js).
5. **Circuito local con reglas propias.** SQLite aplica sus propios campos obligatorios, validación de corrida y ajustes, y la importación de estilo/color/precio escribe en su catálogo local. Cualquier convivencia futura requiere una frontera, una reconciliación explícita y pruebas de los contratos. [Base SQLite](../CLAREMM%20Zapateria/backend/database.js), [carga de precios](../CLAREMM%20Zapateria/backend/server.js#L1435).

## Trazabilidad y consistencia objetivo

| Registro propuesto | Campos y criterio |
| --- | --- |
| Sesión de captura | Identificador durable, empresa, sucursal, actor, dispositivo, estado, apertura y cierre. Un cambio de sucursal inicia otro contexto o deja el borrador en el anterior. |
| Evidencia | Identificador de foto, sesión, orden, hora capturada, tipo, huella y referencia de almacenamiento. Lecturas ligadas a foto y, si existe, región. Acceso y retención por aprobar. |
| Ubicación física | Ubicación registrada por operación dentro de la sucursal, por ejemplo almacén, pasillo o estante. Conservar código e historial. La ubicación geográfica queda fuera de la propuesta inicial. |
| Evento y recibo | `event_id`, tipo, actor de usuario o integración, empresa, sucursal, ficha, variante, sesión, foto opcional, ubicación opcional, motivo, cantidad anterior y nueva, lote y versión. Registrar `captured_at`, `received_at` y `committed_at` con significado separado. |

Guardar marcas en UTC y mostrar el huso operativo de cada sucursal. Una fecha histórica desconocida se conserva como desconocida. Vincular movimiento con lote y evidencia permite reproducir qué ocurrió sin convertir la exportación o un snapshot en saldo maestro.

El caso de uso de escritura valida rol, contexto y revisión de concurrencia. La confirmación reúne saldo y recibo en la misma transacción cuando aplique. Para la cola offline, sugerir un espacio por **empresa + usuario + dispositivo**, guardar duraderamente la orden y responder con estados **borrador**, **pendiente**, **enviando**, **confirmado** o **requiere atención**. La UI conserva el recibo y muestra los pendientes locales por separado. Precio e imagen requieren la versión leída y confirmación cuando corresponda. Si cambian mientras se edita, mostrar la diferencia y pedir una nueva decisión.

[Flujos y excepciones](USER_FLOWS.md) · [Plan, controles y aprobaciones](REDESIGN_ROADMAP.md)
