# Informe de correcciones de seguridad

**Fecha:** 26 de noviembre de 2026  
**Criterio:** mínimo cambio, sin rediseñar la arquitectura ni agregar tablas.

## Opciones evaluadas y decisión

| Brecha | Opción 1 | Opción 2 | Elegida |
|---|---|---|---|
| Archivos internos expuestos | Reglas Nginx fuera del repo | `.htaccess`, borrar backup y bloquear rutas | Opción 2 implementada; Nginx queda obligatorio en producción |
| Cron sin token | Token obligatorio en configuración | Ejecutar solo por CLI/localhost | Opción 1 implementada; se rechaza token vacío |
| Comprobante con solo código | Código + DNI | Token firmado/aleatorio enviado por email | Opción 1 implementada por menor esfuerzo; token firmado queda como evolución |
| Fuerza bruta de cancelación | Rate limit por IP | Token privado de cancelación por email | Opción 1 implementada; token privado ofrece más protección futura |
| Mutaciones por GET | Rechazar GET y permitir solo POST | Separar routers GET/POST | Opción 1 implementada |
| CSRF del panel | Validar `Origin`/`Referer` | Token CSRF sincronizado con el panel | Validación de `Origin` implementada sin alterar `admin/`; token CSRF sería más fuerte |
| Falta de rate limit público | Contador efímero en filesystem | Tabla PostgreSQL de límites | Opción 1 implementada, sin migración ni cambios de esquema |
| Comprobantes dentro del docroot | Mover fuera del docroot | Mantener ubicación y bloquear acceso directo | Opción 2 implementada; moverlos queda recomendado para el siguiente cambio |
| Cabeceras HTTP | Configurarlas en Nginx | Emitirlas desde PHP/.htaccess | API + `.htaccess` implementados; Nginx debe replicarlas |
| Credenciales en tests/backups | Variables de entorno y secretos fuera del repo | Eliminar scripts de test del deploy | Backup eliminado; tests quedan bloqueados y la contraseña de prueba debe rotarse |

## Cambios implementados

### API

- Las acciones mutables ahora requieren `POST` y devuelven `405` ante GET.
- Los cron rechazan configuración vacía y validan con `hash_equals`.
- Las mutaciones administrativas validan un `Origin` de mismo sitio cuando el navegador lo envía.
- Se agregó rate limit efímero por IP para crear, cancelar y subir comprobantes.
- `subirComprobante` ahora exige código y DNI coincidentes.
- La API agrega `Cache-Control: no-store`, `Referrer-Policy`, `X-Frame-Options` y `nosniff`.

### Interfaz

- `pago.html` solicita el DNI del responsable.
- `pago.js` envía el DNI junto con el comprobante.
- Se actualizó también la copia de trabajo `v2/` para evitar divergencias.

### Servidor y artefactos

- `.htaccess` bloquea backups, archivos ocultos, `.git`, migraciones, tests y comprobantes directos.
- Se eliminó `api/config.local.php.prod.bak`, que contenía secretos.
- El smoke test ahora verifica el formulario en `mi-reserva.html`, incluye DNI en la subida y valida el formato actual del correo.

## Ventajas

- No se agregaron endpoints, tablas ni migraciones.
- No se cambió el modelo de reserva ni la máquina de estados.
- El panel existente sigue funcionando con `POST` y no requiere cambios en `admin/`.
- Un atacante casual no puede mutar reservas mediante enlaces GET.
- La carga de comprobantes necesita una segunda pieza de conocimiento.
- Los abusos básicos quedan limitados sin introducir dependencia de PostgreSQL para el rate limit.
- Los comprobantes continúan servidos por el endpoint autorizado del panel.

## Límites restantes

Estas medidas no sustituyen la configuración del servidor de producción:

1. Nginx debe negar `.git/`, `api/tests`, `api/migrations`, backups, archivos ocultos y `/comprobantes/`.
2. Hay que rotar las credenciales que aparecieron en archivos locales/backups.
3. Producción debe definir un `cron_token` largo y secreto.
4. La protección más robusta para comprobantes/cancelación sigue siendo un token aleatorio por reserva.
5. Deben agregarse CSP y HSTS en Nginx tras validar HTTPS.

## Criterio de aceptación

- `php -l` sin errores en PHP modificado.
- Smoke test de reservas ejecutado contra `reserva_albergue_dev`.
- GET de una acción mutante rechazado con `405`.
- Cron sin token rechazado.
- Comprobante sin DNI rechazado y comprobante con DNI correcto aceptado.
- Acceso directo a rutas bloqueadas rechazado por el servidor que aplique `.htaccess`.
