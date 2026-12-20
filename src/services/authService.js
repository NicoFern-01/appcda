// src/services/authService.js
// ============================================================
// DOMINIO: Autenticacion y sesion (extraido de app.js - FASE 5).
//
// MIGRACION A FIREBASE AUTHENTICATION (email + password).
// La validacion de credenciales ya NO se hace contra hashes en IndexedDB:
// se delega en `signInWithEmailAndPassword`. Tras autenticar, se resuelve el
// PERFIL (nombre, rol, permisos) desde la coleccion `usuarios` y se guarda en
// `cda_session`, de modo que viewManager.js y permisosUtil.js sigan aplicando
// los permisos granulares exactamente igual que antes.
//
// ESTRATEGIA (degradacion segura en capas):
//   1. Firebase Auth  -> credencial valida en la nube (login multi-dispositivo).
//   2. Perfil         -> coleccion `usuarios` en Firestore (rol/nombre/permisos).
//   3. Fallback local -> si la nube no responde (CDN caido, offline, pruebas),
//      se conserva el login legacy para no dejar la app inutilizable.
//
// El runtime llega por `window.__CDA_FIREBASE_RUNTIME__` (bridge de db.js).
// app.js conserva proxies que delegan en window.__CDA_MODULES__.auth, de modo
// que los onclick/onsubmit incrustados en index.html siguen funcionando.
//
// Dependencias externas que siguen en los scripts clasicos (app.js/db.js):
//   - currentUser: ahora es `var` en app.js => accesible como globalThis.currentUser
//   - getTodos, verificarPasswordConCompatibilidad, obtenerPermisosEfectivos,
//     renderizarMenuLateral, aplicarControlDeAcceso, switchView, mostrarConfirmacion
//   - Runtime de Firestore (dbFirebase/collection/query/where/getDocs) y de Auth
//     (auth/signInWithEmailAndPassword/signOut): db.js lo expone en
//     window.__CDA_FIREBASE_RUNTIME__ (bridge aditivo).
// ============================================================

import { construirIdentidadLogin, esAdminAncla, extraerUsernameDeEmail } from './authCredentials.js';
import * as inactividad from './inactividadService.js';

/**
 * ID de documento en `usuarios`: el username en minusculas (misma clave que
 * usa userDirectoryService al escribir). Se replica aquí para no generar una
 * dependencia circular entre los dos servicios.
 */
function idDocumento(username) {
  return String(username || '').trim().toLowerCase();
}

// Devuelve un global como funcion si existe (la app legacy sigue siendo de scripts clasicos).
function lecturaGlobal(fn) {
  return typeof globalThis !== 'undefined' && typeof globalThis[fn] === 'function'
    ? globalThis[fn]
    : null;
}

/** Runtime de Firebase (Firestore + Auth) expuesto por db.js (se llena al conectar). */
function firebaseRuntime() {
  return (typeof window !== 'undefined' && window.__CDA_FIREBASE_RUNTIME__) || {};
}

/** Persiste la sesion en sessionStorage (se pierde al cerrar el navegador) bajo la clave `cda_session`. */
function guardarSesion(usuario) {
  sessionStorage.setItem('cda_session', JSON.stringify({
    id: usuario.id,
    username: usuario.username,
    nombre: usuario.nombre,
    rol: usuario.rol,
    permisos: usuario.permisos,
    // Metadatos de Firebase Auth: permiten cerrar sesion en la nube y trazar
    // el origen del login. No afectan a los permisos.
    email: usuario.email || null,
    firebaseUid: usuario.firebaseUid || null,
    origen: usuario.origen || 'local',
    loginTime: new Date().toISOString()
  }));
}


/** Traduce los codigos de error de Firebase Auth a un mensaje para la UI. */
function mensajeErrorAuth(error) {
  const code = error && error.code ? String(error.code) : '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' ||
      code === 'auth/user-not-found' || code === 'auth/invalid-email') {
    return 'Usuario o contraseña incorrectos.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Demasiados intentos. Esperá un momento e intentá de nuevo.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Sin conexión con el servidor de autenticación.';
  }
  if (code === 'auth/user-disabled') {
    return 'La cuenta está deshabilitada. Contactá al administrador.';
  }
  // Cualquier otro caso: no se filtra el detalle tecnico al usuario final.
  return 'Usuario o contraseña incorrectos.';
}

