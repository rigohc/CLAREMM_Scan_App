# Migración de fotografía de producto 10.3

| Dato | Valor |
|---|---|
| Versión | `20261209000001` |
| Archivo | [rastro-product-media.sql](../claremmscan/supabase/rastro-product-media.sql) |
| SHA-256 | `9ab13ca6bfcdd57ca49143508f5de55b611f8100bd4ab0fc00a2fb3e8ee3d168` |
| Dependencias | Esquema relacional, catálogo y eventos de Rastro, identidad de ropa y Storage privado de SAZ |
| Nuevos objetos | Bucket privado `product-media`, tres tablas privadas, índice parcial de Base y posición, RPC de lectura, recibo y comando |
| Políticas | Lectura y alta de derivados y maestros por empresa, restricciones de escritura y retiro para la nueva ruta de SAZ |
| Impacto de la instalación | DDL transaccional. No reconstruye catálogo, saldos ni imágenes históricas. |

## Ensayo

La prueba de integración usa PostgreSQL y Storage de un Supabase local desechable, dos empresas sintéticas, usuarios con roles y productos coincidentes de calzado y ropa. El entorno local aplica la migración nueva con el mismo manifiesto que utiliza CI. El ensayo comprueba la ruta histórica de SAZ antes y después del DDL y el saldo de calzado durante las operaciones. También comprueba la verificación de archivos, la revocación y los recibos.

```sh
RASTRO_TEST_DEPS=/ruta/deps RASTRO_SUPABASE_STATUS_FILE=/ruta/local.env \
  node claremmscan/tests/rastro-product-media-http.mjs
```

## Publicación y recuperación

1. Confirmar autorización para el esquema y Storage de producción y revisar CI. Verificar que las variables privadas que usa la función Vercel ya estén disponibles en el proyecto.
2. Registrar el conteo de productos activos e históricos con `imagen`, una muestra de referencias y los saldos observados. Guardar la huella SQL y la salida de la única migración versionada.
3. Ejecutar exclusivamente `20261209000001` y comprobar que ambos buckets sigan privados. Verificar que al aplicar DDL las referencias y los saldos coincidan con la lectura anterior.
4. Publicar Rastro. Comprobar lectura histórica, la demo, la galería y el manifiesto de release. Los ensayos de escritura se hacen en el entorno aislado.
5. Si falla el DDL, la transacción revierte. Si falla la UI publicada, repromover el despliegue anterior. Dejar recursos y objetos registrados para que reintentos y un despliegue posterior puedan recuperar el estado. Corregir referencias nuevas con una operación autorizada y su recibo. La migración no contiene eliminación de archivos. Después de usar la galería, no retirar el esquema ni eliminar objetos como parte de una reversión de aplicación.

Los objetos pendientes se pueden identificar por prefijo de empresa, ficha, UUID de foto y huella. Una limpieza futura necesita cruzar referencias activas y retiradas, recibos, referencias históricas y antigüedad de pendientes. La aplicación conserva estos objetos y no aplica una política de borrado automático.
