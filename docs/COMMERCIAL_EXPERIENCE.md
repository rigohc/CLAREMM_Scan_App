# Experiencia comercial de Rastro

**Rastro · Intelligent Inventory Platform**

**Tu inventario. Bajo control.**

[Abrir la landing local](http://127.0.0.1:57973/rastro/) · [Explorar la demo](http://127.0.0.1:57973/v2/?demo=1&origen=comercial#/inicio) · [Capturas y auditorías](../entregables/rastro-commercial/index.html)

La landing presenta Rastro a equipos de tiendas, calzado y almacenes. Abre con la vista real del producto, explica el recorrido de una etiqueta y deja elegir entre explorar la aplicación o seguir una guía. Las capturas pertenecen a Calzado Sendero, la empresa ficticia de la demo.

## Capacidades y evidencia

| Capacidad | Qué puede probar el visitante | Qué requiere un entorno de prueba |
| --- | --- | --- |
| Rastro Capture | Foto sintética, lectura de muestra, revisión y confirmación con recibo simulado. | Cámara en dispositivo real, sincronización con una cuenta aislada y validación OCR con muestras autorizadas. |
| Rastro Inventory | Dashboard, fichas, corridas, medias tallas y saldo de dos sucursales ficticias. | Catálogo de prueba autenticado y alcance por empresa, sucursal y rol. |
| Rastro Trace | Sesión, ubicación, foto y recibo de muestra enlazados en el flujo. | Persistencia de evidencia, caducidad de enlaces y acceso revocado con usuarios reales de prueba. |
| Rastro Labels | Lote, verificación de impresión simulada y colocación de muestra. | Prueba de navegador, lector e impresora térmica del equipo. |
| Rastro Operations | Movimientos, carga de muestra, recibos y reportes según el rol. | Carga de archivos representativos y ejecución con un worker persistente en staging. |
| Rastro Connect | Comparación de existencias con un corte SAZ de muestra y nota de revisión. | Conciliación de un archivo SAZ autorizado. El flujo es por archivo. |

Las seis capacidades usan la misma plataforma. Los permisos, recibos y reglas de inventario se apoyan en la aceptación de producto ya registrada. [Resultados de aceptación](PRODUCT_ACCEPTANCE.md)

## Conversión

**Explorar la demo** abre el producto. **Ver recorridos** muestra los pasos opcionales antes de entrar. **Iniciar sesión** conduce al acceso vigente de CLAREMM Scan. **Solicitar demo** y **Contacto comercial** llevan al estado público del canal. En la versión local el visitante puede explorar por su cuenta. Una copia comercial puede mostrar el correo de un buzón aprobado. El enlace abre el cliente de correo del visitante.

## Evidencia y límites

La galería contiene capturas completas a 360, 390, 768, 1024, 1440 y 1920 px. Incluye resultados de navegación y los informes móviles y de escritorio de Lighthouse. El alcance se detalla en [LAUNCH_READINESS.md](LAUNCH_READINESS.md). La publicación, el dominio y el contacto comercial siguen pendientes de decisión.
