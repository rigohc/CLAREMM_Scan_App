# Auditoría PostgreSQL de búsqueda · Rastro 10.4

La producción comprobada ejecutaba Rastro 10.3.2, SHA `8c2166207dedcf37aab78a4d51201163f45f9a33`, sobre PostgreSQL 17.11. Las capacidades que identifican las migraciones `20261209000001`, `20261209000002`, `20261210000001` y `20261210000002` estaban presentes. El recorrido productivo de 10.3.2 comprobó catálogo, ubicaciones, talla y galería. En esta fase se comprobó su presencia en la base y se repitió el recorrido sobre datos sintéticos en Supabase aislado. Los diagnósticos de la base productiva usaron `claremm-preflight`, `BEGIN READ ONLY`, `transaction_read_only = on`, `SET LOCAL ROLE authenticated` para los planes con RLS, un límite de 3 s por sentencia y `ROLLBACK`. Se ejecutaron de forma secuencial.

## Línea base productiva del 11 de diciembre de 2026

| Consulta medida | Resultado del motor |
|---|---:|
| Estilo literal con variantes admitidas de `000034` | 17.005 ms |
| Estilo `rastro_style_key(estilo) = '34'` | Tiempo agotado a 3 s |
| Código de barras por igualdad | 5.123 ms |
| Prefijo `VIT%` sobre función normalizadora | Tiempo agotado a 3 s |
| RPC de sugerencias existentes para `VIT` | 16.121 ms |
| Texto combinado en cuatro columnas | Tiempo agotado a 3 s |
| Marca literal y color normalizado | 1 675.873 ms |
| Talla global normalizada | Tiempo agotado a 3 s |
| Talla normalizada con existencia positiva en Nuevo León | 2 781.356 ms |
| Salto con `OFFSET 20000` | Tiempo agotado a 3 s |
| Marca y color literales en la consulta compatible | 1 383.204 ms |
| Talla literal con planes laterales, global y por sucursal | Tiempo agotado a 3 s |
| Talla literal comenzando por variantes | 466.793 ms |
| Talla literal comenzando por existencia de Nuevo León | 1 083.918 ms |
| Lectura de 400 líneas del corte mediante `rastro_ops_lines` | 195.619 ms |

Las estadísticas estimaron 54 974 fichas, 9 498 variantes, 8 651 filas de existencia, 4 997 líneas de operaciones y cero asignaciones físicas. Las cifras separan las existencias de la disponibilidad por corrida. La ausencia de asignaciones impide deducir latencia de un estante ocupado en producción.

