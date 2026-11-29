# Evidencia privada del escáner

El bucket `rastro-scan-evidence` guarda JPEG de inventario. Las imágenes comerciales siguen en su bucket existente. El objeto de cada evidencia tiene una ruta creada por el servidor con la forma `empresa/sesión/foto.jpg`. IndexedDB conserva el JPEG adquirido localmente y almacena metadatos de las fotos recuperadas desde otro dispositivo.

| Operación | Permiso |
| --- | --- |
| Reservar ruta | RPC con sesión vigente, empresa autorizada, sucursal activa y control de autor |
| Cargar JPEG | Autor de la reserva. Storage limita a JPEG de 2 MB. Las políticas impiden escribir por fuera de una reserva y sobrescribir el objeto |
| Completar respaldo | Autor. PostgreSQL exige objeto registrado con MIME y longitud esperados y registra la hora oficial |
| Firmar lectura | Operador, editor o administrador de la empresa y sucursal. La foto en preparación es accesible solo al autor |
| Limpiar evidencia huérfana | Servicio autorizado. Las personas operadoras carecen de permiso para borrar objetos |

Cada foto mantiene el SHA-256 del archivo recibido y el SHA-256 del JPEG. El primero controla repetición exacta aun después de comprimir. Al descargar, el cliente verifica tipo, firma JPEG, longitud y SHA-256 del respaldo antes de presentar la evidencia. La confirmación server-side valida tamaño y MIME de Storage. El servidor almacena el SHA como un dato declarado del cliente. Un gateway que calcule el hash al recibir el binario permitiría certificar contenido frente a un cliente modificado.

Las URLs firmadas duran 90 segundos. Se solicitan bajo demanda y se guardan en memoria el tiempo necesario para abrir el archivo. El Service Worker cachea solo archivos estáticos y la app descarga evidencias con `no-store`. Una URL ya emitida conserva su vigencia hasta que expira. La revocación bloquea nuevas URLs.

La cuota por empresa es 256 MiB y 5 000 registros vivos por defecto. Una reserva sin verificar consume 2 MB de cuota hasta que el objeto reporta su tamaño real. La tabla de reglas privadas permite configurar cuota y antigüedad en un entorno autorizado. El dispositivo conserva los límites de Fase 4 para sus archivos locales. La limpieza local del piloto conserva las fotos cuyo respaldo aún está pendiente.

## Retención y limpieza

La elegibilidad inicial es de 30 días. El RPC `rastro_scan_orphans` exige rol de servicio, selecciona solo fotos de sesiones cerradas sin ninguna caja o aclaración vinculada y las marca retiradas bajo bloqueo. Una evidencia que permanece ligada a una revisión o movimiento se conserva. Los enlaces de aclaración son acumulativos y quedan en la auditoría. Se mantienen metadatos, huellas, historial y recibos.

El servicio elimina únicamente las rutas devueltas usando la API de Storage. Si se interrumpe, una segunda ejecución vuelve a devolver las rutas ya retiradas cuyo objeto aún existe. El piloto no programa un trabajo recurrente. Recuperar desde una copia de seguridad conserva los UUID. Antes de intervenir cuotas o retención se debe verificar el conjunto de evidencia ligada y el funcionamiento del dispositivo offline.

En Supabase local se probó subida sin reserva, MIME incorrecto, archivo con hash distinto, denegación entre empresas, expiración, reserva de cuota, retención de foto principal y aclaración, exclusión de la foto retirada y limpieza repetible tras perder respuesta.
