# Rastro 10.5 · Experiencia operativa y demo comercial

La fase parte de Rastro 10.4.0, commit `b978f7e13dbfd706eaec8aae040f74ffc4d97a7c`. La entrega se revisa en la rama `feat/rastro-phase-10-5`. El [manifiesto del preview de Vercel](https://scamapp-git-feat-rastro-phase-10-5-rigoc.vercel.app/version.json) identifica el SHA y la huella de la compilación que se está sirviendo.

## Auditoría inicial

Antes de editar, Chromium recorrió la landing, el acceso a cuentas, la demo y las vistas de inicio, captura, inventario, ficha, revisión, movimientos, etiquetas, SAZ, reportes, configuración, empresa, trabajos y plataforma. Se guardaron 86 capturas y se ejecutaron 125 comprobaciones de diseño de la aplicación base con datos de prueba.

| Área | Hallazgo en 10.4 | Ajuste en 10.5 |
| --- | --- | --- |
| Landing y login | El CTA principal llevaba a un contacto sin habilitar. El índice tenía dos enlaces a Revisión. La pantalla de login daba poca orientación si el acceso estaba indisponible. | El CTA abre la demo. La galería tiene un enlace propio. El acceso identifica la falta de red o la indisponibilidad del servicio. |
| Inicio y navegación | El selector de rol, el reinicio y la salida ocupaban la parte superior de cada pantalla. En la simulación de plataforma aparecían enlaces operativos que regresaban a la misma vista. | La guía concentra recorridos, perfil y reinicio. La vista de plataforma muestra su propia navegación. |
| Escáner, revisión y movimientos | Procesar la foto obligaba a bajar al historial en móvil. Los estados de respaldo y confirmación podían exponer mensajes técnicos o requerir consultar varias pantallas. | La captura, el procesamiento y la revisión quedan juntos. La confirmación indica si hay recibo o si se guardó en la cola, y ofrece volver al escáner. Se conserva el corte por sesión, sucursal y corrida. |
| Inventario y ficha | Una consulta pendiente y una existencia con datos incompletos podían verse iguales. La demo no exponía la edición de precio. | El listado muestra existencia cero, pendiente o sin dato. En la demo, un administrador puede aplicar y confirmar el precio en todos los colores del estilo y corrida seleccionados. |
| Ubicaciones, fotografías y etiquetas | Los recorridos existían, pero el visitante debía encontrarlos dentro de los módulos. | La guía enlaza a la ficha, la galería y el lote de etiquetas. Se verificaron tallas, ubicaciones, imagen ampliada y simulación de impresión. |
| Integraciones, reportes y configuración | La pantalla de reportes requería seleccionar el alcance antes de mostrar datos. La exportación Excel dependía de una biblioteca externa. | La guía inicia el reporte con una sucursal seleccionada. El CSV de la demo usa el inventario de esa sucursal y lleva el precio y la unidad de cada artículo. |
| Rendimiento | Las búsquedas exactas, por talla y la paginación ya estaban implementadas en 10.4. | Se conservan las consultas e índices existentes. Las tres capturas WebP de la landing pasan de 144 876 a 129 940 bytes en conjunto. Los archivos de aplicación usan la huella de release existente. |

## Comparación visual

| Vista móvil de 390 px | 10.4.0 | 10.5.0 |
| --- | --- | --- |
| Landing y entrada a la demo | ![Landing antes](auditoria/rastro-10.5/landing-antes.webp) | ![Landing después](auditoria/rastro-10.5/landing-despues.webp) |
| Escáner y acceso a captura | ![Escáner antes](auditoria/rastro-10.5/escaner-antes.webp) | ![Escáner después](auditoria/rastro-10.5/escaner-despues.webp) |

Las galerías completas se generaron en `entregables/rastro-10.5/antes` y `entregables/rastro-10.5/despues`. Las capturas incluyen escritorio, tablet y móvil.

## Navegación y recorrido comercial

- **Sitio** → Demo → Guía. El acceso a cuentas tiene su entrada en Login.
- **Escáner** → Etiqueta de muestra de calzado o ropa → Procesar fotos → Revisar lecturas → Validar → Por confirmar → Confirmar entrada → Continuar capturando. Los movimientos de muestra aparecen en Inicio y Movimientos.
- **Inventario** → Busca `COS901` o `000034` → abre la ficha → compara corridas y sucursales → cambia el precio de una corrida, agrega una talla o asigna ubicación → consulta Fotografías y la imagen para SAZ.
- **Etiquetas** → Lotes → Simular envío a impresión → Verificar impresión → Confirmar colocación.
- **Reportes** → Selecciona una sucursal → Exporta CSV. **Integraciones** abre la conciliación de un corte sintético por separado.
- **Configuración** → Datos y versión. **Empresa** y **Trabajos** muestran las capacidades del rol. El perfil **Plataforma** es una simulación de consulta. Se cambia de rol y se reinicia desde la guía.

La demo usa una empresa, dos sucursales y datos ficticios. Mantiene los cambios entre pantallas de la misma pestaña y repone los datos al reiniciar, recargar o cambiar de rol. El OCR y la impresión de muestra son simulados. La descarga CSV se prepara con archivos locales del despliegue.

## Validación y límites

- Chromium comprobó 360, 390, 430, 768, 1024, 1280, 1440 y 1920 px, con controles adicionales a 320, 375 y 414 px. La aplicación registró 153 comprobaciones de diseño y 101 capturas. Axe no reportó infracciones en las dos resoluciones de la landing ni en las 23 vistas y estados de la aplicación revisados a 390 px.
- Las pruebas confirmaron búsqueda exacta y por talla, precio por corrida con reflejo en Inventario y CSV, captura y recibo, carga de inventario de muestra, conciliación SAZ, impresión simulada, tamaños medios y ubicación, alcance por rol y apertura offline.
- CI repite las pruebas comerciales y de producto, además de las suites de captura, medios, inventario físico, permisos y PWA. Ver [ejecuciones de la rama](https://github.com/rigohc/CLAREMM_Scan_App/actions/workflows/rastro-ci.yml?query=branch%3Afeat%2Frastro-phase-10-5).
- Quedan pendientes la aprobación de diseño, las pruebas con dispositivos físicos y la medición de latencia con red de tienda. Los límites de las consultas combinadas de 10.4 se conservan en [Mediciones de búsqueda](SEARCH_BENCHMARKS.md). Las propuestas SQL continúan fuera de la publicación.
