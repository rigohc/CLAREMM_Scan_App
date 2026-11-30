# Arquitectura de despliegue

La PWA y la API siguen en el alojamiento web. Supabase mantiene Auth, PostgreSQL y Storage. Un proceso persistente lee la cola con conexión PostgreSQL directa. El trabajador usa un login individual, con herencia del rol `rastro_queue_worker`, y sin acceso a las tablas de inventario. TLS verifica CA y nombre del host en conexiones remotas. Los datos y recibos se guardan en PostgreSQL.

```sh
docker build -t rastro-worker:rc -f claremmscan/worker/Dockerfile claremmscan
docker run --read-only --tmpfs /tmp --env-file /ruta/worker.env --stop-timeout 520 rastro-worker:rc
```

La imagen fija Node.js 24.22.3 y el digest base. `npm ci` verifica el lockfile. El proceso corre como usuario Node y recibe SIGTERM mediante la forma ejecutable del entrypoint. Deja de reclamar y termina la transacción activa. La salida abrupta deja una concesión recuperable. En reposo el proceso actualiza su indicador privado. Durante un trabajo el indicador registra ejecución hasta el límite de consulta. Los logs incluyen identidad, trabajo, estado, código y tiempo sin parámetros del archivo ni credenciales. [Referencia de Docker](https://docs.docker.com/reference/dockerfile/) · [Versión LTS de Node.js](https://nodejs.org/en/blog/release/v24.22.3)

| Alojamiento persistente | Evaluación |
| --- | --- |
| VM administrada o host Docker existente | Control del tiempo de apagado, red y CA. Requiere administración, alertas y reinicio automático |
| Render Background Worker | Ejecución continua sin entrada pública. Validar tiempo de drenaje, región, salida hacia Supabase y costo antes de seleccionar |
| Plataforma web con funciones HTTP | Adecuada para PWA y API. La confirmación de lotes queda en el proceso persistente |

Las opciones quedan por probar en staging con carga y red representativas. [Documentación de Background Workers](https://render.com/docs/background-workers)

## Migraciones

`release-manifest.json` ordena los SQL por versión y registra el punto de la Fase 7. Se necesita PostgreSQL 17, schemas Auth y Storage y la configuración de la CLI. `rastro-stage-migrations.mjs` verifica nombres, orden y los bytes ya preparados. Usar el registro de migraciones de Supabase. Los scripts históricos opcionales quedan fuera de la instalación normal.

| Etapa | Antes y después | Reversión |
| --- | --- | --- |
| Base relacional hasta `20261129000013` | Cotejar esquema, buckets privados, versión, dependencias y registro activo. Verificar catálogo, escáner, SAZ y etiquetas | Restauración de checkpoint en otra instancia, con conciliación |
| Sucursales `20261130000001` | Comprobar las firmas exactas y los cambios de alcance. Probar asignadas, ocultas y otra empresa | Pausar capacidades de staging. Recuperar desde copia si se requiere revertir el esquema |
| Históricos y adopción `20261130000002` | Auditar tablas opcionales, cotejar saldos y rutas de cada escritor | Mantener el UUID histórico hasta completar la migración de escritores |
| ACL `20261130000003` | Cotejar EXECUTE de Auth, usuario de servicio y trabajador | Validar contratos y propietarios antes de reaplicar una versión anterior |
| Vistas `20261130000004` | Cotejar `security_invoker` y retiro de grants anónimos para las tres vistas de inventario y SAZ | Restaurar solo mediante un manifiesto revisado y una prueba de permisos |
| Catálogo `20261130000005` | Verificar que el piloto histórico de lectura preserve la exclusión de cuentas suspendidas y de sucursal | Conservar la política restrictiva al ajustar índices y lecturas |

En instalaciones con SQL aplicado manualmente, revisar firmas y diferencias en una copia. Registrar el baseline solo después de demostrar equivalencia. [Migraciones locales de Supabase](https://supabase.com/docs/guides/local-development/database-migrations)
