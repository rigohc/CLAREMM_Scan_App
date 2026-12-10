# Fotografías de producto en Rastro 10.3

La galería pertenece a una ficha física de catálogo identificada por empresa y UUID de producto. La edición confirma estilo, color, marca, acabado, tipo, presentación y corrida desde el servidor. Las tallas de esa ficha comparten el medio. Las demás fichas conservan su propia galería aunque coincidan estilo y color. La edición de calzado y la edición de ropa usan la misma operación con su identidad completa.

| Variante | Preparación | Uso |
|---|---|---|
| Original | Bytes de origen, hasta 30 MB y 50 megapíxeles. JPEG, PNG, WebP y otros formatos raster reconocidos que decodifique el navegador. | Maestro privado |
| Detail | WebP de alta calidad o JPEG, hasta 1 600 px y 2 MB | Visor bajo demanda |
| Small | Hasta 640 px y 400 KB | Ficha y tarjetas |
| Thumbnail | Hasta 256 px y 100 KB | Filas de inventario y galería |
| Export | PNG de hasta 1 024 px y 102 400 bytes | SAZ |

El navegador dibuja los derivados con la orientación decodificada y vuelve a codificarlos, lo que elimina los metadatos de captura de las vistas publicadas. Detail, Small y Thumbnail ajustan límite y calidad cuando el archivo es pesado. El derivado PNG prueba reducción de resolución y una cuantización conservadora sin afectar las otras variantes. Un original pequeño conserva su tamaño. El original conserva EXIF y permanece restringido a administradores y editores de la empresa.

Base identifica la foto principal. Small y Thumbnail eligen la imagen para las superficies correspondientes. Export selecciona el derivado PNG para SAZ y usa el de Base si carece de asignación propia. Swatch identifica la foto que representa el color y se puede asignar en las opciones de la galería. Cada rol se asigna a una fotografía activa como máximo y una galería con fotografías siempre tiene exactamente una Base. La posición y el texto alternativo se guardan con revisión. Retirar o reemplazar una foto conserva la versión previa en el historial de medios.

## Lecturas y escritura

- `rastro_product_media_cards` proyecta las rutas ligeras de hasta 100 fichas por página sin ampliar las filas del catálogo. Las cargas visibles usan la cola concurrente y comparten URLs firmadas. El visor pide Detail cuando se abre y permite recorrer fotos, ampliar y desplazar la imagen. Las URLs y los objetos de Storage son inmutables por huella.
- `rastro_product_media_gallery` devuelve la identidad y revisión, las fotos activas, sus variantes autorizadas y la referencia histórica. El frontend separa la consulta de medios de la búsqueda y paginación de inventario.
- `ProductMediaChanged` persiste intención y archivos en IndexedDB, sube variantes inmutables y llama a la función Vercel de verificación. El RPC interno bloquea la ficha, valida identidad y revisión, confirma metadatos de los objetos y aplica roles, posición, referencia SAZ y recibo en la misma transacción.
- Solo si cambia la referencia de SAZ se actualiza `products.imagen` y se registra la proyección `ImageAttached` para la exportación diaria. La referencia sigue apuntando al bucket privado `product-images`. El evento de galería y el de proyección comparten identificador. Los consumidores de existencias, tallas y Excel mantienen sus contratos.
- Las fotos anteriores a la galería aparecen como históricas. Se conserva su ruta y puede restaurarse cuando se retira la última fotografía de la galería. La instalación no migra archivos históricos. El icono para fichas sin foto queda en la interfaz y carece de ruta exportable.

La revisión de consumidores identificó el inventario y la ficha, la captura directa en inventario y revisión, el ZIP diario de Rastro, el CRUD de catálogo y las referencias históricas de la aplicación SQLite. Los componentes de evidencia del escáner guardan sus propios archivos y permanecen independientes. El generador de Excel de existencias no usa la galería.

[Sincronización offline](OFFLINE_CATALOG_SYNC.md) · [Migración](PRODUCT_MEDIA_MIGRATION.md) · [Seguridad](PRODUCT_MEDIA_SECURITY.md) · [Rendimiento](PRODUCT_MEDIA_PERFORMANCE.md)
