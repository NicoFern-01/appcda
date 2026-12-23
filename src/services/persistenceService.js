// src/services/persistenceService.js
// ============================================================
// DOMINIO: PERSISTENCIA (extraído de db.js — FASE 6).
//
// Implementa el núcleo de datos como ES module: guardar, getTodos, eliminar,
// obtenerPorId y los dos flujos de sincronización con Firestore. Integra de
// forma nativa e interna:
//   - schemaValidator.js (validarRegistro / esMasReciente / esStoreSincronizable)
//   - versionado incremental (version / updatedAt / createdAt)
//   - lista negra de stores sensibles (usuarios)
//
// Estado compartido con db.js:
//   - cache (_cache/_cloudChecked) vivela en window.__CDA_DB_STATE__ (bridge).
//   - Runtime de Firestore en window.__CDA_FIREBASE_RUNTIME__.
//   - openDB()/abrirTransaccionDefensiva() siguen en db.js (schema + dbInstance).
// ============================================================

import { validarRegistro, esMasReciente, esStoreSincronizable, clavePrimariaStore } from './schemaValidator.js';

// Estado de caché compartido con db.js (mismo objeto en ambos lados).
function estado() {
  const st = (typeof window !== 'undefined' && window.__CDA_DB_STATE__) || {};
  if (!st._cache) st._cache = {};
  if (!st._cloudChecked) st._cloudChecked = {};
  return st;
}

// Runtime de Firestore (expuesto por db.js al conectar).
function runtime() {
  return (typeof window !== 'undefined' && window.__CDA_FIREBASE_RUNTIME__) || {};
}

function generarIdNumericoUnico() {
  const crypto = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (!crypto || typeof crypto.getRandomValues !== 'function') {
    throw new Error('No está disponible la generación segura de IDs numéricos.');
  }
  const palabras = new Uint32Array(2);
  crypto.getRandomValues(palabras);
  const id = (palabras[0] & 0x000fffff) * 0x100000000 + palabras[1];
  return id === 0 ? generarIdNumericoUnico() : id;
}

// Limpia un valor para Firestore (sin references a undefined).
function limpiarObjetoParaFirebase(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (Array.isArray(value)) {
    return value.map(limpiarObjetoParaFirebase);
  }
  if (typeof value === 'object') {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      const cleaned = limpiarObjetoParaFirebase(item);
      if (cleaned !== undefined) result[key] = cleaned;
    }
    return result;
  }
  return value;
}

// ---------------- TIEMPO LÍMITE PARA ESCRITURAS A LA NUBE ----------------
// Con la caché persistente de Firestore, setDoc/deleteDoc/commit NO resuelven hasta que
// el servidor confirma: sin conexión quedan colgados y bloquean guardar()/eliminar() y,
// en la sync completa, el lease entre pestañas. Pasado el límite se trata como fallo
// (el dato ya está en IndexedDB; queda 'cda_sync_pendiente' y el SDK conserva la
// escritura en su cola local, que reenvía al reconectar).
function limiteNubeMs() {
  const t = Number(globalThis.__CDA_LIMITE_NUBE_MS__);
  return Number.isFinite(t) && t > 0 ? t : 10000;
}

function conLimiteNube(crearPromesa, etiqueta = 'escritura') {
  return new Promise((resolve, reject) => {
    let terminado = false;
    const timer = setTimeout(() => {
      if (terminado) return;
      terminado = true;
      reject(new Error(`La nube no respondió a tiempo (${etiqueta}). El cambio quedó guardado en este equipo y se reintentará.`));
    }, limiteNubeMs());
    let promesa;
    try { promesa = Promise.resolve(crearPromesa()); } catch (e) { promesa = Promise.reject(e); }
    promesa.then(
      (v) => { if (terminado) return; terminado = true; clearTimeout(timer); resolve(v); },
      (e) => { if (terminado) return; terminado = true; clearTimeout(timer); reject(e); }
    );
  });
}

// Dentro de UNA sync completa: tras el primer timeout se asume sin red y se cortan el
// resto de las escrituras (evita N × límite de espera). Se reinicia en cada sync.
let _syncAbortadaPorRed = false;
function escrituraNubeEnSync(crearPromesa, etiqueta) {
  if (_syncAbortadaPorRed) return Promise.reject(new Error('Sync interrumpida: la nube no responde.'));
  return conLimiteNube(crearPromesa, etiqueta).catch((e) => {
    if (/no respondió a tiempo/.test(String(e && e.message))) _syncAbortadaPorRed = true;
    throw e;
  });
}

function pilotosDesdeSnapshot(snapshot) {
  const pilotos = [];
  snapshot.forEach((docSnap) => {
    const data = docSnap.data();
    if (Array.isArray(data.items)) {
      data.items.forEach((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return;
        const piloto = { ...item };
        if (piloto.id === undefined || piloto.id === null) {
          piloto.id = String(piloto.dni || piloto.documento || '');
        }
        if (!piloto.dni) piloto.dni = String(piloto.documento || piloto.id || '');
        pilotos.push(piloto);
      });
      return;
    }

    const piloto = { ...data };
    if (piloto.id === undefined || piloto.id === null) piloto.id = docSnap.id;
    if (!piloto.dni) piloto.dni = String(piloto.documento || docSnap.id);
    pilotos.push(piloto);
  });
  return pilotos;
}

async function guardarPilotosLocales(pilotos) {
  const db = await globalThis.openDB();
  const transaction = (globalThis.abrirTransaccionDefensiva || (() => null))(db, 'pilotos', 'readwrite');
  if (!transaction) throw new Error("Object store 'pilotos' no disponible en IndexedDB.");
  const store = transaction.objectStore('pilotos');
  store.clear();
  for (const piloto of pilotos) store.put(piloto);

  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Error al guardar pilotos en IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('Carga de pilotos en IndexedDB cancelada.'));
  });

  invalidarCache('pilotos');
  estado()._cache.pilotos = pilotos.map((piloto) => ({ ...piloto }));
}

// Aplica en local SOLO los pilotos recibidos (put), sin vaciar el store.
async function guardarPilotosDesdeNubeSinLimpiar(pilotos) {
  const db = await globalThis.openDB();
  const transaction = (globalThis.abrirTransaccionDefensiva || (() => null))(db, 'pilotos', 'readwrite');
  if (!transaction) throw new Error("Object store 'pilotos' no disponible en IndexedDB.");
  const store = transaction.objectStore('pilotos');
  for (const piloto of pilotos) store.put(piloto);
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Error al guardar pilotos en IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('Carga de pilotos en IndexedDB cancelada.'));
  });
  invalidarCache('pilotos');
}

export async function sincronizarPilotosDesdeFirestore() {
  const rt = runtime();
  if (!rt.useFirebase || !rt.dbFirebase || !(rt.auth && rt.auth.currentUser) ||
      typeof rt.getDocs !== 'function' || typeof rt.collection !== 'function') {
    return null;
  }

  const snapshot = await rt.getDocs(rt.collection(rt.dbFirebase, 'pilotos'));
  const pilotos = pilotosDesdeSnapshot(snapshot);
  await guardarPilotosLocales(pilotos);
  return pilotos;
}

async function sincronizarPilotosConFirestore(pilotos, opciones = {}) {
  const rt = runtime();
  if (!rt.useFirebase || !rt.dbFirebase || !rt.auth?.currentUser ||
      typeof rt.getDocs !== 'function' || typeof rt.collection !== 'function' ||
      typeof rt.writeBatch !== 'function' || typeof rt.doc !== 'function') {
    return false;
  }

  const data = Array.isArray(pilotos) ? pilotos : await getTodos('pilotos', { soloLocal: true });
  const snapshot = await rt.getDocs(rt.collection(rt.dbFirebase, 'pilotos'));
  if (opciones.conservarNubeSiLocalVacio && data.length === 0 && !snapshot.empty) {
    // No se escribió nada: el snapshot sigue vigente y la bajada puede reutilizarlo.
    if (opciones.snapshotOut) opciones.snapshotOut.snapshot = snapshot;
    return false;
  }
  const idsDeseados = new Set();
  const operaciones = [];
  // Marca de importación de padrón: otros equipos con un padrón anterior lo detectan
  // en su sync completa y descartan lo viejo en vez de volver a subirlo.
  const epocaImportacion = Date.now();

  for (let i = 0; i < data.length; i += 200) {
    const loteId = `lote_${i / 200}`;
    idsDeseados.add(loteId);
    operaciones.push({
      tipo: 'set',
      id: loteId,
      data: {
        items: data.slice(i, i + 200).map(limpiarObjetoParaFirebase),
        total: Math.min(200, data.length - i),
        updatedAt: Date.now(),
        importadoEn: epocaImportacion
      }
    });
  }

  snapshot.forEach((docSnap) => {
    if (!idsDeseados.has(docSnap.id)) operaciones.push({ tipo: 'delete', id: docSnap.id });
  });

  for (let i = 0; i < operaciones.length; i += 500) {
    const batch = rt.writeBatch(rt.dbFirebase);
    operaciones.slice(i, i + 500).forEach((operacion) => {
      const ref = rt.doc(rt.dbFirebase, 'pilotos', operacion.id);
      if (operacion.tipo === 'set') batch.set(ref, operacion.data);
      else batch.delete(ref);
    });
    await batch.commit();
  }
  guardarEpocaPadronLocal(epocaImportacion);
  return true;
}

