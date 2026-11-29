# Sesiones de inventario

Cada cuenta con permiso de operación elige una empresa autorizada y una sucursal activa. Cuarto, zona y estante son campos de ubicación física. Se pueden registrar y cambiar durante una sesión. Cada captura conserva la ubicación vigente cuando se tomó. Una sesión tiene una sola sucursal. Para cambiarla se pausa o cierra la sesión anterior y se abre otra. Desde el historial se puede continuar una sesión pausada y revisar la evidencia de una cerrada.

## Datos y almacenamiento

| Registro | Datos |
| --- | --- |
| Sesión | UUID, empresa, usuario, sucursal, estado, ubicación, secuencia y fechas de inicio, cambio y cierre |
| Foto | UUID, huella SHA-256 de los bytes de entrada, sesión, sucursal, ubicación, número, origen, fecha de captura, fecha de recepción local, intentos y respuesta OCR |
| Caja observada | Foto y ordinal estable. Una lectura se materializa como captura editable y conserva la transcripción original |
| Captura | UUID, sesión, actor, empresa, sucursal, ubicación, fechas, secuencia, lectura, candidata, cantidad, aclaraciones e intentos |
| Movimiento | Evento `StockIncreased` y recibo de Supabase con variante, movimiento, cantidades y hora oficial |

IndexedDB separa los archivos JPEG de sus metadatos. Cada base pertenece a la pareja empresa y usuario. La bandeja filtra por sucursal, sesión, día de trabajo, ubicación, incidencia, estado y actor del espacio local. En el arranque offline, la PWA puede recuperar durante 24 horas el contexto que se verificó por última vez en el dispositivo. Conserva la cola después de ese plazo y la abre al volver a validar la cuenta. Una configuración local previamente verificada puede encolar confirmaciones offline. El envío exige volver a validar la sesión y contar con el permiso del servidor.

La app pide almacenamiento persistente al navegador al iniciar una sesión. Guarda hasta 1 000 archivos de evidencia y 128 MiB por empresa y usuario. Cada archivo de entrada admite hasta 30 MiB y se comprime a JPEG de hasta 2 MB. Los límites del navegador siguen aplicando. La limpieza explícita retira las imágenes de sesiones cerradas, con al menos 30 días de antigüedad y sin lecturas pendientes asociadas. Conserva secuencia, huella, historial, estado y recibos. Los archivos pendientes quedan protegidos frente a esa limpieza. Al borrar datos del sitio o perder el dispositivo, las capturas locales pendientes se pierden.

## Etiquetas

La futura impresión consume la lista de recibos confirmados de una sesión mediante `labelQueue`. Cada elemento contiene empresa, sucursal, sesión, ubicación, captura, foto, secuencia, ordinal, estilo, color, talla, cantidad y recibo. El orden es secuencia de foto o captura manual y después ordinal de caja. Una aclaración ocupa su propio número de evidencia y queda vinculada a la caja original. Un lote futuro podrá marcar la impresión usando identificadores de recibo y unidad. El contrato actual entrega los datos y el orden físico.
