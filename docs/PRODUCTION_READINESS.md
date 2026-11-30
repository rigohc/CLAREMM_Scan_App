# Preparación para producción

## Ruta de despliegue

| Entorno | Procedimiento |
| --- | --- |
| Desarrollo | Instalar las fases originales en un Supabase exclusivo de loopback. Aplicar `rastro-tenants.sql`, `rastro-jobs.sql` y `rastro-saas-reads.sql` en ese orden. Crear cuentas y catálogo sintéticos. |
| Preproducción | Usar proyecto y Storage separados. Validar recuperación de backup, Auth, políticas, límites del proxy, conexión directa del trabajador y alertas de arrendamiento, errores y consumo. Ejecutar la matriz en lectores, móviles y escáneres reales. |
| Producción futura | Aprobar reglas, evaluar base actual y verificar índices y ventanas de migración. Fijar UUID del agente y configurar OCR autenticado. Respaldar esquema, datos y objetos. Habilitar por empresa tras validar el protocolo de escritores existentes. |

El servidor local de prueba usa `RASTRO_LOCAL_TENANTS=1`, las capacidades locales de catálogo, escáner y operaciones correspondientes, la URL y la clave pública de Supabase local. El contenedor del trabajador usa `RASTRO_QUEUE_DATABASE_URL` con un login dedicado miembro de `rastro_queue_worker`. Una conexión remota exige `RASTRO_QUEUE_ALLOW_REMOTE=1` y TLS verificable. `CLAREMM_OCR_REQUIRE_AUTH=1`, `RASTRO_SAAS_ENABLED`, `CLAREMM_AGENT_ORGANIZATION_ID`, `RASTRO_LEGACY_ORGANIZATION_ID` y `RASTRO_DIAGNOSTICS` se gestionan fuera del repositorio. La [matriz de ambientes](ENVIRONMENT_MATRIX.md) detalla la configuración de staging.

## Trabajador

Ejecutar el trabajador en un proceso persistente con Node.js 22 o superior y conexión directa a PostgreSQL. La prueba usó `pg` 8.23.1. Instalar esa dependencia en el directorio independiente que señala `RASTRO_QUEUE_DEPS`. Cargar la URL desde el almacén de secretos del entorno. El usuario de conexión debe tener únicamente el rol de trabajador y los permisos de conexión necesarios.

```sh
npm install --prefix "$RASTRO_QUEUE_DEPS" --omit=dev --save-exact pg@8.23.1
node claremmscan/scripts/rastro-job-worker.mjs
```

Conservar el lockfile resultante en la imagen o el paquete del trabajador. Verificar `worker.ready`, latencia y códigos de `worker.finished`, profundidad de la cola y trabajos vencidos antes de admitir escrituras. Probar con el tráfico y los límites previstos de la instalación, incluidos los proxies de Auth, PostgREST y el cliente web.

## Aceptación pendiente

- **Comercial**. Validar precios, cupos, moneda de integraciones y reglas que habiliten escrituras nuevas.
- **Seguridad**. Probar revocación, sesiones, URLs firmadas, auditoría, dependencias y permisos con los roles de staging. Verificar la adopción de los escritores existentes de CLAREMM antes de activar la empresa administrada.
- **Rendimiento**. Medir el límite del gateway y la memoria de reportes en dispositivos. Comparar planes antes de desplegar los índices del piloto.
- **Operación**. Definir retención de snapshots, alertas, rotación de secretos, recuperación tras caída y dispositivos físicos.

## Rollback

Pausar la incorporación y desactivar el flag del piloto. Detener nuevas reclamaciones y dejar terminar transacciones válidas o recuperar sus arrendamientos. Conservar recibos, auditoría, snapshots y objetos. Revocar de forma temporal la ejecución de las RPC de cola en el ámbito afectado. Revertir la UI mediante un commit y una versión de caché nueva. Una caída completa se ensaya restaurando la copia en una instancia separada y cotejando saldo, libro mayor, Storage y trabajo por UUID antes de restablecer el acceso.

## Estado en Fase 7.1

El [expediente de la candidata](RELEASE_CANDIDATE.md) contiene la matriz de pruebas y condiciones de salida. Las cuentas de sucursal tienen operaciones de escáner, evidencias, etiquetas y trabajos autorizados. Staging puede anunciar capacidades explícitas con host y empresas autorizados. Requiere verificar el entorno y sus permisos antes de un despliegue. El entorno productivo conserva su configuración operativa.

La adopción de CLAREMM requiere aprobación de una copia y validación de los escritores vigentes. El protocolo físico, la verificación de proveedor y costo OCR, la configuración TLS del alojamiento elegido y el ensayo operativo de preproducción son puertas de salida. Acotar el RPO y RTO a medidas comprobadas en ese entorno.
