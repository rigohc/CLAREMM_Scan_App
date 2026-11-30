# Carga masiva de existencias

1. Abre **Movimientos → Cargar existencias** y elige una sucursal activa. JUÁREZ conserva la entrada individual autorizada desde Escáner.
2. Elige Excel, CSV o JSON. Para un libro de Excel con varias hojas selecciona la hoja. La primera fila contiene encabezados.
3. Revisa la correspondencia de estilo, color, talla y cantidad. Una alternativa es el código de barras existente y unívoco. SKU y referencia externa se conservan como datos de origen.
4. Elige **Agregar cantidades** para SUM o **Establecer saldo objetivo** para SET. SUM requiere enteros positivos. SET admite un cero explícito. Las tallas omitidas conservan su saldo.
5. Valida. Las filas con talla fuera de la corrida, cantidad inválida, producto desconocido o catálogo ambiguo aparecen por separado. Las tallas equivalentes se consolidan por ficha. Si varias filas válidas apuntan a la misma talla se suman entre sí, tanto en SUM como en SET.
6. Revisa el saldo oficial, la cantidad de origen y el resultado propuesto. Puedes descargar el detalle completo o solo las incidencias.
7. Escribe el motivo y confirma el alcance. El servidor revisa permiso, identidad y saldo vigentes. Si cambian, prepara una vista previa nueva.
8. Abre el recibo y descarga su reporte. La carga de existencias respeta las fichas existentes. Los productos desconocidos se atienden en Catálogo o por la ruta autorizada de altas.

El trabajador del navegador lee, normaliza y construye archivos sin bloquear la pantalla. El límite de prueba es 24 MB de archivo y 50 000 registros normalizados por operación. La base valida tamaño, tipo de operación y permisos, y las páginas de detalle recuperan un máximo de 400 renglones por solicitud. La operación requiere conexión. Si se pierde la respuesta de la confirmación, la siguiente sesión del mismo operador y empresa puede recuperar el recibo con el mismo UUID y motivo. Una carga nueva usa un UUID nuevo y una vista previa nueva.
