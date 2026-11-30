# Despliegue piloto de CLAREMM

El corte se prepara en el repositorio `rigohc/CLAREMM_Scan_App` y utiliza la instalación existente. [URL pública vigente](https://scamapp-phi.vercel.app/) · [Candidata local](http://127.0.0.1:57974/) · [Preflight de base](DATABASE_MIGRATION_STATUS.md)

## Punto de recuperación

| Elemento | Registro |
| --- | --- |
| Rama de despliegue | `main` |
| SHA anterior verificado de `origin/main` | `53cb9332a4aab4a10ebfd207ae8c463652c4caad` |
| Etiqueta de recuperación | `pre-rastro-cutover-claremm-20261130` |
| Vercel publicado en la comprobación | HTTP 200, título `CLAREMM Scan v17` |
| Base publicada en la comprobación | Host igual al configurado en el cliente existente |

Antes de publicar guarda también el identificador del despliegue vigente de Vercel y comprueba que se puede promover en rollback. `git fetch` actualizó las referencias y una simulación de Git terminó sin error. `gh auth status` indicó una credencial inválida para la CLI de PR. Validar permisos de publicación de `main` al cerrar el preflight.

## Configuración progresiva

| Variable | Función |
| --- | --- |
| `RASTRO_ENVIRONMENT=pilot` | Selecciona la estrategia de piloto en la configuración del servidor. |
| `RASTRO_PILOT_SUPABASE_HOST` y `RASTRO_PILOT_ORGANIZATION_ID` | Host HTTPS exacto y UUID ya existente de CLAREMM. Una combinación inválida devuelve indisponibilidad. |
| `RASTRO_PILOT_SCHEMA_READY` | Declaración de que el esquema y los contratos de las capacidades solicitadas fueron cotejados. |
| `RASTRO_PILOT_CAPABILITIES` | Lista explícita de `catalog,normalized,scan,labels,operations` según el preflight. |
| `RASTRO_PILOT_ADOPTED` | Declaración posterior a adopción aprobada y cotejada. Activa el contexto de empresa con permisos por sucursal. |
| `RASTRO_PILOT_WORKER_READY` | Habilita trabajos de carga y reportes durables después de comprobar salud y permisos del worker en el host existente. |

Con el host y UUID verificados y las capacidades avanzadas apagadas, el piloto consulta el Dashboard y el catálogo relacional por los permisos existentes. La captura puede preparar borradores. El saldo oficial cambia solo si la confirmación está habilitada y el servidor devuelve el recibo. OCR queda bloqueado en el piloto hasta habilitar `scan`, debe llevar sesión y sucursal, y el servidor valida empresa y admisión.

Etiquetas requiere captura cloud además de `labels`. Las lecturas de operaciones habilitadas pueden seguir disponibles mientras el procesador está pendiente. Los trabajos nuevos que dependan de la cola requieren la confirmación operativa del worker.

Conserva el contrato `/api/v1` de los agentes. Identifica su organización, modo de autenticación, responsables y escrituras actuales antes de adoptar CLAREMM. Ejecuta los casos que afectan saldo únicamente con autorización específica. El worker persistente se despliega en infraestructura existente al necesitar trabajos durables. [Arquitectura del worker](DEPLOYMENT_ARCHITECTURE.md)

## Promoción en la infraestructura existente

1. Verificar árbol limpio, hacer `git fetch origin --prune` y revisar `git rev-list --left-right --count origin/main...origin/feat/rastro-v2-shell` y los cambios. Si avanzó `main`, resolver el punto de recuperación antes de actualizar la etiqueta. Confirmar que Vercel tiene `main` como rama de producción y conserva la raíz de proyecto.
2. Completar el preflight real y verificar restaurabilidad PostgreSQL y Storage. Obtener la aprobación explícita para cualquier lista de migraciones o adopción. Verificar que las colas de los dispositivos compartidos no queden sin responsable de conciliación.
3. Ejecutar la matriz en [PILOT_VALIDATION.md](PILOT_VALIDATION.md). Preparar la PR a `main` en el repositorio actual. Revisar el artefacto, requerir CI y confirmar el corte y sus credenciales. Conservar la rama de desarrollo y publicar la etiqueta de recuperación junto con la promoción aprobada.
4. Integrar y publicar `main` mediante el flujo existente. Esperar el estado final de Vercel. Identificar el SHA servido, luego comprobar la URL vigente con la matriz posterior. El acta debe anotar hora, deployment, permisos y errores. Verificar las rutas antiguas como redirecciones y las nuevas con recarga.
5. Si fallan Auth, la lectura o el contrato previos, suspender capacidades avanzadas y promover el deployment anterior en Vercel. Registrar por separado el estado de cualquier migración aprobada. La restauración de datos requiere reconciliación de recibos y una decisión explícita. [Configuración Vercel](https://vercel.com/docs/project-configuration)

**Estado actual** · Candidata en validación local. La comparación de esquema y el respaldo reales son requisitos pendientes. La URL publicada conserva la aplicación anterior hasta completar los criterios.
