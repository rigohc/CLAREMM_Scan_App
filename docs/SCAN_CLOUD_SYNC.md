# Sincronización de capturas de Rastro

La Fase 4.1 clasifica el cambio como sincronización, catálogo de consulta y existencias. IndexedDB sigue siendo el almacenamiento operativo. PostgreSQL conserva el respaldo compartido y el recibo de `StockIncreased` sigue siendo la confirmación de stock. El modo nube se habilita solo con el piloto de loopback.

## Auditoría de partida

La Fase 4 ya distinguía UUID de sesión, foto, captura y evento. Separaba el JPEG de los registros en IndexedDB y cotejaba estilo, color y talla mediante el repositorio de Inventario. El RPC de stock ya protegía Juárez y bloqueaba reintentos por evento. La tabla privada de recibos guardaba la referencia de sesión y foto, aunque las otras entidades y sus revisiones solo podían abrirse en el dispositivo original. La ficha y el historial de movimientos ya tenían sus propias consultas de existencias. La nueva ruta agrega trazabilidad a esas consultas.

| Entidad | Representación |
| --- | --- |
| Sesión y ubicación | `rastro_scan_sessions` conserva UUID, empresa, sucursal, autor, estado y ubicación actual. Cada foto o captura conserva la ubicación que tenía al registrarse |
| Foto y aclaración | `rastro_scan_photos` registra la huella, ruta privada, tamaño, estado de respaldo y procedencia. Los UUID de aclaración se enlazan en la captura |
| Caja y revisión | `rastro_scan_captures` representa una caja por foto y ordinal, o un conteo manual. Guarda lectura original, lectura corregida, candidata, versión, estado y referencias |
| Auditoría de correcciones | `rastro_scan_audit` registra el actor, momento oficial, versión, acción y datos antes y después. Un lote offline conserva las validaciones intermedias declaradas por el dispositivo |
| Movimiento | `rastro_confirm_scan_internal` reutiliza el incremento existente, con recibo único, negocio vigente y validación de corrida. `rastro_scan_commit` bloquea la caja y conserva el recibo en la misma transacción |

El servidor asigna autor y marcas oficiales de recepción. Los tiempos locales conservan procedencia. El operador original administra su sesión. Usuarios con permiso de operación en la empresa pueden revisar sus cajas, adjuntar aclaraciones y confirmar. El modelo actual asigna membresía por empresa. La sucursal debe pertenecer a esa empresa y estar activa. Una futura asignación de acceso por sucursal podrá limitar esos permisos sin cambiar identificadores.

## Protocolo

```mermaid
stateDiagram-v2
    [*] --> Local
    Local --> Reservada : Guardar sesión y metadatos
    Reservada --> Respaldada : JPEG emitido y verificado
    Local --> Sincronizada : Captura manual mediante CAS
    Respaldada --> Sincronizada : Guardar caja o aclaración
    Sincronizada --> Conflicto : Cambió la versión base
    Conflicto --> Sincronizada : Adoptar servidor o revisar cambios
    Sincronizada --> Confirmada : StockIncreased y recibo en una transacción
    Reservada --> Error_recuperable : Respaldo interrumpido
    Error_recuperable --> Respaldada : Verificar archivo o reintentar
    Confirmada --> [*]
```

1. Cada operación guarda primero los cambios en IndexedDB. El sincronizador recorre sesiones, fotos y cajas y publica solo los documentos modificados de cada fase. Conserva el UUID, captura local, resolución humana y marca que sirve de base para la siguiente versión.
2. El RPC `rastro_scan_save` verifica membresía y sucursal, toma el bloqueo de la entidad y compara la versión base. El mismo documento aceptado se puede repetir aunque haya cambiado la versión. La versión queda disponible para restauración desde otro dispositivo. Una confirmación en espera que se encuentre con una revisión distinta se bloquea como conflicto y requiere otra decisión humana.
3. La revisión puede sincronizarse antes del JPEG. La confirmación de una caja fotografiada requiere respaldo tanto de la foto principal como de las aclaraciones. El servidor bloquea la caja, comprueba la versión y guarda un solo movimiento. Una respuesta tardía o perdida se recupera con el mismo UUID y recibo.
4. El cliente obtiene páginas autorizadas por empresa y aplica los cambios sin pisar un borrador distinto. La restauración funciona al abrir el espacio local, al reconectar, en el refresco periódico de 20 segundos o con **Sincronizar**. En un conflicto se conserva la propuesta local y se puede cargar la versión remota o volver a validar los cambios sobre ella.
5. Si aparece en otro dispositivo una foto idéntica con otro UUID, se conserva el intento local como evidencia de conflicto y se carga el registro canónico. La foto duplicada queda fuera de la confirmación. Las fotografías parecidas conservan su propia revisión.
6. Los eventos pendientes sobreviven a recarga y cierre de la PWA. Al volver a conectar se valida la cuenta. Un permiso revocado produce un rechazo del RPC y evita respaldos, confirmaciones y nuevas URLs firmadas.

La recuperación preserva secuencia y ordinal. Si dos dispositivos con la misma cuenta capturan sin red en la misma sesión y eligen la misma secuencia, cada valor local se conserva. Se desempata con recepción oficial y UUID. Un empate entre dispositivos carece de un orden físico global verificable. Para una caminata que requiera orden físico estricto se registra con un solo dispositivo por sesión.

## Límite de la primera implementación

La restauración obtiene páginas de 100 por entidad y el cliente conserva los metadatos permitidos en IndexedDB. El binario recuperado se abre bajo demanda. En un piloto con alta concurrencia conviene medir deltas por versión o un cursor de cambios. Las URLs se emiten solo cuando hacen falta. El esquema conserva versiones y evita ediciones directas de las tablas por parte del cliente.
