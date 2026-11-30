# Rastro

Rastro es la aplicación de inventario, captura y trazabilidad. CLAREMM es una empresa del piloto. La raíz abre la presentación comercial y la PWA usa un solo manifest y un solo worker.

| Ruta | Entrada |
| --- | --- |
| `/` | Sitio de Rastro |
| `/login` | Acceso de cuenta y confirmación de correo |
| `/app` | Dashboard, inventario, escáner, revisión, etiquetas, movimientos, integraciones, reportes y configuración |
| `/platform` | Administración de plataforma con rol autorizado |
| `/demo` | Datos sintéticos y recorridos sin cuenta ni proveedor OCR |
| `/v2/` | Compatibilidad temporal para enlaces anteriores |

## Instalación y pruebas locales

```sh
RASTRO_PORT=57974 node claremmscan/tests/rastro-v2.js --serve
node claremmscan/tests/rastro-cutover.mjs
RASTRO_CUTOVER_ACCEPTANCE=1 node claremmscan/tests/rastro-v2.js entregables/rastro-cutover/compatibilidad
```

Abre [la presentación local](http://127.0.0.1:57974/) o [la demo](http://127.0.0.1:57974/demo). El ensayo de la PWA usa loopback y un navegador Chromium. Para probar con una sesión real de laboratorio, instala el manifiesto en Supabase local y sigue la [matriz](../docs/PILOT_VALIDATION.md). Las variables `RASTRO_LOCAL_SUPABASE_*` del servidor de pruebas requieren un destino loopback.

El proyecto Vercel usa las reescrituras de [vercel.json](vercel.json). Configura las variables usando [.env.example](.env.example) y el gestor de secretos. La aplicación usa `SUPABASE_URL` y la clave publicable vía `/api/supabase-config`. Las capacidades piloto requieren el host y la organización explícitos más los indicadores de dependencias verificadas. Un canal OCR habilitado valida sesión, empresa, sucursal y admisión del servidor.

Instala Rastro desde el menú de tu navegador al abrir `/app`. El navegador conserva el shell para trabajo offline. Las capturas pendientes se excluyen del saldo oficial hasta recibir confirmación. Las capturas de versiones anteriores están disponibles para conciliación en **Configuración**, cuando la cuenta actual tenga pendientes en el dispositivo.

## Operación y datos

- La ficha usa el estilo compacto, color exacto, corridas y talla, con vista y saldo por sucursal. Los cambios de precio o foto protegidos requieren confirmación.
- El flujo de captura enlaza sesión, ubicación, lectura, evidencia y recibo. Administra lotes de etiquetas según el rol y verifica la colocación.
- Movimientos y reportes usan el inventario relacional. La conciliación compara un archivo SAZ por talla y conserva el saldo. Las cargas por archivo respetan el contrato por sucursal y generan recibos.
- El worker durable va en un host persistente. El servidor Vercel atiende web y HTTP. El [procedimiento piloto](../docs/CLAREMM_PILOT_DEPLOYMENT.md) incluye los criterios de promoción y reversión.
- Consulta [reglas](../docs/REGLAS.md), [arquitectura final](../docs/RASTRO_FINAL_ARCHITECTURE.md) y [respaldo](../docs/BACKUP_AND_RECOVERY.md). La interfaz y la documentación anterior se pueden consultar en el SHA de recuperación `53cb9332a4aab4a10ebfd207ae8c463652c4caad`.

## API de carga por sucursal (`/api/v1`)

Pensada para un agente externo. Autenticación: header `X-API-Key` (variable `CLAREMM_AGENT_API_KEY` en Vercel). Alcance: catálogo e inventario relacional; no toca usuarios ni facturación.

- `GET /api/v1/branches`
- `GET /api/v1/catalog/products?estilo=&color=&marca=`
- `GET /api/v1/catalog/products/{ficha_id}`
- `GET /api/v1/catalog/corridas?linea=&estilo=` — lista reglas canónicas y sus ids fuente de SAZ
- `POST /api/v1/catalog/corridas` — agrega una regla validada (`linea`, `inicial`, `final`, `incremento`, `motivo`; `saz_id` opcional)
- `GET /api/v1/catalog/styles/{estilo}/corridas`
- `POST /api/v1/catalog/styles/{estilo}/corridas` — relaciona `corrida_id`, `orden` y `motivo`; no toca existencias
- `GET /api/v1/branches/{JUAREZ|NUEVO_LEON}/inventory?estilo=&color=&talla=`
- `POST /api/v1/branches/{branch}/upload/preview` — nunca escribe
- `POST /api/v1/branches/{branch}/upload/apply` — `mode` obligatorio (`set` o `sum`), `batch_id` único, `create_unknowns` para altas
- `POST /api/v1/branches/{JUAREZ\|NUEVO_LEON}/sizes` — agrega o actualiza tallas (`mode`: `set` o `sum`, `motivo` obligatorio). En JUÁREZ solo suma o deja; nunca baja.
- `PATCH /api/v1/catalog/products/{ficha_id}` — corrige estilo, color, corrida, marca, tipo, material, precio (`confirmar_precio` si el precio actual es &gt; 0). `motivo` obligatorio
- `DELETE /api/v1/catalog/products/{ficha_id}` — baja lógica (`activo=false`); no borra existencias de JUÁREZ
- `GET /api/v1/branches/{branch}/history?batch_id=`
- `GET /api/v1/review/pending?branch=&estado=`

Reglas: color exacto (N/B sí es alias de NEGRO BLANCO; NEGRO BLANCO no es BLANCO NEGRO); ceros a la izquierda se igualan; no se pisa imagen ni precio &gt; 0 sin `confirmar_precio`; `set`/`sum` solo en la sucursal indicada; **carga masiva `upload` no toca JUÁREZ**; **tallas en JUÁREZ sí**, sin bajar pares. Reaplicar el mismo `batch_id` no duplica pares. La baja de ficha es `CatalogProductDeactivated`, no un `DELETE` físico.

Nombre canónico de la sucursal base: código `JUAREZ`, nombre visible `CLAREMM ZAPATERIA JUAREZ`.

El endpoint de revisión se conserva para el agente y el procedimiento operativo de fichas pendientes.
