# Recorrido comercial de demostración

[Landing local](http://127.0.0.1:57973/rastro/) · [Abrir recorridos](http://127.0.0.1:57973/rastro/#recorridos) · [Ir directo a Rastro](http://127.0.0.1:57973/v2/?demo=1&origen=comercial#/inicio)

1. Abre la landing y muestra el panel de Calzado Sendero. Identifica las dos sucursales de muestra y el aviso de datos ficticios.
2. Elige un recorrido en **Ver recorridos**. Se puede cambiar de módulo dentro de Rastro o regresar con **Volver al sitio**.
3. Presenta la captura como una operación revisada. La lectura preparada se puede corregir antes de registrarla. La confirmación de muestra cambia el inventario de esa pestaña y genera el recibo.
4. Separa lo que el visitante puede explorar de lo que se valida en un piloto. Revisa cámara física, OCR, impresora y archivos SAZ representativos únicamente en el entorno autorizado.

## Guías

| Recorrido | Demostración |
| --- | --- |
| Capturar y confirmar | Escáner como operador → **Usar foto de muestra** → **Procesar fotos** → Revisión → verificar lectura y confirmar pares → ver el recibo. |
| Comparar por sucursal | Inventario → buscar `COS901` → abrir Negro → cambiar corrida y sucursal → leer las tallas y el saldo de la selección. |
| Seguir una etiqueta | Etiquetas → Lotes → seleccionar el lote de muestra → simular impresión y confirmación → confirmar colocación. |
| Explorar libremente | Usar el índice de módulos para Dashboard, Inventario, Escáner, Revisión, Trazabilidad, Etiquetas, Movimientos, Integraciones y Reportes. En Trazabilidad, abrir una captura confirmada para consultar sesión y evidencia. |

La ruta mantiene los datos sintéticos en la sesión local del navegador. Un cambio de rol o recarga reinicia el ejemplo. El regreso enlaza a los recorridos de la landing. El acceso de cuenta se ofrece en el encabezado y lleva al inicio de sesión vigente. [Recorrido funcional y roles](DEMO_WORKFLOW.md)

## Reproducir

```sh
RASTRO_PORT=57973 node claremmscan/tests/rastro-v2.js --serve
```

Abrir `http://127.0.0.1:57973/rastro/`. La demo se puede usar sin cuenta, dispositivos ni proveedores externos. En la sección de contacto se muestra si el canal comercial está habilitado.
