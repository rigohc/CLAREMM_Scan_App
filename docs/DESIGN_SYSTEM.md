# Sistema de diseño de Rastro

Especificación para la próxima etapa. El diseño sigue una interfaz de trabajo comercial con jerarquía clara, superficies claras, texto oscuro y color reservado para acciones y estados. La PWA actual conserva sus estilos mientras se validan estos criterios.

## Color y contraste

| Token semántico | Color | Uso |
| --- | --- | --- |
| `--color-ink` | Charcoal `#141714` | Texto principal, iconos y texto sobre Electric Lime. |
| `--color-surface` | White `#FFFFFF` | Fichas, formularios y diálogos. |
| `--color-action` | Electric Lime `#C9F44B` | Acción primaria y selección activa, con texto Charcoal y borde que identifique el control. |
| `--color-canvas` | Mineral Gray `#F3F5F0` | Fondo general, encabezados de tabla y regiones de lectura. |
| `--color-forest` | Forest Green `#146B53` | Acciones secundarias, enlaces, foco sobre superficies claras y éxito con texto o icono. |
| `--color-muted` | `#4D5A50` | Etiquetas auxiliares y metadatos. |
| `--color-control-border` | `#768276` | Límites de controles sobre fondo White o Mineral Gray. |
| `--color-info`, `--color-warning`, `--color-error` | `#234D77`, `#7A4200`, `#A62835` | Texto e iconos de información, advertencia y error sobre superficies claras. |

Contraste calculado con los colores entregados, en relación fondo/texto según corresponda.

| Par | Relación | Decisión |
| --- | ---: | --- |
| Charcoal y White | 18.07:1 | Texto general. |
| Charcoal y Electric Lime | 14.22:1 | Botón primario y selección. |
| Charcoal y Mineral Gray | 16.46:1 | Texto sobre el lienzo. |
| Forest Green y White | 6.45:1 | Enlace, texto de éxito o botón invertido. |
| Forest Green y Mineral Gray | 5.87:1 | Etiqueta y foco sobre el lienzo. |
| Electric Lime y White | 1.27:1 | El control requiere borde visible. |
| Forest Green y Charcoal | 2.80:1 | Reservar Forest Green para superficies claras. |

