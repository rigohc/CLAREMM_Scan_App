# Escalabilidad y estado de Rastro 10.4

La candidata mejora la selección de la consulta, la cantidad de datos que necesita el listado y la interacción mientras responde PostgreSQL. Usa el proyecto, la autenticación, las políticas, el catálogo y el Vercel existentes. Los cambios compatibles se pueden revisar y publicar sin las propuestas SQL.

El objetivo de latencia se cumple en varias lecturas ligeras del ensayo aislado. La talla con existencia, el filtro de marca y color de baja selectividad, y el estilo normalizado sin ruta literal siguen sensibles al plan y a la concurrencia. El tiempo del navegador sobre un catálogo en memoria no sustituye el de esas consultas. La mejora reduce peticiones y datos por página. La capacidad para evitar timeouts en producción queda limitada por consultas concretas.

| Área | Resultado y decisión |
|---|---|
| Escrituras de catálogo, inventario físico y SAZ | Los contratos de escritura y los eventos de dominio siguen siendo los existentes. El ensayo usa solo registros sintéticos. |
| Estilo, código y prefijos | Conservar la ruta literal y las pistas de estilo existentes. Mantener el presupuesto y el orden para las alternativas normalizadas. |
| Tallas y existencia | Exponer la cantidad de la talla y los filtros por sucursal. Investigar rutas que arranquen por la variante o las existencias. La propuesta completa de RLS empeoró esta consulta. El RPC de talla pasó la prueba funcional aislada y requiere un ensayo de latencia e integración antes de habilitarlo. |
| Orden de Nuevo León | Conservar la secuencia del corte, el cursor y el salto directo. El servidor todavía entrega las líneas de origen completas. |
| Índice de orden de estilo | El índice parcial combinado con el cambio de políticas aceleró la navegación. El índice por sí solo dejó agotarse el salto profundo en los tres intentos de 250 mil fichas. |
| Índice de talla | La evaluación de expresión deja descontar el costo de normalización solo cuando se usa el índice. Las políticas impiden extrapolar el resultado a todos los filtros y usuarios. |
| Foto, galería y PWA | Pruebas de Chrome para miniaturas, ampliaciones, cámara, dos pestañas, actualización A/B, borradores, operación pendiente y apertura offline. |
| Dashboards, Revisión y lotes | Pruebas de regresión del recorrido y de los recibos. Sigue pendiente una serie comparable de latencia y bytes por módulo y dispositivo. |
| Límites operativos | Proyección derivada, GIN/Trigram y un segundo índice para ubicaciones se mantienen como alternativas sujetas a evidencia de uso. Cuarto, zona y estante ya tienen índices de lectura. |

## Estado de publicación y validación

- Producción consultada el 11 de diciembre de 2026. Rastro **10.3.2**, SHA `8c2166207dedcf37aab78a4d51201163f45f9a33`, release `dc1bb5bd7c4734397612569da7b90268`. [Manifiesto público](https://scamapp-phi.vercel.app/version.json)
- Candidata 10.4 en el workspace. La comprobación local incluye el bloque rápido de CI, las regresiones de Chrome y las pruebas de PostgREST, ubicaciones y recibos en Supabase local.
- CI remota y despliegue de 10.4 pendientes. La candidata se revisa desde el código local y los artefactos. Cualquier SQL productivo requiere su propia aprobación.
- Diagnóstico productivo en solo lectura. El ensayo de carga, la matriz sintética de sucursales y las escrituras de prueba se ejecutaron en la instalación local existente. Safari, iOS y Android físicos quedan fuera de la verificación de dispositivo de esta fase.
