# Generación, impresión y control

```mermaid
stateDiagram-v2
    [*] --> Generada: Solicitud y snapshot
    Generada --> Enviada: Abrir impresión del navegador
    Enviada --> Verificada: Operador comprueba la salida
    Enviada --> Error: Operador registra fallo
    Error --> Enviada: Nuevo intento
    Verificada --> Colocada: Operador confirma colocación
    Generada --> Cancelada: Motivo registrado
    Enviada --> Cancelada: Operador concilia la salida
    Verificada --> Cancelada: Sustitución o motivo
    Error --> Cancelada: Motivo registrado
    Colocada --> [*]
    Cancelada --> [*]
```

Una escena compartida produce vectores para PDF y HTML imprimible. El PDF asigna una página por unidad, con `MediaBox` en puntos físicos equivalentes al tamaño de la plantilla. Los archivos de más de 200 unidades se generan en segundo plano. El transporte del navegador usa `@page` con ancho y alto en milímetros. Los lotes de hasta 200 etiquetas invocan el diálogo de impresión. Los mayores abren el PDF en el visor para que el operador use su opción de impresión. Descargar el PDF y abrir un envío son acciones distintas. Se conserva el intento cuando se abre el flujo del navegador. La verificación de impresión y la colocación exigen confirmación humana separada.

Antes de imprimir o descargar se valida la instantánea del lote. El servidor compara ficha activa y catálogo vigente con los datos de estilo, color, marca, corrida, talla, precio, código y recibo guardados. Si cambian, el operador puede generar una reimpresión con motivo. Los registros e instantáneas previas quedan vigentes para auditoría. Una copia descargada previamente permanece fuera del control del sistema.

Si la red falla, se guarda el identificador de operación local por empresa y actor. La recuperación reintenta el mismo comando. La respuesta idempotente permite leer el lote resultante. Recuperar un envío no abre automáticamente una segunda impresión. El operador verifica las etiquetas que salieron y registra un fallo o una cancelación cuando corresponda.

Excel y CSV usan el orden del recorrido o la posición del lote elegido. Fecha, foto y ubicación se exportan tal como se registraron. Estilo, talla y SKU se guardan como texto. Se preservan los ceros a la izquierda. El CSV protege valores que una hoja de cálculo podría ejecutar como fórmulas. El archivo Excel usa texto literal en esas celdas. Las exportaciones vigentes de SAZ conservan su formato.

## Alcance de compatibilidad

La comprobación de navegador se hizo con Chromium y un transporte de impresión simulado. PyMuPDF verificó las dimensiones, páginas, texto y acentos. Chromium leyó Code 128 y QR al rasterizar la muestra del PDF. Esto verifica el formato y la preparación del trabajo. La escala, corte, contraste térmico y detección en papel requieren ensayo con el controlador y el rollo reales. ZPL y TSPL se evaluaron como transportes opcionales. La fase entrega PDF y navegador, y reserva esos adaptadores para cuando exista una impresora y un perfil térmico con los que validarlos. La app carece de credenciales de impresora y no registra una salida física sin confirmación del operador.