/**
 * Muestra el error de login sin bloquear la interfaz.
 * @param {HTMLElement} errorEl Contenedor del mensaje.
 * @param {string} [detalle] Código técnico (p.ej. 'auth/invalid-credential').
 *   Se muestra siempre: sin esto es imposible saber POR QUE falla el login,
 *   porque el mensaje al usuario es siempre el mismo.
 */
function mostrarErrorLogin(errorEl, detalle) {
  if (errorEl) errorEl.style.display = 'flex';
  const textoEl = document.getElementById('login-error-text');
  if (textoEl) textoEl.textContent = mensajeErrorAuth({ code: detalle }) || 'Usuario o contraseña incorrectos.';
  const detEl = document.getElementById('login-error-detail');
  if (detEl) {
    detEl.textContent = detalle || '';
    detEl.style.display = detalle ? 'block' : 'none';
  }
  const inputPass = document.getElementById('login-password');
  if (inputPass) inputPass.value = '';
}

// ---------------- Login local (A-4) - FALLBACK DEGRADADO ----------------
/**
 * Login contra el store local `usuarios` (IndexedDB).
 *
 * Se conserva EXCLUSIVAMENTE como red de seguridad para cuando Firebase no
 * esta disponible (CDN inaccesible, offline, o pruebas sin credenciales
 * reales). No es la via principal de autenticacion.
 */
export async function intentarLoginLocal(usernameInput, passwordInput) {
  try {
    const getTodos = lecturaGlobal('getTodos');
    const verificar = lecturaGlobal('verificarPasswordConCompatibilidad');
    if (!getTodos || !verificar) return false;

    const usuarios = await getTodos('usuarios');
    const match = usuarios.find((u) =>
      String(u.username).toLowerCase() === String(usernameInput).trim().toLowerCase() &&
      u.activo !== false
    );
    if (!match) return false;

    const valida = await verificar(passwordInput, match.passwordHash);
    if (!valida) return false;

    // ---------- LÍMITE DE CONFIANZA DEL FALLBACK LOCAL ----------
    // Este camino valida contra IndexedDB, que es un almacen LOCAL y modificable.
    // Por eso NO se concede `admin` desde acá cuando Firebase Auth esta
    // disponible: un perfil local con rol admin otorgaria control total sin
    // pasar por la nube.
    // El rol local se respeta SOLO si Firebase Auth no esta disponible (modo
    // degradado real: CDN caido / sin conexion), que es su unico proposito.
    const rt = firebaseRuntime();
    const firebaseDisponible = !!(rt.auth && typeof rt.signInWithEmailAndPassword === 'function');
    let rolEfectivo = match.rol || 'viewer';
    if (firebaseDisponible && rolEfectivo === 'admin') {
      console.warn('[authService] Login local degradado: se ignora el rol admin local ' +
        'porque Firebase Auth esta disponible (el rol real viene de Firestore).');
      rolEfectivo = 'viewer';
    }

    const usuario = {
      id: Number(match.id) || match.id,
      username: match.username,
      nombre: match.nombre || 'Usuario',
      rol: rolEfectivo,
      permisos: (match.permisos && typeof match.permisos === 'object')
        ? JSON.parse(JSON.stringify(match.permisos))
        : null,
      activo: true,
      origen: 'local'
    };
    guardarSesion(usuario);
    globalThis.currentUser = usuario;
    iniciarSesion(usuario);
    return true;
  } catch (e) {
    console.warn('[authService] Fallover local de login no disponible:', e);
    return false;
  }
}

/**
 * Resuelve el perfil (nombre, rol, permisos) de un usuario ya autenticado en
 * Firebase Auth. Busca en la coleccion `usuarios` por `username` y, como
 * respaldo, por `email`. Si no hay documento, devuelve null y el llamador
 * aplica un perfil minimo con rol `viewer` (nunca permisos elevados).
 */
