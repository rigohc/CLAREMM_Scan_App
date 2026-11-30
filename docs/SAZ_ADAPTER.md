# Adaptador SAZ All-in-One

## Entrada y consulta

El operador selecciona la sucursal, el horario explícito del corte y una hoja del archivo. El lector compartido usa SheetJS y el adaptador reutiliza el parser existente de SAZ. Valida la tienda y las columnas entre Forro y Total. Una fila con negativos, decimales de cantidad, descuadre o referencia contradictoria se separa con motivo. Un descuadre bloquea el estilo y color completos, incluidas sus filas repetidas.

La consulta nativa usa `saz_product_registry` y `saz_registered_stock` para mostrar ficha, talla, referencia y cantidad registrada. Las fichas precargadas con saldo ausente también aparecen en el registro. Los saldos del registro y los de un archivo de corte se presentan con sus fuentes. Un corte jamás altera estos registros administrativos ni los niveles físicos.

## Archivos preparados

- **Fichas por preparar** usa las mismas funciones de formato, encabezados y elegibilidad que la PWA. Conserva las hojas de inventario y resumen. Se limita a JUÁREZ, excluye identidades ambiguas y conserva el orden, el estilo textual y las columnas de tallas del formato existente.
- **Por cargar** incluye solo diferencias positivas confirmadas como revisadas en el corte. Cada fila muestra talla, cantidades, referencia y UUID del corte para que el equipo pueda verificar antes de capturar. Es una hoja operativa. La importación automática requiere validar el contrato del producto externo.
- **CSV administrativo** incluye corte, huella, fuente y resultado por talla. Los CSV de incidencias conservan el motivo y las filas de origen.

El adaptador interactúa con reportes y archivos. La instalación carece de evidencia de una API remota SAZ, y el piloto solo usa la base relacional de Rastro. La PWA conserva las rutas autorizadas de precarga y corrección administrativa.

No se asigna el saldo de una talla a otra. Los estilos con corridas contiguas conservan sus presentaciones registradas. Si el reporte y el catálogo dejan dos fichas posibles, la talla queda como incidencia hasta resolver la identidad. El SKU de negocio y el código físico de Rastro tienen fuentes distintas.
