# Recorrido de demostración de Rastro

[Abrir Rastro en local](http://127.0.0.1:57972/v2/?demo=1) · [Galería y mediciones](../entregables/rastro-product-acceptance/index.html)

La empresa ficticia es **Calzado Sendero**. Juárez de muestra y Nuevo León de muestra comparten un catálogo hipotético. Se reutilizan códigos cortos para poder reproducir casos como `000034` y las corridas de `COS901`. Las imágenes de evidencia se generan como JPEG sintéticos. La actividad confirmada solo cambia el estado en memoria de la pestaña. Volver a cargar la página o cambiar el rol reinicia la sesión de demo.

## Explorar cada rol

1. **Administración de empresa** · Entra con `?demo=1&rol=admin`. Abre Inicio, selecciona la sucursal y compara el total con Inventario. Busca `COS901`, elige Negro y alterna las corridas y sucursales. Revisa la ficha, fotografías e historial.
2. **Encargado de sucursal** · Elige este rol o abre `?demo=1&rol=branch#/inventario`. Consulta `000034`. Revisa Reportes y Movimientos de Nuevo León de muestra.
3. **Operación de inventario** · Abre `?demo=1&rol=operator#/escaner`. Selecciona **Usar foto de muestra**, **Procesar fotos** y **Revisar lecturas**. Abre la última lectura pendiente. Si aparece el aviso de duplicado, marca que es otra caja física. Sigue **Validar lectura** y **Confirmar pares** hasta ver el recibo simulado.
4. Sigue como operador. Abre **Etiquetas** y entra en **Lotes**. Selecciona el lote de muestra y usa **Enviar a impresión**, **Verificar impresión** y **Confirmar impresión**. Confirma la colocación y revisa el estado **Colocada**. Puedes descargar el PDF para inspeccionarlo.
5. **Consulta** · Abre `?demo=1&rol=viewer#/revision`. Revisa el alcance de lectura y usa el enlace a inventario de sucursal. El permiso de consulta impide confirmar pares.
6. **Administración de plataforma** · Abre `?demo=1&rol=platform#/plataforma`. Explora la empresa de muestra y su estado. El cambio de rol ocurre solo dentro de la demo.

## Carga, conciliación y administración

1. Como administrador, abre `?demo=1&rol=admin#/movimientos/carga`. Selecciona **Nuevo León de muestra**, toca **Usar carga de muestra**, escribe un motivo y confirma la carga. Revisa el recibo y el movimiento por talla. Vuelve a Inicio o Inventario para cotejar el saldo de muestra.
2. En la misma pestaña, abre Integraciones y selecciona **Nuevo corte** o navega a `#/integraciones/nuevo`. Usa **Usar corte de muestra**, comprueba la diferencia, escribe un motivo y registra la revisión. El corte conserva el saldo de la sucursal.
3. Abre Reportes, Trabajos y Administración de empresa. Consulta la operación, los estados de cola, las políticas y los usuarios de muestra. Las pantallas de catálogo y administración que cambian metadatos reales se exploran en lectura dentro de esta demo.

Las fotos usan un reconocedor local de resultados predefinidos. La impresión recorre los estados en memoria. Los indicadores se derivan del catálogo y de los recibos sintéticos de la sesión.

## Reproducir desde el repositorio

Iniciar el servidor con Node y abrir el puerto loopback que se muestra en la consola.

```sh
RASTRO_PORT=57972 node claremmscan/tests/rastro-v2.js --serve
```

Ejecutar la galería con Chrome/Chromium instalado. Define `RASTRO_CHROME` si el ejecutable está fuera de la ubicación habitual.

```sh
RASTRO_PRODUCT_ACCEPTANCE=1 node claremmscan/tests/rastro-v2.js entregables/rastro-product-acceptance
```

Para repetir el análisis automatizado en 390 px, instala `axe-core@4.10.3` en un directorio temporal y proporciona la ruta a `axe.min.js` en `RASTRO_AXE_SCRIPT` al ejecutar el mismo comando. El proceso genera `index.html`, `mediciones.json` y las capturas. El directorio de evidencias está excluido de Git.
