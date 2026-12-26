/* ==========================================================================
   datos-contingente.js — planilla de personas de una reserva
   --------------------------------------------------------------------------
   Lee ?codigo=R-000000, ?modalidad=visita|alojamiento (opcional) y
   #dni=12345678 (el DNI viaja en el fragmento, igual que en el enlace para
   compartir de mi-reserva). Consulta consultarPlanilla y guarda con
   guardarPlanilla.

   La planilla es independiente del wizard: solo se completa desde acá. Se
   guarda completa y, cuando la reserva se cierra, queda en solo lectura.
   El PDF se genera con la impresión del navegador a partir de #planilla-impresion,
   que se llena únicamente con datos ya guardados.
   ========================================================================== */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const cargando = $('planilla-cargando');
  const errorPanel = $('planilla-error');
  const errorTexto = $('planilla-error-texto');
  const contenido = $('planilla-contenido');
  const form = $('planillaForm');
  const filas = $('planilla-filas');
  const guardar = $('planilla-guardar');
  const imprimir = $('planilla-imprimir');
  const soloLectura = $('planilla-solo-lectura');
  const guardada = $('planilla-guardada');
  const guardadaTexto = $('planilla-guardada-texto');
  const formError = $('planilla-form-error');
  const formErrorTexto = $('planilla-form-error-texto');
  const estadoBadge = $('planilla-estado-badge');

  let codigo = '';
  let dniAcceso = '';
  let modalidadUrl = '';
  let reserva = null;
  let personasGuardadas = [];
  let planillaCompleta = false;
  let planillaEditable = false;
  let guardando = false;

  /* --------------------------------------------------------------- helpers */

  function mostrar(nodo, visible) {
    if (!nodo) return;
    if (visible) nodo.removeAttribute('hidden');
    else nodo.setAttribute('hidden', '');
  }

  function texto(id, valor) {
    const nodo = $(id);
    if (nodo) nodo.textContent = valor;
  }

  function escapar(valor) {
    return window.V2 ? V2.escaparHtml(valor) : String(valor == null ? '' : valor);
  }

  function soloDigitos(valor, max) {
    const limpio = String(valor || '').replace(/\D+/g, '');
    return max ? limpio.slice(0, max) : limpio;
  }

  function fechaLegible(iso) {
    if (!iso) return '—';
    const partes = String(iso).slice(0, 10).split('-');
    return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : String(iso);
  }

  function fechasLegibles(rango) {
    const fechas = String(rango || '')
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean)
      .map(fechaLegible);
    return fechas.length ? fechas.join(' al ') : '—';
  }

  function fechasDeReserva(r) {
    if (!r) return '—';
    if (r.modalidad === 'visita') {
      const fecha = fechaLegible(r.fechaIngreso);
      const horario = [r.horaIngreso, r.horaEgreso].filter(Boolean).join(' a ');
      return horario ? `${fecha} · ${horario}` : fecha;
    }
    return fechasLegibles(r.rangoFechas);
  }

  function cantidadDeReserva(r) {
    const cantidad = Number(r && r.cantidad) || 0;
    if (r && r.modalidad === 'visita') {
      return `${cantidad} ${cantidad === 1 ? 'persona' : 'personas'}`;
    }
    return `${cantidad} cama(s)`;
  }

  function urlMiReserva() {
    const url = new URL('mi-reserva.html', window.location.href);
    url.search = '';
    url.hash = '';
    if (codigo) url.searchParams.set('codigo', codigo);
    if (/^\d{7,8}$/.test(dniAcceso)) url.hash = `dni=${dniAcceso}`;
    return url.href;
  }

  function aplicarEnlacesVolver() {
    const href = urlMiReserva();
    ['planilla-volver', 'planilla-volver-acciones'].forEach((id) => {
      const enlace = $(id);
      if (enlace) enlace.href = href;
    });
  }

  /* ------------------------------------------------------------- mensajes */

  function mostrarErrorGeneral(mensaje) {
    if (errorTexto) errorTexto.textContent = mensaje;
    mostrar(cargando, false);
    mostrar(contenido, false);
    mostrar(errorPanel, true);
  }

  function limpiarErrorFormulario() {
    mostrar(formError, false);
  }

  function mostrarErrorFormulario(mensaje) {
    if (formErrorTexto) formErrorTexto.textContent = mensaje;
    mostrar(formError, true);
    if (formError && formError.scrollIntoView) {
      formError.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function mostrarGuardada(mensaje) {
    if (guardadaTexto) guardadaTexto.textContent = mensaje || 'Planilla guardada.';
    mostrar(guardada, true);
    if (guardada && guardada.scrollIntoView) {
      guardada.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  /* ------------------------------------------------------------- resumen */

  function renderResumen() {
    texto('planilla-codigo', reserva.codigo || codigo);
    texto('planilla-albergue', reserva.albergue || '—');
    texto('planilla-institucion', reserva.institucion || '—');
    texto('planilla-responsable', reserva.responsable || '—');
    texto('planilla-fechas', fechasDeReserva(reserva));
    texto('planilla-cantidad', cantidadDeReserva(reserva));
    texto('planilla-estado', reserva.estado || '—');

    if (estadoBadge) {
      estadoBadge.className = `badge ${planillaCompleta ? 'badge--success' : 'badge--warning'}`;
    }
  }

  /* ------------------------------------------------------ filas del form */

  function filaHtml(persona, indice) {
    const numero = indice + 1;
    let nombre = persona ? persona.nombre : '';
    let apellido = persona ? persona.apellido : '';
    let dni = persona ? persona.dni : '';

    // El responsable se precarga solo con el DNI de la reserva. Si la reserva
    // vieja tiene 7 dígitos no se completa: la planilla exige 8.
    if (!persona && numero === 1 && /^\d{8}$/.test(String(reserva.dni || ''))) {
      dni = String(reserva.dni);
    }

    const deshabilitado = planillaEditable ? '' : ' disabled';
    const obligatorio = planillaEditable ? ' required' : '';
    const rol = numero === 1
      ? '<span class="badge badge--info">Responsable</span>'
      : '';

    return `
      <div class="planilla-fila" data-fila="${numero}">
        <div class="planilla-fila__cab">
          <span class="planilla-fila__num" aria-hidden="true">${numero}</span>
          ${rol}
        </div>
        <div class="planilla-fila__campos">
          <div class="field">
            <div class="field__head">
              <label class="field__label" for="persona-${numero}-nombre">Nombre</label>
              <span class="field__count" aria-hidden="true"></span>
            </div>
            <input
              class="input"
              id="persona-${numero}-nombre"
              name="nombre_${numero}"
              data-campo="nombre"
              data-regla="nombre_persona"
              data-contador="60"
              maxlength="60"
              autocomplete="off"
              value="${escapar(nombre)}"${deshabilitado}${obligatorio}
            />
          </div>
          <div class="field">
            <div class="field__head">
              <label class="field__label" for="persona-${numero}-apellido">Apellido</label>
              <span class="field__count" aria-hidden="true"></span>
            </div>
            <input
              class="input"
              id="persona-${numero}-apellido"
              name="apellido_${numero}"
              data-campo="apellido"
              data-regla="apellido_persona"
              data-contador="60"
              maxlength="60"
              autocomplete="off"
              value="${escapar(apellido)}"${deshabilitado}${obligatorio}
            />
          </div>
          <div class="field planilla-fila__dni">
            <div class="field__head">
              <label class="field__label" for="persona-${numero}-dni">DNI</label>
              <span class="field__count" aria-hidden="true"></span>
            </div>
            <input
              class="input"
              id="persona-${numero}-dni"
              name="dni_${numero}"
              data-campo="dni"
              data-regla="dni8"
              data-contador="8"
              type="text"
              inputmode="numeric"
              pattern="\\d{8}"
              minlength="8"
              maxlength="8"
              placeholder="8 números"
              autocomplete="off"
              value="${escapar(dni)}"${deshabilitado}${obligatorio}
            />
          </div>
        </div>
      </div>`;
  }

  function renderFormulario() {
    if (!filas || !reserva) return;
    const porOrden = new Map(personasGuardadas.map((p) => [Number(p.orden), p]));
    const total = Number(reserva.cantidad) || 0;
    let html = '';
    for (let i = 0; i < total; i++) {
      html += filaHtml(porOrden.get(i + 1), i);
    }
    filas.innerHTML = html;
    if (window.V2Validacion && form) V2Validacion.mejorar(form);
  }

  function renderEstadoPlanilla() {
    mostrar(soloLectura, !planillaEditable);
    if (guardar) {
      guardar.hidden = !planillaEditable;
      guardar.disabled = !planillaEditable || guardando;
      const etiqueta = guardar.querySelector('.btn__label');
      if (etiqueta && !guardando) {
        etiqueta.textContent = planillaCompleta ? 'Guardar cambios' : 'Guardar planilla';
      }
    }
    if (imprimir) imprimir.disabled = !planillaCompleta;
  }

  /* ------------------------------------------------------------ impresión */

  function renderImpresion() {
    if (!reserva) return;
    texto('impresion-codigo', reserva.codigo || codigo);
    texto('impresion-albergue', reserva.albergue || '—');
    texto('impresion-institucion', reserva.institucion || '—');
    texto('impresion-responsable', reserva.responsable || '—');
    texto('impresion-fechas', fechasDeReserva(reserva));
    texto('impresion-cantidad', cantidadDeReserva(reserva));
    texto(
      'planilla-impresion-sub',
      reserva.modalidad === 'visita'
        ? 'Albergues recreativos · Visita diaria'
        : 'Albergues recreativos · Alojamiento'
    );

    const tbody = $('planilla-impresion-filas');
    if (tbody) {
      tbody.innerHTML = personasGuardadas
        .slice()
        .sort((a, b) => Number(a.orden) - Number(b.orden))
        .map((p) => `
          <tr>
            <td>${Number(p.orden)}</td>
            <td>${escapar(p.nombre)}</td>
            <td>${escapar(p.apellido)}</td>
            <td>${escapar(p.dni)}</td>
          </tr>`)
        .join('');
    }

    texto(
      'planilla-impresion-total',
      planillaCompleta
        ? `Total de personas: ${personasGuardadas.length} de ${reserva.cantidad}`
        : 'Planilla incompleta: todavía no se puede imprimir.'
    );
    texto(
      'planilla-impresion-generado',
      planillaCompleta
        ? `Generado el ${new Date().toLocaleString('es-AR')} · Reserva ${reserva.codigo || codigo}`
        : ''
    );
  }

  function imprimirPlanilla() {
    if (!planillaCompleta) return;
    renderImpresion();
    window.print();
  }

  /* --------------------------------------------------------------- carga */

  async function cargarPlanilla() {
    try {
      const json = await V2.apiPost('consultarPlanilla', {
        idReserva: codigo,
        dni: dniAcceso,
        modalidad: modalidadUrl
      });
      if (!json.success || !json.reserva) {
        throw new Error(json.message || 'No encontramos la reserva.');
      }

      reserva = json.reserva;
      personasGuardadas = Array.isArray(json.personas) ? json.personas : [];
      planillaCompleta = Boolean(json.planillaCompleta);
      planillaEditable = Boolean(json.planillaEditable);

      mostrar(cargando, false);
      mostrar(errorPanel, false);
      mostrar(contenido, true);

      renderResumen();
      renderFormulario();
      renderEstadoPlanilla();
      renderImpresion();
      aplicarEnlacesVolver();
    } catch (error) {
      mostrarErrorGeneral(error.message || 'No pudimos abrir la planilla.');
    }
  }

  /* --------------------------------------------------------------- guardar */

  function leerPersonasDelFormulario() {
    return Array.from(document.querySelectorAll('#planilla-filas .planilla-fila')).map((fila) => {
      const valor = (campo) => {
        const input = fila.querySelector(`[data-campo="${campo}"]`);
        return input ? String(input.value || '').trim() : '';
      };
      return { nombre: valor('nombre'), apellido: valor('apellido'), dni: valor('dni') };
    });
  }

  function enfocarDni(indice) {
    const input = document.querySelector(`#persona-${indice + 1}-dni`);
    if (!input) return;
    if (input.scrollIntoView) input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input.focus();
  }

  function ponerGuardando(activo) {
    guardando = activo;
    if (!guardar) return;
    guardar.classList.toggle('is-loading', activo);
    guardar.disabled = activo || !planillaEditable;
    if (activo) guardar.setAttribute('aria-busy', 'true');
    else guardar.removeAttribute('aria-busy');
    const etiqueta = guardar.querySelector('.btn__label');
    if (etiqueta) {
      if (activo) etiqueta.textContent = 'Guardando…';
      else etiqueta.textContent = planillaCompleta ? 'Guardar cambios' : 'Guardar planilla';
    }
  }

  async function enviarPlanilla(evento) {
    if (evento) evento.preventDefault();
    if (guardando || !planillaEditable || !form) return;

    limpiarErrorFormulario();
    mostrar(guardada, false);

    if (window.V2Validacion && !V2Validacion.revisar(form)) return;

    const personas = leerPersonasDelFormulario();
    const vistos = new Map();
    for (let i = 0; i < personas.length; i++) {
      const dni = personas[i].dni;
      if (!dni) continue;
      if (vistos.has(dni)) {
        mostrarErrorFormulario(
          `El DNI ${dni} está repetido en la fila ${i + 1}. Cada persona tiene que tener un DNI distinto.`
        );
        enfocarDni(i);
        return;
      }
      vistos.set(dni, i);
    }

    ponerGuardando(true);
    try {
      const json = await V2.apiPost('guardarPlanilla', {
        idReserva: codigo,
        dni: dniAcceso,
        modalidad: reserva.modalidad || modalidadUrl,
        personas: JSON.stringify(personas)
      });
      if (!json.success) {
        throw new Error(json.message || 'No se pudo guardar la planilla.');
      }

      personasGuardadas = Array.isArray(json.personas) ? json.personas : personas;
      planillaCompleta = Boolean(json.planillaCompleta);
      planillaEditable = Boolean(json.planillaEditable);

      renderResumen();
      renderEstadoPlanilla();
      renderImpresion();
      mostrarGuardada(json.message || 'Planilla guardada correctamente.');
    } catch (error) {
      mostrarErrorFormulario(error.message || 'No se pudo guardar la planilla. Probá de nuevo.');
    } finally {
      ponerGuardando(false);
    }
  }

  /* --------------------------------------------------------------- eventos */

  if (form) form.addEventListener('submit', enviarPlanilla);
  if (imprimir) imprimir.addEventListener('click', imprimirPlanilla);

  /* ------------------------------------------------------------- arranque */

  function iniciar() {
    const params = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));

    codigo = String(params.get('codigo') || '').trim().toUpperCase();
    dniAcceso = soloDigitos(hash.get('dni') || params.get('dni') || '', 8);
    const modalidad = String(params.get('modalidad') || '').trim().toLowerCase();
    modalidadUrl = modalidad === 'visita' || modalidad === 'alojamiento' ? modalidad : '';

    if (!/^R-\d{6}$/.test(codigo) || !/^\d{7,8}$/.test(dniAcceso)) {
      mostrarErrorGeneral(
        'El enlace no incluye un código de reserva y un DNI válidos. Volvé a mi reserva y abrí la planilla desde ahí.'
      );
      return;
    }

    aplicarEnlacesVolver();
    cargarPlanilla();
  }

  iniciar();
})();
