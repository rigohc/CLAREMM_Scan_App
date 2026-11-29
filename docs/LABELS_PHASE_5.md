# Rastro Fase 5

Etiquetas es un módulo nativo de Rastro con recorrido por sesión, lote versionado, plantilla editable, impresión, exportación, verificación y colocación. El piloto usa Supabase local y datos sintéticos. Una etiqueta referencia una unidad de un movimiento válido y sus operaciones solo afectan el seguimiento de impresión.

## Resultados

| Prueba | Cobertura |
| --- | --- |
| Dominio | Dos etiquetas iguales con identidad física distinta, sesión, talla, secuencia y ordinal, cuarto, selección por ubicación y advertencia de secuencia ambigua |
| Supabase aislado | Creación, idempotencia, cancelación, fallo simulado, verificación de impresión, colocación, reimpresión, corrección de estilo y precio, concurrencia, RLS y permisos revocados. Se compararon saldos y movimientos antes y después |
| Chromium | Recorrido y diseño, generación con Supabase local, llamada al transporte de impresión, verificación, colocación, recuperación y PWA responsive |
| Exportaciones | PDF de tamaños físicos, Excel OOXML y CSV de recorrido con registros sintéticos |
| Regresión | Navegación, ficha, escáner, Supabase de la fase anterior y PWA vigente |

Los artefactos se comprobaron con PyMuPDF, openpyxl y un lector CSV. Chromium decodificó Code 128 y QR desde la imagen de la primera página como `R000000001`. La impresión se ejercitó con un destino simulado y se verificó el CSS de página física. La comprobación de una impresora térmica y su controlador sigue pendiente.

| Etiquetas | Crear lote en Supabase local | Leer lote completo | Generar PDF con QR | Generar Excel | Generar CSV | Tamaño del PDF |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 332 ms | 169 ms | 212 ms | 22 ms | 3 ms | 0.62 MB |
| 1 000 | 2 297 ms | 1 173 ms | 2 100 ms | 117 ms | 17 ms | 6.17 MB |
| 5 000 | 10 146 ms | 7 022 ms | 12 471 ms | 471 ms | 109 ms | 30.77 MB |

Mediciones sintéticas. La creación y lectura usan Supabase local HTTP. La generación usa el renderizador de Node y excluye red y diálogo de impresión. En navegador los archivos de más de 200 unidades se generan en segundo plano. La lectura paginada mantiene el orden y se verifica contra el total del lote. En el ensayo se comprobó que el saldo y los movimientos siguieron idénticos después de generar los tres tamaños.

## Archivos del piloto

Los siguientes archivos se generan en la carpeta local de entregables ignorada por Git.

- [PDF de etiquetas](../entregables/rastro-phase5/rastro-etiquetas-prueba.pdf)
- [Excel de recorrido](../entregables/rastro-phase5/rastro-recorrido-prueba.xlsx)
- [CSV de recorrido](../entregables/rastro-phase5/rastro-recorrido-prueba.csv)
- [Desktop](../entregables/rastro-phase5/rastro-etiquetas-desktop.png) · [Tablet](../entregables/rastro-phase5/rastro-etiquetas-tablet.png) · [Móvil](../entregables/rastro-phase5/rastro-etiquetas-mobile.png)

## Instalación y reversión

Instalar `rastro-labels.sql` después de las migraciones de escáner de la Fase 4.1 en Supabase local. La vista previa requiere `RASTRO_LOCAL_SCAN_WRITES=1`, `RASTRO_LOCAL_SCAN_CLOUD=1` y `RASTRO_LOCAL_LABELS=1`. El cliente comprueba que la aplicación y Supabase estén en loopback. Las acciones de escritura validan membresía y sucursal activas.

```shell
node claremmscan/tests/rastro-labels.mjs entregables/rastro-phase5
python3 claremmscan/tests/rastro-labels-proof.py entregables/rastro-phase5
RASTRO_TEST_SCAN=1 RASTRO_TEST_SCAN_CLOUD=1 RASTRO_TEST_LABELS=1 RASTRO_TEST_LABEL_SCALE=1 \
  RASTRO_TEST_DEPS=/ruta/sdk-local RASTRO_SUPABASE_STATUS_FILE=/ruta/estado-local.env \
  node claremmscan/tests/rastro-supabase-http.mjs
```

La prueba independiente de archivos usa PyMuPDF y openpyxl. Para las capturas de navegador contra Supabase, usar `RASTRO_CLOUD_BROWSER_FIXTURE` y `RASTRO_CLOUD_BROWSER_SDK` como en la Fase 4.1 y añadir `RASTRO_TEST_LABELS=1` al comando de Chromium. El archivo temporal de sesión se elimina al terminar.

Para revertir, apagar `RASTRO_LOCAL_LABELS` en la vista previa, preservar las tablas de lotes y las instantáneas, y conservar las evidencias y recibos existentes. Se puede revertir la interfaz dejando inactivo el esquema aditivo. Los operadores deben conciliar trabajos enviados antes de volver a habilitarlos. El rollback no requiere cambios de stock ni borrado de archivos de captura.

La exposición comercial necesita verificar el equipo térmico, dimensiones de impresión configuradas, lectores y permisos propios de cada sucursal si se adopta una asignación más granular. El módulo persiste operaciones de recuperación en el navegador y aplica el resultado únicamente tras autorización. La generación y las mutaciones del lote requieren reconexión para cotejar catálogo y versiones.
