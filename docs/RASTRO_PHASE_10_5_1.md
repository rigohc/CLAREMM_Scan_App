# Rastro 10.5.1 · Candidata comercial

La candidata parte del commit `c09baecd72e997c312466037698e14b09ae8394a` de Rastro 10.5.0. El [preview protegido](https://scamapp-git-feat-rastro-phase-10-5-1-rigoc.vercel.app/demo?origen=comercial) de la rama `feat/rastro-phase-10-5-1` queda a la espera de aprobación expresa para integrar a `main`.

## Ajustes comerciales

- Inicio pone **Capturar** e **Inventario** junto al resumen. En móvil los seis indicadores ocupan dos filas. El periodo de actividad usa intervalos enteros según el máximo de capturas.
- **Revisar captura actual** abre la foto del flujo dentro de su sesión. **Centro de revisión** abre la cola general. El botón **Continuar capturando** vuelve a la sesión de origen.
- La demo restaura catálogo, movimientos, recibos, lecturas y fotos, tallas, ubicaciones, galería, etiquetas y reportes guardados. La sucursal seleccionada se conserva al recargar. La demostración se reinicia desde su guía.
- La demo usa un identificador en `sessionStorage` y almacenes de IndexedDB propios, con datos separados por rol. La consulta de prueba incluye un marcador de autenticación y bloquea la apertura de almacenes operativos. El cliente de Supabase y los proveedores OCR reales quedan fuera de la inicialización de la demo.

## Checklist de aceptación comercial

| Comprobación | Evidencia funcional |
| --- | --- |
| Landing → demo → Capturar | Un visitante abre Calzado Sendero sin cuenta e inicia la captura desde Inicio. |
| Escanear → revisar → confirmar | Etiqueta sintética, revisión de la foto, recarga antes de confirmar, un recibo después de confirmar y recargar. |
| Inventario y movimientos | COS901 refleja una unidad adicional en la ficha y el resumen. El historial conserva el movimiento. |
| Precio por corrida | El precio de muestra se confirma y permanece visible después de recargar. |
| Talla y ubicación | Se crea media talla con saldo cero. La ubicación reaparece tras recargar. El intento de repetir la misma talla recibe un aviso. |
| Reportes y exportación | Se retoma la sucursal tras recargar Reportes. El CSV de esa sucursal contiene COS901 y el precio de muestra. |
| Fotografías y PWA | La prueba de medios confirma que la imagen local reaparece al recargar. La suite PWA cubre apertura offline y actualización segura con dos pestañas. |
| Privacidad y facturación | El recorrido funciona con datos sintéticos, sin peticiones de API u OCR, sin credenciales de cliente y sin pasos de facturación. |
| Responsive y capturas | Chromium cubre 360, 390, 430, 768, 1024, 1280, 1440 y 1920 px, además de 320, 375 y 414 px. Evidencia en `entregables/rastro-10.5.1`. |

## Punto de recuperación y rollback

El punto de recuperación es la etiqueta [rastro-v10.4.0](https://github.com/rigohc/CLAREMM_Scan_App/tree/rastro-v10.4.0), SHA `b978f7e13dbfd706eaec8aae040f74ffc4d97a7c`, release `bbe05aa7e4c9f1512533bde0a637ea99`, [deployment C5EpEuifgnuQL1MdXd18iRJCGP8o](https://vercel.com/rigoc/scamapp/C5EpEuifgnuQL1MdXd18iRJCGP8o). Es el deployment vigente durante la revisión.

1. Mientras la candidata siga en Preview, conserva el dominio productivo en 10.4.0 y corrige la rama candidata si la revisión encuentra un bloqueo.
2. Si hay una incidencia después de una futura promoción aprobada, selecciona el deployment 10.4.0 en **Instant Rollback** del proyecto `scamapp`. La alternativa de CLI en el mismo proyecto es `vercel rollback scamapp-11gq5rvkq-rigoc.vercel.app --scope rigoc`. [Procedimiento oficial de Vercel](https://vercel.com/docs/instant-rollback)
3. Comprueba que [version.json de producción](https://scamapp-phi.vercel.app/version.json) vuelva a servir 10.4.0 y su SHA. Valida una sesión existente, una búsqueda y una ficha en solo lectura. Deja que el actualizador de Rastro aplique el shell cuando sea seguro.
4. Documenta la incidencia. Si el código ya llegó a `main`, prepara el cambio de reversión o corrección en otra rama para revisión. Vercel suspende la asignación automática de dominios tras un rollback hasta promover un deployment revisado. Conserva IndexedDB, cachés y operaciones pendientes del usuario. Este release no requiere una reversión de esquema.

## Limitaciones conocidas

- La persistencia está acotada a la pestaña y al rol. Si el navegador bloquea el almacenamiento local, la demo avisa y sigue funcionando en memoria. Las instantáneas sin actividad durante siete días se eliminan al abrir la demo.
- El Preview requiere autorización de Vercel del equipo. El recorrido se comprueba en Chromium con datos sintéticos y con la compilación de la misma huella que publica Vercel.
- Quedan pendientes la validación en equipos e impresoras físicas, las mediciones con red de tienda y los límites de búsqueda de [10.4](SEARCH_BENCHMARKS.md). GitHub Actions mantiene el aviso sobre el runtime de las acciones actuales. Facturación y suscripciones quedan fuera del recorrido de visita.
