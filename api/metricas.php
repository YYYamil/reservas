<?php
declare(strict_types=1);

/*
 * Métricas agregadas para el panel (solo lectura).
 *
 * No modifica datos ni esquema. Devuelve únicamente agregados por período de
 * estadía, sin datos personales (DNI, email, contacto, nombres, responsables
 * ni códigos de reserva).
 *
 * Se llama desde api/index.php (acción adminMetricas), que valida sesión y rol
 * super_admin antes de invocar calcularMetricasAdmin().
 */

// Evita ejecución directa del archivo si se pide por URL.
if (isset($_SERVER['SCRIPT_FILENAME']) && realpath((string) $_SERVER['SCRIPT_FILENAME']) === __FILE__) {
    http_response_code(404);
    exit;
}

/**
 * @param array{desde:?string,hasta:?string,albergue_id:?int,modalidad:?string} $filtros
 */
function calcularMetricasAdmin(PDO $pdo, array $config, array $filtros): array
{
    $tz   = (string) ($config['timezone'] ?? 'America/Argentina/Tucuman');
    $zona = new DateTimeZone($tz);
    $ahora = new DateTimeImmutable('now', $zona);
    $hoy = $ahora->format('Y-m-d');

    $pol = reservaPolitica($pdo);
    $tzSql = $pdo->quote($tz);
    $limiteSql = static fn (string $alias): string => reservaSqlLimite($alias, $pol);
    $estadoEfectivoSql = static function (string $alias) use ($limiteSql): string {
        return "CASE WHEN {$alias}estado = 'Pre-Reserva' AND ({$limiteSql($alias)}) <= NOW()"
            . " THEN 'Vencido' ELSE {$alias}estado END";
    };

    $desde      = $filtros['desde'] ?? null;
    $hasta      = $filtros['hasta'] ?? null;
    $albergueId = $filtros['albergue_id'] ?? null;
    $modalidad  = $filtros['modalidad'] ?? null;

    $esBoolPg = static function ($v): bool {
        return $v === true || $v === 1 || $v === '1' || $v === 't' || $v === 'true';
    };

    // ------------------------------------------------------------------
    // Albergues (catálogo; sin datos sensibles)
    // ------------------------------------------------------------------
    $albergues = [];
    $rowsAlb = $pdo->query(
        'SELECT id, nombre, capacidad, COALESCE(capacidad_visitas, capacidad) AS capacidad_visitas,
                monto_visita, monto_cama, habilitado
           FROM albergues
          ORDER BY id'
    )->fetchAll(PDO::FETCH_ASSOC);
    foreach ($rowsAlb as $rowAlb) {
        $albergues[(int) $rowAlb['id']] = [
            'id'                => (int) $rowAlb['id'],
            'nombre'            => (string) $rowAlb['nombre'],
            'capacidad'         => (int) $rowAlb['capacidad'],
            'capacidad_visitas' => (int) $rowAlb['capacidad_visitas'],
            'monto_visita'      => (float) $rowAlb['monto_visita'],
            'monto_cama'        => (float) $rowAlb['monto_cama'],
            'habilitado'        => $esBoolPg($rowAlb['habilitado']),
        ];
    }

    $albSeleccionados = [];
    foreach ($albergues as $alb) {
        if ($albergueId === null || $alb['id'] === $albergueId) {
            $albSeleccionados[$alb['id']] = $alb;
        }
    }
    $capAlojTotal = 0;
    $capVisTotal  = 0;
    foreach ($albSeleccionados as $alb) {
        $capAlojTotal += $alb['capacidad'];
        $capVisTotal  += $alb['capacidad_visitas'];
    }

    $incluyeVisita      = ($modalidad === null || $modalidad === 'visita');
    $incluyeAlojamiento = ($modalidad === null || $modalidad === 'alojamiento');

    // ------------------------------------------------------------------
    // Disponibilidad de tablas de planilla (pueden faltar en entornos viejos)
    // ------------------------------------------------------------------
    $tablasPlanilla = $pdo->query(
        "SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name IN ('reserva_visita_personas', 'reserva_alojamiento_personas')"
    )->fetchAll(PDO::FETCH_COLUMN);
    $planillaVisitaDisponible = in_array('reserva_visita_personas', $tablasPlanilla, true);
    $planillaAlojDisponible   = in_array('reserva_alojamiento_personas', $tablasPlanilla, true);

    // ------------------------------------------------------------------
    // Base: reservas del período (fecha de inicio de estadía), sin PII.
    // Se construye una rama por modalidad incluida en el filtro.
    // ------------------------------------------------------------------
    $paramsBase = [];
    $buildBranch = static function (string $mod) use (
        $pdo, $tzSql, $limiteSql, $estadoEfectivoSql, $desde, $hasta, $albergueId,
        $planillaVisitaDisponible, $planillaAlojDisponible, &$paramsBase
    ): string {
        if ($mod === 'visita') {
            $tabla = 'reservas_visitas';
            $fechaExpr = 'r.fecha_ingreso::date';
            $duracionSelect = 'NULL::int';
            $personasSelect = $planillaVisitaDisponible
                ? '(SELECT count(*)::int FROM reserva_visita_personas pp WHERE pp.reserva_id = r.id)'
                : '0';
            $mpCond = "((lower(COALESCE(pm.modalidad, '')) = 'visita' AND pm.reserva_pk = r.id)"
                . " OR pm.codigo_reserva = r.codigo_publico)";
            $compCond = "c.reserva_modalidad = 'visita' AND c.reserva_pk = r.id";
        } else {
            $tabla = 'reservas_alojamiento';
            $fechaExpr = "(r.inicio_at AT TIME ZONE {$tzSql})::date";
            $duracionSelect = '(SELECT count(*)::int FROM reserva_alojamiento_dias dd WHERE dd.reserva_id = r.id)';
            $personasSelect = $planillaAlojDisponible
                ? '(SELECT count(*)::int FROM reserva_alojamiento_personas pp WHERE pp.reserva_id = r.id)'
                : '0';
            $mpCond = "((lower(COALESCE(pm.modalidad, '')) = 'alojamiento' AND pm.reserva_pk = r.id)"
                . " OR pm.codigo_reserva = r.codigo_publico)";
            $compCond = "c.reserva_modalidad = 'alojamiento' AND c.reserva_pk = r.id";
        }

        $where = ['1 = 1'];
        if ($desde !== null) {
            $where[] = "{$fechaExpr} >= ?::date";
            $paramsBase[] = $desde;
        }
        if ($hasta !== null) {
            $where[] = "{$fechaExpr} <= ?::date";
            $paramsBase[] = $hasta;
        }
        if ($albergueId !== null) {
            $where[] = 'r.albergue_id = ?';
            $paramsBase[] = $albergueId;
        }
        $whereSql = implode(' AND ', $where);

        return "
            SELECT '{$mod}'::text AS modalidad,
                   r.id AS reserva_pk,
                   r.albergue_id,
                   {$fechaExpr} AS fecha_inicio,
                   r.cantidad,
                   r.monto_total,
                   r.devolucion_monto,
                   r.devolucion_pct,
                   r.estado,
                   ({$estadoEfectivoSql('r.')}) AS estado_efectivo,
                   r.estado_origen,
                   r.motivo_cierre,
                   r.cancelado_origen,
                   r.created_at,
                   r.comprobado_at,
                   r.confirmado_at,
                   r.finalizado_at,
                   r.cancelado_at,
                   r.validacion_vence_at,
                   r.devolucion_calculada_at,
                   r.devolucion_ejecutada_at,
                   r.inicio_at,
                   (EXTRACT(EPOCH FROM (r.inicio_at - (r.created_at AT TIME ZONE {$tzSql}))) / 86400.0)::float8 AS anticipacion_dias,
                   (EXTRACT(EPOCH FROM (r.comprobado_at - (r.created_at AT TIME ZONE {$tzSql}))) / 3600.0)::float8 AS horas_creacion_comprobante,
                   (EXTRACT(EPOCH FROM (r.confirmado_at - r.comprobado_at)) / 3600.0)::float8 AS horas_comprobante_confirmacion,
                   (EXTRACT(EPOCH FROM (r.confirmado_at - (r.created_at AT TIME ZONE {$tzSql}))) / 3600.0)::float8 AS horas_creacion_confirmacion,
                   {$duracionSelect} AS duracion_noches,
                   {$personasSelect} AS personas_cargadas,
                   COALESCE(mpm.mp_aprobados, 0) AS mp_aprobados,
                   COALESCE(mpm.mp_aprobado_monto, 0) AS mp_aprobado_monto,
                   COALESCE(mpm.mp_reembolsados, 0) AS mp_reembolsados,
                   COALESCE(mpm.mp_reembolsado_monto, 0) AS mp_reembolsado_monto,
                   COALESCE(mpm.mp_contracargos, 0) AS mp_contracargos,
                   COALESCE(mpm.mp_contracargo_monto, 0) AS mp_contracargo_monto,
                   COALESCE(mpm.mp_anulados, 0) AS mp_anulados,
                   COALESCE(mpm.mp_anulado_monto, 0) AS mp_anulado_monto,
                   COALESCE(cm.comp_total, 0) AS comp_total,
                   COALESCE(cm.comp_aprobados, 0) AS comp_aprobados,
                   COALESCE(cm.comp_rechazados, 0) AS comp_rechazados,
                   COALESCE(cm.comp_pendientes, 0) AS comp_pendientes
              FROM {$tabla} r
              LEFT JOIN LATERAL (
                    SELECT
                        COUNT(*) FILTER (WHERE lower(pm.status) = 'approved')::int AS mp_aprobados,
                        COALESCE(SUM(pm.monto) FILTER (WHERE lower(pm.status) = 'approved'), 0)::float8 AS mp_aprobado_monto,
                        COUNT(*) FILTER (WHERE lower(pm.status) = 'refunded')::int AS mp_reembolsados,
                        COALESCE(SUM(pm.monto) FILTER (WHERE lower(pm.status) = 'refunded'), 0)::float8 AS mp_reembolsado_monto,
                        COUNT(*) FILTER (WHERE lower(pm.status) = 'charged_back')::int AS mp_contracargos,
                        COALESCE(SUM(pm.monto) FILTER (WHERE lower(pm.status) = 'charged_back'), 0)::float8 AS mp_contracargo_monto,
                        COUNT(*) FILTER (WHERE lower(pm.status) = 'cancelled')::int AS mp_anulados,
                        COALESCE(SUM(pm.monto) FILTER (WHERE lower(pm.status) = 'cancelled'), 0)::float8 AS mp_anulado_monto
                      FROM pagos_mp pm
                     WHERE {$mpCond}
              ) mpm ON true
              LEFT JOIN LATERAL (
                    SELECT
                        COUNT(*)::int AS comp_total,
                        COUNT(*) FILTER (WHERE c.estado = 'aprobado')::int AS comp_aprobados,
                        COUNT(*) FILTER (WHERE c.estado = 'rechazado')::int AS comp_rechazados,
                        COUNT(*) FILTER (WHERE c.estado = 'pendiente')::int AS comp_pendientes
                      FROM comprobantes c
                     WHERE {$compCond}
              ) cm ON true
             WHERE {$whereSql}";
    };

    $ramas = [];
    if ($incluyeVisita) {
        $ramas[] = $buildBranch('visita');
    }
    if ($incluyeAlojamiento) {
        $ramas[] = $buildBranch('alojamiento');
    }
    $sqlBase = 'SELECT * FROM (' . implode(' UNION ALL ', $ramas) . ') b'
        . ' ORDER BY b.fecha_inicio ASC, b.modalidad ASC, b.reserva_pk ASC';
    $stmtBase = $pdo->prepare($sqlBase);
    $stmtBase->execute($paramsBase);
    $rawRows = $stmtBase->fetchAll(PDO::FETCH_ASSOC);

    $base = [];
    foreach ($rawRows as $fila) {
        $mod = (string) $fila['modalidad'];
        $monto = $fila['monto_total'] !== null ? (float) $fila['monto_total'] : null;
        $devMonto = $fila['devolucion_monto'] !== null ? (float) $fila['devolucion_monto'] : null;
        $confirmadoAt = $fila['confirmado_at'] !== null && $fila['confirmado_at'] !== ''
            ? (string) $fila['confirmado_at'] : null;
        $estadoEf = (string) $fila['estado_efectivo'];
        $cantidad = (int) $fila['cantidad'];
        $personasCargadas = (int) $fila['personas_cargadas'];
        $tablaPlanilla = $mod === 'visita' ? $planillaVisitaDisponible : $planillaAlojDisponible;

        $esConfirmada = $confirmadoAt !== null || $estadoEf === 'Confirmado';

        $base[] = [
            'modalidad'                 => $mod,
            'reserva_pk'                => (int) $fila['reserva_pk'],
            'albergue_id'               => (int) $fila['albergue_id'],
            'fecha_inicio'              => (string) $fila['fecha_inicio'],
            'mes'                       => substr((string) $fila['fecha_inicio'], 0, 7),
            'cantidad'                  => $cantidad,
            'monto_total'               => $monto,
            'devolucion_monto'          => $devMonto,
            'devolucion_pct'            => $fila['devolucion_pct'] !== null ? (float) $fila['devolucion_pct'] : null,
            'estado'                    => (string) $fila['estado'],
            'estado_efectivo'           => $estadoEf,
            'estado_origen'             => $fila['estado_origen'] !== null ? (string) $fila['estado_origen'] : null,
            'motivo_cierre'             => $fila['motivo_cierre'] !== null ? (string) $fila['motivo_cierre'] : null,
            'cancelado_origen'          => $fila['cancelado_origen'] !== null ? (string) $fila['cancelado_origen'] : null,
            'comprobado_at'             => $fila['comprobado_at'] !== null ? (string) $fila['comprobado_at'] : null,
            'confirmado_at'             => $confirmadoAt,
            'finalizado_at'             => $fila['finalizado_at'] !== null ? (string) $fila['finalizado_at'] : null,
            'cancelado_at'              => $fila['cancelado_at'] !== null ? (string) $fila['cancelado_at'] : null,
            'validacion_vence_at'       => $fila['validacion_vence_at'] !== null ? (string) $fila['validacion_vence_at'] : null,
            'devolucion_calculada_at'   => $fila['devolucion_calculada_at'] !== null ? (string) $fila['devolucion_calculada_at'] : null,
            'devolucion_ejecutada_at'   => $fila['devolucion_ejecutada_at'] !== null ? (string) $fila['devolucion_ejecutada_at'] : null,
            'inicio_at'                 => $fila['inicio_at'] !== null ? (string) $fila['inicio_at'] : null,
            'anticipacion_dias'         => $fila['anticipacion_dias'] !== null ? (float) $fila['anticipacion_dias'] : null,
            'horas_creacion_comprobante' => $fila['horas_creacion_comprobante'] !== null ? (float) $fila['horas_creacion_comprobante'] : null,
            'horas_comprobante_confirmacion' => $fila['horas_comprobante_confirmacion'] !== null ? (float) $fila['horas_comprobante_confirmacion'] : null,
            'horas_creacion_confirmacion' => $fila['horas_creacion_confirmacion'] !== null ? (float) $fila['horas_creacion_confirmacion'] : null,
            'duracion_noches'           => $fila['duracion_noches'] !== null ? (int) $fila['duracion_noches'] : null,
            'personas_cargadas'         => $personasCargadas,
            'planilla_disponible'       => $tablaPlanilla,
            'planilla_completa'         => $tablaPlanilla && $personasCargadas > 0 && $personasCargadas === $cantidad,
            'mp_aprobados'              => (int) $fila['mp_aprobados'],
            'mp_aprobado_monto'         => (float) $fila['mp_aprobado_monto'],
            'mp_reembolsados'           => (int) $fila['mp_reembolsados'],
            'mp_reembolsado_monto'      => (float) $fila['mp_reembolsado_monto'],
            'mp_contracargos'           => (int) $fila['mp_contracargos'],
            'mp_contracargo_monto'      => (float) $fila['mp_contracargo_monto'],
            'mp_anulados'               => (int) $fila['mp_anulados'],
            'mp_anulado_monto'          => (float) $fila['mp_anulado_monto'],
            'comp_total'                => (int) $fila['comp_total'],
            'comp_aprobados'            => (int) $fila['comp_aprobados'],
            'comp_rechazados'           => (int) $fila['comp_rechazados'],
            'comp_pendientes'           => (int) $fila['comp_pendientes'],
            'es_confirmada'             => $esConfirmada,
        ];
    }

    // ------------------------------------------------------------------
    // Rango de datos (sin filtro de fecha) para el preset "Todo" y ocupación
    // ------------------------------------------------------------------
    $minDato = null;
    $maxDato = null;
    $ramasRango = [];
    $paramsRango = [];
    if ($incluyeVisita) {
        $cond = '';
        if ($albergueId !== null) {
            $cond = ' WHERE r.albergue_id = ?';
            $paramsRango[] = $albergueId;
        }
        $ramasRango[] = "SELECT r.fecha_ingreso::date AS f FROM reservas_visitas r{$cond}";
    }
    if ($incluyeAlojamiento) {
        $cond = '';
        if ($albergueId !== null) {
            $cond = ' AND r.albergue_id = ?';
            $paramsRango[] = $albergueId;
        }
        $ramasRango[] = "SELECT d.fecha::date AS f FROM reserva_alojamiento_dias d"
            . " JOIN reservas_alojamiento r ON r.id = d.reserva_id WHERE 1 = 1{$cond}";
    }
    if ($ramasRango !== []) {
        $stmt = $pdo->prepare(
            'SELECT MIN(f)::text AS min_f, MAX(f)::text AS max_f FROM ('
            . implode(' UNION ALL ', $ramasRango) . ') rango'
        );
        $stmt->execute($paramsRango);
        $rango = $stmt->fetch(PDO::FETCH_ASSOC);
        if ($rango && $rango['min_f'] !== null) {
            $minDato = $rango['min_f'];
            $maxDato = $rango['max_f'];
        }
    }

    // Período efectivo para ocupación: si falta un extremo se completa con el
    // rango de datos disponibles. Si no hay datos ni fechas, queda sin período.
    $perDesde = $desde;
    $perHasta = $hasta;
    if ($perDesde === null || $perHasta === null) {
        if ($perDesde === null) {
            $perDesde = $minDato;
        }
        if ($perHasta === null) {
            $perHasta = $maxDato;
        }
    }
    if ($perDesde !== null && $perHasta !== null && $perDesde > $perHasta) {
        $perDesde = null;
        $perHasta = null;
    }

    $diasPeriodo = 0;
    $diasPorMes = [];
    if ($perDesde !== null && $perHasta !== null) {
        $cursor = DateTimeImmutable::createFromFormat('!Y-m-d', $perDesde, $zona);
        $fin = DateTimeImmutable::createFromFormat('!Y-m-d', $perHasta, $zona);
        if ($cursor !== false && $fin !== false) {
            while ($cursor <= $fin) {
                $claveMes = $cursor->format('Y-m');
                if (!isset($diasPorMes[$claveMes])) {
                    $diasPorMes[$claveMes] = 0;
                }
                $diasPorMes[$claveMes]++;
                $diasPeriodo++;
                $cursor = $cursor->modify('+1 day');
            }
        }
    }
    $mesesPeriodo = array_keys($diasPorMes);

    $pct = static function (int|float $numerador, int|float $denominador): ?float {
        return $denominador > 0 ? round(((float) $numerador / (float) $denominador) * 100, 2) : null;
    };
    $promedio = static function (array $valores, int $decimales = 2): ?float {
        $validos = [];
        foreach ($valores as $v) {
            if ($v !== null && is_numeric($v) && is_finite((float) $v) && (float) $v >= 0) {
                $validos[] = (float) $v;
            }
        }
        return $validos === [] ? null : round(array_sum($validos) / count($validos), $decimales);
    };

    // ------------------------------------------------------------------
    // Acumuladores principales
    // ------------------------------------------------------------------
    $resumen = [
        'reservas_creadas'            => 0,
        'reservas_confirmadas'        => 0,
        'reservas_finalizadas'        => 0,
        'ingreso_bruto_confirmado'    => 0.0,
        'devoluciones_confirmadas'    => 0.0,
        'ingreso_neto_confirmado'     => 0.0,
        'devoluciones_no_confirmadas' => 0.0,
        'devoluciones_ejecutadas'     => 0.0,
        'devoluciones_pendientes_periodo' => 0.0,
        'mp_cobrado'                  => 0.0,
        'mp_pagos_aprobados'          => 0,
        'mp_reembolsado_monto'        => 0.0,
        'mp_reembolsados'             => 0,
        'mp_contracargo_monto'        => 0.0,
        'mp_contracargos'             => 0,
        'mp_anulado_monto'            => 0.0,
        'mp_anulados'                 => 0,
        'ticket_promedio'             => null,
        'personas_confirmadas'        => 0,
    ];
    $confirmadasConMonto = 0;

    $porModalidad = [
        'visita' => [
            'reservas_creadas' => 0, 'reservas_confirmadas' => 0,
            'ingreso_bruto_confirmado' => 0.0, 'devoluciones_confirmadas' => 0.0,
            'ingreso_neto_confirmado' => 0.0, 'mp_cobrado' => 0.0,
            'mp_pagos_aprobados' => 0, 'ticket_promedio' => null, 'personas_confirmadas' => 0,
        ],
        'alojamiento' => [
            'reservas_creadas' => 0, 'reservas_confirmadas' => 0,
            'ingreso_bruto_confirmado' => 0.0, 'devoluciones_confirmadas' => 0.0,
            'ingreso_neto_confirmado' => 0.0, 'mp_cobrado' => 0.0,
            'mp_pagos_aprobados' => 0, 'ticket_promedio' => null, 'personas_confirmadas' => 0,
        ],
    ];
    $confirmadasConMontoMod = ['visita' => 0, 'alojamiento' => 0];

    $estadoOrden = ['Pre-Reserva', 'Comprobar', 'Confirmado', 'Devolver', 'Finalizado', 'Cancelado', 'Vencido'];
    $estados = [];
    foreach ($estadoOrden as $e) {
        $estados[$e] = ['estado' => $e, 'cantidad' => 0, 'monto' => 0.0];
    }

    $porMes = [];
    foreach ($mesesPeriodo as $m) {
        $porMes[$m] = [
            'mes' => $m, 'reservas_creadas' => 0, 'confirmadas' => 0,
            'bruto_confirmado' => 0.0, 'devoluciones_confirmadas' => 0.0,
            'neto_confirmado' => 0.0, 'mp_cobrado' => 0.0,
        ];
    }
    if ($porMes === []) {
        // Sin período efectivo (p. ej. sin datos y sin fechas): no hay filas.
    }

    $comprobantes = ['total' => 0, 'aprobados' => 0, 'rechazados' => 0, 'pendientes' => 0];
    $conComprobante = 0;
    $planillas = [
        'visita' => [
            'disponible' => $planillaVisitaDisponible,
            'total_confirmadas' => 0, 'completas' => 0, 'incompletas' => 0,
            'pct_completas' => null, 'personas_declaradas' => 0, 'personas_cargadas' => 0,
        ],
        'alojamiento' => [
            'disponible' => $planillaAlojDisponible,
            'total_confirmadas' => 0, 'completas' => 0, 'incompletas' => 0,
            'pct_completas' => null, 'personas_declaradas' => 0, 'personas_cargadas' => 0,
        ],
    ];
    $planillaEval = ['visita' => 0, 'alojamiento' => 0];
    $cancelOrigenes = [];
    $tiempos = [
        'creacion_a_comprobante' => [],
        'comprobante_a_confirmacion' => [],
        'creacion_a_confirmacion' => [],
    ];
    $validacionEnPlazo = ['en_plazo' => 0, 'total' => 0];
    $anticipaciones = [];
    $duraciones = [];
    $tamanosGrupo = [];
    $porDiaSemana = [];
    for ($d = 1; $d <= 7; $d++) {
        $porDiaSemana[$d] = ['dia' => $d, 'reservas' => 0, 'personas' => 0];
    }
    $pendientesPeriodo = [
        'pre_reserva' => ['cantidad' => 0, 'monto' => 0.0],
        'comprobar'   => ['cantidad' => 0, 'monto' => 0.0],
        'devolver'    => ['cantidad' => 0, 'monto' => 0.0],
    ];
    $cobertura = [
        'reservas_sin_monto' => 0,
        'confirmadas_sin_monto' => 0,
        'finalizadas_sin_confirmar' => 0,
        'planilla_alojamiento_disponible' => $planillaAlojDisponible,
        'planilla_visita_disponible' => $planillaVisitaDisponible,
    ];

    $albStats = [];
    foreach ($albSeleccionados as $idAlb => $alb) {
        $albStats[$idAlb] = [
            'albergue_id' => $idAlb,
            'albergue' => $alb['nombre'],
            'habilitado' => $alb['habilitado'],
            'capacidad' => $alb['capacidad'],
            'capacidad_visitas' => $alb['capacidad_visitas'],
            'reservas_creadas' => 0,
            'reservas_confirmadas' => 0,
            'confirmadas_con_monto' => 0,
            'ingreso_bruto' => 0.0,
            'devoluciones' => 0.0,
            'ingreso_neto' => 0.0,
            'mp_cobrado' => 0.0,
            'personas_confirmadas' => 0,
            'planilla_evaluables' => 0,
            'planillas_completas' => 0,
        ];
    }

    // ------------------------------------------------------------------
    // Recorrido de reservas del período
    // ------------------------------------------------------------------
    foreach ($base as $r) {
        $mod = $r['modalidad'];
        $idAlb = $r['albergue_id'];
        $estadoEf = $r['estado_efectivo'];
        $esConfirmada = $r['es_confirmada'];
        $monto = $r['monto_total'];

        $resumen['reservas_creadas']++;
        $porModalidad[$mod]['reservas_creadas']++;
        if (!isset($albStats[$idAlb])) {
            $albStats[$idAlb] = [
                'albergue_id' => $idAlb, 'albergue' => 'Albergue #' . $idAlb,
                'habilitado' => false, 'capacidad' => 0, 'capacidad_visitas' => 0,
                'reservas_creadas' => 0, 'reservas_confirmadas' => 0,
                'confirmadas_con_monto' => 0, 'ingreso_bruto' => 0.0,
                'devoluciones' => 0.0, 'ingreso_neto' => 0.0, 'mp_cobrado' => 0.0,
                'personas_confirmadas' => 0, 'planilla_evaluables' => 0, 'planillas_completas' => 0,
            ];
        }
        $albStats[$idAlb]['reservas_creadas']++;

        if (!isset($estados[$estadoEf])) {
            $estados[$estadoEf] = ['estado' => $estadoEf, 'cantidad' => 0, 'monto' => 0.0];
        }
        $estados[$estadoEf]['cantidad']++;
        if ($monto !== null) {
            $estados[$estadoEf]['monto'] += $monto;
        } else {
            $cobertura['reservas_sin_monto']++;
        }

        if (!isset($porMes[$r['mes']])) {
            $porMes[$r['mes']] = [
                'mes' => $r['mes'], 'reservas_creadas' => 0, 'confirmadas' => 0,
                'bruto_confirmado' => 0.0, 'devoluciones_confirmadas' => 0.0,
                'neto_confirmado' => 0.0, 'mp_cobrado' => 0.0,
            ];
        }
        $porMes[$r['mes']]['reservas_creadas']++;
        $porMes[$r['mes']]['mp_cobrado'] += $r['mp_aprobado_monto'];

        $resumen['mp_cobrado'] += $r['mp_aprobado_monto'];
        $resumen['mp_pagos_aprobados'] += $r['mp_aprobados'];
        $resumen['mp_reembolsado_monto'] += $r['mp_reembolsado_monto'];
        $resumen['mp_reembolsados'] += $r['mp_reembolsados'];
        $resumen['mp_contracargo_monto'] += $r['mp_contracargo_monto'];
        $resumen['mp_contracargos'] += $r['mp_contracargos'];
        $resumen['mp_anulado_monto'] += $r['mp_anulado_monto'];
        $resumen['mp_anulados'] += $r['mp_anulados'];

        $porModalidad[$mod]['mp_cobrado'] += $r['mp_aprobado_monto'];
        $porModalidad[$mod]['mp_pagos_aprobados'] += $r['mp_aprobados'];
        $albStats[$idAlb]['mp_cobrado'] += $r['mp_aprobado_monto'];

        $comprobantes['total'] += $r['comp_total'];
        $comprobantes['aprobados'] += $r['comp_aprobados'];
        $comprobantes['rechazados'] += $r['comp_rechazados'];
        $comprobantes['pendientes'] += $r['comp_pendientes'];
        if ($r['comprobado_at'] !== null || $r['comp_total'] > 0) {
            $conComprobante++;
        }

        if ($estadoEf === 'Finalizado') {
            $resumen['reservas_finalizadas']++;
            if (!$esConfirmada) {
                $cobertura['finalizadas_sin_confirmar']++;
            }
        }

        if ($estadoEf === 'Pre-Reserva') {
            $pendientesPeriodo['pre_reserva']['cantidad']++;
            $pendientesPeriodo['pre_reserva']['monto'] += $monto ?? 0.0;
        } elseif ($estadoEf === 'Comprobar') {
            $pendientesPeriodo['comprobar']['cantidad']++;
            $pendientesPeriodo['comprobar']['monto'] += $monto ?? 0.0;
        } elseif ($estadoEf === 'Devolver') {
            $pendientesPeriodo['devolver']['cantidad']++;
            $pendientesPeriodo['devolver']['monto'] += $r['devolucion_monto'] ?? 0.0;
        }

        if ($estadoEf === 'Cancelado') {
            $origen = $r['cancelado_origen'] ?: 'sin_dato';
            if (!isset($cancelOrigenes[$origen])) {
                $cancelOrigenes[$origen] = ['origen' => $origen, 'cantidad' => 0];
            }
            $cancelOrigenes[$origen]['cantidad']++;
        }

        if ($r['devolucion_monto'] !== null) {
            if ($esConfirmada) {
                $resumen['devoluciones_confirmadas'] += $r['devolucion_monto'];
                $porModalidad[$mod]['devoluciones_confirmadas'] += $r['devolucion_monto'];
                $albStats[$idAlb]['devoluciones'] += $r['devolucion_monto'];
                $porMes[$r['mes']]['devoluciones_confirmadas'] += $r['devolucion_monto'];
            } else {
                $resumen['devoluciones_no_confirmadas'] += $r['devolucion_monto'];
            }
            if ($r['devolucion_ejecutada_at'] !== null) {
                $resumen['devoluciones_ejecutadas'] += $r['devolucion_monto'];
            }
            if ($estadoEf === 'Devolver') {
                $resumen['devoluciones_pendientes_periodo'] += $r['devolucion_monto'];
            }
        }

        if ($esConfirmada) {
            $resumen['reservas_confirmadas']++;
            $porModalidad[$mod]['reservas_confirmadas']++;
            $albStats[$idAlb]['reservas_confirmadas']++;
            $resumen['personas_confirmadas'] += $r['cantidad'];
            $porModalidad[$mod]['personas_confirmadas'] += $r['cantidad'];
            $albStats[$idAlb]['personas_confirmadas'] += $r['cantidad'];
            $porMes[$r['mes']]['confirmadas']++;

            if ($monto !== null) {
                $resumen['ingreso_bruto_confirmado'] += $monto;
                $porModalidad[$mod]['ingreso_bruto_confirmado'] += $monto;
                $albStats[$idAlb]['ingreso_bruto'] += $monto;
                $albStats[$idAlb]['confirmadas_con_monto']++;
                $porMes[$r['mes']]['bruto_confirmado'] += $monto;
                $confirmadasConMonto++;
                $confirmadasConMontoMod[$mod]++;
            } else {
                $cobertura['confirmadas_sin_monto']++;
            }

            // Planillas (solo confirmadas)
            $planillas[$mod]['total_confirmadas']++;
            if ($r['planilla_disponible']) {
                $planillaEval[$mod]++;
                $planillas[$mod]['personas_declaradas'] += $r['cantidad'];
                $planillas[$mod]['personas_cargadas'] += $r['personas_cargadas'];
                if ($r['planilla_completa']) {
                    $planillas[$mod]['completas']++;
                } else {
                    $planillas[$mod]['incompletas']++;
                }
                $albStats[$idAlb]['planilla_evaluables']++;
                if ($r['planilla_completa']) {
                    $albStats[$idAlb]['planillas_completas']++;
                }
            }

            // Tiempos y validación
            if ($r['horas_creacion_comprobante'] !== null) {
                $tiempos['creacion_a_comprobante'][] = $r['horas_creacion_comprobante'];
            }
            if ($r['horas_comprobante_confirmacion'] !== null) {
                $tiempos['comprobante_a_confirmacion'][] = $r['horas_comprobante_confirmacion'];
            }
            if ($r['horas_creacion_confirmacion'] !== null) {
                $tiempos['creacion_a_confirmacion'][] = $r['horas_creacion_confirmacion'];
            }
            if ($r['confirmado_at'] !== null && $r['validacion_vence_at'] !== null) {
                $tsConf = strtotime($r['confirmado_at']);
                $tsVence = strtotime($r['validacion_vence_at']);
                if ($tsConf !== false && $tsVence !== false) {
                    $validacionEnPlazo['total']++;
                    if ($tsConf <= $tsVence) {
                        $validacionEnPlazo['en_plazo']++;
                    }
                }
            }

            // Otros indicadores sobre confirmadas
            if ($r['duracion_noches'] !== null && $r['duracion_noches'] > 0) {
                $duraciones[] = $r['duracion_noches'];
            }
            $tamanosGrupo[] = $r['cantidad'];
            $dt = DateTimeImmutable::createFromFormat('!Y-m-d', $r['fecha_inicio'], $zona);
            if ($dt !== false) {
                $diaSemana = (int) $dt->format('N');
                $porDiaSemana[$diaSemana]['reservas']++;
                $porDiaSemana[$diaSemana]['personas'] += $r['cantidad'];
            }
        }

        if ($r['anticipacion_dias'] !== null) {
            $anticipaciones[] = $r['anticipacion_dias'];
        }
    }

    // Cálculos derivados de ingresos
    $resumen['ingreso_neto_confirmado'] = round(
        $resumen['ingreso_bruto_confirmado'] - $resumen['devoluciones_confirmadas'],
        2
    );
    $resumen['ticket_promedio'] = $confirmadasConMonto > 0
        ? round($resumen['ingreso_bruto_confirmado'] / $confirmadasConMonto, 2)
        : null;
    $resumen['tasa_confirmacion_pct'] = $pct($resumen['reservas_confirmadas'], $resumen['reservas_creadas']);
    $resumen['devoluciones_confirmadas'] = round($resumen['devoluciones_confirmadas'], 2);
    $resumen['devoluciones_no_confirmadas'] = round($resumen['devoluciones_no_confirmadas'], 2);
    $resumen['devoluciones_ejecutadas'] = round($resumen['devoluciones_ejecutadas'], 2);
    $resumen['devoluciones_pendientes_periodo'] = round($resumen['devoluciones_pendientes_periodo'], 2);
    $resumen['ingreso_bruto_confirmado'] = round($resumen['ingreso_bruto_confirmado'], 2);

    foreach (['visita', 'alojamiento'] as $mod) {
        $porModalidad[$mod]['ingreso_neto_confirmado'] = round(
            $porModalidad[$mod]['ingreso_bruto_confirmado'] - $porModalidad[$mod]['devoluciones_confirmadas'],
            2
        );
        $porModalidad[$mod]['ticket_promedio'] = $confirmadasConMontoMod[$mod] > 0
            ? round($porModalidad[$mod]['ingreso_bruto_confirmado'] / $confirmadasConMontoMod[$mod], 2)
            : null;
        $porModalidad[$mod]['tasa_confirmacion_pct'] = $pct(
            $porModalidad[$mod]['reservas_confirmadas'],
            $porModalidad[$mod]['reservas_creadas']
        );
        $porModalidad[$mod]['ingreso_bruto_confirmado'] = round($porModalidad[$mod]['ingreso_bruto_confirmado'], 2);
        $porModalidad[$mod]['devoluciones_confirmadas'] = round($porModalidad[$mod]['devoluciones_confirmadas'], 2);
    }

    foreach ($porMes as &$filaMes) {
        $filaMes['neto_confirmado'] = round($filaMes['bruto_confirmado'] - $filaMes['devoluciones_confirmadas'], 2);
        $filaMes['bruto_confirmado'] = round($filaMes['bruto_confirmado'], 2);
        $filaMes['devoluciones_confirmadas'] = round($filaMes['devoluciones_confirmadas'], 2);
        $filaMes['mp_cobrado'] = round($filaMes['mp_cobrado'], 2);
    }
    unset($filaMes);

    // Planillas: porcentajes
    foreach (['visita', 'alojamiento'] as $mod) {
        $planillas[$mod]['pct_completas'] = $planillaEval[$mod] > 0
            ? $pct($planillas[$mod]['completas'], $planillaEval[$mod])
            : null;
    }

    $comprobantes['tasa_rechazo_pct'] = $comprobantes['total'] > 0
        ? $pct($comprobantes['rechazados'], $comprobantes['total'])
        : null;

    // Estados: ordenar según máquina de estados y redondear montos
    $estadoLista = [];
    foreach ($estadoOrden as $e) {
        if (!isset($estados[$e])) {
            $estados[$e] = ['estado' => $e, 'cantidad' => 0, 'monto' => 0.0];
        }
        $estados[$e]['monto'] = round($estados[$e]['monto'], 2);
        $estadoLista[] = $estados[$e];
    }
    foreach ($estados as $e => $filaEstado) {
        if (!in_array($e, $estadoOrden, true)) {
            $filaEstado['monto'] = round($filaEstado['monto'], 2);
            $estadoLista[] = $filaEstado;
        }
    }

    // Pendientes del período: redondeo
    foreach ($pendientesPeriodo as &$pend) {
        $pend['monto'] = round($pend['monto'], 2);
    }
    unset($pend);

    // Tiempos: promedios y muestras
    $tiemposResp = [];
    $etiquetasTiempos = [
        'creacion_a_comprobante' => null,
        'comprobante_a_confirmacion' => null,
        'creacion_a_confirmacion' => null,
    ];
    foreach ($etiquetasTiempos as $clave => $_) {
        $valores = $tiempos[$clave];
        $tiemposResp[$clave] = [
            'horas_promedio' => $promedio($valores, 1),
            'muestras' => count($valores),
        ];
    }
    $tiemposResp['validacion_en_plazo'] = [
        'pct' => $validacionEnPlazo['total'] > 0
            ? $pct($validacionEnPlazo['en_plazo'], $validacionEnPlazo['total'])
            : null,
        'muestras' => $validacionEnPlazo['total'],
    ];

    // Cancelaciones por origen: ordenar por cantidad y completar etiquetas en frontend
    $cancelLista = array_values($cancelOrigenes);
    usort($cancelLista, static fn (array $a, array $b): int => $b['cantidad'] <=> $a['cantidad']);

    // ------------------------------------------------------------------
    // Ocupación diaria (alojamiento por noche / visitas por día)
    // ------------------------------------------------------------------
    $fetchOcupacionDiaria = static function (string $mod, ?string $d, ?string $h) use (
        $pdo, $tzSql, $limiteSql, $albergueId
    ): array {
        if ($d === null || $h === null) {
            return [];
        }
        $params = [$d, $h];
        if ($mod === 'alojamiento') {
            $sql = "
                SELECT x.fecha::text AS fecha,
                       x.albergue_id,
                       COALESCE(SUM(x.cantidad) FILTER (
                           WHERE x.estado_efectivo = 'Confirmado'
                              OR (x.estado_efectivo = 'Finalizado' AND x.confirmado_at IS NOT NULL)
                       ), 0)::int AS confirmadas,
                       COALESCE(SUM(x.cantidad) FILTER (
                           WHERE x.estado_efectivo IN ('Pre-Reserva', 'Comprobar', 'Confirmado')
                       ), 0)::int AS comprometidas
                  FROM (
                        SELECT d.fecha::date AS fecha,
                               r.albergue_id,
                               d.cantidad,
                               r.confirmado_at,
                               CASE WHEN r.estado = 'Pre-Reserva'
                                         AND ({$limiteSql('r.')}) <= NOW()
                                    THEN 'Vencido' ELSE r.estado END AS estado_efectivo
                          FROM reserva_alojamiento_dias d
                          JOIN reservas_alojamiento r ON r.id = d.reserva_id
                         WHERE d.fecha::date BETWEEN ?::date AND ?::date
                           AND r.albergue_id IS NOT NULL
                  ) x
                 WHERE 1 = 1";
            if ($albergueId !== null) {
                $sql .= ' AND x.albergue_id = ?';
                $params[] = $albergueId;
            }
            $sql .= ' GROUP BY x.fecha, x.albergue_id';
        } else {
            $sql = "
                SELECT x.fecha::text AS fecha,
                       x.albergue_id,
                       COALESCE(SUM(x.cantidad) FILTER (
                           WHERE x.estado_efectivo = 'Confirmado'
                              OR (x.estado_efectivo = 'Finalizado' AND x.confirmado_at IS NOT NULL)
                       ), 0)::int AS confirmadas,
                       COALESCE(SUM(x.cantidad) FILTER (
                           WHERE x.estado_efectivo IN ('Pre-Reserva', 'Comprobar', 'Confirmado')
                       ), 0)::int AS comprometidas
                  FROM (
                        SELECT r.fecha_ingreso::date AS fecha,
                               r.albergue_id,
                               r.cantidad,
                               r.confirmado_at,
                               CASE WHEN r.estado = 'Pre-Reserva'
                                         AND ({$limiteSql('r.')}) <= NOW()
                                    THEN 'Vencido' ELSE r.estado END AS estado_efectivo
                          FROM reservas_visitas r
                         WHERE r.fecha_ingreso::date BETWEEN ?::date AND ?::date
                  ) x
                 WHERE 1 = 1";
            if ($albergueId !== null) {
                $sql .= ' AND x.albergue_id = ?';
                $params[] = $albergueId;
            }
            $sql .= ' GROUP BY x.fecha, x.albergue_id';
        }
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $salida = [];
        foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $f) {
            $salida[] = [
                'fecha' => (string) $f['fecha'],
                'albergue_id' => (int) $f['albergue_id'],
                'confirmadas' => (int) $f['confirmadas'],
                'comprometidas' => (int) $f['comprometidas'],
            ];
        }
        return $salida;
    };

    $ocAloj = [
        'confirmadas' => 0, 'comprometidas' => 0,
        'disponibles' => $incluyeAlojamiento && $diasPeriodo > 0 ? $capAlojTotal * $diasPeriodo : 0,
    ];
    $ocVis = [
        'confirmadas' => 0, 'comprometidas' => 0,
        'disponibles' => $incluyeVisita && $diasPeriodo > 0 ? $capVisTotal * $diasPeriodo : 0,
    ];
    $ocAlojPorMes = [];
    $ocVisPorMes = [];
    foreach ($mesesPeriodo as $m) {
        $ocAlojPorMes[$m] = [
            'mes' => $m, 'confirmadas' => 0, 'comprometidas' => 0,
            'disponibles' => $incluyeAlojamiento ? $capAlojTotal * $diasPorMes[$m] : 0,
        ];
        $ocVisPorMes[$m] = [
            'mes' => $m, 'confirmadas' => 0, 'comprometidas' => 0,
            'disponibles' => $incluyeVisita ? $capVisTotal * $diasPorMes[$m] : 0,
        ];
    }
    $ocAlojAlb = [];
    $ocVisAlb = [];
    foreach ($albSeleccionados as $idAlb => $alb) {
        $ocAlojAlb[$idAlb] = [
            'confirmadas' => 0, 'comprometidas' => 0,
            'disponibles' => $incluyeAlojamiento && $diasPeriodo > 0 ? $alb['capacidad'] * $diasPeriodo : 0,
        ];
        $ocVisAlb[$idAlb] = [
            'confirmadas' => 0, 'comprometidas' => 0,
            'disponibles' => $incluyeVisita && $diasPeriodo > 0 ? $alb['capacidad_visitas'] * $diasPeriodo : 0,
        ];
    }

    $ocAlojFechas = $incluyeAlojamiento ? $fetchOcupacionDiaria('alojamiento', $perDesde, $perHasta) : [];
    $ocVisFechas = $incluyeVisita ? $fetchOcupacionDiaria('visitas', $perDesde, $perHasta) : [];

    foreach ($ocAlojFechas as $f) {
        $mes = substr($f['fecha'], 0, 7);
        $ocAloj['confirmadas'] += $f['confirmadas'];
        $ocAloj['comprometidas'] += $f['comprometidas'];
        if (isset($ocAlojPorMes[$mes])) {
            $ocAlojPorMes[$mes]['confirmadas'] += $f['confirmadas'];
            $ocAlojPorMes[$mes]['comprometidas'] += $f['comprometidas'];
        }
        if (isset($ocAlojAlb[$f['albergue_id']])) {
            $ocAlojAlb[$f['albergue_id']]['confirmadas'] += $f['confirmadas'];
            $ocAlojAlb[$f['albergue_id']]['comprometidas'] += $f['comprometidas'];
        }
    }
    foreach ($ocVisFechas as $f) {
        $mes = substr($f['fecha'], 0, 7);
        $ocVis['confirmadas'] += $f['confirmadas'];
        $ocVis['comprometidas'] += $f['comprometidas'];
        if (isset($ocVisPorMes[$mes])) {
            $ocVisPorMes[$mes]['confirmadas'] += $f['confirmadas'];
            $ocVisPorMes[$mes]['comprometidas'] += $f['comprometidas'];
        }
        if (isset($ocVisAlb[$f['albergue_id']])) {
            $ocVisAlb[$f['albergue_id']]['confirmadas'] += $f['confirmadas'];
            $ocVisAlb[$f['albergue_id']]['comprometidas'] += $f['comprometidas'];
        }
    }

    $ocAlojResp = null;
    if ($incluyeAlojamiento && $perDesde !== null && $perHasta !== null && $diasPeriodo > 0) {
        $ocAlojResp = [
            'confirmadas' => $ocAloj['confirmadas'],
            'comprometidas' => $ocAloj['comprometidas'],
            'disponibles' => $ocAloj['disponibles'],
            'pct_confirmada' => $pct($ocAloj['confirmadas'], $ocAloj['disponibles']),
            'pct_comprometida' => $pct($ocAloj['comprometidas'], $ocAloj['disponibles']),
        ];
    }
    $ocVisResp = null;
    if ($incluyeVisita && $perDesde !== null && $perHasta !== null && $diasPeriodo > 0) {
        $ocVisResp = [
            'confirmadas' => $ocVis['confirmadas'],
            'comprometidas' => $ocVis['comprometidas'],
            'disponibles' => $ocVis['disponibles'],
            'pct_confirmada' => $pct($ocVis['confirmadas'], $ocVis['disponibles']),
            'pct_comprometida' => $pct($ocVis['comprometidas'], $ocVis['disponibles']),
        ];
    }

    $ocAlojMesResp = [];
    $ocVisMesResp = [];
    if ($perDesde !== null && $perHasta !== null && $diasPeriodo > 0) {
        foreach ($mesesPeriodo as $m) {
            if ($incluyeAlojamiento) {
                $ocAlojMesResp[] = [
                    'mes' => $m,
                    'confirmadas' => $ocAlojPorMes[$m]['confirmadas'],
                    'comprometidas' => $ocAlojPorMes[$m]['comprometidas'],
                    'disponibles' => $ocAlojPorMes[$m]['disponibles'],
                    'pct_confirmada' => $pct($ocAlojPorMes[$m]['confirmadas'], $ocAlojPorMes[$m]['disponibles']),
                    'pct_comprometida' => $pct($ocAlojPorMes[$m]['comprometidas'], $ocAlojPorMes[$m]['disponibles']),
                ];
            }
            if ($incluyeVisita) {
                $ocVisMesResp[] = [
                    'mes' => $m,
                    'confirmadas' => $ocVisPorMes[$m]['confirmadas'],
                    'comprometidas' => $ocVisPorMes[$m]['comprometidas'],
                    'disponibles' => $ocVisPorMes[$m]['disponibles'],
                    'pct_confirmada' => $pct($ocVisPorMes[$m]['confirmadas'], $ocVisPorMes[$m]['disponibles']),
                    'pct_comprometida' => $pct($ocVisPorMes[$m]['comprometidas'], $ocVisPorMes[$m]['disponibles']),
                ];
            }
        }
    }

    // Demanda próxima (7 y 30 días desde hoy), sin filtro de período.
    $hoyFecha = DateTimeImmutable::createFromFormat('!Y-m-d', $hoy, $zona);
    $upDesde = $hoy;
    $upFin30 = $hoyFecha !== false ? $hoyFecha->modify('+29 days')->format('Y-m-d') : $hoy;
    $upFin7  = $hoyFecha !== false ? $hoyFecha->modify('+6 days')->format('Y-m-d') : $hoy;
    $upAloj = $incluyeAlojamiento ? $fetchOcupacionDiaria('alojamiento', $upDesde, $upFin30) : [];
    $upVis  = $incluyeVisita ? $fetchOcupacionDiaria('visitas', $upDesde, $upFin30) : [];

    $calcularProximos = static function (int $dias, string $hastaHorizonte) use (
        $incluyeAlojamiento, $incluyeVisita, $capAlojTotal, $capVisTotal,
        $upAloj, $upVis, $upDesde, $pct
    ): array {
        $res = [
            'desde' => $upDesde,
            'hasta' => $hastaHorizonte,
            'dias' => $dias,
            'alojamiento' => null,
            'visitas' => null,
        ];
        if ($incluyeAlojamiento) {
            $conf = 0; $comp = 0;
            foreach ($upAloj as $f) {
                if ($f['fecha'] <= $hastaHorizonte) {
                    $conf += $f['confirmadas'];
                    $comp += $f['comprometidas'];
                }
            }
            $disp = $capAlojTotal * $dias;
            $res['alojamiento'] = [
                'confirmadas' => $conf, 'comprometidas' => $comp, 'disponibles' => $disp,
                'pct_confirmada' => $pct($conf, $disp),
                'pct_comprometida' => $pct($comp, $disp),
            ];
        }
        if ($incluyeVisita) {
            $conf = 0; $comp = 0;
            foreach ($upVis as $f) {
                if ($f['fecha'] <= $hastaHorizonte) {
                    $conf += $f['confirmadas'];
                    $comp += $f['comprometidas'];
                }
            }
            $disp = $capVisTotal * $dias;
            $res['visitas'] = [
                'confirmadas' => $conf, 'comprometidas' => $comp, 'disponibles' => $disp,
                'pct_confirmada' => $pct($conf, $disp),
                'pct_comprometida' => $pct($comp, $disp),
            ];
        }
        return $res;
    };
    $proximos = [
        '7' => $calcularProximos(7, $upFin7),
        '30' => $calcularProximos(30, $upFin30),
    ];

    // ------------------------------------------------------------------
    // Alertas operativas (situación actual; no dependen del período)
    // ------------------------------------------------------------------
    $alertas = [
        'validacion_vencida' => ['cantidad' => 0, 'monto' => 0.0],
        'comprobar_pendientes' => ['cantidad' => 0, 'monto' => 0.0],
        'devoluciones_pendientes' => ['cantidad' => 0, 'monto' => 0.0, 'antiguedad_max_dias' => null],
        'pre_reservas_por_vencer' => ['cantidad' => 0, 'monto' => 0.0, 'horas' => 48],
        'pre_reservas_vigentes' => ['cantidad' => 0, 'monto' => 0.0],
        'mp_sin_reflejar' => ['cantidad' => 0, 'monto' => 0.0, 'detalle' => []],
    ];

    $modsAlerta = [];
    if ($incluyeVisita) {
        $modsAlerta[] = ['visita', 'reservas_visitas'];
    }
    if ($incluyeAlojamiento) {
        $modsAlerta[] = ['alojamiento', 'reservas_alojamiento'];
    }
    foreach ($modsAlerta as [$modAlerta, $tablaAlerta]) {
        $params = [];
        $condAlb = '';
        if ($albergueId !== null) {
            $condAlb = ' AND rr.albergue_id = ?';
            $params[] = $albergueId;
        }
        $sqlAlerta = "
            SELECT
                COUNT(*) FILTER (WHERE r.estado_efe = 'Comprobar'
                                   AND r.validacion_vence_at IS NOT NULL
                                   AND r.validacion_vence_at < NOW())::int AS venc_cant,
                COALESCE(SUM(r.monto_total) FILTER (WHERE r.estado_efe = 'Comprobar'
                                   AND r.validacion_vence_at IS NOT NULL
                                   AND r.validacion_vence_at < NOW()), 0)::float8 AS venc_monto,
                COUNT(*) FILTER (WHERE r.estado_efe = 'Comprobar')::int AS comp_cant,
                COALESCE(SUM(r.monto_total) FILTER (WHERE r.estado_efe = 'Comprobar'), 0)::float8 AS comp_monto,
                COUNT(*) FILTER (WHERE r.estado = 'Devolver' AND r.devolucion_ejecutada_at IS NULL)::int AS dev_cant,
                COALESCE(SUM(r.devolucion_monto) FILTER (WHERE r.estado = 'Devolver' AND r.devolucion_ejecutada_at IS NULL), 0)::float8 AS dev_monto,
                MAX((EXTRACT(EPOCH FROM (NOW() - COALESCE(r.devolucion_calculada_at, r.cancelado_at, r.estado_modificado_at, NOW()))) / 86400.0)::float8)
                    FILTER (WHERE r.estado = 'Devolver' AND r.devolucion_ejecutada_at IS NULL) AS dev_max_dias,
                COUNT(*) FILTER (WHERE r.estado = 'Pre-Reserva'
                                   AND r.limite > NOW()
                                   AND r.limite <= NOW() + INTERVAL '48 hours')::int AS prv_cant,
                COALESCE(SUM(r.monto_total) FILTER (WHERE r.estado = 'Pre-Reserva'
                                   AND r.limite > NOW()
                                   AND r.limite <= NOW() + INTERVAL '48 hours'), 0)::float8 AS prv_monto,
                COUNT(*) FILTER (WHERE r.estado = 'Pre-Reserva' AND r.limite > NOW())::int AS prev_cant,
                COALESCE(SUM(r.monto_total) FILTER (WHERE r.estado = 'Pre-Reserva' AND r.limite > NOW()), 0)::float8 AS prev_monto
              FROM (
                    SELECT rr.*,
                           {$estadoEfectivoSql('rr.')} AS estado_efe,
                           {$limiteSql('rr.')} AS limite
                      FROM {$tablaAlerta} rr
                     WHERE 1 = 1{$condAlb}
              ) r";
        $stmtAlerta = $pdo->prepare($sqlAlerta);
        $stmtAlerta->execute($params);
        $filaAlerta = $stmtAlerta->fetch(PDO::FETCH_ASSOC) ?: [];
        $alertas['validacion_vencida']['cantidad'] += (int) ($filaAlerta['venc_cant'] ?? 0);
        $alertas['validacion_vencida']['monto'] += (float) ($filaAlerta['venc_monto'] ?? 0);
        $alertas['comprobar_pendientes']['cantidad'] += (int) ($filaAlerta['comp_cant'] ?? 0);
        $alertas['comprobar_pendientes']['monto'] += (float) ($filaAlerta['comp_monto'] ?? 0);
        $alertas['devoluciones_pendientes']['cantidad'] += (int) ($filaAlerta['dev_cant'] ?? 0);
        $alertas['devoluciones_pendientes']['monto'] += (float) ($filaAlerta['dev_monto'] ?? 0);
        if (isset($filaAlerta['dev_max_dias']) && $filaAlerta['dev_max_dias'] !== null) {
            $diasMax = max(0, (int) floor((float) $filaAlerta['dev_max_dias']));
            $actual = $alertas['devoluciones_pendientes']['antiguedad_max_dias'];
            $alertas['devoluciones_pendientes']['antiguedad_max_dias'] = $actual === null
                ? $diasMax : max($actual, $diasMax);
        }
        $alertas['pre_reservas_por_vencer']['cantidad'] += (int) ($filaAlerta['prv_cant'] ?? 0);
        $alertas['pre_reservas_por_vencer']['monto'] += (float) ($filaAlerta['prv_monto'] ?? 0);
        $alertas['pre_reservas_vigentes']['cantidad'] += (int) ($filaAlerta['prev_cant'] ?? 0);
        $alertas['pre_reservas_vigentes']['monto'] += (float) ($filaAlerta['prev_monto'] ?? 0);
    }
    foreach (['validacion_vencida', 'comprobar_pendientes', 'devoluciones_pendientes', 'pre_reservas_por_vencer', 'pre_reservas_vigentes'] as $claveAlerta) {
        $alertas[$claveAlerta]['monto'] = round($alertas[$claveAlerta]['monto'], 2);
    }

    // Pagos MP en estado no aprobado cuya reserva todavía no está en Devolver/Cancelado
    $mpExist = [];
    $paramsMp = [];
    $condMp = [];
    if ($incluyeVisita) {
        $sub = "(p.codigo_reserva = r.codigo_publico OR (lower(COALESCE(p.modalidad, '')) = 'visita' AND p.reserva_pk = r.id))"
            . " AND r.estado NOT IN ('Devolver', 'Cancelado')";
        if ($albergueId !== null) {
            $sub .= ' AND r.albergue_id = ?';
            $paramsMp[] = $albergueId;
        }
        $condMp[] = "EXISTS (SELECT 1 FROM reservas_visitas r WHERE {$sub})";
    }
    if ($incluyeAlojamiento) {
        $sub = "(p.codigo_reserva = r.codigo_publico OR (lower(COALESCE(p.modalidad, '')) = 'alojamiento' AND p.reserva_pk = r.id))"
            . " AND r.estado NOT IN ('Devolver', 'Cancelado')";
        if ($albergueId !== null) {
            $sub .= ' AND r.albergue_id = ?';
            $paramsMp[] = $albergueId;
        }
        $condMp[] = "EXISTS (SELECT 1 FROM reservas_alojamiento r WHERE {$sub})";
    }
    if ($condMp !== []) {
        $sqlMp = "SELECT lower(p.status) AS status,
                         COUNT(*)::int AS cantidad,
                         COALESCE(SUM(p.monto), 0)::float8 AS monto
                    FROM pagos_mp p
                   WHERE lower(p.status) IN ('refunded', 'charged_back', 'cancelled')
                     AND (" . implode(' OR ', $condMp) . ")
                   GROUP BY lower(p.status)";
        $stmtMp = $pdo->prepare($sqlMp);
        $stmtMp->execute($paramsMp);
        $detalleMp = [];
        $cantMp = 0;
        $montoMp = 0.0;
        foreach ($stmtMp->fetchAll(PDO::FETCH_ASSOC) as $filaMp) {
            $detalleMp[] = [
                'status' => (string) $filaMp['status'],
                'cantidad' => (int) $filaMp['cantidad'],
                'monto' => round((float) $filaMp['monto'], 2),
            ];
            $cantMp += (int) $filaMp['cantidad'];
            $montoMp += (float) $filaMp['monto'];
        }
        $alertas['mp_sin_reflejar'] = [
            'cantidad' => $cantMp,
            'monto' => round($montoMp, 2),
            'detalle' => $detalleMp,
        ];
    }

    // ------------------------------------------------------------------
    // Comparativa por albergue
    // ------------------------------------------------------------------
    $comparativa = [];
    foreach ($albStats as $idAlb => $st) {
        $alb = $albergues[$idAlb] ?? [
            'id' => $idAlb, 'nombre' => $st['albergue'], 'capacidad' => 0,
            'capacidad_visitas' => 0, 'monto_visita' => 0.0, 'monto_cama' => 0.0,
            'habilitado' => $st['habilitado'],
        ];
        $ocA = $ocAlojAlb[$idAlb] ?? ['confirmadas' => 0, 'comprometidas' => 0, 'disponibles' => 0];
        $ocV = $ocVisAlb[$idAlb] ?? ['confirmadas' => 0, 'comprometidas' => 0, 'disponibles' => 0];
        $ingBruto = round($st['ingreso_bruto'], 2);
        $dev = round($st['devoluciones'], 2);
        $ingNeto = round($ingBruto - $dev, 2);
        $ticketAlb = $st['confirmadas_con_monto'] > 0
            ? round($ingBruto / $st['confirmadas_con_monto'], 2)
            : null;
        $hayPeriodo = $perDesde !== null && $perHasta !== null && $diasPeriodo > 0;
        $comparativa[] = [
            'albergue_id' => $idAlb,
            'albergue' => $alb['nombre'],
            'habilitado' => $alb['habilitado'],
            'capacidad' => $alb['capacidad'],
            'capacidad_visitas' => $alb['capacidad_visitas'],
            'monto_visita' => $alb['monto_visita'],
            'monto_cama' => $alb['monto_cama'],
            'reservas_creadas' => $st['reservas_creadas'],
            'reservas_confirmadas' => $st['reservas_confirmadas'],
            'tasa_confirmacion_pct' => $pct($st['reservas_confirmadas'], $st['reservas_creadas']),
            'ingreso_bruto' => $ingBruto,
            'devoluciones' => $dev,
            'ingreso_neto' => $ingNeto,
            'mp_cobrado' => round($st['mp_cobrado'], 2),
            'ticket_promedio' => $ticketAlb,
            'personas_confirmadas' => $st['personas_confirmadas'],
            'planillas_pct' => $st['planilla_evaluables'] > 0
                ? $pct($st['planillas_completas'], $st['planilla_evaluables'])
                : null,
            'planillas_completas' => $st['planilla_evaluables'] > 0 ? $st['planillas_completas'] : null,
            'planillas_evaluables' => $st['planilla_evaluables'],
            'camas_noche_confirmadas' => $incluyeAlojamiento && $hayPeriodo ? $ocA['confirmadas'] : null,
            'camas_noche_comprometidas' => $incluyeAlojamiento && $hayPeriodo ? $ocA['comprometidas'] : null,
            'camas_noche_disponibles' => $incluyeAlojamiento && $hayPeriodo ? $ocA['disponibles'] : null,
            'ocupacion_alojamiento_pct' => $incluyeAlojamiento && $hayPeriodo
                ? $pct($ocA['confirmadas'], $ocA['disponibles']) : null,
            'ocupacion_alojamiento_comprometida_pct' => $incluyeAlojamiento && $hayPeriodo
                ? $pct($ocA['comprometidas'], $ocA['disponibles']) : null,
            'visitas_confirmadas' => $incluyeVisita && $hayPeriodo ? $ocV['confirmadas'] : null,
            'visitas_comprometidas' => $incluyeVisita && $hayPeriodo ? $ocV['comprometidas'] : null,
            'visitas_disponibles' => $incluyeVisita && $hayPeriodo ? $ocV['disponibles'] : null,
            'ocupacion_visitas_pct' => $incluyeVisita && $hayPeriodo
                ? $pct($ocV['confirmadas'], $ocV['disponibles']) : null,
            'ocupacion_visitas_comprometida_pct' => $incluyeVisita && $hayPeriodo
                ? $pct($ocV['comprometidas'], $ocV['disponibles']) : null,
        ];
    }
    usort($comparativa, static fn (array $a, array $b): int => strcmp($a['albergue'], $b['albergue']));

    // Ocupación dentro de por_modalidad y del resumen
    $porModalidad['alojamiento']['ocupacion_pct'] = $ocAlojResp['pct_confirmada'] ?? null;
    $porModalidad['visita']['ocupacion_pct'] = $ocVisResp['pct_confirmada'] ?? null;
    $resumen['ocupacion_alojamiento_pct'] = $ocAlojResp['pct_confirmada'] ?? null;
    $resumen['ocupacion_visitas_pct'] = $ocVisResp['pct_confirmada'] ?? null;

    // Demanda semanal en lista
    $demandaSemana = [];
    for ($d = 1; $d <= 7; $d++) {
        $demandaSemana[] = $porDiaSemana[$d];
    }

    return [
        'generado_at' => $ahora->format('Y-m-d H:i:s'),
        'hoy' => $hoy,
        'zona' => $tz,
        'moneda' => 'ARS',
        'filtros' => [
            'desde' => $desde,
            'hasta' => $hasta,
            'albergue_id' => $albergueId,
            'modalidad' => $modalidad,
        ],
        'rango_datos' => [
            'min_fecha' => $minDato,
            'max_fecha' => $maxDato,
        ],
        'albergues' => array_values($albergues),
        'resumen' => $resumen,
        'por_modalidad' => $porModalidad,
        'ingresos' => [
            'bruto_confirmado' => $resumen['ingreso_bruto_confirmado'],
            'devoluciones_confirmadas' => $resumen['devoluciones_confirmadas'],
            'neto_confirmado' => $resumen['ingreso_neto_confirmado'],
            'devoluciones_no_confirmadas' => $resumen['devoluciones_no_confirmadas'],
            'devoluciones_ejecutadas' => $resumen['devoluciones_ejecutadas'],
            'devoluciones_pendientes_periodo' => $resumen['devoluciones_pendientes_periodo'],
            'por_mes' => array_values($porMes),
            'pendientes_periodo' => $pendientesPeriodo,
        ],
        'mp' => [
            'cobrado' => round($resumen['mp_cobrado'], 2),
            'pagos_aprobados' => $resumen['mp_pagos_aprobados'],
            'reembolsados' => [
                'cantidad' => $resumen['mp_reembolsados'],
                'monto' => round($resumen['mp_reembolsado_monto'], 2),
            ],
            'contracargos' => [
                'cantidad' => $resumen['mp_contracargos'],
                'monto' => round($resumen['mp_contracargo_monto'], 2),
            ],
            'anulados' => [
                'cantidad' => $resumen['mp_anulados'],
                'monto' => round($resumen['mp_anulado_monto'], 2),
            ],
        ],
        'ocupacion' => [
            'periodo' => [
                'desde' => $perDesde,
                'hasta' => $perHasta,
                'dias' => $diasPeriodo,
            ],
            'alojamiento' => $ocAlojResp,
            'visitas' => $ocVisResp,
            'alojamiento_por_mes' => $ocAlojMesResp,
            'visitas_por_mes' => $ocVisMesResp,
            'proximos' => $proximos,
        ],
        'reservas' => [
            'por_estado' => $estadoLista,
            'embudo' => [
                'creadas' => $resumen['reservas_creadas'],
                'con_comprobante' => $conComprobante,
                'confirmadas' => $resumen['reservas_confirmadas'],
                'finalizadas' => $resumen['reservas_finalizadas'],
                'tasa_confirmacion_pct' => $resumen['tasa_confirmacion_pct'],
            ],
            'tiempos' => $tiemposResp,
            'comprobantes' => $comprobantes,
            'cancelaciones_por_origen' => $cancelLista,
            'planillas' => $planillas,
            'otros' => [
                'anticipacion_promedio_dias' => [
                    'valor' => $promedio($anticipaciones, 1),
                    'muestras' => count(array_filter($anticipaciones, static fn ($v): bool => $v !== null && $v >= 0)),
                ],
                'duracion_promedio_noches' => [
                    'valor' => $promedio($duraciones, 1),
                    'muestras' => count($duraciones),
                ],
                'tamano_promedio_grupo' => [
                    'valor' => $promedio($tamanosGrupo, 1),
                    'muestras' => count($tamanosGrupo),
                ],
                'demanda_por_dia_semana' => $demandaSemana,
            ],
        ],
        'alertas' => $alertas,
        'comparativa' => $comparativa,
        'cobertura' => $cobertura,
    ];
}
