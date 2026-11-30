# Arquitectura de la landing de Rastro

La landing vive en `claremmscan/rastro/`. Usa HTML estático, hoja de estilos propia, tokens y fuentes de Rastro V2. Los recorridos y preguntas usan `details` y los enlaces son HTML estándar. El navegador inicia Rastro V2 cuando el visitante abre la demo.

## Rutas

| Objetivo futuro | Durante esta fase | Consideración para la transición |
| --- | --- | --- |
| `/` | CLAREMM Scan vigente. La landing abre en `/rastro/`. | La raíz comercial requiere un dominio o proyecto autorizado y un plan que conserve la PWA actual. |
| `/app` | `/v2/`. | Comenzar con una redirección durante la transición y conservar el alcance del service worker y los enlaces instalados. |
| `/demo` | `/v2/?demo=1&origen=comercial#/inicio`. | Conservar el modo demo explícito al crear el acceso corto. |
| `/login` | `/#cloudCard`. | Mantener el proveedor, verificar redirecciones Auth y probar cuentas separadas antes de desvincular la entrada histórica. |
| `/platform` | `/v2/#/plataforma` con permisos. | Mantener autorización en servidor y `noindex` en la aplicación. |
| `/soluciones` | `/rastro/#soluciones`. | Usar una ruta propia cuando el contenido justifique una página. |

El enlace de regreso de la demo aparece cuando se abre con `origen=comercial`. El parámetro solo se evalúa junto a `demo=1`. La versión del caché V2 se actualizó para que los clientes instalados reciban la vista actualizada. El acceso directo normal a la demo conserva su salida habitual.

## Carga y recursos

El encabezado, las llamadas a la acción y el contenido se renderizan con el HTML inicial. Tipografía local y CSS de Rastro V2. La portada precarga Manrope, prioriza la captura principal y sirve una variante móvil por `picture`. La captura secundaria se carga bajo demanda. Se declaran las dimensiones intrínsecas para reservar espacio. Los WebP solo recortan y comprimen el material generado para [la aceptación de producto](PRODUCT_ACCEPTANCE.md).

| Asset versionado | Captura original en `entregables/rastro-product-acceptance/` |
| --- | --- |
| `rastro/media/inicio.webp` · 1440 × 945 | `53-1440.png`, recorte superior |
| `rastro/media/inicio-movil.webp` · 390 × 695 | `14-390.png`, recorte superior |
| `rastro/media/escaner.webp` · 1440 × 965 | `54-1440.png`, recorte superior |

## SEO por ambiente

La fuente lleva `noindex, nofollow` en la landing y la aplicación V2. `robots.txt` acota el rastreo de API. La configuración permite que el rastreador lea el `noindex` de las páginas. Un staging en dominio propio debe protegerse con acceso restringido y enviar `X-Robots-Tag: noindex, nofollow` para todo el sitio, incluido el acceso histórico. El proceso de publicación comprobará también el encabezado servido. [Google Search Central sobre noindex](https://developers.google.com/search/docs/crawling-indexing/block-indexing)

Para preparar un artefacto en una revisión autorizada, exporta solo archivos rastreados. Usa el dominio HTTPS aprobado. La opción `--index` genera la canonical autorreferente, activa la indexación de la landing y publica un sitemap con la única ruta comercial. `--origin` prepara los metadatos absolutos de Open Graph. `--contact` es opcional y usa un correo comercial aprobado. La copia se genera localmente. [Canonical y sitemaps](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls)

```sh
RASTRO_COMMERCIAL_ROOT="$(mktemp -d)"
git archive HEAD:claremmscan | tar -x -C "$RASTRO_COMMERCIAL_ROOT"
node claremmscan/scripts/rastro-commercial-config.mjs \
  --root "$RASTRO_COMMERCIAL_ROOT" --origin "$RASTRO_PUBLIC_ORIGIN" \
  --index --contact "$RASTRO_COMMERCIAL_EMAIL"
```

Para preproducción, exporta una copia nueva y omite `--index`. Antes de publicar, compara la URL canonical, Open Graph, robots y sitemap bajo el host esperado. Comprueba que `/v2/` siga enviando `noindex` y que la raíz conserve el acceso vigente.

## Contrato del contacto comercial

La experiencia actual muestra disponibilidad del canal y ofrece demo libre. Un buzón aprobado habilita un enlace `mailto:` que entrega el control al visitante. La integración futura de formulario tendrá el siguiente contrato.

| Parte | Contrato previsto |
| --- | --- |
| Operación | `POST /api/commercial-demo` desde la landing del origen permitido. |
| Datos | `email` y `company` requeridos. `name` y `message` opcionales. La interfaz enlaza el aviso de privacidad aprobado. |
| Resultado | `202` con `requestId` solo tras el registro durable o la aceptación confirmada del proveedor. La interfaz comunica el resultado sin afirmar que se agendó una reunión. |
| Fallos | `400` para campos inválidos, `429` para límite de solicitudes y `503` cuando el canal esté temporalmente indisponible. Mantener los datos locales del formulario y ofrecer reintento. |
| Operación segura | Valida formato y longitud, aplica límites y deduplicación, evita divulgar direcciones en logs y define retención y responsables con Operaciones. |

El contrato futuro carece de endpoint en esta fase. El modo público de la demo no carga credenciales ni solicita datos de contacto.
