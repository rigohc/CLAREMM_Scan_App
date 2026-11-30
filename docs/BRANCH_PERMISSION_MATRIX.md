# Permisos por sucursal

| Operación | Administración empresarial | Edición u operación asignada | Consulta asignada | Plataforma |
| --- | --- | --- | --- | --- |
| Seleccionar organización y sucursales | Empresa activa | Sucursales asignadas activas | Sucursales asignadas activas | Según membresía independiente |
| Consultar catálogo base | Empresa | Proyección empresarial de estilo, color, precio, código y corridas | Misma proyección | — |
| Editar catálogo, fotos de ficha y usuarios | Administración. Edición empresarial modifica fichas | — | — | — |
| Consultar saldo y movimientos | Empresa | Sucursal asignada | Sucursal asignada. Movimientos sin referencia a evidencia | — |
| Capturar manualmente, reconocer, revisar y confirmar | Sucursal activa | Sucursal asignada | — | — |
| Reservar, subir, descargar y respaldar evidencia | Sucursal activa | Sucursal asignada y reglas de autor | — | — |
| Crear lote, imprimir, reimprimir y colocar etiquetas | Sucursal activa | Sucursal asignada | — | — |
| Importar y confirmar carga | Política y sucursal activa | Política y sucursal asignada | — | — |
| Preparar, consultar y revisar conciliación | Política SAZ y sucursal activa | Política SAZ y sucursal asignada para escritura | Consulta dentro de sucursal | — |
| Crear o descargar reporte y consultar trabajos propios | Sucursal activa | Sucursal asignada y actor | Sucursal asignada y actor | Indicadores agregados |
| Administrar perfiles, permisos y ubicaciones | Administración empresarial | — | — | Estados de empresa del rol separado |

El rol de las dos columnas asignadas necesita membresía y un identificador de sucursal activo ligado al mismo UUID de organización. Ausencia de sucursal en un RPC de operaciones solo se admite para una consulta empresarial. El cliente mantiene seleccionada una sucursal en las rutas operativas. Un operador asignado consulta catálogo base por estilo exacto con `ClaremmInventorySearch.plan` o por IDs desde Etiquetas. La proyección excluye descripciones históricas, stock y evidencias.

Las invitaciones nacen con una sucursal o con un alcance empresarial explícito. El administrador puede cambiar una membresía existente a varias sucursales en un paso auditado. Los comandos verifican autorización vigente. La cola revalida al iniciar y comparte el bloqueo de administración con los comandos de captura, revisión, confirmación y etiquetas.

Las pruebas de [aceptación](END_TO_END_ACCEPTANCE.md) recorren las acciones permitidas y rechazadas de dos empresas, incluyendo permisos cruzados, promoción de rol, descarga firmada, revocación y suspensión.
