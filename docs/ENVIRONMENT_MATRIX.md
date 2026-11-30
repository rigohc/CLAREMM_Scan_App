# Matriz de ambientes

| Ambiente | Supabase y Storage | OCR | Capacidades |
| --- | --- | --- | --- |
| Desarrollo | Proyecto CLI exclusivo. Buckets locales. Datos sintéticos | Proveedores simulados y credenciales vacías | Banderas loopback más permisos del servidor |
| Staging | Proyecto y buckets aislados. Datos sintéticos o copia autorizada | Claves y cuotas independientes, apagadas hasta autorización | Configuración nominativa por host, empresa y capacidad. Roles y políticas del servidor |
| Producción | Proyecto existente. Cambios y despliegue por procedimiento de liberación separado | Claves y cuotas productivas administradas fuera del repositorio | El endpoint de producción omite capacidades de staging y de loopback |
| Demo | Datos explícitos incluidos en la aplicación | Simulación local | Sin conexión a clientes, escritor ni integraciones remotas |

| Variables | Ubicación y alcance |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` o `SUPABASE_ANON_KEY` | Web. Configuración pública del proyecto propio |
| `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_MIGRATION_EMAIL`, `SUPABASE_MIGRATION_PASSWORD` | API histórica. Uso aislado y secretos de servidor |
| `CLAREMM_AGENT_API_KEY`, `CLAREMM_AGENT_ORGANIZATION_ID`, `RASTRO_LEGACY_ORGANIZATION_ID` | El primer valor es secreto. Los UUID acotan los contratos históricos |
| `RASTRO_ENVIRONMENT`, `RASTRO_STAGING_SUPABASE_HOST`, `RASTRO_STAGING_ORGANIZATIONS`, `RASTRO_STAGING_CAPABILITIES` | Endpoint público. Staging requiere HTTPS, host exacto, UUID de empresas administradas y capacidades `catalog`, `scan`, `labels` u `operations` explícitas. La lista limita el cliente; el servidor comprueba membresía, sucursal, rol, política y cuota |
| `CLAREMM_OCR_REQUIRE_AUTH`, `RASTRO_SAAS_ENABLED`, `RASTRO_DIAGNOSTICS` | Banderas de autenticación y diagnóstico del servidor. Validar ambos contratos de OCR |
| `GEMINI_API_KEY`, `GEMINI_VISION_MODEL`, `OPENAI_API_KEY`, `OPENAI_VISION_MODEL` | Proveedores OCR. Claves y presupuestos separados por entorno |
| `RASTRO_QUEUE_DATABASE_URL`, `RASTRO_QUEUE_ALLOW_REMOTE`, `RASTRO_QUEUE_CA_FILE`, `RASTRO_WORKER_ID`, `RASTRO_WORKER_HEALTH_FILE` | Secretos, TLS, identidad y salud del trabajador |
| `RASTRO_QUEUE_DEPS` | Ruta de dependencias para ensayo local fuera de la imagen |
| `RASTRO_LOCAL_SUPABASE_URL`, `RASTRO_LOCAL_SUPABASE_PUBLISHABLE_KEY`, `RASTRO_LOCAL_CATALOG_WRITES`, `RASTRO_LOCAL_INVENTORY_KEYS`, `RASTRO_LOCAL_SCAN_WRITES`, `RASTRO_LOCAL_SCAN_CLOUD`, `RASTRO_LOCAL_LABELS`, `RASTRO_LOCAL_OPERATIONS`, `RASTRO_LOCAL_TENANTS`, `RASTRO_PORT` | Servidor de pruebas de la PWA. Loopback obligatorio en ambas puntas |
| `RASTRO_SUPABASE_STATUS_FILE`, `RASTRO_TEST_DEPS`, `RASTRO_TEST_PG_DEPS`, `RASTRO_TEST_QUEUE_URL_FILE`, `RASTRO_CHROME` | Ejecución local de pruebas. Archivos efímeros y privados |
| `RASTRO_STAGING_RELEASE_ENABLED` | Entorno GitHub protegido. Permite empaquetar tras aprobación y pruebas |

Los ejemplos se encuentran en `claremmscan/.env.example` y `claremmscan/worker/.env.example`. Los archivos de configuración reales se guardan por ambiente fuera del repositorio. Mantener registros independientes de consumo, expiración y rotación.
