# Conciliación de inventario

1. Abre **Integraciones → Nuevo corte**. Selecciona el Excel, la sucursal y la fecha y hora del reporte. La aplicación conserva el archivo como nombre y huella y registra por separado la hora oficial de cotejo.
2. Compara talla por talla. La columna Rastro es el saldo oficial durante el cotejo. La columna SAZ es el dato declarado por el reporte. Una talla vacía o ausente se muestra sin saldo externo confirmado. Un cero explícito conserva el cero.
3. Abre una diferencia para consultar la ficha, ver la fila original y revisar la acción propuesta. **Rastro mayor** sugiere verificar conteo y entradas posteriores al corte. **SAZ mayor** sugiere confirmar presencia física y movimientos previos. Un conflicto de identidad requiere cotejar la ficha antes de operar.
4. Registra una nota de revisión. El estado se conserva con el actor y la hora oficial. Descarga el control o las incidencias. El Excel **Por cargar** requiere revisión y contiene diferencias positivas por talla.
5. Si el equipo valida que hay que corregir existencias, genera una vista previa mediante la operación autorizada para esa sucursal. Los sitios, cantidades y motivos deben verificarse de nuevo. Para JUÁREZ se usa la entrada individual autorizada.

El corte guarda ambos lados de la comparación obtenidos en un mismo snapshot de Rastro. La fecha declarada puede ser anterior a la fecha de comparación. Una discrepancia puede representar operaciones en tránsito, un reporte parcial, un error de identidad o un conteo que requiere revisión. Se conserva la diferencia observada con su signo y el alcance de comparación. El corte y su revisión preservan existencias, movimientos y registros oficiales SAZ.
