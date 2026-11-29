# Hoja de ruta de Rastro

## Alcance de esta etapa

La primera entrega es una auditoría, una especificación visual y un plan para Rastro. Los cambios de aplicación, base de datos y despliegue pertenecen a etapas posteriores. Las decisiones deben preservar la PWA, la captura offline, las funciones actuales y los contratos de SAZ.

## Orden de implementación

| Etapa | Trabajo propuesto | Dependencia y criterio de salida |
| --- | --- | --- |
| P0 · Línea base y acuerdos | Inventario de rutas, riesgos de autorización, catálogo de reglas, tiempos de búsqueda y fixtures seguros. Comparar en modo lectura SQL versionado con políticas y grants desplegados cuando se disponga de acceso de introspección. Capturar las diferencias de transacción y autorización. | Equipo valida la matriz de paridad. Se identifican dueños de reglas. QA dispone de dos empresas de prueba, sucursales y roles controlados. |
| P1 · Shell y diseño | Aplicar la marca Rastro, sus tokens, componentes, navegación y contexto visible en una ruta piloto. Mantener la entrada actual, diálogos y acciones. | Paridad de acceso autenticado, enlaces de confirmación y PWA. Pruebas de todos los tamaños, foco, teclado y arranque offline. Reversión visual por configuración de despliegue. |
| P2 · Inventario y ficha compartida | Extraer el caso de uso de consulta y su proyección. Servir la ficha desde Inventario, Revisión y el resultado de Escáner. Compartir interacción de stock por corrida, imagen y estados. | Comparación de identidad, pares, tallas, stock por sucursal, precio y estados con el flujo vigente. La búsqueda se mantiene acotada. |
| P3 · Escrituras, offline y trazabilidad | Centralizar captura, ajuste, edición, carga, conciliación y sincronización con contratos de comandos. Probar recibo atómico, reintento y conflicto. Añadir sesión, foto, actor, tiempo y ubicación por capas tras aprobación. | Pruebas de red interrumpida, carrera y reintento aprobado. Cola anterior y nuevos recibos verificables. Saldo y movimiento concuerdan. |
| P4 · Aislamiento multiempresa | Incluir selector, contexto de organización, capacidades, credenciales por integración y permisos de Storage. Aplicar alcance a cachés, exportaciones y cola. Contrastar políticas y referencias entre entidades. | Piloto con dos empresas aisladas. Cero cruces en roles, saldos, archivos, fotos y recibos. Referencias históricas recuperables. |
| P5 · Operación comercial | Activar Dashboard, Movimientos, Etiquetas, Integraciones, Reportes y Ajustes sobre los mismos casos de uso. Migrar acciones de una superficie a otra con guías y acceso de compatibilidad. | Métricas trazables, reportes reproducibles, impresión en lote de prueba y previsualización SAZ aprobada. La app local queda documentada con un alcance y plan de coexistencia. |

Dentro de P3, comenzar con el flujo de captura que ya usa un recibo atómico. Pasar después a corrección individual, cargas por sucursal y conciliación. Comparar las decisiones de cada comando en modo lectura o simulación antes de activar su escritura. Las adaptaciones por ruta permiten revertir sin reactivar dos escritores en paralelo.

## Validación de paridad

