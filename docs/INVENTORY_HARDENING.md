# Rastro · Endurecimiento de inventario

## Alcance de atributos

| Alcance | Atributos y relaciones | Regla de escritura |
| --- | --- | --- |
| Empresa | Membresías, catálogo de sucursales y reglas canónicas de corridas. | Cada lectura y operación se autoriza en la empresa activa. |
| Estilo maestro | Código compacto, relación con corridas y corrección de estilo. | La corrección conserva las fichas físicas y sus UUID. Un destino ocupado o una relación compartida de origen ambiguo requiere revisión. |
| Estilo y corrida | Precio confirmado. | R-PR-02. Se confirma en las fichas de colores activos de la misma corrida escalar. Los límites y los incrementos canónicos siguen siendo datos separados. |
| Estilo y color | Imagen de producto. | R-PR-04. Los registros activos de la misma identidad comparten la referencia. |
| Variante y talla | UUID de variante, ficha de origen y talla canónica. | La equivalencia de talla es una regla de lectura y captura. Los IDs históricos y sus movimientos se conservan. |
| Variante, talla y sucursal | Cantidad, origen, movimiento y corte SAZ por talla. | El saldo usa la variante y sucursal. JUÁREZ nunca baja. El registro y corte de SAZ conservan su identidad externa. |
| Ficha física de origen | Marca, proveedor, temporada, departamento, clasificación, sublínea, acabado, descripción, código de barras de producto, origen, estado y metadatos. | Se modifica solo la ficha seleccionada. Las filas de importaciones o presentaciones distintas pueden discrepar. |

El editor conserva el alcance actual de los siete campos de ficha. Proveedor es un campo abierto y un material en conflicto requiere revisión. La auditoría de fase 3 y el PATCH vigente tampoco establecen propagación de esos campos. Marca puede representar una dimensión del estilo en una futura regla de negocio, pero el origen actual admite varias marcas y usa marca dentro de algunas `match_key`. Antes de promover esa regla hay que resolver discrepancias de fuente y definir qué hacer con las claves históricas. Las claves heredadas se conservan salvo cuando el editor puede reconocer y actualizar una clave canónica de la PWA coherente con los valores previos.

[Reglas vigentes](REGLAS.md) · [Auditoría de Fase 3](INVENTORY_PHASE_3.md) · [Editor previo](../claremmscan/supabase/rastro-catalog-commands.sql)

## Contrato de identidad

- `styleKey` usa mayúsculas, elimina acentos y espacios y reconoce prefijos de ceros numéricos. Conserva guiones y otros caracteres del código comercial. `RI380`, `RI-380`, `RIK478`, `RI7060` y `RI7230` son identidades distintas. `000034`, `034` y `34` se consultan como equivalentes. El buscador Rastro deja de anexar un estilo `PI34` a una consulta numérica sin evidencia. La PWA vigente conserva su búsqueda.
- `colorKey` conserva orden y signos y aplica solo los alias de R-ID-04. La clave del registro SAZ conserva el estilo textual, sus ceros y el color original normalizado. Las claves de relación de corrida y del importador API pueden quitar guiones por compatibilidad histórica. La corrección se detiene si una relación afectada tiene una clave compartida por códigos comerciales distintos.
- `sizeKey` acepta texto decimal positivo en enteros y medios, con punto o coma. `21`, `21.00`, `021,0` se proyectan como `21.0`. Una entrada fuera de la cuadrícula sigue siendo una discrepancia. `runKey` normaliza la escritura decimal de intervalos simples. Conserva los calificadores de otros intervalos, incluidos incrementos expresados en texto.
- `match_key` conocido de captura guarda estilo textual, color y marca. En una edición de marca o estilo, se actualiza cuando coincide con ese formato y los valores anteriores. Se conservan claves de origen no reconocidas y se bloquea una corrección que pueda cambiar una identidad SAZ verificada.
- JavaScript y PostgreSQL comparten los casos esperados en [la prueba de identidades](../claremmscan/tests/rastro-identities.mjs). El SQL de ensayo usa ICU y reconstruye su índice de estilo al cambiar el normalizador. Los campos calculados para estilo, color y talla en el lector de ensayo permiten comparar con igualdad aun cuando la escritura histórica no coincida con la forma canónica.

## Concurrencia y alcance de la confirmación

Se mantiene `SHARE ROW EXCLUSIVE` en `products` para cambios de grupo y en las tablas de relaciones durante una corrección de estilo. Las lecturas normales siguen disponibles. Una escritura de catálogo de otra empresa también puede quedar en espera. Las correcciones preservan UUID y versiones; una variante concurrente de la ficha principal puede esperar el `FOR UPDATE` de la fila y quedar correctamente asociada al finalizar.