// ---------------- PILOTOS: lotes ordenados, escritura diferencial y fusión ----------------
// Cuota (Spark): antes cada edición/sync reescribía TODOS los lotes (~15 escrituras con
// 3000 pilotos). Ahora solo se escriben los lotes cuyo contenido cambió, y los lotes se
// leen en orden NUMÉRICO (lote_2 antes que lote_10) para que las posiciones no se
// reordenen entre equipos.
const CLAVE_EPOCA_PADRON = 'cda_padron_import_ts';

function numeroDeLote(id) {
  const m = /^lote_(\d+)$/.exec(String(id));
  return m ? Number(m[1]) : Infinity;
}

function docsDePilotosOrdenados(snapshot) {
  const docs = [];
  snapshot.forEach((docSnap) => docs.push({ id: docSnap.id, data: docSnap.data() || {} }));
  docs.sort((a, b) => {
    const na = numeroDeLote(a.id);
    const nb = numeroDeLote(b.id);
    if (na !== nb) return na < nb ? -1 : 1;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });
  return docs;
}

function pilotosDesdeDocs(docs) {
  return pilotosDesdeSnapshot({ forEach: (cb) => docs.forEach((d) => cb({ id: d.id, data: () => d.data })) });
}

function epocaPadronNube(docs) {
  let max = 0;
  docs.forEach((d) => { const e = Number(d.data.importadoEn) || 0; if (e > max) max = e; });
  return max;
}

function leerEpocaPadronLocal() {
  try { return Number(localStorage.getItem(CLAVE_EPOCA_PADRON)) || 0; } catch (e) { return 0; }
}

function guardarEpocaPadronLocal(valor) {
  try { localStorage.setItem(CLAVE_EPOCA_PADRON, String(valor)); } catch (e) { /* noop */ }
}

// Arma las operaciones de escritura: solo lotes cuyo contenido difiere de la nube
// y borrado de los documentos que ya no corresponden. `epoca` (importadoEn) se
// conserva en cada lote reescrito.
function planificarLotesPilotos(docs, data, epoca) {
  const porId = new Map(docs.map((d) => [d.id, d]));
  const idsDeseados = new Set();
  const operaciones = [];
  for (let i = 0; i < data.length; i += 200) {
    const loteId = `lote_${i / 200}`;
    idsDeseados.add(loteId);
    const items = data.slice(i, i + 200).map(limpiarObjetoParaFirebase);
    const existente = porId.get(loteId);
    const itemsNube = existente && Array.isArray(existente.data.items) ? existente.data.items : null;
    if (itemsNube && existente.data.total === items.length &&
        serializarEstable(itemsNube.map(limpiarObjetoParaFirebase)) === serializarEstable(items)) {
      continue; // sin cambios: no se escribe (cuota)
    }
    const dataLote = { items, total: items.length, updatedAt: Date.now() };
    if (epoca > 0) dataLote.importadoEn = epoca;
    operaciones.push({ tipo: 'set', id: loteId, data: dataLote });
  }
  docs.forEach((d) => {
    if (!idsDeseados.has(d.id)) operaciones.push({ tipo: 'delete', id: d.id });
  });
  return operaciones;
}

async function ejecutarOperacionesPilotos(rt, operaciones) {
  for (let i = 0; i < operaciones.length; i += 500) {
    const batch = rt.writeBatch(rt.dbFirebase);
    operaciones.slice(i, i + 500).forEach((operacion) => {
      const ref = rt.doc(rt.dbFirebase, 'pilotos', operacion.id);
      if (operacion.tipo === 'set') batch.set(ref, operacion.data);
      else batch.delete(ref);
    });
    await conLimiteNube(() => batch.commit(), 'lotes de pilotos');
  }
}

// Sincronización COMPLETA de pilotos con FUSIÓN (reemplaza al "subir todo y borrar el resto"):
//  - Parte de lo que hay en la nube; nunca quita pilotos que solo existen allí.
//  - Un piloto local gana solo si es ESTRICTAMENTE más nuevo (o empate con contenido
//    distinto, igual que el resto de los stores); si no, se conserva la nube y la
//    bajada (sincronizarFirebaseALocal) la aplica en local.
//  - Un piloto local que no está en la nube se sube, salvo que (a) exista una lápida
//    posterior a su última modificación (borrado en otro equipo) o (b) la nube tenga
//    una importación de padrón (`importadoEn`) que este equipo no vio y el piloto sea
//    anterior a ella (padrón reemplazado): en esos casos se elimina localmente.
//  - Nube con datos y local vacío: no se escribe nada (como antes).
// Devuelve { ok, sinEscritura, snapshot, escrituras, eliminadosLocal }.
async function sincronizarPilotosFusionados(dataLocal, { lapidas } = {}) {
  const rt = runtime();
  if (!rt.useFirebase || !rt.dbFirebase || !rt.auth?.currentUser ||
      typeof rt.getDocs !== 'function' || typeof rt.collection !== 'function' ||
      typeof rt.writeBatch !== 'function' || typeof rt.doc !== 'function') {
    return { ok: false };
  }
  const snapshot = await rt.getDocs(rt.collection(rt.dbFirebase, 'pilotos'));
  if (dataLocal.length === 0 && !snapshot.empty) {
    return { ok: false, sinEscritura: true, snapshot };
  }

  const docs = docsDePilotosOrdenados(snapshot);
  const merged = pilotosDesdeDocs(docs);
  const indice = new Map(merged.map((p, i) => [String(p.id ?? ''), i]));
  const epocaNube = epocaPadronNube(docs);
  const atrasado = epocaNube > leerEpocaPadronLocal();
  const aEliminarLocal = [];

  for (const local of dataLocal) {
    const clave = String(local.id ?? '');
    const i = indice.get(clave);
    if (i === undefined) {
      const tsItem = local.updatedAt ? (Date.parse(local.updatedAt) || 0) : 0;
      const tsLapida = lapidas ? lapidas.get(`pilotos__${clave}`) : undefined;
      if ((tsLapida !== undefined && tsLapida >= tsItem) || (atrasado && tsItem <= epocaNube)) {
        aEliminarLocal.push(local);
        continue;
      }
      indice.set(clave, merged.length);
      merged.push(limpiarObjetoParaFirebase(local));
    } else if (esMasReciente(local, merged[i]) ||
               (!esMasReciente(merged[i], local) && !contenidoIgualANube(local, merged[i]))) {
      merged[i] = limpiarObjetoParaFirebase(local);
    }
  }

  const operaciones = planificarLotesPilotos(docs, merged, epocaNube);
  await ejecutarOperacionesPilotos(rt, operaciones);

  let eliminadosLocal = 0;
  for (const local of aEliminarLocal) {
    try {
      await borrarRegistroLocalSinNube('pilotos', local.id);
      eliminadosLocal++;
    } catch (e) {
      console.warn(`No se pudo eliminar localmente el piloto ${local.id}:`, e);
    }
  }
  if (epocaNube > 0) guardarEpocaPadronLocal(Math.max(epocaNube, leerEpocaPadronLocal()));
  return { ok: true, snapshot, escrituras: operaciones.length, eliminadosLocal, lotes: Math.ceil(merged.length / 200) };
}

// Sincroniza SOLO el cambio de un piloto contra la NUBE: lee la lista completa
// de Firestore, aplica el upsert/borrado y reescribe los lotes de 200. Nunca
// quita pilotos que no estén en el IndexedDB de este equipo (a diferencia del
// reemplazo completo de sincronizarPilotosConFirestore, que se conserva para
// la importación del padrón). Solo borra lotes sobrantes (índice >= nuevos lotes).
async function sincronizarCambioPilotoEnNube({ guardado, eliminadoId } = {}) {
  const rt = runtime();
  if (!rt.useFirebase || !rt.dbFirebase || !rt.auth?.currentUser ||
      typeof rt.getDocs !== 'function' || typeof rt.collection !== 'function' ||
      typeof rt.writeBatch !== 'function' || typeof rt.doc !== 'function') {
    return false;
  }

  // Si la lectura falla, se propaga el error: no se escribe nada a ciegas.
  const snapshot = await rt.getDocs(rt.collection(rt.dbFirebase, 'pilotos'));
  const docs = docsDePilotosOrdenados(snapshot);
  let data = pilotosDesdeDocs(docs);
  const epocaNube = epocaPadronNube(docs);

  if (guardado && typeof guardado === 'object') {
    const idGuardado = String(guardado.id ?? '');
    const limpio = limpiarObjetoParaFirebase(guardado);
    const idx = data.findIndex((p) => String(p.id) === idGuardado);
    if (idx >= 0) data[idx] = limpio;
    else data.push(limpio);
  } else if (eliminadoId !== undefined && eliminadoId !== null) {
    const idEliminado = String(eliminadoId);
    data = data.filter((p) => String(p.id) !== idEliminado);
  } else {
    return false;
  }

  // Escritura diferencial: solo los lotes que cambiaron (alta/edición ≈ 1 lote).
  const operaciones = planificarLotesPilotos(docs, data, epocaNube);
  await ejecutarOperacionesPilotos(rt, operaciones);
  return true;
}

// ---------------- BORRADOS: cola pendiente y lápidas ----------------
const CLAVE_BORRADOS_PENDIENTES = 'cda_borrados_pendientes';
const MAX_BORRADOS_PENDIENTES = 500;

