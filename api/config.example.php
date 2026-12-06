<?php
declare(strict_types=1);

/*
 * Plantilla de configuración del backend PHP + PostgreSQL.
 *
 * Uso local:
 *   1. Copiar este archivo como api/config.php, o (preferido) crear
 *      api/config.local.php con solo los valores del entorno.
 *   2. Completar credenciales. NUNCA commitear secretos.
 *
 * api/config.local.php (ignorado por git) sobrescribe los valores de este
 * archivo cuando se carga desde config.php.
 */
$config = [
    // --- PostgreSQL ---
    'db_host'     => '127.0.0.1',
    'db_port'     => '5432',
    'db_name'     => 'reserva_albergue_dev',
    'db_user'     => 'usuario_db',
    // Definir en api/config.local.php (no commitear).
    'db_pass'     => '',

    // --- General ---
    'timezone'    => 'America/Argentina/Tucuman',

    // --- Email / SMTP ---
    // Definir credenciales reales en api/config.local.php.
    'smtp_host'      => 'smtp.resend.com',
    'smtp_port'      => 587,
    'smtp_user'      => 'resend',
    'smtp_pass'      => '',
    'smtp_secure'    => 'tls', // STARTTLS
    'mail_from'      => 'notificaciones@example.com',
    'mail_from_name' => 'Albergues recreativos · UNT',

    // --- Notificaciones ---
    // URL pública del sitio, usada en los enlaces de los correos.
    // Si queda vacía se toma configuracion_sistema.app_url y, como último
    // recurso, el host del request actual.
    'app_url' => '',

    // En desarrollo conviene false para no enviar correos reales.
    'notif_envio_inmediato' => false,

    // Copias de avisos al mail del administrador.
    'notif_enviar_admin' => false,

    // Token para endpoints de cron (procesarNotificaciones, tareasVencimiento).
    // Definir un valor largo y aleatorio en producción (config.local.php).
    'cron_token'  => '',
];

// Sobrescritura por ambiente (api/config.local.php, ignorado por git).
$localFile = __DIR__ . '/config.local.php';
if (is_file($localFile)) {
    $local = require $localFile;
    if (is_array($local)) {
        $config = array_merge($config, $local);
    }
}

return $config;
