# Operaciones masivas de catálogo

## Importar Excel o CSV

En **Inventario → Importar catálogo**, elige la operación y descarga su plantilla. Hay plantillas para crear, actualizar datos, fijar precios, incorporar variantes y asignar ubicaciones. Las primeras filas son datos de catálogo. Formatea las columnas Estilo y Código de barras como texto para conservar los ceros iniciales. Usa el ID de ficha si el estilo y color corresponden a varias presentaciones.

Genera la **Vista previa**. Las filas aparecen como Nueva, Actualización, Sin cambios, Conflicto, Error o Requiere revisión. Los campos comerciales vacíos se omiten. Las columnas ajenas a la plantilla, incluidas las cantidades de inventario, impiden preparar la carga. Los resultados indican los cambios confirmados y los guardados para sincronización.

- **Crear** agrega fichas y las variantes indicadas en cero. Se valida nuevamente la identidad y el código de barras en Supabase.
- **Precio** consulta las presentaciones activas del mismo estilo y corrida. La vista previa incluye los valores anteriores y nuevos de todo ese alcance. Si dos filas proponen precios distintos para la misma corrida, quedan en conflicto.
- **Variantes** utiliza `ProductSizeAdded` y conserva los saldos. **Ubicaciones** usa `ProductLocationAssigned` y la sucursal de operación. El servidor verifica cada permiso y revisión.
- **Descargar incidencias** genera un Excel con el motivo por fila. Quita las columnas Estado y Motivo al reimportarlo como plantilla.

Desde **Inventario → Editar selección** puedes aplicar el mismo cambio a las fichas elegidas. Una aplicación de campos comerciales se confirma como grupo con revisiones optimistas. Los precios se confirman por grupos de corrida. Cada comando conserva su identificador y recibo, incluidos los reintentos desde Cambios pendientes.

## Referencias y baja lógica

**Referencias de catálogo** distingue las opciones globales y los valores de empresa. Compara espacios, acentos y mayúsculas. Las corridas y ubicaciones usan sus maestros actuales. Una ubicación desactivada conserva sus asignaciones consultables. Para desactivar una corrida que sigue vinculada, reasigna primero las fichas correspondientes.

**Desactivar presentación** requiere motivo y bloquea saldos positivos o lecturas pendientes en la nube. Conserva fotos, variantes, movimientos y referencias SAZ. **Productos inactivos** permite buscar por estilo y reactivar con permiso de catálogo.

## Fotografías

**Exportar fotografías** admite la selección, los filtros o el catálogo autorizado en ZIP sucesivos de tamaño acotado. Cada parte incluye `manifiesto.csv` con ID, estilo, color, corrida, nombre y estado de la imagen. Las imágenes para SAZ se comprueban como PNG de hasta 102400 bytes. Las principales usan el derivado de presentación cuando existe. La opción de faltantes genera un manifiesto de imágenes ausentes o incompatibles.

## Excel de revisión

El Centro de revisión exporta las lecturas visibles pendientes con Lectura ID, Sesión ID, sucursal y revisiones local y de nube. La reimportación actualiza las lecturas originales. El mismo archivo reimportado tras aplicar sus cambios aparece como Sin cambios. Las lecturas modificadas entretanto quedan para revisión. Las existencias se confirman después mediante el flujo habitual.
