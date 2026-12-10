# Migración de inventario físico 10.3.1

| Dato | Valor |
|---|---|
| Versión | `20261209000002` |
| Archivo | [rastro-physical-inventory.sql](../claremmscan/supabase/rastro-physical-inventory.sql) |
| SHA-256 | `6387f932336499cf6664aa12fa75707ad265247e7c95f30f511b186d5c7792d9` |
| Dependencias | Esquema relacional, catálogo y corridas dinámicas, maestro `rastro_private.locations`, alcance por sucursal, recibos de escáner y contrato de stock. La rama también contiene la migración independiente de medios `20261209000001`. |
| Impacto del DDL | Agrega tabla de asignaciones y recibos, índices de consultas, RPC y política de lectura de ubicaciones. Instala un trigger para confirmaciones futuras. |
| Permisos | Lectura por sucursal autorizada y alta por RPC con alcance de operador. Cambiar la corrida requiere administrador o editor sin restricción a una sucursal. Los roles de cliente carecen de acceso de escritura directa. |

La instalación no actualiza los saldos, corridas ni ubicaciones existentes. Las confirmaciones futuras del escáner consultan el cuarto y estante de la evidencia registrada. Si ambos existen, usan el maestro de ubicaciones y agregan una asignación por talla en la sucursal confirmada. Las sesiones previas se consultan en **Ubicaciones históricas de captura** en la medida en que sus recibos tengan ubicación. Una lectura sin cuarto y estante conserva su historial y no se transforma automáticamente en una asignación.

La búsqueda conserva `ClaremmInventorySearch.plan`. Los filtros de ubicación se aplican en la consulta paginada mediante una relación indexada. Al mostrar la columna solo se piden hasta dos asignaciones por ficha visible de la página. La exportación general de ubicaciones usa paginación por ID en la sucursal activa y genera un CSV independiente. Los formatos de SAZ conservan sus columnas.

## Ensayo y verificación

```sh
RASTRO_TEST_DEPS=/ruta/deps RASTRO_SUPABASE_STATUS_FILE=/ruta/local.env \
  node claremmscan/tests/rastro-physical-http.mjs
RASTRO_PHYSICAL_BROWSER=1 node claremmscan/tests/rastro-v2.js entregables/rastro-fase-10-3-1
```

Las pruebas usan empresas, usuarios, estantes y saldos sintéticos. Antes de instalar en producción, registrar muestras y totales de existencias, ubicaciones maestras y recibos históricos. Aplicar solo las migraciones autorizadas tras cotejar sus huellas y el manifiesto de Supabase. Verificar que la instalación preserve esas referencias y observar la aplicación con lecturas de solo consulta.

Si falla el DDL, la transacción revierte. Si falla la aplicación, repromover la versión anterior y conservar las asignaciones, movimientos y recibos. Una reversión de interfaz no requiere borrar tablas. Si se requiere pausar la proyección automática de capturas futuras, hacerlo mediante un cambio aprobado al trigger y mantener las filas ya registradas. Los comandos que ya tengan recibo siguen siendo recuperables por Event ID.
