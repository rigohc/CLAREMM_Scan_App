# Calidad y compatibilidad de datos del piloto

El preflight del 1 de diciembre de 2026 a las 22:46 CST terminó con `ROLLBACK` en PostgreSQL 17.11. Su salida de catálogo, Storage e historial coincide con el preflight de las 22:36 CST. El cotejo previo contra el manifiesto hasta `20261129000004` dio 405 entradas iguales, cero faltantes y 36 adicionales correspondientes a `inventory_items` y cuatro políticas históricas de imágenes por propietario. No existe `supabase_migrations.schema_migrations`. [Manifiesto](../claremmscan/supabase/release-manifest.json)

## Datos verificados y controles pendientes

| Área | Evidencia de producción | Validación pendiente |
| --- | --- | --- |
| Productos y variantes | 54,310 productos, 7,305 variantes, 33,328 estilos distintos tal como se guardan, 2,170 marcas y 884 colores al contar etiquetas sin distinguir mayúsculas. 34,552 filas tienen estilos con letras y cifras y 12,986 conservan ceros iniciales. | Revisar 89 grupos candidatos por estilo compacto y alias de color. Agrupan 197 filas. En 12 grupos hay más de una fila activa y 77 tienen más de un texto de corrida. Validar presentación, corrida y saldo antes de resolverlos. |
| Corridas y tallas | 62 reglas activas, 58 de incremento `0.5`, cero fuera de la cuadrícula y 1,312 vínculos. Hay 2,832 variantes de talla media, 22 con formato o valor fuera del contrato y 35 grupos de grafías equivalentes dentro del mismo producto. | Revisar las 67 fichas con texto de corrida vacío, pares fuera de corrida y los vínculos de estilo sin ficha. La agrupación por talla debe preservar las referencias históricas. |
| Sucursales y saldo | Juárez tiene 6,067 niveles y 8,071 pares. Nuevo León tiene 1,567 niveles y 1,621 pares en el censo PostgreSQL de las 22:40 CST. Coincide con el corte previo. La auditoría encontró cero variantes huérfanas, cero niveles huérfanos y cero cruces de organización de CLAREMM en niveles. | Repetir censo al corte y validar stock por talla y corrida en fichas de control. |
| Precio e imágenes | 147 fichas tienen precio cero y 1,121 tienen referencia de imagen. Las 914 rutas bajo el prefijo de productos de CLAREMM existen en el inventario de `product-images`. El bucket privado contiene 1,782 objetos en total. | Clasificar las referencias con otros formatos y comprobar bytes, duplicación y lectura por URL firmada. Validar precios por corrida. |
| Movimientos y SAZ | 5,531 movimientos con llave de importación. 1,351 usan el prefijo histórico `api-v1:`. SAZ contiene 976 registros y 3,055 filas de stock, con cero discrepancias de organización o producto en el cruce de sucursal, registro y variante. | Cotejar diferencias de saldo y tallas por ficha, recibos por dispositivo y responsables de la actividad de agentes. |
| Organización y usuarios | Se verificó una organización CLAREMM, dos sucursales activas y una membresía administrativa. El recuento de `viewer` y `operator` es cero. | Autorizar las identidades de consulta y operación y verificar su visibilidad y límites. |

La revisión automática rechazó la ejecución que guardaría planes en bruto. La auditoría de la tabla se completó con consultas agregadas sin exportar filas ni planes. Los candidatos son una medida de calidad y pueden corresponder a presentaciones legítimas. Las claves existentes se conservan en su representación original, incluidas `000034` y las alfanuméricas. [Reglas del negocio](REGLAS.md)

## Lista de migraciones para aprobación

Los esquemas de `20261129000001` a `20261129000004` son equivalentes en el catálogo verificado. El registro retrospectivo queda sujeto a aprobación propia. El orden siguiente sigue el manifiesto y las dependencias. Son 14 versiones pendientes. Los archivos opcionales quedan fuera de la propuesta.