function leerBorradosPendientes() {
  try {
    const lista = JSON.parse(localStorage.getItem(CLAVE_BORRADOS_PENDIENTES) || '[]');
    return Array.isArray(lista) ? lista.filter((x) => x && typeof x === 'object' && x.store) : [];
  } catch (e) {
    return [];
  }
}

function guardarBorradosPendientes(lista) {
  try {
    const recortada = lista.slice(-MAX_BORRADOS_PENDIENTES);
    if (recortada.length === 0) localStorage.removeItem(CLAVE_BORRADOS_PENDIENTES);
    else localStorage.setItem(CLAVE_BORRADOS_PENDIENTES, JSON.stringify(recortada));
    return true;
  } catch (e) {
    console.warn('No se pudo guardar la cola de borrados pendientes:', e);
    return false;
  }
}

function encolarBorradoPendiente(entrada) {
  const lista = leerBorradosPendientes()
    .filter((x) => !(x.store === entrada.store && String(x.id) === String(entrada.id)));
  lista.push(entrada);
  marcarSyncPendiente();
  return guardarBorradosPendientes(lista);
}

// ---------------- MARCAS DE SYNC (throttle de db.js) ----------------
// 'cda_sync_pendiente': hay cambios locales que no llegaron a la nube; con esta
// marca db.js sincroniza aunque no haya pasado el throttle de 20 min.
// 'cda_ultima_sync_ok': timestamp de la última sync completa sin fallos.
const CLAVE_SYNC_PENDIENTE = 'cda_sync_pendiente';
const CLAVE_ULTIMA_SYNC_OK = 'cda_ultima_sync_ok';

function marcarSyncPendiente() {
  try { localStorage.setItem(CLAVE_SYNC_PENDIENTE, String(Date.now())); } catch (e) { /* localStorage no disponible */ }
}

function leerMarcaSyncPendiente() {
  try { return localStorage.getItem(CLAVE_SYNC_PENDIENTE); } catch (e) { return null; }
}

// Serialización estable (claves ordenadas) para comparar contenido sin depender del orden.
function serializarEstable(valor) {
  if (valor === null || typeof valor !== 'object') return JSON.stringify(valor);
  if (Array.isArray(valor)) return `[${valor.map(serializarEstable).join(',')}]`;
  const claves = Object.keys(valor).sort();
  return `{${claves.map((k) => `${JSON.stringify(k)}:${serializarEstable(valor[k])}`).join(',')}}`;
}

// true si el contenido que se subiría (local limpio) coincide con el de la nube.
function contenidoIgualANube(local, nube) {
  try {
    const a = { ...limpiarObjetoParaFirebase(local), id: String(local.id) };
    const b = { ...limpiarObjetoParaFirebase(nube), id: String(local.id) };
    return serializarEstable(a) === serializarEstable(b);
  } catch (e) {
    return false; // ante la duda, se sube (comportamiento anterior)
  }
}

// Snapshots de la primera pasada (subida) reutilizados por la segunda (bajada)
// dentro de una misma sincronizarLocalAFirebase: 1 sola lectura por colección.
// Map store -> snapshot (null = la lectura falló / no hace falta bajar).
let _snapshotsSync = null;
let _errorDescargaSync = false;

async function escribirLapida(rt, storeName, id, ts) {
  await conLimiteNube(() => rt.setDoc(rt.doc(rt.dbFirebase, 'borrados', `${storeName}__${id}`), {
    store: storeName,
    id: String(id),
    ts
  }), `lápida ${storeName}/${id}`);
}

// Reintenta los borrados que no llegaron a la nube. Deja en cola los que fallen.
export async function reintentarBorradosPendientes() {
  const rt = runtime();
  const lista = leerBorradosPendientes();
  if (lista.length === 0) return { procesados: 0, pendientes: 0 };
  if (!rt.useFirebase || !rt.dbFirebase || !rt.auth?.currentUser ||
      typeof rt.deleteDoc !== 'function' || typeof rt.doc !== 'function') {
    return { procesados: 0, pendientes: lista.length };
  }

  const quedan = [];
  let procesados = 0;
  const esTimeout = (e) => /no respondió a tiempo/.test(String(e && e.message));
  for (let idx = 0; idx < lista.length; idx++) {
    const entrada = lista[idx];
    if (!esStoreSincronizable(entrada.store) || entrada.store === 'pilotos') continue;
    const id = String(entrada.id);
    try {
      if (!entrada.lapida) {
        await conLimiteNube(() => rt.deleteDoc(rt.doc(rt.dbFirebase, entrada.store, id)), `reintento borrar ${entrada.store}/${id}`);
      }
      try {
        await escribirLapida(rt, entrada.store, id, Number(entrada.ts) || Date.now());
      } catch (e) {
        // El documento ya se borró: solo falta la lápida.
        quedan.push({ ...entrada, lapida: true });
        if (esTimeout(e)) { quedan.push(...lista.slice(idx + 1)); break; } // sin red: no esperar N × límite
        continue;
      }
      procesados++;
    } catch (e) {
      if (esTimeout(e)) { quedan.push(entrada, ...lista.slice(idx + 1)); break; } // sin red: no esperar N × límite
      console.warn(`Reintento de borrado fallido [${entrada.store}/${id}]:`, e);
      quedan.push(entrada);
    }
  }
  guardarBorradosPendientes(quedan);
  return { procesados, pendientes: quedan.length };
}

const VENTANA_LAPIDAS_MS = 90 * 24 * 60 * 60 * 1000;

// Carga las lápidas de la nube (una sola vez por sync). Tolera errores: sin lápidas.
async function cargarLapidas(rt) {
  const mapa = new Map();
  // Datos para el cursor incremental de 'borrados' (S5C): ts máximo leído y
  // marca de fallo (si falló la lectura NO se fija cursor).
  mapa.maxTs = 0;
  mapa.fallo = false;
  try {
    if (typeof rt.getDocs !== 'function' || typeof rt.collection !== 'function') { mapa.fallo = true; return mapa; }
    // Cuota: las lápidas nunca se purgan, así que leerlas TODAS en cada sync completa crece
    // sin límite (5k lápidas = 5k lecturas por equipo y sync). Solo se leen las de los
    // últimos 90 días: un equipo que estuvo apagado más tiempo podría "resucitar" un
    // borrado muy viejo (riesgo aceptado y documentado). Sin query/where disponibles,
    // se lee la colección completa como antes.
    const coleccionBorrados = rt.collection(rt.dbFirebase, 'borrados');
    const puedeFiltrar = typeof rt.query === 'function' && typeof rt.where === 'function';
    const consulta = puedeFiltrar
      ? rt.query(coleccionBorrados, rt.where('ts', '>', Date.now() - VENTANA_LAPIDAS_MS))
      : coleccionBorrados;
    const snap = await rt.getDocs(consulta);
    snap.forEach((docSnap) => {
      const d = docSnap.data() || {};
      const ts = Number(d.ts);
      if (d.store && d.id !== undefined && Number.isFinite(ts)) {
        mapa.set(`${d.store}__${d.id}`, ts);
        if (ts > mapa.maxTs) mapa.maxTs = ts;
      }
    });
  } catch (e) {
    mapa.fallo = true;
    console.warn('No se pudieron leer las lápidas de borrados (se continúa sin ellas):', e);
  }
  return mapa;
}

// Borra un registro SOLO del IndexedDB local (sin tocar la nube ni crear lápidas).
async function borrarRegistroLocalSinNube(storeName, clave) {
  const db = await globalThis.openDB();
  const transaction = (globalThis.abrirTransaccionDefensiva || (() => null))(db, storeName, 'readwrite');
  if (!transaction) throw new Error(`Object store '${storeName}' no disponible en IndexedDB.`);
  transaction.objectStore(storeName).delete(clave);
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Error al eliminar en IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('Eliminación cancelada en IndexedDB.'));
  });
  invalidarCache(storeName);
}

function invalidarCache(storeName) {
  const st = estado();
  delete st._cache[storeName];
  delete st._cloudChecked[storeName];
}

function limpiarCacheCompleto() {
  const st = estado();
  Object.keys(st._cache).forEach((k) => delete st._cache[k]);
  Object.keys(st._cloudChecked).forEach((k) => delete st._cloudChecked[k]);
}

async function obtenerNombresColeccionesLocales() {
  const openDB = typeof globalThis !== 'undefined' ? globalThis.openDB : null;
  if (typeof openDB !== 'function') return [];
  const db = await openDB();
  return Array.from(db.objectStoreNames);
}