| Área | Casos y evidencia de aprobación |
| --- | --- |
| Identidad y rendimiento | `000034`, `00`, `4E0`, color invertido, prefijo alfanumérico acotado y más de 50 mil fichas. Medir p50 y p95 por ubicación y dispositivo para primera carga, primera consulta de red, consulta en memoria y render. Proponer un índice de 50 mil fichas por debajo de 200 ms y un resultado en memoria visible por debajo de 50 ms en el dispositivo acordado. |
| Captura y sync | Captura manual y múltiple, cámara sin permiso, OCR parcial, pérdida de red antes y después de confirmar, recarga, reenvío y cambio de empresa. Un mismo evento aumenta pares una sola vez. |
| Inventario y corridas | COS901, talla de frontera 21.5, 059601 con 27.5, corrida de incremento 1.0 y una talla fuera de rango. La ficha y exportación cuadran por sucursal y talla. |
| Precio, imagen y revisión | Precio previo positivo, imagen existente, acción cancelada, dato editado por otra sesión y grupo de colores afectado. Una discrepancia de material permanece visible hasta su resolución. |
| Carga por sucursal | JUÁREZ protegido frente a disminución en cada entrada. Nuevo León con set/sum. Filas ambiguas y desconocidas, cantidad vacía, mismo lote repetido, dos operadores simultáneos y caída entre pasos. |
| Etiquetas y SAZ | Archivos de contrato con encabezados, orden, tallas y totales. Alta frente a existencia, tallas registradas, diferencia de corte, lote apartado y confirmación posterior. Probar agente sobre archivos validados en entorno de prueba. |
| Aislamiento | Roles admin, editor, operador y consulta en dos empresas. Lectura y escritura de catálogo, niveles, lotes y movimientos, referencias externas, firma de fotos, contexto local tras cambiar cuenta y agente con alcance insuficiente. |
| Accesibilidad y PWA | Chrome y Safari móvil, escritorio, tablet, zoom, navegación por teclado, contraste, reducción de movimiento, actualización del worker y reinstalación. Arranque offline frío y caliente se verifican por separado. |

Los presupuestos son objetivos de validación futura, medidos con un perfil, hardware y tamaño de catálogo documentados. Las mediciones en fixtures describen la prueba, no tiempos o cifras de operación comercial. Las pruebas se ejecutan con datos aislados y credenciales de QA. El launcher LAN histórico comparte archivos y SQLite del sistema local según su documentación y requiere una copia separada para estas pruebas. [Guía QA local](../CLAREMM%20Zapateria/README.md).

## Estrategia de transición

- **Aplicación.** Sustituir superficies por ruta, preservando enlaces, filtros y acciones. Comparar la ruta piloto con la actual antes de migrar la siguiente. Controlar activación por entorno y, cuando exista contexto explícito, por empresa.
- **Contrato.** Congelar ejemplos de XLSX/CSV/JSON/ZIP y respuestas API relevantes como fixtures anonimizados. Mantener compatibilidad con `/api/v1` y formatos de agentes. Si un consumidor requiere versión nueva, documentar equivalencias y período de coexistencia.
- **Datos.** Cualquier cambio futuro se plantea de forma aditiva y reversible. Empezar por lectura, comparación y dry-run. Un backfill futuro requiere reporte de diferencias, autorización y verificación antes de cambiar referencias o introducir restricciones nuevas.
- **Offline.** Probar actualizaciones del service worker con cola no vacía, datos incompatibles y captura pendiente. Marcadores de versión y recuperación de recibo evitan repetir movimientos. Si se migra la cola, conservar su vínculo al actor y contexto de origen.
- **Reversión.** Desactivar la superficie nueva, mantener los comandos y recibos escritos y volver a la última versión compatible. Una regresión en stock, autorización o SAZ detiene la activación. El tratamiento de cualquier transacción confirmada es una corrección auditada conforme a reglas.

## Decisiones que requieren conformidad

| Decisión | Resultado que debe aprobarse |
| --- | --- |
| Roles, sucursales y agentes | Capacidades por tipo de usuario, administración de membresías, credenciales de integración por empresa y política de auditoría. |
| Precio y corrida | Confirmación de cuál es el grupo de precio por corrida y qué hacer cuando una ficha o AIO trae valores distintos en varios tramos. |
| Trazabilidad y fotos | Ubicación física requerida, política de retención, tipo de evidencia que se guarda y quién puede acceder. |
| Reglas vigentes con divergencias | Resolución de diferencias entre PWA, API y SQLite en cantidades, protección de campos, estados SAZ y revisión. Cualquier cambio de negocio se documenta y solicita por separado. |
| Piloto y activación | Empresa o sucursal piloto, ventana de observación, metas de paridad y responsables de aprobación y reversión. |

## Documentos de referencia

- [Auditoría y matriz de impacto](UX_AUDIT.md)
- [Sistema de diseño](DESIGN_SYSTEM.md)
- [Arquitectura de información](INFORMATION_ARCHITECTURE.md)
- [Flujos de usuario](USER_FLOWS.md)
- [Datos, consistencia y seguridad](DATA_CONSISTENCY.md)
