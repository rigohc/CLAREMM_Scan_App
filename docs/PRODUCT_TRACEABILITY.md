# Trazabilidad de producto y contrato de etiquetas

La ficha de Inventario incorpora **Trazabilidad** en el piloto autorizado. Limita la consulta a las fichas de la presentación seleccionada y a la sucursal activa. El Historial de Movimientos y el Centro de revisión enlazan al mismo detalle de captura. El enlace de movimiento consulta el identificador oficial. Un movimiento histórico sin relación muestra que no hay evidencia registrada. Una captura manual puede tener recibo sin foto y la interfaz lo indica.

```mermaid
flowchart LR
    Ficha["ProductDetail"] --> Evidencia["Detalle en Centro de revisión"]
    Mov["Movimiento oficial"] --> Evidencia
    Rev["Lectura de revisión"] --> Evidencia
    Evidencia --> Aud["Versiones y actores"]
    Evidencia --> Foto["Fotografía y aclaraciones privadas"]
    Evidencia --> Recibo["Recibo StockIncreased"]
```

El detalle presenta empresa y sucursal del contexto, UUID de sesión, origen, número de fotografía y ordinal, ubicación, estilo, color, talla, autor, hora de captura local, recepción oficial, correcciones, persona que confirma, movimiento y recibo. Identifica a operadores autorizados por UUID. Las correcciones offline muestran su reloj declarado y se ordenan dentro de la revisión recibida oficialmente. Los datos ausentes se muestran como ausentes.

## Contrato de preparación de etiquetas

El adaptador `scanCloudSource.labels(sessionId, signal)` consulta capturas con movimiento oficial de una sesión autorizada desde cualquier dispositivo. Usa el mismo `labelQueue` de la cola local. Cada línea conserva empresa, sucursal, sesión, ubicación, foto y aclaraciones, secuencia, ordinal, captura, estilo, color, talla, recibo, cantidad y fecha oficial de recepción cuando está disponible.

- `stockQuantity` es el número de pares confirmados por el movimiento.
- `units` asigna la identidad estable `<captura>/<número de unidad>` a cada unidad física asociada.
- `requestedLabels` queda sin cantidad asignada. Una futura solicitud de etiquetas tendrá su propio registro, clave idempotente y selección de unidades.

El orden es la secuencia física registrada. Los ordinales mantienen el orden dentro de una fotografía. Una aclaración permanece como evidencia y carece de unidad adicional. Recargar una sesión o reproducir su recibo devuelve los mismos identificadores. El contrato está disponible para la fase futura de impresión.