// ---------------- GUARDAR ----------------
export async function guardar(storeName, item) {
  // Los stores mantienen autoIncrement por compatibilidad con datos previos;
  // las altas nuevas reciben un ID numérico aleatorio compartible entre clientes.
  const clave = clavePrimariaStore(storeName);
  const claveAutogenerada = item && typeof item === 'object'
    && (item[clave] === undefined || item[clave] === null || item[clave] === '');
  const validacion = validarRegistro(storeName, item, { idAutogenerado: claveAutogenerada });
  if (!validacion.ok) {
    console.error(validacion.motivo);
    return null;
  }
  // Los IDs aleatorios numéricos mantienen las llamadas existentes a Number(id)
  // y reducen colisiones entre secuencias autoIncrement locales sincronizadas a Firestore.
  if (claveAutogenerada) item[clave] = generarIdNumericoUnico();

  // A-3: versionado incremental.
  const ahora = new Date().toISOString();
  if (!item.createdAt) item.createdAt = ahora;
  item.updatedAt = ahora;
  item.version = Number(item.version) ? Number(item.version) + 1 : 1;

  if (item && typeof item === 'object' && item.permisos && typeof item.permisos === 'object') {
    item.permisos = limpiarObjetoParaFirebase(item.permisos);
  }


  const cache = () => estado()._cache;

  // SIEMPRE guardar primero en IndexedDB (fuente primaria local).
  let keyGuardada;
  const result = await new Promise((resolve, reject) => {
    (typeof globalThis !== 'undefined' ? globalThis.openDB() : Promise.reject('no openDB'))
      .then((db) => {
        const transaction = (globalThis.abrirTransaccionDefensiva || (() => null))(db, storeName, 'readwrite');
        if (!transaction) { reject(`Object store '${storeName}' no disponible en IndexedDB.`); return; }
        const store = transaction.objectStore(storeName);
        const guardarRegistro = () => {
          const request = store.put(item);
          request.onsuccess = (event) => {
            // La clave se conserva, pero el éxito se informa recién al commit.
            keyGuardada = event && event.target ? event.target.result : request.result;
          };
          request.onerror = (event) => reject(`Error al guardar en ${storeName}: ` + event.target.error);
        };
        // Éxito solo tras el commit de la transacción; la caché se actualiza acá.
        transaction.oncomplete = () => {
          if (cache()[storeName]) {
            const idx = cache()[storeName].findIndex((x) => String(x[clave]) === String(item[clave]));
            const clone = Object.assign({}, item);
            if (idx >= 0) cache()[storeName][idx] = clone;
            else cache()[storeName].push(clone);
          }
          resolve(keyGuardada !== undefined ? keyGuardada : item[clave]);
        };
        transaction.onerror = () => reject(`Error al guardar en ${storeName}: ` + (transaction.error || ''));
        transaction.onabort = () => reject(`Guardado cancelado en ${storeName}: ` + (transaction.error || ''));
        if (claveAutogenerada) {
          const verificarId = (intentos = 0) => {
            const request = store.get(item[clave]);
            request.onsuccess = () => {
              if (!request.result) {
                guardarRegistro();
                return;
              }
              if (intentos >= 4) {
                reject(`No se pudo asignar un ID único para ${storeName}.`);
                return;
              }
              item[clave] = generarIdNumericoUnico();
              verificarId(intentos + 1);
            };
            request.onerror = (event) => reject(`Error al verificar el ID de ${storeName}: ` + event.target.error);
          };
          verificarId();
        } else {
          guardarRegistro();
        }
      })
      .catch(reject);
  });

  if (storeName === 'pilotos') {
    try {
      // false = no se pudo (sin sesión/Firebase): el cambio queda solo en local.
      // Con límite: sin red, getDocs/commit quedaban colgados y el botón "Guardando..." no se liberaba.
      // Al vencer el límite cae al catch (queda sync pendiente; el dato ya está en IndexedDB).
      const enNube = await conLimiteNube(() => sincronizarCambioPilotoEnNube({ guardado: item }), `pilotos/${item.id}`);
      if (!enNube) marcarSyncPendiente();
    } catch (e) {
      console.warn('Firebase sync warning [pilotos]:', e);
      marcarSyncPendiente();
    }
    return result;
  }

  // Clave del documento en Firestore: todos los stores usan el 'id'.
  const claveDoc = String(item.id);

  // Sync cloud: solo si Firebase activo Y store sincronizable (A-4). No bloqueante.
  const rt = runtime();
  if (rt.useFirebase && esStoreSincronizable(storeName)) {
    try {
      await conLimiteNube(() => rt.setDoc(rt.doc(rt.dbFirebase, storeName, claveDoc), limpiarObjetoParaFirebase(item)), `${storeName}/${claveDoc}`);
      anotarCambioParaAviso(storeName); // S5C: avisa a los demás equipos (debounce)
    } catch (e) {
      console.warn(`Firebase sync warning [${storeName}]:`, e);
      marcarSyncPendiente();
    }
  } else if (!rt.useFirebase && esStoreSincronizable(storeName)) {
    // Sin conexión a la nube: el cambio queda local y debe subirse en la próxima sync.
    marcarSyncPendiente();
  }

  return result;
}

// ---------------- GET TODOS ----------------
export async function getTodos(storeName, opciones = {}) {
  const cache = () => estado()._cache;
  const cloudChecked = () => estado()._cloudChecked;

  if (cache()[storeName] && cache()[storeName].length > 0) {
    return cache()[storeName];
  }

  const abrirTransaccion = globalThis.abrirTransaccionDefensiva || (() => null);
  const dataLocal = await new Promise((resolve, reject) => {
    (typeof globalThis !== 'undefined' ? globalThis.openDB() : Promise.reject('no openDB'))
      .then((db) => {
        const transaction = abrirTransaccion(db, storeName, 'readonly');
        if (!transaction) { resolve([]); return; }
        const store = transaction.objectStore(storeName);
        const request = store.getAll();
        request.onsuccess = (event) => {
          cache()[storeName] = event.target.result;
          resolve(event.target.result);
        };
        request.onerror = (event) => reject(`Error al leer de ${storeName}: ` + event.target.error);
      })
      .catch(reject);
  });

  const rt = runtime();
  // Las reglas de Firestore exigen sesion para LEER. Sin ella, esta lectura
  // falla con "Missing or insufficient permissions" y, peor, marca la coleccion
  // como ya consultada (`cloudChecked`), por lo que no volveria a intentar la nube.
  const haySesion = !!(rt.auth && rt.auth.currentUser);
  if (dataLocal.length === 0 && !opciones.soloLocal && rt.useFirebase && rt.dbFirebase &&
      typeof rt.getDocs === 'function' && typeof rt.collection === 'function' &&
      haySesion && !cloudChecked()[storeName]) {
    cloudChecked()[storeName] = true;
    try {
      console.log(`Colección '${storeName}' vacía en IndexedDB. Forzando lectura directa desde Firestore...`);
      const querySnapshot = await rt.getDocs(rt.collection(rt.dbFirebase, storeName));
      const dataNube = storeName === 'pilotos'
        ? pilotosDesdeSnapshot(querySnapshot)
        : [];
      if (storeName !== 'pilotos') {
        querySnapshot.forEach((docSnap) => {
          const item = docSnap.data();
          item.id = Number(docSnap.id) || docSnap.id;
          dataNube.push(item);
        });
      }
      if (storeName === 'pilotos') {
        await guardarPilotosLocales(dataNube);
      } else {
        cache()[storeName] = dataNube;
      }
      if (dataNube.length > 0 && storeName !== 'pilotos') {
        try {
          const db = await globalThis.openDB();
          const transaction = abrirTransaccion(db, storeName, 'readwrite');
          const store = transaction ? transaction.objectStore(storeName) : null;
          if (store) for (const item of dataNube) store.put(item);
        } catch (e) {
          console.warn(`No se pudo guardar en IndexedDB la colección '${storeName}':`, e);
        }
      }
      console.log(`Colección '${storeName}' cargada desde Firestore: ${dataNube.length} registros.`);
      return dataNube;
    } catch (e) {
      console.warn(`Error al leer '${storeName}' desde Firestore:`, e);
    }
  }

  return dataLocal;
}

// ---------------- ELIMINAR ----------------
export async function eliminar(storeName, id) {
  const cache = () => estado()._cache;
  const claveBorrado = typeof id === 'string' && id.trim() !== '' && Number.isFinite(Number(id))
    ? Number(id)
    : id;
  await new Promise((resolve, reject) => {
    (typeof globalThis !== 'undefined' ? globalThis.openDB() : Promise.reject('no openDB'))
      .then((db) => {
        const transaction = (globalThis.abrirTransaccionDefensiva || (() => null))(db, storeName, 'readwrite');
        if (!transaction) { reject(`Object store '${storeName}' no disponible en IndexedDB.`); return; }
        const store = transaction.objectStore(storeName);
        // Éxito solo tras el commit de la transacción (no en request.onsuccess).
        transaction.oncomplete = () => {
          if (cache()[storeName]) {
            cache()[storeName] = cache()[storeName].filter((x) => String(x[clavePrimariaStore(storeName)]) !== String(claveBorrado));
          }
          resolve();
        };
        transaction.onerror = () => reject(`Error al eliminar en ${storeName}: ` + (transaction.error || ''));
        transaction.onabort = () => reject(`Eliminación cancelada en ${storeName}: ` + (transaction.error || ''));
        store.delete(claveBorrado);
      })
      .catch(reject);
  });

  // Sync cloud respetando lista negra (A-4).
  const rt = runtime();
  if (storeName === 'pilotos') {
    try {
      const enNube = await sincronizarCambioPilotoEnNube({ eliminadoId: id });
      if (!enNube) marcarSyncPendiente();
      else {
        // Lápida (1 escritura por piloto borrado): evita que un equipo con una copia vieja
        // lo vuelva a subir en su sync completa. Si falla, solo se avisa (no bloquea).
        try { await escribirLapida(rt, 'pilotos', id, Date.now()); }
        catch (e) { console.warn(`No se pudo escribir la lápida [pilotos/${id}]:`, e); }
      }
    } catch (e) {
      console.warn('Firebase delete sync warning [pilotos]:', e);
      marcarSyncPendiente();
    }
    return;
  }
  if (!rt.useFirebase && esStoreSincronizable(storeName)) {
    marcarSyncPendiente();
  }
  if (rt.useFirebase && esStoreSincronizable(storeName)) {
    let borradoEnNube = false;
    try {
      await conLimiteNube(() => rt.deleteDoc(rt.doc(rt.dbFirebase, storeName, String(id))), `borrar ${storeName}/${id}`);
      borradoEnNube = true;
    } catch (e) {
      console.warn(`Firebase delete sync warning [${storeName}]:`, e);
      // No se pierde el borrado: queda en cola para reintentarse en el próximo sync.
      encolarBorradoPendiente({ store: storeName, id: String(id), ts: Date.now() });
    }
    if (borradoEnNube) {
      anotarCambioParaAviso(storeName); // S5C: los demás equipos leerán la lápida
      try {
        await escribirLapida(rt, storeName, id, Date.now());
      } catch (e) {
        console.warn(`No se pudo escribir la lápida [${storeName}/${id}]:`, e);
        encolarBorradoPendiente({ store: storeName, id: String(id), ts: Date.now(), lapida: true });
      }
    }
  }
}

