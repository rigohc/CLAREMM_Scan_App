# Reconocimiento de etiquetas

1. La cámara trasera o el selector reciben la fotografía. Rastro calcula la huella original, prepara una evidencia JPEG de hasta 1 800 píxeles por lado y escribe su número en la sesión.
2. `Procesar fotos` llama al endpoint existente `/api/ocr`. La opción `preserveTranscription` solicita códigos literales y conserva la respuesta contractual para Rastro. El flujo anterior conserva su prompt y sus transformaciones.
3. El endpoint intenta Gemini y después OpenAI ante un fallo. El navegador puede recurrir al mismo motor Tesseract que usa la PWA original. La salida de modo local conserva códigos literales y puede requerir captura manual para etiquetas giradas, mal encuadradas o sin contraste.
4. La cola separa proveedor, texto y campos originales de la lectura que edita la persona. Se conserva una propuesta por cada etiqueta devuelta y se guarda una lectura incompleta para fotos sin etiquetas útiles.
5. El repositorio compartido consulta por estilo exacto dentro de la empresa. El plan de búsqueda bloquea prefijos numéricos incompletos. El color conserva el orden y la talla reconoce equivalencias como `21`, `21.0` y `21,00`. El resultado limita la consulta y marca un conflicto si el catálogo supera ese límite o la corrida es inconsistente.
6. El Centro de revisión compara la propuesta con la evidencia y muestra las fichas candidatas. El incremento de la corrida participa en la validación cuando hay una regla vinculada. `RI380`, `RI-380` y `RIK478` se cotejan como códigos distintos.

El motor de IA produce texto, campos y confianza. La confirmación de pares requiere una acción humana posterior y validación del servidor. Los precios, materiales y otros campos leídos quedan como evidencia. Los cambios de ficha usan el editor de Inventario.

## Proveedores, fallos y costo

Las claves permanecen en el servidor. Rastro procesa las fotos en serie por espacio de trabajo y respeta una pausa de 6.5 segundos tras recibir la respuesta de Gemini. El endpoint puede hacer hasta tres intentos de Gemini y uno de OpenAI. El modo literal devuelve el conteo de solicitudes observadas por proveedor. Una respuesta perdida deja un resultado incierto durante el plazo de la tarea. La app conserva la foto y ofrece reintento o lectura manual. Si Tesseract requiere descargar sus recursos después de perder la conexión, la foto queda recuperable hasta que estén disponibles.

Las pruebas automatizadas simulan los proveedores. No hubo llamadas facturables. El costo por lote requiere telemetría de tokens, modelo y tarifa del entorno de despliegue. Los tiempos del simulador miden el flujo local de Rastro.
