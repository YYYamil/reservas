(function () {
  'use strict';

  var API = '../api/index.php';
  var f = function (id) { return document.getElementById(id); };

  var ui = {
    estadoCarga: f('estadoCarga'),
    vista: f('vistaPlanilla'),
    hojaAlbergue: f('hojaAlbergue'),
    resumen: f('resumen'),
    personas: f('personas'),
    total: f('total'),
    btnImprimir: f('btnImprimir')
  };

  var pk = new URLSearchParams(window.location.search).get('pk');
  var modalidad = new URLSearchParams(window.location.search).get('modalidad') === 'visita'
    ? 'visita'
    : 'alojamiento';

  function fechaLegible(iso) {
    if (!iso) return '—';
    var partes = String(iso).slice(0, 10).split('-');
    return partes.length === 3 ? partes[2] + '/' + partes[1] + '/' + partes[0] : String(iso);
  }

  function fechasLegibles(rango) {
    var fechas = String(rango || '')
      .split(',')
      .map(function (v) { return v.trim(); })
      .filter(Boolean)
      .map(fechaLegible);
    return fechas.length ? fechas.join(' al ') : '—';
  }

  function fechasDeReserva(r) {
    if (r.modalidad === 'visita') {
      var fecha = fechaLegible(r.fechaIngreso);
      var horario = [r.horaIngreso, r.horaEgreso].filter(Boolean).join(' a ');
      return horario ? fecha + ' · ' + horario : fecha;
    }
    return fechasLegibles(r.rangoFechas);
  }

  function mostrarError(mensaje) {
    ui.estadoCarga.textContent = mensaje;
    ui.estadoCarga.classList.add('error');
    ui.estadoCarga.hidden = false;
    ui.vista.hidden = true;
    ui.btnImprimir.disabled = true;
  }

  function dato(dl, etiqueta, valor) {
    var div = document.createElement('div');
    var dt = document.createElement('dt');
    var dd = document.createElement('dd');
    dt.textContent = etiqueta;
    dd.textContent = (valor === null || valor === undefined || valor === '') ? '—' : String(valor);
    div.appendChild(dt);
    div.appendChild(dd);
    dl.appendChild(div);
  }

  function mostrar(j) {
    var r = j.reserva || {};
    var personas = (j.personas || []).slice().sort(function (a, b) {
      return Number(a.orden) - Number(b.orden);
    });

    ui.hojaAlbergue.textContent = (r.albergue || '') +
      (r.modalidad === 'visita' ? ' · Visita diaria' : ' · Alojamiento');

    ui.resumen.textContent = '';
    dato(ui.resumen, 'Código', r.codigo || '—');
    dato(ui.resumen, 'Albergue', r.albergue || '—');
    dato(ui.resumen, 'Institución', r.institucion || '—');
    dato(ui.resumen, 'Responsable', r.responsable || '—');
    dato(ui.resumen, 'DNI responsable', r.dni || '—');
    dato(ui.resumen, 'Contacto', r.contacto || '—');
    dato(ui.resumen, 'Email', r.email || '—');
    dato(ui.resumen, r.modalidad === 'visita' ? 'Fecha y horario' : 'Fechas', fechasDeReserva(r));
    dato(ui.resumen, 'Estado', r.estado || '—');

    ui.personas.textContent = '';
    personas.forEach(function (p) {
      var tr = document.createElement('tr');
      [p.orden, p.nombre, p.apellido, p.dni].forEach(function (valor) {
        var td = document.createElement('td');
        td.textContent = String(valor == null ? '' : valor);
        tr.appendChild(td);
      });
      ui.personas.appendChild(tr);
    });

    ui.total.textContent = 'Total de personas: ' + personas.length + ' de ' + (r.cantidad || personas.length);

    ui.estadoCarga.hidden = true;
    ui.vista.hidden = false;
    ui.btnImprimir.disabled = false;
  }

  function cargar() {
    if (!pk || !/^\d+$/.test(pk)) {
      mostrarError('Falta el identificador de la reserva.');
      return;
    }

    var body = new FormData();
    body.set('action', 'adminPlanilla');
    body.set('modalidad', modalidad);
    body.set('pk', pk);

    fetch(API, { method: 'POST', body: body, credentials: 'same-origin' })
      .then(function (respuesta) {
        return respuesta.json().then(function (j) {
          if (respuesta.status === 401) {
            throw new Error('La sesión venció. Volvé a iniciar sesión en el panel.');
          }
          if (respuesta.status === 403) {
            throw new Error(j.message || 'No tenés permiso para ver esta planilla.');
          }
          if (respuesta.status === 409) {
            throw new Error(j.message || 'La planilla todavía no está completa.');
          }
          if (!respuesta.ok || !j.success) {
            throw new Error(j.message || 'No se pudo cargar la planilla.');
          }
          return j;
        });
      })
      .then(mostrar)
      .catch(function (e) {
        mostrarError(e.message || 'No se pudo cargar la planilla.');
      });
  }

  ui.btnImprimir.addEventListener('click', function () {
    window.print();
  });

  cargar();
})();
