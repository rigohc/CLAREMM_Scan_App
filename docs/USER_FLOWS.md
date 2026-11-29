# Flujos de operación de Rastro

Los flujos de este documento son propuestas de interacción para conservar las reglas vigentes. El contexto visible de una escritura incluye empresa, sucursal, usuario y, cuando el flujo ya la capture, ubicación física. El permiso se valida en la operación de servidor.

## Abrir la jornada

1. Iniciar sesión o recuperar una sesión válida. Resolver el enlace de confirmación antes de abrir el módulo solicitado.
2. Seleccionar empresa y sucursal permitidas. Una empresa única puede quedar preseleccionada y visible. El dispositivo recuerda la última elección válida por usuario.
3. El Dashboard muestra fuentes y corte. Muestra los cambios pendientes del dispositivo aparte de los pares confirmados. Al entrar a otra empresa, se actualizan las lecturas y se mantiene la cola en su contexto original.
4. Sin conexión, indicar fecha de los datos disponibles y qué acciones pueden quedar en cola. Cuando una lectura carece de fuente válida, mostrar «No disponible».

## Escáner, revisión de lectura y captura manual

1. Abrir una sesión de captura en la sucursal y ubicación seleccionadas. El operador puede iniciar con cámara, importar fotos o utilizar el formulario manual.
2. Asociar cada foto a la sesión y conservar su orden. Lectura múltiple produce filas candidatas con origen, talla, cantidad y avisos. Un fallo de visión ofrece reintento, OCR local cuando esté disponible y captura manual.
3. Editar borradores y confirmar las filas elegidas. Validar estilo y color, talla entera o media y cantidad entera positiva. Mantener los casos dudosos en revisión. Una foto puede generar varias filas, pero solo se envían las confirmadas.
4. Guardar localmente con identificador de evento perdurable. El pendiente se ve en el dispositivo con su estado y motivo de espera. Permitir continuar la jornada.
5. Al sincronizar, resolver la ficha por identidad, proteger datos ya confirmados, llamar al comando de entrada y guardar el recibo. Abrir Inventario prefiltrado por el estilo guardado.
6. Frente a pérdida de conectividad o respuesta incierta, reintentar el mismo evento. Mostrar confirmado solo al recibir o recuperar el recibo oficial.

```mermaid
flowchart TD
  A["Cámara, galería o captura manual"] --> B["Lectura y borrador por sesión"]
  B --> C{"Filas seleccionadas válidas"}
  C -->|Revisar| B
  C -->|Guardar| D["Cola durable del dispositivo"]
  D -->|Con conexión y permiso| E["Comando StockIncreased"]
  E -->|Saldo y recibo confirmados| F["Existencia oficial y recibo"]
  E -->|Red o respuesta incierta| D
  E -->|Conflicto de negocio| G["Requiere atención con contexto"]
```