Los planes de código literal aprovechan las claves disponibles y limitan el volumen bajo RLS. Para las expresiones normalizadas, el optimizador llegó a preferir `products_style_color_idx` para recorrer en orden y filtrar, pese a los índices de expresión y prefijo. Las políticas permisivas de lectura y escritura aplicables al `SELECT` repiten comprobaciones de pertenencia y rol. Además interviene la política restrictiva de catálogo. La consulta de marca y color normalizado tocó 36 532 buffers compartidos. La consulta por talla global llegó a proponer un escaneo secuencial de variantes con verificación de acceso a la ficha por variante. La página profunda descarta las filas anteriores. Estos costos se agravan cuando el plan también construye niveles o retorna proyecciones grandes. [RLS en PostgreSQL 17](https://www.postgresql.org/docs/17/ddl-rowsecurity.html), [rendimiento de RLS en Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security).

El índice activo de prefijo ocupa aproximadamente 1.6 MB y registraba más de 5 000 usos. El de estilo normalizado para la empresa ocupa aproximadamente 1.6 MB y registraba 6 usos. El de código de barras ocupa 144 kB. El de marca activa ocupa aproximadamente 3.4 MB. El orden existente por estilo y color ocupa aproximadamente 3.7 MB y se usa también en otras rutas. Los usos corresponden a la ventana visible de estadísticas. No se identificó un índice para retirar con seguridad.

En el Excel se usa el RPC de líneas existente y luego se consultan las fichas de ese corte. El coste de una tanda SQL explica una parte del tiempo. La navegación completa añade deduplicación, solicitud de otras tandas, filtro de existencias e hidratación. Un RPC especializado podría proyectar posición e ID autorizado con paginación, sin devolver las líneas de movimientos. Requiere probar específicamente permisos por sucursal, eliminaciones y cambios de saldo, totales por filtro y conservación del orden del corte.

Los planes y buffers están en los artefactos locales de la ejecución. Los planes de producción incluyen identificadores de alcance y se conservan fuera de Git.

## SQL ensayado en Supabase aislado

| Archivo | SHA-256 | Resultado |
|---|---|---|
| [rastro-search-rls.sql](../claremmscan/supabase/proposals/rastro-search-rls.sql) | `eefd3e03a3dc73499e506a07a0ba9a0e779188b550c9c8bfdbed5548def1d3ee` | Ensayo comparativo. El conjunto con las seis políticas empeoró la talla con existencia. |
| [rastro-search-active-order.sql](../claremmscan/supabase/proposals/rastro-search-active-order.sql) | `bd598a2758b923f4029508b71b599397efc5e5eea6ae550ad03975ed9a807b05` | Índice parcial con desempate por ID ensayado para la página profunda y el cursor. |
| [rastro-search-size-page.sql](../claremmscan/supabase/proposals/rastro-search-size-page.sql) | `a64213ff0d005cdc414dc09c0b09f24c83c6c2054ab74008fdb42a3679f8a882` | RPC opcional solo para talla y orden por estilo. Empieza por la variante o por el stock de la sucursal. |
| [rastro-search-variant-size.sql](../claremmscan/supabase/proposals/rastro-search-variant-size.sql) | `16225dff885b47fb9ee312f7643ddb9a90003c00bdd30ea18fb43305abfba3b3` | Evaluación de índice de expresión. Las políticas y el tipo de consulta siguen condicionando su uso. |

El RPC propuesto de talla consulta bajo el rol del usuario y comprueba su alcance de empresa y sucursal. Aplica las políticas de las tres tablas, deduplica ID, conserva ceros en el estilo y obtiene la cantidad solicitada tras aplicar el cursor o desplazamiento. La proyección devuelve ID y estilo. Los filtros avanzados se mantienen en el contrato actual hasta que su integración pueda probarse de extremo a extremo. Para revertir el RPC se ejecuta `DROP FUNCTION public.rastro_inventory_size_page(uuid,uuid,text[],text,uuid,integer,integer)`. En el ensayo con las 250 mil fichas sintéticas se verificó el usuario de consulta, el saldo cero, la deduplicación, el cursor, el salto directo y el rechazo de empresa o sucursal ajena. Se revirtió la transacción de prueba y se retiró el RPC de la base aislada. El cliente de esta fase continúa utilizando las consultas compatibles. Con las 250 mil fichas, la forma de empezar por stock agotó el límite en la distribución más densa. El índice de orden por sí solo también agotó la página profunda. Al modificar solo las dos políticas de productos además del índice, la página respondió en 47–48 ms, mientras la talla con stock agotó los tres intentos. Estas alternativas siguen fuera de producción.

Los archivos están fuera del manifiesto de migraciones liberadas. Para un ensayo posterior se deben verificar estas huellas y las políticas de partida. La recuperación de las seis políticas consiste en repetir en una transacción el bloque `originalPolicies` del [ensayo](../claremmscan/tests/rastro-search-capacity.mjs), después de comparar cada predicado con el inventario de políticas de la instalación destino. `WITH CHECK`, roles, permisos y políticas restrictivas permanecen en sus definiciones existentes. La equivalencia de visibilidad se verificó con roles administrador, editor, operador, consulta, acceso por sucursal, otra empresa, usuario externo y empresa suspendida. Esta prueba de acceso es de lectura y no certifica todas las escrituras de un futuro cambio de RLS.

La modificación de políticas requiere un bloqueo de definición que puede esperar si hay transacciones abiertas. El archivo fija `lock_timeout = '3s'` y el bloque puede revertirse antes de confirmar. Los índices se construyen uno a la vez, fuera de transacción. `CREATE INDEX CONCURRENTLY` permite DML durante la construcción y puede esperar transacciones y snapshots anteriores. Si falla, compruébese `pg_index.indisvalid`. La limpieza del índice de estilo es `DROP INDEX CONCURRENTLY public.rastro_products_active_style_page_idx`; la del de variantes es `DROP INDEX CONCURRENTLY public.rastro_variants_size_product_idx`. La alternativa SQL requiere su propio ensayo y autorización expresa antes de aplicarse a producción. [Construcción concurrente de PostgreSQL 17](https://www.postgresql.org/docs/17/sql-createindex.html), [bloqueos](https://www.postgresql.org/docs/17/explicit-locking.html).
