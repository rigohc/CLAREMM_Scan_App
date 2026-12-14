# Rendimiento de Inventario

La navegación normal avanza por cursor con desempate por ID. «Ir a página» y «Última» consultan directamente el rango cuando no hay un cursor conocido. El orden de Nuevo León sigue la secuencia de las fichas vinculadas al último corte del Excel. Ese orden se resuelve con IDs del corte en ventanas acotadas. El conteo se pide aparte de la página y se omite en sugerencias. Cuando el servidor no devuelve un conteo dentro de su presupuesto, la interfaz indica «Total pendiente».

La búsqueda pasa por `ClaremmInventorySearch.plan`, mantiene los ceros iniciales y evita consultar por `00`. Las consultas de coincidencia exacta por estilo con dígitos y por código de barras aprovechan el índice y recuperan los datos visibles en el mismo viaje. Prefijos y búsquedas amplias consultan primero una proyección ligera. Las sugerencias tienen 220 ms de espera, un presupuesto de 1.8 s para la consulta y una acción de búsqueda completa. Se conserva la tabla visible con las acciones bloqueadas mientras cambia el término.

La caché de listas y fichas tiene 32 entradas y 30 s de vigencia. Cada repositorio vive en el contexto de una sola cuenta y empresa. Sucursal, filtros, orden, tamaño y página forman parte de la clave de listado. Las búsquedas recientes y la primera página se recuperan de manera inmediata cuando siguen en caché. La siguiente página puede precargarse una sola vez, con cancelación y presupuesto independiente. Las fotos firmadas tienen una caché separada de 100 entradas. El precio invalida las páginas afectadas y los listados ordenados por precio.

## Mediciones del 6 de diciembre de 2026

Chrome headless en el equipo de trabajo, conectado a Vercel y Supabase mediante la red disponible, con autenticación de prueba y sin escrituras de inventario. Los tiempos de la tabla son del evento de entrada a la respuesta visible. Incluyen la espera del buscador en frío. Primera tabla se mide desde que aparecen los controles. El intervalo cálido de borrado usa 8 repeticiones por versión. Los demás valores son una muestra por escenario y no representan un p95 del servicio. La medición de transferencia en Resource Timing devolvió cero para recursos de otro origen. Se registran peticiones observadas y se omite una estimación de bytes en producción.

| Acción | Antes · 76915fa | Bloque publicado · bb4208a |
|---|---:|---:|
| Primera tabla tras aparecer los controles | 398 ms | 132 ms |
| Búsqueda VIT en frío | 13 149 ms, error, 11 peticiones observadas | 1 774 ms, 12 fichas, 8 peticiones observadas |
| Limpiar VIT y volver al listado | 333 ms, 1 petición | 4 ms, 0 peticiones |
| Limpiar COS901, máximo de 8 muestras cálidas | 84 ms | 3 ms |
| COS901 en frío | 501 ms | 832 ms |
| 000034 | 269 ms | 438 ms |
| FLEXI | 585 ms | 1 117 ms |
| FLEXI NEGRO en sugerencias | 8 485 ms, error de lectura | 2 039 ms, presupuesto agotado, tabla conservada |
| Código de barras de prueba | 452 ms | 749 ms |

La prueba de prototipo en Chrome a 390 px y CPU 4× usó 50 000 fichas sintéticas en memoria. La carga inicial cambió de 614 a 615 ms y la búsqueda exacta de 2 a 0.9 ms. Esta prueba detecta regresiones del cliente. La prueba autenticada de arriba mide el camino de red real.

En producción se inspeccionaron planes mediante `claremm-preflight`, `BEGIN READ ONLY`, límites locales de tiempo y `EXPLAIN`. Están activos los índices de estilo compacto y prefijo, código de barras, marca y estilo/color. La disyunción histórica de texto en cuatro columnas puede caminar el índice de orden para localizar coincidencias. Las coincidencias de talla sin marca o sucursal y los saltos profundos con filtros siguen siendo los candidatos para un índice o una consulta especializada si las mediciones lo justifican. El límite de tiempo del servidor se conserva. Un índice adicional requeriría medir selectividad, costo de escritura y tamaño en una copia, y obtener autorización.

En la comprobación autenticada del primer despliegue, Nuevo León conservó las cuatro primeras fichas del Excel. La apertura de ese orden tomó 2 627 ms. Se abrió una edición por corrida con alcance de cinco fichas y se comprobó la vista previa de cámara. Ambas operaciones se cancelaron antes de confirmar.

