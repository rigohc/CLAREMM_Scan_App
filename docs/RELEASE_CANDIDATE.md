# Rastro Fase 7.1

La candidata habilita operaciones por sucursal mediante permisos en servidor, conserva los eventos de inventario y empaqueta el trabajador. La evidencia local usa datos sintéticos y proyectos Supabase independientes.

| Requisito | Evidencia o condición de salida |
| --- | --- |
| Permisos por empresa y sucursal | Matriz automatizada de operador, consulta, administrador y plataforma. Proyecciones de catálogo, movimientos, auditoría, evidencia y reportes |
| Seguridad | Barreras de lectura y escritura, inventario de privilegios, cierre del API histórico para empresas administradas y auditoría de dependencias |
| Compatibilidad CLAREMM | Adopción sintética sobre los mismos UUID. Pares, movimientos, registros SAZ y objetos cotejados, con regla JUÁREZ y admisión de SET para NUEVO LEÓN |
| Trabajador | Imagen reproducible, rol mínimo, TLS en configuración remota, estado operativo, SIGTERM y recuperación tras SIGKILL |
| Volumen | Comparativo de 1 000, 10 000 y 50 000 filas y sonda del escáner |
| Migraciones | Manifiesto, instalación limpia y actualización registrada. Ensayo en copia autorizada pendiente |
| Backup | Procedimiento y simulacro de restauración separado |
| CI/CD | Workflows y paquete de staging. Ejecución alojada, entorno protegido y despliegue de staging sujetos a aprobación |
| Piloto físico y OCR | Protocolo listo. Equipos, muestras autorizadas, medición de costo, TLS remoto y límites de servicios en staging aún pendientes |
| Lanzamiento comercial | Pendiente de validar copia, compatibilidad de escritores, capacidad, seguridad y protocolo físico |

## Rendimiento del ensayo local

| Filas | Encolar archivo por HTTP | Preparar | Encolar confirmación | Confirmar | Movimientos |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 000 | 172 ms | 1,63 s | 142 ms | 4,34 s | 1 000 |
| 10 000 | 1,04 s | 10,08 s | 61 ms | 49,02 s | 10 000 |
| 50 000 | 4,74 s | 53,00 s | 38 ms | 237,05 s | 50 000 |

Cada lote creó un recibo. El lote de 50 000 completó el primer intento. El resumen devolvió 318 bytes en 1,84 s. La primera página por marca tardó 49,7 ms, y el informe congelado de 50 000 filas se generó en 4,88 s. La confirmación local dura aproximadamente cuatro minutos y permanece en una transacción.

El conjunto de 57 muestras del contenedor PostgreSQL registró picos de 272,5 % de CPU, 389,6 MiB de memoria y 20 conexiones, con 140,5 MB adicionales de WAL. Las 49 muestras de un trabajador activo no mostraron espera ni bloqueo. El contador de interbloqueos quedó en cero durante el intervalo. La sonda de captura manual y recibo tardó 378 ms en la misma empresa desde otra sucursal y 449 ms en otra empresa mientras el trabajo estaba activo. Es una observación concurrente de dos solicitudes y no una estimación de p95 ni de conflicto sobre la misma ficha.

Para staging comenzar con un trabajador y un lote activo de hasta 50 000 filas por prueba. Confirmar latencia de escáner, duración, límites del proxy, memoria del cliente y latencia de bloqueos antes de permitir dos cargas simultáneas. La prueba de dos trabajadores confirmó exclusión de reclamo con trabajos pequeños. Los lotes de escala mantuvieron la misma atomicidad y recibos de la Fase 7.

La regresión de búsqueda exacta de `000034` tardó 7,4 ms en Chromium móvil simulado con 50 000 fichas. El índice histórico de fichas para SAZ tuvo dos mediciones locales que cumplieron 200 ms de construcción y 50 ms de búsqueda, y una búsqueda fuera del límite a 98,5 ms. La consistencia del tiempo histórico bajo carga sigue siendo un requisito de rendimiento para staging.

Los [tiempos](../entregables/rastro-phase71/mediciones.json), [el muestreo](../entregables/rastro-phase71/capacidad.jsonl) y las capturas de [inventario móvil](../entregables/rastro-phase71/rc-inventario-sucursal-mobile.png), [escáner en tableta](../entregables/rastro-phase71/rc-escaner-sucursal-tablet.png) y [movimientos en escritorio](../entregables/rastro-phase71/rc-movimientos-sucursal-desktop.png) quedan como evidencia local fuera de Git.

## Evidencia y referencias

- [Permisos por sucursal](BRANCH_PERMISSION_MATRIX.md)
- [Auditoría de seguridad](SECURITY_FINAL_AUDIT.md)
- [Migración CLAREMM](CLAREMM_MIGRATION_PLAN.md)
- [Despliegue y dependencias](DEPLOYMENT_ARCHITECTURE.md)
- [Configuración por ambiente](ENVIRONMENT_MATRIX.md)
- [CI y promoción](CI_CD.md)
- [Respaldo y recuperación](BACKUP_AND_RECOVERY.md)
- [Observabilidad](OBSERVABILITY_RUNBOOK.md)
- [Aceptación integral y física](END_TO_END_ACCEPTANCE.md)
- [Preparación para producción](PRODUCTION_READINESS.md)
