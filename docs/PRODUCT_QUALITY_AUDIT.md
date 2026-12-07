# Auditoría de calidad de Rastro · fase 10.2

La revisión partió de los 22 commits entre `29020e6` y `76915fa`. Se revisaron escáner, ropa, calzado, operaciones, PWA, catálogo, precios, fotos, SAZ y corte de Excel. Las pruebas que escriben se ejecutan con catálogos y cuentas sintéticos. Las verificaciones en producción consultan fichas existentes y cierran los formularios antes de confirmar.

| Prioridad | Hallazgo | Resultado |
|---|---|---|
| P0 | Inventario mostraba un literal `null` después de los resultados | Los hijos opcionales pasan por `replaceContents`. El navegador verifica la regresión. |
| P0 | VIT y FLEXI NEGRO podían terminar con un timeout. COS901 era sensible a la proyección y la red. | Búsqueda retenida y cancelable. Selección ligera por prefijo y coincidencia exacta indexada. Mediciones en el informe de rendimiento. |
| P0 | Cada tecla podía sustituir la tabla por carga. Al borrar se repetía la consulta. | Tabla visible e inactiva durante la consulta. Regreso inmediato al listado en caché. |
| P0 | Solo había anterior y siguiente. | Primera, última, navegación directa, rango, conteo y tamaño de página. El orden del Excel sigue disponible. |
| P0 | Un error de red podía perder un precio o una foto confirmados en el formulario. | Intenciones persistidas por cuenta y empresa. Envío manual desde la bandeja con comprobación de recibo. |
| P0 | La foto PNG de SAZ era también la vista previa. Inventario carecía de visor. | Vista previa de más resolución en el dispositivo, miniaturas privadas y visor. La foto confirmada en el servidor conserva el contrato PNG. |
| P0 | La demo tenía un reinicio implícito y una sola etiqueta fotográfica. | Restablecimiento visible, calzado, ropa y zoom con foto sintética. |
| P1 | Galería y almacenamiento de originales en servidor. | En diseño. Se requiere una migración ensayada para guardar variantes y roles. |
| P1 | Cobertura física de navegador y cámara. | Chrome de escritorio con cámara simulada y emulación responsive. Safari, iOS y Android quedan pendientes en dispositivos reales. |
| P2 | Diagnóstico de red, accesibilidad y observabilidad en dispositivos de tienda. | Mantener métricas separadas entre navegador, API y SQL. Ampliar muestras y revisar los recorridos con usuarios. |

## Recorridos

| Superficies | Evidencia |
|---|---|
| Landing, ingresos y navegación | Chrome abre la portada comercial, inicia el flujo de login, recorre la demo y verifica enlaces, sesión y permisos. |
| Resumen, Inventario y ficha | Navegación en escritorio, tablet y móvil. Pruebas de sucursales, matrices, filtros, paginación, búsqueda, visor y caché. |
| Escáner, revisión y corridas | Cámara simulada, captura, corrección, tallas alfanuméricas, medios números, agrupación y reenvío con recibo único. |
| Etiquetas, movimientos, operaciones, exportaciones y SAZ | Recorridos de Chrome y suites de integración para lotes, cruces SAZ, hojas, recibos y alcance de sucursal. |
| Usuarios y configuración | Cambio de cuenta, empresa, rol, alcance y cierre de sesión con adaptador de pruebas. |
| Offline | Carga de la PWA desde la caché y verificación de IndexedDB. Los comandos de inventario siguen sujetos a confirmación. |

Los adaptadores clasifican cancelación, red, timeout, sesión, permisos, conflicto, validación, recurso ausente, almacenamiento y límites. Los formularios conservan las validaciones de negocio que ayudan al operador a corregir un campo. Los datos de red y consultas quedan en diagnóstico. Se revisaron llamadas directas a `replaceChildren`, `append` y `appendChild` de módulos Rastro. Los valores opcionales de precio y conteo se presentan como ausencia de dato o pendiente, según el contexto.

## Cambios y evidencia

