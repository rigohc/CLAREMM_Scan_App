# Administración de catálogo en Rastro 10.3.2

## Operación

- **Inventario → Nuevo producto** abre el formulario de Calzado, Ropa, Accesorios u Otros. Estilo, color y marca son obligatorios. Las tallas iniciales son opcionales y se validan contra una corrida de la empresa. Para ropa, accesorios y otros se puede crear una corrida con tallas alfanuméricas desde el formulario.
- **Guardar borrador** conserva el formulario por cuenta, empresa y sucursal en IndexedDB. **Borradores de catálogo** permite retomarlo. Una intención confirmada puede quedar en **Cambios pendientes** hasta que se restablezcan la sesión y la conexión.
- El alta se audita como `CatalogProductUpserted`. Crea variantes con saldo cero. **Registrar entrada**, desde la ficha, es el flujo que emite `StockIncreased`.
- **Guardar y abrir galería** abre las acciones existentes de cámara, archivos y roles. Se puede asignar la primera ubicación al crear la ficha.
- **Ficha → Duplicar presentación** propone los datos comerciales y las tallas del origen. Modifica el estilo o el color y ajusta los campos que se conservarán. La referencia PNG es opcional y se permite para el mismo color. Las ubicaciones generales opcionales se limitan a la sucursal de operación. La nueva ficha recibe otro ID y saldo cero.
- **Inventario → cámara** lee un archivo o la cámara con el OCR del Escáner. Un lector físico también puede introducir el código en el campo dedicado. La búsqueda comprueba código de barras exacto, estilo exacto, marca y color, luego alternativas. Un precio diferente se presenta como sugerencia editable y pasa por la confirmación habitual.
- **Centro de revisión → Revisión de catálogo → Sin coincidencia** muestra estilo, color o presentación pendientes. Los usuarios autorizados pueden crear una ficha, seleccionar una candidata existente, corregir los datos y conservar la lectura en revisión. El Excel mantiene su ID y revisión.

La identidad sigue siendo estilo compacto y color canónico. El orden de los colores forma parte de la identidad. El costo de altas nuevas queda en almacenamiento privado y se consulta por un RPC limitado a administradores. La auditoría pública de catálogo conserva una versión sin costo.

## Instalación

| Versión | Archivo | SHA-256 |
|---|---|---|
| 20261210000001 | `claremmscan/supabase/rastro-catalog-management.sql` | `cf3c0d7cf4b517947bd588dc9e7316e2270facaa9a8d9fc1e87fa183bfe3fe6f` |
| 20261210000002 | `claremmscan/supabase/rastro-bulk-catalog.sql` | `0512f8d9165328e2b1a8b5c4cd44ae43ba63c9142fe151d1cc35ffb650eaf8c5` |

Primero verifica los contratos de las migraciones instaladas 20261209000001 y 20261209000002. Aplica los archivos pendientes de esta fase en orden y solamente con autorización expresa. El primer SQL instala altas, duplicación, estado lógico y costo protegido. El segundo añade edición múltiple, precios por alcance y administración de referencias.

Ambos SQL son transaccionales. Conservan las existencias, movimientos, recibos y archivos anteriores. Los RPC requieren un usuario autenticado, empresa autorizada y, para comandos de inventario físico y catálogo, sucursal autorizada. Las tablas privadas mantienen RLS y carecen de permisos directos para usuarios autenticados. Las claves de medios siguen en el servidor.

### Verificación y recuperación

1. Conserva un respaldo verificable de PostgreSQL y los objetos privados. Ensaya los dos SQL en una copia aislada y compara fichas, saldos por sucursal, referencias de fotos y movimientos.
2. Ejecuta `claremmscan/tests/rastro-catalog-management.sql` en la base sintética. La prueba revierte sus escrituras. Ejecuta también los contratos JS, la demo Chromium y la regresión de release de Rastro.
3. Si el despliegue web falla después de aplicar SQL, vuelve a promocionar el despliegue previo de Vercel. El esquema es compatible con la aplicación previa. Conserva los datos de catálogo y las intenciones locales. Ante un fallo de SQL, la transacción revierte y se verifica el estado antes de reintentar.

[Operaciones masivas de catálogo](BULK_CATALOG_OPERATIONS.md)
