# Evaluación de calidad del reconocimiento

La evaluación debe partir de un conjunto de fotos autorizado por quien lo administra. El plan incluye fotos de etiquetas completas, múltiples cajas iguales y distintas, medias tallas, colores con orden sensible, códigos con ceros y guiones, iluminación baja, recorte, etiquetas giradas y aclaraciones. Dos revisores asignan un ID de caja por foto y cotejan etiqueta y talla. Un tercer criterio adjudica discrepancias antes de evaluar.

Se conserva la salida literal de cada proveedor y se relaciona cada observación con la caja que realmente muestra. Una propuesta sobrante queda sin correspondencia. El resultado ambiguo se marca explícitamente aunque acierte un campo. El adaptador reusa Gemini, OpenAI y Tesseract. Las reglas del catálogo conservan la diferencia entre `RI380`, `RI-380` y `RIK478`, el orden del color y la equivalencia de tallas.

## Formato y cálculo

```json
{
  "dataset": "sintetico",
  "samples": [{
    "photoId": "foto-1",
    "provider": "proveedor-de-prueba",
    "expected": [{"id":"caja-1","style":"RI-380","color":"NEGRO","size":"21.5"}],
    "observed": [{"boxId":"caja-1","style":"RI-380","color":"NEGRO","size":"21,50","ambiguous":false}],
    "latencyMs": null,
    "costUsd": null
  }]
}
```

Ejecutar `node claremmscan/scripts/rastro-recognition-quality.mjs /ruta/manifest.json`. El programa calcula por proveedor exactitud de estilo, color y talla, coincidencia del número de cajas por foto, omisiones, sobrantes, ambigüedad, mediana y percentil 95 de latencia, costo por foto y costo por caja correcta. La exactitud usa las cajas de referencia como denominador. La tarifa se calcula solo cuando existe costo registrado para todas las muestras del proveedor. La latencia indica cuántas muestras fueron medidas.

## Similitud y seguridad

SHA-256 protege la identidad exacta. La huella de diferencia perceptual de 64 bits compara hasta 64 fotos anteriores de la sesión y alerta a una distancia de Hamming de hasta seis. El Centro de revisión compara las imágenes y permite guardar el motivo. Dos cajas con etiquetas parecidas pueden confirmarse como distintas. La efectividad ante recortes, ángulos y compresión debe medirse con el conjunto autorizado. Las alertas solo orientan la decisión humana.

El modo literal de `api/ocr.js` exige JWT vigente y consulta una admisión atómica por empresa y sucursal antes de invocar proveedores. La cuota inicial es de ocho fotos por usuario por minuto y mil por empresa por día UTC. Gemini puede intentar hasta tres veces y OpenAI una. Se registran las solicitudes observadas por proveedor. En el modo de compatibilidad la PWA anterior ya puede adjuntar JWT y ámbito. El interruptor `CLAREMM_OCR_REQUIRE_AUTH` permite exigir admisión también a ese contrato. Antes de ofrecer el endpoint completo comercialmente se requiere activarlo en un ambiente autorizado, verificar todos los clientes y fijar presupuesto de proveedor. Con el interruptor apagado, el contrato histórico conserva su exposición anterior.

Las pruebas usan respuestas simuladas y fotos sintéticas. Se verificaron el clasificador de métricas y los bloqueos de seguridad. Quedan por medir exactitud real, tasas de confusión perceptual, latencia y costo tras autorizar conjunto, presupuesto y claves de prueba.
