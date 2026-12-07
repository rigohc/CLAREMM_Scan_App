# Fotografías de producto y exportación

El bucket privado `product-images` de producción admite solamente `image/png` y un máximo de 102 400 bytes por objeto. La revisión de sus políticas confirmó que Rastro mantiene lectura por membresía y edición bajo el alcance vigente de catálogo. El RPC `rastro_apply_catalog_command` comprueba la referencia, nombre, formato y tamaño. La exportación SAZ continúa usando la referencia histórica `products.imagen`. Un producto sin referencia recibe un icono en pantalla. Ese icono no genera un archivo de exportación.

| Variante | Preparación | Dónde se utiliza |
|---|---|---|
| Original | JPEG, PNG, WebP y formatos que decodifique el navegador, hasta 30 MB y 50 megapíxeles | Se conserva como Blob mientras el envío está pendiente |
| Detalle | WebP hasta 1 600 px, JPEG si el navegador carece de codificación WebP | Vista previa tras tomar o elegir la foto |
| Small | Hasta 640 px | Preparada en el borrador asociado a la intención |
| Miniatura | Hasta 256 px | Vista local de la foto pendiente |
| Exportación | PNG con tamaño verificado de hasta 102 400 bytes | Objeto guardado con el contrato actual de SAZ |

Las variantes derivadas se dibujan en canvas y respetan la orientación decodificada. Al volver a codificarlas se eliminan los metadatos del archivo de entrada. Durante el procesamiento se prueba un PNG hasta 1 024 px y se reduce la dimensión solo si el archivo excede el límite. Se conserva la dimensión menor si la foto original es pequeña.

Inventario muestra fotos de catálogo independientemente del permiso de edición. Reserva el espacio de cada foto, firma las solicitudes de las filas visibles con un límite de cuatro cargas y deduplica las fotos compartidas. La URL firmada se mantiene en memoria. Una imagen ya decodificada permanece visible cuando vence su enlace. El visor vuelve a solicitar una firma ante un fallo de carga y permite ajustar, ampliar y cerrar con Escape. Para fichas históricas, la vista y el visor usan el PNG existente. La demo usa un WebP sintético de 256 px y un WebP de detalle independiente.

## Propuesta de migración para almacenar originales y galería

- Conservar `products.imagen` y el bucket privado `product-images` como fuente del PNG de SAZ. Mantener intactas sus referencias anteriores.
- Crear un bucket privado de medios con límites específicos. Cada ruta tendrá un prefijo de empresa, el ID de la foto y una variante inmutable identificada por hash.
- Crear una entidad de foto vinculada a la presentación de catálogo. Guardar orden, texto alternativo, autor, revisión y estado. Las variantes técnicas guardarán ruta, MIME, peso, dimensiones y hash.
- Registrar Base, Small, Thumbnail, Export y Swatch como roles sobre fotos, con una única Base por presentación. El RPC comprobará revisión, alcance, roles y existencia de los objetos. Export seleccionará su derivado PNG y actualizará la referencia histórica en la misma operación de catálogo.
- Aplicar las políticas de lectura y edición por presentación, empresa y sucursal que ya utiliza Rastro. Escenario obligatorio de prueba con dos empresas, lector, editor con acceso limitado, revocación entre selección y escritura y recuperación de un recibo.
- Las sustituciones crean referencias nuevas y un evento de auditoría. Cualquier proceso futuro de limpieza debe verificar que el objeto no tenga referencias antes de retirarlo.

Esta propuesta requiere implementación, ensayo con almacenamiento local y autorización de la migración. La versión publicada conserva el PNG histórico. Las variantes nuevas de alta resolución permanecen durante la vista previa y en las operaciones pendientes. Recuperar mejor calidad de imágenes ya reducidas requiere disponer del original.