async function resolverPerfilEnFirestore(username, email) {
  const rt = firebaseRuntime();
  if (!rt.dbFirebase || typeof rt.collection !== 'function' ||
      typeof rt.query !== 'function' || typeof rt.where !== 'function' ||
      typeof rt.getDocs !== 'function') {
    return null;
  }

  const ref = rt.collection(rt.dbFirebase, 'usuarios');

  // Se consulta POR ID de documento (que es el username en minusculas) en vez de
  // por una query `where(...)`: el ID es la clave canonica del perfil y una query
  // puede ser rechazada por las reglas de seguridad. La query queda solo como
  // respaldo para perfiles cuyo ID difiere del username.
  const porId = async (valorDoc) => {
    const id = idDocumento(valorDoc);
    if (!id) return null;
    try {
      const snap = await rt.getDoc(rt.doc(rt.dbFirebase, 'usuarios', id));
      if (snap && typeof snap.exists === 'function' && snap.exists()) {
        return normalizarPerfil(snap.data(), id);
      }
    } catch (e) {
      console.warn('[authService] No se pudo leer el perfil por ID "' + id + '":', e && e.code);
    }
    return null;
  };

  const porQuery = async (campo, valor) => {
    try {
      const q = rt.query(ref, rt.where(campo, '==', valor), rt.where('activo', '==', true));
      const snap = await rt.getDocs(q);
      if (snap && !snap.empty) {
        return normalizarPerfil(snap.docs[0].data(), snap.docs[0].id);
      }
    } catch (e) {
      console.warn('[authService] No se pudo leer el perfil por ' + campo + ':', e && e.code);
    }
    return null;
  };

  return (await porId(username)) ||
         (await porQuery('email', email)) ||
         (await porId(email));
}

/** Normaliza un documento de `usuarios` al formato interno de sesión. */
function normalizarPerfil(data, docId) {
  if (!data) return null;
  return {
    id: docId,
    username: data.username || docId,
    nombre: data.nombre || data.username || docId,
    rol: data.rol || 'viewer',
    permisos: (data.permisos && typeof data.permisos === 'object')
      ? JSON.parse(JSON.stringify(data.permisos))
      : null,
    activo: true
  };
}

// ---------------- Iniciar sesion ----------------
export function iniciarSesion(usuario) {
  document.getElementById('login-screen').style.display = 'none';
  const appMain = document.getElementById('app-main');
  appMain.style.display = 'flex';

  document.getElementById('sidebar-user-name').textContent = usuario.nombre;
  document.getElementById('sidebar-avatar').textContent = usuario.nombre.charAt(0).toUpperCase();

  const rolesNombres = { admin: 'Administrador', editor: 'Editor', viewer: 'Visualizador', supervisor: 'Supervisor' };
  document.getElementById('sidebar-user-role').textContent = rolesNombres[usuario.rol] || usuario.rol;

  const obtenerPermisosEfectivos = lecturaGlobal('obtenerPermisosEfectivos');
  if (obtenerPermisosEfectivos) {
    usuario.permisos = obtenerPermisosEfectivos(usuario);
  }

  try {
    try { localStorage.removeItem('cda_session'); } catch (e) { /* sesion vieja: ignorar */ }
    const sesion = JSON.parse(sessionStorage.getItem('cda_session') || 'null');
    if (sesion) {
      sesion.permisos = usuario.permisos;
      sessionStorage.setItem('cda_session', JSON.stringify(sesion));
    }
  } catch (e) {
    console.warn('No se pudo actualizar la sesion con los permisos:', e);
  }

  const renderizarMenuLateral = lecturaGlobal('renderizarMenuLateral');
  if (renderizarMenuLateral) renderizarMenuLateral(usuario);

  const aplicarControlDeAcceso = lecturaGlobal('aplicarControlDeAcceso');
  if (aplicarControlDeAcceso) aplicarControlDeAcceso(usuario.rol);

  const switchView = lecturaGlobal('switchView');
  const params = new URLSearchParams(window.location.search);
  const vistaSolicitada = params.get('vista');
  const vistaInicial = vistaSolicitada === 'designaciones-personal' &&
    typeof window.verificarPermiso === 'function' &&
    window.verificarPermiso(usuario, 'designaciones-personal', 'ver')
    ? 'designaciones-personal'
    : 'dashboard';
  if (switchView) switchView(vistaInicial);

  // Cierre por inactividad (30 min): arranca con la sesion, tanto en login como al restaurar.
  inactividad.iniciar(cerrarPorInactividad);
}

/**
 * Tras un login exitoso, asegura que la sincronización local <-> Firestore
 * arranque. Las reglas exigen `signedIn()` para leer, así que en el arranque
 * (sin sesión) se omite a propósito. Es idempotente: solo corre una vez.
 */
