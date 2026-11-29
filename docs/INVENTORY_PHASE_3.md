# Rastro V2 · Inventario y ficha de producto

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
