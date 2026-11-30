# Aceptación integral

El recorrido automatizado crea dos empresas independientes. Cada una incorpora administrador, operador y consulta, sucursal inicial, otra asignable y una oculta. El operador reserva evidencia sintética, registra lectura simulada, revisa, confirma, consulta saldo y trazabilidad, imprime PDF, coloca y reimprime. Después prepara carga, conciliación y reporte congelado, y coteja los recibos y la auditoría. La matriz prueba accesos de otro rol, otra sucursal y otra empresa, así como revocación, suspensión y recuperación.

Las pruebas de navegador cubren la PWA, búsqueda exacta `000034`, espera para `00`, reanudación offline y separación de sesión. Las pruebas HTTP y de artefactos trabajan con Supabase aislado. El envío al diálogo y el contenido PDF se verifican en software.

## Piloto físico por autorizar

| Equipo y escenario | Evidencia de aceptación |
| --- | --- |
| Android e iPhone | Cámara, captura manual, rotación, recarga offline y recibo único tras recuperar señal |
| Tableta y computadora | Selección de empresa y sucursal, lectura de lotes, contraste, navegación y salida de sesión |
| Impresora térmica y lector | Papel y DPI reales, margen, orden, alineación, lectura Code 128/QR, reimpresión y colocación |
| Conexión intermitente | Subida incompleta, pérdida de respuesta, reconexión, cambio de operador y recuperación de cola |
| Etiquetas reales autorizadas | Consentimiento, variedad de luz, desgaste, cajas múltiples y tallas medias. Conservar evidencia según autorización |

### Instrumento OCR

Registrar identificador anonimizado de muestra, tipo de dispositivo, iluminación, número de cajas, estilo/color/talla anotados, exactitud por campo y por caja, falsos positivos, rechazos, minutos de revisión, proveedor, versión del modelo, intentos, latencia, unidades facturables y costo en la moneda de la cuenta. Comparar salidas de Gemini y OpenAI contra el mismo conjunto aprobado y la lectura manual. Informar costo por caja correctamente registrada y por intento, incluyendo fallback. Los resultados y costos reales quedan pendientes de autorización y ejecución física.
