# Búsqueda de inventario de Rastro

La fase 10.4 conserva el repositorio de inventario y el contrato de identidad comercial de Rastro. `ClaremmInventorySearch.plan` decide cuándo puede consultarse un estilo. `inventory-domain.mjs` interpreta la talla y la ubicación en el buscador de Inventario. `inventory-repository.mjs` aplica la empresa, las sucursales autorizadas, los filtros, el cursor y la proyección. La pantalla y la demo usan esas mismas reglas de entrada.

| Consulta o filtro | Ruta elegida |
|---|---|
| `V`, `VI`, `00` | Esperar un término más específico. |
| `000034`, `005807 BLANCO`, `COS901` | Estilo exacto con las escrituras admitidas por el plan. El código mostrado conserva sus ceros. |
| Código de barras | Igualdad literal. Los códigos de 8 y 12–14 dígitos se prueban directamente. |
| `VIT`, `COS` | Prefijo autorizado. Las sugerencias acotadas aprovechan el RPC de pistas existente cuando está disponible. |
| `FLEXI NEGRO`, `OCMI GRIS` | Marca y color específicos en una consulta cuando coinciden. La alternativa textual se ejecuta cuando esa ruta queda vacía. |
| `LIBETY TEXTIL` | Marca y acabado, material o clasificación mediante el filtro textual. |
| `23`, `23.0`, `23.5`, `40`, `CH`, `M`, `G`, `XL`, `FLEXI 23.5` | Variante registrada. Un entero breve admite estilo o código exacto y después talla. «Talla 23» elige directamente la talla. Al elegir una sucursal, la búsqueda de talla exige que la variante tenga existencia positiva allí, salvo que se escoja explícitamente «Sin existencia». |
| `Estante A-03`, `Cuarto 02`, `Zona A`, `Sin ubicación` | Aplicar el filtro físico correspondiente sobre las asignaciones activas de la sucursal. |

Los filtros admiten marca, color, acabado, material, tipo, línea, sublínea, proveedor, corrida, talla, rango de precio, presencia de existencia, estado SAZ y ubicación. Los registros inactivos se consultan desde la opción administrativa existente. El esquema puede resolver el código de barras y estilo. La etapa mantiene el identificador interno de origen fuera del campo de SKU comercial hasta que exista ese dato en el catálogo.

Las equivalencias de espacios y los alias reconocidos respetan las reglas del catálogo. Se conservan `NEGRO BLANCO` y `BLANCO NEGRO` como identidades distintas. Se deja la tolerancia tipográfica para una evaluación con términos que la tienda haya corregido. Un índice de trigramas tendría sentido para texto con relevancia medida y no para códigos o estilos.

## Páginas, existencias y medios

El listado usa cursores con el ID como desempate. Los saltos a una página arbitraria usan el desplazamiento directo si la página carece de ancla. Se conservan 20, 50 y 100 resultados, la primera y última página y la navegación intermedia. El total puede actualizarse en segundo plano. La interfaz indica su estado. El corte de Nuevo León conserva la posición del Excel, consulta una ventana inicial acotada y comparte las posiciones filtradas entre el conteo y la página profunda.

La talla física se muestra por separado del total de la ficha. La existencia dentro de corrida, la discrepancia fuera de corrida y la existencia reportada a SAZ tienen valores distintos. Una proyección sin datos para calcular la existencia muestra «Existencia pendiente de consulta». Las rutas amplias pueden leer claves primero e hidratar la página como conjunto. Solo se consultan ubicaciones cuando se activa la columna o el filtro. Las miniaturas consultan metadatos en lote al acercarse a la vista. La firma de fotografías y el visor continúan en sus adaptadores existentes. El buscador y la exportación de fotos cargan sus módulos al abrirlos. Los recursos siguen incluidos en el shell del release para el funcionamiento offline.

## Sesión, tiempos y cambios de datos

La caché queda ligada al repositorio de una sesión con empresa, usuario y permisos. Cada entrada incorpora las condiciones que determinan el resultado, incluida la sucursal, la posición y el modo. Las peticiones en curso comparten el mismo trabajo mientras exista un consumidor. Volver a una página abierta o limpiar la búsqueda recupera una copia en memoria. Las transiciones de sesión crean otro repositorio.

La espera al escribir se ajusta al tipo de término. Una consulta posterior cancela la anterior y sus precargas. Las sugerencias tienen un presupuesto de 1.8 s y la búsqueda completa uno de 8 s para el conjunto de peticiones. Esos presupuestos son del navegador. Cuando hay una búsqueda nueva y todavía se ve la anterior, las acciones de esa página se suspenden. Se puede avanzar con las flechas y regresar al buscador con Escape.

Los recibos y el canal de catálogo existente notifican los cambios a la otra pestaña de la sesión. El precio invalida las fichas, la búsqueda de códigos asociada y las páginas y totales que pueden variar por orden o filtro de precio. Los cambios físicos conservan la invalidación conservadora porque una ficha puede entrar o salir de las páginas de existencias y de ubicación. Se mantiene la versión por contenido de las fotos gestionadas y el mecanismo de actualizaciones de la PWA.

La búsqueda por foto mide reconocimiento y lectura de catálogo de forma independiente. Agrupa hasta cinco lecturas, con hasta dos en paralelo. Compartir código o estilo evita llamadas repetidas. La coincidencia exacta por código termina la búsqueda de esa etiqueta. Las alternativas se muestran sin cambiar el catálogo.

Las entradas `rastro:inventario` y `rastro:foto-busqueda` de User Timing incluyen un identificador temporal, estado y duración. El listado añade número de fichas, tiempo de renderizado y número y latencia acumulada de peticiones instrumentadas. Las mediciones se guardan en el navegador con un límite de entradas. Los términos, los tokens y las URLs firmadas quedan fuera. Los tiempos de API incluyen transporte y procesamiento del cliente Supabase. El detalle de PostgreSQL se mide por separado en los planes.

## Revisión transversal

El dashboard conserva su caché por contexto. Revisión, Escáner, ubicaciones e historial mantienen sus repositorios y recibos. Fichas y galería conservan la carga al abrir su recorrido. Importación y exportación conservan el contrato SAZ, y los componentes con hojas de cálculo siguen detrás de su interacción. La medición transversal de red por módulo queda fuera de los resultados de capacidad de SQL.
