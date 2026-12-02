# Operación del piloto CLAREMM

Verificación del 1 de diciembre de 2026, hora del centro de México. Rastro sigue pendiente de publicación. El dominio vigente entrega CLAREMM Scan v17. [Dominio vigente](https://scamapp-phi.vercel.app/)

## Estado del corte

| Control | Evidencia |
| --- | --- |
| GitHub | `main` local y remoto en `53cb9332a4aab4a10ebfd207ae8c463652c4caad`. La candidata `feat/rastro-v2-shell` está en `4b061b9bf6252f660b5c32ed5fcd38cd8aaa6cc8`, 13 commits por delante. La consulta autenticada devolvió cero PR para esa rama hacia `main`. |
| Recuperación | La etiqueta local `pre-rastro-cutover-claremm-20261130` apunta al commit de `main` indicado. La etiqueta está pendiente de publicación. |
| CI | Pasó `quick`. La integración terminó al esperar `DevToolsActivePort` antes de ejecutar la regresión de etiquetas. En esa ejecución sí pasaron auditoría SQL, aislamiento entre dos empresas, adopción sintética y recuperación del worker. [GitHub Actions](https://github.com/rigohc/CLAREMM_Scan_App/actions/runs/46811865729/job/143224002992) |
| Code 128 y QR | El SHA remoto ya contiene la verificación de los dos códigos con Poppler y ZBar. Ambos se leyeron correctamente en Ubuntu 24.04 en la revisión local anterior. La ejecución remota reciente se detuvo antes de ese paso. |
| Vercel | GitHub reporta éxito para el deployment vinculado a `main` y el preview candidato. El dominio devuelve la aplicación anterior y el endpoint público carece de `pilot`. Las variables de Production fueron configuradas por el propietario. Su efecto sobre Rastro queda pendiente de verificar en el deployment correspondiente. [Deployment asociado a `main`](https://vercel.com/rigoc/scamapp/Bu2FtB6Vgw8Bb5GcSULZUhT9zBLZ) · [Preview candidato](https://vercel.com/rigoc/scamapp/2xorA1KfHjUtnNDGgrVEqauMUG2v) |
| PostgreSQL | `claremm-preflight` abrió sin interacción una sesión PostgreSQL 17.11. El preflight acabó con `ROLLBACK`. Excluida la marca de tiempo, el catálogo, el inventario de buckets y el historial coincidieron con el preflight previo. [Auditoría](PILOT_DATA_QUALITY.md) |
| Respaldo | Los bytes, la restauración y el cotejo de los respaldos reales siguen pendientes. Se preparó una imagen AES-256 fuera de Git. La revisión automática rechazó exportar PostgreSQL/Auth y los objetos privados a ese destino local sin autorización explícita. |
| Dispositivos | Cada responsable debe conciliar la cola antigua de sus navegadores y PWA con los recibos históricos. La verificación local confirma conservación del almacenamiento del navegador durante el corte. |

## Orden del corte

1. Confirmar backup de PostgreSQL con Auth y metadatos y una copia separada de los bytes de Storage. Registrar el corte, SHA-256, rutas, tamaños y resultado de la restauración aislada. Acordar una ventana con los escritores si se requiere una instantánea común. [Respaldo y recuperación](BACKUP_AND_RECOVERY.md)
2. Conciliar las colas por dispositivo con `inventory_movements_relational.import_key` y conservar los identificadores originales. Registrar por separado los eventos aplicados y los que requieran decisión. La conciliación no autoriza reproducir eventos.
3. Identificar una cuenta CLAREMM `viewer` y probar sus lecturas y los límites del servidor. Mantener `RASTRO_PILOT_SCHEMA_READY`, `RASTRO_PILOT_ADOPTED` y `RASTRO_PILOT_WORKER_READY` en `0` y las capacidades avanzadas vacías para el piloto inicial. [Matriz de capacidades](PILOT_CAPABILITY_MATRIX.md)
4. Obtener CI verde para el SHA que se publicará. Revisar la candidata completa y que la rama de producción de Vercel sea `main`. Confirmar el deployment anterior recuperable, publicar la etiqueta e integrar la candidata tras superar los controles. [Procedimiento de promoción](CLAREMM_PILOT_DEPLOYMENT.md)
5. Verificar SHA servido, landing, login, demo, rutas de la app y redirecciones. Cotejar existencias por sucursal y fichas de referencia, precio, corridas, tallas e imagen. Revertir el alias al deployment anterior si fallan Auth, la lectura o el contrato de los agentes. [Aceptación](PILOT_UAT.md)

El cambio de la Fase 9 se limita al arranque de Chromium en pruebas. Amplía el plazo de arranque, conserva los tiempos de las aserciones de la aplicación y registra el error del proceso. El cambio espera un CI remoto del SHA correspondiente.

## Compatibilidad con los agentes

El contrato histórico en `/api/v1` cubre catálogo, corridas, sucursales, previsualización y aplicación de cargas, corrección de tallas, historial y revisión. Hay 1,351 movimientos de CLAREMM con prefijo `api-v1:`. Antes de adopción, vincular esa actividad con el consumidor, responsable, organización, sucursal, rutas, tipo de autenticación y última actividad desde los registros de Vercel. Esa lista de consumidores activos sigue pendiente de confirmación del propietario. El agente histórico rechaza escrituras de empresas gestionadas cuando el servidor devuelve `managed_org`. [Contrato API](../claremmscan/README.md#api-de-carga-por-sucursal-apiv1) · [Handler](../claremmscan/api/v1.js)

Los controles de operación pendientes son el respaldo real verificable, una identidad `viewer`, la conciliación por dispositivo, el CI del SHA final y el recorrido en el preview protegido. Las cinco [pruebas de aceptación operativa](PILOT_UAT.md) separan la evidencia local de la que requiere el dominio publicado.
