# Rastro — auditoría de la aplicación actual

Rastro es el nombre de la plataforma. La auditoría toma como punto de partida CLAREMM Scan, la PWA de `claremmscan/` en el árbol `53cb933` del 29 de noviembre de 2026. La revisión incluye el sistema local, staging, scripts, esquemas y formatos del repositorio para identificar dependencias y conservar contratos. Las políticas descritas corresponden al SQL versionado. La configuración efectiva de Supabase se debe contrastar en la fase de verificación.

## Hallazgos y propuesta de implementación

1. **Una sola ficha operativa.** La PWA ya reutiliza tarjetas en búsqueda y Fichas por preparar, pero tiene distintas entradas para editar, duplicar, revisar y capturar. La app React/SQLite conserva su propia ficha y reglas de importación. Extraer primero la ficha y los casos de uso dentro de la PWA permite comprobar paridad antes de mover cada flujo. [Tarjetas PWA](../claremmscan/branch-stock.js), [App local](../CLAREMM%20Zapateria/frontend/src/App.jsx).
2. **Los límites de seguridad deben preceder al alta de otra empresa.** El esquema tiene organizaciones y membresías. El selector de la PWA prefiere CLAREMM y la API del agente usa una credencial global con selección implícita de organización. También hay permisos de escritura amplios en el SQL. [Contexto PWA](../claremmscan/supabase-sync.js#L371), [API de agentes](../claremmscan/api/v1.js#L122), [RLS relacional](../claremmscan/supabase/relational-schema.sql#L152).
3. **La confirmación de inventario cambia según la entrada.** La captura usa una operación atómica con recibo idempotente. Las cargas por sucursal y algunos pasos de conciliación tienen varias escrituras independientes. Primero medir paridad y probar reintentos, después unificar el contrato de escritura. [Captura atómica](../claremmscan/supabase/relational-stock-increase.sql#L47), [Aplicación por API](../claremmscan/api/v1.js#L667), [Aplicación por PWA](../claremmscan/supabase-sync.js#L1141).
4. **La experiencia debe explicar el alcance de cada dato.** El mismo espacio muestra borradores OCR, capturas pendientes, ficha oficial, existencia por corrida, situación en SAZ y resultados de importación. Dar a cada flujo un punto de entrada y mostrar empresa, sucursal, fuente y confirmación donde se toman decisiones. [Pantalla actual](../claremmscan/index.html), [Flujos](USER_FLOWS.md).
5. **La búsqueda actual merece una prueba de regresión propia.** La pantalla inicial de Todos carga hasta 12 fichas, prioriza pares en JUÁREZ, limita las búsquedas a 40 y cancela la consulta anterior. El índice y la caché reducen el costo de repetir búsquedas. Conservar estas mejoras al cambiar la navegación y medir la primera apertura por separado de una repetición en memoria. [Plan de búsqueda](../claremmscan/inventory-search.js), [Consultas y caché](../claremmscan/supabase-sync.js#L618).

La propuesta empieza por caracterizar la operación y sus contratos. Después introduce navegación y componentes, traslada Inventario y Escáner por etapas, unifica las escrituras y abre el piloto multiempresa y los módulos nuevos. Cada etapa tiene comprobaciones y condiciones de reversión. [Hoja de ruta](REDESIGN_ROADMAP.md).

## Inventario técnico del repositorio

| Área | Stack y alcance actual | Tratamiento en el rediseño |
| --- | --- | --- |
| PWA `claremmscan/` | HTML, CSS y JavaScript sin compilación. Scripts globales, service worker versionado, manifiesto con inicio y alcance relativos. CDN para Supabase JS 2, Tesseract 5, SheetJS 0.18.5 y JSZip 3.10.1. | Superficie operativa a modularizar. Preservar URL de entrada, instalación y actualizaciones. [HTML](../claremmscan/index.html), [worker](../claremmscan/sw.js), [manifiesto](../claremmscan/manifest.webmanifest). |
| Cliente PWA | `app.js` orquesta cámara, formularios, exportaciones y borradores. `branch-stock.js` implementa carga, búsqueda y ficha. `review-queue.js` y `saz-reconcile-ui.js` administran sus diálogos. `supabase-sync.js` combina autenticación, persistencia y reglas de aplicación. | Extraer por caso de uso alrededor del dominio actual. [App](../claremmscan/app.js), [inventario](../claremmscan/branch-stock.js), [sincronización](../claremmscan/supabase-sync.js). |
| Servicios PWA | Vercel reescribe `/api/v1/*` hacia un handler. Supabase Auth, Postgres y Storage atienden persistencia. `/api/ocr` integra Gemini y fallback OpenAI. El cliente tiene recuperación por Tesseract. | Mantener la API pública del agente y la separación de credenciales privadas. [Vercel](../claremmscan/vercel.json), [OCR](../claremmscan/api/ocr.js), [datos](DATA_CONSISTENCY.md). |
| `CLAREMM Zapateria/` | React/Vite, Tailwind, Lucide y SheetJS. Backend Express, SQLite, SSE, Gemini, Multer, Jimp y ExcelJS. Hay copia de backend en `staging/` y lanzadores de QA LAN. | Catalogar capacidades y divergencias. El QA LAN documentado comparte SQLite e imágenes con el entorno local y carece de autenticación. Mantenerlo separado del piloto SaaS. [README local](../CLAREMM%20Zapateria/README.md), [backend](../CLAREMM%20Zapateria/backend/server.js), [staging](../CLAREMM%20Zapateria/backend/staging/server.js). |
| Dominio y herramientas | Núcleos para búsqueda, carga, corridas, cobertura y plan de SAZ. Guías SQL, scripts de importación, conciliación, auditoría y empaquetado. | Reusar validadores y casos de prueba. Clasificar cada script por entrada, salida y capacidad de escritura antes de integrarlo. [Núcleo de carga](../claremmscan/lib/branch-upload-core.js), [corridas](../claremmscan/lib/corridas-core.js), [reglas](REGLAS.md). |
| Datos y artefactos históricos | Exportación SQLite con JSON, manifiesto y SQL histórico. `entregables/` contiene reportes y archivos versionados de operaciones anteriores. | Conservar versiones. Usar formatos como evidencia para contratos y fixtures depurados. Excluir los datos operativos del paquete comercial de prueba. [Migración relacional](../claremmscan/supabase/RELATIONAL_MIGRATION.md), [política Git](../.gitignore). |

## UX actual

| Prioridad | Hallazgo observado | Ajuste propuesto |
| --- | --- | --- |
| Alta | Stock por corrida, totales por sucursal, saldo del agente y estado de sincronización requieren lecturas distintas. El título de Inventario menciona JUÁREZ mientras la ficha puede listar varias sucursales. | Indicar contexto de cada total y distinguir confirmación, diferencia SAZ y cola local. [Inventario](../claremmscan/index.html#L358), [tarjeta](../claremmscan/branch-stock.js). |
| Alta | Las dos revisiones viven en lugares distintos. La corrección de una lectura OCR es un borrador y la revisión de catálogo actúa sobre una ficha oficial. | Navegación de revisión con entradas `Lecturas` y `Catálogo`, origen, acciones y permisos diferenciados. [Lecturas](../claremmscan/index.html#L323), [revisión oficial](../claremmscan/index.html#L460). |
| Alta | El shell dispone de mensajes globales, textos dentro de tarjetas, avisos locales y `alert()`. Visión, sincronización y carga pueden emitir mensajes a la vez. | Validación al lado del campo y un estado explícito por operación, con errores accionables y foco restituido. [Captura](../claremmscan/app.js), [carga](../claremmscan/index.html#L399). |
| Media | El respaldo JSON pertenece a la exportación de existencias. Su nombre visible puede interpretarse como copia integral del sistema. | Etiquetar el alcance del archivo y mantener el formato actual. [Exportaciones](../claremmscan/app.js#L193). |
| Media | La ficha editable incluye acciones de catálogo junto a la foto, el precio, la corrida y el saldo. La interfaz permite editar por botón y el código también conserva por teclado y pérdida de foco. | Compartir un formulario de ficha con edición explícita en campos protegidos y transición clara al volver a la lista. [Edición](../claremmscan/branch-stock.js#L988). |

### Revisión visual con Hallmark

| Severidad Hallmark | Patrón y evidencia | Corrección |
| --- | --- | --- |
| Mayor | **Hover-only affordances**. Los campos de ficha en reposo tienen botón transparente y cursor de texto. La explicación de edición aparece al final del bloque. [CSS de ficha](../claremmscan/index.html#L213). | Acción visible de edición con nombre accesible, estado de guardado y foco persistente. |
| Mayor | **Tabular data without tabular-nums**. Hay cifras tabulares en tallas de registros recientes. La regla no se aplica de forma uniforme a precios, pares y celdas numéricas principales. [CSS de tablas y tarjetas](../claremmscan/index.html#L186). | Dígitos tabulares y alineación a la derecha en columnas cuantitativas. |
| Mayor | **Mid-render token improvisation**. La PWA combina tokens y estilos específicos en el HTML. La app local mantiene una paleta y estilos de componentes propios. [Tokens PWA](../claremmscan/tokens.css), [estilos locales](../CLAREMM%20Zapateria/frontend/src/index.css). | Un sistema semántico dentro de la PWA y variantes compartidas. |

La revisión visual del código registró 0 hallazgos críticos, 3 mayores y 0 menores. El sello existente describe un Workbench atmosférico y la estructura actual contiene áreas de trabajo. El riesgo funcional se prioriza independientemente de esta clasificación visual.

## Duplicación y reutilización

| Caso | Evidencia | Primera extracción |
| --- | --- | --- |
| Identidad, alias y tallas | Búsqueda, catálogos SAZ, carga, PWA y SQLite normalizan códigos y tallas con alcances distintos. | Identidad exacta compartida y adaptadores separados para OCR aproximado, alias de presentación y lectura histórica. [Búsqueda](../claremmscan/inventory-search.js), [carga](../claremmscan/lib/branch-upload-core.js). |
| Ficha e inventario | `cardMarkup` ya se usa en Inventario y Fichas por preparar. `catalogDto`, revisión PWA y React llevan representaciones distintas. | Reusar la ficha PWA como punto de partida y adaptar las lecturas a un contrato estable. [Ficha](../claremmscan/branch-stock.js), [DTO](../claremmscan/api/v1.js#L303). |
| Precios e imágenes | Cámara, edición en línea, revisión, carga y backend local resuelven estas operaciones con confirmaciones diferentes. | Controles compartidos y un comando por intención. Documentar diferencias antes de cambiar el comportamiento. [Edición PWA](../claremmscan/supabase-sync.js#L853), [API](../claremmscan/api/v1.js#L901). |
| Cargas y SAZ | La PWA tiene conciliación y Fichas por preparar. Los scripts tienen plan por lotes y AIO. El backend SQLite también genera AIO. | Reusar análisis por talla y formatos validados. Definir una salida por propósito y comprobar encabezados, tipos y orden. [Exportador local](../CLAREMM%20Zapateria/backend/saz-export.js), [preparación de lote](../claremmscan/scripts/preparar-lote-saz.mjs). |
| Estado | Se combinan variables de interfaz, caché de búsqueda, snapshot de SAZ, borradores, outbox e inventario oficial. | Separar cursores de UI de lecturas oficiales y comandos pendientes, con invalidación por empresa y sucursal. [Datos y consistencia](DATA_CONSISTENCY.md). |

## Matriz de impacto

| Área | UX | Datos o contrato afectado | Riesgo | Prueba de preservación |
| --- | --- | --- | --- | --- |
| Dashboard | Entrada por empresa y sucursal | Lecturas de saldo, revisión y sincronización, con fecha de corte | Alto | Totales reproducibles, estado sin datos y caída parcial. |
| Escáner y captura | Sesión, cámara, hoja de lectura y entrada manual | `StockIncreased`, borrador, reintento, evidencia | Crítico | Reconexión con confirmación perdida, cámara rechazada, medias tallas, varias filas por foto. |
| Inventario y ficha | Búsqueda, detalle, foto y edición | Identidad, precio, talla, sucursal, relación con corridas | Crítico | `COS901`, `059601`, `000034`, `00`, alias de color y coincidencias ambiguas. |
| Revisión | Una bandeja con orígenes reconocibles | Borradores OCR y metadatos de catálogo | Alto | Aprobar precio/material, exportar pendientes y mantener el caso recuperable. |
| Movimientos y carga | Conteo, importación, historial y errores por fila | Invariantes JUÁREZ/Nuevo León y recibos por lote | Crítico | Antes, después, diferencias, duplicados, caída intermedia y edición concurrente. |
| Etiquetas | Impresión en lote y vista previa | Orden, AIO, tamaños fuera de formato, casos apartados | Alto | Igualdad por estilo–color–talla y cantidad con un archivo válido del agente. |
| Integraciones | Flujo SAZ completo y auditoría | Registro de producto, corte, cobertura, agente API | Crítico | Alta, solo existencia y revisión sin duplicar saldo. |
| Reportes | Exportaciones e indicadores con fuente | Datos confirmados, contratos Excel/CSV/JSON/ZIP | Alto | Paridad con inventario y filtros reproducibles. |
| Ajustes y multiempresa | Contexto, miembros, dispositivos y estados | RLS, Storage, credenciales, cola PWA | Crítico | Dos empresas, roles distintos y dispositivo compartido. |

## Línea base comprobada en local

- Diez suites Node de la PWA pasaron con fixtures para búsqueda, catálogo, corridas, carga, reintento de stock y contratos SAZ. La prueba de 50 mil fichas registró 105 ms para construir el índice y consultar, y 1.7 ms para la búsqueda exacta de `000034` con el índice preparado. Son mediciones de prueba local. [Prueba de búsqueda](../claremmscan/tests/inventory-search.js), [reintento](../claremmscan/tests/relational-stock-cutover.js).
- Chrome ejecutó carga y ficha a 320, 375, 414 y 768 px, además de Fichas por preparar y conciliación SAZ. Las pruebas usan respuestas de prueba. Safari instalado, arranque offline frío e interacción con operadores quedan en la línea base de P0. [Responsive](../claremmscan/tests/branch-stock-responsive.js), [fichas](../claremmscan/tests/prep-ficha-cards.js), [conciliación](../claremmscan/tests/saz-reconcile-ui-browser.js).
- El sistema local pasó 14 casos de inventario y el exportador SAZ con SQLite temporal y Excel en memoria. [Casos SQLite](../CLAREMM%20Zapateria/backend/tests/inventory.test.js), [exportación](../CLAREMM%20Zapateria/backend/saz-export.test.js).

Rutas propuestas y contratos actuales en [Arquitectura de información](INFORMATION_ARCHITECTURE.md). Roles, límites y reglas en [Datos y consistencia](DATA_CONSISTENCY.md). Sistema propuesto en [Sistema de diseño](DESIGN_SYSTEM.md).
