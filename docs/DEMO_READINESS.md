# Preparación de la demo comercial

La ruta /demo arranca con una organización de muestra y adaptadores en memoria. El catálogo, las cantidades, las etiquetas, las conciliaciones y los movimientos se generan para la sesión de ejemplo. La foto de la bota fue generada para esta demo. Se puede cambiar de rol y restablecer la sesión desde el banner **Modo demostración**. Restablecer vuelve a cargar la semilla en memoria y conserva las bases locales del escáner de las cuentas reales.

## Recorrido

1. Abrir el resumen y cambiar entre sucursales de ejemplo.
2. Entrar a Inventario, filtrar por color, navegar con 20, 50 y 100 fichas y buscar COS901. Abrir su miniatura, ampliar la foto y cerrarla con Escape.
3. En **Escanear**, usar la foto de calzado y la etiqueta de ropa. La detección simulada ofrece una corrida numérica y otra de CH a XG. Revisar la lectura en el Centro de revisión.
4. Consultar las etiquetas, los movimientos y las exportaciones de ejemplo. En Operaciones se puede preparar un lote sobre el catálogo de muestra.
5. Restablecer desde el banner. Volver a abrir el Escáner y comprobar que la captura agregada ya no aparece.

La automatización usa Chrome con ventanas de 320 a 1 920 px, verifica el modo sin red mediante el service worker y comprueba que la demo no consulta Supabase. La cámara de escritorio se verifica con el dispositivo simulado de Chrome. Queda pendiente la verificación física en Safari/iOS, Android y la cámara de cada dispositivo.

Safari 17.5 está instalado en el equipo de trabajo. WebDriver rechazó iniciar una sesión porque la automatización remota estaba deshabilitada. El entorno tampoco dispone de simuladores iOS ni Android. Las pruebas de tamaños de pantalla en Chrome cubren distribución y navegación.

## Galería de fotografías 10.3

En el inventario de muestra, abre **COS901 · NEGRO** y entra en **Fotografías**. La bota sintética tiene una vista de perfil y una de costuras. Desde **Administrar fotografías** puedes cambiar la principal, el orden y la imagen que usaría SAZ. **Información técnica** muestra dimensiones, formato y peso cuando están disponibles. El visor permite ampliar y recorrer las dos fotos.

**Simular sin conexión** permite comprobar el guardado local en **Cambios pendientes**. Desde esa bandeja se puede simular la reconexión. La demostración usa el mismo editor y preparación WebP/PNG. El servidor de demostración se sustituye con un adaptador en memoria. Los cambios confirmados de demostración se reinician al recargar el documento. La intención pendiente permanece en IndexedDB hasta recibir el recibo simulado. Las imágenes iniciales pertenecen al conjunto sintético de muestra.
