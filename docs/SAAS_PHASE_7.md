# Rastro Fase 7

El piloto incorpora empresas administradas, altas autorizadas, invitaciones, permisos por sucursal, administración y trabajos durables. Está aislado de producción.

## Documentos

- [Arquitectura y auditoría inicial](SAAS_ARCHITECTURE.md)
- [Contexto empresarial](TENANT_MANAGEMENT.md)
- [Matriz de roles](ROLES_AND_PERMISSIONS.md)
- [Alta de empresa](ORGANIZATION_ONBOARDING.md)
- [Políticas de inventario](INVENTORY_POLICIES.md)
- [Procesamiento durable](JOB_PROCESSING.md)
- [Seguridad comercial](SAAS_SECURITY.md)
- [Planes y cuotas](USAGE_AND_ENTITLEMENTS.md)
- [Despliegue y rollback](PRODUCTION_READINESS.md)

## Montaje de pruebas

Aplicar las fases relacionales, Escáner, Etiquetas y Operaciones antes de los tres SQL del piloto. Crear un login de pruebas con pertenencia a `rastro_queue_worker` y guardar su URL local en un archivo privado. Guardar las variables de estado de la instancia Supabase local en un segundo archivo privado. Usar únicamente datos sintéticos.

```sh
RASTRO_TEST_QUEUE_URL_FILE=/ruta/worker.url RASTRO_SUPABASE_STATUS_FILE=/ruta/supabase.env \
  RASTRO_TEST_DEPS=/ruta/supabase-js RASTRO_TEST_PG_DEPS=/ruta/pg \
  RASTRO_SAAS_SCALE=1 RASTRO_SAAS_METRICS=entregables/rastro-phase7/mediciones.json \
  node claremmscan/tests/rastro-saas-http.mjs
node claremmscan/tests/rastro-ocr.js
node claremmscan/tests/inventory-search.js
```

El navegador de ensayo usa `RASTRO_SAAS_FIXTURE` generado por la prueba HTTP y `RASTRO_CLOUD_BROWSER_SDK` con la copia local del SDK. Ejecutar `node claremmscan/tests/rastro-v2.js entregables/rastro-phase7` y eliminar el archivo de sesión al terminar.

## Verificación en entorno aislado

| Superficie | Resultado comprobado |
| --- | --- |
| Auth y Supabase | Alta autorizada, cambio de empresa, preferencia, invitación vinculada al correo, separación por sucursal, revocación, suspensión y reactivación. Se rechazaron accesos a datos, imágenes privadas y escrituras directas entre empresas. |
| Cuotas y permisos | Dos admisiones OCR de cinco solicitudes concurrentes con cupo temporal de dos. Administración de plataforma sin acceso a inventario. El trabajador pudo ejecutar sus RPC y se le denegó la lectura del payload privado. |
| Procesamiento durable | Reclamo, expiración, recuperación y rechazo del token anterior. Reintento idempotente, cancelación pendiente y revalidación de suspensión y revocación. En un lote mixto se confirmó la fila aplicable y se conservó el rechazo de la otra fila. El reporte congelado conservó dos pares después de que el saldo subió a cinco. |
| Navegador | Administración, cambio de empresa, caché rechazada al cambiar de identidad offline y acceso a trabajos. Perfiles de 320, 375, 414, 768 y 1 440 px. |
| Regresión | Auth, PostgREST, inventario, Storage, escáner local y nube, impresión, carga y conciliación SAZ en Supabase aislado y Chromium. El índice de 50 000 fichas resolvió `000034` en 5,9 ms en Chromium con perfil móvil y CPU 4×. `00` esperó más dígitos. |

## Mediciones locales con datos sintéticos

| Filas | Encolar archivo por HTTP | Preparar en PostgreSQL | Encolar confirmación por HTTP | Confirmar en el trabajador | Movimientos registrados |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 000 | 120 ms | 1,49 s | 59,1 ms | 4,70 s | 1 000 |
| 10 000 | 811 ms | 10,16 s | 54,4 ms | 47,80 s | 10 000 |
| 50 000 | 3,34 s | 49,64 s | 174,3 ms | 258,25 s | 50 000 |

La primera confirmación de 50 000 filas agotó el límite inicial de 235 segundos. Se comprobó que dejó cero movimientos visibles. El proceso Node, configurado con 480 segundos, completó el mismo trabajo en el segundo intento con un recibo y 50 000 movimientos. La latencia HTTP de esa fila se midió en un ensayo separado con el mismo volumen y se canceló antes de escribir saldo.

Con 50 000 variantes, el resumen entregó 318 bytes en 2,17 s y la primera página ordenada por marca tardó 90,2 ms. El reporte congeló 50 000 filas en 4,77 s, y se verificaron sus cursores iniciales y finales. Las cifras corresponden al entorno local y requieren repetición con la infraestructura y la concurrencia de preproducción.

## Evidencia local

- [Selección de empresa en escritorio](../entregables/rastro-phase7/rastro-empresa-desktop.png)
- [Trabajos en móvil](../entregables/rastro-phase7/rastro-trabajos-mobile.png)
- [Administración de plataforma en tableta](../entregables/rastro-phase7/rastro-plataforma-tablet.png)
- [Mediciones sintéticas en JSON](../entregables/rastro-phase7/mediciones.json)

Las capturas y mediciones se generan fuera del control de versiones en `entregables/rastro-phase7`.

Las cuentas asignadas a una sola sucursal pueden consultar su saldo y solicitar informes. Las escrituras que aún dependen de permisos empresariales requieren una migración por módulo. La activación comercial requiere validar infraestructura, límites del proxy, recuperación, seguridad y dispositivos físicos según el [plan de despliegue](PRODUCTION_READINESS.md).
