# Adopción de CLAREMM

La adopción agrega un perfil administrado al UUID que ya existe. El comando privado exige empresa CLAREMM, miembro administrador, sucursales JUÁREZ y NUEVO LEÓN activas y motivo. El catálogo, variantes, existencias, imágenes, SAZ, corridas, usuarios, movimientos, evidencias y recibos mantienen sus referencias.

1. Autorizar copia de ensayo con alcance, responsables y ventana. Separar Auth, Storage y red. Hacer inventario de PWA, agentes, escritores y archivos Excel pendientes.
2. Registrar UUID, roles, códigos de sucursal, estilos compactos y colores en orden, tallas equivalentes, grupos por sucursal, movimientos, recibos, registros SAZ y referencias de objetos. Registrar cantidades y huellas antes de cambiar permisos.
3. Migrar los escritores al escáner cloud y a operaciones durables. Conciliar recibos `StockIncreased`, cotejar colas offline y vaciar intentos ambiguos. Preparar compatibilidad con el nuevo acceso antes de pausar escrituras.
4. Aplicar el manifiesto de la RC y abrir una ventana con escritores congelados. Ejecutar el comando privado sobre el UUID aprobado dentro de una transacción con los cotejos.
5. Comparar el inventario de tablas y objetos fila a fila. Probar entrada de JUÁREZ, rechazo de una reducción y de la carga masiva. Verificar en NUEVO LEÓN los contratos SUM y SET con cantidades de la prueba, y conciliación SAZ en MXN.
6. Validar acceso por sucursal, cámara, cola local, etiquetas, exportaciones y recuperación antes de reanudar escrituras. Reabrir gradualmente con vigilancia de recibos e incidencias.

```sql
select rastro_private.adopt_claremm(:'organization_id'::uuid, :'approved_reason');
```

El mecanismo mantiene SUM para nuevas empresas. SET se valida en servidor únicamente si la organización se adoptó por el comando y el destino activo es NUEVO LEÓN. JUÁREZ conserva el bloqueo de lote y de descenso. El agente histórico queda cerrado para el UUID adoptado. La compatibilidad de la PWA vigente se verifica mientras la empresa permanece en el modo histórico. Su reemplazo operativo se valida en una copia autorizada antes de la adopción real.

Antes de reabrir escrituras, un fallo en la transacción permite `ROLLBACK`. Después del primer cambio de saldo en la candidata, congelar entradas, preservar recibos y reconciliar los eventos posteriores al punto de corte. Restaurar la copia en un entorno separado y comparar saldos antes de reabrir.

En el ensayo sintético se preservaron el UUID, una ficha, una variante, una relación de corrida, una talla registrada en SAZ, tres movimientos, un recibo, una fotografía de ficha y una evidencia respaldada. JUÁREZ mantuvo tres pares, y NUEVO LEÓN mantuvo dos. La prueba rechazó una baja y una carga SET en JUÁREZ, y verificó que la cola admite SET para NUEVO LEÓN.
