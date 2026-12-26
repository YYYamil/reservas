/* ==========================================================================
   overlays.js — cierre animado de la ficha y del visor
   --------------------------------------------------------------------------
   La apertura la resuelve el CSS con :target. El cierre no: al cambiar el hash
   el elemento vuelve a display:none y desaparece de un cuadro al siguiente.

   Esta capa intercepta el cierre, deja que el CSS anime (clase .is-closing),
   espera a que la animación termine y recién ahí cambia el hash. Sin este
   archivo todo funciona igual que antes: las anclas navegan solas.

   Qué agrega sobre el comportamiento actual:
   - Cerrar con Escape (primero el visor, después la ficha).
   - Pasar de foto con swipe táctil o flechas cuando el visor está abierto.
   - Devolver el foco al control que abrió la capa.
   - Bloquear el scroll del fondo sin que el contenido salte.
   - No sumar una entrada al historial por cada cierre.

   Las fichas de la home se generan después de listarAlbergues, así que no se
   puede decidir al cargar si hay modales: los listeners viven en document y
   funcionan con las capas que se inserten más tarde. index.js avisa con un
   hashchange sintético cuando termina de renderizar.
   ========================================================================== */
(function () {
  'use strict';

  var RED_MS = 320;
  var SWIPE_MIN = 48;
  var cerrando = new WeakSet();
  var disparador = null;
  var gesto = null;

  /* ------------------------------------------------------------- helpers */

  function capaVisible() {
    var visor = Array.prototype.slice
      .call(document.querySelectorAll('.visor'))
      .filter(function (v) { return !!v.querySelector('img:target'); })[0];
    if (visor) return visor;

    return Array.prototype.slice
      .call(document.querySelectorAll('.modal'))
      .filter(function (m) { return getComputedStyle(m).display !== 'none'; })[0] || null;
  }

  function esVisor(capa) {
    return capa.classList.contains('visor');
  }

  /* ---------------------------------------------------------- fotos del visor */

  function moverFoto(visor, paso) {
    if (!visor || visor.classList.contains('is-closing')) return false;

    var imagenes = Array.prototype.slice.call(
      visor.querySelectorAll('.visor__marco img')
    );
    var actual = visor.querySelector('.visor__marco img:target');
    var indice = imagenes.indexOf(actual);
    if (indice < 0) return false;

    var siguiente = imagenes[indice + paso];
    if (!siguiente || !siguiente.id) return false;

    // Mismo patrón que el cierre: replace no suma una entrada al historial y
    // además reevalúa :target para que el CSS muestre la foto nueva.
    window.location.replace('#' + siguiente.id);
    return true;
  }

  /* Con movimiento reducido la animación dura 0 y no hay animationend fiable:
     el timeout es la red de seguridad en todos los casos. */
  function esperarAnimacion(capa) {
    var objetivo = esVisor(capa)
      ? capa.querySelector('img:target')
      : capa.querySelector('.modal__panel');

    if (!objetivo || typeof objetivo.getAnimations !== 'function') {
      return Promise.resolve();
    }

    var corriendo = objetivo.getAnimations().filter(function (a) {
      return a.playState === 'running';
    });
    if (!corriendo.length) return Promise.resolve();

    var terminadas = Promise.all(corriendo.map(function (a) {
      return a.finished.catch(function () {});
    }));

    var tope = new Promise(function (listo) {
      window.setTimeout(listo, RED_MS);
    });

    return Promise.race([terminadas, tope]);
  }

  /* --------------------------------------------------------------- scroll */

  function bloquearScroll(activo) {
    var html = document.documentElement;
    if (activo) {
      // Ancho de la barra para que el contenido no salte al ocultarla.
      var ancho = window.innerWidth - html.clientWidth;
      html.style.setProperty('--ancho-barra', ancho + 'px');
    }
    html.classList.toggle('hay-capa', activo);
  }

  /* ---------------------------------------------------------------- foco */

  function guardarDisparador() {
    var activo = document.activeElement;
    if (!activo || activo === document.body || !activo.closest) return;

    // Al abrirse, el foco cae en la propia capa (el diálogo lleva tabindex="-1").
    // Eso no es un disparador: el ancla que abrió ya quedó guardada en el clic.
    if (activo.closest('.modal, .visor')) return;

    disparador = activo;
  }

  function devolverFoco() {
    if (disparador && document.contains(disparador)) {
      disparador.focus({ preventScroll: true });
      return;
    }
    // Sin referencia: la grilla de albergues es el destino razonable.
    var tarjeta = document.querySelector('.card[data-albergue]');
    if (tarjeta) tarjeta.focus({ preventScroll: true });
  }

  /* Al procesar el hash el navegador manda el foco al body, y eso ocurre
     DESPUÉS de que el script cierra la capa: enfocar antes se pierde. Se espera
     a que la navegación ocurra y recién ahí se devuelve el foco, cuadro por
     cuadro, con un tope por si el hash no cambia. */
  var navegacionHecha = false;
  var focoPendiente = false;

  function devolverFocoCuandoNavegue() {
    var intentos = 0;

    // Con setTimeout y no con requestAnimationFrame: si la pestaña no está
    // visible los cuadros no corren y el foco se perdería.
    function intentar() {
      if (!focoPendiente) return;

      // Mientras la capa siga abierta se sigue esperando: la navegación del
      // hash todavía no ocurrió y enfocar ahora se perdería.
      if (!capaVisible() && (navegacionHecha || intentos > 8)) {
        devolverFoco();
        focoPendiente = false;
        return;
      }

      intentos++;
      if (intentos > 20) {
        focoPendiente = false;
        return;
      }
      window.setTimeout(intentar, 50);
    }

    window.setTimeout(intentar, 40);
  }

  /* --------------------------------------------------------------- cierre */

  function cerrar(capa, destino) {
    if (!capa || cerrando.has(capa)) return;
    cerrando.add(capa);

    capa.classList.add('is-closing');

    esperarAnimacion(capa).then(function () {
      capa.classList.remove('is-closing');
      cerrando.delete(capa);

      // location.replace con un hash reemplaza la entrada actual (no suma
      // historial) y además reevalúa :target. replaceState cambiaría la URL
      // pero no el :target, y la capa quedaría abierta.
      // El foco vuelve al cerrar la ficha y al cerrar un visor que vive
      // fuera de una modal (el de la franja de fotos): ahí no hay ficha que
      // siga abierta adentro, el disparador es el enlace de la foto. En el
      // visor de una ficha no, porque la ficha queda abierta y el usuario
      // sigue navegando dentro de la capa.
      if (!esVisor(capa) || !capa.closest('.modal')) {
        navegacionHecha = false;
        focoPendiente = true;
        devolverFocoCuandoNavegue();
      }

      if (destino) window.location.replace(destino);

      bloquearScroll(!!capaVisible());
    });
  }

  /* -------------------------------------------------------------- eventos */

  // Se guarda el ancla que ABRE, antes de que el navegador navegue al hash.
  // Los controles de cierre quedan afuera: si no, el clic de cierre pisaría al
  // disparador y el foco volvería a un enlace que ya está oculto.
  document.addEventListener('click', function (e) {
    var ancla = e.target.closest ? e.target.closest('a') : null;
    if (!ancla) return;
    if (ancla.closest('.modal__close, .modal__backdrop, .visor__close, .visor__backdrop')) return;

    var href = ancla.getAttribute('href') || '';
    if (href.charAt(0) === '#') disparador = ancla;
  }, true);

  document.addEventListener('click', function (e) {
    var control = e.target.closest
      ? e.target.closest('.modal__close, .modal__backdrop, .visor__close, .visor__backdrop')
      : null;
    if (!control) return;

    var capa = control.closest('.visor') || control.closest('.modal');
    if (!capa) return;

    e.preventDefault();
    cerrar(capa, control.getAttribute('href'));
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      var visor = capaVisible();
      if (!visor || !esVisor(visor)) return;

      e.preventDefault();
      moverFoto(visor, e.key === 'ArrowRight' ? 1 : -1);
      return;
    }

    if (e.key !== 'Escape' && e.key !== 'Esc') return;

    var capa = capaVisible();
    if (!capa) return;

    e.preventDefault();
    var cierre = esVisor(capa)
      ? capa.querySelector('.visor__close')
      : capa.querySelector('.modal__close');
    if (cierre) cerrar(capa, cierre.getAttribute('href'));
  });

  // Swipe simple: se mide el desplazamiento horizontal entre pointerdown y
  // pointerup sobre la foto. Si supera el umbral (y domina sobre el vertical),
  // cambia a la foto vecina; si se suelta en el borde de la lista, no hace nada.
  document.addEventListener('pointerdown', function (e) {
    if (!e.isPrimary) {
      // Un segundo dedo cancela el gesto para no cambiar de foto durante un pinch.
      if (gesto) gesto = null;
      return;
    }

    gesto = null;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    var visor = capaVisible();
    if (!visor || !esVisor(visor)) return;
    if (visor.classList.contains('is-closing')) return;

    var objetivo = e.target && e.target.closest ? e.target : null;
    if (!objetivo || !objetivo.closest('.visor__marco')) return;

    gesto = {
      id: e.pointerId,
      visor: visor,
      x: e.clientX,
      y: e.clientY,
    };
  });

  document.addEventListener('pointerup', function (e) {
    if (!gesto || e.pointerId !== gesto.id) return;

    var actual = gesto;
    gesto = null;

    var visor = actual.visor;
    if (!visor || !document.documentElement.contains(visor)) return;
    if (visor.classList.contains('is-closing')) return;

    var dx = e.clientX - actual.x;
    var dy = e.clientY - actual.y;

    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) <= Math.abs(dy)) return;

    moverFoto(visor, dx < 0 ? 1 : -1);
  });

  document.addEventListener('pointercancel', function (e) {
    if (gesto && e.pointerId === gesto.id) gesto = null;
  });

  // En escritorio, arrastrar una imagen dispara el drag nativo del navegador;
  // se cancela solo dentro del visor para que el gesto llegue a pointerup.
  document.addEventListener('dragstart', function (e) {
    if (e.target && e.target.closest && e.target.closest('.visor__marco img')) {
      e.preventDefault();
    }
  });

  window.addEventListener('hashchange', function () {
    navegacionHecha = true;
    var abierta = capaVisible();
    if (abierta) guardarDisparador();
    bloquearScroll(!!abierta);
  });

  bloquearScroll(!!capaVisible());
})();