El advisory lock vigente coordina los reintentos del identificador de evento. Un advisory lock por identidad solo coordinaría clientes que sigan ese contrato. Un bloqueo por fila protegería fichas existentes y dejaría abierta la inserción concurrente de un destino. Sustituir el bloqueo actual requiere coordinar todas las puertas de escritura, incluidos el escáner y el importador, y distinguir duplicados de fichas físicas válidas por presentación. La prueba cubre una inserción anterior al control de colisión. Una inserción posterior de un cliente legado todavía necesita sus validaciones vigentes. [Bloqueos explícitos de PostgreSQL](https://www.postgresql.org/docs/17/explicit-locking.html)

Con dos conexiones de usuario independientes y una observadora, la suite verifica precios y correcciones concurrentes, inserción de variante y captura vigente, reintentos, colisiones, relaciones de corrida ambiguas y operaciones de empresas distintas. Se espera un bloqueo real con `pg_blocking_pids` antes de liberar la primera transacción. Los conflictos conservan el historial y no generan otro recibo. [Pruebas nativas](../claremmscan/tests/rastro-native.mjs)

## Paginación, sesión e imágenes

- Las sugerencias conservan la protección de 40 coincidencias y 20 por página. El botón de catálogo completo o Enter activa la consulta por cursor para recorrer todas las coincidencias. La búsqueda conserva el plan compartido, incluido el caso `00`. El filtro de marca ofrece una coincidencia exacta además de la búsqueda por prefijo. Cada página del detalle contiene hasta 40 fichas físicas. Los saldos de un detalle paginado se etiquetan como parciales. La edición agrupada consulta todas las páginas antes de confirmar, hasta el límite vigente de 120 fichas. Los campos de una ficha física se editan dentro de esa ficha.
- Una confirmación limpia el caché del repositorio y del dashboard. La actualización entre pestañas transmite únicamente el identificador de empresa y vuelve a consultar. La aplicación verifica membresía al reconectar, cuando cambia la sesión y cada 30 segundos con la pestaña visible. Una empresa, rol o usuario distinto retira vistas, cachés, diálogos y peticiones anteriores. La base comprueba el rol en las escrituras de ensayo.
- Las URLs de fotos duran 120 segundos. El repositorio y la ficha dejan de usarlas a los 105 segundos. Con la ficha visible se renueva la URL si hay conexión. Sin conexión, la imagen vencida cede su lugar al estado de fotografía no disponible.
- El escritor valida PNG de hasta 100 KB. Prepara el objeto con ID de evento y SHA-256. Un error de carga impide iniciar la RPC. Un conflicto de versión puede dejar el objeto preparado. El mismo evento y contenido reutilizan el nombre sin reemplazarlo.
- `rastro_orphan_images(organización)` es un informe de solo lectura para administración. Solo señala rutas preparadas por Rastro de más de ocho días, sin referencia en ninguna ficha ni recibo exitoso. La primera confirmación de un objeto se limita a siete días. Para una retirada futura en preproducción, se deben pausar las escrituras del bucket, regenerar el informe y verificar de nuevo ambas referencias de producto y el recibo inmediatamente antes de cualquier operación por Storage API. La automatización de borrado queda pendiente hasta validar esa ventana con los clientes vigentes. [API de eliminación de Supabase Storage](https://supabase.com/docs/guides/storage/management/delete-objects)

## Preproducción reproducible

1. Crear un directorio y proyecto **locales separados**. No vincular una base remota. Ejecutar `supabase init` dentro del directorio aislado y elegir puertos disponibles. Preparar migraciones locales, en orden, para `relational-schema.sql`, `corridas-schema.sql`, `saz-registered-schema.sql`, `relational-product-images.sql`, `relational-stock-increase.sql` y `rastro-catalog-commands.sql`. Confirmar que el servidor dispone de la colación `und-x-icu`. [Supabase CLI y flujo local](https://supabase.com/docs/guides/local-development/cli-workflows)
2. Ejecutar `supabase start` en el directorio aislado, con el stack ligado a loopback. Crear dos empresas ficticias y usuarios con roles de operador, editor y consulta. Sembrar catálogo, sucursales, corridas, cantidades y un corte SAZ de prueba. Guardar el estado inicial de fichas, existencias y relaciones. [Desarrollo local y red](https://supabase.com/docs/guides/local-development)
3. Desde el repositorio, ejecutar `node claremmscan/tests/rastro-v2.js --serve`. El servidor lee `RASTRO_LOCAL_SUPABASE_URL` y `RASTRO_LOCAL_SUPABASE_PUBLISHABLE_KEY`. Establecer `RASTRO_LOCAL_INVENTORY_KEYS=1` para probar los filtros calculados. Activar `RASTRO_LOCAL_CATALOG_WRITES=1` solo para el escenario de edición, con aplicación y base en loopback. Entrar con cuentas de ensayo desde la PWA en `/` y abrir `/v2/#/inventario`.
4. Comprobar con el servicio HTTP local que un lector y la otra empresa quedan fuera del alcance de escritura, que Storage rechaza objetos ajenos o inválidos y que una URL firmada deja de servir después de expirar. Ejecutar precio, imagen, corrección, reintentos y conflicto sobre el mismo estilo. Comparar UUID, variante, cantidad, relación de corrida, auditoría y corte SAZ con el estado inicial. Probar la conciliación y la cola offline desde la PWA en `/`.
5. Repetir los planes sobre la distribución de prueba y conservar el informe SQL. La ejecución nativa no requiere Docker. Instalar el binario de prueba en un prefijo temporal con `npm install --prefix "$RASTRO_TEST_DEPS" embedded-postgres@17.12.0-beta.19 pg@8`. Ejecutar `RASTRO_BENCH=1 RASTRO_BENCH_OUT=/tmp/rastro-plans.json node claremmscan/tests/rastro-native.mjs` con `RASTRO_TEST_DEPS` exportado. El script crea un PostgreSQL nuevo en loopback y lo cierra al terminar. [Embedded Postgres](https://github.com/leinelissen/embedded-postgres)
6. Comparar con `RASTRO_BENCH_PILOT=1`. El [piloto RLS](../claremmscan/supabase/rastro-inventory-read-pilot.sql) reúne empresas del usuario para la consulta y separa INSERT, UPDATE y DELETE con el predicado original. Aplicarlo solo en la base de ensayo tras completar la comparación de roles.

### Rollback

- Desactivar las dos capacidades de ensayo y reiniciar el servidor local. Las consultas que usan columnas originales siguen disponibles. Si hay escrituras en curso en la base de ensayo, dejar que terminen y revocar temporalmente el permiso de ejecución del RPC a `authenticated`.
- Volver al commit anterior de la aplicación mediante un revert en preproducción si se necesita revertir la UI. Versionar el service worker del rollback para reemplazar assets almacenados. La PWA de la raíz mantiene su alcance de caché.
- Si se instaló el piloto RLS, restaurar dentro de una transacción el criterio `public.claremm_is_org_member(organization_id)` de `products_select`, retirar las tres políticas `rastro_products_*` y reponer la política `products_write` del [esquema relacional](../claremmscan/supabase/relational-schema.sql). Verificar lectura, edición y aislamiento con usuarios de ensayo antes de reabrir el piloto.
- Mantener los recibos y objetos intactos para diagnóstico. Para revertir una edición puntual, contrastar los valores previos auditados con la versión actual y aplicar una operación confirmada. Si se requiere revertir toda la instalación aislada, recuperar su snapshot o recrear solo ese proyecto de prueba.

## Verificación y riesgos

- La prueba de Storage con PostgreSQL sustituye el transporte por un adaptador de ensayo. [La prueba HTTP](../claremmscan/tests/rastro-supabase-http.mjs) pasó en Supabase local real con las políticas base, con el piloto RLS y después del rollback. Verificó Auth, lectura PostgREST con filtros combinados, registro SAZ, rechazo de otra empresa, PNG de tamaño excedido, foto autorizada, recibo idempotente y expiración de la URL.
- Para repetir la prueba HTTP, instalar `@supabase/supabase-js@2` en un prefijo temporal. En el proyecto Supabase local guardar `supabase status --output env` en un archivo privado temporal. Ejecutar la prueba con `RASTRO_TEST_DEPS` apuntando al prefijo y `RASTRO_SUPABASE_STATUS_FILE` al archivo. El script rechaza URLs fuera de loopback y crea únicamente usuarios y registros sintéticos.
- La búsqueda de texto amplia depende de la distribución de términos y del plan bajo RLS. Se evalúan índices con datos sintéticos, sin instalarlos en producción. Una lectura del dashboard en SQL puede reducir tráfico y debe preservar la agrupación, estados y semántica del saldo en todas las sucursales.
- Un estilo con más de 120 fichas permanece íntegramente consultable. Su edición agrupada requiere un mecanismo de revisión que reúna el alcance completo con garantías de memoria y concurrencia.

## Rendimiento en PostgreSQL 17

Mediciones locales con `EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)`, usuario lector, cantidades y registro SAZ sintéticos. Se reproduce la selección de página y la hidratación de relaciones. Los tiempos son del servidor SQL y no incluyen HTTP. Las comparaciones base y piloto usan la misma distribución de datos y la misma consulta. Se descarta una ejecución inicial. En muestras de 7 y 15, p95 y p99 coinciden con el máximo observado.

| Fichas | Consulta | Base p50 / p95 / p99 (ms) | Piloto RLS p50 / p95 / p99 (ms) |
| ---: | --- | ---: | ---: |
| 2,500 | Texto de marca y color | 366 / 458 / 458 | 8 / 115 / 115 |
| 2,500 | Filtros de marca y color | 314 / 546 / 546 | 6 / 171 / 171 |
| 10,000 | Texto de marca y color | 1,033 / 1,640 / 1,640 | 72 / 142 / 142 |
| 10,000 | Filtros de marca y color | 1,085 / 1,402 / 1,402 | 25 / 108 / 108 |
| 50,000 | Texto de marca y color | 7,294 / 8,378 / 8,378 | 328 / 565 / 565 |
| 50,000 | Filtros de marca y color | 5,795 / 9,969 / 9,969 | 194 / 317 / 317 |

El plan base revisa membresía al recorrer fichas. En el piloto, la condición de empresas permitidas se resuelve con un subplan que usa `members_user_idx`. La búsqueda filtrada alcanzó el objetivo de p95 inferior a 500 ms en 50,000 fichas. La cola de latencia de texto amplio supera ese objetivo en esta muestra. El enlace de nivel, talla y ficha sigue siendo una parte diferente del costo. El piloto se entrega para preproducción y la prueba de dos empresas verifica que conserva lectura, revocación de membresía y permisos de escritura.

La segunda corrida, con los índices candidatos presentes y la misma RLS de piloto, dio 152 / 266 / 266 ms para texto y 85 / 144 / 144 ms para filtros. Esos planes conservan el recorrido de productos sin usar un índice experimental. Con GIN disponible, las mismas consultas dieron 224 / 384 / 384 ms y 125 / 250 / 250 ms. No se atribuye la mejora a los índices solo por comparar esos tiempos. La igualdad calculada de marca y color dio 2,842 / 4,356 / 4,356 ms con el índice por expresión disponible. El piloto RLS por sí solo dio 3,736 / 5,970 / 5,970 ms en esa variante.

La igualdad de marca y color en columnas normalizadas persistidas, con índice compuesto y la misma RLS de piloto, dio **0.93 / 1.94 / 1.94 ms** en 50,000 fichas. Esa prueba consulta valores ya normalizados y mide un filtro exacto. La actualización de columnas queda como experimento del banco. Antes de aplicarla a un entorno operativo hay que medir la reescritura inicial, el costo de escritura y el plan de reversión.

La agregación SQL de pares, estilos y variantes devolvió una fila para 2,500 fichas sintéticas en el Supabase local, con 9,468 ms de ejecución. El plan recorrió las relaciones protegidas de variante y nivel, con evaluaciones RLS repetidas. Enviar el agregado reduce el volumen HTTP, pero esa consulta no se activó en el dashboard. Se necesita medir una proyección que mantenga la autorización por empresa y sucursal. La prueba de orden por marca alcanzó el límite de 20 segundos en el ensayo de base y de RLS de piloto.

Los archivos JSON de planes incluyen buffers, filas y costo por nodo. El script prueba orden, cursor, código de barras, índices compuestos, GIN con `pg_trgm`, igualdad de claves normalizadas y la agregación del dashboard. `RASTRO_BENCH_SAMPLE_CAP` permite acortar una ejecución exploratoria y el script registra consultas que exceden 20 segundos. La Fase 3.1 conserva los índices de producción. [Banco de consultas](../claremmscan/tests/rastro-native-benchmark.mjs)

## Resultado de regresión

Pasaron el contrato JavaScript y SQL, el ciclo de imágenes con fallos y reintentos, las transacciones concurrentes, la prueba HTTP con ambos perfiles RLS y su rollback, y las regresiones de navegador de Rastro y la PWA vigente. La búsqueda vigente conservó sus casos `000034` y `00`, con reconstrucción y consulta de 50,000 fichas en 190 ms en la repetición aislada de la regresión. Los datos, las migraciones, los índices experimentales y las claves de ensayo quedaron en entornos locales.