| Orden y versión | Cambio e impacto | Dependencia y comprobación posterior |
| --- | --- | --- |
| 1 · `20261129000005` | Añade `claremm_increase_stock`, reutilización de tallas equivalentes y freno al descenso en Juárez. | Base relacional. Probar un recibo idempotente y el rechazo de descenso con datos sintéticos. |
| 2 · `20261129000006` | Añade normalización, un índice no único y comandos de catálogo con recibos. Su `REINDEX` requiere ventana de mantenimiento. | Catálogo, corridas, imágenes y collation ICU `und-x-icu`. Cotejar colisiones, ceros iniciales, precios por corrida e imágenes bajo confirmación. |
| 3 · `20261129000007` | Añade confirmación y recibos de captura. | Stock y catálogo. Confirmación repetida conserva un solo movimiento. |
| 4 · `20261129000008` | Añade sesiones, evidencia, versiones, políticas y bucket privado de captura. | Recibos, Auth y Storage. Validar acceso por membresía, borrador offline y replay idempotente. |
| 5 · `20261129000009` | Añade etiquetas, lotes y eventos de verificación. | Sesiones y unidades confirmadas. Validar PDF, Code 128, QR, reimpresión y saldo. |
| 6 · `20261129000010` | Añade lotes de carga, recibos, trazabilidad y conciliación. | Stock, catálogo, movimientos y SAZ. Verificar SUM, SET de Nuevo León y protección Juárez. |
| 7 · `20261129000011` | Añade empresas administradas y modifica políticas y wrappers. | Módulos anteriores, Auth y membresías. Probar aislamiento, contexto histórico y revocación antes de activar. |
| 8 · `20261129000012` | Añade cola, rol de worker y reportes durables. | Empresa administrada y operaciones. Verificar permisos exactos, concesiones, concurrencia y recuperación. |
| 9 · `20261129000013` | Añade lecturas e índices SaaS. | Empresa, sucursal, eventos y movimientos. Cotejar totales con la lectura relacional. |
| 10 · `20261130000001` | Endurece alcance por sucursal y mueve la función interna de aumento. | Baseline 7, incluida `00005`. Probar asiento idempotente y permisos de `viewer` y operador acotado. |
| 11 · `20261130000002` | Restringe tablas históricas y define la función interna de adopción. | Contexto de empresa, worker y alcance por sucursal. Revisar todos los escritores de `/api/v1` y confirmar acceso al archivo. La llamada de adopción requiere autorización separada. |
| 12 · `20261130000003` | Revoca ejecución anónima de helpers. | RLS relacional, Storage y rol de worker. Validar lectura autenticada y rechazo anónimo. |
| 13 · `20261130000004` | Retira grants anónimos de tres vistas. | Vistas relacional/SAZ y rol de worker. Conservar lecturas autenticadas requeridas. |
| 14 · `20261130000005` | Añade la política restrictiva de lectura de catálogo. | Permisos por sucursal anteriores. Validar catálogo propio y rechazo de datos fuera del alcance. |

El upgrade del baseline de fase 7 a la última versión pasó en la CI sintética. El ensayo de restauración y compatibilidad debe incluir las 36 entradas adicionales de producción y cotejar los cambios de permisos previstos para el archivo histórico. Actualmente ninguna versión pendiente está aprobada. La verificación del esquema de referencia no certifica que sea seguro aplicar el paquete completo con escritores activos.

## Recuperación y reglas de inventario

Registrar censo, huellas, versiones, writers y colas antes del cambio. Conservar el dump y los bytes de Storage en el destino autorizado. Ensayar restauración en loopback con Auth, metadatos, relaciones y archivos. Si falla el corte, suspender capacidades y restaurar el deployment anterior. Una restauración de datos requiere cotejar movimientos posteriores al snapshot, recuperar sus recibos y solicitar autorización separada. [Plan de recuperación](BACKUP_AND_RECOVERY.md)

Una caja confirmada equivale a una unidad. La captura acumula cajas distintas de la misma marca, estilo, color y talla sobre la ficha y variante correspondientes. La identidad de catálogo sigue la regla de estilo compacto y color. Las fotos de aclaración preservan el saldo. Las correcciones mantienen trazabilidad y los reintentos conservan su identificador. Los registros de SAZ se concilian por estilo compacto, color y talla sin acumular el mismo saldo dos veces. En Juárez solo se permite sumar y en Nuevo León se aplican SUM y SET autorizados. Las incidencias de duplicados se revisan antes de cualquier cambio. [Reglas de existencias y corridas](REGLAS.md)
