<?php
declare(strict_types=1);

/*
 * Integración con Mercado Pago: helpers HTTP/OAuth, procesamiento de pagos
 * (persistencia en pagos_mp + confirmación de la reserva) y conciliación.
 *
 * Lo incluye api/index.php. No se ejecuta nada al incluir este archivo.
 */

function mpHttpJson(string $method, string $url, ?array $body = null, ?string $bearer = null): array
{
    $ch = curl_init($url);
    $headers = ['Accept: application/json'];
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_CUSTOMREQUEST, strtoupper($method));
    curl_setopt($ch, CURLOPT_TIMEOUT, 20);
    if ($body !== null) {
        $payload = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $headers[] = 'Content-Type: application/json';
        curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
    }
    if ($bearer) {
        $headers[] = 'Authorization: Bearer ' . $bearer;
    }
    curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($raw === false) {
        return ['ok' => false, 'status' => 0, 'error' => $err ?: 'Error de conexión', 'data' => null];
    }
    $data = json_decode($raw, true);
    return ['ok' => $status >= 200 && $status < 300, 'status' => $status, 'error' => null, 'data' => $data];
}

function mpConfig(PDO $pdo): array
{
    $rows = $pdo->query("SELECT clave, valor FROM configuracion_sistema WHERE clave IN ('mp_client_id','mp_client_secret')")
        ->fetchAll(PDO::FETCH_KEY_PAIR);
    return [
        'client_id' => trim((string) ($rows['mp_client_id'] ?? '')),
        'client_secret' => trim((string) ($rows['mp_client_secret'] ?? '')),
    ];
}

function mpRedirectUri(): string
{
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    $host = (string) ($_SERVER['HTTP_HOST'] ?? 'localhost');
    $base = $scheme . '://' . $host;
    $script = (string) ($_SERVER['SCRIPT_NAME'] ?? '/api/index.php');
    $dir = rtrim(str_replace('\\', '/', dirname($script)), '/');
    if ($dir === '.') { $dir = ''; }
    return $base . $dir . '/index.php?action=mpOauthCallback';
}

/**
 * Access token vigente de la cuenta vinculada. Si venció (o está por vencer)
 * intenta renovarlo con el refresh_token y guarda los nuevos tokens.
 * Devuelve null cuando no hay cuenta vinculada.
 */
function mpCuentaToken(PDO $pdo, bool $forzarRefresh = false): ?string
{
    $cuenta = $pdo->query('SELECT access_token, refresh_token, token_expires_at FROM mercadopago_cuenta WHERE id = 1')
        ->fetch(PDO::FETCH_ASSOC);
    if (!$cuenta) {
        return null;
    }
    $token = trim((string) ($cuenta['access_token'] ?? ''));
    if ($token === '') {
        return null;
    }

    $expira = ($cuenta['token_expires_at'] ?? null) !== null
        ? strtotime((string) $cuenta['token_expires_at'])
        : false;
    $necesitaRefresh = $forzarRefresh || ($expira !== false && $expira <= time() + 300);
    if (!$necesitaRefresh) {
        return $token;
    }

    $refresh = trim((string) ($cuenta['refresh_token'] ?? ''));
    $cfg = mpConfig($pdo);
    if ($refresh === '' || $cfg['client_id'] === '' || $cfg['client_secret'] === '') {
        return $token;
    }

    $resp = mpHttpJson('POST', 'https://api.mercadopago.com/oauth/token', [
        'grant_type' => 'refresh_token',
        'client_id' => $cfg['client_id'],
        'client_secret' => $cfg['client_secret'],
        'refresh_token' => $refresh,
    ]);
    if (!$resp['ok'] || empty($resp['data']['access_token'])) {
        return $token;
    }

    $nuevoToken = (string) $resp['data']['access_token'];
    $nuevoRefresh = (string) ($resp['data']['refresh_token'] ?? $refresh);
    $nuevoExpira = isset($resp['data']['expires_in'])
        ? date('c', time() + (int) $resp['data']['expires_in'])
        : null;
    $pdo->prepare(
        'UPDATE mercadopago_cuenta
            SET access_token = ?, refresh_token = ?, token_expires_at = ?, updated_at = NOW()
          WHERE id = 1'
    )->execute([$nuevoToken, $nuevoRefresh, $nuevoExpira]);

    return $nuevoToken;
}

/**
 * Guarda (o actualiza) un pago de Mercado Pago y, si corresponde, confirma la
 * reserva. Fuente de verdad del badge del panel.
 *
 * Reglas:
 *  - Idempotente por payment_id (los webhooks se repiten).
 *  - Solo confirma una reserva en Pre-Reserva cuyo pago se aprobó dentro del
 *    plazo (se compara con date_approved, no con la hora de llegada del aviso)
 *    y por el monto total o más.
 *  - Estados no aprobados (pendiente, rechazado, reembolsado) solo se guardan:
 *    la reserva no se toca.
 */
