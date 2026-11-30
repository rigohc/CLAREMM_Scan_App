# Matriz de validación del corte Rastro

[Abrir candidata local](http://127.0.0.1:57974/) · [Demo](http://127.0.0.1:57974/demo) · [Procedimiento de promoción](CLAREMM_PILOT_DEPLOYMENT.md)

| Caso | Evidencia |
| --- | --- |
| Rutas canónicas y /v2/ | Reescrituras de Vercel validadas por su biblioteca. Chromium abrió nueve accesos de demo por URL directa y resolvió un enlace anterior a la misma ficha con el rol original. |
| Login y configuración | Chromium rechazó una contraseña incorrecta, inició sesión con Supabase local, llegó a la ruta solicitada y cerró la sesión. El enlace anterior de cuenta llegó a /login. |
| PWA | Chromium activó el registro único, retiró un registro /v2/ de ensayo, eliminó las cachés obsoletas y recargó el escáner offline. Conservó la caché ajena, LocalStorage de las dos cuentas y el objeto de IndexedDB. |
| Cola anterior | ID original y carga preservados. La sesión local mostró la opción de recuperación para la cuenta. La aplicación deja la conciliación a la operación autorizada. |
| Seguridad y trazabilidad | Suite HTTP local de dos empresas con revocación, permisos por sucursal, Storage, recibos, aislamiento y recuperación. OCR usa el contrato de acceso del servidor. |
| Inventario | Chromium a 390 px y CPU ralentizada 4× verificó 50 000 fichas. La carga inicial tomó 619 ms y la búsqueda exacta 2 ms en esa muestra local. Se verificaron `00` y `000034`. |
| Etiquetas, importación y SAZ | Chromium verificó el recibo tras recarga, Nuevo León, la protección de Juárez y la conciliación. Se decodificó Code 128 y QR de una etiqueta sintética. |
| Compatibilidad relacional | Adopción sintética comprobada con el mismo UUID, siete clases de relaciones y conservación de objetos, movimientos, recibos y saldo. |
| Worker | Dos procesos locales, recuperación de concesión tras SIGKILL y cierre limpio con SIGTERM. |
| Producción | Censo Supabase real de solo lectura y respuesta de la URL Vercel vigente. Despliegue, altas reales y validación física permanecen pendientes. |

La landing comercial en la raíz completó la prueba de nueve resoluciones y la demo registró cero llamadas de API o solicitudes externas durante la navegación. Axe-core no halló infracciones en las reglas ejecutadas a 390 y 1440 px. [Capturas de la candidata](../entregables/rastro-cutover/comercial/index.html)

## Reproducir pruebas locales

```sh
node claremmscan/tests/rastro-cutover.mjs
RASTRO_CUTOVER_ACCEPTANCE=1 node claremmscan/tests/rastro-v2.js entregables/rastro-cutover/compatibilidad
RASTRO_PORT=57974 node claremmscan/tests/rastro-v2.js --serve
```

Para probar Auth real de laboratorio, usa el workflow `rastro-ci.yml`. Instala el manifiesto en Supabase CLI aislado, genera el fixture de navegador con `RASTRO_CUTOVER_LOGIN=1` y usa el SDK de pruebas local. El fixture contiene credenciales sintéticas, se guarda con permisos de propietario y debe quedar fuera de Git. El workflow también corre 50 000 fichas y los casos `00` y `000034`.

## Validar después de la promoción

1. Abrir presentación, acceso e Inventario con una cuenta autorizada de lectura. Comprobar la sucursal, el nombre CLAREMM y el alcance. Repetir con una cuenta acotada y otra sin acceso. Confirmar la revocación de membresía o sesión en un caso autorizado.
2. Cotejar totales por sucursal y leer una ficha conocida con corridas, medias tallas, precio e imagen. Usar búsqueda exacta `000034` y comprobar que `00` no dispara una consulta que amplíe el catálogo.
3. Abrir y recargar todas las rutas directas. Comprobar consola, estado de red y permisos. Cotejar el censo antes y después. Registrar las solicitudes de escritura observadas. La confirmación de pares, los lotes, las cargas y cualquier operación que altere stock requieren autorización específica.
4. Ensayar instalación y actualización de PWA en Chrome Android y Safari/iOS. Verificar acceso offline, conservación de capturas y regreso al hacerse disponible la conexión. Ejecutar cámara, OCR, impresora, lector y SAZ con muestras autorizadas.
5. Registrar la URL, SHA publicado, pendientes por dispositivo y evidencia. Mantener el deployment anterior disponible para revertir.

[Captura de login local](../entregables/rastro-cutover/compatibilidad/rastro-login-390.png) · [Estado de base](DATABASE_MIGRATION_STATUS.md)
