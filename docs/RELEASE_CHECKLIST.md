# Lista de validación de la candidata Rastro

## Evidencia local

- [x] 13 pantallas en los seis anchos solicitados. Se probaron tres anchos móviles adicionales para desbordamiento.
- [x] Galería local con módulo, rol, resolución, estado, observación y captura completa.
- [x] Regresión de teclado, análisis automatizado a 390 px, 50 000 fichas y búsquedas de control `000034` y `00`.
- [x] Ocho recorridos medidos con cinco roles. La demo mantuvo cero solicitudes externas y cero llamadas de API. Se generó evidencia sintética sin proveedores externos.
- [x] Supabase aislado para pruebas con dos empresas sobre Auth, PostgreSQL, Storage y permisos por sucursal.
- [x] Captura idempotente y trazable, precio, corrección de estilo, cambio de foto, impresión lógica, colocación, carga y conciliación.
- [x] Carga validada en Nuevo León y corte sin escritura de saldo. Se conservaron identidad estilo-color, medias tallas y política de Juárez.
- [x] Los registros de revisión y los recibos de confirmación tienen estados diferenciados.
- [x] Procedimiento reproducible para demo, galería y configuración de staging.
- [x] Workflows validados con actionlint, manifiesto comprobado y recuperación del worker ensayada en Supabase local.

## Validaciones pendientes de entorno real de pruebas

- [ ] Recursos de staging autorizados y promoción aprobada con la revisión correcta. Validar variables, host de Supabase, empresas permitidas y cuentas de prueba.
- [ ] Verificar la Web app y el trabajador en staging, incluida la recuperación de concesión y el drenaje en el host seleccionado.
- [ ] Completar pruebas en Safari/iOS y Android físico, navegación con lector de pantalla y accesibilidad de controles táctiles. Repetir revisión de contraste y zoom en los módulos operativos.
- [ ] Validar cámara, impresora térmica, lector, plantilla y colocación física con material de muestra.
- [ ] Validar con datos autorizados la calidad OCR y el contrato SAZ extremo a extremo para el ambiente de pruebas.
- [ ] Medir latencia, memoria y capacidad con el volumen previsto de catálogo, sucursales y trabajos. Acordar objetivos y registrar los resultados en staging.
- [ ] Confirmar el respaldo y la reversión en un entorno secundario. El informe de recuperación debe enumerar el estado de recibos, trabajos y movimientos.
- [ ] Obtener conformidad comercial del responsable de operaciones y aprobación de liberación.

[Resultados y límites](PRODUCT_ACCEPTANCE.md) · [Auditoría UX](UX_FINAL_AUDIT.md) · [Guía de staging](STAGING_SETUP.md) · [Recorrido de demo](DEMO_WORKFLOW.md)
