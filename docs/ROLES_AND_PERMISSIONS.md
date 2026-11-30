# Roles y permisos

| Acción | Administración de empresa | Edición | Operación | Consulta general | Una sucursal | Plataforma |
| --- | --- | --- | --- | --- | --- | --- |
| Catálogo empresarial | Consulta y comando | Consulta y comando | Consulta | Consulta | Proyección de existencia propia | — |
| Captura, revisión y confirmación cloud | Sí | Sí | Sí | — | — | — |
| Carga SUM y conciliación habilitada | Sí | Sí | Sí | — | — | — |
| Impresión y reimpresión | Sí | Sí | Sí | — | — | — |
| Reporte de existencia congelado | Sí | Sí | Sí | Sí | Sucursal asignada | — |
| Usuarios, invitaciones, sucursales y políticas | Sí | — | — | — | — | — |
| Auditoría empresarial | Sí | — | — | — | — | — |
| Metadatos y estado de plataforma | Solo con rol separado | — | — | — | — | Consulta. Cambios con rol administrador. |

En el piloto, una asignación a sucursal retira el alcance empresarial aunque conserve un nombre de rol anterior. El acceso operativo de Escáner, Etiquetas y Operaciones por sucursal necesita migrar y verificar sus dependencias antes de habilitarse. La cuenta puede consultar existencias y preparar un reporte de su sucursal. RLS y las RPC vuelven a consultar la membresía. Las políticas sobre Storage requieren el mismo alcance que el registro.

El administrador de empresa puede invitar y modificar a otros miembros y su alcance. La propia membresía queda protegida frente al autodescenso y la administración de alcance por sucursal está deshabilitada. La cola usa una cuenta sin acceso directo a las tablas y con ejecución limitada a reclamar y ejecutar trabajos. La plataforma carece de permisos implícitos sobre archivos, inventario y miembros identificables.
