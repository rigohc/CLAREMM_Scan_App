# Aceptación del piloto CLAREMM

La validación de producción queda abierta. El dominio vigente entrega CLAREMM Scan v17 y las rutas `/login`, `/app/inventario` y `/demo` devolvieron 404. La candidata tiene un preview Vercel con despliegue exitoso según GitHub. [Dominio vigente](https://scamapp-phi.vercel.app/) · [Preview candidato](https://vercel.com/rigoc/scamapp/2xorA1KfHjUtnNDGgrVEqauMUG2v)

## Evidencia técnica disponible

| Prueba | Resultado |
| --- | --- |
| Chromium de Fase 9 | Pasaron nueve rutas, 320–1920 px, catálogo sintético de 50,000 fichas, búsqueda `000034` y `00`, escáner offline, recuperación con recibo único y landing. |
| Arranque de Chromium | El navegador real abrió con el ajuste local. Un ejecutable inexistente produjo un diagnóstico `ENOENT` y el proceso salió con código 1. La CI remota del ajuste está pendiente. |
| Regresión de corte | Esta fase volvió a validar rutas directas, protección de plataforma, retirada de cachés antiguas y conservación de IndexedDB y de las colas. El login de la candidata tiene evidencia de una ejecución anterior con Supabase sintético. |
| CI candidata | `quick`, auditoría de permisos, dos empresas, adopción sintética y recuperación del worker pasaron. El runner falló esperando el puerto de Chromium antes de etiquetas y PWA. [Ejecución CI](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/46811865729/job/143224002992) |
| Evidencia real de datos | Preflight de lectura, catálogo PostgreSQL, censo y auditoría agregada disponibles. Quedan pendientes el respaldo de producción, la copia de bytes de Storage y la restauración. [Calidad de datos](PILOT_DATA_QUALITY.md) |

## Recorridos de aceptación sobre el dominio

| Caso | Quién y dispositivo | Resultado esperado |
| --- | --- | --- |
| 1 · Landing, login y demo | Público y `viewer` autorizado, escritorio y móvil | Landing Rastro y demo con datos de ejemplo. La demo hace cero peticiones de catálogo real. El login abre el destino solicitado. Enlaces `/rastro` y `/v2` conservan los destinos admitidos. |
| 2 · Inventario de consulta | `viewer`, escritorio, tablet y móvil | Dashboard, ficha y sucursales muestran el mismo saldo, precio, corridas e imágenes en el alcance correcto. El estilo `000034` conserva ceros y `00` no consulta. En `COS901` las medias tallas de frontera no duplican cantidades. El servidor rechaza permisos fuera de alcance. |
| 3 · UX y PWA | Operador y `viewer`, Android y Safari/iOS físicos | Revisar navegación, teclado, foco, filtros, tablas, tarjetas, lector de pantalla, carga, error, vacío y confirmaciones. Instalar, actualizar sin perder colas, desconectar y volver a conectar. Registrar diferencias por plataforma. |
| 4 · Administración, captura y etiquetas | Administrador y operador de sucursal, con casos de escritura aprobados | Motivo y precio confirmado, historial, foto de aclaración sin saldo adicional, una confirmación por caja, Code 128 y QR impresos, reimpresión y colocación auditadas. Repetir con `viewer` para comprobar los límites del servidor. |
| 5 · Movimientos, SAZ y reportes | Operador autorizado y responsable SAZ, con alcance aprobado | Ver el recibo y el mismo saldo en Dashboard, Inventario y ficha. Confirmar que revisión y etiquetas muestran las unidades correspondientes. Repetir el lote sin duplicar movimientos. El corte SAZ no incrementa automáticamente existencias. Comprobar exportación y trazabilidad de faltantes. |

Guardar para cada prueba rol, sucursal, dispositivo, versión de navegador, hora, SHA servido, resultado y enlace a evidencia privada. Evitar adjuntar fotos, credenciales, fichas reales o tokens a incidencias públicas. [Criterios de corte](PILOT_VALIDATION.md)

## Casos de escritura para autorización específica

La primera aceptación se ejecuta en lectura. En el entorno sintético se ensayan los casos completos. Antes de probar cualquier escritura real, el propietario debe aprobar cada combinación de ficha, talla, sucursal, cantidad, motivo, evento e impacto. Registrar quién la efectuará y cómo se verificará el recibo.

- Captura `StockIncreased`. Escanear una caja identificada, confirmar una vez, repetir el mismo ID y verificar un solo incremento. Adjuntar una foto de aclaración y comprobar que el saldo conserva su valor.
- Juárez y Nuevo León. Verificar un intento de descenso bloqueado en el camino de pruebas autorizado. Probar SUM y SET en Nuevo León únicamente con saldos objetivo aprobados. La validación automatizada de producción conserva todos los saldos.
- Catálogo `PriceConfirmed` e `ImageAttached`. Comprobar alcance por corrida, confirmación, auditoría y que las existencias no se alteran. Usar una identidad de consulta para comprobar la barrera de rol.
- Operaciones y SAZ. Identificar `batch_id`, comparar previsualización y recibo, comprobar reintento y comparar reportes. El corte y las etiquetas conservan los pares. [Reglas CLAREMM](REGLAS.md)
