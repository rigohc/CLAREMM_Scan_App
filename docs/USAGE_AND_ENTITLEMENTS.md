# Planes, cuotas y consumo

El catálogo de planes es independiente de facturación. El plan piloto fija cupos de usuarios, sucursales, trabajos, OCR, capturas y tamaño de evidencias. Los estados de suscripción son piloto, activa y pausada. La administración de plataforma controla el estado y registra motivo. Una pausa detiene la admisión y la ejecución nueva cuando se revalida autoridad.

La admisión mensual UTC de trabajos, capturas y OCR usa una fila por empresa y tipo con actualización condicional atómica. Los reintentos idempotentes de preparación y confirmación conservan su UUID. La captura existente puede continuar su sincronización bajo su recibo. El cupo OCR cuenta admisiones de solicitudes remotas y se conserva junto a los límites de corto plazo de la fase anterior. Los proveedores pueden consumir más de una llamada por solicitud si se usa fallback.

El alta de sucursales y la aceptación de invitaciones bloquean el alcance de administración de la empresa para cotejar plazas. Las evidencias conservan la cuota y el bloqueo de bytes preexistentes. La interfaz muestra los datos de consumo y la configuración del piloto. Para adoptar otro plan se necesita versionar su contrato y coordinar su cupo de Storage antes de habilitarlo. Los precios comerciales y cobros quedan por validar.