// ---------------- OBTENER POR ID ----------------
export async function obtenerPorId(storeName, id) {
  const cache = () => estado()._cache;
  const claveBuscada = String(id ?? '');
  if (cache()[storeName]) {
    const found = cache()[storeName].find((x) => String(x[clavePrimariaStore(storeName)]) === String(claveBuscada));
    if (found) return found;
  }

  return new Promise((resolve, reject) => {
    (typeof globalThis !== 'undefined' ? globalThis.openDB() : Promise.reject('no openDB'))
      .then((db) => {
        const transaction = (globalThis.abrirTransaccionDefensiva || (() => null))(db, storeName, 'readonly');
        if (!transaction) { resolve(null); return; }
        const store = transaction.objectStore(storeName);
        const claveLocal = typeof id === 'string' && id.trim() !== '' && Number.isFinite(Number(id))
          ? Number(id)
          : id;
        const request = store.get(claveLocal);
        request.onsuccess = (event) => resolve(event.target.result ?? null);
        request.onerror = (event) => reject(`Error al obtener de ${storeName} con id ${id}: ` + event.target.error);
      })
      .catch(reject);
  });
}

// ---------------- SYNC: Firebase → Local ----------------
export async function sincronizarFirebaseALocal(stores) {
  const rt = runtime();
  if (!rt.useFirebase || !rt.dbFirebase || typeof rt.getDocs !== 'function' || typeof rt.collection !== 'function') return 0;
  // Las reglas exigen `signedIn()` para leer. Sin sesión, TODAS las colecciones
  // fallan con "Missing or insufficient permissions": se aborta limpio.
  if (!(rt.auth && rt.auth.currentUser)) {
    console.info('[persistencia] Sin sesión activa: no se descargan datos de Firestore.');
    return 0;
  }

  let total = 0;
  const pendientesBorrado = new Set(leerBorradosPendientes().map((x) => `${x.store}__${x.id}`));
  // Snapshots ya leídos por la pasada de subida (si venimos de sincronizarLocalAFirebase).
  const snapsReutilizables = _snapshotsSync;
  for (const storeName of stores) {
    if (!esStoreSincronizable(storeName)) continue;
    try {
      let snapNube;
      if (snapsReutilizables && snapsReutilizables.has(storeName)) {
        snapNube = snapsReutilizables.get(storeName);
        if (!snapNube) continue; // lectura fallida o nube ya igual a local: no se vuelve a leer
      } else {
        snapNube = await rt.getDocs(rt.collection(rt.dbFirebase, storeName));
      }
      if (snapNube.empty) continue;

      invalidarCache(storeName);
      const locales = await getTodos(storeName, { soloLocal: true });
      const claveNativa = (item) => String(item[clavePrimariaStore(storeName)] ?? '');
      const porId = new Map(locales.map((item) => [claveNativa(item), item]));
      const desdeNube = [];

      const registrosNube = storeName === 'pilotos'
        ? pilotosDesdeSnapshot(snapNube)
        : null;
      if (storeName === 'pilotos') {
        registrosNube.forEach((item) => {
          const local = porId.get(claveNativa(item));
          // Solo se baja lo que no existe local o es ESTRICTAMENTE más nuevo en la nube
          // (antes un empate reemplazaba SIEMPRE todo el store con clear()+put de N pilotos).
          if (local && !esMasReciente(item, local)) return;
          desdeNube.push(item);
        });
      } else {
        snapNube.forEach((docSnap) => {
          const item = docSnap.data();
          item.id = Number(docSnap.id) || docSnap.id;
          // Borrado local aún no confirmado en la nube: no se resucita.
          if (pendientesBorrado.has(`${storeName}__${item.id}`)) return;
          const local = porId.get(claveNativa(item));
          // Solo se baja si no existe local o la nube es ESTRICTAMENTE más nueva.
          // En empate el local no se pisa: la subida ya lo resuelve a favor del local.
          if (local && !esMasReciente(item, local)) return;
          desdeNube.push(item);
        });
      }

      if (desdeNube.length === 0) continue;

      if (storeName === 'pilotos') {
        // Solo se escriben (put) los pilotos que bajan de la nube: sin clear() del store,
        // así una edición local concurrente no se pierde.
        await guardarPilotosDesdeNubeSinLimpiar(desdeNube);
      } else {
        const db = await globalThis.openDB();
        const transaction = (globalThis.abrirTransaccionDefensiva || (() => null))(db, storeName, 'readwrite');
        if (!transaction) continue;
        const store = transaction.objectStore(storeName);
        for (const item of desdeNube) store.put(item);

        await new Promise((resolve, reject) => {
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error || new Error('Transacción cancelada'));
        });

        const fusion = new Map(porId);
        desdeNube.forEach((item) => fusion.set(claveNativa(item), item));
        estado()._cache[storeName] = Array.from(fusion.values());
      }
      total += desdeNube.length;
      console.log(`Colección '${storeName}': ${desdeNube.length} registros descargados desde Firestore (resolución A-3).`);
    } catch (e) {
      // Antes se imprimía el error crudo, que en varios casos era un
      // "TypeError" sin mensaje y se veía como un `null` inútil. Se agrega
      // contexto para poder diagnosticar sin adivinar.
      _errorDescargaSync = true;
      const detalleError = {
        mensaje: (e && e.message) || String(e),
        codigo: e && e.code,
        nombre: e && e.name,
        conSesion: !!(rt.auth && rt.auth.currentUser)
      };
      console.warn(
        `No se pudo descargar '${storeName}' desde Firestore: ${detalleError.nombre || 'Error'}: ${detalleError.codigo || ''} ${detalleError.mensaje}`.replace(/\s+/g, ' ').trim(),
        detalleError
      );
    }
  }
  return total;
}

// ---------------- SYNC: Local → Firebase ----------------
// Promesa de la sync completa en curso: la descarga incremental (S5C) espera a
// que termine para no correr a la vez.
let _syncCompletaPromesa = null;

export async function sincronizarLocalAFirebase() {
  const p = sincronizarLocalAFirebaseImpl();
  _syncCompletaPromesa = p;
  try {
    return await p;
  } finally {
    if (_syncCompletaPromesa === p) _syncCompletaPromesa = null;
  }
}

