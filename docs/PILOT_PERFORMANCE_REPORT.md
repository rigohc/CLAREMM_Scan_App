# Rendimiento del piloto

Mediciones del 1 de diciembre de 2026. La infraestructura pública sigue sirviendo CLAREMM Scan v17. Las mediciones de la candidata se identifican como sintéticas. [Dominio vigente](https://scamapp-phi.vercel.app/)

## HTTP medido sobre el dominio actual

Cinco solicitudes GET secuenciales por ruta desde el equipo de trabajo, sin sesión. Las medianas incluyen red y reutilización de conexiones, según corresponda. Tiempo a cabeceras es el intervalo hasta que `fetch` devuelve la respuesta. Tiempo total incluye leer el cuerpo.

| Ruta | HTTP | Mediana a cabeceras | Mediana total | Bytes de cuerpo |
| --- | ---: | ---: | ---: | ---: |
| `/` | 200 | 96 ms | 98 ms | 60,130 |
| `/api/supabase-config` | 200 | 171 ms | 171 ms | 116 |
| `/login` | 404 | 88 ms | 88 ms | 79 |
| `/app/inventario` | 404 | 81 ms | 81 ms | 79 |
| `/demo` | 404 | 86 ms | 86 ms | 79 |

Las tres respuestas 404 corresponden a rutas de la candidata en un dominio que aún sirve la versión anterior. Los tiempos del dominio vigente permiten separar disponibilidad de la red y del despliegue de la experiencia final del piloto.

## PostgreSQL con datos reales

Tres ejecuciones por caso desde el mismo cliente `psql`, en una transacción de solo lectura. Se devolvieron únicamente conteos. Los tiempos incluyen la ida y vuelta al servicio y excluyen PostgREST y el navegador. Estas consultas reproducen filtros y orden de referencia, con una proyección agregada.

| Caso | Mediana | Rango | Filas contadas |
| --- | ---: | ---: | ---: |
| Primera página | 101.1 ms | 100.2–102.0 ms | 21 |
| Estilo exacto `000034` | 126.2 ms | 125.6–126.9 ms | 1 |
| Texto por varios campos | 104.1 ms | 100.8–109.1 ms | 21 |
| Filtro de marca | 175.0 ms | 174.1–175.8 ms | 21 |
| Sucursal Juárez con saldo positivo | 121.6 ms | 119.8–162.3 ms | 21 |
| Ficha `COS901` con tallas y niveles | 105.5 ms | 103.1–124.6 ms | 40 |
| Niveles de stock de sucursales activas | 107.4 ms | 104.7–164.3 ms | 7,634 |

## Chromium con catálogo sintético

Loopback, 390 px y CPU ralentizada 4×. Son valores por ejecución de la regresión. La comparación registra la referencia anterior con el mismo volumen de prueba. [Aceptación previa](PRODUCT_ACCEPTANCE.md)

| Volumen | Carga | Exacta | Texto | Sucursal | Ficha |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2,500 | 36.7 ms | 4.3 ms | 21.8 ms | 11.1 ms | 6.0 ms |
| 10,000 | 125.5 ms | 2.0 ms | 8.4 ms | 9.2 ms | 5.4 ms |
| 50,000 | 656.8 ms | 2.7 ms | 9.2 ms | 9.8 ms | 6.8 ms |
| 50,000 · referencia anterior | 648 ms | 1.6 ms | 9.3 ms | — | — |

En una prueba adicional de Node, el índice de 50,000 fichas se construyó en 35 ms. El lookup `000034` tardó 0.275 ms y `00` se mantuvo en espera. Estas medidas corresponden a un índice en memoria. [Regresión de búsqueda](../claremmscan/tests/inventory-search.js)

## Consulta y carga de recursos

- `ClaremmInventorySearch.plan` conserva exactitud para estilo numérico y espera con `00`. El repositorio pide 20 filas por página, usa cursor de valor e ID, limita búsqueda a 40 resultados y usa paginación de ficha de hasta 40 presentaciones. Cancela consultas obsoletas y deduplica las que están en curso. [Búsqueda](../claremmscan/inventory-search.js) · [Repositorio](../claremmscan/app/inventory-repository.mjs)
- La foto privada se solicita bajo demanda. La URL firmada dura 120 segundos y se revalida antes del vencimiento. La caché de inventario está acotada por sesión. [Repositorio](../claremmscan/app/inventory-repository.mjs)
- El preflight confirmó que producción tiene los índices de las cuatro migraciones base. El modo de búsqueda normalizada requiere la versión `20261129000006`. Sigue pendiente confirmar los índices que elige PostgreSQL en cada caso. La revisión automática detuvo la ejecución que guardaría planes en bruto. Las mediciones de arriba se obtuvieron con conteos y tiempos del cliente. [Calidad de datos](PILOT_DATA_QUALITY.md)

## Medición real pendiente de la app

Desde un navegador autorizado medir login, Dashboard, primera página, siguiente página, búsqueda exacta y por texto, filtros marca/sucursal, ficha y primera foto. Repetir cinco veces en sesión fría y caliente y registrar mediana, rango y fallos. Contar solicitudes HTTP por recorrido, bytes transferidos y memoria antes y después de dos páginas. Confirmar sin descargar respuestas que `00` genera cero consultas y que un scroll inicial no trae el catálogo completo. Identificar cualquier diferencia entre el plan PostgreSQL y la latencia vista por el usuario.

Los resultados de Auth, imágenes, memoria, paginación e inventario a través de la interfaz requieren acceso al preview y una cuenta autorizada. [Operación y corte](PILOT_LIVE_OPERATIONS.md)
