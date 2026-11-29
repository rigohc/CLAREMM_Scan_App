# Arquitectura de información de Rastro

## Rutas y funciones vigentes

La PWA inicia en `./`, con `index.html` como entrada. Sus secciones, filtros y diálogos se gestionan en el documento. El manifiesto mantiene inicio y alcance relativos. Enlace de confirmación de Auth, instalación y reapertura desde pantalla de inicio deben seguir funcionando. [Entrada PWA](../claremmscan/index.html), [manifiesto](../claremmscan/manifest.webmanifest).

| Superficie en la PWA | Funciones observadas |
| --- | --- |
| Cabecera y nube | Crear cuenta, ingresar, reenviar correo, sincronizar, cerrar sesión, instalar PWA. |
| Escanear etiquetas y captura manual | Cámara, galería, lectura múltiple, revisión OCR, selección de filas, captura manual, fotografía de producto y estado de guardado. |
| Inventario | Todos y Solo estilo, búsqueda por código/texto/foto, filtros de SAZ, edición, imagen, duplicación y stock por sucursal y corrida. La vista inicial autenticada muestra una muestra acotada. |
| Carga por sucursal | Recientes, fotos faltantes, captura individual, selección de destino, plantilla, vista previa, desconocidos y aplicación de lotes Excel/CSV/JSON. |
| Revisión pendiente | Fichas recién creadas, dudas de precio o material, edición, filtros y exportación. La revisión OCR sigue siendo un flujo de borradores. |
| Conciliación SAZ | Elegir Excel, previa, mostrar incidencias, aplicar según reglas y actualizar el estado del catálogo. |
| Exportaciones | Excel, CSV y JSON de existencias, Excel de fichas por preparar, ZIP de fotos y salidas del agente mediante herramientas del repositorio. |

La estructura y sus acciones se pueden rastrear en los archivos del cliente. [Estructura HTML](../claremmscan/index.html), [orquestación](../claremmscan/app.js) y [controlador de sucursal](../claremmscan/branch-stock.js).

### API PWA y agente

