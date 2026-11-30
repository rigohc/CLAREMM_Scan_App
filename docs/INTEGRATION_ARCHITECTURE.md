# Arquitectura de integraciones de Rastro

`integrationService` selecciona un adaptador por identificador y consulta sus capacidades. Un adaptador prepara filas canónicas desde un archivo autorizado y transforma los resultados al formato del proveedor. `operationsService` persiste el lote y sus líneas, y devuelve el objeto cotejado. Solamente la operación de existencias llama al comando transaccional de saldo.

```mermaid
flowchart LR
    SAZ[Reporte SAZ] --> Adapter[Adaptador de archivos]
    Future[Otro proveedor] -.-> Adapter
    Adapter --> Canonical[Identidad y talla canónicas]
    Canonical --> Core[Servicio de operaciones]
    Core --> Snapshot[Corte y discrepancias]
    Snapshot --> Review[Revisión]
    Review --> Export[Archivos preparados]
```

| Identificador | Regla |
| --- | --- |
| Estilo de origen | Se conserva como texto, incluidos ceros y guiones originales. La coincidencia usa la clave compacta. |
| Color | Los alias autorizados son exactos y preservan el orden. |
| Talla | `21`, `21.0` y `21,00` se cotejan como `21.0`. Los medios números permanecen. |
| Corrida | Regla de talla por ficha. Conserva inicio, fin e incremento y admite relaciones por estilo. |
| SKU | Falta un campo maestro validado. Un SKU sin otra identidad se envía a revisión. Con ficha corroborada puede quedar como referencia de origen. |
| Código de barras comercial | Comparación exacta. Un código compartido requiere identidad corroborada o revisión. Se conservan ceros iniciales. |
| Código físico Rastro | Referencia de unidad de Etiquetas vinculada a un recibo. |
| UUID de ficha y variante | Identidad interna de las tablas relacionales. El UUID de variante conserva su talla histórica equivalente. |
| Referencia SAZ | El registro existente aporta `lookup_key` y UUID de ficha. Los identificadores del archivo se conservan como evidencia del corte. El adaptador carece de una fuente que autorice nuevos vínculos desde códigos externos. |
| `source_id` | Procedencia del registro de catálogo. |

Cada lote identifica empresa, sucursal, actor, fuente, huella del archivo, resultado y hora oficial. Un corte conserva también el horario declarado por el operador. El historial distingue la fecha de negocio de la hora en que se consultó Rastro. Los errores de filas quedan disponibles en la vista y en un CSV de incidencias. Los errores de red se pueden recuperar con el mismo identificador sin volver a confirmar un saldo.

El adaptador SAZ ofrece archivos y consulta de registro. Un segundo proveedor podrá reutilizar los contratos de importación y reporte cuando exista una regla aprobada de identidad, alcance y autoridad de su saldo. La restricción SQL del piloto admite SAZ como único proveedor real.
