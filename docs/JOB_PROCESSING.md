# Procesamiento durable

```mermaid
stateDiagram-v2
    [*] --> Pendiente
    Pendiente --> En_ejecución
    Pendiente --> Cancelado
    En_ejecución --> Completado
    En_ejecución --> Fallido
    En_ejecución --> Requiere_revisión
    En_ejecución --> Pendiente
```

El navegador encola la validación, confirmación o informe por UUID y huella. La misma solicitud devuelve su estado original. El navegador consulta el estado y puede recargar sin cancelar una ejecución. La pantalla informa filas de entrada, intento y resultados reales.

Un proceso Node con conexión PostgreSQL y rol dedicado reclama mediante `FOR UPDATE SKIP LOCKED`. Tiene cinco minutos desde la reclamación para iniciar con el UUID de arrendamiento. Una vez iniciada, la transacción bloquea la fila hasta su cierre, incluso si caduca la reclamación. El procesador valida empresa y autorización, recupera el actor y registra operación, recibo y estado en esa misma transacción. La sesión del trabajador admite hasta ocho minutos de ejecución por consulta y ocho segundos para adquirir un bloqueo. La solicitud HTTP de encolado tiene su propio límite de proxy. [PostgreSQL 17 y bloqueos de fila](https://www.postgresql.org/docs/17/sql-select.html#SQL-FOR-UPDATE-SHARE)

Una interrupción antes de confirmar revierte la ejecución. Al vencer el arrendamiento otro proceso puede reclamar el trabajo, y el arrendamiento anterior pierde validez. Un conflicto de saldo requiere revisión. Los errores transitorios de bloqueo, cancelación o interbloqueo esperan su próximo intento y se limitan a tres. La cancelación aplica a trabajos pendientes. El stock de un lote conserva atomicidad completa.

Los reportes capturan hasta 50 000 filas en un snapshot y se leen por cursor. Un reporte fuera del límite se envía a revisión. El archivo de entrada se retira de la cola al terminar, y se preservan lote, recibo y auditoría. Antes del despliegue debe definirse y ensayarse la retención de snapshots.
