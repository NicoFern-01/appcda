// src/services/inactividadService.js
// ============================================================
// Cierre de sesion por INACTIVIDAD.
//
// - Maximo de inactividad definido en un solo lugar (INACTIVIDAD_MAX_MS = 30 min).
// - Mientras haya sesion escucha actividad del usuario y guarda la marca
//   `cda_ultima_actividad` en sessionStorage (maximo 1 escritura cada 15 s).
// - Un setInterval cada 30 s compara Date.now() con la ultima actividad.
// - Aviso previo (toast) 2 minutos antes de expirar, sin bloquear.
//
// CUOTA FIREBASE: cero lecturas/escrituras (solo sessionStorage y timers locales).
// El cierre real lo ejecuta el callback `onExpirar` (authService.cerrarPorInactividad).
// ============================================================

export const INACTIVIDAD_MAX_MS = 30 * 60 * 1000;
export const AVISO_ANTES_MS = 2 * 60 * 1000;
export const REVISION_MS = 30 * 1000;
export const THROTTLE_GUARDADO_MS = 15 * 1000;
export const CLAVE_ULTIMA_ACTIVIDAD = 'cda_ultima_actividad';

const EVENTOS = ['pointerdown', 'mousemove', 'keydown', 'wheel', 'scroll', 'touchstart'];

let _onExpirar = null;
let _intervalo = null;
let _ultima = 0;        // ultima actividad en memoria (ms epoch)
let _ultimoGuardado = 0; // ultima escritura en sessionStorage
let _avisado = false;
let _activo = false;

function leerMarca() {
  try {
    const v = Number(sessionStorage.getItem(CLAVE_ULTIMA_ACTIVIDAD));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch (e) {
    return null;
  }
}

function guardarMarca(ts) {
  try { sessionStorage.setItem(CLAVE_ULTIMA_ACTIVIDAD, String(ts)); } catch (e) { /* ignorar */ }
}

/** True si hay una marca guardada y ya paso el maximo de inactividad (para el restaurado tras F5). */
export function sesionExpirada() {
  const marca = leerMarca();
  return marca !== null && Date.now() - marca > INACTIVIDAD_MAX_MS;
}

/** Registra actividad del usuario (con throttle de escritura a sessionStorage). */
export function registrarActividad() {
  const ahora = Date.now();
  _ultima = ahora;
  _avisado = false;
  if (ahora - _ultimoGuardado >= THROTTLE_GUARDADO_MS) {
    _ultimoGuardado = ahora;
    guardarMarca(ahora);
  }
}

function avisar(mensaje) {
  try {
    if (typeof globalThis.mostrarToast === 'function') globalThis.mostrarToast(mensaje, 'warning');
  } catch (e) { /* ignorar */ }
}

function revisar() {
  if (!_activo) return;
  const inactivo = Date.now() - _ultima;
  if (inactivo > INACTIVIDAD_MAX_MS) {
    const cb = _onExpirar;
    detener();
    if (typeof cb === 'function') cb();
    return;
  }
  if (!_avisado && inactivo > INACTIVIDAD_MAX_MS - AVISO_ANTES_MS) {
    _avisado = true;
    avisar('La sesión se cerrará en 2 minutos por inactividad.');
  }
}

/** Arranca el control (idempotente). Retoma la marca guardada si existe; si no, usa ahora. */
export function iniciar(onExpirar) {
  detener();
  _onExpirar = onExpirar;
  _activo = true;
  _avisado = false;
  const ahora = Date.now();
  _ultima = leerMarca() ?? ahora;
  _ultimoGuardado = 0;
  if (leerMarca() === null) { _ultimoGuardado = ahora; guardarMarca(ahora); }
  EVENTOS.forEach((ev) => window.addEventListener(ev, registrarActividad, { passive: true, capture: true }));
  _intervalo = setInterval(revisar, REVISION_MS);
}

/** Detiene timers y listeners y borra la marca. */
export function detener() {
  _activo = false;
  if (_intervalo !== null) { clearInterval(_intervalo); _intervalo = null; }
  if (typeof window !== 'undefined') {
    EVENTOS.forEach((ev) => window.removeEventListener(ev, registrarActividad, { capture: true }));
  }
  try { sessionStorage.removeItem(CLAVE_ULTIMA_ACTIVIDAD); } catch (e) { /* ignorar */ }
}

export default {
  INACTIVIDAD_MAX_MS,
  AVISO_ANTES_MS,
  CLAVE_ULTIMA_ACTIVIDAD,
  iniciar,
  detener,
  registrarActividad,
  sesionExpirada,
};
