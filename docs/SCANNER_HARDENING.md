# Rastro Fase 4.1

La fase añade respaldo colaborativo, trazabilidad y evidencia privada al escáner nativo. El esquema es incremental y reutiliza los UUID de IndexedDB y los movimientos vigentes. El piloto se limita a aplicación y Supabase en loopback.

## Verificación en local

- **Supabase real** comprobó control de versiones entre operadores, dos confirmaciones concurrentes para la misma caja, ordinales diferentes de una misma foto, reintento de recibo, recuperación de recibos de Fase 4, registros de auditoría, revocación, aislamiento y recuperación de etiquetas.
- **Storage real** comprobó reserva, MIME, tamaño, verificación de SHA al leer, expiración de enlace, cuota, inaccesibilidad fuera del ámbito, retención de fotografías vinculadas y recuperación de una limpieza interrumpida.
- **Chromium con Supabase local** comprobó navegación desde la ficha a la evidencia, una foto y dos correcciones capturadas offline, recarga, respaldo de la evidencia y los cambios al reconectar, recuperación en un almacén de dispositivo vacío y consulta por otro operador autorizado. También comprobó que una corrección remota bloquea una aprobación offline obsoleta hasta que se confirme la nueva lectura.
- **Regresiones** cubren escáner y PWA anterior, catálogo de 50 000 fichas, `000034`, `00`, conciliación SAZ, sucursales y reconocimiento simulado.

La sesión local y la de prueba se crean con datos sintéticos. Los JWT de Chromium y la configuración privada se guardan temporalmente fuera del repositorio. El test de rendimiento de preparación SAZ conserva límites de 200 ms para reconstrucción y 50 ms para filtro. Hubo ejecuciones que rebasaron esos límites y el código base de la rama reprodujo el fallo con el mismo código. La conciliación y la carga por sucursal pasaron sus comprobaciones funcionales.

Los adjuntos visuales de pruebas se generan en el directorio de entregables ignorado por Git. Los proveedores externos se sustituyen por respuestas simuladas.

## Instalación del piloto

1. Iniciar Supabase local con el esquema relacional, registro SAZ, corridas, comandos de catálogo y RPC de incremento de stock.
2. Aplicar `rastro-scan-confirm.sql` actualizado y luego `rastro-scan-cloud.sql`. El primero conserva la fachada anterior y agrega un comando interno para colaboración. El segundo agrega sus tablas, funciones, índices y bucket.
3. Abrir la vista previa con `RASTRO_LOCAL_SCAN_WRITES=1`, `RASTRO_LOCAL_SCAN_CLOUD=1` y los datos publicables del Supabase local. El cliente comprueba que las dos URLs pertenezcan a loopback.
4. Autorizar la cuenta de prueba en la empresa y sucursal, y realizar un respaldo de prueba. Los borradores existentes suben con sus UUID. Un recibo anterior solo se importa si coincide con el movimiento oficial ya guardado. Se conserva IndexedDB.

```shell
node claremmscan/tests/rastro-ocr.js
node claremmscan/tests/rastro-recognition-quality.mjs
RASTRO_TEST_SCAN=1 RASTRO_TEST_SCAN_CLOUD=1 RASTRO_TEST_DEPS=/ruta/sdk-local \
  RASTRO_SUPABASE_STATUS_FILE=/ruta/estado-local.env node claremmscan/tests/rastro-supabase-http.mjs
```

Para la prueba de Chromium contra Supabase local, establecer `RASTRO_CLOUD_BROWSER_FIXTURE` a una ruta temporal exclusiva al ejecutar el test HTTP. Ese test escribe una credencial temporal de prueba. Ejecutar después `node claremmscan/tests/rastro-v2.js` con el mismo archivo y `RASTRO_CLOUD_BROWSER_SDK` apuntando al bundle UMD del SDK. Eliminar el archivo de credenciales cuando termine el ensayo.

## Riesgos y rollback

El piloto hereda membresías de empresa, con comprobación de sucursal activa. La asignación de usuarios a sucursales individuales necesita un modelo de permisos adicional si el negocio lo adopta. Los metadatos que estaban autorizados antes de una desconexión pueden permanecer localmente hasta que se vuelva a verificar la cuenta. Los comandos de servidor revalidan los permisos antes de cambiar datos. Se requiere elegir política de borrado de perfiles en dispositivos compartidos antes del despliegue comercial.

La huella perceptual orienta la revisión. Se necesita evaluación representativa de proveedores, verificación del binario con autoridad de servidor si se requiere una cadena de custodia frente a cliente modificado, y activación de la admisión OCR en todos los contratos de una instalación comercial. La política de retención conserva indefinidamente evidencias vinculadas durante el piloto. Programar limpieza y exportar copias es una operación explícita del entorno autorizado.

Para hacer rollback, detener sincronizaciones y conservar un respaldo de las tablas y del bucket. Deshabilitar `RASTRO_LOCAL_SCAN_CLOUD` y, si se necesita pausar todo registro, `RASTRO_LOCAL_SCAN_WRITES`. Se puede revertir la interfaz y mantener el esquema aditivo, almacenando las fotos y las versiones existentes. Los movimientos confirmados permanecen oficiales. El escritor anterior excluye las colas identificadas como compartidas. Antes de volver a abrir la escritura de Fase 4, conciliar capturas compartidas pendientes y recibos para evitar que un dispositivo antiguo confirme una caja que ya resolvió otro operador. El sistema de stock y el contrato original de SAZ conservan su flujo.