function mpPagoProcesar(PDO $pdo, array $pago, array $config): array
{
    $paymentId = trim((string) ($pago['id'] ?? ''));
    if ($paymentId === '') {
        return ['ok' => false, 'motivo' => 'sin_id'];
    }

    $codigo = strtoupper(trim((string) ($pago['external_reference'] ?? '')));
    $status = strtolower(trim((string) ($pago['status'] ?? '')));
    $statusDetail = trim((string) ($pago['status_detail'] ?? ''));
    $monto = (float) ($pago['transaction_amount'] ?? 0);
    $metodo = trim((string) ($pago['payment_method_id'] ?? ''));
    $fechaAprobado = trim((string) ($pago['date_approved'] ?? ''));
    $fechaCreadoMp = trim((string) ($pago['date_created'] ?? ''));

    $reserva = false;
    $modalidad = '';
    if ($codigo !== '') {
        foreach (['visita' => 'reservas_visitas', 'alojamiento' => 'reservas_alojamiento'] as $mod => $tabla) {
            $stmt = $pdo->prepare(
                "SELECT id, codigo_publico, email, estado, inicio_at, pago_vence_at, monto_total
                   FROM {$tabla}
                  WHERE codigo_publico = ?"
            );
            $stmt->execute([$codigo]);
            $encontrada = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($encontrada !== false) {
                $reserva = $encontrada;
                $modalidad = $mod;
                break;
            }
        }
    }

    $notifs = [];
    $confirmada = false;

    $pdo->beginTransaction();
    try {
        $payload = json_encode($pago, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $pdo->prepare(
            'INSERT INTO pagos_mp
                (payment_id, codigo_reserva, modalidad, reserva_pk, status, status_detail,
                 monto, metodo, fecha_aprobado, fecha_creado_mp, payload, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, NOW(), NOW())
             ON CONFLICT (payment_id) DO UPDATE SET
                codigo_reserva = EXCLUDED.codigo_reserva,
                modalidad = EXCLUDED.modalidad,
                reserva_pk = EXCLUDED.reserva_pk,
                status = EXCLUDED.status,
                status_detail = EXCLUDED.status_detail,
                monto = EXCLUDED.monto,
                metodo = EXCLUDED.metodo,
                fecha_aprobado = EXCLUDED.fecha_aprobado,
                fecha_creado_mp = EXCLUDED.fecha_creado_mp,
                payload = EXCLUDED.payload,
                updated_at = NOW()'
        )->execute([
            $paymentId,
            $codigo !== '' ? $codigo : null,
            $modalidad !== '' ? $modalidad : null,
            $reserva !== false ? (int) $reserva['id'] : null,
            $status !== '' ? $status : 'desconocido',
            $statusDetail !== '' ? $statusDetail : null,
            $monto,
            $metodo !== '' ? $metodo : null,
            $fechaAprobado !== '' ? $fechaAprobado : null,
            $fechaCreadoMp !== '' ? $fechaCreadoMp : null,
            $payload === false ? null : $payload,
        ]);

        if ($status === 'approved' && $reserva !== false && (string) $reserva['estado'] === 'Pre-Reserva') {
            $pol = reservaPolitica($pdo);

            // Límite de pago: el mínimo entre pago_vence_at y
            // (inicio_at - ventana_pago_horas).
            $limiteTs = null;
            if (!empty($reserva['inicio_at'])) {
                $limiteTs = strtotime((string) $reserva['inicio_at'])
                    - ((int) $pol['ventana_pago_horas'] * 3600);
            }
            if (!empty($reserva['pago_vence_at'])) {
                $vence = strtotime((string) $reserva['pago_vence_at']);
                $limiteTs = $limiteTs === null ? $vence : min($limiteTs, $vence);
            }

            $tsPago = $fechaAprobado !== '' ? strtotime($fechaAprobado) : false;
            if ($tsPago === false) {
                $tsPago = time();
            }
            $enTermino = ($limiteTs === null) || ($tsPago <= $limiteTs + 60);
            $montoOk = $monto + 0.01 >= (float) $reserva['monto_total'];

            if ($enTermino && $montoOk) {
                $tabla = $modalidad === 'visita' ? 'reservas_visitas' : 'reservas_alojamiento';
                $upd = $pdo->prepare(
                    "UPDATE {$tabla}
                        SET estado = 'Confirmado',
                            motivo_cierre = NULL,
                            comprobado_at = COALESCE(comprobado_at, NOW()),
                            confirmado_at = NOW(),
                            estado_modificado_por = 'Mercado Pago',
                            estado_modificado_at = NOW(),
                            estado_origen = 'mercadopago'
                      WHERE id = ? AND estado = 'Pre-Reserva'"
                );
                $upd->execute([(int) $reserva['id']]);

                if ($upd->rowCount() > 0) {
                    $confirmada = true;
                    $mailCliente = trim((string) ($reserva['email'] ?? ''));
                    if ($mailCliente !== '') {
                        $n = encolarNotificacion(
                            $pdo, $modalidad, (int) $reserva['id'], 'confirmacion',
                            $mailCliente, 'cliente', null, $config
                        );
                        if ($n !== null) {
                            $notifs[] = $n;
                        }
                    }
                }
            }
        }

        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    if ($notifs !== []) {
        enviarNotificacionesInmediatas($pdo, $config, $notifs);
    }

    return [
        'ok'         => true,
        'payment_id' => $paymentId,
        'codigo'     => $codigo,
        'status'     => $status,
        'confirmada' => $confirmada,
    ];
}

/**
 * Conciliación de respaldo: busca en Mercado Pago los pagos actualizados en
 * los últimos días y los pasa por mpPagoProcesar. Cubre webhooks perdidos o
 * caídos y también reembolsos/contracargos de pagos viejos (por eso filtra por
 * date_last_updated y no por date_created).
 * Nunca lanza: si MP no responde, devuelve el error en el array.
 */
function mpConciliarPagos(PDO $pdo, array $config, int $dias = 30): array
{
    $res = ['consultado' => false, 'pagos' => 0, 'confirmadas' => 0, 'error' => null, 'error_detalle' => null];

    try {
        $token = mpCuentaToken($pdo);
        if ($token === null) {
            $res['error'] = 'sin_cuenta';
            $res['error_detalle'] = 'No hay una cuenta de Mercado Pago vinculada.';
            return $res;
        }

        $dias = max(1, min(365, $dias));
        $zona = reservaZona($config);
        $fin = new DateTimeImmutable('now', $zona);
        $ini = $fin->modify("-{$dias} days");

        $offset = 0;
        $paginas = 0;
        do {
            $url = 'https://api.mercadopago.com/v1/payments/search?' . http_build_query([
                'sort'       => 'date_last_updated',
                'criteria'   => 'desc',
                'range'      => 'date_last_updated',
                'begin_date' => $ini->format('Y-m-d\TH:i:s.vP'),
                'end_date'   => $fin->format('Y-m-d\TH:i:s.vP'),
                'limit'      => 50,
                'offset'     => $offset,
            ]);
            $resp = mpHttpJson('GET', $url, null, $token);
            if (!$resp['ok'] && (int) ($resp['status'] ?? 0) === 401) {
                $tokenNuevo = mpCuentaToken($pdo, true);
                if ($tokenNuevo !== null && $tokenNuevo !== $token) {
                    $token = $tokenNuevo;
                    $resp = mpHttpJson('GET', $url, null, $token);
                }
            }
            if (!$resp['ok'] || !is_array($resp['data'])) {
                $res['error'] = 'consulta_mp';
                $res['error_detalle'] = 'HTTP ' . (int) ($resp['status'] ?? 0);
                $detalleMp = '';
                if (is_array($resp['data'])) {
                    foreach (['message', 'error'] as $claveMp) {
                        if (isset($resp['data'][$claveMp]) && is_scalar($resp['data'][$claveMp])) {
                            $detalleMp = trim((string) $resp['data'][$claveMp]);
                            if ($detalleMp !== '') {
                                break;
                            }
                        }
                    }
                    if ($detalleMp === '' && isset($resp['data']['cause']) && is_array($resp['data']['cause'])) {
                        $causa = $resp['data']['cause'][0] ?? null;
                        if (is_array($causa) && isset($causa['description'])) {
                            $detalleMp = trim((string) $causa['description']);
                        }
                    }
                } elseif (!empty($resp['error'])) {
                    $detalleMp = (string) $resp['error'];
                }
                if ($detalleMp !== '') {
                    $res['error_detalle'] .= ' — ' . $detalleMp;
                }
                break;
            }

            $lote = $resp['data']['results'] ?? [];
            if (!is_array($lote)) {
                $lote = [];
            }
            foreach ($lote as $pago) {
                if (!is_array($pago)) {
                    continue;
                }
                try {
                    $r = mpPagoProcesar($pdo, $pago, $config);
                    if (!empty($r['ok'])) {
                        $res['pagos']++;
                        if (!empty($r['confirmada'])) {
                            $res['confirmadas']++;
                        }
                    }
                } catch (Throwable $e) {
                    error_log('[med_albergues][pagos_mp] ' . $e->getMessage());
                }
            }

            $offset += 50;
            $paginas++;
        } while (count($lote) === 50 && $paginas < 20);

        $res['consultado'] = true;
    } catch (Throwable $e) {
        $res['error'] = 'excepcion';
        error_log('[med_albergues][pagos_mp] ' . $e->getMessage());
    }

    return $res;
}
