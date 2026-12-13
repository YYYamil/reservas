# Sistema de reservas de albergues recreativos (UNT)

Aplicación web para gestionar reservas de los albergues recreativos de la
Universidad Nacional de Tucumán. Permite a la comunidad consultar disponibilidad,
reservar visitas diarias o alojamiento, cargar el comprobante de pago y
consultar/cancelar una reserva; y al personal administrativo validar el flujo
desde un panel.

> **Contexto académico:** proyecto desarrollado como trabajo final de la carrera
> de Ingeniería en Computación (Universidad Nacional de Tucumán).  
> **Autor:** [Yamil Tolaba]  
> **Tutor:** [Ing. Mariana Sánchez]  
> **Año:** 2026

## Funcionalidades

- Catálogo público de albergues con capacidad, tarifas, fotos y reglamento.
- Reserva en dos modalidades:
  - **Visita diaria** (por fecha y franja horaria).
  - **Alojamiento** (rango de fechas consecutivas, con control de cupo por día).
- Wizard de reserva en 4 pasos, con validaciones en cliente y servidor.
- Cálculo de monto y ventana de pago según configuración del sistema.
- Carga de comprobante de pago (PDF/JPG/PNG).
- Consulta y cancelación de reserva por código + DNI (`mi-reserva`).
- Panel administrativo (`admin/`) con autenticación, gestión de reservas,
  validación de comprobantes, configuración y usuarios/roles.
- Notificaciones por correo (outbox + envío por SMTP) y tareas programadas de
  vencimiento/liberación de cupo.
- Máquina de estados de reserva documentada (ver
  [`docs/MAQUINA-ESTADOS-RESERVAS.md`](docs/MAQUINA-ESTADOS-RESERVAS.md)).

## Arquitectura y stack

- **Frontend público:** HTML, CSS y JavaScript vanilla (sin framework ni build).
  La interfaz activa está en la raíz (`index.html`, `reservar.html`,
  `pago.html`, `mi-reserva.html`) y usa módulos en `assets/js/`.
- **Panel admin:** `admin/` (HTML/CSS/JS + API PHP).
- **Backend:** PHP 8+ (endpoint único `api/index.php?action=...`, PDO).
- **Base de datos:** PostgreSQL.
- **Servidor web:** Nginx/Apache + PHP (producción); servidor embebido de PHP
  para desarrollo local.
- **Correo:** SMTP (Resend).

Diagramas de arquitectura y flujos:
[`docs/DIAGRAMAS-ARQUITECTURA.md`](docs/DIAGRAMAS-ARQUITECTURA.md).

## Estructura del repositorio

```text
.
├── index.html, reservar.html, pago.html, mi-reserva.html   # Flujo público
├── confirmacion.html, reglamento.html, terminos.html, ...  # Páginas informativas
├── assets/                 # CSS/JS/imágenes de la interfaz activa
├── admin/                  # Panel administrativo
├── api/                    # Backend PHP
│   ├── index.php           # Router/acciones de la API
│   ├── db.php              # Conexión PDO (PostgreSQL)
│   ├── reservas_estado.php # Dominio de estados/transiciones
│   ├── notificaciones.php  # Plantillas y envío de correos
│   ├── config.php          # Config base (sobrescribible por config.local.php)
│   ├── config.example.php  # Plantilla de configuración (sin secretos)
│   ├── migrations/         # Migraciones SQL versionadas
│   └── tests/              # Smoke test y utilidades de verificación
├── docs/                   # Contratos, diagramas, auditoría, prompts y guías
├── scripts/                # Scripts operativos (ej. deploy)
├── v2/                     # Workspace histórico del rediseño (referencia)
└── Img/                    # Recursos de imagen
```

> Nota: `script.js` y `styles.css` en la raíz son artefactos legados de la
> versión anterior; la interfaz activa usa `assets/css/` y `assets/js/`.

## Requisitos

- PHP 8.1+ con extensiones `pdo_pgsql` y `pgsql`.
- PostgreSQL 13+ (recomendado 14+).
- Acceso a una base de datos de desarrollo (nunca producción).

## Puesta en marcha local

1. **Clonar el repositorio**
   ```bash
   git clone https://github.com/YYYamil/reservas.git
   cd reservas
   ```

2. **Configurar credenciales locales** (no se commitean):
   ```bash
   cp api/config.example.php api/config.php
   ```
   Editar `api/config.php` o, preferentemente, crear `api/config.local.php`
   (ignorado por git) con los valores del entorno:
   ```php
   <?php
   return [
       'db_host' => '127.0.0.1',
       'db_port' => '5432',      // o el puerto del túnel SSH local
       'db_name' => 'reserva_albergue_dev',
       'db_user' => 'tu_usuario',
       'db_pass' => 'tu_clave',
       'notif_envio_inmediato' => false, // evita enviar correos reales en dev
       'cron_token' => 'definir_un_token_local',
   ];
   ```

