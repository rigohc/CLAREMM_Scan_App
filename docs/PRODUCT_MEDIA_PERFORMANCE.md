# Rendimiento y capacidad de medios 10.3

Medición de Chrome local con imágenes sintéticas reproducibles. La prueba compara el procesamiento con el SHA `74a0c8c`. Los tiempos dependen de navegador, CPU, contenido y red. La prueba de almacenamiento usa Supabase local. Ninguna de estas mediciones incluye tráfico productivo.

| Fuente | Original | Detalle nuevo | Miniatura nueva | PNG SAZ anterior → nuevo | Preparación anterior → nueva |
|---|---:|---:|---:|---|---:|
| Calzado horizontal 2600 × 1750 WebP | 249 050 B | 88 352 B · 1600 × 1077 | 3 598 B · 256 × 172 | 75 877 → 75 877 B · 268 × 180 | 295 → 322 ms |
| Textura JPEG con orientación EXIF | 451 214 B | 81 798 B · 1600 × 960 | 3 162 B · 256 × 154 | 102 087 B · 335 × 201 → 93 310 B · 655 × 393 | 303 → 277 ms |
| Etiqueta sobre fondo complejo PNG | 796 196 B | 388 130 B · 1150 × 1100 | 38 422 B · 256 × 245 | 82 264 → 82 264 B · 171 × 164 | 396 → 431 ms |
| Imagen pequeña PNG | 1 978 B | 850 B · 32 × 24 | 762 B · 32 × 24 | 1 978 → 1 978 B · 32 × 24 | 2 → 3 ms |

El visor abrió el detalle de la bota de muestra en 14 ms. La galería muestra la textura y las costuras desde un detalle de hasta 1600 px. La miniatura de esa bota pesa 1,9 KB y el detalle 86 KB. La muestra JPEG conservó los bytes originales y aumentó las dimensiones útiles del PNG de SAZ. Este ensayo cubre calzado de perfil, costuras, textura, fondos densos, etiquetas, formatos vertical y horizontal y una miniatura pequeña. La comprobación visual con un conjunto de fotografías reales autorizadas y dispositivos móviles queda pendiente.

En el catálogo sintético de 150 productos, las páginas completas de 20, 50 y 100 fichas se presentaron en 3, 24 y 49 ms. La primera miniatura estuvo lista en 27, 36 y 60 ms, y las tres páginas reutilizaron las mismas 12 solicitudes de miniatura visible. La prueba de búsqueda independiente de 50 000 fichas midió 0,19 ms para el lookup de estilo en Node. En Chrome con CPU limitada a 4×, la misma búsqueda midió 2,5 ms y una búsqueda de texto 18,4 ms. El número de peticiones de búsqueda se conserva. La proyección de fotos agrega una consulta fuera de la ruta de búsqueda por página de hasta 100 fichas, y la firma/descarga se inicia por foto visible con hasta cuatro cargas activas. El inventario no solicita originales. Como muestra de presupuesto, diez miniaturas de calzado del caso de 3,6 KB ocuparían alrededor de 36 KB más las firmas; el mismo número de originales ocuparía 2,49 MB. Es un cálculo, no una medición de CDN.

El recorrido aislado de Storage verificó uploads, fallos, recibos, roles, dos empresas y exportación de principio a fin en 2,5 s. La memoria de heap JavaScript observada al terminar la batería de Chrome fue 3,1 MB con SDK y UI de muestra. Esa lectura no captura picos de canvas ni memoria nativa del decodificador. El canvas se libera por pasada y se cierra el bitmap tras preparar las variantes. Se conservó la preparación asíncrona de una imagen por vez. No hay evidencia de una mejora de Web Workers con esta muestra; se puede comparar el bloqueo del hilo principal en móviles antes de introducir OffscreenCanvas.

## Proyección de capacidad

Escenario ilustrativo con original de 2,0 MB, Detail de 100 KB, Small de 25 KB, Thumbnail de 8 KB y Export de 80 KB. Una foto ocupa 2,213 MB decimales de archivo, más metadatos. Se modela una copia de respaldo equivalente y una visualización mensual con cinco miniaturas y un detalle por foto. El original se descarga una vez por el verificador al confirmar una alta; si se repite por error de red sin recibo se vuelve a verificar.

| Fotos | Originales y derivados | Con una copia equivalente | Entrega mensual de miniaturas y detalle | Descarga de verificación inicial |
|---:|---:|---:|---:|---:|
| 1 000 | 2,21 GB | 4,43 GB | 0,14 GB | 2,21 GB |
| 10 000 | 22,13 GB | 44,26 GB | 1,40 GB | 22,13 GB |
| 50 000 | 110,65 GB | 221,30 GB | 7,00 GB | 110,65 GB |
| 100 000 | 221,30 GB | 442,60 GB | 14,00 GB | 221,30 GB |

Añadir exportaciones ZIP, descargas autorizadas de originales, revisiones retiradas y reintentos reales al presupuesto. La política de respaldo de objetos debe incorporar Storage además del respaldo SQL. Evaluar deduplicación por SHA dentro de una empresa después de medir carga y retención. Las cifras son de capacidad y no son cuotas.