function _sincronizarTrasLogin(rt) {
  try {
    // Al iniciar sesion, las colecciones que se marqueron como "ya consultadas"
    // en un intento sin sesion deben volver a estar disponibles: si no, la app
    // sigue mostrando listas vacias aunque ahora haya permisos.
    if (typeof globalThis.invalidarCache === 'function') globalThis.invalidarCache();
    if (rt && typeof rt.sincronizarAhora === 'function') {
      rt.sincronizarAhora();
    }
  } catch (e) {
    console.warn('[authService] No se pudo disparar la sincronización post-login:', e);
  }
}

/**
 * Crea el documento de perfil de una cuenta administradora ancla si no existe.
 *
 * Es la pieza que desbloquea la app: sin documento de perfil el rol se resuelve
 * como `viewer`, y sin admin las reglas de Firestore no permiten crear ningún
 * documento. Las cuentas de `ADMINS_ANCLA` están autorizadas en las reglas
 * justamente para poder crear su propio perfil.
 *
 * @returns {Promise<object|null>} el perfil creado, o null si no se pudo.
 */
async function _asegurarPerfilAdminAncla(rt, username, email) {
  if (!rt || !rt.dbFirebase || typeof rt.setDoc !== 'function' || typeof rt.doc !== 'function') {
    return null;
  }
  const id = idDocumento(username);
  if (!id) return null;
  try {
    const doc = {
      username: id,
      nombre: 'Administrador',
      rol: 'admin',
      activo: true,
      email,
      permisos: null,
      actualizadoEn: new Date().toISOString()
    };
    await rt.setDoc(rt.doc(rt.dbFirebase, 'usuarios', id), doc, { merge: true });
    console.log('[authService] Perfil de administrador ancla creado en Firestore.');
    return normalizarPerfil(doc, id);
  } catch (e) {
    console.error('[authService] No se pudo crear el perfil del administrador ancla:', {
      codigo: e && e.code,
      mensaje: e && e.message,
      id
    });
    return null;
  }
}

// ---------------- Revalidación de sesión ----------------
/**
 * Comprueba que la sesión guardada en localStorage siga siendo válida según
 * Firebase Auth, y devuelve el perfil ACTUALIZADO (rol, nombre, permisos).
 *
 * Motivo: la sesión local guarda el rol en el momento del login. Si un admin
 * cambió ese rol después, la app seguía mostrando los permisos viejos, y al
 * recargar ni siquiera exigía volver a iniciar sesión.
 *
 * @returns {Promise<{valido:boolean, usuario?:object, motivo?:string}>}
 */
export async function revalidarSesion() {
  const rt = firebaseRuntime();
  if (!rt.auth) return { valido: true, usuario: null };

  // Sin Firebase disponible (offline / CDN caído): no se invalida nada.
  const firebaseUser = rt.auth.currentUser;
  if (!firebaseUser) {
    return { valido: false, motivo: 'sin-sesion-firebase' };
  }

  const email = firebaseUser.email || '';
  const username = extraerUsernameDeEmail(email) || String(email).split('@')[0];

  let perfil = await resolverPerfilEnFirestore(username, email);
  if (!perfil && esAdminAncla(email)) {
    perfil = await _asegurarPerfilAdminAncla(rt, username, email);
  }

  const usuario = {
    id: perfil ? perfil.id : (firebaseUser.uid || username),
    username: perfil ? perfil.username : username,
    nombre: perfil ? perfil.nombre : username,
    rol: perfil ? perfil.rol : (esAdminAncla(email) ? 'admin' : 'viewer'),
    permisos: perfil ? perfil.permisos : null,
    activo: true,
    email,
    firebaseUid: firebaseUser.uid || null,
    origen: 'revalidado'
  };

  // Se persiste el rol real: la próxima carga ya arranca con el dato correcto.
  try {
    guardarSesion(usuario);
  } catch (e) {
    console.warn('[authService] No se pudo actualizar la sesión revalidada:', e);
  }

  return { valido: true, usuario };
}

// ---------------- Migracion de cuentas locales a Firebase Auth ----------------
/**
 * Rescate de usuarios que existen SOLO en IndexedDB (creados antes de migrar
 * a Firebase Auth). Sin esto quedan bloqueados: Firebase rechaza su login y,
 * al no tener cuenta en la nube, tampoco pueden volver a registrarse.
 *
 * Flujo:
 *   1. Busca el usuario local por username y valida la contraseña contra su hash.
 *   2. Si es correcta, crea la cuenta en Firebase Auth (app secundaria, para no
 *      expulsar al admin que está operando) y escribe su perfil en Firestore.
 *   3. Inicia sesión.
 *
 * @returns {Promise<boolean>} true si el usuario pudo migrarse e iniciar sesión.
 */
