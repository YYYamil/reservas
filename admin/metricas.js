(function () {
  'use strict';

  var API = '../api/index.php';
  var f = function (id) { return document.getElementById(id); };

  var ui = {
    estadoCarga: f('estadoCarga'),
    accesoDenegado: f('accesoDenegado'),
    accesoDenegadoMsg: f('accesoDenegadoMsg'),
    usuarioMetricas: f('usuarioMetricas'),
    contenido: f('metricasContenido'),
    preset: f('mPreset'),
    desde: f('mDesde'),
    hasta: f('mHasta'),
    albergue: f('mAlbergue'),
    modalidad: f('mModalidad'),
    btnAplicar: f('btnAplicar'),
    metaInfo: f('metaInfo'),
    error: f('errorMetricas'),
    bloqueAlertas: f('bloqueAlertas'),
    alertasGrid: f('alertasGrid'),
    kpiGrid: f('kpiGrid'),
    tablaModalidad: f('tablaModalidad'),
    ingresosResumen: f('ingresosResumen'),
    tablaIngresosMes: f('tablaIngresosMes'),
    ingresosPendientes: f('ingresosPendientes'),
    mpNota: f('mpNota'),
    ocupacionPeriodo: f('ocupacionPeriodo'),
    ocupacionResumen: f('ocupacionResumen'),
    theadOcupacionMes: f('theadOcupacionMes'),
    tablaOcupacionMes: f('tablaOcupacionMes'),
    proximosGrid: f('proximosGrid'),
    otrosIndicadores: f('otrosIndicadores'),
    tablaDiaSemana: f('tablaDiaSemana'),
    tablaEstados: f('tablaEstados'),
    embudoGrid: f('embudoGrid'),
    tiemposGrid: f('tiemposGrid'),
    comprobantesGrid: f('comprobantesGrid'),
    cancelacionesOrigen: f('cancelacionesOrigen'),
    tablaPlanillas: f('tablaPlanillas'),
    tablaComparativa: f('tablaComparativa'),
    coberturaNotas: f('coberturaNotas')
  };

  var ESTADO_ORDEN = ['Pre-Reserva', 'Comprobar', 'Confirmado', 'Devolver', 'Finalizado', 'Cancelado', 'Vencido'];
  var ESTADO_CLASE = {
    'Pre-Reserva': 'prereserva',
    'Comprobar': 'comprobar',
    'Confirmado': 'confirmado',
    'Devolver': 'devolver',
    'Finalizado': 'finalizado',
    'Cancelado': 'cancelado',
    'Vencido': 'vencido'
  };
  var DIAS = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  var ORIGENES = {
    'web': 'Cliente (web)',
    'admin': 'Administración',
    'auto-vencimiento': 'Vencimiento automático',
    'sin_dato': 'Sin dato'
  };
  var MP_ESTADOS = {
    'refunded': 'Reembolsados',
    'charged_back': 'Contracargos',
    'cancelled': 'Anulados'
  };

  var estado = {
    seq: 0,
    alberguesCargados: false,
    ultimaMeta: ''
  };

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function esNumero(v) {
    return v !== null && v !== undefined && v !== '' && isFinite(Number(v));
  }

  function fmtMoneda(v) {
    if (!esNumero(v)) { return '—'; }
    var n = Number(v);
    var signo = n < 0 ? '-' : '';
    return signo + '$' + Math.abs(n).toLocaleString('es-AR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    });
  }

  function fmtNum(v, decimales) {
    if (!esNumero(v)) { return '—'; }
    var d = typeof decimales === 'number' ? decimales : 0;
    return Number(v).toLocaleString('es-AR', {
      minimumFractionDigits: d,
      maximumFractionDigits: d
    });
  }

  function fmtPct(v) {
    if (!esNumero(v)) { return '—'; }
    return Number(v).toLocaleString('es-AR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 2
    }) + '%';
  }

  function fmtHoras(v) {
    if (!esNumero(v)) { return '—'; }
    return fmtNum(v, 1) + ' h';
  }

  function fmtFecha(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? (m[3] + '/' + m[2] + '/' + m[1]) : '—';
  }

  function fmtMes(mes) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(mes || ''));
    return m ? (m[2] + '/' + m[1]) : String(mes || '—');
  }

  function fmtFechaHora(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(v || ''));
    return m ? (m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5]) : '—';
  }

  function fmtPctSimple(a, b) {
    if (!b) { return '—'; }
    return fmtPct((Number(a) / Number(b)) * 100);
  }

  function etiquetaModalidad(m) {
    return m === 'visita' ? 'Visita diaria' : (m === 'alojamiento' ? 'Alojamiento' : m);
  }

  function llamar(accion, params) {
    var body = new URLSearchParams();
    body.set('action', accion);
    (params || new Map()).forEach(function (v, k) { body.set(k, v); });
    return fetch(API, { method: 'POST', body: body, credentials: 'same-origin' }).then(function (r) {
      return r.text().then(function (txt) {
        var j = null;
        try { j = JSON.parse(txt); } catch (e) { j = null; }
        if (r.status === 401) { throw { unauthorized: true }; }
        if (r.status === 403) { throw new Error((j && j.message) || 'Permiso denegado'); }
        if (!j) { throw new Error('Respuesta inválida del servidor'); }
        if (!j.success) { throw new Error(j.message || j.mensaje || 'Error'); }
        return j;
      });
    });
  }

  // ===================== Fechas y filtros =====================

  function pad2(n) { return String(n).padStart(2, '0'); }

  function fechaISO(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function rangoPreset(preset) {
    var hoy = new Date();
    if (preset === 'este-anio') {
      return { desde: hoy.getFullYear() + '-01-01', hasta: hoy.getFullYear() + '-12-31' };
    }
    if (preset === 'ultimos-30' || preset === 'ultimos-90') {
      var dias = preset === 'ultimos-30' ? 29 : 89;
      var desde = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - dias);
      return { desde: fechaISO(desde), hasta: fechaISO(hoy) };
    }
    if (preset === 'todo') {
      return { desde: '', hasta: '' };
    }
    return null;
  }

  function aplicarPreset() {
    var preset = ui.preset.value;
    if (preset === 'personalizado') {
      ui.desde.disabled = false;
      ui.hasta.disabled = false;
      return;
    }
    var r = rangoPreset(preset);
    if (r) {
      ui.desde.value = r.desde;
      ui.hasta.value = r.hasta;
    }
    ui.desde.disabled = true;
    ui.hasta.disabled = true;
  }

  function inicializarFiltros() {
    ui.preset.value = 'este-anio';
    aplicarPreset();

    ui.preset.addEventListener('change', function () {
      aplicarPreset();
      if (ui.preset.value !== 'personalizado') {
        cargarMetricas();
      } else {
        ui.desde.focus();
      }
    });

    function aplicarFechasPersonalizadas() {
      if (ui.preset.value !== 'personalizado') { return; }
      var desde = ui.desde.value;
      var hasta = ui.hasta.value;
      if (desde && hasta && desde > hasta) {
        mostrarError('La fecha desde no puede ser posterior a la fecha hasta.');
        return;
      }
      cargarMetricas();
    }

    ui.desde.addEventListener('change', aplicarFechasPersonalizadas);
    ui.hasta.addEventListener('change', aplicarFechasPersonalizadas);

    ui.btnAplicar.addEventListener('click', function () {
      if (ui.preset.value === 'personalizado') {
        aplicarFechasPersonalizadas();
      } else {
        cargarMetricas();
      }
    });

    ui.albergue.addEventListener('change', cargarMetricas);
    ui.modalidad.addEventListener('change', cargarMetricas);
  }

  function poblarAlbergues(lista) {
    if (estado.alberguesCargados) { return; }
    var actual = ui.albergue.value;
    (lista || []).forEach(function (a) {
      var o = document.createElement('option');
      o.value = String(a.id);
      o.textContent = a.nombre + (a.habilitado ? '' : ' (oculto)');
      ui.albergue.appendChild(o);
    });
    ui.albergue.value = actual;
    estado.alberguesCargados = true;
  }

  // ===================== Carga =====================

  function mostrarError(msg) {
    ui.error.textContent = msg || 'No se pudieron cargar las métricas.';
    ui.error.hidden = false;
  }

  function ocultarError() {
    ui.error.textContent = '';
    ui.error.hidden = true;
  }

  function cargarMetricas() {
    var seq = ++estado.seq;
    ocultarError();
    ui.btnAplicar.disabled = true;
    ui.btnAplicar.textContent = 'Actualizando...';
    if (!estado.ultimaMeta) {
      ui.metaInfo.textContent = 'Actualizando métricas...';
    }

    var params = new Map();
    params.set('desde', ui.desde.value || '');
    params.set('hasta', ui.hasta.value || '');
    params.set('albergue', ui.albergue.value || '');
    params.set('modalidad', ui.modalidad.value || '');

    llamar('adminMetricas', params).then(function (j) {
      if (seq !== estado.seq) { return; }
      poblarAlbergues(j.albergues);
      renderTodo(j);
    }).catch(function (e) {
      if (seq !== estado.seq) { return; }
      if (e && e.unauthorized) {
        window.location.replace('index.html');
        return;
      }
      if (estado.ultimaMeta) {
        ui.metaInfo.textContent = estado.ultimaMeta;
      } else if (ui.metaInfo.textContent === 'Actualizando métricas...') {
        ui.metaInfo.textContent = '';
      }
      mostrarError(e && e.message ? e.message : 'No se pudieron cargar las métricas.');
    }).finally(function () {
      if (seq !== estado.seq) { return; }
      ui.btnAplicar.disabled = false;
      ui.btnAplicar.textContent = 'Aplicar';
    });
  }

  // ===================== Render genérico =====================

  function kpiHtml(label, value, sub) {
    return '<article class="kpi">' +
      '<p class="kpi-label">' + esc(label) + '</p>' +
      '<p class="kpi-value">' + esc(value) + '</p>' +
      (sub ? '<p class="kpi-sub">' + esc(sub) + '</p>' : '') +
      '</article>';
  }

  function miniHtml(label, value, sub) {
    return '<div class="mini">' +
      '<p class="mini-label">' + esc(label) + '</p>' +
      '<p class="mini-value">' + esc(value) + '</p>' +
      (sub ? '<p class="mini-sub">' + esc(sub) + '</p>' : '') +
      '</div>';
  }

  function filaVacia(colspan, texto) {
    return '<tr><td colspan="' + colspan + '" class="vacio">' + esc(texto || 'Sin datos en el período.') + '</td></tr>';
  }

  function renderTodo(j) {
    renderMeta(j);
    renderAlertas(j.alertas || {});
    renderResumen(j);
    renderIngresos(j);
    renderOcupacion(j);
    renderReservas(j);
    renderComparativa(j);
    renderCobertura(j);
    ui.contenido.hidden = false;
  }

  function renderMeta(j) {
    var fl = j.filtros || {};
    var periodo;
    if (fl.desde && fl.hasta) {
      periodo = fmtFecha(fl.desde) + ' al ' + fmtFecha(fl.hasta);
    } else if (fl.desde) {
      periodo = 'desde ' + fmtFecha(fl.desde);
    } else if (fl.hasta) {
      periodo = 'hasta ' + fmtFecha(fl.hasta);
    } else {
      periodo = 'todo el histórico';
    }

    var albTxt = 'todos los albergues';
    if (fl.albergue_id && ui.albergue.selectedOptions && ui.albergue.selectedOptions.length) {
      albTxt = ui.albergue.selectedOptions[0].textContent;
    }
    var modTxt = fl.modalidad ? etiquetaModalidad(fl.modalidad) : 'todas las modalidades';

    var oc = (j.ocupacion && j.ocupacion.periodo) ? j.ocupacion.periodo : {};
    var ocTxt = (oc.desde && oc.hasta)
      ? 'ocupación por noches del ' + fmtFecha(oc.desde) + ' al ' + fmtFecha(oc.hasta)
      : 'sin período de ocupación';

    var texto = 'Estadías con inicio ' + periodo + ' · ' + albTxt + ' · ' + modTxt +
      ' · ' + ocTxt + ' · Zona ' + (j.zona || '') +
      ' · Actualizado ' + fmtFechaHora(j.generado_at);
    if (j.rango_datos && (j.rango_datos.min_fecha || j.rango_datos.max_fecha)) {
      texto += ' · Datos disponibles: ' + fmtFecha(j.rango_datos.min_fecha) +
        ' al ' + fmtFecha(j.rango_datos.max_fecha);
    }
    estado.ultimaMeta = texto;
    ui.metaInfo.textContent = texto;
  }

  // ===================== Alertas =====================

  function renderAlertas(a) {
    var venc = a.validacion_vencida || { cantidad: 0, monto: 0 };
    var comp = a.comprobar_pendientes || { cantidad: 0, monto: 0 };
    var dev = a.devoluciones_pendientes || { cantidad: 0, monto: 0, antiguedad_max_dias: null };
    var prv = a.pre_reservas_por_vencer || { cantidad: 0, monto: 0, horas: 48 };
    var prev = a.pre_reservas_vigentes || { cantidad: 0, monto: 0 };
    var mp = a.mp_sin_reflejar || { cantidad: 0, monto: 0, detalle: [] };

    function item(titulo, valor, detalle, activa) {
      return '<div class="alerta-item ' + (activa ? 'activa' : 'ok') + '">' +
        '<p class="alerta-titulo">' + esc(titulo) + '</p>' +
        '<p class="alerta-valor">' + esc(valor) + '</p>' +
        (detalle ? '<p class="alerta-detalle">' + esc(detalle) + '</p>' : '') +
        '</div>';
    }

    var html = '';
    html += item(
      'Validación vencida',
      fmtNum(venc.cantidad) + ' · ' + fmtMoneda(venc.monto),
      venc.cantidad > 0 ? 'Comprobantes fuera del plazo de revisión.' : 'Sin comprobantes vencidos.',
      venc.cantidad > 0
    );
    html += item(
      'Comprobantes pendientes',
      fmtNum(comp.cantidad) + ' · ' + fmtMoneda(comp.monto),
      comp.cantidad > 0 ? 'Incluye los que están fuera de plazo.' : 'No hay comprobantes por validar.',
      comp.cantidad > 0
    );
    var devDetalle = dev.cantidad > 0
      ? ('Antigüedad máxima: ' + (dev.antiguedad_max_dias == null ? '—' : fmtNum(dev.antiguedad_max_dias) + ' días'))
      : 'Sin devoluciones pendientes.';
    html += item(
      'Devoluciones pendientes',
      fmtNum(dev.cantidad) + ' · ' + fmtMoneda(dev.monto),
      devDetalle,
      dev.cantidad > 0
    );
    html += item(
      'Pre-Reservas por vencer (48 h)',
      fmtNum(prv.cantidad) + ' · ' + fmtMoneda(prv.monto),
      'Vigentes ahora: ' + fmtNum(prev.cantidad) + ' · ' + fmtMoneda(prev.monto),
      prv.cantidad > 0
    );
    var mpDetalle = 'Sin pagos de Mercado Pago para revisar.';
    if (mp.cantidad > 0 && Array.isArray(mp.detalle) && mp.detalle.length) {
      mpDetalle = mp.detalle.map(function (d) {
        return (MP_ESTADOS[d.status] || d.status) + ': ' + fmtNum(d.cantidad) + ' (' + fmtMoneda(d.monto) + ')';
      }).join(' · ');
    }
    html += item(
      'Pagos MP a revisar',
      fmtNum(mp.cantidad) + ' · ' + fmtMoneda(mp.monto),
      mpDetalle,
      mp.cantidad > 0
    );

    ui.alertasGrid.innerHTML = html;
    ui.bloqueAlertas.hidden = false;
  }

  // ===================== Resumen =====================

  function renderResumen(j) {
    var r = j.resumen || {};
    var mod = j.filtros ? j.filtros.modalidad : null;
    var oc = j.ocupacion || {};
    var html = '';

    html += kpiHtml(
      'Ingreso neto confirmado',
      fmtMoneda(r.ingreso_neto_confirmado),
      'Bruto ' + fmtMoneda(r.ingreso_bruto_confirmado) + ' − devoluciones ' + fmtMoneda(r.devoluciones_confirmadas)
    );
    html += kpiHtml(
      'Cobrado por Mercado Pago',
      fmtMoneda(j.mp ? j.mp.cobrado : 0),
      fmtNum(j.mp ? j.mp.pagos_aprobados : 0) + ' pagos aprobados · indicador separado'
    );
    html += kpiHtml(
      'Reservas confirmadas',
      fmtNum(r.reservas_confirmadas),
      fmtNum(r.reservas_creadas) + ' creadas · tasa ' + fmtPct(r.tasa_confirmacion_pct)
    );

    if (mod !== 'visita') {
      var aloj = oc.alojamiento;
      html += kpiHtml(
        'Ocupación alojamiento',
        aloj ? fmtPct(aloj.pct_confirmada) : '—',
        aloj
          ? ('Comprometida ' + fmtPct(aloj.pct_comprometida) + ' · capacidad actual')
          : 'Sin período de ocupación.'
      );
    }
    if (mod !== 'alojamiento') {
      var vis = oc.visitas;
      html += kpiHtml(
        'Ocupación visitas',
        vis ? fmtPct(vis.pct_confirmada) : '—',
        vis
          ? ('Comprometida ' + fmtPct(vis.pct_comprometida) + ' · capacidad diaria actual')
          : 'Sin período de ocupación.'
      );
    }
    html += kpiHtml(
      'Ticket promedio confirmado',
      fmtMoneda(r.ticket_promedio),
      'Sobre reservas confirmadas con monto'
    );
    html += kpiHtml(
      'Personas confirmadas',
      fmtNum(r.personas_confirmadas),
      'Suma de cantidad en reservas confirmadas'
    );
    ui.kpiGrid.innerHTML = html;

    var mods = mod ? [mod] : ['visita', 'alojamiento'];
    var tbody = ui.tablaModalidad.querySelector('tbody');
    tbody.innerHTML = mods.map(function (m) {
      var pm = (j.por_modalidad && j.por_modalidad[m]) || {};
      return '<tr>' +
        '<td>' + esc(etiquetaModalidad(m)) + '</td>' +
        '<td class="num">' + esc(fmtNum(pm.reservas_creadas)) + '</td>' +
        '<td class="num">' + esc(fmtNum(pm.reservas_confirmadas)) + '</td>' +
        '<td class="num">' + esc(fmtPct(pm.tasa_confirmacion_pct)) + '</td>' +
        '<td class="num">' + esc(fmtMoneda(pm.ingreso_bruto_confirmado)) + '</td>' +
        '<td class="num">' + esc(fmtMoneda(pm.devoluciones_confirmadas)) + '</td>' +
        '<td class="num destacado">' + esc(fmtMoneda(pm.ingreso_neto_confirmado)) + '</td>' +
        '<td class="num">' + esc(fmtMoneda(pm.mp_cobrado)) + '</td>' +
        '<td class="num">' + esc(fmtMoneda(pm.ticket_promedio)) + '</td>' +
        '</tr>';
    }).join('');
  }

  // ===================== Ingresos =====================

  function renderIngresos(j) {
    var ing = j.ingresos || {};
    var r = j.resumen || {};
    var mp = j.mp || {};

    var mini = '';
    mini += miniHtml('Bruto confirmado', fmtMoneda(ing.bruto_confirmado), 'Reservas confirmadas del período');
    mini += miniHtml('Devoluciones', fmtMoneda(ing.devoluciones_confirmadas), 'Registradas sobre confirmadas');
    mini += miniHtml('Neto confirmado', fmtMoneda(ing.neto_confirmado), 'Bruto − devoluciones confirmadas');
    mini += miniHtml('Devoluciones ejecutadas', fmtMoneda(ing.devoluciones_ejecutadas), 'Sobre reservas del período');
    mini += miniHtml('Devoluciones pendientes', fmtMoneda(ing.devoluciones_pendientes_periodo), 'En estado Devolver');
    mini += miniHtml('Devoluciones s/ no confirmadas', fmtMoneda(ing.devoluciones_no_confirmadas), 'Reservas sin confirmación previa');
    ui.ingresosResumen.innerHTML = mini;

    var tbody = ui.tablaIngresosMes.querySelector('tbody');
    var meses = ing.por_mes || [];
    if (!meses.length) {
      tbody.innerHTML = filaVacia(7, 'Sin datos de ingresos en el período.');
    } else {
      tbody.innerHTML = meses.map(function (m) {
        return '<tr>' +
          '<td>' + esc(fmtMes(m.mes)) + '</td>' +
          '<td class="num">' + esc(fmtNum(m.reservas_creadas)) + '</td>' +
          '<td class="num">' + esc(fmtNum(m.confirmadas)) + '</td>' +
          '<td class="num">' + esc(fmtMoneda(m.bruto_confirmado)) + '</td>' +
          '<td class="num">' + esc(fmtMoneda(m.devoluciones_confirmadas)) + '</td>' +
          '<td class="num destacado">' + esc(fmtMoneda(m.neto_confirmado)) + '</td>' +
          '<td class="num">' + esc(fmtMoneda(m.mp_cobrado)) + '</td>' +
          '</tr>';
      }).join('');
    }

    var pend = ing.pendientes_periodo || {};
    var pre = pend.pre_reserva || { cantidad: 0, monto: 0 };
    var comp = pend.comprobar || { cantidad: 0, monto: 0 };
    var dev = pend.devolver || { cantidad: 0, monto: 0 };
    var pendHtml = '';
    pendHtml += miniHtml('Pre-Reserva vigente', fmtNum(pre.cantidad), 'Monto potencial: ' + fmtMoneda(pre.monto));
    pendHtml += miniHtml('En Comprobar', fmtNum(comp.cantidad), 'Monto pendiente de validar: ' + fmtMoneda(comp.monto));
    pendHtml += miniHtml('En Devolver', fmtNum(dev.cantidad), 'Devolución calculada: ' + fmtMoneda(dev.monto));
    ui.ingresosPendientes.innerHTML = pendHtml;

    var partesMp = [];
    var reemb = mp.reembolsados || { cantidad: 0, monto: 0 };
    var contra = mp.contracargos || { cantidad: 0, monto: 0 };
    var anul = mp.anulados || { cantidad: 0, monto: 0 };
    if (reemb.cantidad > 0) { partesMp.push('reembolsados ' + fmtNum(reemb.cantidad) + ' (' + fmtMoneda(reemb.monto) + ')'); }
    if (contra.cantidad > 0) { partesMp.push('contracargos ' + fmtNum(contra.cantidad) + ' (' + fmtMoneda(contra.monto) + ')'); }
    if (anul.cantidad > 0) { partesMp.push('anulados ' + fmtNum(anul.cantidad) + ' (' + fmtMoneda(anul.monto) + ')'); }
    var notaMp = partesMp.length
      ? 'En las reservas del período, Mercado Pago informa: ' + partesMp.join(', ') + '. Se muestran aparte del cobrado aprobado.'
      : 'Mercado Pago no informa reembolsos, contracargos ni anulaciones en reservas del período.';
    notaMp += ' Los pagos manuales por comprobante no tienen medio de pago ni fecha de acreditación en el sistema.';
    if (r.mp_cobrado !== undefined) {
      notaMp += ' El cobrado por MP es un indicador separado y no se suma al ingreso neto confirmado.';
    }
    ui.mpNota.textContent = notaMp;
  }

  // ===================== Ocupación =====================

  function renderOcupacion(j) {
    var o = j.ocupacion || {};
    var per = o.periodo || {};
    var mod = j.filtros ? j.filtros.modalidad : null;
    var r = j.reservas || {};
    var otros = r.otros || {};

    ui.ocupacionPeriodo.textContent = (per.desde && per.hasta)
      ? ('Ocupación por noches del ' + fmtFecha(per.desde) + ' al ' + fmtFecha(per.hasta) + ' (' + fmtNum(per.dias) + ' días)')
      : 'Sin período de ocupación';

    var html = '';
    if (o.alojamiento) {
      html += miniHtml(
        'Alojamiento · ocupación confirmada',
        fmtPct(o.alojamiento.pct_confirmada),
        fmtNum(o.alojamiento.confirmadas) + ' camas-noche de ' + fmtNum(o.alojamiento.disponibles) +
          ' disponibles · comprometida ' + fmtPct(o.alojamiento.pct_comprometida)
      );
    }
    if (o.visitas) {
      html += miniHtml(
        'Visitas · ocupación confirmada',
        fmtPct(o.visitas.pct_confirmada),
        fmtNum(o.visitas.confirmadas) + ' personas de ' + fmtNum(o.visitas.disponibles) +
          ' disponibles · comprometida ' + fmtPct(o.visitas.pct_comprometida)
      );
    }
    if (!html) {
      html = miniHtml('Ocupación', '—', 'Sin período de ocupación para los filtros elegidos.');
    }
    ui.ocupacionResumen.innerHTML = html;

    // Tabla mensual dinámica
    var alojMes = (mod !== 'visita' && Array.isArray(o.alojamiento_por_mes)) ? o.alojamiento_por_mes : [];
    var visMes = (mod !== 'alojamiento' && Array.isArray(o.visitas_por_mes)) ? o.visitas_por_mes : [];
    var mostrarAloj = mod !== 'visita';
    var mostrarVis = mod !== 'alojamiento';
    var cols = ['Mes'];
    if (mostrarAloj) {
      cols = cols.concat(['Aloj. camas-noche', 'Aloj. disponibles', '% ocup. conf.', '% ocup. comp.']);
    }
    if (mostrarVis) {
      cols = cols.concat(['Visitas personas', 'Vis. disponibles', '% ocup. conf.', '% ocup. comp.']);
    }
    ui.theadOcupacionMes.innerHTML = '<tr>' + cols.map(function (c, idx) {
      return '<th scope="col"' + (idx > 0 ? ' class="num"' : '') + '>' + esc(c) + '</th>';
    }).join('') + '</tr>';

    var tbody = ui.tablaOcupacionMes.querySelector('tbody');
    var mapaAloj = {};
    var mapaVis = {};
    var mesesSet = {};
    alojMes.forEach(function (x) { mapaAloj[x.mes] = x; mesesSet[x.mes] = true; });
    visMes.forEach(function (x) { mapaVis[x.mes] = x; mesesSet[x.mes] = true; });
    var meses = Object.keys(mesesSet).sort();
    if (!meses.length) {
      tbody.innerHTML = filaVacia(cols.length, 'Sin meses para mostrar en el período.');
    } else {
      tbody.innerHTML = meses.map(function (m) {
        var a = mapaAloj[m] || {};
        var v = mapaVis[m] || {};
        var celdas = '<td>' + esc(fmtMes(m)) + '</td>';
        if (mostrarAloj) {
          celdas += '<td class="num">' + esc(fmtNum(a.confirmadas)) + '</td>' +
            '<td class="num">' + esc(fmtNum(a.disponibles)) + '</td>' +
            '<td class="num">' + esc(fmtPct(a.pct_confirmada)) + '</td>' +
            '<td class="num">' + esc(fmtPct(a.pct_comprometida)) + '</td>';
        }
        if (mostrarVis) {
          celdas += '<td class="num">' + esc(fmtNum(v.confirmadas)) + '</td>' +
            '<td class="num">' + esc(fmtNum(v.disponibles)) + '</td>' +
            '<td class="num">' + esc(fmtPct(v.pct_confirmada)) + '</td>' +
            '<td class="num">' + esc(fmtPct(v.pct_comprometida)) + '</td>';
        }
        return '<tr>' + celdas + '</tr>';
      }).join('');
    }

    // Próximos 7/30 días
    var prox = o.proximos || {};
    var proxHtml = '';
    ['7', '30'].forEach(function (clave) {
      var bloque = prox[clave];
      if (!bloque) { return; }
      var lineas = [];
      if (bloque.alojamiento) {
        lineas.push('Alojamiento: ' + fmtPct(bloque.alojamiento.pct_confirmada) + ' confirmada · ' +
          fmtPct(bloque.alojamiento.pct_comprometida) + ' comprometida · ' +
          fmtNum(bloque.alojamiento.confirmadas) + ' de ' + fmtNum(bloque.alojamiento.disponibles) + ' camas-noche');
      }
      if (bloque.visitas) {
        lineas.push('Visitas: ' + fmtPct(bloque.visitas.pct_confirmada) + ' confirmada · ' +
          fmtPct(bloque.visitas.pct_comprometida) + ' comprometida · ' +
          fmtNum(bloque.visitas.confirmadas) + ' de ' + fmtNum(bloque.visitas.disponibles) + ' personas');
      }
      if (!lineas.length) { lineas.push('Sin datos para este horizonte.'); }
      proxHtml += '<div class="mini">' +
        '<p class="mini-label">Próximos ' + esc(clave) + ' días · ' +
        esc(fmtFecha(bloque.desde)) + ' al ' + esc(fmtFecha(bloque.hasta)) + '</p>' +
        lineas.map(function (l) { return '<p class="mini-sub">' + esc(l) + '</p>'; }).join('') +
        '</div>';
    });
    ui.proximosGrid.innerHTML = proxHtml || miniHtml('Próximos días', '—', 'Sin datos.');

    // Otros indicadores
    var ant = otros.anticipacion_promedio_dias || { valor: null, muestras: 0 };
    var dur = otros.duracion_promedio_noches || { valor: null, muestras: 0 };
    var tam = otros.tamano_promedio_grupo || { valor: null, muestras: 0 };
    var otrosHtml = '';
    otrosHtml += miniHtml(
      'Anticipación promedio',
      ant.valor == null ? '—' : fmtNum(ant.valor, 1) + ' días',
      fmtNum(ant.muestras) + ' reservas del período'
    );
    otrosHtml += miniHtml(
      'Duración promedio (alojamiento)',
      dur.valor == null ? '—' : fmtNum(dur.valor, 1) + ' noches',
      fmtNum(dur.muestras) + ' reservas confirmadas'
    );
    otrosHtml += miniHtml(
      'Tamaño promedio del grupo',
      tam.valor == null ? '—' : fmtNum(tam.valor, 1) + ' personas',
      fmtNum(tam.muestras) + ' reservas confirmadas'
    );
    ui.otrosIndicadores.innerHTML = otrosHtml;

    var dias = otros.demanda_por_dia_semana || [];
    var tbodyDia = ui.tablaDiaSemana.querySelector('tbody');
    if (!dias.length) {
      tbodyDia.innerHTML = filaVacia(3, 'Sin datos de demanda.');
    } else {
      tbodyDia.innerHTML = dias.map(function (d) {
        return '<tr><td>' + esc(DIAS[d.dia] || ('Día ' + d.dia)) + '</td>' +
          '<td class="num">' + esc(fmtNum(d.reservas)) + '</td>' +
          '<td class="num">' + esc(fmtNum(d.personas)) + '</td></tr>';
      }).join('');
    }
  }

  // ===================== Reservas y operación =====================

  function renderReservas(j) {
    var r = j.reservas || {};
    var estados = r.por_estado || [];
    var tbodyEstado = ui.tablaEstados.querySelector('tbody');
    if (!estados.length) {
      tbodyEstado.innerHTML = filaVacia(3, 'Sin reservas en el período.');
    } else {
      tbodyEstado.innerHTML = estados.map(function (e) {
        var clase = ESTADO_CLASE[e.estado] || 'prereserva';
        return '<tr><td><span class="pill pill-neutral">' + esc(e.estado) + '</span></td>' +
          '<td class="num">' + esc(fmtNum(e.cantidad)) + '</td>' +
          '<td class="num">' + esc(fmtMoneda(e.monto)) + '</td></tr>';
      }).join('');
    }

    var emb = r.embudo || {};
    var embHtml = '';
    embHtml += miniHtml('Reservas creadas', fmtNum(emb.creadas), 'Estadías iniciadas en el período');
    embHtml += miniHtml('Con comprobante o pago', fmtNum(emb.con_comprobante), fmtPctSimple(emb.con_comprobante, emb.creadas) + ' de las creadas');
    embHtml += miniHtml('Confirmadas', fmtNum(emb.confirmadas), 'Tasa ' + fmtPct(emb.tasa_confirmacion_pct));
    embHtml += miniHtml('Finalizadas', fmtNum(emb.finalizadas), 'Cierre administrativo de estadía');
    ui.embudoGrid.innerHTML = embHtml;

    var t = r.tiempos || {};
    var tc = t.creacion_a_comprobante || { horas_promedio: null, muestras: 0 };
    var tcc = t.comprobante_a_confirmacion || { horas_promedio: null, muestras: 0 };
    var tcn = t.creacion_a_confirmacion || { horas_promedio: null, muestras: 0 };
    var vp = t.validacion_en_plazo || { pct: null, muestras: 0 };
    var tiemposHtml = '';
    tiemposHtml += miniHtml('Creación → comprobante', fmtHoras(tc.horas_promedio), fmtNum(tc.muestras) + ' muestras');
    tiemposHtml += miniHtml('Comprobante → confirmación', fmtHoras(tcc.horas_promedio), fmtNum(tcc.muestras) + ' muestras');
    tiemposHtml += miniHtml('Creación → confirmación', fmtHoras(tcn.horas_promedio), fmtNum(tcn.muestras) + ' muestras');
    tiemposHtml += miniHtml('Validación en plazo', fmtPct(vp.pct), fmtNum(vp.muestras) + ' muestras');
    ui.tiemposGrid.innerHTML = tiemposHtml;

    var c = r.comprobantes || {};
    var compHtml = '';
    compHtml += miniHtml('Comprobantes', fmtNum(c.total), 'Total subidos');
    compHtml += miniHtml('Aprobados', fmtNum(c.aprobados), 'Validados');
    compHtml += miniHtml('Rechazados', fmtNum(c.rechazados), 'Tasa de rechazo ' + fmtPct(c.tasa_rechazo_pct));
    compHtml += miniHtml('Pendientes', fmtNum(c.pendientes), 'En revisión');
    ui.comprobantesGrid.innerHTML = compHtml;

    var origenes = r.cancelaciones_por_origen || [];
    if (!origenes.length) {
      ui.cancelacionesOrigen.innerHTML = '<li><span>Sin cancelaciones en el período.</span></li>';
    } else {
      ui.cancelacionesOrigen.innerHTML = origenes.map(function (o) {
        return '<li><span>' + esc(ORIGENES[o.origen] || o.origen) + '</span>' +
          '<span class="lista-num">' + esc(fmtNum(o.cantidad)) + '</span></li>';
      }).join('');
    }

    var mod = j.filtros ? j.filtros.modalidad : null;
    var mods = mod ? [mod] : ['visita', 'alojamiento'];
    var planillas = r.planillas || {};
    var tbodyPlan = ui.tablaPlanillas.querySelector('tbody');
    tbodyPlan.innerHTML = mods.map(function (m) {
      var p = planillas[m] || {};
      if (!p.disponible) {
        return '<tr><td>' + esc(etiquetaModalidad(m)) + '</td>' +
          '<td class="num">' + esc(fmtNum(p.total_confirmadas)) + '</td>' +
          '<td colspan="5" class="texto">Planilla no disponible en este entorno; no se calculan completas ni incompletas.</td></tr>';
      }
      return '<tr><td>' + esc(etiquetaModalidad(m)) + '</td>' +
        '<td class="num">' + esc(fmtNum(p.total_confirmadas)) + '</td>' +
        '<td class="num">' + esc(fmtNum(p.completas)) + '</td>' +
        '<td class="num">' + esc(fmtNum(p.incompletas)) + '</td>' +
        '<td class="num">' + esc(fmtPct(p.pct_completas)) + '</td>' +
        '<td class="num">' + esc(fmtNum(p.personas_declaradas)) + '</td>' +
        '<td class="num">' + esc(fmtNum(p.personas_cargadas)) + '</td></tr>';
    }).join('');
  }

  // ===================== Comparativa =====================

  function renderComparativa(j) {
    var mod = j.filtros ? j.filtros.modalidad : null;
    var verAloj = mod !== 'visita';
    var verVis = mod !== 'alojamiento';
    var filas = j.comparativa || [];

    var cols = [
      { label: 'Albergue', key: 'albergue', tipo: 'texto' },
      { label: 'Cap. camas', key: 'capacidad', num: true },
      { label: 'Cap. visitas', key: 'capacidad_visitas', num: true },
      { label: 'Creadas', key: 'reservas_creadas', num: true },
      { label: 'Confirmadas', key: 'reservas_confirmadas', num: true },
      { label: 'Tasa conf.', key: 'tasa_confirmacion_pct', pct: true },
      { label: 'Bruto', key: 'ingreso_bruto', money: true },
      { label: 'Devoluciones', key: 'devoluciones', money: true },
      { label: 'Neto', key: 'ingreso_neto', money: true },
      { label: 'Cobrado MP', key: 'mp_cobrado', money: true },
      { label: 'Ticket prom.', key: 'ticket_promedio', money: true },
      { label: 'Personas conf.', key: 'personas_confirmadas', num: true },
      { label: 'Planillas %', key: 'planillas_pct', pct: true }
    ];
    if (verAloj) {
      cols = cols.concat([
        { label: 'Camas-noche conf.', key: 'camas_noche_confirmadas', num: true },
        { label: 'Ocup. aloj. conf.', key: 'ocupacion_alojamiento_pct', pct: true },
        { label: 'Ocup. aloj. comp.', key: 'ocupacion_alojamiento_comprometida_pct', pct: true }
      ]);
    }
    if (verVis) {
      cols = cols.concat([
        { label: 'Visitas conf.', key: 'visitas_confirmadas', num: true },
        { label: 'Ocup. visitas conf.', key: 'ocupacion_visitas_pct', pct: true },
        { label: 'Ocup. visitas comp.', key: 'ocupacion_visitas_comprometida_pct', pct: true }
      ]);
    }

    var table = ui.tablaComparativa;
    var thead = table.querySelector('thead');
    var tbody = table.querySelector('tbody');
    thead.innerHTML = '<tr>' + cols.map(function (c) {
      return '<th scope="col"' + (c.num || c.money || c.pct ? ' class="num"' : '') + '>' + esc(c.label) + '</th>';
    }).join('') + '</tr>';

    if (!filas.length) {
      tbody.innerHTML = filaVacia(cols.length, 'Sin datos por albergue para los filtros elegidos.');
      return;
    }

    tbody.innerHTML = filas.map(function (f) {
      var celdas = cols.map(function (c) {
        var v = f[c.key];
        var texto;
        if (c.money) { texto = fmtMoneda(v); }
        else if (c.pct) { texto = fmtPct(v); }
        else if (c.num) { texto = fmtNum(v); }
        else { texto = v == null ? '—' : String(v); }
        if (c.tipo === 'texto') {
          return '<td class="texto"><span class="destacado">' + esc(texto) + '</span>' +
            (f.habilitado ? '' : ' <span class="pill pill-neutral">Oculto</span>') + '</td>';
        }
        return '<td class="num' + (c.key === 'ingreso_neto' ? ' destacado' : '') + '">' + esc(texto) + '</td>';
      }).join('');
      return '<tr>' + celdas + '</tr>';
    }).join('');
  }

  // ===================== Cobertura =====================

  function renderCobertura(j) {
    var c = j.cobertura || {};
    var items = [];

    function item(label, valor, alerta) {
      return '<li><span>' + esc(label) + '</span><span class="lista-num">' +
        '<span class="pill ' + (alerta ? 'pill-warn' : 'pill-ok') + '">' + esc(valor) + '</span></span></li>';
    }

    items.push(item('Reservas del período sin monto', c.reservas_sin_monto > 0 ? fmtNum(c.reservas_sin_monto) : 'Sin faltantes', c.reservas_sin_monto > 0));
    items.push(item('Reservas confirmadas sin monto', c.confirmadas_sin_monto > 0 ? fmtNum(c.confirmadas_sin_monto) : 'Sin faltantes', c.confirmadas_sin_monto > 0));
    items.push(item('Finalizadas sin fecha de confirmación', c.finalizadas_sin_confirmar > 0 ? fmtNum(c.finalizadas_sin_confirmar) : 'Sin casos', c.finalizadas_sin_confirmar > 0));
    items.push(item('Planilla de alojamiento', c.planilla_alojamiento_disponible ? 'Disponible' : 'No disponible', !c.planilla_alojamiento_disponible));
    items.push(item('Planilla de visita', c.planilla_visita_disponible ? 'Disponible' : 'No disponible', !c.planilla_visita_disponible));
    ui.coberturaNotas.innerHTML = items.join('');
  }

  // ===================== Inicio y permisos =====================

  function mostrarDenegado(msg) {
    ui.estadoCarga.hidden = true;
    ui.contenido.hidden = true;
    ui.accesoDenegadoMsg.textContent = msg || 'Esta sección está disponible solo para el rol Super Admin.';
    ui.accesoDenegado.hidden = false;
  }

  function iniciar() {
    llamar('adminSesion', new Map()).then(function (j) {
      if (j.rol !== 'super_admin') {
        mostrarDenegado('Esta sección está disponible solo para el rol Super Admin.');
        return;
      }
      ui.usuarioMetricas.textContent = j.usuario || '';
      ui.estadoCarga.hidden = true;
      ui.contenido.hidden = false;
      inicializarFiltros();
      cargarMetricas();
    }).catch(function (e) {
      if (e && e.unauthorized) {
        window.location.replace('index.html');
        return;
      }
      mostrarDenegado((e && e.message) ? e.message : 'No se pudo verificar la sesión con el servidor.');
    });
  }

  iniciar();
})();
