# Respaldo y recuperación

## Contrato del respaldo

Crear un corte consistente con escritores detenidos. Incluir tablas relacionales, Auth, organizaciones y membresías, perfiles privados, pendientes de cola, recibos, auditoría, plantillas, cortes SAZ y referencias de objetos. Conservar versión de software, migraciones instaladas, nombres de buckets, políticas, configuración del entorno y referencias a secretos en su almacén.

El dump de PostgreSQL y los bytes de Storage se exportan por separado. Incluir `product-images`, `product-media` y `rastro-scan-evidence`. Registrar por objeto el bucket, ruta, MIME, bytes y SHA-256. Conservar los archivos cifrados. El inventario de objetos se coteja por ruta y contenido. Los UUID de aplicación, los enlaces de evidencia y los recibos se preservan. En un servicio administrado validar también roles, extensiones, Vault y las claves de Auth con el responsable. [Guía de respaldo y restauración de Supabase](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

## Ensayo aislado

1. Instalar la misma versión del manifiesto en otro proyecto de loopback.
2. Exportar un dump selectivo de datos de `public.*`, `rastro_private.*`, `auth.users` y `auth.identities`. Registrar el inicio y fin del corte.
3. Descargar objetos privados con `rastro-rc-backup.mjs export` y mantener el artefacto fuera de Git.
4. Restaurar datos a una base nueva con las migraciones, cargas por tabla y control de triggers de referencia bajo un rol local de prueba. Restaurar las rutas de Storage con `rastro-rc-backup.mjs restore`.
5. Comparar cantidades, relaciones, huellas de tablas y bytes de evidencia. Validar Auth, auditoría y recibos desde el cliente. Reanudar trabajos solo después de descartar operaciones ya contabilizadas. Una concesión vencida se recupera por el flujo de cola.

Para ejecutar el paso completo en loopback, usar `bash claremmscan/tests/rastro-rc-restore.sh <proyecto-fuente> <proyecto-destino> <estado-fuente> <estado-destino> <carpeta-privada>`. Crear el acceso de servicio del worker en el destino con el alcance de cola y verificar primero el estado del trabajo restaurado, después un único recibo. Las operaciones retenidas en el dispositivo se cotejan por identificador antes de reintentarlas. Una restauración selectiva de Auth conserva usuarios e identidades y requiere volver a iniciar sesión.

Objetivos iniciales para aprobación operativa. RPO de 15 minutos con recuperación puntual y réplica o exportación de Storage. RTO de dos horas para incidentes con pérdida total, sujeto a medir el volumen real y a validar infraestructura, restauración de identidad y disponibilidad de objetos.

El ensayo sintético de volumen exportó datos y objetos en 28 segundos. La restauración con la segunda instancia ya preparada tardó 64 segundos. Coincidieron las huellas de 46 tablas y seis objetos privados. Se recuperaron 50 012 fichas, 61 020 pares, 61 013 movimientos, siete recibos y 50 004 filas de reportes. Las verificaciones dieron cero relaciones cruzadas y cero evidencias respaldadas faltantes. Tras la comparación, el trabajador del contenedor completó el reporte que quedó encolado en el respaldo de prueba.

El ensayo de 10.6 exportó en 1 segundo y restauró en 2 segundos, con el destino preparado. Verificó 53 huellas de tablas, 32 objetos incluidos 16 de `product-media`, Auth por inicio de sesión y un trabajo en cola recuperado en un intento. [Evidencia y límites de la medición](RASTRO_PHASE_10_6.md)