async function intentarMigrarCuentaLocal(email, username, password, rt, errorEl) {
  const getTodos = lecturaGlobal('getTodos');
  const verificar = lecturaGlobal('verificarPasswordConCompatibilidad');
  if (!getTodos || !verificar) return false;

  let local = null;
  try {
    const usuarios = await getTodos('usuarios');
    local = usuarios.find((u) =>
      String(u.username || '').toLowerCase() === String(username).toLowerCase() &&
      u.activo !== false
    );
  } catch (e) {
    console.warn('[authService] No se pudo leer el store local de usuarios:', e);
    return false;
  }
  if (!local) return false;

  // La contraseña debe ser la REAL del usuario: es la que se usará para crear
  // la cuenta en Firebase. No se migra a ciegas.
  let valida = false;
  try {
    valida = await verificar(password, local.passwordHash);
  } catch (e) {
    console.warn('[authService] No se pudo verificar el hash local:', e);
    return false;
  }
  if (!valida) return false;

  // La cuenta ya podría existir en Auth con otra contraseña (p. ej. creada
  // después). En ese caso NO se pisa: se avisa para que un admin la gestione.
  if (typeof rt.crearUsuarioEnAppSecundaria === 'function') {
    try {
      await rt.crearUsuarioEnAppSecundaria(email, password);
      console.info('[authService] Cuenta migrada a Firebase Auth:', email);
    } catch (e) {
      if (e && (e.code === 'auth/email-already-in-use' ||
                e.code === 'auth/username-already-exists')) {
        console.warn('[authService] La cuenta ya existe en Firebase con otra contraseña. ' +
          'Ingresá con la contraseña de Firebase o pedí al admin que la reinicie.');
        return false;
      }
      console.warn('[authService] No se pudo crear la cuenta en Firebase Auth:', e && e.code);
      return false;
    }
  }

  // Sesión local coherente con el perfil migrado.
  const perfil = await resolverPerfilEnFirestore(username, email);

  // Si el usuario migrado aun no tiene documento en Firestore, se crea con los
  // datos que ya tenia en IndexedDB. Sin esto entra como 'viewer' y pierde sus
  // permisos, que es el sintoma clasico de la migracion.
  if (!perfil && typeof rt.dbFirebase === 'object' && typeof rt.setDoc === 'function') {
    try {
      await rt.setDoc(rt.doc(rt.dbFirebase, 'usuarios', String(username).trim().toLowerCase()), {
        username: String(username).trim().toLowerCase(),
        nombre: local.nombre || username,
        rol: local.rol || 'viewer',
        activo: true,
        email,
        permisos: (local.permisos && typeof local.permisos === 'object')
          ? JSON.parse(JSON.stringify(local.permisos))
          : null,
        actualizadoEn: new Date().toISOString()
      });
      console.info('[authService] Perfil de "' + username + '" creado en Firestore durante la migración.');
    } catch (e) {
      console.warn('[authService] No se pudo escribir el perfil en Firestore:',
        e && e.code, e && e.message);
    }
  }
  const usuario = {
    id: local.id || username,
    username: (perfil && perfil.username) || local.username,
    nombre: (perfil && perfil.nombre) || local.nombre || username,
    rol: (perfil && perfil.rol) || local.rol || 'viewer',
    permisos: (perfil && perfil.permisos) ||
      (local.permisos && typeof local.permisos === 'object'
        ? JSON.parse(JSON.stringify(local.permisos))
        : null),
    activo: true,
    email,
    firebaseUid: null,
    origen: 'migrado-local'
  };

  guardarSesion(usuario);
  console.log('LOGIN EXITOSO (migrado a Firebase Auth) | rol:', usuario.rol);
  globalThis.currentUser = usuario;
  iniciarSesion(usuario);
  _sincronizarTrasLogin(rt);
  return true;
}

