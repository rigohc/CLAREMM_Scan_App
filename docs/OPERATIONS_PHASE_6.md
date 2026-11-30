# Rastro Fase 6

El piloto incorpora Movimientos, carga de existencias, Integraciones SAZ, cortes y Reportes en el shell existente. La PWA conserva sus flujos. El acceso piloto requiere la aplicación y Supabase en loopback, con capacidad explícita.

## Instalación y migración

1. Crear un proyecto Supabase local con datos sintéticos. Instalar esquemas relacionales, corridas, catálogo, registro SAZ, imágenes y captura. Aplicar los esquemas de escáner en nube y Etiquetas de las fases anteriores.
2. Aplicar [rastro-operations.sql](../claremmscan/supabase/rastro-operations.sql). La migración es aditiva e instala las tablas de lotes, índices locales y RPC. Las existencias y movimientos históricos permanecen en sus tablas originales.
3. Arrancar `node claremmscan/tests/rastro-v2.js --serve` con `RASTRO_LOCAL_SUPABASE_URL`, `RASTRO_LOCAL_SUPABASE_PUBLISHABLE_KEY` y `RASTRO_LOCAL_OPERATIONS=1`. Los enlaces de evidencia requieren además las capacidades locales del escáner en nube. Entrar con una cuenta sintética y abrir `/v2/#/movimientos`.
4. Verificar saldos, precargas, permisos y trazabilidad con los scripts de ensayo. Separar el alcance piloto de los escritores históricos de la misma sucursal antes de habilitar una migración operativa. La activación en producción queda para una revisión explícita de reglas, rendimiento, autorizaciones y protocolo de todas las puertas de escritura.

### Reversión local

Desactivar `RASTRO_LOCAL_OPERATIONS` y reiniciar la vista previa. Dejar terminar las solicitudes en curso y conservar cabeceras, líneas y recibos. Para suspender también la puerta SQL, revocar `EXECUTE` a `authenticated` sobre las RPC `rastro_ops_prepare`, `rastro_ops_commit` y `rastro_ops_review` en el ambiente piloto. Volver al shell anterior con una nueva versión de los assets PWA si es necesario. Una corrección puntual de saldo requiere la vista previa y la regla vigente de la sucursal. Para revertir un ensayo completo se recupera el snapshot del proyecto sintético.

## Banco de pruebas

```sh
RASTRO_TEST_DEPS=/ruta/dependencias-xlsx node --expose-gc claremmscan/tests/rastro-operations.mjs
RASTRO_TEST_SCAN=1 RASTRO_TEST_SCAN_CLOUD=1 RASTRO_TEST_LABELS=1 RASTRO_TEST_OPERATIONS=1 \
  RASTRO_TEST_DEPS=/ruta/sdk-local RASTRO_SUPABASE_STATUS_FILE=/ruta/estado-local.env \
  node claremmscan/tests/rastro-supabase-http.mjs
RASTRO_TEST_DEPS=/ruta/sdk-local RASTRO_TEST_PG_DEPS=/ruta/pg \
  RASTRO_SUPABASE_STATUS_FILE=/ruta/estado-local.env \
  node claremmscan/tests/rastro-operations-benchmark.mjs entregables/rastro-phase6/mediciones-http.json
```

Para la prueba real de Chromium, conservar el archivo temporal de sesión de la prueba HTTP mediante `RASTRO_CLOUD_BROWSER_FIXTURE`. Ejecutar `rastro-v2.js` con `RASTRO_TEST_OPERATIONS=1`, `RASTRO_CLOUD_BROWSER_SDK` y `RASTRO_OPERATIONS_BROWSER_XLSX` apuntando a la copia local de SheetJS. Usar `entregables/rastro-phase6` como carpeta. Los archivos de sesión se eliminan después de la verificación.

| Prueba | Resultado en el piloto |
| --- | --- |
| Carga | Se validaron combinaciones de archivo correcto e incorrecto, producto desconocido, código compartido, SKU sin vínculo, ceros iniciales, medias tallas y variantes equivalentes. Una variante nueva quedó asociada a una ficha y corrida vigentes. |
| Transacción | Se recuperó la respuesta perdida como el mismo recibo. Dos confirmaciones del mismo saldo dieron un único ganador. Dos empresas confirmaron por separado. JUÁREZ rechazó el lote y la revocación impidió confirmar una vista previa existente. |
| Conciliación | Se verificaron diferencias positivas y negativas, cero explícito y ausencia de talla. Antes y después del corte se compararon saldos, movimientos y registro SAZ. Los tres permanecieron iguales. |
| Chromium | Pasaron el historial, el caso `00`, la búsqueda de `000034`, la lectura de Excel, el cambio de sucursal, el recibo después de recargar y la navegación a registros y reportes. Se probaron 320, 375, 414, 768 y 1 440 px. |
| Regresión | Pasaron la PWA vigente, carga original, conciliación original, Inventario, Escáner y Etiquetas. La impresión y reimpresión conservaron el saldo y el libro mayor. |

### Lectura y transformación