Una medición de PostgreSQL del 7 de diciembre, con proyección de ID y estilo y páginas de 21 fichas, confirmó el plan indexado. El motor tardó 1.398 ms en COS901 y 1.347 ms en VIT%. El salto con `OFFSET 20000` tardó 1 020.874 ms y tocó 14 631 buffers. Por ello se reserva el desplazamiento para saltos explícitos sin ancla. Esas cifras corresponden al motor de base de datos y excluyen red, autorización, variantes y renderizado.

La [prueba de capacidad de GitHub de 50 000 fichas sintéticas](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/47761029134) pasó con Supabase aislado. Midió 360.7 ms en el resumen, 5.2 ms para la lectura ordenada por marca y 492.1 ms para generar el reporte de 50 000 filas. La confirmación del lote sintético registró las 50 000 líneas previstas. Los tiempos del CI no incluyen la red ni el renderizado de la tienda.

## Mediciones de seguimiento en producción

La prueba de `61d47c4` verificó la firma y carga de una fotografía de catálogo y que el visor público ejecutara el zoom sin consultas de inventario. En la búsqueda completa, VIT devolvió 12 fichas en 753 ms, COS901 devolvió 9 fichas en 231 ms y FLEXI NEGRO devolvió 20 fichas en 1 566 ms. Se detectó variación en las lecturas en frío entre muestras.

La prueba de `ea6eedb` confirmó el prefijo VIT en sugerencias con 12 fichas y 1 946 ms. El borrado quedó en 3.6 ms en la secuencia rápida V → VI → VIT → borrar. En siete repeticiones con resultados en caché, COS901 tomó 1–2 ms. En ocho borrados de la misma serie se observó un máximo de 5 ms. Los objetivos en frío y de búsqueda por talla siguen pendientes. En esta muestra, FLEXI NEGRO tardó 2 758 ms en búsqueda completa, y la talla 23.5 tardó 8 423 ms. Ninguna lectura de inventario de esta serie devolvió un estado HTTP de error. El presupuesto de sugerencias sí se agotó en algunos términos.

La prueba de `ea6eedb` también detectó que el conteo del Excel podía quedar pendiente con la ventana anterior del navegador. El ajuste posterior calcula el total en segundo plano y permite pedir la última página mientras se resuelve el conteo. Esto conserva el `statement_timeout` del servidor.

La consulta autenticada del corte de Nuevo León leyó sus posiciones en 783 ms y comprobó las fichas con existencia en tres tandas de consultas ligeras, con 2 949 ms acumulados. La medición se hizo por PostgREST en solo lectura. La ventana del conteo se aplica en el navegador, fuera del tiempo de ejecución de cada consulta del servidor.

La comprobación del navegador aisló una segunda causa. Al recibir el historial sincronizado del escáner, se invalidaba la lectura del conteo y se perdía la solicitud de ir a la última página. La corrección reinicia el conteo con las existencias actualizadas y mantiene la solicitud activa para el mismo filtro. En la verificación previa a publicar, con el código actualizado en un navegador aislado y datos de lectura de producción, la página 46 abrió en 6 962 ms desde la solicitud mientras el total estaba pendiente. Después se recuperó la primera página en el orden del Excel. Una regresión automatizada reproduce la cancelación del primer conteo durante el refresco y comprueba que el segundo permite abrir la página final.

Vercel entregó los archivos del commit `1809e87` y la prueba autenticada de producción confirmó la misma navegación. La primera página en orden del Excel abrió en 1 765 ms. Ir a la página 46 desde el conteo pendiente tomó 6 989 ms. El retorno a la primera página recuperó el orden esperado. También se abrieron el editor de precio y la cámara. Las pruebas terminaron en solo lectura.

## Fase 10.4 · Lecturas compatibles y ensayo SQL

La candidata aplica talla, filtros operativos y ubicación desde el buscador. Usa una sola consulta para combinaciones selectivas de marca y color, aplaza lecturas complementarias hasta que se muestran y conserva resultados recientes al escribir. Nuevo León mantiene el orden del Excel y recupera menos fichas completas en la primera ventana. El navegador puede mostrar el saldo de la talla junto al saldo total.

La auditoría actual usa una cuenta de empresa bajo RLS y mide por separado la consulta, el navegador y el uso de la demo. El estilo literal `000034` tardó 17 ms en PostgreSQL, frente al agotamiento de tiempo al aplicar la función normalizadora en el filtro directo. La lectura de una tanda del Excel tardó 196 ms en PostgreSQL. Los costos acumulados del corte, los límites de las pruebas y el ensayo de políticas e índices están en los documentos de la fase.

- [Arquitectura de búsqueda](SEARCH_ENGINE_ARCHITECTURE.md)
- [Auditoría de PostgreSQL](POSTGRES_PERFORMANCE_AUDIT.md)
- [Mediciones](SEARCH_BENCHMARKS.md)
- [Escalabilidad y publicación](SCALABILITY_REPORT.md)
