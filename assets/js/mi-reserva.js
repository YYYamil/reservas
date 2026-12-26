/* ==========================================================================
   mi-reserva.js — consulta, comprobante, cancelación y enlace compartible
   --------------------------------------------------------------------------
   "Buscar" consulta la reserva con action=consultarReserva, usando el código
   público y el DNI del responsable. La cancelación usa:

     action=cancelarReserva, idReserva=<código>, dni=<DNI>

   El enlace de compartir lleva el código en la query y el DNI en el fragmento.
   Al abrirlo, la página completa el formulario y consulta sola la reserva.
   El fragmento no viaja al servidor, así que el DNI no queda en sus registros.
   ========================================================================== */
(function () {
  'use strict';

  const form = document.getElementById('cancelForm');
  const codigoInput = document.getElementById('cancel-id');
  const dniInput = document.getElementById('cancel-dni');
  const buscar = document.querySelector('#buscar-reserva [data-accion="consultar"]');
  const cancelar = document.getElementById('btn-cancelar-enviar');
  const volver = document.getElementById('btn-volver-buscar');
  const alerta = document.getElementById('consulta-alerta');
  const alertaTexto = document.getElementById('consulta-alerta-texto');
  const comprobante = document.getElementById('comprobante-link');
  const pagoConsulta = document.getElementById('consulta-pago-link');
  const pagoMp = document.getElementById('consulta-mp-btn');
  const pagoMpMsg = document.getElementById('consulta-mp-msg');
  const compartir = document.getElementById('reserva-compartir');
  const planilla = document.getElementById('reserva-planilla');
  const planillaDetalle = document.getElementById('reserva-planilla-detalle');
  const confirmarCodigo = document.getElementById('confirmar-codigo');
  const confirmarDni = document.getElementById('confirmar-dni');

  let codigo = '';
  let dni = '';
  let enviando = false;
  let ultimaReserva = null;

  const $ = (id) => document.getElementById(id);

  function texto(id, valor) {
    const nodo = $(id);
    if (nodo) nodo.textContent = valor;
  }

  function mostrarAlerta(mensaje) {
    if (!alerta || !alertaTexto) return;
    alertaTexto.textContent = mensaje;
    alerta.removeAttribute('hidden');
  }

  function limpiarAlerta() {
    if (alerta) alerta.setAttribute('hidden', '');
  }

  function normalizarCodigo(valor) {
    return String(valor || '').trim().toUpperCase();
  }

  function dniValido(valor) {
    return /^\d{7,8}$/.test(String(valor || ''));
  }

  function actualizarEnlaces() {
    if (!codigo) return;
    if (comprobante) comprobante.href = `pago.html?codigo=${encodeURIComponent(codigo)}`;
  }

  function actualizarResumen() {
    if (confirmarCodigo) confirmarCodigo.textContent = codigo || '—';
    if (confirmarDni) {
      confirmarDni.textContent = dni.length > 4 ? `••••${dni.slice(-4)}` : '—';
    }
  }

  function fechaLegible(iso) {
    if (!iso) return '—';
    const partes = String(iso).slice(0, 10).split('-');
    return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : String(iso);
  }

  function fechasDeReserva(reserva) {
    if (!reserva) return '—';
    if (reserva.modalidad === 'alojamiento') {
      return String(reserva.rangoFechas || '').split(',').map(fechaLegible).join(' al ') || '—';
    }
    return `${fechaLegible(reserva.fechaIngreso)} · ${reserva.horaIngreso || '—'} a ${reserva.horaEgreso || '—'}`;
  }

  function cantidadDeReserva(reserva) {
    if (!reserva) return '—';
    const unidad = reserva.modalidad === 'alojamiento' ? 'cama(s)' : 'persona(s)';
    return `${reserva.cantidad || 0} ${unidad}`;
  }

  /* La planilla existe para alojamiento y visita diaria. El botón dice
     "Completar Datos" mientras la reserva ocupa cupo, "Ver planilla" cuando
     ya está completa y queda deshabilitado si la reserva se cerró sin
     planilla. El DNI viaja en el fragmento, igual que en el enlace para
     compartir. */
  function urlPlanilla(modalidad) {
    const url = new URL('datos-contingente.html', window.location.href);
    url.search = '';
    url.hash = '';
    if (codigo) url.searchParams.set('codigo', codigo);
    if (modalidad === 'visita' || modalidad === 'alojamiento') {
      url.searchParams.set('modalidad', modalidad);
    }
    if (dniValido(dni)) url.hash = `dni=${dni}`;
    return url.href;
  }

  function actualizarPlanilla(reserva) {
    const modalidad = reserva.modalidad === 'visita' ? 'visita' : 'alojamiento';
    if (planillaDetalle) planillaDetalle.hidden = false;
    if (planilla) planilla.hidden = false;
    if (!planilla) return;

    const total = Number(reserva.cantidad) || 0;
    const cargadas = Number(reserva.personasCargadas) || 0;
    const completa = Boolean(reserva.planillaCompleta);
    const editable = Boolean(reserva.planillaEditable);

    texto(
      'reserva-planilla-estado',
      completa ? `Completa (${cargadas} de ${total})` : `Pendiente (${cargadas} de ${total})`
    );

    const etiqueta = planilla.querySelector('.btn__label');
    planilla.classList.remove('is-disabled');
    planilla.removeAttribute('aria-disabled');
    planilla.href = urlPlanilla(modalidad);

    if (completa) {
      if (etiqueta) etiqueta.textContent = 'Ver planilla';
      return;
    }
    if (editable) {
      if (etiqueta) etiqueta.textContent = 'Completar Datos';
      return;
    }
    if (etiqueta) etiqueta.textContent = 'Planilla no disponible';
    planilla.classList.add('is-disabled');
    planilla.setAttribute('aria-disabled', 'true');
    planilla.href = '#reserva-encontrada';
  }

  function mostrarReserva(reserva) {
    const modalidad = reserva.modalidad === 'alojamiento' ? 'Alojamiento' : 'Visita';
    const fechas = fechasDeReserva(reserva);
    texto('reserva-albergue', reserva.albergue || '—');
    texto('reserva-modalidad', modalidad);
    texto('reserva-fechas', fechas);
    texto('reserva-cantidad', cantidadDeReserva(reserva));
    texto('reserva-monto', V2.dinero(reserva.montoTotal));
    texto('reserva-estado', reserva.estado || '—');
    ultimaReserva = reserva;
    actualizarPlanilla(reserva);
    if (compartir) compartir.hidden = false;
    if (pagoConsulta) {
      pagoConsulta.href = `pago.html?codigo=${encodeURIComponent(codigo)}`;
      const habilitado = reserva.estado === 'Pre-Reserva';
      pagoConsulta.classList.toggle('is-disabled', !habilitado);
      pagoConsulta.setAttribute('aria-disabled', habilitado ? 'false' : 'true');
      pagoConsulta.querySelector('.btn__label').textContent = habilitado ? 'Subir comprobante' : 'Comprobante no disponible';
      if (!habilitado) pagoConsulta.href = '#reserva-encontrada';
    }

    /* Pago online: mismo criterio que el comprobante (solo Pre-Reserva) y
       solo si el super_admin vinculó Mercado Pago. La consulta es asincrónica
       para no demorar el render de los datos de la reserva. */
    if (pagoMp) {
      pagoMp.hidden = true;
      pagoMp.disabled = false;
      mpMensaje('');
      if (reserva.estado === 'Pre-Reserva' && codigo && dniValido(dni)) {
        V2.mpDisponible().then((disponible) => {
          // Si mientras tanto se buscó otra reserva, no se muestra.
          if (!disponible || ultimaReserva !== reserva) return;
          pagoMp.hidden = false;
        });
      }
    }
  }

  /* ------------------------------------------------------------ compartir */

  function urlDeLaReserva() {
    const url = new URL('mi-reserva.html', window.location.href);
    url.search = '';
    url.hash = '';
    if (codigo) url.searchParams.set('codigo', codigo);
    // El DNI va en el fragmento: el servidor no lo recibe en la petición, pero
    // el enlace compartido lo precarga junto con el código.
    if (dniValido(dni)) url.hash = `dni=${dni}`;
    return url.href;
  }

  function mensajeCompartir(reserva) {
    if (!reserva) return '';
    const modalidad = reserva.modalidad === 'alojamiento' ? 'Alojamiento' : 'Visita';
    return [
      'Reserva en Albergues recreativos',
      `Código: ${reserva.codigo || codigo}`,
      `Albergue: ${reserva.albergue || '—'}`,
      `Modalidad: ${modalidad}`,
      `Fechas: ${fechasDeReserva(reserva)}`,
      `Cantidad: ${cantidadDeReserva(reserva)}`,
      `Importe total: ${V2.dinero(reserva.montoTotal)}`,
      `Estado: ${reserva.estado || '—'}`,
      '',
      `Ver la reserva: ${urlDeLaReserva()}`
    ].join('\n');
  }

  function compartirPorWhatsApp() {
    if (!ultimaReserva) return;
    const enlace = `https://wa.me/?text=${encodeURIComponent(mensajeCompartir(ultimaReserva))}`;
    const ventana = window.open(enlace, '_blank');
    if (ventana) ventana.opener = null;
    else window.location.href = enlace;
  }

  function leerFormulario() {
    codigo = normalizarCodigo(codigoInput ? codigoInput.value : '');
    dni = window.V2 ? V2.soloDigitos(dniInput ? dniInput.value : '') : String((dniInput || {}).value || '');
    if (dniInput) dniInput.value = dni;
    if (codigoInput) codigoInput.value = codigo;
  }

  function irA(id) {
    if (window.location.hash === `#${id}`) {
      // Fuerza el repintado de :target cuando se repite el mismo estado.
      window.location.hash = '';
      window.requestAnimationFrame(() => { window.location.hash = id; });
      return;
    }
    window.location.hash = id;
  }

  /* --------------------------------------------------------------- buscar */

  async function confirmarBusqueda(evento) {
    if (evento) evento.preventDefault();

    // Código y DNI: obligatorios, formato y largo (assets/js/validacion.js).
    if (window.V2Validacion && !V2Validacion.revisar(form)) return;

    leerFormulario();
    limpiarAlerta();

    if (!codigo) {
      mostrarAlerta('Ingresá el código de reserva.');
      if (codigoInput) codigoInput.focus();
      return;
    }
    if (!dniValido(dni)) {
      mostrarAlerta('El DNI del responsable tiene que tener 7 u 8 números.');
      if (dniInput) dniInput.focus();
      return;
    }

    try {
      const json = await V2.apiPost('consultarReserva', { idReserva: codigo, dni });
      if (!json.success || !json.reserva) throw new Error(json.message || 'No encontramos una reserva con esos datos.');
      actualizarResumen();
      mostrarReserva(json.reserva);
      actualizarEnlaces();
      irA('reserva-encontrada');
    } catch (error) {
      mostrarAlerta(error.message || 'No encontramos una reserva con esos datos.');
    }
  }

  /* -------------------------------------------------------------- cancelar */

  function ponerBotonCargando(boton, cargando, texto) {
    if (!boton) return;
    const etiqueta = boton.querySelector('.btn__label');
    if (etiqueta && !etiqueta.dataset.original) etiqueta.dataset.original = etiqueta.textContent;
    // is-loading es el estado del sistema: muestra el anillo del botón.
    boton.classList.toggle('is-loading', cargando);
    boton.disabled = cargando;
    if (cargando) boton.setAttribute('aria-busy', 'true');
    else boton.removeAttribute('aria-busy');
    if (etiqueta) {
      etiqueta.textContent = cargando
        ? (texto || 'Cancelando…')
        : (etiqueta.dataset.original || 'Cancelar la reserva');
    }
  }

  async function enviarCancelacion() {
    if (enviando) return;
    leerFormulario();

    if (!codigo || !dniValido(dni)) {
      // Si alguien llegó al hash sin los datos, vuelve al paso 1.
      irA('buscar-reserva');
      mostrarAlerta('Completá el código y el DNI antes de cancelar.');
      return;
    }

    enviando = true;
    ponerBotonCargando(cancelar, true);
    limpiarAlerta();

    try {
      const json = await V2.apiPost('cancelarReserva', {
        idReserva: codigo,
        dni
      });

      if (!json.success) {
        throw new Error(json.message || 'No se pudo cancelar la reserva.');
      }

      const mensaje = json.message || 'Reserva cancelada correctamente.';
      texto(
        'cancelada-texto',
        `${mensaje} La reserva ${codigo} ya no ocupa cupo y el código no sirve para cargar el comprobante.`
      );
      texto('cancelada-aviso', mensaje);
      irA('reserva-cancelada');
    } catch (error) {
      texto(
        'rechazada-texto',
        error.message || 'No se pudo cancelar la reserva. Revisá el código y el DNI.'
      );
      irA('cancelacion-rechazada');
    } finally {
      enviando = false;
      ponerBotonCargando(cancelar, false);
    }
  }

  /* ------------------------------------------------------------- pagar MP */

  /* Error del pago online: se muestra dentro del panel de la reserva
     encontrada, no en el aviso de la búsqueda (que queda en otro estado). */
  function mpMensaje(texto) {
    if (!pagoMpMsg) return;
    pagoMpMsg.textContent = texto || '';
    if (texto) pagoMpMsg.removeAttribute('hidden');
    else pagoMpMsg.setAttribute('hidden', '');
  }

  /* El checkout lo crea la API con el access token del vendedor vinculado; el
     cliente final paga el total de la reserva con su cuenta de Mercado Pago. */
  async function pagarConMercadoPago() {
    if (!ultimaReserva || ultimaReserva.estado !== 'Pre-Reserva') return;

    // Se usan el código y el DNI con los que se buscó la reserva, no lo que
    // haya quedado escrito en el formulario después.
    if (!codigo || !dniValido(dni)) {
      irA('buscar-reserva');
      mostrarAlerta('Volvé a buscar la reserva con el código y el DNI antes de pagar.');
      return;
    }

    mpMensaje('');
    ponerBotonCargando(pagoMp, true, 'Redirigiendo a Mercado Pago…');
    try {
      await V2.irAPagarMp(codigo, dni);
    } catch (error) {
      ponerBotonCargando(pagoMp, false);
      mpMensaje(error.message || 'No se pudo iniciar el pago con Mercado Pago.');
    }
  }

  /* --------------------------------------------------------------- eventos */

  if (form) form.addEventListener('submit', confirmarBusqueda);
  if (buscar && buscar.tagName !== 'BUTTON') {
    // Sin JS el enlace es la forma de navegar; con JS lo interceptamos.
    buscar.addEventListener('click', confirmarBusqueda);
  }

  if (cancelar) cancelar.addEventListener('click', enviarCancelacion);
  if (compartir) compartir.addEventListener('click', compartirPorWhatsApp);
  if (pagoConsulta) pagoConsulta.addEventListener('click', (evento) => {
    if (pagoConsulta.getAttribute('aria-disabled') === 'true') evento.preventDefault();
  });
  if (pagoMp) pagoMp.addEventListener('click', pagarConMercadoPago);
  if (planilla) planilla.addEventListener('click', (evento) => {
    if (planilla.getAttribute('aria-disabled') === 'true') evento.preventDefault();
  });

  if (volver) {
    volver.addEventListener('click', () => {
      if (dniInput) dniInput.value = '';
      dni = '';
      limpiarAlerta();
    });
  }

  /* Las mayúsculas del código y los dígitos del DNI los filtra validacion.js
     (data-regla="codigo" y data-regla="dni"), así que acá solo queda limpiar el
     aviso anterior mientras se escribe. */
  [codigoInput, dniInput].forEach((input) => {
    if (!input) return;
    input.addEventListener('input', limpiarAlerta);
  });

  /* ------------------------------------------------------------- arranque */

  function iniciar() {
    const params = new URLSearchParams(window.location.search);
    const deUrl = normalizarCodigo(params.get('codigo'));
    if (deUrl && codigoInput) {
      codigoInput.value = deUrl;
      codigo = deUrl;
      actualizarEnlaces();
    }

    // Enlace compartido: código en la query y DNI en el fragmento. Si están los
    // dos, se completa el formulario y se consulta sola la reserva.
    const numero = (valor) => (window.V2 ? V2.soloDigitos(valor) : String(valor || '').replace(/\D/g, ''));
    const dniDeQuery = numero(params.get('dni'));
    const hashCrudo = window.location.hash.replace(/^#/, '');
    const dniDeHash = numero(new URLSearchParams(hashCrudo).get('dni') || '');
    const dniCompartido = dniDeQuery || dniDeHash;
    if (deUrl && dniValido(dniCompartido)) {
      if (dniInput) dniInput.value = dniCompartido;
      dni = dniCompartido;
      confirmarBusqueda();
      return;
    }

    const hash = hashCrudo;
    const estados = ['buscar-reserva', 'reserva-encontrada', 'confirmar-cancelacion', 'reserva-cancelada', 'cancelacion-rechazada'];
    if (estados.includes(hash) && hash !== 'buscar-reserva') {
      // Un enlace directo a un estado posterior sin datos vuelve a la búsqueda.
      if (!codigo || !dniValido(dni)) {
        irA('buscar-reserva');
      }
    }
  }

  iniciar();
})();
