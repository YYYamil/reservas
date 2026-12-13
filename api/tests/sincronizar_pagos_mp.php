<?php
declare(strict_types=1);

/**
 * Sincroniza los pagos de Mercado Pago con la base (tabla pagos_mp) y confirma
 * las reservas pagadas en término. Es el mismo trabajo que hace el webhook y la
 * conciliación del cron, pero forzado a mano.
 *
 * Uso (en el servidor, como usuario ubuntu):
 *   php api/tests/sincronizar_pagos_mp.php          # últimos 90 días
 *   php api/tests/sincronizar_pagos_mp.php 30       # últimos 30 días
 *
 * Es idempotente: se puede correr las veces que haga falta.
 * Ojo: si confirma una reserva, el cliente recibe el correo de confirmación.
 */

error_reporting(E_ALL & ~E_DEPRECATED);

$config = require __DIR__ . '/../config.php';
require __DIR__ . '/../db.php';
require __DIR__ . '/../notificaciones.php';
require __DIR__ . '/../reservas_estado.php';
require __DIR__ . '/../mercadopago.php';

$dias = isset($argv[1]) ? (int) $argv[1] : 90;
$pdo = db();

$cuenta = $pdo->query('SELECT email, mp_user_id, token_expires_at FROM mercadopago_cuenta WHERE id = 1')
    ->fetch(PDO::FETCH_ASSOC);

printf("BD: %s\n", (string) $config['db_name']);
if (!$cuenta) {
    echo "Cuenta Mercado Pago: SIN VINCULAR. Vinculala desde el panel (super_admin).\n";
    exit(1);
}
printf(
    "Cuenta Mercado Pago: %s (id %s), token vence: %s\n",
    (string) ($cuenta['email'] ?? '—'),
    (string) ($cuenta['mp_user_id'] ?? '—'),
    (string) ($cuenta['token_expires_at'] ?? 'sin dato')
);
printf("Ventana de consulta: últimos %d días\n", $dias);

$resultado = mpConciliarPagos($pdo, $config, $dias);

printf(
    "Resultado: consultado=%s | pagos procesados=%d | reservas confirmadas=%d\n",
    !empty($resultado['consultado']) ? 'sí' : 'no',
    (int) ($resultado['pagos'] ?? 0),
    (int) ($resultado['confirmadas'] ?? 0)
);
if (!empty($resultado['error'])) {
    printf("Error: %s — %s\n", (string) $resultado['error'], (string) ($resultado['error_detalle'] ?? ''));
}

$total = (int) $pdo->query('SELECT count(*) FROM pagos_mp')->fetchColumn();
printf("pagos_mp: %d fila(s)\n", $total);

$filas = $pdo->query(
    'SELECT payment_id, codigo_reserva, status, monto, metodo, fecha_aprobado
       FROM pagos_mp
      ORDER BY updated_at DESC
      LIMIT 10'
)->fetchAll(PDO::FETCH_ASSOC);

foreach ($filas as $fila) {
    echo '  ' . json_encode($fila, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL;
}

echo "Listo. Refrescá el panel para ver el badge \"Pagado con MP\".\n";