// ---------------- Login principal: Firebase Auth + perfil ----------------
export async function handleLogin(event) {
  event.preventDefault();
  
  // PRIMER PASO: Limpiar config Firebase cacheada con authDomain invalido.
  // Esto previene errors silenciosos como auth/invalid-api-key que suceden cuando
  // localStorage tiene un cache viejo con authDomain = hostname de GitHub Pages.
  // Sin esto, el login falla sin mostrar ningun error visible al usuario.
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const crude = window.localStorage.getItem('firebase_config');
      if (crude) {
        let config = null;
        try { config = JSON.parse(crude); } catch (e) {}
        if (config && config.authDomain && config.authDomain.includes('github.io')) {
          console.warn('[authService] Removiendo firebase_config cacheado con authDomain GitHub Pages');
          try { window.localStorage.removeItem('firebase_config'); } catch (e) {}
        }
      }
    }
  } catch (e) {
    console.warn('[authService] Error al limpiar config Firebase cacheada:', e);
  }
  
  const usernameInput = document.getElementById('login-username').value.trim();
  const passwordInput = document.getElementById('login-password').value;
  const errorEl = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-submit-btn');

  if (errorEl) errorEl.style.display = 'none';
  if (!usernameInput || !passwordInput) {
    mostrarErrorLogin(errorEl);
    return;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Verificando...';
  }

  const identidad = construirIdentidadLogin(usernameInput);
  const rt = firebaseRuntime();
  const authListo = !!(rt.auth && typeof rt.signInWithEmailAndPassword === 'function');

  // Diagnóstico: deja ver EXACTAMENTE qué email se está usando contra Firebase.
  // Si el usuario escribió "admin" y aquí no dice admin@controlcda.com, el
  // problema es de mapeo, no de contraseña.
  console.log('[authService] Intentando login',
    '| Firebase Auth disponible:', authListo,
    '| proyecto:', rt.dbFirebase ? 'conectado' : 'sin conectar');

  try {
    // ---------- CAPA 1: Firebase Authentication ----------
    if (authListo) {
      const cred = await rt.signInWithEmailAndPassword(rt.auth, identidad.email, passwordInput);
      const firebaseUser = cred && cred.user ? cred.user : null;
      const email = (firebaseUser && firebaseUser.email) ? firebaseUser.email : identidad.email;
      const uid = (firebaseUser && firebaseUser.uid) ? firebaseUser.uid : null;

      // ---------- CAPA 2: perfil y rol desde Firestore ----------
      let perfil = await resolverPerfilEnFirestore(identidad.username, email);

      // ---------- PERFIL ANCLA: rompe el deadlock de arranque ----------
      // Si la cuenta es administradora ancla y aun NO tiene documento de perfil,
      // se lo crea con rol admin. Sin esto, la app quedaba inutilizable: el rol
      // se lee del documento, y sin documento nadie era admin; a su vez, las
      // reglas exigian un admin existente para crear documentos. Deadlock total.
      if (!perfil && esAdminAncla(email)) {
        perfil = await _asegurarPerfilAdminAncla(rt, identidad.username, email);
      }

      // Si la autenticación fue correcta pero NO hay perfil en Firestore, el rol
      // caería a 'viewer' en silencio y el usuario perdería sus permisos sin
      // saber por qué. Se avisa en consola para que el admin registre el perfil.
      if (!perfil) {
        console.warn('[authService] El usuario "' + identidad.username +
          '" se autenticó pero NO tiene perfil en la colección `usuarios` de Firestore. ' +
          'Se asigna rol viewer. Un administrador debe crearlo desde Configuración > Usuarios.');
      }
      const usuario = {
        id: perfil ? (Number(perfil.id) || perfil.id) : (uid || identidad.username),
        username: perfil ? perfil.username : identidad.username,
        nombre: perfil ? perfil.nombre : identidad.username,
        rol: perfil ? perfil.rol : 'viewer',
        permisos: perfil ? perfil.permisos : null,
        activo: true,
        email,
        firebaseUid: uid,
        origen: 'firebase-auth'
      };

      guardarSesion(usuario);
      console.log('LOGIN EXITOSO (Firebase Auth) | rol:', usuario.rol);
      globalThis.currentUser = usuario;
      iniciarSesion(usuario);
      // La sincronizacion se difiere hasta tener sesion (las reglas exigen
      // `signedIn()` para leer). Si en el arranque no habia sesion, aqui se
      // dispara la primera carga de datos desde Firestore.
      _sincronizarTrasLogin(rt);
      return;
    }

    // Firebase Auth no esta disponible (SDK no cargo): degradamos de forma
    // explicita, sin romper la app.
    console.warn('[authService] Firebase Auth no disponible; se usa login local degradado.');

    // ---------- CAPA 3: fallback local ----------
    if (await intentarLoginLocal(usernameInput, passwordInput)) return;

    mostrarErrorLogin(errorEl);
  } catch (error) {
    const code = error && error.code ? String(error.code) : '';
    const esErrorDeCredencial =
      code === 'auth/invalid-credential' || code === 'auth/wrong-password' ||
      code === 'auth/user-not-found' || code === 'auth/invalid-email' ||
      code === 'auth/user-disabled';

    // Un rechazo de credenciales es un caso NORMAL del formulario de login, no
    // una falla de la app: se registra como advertencia para no inundar la consola.
    if (esErrorDeCredencial) {
      console.warn('[authService] Firebase Auth rechazó las credenciales:', code);

      // ---------- MIGRACION: rescate de cuentas locales ----------
      // Los usuarios creados ANTES de migrar a Firebase Auth solo existen en
      // IndexedDB (con su passwordHash) y NO tienen cuenta en Firebase. Para ellos
      // Firebase responde 'invalid-credential' SIEMPRE, y sin este rescate quedan
      // bloqueados para siempre (no pueden ni entrar ni re-crearse el mismo nombre).
      //
      // Se valida contra el hash local; si es correcto, se MIGRA la cuenta a
      // Firebase Auth usando la contraseña que el usuario acaba de escribir, y se
      // inicia sesión. A partir de ese login ya usa la vía nube normalmente.
      if (code !== 'auth/user-disabled') {
        const migrado = await intentarMigrarCuentaLocal(
          identidad.email, identidad.username, passwordInput, rt, errorEl
        );
        if (migrado) return;
      }

      mostrarErrorLogin(errorEl, code);
      return;
    }

    console.error('ERROR DE AUTENTICACION:', code, error && error.message);

    // Fallo de infraestructura/red: aqui si se degrada al login local para que
    // la app siga utilizable sin conectividad.
    if (await intentarLoginLocal(usernameInput, passwordInput)) return;

    console.warn('[authService] Login local no disponible:', mensajeErrorAuth(error));
    mostrarErrorLogin(errorEl);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> Ingresar';
    }
  }
}

