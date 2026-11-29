# Recorrido y trazabilidad física

1. Seleccionar empresa, sucursal y sesión de captura autorizada.
2. Revisar las unidades confirmadas. Filtrar por fecha, hora, cuarto, zona, estante, estilo, color, marca, talla y estado. El recorrido se abre en la secuencia de adquisición y conserva la caja y la unidad dentro de cada fotografía.
3. Seleccionar una o varias unidades y generar el lote. La posición queda guardada con la plantilla y la instantánea. Dos cajas del mismo producto siguen siendo unidades diferentes. Los historiales con una ubicación, fecha o fotografía ausente la muestran como no registrada.
4. Preparar el envío y verificar qué etiquetas salieron legibles. Se pueden procesar subconjuntos. Un diálogo cancelado o un fallo se registra con motivo. La cancelación evita una confirmación física equivocada.
5. En **Modo recorrido**, revisar la siguiente unidad, ubicación, foto original disponible y datos de producto. Colocar y continuar con una acción por unidad. La tabla del lote admite confirmación múltiple. Una incidencia guarda observaciones con el actor.
6. Un lector configurado como teclado puede introducir la referencia interna. Los navegadores con `BarcodeDetector` también pueden leer una foto. La referencia abre el último lote y enfoca la misma unidad. El código comercial identifica un producto y puede repetirse entre cajas. La localización física usa la referencia Rastro.
7. Para reimprimir, elegir motivo y confirmar el lote. Se reusa la unidad física, se conserva la etiqueta colocada en el historial y se registra una nueva solicitud.

Si varias fotografías o capturas comparten la secuencia por trabajo offline en distintos dispositivos, Rastro muestra la ambigüedad. El operador puede agrupar por cuarto, zona y estante, usar la hora registrada o elegir manualmente el orden y mover unidades. Esas decisiones quedan reflejadas por la posición del lote. Una hora de servidor permite auditoría y desempate técnico. La ubicación física sigue siendo la registrada durante el levantamiento.