Objetivo de accesibilidad WCAG 2.2 AA. Texto normal con al menos 4.5:1, texto grande con 3:1 y contraste no textual de 3:1 cuando corresponde. Las acciones táctiles principales tendrán al menos 44 × 44 px como criterio de producto. En controles compactos se verificará el mínimo y el espaciado del criterio 2.5.8. [WCAG 2.2](https://www.w3.org/TR/WCAG22/).

## Tipografía y estructura

| Rol | Familia y peso | Tamaño inicial |
| --- | --- | --- |
| Título de módulo | Manrope 700 | 24–28 px, línea de 1.2. |
| Título de ficha o sección | Manrope 650–700 | 18–20 px, línea de 1.3. |
| Texto y formularios | Inter 400/500 | 14–16 px, línea de 1.5. |
| Acciones y encabezados de tabla | Inter 600 | 14 px. |
| Metadatos | Inter 400/500 | 12–13 px, línea de 1.4. |
| Precio, tallas y cantidades | Inter 500/600, dígitos tabulares | Mismo tamaño que la fila, alineación al final. |

Las fuentes se especifican con una familia de sistema de respaldo. La implementación evaluará fuentes locales WOFF2 y el impacto en precaché. La jerarquía debe mantenerse con la familia de respaldo en un arranque sin conexión.

Escala de espaciado de 4 px. Usar 4, 8, 12, 16, 24, 32 y 48 px. Radios de 8 px para controles y 12 px para superficies. La tabla densa parte de filas de 40 px con acceso a una vista cómoda. Reservar la sombra para capas superpuestas. La transición de controles ocupa 120–180 ms, respeta `prefers-reduced-motion` y evita recorrer posiciones en estados de carga.

## Componentes reutilizables

| Componente | Contrato de experiencia |
| --- | --- |
| Botón y botón con icono | Variantes primaria, secundaria, discreta y destructiva. Etiqueta con verbo. Foco visible, estado ocupado, prevención de doble envío y confirmación solo cuando la acción lo amerita. |
| Campo y selector | Etiqueta persistente, descripción, valor e incidencia al lado del campo. Un error conservable mantiene lo escrito. Tallas usan teclado decimal, cantidades usan enteros y estilos son texto para conservar ceros. |
| Formulario de edición | Muestra valor previo y propuesto, sucursal y corrida donde apliquen. Permite guardar y cancelar con teclado. Precio e imagen protegidos solicitan confirmación explícita conforme a las reglas. |
| Tabla y lista | Un adaptador de filas y acciones compartido por densidades. Estados de consulta, sin coincidencias, sin inventario, sin permiso y sin conexión distinguibles. Encabezados semánticos y orden accesible. |
| Diálogo y panel lateral | Foco inicial y devolución al control de origen, cierre por teclado y lectura del título. Si la tarea tiene varios pasos o muchas filas, usar pantalla completa en móvil. |
| Tarjeta y ficha compartida | Identidad, foto, metadatos, corridas, existencias por talla y sucursal, precio, estado SAZ y acciones según permiso. El modo compacto deriva del mismo contrato. |
| Estado y notificación | Texto e icono para confirmada, pendiente, en revisión, rechazada, dato desactualizado y sin permiso. Aviso de éxito discreto y un registro accionable para fallas parciales. |
| Navegación y contexto | Un shell con módulo activo, empresa, sucursal, usuario, estado de conexión y contador de pendientes cuando exista. El selector conserva contexto visible en los flujos de escritura. |
| Selector de corrida y cuadrícula de tallas | Identificar selección y unidad. Mostrar rango, línea e incremento. Totales y tallas de la vista responden a la corrida seleccionada. Cantidad vacía y cero tienen significados distintos según el flujo. |
| Evidencia fotográfica y cámara | Mostrar permiso, cámara activa, archivo, progreso y resultado por foto. Mantener cámara manual, elección de archivo y entrada manual accesibles. |

Para los controles interactivos, especificar reposo, hover, foco visible, presionado, selección, deshabilitado, ocupado e inválido cuando corresponda. Los mensajes asíncronos deben anunciar cambios relevantes con regiones vivas. El bloqueo temporal conserva la acción visible. Una notificación efímera no reemplaza un recibo o un error por fila.

## Diseño por dispositivo

| Dispositivo | Navegación | Superficie de trabajo |
| --- | --- | --- |
| Móvil hasta 767 px | Barra inferior con Inicio, Escáner, Inventario y Más. Contexto en cabecera compacta. | Cámara y captura manual a pantalla completa. Una tarjeta por fila. Tabla crítica en lista de datos o contenedor desplazable con encabezados. Acciones primarias alcanzables sin tapar el foco. |
| Tablet 768–1199 px | Barra lateral compacta y selector de contexto visible. | Patrón lista–detalle donde haya ancho. Modo de una columna al girar o con teclado abierto. Revisión de lotes con panel de detalle persistente. |
| Escritorio desde 1200 px | Barra lateral con módulos y acciones de sesión agrupadas. | Tabla con buscador y filtros persistentes, ficha lateral o ruta profunda, panel de diferencias en importación. Densidad ajustable sin cambiar permisos ni campos. |

Probar anchos de 320, 375, 414, 768, 1024, 1280 y 1440 px, zoom hasta 200 %, teclado, lector de pantalla, orientación y PWA instalada. Verificar que un campo de edición conserve foco al actualizarse el stock, que un error se anuncie una sola vez y que exista alternativa a gestos y cámara. [WCAG 2.2](https://www.w3.org/TR/WCAG22/).

## Criterios para adoptar el sistema

- Definir tokens en un punto, consumir sus nombres semánticos en los componentes y mantener contraste en estados reales y al variar el tema. Los colores suministrados son la referencia exacta.
- Mantener los formatos y reglas de negocio al reemplazar una superficie. Los colores amarillo y verde de los lotes SAZ conservan su significado y se acompañan de rótulos.
- Registrar los estados vacíos y de validación con datos aislados de QA. Los indicadores mostrados a operación provienen de fuentes confirmadas.
- Validar cada componente primero en el flujo más exigente y reusarlo en el siguiente módulo antes de crear variantes.

[Arquitectura de información](INFORMATION_ARCHITECTURE.md) · [Flujos](USER_FLOWS.md) · [Auditoría](UX_AUDIT.md)
