# Preparación de staging

Usar una instancia de Supabase, un proyecto web y un trabajador dedicados a staging. Preparar cuentas y datos sintéticos. El ensayo en loopback validó los workflows con actionlint, el manifiesto de migraciones, la compilación del worker y la recuperación de un trabajo tras interrumpir su proceso. El lanzamiento del workflow remoto requiere autorización de promoción.

## 1. Preparar el artefacto

1. Confirmar la revisión exacta de `feat/rastro-v2-shell` y los resultados de Rastro CI.
2. Crear o comprobar el entorno protegido `rastro-staging` en GitHub con revisores y restricciones de rama. Asignar `RASTRO_STAGING_RELEASE_ENABLED=1` a ese entorno cuando la promoción esté autorizada. [Entornos y revisión de despliegues](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments)
3. Lanzar **Rastro staging candidate** desde esa rama con la frase `preparar-staging`. El flujo llama a CI y, tras aprobación, produce `rastro-staging-<sha>` con código web, imagen de trabajador, migraciones y sumas de comprobación. Descargar el paquete y ejecutar `sha256sum -c SHA256SUMS`. El workflow termina al empaquetar.

## 2. Inicializar Supabase independiente

1. Confirmar el identificador, región, versión PostgreSQL 17, Auth, Storage y conexión directa de la instancia de staging. Guardar un respaldo antes de actualizar una instancia previamente inicializada. Usar versiones registradas y comprobar el manifiesto `claremmscan/supabase/release-manifest.json`.
2. Usar Supabase CLI `3.4.0` y un directorio temporal con el destino de staging. Comparar el host y la referencia contra el registro autorizado de staging antes del enlace. Instalar con la cuenta de mantenimiento de staging y mantener su token fuera de la shell compartida y de Git. [Flujo de CLI y migraciones de Supabase](https://supabase.com/docs/guides/local-development/cli-workflows)

```sh
RASTRO_STAGING_WORKDIR="$(mktemp -d)"
supabase init --workdir "$RASTRO_STAGING_WORKDIR"
node claremmscan/scripts/rastro-stage-migrations.mjs "$RASTRO_STAGING_WORKDIR"
supabase link --workdir "$RASTRO_STAGING_WORKDIR" --project-ref "$RASTRO_STAGING_PROJECT_REF"
supabase migration list --workdir "$RASTRO_STAGING_WORKDIR" --linked
supabase db push --workdir "$RASTRO_STAGING_WORKDIR" --dry-run
# Aplicar después de revisar el destino, la lista y el respaldo.
supabase db push --workdir "$RASTRO_STAGING_WORKDIR"
```

3. Cotejar el registro de migraciones, RLS, buckets privados, Auth y permisos del trabajador. Ante una instancia existente, aplicar el procedimiento de equivalencia descrito en [DEPLOYMENT_ARCHITECTURE.md](DEPLOYMENT_ARCHITECTURE.md). Los ensayos locales pueden instalar el piloto histórico de claves de lectura como fixture opcional. La lista de instalación de staging es el manifiesto canónico.

## 3. Aprovisionar credenciales y datos de prueba

1. Crear cinco cuentas verificadas y exclusivas de staging, una por rol. Crear un segundo administrador para las pruebas entre empresas y para verificar la colaboración. Guardar accesos en el gestor de secretos del equipo, con caducidad y rotación.
2. Dar al administrador de prueba permisos de alta de un solo uso en `rastro_private.provisioning` y al administrador de plataforma una fila `admin` en `rastro_private.platform_members`. La identidad de plataforma puede mantenerse sin membresía de inventario. Para poblar la lista aprobada de IDs, iniciar sesión como el administrador de prueba contra el proyecto aislado y llamar al RPC autenticado `rastro_tenant_create(p_id, p_profile)` con un UUID nuevo por empresa y el perfil con `name`, `currency` (MXN), `timezone`, `business` (`calzado`) y `branch`. Repetir con la segunda empresa y glosar los IDs en el gestor de staging.
3. Configurar dos sucursales, ubicaciones, roles y alcance con Administración de empresa. Usar invitaciones para incorporar al encargado de sucursal, al operador y a consulta. Cargar fichas de prueba con corridas y medias tallas. Usar el flujo **SUM** para dar existencias a Nuevo León y el escáner para las entradas de Juárez. Generar una foto sintética, crear un lote de etiquetas y preparar un corte SAZ de muestra. Revisar [ORGANIZATION_ONBOARDING.md](ORGANIZATION_ONBOARDING.md) y [las reglas de negocio](REGLAS.md).

## 4. Configurar el proyecto web de staging

Usar un proyecto Vercel dedicado, con raíz `claremmscan`, revisión del paquete aprobado y el entorno Preview delimitado. Restringir el acceso al dominio de staging y revisar la lista de redirecciones de Auth. Incorporar las variables desde el almacén de staging. [Configuración del proyecto Vercel](https://vercel.com/docs/project-configuration/project-settings) · [Variables de entorno](https://vercel.com/docs/environment-variables)

| Variable | Valor |
| --- | --- |
| `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` | URL HTTPS y clave pública del proyecto Supabase de staging |
| `RASTRO_ENVIRONMENT` | `staging` |
| `RASTRO_STAGING_SUPABASE_HOST` | Host exacto de Supabase, sin el esquema |
| `RASTRO_STAGING_ORGANIZATIONS` | UUID autorizados separados por coma |
| `RASTRO_STAGING_CAPABILITIES` | `catalog,scan,labels,operations` para el ensayo integral |
| `CLAREMM_OCR_REQUIRE_AUTH` | `1`. Mantener las claves de proveedores vacías durante las pruebas sintéticas |

La aplicación quedará en `https://<staging-web>/v2/` y la demo en `https://<staging-web>/v2/?demo=1`. Las funciones históricas y sus credenciales requieren revisión específica antes de habilitarlas. Consultar [ENVIRONMENT_MATRIX.md](ENVIRONMENT_MATRIX.md).

## 5. Levantar el trabajador persistente

1. En PostgreSQL de staging crear un login de servicio con contraseña aleatoria para esa instancia, sin privilegios de administración. Conceder `rastro_queue_worker` con `INHERIT TRUE, SET FALSE`. Validar que puede reclamar y completar trabajos y que no puede leer las tablas de inventario. Para preparar un login en loopback se usa `claremmscan/tests/rastro-rc-worker-login.mjs`.
2. Montar la CA de la instancia como archivo de solo lectura. Mantener el archivo de entorno con permisos restringidos. Configurar `RASTRO_QUEUE_DATABASE_URL` con conexión PostgreSQL directa y TLS `sslmode=verify-full`, `RASTRO_QUEUE_ALLOW_REMOTE=1`, `RASTRO_QUEUE_CA_FILE` con la ruta de la CA en el contenedor, y `RASTRO_WORKER_ID` con una identidad única por réplica. Configurar `RASTRO_WORKER_HEALTH_FILE` en `/tmp`.
3. Cargar la imagen aprobada, fijar su identidad de revisión y ejecutarla en un host persistente autorizado con reinicio automático y tiempo de drenaje. Revisar el archivo de salud, los tiempos de concesión y los logs de trabajos de prueba.

```sh
docker load --input worker.tar.gz
docker run -d --name rastro-staging-worker --restart unless-stopped --read-only --tmpfs /tmp \
  --env-file "$RASTRO_STAGING_WORKER_ENV" --stop-timeout 520 \
  -v "$RASTRO_STAGING_CA:/run/rastro/ca.crt:ro" "rastro-worker:rc-$RASTRO_STAGING_SHA"
```

## 6. Validar el entorno y acordar la reversión

- Confirmar rama, hash y URLs de Auth y API. Probar acceso permitido, denegación por sucursal, separación de empresa y revocación incluyendo evidencia. Confirmar captura, precio, corrección, imagen, carga, etiqueta, corte, reporte, cola y PWA con [PRODUCT_ACCEPTANCE.md](PRODUCT_ACCEPTANCE.md).
- Validar que la cola procesa una carga de prueba, conserva el recibo tras reintento y recupera un trabajo si se interrumpe la concesión. Medir el p95 con datos sintéticos de volumen representativo y dejar registro del navegador y dispositivo.
- Si falla una prueba, pausar las capacidades afectadas y detener el trabajador con drenaje. Recoger IDs de trabajo y recibos pendientes. Restaurar la revisión web anterior compatible y, si el esquema exige recuperación, restaurar en una segunda instancia de staging con el respaldo autorizado. Cotejar movimientos y saldos antes de apuntar el tráfico a la instancia recuperada. Seguir [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md) y [OBSERVABILITY_RUNBOOK.md](OBSERVABILITY_RUNBOOK.md).