async function sincronizarLocalAFirebaseImpl() {
  const rt = runtime();
  if (!rt.useFirebase || !rt.dbFirebase) {
    if (typeof window !== 'undefined') {
      window.firebaseSyncResult = { status: 'error', message: 'Firebase no está conectado.', count: 0 };
    }
    return;
  }

  let stores;
  try {
    stores = await obtenerNombresColeccionesLocales();
    console.log('Colecciones locales detectadas en IndexedDB:', stores);
  } catch (e) {
    console.warn('No se pudieron obtener las colecciones locales, usando lista por defecto:', e);
    stores = ['categorias', 'circuitos', 'staff', 'competencias', 'gastos', 'conceptos', 'usuarios', 'rendiciones'];
  }

  // Reintenta primero los borrados que no llegaron a la nube (antes de subir).
  try {
    await reintentarBorradosPendientes();
  } catch (e) {
    console.warn('No se pudieron reintentar los borrados pendientes:', e);
  }

  let total = 0;
  let fallos = 0;
  let lapidas = null; // Map `${store}__${id}` -> ts; se carga una sola vez por sync.
  const detalle = [];
  // Una sync con lecturas/escrituras de pilotos fallidas no cuenta como "OK" (throttle).
  let incompleto = false;
  const marcaPendienteAlInicio = leerMarcaSyncPendiente();
  // Snapshots de esta pasada: la bajada (sincronizarFirebaseALocal) los reutiliza.
  const snapshots = new Map();
  // S5C: store -> ms del updatedAt máximo en la nube (0 = colección vacía). Sale de
  // los docs YA leídos en esta sync: no cuesta lecturas extra.
  const maxUpdatedPorStore = new Map();
  _snapshotsSync = snapshots;
  _errorDescargaSync = false;
  _syncAbortadaPorRed = false;

  for (const storeName of stores) {
    if (!esStoreSincronizable(storeName)) {
      detalle.push(`${storeName}: omitido (solo local, lista negra A-4)`);
      continue;
    }

    let snapshot = null;
    if (storeName === 'pilotos') {
      invalidarCache(storeName);
      const dataLocal = await getTodos(storeName, { soloLocal: true });
      try {
        // Las lápidas se leen una sola vez por sync (las reutilizan los demás stores).
        if (lapidas === null) lapidas = await cargarLapidas(rt);
        // FUSIÓN con la nube (antes: "subir todo y borrar el resto"). Ver
        // sincronizarPilotosFusionados: no pisa pilotos de otros equipos.
        const res = await sincronizarPilotosFusionados(dataLocal, { lapidas });
        if (!res.ok) {
          // Sin escritura: si se leyó la nube, la bajada reutiliza ese snapshot.
          if (res.snapshot) snapshots.set('pilotos', res.snapshot);
          else incompleto = true;
          detalle.push(dataLocal.length === 0
            ? 'pilotos: IndexedDB vacío; se conservó la colección de Firestore'
            : 'pilotos: no se pudo sincronizar');
          continue;
        }
        // La bajada reutiliza el snapshot leído: aplica en local lo que solo estaba en la nube.
        snapshots.set('pilotos', res.snapshot);
        total += res.escrituras;
        detalle.push(`pilotos: fusionados con la nube (${res.lotes} lote(s), ${res.escrituras} escritura(s)` +
          `${res.eliminadosLocal ? `, ${res.eliminadosLocal} locales descartados por lápida/importación` : ''})`);
      } catch (e) {
        incompleto = true;
        console.warn("No se pudo sincronizar la colección 'pilotos' empaquetada:", e);
        detalle.push('pilotos: error al sincronizar los lotes');
      }
      continue;
    }
    try {
      snapshot = await rt.getDocs(rt.collection(rt.dbFirebase, storeName));
      snapshots.set(storeName, snapshot);
    } catch (e) {
      incompleto = true;
      snapshots.set(storeName, null); // no reintentar la lectura en la bajada
      console.warn(`No se pudo verificar la colección '${storeName}' en Firestore:`, e);
      continue;
    }

    const nubePorId = new Map();
    // Doc ID nativo por store: todos usan 'id'.
    const claveDocNube = (item) => String(item[clavePrimariaStore(storeName)] ?? '');
    const claveIdNube = (docSnap, docItem) => {
      docItem.id = Number(docSnap.id) || docSnap.id;
      return claveDocNube(docItem);
    };
    let maxUpdatedMs = 0;
    snapshot.forEach((docSnap) => {
      const docItem = docSnap.data();
      nubePorId.set(claveIdNube(docSnap, docItem), docItem);
      const ms = typeof docItem.updatedAt === 'string' ? Date.parse(docItem.updatedAt) : NaN;
      if (Number.isFinite(ms) && ms > maxUpdatedMs) maxUpdatedMs = ms;
    });
    if (esStoreIncremental(storeName)) maxUpdatedPorStore.set(storeName, maxUpdatedMs);

    invalidarCache(storeName);
    const dataLocalTodos = await getTodos(storeName, { soloLocal: true });

    // Lápidas: un registro LOCAL que no existe en la nube y fue borrado en otro
    // equipo (lápida >= su última modificación) se elimina localmente en vez de
    // volver a subirse. Una lápida NUNCA borra algo que sí exista en la nube.
    if (lapidas === null) lapidas = await cargarLapidas(rt);
    const dataLocal = [];
    let eliminadosPorLapida = 0;
    for (const item of dataLocalTodos) {
      const clave = claveDocNube(item);
      if (!nubePorId.has(clave)) {
        const tsLapida = lapidas.get(`${storeName}__${clave}`);
        const tsItem = item.updatedAt ? (Date.parse(item.updatedAt) || 0) : 0;
        if (tsLapida !== undefined && tsLapida >= tsItem) {
          try {
            await borrarRegistroLocalSinNube(storeName, item[clavePrimariaStore(storeName)]);
            eliminadosPorLapida++;
          } catch (e) {
            console.warn(`No se pudo eliminar localmente ${storeName}/${clave} (lápida):`, e);
          }
          continue;
        }
      }
      dataLocal.push(item);
    }
    if (eliminadosPorLapida > 0) {
      detalle.push(`${storeName}: ${eliminadosPorLapida} registros locales eliminados por lápida (borrados en otro equipo)`);
    }

    if (nubePorId.size === 0) {
      for (const item of dataLocal) {
        try {
          await escrituraNubeEnSync(() => rt.setDoc(rt.doc(rt.dbFirebase, storeName, claveDocNube(item)), limpiarObjetoParaFirebase(item)), `sync ${storeName}`);
          total++;
        } catch (e) {
          fallos++;
          console.warn(`Error sync ${storeName}/${claveDocNube(item)}:`, e);
        }
      }
      detalle.push(`${storeName}: ${dataLocal.length} registros subidos (Firestore estaba vacía)`);
    } else {
      let subidos = 0;
      for (const item of dataLocal) {
        const nube = nubePorId.get(claveDocNube(item));
        if (!nube) {
          try {
            await escrituraNubeEnSync(() => rt.setDoc(rt.doc(rt.dbFirebase, storeName, claveDocNube(item)), limpiarObjetoParaFirebase(item)), `sync ${storeName}`);
            subidos++;
            total++;
          } catch (e) { fallos++; console.warn(`Error sync ${storeName}/${claveDocNube(item)}:`, e); }
        } else if (esMasReciente(item, nube) ||
                   (!esMasReciente(nube, item) && !contenidoIgualANube(item, nube))) {
          // Local estrictamente más nuevo, o empate de versión/fecha con contenido
          // distinto (repara divergencias). Si es idéntico NO se reescribe (cuota).
          try {
            await escrituraNubeEnSync(() => rt.setDoc(rt.doc(rt.dbFirebase, storeName, claveDocNube(item)), limpiarObjetoParaFirebase(item)), `sync ${storeName}`);
            subidos++;
            total++;
          } catch (e) { fallos++; console.warn(`Error sync ${storeName}/${claveDocNube(item)}:`, e); }
        }
      }
      detalle.push(`${storeName}: ${nubePorId.size} en nube; ${subidos} locales más recientes subidos`);
    }
  }

  if (typeof window !== 'undefined') {
    // Compatibilidad: el único consumidor (app.js, estado de Firebase) solo
    // conoce 'synced' / 'error' / 'pending'. Un 'partial' caería en la rama
    // "Sincronizando..." para siempre, así que un sync con fallos se informa
    // como 'error' (se muestra como advertencia) con parcial:true y fallos:N.
    window.firebaseSyncResult = fallos > 0
      ? { status: 'error', parcial: true, fallos, message: `Parcial: ${total} registros subidos, ${fallos} fallaron.`, count: total, detalle }
      : { status: 'synced', message: `Completado: ${total} registros subidos.`, count: total, detalle };
  }
  console.log(`Sincronización local→Firebase completada: ${total} registros subidos.`);
  console.log('Detalle de sincronización:', detalle);

  let descargados = 0;
  try {
    descargados = await sincronizarFirebaseALocal(stores);
  } finally {
    _snapshotsSync = null;
  }
  console.log(`Sincronización Firebase→local completada: ${descargados} registros descargados.`);

  // Sync completa sin fallos: se registra para el throttle de db.js y se limpia
  // la marca de pendiente (salvo que haya cambiado durante la sync o queden
  // borrados en cola).
  const sinFallos = fallos === 0 && !incompleto && !_errorDescargaSync;
  const colaPendiente = leerBorradosPendientes().length > 0;
  try {
    if (sinFallos) {
      localStorage.setItem(CLAVE_ULTIMA_SYNC_OK, String(Date.now()));
      if (colaPendiente) marcarSyncPendiente();
      else if (leerMarcaSyncPendiente() === marcaPendienteAlInicio) localStorage.removeItem(CLAVE_SYNC_PENDIENTE);
      fijarCursoresTrasSyncCompleta(maxUpdatedPorStore, lapidas);
    } else {
      marcarSyncPendiente(); // reintentar en la próxima carga aunque no pase el throttle
    }
  } catch (e) { /* localStorage no disponible: sin throttle, se sincroniza siempre */ }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('firebase-sync-complete', { detail: { total, detalle } }));
  }
}