Las filas con prefijo `/api/v1` requieren `X-API-Key`, incluido el índice. La PWA consulta también Supabase directamente con la sesión autenticada y RLS. El endpoint de configuración entrega datos publicables. [Rutas implementadas](../claremmscan/api/v1.js#L1231), [configuración](../claremmscan/api/supabase-config.js).

| Método y ruta | Función |
| --- | --- |
| `GET /api/supabase-config` | URL y clave publicable de Supabase. |
| `POST /api/ocr` | Analizar una imagen y devolver lecturas candidatas. |
| `GET /api/v1`, `GET /api/v1/branches` | Índice del agente y sucursales. |
| `GET /api/v1/catalog/products`, `GET /api/v1/catalog/products/{ficha_id}` | Búsqueda y lectura de ficha. |
| `PATCH /api/v1/catalog/products/{ficha_id}`, `PATCH /api/v1/catalog/products` | Corrección por UUID o identidad. |
| `DELETE /api/v1/catalog/products/{ficha_id}` | Baja lógica con motivo. |
| `GET` y `POST /api/v1/catalog/corridas` | Lista de reglas y alta de corrida canónica. |
| `GET` y `POST /api/v1/catalog/styles/{estilo}/corridas` | Consulta y asociación de corridas al estilo. |
| `GET /api/v1/branches/{branch}/inventory` | Existencias acotadas por sucursal, estilo, color y talla. |
| `POST /api/v1/branches/{branch}/upload/preview`, `POST .../upload/apply` | Simulación y aplicación de un lote. La API de carga de JUÁREZ se bloquea. |
| `POST` y `PATCH /api/v1/branches/{branch}/sizes` | Corrección de tallas y cantidades con motivo. |
| `GET /api/v1/branches/{branch}/history`, `GET .../{branch}/summary` | Historial filtrado y totales por sucursal. |
| `GET /api/v1/review/pending` | Cola del agente por sucursal y estado. |

### Sistema local y formatos

La app React local tiene un shell propio. Express atiende catálogo en `/api/products`, opciones, lookup y código de barras, alta y edición multipart, baja y restauración, `/api/products/:id/inventory`, `/api/inventory/export`, exportación SAZ, plantilla e importaciones Excel. También ofrece lookup/archivo/ZIP de imágenes, `/api/ai/extract-ficha`, ajustes de Gemini, estadísticas, estado QA y `/events` para SSE. El catch-all de Express sirve el frontend compilado. Este inventario de rutas sirve para preservar capacidades y distinguir dependencias del entorno local. [Servidor local](../CLAREMM%20Zapateria/backend/server.js), [principal React](../CLAREMM%20Zapateria/frontend/src/App.jsx).

| Salida | Contrato que se preserva |
| --- | --- |
| Existencia actual | Excel, CSV o JSON por sucursal, ficha y talla con cantidad confirmada. [Exportación PWA](../claremmscan/app.js#L193). |
| Fichas por preparar | Existencia de JUÁREZ para fichas pendientes de precio o imagen, con resumen y columnas por talla según el exportador. [Preparación PWA](../claremmscan/saz-prep-excel.js). |
| Lote para el agente | Plan por colores, altas con `Importacion_AIO` y manifiesto JSON del lote. El archivo separado de altas usa sus propios encabezados y requisitos. [Preparación de lote](../claremmscan/scripts/preparar-lote-saz.mjs). |
| Excel del sistema local | Exportación y plantilla con `Importacion_AIO`. El endpoint especializado `/api/products/export-saz` usa una plantilla de 18 columnas y una fila por talla. [Exportación local](../CLAREMM%20Zapateria/backend/server.js#L627), [exportador especializado](../CLAREMM%20Zapateria/backend/saz-export.js). |
| Impresión por lote | Formato acordado para Juárez con orden de impresión preservado y columnas 10.0–31.0. Los tamaños fuera de formato y filas retenidas quedan identificados. [Flujo de etiquetas](USER_FLOWS.md#etiquetas-en-lote). |

## Mapa objetivo

Las rutas se muestran desde la base de la PWA. Para el primer incremento se propone navegación con fragmentos `#/` después de resolver el retorno de Supabase Auth. Esto permite enlaces internos con el shell estático y conserva la entrada actual. Antes de publicarlas, probar retorno de Auth, Atrás, recarga profunda y reapertura offline.

| Módulo | Ruta propuesta | Responsabilidad | Punto de partida |
| --- | --- | --- | --- |
| Dashboard | `#/inicio` | Estado operativo de la empresa y sucursal. Accesos a pendientes e incidencias con datos fechados. | Resumen e historial en API. |
| Scanner | `#/escaner`, `#/escaner/sesiones/:id` | Cámara, captura múltiple y manual, lote local, revisión de lectura y recibos. | Escáner, formulario y revisión OCR. |
| Inventory | `#/inventario`, `#/inventario/fichas/:id` | Búsqueda, ficha compartida, corridas y stock por sucursal, edición y fotografía. | Tarjetas relacionales y Fichas por preparar. |
| Review Center | `#/revision/lecturas`, `#/revision/catalogo` | Borradores por sesión y cola de ficha oficial por motivo, sucursal, estado y antigüedad. | Revisión OCR y Revisión pendiente. |
| Inventory Movements | `#/movimientos`, `#/movimientos/lotes/:id` | Historial, detalle de recibos y accesos a ajuste, importación y reintentos. | Historial API, recientes y carga por sucursal. |
| Labels | `#/etiquetas`, `#/etiquetas/lotes/:id` | Preparación de impresión por lote, orden, tallas y validación de salidas. | AIO y flujo operativo de Excel. La PWA tiene captura de etiquetas. |
| Integrations | `#/integraciones/saz`, `#/integraciones/saz/lotes/:id` | Conciliar cortes, preparar altas, entregar al agente y verificar el resultado. | Diálogo SAZ, API y scripts vigentes. |
| Reports | `#/reportes` | Existencia, saldos, revisión, movimientos y exportaciones reproducibles. | Excel, CSV, JSON y ZIP actuales. |
| Settings | `#/ajustes` | Cuenta, membresías, sucursales, ubicación, dispositivos e integraciones según capacidad. | Auth, sucursal recordada, configuración Vercel y herramientas actuales. |

### Contrato de ficha compartida

**Identidad de pantalla**. Usar UUID de ficha en enlaces. Mostrar siempre estilo y color. La resolución previa a una captura o carga usa empresa más estilo compacto y color exacto, con alias permitidos. Un caso ambiguo pide una decisión antes de asociar existencias.

**Vista**. Recibe contexto de empresa y sucursal, ficha, opciones de acción, corridas ordenadas, corrida seleccionada, stock por talla, foto y fuente de los datos. La proyección puede ser compacta, tabla con panel o detalle completo. El grupo de precio se identifica cuando se inicia una edición. La selección de una corrida solo cambia la proyección de existencia.

**Operaciones**. Captura, revisión, carga y búsqueda usan los mismos componentes de edición y selección. La ficha emite intenciones como confirmar precio, adjuntar imagen o consultar movimientos. Los casos de uso validan permisos, reglas y efectos. La vista recibe un resultado con confirmación, conflicto o error por campo.

**Contexto**. Empresa y sucursal permanecen visibles durante escrituras. El cambio de contexto conserva un borrador bajo su contexto original y requiere resolver los campos pendientes antes de aplicar un lote. Un enlace profundo verifica permiso antes de mostrar datos.

### Arquitectura de ejecución propuesta

```mermaid
flowchart LR
  Shell["Shell PWA y navegación"] --> UI["Módulos y ficha compartida"]
  UI --> UseCases["Casos de uso y permisos"]
  UseCases --> Domain["Identidad, talla, corrida, precio y reglas de stock"]
  UseCases --> Ports["Puertos de lectura, comandos y archivos"]
  Ports --> DB["Supabase y operaciones transaccionales"]
  Ports --> Device["Cola y caché del dispositivo"]
  Ports --> SAZ["Excel, API del agente y conciliación SAZ"]
```

Mantener una PWA modular como primer objetivo y contratos independientes del framework. El cliente y el agente pueden conservar adaptadores distintos con los mismos validadores y comandos. Evaluar TypeScript para los contratos y una compilación estática solo después de verificar PWA, formatos, despliegue y costos de arranque.

### Semántica del Dashboard y reportes

| Indicador | Fuente y contexto |
| --- | --- |
| Pares confirmados | Suma de niveles oficiales para la sucursal y corte indicados. |
| Fichas por revisar | Cola de catálogo con estado y origen claros. Distinguir borradores de lectura. |
| Capturas por sincronizar | Cola del usuario, empresa y dispositivo; mostrar alcance local. |
| Diferencia SAZ | Comparación por talla con fecha del corte y estado de verificación. |
| Lotes y exportaciones | Recibo de proceso, filtros, versión de formato y fecha de generación. |

Cuando una fuente falle, mostrar su estado y fecha de última lectura válida. Un cero significa que la consulta válida produjo cero. El modo de demostración o QA tendrá una identificación visible y no alimentará cifras comerciales.

[Datos y consistencia](DATA_CONSISTENCY.md) · [Flujos](USER_FLOWS.md) · [Plan por etapas](REDESIGN_ROADMAP.md)
