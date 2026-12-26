/* ==========================================================================
   index.js — home del sitio
   --------------------------------------------------------------------------
   La home es dinámica: listarAlbergues manda. Una tarjeta, una ficha, una
   opción del buscador y las fotos de la franja se generan desde la respuesta
   de la API. Una clave nueva aparece sin tocar el HTML y una que el panel deja
   con `habilitado = false` simplemente no se renderiza.

   El HTML de una tarjeta y de una ficha vive en dos <template> de index.html;
   acá se clona uno por albergue y se completan los datos:

   - `nombre`, `descripcion`, `color` y las fotos de `imagenes`.
   - `capacidad` / `capacidad_visitas`, `monto_cama` / `monto_visita`.
   - `caracteristicas` como lista de la ficha (ícono genérico del sistema).
   - `mapa` y `pdf`: el mapa abre en pestaña nueva; el PDF sólo se enlaza si
     es un reglamento del sitio (`docs/...`). Sin PDF, el botón lleva al
     reglamento genérico.

   Además:
   - mantiene el estado de carga, el estado vacío y el aviso de error;
   - sincroniza el destino de los CTA que heredan del buscador;
   - desliza sola la franja de fotos (iniciarFranja);
   - corrige un hash que apunte a un albergue que ya no se muestra.

   No embebe el mapa ni inventa datos: si la API falla, la grilla queda vacía y
   se avisa en pantalla.
   ========================================================================== */
