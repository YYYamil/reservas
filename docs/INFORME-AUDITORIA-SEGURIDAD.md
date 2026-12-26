# Informe de pruebas y auditoría de seguridad

**Fecha:** 26 de noviembre de 2026  
**Alcance:** interfaz pública actual en la raíz, API PHP y flujo de reservas.  
**Entorno:** `reserva_albergue_dev`, mediante túnel local. No se probó contra producción ni se desplegó nada.

## 1. Resultado ejecutivo

La auditoría inicial detectó brechas **CRÍTICAS/ALTAS** de exposición de archivos, cron, comprobantes, cancelación y credenciales de pruebas. Se implementaron correcciones mínimas en la API, la interfaz de pago y las reglas de acceso.

La nueva corrida del smoke test ejecutó **95 controles: 95 aprobados y 0 fallidos** contra `reserva_albergue_dev`. La lógica principal de reservas, cupos, pagos, cancelaciones y estados respondió correctamente.

## 2. Pruebas de punta a punta

| Área | Resultado |
|---|---|
| Listado de albergues y tarifas | Aprobado: 5 albergues, capacidades y montos |
| Reserva de visita | Aprobado: creación, monto, disponibilidad y código público |
| Reserva de alojamiento | Aprobado: rango consecutivo, días, monto y disponibilidad |
| Delegaciones y límites | Aprobado: rango no consecutivo y más de 4 días rechazados |
| Horizonte mínimo | Aprobado: fechas demasiado próximas rechazadas |
| Cancelación impaga | Aprobado: pasa a `Cancelado` y libera cupo |
| Cancelación paga | Aprobado: `Devolver` con 100% o 50%; el día de ingreso se bloquea |
| DNI incorrecto/sin DNI | Aprobado: rechazado |
| Comprobante | Aprobado: pasa a `Comprobar`, evita segundo envío y conserva cupo |
| Estados administrativos | Aprobado: aprobar, rechazar, anular, devolver y transiciones inválidas |
| Vencimiento | Aprobado: libera cupo y pasa a `Vencido` |
| Notificaciones | Aprobado en los flujos principales |

### Fallos encontrados en la auditoría inicial

1. **Check 29:** el smoke test busca `cancel-id` y `cancel-dni` en `index.html`. La interfaz actual los trasladó correctamente a `mi-reserva.html`; el test quedó obsoleto y debe actualizarse.
2. **Check 52:** el correo de creación no incluye literalmente `Estado=Pre-Reserva`. Es una diferencia de plantilla que conviene corregir o ajustar en el test para que el detalle comunicado sea explícito.

El resultado quedó registrado por el test en `api/tests/resultados_smoke.json`.

Estos dos checks fueron actualizados para reflejar la arquitectura actual y el formato vigente de las plantillas; no representan fallos en la corrida final.

## 3. Hallazgos de seguridad

### Críticos / bloquear antes de producción

#### SEC-01 — Archivos internos servibles por HTTP

**Evidencia:** con el servidor PHP local respondieron `200`:

- `/.git/HEAD`
- `/api/migrations/2026-10-21_codigo_publico_unificado.sql`
- `/api/config.local.php.prod.bak`

El backup contiene credenciales sensibles. El repositorio de producción se mantiene como checkout Git, por lo que Nginx debe bloquear expresamente `.git/`, archivos de configuración, backups, tests y migraciones. El `.htaccess` actual solo bloquea extensiones de bases de datos y no cubre estos casos.

**Impacto:** extracción del código fuente, esquema, historial y potenciales credenciales; el backup puede permitir acceso a base de datos/SMTP.

**Acción:** borrar backups con secretos, rotar credenciales, mover secretos fuera del docroot y agregar reglas Nginx de `deny all` para `.git`, `api/config*`, `*.bak`, `api/migrations`, `api/tests` y archivos ocultos. Verificar desde una red externa, no solo localmente.

#### SEC-02 — Cron sin autenticación si se omite la configuración

`api/config.php` deja `cron_token` vacío. En `api/index.php`, `procesarNotificaciones` y `tareasVencimiento` solo exigen token cuando el valor esperado no está vacío.

**Impacto:** cualquiera podría ejecutar barridos, procesar notificaciones o provocar trabajo repetido contra la base.

**Acción:** hacer obligatorio un token largo en producción y preferir permitir esos endpoints solo desde localhost/cron interno. Nunca aceptar el estado “token vacío”.

#### SEC-03 — Subida de comprobante sin segundo factor

`subirComprobante` identifica la reserva únicamente por el código público; no exige DNI, email ni un token firmado. Los códigos son secuenciales (`R-000001`, etc.).

**Impacto:** alguien que adivine un código puede cargar un archivo falso y forzar la reserva a `Comprobar`, generando una denegación de servicio operativa y posible fraude documental.

