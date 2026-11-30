# Estado del esquema y respaldo del piloto CLAREMM

## Evidencia del proyecto existente

Se comprobó que la URL vigente de Vercel sigue conectada al mismo proyecto Supabase presente en la configuración local. Se ejecutó un censo con la cuenta de aplicación autorizada. PostgREST devolvió el mismo registro de organización CLAREMM y las dos sucursales activas. Las escrituras de inventario, esquema y Storage quedan fuera del censo.

| Observación de solo lectura | Resultado |
| --- | --- |
| Productos visibles | 54 310 |
| Variantes visibles | 7 305 |
| Movimientos visibles | 5 531 |
| Registros SAZ visibles | 976 |
| Juárez | 6 067 niveles y 8 071 pares |
| Nuevo León | 1 567 niveles y 1 621 pares |
| Evidencia y recibos Rastro | La consulta con el rol disponible devolvió HTTP 404. Falta distinguir el objeto no registrado del alcance de acceso. |
| Buckets | El endpoint de metadatos devolvió HTTP 400 con el rol disponible. La prueba de acceso del administrador y la exportación de objetos quedan pendientes. |

Los conteos se tomaron en consultas separadas y reflejan filas visibles por RLS. Se adjunta el [censo local protegido](../entregables/rastro-cutover/privado/censo-claremm.json) fuera de Git. Antes del corte se debe registrar un snapshot coherente con los escritores pausados y cotejarlo al final.

## Comparación con el manifiesto

| Bloque Rastro | Evidencia en CLAREMM | Acción |
| --- | --- | --- |
| `20261129000001`–`00005` · base relacional, corridas, SAZ, imágenes, stock | Catálogo, stock, sucursales, movimientos y SAZ respondieron a las lecturas. | Cotejar firmas y checksums para identificar SQL instalado manualmente y el estado de RLS. |
| `20261129000006`–`00010` · catálogo, captura, evidencia, etiquetas y operaciones | Recibos y fotos requieren confirmación DBA. | Inventariar comandos, políticas de Storage, tablas y triggers. Habilitar por dependencia verificada. |
| `20261129000011`–`00013` · empresa, cola y lecturas SaaS | Historial y adopción real sin verificar. | Mantener la lectura previa a adopción. Identificar escritores y comprobar privilegios del trabajador. |
| `20261130000001`–`00005` · alcances, ACL, vistas y endurecimiento | Validados en Supabase local sintético. | Comparar contra el esquema real. Solicitar aprobación de la lista exacta. |

El inventario del esquema real y su historial requiere una conexión PostgreSQL autorizada. La salida de `/rest/v1/` con la cuenta de aplicación no resolvió el historial de migraciones. Por ello las versiones pendientes siguen **indeterminadas**. El manifiesto local se instaló y auditó con 51 tablas, 54 funciones con privilegios elevados, 3 vistas, 12 triggers, 123 políticas y dos buckets.

## Preflight y respaldo requeridos antes de publicar

1. Proveer acceso PostgreSQL de lectura a catálogo, historial de migraciones y metadatos de Storage. Ejecutar `psql -X -f claremmscan/scripts/rastro-pilot-preflight.sql` con la conexión de mantenimiento configurada por el gestor de secretos. El script abre una transacción de solo lectura y emite firmas, RLS, triggers, buckets e historial.
2. Comparar con [release-manifest.json](../claremmscan/supabase/release-manifest.json). Para instalaciones manuales, verificar equivalencia de esquemas, firmas, políticas, grants y objetos. Definir las versiones aplicables, su orden, diferencias y reversión. La reparación del historial también requiere aprobación.
3. Relevar dispositivos y meses de cola anterior. Exportar pendientes de la cuenta en Rastro y cotejar los ID originales con movimientos y recibos. Planificar cualquier reproceso individual con autorización de existencias.
4. Generar respaldo PostgreSQL y copia de bytes de Storage en un almacén privado aprobado. Inventariar ruta, tamaño, MIME y SHA-256 de los objetos. Registrar hora, versión, la huella del dump y la restauración verificada. La copia PostgreSQL por sí sola conserva metadatos de objetos. [Respaldo y restauración](BACKUP_AND_RECOVERY.md) · [Documentación de Supabase](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
5. Presentar las versiones exactas y una ventana. Solicitar la aprobación expresa antes de cualquier cambio de esquema o adopción. Preservar UUID y saldo. Para adopción con consumidores verificados, seguir el contrato de [CLAREMM_MIGRATION_PLAN.md](CLAREMM_MIGRATION_PLAN.md).

**Bloqueador registrado** · La sesión actual permite el censo de la aplicación. No dispone de conexión DBA ni rol autorizado para certificar el historial, descargar todos los objetos o restaurar los datos reales. El respaldo real permanece pendiente.