// ============================================================
// SYNC INCREMENTAL POR AVISO (Etapa 5C)
//
// Objetivo: que un cambio hecho en un equipo llegue a los demás en segundos SIN
// releer colecciones completas (cuota gratuita: 50.000 lecturas/día).
//
//  - Escritura: tras cada guardar()/eliminar() exitoso en la nube se anota el
//    store en un buffer y, con debounce de 2,5 s, se escribe UN solo documento
//    `meta/cambios` = { ts, origen, stores: { <store>: ts } } (forma exacta que
//    exige firestore.rules).
//  - Escucha: un onSnapshot sobre ese único documento (1 lectura por aviso). Si
//    otro equipo avisa un store con ts mayor al visto, se descarga SOLO lo
//    cambiado: query where('updatedAt','>', cursor) con cursor por store.
//  - Borrados: se consulta `borrados` con where('ts','>', cursor) y se aplica la
//    lápida solo si el doc ya NO existe en la nube.
//  - La sync completa (throttle 20 min, login, carga) sigue siendo la red de
//    seguridad. Documentos SIN `updatedAt` solo llegan por la sync completa.
//  - Nunca marca 'cda_sync_pendiente' ni lanza: ante cualquier fallo, warn.
// ============================================================
const CLAVE_DISPOSITIVO_ID = 'cda_dispositivo_id';
const CLAVE_META_VISTOS = 'cda_meta_vistos';
const PREFIJO_CURSOR = 'cda_cursor_';
const CLAVE_CURSOR_BORRADOS = 'cda_cursor_borrados';
const AVISO_DEBOUNCE_MS = 2500;
const COALESCING_MS = 1500;
const SOLAPE_CURSOR_MS = 2 * 60 * 1000; // tolera relojes desfasados entre equipos
const STORES_FUERA_DEL_INCREMENTAL = new Set(['pilotos', 'usuarios', 'borrados', 'meta']);

// true si el store participa del aviso/descarga incremental.
function esStoreIncremental(storeName) {
  return typeof storeName === 'string' &&
    /^[A-Za-z0-9_]{1,60}$/.test(storeName) &&
    esStoreSincronizable(storeName) &&
    !STORES_FUERA_DEL_INCREMENTAL.has(storeName);
}

let _idDispositivoMemoria = null;
function idDispositivo() {
  try {
    const guardado = localStorage.getItem(CLAVE_DISPOSITIVO_ID);
    if (guardado && guardado.length <= 40) return guardado;
    const bytes = new Uint8Array(12);
    globalThis.crypto.getRandomValues(bytes);
    const id = 'd' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(CLAVE_DISPOSITIVO_ID, id);
    return id;
  } catch (e) {
    if (!_idDispositivoMemoria) _idDispositivoMemoria = 'm' + Math.random().toString(36).slice(2, 12);
    return _idDispositivoMemoria;
  }
}

function leerVistos() {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_META_VISTOS) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) { return {}; }
}

function guardarVistos(vistos) {
  try { localStorage.setItem(CLAVE_META_VISTOS, JSON.stringify(vistos)); } catch (e) { /* sin localStorage */ }
}

function leerCursorStore(storeName) {
  try {
    const c = localStorage.getItem(PREFIJO_CURSOR + storeName);
    return c && Number.isFinite(Date.parse(c)) ? c : null;
  } catch (e) { return null; }
}

function leerCursorBorrados() {
  try {
    const n = Number(localStorage.getItem(CLAVE_CURSOR_BORRADOS));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch (e) { return null; }
}

// Cursores tras una sync completa BIEN terminada (sin lecturas extra).
function fijarCursoresTrasSyncCompleta(maxUpdatedPorStore, lapidas) {
  try {
    const ahora = Date.now();
    for (const [storeName, maxMs] of maxUpdatedPorStore) {
      const base = maxMs > 0 ? maxMs : ahora;
      localStorage.setItem(PREFIJO_CURSOR + storeName, new Date(base - SOLAPE_CURSOR_MS).toISOString());
    }
    if (lapidas && !lapidas.fallo) {
      const base = lapidas.maxTs > 0 ? lapidas.maxTs : ahora;
      localStorage.setItem(CLAVE_CURSOR_BORRADOS, String(base - SOLAPE_CURSOR_MS));
    }
  } catch (e) { /* localStorage no disponible: sin incremental, queda la sync completa */ }
}

// ---------- Escritura del aviso (debounce) ----------
let _bufferAviso = new Map();
let _timerAviso = null;

// Anota un store tocado y (re)programa el aviso. Nunca lanza.
function anotarCambioParaAviso(storeName) {
  try {
    if (!esStoreIncremental(storeName)) return;
    _bufferAviso.set(storeName, Date.now());
    if (_timerAviso) clearTimeout(_timerAviso);
    _timerAviso = setTimeout(() => { enviarAvisoCambios(); }, AVISO_DEBOUNCE_MS);
  } catch (e) {
    console.warn('No se pudo programar el aviso de cambios:', e);
  }
}

// Escribe meta/cambios con SOLO los stores del buffer. Fallo = warn, sin reintento
// (la sync completa lo cubre).
async function enviarAvisoCambios() {
  _timerAviso = null;
  if (_bufferAviso.size === 0) return;
  const stores = Object.fromEntries(_bufferAviso);
  _bufferAviso = new Map();
  try {
    const rt = runtime();
    if (!rt.useFirebase || !rt.dbFirebase || !rt.auth?.currentUser ||
        typeof rt.setDoc !== 'function' || typeof rt.doc !== 'function') return;
    await conLimiteNube(() => rt.setDoc(rt.doc(rt.dbFirebase, 'meta', 'cambios'),
      { ts: Date.now(), origen: idDispositivo(), stores },
      { merge: true }), 'aviso de cambios');
  } catch (e) {
    console.warn('No se pudo escribir el aviso de cambios (la sync completa lo cubrirá):', e);
  }
}

// ---------- Escucha del aviso ----------
let _desuscribirCambios = null;
let _primerSnapshotCambios = true;
let _pendientesIncremental = new Map(); // store -> ts del aviso más alto
let _timerIncremental = null;
let _cadenaIncremental = Promise.resolve();
const _lapidasProcesadas = new Set();

function programarDescargaIncremental() {
  if (_timerIncremental) return; // coalescing: ventana fija desde el primer aviso
  _timerIncremental = setTimeout(() => {
    _timerIncremental = null;
    _cadenaIncremental = _cadenaIncremental
      .then(ejecutarDescargaIncremental)
      .catch((e) => console.warn('Descarga incremental con error (la sync completa lo cubrirá):', e));
  }, COALESCING_MS);
}

function manejarSnapshotCambios(snap) {
  try {
    const primero = _primerSnapshotCambios;
    _primerSnapshotCambios = false;
    const existe = snap && (typeof snap.exists === 'function' ? snap.exists() : !!snap.exists);
    if (!existe) return;
    const data = snap.data();
    if (!data || typeof data !== 'object') return;
    const stores = data.stores;
    if (!stores || typeof stores !== 'object' || Array.isArray(stores)) return;

    // Eco propio (snapshots posteriores al primero): no se descarga nada.
    const esEco = !primero && String(data.origen || '') === idDispositivo();
    const vistos = leerVistos();
    let cambioVistos = false;
    for (const [storeName, tsRaw] of Object.entries(stores)) {
      const ts = Number(tsRaw);
      if (!Number.isFinite(ts) || !esStoreIncremental(storeName)) continue;
      if (ts <= (Number(vistos[storeName]) || 0)) continue;
      if (esEco) { vistos[storeName] = ts; cambioVistos = true; continue; }
      _pendientesIncremental.set(storeName, Math.max(_pendientesIncremental.get(storeName) || 0, ts));
    }
    if (cambioVistos) guardarVistos(vistos);
    if (_pendientesIncremental.size > 0) programarDescargaIncremental();
  } catch (e) {
    console.warn('No se pudo procesar el aviso de cambios:', e);
  }
}

// Descarga SOLO lo modificado de un store desde su cursor. Devuelve
// { omitido: true } si no hay cursor, o { aplicados } con los docs puestos en local.
async function descargarIncrementalStore(rt, storeName) {
  const cursor = leerCursorStore(storeName);
  if (!cursor) return { omitido: true }; // sin sync completa previa: la cubre la sync completa
  if (typeof rt.query !== 'function' || typeof rt.where !== 'function') return { omitido: true };

  const snap = await rt.getDocs(
    rt.query(rt.collection(rt.dbFirebase, storeName), rt.where('updatedAt', '>', cursor))
  );
  const pendientesBorrado = new Set(leerBorradosPendientes().map((x) => `${x.store}__${x.id}`));
  const aDescargar = [];
  let maxMs = 0;
  const docs = [];
  snap.forEach((docSnap) => {
    const item = docSnap.data();
    item.id = Number(docSnap.id) || docSnap.id;
    docs.push(item);
  });
  for (const item of docs) {
    const ms = typeof item.updatedAt === 'string' ? Date.parse(item.updatedAt) : NaN;
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
    // Borrado local aún no confirmado en la nube: no se resucita.
    if (pendientesBorrado.has(`${storeName}__${item.id}`)) continue;
    const local = await obtenerPorId(storeName, item.id);
    // Mismas reglas que la bajada completa: solo si no existe local o la nube es
    // ESTRICTAMENTE más nueva.
    if (local && !esMasReciente(item, local)) continue;
    aDescargar.push(item);
  }

  if (aDescargar.length > 0) {
    const db = await globalThis.openDB();
    const transaction = (globalThis.abrirTransaccionDefensiva || (() => null))(db, storeName, 'readwrite');
    if (!transaction) throw new Error(`Object store '${storeName}' no disponible en IndexedDB.`);
    const store = transaction.objectStore(storeName);
    for (const item of aDescargar) store.put(item);
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error('Error al guardar en IndexedDB.'));
      transaction.onabort = () => reject(transaction.error || new Error('Transacción cancelada'));
    });
    invalidarCache(storeName);
  }

  // El cursor solo avanza (nunca retrocede) y solo tras confirmar la escritura local.
  if (maxMs > 0) {
    const nuevo = maxMs - SOLAPE_CURSOR_MS;
    if (nuevo > (Date.parse(cursor) || 0)) {
      try { localStorage.setItem(PREFIJO_CURSOR + storeName, new Date(nuevo).toISOString()); } catch (e) { /* noop */ }
    }
  }
  return { aplicados: aDescargar.length };
}

