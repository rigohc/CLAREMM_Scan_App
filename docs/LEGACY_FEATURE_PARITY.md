# Paridad funcional de CLAREMM Scan y Rastro

La referencia de CLAREMM Scan es `pre-rastro-cutover-claremm-20261130`. El `main` productivo de partida fue `390324b`, con las fases 10.3 y 10.3.1 instaladas. La tabla registra la disponibilidad de las acciones en la fase 10.3.2 cuando sus migraciones están instaladas.

La revisión parte de las acciones visibles en `claremmscan/index.html` del tag y sus manejadores `app.js`, `branch-stock.js`, `supabase-sync.js`, `review-queue.js` y `saz-reconcile-ui.js`. Se cotejaron las rutas visibles de Rastro y los roles que pueden abrirlas. La mera presencia de una API no cuenta como disponibilidad en la interfaz. El modal `StockManagementModal.jsx` de la aplicación complementaria confirma el uso histórico de talla y cantidad. En la PWA del tag, el flujo equivalente estaba en **Carga por sucursal → Captura individual**. En ese tag no encontré un editor de estantes en la ficha ni campos de cuarto, zona o estante en la PWA histórica. La ubicación por sesión sí está en Rastro.

| Capacidad histórica | Estado en 10.3.2 | Pantalla y alcance vigente |
|---|---|---|
| Instalar app, abrir sin conexión, caché y sincronización | Mejorada | PWA con release automático y colas separadas para captura y catálogo. Configuración muestra versión y comprobación. |
| Iniciar y cerrar sesión | Conservada | Inicio de sesión y menú de cuenta. |
| Alta libre con contraseña y reenvío desde el panel de inventario | Retirada intencionalmente | Administración de empresa mediante invitación y recuperación de cuenta desde el acceso. |
| Sincronizar la cola anterior y las filas `inventory_items` | Retirada intencionalmente | Configuración permite recuperar borradores históricos como archivo. Rastro confirma eventos mediante recibos y sus colas vigentes. |
| Abrir/cerrar cámara, captura múltiple y elegir archivos | Conservada | Escáner. La lista de fotos permite recuperar y revisar la evidencia. |
| Leer etiquetas con IA, consultar texto y proveedor, corregir datos | Mejorada | Escáner y Centro de revisión. OCR, reconocimiento por etiqueta, historial de intento y marcas de confianza. |
| Revisar y guardar lecturas seleccionadas, descartar erróneas | Mejorada | Centro de revisión. Conserva evidencia, agrupa por sucursal, sesión, ficha y corrida y confirma por caja. |
| Capturar sin foto y corregir estilo, marca, sucursal, color, línea, talla, cantidad, material, precio y notas | Reubicada | Escáner → Captura manual → Centro de revisión. Sucursal pertenece a la sesión, la corrida se valida y el motivo de revisión acompaña las decisiones. La nota libre general del formulario anterior está parcialmente disponible como motivo o descripción. |
| Recordar sucursal | Conservada | Selector de sucursal y preferencias por cuenta. |
| Sugerencias y catálogos de marca, color, acabado, línea, sublínea, departamento, temporada y proveedor | Mejorada | Inventario → Referencias de catálogo y autocompletado de alta con referencias globales y de empresa. Las corridas y ubicaciones conservan sus maestros. |
| Agregar talla o existencia desde Carga por sucursal | Mejorada | En la ficha, **Agregar talla** crea la variante en cero. **Registrar entrada** suma a la talla existente y devuelve un movimiento. Ambas están visibles en Existencias y Variantes y corridas. |
| Escoger otra corrida o crear una cuando falta | Mejorada | Revisión y ficha. Cambiar la corrida requiere permiso de catálogo, confirmación y conservar las tallas existentes. Usar otra presentación desde el formulario conserva la corrida de origen. |
| Tallas de calzado enteras y medias | Conservada | Ficha y Escáner. Se conserva el incremento y el rango. |
| Tallas de ropa numéricas, alfanuméricas y listas por marca/sistema | Mejorada | Presentación y corrida dinámica en Revisión y en la ficha. |
| Estante y ubicación física | Mejorada | **Ubicaciones** en la ficha, consulta y asignación desde la columna opcional del inventario y reporte general. Reutiliza el maestro de ubicaciones y la toma de evidencia del escáner. |
| Cambiar cuarto, zona o estante durante una sesión | Conservada | Escáner → Cambiar ubicación. Las capturas anteriores conservan sus valores. Las confirmaciones nuevas crean asignaciones físicas por talla si tienen cuarto y estante. |
| Buscar por estilo, color, marca, línea o código, con paginación | Mejorada | Inventario. Búsqueda por plan, estilos numéricos exactos, filtros de talla, marca, SAZ y ubicación, y orden del Excel para Nuevo León. |
| Buscar por cámara/foto directamente desde la barra de inventario y proponer precio de esa foto | Recuperada | Cámara junto al buscador, OCR compartido, código exacto, alternativas y revisión del precio leído. |
| Consultar ficha, tallas, total y precios | Mejorada | Inventario → ficha o vista rápida. Matriz por sucursal e historial. |
| Editar precio por estilo y corrida | Conservada | Inventario y ficha. Se confirma el alcance y se respeta la autorización para reemplazar. |
| Corregir descripción, campos comerciales y estilo | Parcialmente disponible | Información general y acciones de ficha, con edición de catálogo habilitada. El flujo anterior de edición directa de filas históricas está retirado. |
| Tomar foto, cargar archivo, ampliar y quitar/reemplazar foto | Mejorada | Galería de la fase 10.3, con fotos por presentación, roles, originales privados, miniaturas y PNG para SAZ. Se mantiene la consulta de imágenes históricas. |
| Duplicar ficha a otro color con talla, precio e imagen | Recuperada | Ficha → Duplicar presentación. Conserva los datos y tallas elegidos, con saldo cero, otro ID y código de barras vacío por defecto. |
| Eliminar ficha o fila histórica desde el inventario | Reubicada | Desactivar presentación y Productos inactivos. Se bloquean saldos positivos y se audita el motivo. |
| Carga masiva por sucursal y reglas de Juárez/Nuevo León | Reubicada | Movimientos permite preparar, validar y aplicar lotes con permisos. La entrada individual crece por recibo, sin SET. Se mantienen protección de Juárez y las operaciones de lote vigentes en Nuevo León. |
| Cargar Excel/CSV/JSON, plantilla y actualizar catálogo | Mejorada | Inventario → Importar catálogo ofrece plantillas de Excel y CSV con vista previa e incidencias. Movimientos conserva la carga de existencias. |
| Descargar desconocidos y marcar «Crear producto = SI» en el Excel | Recuperada | Centro de revisión → Sin coincidencia. Exportación y reimportación con IDs de lectura y revisiones. La confirmación de stock sigue su propio flujo. |
| Revisar precio heredado o cero, validar material y tipo, filtros y exportar la cola | Parcialmente disponible | Inicio y Revisión muestran incidencias y lecturas editables. El Excel con la cola exacta y el flujo «revisado» de la ventana antigua no tienen equivalencia completa. |
| Conciliar SAZ desde Excel con vista previa y diferencias | Reubicada | Integraciones → Conciliar. Conserva la comparación y el alcance autorizado. |
| Estado de SAZ, pendientes y faltantes por estilo y talla | Mejorada | Inventario, Integraciones y Reportes. La fuente es el catálogo relacional y su registro SAZ. |
| Exportar existencias Excel/CSV y fichas por preparar | Reubicada | Reportes. El CSV de ubicaciones es independiente de los formatos de SAZ. |
| Exportar imágenes de producto | Recuperada | Inventario exporta la selección, los filtros o el catálogo en ZIP con manifiesto y comprobación de PNG para SAZ. |
| Respaldo JSON de inventario local | Retirada intencionalmente | Configuración exporta borradores recuperables. Las existencias provienen de la base oficial y se exportan desde Reportes. |
| Historial, trazabilidad, etiquetas y recibos durables | Mejorada | Movimientos, Historial/Trazabilidad de ficha y Etiquetas agregan detalle que el flujo antiguo no ofrecía. |

## Reglas de la fase

- Saldo por sucursal e identidad exacta de presentación. Una ubicación es una asignación con cuarto, zona, estante y posición opcional. Puede apuntar a toda la ficha o a una talla. La ubicación carece de cantidad: el saldo oficial se consulta en Existencias.
- `ProductLocationAssigned`, `ProductLocationUpdated` y `ProductLocationRetired` auditan el alta, edición y retiro. El retiro es lógico. La ubicación de captura ya confirmada se conserva en su recibo aunque se cambie o retire la asignación.
- `ProductSizeAdded` crea una variante y deja el saldo en cero. Para una entrada explícita, `StockIncreased` llama al contrato de movimientos. La corrida se audita mediante `SizeRunDefined` y `StyleSizeRunAssigned`. El cambio de corrida afecta la ficha seleccionada en todas sus sucursales. No reescribe un rango maestro compartido.
- **Cambios pendientes** conserva los comandos con su Event ID, revisión y sucursal en IndexedDB. La reconexión comprueba el recibo y revalida el permiso y el alcance. Una edición en conflicto queda para revisión.

[Instalación y recuperación](PHYSICAL_INVENTORY_MIGRATION.md)
