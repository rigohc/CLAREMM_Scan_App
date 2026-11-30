# Seguridad comercial

| Superficie | Control del piloto | Validación para lanzamiento |
| --- | --- | --- |
| RLS relacional | Se filtra membresía activa. Las cuentas de una sucursal quedan fuera del alcance general. Las tablas de stock verifican pertenencia coincidente de sucursal y variante. El DML bruto se cierra para la empresa administrada. | Auditar columnas y relaciones de escritores históricos antes de activar empresas existentes. |
| RPC | Las funciones nuevas fijan `search_path`. El esquema privado excluye a clientes, y los permisos públicos se enumeran. Los contratos anteriores reutilizados se delegan detrás de controles adicionales. | Probar la matriz mediante Auth, PostgREST, Storage y conexiones directas del trabajador. |
| Storage | El bucket privado conserva políticas por empresa y evidencia. Las cuentas revocadas pierden la capacidad de emitir URLs. | Verificar caducidad y tratamiento de fotografías descargadas. Las URLs emitidas permanecen portables hasta expirar. [Claves de firma de Supabase](https://supabase.com/docs/guides/storage/security/signing-keys) |
| Identidad y offline | El outbox IndexedDB se separa por actor y empresa. Una recarga SaaS offline necesita caché verificada reciente, identidad SDK coincidente y JWT local vigente. | Definir política de dispositivos compartidos, expiración y recuperación de borradores. Una revocación de red no borra archivos ya descargados. |
| OCR | Se conserva JWT, empresa y sucursal. El modo SaaS exige autenticación también al contrato histórico. `CLAREMM_OCR_REQUIRE_AUTH=1` permite prevalidar el cambio en ambos clientes. | Confirmar tokens de la PWA y de V2, fallback local, cupos y reglas de privacidad de proveedores antes de activar en producción. |
| Agente histórico | UUID inequívoco. Con modo SaaS exige `CLAREMM_AGENT_ORGANIZATION_ID`, y cada solicitud verifica que esa empresa quede fuera de la administración SaaS. | Rotar clave fuera de Git, registrar el uso por proxy y deshabilitar rutas históricas por cliente en la migración correspondiente. |
| Archivos y exportaciones | Formatos anteriores, tamaño acotado, normalización, huella, trabajo con autorización vigente y CSV protegido contra fórmulas. Los archivos del piloto son sintéticos. | Validar memoria en teléfonos, conexión variable, lotes de máxima carga y formatos legados. |
| Diagnóstico | OCR registra ID de correlación, estado y latencia bajo bandera. El trabajador registra ID de trabajo, fase, duración y código sanitizado. | Configurar destino, acceso, retención y alertas. Los logs de diagnóstico carecen de fotos, tokens y contraseñas. |

La administración de plataforma conserva acceso a metadatos y auditoría propia. En esta fase no existe impersonación ni un acceso excepcional automático de soporte.

## Auditoría de tablas y acceso

Se consultaron RLS, políticas y privilegios efectivos de las 31 tablas públicas instaladas, las 12 tablas privadas y `storage.buckets` y `storage.objects` en Supabase aislado.

| Tablas | Barrera verificada |
| --- | --- |
| `organizations`, `organization_members`, `branches`, `products`, `product_variants`, `inventory_levels`, `inventory_movements_relational`, `inventory_migration_runs` | RLS activa y membresía completa. Las políticas restrictivas cierran DML directo en empresas administradas. Las lecturas de sucursal usan RPC con alcance explícito. |
| `corridas`, `estilo_corridas`, `corrida_fuentes`, `corrida_import_issues`, `corrida_events`, `saz_product_registry`, `saz_registered_stock`, `saz_registration_batches` | RLS activa, alcance empresarial y DML restrictivo para empresas administradas. |
| `rastro_catalog_events`, `rastro_scan_sessions`, `rastro_scan_photos`, `rastro_scan_captures`, `rastro_scan_audit` y cinco tablas `rastro_label_*` | Lectura autenticada condicionada al alcance de la fase correspondiente. Escrituras por comandos. |
| `rastro_scan_receipts`, `rastro_scan_ocr_limits`, `rastro_scan_storage_rules`, `rastro_operation_batches`, `rastro_operation_lines` | RLS activa y acceso directo denegado a los tres roles comprobados. |
| Doce tablas `rastro_private.*` | Tabla y esquema privados por ACL. `anon`, `authenticated` y el trabajador carecen de acceso directo. Las RPC de empresa y plataforma aplican su propio alcance. |
| `storage.buckets`, `storage.objects` | RLS activa. Las propiedades efectivas dependen del bucket y de las políticas de cada objeto. Se verificó el rechazo de descarga firmada por una empresa vecina, un rol de plataforma, una cuenta limitada y una empresa suspendida. |

Los esquemas históricos de `inventory_items`, `branch_upload_batches` y espejos `sqlite_local_*` quedan sujetos a su revisión de instalación antes de cualquier activación con clientes existentes. La prueba local se centra en el inventario relacional, que es la fuente de saldo del piloto.