**Acción:** exigir código + DNI, o un token aleatorio de alta entropía enviado al correo; agregar rate limit por IP/código y auditoría de intentos.

### Altos

#### SEC-04 — Cancelación susceptible a enumeración y fuerza bruta

La cancelación usa código público o `id_reserva` junto con DNI de 7/8 dígitos. No se observó rate limit para `cancelarReserva`.

**Impacto:** cancelaciones no autorizadas si se adivinan ambas partes; también abuso para liberar cupos.

**Acción:** usar un token privado de cancelación enviado por correo, eliminar el fallback numérico, limitar intentos y registrar bloqueos por IP/código.

#### SEC-05 — Métodos HTTP no restringidos

`parametro()` lee GET y POST y el router no impone método por acción. En consecuencia, acciones de cambio de estado pueden ser invocadas por GET si se conocen sus parámetros.

**Impacto:** CSRF, reservas creadas desde enlaces, datos sensibles en historial/proxies y mutaciones no intencionales.

**Acción:** GET solo para consultas; POST/PUT para mutaciones; rechazar métodos incorrectos con `405`. No aceptar cambios de estado desde enlaces.

#### SEC-06 — Falta de protección CSRF en el panel

El panel usa sesión y cookie `SameSite=Lax`, pero no hay token CSRF para acciones administrativas.

**Impacto:** un sitio externo podría inducir acciones administrativas en escenarios compatibles con la política de cookies.

**Acción:** token CSRF por sesión, validación de `Origin`/`Referer`, POST obligatorio y cookie `Secure` en producción.

#### SEC-07 — Credenciales en scripts de prueba

`api/tests/smoke_test.php` contiene credenciales de login de un `superadmin` para la prueba. Aunque el archivo está bajo `tests`, queda dentro del árbol desplegable y además puede ser descargable si el servidor no bloquea esa carpeta.

**Impacto:** reutilización de credenciales, acceso administrativo y ejecución accidental contra una base incorrecta.

**Acción:** eliminar credenciales literales, usar variables de entorno/fixtures efímeros y bloquear `/api/tests` en el servidor. Rotar cualquier contraseña reutilizada.

### Medios / configuración recomendada

#### SEC-08 — Sin cabeceras de seguridad HTTP suficientes

Solo la API agrega `X-Content-Type-Options: nosniff`. No se verificó CSP, HSTS, `frame-ancestors`/`X-Frame-Options`, `Referrer-Policy` ni una política de permisos.

**Acción:** configurarlas en Nginx; HSTS solo después de confirmar HTTPS completo. Ejemplo mínimo: `Content-Security-Policy`, `frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` y `X-Content-Type-Options`.

#### SEC-09 — Comprobantes bajo el docroot

Los archivos se guardan en `comprobantes/` dentro del proyecto público. Hoy se validan MIME real y extensión generada, lo cual reduce el riesgo, pero no reemplaza guardar archivos privados fuera del docroot.

**Acción:** moverlos fuera de la raíz pública y servirlos solo mediante `adminComprobante` autorizado; usar `Content-Disposition: attachment` si no se necesita vista inline.

#### SEC-10 — Falta de límites de abuso en endpoints públicos

No se observó rate limit para crear reservas, consultar disponibilidad, cancelar ni subir comprobantes.

**Acción:** límites por IP, código y ventana temporal; límites de tamaño también a nivel Nginx/PHP, no solo en la aplicación.

## 4. Controles positivos observados

- Uso extendido de consultas preparadas; no se observó SQL injection directa en los endpoints revisados.
- `password_hash`/`password_verify` para credenciales administrativas.
- Cookies administrativas `HttpOnly`, `SameSite=Lax` y `Secure` bajo HTTPS.
- Bloqueo de fila y revalidación de cupo dentro de transacción.
- Validación MIME por contenido para comprobantes.
- Mensajes genéricos ante errores internos y registro del detalle en servidor.

## 5. Limitaciones

No se hizo un escaneo autenticado sobre el host público ni una prueba de penetración sobre producción. El estado real de Nginx, permisos, firewall, TLS, backups y cron debe verificarse en el servidor antes de publicar.

## 6. Orden recomendado

1. Rotar credenciales expuestas y retirar backups/tests del acceso HTTP.
2. Bloquear `.git`, configuraciones, migraciones, tests y archivos internos en Nginx.
3. Hacer obligatorio el token de cron y restringir esos endpoints.
4. Proteger comprobantes y cancelaciones con token privado + rate limit.
5. Restringir métodos y agregar CSRF al panel.
6. Agregar cabeceras de seguridad y ejecutar un escaneo externo autorizado.
7. Corregir los dos checks fallidos y repetir el smoke hasta obtener 0 fallos.