// ---------------- Logout ----------------
export async function handleLogout() {
  const mostrarConfirmacion = lecturaGlobal('mostrarConfirmacion');
  const confirmado = mostrarConfirmacion
    ? await mostrarConfirmacion('Cerrar sesión', '¿Deseas cerrar la sesión?', 'question')
    : true;
  if (!confirmado) return;
  await cerrarSesion();
}

/** Cierra la sesion por inactividad (sin confirmacion) y avisa al usuario. */
export async function cerrarPorInactividad() {
  await cerrarSesion();
  const mostrarToast = lecturaGlobal('mostrarToast');
  if (mostrarToast) mostrarToast('Tu sesión se cerró por inactividad (30 min)', 'warning');
}

/** Logica de cierre compartida (sin confirmacion): Firebase Auth + limpieza local + pantalla de login. */
async function cerrarSesion() {
  inactividad.detener();

  // Cierre de sesion en Firebase Auth (ademas de limpiar la sesion local).
  try {
    const rt = firebaseRuntime();
    if (rt.auth && typeof rt.signOut === 'function') {
      await rt.signOut(rt.auth);
      console.log('Sesion de Firebase Auth cerrada.');
    }
  } catch (e) {
    // Nunca bloquear el logout local por un fallo de red al cerrar en la nube.
    console.warn('[authService] No se pudo cerrar la sesion en Firebase Auth:', e);
  }

  sessionStorage.removeItem('cda_session');
  try { localStorage.removeItem('cda_session'); } catch (e) { /* ignorar */ }
  globalThis.currentUser = null;
  document.getElementById('app-main').style.display = 'none';
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('form-login').reset();
  document.getElementById('login-error').style.display = 'none';
}

// ---------------- Interfaz de servicio ----------------
export const authService = {
  handleLogin,
  intentarLoginLocal,
  iniciarSesion,
  handleLogout,
  cerrarPorInactividad,
  revalidarSesion,
  getUsuarioActual() {
    return typeof globalThis !== 'undefined' ? (globalThis.currentUser ?? null) : null;
  },
  async login(username, password) {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('login-username', username);
    setVal('login-password', password);
    const form = document.getElementById('form-login');
    if (form && form.requestSubmit) { form.requestSubmit(); return true; }
    await handleLogin({ preventDefault: () => {}, target: form || null });
    return true;
  },
  logout: handleLogout
};

export default authService;
