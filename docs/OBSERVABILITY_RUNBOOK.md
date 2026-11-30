# Observabilidad y atención

| Indicador | Fuente | Umbral inicial para prueba | Respuesta |
| --- | --- | --- | --- |
| Proceso trabajador disponible | Health check de la imagen, `worker.ready` y `worker.connection` | Tres fallos consecutivos | Revisar conexión, CA, rol y estado del contenedor |
| Profundidad y edad de cola | Vista de plataforma y estado de trabajos | Trabajo pendiente por más de 2 minutos con ejecutores disponibles | Revisar saturación, espera y cuota antes de aumentar procesos |
| Arrendamientos vencidos y reintentos | Estados de PostgreSQL y eventos de trabajo | Un vencimiento persistente o tres intentos | Examinar código, liberar el cuello de botella y respetar el recibo existente |
| Latencia de SQL y escáner | Diagnóstico HTTP, duración del trabajador y muestreo de DB | p95 dos veces la línea base para el mismo tamaño | Separar tiempo de gateway, permisos, CPU y bloqueo |
| Errores y consumo OCR | `ocr.response` por correlación y uso agregado | Cuota al 80 % o aumento de 401/403/429/502 | Pausar remotos si hace falta, probar rutas OCR y revisar cupos |
| Capacidad de evidencia | bytes y cupos en administración | 80 % de cupo | Cotejar retención y respaldo, antes de limpieza autorizada |
| Sync, importación y SAZ | Outbox, recibos, códigos de trabajo y revisión | Dos fallos repetidos de sincronización o de la integración | Preservar outbox y archivo. Conciliar cantidades y reenviar con el UUID original |
| Rechazos de autorización | Eventos Auth y errores HTTP agregados | Incremento persistente respecto a la línea base | Confirmar roles, sucursal y expiración. Revocar el acceso afectado si procede |

Conservar correlación y códigos sanitizados. Limitar los diagnósticos a métricas, UUID operativos y estado. El contenido de archivos, fotos, tokens, contraseñas y correo queda fuera de logs operativos. Habilitar métricas por ambiente y comprobar recepción, retención y reglas antes del piloto comercial.