| Área | Archivos |
|---|---|
| Inventario | `inventory.mjs`, `inventory-domain.mjs`, `inventory-repository.mjs`, `inventory-demo.mjs`, `inventory.css` |
| Ficha, fotografía y recuperación local | `product.mjs`, `product-photo.mjs`, `product-media.mjs`, `catalog-outbox.mjs` |
| Manejo de errores | `errors.mjs`, `app.mjs`, `scanner.mjs`, `scan-cloud.mjs`, `scan-workflow.mjs`, `operations.mjs`, `operations-service.mjs` |
| Demo y PWA | `demo.mjs`, `sw.js`, `rastro/media/demo-bota-detail.webp`, `rastro/media/demo-bota-small.webp` |
| Regresiones | `tests/rastro-inventory.mjs`, `tests/rastro-v2.js` |

- [Rendimiento de Inventario](INVENTORY_PERFORMANCE.md)
- [Fotografías y exportación](PRODUCT_MEDIA_ARCHITECTURE.md)
- [Sincronización offline](OFFLINE_CATALOG_SYNC.md)
- [Demo comercial](DEMO_READINESS.md)

La comprobación de RLS y aislamiento se ejecuta en dos empresas de prueba y verifica los roles en PostgreSQL local y Chromium. En producción se consultaron índices y las políticas del bucket en transacciones de solo lectura. El módulo de catálogo conserva sus permisos y las operaciones válidas generan sus eventos de dominio.

## Verificación de publicación

- CI completo de Inventario, con lint, contratos, auditoría de dependencias, RLS, PostgreSQL local, Chromium y regresiones de PWA. [GitHub Actions · bb4208a](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/47759007047)
- CI completo de fotos, cola local y demo, con las mismas suites. [GitHub Actions · 61d47c4](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/47760563486)
- Prueba de capacidad en el Supabase aislado con 50 000 fichas sintéticas. [GitHub Actions · capacidad](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/47761029134)
- CI completo de la ruta rápida de prefijos y sugerencias por marca y color. [GitHub Actions · ea6eedb](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/47761326596)
- CI completo del conteo en segundo plano y regresión estabilizada de las pestañas de trazabilidad. [GitHub Actions · 80f7ec0](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/47762522478)
- CI completo de la recuperación de la última página tras la sincronización de existencias. [GitHub Actions · 1809e87](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/47763841612)

El segundo despliegue abrió el precio por corrida, mostró la vista previa de cámara, cargó una foto de catálogo con URL firmada y conservó las primeras fichas de Nuevo León en el orden del Excel. El visor público se probó con la imagen sintética. El recorrido de producción se hizo en modo de solo lectura.

En el despliegue `1809e87` se comprobó el contenido de ocho archivos de Vercel. El navegador autenticado abrió la primera página de Nuevo León, saltó a la página 46 y regresó a la primera con el mismo orden. Se volvieron a verificar el alcance de precio y la cámara. La demo pública se comprobó con la foto sintética y Escape. La migración para una galería con originales persistentes permanece en diseño.

## Actualizaciones automáticas

Vercel construye el shell con una huella de contenido y publica el identificador y el SHA en `version.json`. Las hojas de estilo, los módulos, los workers y sus dependencias quedan en el mismo directorio inmutable por versión. El worker nuevo termina de descargar su shell antes de quedar disponible. Durante la transición, cada pestaña sigue resolviendo los archivos de la versión que abrió.

Rastro comprueba al abrir, reconectar, volver a una pestaña visible y cada cuatro minutos con la ventana activa. En Configuración aparecen la versión, el SHA, el resultado y la hora de la última comprobación. El botón **Buscar actualizaciones** permite repetirla. Una pestaña con un formulario abierto u operación en curso conserva su versión hasta que pueda recargarse de forma segura.

La actualización conserva la sesión, IndexedDB, los identificadores de las operaciones, los recibos y las preferencias. El worker descarta versiones antiguas de su propio shell cuando las pestañas indican las versiones en uso. Conserva una versión anterior completa para las transiciones. Los cambios de precio y foto notifican a las pestañas de la misma cuenta e invalidan las fichas correspondientes. La ruta firmada de una foto incluye el hash de sus bytes.

La regresión A/B con dos pestañas interrumpe la instalación, abre la versión anterior sin conexión y verifica una recarga con borrador, foto local, corrida, precio, recibo y sucursal conservados. Una pestaña abierta con el cliente histórico sigue ejecutando su sesión. El ciclo automático comienza al abrir por primera vez un shell que lo incorpora.
