# Auditoría final de experiencia de Rastro

Se revisaron las 13 pantallas con la candidata de Rastro en Chromium. Se usaron las tipografías, componentes, espaciado y colores del sistema existente. Las observaciones por pantalla y por resolución están en la [galería local](../entregables/rastro-product-acceptance/index.html).

## Cinco fricciones prioritarias

| Fricción | Corrección y evidencia |
| --- | --- |
| Inicio y las pantallas operativas mostraban inventarios distintos en demo. | Inicio, ficha, escáner, inventario, movimientos y reportes comparten un catálogo y un saldo sintéticos. Una confirmación genera una sola entrada de historial, aporta una referencia al recibo y actualiza la disponibilidad. |
| Trabajos y Administración de empresa podían quedar fuera de la navegación móvil, y varios enlaces devolvían a la PWA histórica. | Menú Más y barra lateral usan las rutas del rol. Los módulos operativos tienen continuidad dentro de la demo. El acceso histórico sigue disponible cuando corresponde al contexto real. |
| OCR, impresión y recibos de demostración podían parecer operaciones oficiales. | El aviso de modo demo permanece visible. Captura e importación usan botones «Usar … de muestra». Los recibos y la colocación se identifican como simulados. |
| La sucursal y la empresa intervenían varias veces en un mismo flujo. | Se conservó un selector global de empresa y se retiró el duplicado del escáner. Las secciones restringidas mantienen el contexto de sucursal y muestran un camino válido según el permiso. |
| Las tablas densas y las acciones secundarias competían con la acción principal en móvil. | Se preservaron las tarjetas de inventario y el desplazamiento de las tablas en su propio contenedor. Se hicieron enfocables las tablas operativas, se ajustó el sombreado del foco y se permitieron saltos de texto en controles y avisos. |

## Revisión por componente

| Elementos | Resultado |
| --- | --- |
| Jerarquía, colores, tipografía y tarjetas | H1 por pantalla, bloques de trabajo con subtítulos y espacio para estado. El color acompaña a los textos de estado. El aviso demo usa el sistema visual de Rastro y se ajusta a la anchura disponible. |
| Tablas, filtros y formularios | Inventario cambia de tarjetas compactas a tabla según el ancho. Movimientos, Reportes y Trabajos conservan el encabezado de columnas. El desplazamiento de tablas se mantiene en el contenedor y es accesible con teclado. |
| Botones, navegación y táctil | Las acciones de captura y de confirmación se distinguen de los enlaces secundarios. Se midieron las superficies de la barra móvil. Una prueba de campo con pantalla y cámara reales sigue pendiente. |
| Diálogos y paneles laterales | Se revisaron la confirmación de carga, la confirmación de revisión, el menú móvil y los filtros de inventario. Los diálogos invocan el componente existente. |
| Toasts, errores y estados vacíos | Los errores de servicio mantienen su aviso y reintento. El estado de un corte o carga preparada se muestra antes de pedir confirmación. Consulta permite navegar al inventario de su sucursal cuando carece del permiso de operación. |
| Carga y skeletons | Se conservaron los indicadores de espera y los estados de carga existentes. Su duración depende de la operación, la red y el tamaño del catálogo. La demo no modela la espera de un proveedor externo. |

## Navegación y excepciones

- La ficha completa se conserva para los roles habilitados para catálogo. Un usuario con alcance de sucursal consulta existencias en la vista acotada y en Reportes, según sus permisos.
- Administración de plataforma conserva una perspectiva comercial separada. Entrar por Inicio con este rol conduce a Plataforma cuando no hay acceso operativo.
- La autenticación y ciertas entradas de la PWA histórica siguen ligadas al registro existente. Configuración conserva acceso a ese flujo para cuentas reales. Durante la demo esa salida está oculta.
- Los menús siguen funcionando con la PWA en modo local. Cámara, impresión y persistencia de sincronización deben verificarse adicionalmente sobre equipos de operación reales.

## Resoluciones y accesibilidad

Se comprobó el ancho de todo el documento y del contenido principal en 320, 360, 375, 390, 414, 768, 1024, 1440 y 1920 px. Inventario, Escáner, Centro de revisión y el menú Más se probaron como recorridos operativos en 390 px. Las capturas completas incluyen los seis anchos solicitados.

El análisis automatizado con axe-core no detectó infracciones en 21 estados a 390 px para las reglas WCAG A y AA ejecutadas. Las pruebas de teclado verificaron el salto al contenido, el cierre del panel con Escape y el retorno del foco al menú. Los controles de la barra móvil midieron al menos 52 px de alto. Quedan pendientes un recorrido con lector de pantalla y pruebas físicas en iOS y Android.
