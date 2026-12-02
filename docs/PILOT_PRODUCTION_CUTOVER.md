# Rastro · Corte de producción del piloto CLAREMM

**El corte sigue pendiente.** El 1 de diciembre de 2026, hora del centro de México, el dominio público entregó CLAREMM Scan v17. Las rutas de Rastro `/login`, `/app/inventario` y `/demo` devolvieron HTTP 404. La configuración pública carece del objeto `pilot`. [Dominio vigente](https://scamapp-phi.vercel.app/)

## Publicación y CI

| Control | Resultado |
| --- | --- |
| Rama principal | `main` remoto en `53cb9332a4aab4a10ebfd207ae8c463652c4caad`. |
| Candidata | `feat/rastro-v2-shell` en `00abeaedd55d773ceb43e43277903874f8aa8d76`. El último SHA remoto contiene los cambios de arranque de Chromium de la Fase 9. |
| Recuperación | La etiqueta local `pre-rastro-cutover-claremm-20261130` apunta a `53cb9332a4aab4a10ebfd207ae8c463652c4caad`. El remoto no contiene la etiqueta. |
| Merge y deployment | La candidata sigue fuera de `main`. Vercel reporta despliegues exitosos para ambos SHA. El dominio público conserva la versión anterior. [Deployment de `main`](https://vercel.com/rigoc/scamapp/Bu2FtB6Vgw8Bb5GcSULZUhT9zBLZ) · [Preview candidato](https://vercel.com/rigoc/scamapp/5MfVCUCUGwxwVhLZUvci5anQCfMe) |
| CI candidata | `quick` pasó. La integración sigue pendiente de conclusión en el paso de auditoría y recorrido de dos empresas. La regresión de etiquetas viene después. [Ejecución CI](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/46815084219) |
| Ajuste de Fase 9.1 | Se acotaron HTTP, WebSocket y llamadas a DevTools. Se separó el recorrido de Chromium del paso SQL para distinguir cuál se detiene. En local pasaron Chromium, el corte de la PWA y un caso simulado de DevTools sin respuesta. En Ubuntu 24.04, Poppler y ZBar confirmaron `R000000001` en el Code 128 y el QR del PDF sintético. El ajuste espera CI remoto. |

## Respaldo y restauración comprobados

| Control | Resultado |
| --- | --- |
| Destino | Imagen AES-256 dentro del directorio local de respaldos de CLAREMM, fuera del repositorio. La copia de producción quedó verificada el 1 de diciembre a las 23:18 CST. Se recalculó y verificó el SHA-256 de la imagen después del ensayo. |
| PostgreSQL | Snapshot de solo lectura del 1 de diciembre de 2026 a las 23:14 CST. El dump de 5,482,921 bytes contiene 57 entradas de datos de tabla, incluidas las de Auth, catálogo, inventario y metadatos de Storage. Se exportaron 15 definiciones de roles sin contraseñas. `pg_restore` leyó todo el archivo y coincidieron los SHA-256. |
| Storage | 1,782 objetos privados, 157,693,588 bytes. La copia coincidió en tamaño y SHA-256 para cada objeto. El inventario de metadatos fue idéntico antes y después de la copia. Se reconstruyeron las 1,782 rutas en un archivo local y se volvió a verificar cada objeto. |
| PostgreSQL restaurado | Base PostgreSQL 17.12 local con socket Unix, sin red ni puertos, y almacenamiento en memoria. Se restauraron esquema, datos, Auth y políticas desde el dump. Para roles administrados se usó el superusuario local como otorgante y se conservaron los grants originales en el respaldo. |
| Esquema y datos | Antes del ensayo coincidieron las 405 entradas de las cuatro migraciones base. Después se conservaron las 36 entradas históricas. El cambio de ACL de `inventory_items` fue el único cambio de ese grupo. Coincidieron 23 comprobaciones de datos y existencias. Se verificó por separado la huella de `product-images`. El segundo bucket, `rastro-scan-evidence`, es el alta esperada del ensayo. |

El ensayo de Storage verificó la recuperación local de los bytes y de sus rutas. La puesta en servicio de los objetos mediante la API de Storage queda sujeta al destino y a sus políticas. El protocolo de restauración en infraestructura administrada debe mapear sus otorgantes y roles. [Guía de Supabase](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

### Existencias y relaciones

| Alcance | Snapshot de producción | Restauración anterior al ensayo | Restauración posterior al ensayo |
| --- | ---: | ---: | ---: |
| Juárez | 8,071 | 8,071 | 8,071 |
| Nuevo León | 1,621 | 1,621 | 1,621 |
| Total | **9,692** | **9,692** | **9,692** |

La comparación también coincidió por sucursal, producto y texto de talla. La huella de las filas existentes conserva UUID, códigos alfanuméricos, ceros iniciales, precios, referencias de imágenes, variantes, corridas, usuarios de Auth, movimientos y SAZ. Los candidatos a duplicado y las anomalías conocidas se conservaron. El snapshot contiene 54,310 productos, 7,305 variantes, 5,531 movimientos y 976 registros SAZ. Falta el censo de la ventana de corte, que debe cotejarse después de publicar.

## Paquete exacto para aprobación

Las 14 versiones de abajo se ejecutaron en el orden del manifiesto sobre la copia real restaurada. Duración de pared por archivo en la Mac, incluida la conexión local al contenedor. Resultado `OK` significa que el SQL terminó y el cotejo posterior preservó los datos anteriores. El ensayo tuvo `lock_timeout` de ocho segundos, sin tráfico de producción. La duración no mide el tiempo de espera que causaría un escritor activo.

| Orden · versión | Objetos y dependencia | Duración · resultado | Riesgo y recuperación |
| --- | --- | ---: | --- |
| 1 · `20261129000005` | Función `claremm_increase_stock`, reutilización de talla y protección Juárez sobre la base relacional. | 338 ms · OK | Cambia escrituras directas de talla y saldo. Pausar escritores, verificar recibos y usar el snapshot si la integridad diverge. |
| 2 · `20261129000006` | Normalizadores, índice por estilo, `rastro_catalog_events` y comandos. Depende de catálogo, corridas, imágenes e ICU. | 8,026 ms · OK | `REINDEX` requiere ventana con escritores pausados. Mantener `catalog` y `normalized` apagados hasta cotejar índices y consultas. |
| 3 · `20261129000007` | Recibos de escáner y RPC de confirmación. Depende de los contratos de aumento y catálogo. | 241 ms · OK | Cambia el camino de confirmación. Mantener `scan` apagado si falla el contrato, conservar ID de recibo y conciliar antes de cualquier replay. |
| 4 · `20261129000008` | Sesiones, fotos, capturas y bucket privado de evidencia. Depende de recibos y Storage. | 236 ms · OK | Requiere validar permisos y ciclo de vida de evidencia. Mantener `scan` apagado y conservar los dos manifiestos de Storage. |
| 5 · `20261129000009` | Plantillas, lotes, unidades y eventos de etiquetas. Depende de sesión y unidades confirmadas. | 286 ms · OK | Reimpresión debe conservar identidad. Mantener `labels` apagado hasta verificar PDF, Code 128, QR y saldo. |
| 6 · `20261129000010` | Lotes y líneas de carga, recibos y conciliación. Depende de stock y SAZ. | 340 ms · OK | Riesgo de doble aplicación si se repiten lotes. Mantener `operations` apagado y cotejar recibos antes de recuperar saldos. |
| 7 · `20261129000011` | Empresa administrada, roles de negocio, scopes, políticas y RPC. Depende de los módulos anteriores. | 292 ms · OK | Cambia RLS y acceso por empresa. Mantener adopción desactivada, cotejar usuarios históricos y volver al dominio anterior si falla lectura. |
| 8 · `20261129000012` | Cola, reportes durables y rol del worker. Depende de empresa y operaciones. | 233 ms · OK | Riesgo de reprocesar trabajos. Mantener el worker apagado y comprobar concesiones y recibos antes de reactivar. |
| 9 · `20261129000013` | Índices y RPC de lectura SaaS por empresa y sucursal. Depende del catálogo y del contexto gestionado. | 342 ms · OK | Puede bloquear durante creación de índices. Mantener la lectura inicial relacional si las mediciones no cierran. |
| 10 · `20261130000001` | Predicados por sucursal, función interna de aumento y wrappers. Depende de la base de fase 7 y `20261129000005`. | 238 ms · OK | Cambia el límite entre sucursales. Probar rechazo del `viewer`, acceso autorizado y recibos antes de activar confirmaciones. |
| 11 · `20261130000002` | Retira grants de tablas históricas y crea contrato de adopción. Depende de contexto y cola. | 239 ms · OK | Puede afectar un consumidor antiguo del archivo. Auditar agentes y recuperar ACL o snapshot previa autorización si hay regresión. |
| 12 · `20261130000003` | Retira ejecución anónima de helpers. Depende de RLS, Storage y rol del worker. | 185 ms · OK | Puede afectar rutas antiguas sin sesión. Verificar la lectura autenticada y validar permisos antes de restaurar un grant. |
| 13 · `20261130000004` | Retira grants de tres vistas relacionales y SAZ. Depende de vistas, roles y ACL. | 177 ms · OK | Puede afectar informes anónimos antiguos. Verificar consumidores autenticados antes de activar el piloto. |
| 14 · `20261130000005` | Política restrictiva de catálogo `rastro_catalog_read_scope`. Depende de empresa y asignación por sucursal. | 185 ms · OK | Puede reducir visibilidad de catálogo. Verificar una cuenta de cada rol y suspender capacidades si el alcance es incorrecto. |

**Pendiente de una aprobación consolidada** para las 14 filas. El paquete excluye migraciones opcionales, registro retrospectivo de las cuatro bases y la llamada a `adopt_claremm`. La ejecución sobre producción y una restauración real quedan reservadas a una ventana autorizada. [Manifiesto](../claremmscan/supabase/release-manifest.json) · [Plan de recuperación](BACKUP_AND_RECOVERY.md)

## Permisos y condiciones del corte

1. El propietario elige dos identidades reales. En Supabase abierto en el proyecto actual, **Authentication → Users** permite verificar si ya existen o invitarlas por su correo autorizado. En **Table Editor → public.organization_members** registrar `organization_id` de CLAREMM, `user_id` de la identidad y el `role` autorizado. Usar `viewer` para consulta y `operator` para operación. Si la identidad ya tiene una membresía, contrastar los permisos con su responsable. El contrato histórico permite editar a un operador de la empresa. Para limitarlo a una sucursal, dejar pendiente su asignación hasta verificar el modelo de scopes correspondiente.
2. La copia de producción contiene una membresía administrativa de CLAREMM y ninguna `viewer` u `operator`. En el ensayo aislado, se probó cada rol antes y después de las migraciones mediante transacciones revertidas. `viewer` leyó las dos sucursales y la actualización de prueba afectó cero filas. `operator` obtuvo el permiso esperado del contrato histórico. La asignación por sucursal de un operador gestionado requiere sus dependencias y validación aparte. Las cuentas reales aún deben verificarse en el preview protegido.
3. Identificar a los responsables de los consumidores de `/api/v1` con registros de Vercel. La auditoría previa encontró 1,351 movimientos con el prefijo histórico `api-v1:`. Por cada dispositivo, cotejar su cola y perfil anterior con recibos y dejar las excepciones para conciliación autorizada. [Operación piloto](PILOT_LIVE_OPERATIONS.md)
4. Mantener `catalog`, `normalized`, `scan`, `labels` y `operations` apagados para la primera publicación de lectura. Mantener también `RASTRO_PILOT_ADOPTED=0` y `RASTRO_PILOT_WORKER_READY=0`. Antes del corte, comprobar preview, login y consulta real, conciliación, CI verde del SHA exacto y disponibilidad de la recuperación. Una vez superados los controles, publicar la etiqueta e integrar `main`. [Capacidades](PILOT_CAPABILITY_MATRIX.md) · [Aceptación](PILOT_UAT.md)

La aplicación pública aún carece de las rutas de Rastro. Quedan pendientes CI del SHA final, identidades reales y alcance de roles, conciliación de dispositivos, comprobación del preview y validación posterior a la publicación. Las 14 migraciones se ejecutaron exclusivamente en la copia aislada. No se cambiaron existencias productivas, ni se ejecutó adopción.
