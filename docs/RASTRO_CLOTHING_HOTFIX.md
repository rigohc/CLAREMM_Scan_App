# Rastro · Hotfix 10.1 de OCR y corridas

## Captura y catálogo

El escáner y el Centro de revisión comparten el mismo flujo de evidencia, cola local, sincronización y recibos. Calzado conserva sus rangos e incrementos históricos y se cuenta en pares. Ropa, accesorios y otros productos se cuentan en piezas. Para las nuevas categorías, la presentación se identifica por estilo, color, tipo, marca, acabado y corrida dentro de la empresa.

La revisión muestra la foto, la transcripción, sugerencias de catálogo y la procedencia de los campos. La sucursal se establece en la sesión y queda registrada con la captura. Si se eligió una sucursal equivocada, se descarta la lectura y se captura en la sesión correspondiente. Los valores de sesión se aplican a campos vacíos de lecturas pendientes después de la confirmación del operador.

Para ropa, el catálogo muestra primero las corridas ya asignadas al estilo y después las de la marca y el tipo correspondiente. Seleccionar una ficha permite recuperar su corrida. Un administrador o editor con permiso de catálogo puede definir una lista ordenada o expandir un rango y utilizarlo en una presentación nueva. Una corrida con el mismo conjunto de tallas, marca, tipo y sistema reutiliza la definición existente y su orden. Cuando aparece una ficha histórica identificada como ropa por su línea o departamento, la coincidencia se presenta para revisión de catálogo.

La confirmación emite `StockIncreased` exclusivamente para la talla capturada. Las cantidades, la autorización por sucursal, la evidencia y la idempotencia mantienen los contratos del servidor. El reporte general de stock incluye tipo, unidad, sistema, acabado y código de barras. El adaptador numérico de SAZ, las cargas por sucursal de ese formato y la API histórica conservan el contrato de calzado.

## Evidencia de OCR

La transcripción de referencia produce estilo `LIBETY`, color `GRIS`, acabado `TEXTIL`, talla `40.0`, precio `1999.00 MXN` y código `0000569764009`. El tipo sugerido es ropa. `OCMI` queda como texto sin resolver y `CMI` como candidata de marca. La corrida queda pendiente hasta cotejar la presentación o seleccionarla.

Gemini procesó una imagen inclinada sintética con ese texto, mediante una identidad de Supabase local. La respuesta HTTP 200 conservó estilo, acabado, talla, precio y código, y la lectura final propuso el tipo ropa. El límite de 40 etiquetas se aplica en el servidor al procesar la respuesta del proveedor.

La foto preparada para evidencia se conserva al generar la copia para análisis. La lectura aplica la orientación EXIF y puede corregir una inclinación o sesgo moderado cuando detecta las esquinas de un solo código. Cuando `BarcodeDetector` está disponible, se compara el valor decodificado con el impreso. El OCR impreso y la revisión manual cubren las plataformas donde no está disponible el detector. [Especificación de BarcodeDetector](https://wicg.github.io/shape-detection-api/#barcode-detection-api)

El preflight de solo lectura encontró cuatro fichas LIBETY. Para GRIS, el catálogo CLAREMM registra la marca `OCMI`, el acabado `TEXTIL` y la corrida `44.0–60.0`. En revisión se muestra como referencia editable. La talla transcrita `40.0` queda fuera de ese rango.

## Piloto de captura

La capacidad `scan-drafts` habilita OCR autenticado mediante el contrato de admisión existente. El navegador guarda las fotos, lecturas y propuestas de corridas en IndexedDB por empresa y usuario, con recarga sin conexión. Las cuentas con permiso de captura en el piloto pueden guardar propuestas locales cuya lista incluya la talla de la lectura. Administradores y editores con permiso de catálogo pueden publicar corridas maestras cuando la capacidad está habilitada. La confirmación de existencias mantiene su control independiente.

En un despliegue de producción de Vercel, `scan-drafts` se activa cuando la configuración del piloto supera la validación del host y UUID. `RASTRO_PILOT_SCAN_DRAFTS=0` suspende el modo. `RASTRO_PILOT_SCAN_DRAFTS=1` permite probarlo explícitamente en otro despliegue del piloto. Las capacidades `scan`, `labels`, `operations` y el worker conservan sus controles previos. [Variables de sistema de Vercel](https://vercel.com/docs/environment-variables/system-environment-variables#vercel_env)

## Migración y verificación

La migración adicional es `20261202000001_rastro-dynamic-size-runs.sql`. Extiende `corridas` y `products` y utiliza las tablas de variantes, existencias y movimientos existentes. Las corridas históricas conservan sus requisitos numéricos. La migración se ejecuta en una transacción y verifica las funciones previas que modifica. No requiere actualizar fichas, tallas, saldos ni migraciones históricas.

El ensayo de publicación usa el manifiesto versionado de Supabase en un entorno local aislado. La suite de este hotfix se ejecuta con `node claremmscan/tests/rastro-dynamic-size-runs.mjs`. Con `RASTRO_SUPABASE_STATUS_FILE` y `RASTRO_TEST_DEPS` configurados para el Supabase local, la misma suite verifica los RPC, permisos, recibos, existencias, ficha, etiquetas y exclusión de SAZ. La prueba de Chromium usa `RASTRO_TEST_SCAN=1 node claremmscan/tests/rastro-v2.js <directorio-temporal>`.

El modo borrador utiliza los contratos instalados y permite que el equipo valide el OCR con la fotografía física. Para habilitar corridas maestras y confirmación oficial se requiere autorización para esta migración exacta y las pruebas controladas de permisos por sucursal y catálogo.
