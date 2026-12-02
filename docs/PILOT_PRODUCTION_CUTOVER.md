# Rastro · Corte de producción del piloto CLAREMM

**Rastro está publicado y opera en modo consulta con el inventario real de CLAREMM.** El 2 de diciembre de 2026 se comprobó que el HTML del dominio público coincide byte por byte con el archivo del SHA publicado. [Dominio de producción](https://scamapp-phi.vercel.app/)

## Publicación efectiva

| Control | Resultado |
| --- | --- |
| Repositorio y SHA | `rigohc/CLAREMM_Scan_App`. `main` remoto avanzó por fast-forward a `7b828f6b8340aed2e9edbfeb47d444e6bb98f7d5`. |
| CI | `quick` e `integration` pasaron para el SHA exacto. También terminó en verde la ejecución posterior en `main`. La integración comprobó Code 128, QR, login sintético, PWA y conservación de colas. [CI de la candidata](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/46821755145) · [CI de `main`](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/46833801549) |
| Deployment de producción | El proyecto existente `rigoc/scamapp` publicó el SHA verificado. El dominio respondió HTTP 200 con el título `Rastro · Tu inventario. Bajo control.` [Deployment en Vercel](https://vercel.com/rigoc/scamapp/GyGedviKDeg8qLTBd3yWgahM4qKY) |
| Recuperación | Se publicó `pre-rastro-cutover-claremm-20261130`. La etiqueta resuelve a `53cb9332a4aab4a10ebfd207ae8c463652c4caad`, el punto de recuperación de la versión anterior. [Etiqueta de GitHub](https://github.com/rigohc/CLAREMM_Scan_App/tree/pre-rastro-cutover-claremm-20261130) |
| Rutas | `/login`, `/app/inicio`, `/app/inventario`, `/demo`, `/v2` y `/sw.js` respondieron HTTP 200. `/rastro` redirigió a `/` con HTTP 307. |

## Respaldo y restauración comprobados

| Control | Resultado |
| --- | --- |
| Destino | Imagen AES-256 dentro del directorio local de respaldos de CLAREMM, fuera del repositorio. La copia de producción quedó verificada el 1 de diciembre a las 23:18 CST. Se recalculó y verificó el SHA-256 de la imagen después del ensayo. |
| PostgreSQL | Snapshot de solo lectura del 1 de diciembre de 2026 a las 23:14 CST. El dump de 5,482,921 bytes contiene 57 entradas de datos de tabla, incluidas las de Auth, catálogo, inventario y metadatos de Storage. Se exportaron 15 definiciones de roles sin contraseñas. `pg_restore` leyó todo el archivo y coincidieron los SHA-256. |
| Storage | 1,782 objetos privados, 157,693,588 bytes. La copia coincidió en tamaño y SHA-256 para cada objeto. El inventario de metadatos fue idéntico antes y después de la copia. Se reconstruyeron las 1,782 rutas en un archivo local y se volvió a verificar cada objeto. |
| PostgreSQL restaurado | Base PostgreSQL 17.12 local con socket Unix, sin red ni puertos, y almacenamiento en memoria. Se restauraron esquema, datos, Auth y políticas desde el dump. Para roles administrados se usó el superusuario local como otorgante y se conservaron los grants originales en el respaldo. |
| Esquema y datos | Antes del ensayo coincidieron las 405 entradas de las cuatro migraciones base. Después se conservaron las 36 entradas históricas. El cambio de ACL de `inventory_items` fue el único cambio de ese grupo. Coincidieron 23 comprobaciones de datos y existencias. Se verificó por separado la huella de `product-images`. El segundo bucket, `rastro-scan-evidence`, es el alta esperada del ensayo. |

El ensayo de Storage verificó la recuperación local de los bytes y de sus rutas. La puesta en servicio de los objetos mediante la API de Storage queda sujeta al destino y a sus políticas. El protocolo de restauración en infraestructura administrada debe mapear sus otorgantes y roles. [Guía de Supabase](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

## Verificación de datos

| Alcance | Antes de migraciones · 00:16 CST | Después de migraciones · 01:30 CST | Después del despliegue · 09:09 CST |
| --- | ---: | ---: | ---: |
| Juárez | 8,071 | 8,071 | 8,071 |
| Nuevo León | 1,621 | 1,621 | 1,621 |
| Total de pares | **9,692** | **9,692** | **9,692** |
| Productos | 54,310 | 54,310 | 54,310 |
| Variantes | 7,305 | 7,305 | 7,305 |
| Movimientos | 5,531 | 5,531 | 5,531 |
| Registros SAZ | 976 | 976 | 976 |

El propietario confirmó que los agentes de escritura estaban pausados y las colas de Juárez y Nuevo León conciliadas o vacías antes de ejecutar. `claremm-maintenance` se usó para DDL y `claremm-preflight` para los censos y cotejos. El pooler ignora la opción de inicio de solo lectura. Con autorización del propietario se usaron transacciones explícitas `BEGIN READ ONLY`, se verificó `transaction_read_only=on` dentro de cada una y se cerró con `ROLLBACK`.

Las 441 entradas previas y las 1,036 posteriores coincidieron con el ensayo. Se conservaron las 36 entradas históricas con el cambio de ACL previsto. Las 23 huellas existentes coincidieron antes y después en datos de aplicación, Auth, corridas, precios, existencias por sucursal, producto y talla, movimientos y SAZ. También coincidió la huella del bucket `product-images`. El catálogo incorporó el bucket privado `rastro-scan-evidence` previsto por la migración. El cotejo posterior se repitió tras un timeout de conexión. El segundo intento pasó y las migraciones se aplicaron una sola vez.

Ocho comprobaciones adicionales confirmaron RLS de catálogo e inventario, retiro de permisos del archivo histórico, ejecución autenticada de RPC de catálogo e imágenes, ambos buckets privados, worker sin login y ausencia de adopciones. El GET autenticado de `/api/v1/branches` respondió HTTP 200 con las dos sucursales después de publicar.

## Migraciones ejecutadas

Las 14 versiones autorizadas se aplicaron en producción el 2 de diciembre, entre las 00:17:38 y las 00:18:27 CST. Sus SHA-256 coincidieron con el ensayo. Tiempo total medido de **49.309 segundos**. La bitácora privada registra el inicio, el fin y el código de salida por archivo. La columna de ensayo conserva los resultados de la restauración local.

| Orden · versión | Objetos y dependencia | Ensayo · resultado | Producción | Riesgo y recuperación |
| --- | --- | ---: | ---: | --- |
| 1 · `20261129000005` | Función `claremm_increase_stock`, reutilización de talla y protección Juárez sobre la base relacional. | 338 ms · OK | 2.129 s · OK | Cambia escrituras directas de talla y saldo. Pausar escritores, verificar recibos y usar el snapshot si la integridad diverge. |
| 2 · `20261129000006` | Normalizadores, índice por estilo, `rastro_catalog_events` y comandos. Depende de catálogo, corridas, imágenes e ICU. | 8,026 ms · OK | 9.109 s · OK | `REINDEX` requiere ventana con escritores pausados. Mantener `catalog` y `normalized` apagados hasta cotejar índices y consultas. |
| 3 · `20261129000007` | Recibos de escáner y RPC de confirmación. Depende de los contratos de aumento y catálogo. | 241 ms · OK | 1.996 s · OK | Cambia el camino de confirmación. Mantener `scan` apagado si falla el contrato, conservar ID de recibo y conciliar antes de cualquier replay. |
| 4 · `20261129000008` | Sesiones, fotos, capturas y bucket privado de evidencia. Depende de recibos y Storage. | 236 ms · OK | 4.485 s · OK | Requiere validar permisos y ciclo de vida de evidencia. Mantener `scan` apagado y conservar los dos manifiestos de Storage. |
| 5 · `20261129000009` | Plantillas, lotes, unidades y eventos de etiquetas. Depende de sesión y unidades confirmadas. | 286 ms · OK | 3.453 s · OK | Reimpresión debe conservar identidad. Mantener `labels` apagado hasta verificar PDF, Code 128, QR y saldo. |
| 6 · `20261129000010` | Lotes y líneas de carga, recibos y conciliación. Depende de stock y SAZ. | 340 ms · OK | 3.925 s · OK | Riesgo de doble aplicación si se repiten lotes. Mantener `operations` apagado y cotejar recibos antes de recuperar saldos. |
| 7 · `20261129000011` | Empresa administrada, roles de negocio, scopes, políticas y RPC. Depende de los módulos anteriores. | 292 ms · OK | 9.282 s · OK | Cambia RLS y acceso por empresa. Mantener adopción desactivada, cotejar usuarios históricos y volver al dominio anterior si falla lectura. |
| 8 · `20261129000012` | Cola, reportes durables y rol del worker. Depende de empresa y operaciones. | 233 ms · OK | 2.870 s · OK | Riesgo de reprocesar trabajos. Mantener el worker apagado y comprobar concesiones y recibos antes de reactivar. |
| 9 · `20261129000013` | Índices y RPC de lectura SaaS por empresa y sucursal. Depende del catálogo y del contexto gestionado. | 342 ms · OK | 2.181 s · OK | Puede bloquear durante creación de índices. Mantener la lectura inicial relacional si las mediciones no cierran. |
| 10 · `20261130000001` | Predicados por sucursal, función interna de aumento y wrappers. Depende de la base de fase 7 y `20261129000005`. | 238 ms · OK | 3.683 s · OK | Cambia el límite entre sucursales. Probar rechazo del `viewer`, acceso autorizado y recibos antes de activar confirmaciones. |
| 11 · `20261130000002` | Retira grants de tablas históricas y crea contrato de adopción. Depende de contexto y cola. | 239 ms · OK | 1.892 s · OK | Puede afectar un consumidor antiguo del archivo. Auditar agentes y recuperar ACL o snapshot previa autorización si hay regresión. |
| 12 · `20261130000003` | Retira ejecución anónima de helpers. Depende de RLS, Storage y rol del worker. | 185 ms · OK | 1.600 s · OK | Puede afectar rutas antiguas sin sesión. Verificar la lectura autenticada y validar permisos antes de restaurar un grant. |
| 13 · `20261130000004` | Retira grants de tres vistas relacionales y SAZ. Depende de vistas, roles y ACL. | 177 ms · OK | 1.407 s · OK | Puede afectar informes anónimos antiguos. Verificar consumidores autenticados antes de activar el piloto. |
| 14 · `20261130000005` | Política restrictiva de catálogo `rastro_catalog_read_scope`. Depende de empresa y asignación por sucursal. | 185 ms · OK | 1.297 s · OK | Puede reducir visibilidad de catálogo. Verificar una cuenta de cada rol y suspender capacidades si el alcance es incorrecto. |

La ejecución se limitó a estas 14 versiones. El historial retrospectivo de las migraciones base y los SQL opcionales quedaron fuera. `adopt_claremm` no se ejecutó. [Manifiesto](../claremmscan/supabase/release-manifest.json) · [Plan de recuperación](BACKUP_AND_RECOVERY.md)

## Capacidades y validación en el dominio real

| Capacidad o prueba | Resultado |
| --- | --- |
| Configuración del piloto | HTTP 200, mismo host Supabase y UUID CLAREMM esperados. `managed=false`, `workerReady=false`, `capabilities=[]`. |
| Cuenta e inventario | La cuenta administrativa existente inició sesión con HTTP 200 de Auth. El dashboard cargó y el Inventario recibió lecturas HTTP 200 del catálogo real. El selector mostró Juárez y Nuevo León. |
| Ficha, precio y corrida | La búsqueda de `000034` devolvió la ficha real. Se verificaron precio, corrida y navegación a 390 px sin desbordamiento. |
| Fotografías privadas | Una ficha de control con foto mostró su imagen en el navegador. La API de Storage devolvió URLs firmadas correctamente. |
| Búsqueda `COS901` | La consulta autenticada devolvió HTTP 500 y PostgreSQL reportó `57014` por `statement_timeout`. El catálogo contiene tres fichas activas de ese estilo. Queda pendiente corregir el tiempo de respuesta de esa búsqueda. |
| Capacidades avanzadas | `catalog`, `normalized`, `scan`, `labels` y `operations` permanecen deshabilitadas. El piloto está disponible para consulta. Las operaciones de escritura conservan su proceso de verificación específico. |

Las pruebas en producción usaron la cuenta existente y operaciones de lectura del inventario. El censo posterior al despliegue mantuvo los 9,692 pares, las mismas fichas, variantes, relaciones SAZ y movimientos. Se conservó el deployment anterior como punto de recuperación. [Deployment anterior](https://vercel.com/rigoc/scamapp/Bu2FtB6Vgw8Bb5GcSULZUhT9zBLZ)
