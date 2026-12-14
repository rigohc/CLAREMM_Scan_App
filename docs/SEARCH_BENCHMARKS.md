# Mediciones de búsqueda · Rastro 10.4

El ensayo se ejecutó sobre PostgreSQL 17.12 en el Supabase local existente, en un Mac Intel Core i9-9980HK con 16 hilos y 64 GiB de RAM del anfitrión. La VM de Docker disponía de 16 CPU y 7,65 GiB de RAM. Las conexiones a la base fueron por loopback. Los tiempos de capacidad incluyen la consulta, la transferencia local y la deserialización de PostgreSQL. La autenticación se reprodujo mediante el rol `authenticated` y reclamaciones de actores sintéticos. El tiempo de abrir la transacción y asignar el contexto queda fuera de esas mediciones.

Se generaron fichas de ropa y calzado en dos empresas, tres sucursales con catálogo y una empresa suspendida para la prueba de alcance. Las cantidades incluyen stock cero, asignaciones físicas y referencias sintéticas de galería. El ensayo de SQL no descargó objetos de fotografías. Las pruebas de navegador y Storage cubrieron ese recorrido por separado.

| Fichas | Variantes | Filas de stock | Ubicaciones | Fotografías | Índice de orden | Índice de talla |
|---:|---:|---:|---:|---:|---:|---:|
| 10 000 | 32 000 | 24 000 | 3 333 | 2 500 | 0.65 MiB | 1.07 MiB |
| 50 000 | 160 000 | 120 000 | 16 666 | 12 500 | 3.22 MiB | 5.32 MiB |
| 100 000 | 320 000 | 240 000 | 33 333 | 25 000 | 6.41 MiB | 10.61 MiB |
| 250 000 | 800 000 | 600 000 | 83 333 | 62 500 | 15.98 MiB | 26.48 MiB |

## Capacidad por escenario

Los percentiles usan rango más próximo, con 2, 10, 20 y 50 intentos por ruta para 1, 5, 10 y 25 sesiones concurrentes. Se calculan sobre las consultas que respondieron en el límite de 3 s. Los agotamientos se cuentan aparte. Las celdas muestran p50 / p95 / p99 en milisegundos. La línea base es una observación por ruta y volumen. Sirve para reproducir el plan y ubicar el cuello de botella, sin inferir percentiles poblacionales. La candidata SQL combinó las seis políticas de ensayo y ambos B-tree. La serie contiene 3 320 intentos distribuidos en 200 escenarios.

| Ruta | Base 50 000 · 1 sesión | Candidata 50 000 · 1 sesión | Candidata 50 000 · 5 | Candidata 50 000 · 10 | Candidata 50 000 · 25 |
|---|---:|---:|---:|---:|---:|
| Código exacto | 4,01 / 4,01 / 4,01 | 2,05 / 2,14 / 2,14 | 1,9 / 5,41 / 5,41 | 2,49 / 8,63 / 8,77 | 5,69 / 21,75 / 25,7 |
| Estilo normalizado | Agotó 1/1 | 2135,82 / 2222,87 / 2222,87 | 2517,37 / 2565,59 / 2565,59 | 2959,53 / 2959,53 / 2959,53 · 19/20 agotadas | Agotó 50/50 |
| Prefijo normalizado | Agotó 1/1 | 15,02 / 15,63 / 15,63 | 14,07 / 17,12 / 17,12 | 20,37 / 23,86 / 28,38 | 32,09 / 80,36 / 88,14 |
| Marca y color | 2139,44 / 2139,44 / 2139,44 | 490,47 / 711,19 / 711,19 | 675,04 / 726,56 / 726,56 | 886,49 / 1255,81 / 1296,13 | 1640,97 / 2817,07 / 2886 · 1/50 agotadas |
| Talla global | 59,86 / 59,86 / 59,86 | 36,2 / 37,95 / 37,95 | 47,39 / 52,57 / 52,57 | 90,37 / 104,27 / 108,98 | 139,16 / 223,67 / 249,96 |
| Talla y stock de sucursal | 227,21 / 227,21 / 227,21 | Agotó 2/2 | Agotó 10/10 | Agotó 20/20 | Agotó 50/50 |
| Estante sin coincidencias | 63,05 / 63,05 / 63,05 | 66,37 / 66,72 / 66,72 | 84,2 / 85,06 / 85,06 | 103,32 / 106,35 / 107,03 | 256,53 / 497,3 / 538,48 |
| Cursor | 6,28 / 6,28 / 6,28 | 1,62 / 1,68 / 1,68 | 1,74 / 2,14 / 2,14 | 2,8 / 3,35 / 7,53 | 11,31 / 30,83 / 40,38 |
| Salto profundo | Agotó 1/1 | 8,44 / 8,6 / 8,6 | 9,74 / 10,22 / 10,22 | 16,43 / 18,65 / 22,15 | 26,57 / 61,71 / 61,83 |
| Total exacto | Agotó 1/1 | 12,87 / 14,47 / 14,47 | 15,36 / 16,47 / 16,47 | 23,18 / 24,99 / 25,44 | 46,66 / 96,56 / 99,45 |

