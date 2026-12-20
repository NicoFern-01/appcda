// Menú hamburguesa (drawer) para móvil (<=768px). Sin dependencias y sin Firebase.
// Los listeners viven en contenedores estables (#menu-movil-panel, document), por lo
// que sobreviven a renderizarMenuLateral() que solo repinta el contenido de #menu-list.

const CLASE_ABIERTO = 'menu-movil-abierto';
const MQ_ESCRITORIO = '(min-width: 769px)';

let inicializado = false;

export function initMenuMovil() {
  if (inicializado || typeof document === 'undefined') return;
  const boton = document.getElementById('btn-menu-movil');
  const panel = document.getElementById('menu-movil-panel');
  const overlay = document.getElementById('menu-movil-overlay');
  if (!boton || !panel || !overlay) return;
  inicializado = true;

  const estaAbierto = () => document.body.classList.contains(CLASE_ABIERTO);

  const enfocables = () =>
    [...panel.querySelectorAll('.menu-item, button, a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.getClientRects().length > 0 && !el.disabled);

  // Los ítems del menú son <div>: se vuelven operables con teclado al abrir.
  function prepararItems() {
    panel.querySelectorAll('.menu-item').forEach((item) => {
      if (!item.hasAttribute('tabindex')) item.setAttribute('tabindex', '0');
      if (!item.hasAttribute('role')) item.setAttribute('role', 'button');
    });
  }

  function abrir() {
    if (estaAbierto()) return;
    prepararItems();
    document.body.classList.add(CLASE_ABIERTO);
    boton.setAttribute('aria-expanded', 'true');
    boton.setAttribute('aria-label', 'Cerrar menú');
    overlay.setAttribute('aria-hidden', 'false');
    const primero = enfocables()[0];
    if (primero) primero.focus({ preventScroll: true });
  }

  function cerrar({ devolverFoco = true } = {}) {
    if (!estaAbierto()) return;
    document.body.classList.remove(CLASE_ABIERTO);
    boton.setAttribute('aria-expanded', 'false');
    boton.setAttribute('aria-label', 'Abrir menú');
    overlay.setAttribute('aria-hidden', 'true');
    if (devolverFoco) boton.focus({ preventScroll: true });
  }

  boton.addEventListener('click', () => (estaAbierto() ? cerrar() : abrir()));
  overlay.addEventListener('click', () => cerrar());

  // Delegación sobre el panel: ítems hoja y botones del pie cierran; los padres
  // (.menu-parent) solo despliegan su submenú y dejan el drawer abierto.
  panel.addEventListener('click', (ev) => {
    const objetivo = ev.target instanceof Element ? ev.target : null;
    if (!objetivo) return;
    if (objetivo.closest('.sidebar-user button')) {
      cerrar({ devolverFoco: false });
      return;
    }
    const item = objetivo.closest('.menu-item');
    if (item && !item.classList.contains('menu-parent')) cerrar();
  });

  // Teclado: Enter/Espacio activan los ítems (son <div>).
  panel.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const item = ev.target instanceof Element ? ev.target.closest('.menu-item') : null;
    if (item && item === ev.target) {
      ev.preventDefault();
      item.click();
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (!estaAbierto()) return;
    if (ev.key === 'Escape') {
      cerrar();
      return;
    }
    if (ev.key !== 'Tab') return;
    const lista = enfocables();
    if (lista.length === 0) return;
    const primero = lista[0];
    const ultimo = lista[lista.length - 1];
    const activo = document.activeElement;
    if (!panel.contains(activo)) {
      ev.preventDefault();
      primero.focus();
    } else if (ev.shiftKey && activo === primero) {
      ev.preventDefault();
      ultimo.focus();
    } else if (!ev.shiftKey && activo === ultimo) {
      ev.preventDefault();
      primero.focus();
    }
  });

  // Al pasar a escritorio el drawer no tiene sentido: se cierra.
  const mq = window.matchMedia(MQ_ESCRITORIO);
  // Al girar el celular el panel pasa de "display:contents" (escritorio) a "fixed" (móvil):
  // la transición se pisaba y el panel quedaba visible a medio camino sin estar abierto.
  // Se anulan las transiciones un instante en cada cambio de layout para que el panel
  // caiga directo en su estado final (cerrado u abierto).
  const alCambiarViewport = (ev) => {
    document.body.classList.add('menu-movil-sin-anim');
    if (ev.matches) cerrar({ devolverFoco: false });
    window.setTimeout(() => document.body.classList.remove('menu-movil-sin-anim'), 150);
  };
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', alCambiarViewport);
  else if (typeof mq.addListener === 'function') mq.addListener(alCambiarViewport);
}

export default { initMenuMovil };