3. **Base de datos**: crear una base PostgreSQL de desarrollo y aplicar las
   migraciones de `api/migrations/` en orden (por nombre/fecha). No ejecutar
   migraciones contra producción desde un entorno local.

4. **Levantar el servidor**
   ```bash
   php -S 127.0.0.1:8000
   ```
   Abrir `http://127.0.0.1:8000`.

> El detalle del flujo con túnel SSH y entornos está en
> [`docs/FLUJO-GIT.md`](docs/FLUJO-GIT.md). Ajustar rutas/comandos al sistema
> operativo local.

## Configuración

La configuración se resuelve así: `api/config.php` define valores por defecto y,
si existe, `api/config.local.php` los sobrescribe (merge). Variables relevantes:

| Clave | Descripción |
|---|---|
| `db_host`, `db_port`, `db_name`, `db_user`, `db_pass` | Conexión PostgreSQL |
| `timezone` | Zona horaria (ej. `America/Argentina/Tucuman`) |
| `smtp_*`, `mail_from*` | SMTP para notificaciones |
| `app_url` | URL pública usada en enlaces de correos |
| `notif_envio_inmediato` | Envía correo en el request (desactivar en dev) |
| `notif_enviar_admin` | Copia avisos al admin |
| `cron_token` | Token para `procesarNotificaciones` y `tareasVencimiento` |

**Regla:** nunca commitear credenciales reales. Usar `api/config.local.php`
(ignorado por git) o variables/secretos del entorno de despliegue.

## Pruebas

Smoke test de la API (requiere servidor levantado y BD de desarrollo configurada):

```bash
php api/tests/smoke_test.php
```

Antes de ejecutarlo, revisar el script: consume la API local y opera sobre la
base configurada. No ejecutarlo contra producción. Los resultados pueden
escribirse en `api/tests/resultados_smoke.json`.

La auditoría funcional/seguridad y sus resultados están documentados en
[`docs/INFORME-AUDITORIA-SEGURIDAD.md`](docs/INFORME-AUDITORIA-SEGURIDAD.md).

## API (resumen)

La API se expone en `api/index.php?action=<accion>` y responde JSON. Acciones
principales:

- Públicas: `listarAlbergues`, `obtenerDisponibilidadDia`,
  `disponibilidadAlojamientoMes`, `crearReserva`, `crearReservaAlojamiento`,
  `consultarReserva`, `cancelarReserva`, `subirComprobante`, `crearPagoMp`,
  `mpDisponible` y `mpWebhook` (avisos de Mercado Pago).
- Administrativas (sesión): `adminLogin/Logout/Sesion`, `adminReservas`,
  `adminEstado`, `adminComprobante`, `adminAlbergues`, `adminUsuarios`,
  `adminConfig*`, `adminMp*`, `adminPagosMp`, etc.
- Operativas/cron (token): `procesarNotificaciones`, `tareasVencimiento`.

La referencia detallada de contratos e IDs de integración está en
[`docs/CONTRATO-INTEGRACION.md`](docs/CONTRATO-INTEGRACION.md).

## Documentación

- [`docs/README.md`](docs/README.md) — índice del paquete de documentación.
- [`docs/DIAGRAMAS-ARQUITECTURA.md`](docs/DIAGRAMAS-ARQUITECTURA.md) — arquitectura y flujos (Mermaid).
- [`docs/MAQUINA-ESTADOS-RESERVAS.md`](docs/MAQUINA-ESTADOS-RESERVAS.md) — estados, transiciones y reglas de cupo/tiempo.
- [`docs/FLUJO-GIT.md`](docs/FLUJO-GIT.md) — entornos y flujo de desarrollo/despliegue.
- [`docs/INFORME-AUDITORIA-SEGURIDAD.md`](docs/INFORME-AUDITORIA-SEGURIDAD.md) — auditoría y controles de seguridad.
- [`v2/INFORME-ACCESIBILIDAD.md`](v2/INFORME-ACCESIBILIDAD.md) — accesibilidad y responsive.

## Seguridad y datos

- No commitear secretos (`config.local.php`, credenciales, backups). Ver
  `.gitignore`.
- Los comprobantes subidos contienen datos personales: no versionarlos
  (`/comprobantes/` está ignorado).
- Revisar los hallazgos SEC-01..SEC-10 del informe de seguridad antes de un
  despliegue público (bloqueo de archivos internos, token de cron, rate limit,
  CSRF, cabeceras, almacenamiento fuera del docroot).

## Licencia

[UNT - FACEyT]. Ver archivo `LICENSE` (pendiente).
