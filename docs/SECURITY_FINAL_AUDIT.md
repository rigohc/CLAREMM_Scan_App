# Auditoría de seguridad de la candidata

Se auditaron las barreras vigentes después de aplicar las migraciones en Supabase PostgreSQL 17. El ensayo reprodujo las tablas históricas dentro de una transacción de prueba y las retiró al concluir. La auditoría automatizada enumeró 51 tablas, 54 funciones `SECURITY DEFINER` de la aplicación, 3 vistas, 12 triggers y 123 políticas con las lecturas de regresión instaladas. Incluyó los buckets privados de catálogo y escáner.

| Superficie | Control de la candidata | Verificación requerida en una copia autorizada |
| --- | --- | --- |
| Tablas públicas y políticas | RLS efectiva. La política restrictiva de productos conserva el alcance administrado aunque se aplique el piloto histórico de lectura. Los comandos se aplican mediante RPC, y stock valida pertenencia coincidente de variante, empresa y sucursal | Repetir inventario de grants con roles y esquemas reales |
| Vistas | Las tres vistas de la instalación usan `security_invoker=true`. El test comprueba las opciones y privilegios de lectura | Cotejar propietarios, grants y vistas que difieran de la instalación limpia |
| Funciones `SECURITY DEFINER` | Ruta de búsqueda fija. Grants anónimos retirados. Los RPC del trabajador se limitan a reclamo y ejecución | Repetir auditoría contra roles de conexión de staging |
| Triggers | Protecciones de pertenencia y descenso en JUÁREZ. Pruebas sintéticas de consistencia y adopción | Conciliar datos históricos inconsistentes antes de activar |
| JWT y OCR | Supabase valida el JWT al invocar admisión por sucursal. El modo estricto cubre ambos contratos. Cuotas de solicitud y por periodo | Validar todos los clientes contra staging antes de habilitar `CLAREMM_OCR_REQUIRE_AUTH` |
| Buckets y URLs | Evidencias privadas ligadas al registro y sucursal. La revocación impide emitir enlaces nuevos. Los enlaces ya emitidos conservan su vencimiento | Confirmar expiración, registros y alcance en la cuenta de Storage separada |
| Offline | Caché de sesión acotada, colas por actor y empresa y verificación de sucursal al sincronizar | Ensayar cierre de sesión, cambios de dispositivo, revocación y restauración de borradores |
| Agent y PWA histórica | La API verifica que el UUID sea histórico incluso con caché. `inventory_items` se conserva archivada. Los lotes y tablas SQLite antiguos se restringen a empresas históricas | Inventariar clientes y escritores. Medir cola pendiente antes de cambiar la empresa a administrada |
| Archivos, secretos y dependencias | Libro limitado por tamaño y dimensiones. SheetJS 0.20.3 oficial y verificación SRI en la PWA. Secretos fuera de build, repositorio y logs. Lockfile y auditoría npm del trabajador | Validar libros comprimidos grandes, ejecución de la CDN y versiones dinámicas restantes bajo tráfico de staging |

Para OCR validar primero en staging un éxito con JWT vigente, rechazos con token ausente, vencido, de otra empresa y de otra sucursal, y ruta offline. Comparar tasa de 401/403 contra la línea base de la PWA. Confirmar que la selección de empresa del agente corresponde a la instalación histórica. Activar la bandera estricta con un corte controlado. Revertir la configuración si aún queda un cliente autorizado sin migrar. Las pruebas automáticas utilizan proveedores simulados.

Los roles privados, migraciones, scripts de restauración y el trabajador requieren infraestructura y secretos separados del cliente. [Distribución oficial de SheetJS](https://docs.sheetjs.com/docs/getting-started/installation/standalone/)