Medición en Node de las mismas funciones del Worker. La medición de RAM es el incremento de RSS al final de cada iteración con recolección previa. La coincidencia y comparación de esta tabla usan una referencia sintética en memoria. Se excluye la generación previa del archivo de entrada.

| Filas | Leer Excel ms | Mapear ms | Validar ms | Coincidir ms | Comparar ms | Reporte CSV ms | RSS MB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 000 | 118,6 | 0,2 | 6,3 | 1,8 | 2,7 | 7,8 | 18,3 |
| 5 000 | 765,5 | 0,2 | 20,2 | 7,2 | 1,4 | 48,0 | 34,1 |
| 10 000 | 2 051,9 | 0,4 | 92,6 | 15,0 | 3,5 | 102,2 | 62,5 |
| 50 000 | 5 213,7 | 0,2 | 302,3 | 126,6 | 50,1 | 619,6 | 248,3 |

El Worker mantiene la lectura fuera del hilo de UI. El cotejo y la persistencia usan SQL set-based. La navegación usa cursores. El consumo de un archivo muy amplio puede limitar teléfonos con poca memoria. El dashboard sigue usando la agregación anterior de las páginas de inventario. Las mediciones de marca y agregación de [Endurecimiento](INVENTORY_HARDENING.md) justifican repetir los ensayos con distribuciones reales antes de proponer índices o una proyección de resumen. Esta fase mantiene esos planes de producción.

Las RPC de preparar y confirmar un lote tienen un límite de 180 segundos aplicado por PostgREST al comienzo de su transacción. Las lecturas, los permisos y el límite de sesiones de los otros módulos conservan la configuración anterior. El límite del proxy debe verificarse en cualquier despliegue piloto. [PostgREST 16](https://docs.postgrest.org/en/stable/references/transactions.html#transaction-scoped-function-settings)

### Operaciones por HTTP

Ensayo con una fila por variante en una empresa sintética de 50 000 fichas. Cada medición corresponde a una ejecución en Supabase local. Las solicitudes cuentan la vista previa, las páginas completas, la confirmación y un corte comparativo. La siembra de datos queda fuera de la medición.

| Filas | Vista previa (ms) | Lectura completa (ms) | Confirmación (ms) | Corte (ms) | Solicitudes |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 000 | 1 391,6 | 154,1 | 1 977,3 | 1 608,8 | 6 |
| 5 000 | 6 067,6 | 789,0 | 11 532,7 | 6 776,9 | 16 |
| 10 000 | 11 073,7 | 1 394,5 | 19 868,7 | 12 853,0 | 29 |
| 50 000 | 54 236,0 | 7 477,8 | 91 457,7 | 76 658,9 | 129 |

La prueba de 50 000 por el proxy estándar alcanzó la vista previa y la lectura completa. El proxy agotó su tiempo de espera durante la confirmación. La última fila usa las RPC largas contra PostgREST aislado por loopback y las páginas cortas por el proxy de Supabase. La confirmación registró 41 667 movimientos para las tallas que cambiaron. El corte posterior coincidió en las 50 000 tallas y se comprobó que mantuvo el saldo y el libro mayor. Para repetir la medición directa, usar `RASTRO_TEST_OPERATIONS_COUNTS=50000` y `RASTRO_TEST_OPERATIONS_REST_URL` con la URL local de PostgREST.

En la prueba de carrera de dos operadores sobre la misma sucursal, una confirmación ganó y la otra devolvió conflicto en unos 88 ms totales. Dos escrituras de empresas distintas devolvieron sus dos recibos en unos 63 ms. El ensayo integrado de Chromium conservó la búsqueda exacta de `000034` en 8 ms con un índice de 50 000 fichas de prueba. El caso `00` quedó a la espera de más dígitos.

## Artefactos sintéticos

- [Carga para el asistente](../entregables/rastro-phase6/rastro-carga-sintetica.xlsx)
- [Reporte de corte SAZ](../entregables/rastro-phase6/rastro-corte-saz-sintetico.xlsx)
- [Excel de fichas por preparar](../entregables/rastro-phase6/rastro-preparacion-saz-sintetica.xlsx)
- [CSV de incidencias](../entregables/rastro-phase6/rastro-incidencias-sinteticas.csv)
- [Movimientos en escritorio](../entregables/rastro-phase6/rastro-movimientos-desktop.png)
- [Carga en tablet](../entregables/rastro-phase6/rastro-importacion-tablet.png)
- [Conciliación en móvil](../entregables/rastro-phase6/rastro-conciliacion-mobile.png)
- [Mediciones de API hasta 10 000](../entregables/rastro-phase6/mediciones-http.json)
- [Medición de 50 000 con PostgREST local](../entregables/rastro-phase6/mediciones-50000.json)

## Límites del piloto

Los reportes de existencia vigente se leen en páginas. Los reportes por corte conservan un snapshot. Las escrituras nativas requieren conexión y la captura offline conserva el flujo existente. El adaptador de archivos SAZ no automatiza el ERP. La asignación de SKU, transferencias y las modificaciones automáticas a partir de un corte necesitan reglas de negocio y validación del sistema externo.
