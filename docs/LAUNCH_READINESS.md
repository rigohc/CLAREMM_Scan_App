# Preparación del lanzamiento de Rastro

**Estado** · Experiencia comercial probada en local. Rastro sigue como candidata para staging. [Landing local](http://127.0.0.1:57973/rastro/) · [Galería de seis resoluciones](../entregables/rastro-commercial/index.html) · [Resultados de navegador](../entregables/rastro-commercial/mediciones.json)

## Validación de la experiencia

- La portada, las anclas, el estado de contacto, los recorridos de teclado y el regreso desde la demo funcionan en Chromium.
- La prueba abrió los nueve accesos al producto, agregó una foto de muestra y recargó la demo sin red mediante el service worker de Rastro V2.
- El recorrido comercial y la demo registraron cero solicitudes a orígenes externos y cero llamadas a API, Auth, Storage o PostgREST. La comprobación de la ruta de acceso histórico se hizo después de medir el aislamiento.
- **Iniciar sesión** abre el formulario vigente de CLAREMM Scan. La regresión local verificó que la raíz y su manifest siguen disponibles. Queda pendiente probar el inicio de sesión con una cuenta de staging de esta experiencia comercial.
- Se midieron controles desde 320 hasta 1920 px, sin desbordamiento horizontal. Axe-core 4.10.3 no detectó infracciones en las reglas WCAG ejecutadas a 390 y 1440 px. Quedan pendientes las pruebas físicas de accesibilidad.

## Lighthouse

| Perfil | Rendimiento | Accesibilidad | Buenas prácticas | SEO | LCP | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Móvil simulado | 100 | 100 | 100 | 66 | 1.7 s | 0 |
| Escritorio | 100 | 100 | 100 | 66 | 0.5 s | 0 |

Lighthouse 13.0.0 y Chrome Headless 158 sobre macOS 14.5 Intel con Node 24.8.0, servidor en loopback y perfiles de Lighthouse por defecto. En esta medición el peso transferido fue de 180 KiB en móvil y 217 KiB en escritorio. Los tiempos son de laboratorio. El `noindex` deliberado de previsualización provoca el fallo de rastreabilidad del perfil SEO. Los archivos incluyen sus ajustes y las auditorías individuales. [Informe móvil](../entregables/rastro-commercial/lighthouse-mobile.report.html) · [Informe de escritorio](../entregables/rastro-commercial/lighthouse-desktop.report.html)

## Reproducir la evidencia

Con un navegador Chrome disponible, ejecutar desde el repositorio.

```sh
RASTRO_PORT=57973 node claremmscan/tests/rastro-v2.js --serve
```

En otra terminal, generar las capturas y pruebas. Añadir `RASTRO_AXE_SCRIPT` con la ruta al archivo `axe.min.js` si se quiere repetir la auditoría de accesibilidad del recorrido.

```sh
RASTRO_COMMERCIAL_ACCEPTANCE=1 node claremmscan/tests/rastro-v2.js entregables/rastro-commercial
npx --yes lighthouse@13.0.0 http://127.0.0.1:57973/rastro/ \
  --chrome-flags='--headless=new' --no-enable-error-reporting \
  --output=html --output=json --output-path=entregables/rastro-commercial/lighthouse-mobile
npx --yes lighthouse@13.0.0 http://127.0.0.1:57973/rastro/ \
  --preset=desktop --chrome-flags='--headless=new' --no-enable-error-reporting \
  --output=html --output=json --output-path=entregables/rastro-commercial/lighthouse-desktop
```

En una máquina con otra instalación, definir `RASTRO_CHROME` para las pruebas de Chromium y `CHROME_PATH` para Lighthouse. [Documentación de Lighthouse CLI](https://github.com/GoogleChrome/lighthouse/blob/main/readme.md#using-the-node-cli)

## Pendiente antes del lanzamiento

1. Aprobar el dominio, los enlaces de autenticación y un buzón o servicio de contacto con responsable y aviso de privacidad.
2. Ensayar el artefacto en el host de staging autorizado, con acceso restringido y `noindex`. Repetir inicio de sesión, roles, regreso, PWA y compatibilidad en Safari/iOS y Android físico.
3. Validar con muestras autorizadas cámara, OCR, lector, impresora, colocación y corte SAZ por archivo. [Lista de validación de la candidata](RELEASE_CHECKLIST.md)
4. Tras la aprobación comercial, activar canonical, Open Graph y sitemap en una copia exportada. Validar que la aplicación y las rutas privadas sigan fuera del índice. [Arquitectura de la landing](LANDING_PAGE_ARCHITECTURE.md)
