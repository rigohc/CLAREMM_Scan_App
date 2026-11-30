# Gestión de empresas

La autoridad de identidad es `organizations`. `organization_members` conserva los roles y el nuevo perfil privado marca las empresas administradas. El contexto lista solamente las membresías de la cuenta conectada. Al iniciar, Rastro usa una preferencia válida o una única empresa activa. Cuando hay varias sin una preferencia inequívoca, pide que se elija explícitamente. Un UUID de compatibilidad se puede configurar con `RASTRO_LEGACY_ORGANIZATION_ID`. La PWA histórica conserva su selección de CLAREMM.

Cada cambio de empresa cierra consultas y diálogos, invalida el contexto anterior y abre su almacenamiento de escáner por empresa y usuario. La preferencia predeterminada se persiste en el servidor. La pestaña puede conservar una selección explícita para la recarga. Una suspensión deshabilita el acceso operativo y deja visible el estado de la membresía.

Administración incluye perfil, sucursales, ubicaciones, personas, roles, invitaciones, políticas, plan, uso y enlaces de preparación. El cuarto, la zona y el estante se guardan por sucursal. La captura anterior sigue aceptando las ubicaciones históricas de texto. La moneda se aplica a precios de V2 y a nuevas instantáneas de etiquetas. Una conversión de precios vigentes requiere una regla aprobada.

Plataforma tiene su propia ruta. La consulta devuelve nombres de empresas, recuentos de membresías por rol y sucursales, cupos, consumo agregado, bytes de evidencia, estado de trabajos y códigos de error de las últimas 24 horas. La auditoría de plataforma registra cambios de estado. La administración de plataforma puede suspender y reabrir una empresa. Su rol es independiente de la membresía operativa.
