# Seguridad de la galería 10.3

| Rol | Derivados de sus fichas | Original | Edición |
|---|---|---|---|
| Administrador o editor de empresa activa | Sí | Sí | Sí |
| Operador o lector de empresa activa | Sí | Acceso denegado | Acceso denegado |
| Membresía limitada a sucursal | Según el acceso histórico de su vista | Acceso denegado para el nuevo bucket | Acceso denegado |
| Otra empresa, sesión revocada o anónimo | Acceso denegado | Acceso denegado | Acceso denegado |

Las reglas reproducen los alcances de catálogo vigentes. Una sucursal seleccionada se valida para el evento; la galería sigue siendo un atributo de la ficha empresarial. Las lecturas de medios usan RLS de Storage y comprobación explícita de empresa, producto activo, estado de foto y referencia exacta. Las URLs se firman y se conservan en memoria. Un enlace emitido permanece utilizable hasta su vencimiento. El frontend evita firmar nuevos enlaces tras una revocación. [Control de acceso de Storage](https://supabase.com/docs/guides/storage/security/access-control)

La ruta se deriva dos veces, en el verificador y en PostgreSQL. La función del proyecto Vercel verifica la sesión y el permiso antes de descargar los objetos de la misma empresa. Comprueba firma MIME, SHA-256 y peso real. En JPEG, PNG y WebP comprueba dimensiones estructurales y contempla el intercambio de ejes por EXIF en el maestro JPEG. En contenedores auxiliares comprueba firma y aplica límites a las dimensiones reportadas por el decodificador del navegador. Los derivados siempre son JPEG, WebP o PNG. El bucket histórico mantiene el máximo de 102 400 bytes. El servidor recibe metadatos compactos; las imágenes se suben directamente a Storage y se verifican secuencialmente. [Límites de Vercel Functions](https://vercel.com/docs/functions/limitations)

El RPC de escritura solo está disponible para `service_role` y comprueba actor, rol, sucursal, identidad, revisión, metadatos de objetos y propietario. La clave de servicio queda en el servidor. El original conserva metadatos privados conforme a su propósito de maestro. Nunca se renderiza en el inventario o visor. Los derivados vuelven a codificarse en canvas. Las rutas con huella permiten conservar versiones anteriores. No se deduplican archivos entre empresas.

La prueba de Storage comprueba lectura firmada, originales privados, aislamiento entre empresas y sucursales, separación de operadores y lectores, una revocación, referencia manipulada y tipo declarado inconsistente con los bytes. Una URL firmada tiene la misma vigencia independiente de la sesión que ya tenía la aplicación. [Entrega de objetos firmados](https://supabase.com/docs/guides/storage/serving/downloads)
