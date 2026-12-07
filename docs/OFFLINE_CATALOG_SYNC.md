# Sincronización offline de catálogo

La bandeja **Cambios pendientes** está en Inventario. Después de confirmar el alcance, Rastro persiste la intención en `rastro-catalog-outbox`, una base IndexedDB independiente de los borradores del escáner. Las claves combinan empresa, usuario y Event ID. Cada fila conserva fecha, sucursal de origen, producto y fichas afectadas, valor anterior y propuesto, revisiones, intentos y estado. Para una foto se guardan como Blob el original, las variantes preparadas y el PNG de exportación. El formulario muestra el estado pendiente una vez confirmada la transacción de IndexedDB. Si el dispositivo rechaza la escritura, el formulario informa que no pudo conservar el cambio.

| Situación | Resultado |
|---|---|
| Foto o precio confirmados en el formulario y se interrumpe la conexión | Se conserva el cambio en este dispositivo. La bandeja muestra la foto local si está disponible. |
| El servidor recibió el cambio y se perdió la respuesta | Al pulsar **Enviar**, el cliente comprueba el recibo anterior usando el mismo Event ID, empresa y actor. |
| El cambio aún no llegó | Se reenvía la misma intención. El RPC valida el conjunto de fichas, revisiones y permisos al aplicar. |
| Cambió el catálogo o se revocó el acceso | La intención queda en **Requiere revisión** y ofrece abrir la ficha. |
| Hay recibo válido | Se retira la intención y la copia local de sus archivos. El catálogo consulta la ficha actualizada. |

`PriceConfirmed` mantiene su alcance de estilo compacto y corrida. `ImageAttached` conserva el alcance histórico de la captura directa. `CatalogProductUpdated` conserva las reglas de corrección de estilo y campos. Ninguno cambia existencias. Un índice independiente permite listar únicamente la cuenta y empresa activas. Reanudar una intención requiere una sesión vigente y una acción explícita en la bandeja. Ello evita aplicar un precio de corrida al reconectar mientras el operador revisa otras fichas.

Para preparar una edición hace falta un alcance conocido. Sin conexión se puede continuar desde una ficha o un editor cargado previamente. Una consulta inédita de alcance puede esperar a la reconexión. Las corridas propuestas y capturas de inventario continúan en el almacén vigente del escáner. Los cambios de catálogo se pueden reintentar desde la aplicación abierta. La sincronización en segundo plano queda pendiente.

El recorrido de Chrome cubre un guardado offline, almacén reabierto, aislamiento por organización y actor, respuesta perdida, recibo único, conflicto y manejo del Blob en IndexedDB. El RPC de producción ya tiene control de idempotencia y RLS. Las pruebas que escriben usan únicamente datos sintéticos.