// Aplica las lápidas nuevas: borra local SOLO si el doc ya no existe en la nube.
// Devuelve los stores donde se borró algo.
async function aplicarBorradosRemotos(rt, nombresLocales) {
  const cambiados = new Set();
  const cursor = leerCursorBorrados();
  if (!cursor || typeof rt.query !== 'function' || typeof rt.where !== 'function' ||
      typeof rt.getDoc !== 'function') return cambiados;

  const snap = await rt.getDocs(
    rt.query(rt.collection(rt.dbFirebase, 'borrados'), rt.where('ts', '>', cursor))
  );
  const lapidas = [];
  snap.forEach((docSnap) => {
    const d = docSnap.data() || {};
    const ts = Number(d.ts);
    if (d.store !== undefined && d.id !== undefined && Number.isFinite(ts)) {
      lapidas.push({ store: String(d.store), id: String(d.id), ts });
    }
  });

  let maxTs = 0;
  let fallo = false;
  for (const lapida of lapidas) {
    if (lapida.ts > maxTs) maxTs = lapida.ts;
    const clave = `${lapida.store}__${lapida.id}__${lapida.ts}`;
    if (_lapidasProcesadas.has(clave)) continue; // el solape de 2 min la vuelve a traer
    if (!esStoreIncremental(lapida.store) || !nombresLocales.has(lapida.store)) continue;
    try {
      const local = await obtenerPorId(lapida.store, lapida.id);
      if (local) {
        // Nunca se borra algo que siga existiendo en la nube.
        const enNube = await rt.getDoc(rt.doc(rt.dbFirebase, lapida.store, lapida.id));
        const existe = enNube && (typeof enNube.exists === 'function' ? enNube.exists() : !!enNube.exists);
        const tsLocal = local.updatedAt ? (Date.parse(local.updatedAt) || 0) : 0;
        if (!existe && lapida.ts >= tsLocal) {
          await borrarRegistroLocalSinNube(lapida.store, local.id);
          cambiados.add(lapida.store);
        }
      }
      _lapidasProcesadas.add(clave);
    } catch (e) {
      fallo = true;
      console.warn(`No se pudo aplicar la lápida ${lapida.store}/${lapida.id}:`, e);
    }
  }

  // Si algo falló, el cursor no avanza: la lápida se reintenta en el próximo aviso.
  if (!fallo && maxTs > 0) {
    const nuevo = maxTs - SOLAPE_CURSOR_MS;
    if (nuevo > cursor) {
      try { localStorage.setItem(CLAVE_CURSOR_BORRADOS, String(nuevo)); } catch (e) { /* noop */ }
    }
  }
  return cambiados;
}

async function ejecutarDescargaIncremental() {
  // No corre a la vez que una sync completa.
  if (_syncCompletaPromesa) {
    try { await _syncCompletaPromesa; } catch (e) { /* ya se informó en la sync */ }
  }
  const lote = _pendientesIncremental;
  _pendientesIncremental = new Map();
  if (lote.size === 0) return;

  const rt = runtime();
  if (!rt.useFirebase || !rt.dbFirebase || !(rt.auth && rt.auth.currentUser) ||
      typeof rt.getDocs !== 'function' || typeof rt.collection !== 'function') return;

  let nombresLocales;
  try {
    nombresLocales = new Set(await obtenerNombresColeccionesLocales());
  } catch (e) {
    console.warn('Incremental: no se pudieron leer los stores locales:', e);
    return;
  }

  const vistos = leerVistos();
  const cambiados = new Set();
  let huboConsulta = false;
  for (const [storeName, ts] of lote) {
    if (!esStoreIncremental(storeName) || !nombresLocales.has(storeName)) continue;
    try {
      const r = await descargarIncrementalStore(rt, storeName);
      if (r.omitido) continue;
      huboConsulta = true;
      if (r.aplicados > 0) cambiados.add(storeName);
      vistos[storeName] = Math.max(Number(vistos[storeName]) || 0, ts);
    } catch (e) {
      // Sin marcar 'visto': un aviso posterior lo reintenta. Nunca marca sync pendiente.
      console.warn(`Descarga incremental de '${storeName}' fallida (la sync completa lo cubrirá):`, {
        mensaje: (e && e.message) || String(e),
        codigo: e && e.code
      });
    }
  }
  if (huboConsulta) guardarVistos(vistos);

  if (huboConsulta) {
    try {
      const borrados = await aplicarBorradosRemotos(rt, nombresLocales);
      borrados.forEach((s) => cambiados.add(s));
    } catch (e) {
      console.warn('Incremental: no se pudieron leer los borrados remotos:', e);
    }
  }

  if (cambiados.size > 0 && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('firebase-sync-complete', {
      detail: { origen: 'cambios', stores: Array.from(cambiados) }
    }));
  }
}

/**
 * Inicia la escucha de meta/cambios (idempotente: una sola suscripción por
 * página). Requiere sesión. Devuelve true si hay una suscripción activa.
 */
export function iniciarEscuchaCambios() {
  try {
    if (_desuscribirCambios) return true;
    const rt = runtime();
    if (!rt.useFirebase || !rt.dbFirebase || !(rt.auth && rt.auth.currentUser) ||
        typeof rt.onSnapshot !== 'function' || typeof rt.doc !== 'function') return false;
    _primerSnapshotCambios = true;
    const off = rt.onSnapshot(
      rt.doc(rt.dbFirebase, 'meta', 'cambios'),
      manejarSnapshotCambios,
      (err) => {
        // Típico: permission-denied al cerrar sesión. Se cancela SIN reintentar.
        console.warn('Escucha de cambios detenida:', (err && (err.code || err.message)) || err);
        detenerEscuchaCambios();
      }
    );
    _desuscribirCambios = typeof off === 'function' ? off : () => {};
    return true;
  } catch (e) {
    console.warn('No se pudo iniciar la escucha de cambios:', e);
    _desuscribirCambios = null;
    return false;
  }
}

/** Cancela la escucha de meta/cambios (si estaba activa). */
export function detenerEscuchaCambios() {
  const off = _desuscribirCambios;
  _desuscribirCambios = null;
  _pendientesIncremental = new Map();
  if (_timerIncremental) { clearTimeout(_timerIncremental); _timerIncremental = null; }
  if (typeof off === 'function') { try { off(); } catch (e) { /* noop */ } }
}

// ---------------- SUSCRIPCIÓN EN TIEMPO REAL (onSnapshot) ----------------
// Mantiene UNA suscripción activa por colección (para 'pilotos' la usa el
// Listado de Pilotos): cada cambio remoto invalida la cache y re-renderiza
// la vista activa con `firebase-sync-complete` + `listarPilotos()`.
const _suscripciones = {};
export function suscribirColeccion(storeName, coleccion = storeName) {
  const rt = runtime();
  if (typeof rt.onSnapshot !== 'function' || !rt.dbFirebase || typeof rt.collection !== 'function') return null;
  if (_suscripciones[storeName]) return _suscripciones[storeName];
  try {
    const ref = rt.collection(rt.dbFirebase, coleccion);
    _suscripciones[storeName] = rt.onSnapshot(ref, (snap) => {
      // Protección de datos locales (revisión etapa 6): un snapshot VACÍO, con escrituras
      // propias sin confirmar, o mientras hay cambios locales pendientes de subir, NO debe
      // reemplazar (clear) el store local de pilotos. La sync completa se ocupa de esos casos.
      if (storeName === 'pilotos') {
        let pendiente = false;
        try { pendiente = !!localStorage.getItem(CLAVE_SYNC_PENDIENTE); } catch (e) { /* noop */ }
        if (snap.empty || snap.metadata?.hasPendingWrites || pendiente) return;
      }
      const actualizar = storeName === 'pilotos'
        ? guardarPilotosLocales(pilotosDesdeSnapshot(snap))
        : Promise.resolve().then(() => invalidarCache(storeName));
      actualizar.then(() => {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('firebase-sync-complete', { detail: { total: snap.size, store: storeName } }));
        }
      }).catch((e) => console.warn(`No se pudo actualizar '${storeName}' desde Firestore:`, e));
    });
    return _suscripciones[storeName];
  } catch (e) {
    console.warn(`No se pudo suscribir a '${coleccion}' en tiempo real:`, e);
    return null;
  }
}

export function cancelarSuscripcion(storeName) {
  const off = _suscripciones[storeName];
  if (typeof off === 'function') { try { off(); } catch (e) { /* noop */ } }
  delete _suscripciones[storeName];
}

// ---------------- Interfaz de servicio ----------------
export const persistenceService = {
  guardar,
  getTodos,
  eliminar,
  obtenerPorId,
  invalidarCache,
  limpiarCacheCompleto,
  sincronizarLocalAFirebase,
  sincronizarFirebaseALocal,
  suscribirColeccion,
  cancelarSuscripcion,
  sincronizarPilotosConFirestore,
  sincronizarPilotosDesdeFirestore,
  reintentarBorradosPendientes,
  limpiarObjetoParaFirebase,
  iniciarEscuchaCambios,
  detenerEscuchaCambios,
};

export default persistenceService;