La PWA actual ya permite guardar capturas para reintento y emite `StockIncreased`. La trazabilidad durable de las fotos de etiqueta, la sesión de trabajo y la ubicación física se especifica como fase posterior. [Captura](../claremmscan/app.js), [cola actual](../claremmscan/supabase-sync.js#L1290), [modelo de trazabilidad](DATA_CONSISTENCY.md).

## Inventario y ficha

1. Abrir Todos con una muestra acotada de fichas. Buscar por estilo, color, marca o línea. En Solo estilo, respetar las claves exactas con ceros y el tratamiento literal de códigos como `4E0`.
2. Con 0, 00 o 000, pedir completar el estilo sin consultar red. Consultas previas válidas pueden salir de memoria. Consultas nuevas muestran carga sin perder lo escrito. El último criterio gana si se cambia durante la búsqueda.
3. Abrir la ficha compartida. Elegir corrida y ver talla, cantidad y total correspondiente por sucursal. La talla fronteriza aparece una vez dentro del orden establecido. Mostrar explícitamente la sucursal a la que pertenece cada total.
4. Editar con permiso. La ficha muestra alcance del cambio. En precio positivo o imagen existente, confirmar previo y nuevo, ficha o grupo de corridas afectado y motivo cuando lo exige el contrato. Si el dato cambió mientras se editaba, mostrar el nuevo estado antes de reintentar.
5. Desde la ficha, abrir movimientos, revisión, foto ampliada, duplicación autorizada o preparación de etiquetas. Al regresar, restaurar consulta, filtros y foco.

La paridad se verifica con COS901 y sus tres corridas, 059601 con la media talla final vigente, colores compuestos en orden correcto y la búsqueda `000034` entre más de 50 mil fichas. [Búsqueda actual](../claremmscan/inventory-search.js), [ficha actual](../claremmscan/branch-stock.js), [corridas](CORRIDAS.md).

## Revisión de catálogo

1. Entrar a Catálogo dentro de Revisión y filtrar por sucursal, motivo, estado u origen.
2. Abrir la ficha compartida con señal de motivo. Comparar evidencia frente a catálogo para precio heredado, precio cero, tipo inferido o discrepancia de material.
3. Confirmar el dato, conservarlo o apartar el caso con motivo. Registrar decisión y actor. Una corrección pendiente de servidor conserva el caso visible.
4. Exportar el filtro actual y permitir volver al último caso sin editar nuevamente.

Las lecturas OCR de una sesión viven en `Lecturas`, mientras los casos sobre fichas oficiales viven en `Catálogo`. [Revisión actual](../claremmscan/review-queue.js).

## Movimientos, ajuste e importación por sucursal

1. Elegir sucursal y modo. Captura individual, alta de talla e importación reutilizan selección de ficha. Mostrar cantidad actual, ajuste solicitado, cantidad esperada y motivo.
2. En archivo, hacer vista previa, identificar duplicados, clasificar filas conocidas, desconocidas, ambiguas y bloqueadas. Conservar descarga de desconocidos y alta expresamente autorizada por fila cuando proceda.
3. Confirmar sucursal, modo, filas autorizadas y lote. En JUÁREZ bloquear la carga masiva del agente y toda disminución. La corrección individual conserva las entradas permitidas. En Nuevo León distinguir establecer de sumar. Una celda vacía deja la talla fuera del lote.
4. Registrar o recuperar un recibo con filas procesadas, protegidas, omitidas y errores. Ante interrupción, retomar el mismo lote con su huella. Antes de reintentar, indicar qué se confirmó.
5. Mostrar historial filtrado por sucursal, fecha, variante, lote y actor. Seguir el movimiento hasta la evidencia cuando exista.

[Vista de carga](../claremmscan/branch-stock.js), [contrato agente](../claremmscan/api/v1.js), [reglas vigentes](REGLAS.md).

## Etiquetas en lote

1. Elegir un corte, sesión o archivo aprobado y mostrar procedencia y fecha. Mantener el orden de impresión acordado y evitar sumar dos veces la misma partida.
2. Presentar estilo, color, acabado, corrida, talla y número de etiquetas. Conservar el formato de lotes que ya acepta el equipo. Para el flujo Juárez de impresión, usar `Importacion_AIO` con el orden de encabezados aprobado, columnas 10.0–31.0 en 0.5 y Total Existencia. Los formatos de alta del agente se validan con su plantilla específica.
3. Las tallas fuera del rango de impresión y los estilos pendientes de confirmar se apartan con explicación y referencia a su posición. Ninguna fila apartada pasa a impresión automática.
4. Previsualizar y generar el lote. Registrar cuál se generó, qué se imprimió cuando se confirme, y qué se reimprimió. Imprimir y actualizar existencias son operaciones separadas.

[Plantilla y exportación AIO](../CLAREMM%20Zapateria/backend/server.js#L631), [preparación del agente](../claremmscan/scripts/preparar-lote-saz.mjs).

## Integración SAZ

1. Seleccionar empresa, sucursal, archivo y tipo de entrada. Un corte de existencia, un catálogo registrado, una preparación AIO o una lista de etiquetas tienen propósitos distintos.
2. Validar formato, huella, totales, cantidades, coincidencia por estilo/color/talla, presentación y corrida. Separar **alta**, **solo existencia**, **ya cubierto** y **verificar**. Conservar la evidencia por fila.
3. Los amarillos de alta deben traer corrida confirmada y campos obligatorios para el agente. Los verdes de existencia se preparan con la ficha y talla registrada. Apartar correcciones pendientes y saldos ambiguos.
4. Aplicar únicamente la operación confirmada. La evidencia de una alta registrada confirma catálogo. La existencia en SAZ requiere corte o confirmación de stock por talla. Un lote preparado tiene estado propio antes de entregarse al agente.
5. Registrar recibo y verificar con la misma huella y distribución por talla. Mantener descargas, estados y códigos del agente compatibles con los consumidores actuales.

[Conciliación actual](../claremmscan/saz-reconcile-ui.js), [planeador de corridas](../claremmscan/lib/saz-run-worklist.js), [cobertura](../claremmscan/lib/saz-catalog-coverage.js).

## Reportes y ajustes

| Acción | Criterio operativo |
| --- | --- |
| Generar reporte | Mostrar alcance, filtros, hora y fuente. Indicar la diferencia entre existencia oficial, pendiente local y diferencia SAZ. |
| Descargar o compartir | Usar el contrato de exportación correspondiente. Presentar nombre, versión, conteo y fecha de la salida. |
| Administrar empresa o sucursal | Mostrar permisos efectivos, registros activos y restricciones. El diseño de roles nuevos se aprueba antes del piloto. |
| Cambiar de usuario o dispositivo | Limpiar datos del contexto anterior en pantalla, preservar su cola bajo control y recuperar sesión sin cruzar borradores. |
| Configurar sesión o ubicación | Codear ubicaciones de la sucursal y guardar el contexto al iniciar una captura o lote. |

[Mapa de módulos](INFORMATION_ARCHITECTURE.md) · [Componentes](DESIGN_SYSTEM.md) · [Plan](REDESIGN_ROADMAP.md)