| Ruta a 25 sesiones | 10 000 | 50 000 | 100 000 | 250 000 |
|---|---:|---:|---:|---:|
| Código exacto | 9,84 / 19,42 / 38,81 | 5,69 / 21,75 / 25,7 | 4,63 / 14,69 / 17,19 | 4,37 / 15,24 / 15,58 |
| Estilo normalizado | 1375,55 / 2518,98 / 2559,61 | Agotó 50/50 | Agotó 50/50 | Agotó 50/50 |
| Prefijo normalizado | 11,67 / 21,95 / 26,53 | 32,09 / 80,36 / 88,14 | 61,99 / 94,82 / 122,86 | 128,15 / 218,95 / 240,14 |
| Marca y color | 349,4 / 574,44 / 583,68 | 1640,97 / 2817,07 / 2886 · 1/50 agotadas | 2682,31 / 2979,4 / 2979,4 · 34/50 agotadas | Agotó 50/50 |
| Talla global | 116,28 / 181,39 / 206,75 | 139,16 / 223,67 / 249,96 | 94,86 / 188,07 / 214,37 | 101,57 / 185,09 / 189,31 |
| Talla y stock de sucursal | Agotó 50/50 | Agotó 50/50 | Agotó 50/50 | Agotó 50/50 |
| Estante sin coincidencias | 272,79 / 594,66 / 631,81 | 256,53 / 497,3 / 538,48 | 210,35 / 329,68 / 350,64 | 444,94 / 797,72 / 853,25 |
| Cursor | 5,96 / 7,53 / 11,97 | 11,31 / 30,83 / 40,38 | 5,1 / 21,85 / 22,63 | 9 / 18,65 / 22,46 |
| Salto profundo | 10,06 / 20,27 / 34,69 | 26,57 / 61,71 / 61,83 | 53,79 / 96,47 / 110,74 | 206,05 / 438,01 / 595,7 |
| Total exacto | 14,91 / 28,31 / 30,83 | 46,66 / 96,56 / 99,45 | 92,64 / 177,46 / 184,93 | 192,8 / 453,88 / 476,93 |

El escenario «Estante» de la serie usa una sucursal sin coincidencias para ese estante. Sirve para medir una búsqueda vacía. La comprobación de un estante ocupado se efectuó por separado.
 El ensayo adicional del estante con fichas usó la otra sucursal. Devolvió 21 filas en 799,792, 763,631, 816,969 ms de motor.

## Comparación de los cambios de base por separado

Con 250 000 fichas y una sesión, el índice de orden por sí solo conservó la latencia de talla con stock en 218–227 ms. Los tres saltos a la página profunda siguieron agotando los 3 s. Al sumar solamente las dos políticas de productos, el salto bajó a 47–48 ms y marca con color a 46–59 ms. La consulta de talla con stock se agotó en los tres intentos bajo ese mismo conjunto. La búsqueda empezando por stock, que en la sucursal productiva dispersa tardó 1 084 ms, también se agotó en la distribución sintética más densa. El resultado exige medir la selectividad antes de elegir la ruta.

La escritura de 1 000 fichas y 4 000 variantes sintéticas se ensayó cuatro veces con reversión. El motor tomó 484–687 ms con los índices existentes y 501–536 ms al agregar el índice de orden. La variación y el tamaño de muestra impiden estimar la penalización marginal con precisión. La creación del índice de orden tomó 546 ms en esta instalación. El índice de expresiones para talla se midió en lectura y tamaño, y queda pendiente su costo marginal de escritura.

## Navegador y API

Chrome headless, ancho de 390 px y CPU limitada 4×. La prueba de navegador reproduce el listado con 50 000 fichas sintéticas en memoria. Esta medición de cliente excluye red, autenticación remota y RLS. Se tomó una muestra por escenario y las ejecuciones compartieron recursos del anfitrión.

| Acción | Base 10.3.2 | Candidata |
|---|---:|---:|
| Primera página | 661,4 ms | 418,2 ms |
| Estilo exacto | 2,1 ms | 0,9 ms |
| Marca y color | 13,2 ms | 12,3 ms |
| Cambio de sucursal | 16,8 ms | 14,1 ms |
| Recuadro de detalle | 7,1 ms | 4,9 ms |

La prueba en PostgREST aislado verificó que marca y color exactos con filtro de existencia usaron una petición de catálogo y que la ficha conserva saldo por talla. La medición histórica de limpieza con caché (3–5 ms) está en el documento general. El seguimiento de esta fase verifica el regreso inmediato a la lista en caché y la cancelación de consultas. Transferencia real en bytes, latencia de autenticación y percentiles móviles con red de tienda quedan sin muestra comparable.

En producción, los planes usaron una transacción explícita de solo lectura y hasta 3 s por sentencia. Las alternativas empezando por talla y stock se ensayaron como consultas, con 467 ms global y 1 084 ms para Nuevo León en una muestra. Los planes de la consulta lateral agotaron el límite. Estos resultados pertenecen al motor, sin renderizado ni transporte del navegador.

## Reproducción

El [ensayo de capacidad](../claremmscan/tests/rastro-search-capacity.mjs) requiere una base local desechable con el esquema del Supabase de pruebas, `RASTRO_TEST_DEPS` y `RASTRO_SEARCH_DB_URL`. El script comprueba loopback, el nombre concreto de la base de pruebas y el origen sintético de las fichas. La [serie completa en CSV](auditoria/rastro-10.4-capacidad.csv) conserva las 20 combinaciones de volumen, fase y concurrencia con todas sus rutas, percentiles y tiempos agotados. La salida JSON incluye además los recursos utilizados y los censos de datos sintéticos. Los planes a 50 000 fichas amplían la comparación con las políticas por separado.
