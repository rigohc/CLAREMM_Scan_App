# Aceptación de producto de Rastro

**Resultado** · Candidata a validación en staging. Los recorridos sintéticos y los contratos ejecutados contra Supabase local aportan evidencia técnica. La aprobación comercial requiere una revisión independiente en staging.

[Demo local](http://127.0.0.1:57972/v2/?demo=1) · [Galería local](../entregables/rastro-product-acceptance/index.html) · [Mediciones originales](../entregables/rastro-product-acceptance/mediciones.json) · [Cómo reproducir](DEMO_WORKFLOW.md)

## Pantallas evaluadas

| Pantalla | Qué se verificó |
| --- | --- |
| Inicio | Los indicadores, el historial reciente y la distribución salen del mismo inventario que el resto de la demo. |
| Escáner | Sesión y ubicación, foto sintética, estado por revisar y camino a confirmación. |
| Inventario | Resultados por estilo, filtros, tarjetas para móvil y tabla para escritorio, con alcance por sucursal. |
| Ficha de producto | Color, corrida, tallas, saldo y cambio de sucursal. Se revisaron las pestañas restantes y el regreso al inventario filtrado. |
| Centro de revisión | Pendiente, validación, confirmación, recibo de muestra y vista de consulta. |
| Movimientos | Filtros, saldos, carga y recibo que identifica el movimiento. |
| Etiquetas | Pendientes, diseños, impresión simulada y verificación de colocación. |
| Integraciones | Corte de muestra, comparación y revisión. El saldo se conserva. |
| Reportes | Consulta de existencias por sucursal con los saldos del catálogo de muestra. |
| Configuración | Perfil, contexto de empresa, sincronización e información sobre indicadores. |
| Administración de empresa | Sucursales, ubicaciones, usuarios, permisos y plan sintéticos. |
| Administración de plataforma | Acceso con rol específico, estado comercial y separación del inventario operativo. |
| Trabajos | Estados de cola y descarga de un reporte de muestra. |

## Recorridos medidos

El contador empieza cuando la vista inicial está lista. Un paso es una acción visible o una selección. El tiempo incluye la automatización de Chromium y la comprobación del resultado. Las cifras son de la demo en loopback. La tabla usa números redondeados del JSON.

| Rol | Operación | Pasos | Tiempo aproximado |
| --- | --- | ---: | ---: |
| Administración de empresa | Preparar y confirmar una carga | 5 | 41 ms |
| Administración de empresa | Comparar y revisar un corte | 4 | 24 ms |
| Encargado de sucursal | Consultar el estilo exacto `000034` | 2 | 5 ms |
| Operación de inventario | Cargar foto y reconocer etiqueta de muestra | 2 | 87 ms |
| Operación de inventario | Validar y confirmar la lectura | 6 | 53 ms |
| Operación de inventario | Simular impresión y colocación | 7 | 44 ms |
| Consulta | Comprobar el límite de operación | 1 | 20 ms |
| Administración de plataforma | Inspeccionar el estado de una empresa | 2 | 16 ms |

Los ocho recorridos completaron sus aserciones con cero errores y cero solicitudes HTTP durante las operaciones. Los recursos de la aplicación se sirvieron por loopback. Los tiempos de esta tabla miden la demo y se conservan por ejecución en el JSON.

La comparación en una misma sesión verificó una diferencia de ocho pares después de cargar, un par después de confirmar la captura y el mismo saldo después de conciliar y colocar etiquetas.

## Consistencia con servicios habilitados

Se usaron dos empresas sintéticas y usuarios independientes en Supabase local, con Auth, PostgreSQL y Storage activos. Las pruebas HTTP confirmaron lo siguiente.

- Una captura confirmada añadió los pares de la talla elegida y dejó un recibo consultable. Se verificaron concurrencia, reenvío tras respuesta perdida, duplicados, almacenamiento de evidencia y revocación de permisos.
- La corrección de estilo, el precio confirmado y el cambio de fotografía conservaron los saldos. La fotografía se comprobó en Storage y expiró según el contrato de URL firmada.
- Dos usuarios recorrieron la revisión y confirmación. Los recibos, el historial de movimientos y la invalidación de vistas quedaron disponibles a los roles correspondientes.
- Etiquetas verificó generación, descarga, orden, reimpresión, registro de colocación, aislamiento y concurrencia. La prueba de contrato registró siete unidades iniciales y comprobó que el stock se mantuvo.
- Una carga de muestra registró cuatro movimientos en Nuevo León y conservó la idempotencia. La conciliación generó una nota sin cambiar existencias.
- Se probaron alta de empresa, selección, invitación, suspensión, reanudación y cuotas concurrentes. Una revocación retiró el acceso al saldo y a la evidencia en la siguiente consulta.
- Los recorridos de dos empresas registraron 474 y 435 ms para confirmar captura. La prueba de carga registró 109 ms en concurrencia de la misma empresa y 101 ms entre empresas. Son mediciones locales puntuales.

La regresión Chromium verificó la recarga offline, la reconexión con un solo recibo, apertura de ficha y evidencia privada, lectura QR/Code 128 de una etiqueta de prueba, importación y corte. También cubrió el cambio de empresa y el contexto acotado por sucursal. Una prueba de búsqueda con 50 000 fichas sintéticas a 390 px y CPU ralentizada 4× midió 648 ms para la carga inicial, 1.6 ms para la búsqueda exacta y 9.3 ms para búsqueda de texto. Se verificaron los regresores `000034` y `00`.

La galería contiene 86 capturas completas. Las resoluciones son 360, 390, 768, 1024, 1440 y 1920 px. Las comprobaciones de 320, 375 y 414 px cubren desbordamiento y navegación. El análisis de acciones, accesibilidad y compatibilidad pendiente se detalla en [UX_FINAL_AUDIT.md](UX_FINAL_AUDIT.md).

## Límites de aceptación

El equipo aún debe verificar el recorrido en Safari/iOS y en teléfono físico, probar la impresora y el lector de etiquetas de operación, comprobar OCR autorizado con muestras representativas y confirmar los procedimientos sobre el entorno aislado de staging. La galería y los resultados son locales. La preparación técnica y los criterios de salida están en [STAGING_SETUP.md](STAGING_SETUP.md) y [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).
