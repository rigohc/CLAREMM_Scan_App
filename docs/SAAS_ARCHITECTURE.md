# Arquitectura SaaS de Rastro

## Auditoría previa

| Riesgo observado | Prioridad | Impacto en PWA vigente | Decisión para el piloto |
| --- | --- | --- | --- |
| El contexto V2 prefiere el nombre CLAREMM y el agente histórico hace fallback a la primera empresa | Alta | El acceso histórico usa nombres y códigos de sucursal | Selección explícita en V2 y compatibilidad histórica por configuración. En instalación SaaS el agente exige un UUID oficial. |
| Las políticas de catálogo y de sucursal parten de una membresía empresarial, y el operador puede editar membresías por REST | Crítica | La PWA consulta las mismas relaciones | Cerrar altas administrativas directas de empresas administradas. Quitar el alcance empresarial a usuarios asignados a sucursales. |
| Funciones con `SECURITY DEFINER` acceden a más tablas que el navegador | Crítica | Captura, catálogo, impresión y carga usan RPC distintas | Conservar las validaciones existentes y añadir barreras de ámbito antes de delegar trabajos. |
| JUÁREZ, Nuevo León, preparación SAZ y alias de calzado combinan configuración y reglas de servidor | Alta | La PWA depende de esas reglas | Mantener las protecciones históricas. Activar políticas por empresa en el piloto. |
| URLs firmadas, cachés, sesión offline y evidencia local pueden conservar permisos pasados | Alta | La PWA vigente tiene su propio almacenamiento | Aislar por usuario y empresa, revalidar y conservar la cola. La revocación de servidor y la expiración de copias locales tienen límites diferentes. |
| El contrato histórico de OCR admite solicitudes sin autenticar con la bandera anterior desactivada | Crítica antes del lanzamiento | La PWA envía credenciales cuando resuelve su sucursal y puede trabajar con OCR local | Preparar una activación de `CLAREMM_OCR_REQUIRE_AUTH` tras validar los dos clientes. |
| El proxy dejó expirar el lote de 50 000 de la Fase 6 | Alta | La ruta antigua de carga conserva sus límites | Encolar y ejecutar las RPC transaccionales desde una conexión PostgreSQL de trabajo. |
| Dashboard descarga páginas, el orden por marca requiere medición y los reportes en vivo pueden variar entre páginas | Alta | La vista original conserva contratos de consulta distintos | Probar un resumen acotado, un índice de orden y un reporte con snapshot. |
| Cargas, correcciones de catálogo, SAZ y agente histórico escriben con protocolos distintos | Alta | El cambio directo quebraría instalaciones existentes | Aislar empresas nuevas y conservar bloqueos existentes hasta migrar cada escritor con una prueba de reconciliación. |
| SDK, OCR remoto, SheetJS y validación de archivos dependen de recursos externos | Media | Los clientes preservan su fallback | Auditar versiones, datos enviados, tamaño y comportamiento offline. Validar en un piloto antes de publicar. |
| Pagos, precios comerciales y acceso de soporte carecen de reglas aprobadas | Alta | Sin impacto | Exponer plan y uso verificables. Mantener soporte sin impersonación ni acceso a contenido. |

La auditoría cruza las reglas de [CLAREMM](REGLAS.md), el [modelo relacional](DATA_CONSISTENCY.md), el [endurecimiento de Inventario](INVENTORY_HARDENING.md), la [sincronización](SCAN_CLOUD_SYNC.md), [Etiquetas](LABELS_PHASE_5.md) y [Operaciones](OPERATIONS_PHASE_6.md). El cambio abarca catálogo, existencias, búsqueda y sincronización. Las confirmaciones conservan los recibos `StockIncreased` y `StockSet` de la Fase 6.

## Componentes y alcance

```mermaid
flowchart LR
    C[Cliente V2] --> A[Auth y contexto de empresa]
    A --> R[Consultas autorizadas]
    A --> J[Cola PostgreSQL]
    J --> W[Proceso trabajador]
    W --> B[Operaciones transaccionales]
    W --> S[Reporte de un snapshot]
    B --> L[Libro mayor existente]
    P[Administración de plataforma] --> M[Metadatos y estado]
```

El catálogo y los movimientos siguen en las tablas relacionales. El esquema privado agrega perfil, plan, preferencias, asignación, invitación, consumo, eventos y trabajos. El antiguo flujo continúa para empresas fuera del piloto. Las empresas administradas escriben por comandos. Las RPC de inventario anteriores conservan su lógica mediante delegación para evitar dos implementaciones de stock.

La decisión de concurrencia conserva los bloqueos de Catálogo, Escáner y Operaciones. El trabajo confirma saldo, movimientos y recibo en una sola transacción. La clave de negocio del lote sigue siendo independiente del UUID del trabajo. Los escritores anteriores se migrarán por empresa una vez que las pruebas de captura, altas, reconciliación y reintentos pasen con ambos accesos. La escritura de un lote mantiene el orden de bloqueos y la validación de saldo de la Fase 6.
