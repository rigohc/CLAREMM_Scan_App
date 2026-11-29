# Fase 4 de Rastro

El Escáner y el Centro de revisión funcionan como módulos nativos en las rutas `/v2/#/escaner` y `/v2/#/revision`. Las sesiones conservan el orden físico, las ubicaciones y la evidencia. La revisión permite corregir una lectura, elegir una ficha, adjuntar una aclaración, escalarla a catálogo, reconocer otra caja física, rechazar o confirmar. La confirmación oficial se habilita con la bandera del entorno de pruebas y reutiliza `StockIncreased`.

## Estados

```mermaid
stateDiagram-v2
    [*] --> Capturada
    Capturada --> Pendiente_proceso : Fotografía
    Capturada --> Por_revisar : Lectura manual
    Pendiente_proceso --> Procesando : Acción de lote
    Procesando --> Por_revisar : Evidencia y propuestas guardadas
    Procesando --> Error_OCR : Error recuperable
    Error_OCR --> Procesando : Reintentar
    Error_OCR --> Por_revisar : Lectura manual de la foto
    Por_revisar --> Por_revisar : Corregir, cotejar, aclarar o escalar
    Por_revisar --> Lista : Lectura validada
    Por_revisar --> Rechazada : Rechazo o duplicado
    Lista --> Pendiente_sync : Confirmación humana
    Pendiente_sync --> Confirmada : Recibo de Supabase
    Pendiente_sync --> Error_envio : Error recuperable
    Pendiente_sync --> Por_revisar : Conflicto de ficha
    Pendiente_sync --> Rechazada : Duplicado confirmado por el servidor
    Error_envio --> Pendiente_sync : Reintentar el mismo evento
    Confirmada --> [*]
    Rechazada --> [*]
```

## Verificación

| Prueba | Cobertura |
| --- | --- |
| Chromium y PWA | Cámara virtual, captura, evidencia, revisión, producto compartido y diseño entre 320 y 1 920 px. La recarga offline conserva la captura pendiente. Al reconectar, el adaptador simulado en loopback confirma una sola vez y las vistas muestran el movimiento. Se probaron la PWA original, la carga por sucursal y la conciliación SAZ |
| Escenarios de IndexedDB | Una foto con dos cajas idénticas, duplicado exacto por huella, aclaración, código erróneo, color desconocido, candidatos ambiguos, talla equivalente y fuera de corrida, estilo nuevo, cambio de sucursal y ubicación, cola después de recarga, falla OCR, cierre y recuperación de sesión y respuesta tardía |
| Supabase local aislado | Sesiones autenticadas, dos operadores, tres cajas, una foto repetida desde otra cuenta, reintento del evento, talla fuera de corrida, permiso revocado, empresa ajena y lecturas actualizadas de inventario, ficha, historial y dashboard |
| Contrato OCR | Gemini y OpenAI simulados, opción de transcripción literal y respuesta compatible de la PWA anterior |
| Regresión de inventario | Búsqueda con 50 000 fichas, `000034`, `00`, filtros, corridas, cargas, exportación y reglas SAZ |

La medición de lotes usa Chromium local, fotografías sintéticas y un proveedor y escritor simulados. La columna de preparación mide hash, decodificación y compresión. El guardado y el procesamiento se miden como lotes separados. La media de confirmación incluye IndexedDB y el escritor de prueba. Los tiempos de consulta corresponden al catálogo sintético. El heap es crecimiento máximo observado en muestras de JavaScript y depende del recolector. El tamaño indicado es lógico, sin índices ni sobrecarga de IndexedDB.

| Fotos | Preparación total | Guardado total | Procesamiento total | OCR simulado total | Consulta total | Confirmación media | Evidencia + metadatos | Crecimiento heap | Solicitudes / errores / reintentos |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 25 | 145 ms | 372 ms | 298 ms | 0.4 ms | 2.5 ms | 12.94 ms | 0.63 MiB | 2.18 MiB | 25 / 0 / 0 |
| 100 | 823 ms | 1 444 ms | 1 749 ms | 0.7 ms | 10.7 ms | 18.45 ms | 2.51 MiB | 9.34 MiB | 100 / 0 / 0 |
| 500 | 5 124 ms | 7 728 ms | 8 741 ms | 2.6 ms | 33.1 ms | 20.30 ms | 12.53 MiB | 0 MiB observado | 500 / 0 / 0 |

El lote funcional independiente simuló una falla del proveedor y la pérdida de una respuesta después de aplicar stock. Los reintentos conservaron dos recibos para dos cajas. Las pruebas no hicieron llamadas a Gemini u OpenAI reales. El costo de reconocimiento queda por medir con telemetría de un entorno autorizado.

### Repetir las pruebas

```shell
node claremmscan/tests/rastro-ocr.js
RASTRO_SCAN_BENCHMARK=1 node claremmscan/tests/rastro-v2.js entregables/rastro-phase4
RASTRO_TEST_SCAN=1 RASTRO_TEST_DEPS=/ruta/sdk-local RASTRO_SUPABASE_STATUS_FILE=/ruta/estado-local.env \
  node claremmscan/tests/rastro-supabase-http.mjs
```

Para el último comando se requiere el esquema relacional local, las reglas de corridas y SAZ, el Storage de inventario, los comandos de catálogo y `rastro-scan-confirm.sql`. El servidor de vista previa usa `RASTRO_LOCAL_SCAN_WRITES=1` junto con la URL y la clave publicable del Supabase local. La app comprueba que ambos servidores estén en loopback. Las seis capturas se generan en `entregables/rastro-phase4`. Los PNG quedan en la carpeta local de entregables ignorada por Git.

| Vista | Desktop | Tablet | Mobile |
| --- | --- | --- | --- |
| Escáner | [1440 px](../entregables/rastro-phase4/rastro-scanner-1440.png) | [768 px](../entregables/rastro-phase4/rastro-scanner-768.png) | [375 px](../entregables/rastro-phase4/rastro-scanner-375.png) |
| Centro de revisión | [1440 px](../entregables/rastro-phase4/rastro-review-1440.png) | [768 px](../entregables/rastro-phase4/rastro-review-768.png) | [375 px](../entregables/rastro-phase4/rastro-review-375.png) |

## Riesgos y rollback

La evidencia y las escalaciones se conservan en el dispositivo y la cuenta que capturó. La sincronización de revisión entre usuarios y dispositivos requiere Storage privado y un protocolo de permisos. El piloto reconoce archivos y cámara virtual en Chromium. El flash requiere hardware compatible. Los tiempos y la precisión de los proveedores deben medirse con etiquetas y dispositivos representativos antes de habilitar un piloto productivo. La prevención de repetición exacta cubre bytes idénticos y movimientos del flujo nativo. Una imagen recortada o reexportada y el ingreso de una misma caja por un flujo antiguo requieren revisión operativa.

Para desactivar nuevas confirmaciones, quitar `RASTRO_LOCAL_SCAN_WRITES` y reiniciar el servidor de prueba. Para revertir la interfaz, revertir el commit y desplegar de nuevo el shell de la rama. Conservar las bases locales, fotos, intenciones y recibos mientras existan capturas pendientes. El adaptador es aditivo y puede quedar sin invocaciones. Mantener los movimientos oficiales en Supabase y utilizar los eventos existentes para cualquier corrección posterior.
