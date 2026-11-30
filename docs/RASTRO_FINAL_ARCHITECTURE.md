# Arquitectura final de Rastro

Rastro conserva el stack estático HTML, CSS y módulos JavaScript. La aplicación se sirve desde `claremmscan/app/`. La raíz presenta el producto, y las pantallas operativas comparten shell, servicios y ficha. CLAREMM se resuelve como organización del usuario.

| Superficie | Ubicación |
| --- | --- |
| Presentación | `index.html`, con estilos y recursos comerciales en `rastro/` |
| Aplicación y sesión | `app/index.html`, `app/navigation.mjs`, `app/login.mjs`, `app/app.mjs` |
| Normalización y contratos compartidos | `inventory-search.js`, `lib/`, `saz-prep-excel.js`, `saz-reconcile.js` |
| HTTP | `api/` para configuración, OCR y contratos de agentes |
| Persistencia y trabajos | `supabase/` con manifiesto versionado, `worker/` y el proceso persistente |
| Verificación | `tests/`, `scripts/`, workflows de GitHub y procedimientos en `docs/` |

## Rutas

| Ruta | Contenido |
| --- | --- |
| `/` | Presentación comercial y acceso a demo y cuenta |
| `/login` | Sesión Supabase, reenvío de confirmación y retorno seguro |
| `/app` | Dashboard |
| `/app/inventario` y `/app/inventario/<id>` | Catálogo, vista rápida y ficha |
| `/app/escaner`, `/app/revision` | Escáner, sesión, centro de revisión y trazabilidad |
| `/app/etiquetas`, `/app/movimientos`, `/app/integraciones`, `/app/reportes` | Operaciones habilitadas por contrato y permiso |
| `/app/configuracion`, `/app/empresa`, `/app/trabajos` | Cuenta, administración y trabajos |
| `/platform` | Administración con rol de plataforma y entorno habilitado |
| `/demo` y subrutas | El mismo shell con fuente sintética en memoria |
| `/v2/` | Entrada temporal que convierte los fragmentos anteriores a rutas de Rastro |
| `/rastro` | Redirección a la presentación comercial |

Las reescrituras de Vercel sirven el mismo HTML para páginas de aplicación y conservan el acceso directo a archivos. El puente de `/v2/` traduce en el navegador datos que el servidor HTTP no recibe, como los ID en fragmentos anteriores. Los enlaces nuevos usan rutas canónicas, historial del navegador y la ficha de producto compartida. [Reescrituras de Vercel](https://vercel.com/docs/routing/rewrites)

## Sesión, datos y PWA

- El login usa la misma clave local de la sesión Supabase del mismo origen. Ante una navegación autenticada, Rastro valida el usuario con Auth y carga organizaciones y sucursales autorizadas. El destino posterior al login se limita a rutas operativas de mismo origen. El cierre aplica a la sesión del dispositivo. [Inicio de sesión](https://supabase.com/docs/reference/javascript/auth-signinwithpassword) · [Cierre de sesión](https://supabase.com/docs/guides/auth/signout)
- El piloto verifica en servidor el host HTTPS y el UUID de la organización antes de ofrecer capacidades avanzadas. Las consultas y escrituras usan los permisos, RLS y RPC existentes. Los planes de stock, precios, corridas y API conservan sus contratos.
- La PWA usa `/manifest.webmanifest`, ID `/`, inicio `/app` y scope `/`. El worker de la raíz sirve el shell en desconexión y deja las solicitudes de Auth, datos y evidencia fuera de la caché. Los registros antiguos de `/v2/` se retiran después de activar el worker único.
- Las capturas nuevas conservan la cola de Rastro. La migración local conserva los ID históricos y permite exportar grupos pendientes de la cuenta actual para cotejo. Se conserva la base de imágenes anterior. La recuperación de la cola anterior no emite movimientos.
- Antes de un ensayo físico aún se debe verificar la actualización del nombre, los iconos y el acceso instalado en equipos reales. Una instalación incremental hecha desde la vista `/v2/` puede requerir reinstalación por haber usado otro identificador.

[Dependencias retiradas](LEGACY_REMOVAL.md) · [Reglas de inventario](REGLAS.md) · [Procedimiento de piloto](CLAREMM_PILOT_DEPLOYMENT.md)