(function () {
  'use strict';

  const qs = (selector, root = document) => root.querySelector(selector);
  const qsa = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  /* Re-disparar la animación de re-impresión de motion.css: quita la clase,
     fuerza el reflow y la vuelve a poner, para que un texto nuevo se vuelva a
     escribir aunque el nodo ya tuviera la animación. Puro presentación: no
     toca datos ni estados de ninguna lógica. */
  function reimprimir(nodo) {
    if (!nodo) return;
    nodo.classList.remove('is-reprint');
    void nodo.offsetWidth;
    nodo.classList.add('is-reprint');
  }

  function $(id) {
    return document.getElementById(id);
  }

  function texto(valor) {
    return String(valor == null ? '' : valor).trim();
  }

  function numero(valor) {
    const n = Number(valor);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function plural(cantidad, singular, varios) {
    return `${cantidad} ${cantidad === 1 ? singular : varios}`;
  }

  /* ----------------------------------------------------------- datos API */

  function claveDe(albergue) {
    return texto(albergue && albergue.clave);
  }

  function nombreDe(albergue) {
    return texto(albergue && albergue.nombre) || claveDe(albergue);
  }

  /* Las rutas de `imagenes` vienen relativas al sitio y con espacios, acentos
     y paréntesis. resolverRutaSitio agrega el prefijo que corresponda y
     encodeURI escapa el nombre del archivo. */
  function urlFoto(ruta) {
    const limpia = texto(ruta);
    if (!limpia) return '';
    return encodeURI(V2.resolverRutaSitio(limpia));
  }

  function fotosDe(albergue) {
    const lista = Array.isArray(albergue && albergue.imagenes) ? albergue.imagenes : [];
    return lista.map(urlFoto).filter(Boolean);
  }

  function urlReglamento(albergue) {
    const pdf = texto(albergue && albergue.pdf);
    /* Igual que en el wizard: el PDF sólo se usa si es un reglamento del
       sitio. Si el albergue no tiene uno propio, va al genérico. */
    if (!/^docs\//i.test(pdf)) return 'reglamento.html';
    return encodeURI(V2.resolverRutaSitio(pdf));
  }

  function completarFila(fila, cantidad, precio, singular, varios) {
    if (!fila) return;

    const capacidad = qs('[data-rol="capacidad"]', fila);
    const bloquePrecio = qs('.spec-price', fila);
    const nodoPrecio = qs('[data-rol="precio"]', fila);

    if (cantidad > 0 && capacidad) {
      capacidad.textContent = plural(cantidad, singular, varios);
    } else if (capacidad) {
      capacidad.hidden = true;
    }

    if (precio > 0 && nodoPrecio) {
      nodoPrecio.textContent = V2.dinero(precio);
    } else if (bloquePrecio) {
      bloquePrecio.hidden = true;
    }

    /* Una modalidad sin capacidad ni precio no se anuncia. */
    if (cantidad <= 0 && precio <= 0) fila.remove();
  }

  function completarModalidades(raiz, albergue) {
    const camas = numero(albergue.capacidad);
    const lugares = numero(albergue.capacidad_visitas) || camas;
    const precioCama = numero(albergue.monto_cama);
    const precioVisita = numero(albergue.monto_visita);

    completarFila(qs('[data-modalidad="estadia"]', raiz), camas, precioCama, 'cama', 'camas');
    completarFila(qs('[data-modalidad="visita"]', raiz), lugares, precioVisita, 'lugar', 'lugares');

    /* Si una tarjeta o una ficha quedó sin ninguna modalidad, el contenedor
       vacío sólo sumaría aire. */
    const lista = qs('.spec-list', raiz);
    if (lista && !lista.children.length) lista.remove();
    const datos = qs('.modal__facts', raiz);
    if (datos && !datos.children.length) datos.remove();
  }

  /* ------------------------------------------------------------ tarjetas */

  function crearTarjeta(albergue) {
    const plantilla = $('tarjeta-albergue');
    if (!plantilla) return null;

    const clave = claveDe(albergue);
    const nombre = nombreDe(albergue);
    if (!clave) return null;

    const nodo = plantilla.content.firstElementChild.cloneNode(true);
    nodo.id = `albergue-${clave}`;
    nodo.setAttribute('data-albergue', clave);
    nodo.setAttribute('aria-labelledby', `albergue-${clave}-titulo`);

    const titulo = qs('.card__title', nodo);
    if (titulo) {
      titulo.id = `albergue-${clave}-titulo`;
      titulo.textContent = nombre;
    }

    const fotos = fotosDe(albergue);
    const media = qs('.card__media', nodo);
    if (fotos.length && media) {
      media.href = `#modal-${clave}`;
      media.setAttribute('aria-label', `Ver detalle de ${nombre}`);
      const img = qs('img', media);
      if (img) {
        img.src = fotos[0];
        img.alt = nombre;
      }
    } else if (media) {
      media.remove();
    }

    completarModalidades(nodo, albergue);

    const descripcion = qs('.card__text', nodo);
    if (descripcion) descripcion.textContent = texto(albergue.descripcion);

    const reservar = qs('[data-accion="reservar"]', nodo);
    if (reservar) {
      reservar.href = `reservar.html?albergue=${encodeURIComponent(clave)}`;
    }

    const detalle = qs('[data-accion="ver-detalle"]', nodo);
    if (detalle) detalle.href = `#modal-${clave}`;

    return nodo;
  }

  /* -------------------------------------------------------------- fichas */

  function crearListaFotos(raiz, albergue, clave, fotos) {
    const nombre = nombreDe(albergue);

    const mediaLink = qs('.modal__media-link', raiz);
    const mediaImg = mediaLink ? qs('img', mediaLink) : null;
    if (mediaLink && mediaImg && fotos.length) {
      mediaLink.href = `#foto-${clave}-1`;
      mediaImg.src = fotos[0];
      mediaImg.alt = `${nombre}, foto 1`;
    }

    const tira = qs('.modal__tira', raiz);
    if (tira) {
      tira.setAttribute('aria-label', `Más fotos de ${nombre}`);
      fotos.slice(1).forEach((src, indice) => {
        const numeroFoto = indice + 2;
        const li = document.createElement('li');
        const enlace = document.createElement('a');
        enlace.href = `#foto-${clave}-${numeroFoto}`;

        const img = document.createElement('img');
        img.src = src;
        img.alt = `${nombre}, foto ${numeroFoto}`;
        img.loading = 'lazy';
        img.decoding = 'async';

        enlace.appendChild(img);
        li.appendChild(enlace);
        tira.appendChild(li);
      });
    }

    const visorMarco = qs('.visor__marco', raiz);
    if (visorMarco) {
      fotos.forEach((src, indice) => {
        const img = document.createElement('img');
        img.id = `foto-${clave}-${indice + 1}`;
        img.src = src;
        img.alt = `${nombre}, foto ${indice + 1}`;
        img.loading = 'lazy';
        img.decoding = 'async';
        visorMarco.appendChild(img);
      });
    }
  }

  function crearFicha(albergue) {
    const plantilla = $('ficha-albergue');
    if (!plantilla) return null;

    const clave = claveDe(albergue);
    const nombre = nombreDe(albergue);
    if (!clave) return null;

    const nodo = plantilla.content.firstElementChild.cloneNode(true);
    nodo.id = `modal-${clave}`;
    nodo.setAttribute('aria-labelledby', `modal-${clave}-title`);

    const titulo = qs('.modal__title', nodo);
    if (titulo) {
      titulo.id = `modal-${clave}-title`;
      titulo.textContent = nombre;
    }

    const cerrarFicha = `#albergue-${clave}`;
    qsa('.modal__backdrop, .modal__close', nodo).forEach((enlace) => {
      enlace.href = cerrarFicha;
    });

    /* El visor no cierra la ficha: vuelve al hash de la ficha. */
    const cerrarVisor = `#modal-${clave}`;
    qsa('.visor__backdrop, .visor__close', nodo).forEach((enlace) => {
      enlace.href = cerrarVisor;
    });

    const compartir = qs('[data-compartir-albergue], .modal__share', nodo);
    if (compartir) compartir.setAttribute('data-compartir-albergue', clave);

    const fotos = fotosDe(albergue);
    if (fotos.length) {
      crearListaFotos(nodo, albergue, clave, fotos);
    } else {
      /* Sin fotos no hay galería ni visor que abrir. */
      const galeria = qs('.modal__galeria', nodo);
      if (galeria) galeria.remove();
      const visor = qs('.visor', nodo);
      if (visor) visor.remove();
    }

    completarModalidades(nodo, albergue);

    const caracteristicas = Array.isArray(albergue.caracteristicas)
      ? albergue.caracteristicas
      : [];
    const features = qs('.modal__features', nodo);
    if (features) {
      caracteristicas.forEach((caracteristica) => {
        const textoCaracteristica = texto(caracteristica && caracteristica.texto);
        if (!textoCaracteristica) return;

        const li = document.createElement('li');
        li.innerHTML = '<svg class="icon icon--sm" aria-hidden="true"><use href="#i-check"></use></svg>';
        li.appendChild(document.createTextNode(` ${textoCaracteristica}`));
        features.appendChild(li);
      });
      if (!features.children.length) features.remove();
    }

    const descripcion = qs('.card__text', nodo);
    if (descripcion) descripcion.textContent = texto(albergue.descripcion);

    const mapa = qs('[data-rol="mapa"]', nodo);
    if (mapa) {
      const urlMapa = texto(albergue.mapa);
      if (/^https?:\/\//i.test(urlMapa)) {
        mapa.href = urlMapa;
        mapa.target = '_blank';
        mapa.rel = 'noopener';
      } else {
        mapa.remove();
      }
    }

    const reglamento = qs('[data-rol="reglamento"]', nodo);
    if (reglamento) reglamento.href = urlReglamento(albergue);

    const ctaVisita = qs('[data-rol="cta-visita"]', nodo);
    if (ctaVisita) {
      ctaVisita.href = `reservar.html?albergue=${encodeURIComponent(clave)}&modalidad=visita`;
    }

    const ctaEstadia = qs('[data-rol="cta-estadia"]', nodo);
    if (ctaEstadia) {
      ctaEstadia.href = `reservar.html?albergue=${encodeURIComponent(clave)}&modalidad=alojamiento`;
    }

    return nodo;
  }

  /* ---------------------------------------------------------- buscador */

  function renderizarOpciones(lista) {
    const select = $('albergue');
    if (!select) return;

    qsa('option', select).forEach((opcion) => {
      if (opcion.value) opcion.remove();
    });

    lista.forEach((albergue) => {
      const clave = claveDe(albergue);
      if (!clave) return;

      const opcion = document.createElement('option');
      opcion.value = clave;
      opcion.textContent = nombreDe(albergue);
      select.appendChild(opcion);
    });
  }

  /* ------------------------------------------------------ franja de fotos */

  /*
    Dos fotos por albergue, salteando la portada cuando se puede: la tarjeta ya
    muestra esa primera foto y la franja gana variedad. Si el albergue tiene
    sólo dos fotos, se usa la segunda y se completa con la portada; si tiene
    una sola, se muestra esa única foto (no se duplica: repetirla no agrega
    información y el alt quedaría describiendo dos veces lo mismo).
  */
  function fotosParaFranja(albergue) {
    const fotos = fotosDe(albergue);
    if (!fotos.length) return [];

    const indices = [];
    for (let i = 1; i < fotos.length && indices.length < 2; i += 1) {
      indices.push(i);
    }

    if (!indices.length) indices.push(0);
    else if (indices.length < 2 && !indices.includes(0)) indices.push(0);

    return indices.map((indice) => ({
      albergue,
      src: fotos[indice],
      indice
    }));
  }

  function renderizarFranja(lista) {
    const seccion = $('fotos');
    const tira = qs('.gallery__tira');
    const visor = qs('#fotos .visor__marco');
    if (!seccion || !tira || !visor) return;

    tira.replaceChildren();
    visor.replaceChildren();

    /* Se intercala una vuelta por albergue: primero la foto elegida de cada
       uno y después la segunda. Así los primeros lugares de la tira muestran
       todos los albergues, no dos fotos seguidas del mismo. */
    const bloques = lista.map(fotosParaFranja).filter((fotos) => fotos.length);
    const vueltas = bloques.reduce((maximo, fotos) => Math.max(maximo, fotos.length), 0);
    const seleccion = [];

    for (let vuelta = 0; vuelta < vueltas; vuelta += 1) {
      bloques.forEach((fotos) => {
        if (fotos[vuelta]) seleccion.push(fotos[vuelta]);
      });
    }

    seleccion.forEach((foto, posicion) => {
      const nombre = nombreDe(foto.albergue);
      const alt = `${nombre}, foto ${foto.indice + 1}`;

      const li = document.createElement('li');
      li.className = 'gallery__item';

      const enlace = document.createElement('a');
      enlace.className = 'gallery__link';
      enlace.href = `#foto-galeria-${posicion + 1}`;

      const miniatura = document.createElement('img');
      miniatura.src = foto.src;
      miniatura.alt = alt;
      miniatura.loading = 'lazy';
      miniatura.decoding = 'async';

      enlace.appendChild(miniatura);
      li.appendChild(enlace);
      tira.appendChild(li);

      const ampliada = document.createElement('img');
      ampliada.id = `foto-galeria-${posicion + 1}`;
      ampliada.src = foto.src;
      ampliada.alt = alt;
      ampliada.loading = 'lazy';
      ampliada.decoding = 'async';
      visor.appendChild(ampliada);
    });

    /* Sin fotos la sección no se muestra. */
    V2.mostrar(seccion, seleccion.length > 0);
  }

  /* ----------------------------------------------------------- estados */

  function mostrarVacio() {
    const host = $('resultados-vacio');
    const plantilla = $('resultados-vacios');
    if (!host || !plantilla) return;

    host.replaceChildren(plantilla.content.cloneNode(true));
    V2.mostrar(host, true);
    V2.mostrar($('resultados-grilla'), false);
  }

  function ponerCargando(activo) {
    const seccion = $('albergues');
    if (seccion) {
      if (activo) seccion.setAttribute('aria-busy', 'true');
      else seccion.removeAttribute('aria-busy');
    }
    V2.mostrar($('resultados-estado'), activo);
    V2.mostrar($('resultados-cargando'), activo);
    V2.mostrar($('resultados-grilla'), !activo);
  }

  /* La grilla entra con el barrido del sistema cuando la respuesta ya está.
     Se reinicia la animación por si la carga se repite. Es el fallback: si el
     navegador puede observar la intersección, cada tarjeta se revela sola. */
  function revelarGrilla() {
    const grilla = $('resultados-grilla');
    if (!grilla) return;
    grilla.classList.remove('is-revealing');
    void grilla.offsetWidth;
    grilla.classList.add('is-revealing');
  }

  /* Revelado de las tarjetas que genera listarAlbergues. animation-timeline no
     sirve acá: el bloque no existe al cargar la página. Cada tarjeta se marca
     y se revela cuando entra en pantalla, con el escalonado que pone
     motion.css. Si el sistema pide menos movimiento o no hay observer, no se
     agrega .will-reveal y se usa el barrido de revelarGrilla(): la grilla
     nunca queda recortada esperando un evento que no va a llegar. */
  function revelarTarjetas() {
    const grilla = $('resultados-grilla');
    if (!grilla) return false;

    const tarjetas = qsa('.card', grilla);
    const reducido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!tarjetas.length || reducido || typeof IntersectionObserver === 'undefined') {
      return false;
    }

    const observador = new IntersectionObserver((entradas, obs) => {
      entradas.forEach((entrada) => {
        if (!entrada.isIntersecting) return;
        entrada.target.classList.add('is-revealed');
        obs.unobserve(entrada.target);
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.08 });

    tarjetas.forEach((tarjeta) => {
      tarjeta.classList.add('will-reveal');
      observador.observe(tarjeta);
    });

    return true;
  }

  /* El único contador con dato real es la cantidad de albergues habilitados.
     Se anima una sola vez, cuando el bloque entra en pantalla; con movimiento
     reducido o sin observer, el número final aparece de una. */
  function animarTotal(nodo, valor) {
    if (!nodo) return;

    const reducido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducido || typeof IntersectionObserver === 'undefined' || valor <= 0) {
      nodo.textContent = String(valor);
      return;
    }

    nodo.textContent = '0';

    const contar = () => {
      const duracion = 480;
      const inicio = performance.now();
      const paso = (ahora) => {
        const avance = Math.min((ahora - inicio) / duracion, 1);
        const suave = 1 - Math.pow(1 - avance, 3);
        nodo.textContent = String(Math.round(valor * suave));
        if (avance < 1) requestAnimationFrame(paso);
        else nodo.textContent = String(valor);
      };
      requestAnimationFrame(paso);
    };

    const observador = new IntersectionObserver((entradas, obs) => {
      if (!entradas.some((entrada) => entrada.isIntersecting)) return;
      obs.disconnect();
      contar();
    }, { threshold: 0.6 });
    observador.observe(nodo);
  }

  function corregirHashHuerfano() {
    const id = window.location.hash.startsWith('#')
      ? window.location.hash.slice(1)
      : '';
    if (!id || document.getElementById(id)) return;

    let destino = '';
    if (/^(modal|albergue)-/.test(id)) destino = '#albergues';
    else if (/^foto-galeria-/.test(id)) destino = '#fotos';
    else if (/^foto-/.test(id)) destino = '#albergues';
    if (!destino) return;

    history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${destino}`
    );
    document.documentElement.classList.remove('hay-capa');
  }

  /* ------------------------------------------------------- compartir ficha */
  /*
    El botón de la ficha comparte el enlace directo al modal (#modal-<clave>),
    el mismo hash que usa :target para abrirlo. Si el navegador tiene Web Share
    (móvil), abre la hoja del sistema; si no, cae en WhatsApp.
  */
  function urlDeFicha(clave) {
    const url = new URL('index.html', window.location.href);
    url.search = '';
    url.hash = `modal-${clave}`;
    return url.href;
  }

  async function compartirFicha(boton) {
    const clave = boton.getAttribute('data-compartir-albergue');
    if (!clave) return;

    const titulo = document.getElementById(`modal-${clave}-title`);
    const nombre = titulo ? titulo.textContent.trim() : 'Albergue';
    const url = urlDeFicha(clave);
    const datos = {
      title: `${nombre} — Albergues recreativos`,
      text: `Mirá la ficha de ${nombre} en Albergues recreativos.`,
      url
    };

    if (navigator.share) {
      try {
        await navigator.share(datos);
        return;
      } catch (error) {
        // Cancelar la hoja del sistema es una decisión del usuario.
        if (error && error.name === 'AbortError') return;
      }
    }

    const enlace = `https://wa.me/?text=${encodeURIComponent(`${datos.text}\n${url}`)}`;
    const ventana = window.open(enlace, '_blank');
    if (ventana) ventana.opener = null;
    else window.location.href = enlace;
  }

  function conectarCompartir() {
    document.addEventListener('click', (evento) => {
      const boton = evento.target.closest('[data-compartir-albergue]');
      if (!boton) return;
      evento.preventDefault();
      compartirFicha(boton);
    });
  }

  /* ------------------------------------------- CTAs que heredan del buscador */
  /*
    La modalidad y la cantidad se eligen una sola vez, en el buscador de arriba.
    Las tarjetas no repiten esa decisión: la heredan, y el texto del botón dice
    cuál se va a reservar. Las tarjetas se generan después de la API, así que
    las consultas se hacen dentro de aplicar(): una lista de nodos tomada al
    cargar la página quedaría vacía. Solo toca los CTA marcados con
    data-cta-hereda: los dos de la ficha llevan su modalidad escrita y no se
    tocan.
  */
  function conectarCtas() {
    const leer = () => {
      const radio = qs('.hero__form [name="modalidad"]:checked');
      const modalidad = radio && radio.value === 'alojamiento' ? 'alojamiento' : 'visita';
      const campo = qs('.hero__form [data-campo="cantidad"]');
      const cantidad = campo ? Math.max(1, parseInt(campo.value, 10) || 1) : 1;
      return { modalidad, cantidad };
    };

    const aplicar = () => {
      const { modalidad, cantidad } = leer();
      qsa('[data-cta-hereda]').forEach((cta) => {
        const href = cta.getAttribute('href') || '';
        const [ruta, consulta] = href.split('?');
        const clave = new URLSearchParams(consulta || '').get('albergue') || '';
        if (!clave) return;

        const params = new URLSearchParams({ albergue: clave, modalidad });
        params.set('cantidad', String(cantidad));
        cta.setAttribute('href', `${ruta}?${params.toString()}`);

        const etiqueta = qs('.btn__label', cta);
        if (etiqueta) {
          const nuevo = modalidad === 'visita' ? 'Reservar visita' : 'Reservar estadía';
          // Sólo si cambió: cambiar la cantidad sin tocar la modalidad no
          // debe re-escribir el mismo texto una y otra vez.
          if (etiqueta.textContent !== nuevo) {
            etiqueta.textContent = nuevo;
            reimprimir(etiqueta);
          }
        }
      });
    };

    qsa('.hero__form [name="modalidad"]').forEach((radio) => {
      radio.addEventListener('change', aplicar);
    });

    const campo = qs('.hero__form [data-campo="cantidad"]');
    if (campo) campo.addEventListener('input', aplicar);

    aplicar();
    return aplicar;
  }

  /* -------------------------------- mini-buscador sticky (resumen) ---- */
  /*
    La barra no tiene campos propios: lee la modalidad, el albergue y la
    cantidad que ya están elegidos en #buscador y los resume. Aparece cuando el
    buscador sale de pantalla y hay un albergue elegido, así que nunca tapa el
    panel que está describiendo ni ofrece una reserva sin albergue. El CTA
    arma la misma URL que enviaría el formulario (albergue, modalidad y
    cantidad); "Cambiar" vuelve al buscador por su ancla.
  */
  function conectarResumen() {
    const barra = $('resumen-busqueda');
    const buscador = $('buscador');
    const formulario = qs('.hero__form');
    if (!barra || !buscador || !formulario) return null;

    const dato = (rol) => qs(`[data-rol="${rol}"]`, barra);
    const nodoModalidad = dato('resumen-modalidad');
    const nodoAlbergue = dato('resumen-albergue');
    const nodoCantidad = dato('resumen-cantidad');
    const nodoCambiar = dato('resumen-cambiar');
    const nodoCta = dato('resumen-cta');

    let buscadorFuera = false;

    function actualizar() {
      const radio = qs('[name="modalidad"]:checked', formulario);
      const esAlojamiento = !!(radio && radio.value === 'alojamiento');

      const select = $('albergue');
      const opcion = select && select.selectedIndex >= 0
        ? select.options[select.selectedIndex]
        : null;
      const clave = select ? texto(select.value) : '';
      const nombre = clave && opcion ? texto(opcion.textContent) : '';

      const campo = qs('[data-campo="cantidad"]', formulario);
      const cantidad = Math.max(1, parseInt(campo && campo.value, 10) || 1);

      if (nodoModalidad) {
        nodoModalidad.textContent = esAlojamiento ? 'Con alojamiento' : 'Visita de un día';
      }

      if (nodoAlbergue) nodoAlbergue.textContent = nombre;

      if (nodoCantidad) {
        nodoCantidad.textContent = esAlojamiento
          ? plural(cantidad, 'cama', 'camas')
          : plural(cantidad, 'persona', 'personas');
      }

      if (nodoCambiar) nodoCambiar.href = '#buscador';

      if (nodoCta) {
        const params = new URLSearchParams({
          albergue: clave,
          modalidad: esAlojamiento ? 'alojamiento' : 'visita'
        });
        params.set('cantidad', String(cantidad));
        nodoCta.href = `reservar.html?${params.toString()}`;
      }

      barra.classList.toggle('is-visible', buscadorFuera && !!clave);
    }

    /* El atributo hidden existe para que, sin JS, la barra no quede flotando;
       una vez que hay script, visibility + translate manejan la aparición. */
    barra.hidden = false;

    formulario.addEventListener('change', actualizar);
    formulario.addEventListener('input', actualizar);

    if (typeof IntersectionObserver !== 'undefined') {
      const observador = new IntersectionObserver((entradas) => {
        buscadorFuera = !entradas.some((entrada) => entrada.isIntersecting);
        actualizar();
      }, { threshold: 0 });
      observador.observe(buscador);
    } else {
      const revisar = () => {
        buscadorFuera = buscador.getBoundingClientRect().bottom <= 0;
        actualizar();
      };
      window.addEventListener('scroll', revisar, { passive: true });
      revisar();
    }

    actualizar();
    return actualizar;
  }

  /* ----------------------------------------------- aviso de entrada ---- */
  /* reservar.html vuelve acá con ?motivo=completar cuando el enlace que la abrió
     no traía albergue ni modalidad. Sin el aviso, la vuelta parece un error. */
  function avisoDeEntrada() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('motivo') !== 'completar') return;
    V2.mostrar($('buscador-aviso'), true);
  }

  /* ----------------------------------------------------- franja de fotos */
  /*
    La franja se desliza sola: un ping-pong continuo que recorre la tira de
    punta a punta invirtiendo la dirección en los bordes, sin duplicar el DOM
    y sin cortes. Es movimiento de ambiente, así que cede el control apenas
    alguien lo necesita, y retoma desde donde quedó:

    - Puntero o foco teclado adentro de la tira: pausa, retoma al salir.
    - Capa abierta (ficha, visor): mira html.hay-capa, que overlays.js enciende
      y apaga al entrar y cerrar.
    - Sección fuera de pantalla o pestaña oculta: pausa.
    - Tocar la tira: pausa mientras dura el toque y retoma un rato después, no
      a mitad del gesto.
    - Scroll manual (rueda horizontal, arrastre, teclas de desplazamiento):
      la tira queda con el snap y sin deslize por un rato.
    - Movimiento reducido del sistema: no desliza nunca, ni a mitad de sesión.
  */
  function iniciarFranja() {
    const tira = qs('.gallery__tira');
    if (!tira || 'glide' in tira.dataset) return;
    tira.dataset.glide = 'on';

    const VELOCIDAD = 40;   // px por segundo
    const REANUDA_MS = 2500; // ventana tras el toque o el scroll manual
    const TECLAS_SCROLLO = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];

    const reducido = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pausa = {
      puntero: false, // el cursor está sobre la tira
      foco: false,    // el foco está en la tira o dentro
      fuera: true,    // la sección no está en pantalla (lo define el observer)
      tactil: false,  // hay un dedo tocando la tira
    };

    let direccion = 1;    // 1 avanza al final de la tira, -1 vuelve al inicio
    let ultimo = 0;       // marca de tiempo del cuadro anterior
    let cuadro = 0;       // id del rAF pedido (0 = deslize colgado)
    let manualHasta = 0;  // scroll manual: respeta hasta esta marca de tiempo
    let alReanudar = 0;   // id del timeout que revisa el estado tras el toque
    let toqueX = 0;       // ancla del dedo para saber si el gesto es horizontal
    let toqueY = 0;

    /* El deslize sólo corre si no hay ningún motivo de pausa. El chequeo del
       snap lo lleva la clase is-gliding, no este cálculo. */
    function puedeDeslizar() {
      return (
        !reducido.matches &&
        !pausa.puntero && !pausa.foco && !pausa.fuera && !pausa.tactil &&
        performance.now() >= manualHasta &&
        !document.documentElement.classList.contains('hay-capa') &&
        !document.hidden &&
        tira.scrollWidth > tira.clientWidth
      );
    }

    function paso(marca) {
      cuadro = 0;

      // La capa se abrió, la pestaña quedó oculta o el sistema pidió menos
      // movimiento después del último evento: no avanza por su cuenta y
      // espera a que un evento llame a sincronizar de nuevo.
      if (!puedeDeslizar()) return;

      // Tras una pausa larga no corre la distancia guardada: cada reanudación
      // toma el cuadro como si el giro recién arrancara.
      const dt = Math.min(marca - ultimo, 100);
      ultimo = marca;

      let x = tira.scrollLeft + direccion * VELOCIDAD * dt / 1000;
      const limite = tira.scrollWidth - tira.clientWidth;

      // Ping-pong: en el borde se apoya y da la vuelta, sin saltar.
      if (x >= limite) { x = limite; direccion = -1; }
      else if (x <= 0) { x = 0; direccion = 1; }

      tira.scrollLeft = x;
      cuadro = requestAnimationFrame(paso);
    }

    function sincronizar() {
      const corriendo = puedeDeslizar();

      // La clase es pegajosa: mientras el deslize es el dueño del scroll
      // (corriendo o en pausa retomable) el snap queda apagado, para que
      // retomar después del hover o de una capa no salte al punto de anclaje
      // más cercano. Sólo el scroll manual la saca: ahí el snap vuelve a
      // mandar, que es lo que el usuario está pidiendo.
      if (corriendo) tira.classList.add('is-gliding');
      else if (performance.now() < manualHasta || reducido.matches) {
        tira.classList.remove('is-gliding');
      }

      if (corriendo && !cuadro) {
        ultimo = performance.now();
        cuadro = requestAnimationFrame(paso);
      } else if (!corriendo && cuadro) {
        cancelAnimationFrame(cuadro);
        cuadro = 0;
      }
    }

    /* Scroll manual: congelar el deslize un rato; sin el apagón el snap lo
       pelearía con escribir scrollLeft a cada cuadro. */
    function aManual() {
      manualHasta = performance.now() + REANUDA_MS;
      clearTimeout(alReanudar);
      alReanudar = setTimeout(sincronizar, REANUDA_MS + 50);
      sincronizar();
    }

    // El puntero pausa, sin contar el dedo: touchstart/touchend lo lleva.
    tira.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'touch') return;
      pausa.puntero = true;
      sincronizar();
    });
    tira.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'touch') return;
      pausa.puntero = false;
      sincronizar();
    });

    tira.addEventListener('focusin', () => {
      pausa.foco = true;
      sincronizar();
    });
    tira.addEventListener('focusout', (e) => {
      // El foco que pasa de un hijo a otro no sale de la tira.
      if (!tira.contains(e.relatedTarget)) {
        pausa.foco = false;
        sincronizar();
      }
    });

    tira.addEventListener('touchstart', (e) => {
      const dedo = e.touches[0];
      if (dedo) { toqueX = dedo.clientX; toqueY = dedo.clientY; }
      pausa.tactil = true;
      sincronizar();
    }, { passive: true });
    // Arrastre horizontal con el dedo: intención manual, con snap, igual que
    // un scrolleo. Un roce casi vertical (para apoyar y leer) lo ignora.
    tira.addEventListener('touchmove', (e) => {
      const dedo = e.touches[0];
      if (!dedo) return;
      if (Math.abs(dedo.clientX - toqueX) > Math.abs(dedo.clientY - toqueY)) aManual();
    }, { passive: true });
    tira.addEventListener('touchend', () => {
      pausa.tactil = false;
      aManual(); // retoma un rato después del toque, no bajo el dedo
    });
    tira.addEventListener('touchcancel', () => {
      pausa.tactil = false;
      sincronizar();
    });

    // Arrastre horizontal con trackpad o shift + rueda: intención manual.
    tira.addEventListener('wheel', (e) => {
      if (e.deltaX !== 0 && Math.abs(e.deltaX) > Math.abs(e.deltaY)) aManual();
    }, { passive: true });

    // Las teclas de desplazamiento ya mueven la tira por sí solas: lo único
    // que agrega el script es señalar que el recorrido lo lleva el usuario.
    tira.addEventListener('keydown', (e) => {
      if (TECLAS_SCROLLO.includes(e.key)) aManual();
    });

    // La sección en pantalla se chequea por observation, no por cuadro.
    if (typeof IntersectionObserver !== 'undefined') {
      const vigilar = new IntersectionObserver((entradas) => {
        pausa.fuera = !entradas.some((entrada) => entrada.isIntersecting);
        sincronizar();
      });
      vigilar.observe(tira);
    } else {
      // Sin observer (navegadores viejos): siempre está en pantalla; la pausa
      // por sale-de-vista no es crítica para el resto de los comportamientos.
      pausa.fuera = false;
    }

    // overlays.js abre o cierra el bloqueo del fondo en su propio listener:
    // mirar el atributo class del html es el único punto de verdad que no
    // depende del orden de registro de los listeners.
    new MutationObserver(sincronizar).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    // El sistema pidió menos movimiento en el medio de la sesión: al correr
    // el chequeo en cada sync, el deslize se corta solo.
    reducido.addEventListener('change', sincronizar);

    window.addEventListener('resize', sincronizar);
    document.addEventListener('visibilitychange', sincronizar);
    sincronizar(); // si la sección arranca en pantalla, arranca el deslize
  }

  /* ---------------------------------------------------------------- inicio */

  function renderizarAlbergues(lista) {
    const grilla = $('resultados-grilla');
    const fichas = $('fichas-albergues');
    if (grilla) grilla.replaceChildren();
    if (fichas) fichas.replaceChildren();

    const habilitados = lista.filter((albergue) => claveDe(albergue));

    habilitados.forEach((albergue) => {
      const tarjeta = crearTarjeta(albergue);
      if (tarjeta && grilla) grilla.appendChild(tarjeta);

      const ficha = crearFicha(albergue);
      if (ficha && fichas) fichas.appendChild(ficha);
    });

    renderizarOpciones(habilitados);
    renderizarFranja(habilitados);

    const total = qs('[data-rol="total"]');
    animarTotal(total, habilitados.length);

    const etiqueta = qs('[data-rol="total-etiqueta"]');
    if (etiqueta) {
      etiqueta.textContent = habilitados.length === 1
        ? 'albergue habilitado'
        : 'albergues habilitados';
    }

    return habilitados.length;
  }

  async function iniciar(aplicarCtas, actualizarResumen) {
    const aviso = $('resultados-aviso');
    if (aviso) aviso.hidden = true;

    ponerCargando(true);

    let lista = null;
    try {
      const meta = await V2.cargarAlbergues();
      lista = Array.isArray(meta.lista) ? meta.lista : [];
      renderizarAlbergues(lista);
    } catch (error) {
      // La home sigue siendo navegable aunque falle la API; la grilla queda
      // vacía y se dice en pantalla, sin inventar tarjetas.
      console.warn('No se pudieron cargar los albergues:', error);
      if (aviso) aviso.hidden = false;
    } finally {
      ponerCargando(false);

      if (lista === null) {
        V2.mostrar($('resultados-grilla'), false);
      } else if (!lista.length) {
        mostrarVacio();
      }

      /* Si la URL abrió la ficha de un albergue que ya no está, el hash no
         tiene destino. Se corrige antes de avisarle a overlays.js. */
      corregirHashHuerfano();

      if (aplicarCtas) aplicarCtas();
      if (actualizarResumen) actualizarResumen();
      iniciarFranja();

      /* Si el navegador puede observar la intersección, cada tarjeta se
         revela sola; si no, la grilla entra con el barrido del sistema. */
      const reveladoPorTarjeta = revelarTarjetas();
      if (!reveladoPorTarjeta) revelarGrilla();

      /* Las fichas se insertaron después de que el navegador procesó el hash
         inicial: overlays.js necesita reevaluar si hay una capa abierta para
         bloquear el fondo. Un hashchange sintético lo despierta sin navegar. */
      window.dispatchEvent(new Event('hashchange'));
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    avisoDeEntrada();
    const aplicarCtas = conectarCtas();
    const actualizarResumen = conectarResumen();
    conectarCompartir();
    iniciar(aplicarCtas, actualizarResumen);
  });
})();
