// db.js - Gestión de Base de Datos Local con IndexedDB e integración con Firebase

const DB_NAME = 'ControlAutomovilismoDB';
// V11: bump de seguridad. En V10 la base pudo abrirse con una build que no materializó el
// store 'tiposMovimiento'; como ya se estaba en la versión objetivo, onupgradeneeded no se
// volvía a disparar y el store faltaba físicamente (NotFoundError en db.transaction). Al subir
// a V11 el navegador se ve OBLIGADO a ejecutar la migración y a crear la tabla faltante.
// V12: agrega el store 'configuracionGlobal' (documento único de ajustes de la app, p.ej. el
// enlace CSV de Google Sheets del módulo Calendario). La creación con .contains() es idempotente.
// V13: agrega el store 'penalidades' (planilla de sanciones a pilotos del módulo Pilotos).
// Los PDFs adjuntos NO viven acá: se guardan en el store existente 'adjuntos' referenciados
// con penalidadId (mismo patrón que detalleGastoId de la Carga Detallada).
// V14: agrega el store 'tiposSancion' (catálogo EDITABLE de tipos de sanción de la planilla
// de Penalidades), sembrado con los 5 valores por defecto en migrarTiposSancionV14().
// V15: agrega el store 'pilotos' (Listado de Pilotos). El DNI es la clave primaria
// (keyPath 'dni', SIN autoIncrement): evita duplicados en local y espeja el doc ID
// `/pilotos/{dni}` de Firestore.
// V16: REPARACIÓN DEFINITIVA del store 'pilotos'. Mismo caso que V11: una build
// pudo desplegar el gatillo de importación (IndexedDB + Firestore) en navegadores
// cuya base quedó en V15 pero SIN el object store materializado (esquema a medio
// camino), por eso el import lanzaba "El store local 'pilotos' no está disponible".
// Al subir a V16 el navegador ejecuta OBLIGATORIAMENTE esta actualización y el
// guard con .contains() garantiza la creación física del store /pilotos/{dni}.
// V17: agrega el store 'autorizaciones' (submódulo del grupo Pilotos, debajo de
// Penalidades): autorizaciones a pilotos con nombre, apellido, categoría y un
// enlace opcional a Drive/archivo ("Ver Archivos", mismo patrón que competencias).
// keyPath 'id' con autoIncrement, igual que 'penalidades'. Se importa además desde XLS.
// V18: REPARACIÓN DEFINITIVA del store 'autorizaciones'. Mismo caso que V11 y V16:
// un navegador pudo abrir la base en V17 (p. ej. tras recargar la app desplegada)
// y el store 'autorizaciones' quedó SIN materializar físicamente, por lo que el
// guardado manual fallaba con "Object store 'autorizaciones' no disponible en
// IndexedDB". Al subir a V18 el navegador ejecuta OBLIGATORIAMENTE esta
// actualización (oldVersion 17 < 18) y el guard con .contains() garantiza la
// creación física del store /autorizaciones/{id}.
// V21: stores separados para designaciones de staff y destinatarios de correo.
// V22: store 'comparativasAav' (submódulo "Funcion control AAV"): historial de comparativas
// en formato compacto (keyPath 'id' string, SIN autoIncrement).
const DB_VERSION = 22;

let dbInstance = null;

// ==================== CACHÉ EN MEMORIA ====================
// Evita leer IndexedDB/Firebase en cada cambio de vista.
// Se invalida solo cuando se escriben/eliminan datos.
const _cache = {};

// Rastrea qué colecciones ya se intentaron leer desde la nube (Firestore)
// para evitar lecturas repetidas innecesarias cuando ambas fuentes están vacías.
const _cloudChecked = {};

// FASE 6: estado de caché COMPARTIDO con src/services/persistenceService.js
// (mismo objeto en ambos lados → la cache nunca se desincroniza).
if (typeof window !== 'undefined') {
    window.__CDA_DB_STATE__ = { _cache, _cloudChecked };
}

// ==================== INTEGRACIÓN CON FIREBASE ====================
let dbFirebase = null;
let useFirebase = false;

// ============================================================
// CONFIGURACIÓN DE FIREBASE (FASE 3 - centralizada).
// El objeto hardcodeado DEFAULT_FIREBASE_CONFIG fue ELIMINADO.
// La nueva fuente de verdad es el módulo ES `src/services/firebaseConfig.js`,
// que lee las variables de entorno (.env) vía import.meta.env.VITE_FIREBASE_*.
// `main.js` (módulo ES) lo inyecta como `window.__CDA_FIREBASE_CONFIG__`
// ANTES de DOMContentLoaded, es decir, antes de que db.js arranque Firebase,
// para que `obtenerConfigFirebase()` siempre tenga una base disponible.
// ============================================================

// AUTH_DOMAIN CANONICO de Firebase.
// Ya NO se reemplaza por el hostname del hosting: Firebase Auth rechaza la
// configuracion con `auth/invalid-api-key` cuando authDomain no coincide con un
// dominio autorizado en la consola del proyecto. El hostname del sitio
// (p.ej. nicofern-01.github.io) debe estar REGISTRADO como dominio autorizado
// en Firebase Console, pero no sustituye al authDomain canonico.
const AUTH_DOMAIN_CANONICO = 'controlcda-e5f97.firebaseapp.com';

// Limpia una config de Firebase cacheada en localStorage que este corrupta o
// que contenga un authDomain invalido (p.ej. el hostname de GitHub Pages).
// Sin esto, el error `auth/invalid-api-key` persistiria entre recargas aunque el
// codigo ya este corregido, obligando al usuario a limpiar la cache a mano.
function sanearConfigFirebaseLocal() {
    const CLAVE = 'firebase_config';
    try {
        const crudo = localStorage.getItem(CLAVE);
        if (!crudo) return;

        let config = null;
        try {
            config = JSON.parse(crudo);
        } catch (e) {
            console.warn('[firebase] Config cacheada ilegible; se descarta.');
            localStorage.removeItem(CLAVE);
            return;
        }

        if (!config || typeof config !== 'object' || !config.apiKey || !config.projectId) {
            console.warn('[firebase] Config cacheada incompleta; se descarta.');
            localStorage.removeItem(CLAVE);
            return;
        }

        // Seguridad: una config cacheada nunca puede apuntar a OTRO proyecto de
        // Firebase que el de la app (redirigiría auth y datos a un backend ajeno).
        const base = (typeof window !== 'undefined' && window.__CDA_FIREBASE_CONFIG__) || null;
        if (base && base.projectId && config.projectId !== base.projectId) {
            console.warn('[firebase] Config cacheada de otro proyecto ("' + String(config.projectId).slice(0, 40) +
                '"); se descarta.');
            localStorage.removeItem(CLAVE);
            return;
        }

        if (config.authDomain && config.authDomain !== AUTH_DOMAIN_CANONICO) {
            console.warn('[firebase] authDomain cacheado invalido ("' + config.authDomain +
                '"); se descarta para forzar el canonico.');
            localStorage.removeItem(CLAVE);
        }
    } catch (e) {
        console.warn('[firebase] No se pudo sanear la config local:', e);
    }
}

// Obtiene la configuración completa de Firebase.
// El authDomain SIEMPRE es el canonico de Firebase: nunca el hostname del hosting.
function obtenerConfigFirebase() {
    sanearConfigFirebaseLocal();

    const configStr = localStorage.getItem('firebase_config');
    let config;
    
    if (configStr) {
        try {
            config = JSON.parse(configStr);
        } catch (err) {
            console.warn('Configuración Firebase inválida en localStorage, usando configuración por defecto.', err);
            config = { ...(typeof window !== 'undefined' && window.__CDA_FIREBASE_CONFIG__) || {} };
        }
    } else {
        config = { ...(typeof window !== 'undefined' && window.__CDA_FIREBASE_CONFIG__) || {} };
    }
    
    // authDomain canonico: se impone sobre cualquier valor previo o dinamico.
    // Si viene el hostname de GitHub Pages (config vieja o cacheada), se corrige.
    if (!config.authDomain || config.authDomain.includes('github.io')) {
        config.authDomain = AUTH_DOMAIN_CANONICO;
    }

    // Diagnostico explicito: un `auth/invalid-api-key` se debe casi siempre a una
    // configuracion incompleta o a un authDomain que no es el canonico.
    if (!config.apiKey) {
        console.error('[firebase] ERROR: falta apiKey en la configuracion. ' +
            'Verificar window.__CDA_FIREBASE_CONFIG__ (src/main.js) y el bundle publicado.');
    } else {
        console.info('[firebase] Config activa | projectId: ' + (config.projectId || '?') +
            ' | authDomain: ' + config.authDomain +
            ' | origen: ' + (config.authDomain === AUTH_DOMAIN_CANONICO ? 'canonico' : 'PERSONALIZADO') +
            ' | apiKey: ' + String(config.apiKey).slice(0, 6) + '...' +
            ' | host: ' + (typeof window !== 'undefined' ? window.location.hostname : '?'));
    }

    // Guardar la configuración ajustada para futuras cargas
    localStorage.setItem('firebase_config', JSON.stringify(config));

    return config;
}

// Variables de módulos de Firebase
let initializeApp, initializeFirestore, getFirestore, collection, doc, setDoc, getDocs, getDoc, deleteDoc, onSnapshot, writeBatch, query, where;
let getStorage, refStorage, uploadBytes, getDownloadURL, deleteObject;
let storageFirebase = null;
let persistentLocalCache, persistentMultipleTabManager;

// Variables de módulo de Firebase Auth
let setPersistenceAuth, browserSessionPersistence, inMemoryPersistence;
let getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut, createUserWithEmailAndPassword;
let updatePasswordAuth, reauthenticateWithCredentialAuth, EmailAuthProviderAuth;
let getDocsFromServer = null;
let deleteApp = null;
let authFirebase = null;
let firebaseConfigActiva = null;

// ==================== ALTA DE USUARIOS SIN ROBAR LA SESIÓN ====================
// `createUserWithEmailAndPassword()`sobre el Auth principal INICIA SESIÓN con
// la cuenta recien creada, expulsando al administrador que esta operando. Eso
// rompe a continuacion: el setDoc del perfil se ejecuta con los permisos del
// usuario nuevo (que no es admin) y las reglas de Firestore lo rechazan.
//
// Solucion: crear la cuenta en una APP SECUNDARIA de Firebase (mismo proyecto,
// instancia de Auth independiente). La sesion principal del admin nunca se toca.
const APP_SECUNDARIA_NOMBRE = 'cda-alta-usuarios';
let authSecundario = null;

async function crearUsuarioEnAppSecundaria(email, password) {
    if (!initializeApp || !getAuth || !createUserWithEmailAndPassword) {
        throw new Error('El SDK de Firebase Auth no esta disponible.');
    }
    if (!authSecundario) {
        const app = initializeApp(firebaseConfigActiva, APP_SECUNDARIA_NOMBRE);
        authSecundario = getAuth(app);
        // Solo sirve para crear usuarios: no debe persistir nada en el equipo.
        try {
            if (setPersistenceAuth && inMemoryPersistence) {
                await setPersistenceAuth(authSecundario, inMemoryPersistence);
            }
        } catch (e) {
            console.warn('No se pudo fijar la persistencia del Auth secundario:', e && e.code);
        }
    }
    return createUserWithEmailAndPassword(authSecundario, email, password);
}

// ==================== CREDENCIALES POR DEFECTO DEL ADMIN ====================
// Usuario administrador inicial. Se crea de forma silenciosa (sin alert) cuando
// el store `usuarios` está vacío.
//
// SEGURIDAD: NO existe ninguna contraseña fija en el código. Se eliminó la
// credencial que antes estaba hardcodeada, porque al vivir en un archivo público
// (db.js se copia tal cual a dist/) era legible por cualquiera y, combinado con
// `esAdminAncla()` (que concede admin por email sin consultar el perfil),
// entregaba acceso total a un atacante que solo abriera el repositorio.
//
// La contraseña del admin LOCAL ahora se genera en runtime con
// `crypto.getRandomValues()` (CSPRNG del navegador), hasheada con salt aleatorio
// y mostrada una unica vez por consola. No se persiste en claro en ningun sitio.
//
// En PRODUCCIÓN el admin se autentica contra Firebase Auth (ver authService.js):
// la cuenta real ya esta creada y autorizada en la nube, y su hash local nunca se
// usa. Este store local es unicamente el bootstrap/fallback offline.
const ADMIN_POR_DEFECTO = Object.freeze({
    username: 'admin'
});

// Alfabeto sin caracteres ambiguos (0/O, 1/l/I) para evitar confusiones al
// transcribir una contraseña mostrada por consola.
const ALFABETO_SEED_SEGURO = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/**
 * Genera una contraseña criptográficamente segura usando la CSPRNG nativa.
 * Rechaza números inseguros y usa rechazo por sesgo para distribución uniforme.
 *
 * @param {number} longitud Número de caracteres (mínimo 20).
 * @returns {string} Contraseña aleatoria.
 */
function generarPasswordSeguro(longitud = 24) {
    const n = Math.max(20, longitud);
    // Rechazo por sesgo: se descarta el ultimo sector incompleto del rango 0..255
    // para que ningun caracter tenga mas probabilidad que otro.
    const limite = Math.floor(256 / ALFABETO_SEED_SEGURO.length) * ALFABETO_SEED_SEGURO.length;
    const simbolos = '!@#$%&*?-_';
    let salida = '';

    while (salida.length < n) {
        const buffer = new Uint8Array(Math.max(16, n));
        crypto.getRandomValues(buffer);
        for (let i = 0; i < buffer.length && salida.length < n; i++) {
            if (buffer[i] < limite) {
                salida += ALFABETO_SEED_SEGURO[buffer[i] % ALFABETO_SEED_SEGURO.length];
            }
        }
    }

    // Garantizar al menos un simbolo en una posicion fija (no al final) para
    // cumplir la composicion tipica de contrasenas, sin anadir ambiguedad.
    const posSimbolo = 1 + Math.floor(Math.random() * (n - 2));
    return salida.slice(0, posSimbolo) + simbolos[Math.floor(Math.random() * simbolos.length)] + salida.slice(posSimbolo);
}

// ==================== HASH DE CONTRASEÑAS SEGURO (Web Crypto API) ====================
// Usa SHA-256 con salt aleatorio. No almacena la contraseña en texto plano.
async function hashPassword(password) {
    const encoder = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const saltHex = Array.from(salt).map(b => b.toString(16).padStart(2, '0')).join('');
    
    // Combinar salt + password
    const data = encoder.encode(saltHex + password);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    
    return `sha256$${saltHex}$${hashHex}`;
}

// Verificar contraseña contra un hash almacenado
async function verificarPassword(password, storedHash) {
    if (!storedHash) return false;
    
    // Soporte para hashes antiguos (formato 'hash_...') - migración
    if (storedHash.startsWith('hash_')) {
        // Hash antiguo no seguro - comparar y marcar para migración
        const oldHash = hashPasswordLegacy(password);
        return oldHash === storedHash;
    }
    
    // Formato nuevo: sha256$salt$hash
    const parts = storedHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'sha256') return false;
    
    const saltHex = parts[1];
    const expectedHash = parts[2];
    
    const encoder = new TextEncoder();
    const data = encoder.encode(saltHex + password);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    
    return hashHex === expectedHash;
}

// Hash legacy (solo para migración de datos existentes)
function hashPasswordLegacy(password) {
    let hash = 0;
    for (let i = 0; i < password.length; i++) {
        const char = password.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash;
    }
    return 'hash_' + Math.abs(hash).toString(16) + '_' + password.length;
}

async function inicializarFirebase() {
    // Cargar configuración dinámicamente (ajusta authDomain según entorno)
    const config = obtenerConfigFirebase();

    try {
        // Cargamos módulos oficiales de Firebase v10 desde gstatic CDN para ES Modules
        const appMod = await import('https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js');
        const fsMod = await import('https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js');
        const storageMod = await import('https://www.gstatic.com/firebasejs/10.8.0/firebase-storage.js');
        const authMod = await import('https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js');

        initializeApp = appMod.initializeApp;
        initializeFirestore = fsMod.initializeFirestore;
        getFirestore = fsMod.getFirestore;
        collection = fsMod.collection;
        doc = fsMod.doc;
        setDoc = fsMod.setDoc;
        getDocs = fsMod.getDocs;
        getDoc = fsMod.getDoc;
        deleteDoc = fsMod.deleteDoc;
        onSnapshot = fsMod.onSnapshot;
        writeBatch = fsMod.writeBatch;
        query = fsMod.query;
        where = fsMod.where;
        persistentLocalCache = fsMod.persistentLocalCache;
        persistentMultipleTabManager = fsMod.persistentMultipleTabManager;
        getDocsFromServer = fsMod.getDocsFromServer;
        getStorage = storageMod.getStorage;
        refStorage = storageMod.ref;
        uploadBytes = storageMod.uploadBytes;
        getDownloadURL = storageMod.getDownloadURL;
        deleteObject = storageMod.deleteObject;

        // Asignar funciones de Firebase Auth
        getAuth = authMod.getAuth;
        signInWithEmailAndPassword = authMod.signInWithEmailAndPassword;
        onAuthStateChanged = authMod.onAuthStateChanged;
        signOut = authMod.signOut;
        createUserWithEmailAndPassword = authMod.createUserWithEmailAndPassword;
        updatePasswordAuth = authMod.updatePassword;
        reauthenticateWithCredentialAuth = authMod.reauthenticateWithCredential;
        EmailAuthProviderAuth = authMod.EmailAuthProvider;

        const app = initializeApp(config);
        firebaseConfigActiva = config;
        storageFirebase = getStorage(app);
        authFirebase = getAuth(app);
        // Seguridad: la sesion de Firebase Auth no debe sobrevivir al cierre del navegador.
        try {
            setPersistenceAuth = authMod.setPersistence;
            browserSessionPersistence = authMod.browserSessionPersistence;
            inMemoryPersistence = authMod.inMemoryPersistence;
            await setPersistenceAuth(authFirebase, browserSessionPersistence);
        } catch (e) {
            console.warn('No se pudo fijar la persistencia de sesion de Firebase Auth:', e && e.code);
        }
        if (initializeFirestore) {
            const firestoreOptions = {
                experimentalAutoDetectLongPolling: true // Crucial para saltarse bloqueos de red en hosting públicos como GitHub Pages.
            };
            if (typeof persistentLocalCache === 'function' && typeof persistentMultipleTabManager === 'function') {
                firestoreOptions.localCache = persistentLocalCache({
                    tabManager: persistentMultipleTabManager()
                });
            } else {
                console.warn('Persistencia multi-pestaña de Firestore no disponible; se usará caché en memoria.');
            }
            dbFirebase = initializeFirestore(app, firestoreOptions);
            console.log('Firestore inicializado con experimentalAutoDetectLongPolling.');
        } else {
            dbFirebase = getFirestore(app);
        }

        if (!dbFirebase) {
            throw new Error('No se pudo inicializar Firestore.');
        }

        useFirebase = true;
        console.log('Sincronización con Firebase Firestore activa.');

        // Exponer authFirebase globalmente para que app.js pueda usarlo
        if (typeof window !== 'undefined') {
            window.authFirebase = authFirebase;
            window.signInWithEmailAndPassword = signInWithEmailAndPassword;
            window.onAuthStateChanged = onAuthStateChanged;
            window.signOut = signOut;

            // FASE 5: bridge Firestore (Runtime) para el dominio de autenticación.
            // authService (ES module) no puede leer los `let` de db.js; se los
            // exponemos aquí de forma aditiva y aislada en un namespace.
            window.__CDA_FIREBASE_RUNTIME__ = {
                dbFirebase,
                collection,
                doc,
                setDoc,
                getDocs,
                // Lectura SIN caché: imprescindible para el listado de usuarios.
                // Con la caché de Firestore activada, un documento borrado
                // seguía apareciendo en pantalla (dato obsoleto local).
                getDocsFromServer,
                getDoc,
                deleteDoc,
                onSnapshot,
                query,
                where,
                writeBatch,
                // MIGRACIÓN A FIREBASE AUTHENTICATION: authService.js (ES module)
                // no puede leer los `let` de db.js, así que el SDK de Auth
                // se expone aquí dentro del mismo bridge aditivo.
                auth: authFirebase,
                getAuth,
                signInWithEmailAndPassword,
                onAuthStateChanged,
                signOut,
                createUserWithEmailAndPassword,
                // Cambio de la PROPIA contraseña (requiere re-autenticación).
                updatePassword: updatePasswordAuth,
                reauthenticateWithCredential: reauthenticateWithCredentialAuth,
                EmailAuthProvider: EmailAuthProviderAuth,
                // Alta de cuentas en una app secundaria: NO cierra la sesion del
                // administrador que esta creando al usuario.
                crearUsuarioEnAppSecundaria,
                // Disparar la sincronizacion manualmente (tras un login exitoso,
                // cuando en el arranque no habia sesion y se omitio).
                // Quien la invoca (login explícito) fuerza la sync: ignora el throttle.
                sincronizarAhora: (opciones) => _dispararSincronizacion({ ...(opciones || {}), forzar: true })
                    .finally(() => _iniciarEscuchaCambios()), // S5C: idempotente
                get useFirebase() { return useFirebase; }
            };
        }

        // ==================== ESPERA DE SESIÓN ANTES DE SINCRONIZAR ====================
        // Las reglas de Firestore exigen `signedIn()` para LEER cualquier
        // colección. Antes esta sincronización arrancaba en el `init`, sin
        // sesión, y por eso cada lectura fallaba con
        // "Missing or insufficient permissions" y la consola se llenaba de
        // errores al abrir la app.
        //
        // Se espera a que Firebase Auth resuelva si hay usuario: si lo hay,
        // sincroniza; si no, NO se intenta leer nada (el login de la app se
        // ocupa de dispararla después). Así el arranque queda limpio y la nube
        // sigue cerrada para visitantes sin sesión.
        // ARRANQUE NO BLOQUEANTE: la sync corre en segundo plano. app.js espera
        // esta promesa (window.__CDA_SYNC_INICIAL__) solo para encadenar los
        // datos por defecto y las migraciones DESPUÉS de la bajada inicial.
        _promesaSyncInicial = _sincronizarCuandoHaySesion(authFirebase, onAuthStateChanged)
            .catch((e) => console.warn('[db] Sync inicial en segundo plano con error:', e));
        if (typeof window !== 'undefined') window.__CDA_SYNC_INICIAL__ = _promesaSyncInicial;

        return true;
    } catch (e) {
        console.error('Error al inicializar Firebase:', e);
        useFirebase = false;
        return false;
    }
}


// ==================== SINCRONIZACIÓN CONDICIONADA A SESIÓN ====================
// Las reglas de Firestore exigen `signedIn()` para leer. Esta función espera a
// que Auth resuelva el estado de la sesión y SOLO entonces sincroniza. Sin ella,
// el arranque intentaba leer sin sesión y llenaba la consola de
// "Missing or insufficient permissions".
let _promesaSyncInicial = null;
let _syncEnCurso = null;

// Throttle y lease entre pestañas (cuota gratuita de Firestore: 50k lecturas/día).
const SYNC_THROTTLE_MS = 20 * 60 * 1000; // sin sync automática si la última OK fue hace < 20 min
const SYNC_LEASE_MS = 90 * 1000;         // otra pestaña sincronizando hace < 90 s => no sincronizar
const CLAVE_ULTIMA_SYNC_OK = 'cda_ultima_sync_ok';
const CLAVE_SYNC_PENDIENTE = 'cda_sync_pendiente';
const CLAVE_SYNC_LEASE = 'cda_sync_lease';

// true si hay algún dato en IndexedDB. Ante error devuelve false (no se throttlea).
async function _hayDatosLocales() {
    try {
        const db = await openDB();
        for (const nombre of Array.from(db.objectStoreNames)) {
            const cantidad = await new Promise((resolve, reject) => {
                const req = db.transaction(nombre, 'readonly').objectStore(nombre).count();
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            if (cantidad > 0) return true;
        }
        return false;
    } catch (e) {
        return false;
    }
}

// Decide si la sync automática se saltea por throttle. Un equipo nuevo (sin
// marca de última sync OK), una marca de pendiente o un IndexedDB vacío SIEMPRE sincronizan.
async function _debeSaltearPorThrottle() {
    try {
        if (localStorage.getItem(CLAVE_SYNC_PENDIENTE)) return false;
        const ultima = Number(localStorage.getItem(CLAVE_ULTIMA_SYNC_OK));
        if (!ultima) return false;
        const edad = Date.now() - ultima;
        if (!(edad >= 0 && edad < SYNC_THROTTLE_MS)) return false;
    } catch (e) {
        return false; // sin localStorage no hay forma de throttlear
    }
    return await _hayDatosLocales();
}

// Toma el lease entre pestañas. Devuelve false si otra pestaña lo tomó hace < 90 s.
function _tomarLeaseSync() {
    try {
        const previo = Number(localStorage.getItem(CLAVE_SYNC_LEASE));
        if (previo && Date.now() - previo >= 0 && Date.now() - previo < SYNC_LEASE_MS) return false;
        localStorage.setItem(CLAVE_SYNC_LEASE, String(Date.now()));
    } catch (e) { /* localStorage no disponible: se sincroniza sin lease */ }
    return true;
}

function _soltarLeaseSync() {
    try { localStorage.removeItem(CLAVE_SYNC_LEASE); } catch (e) { /* noop */ }
}

// Espera la sync inicial en segundo plano (nunca rechaza). Úsese solo para
// encadenar tareas que NO deben correr sobre datos locales a medio bajar.
// S5C: arranca la escucha de meta/cambios (idempotente, nunca lanza). Requiere
// sesión: sin ella el servicio la ignora.
function _iniciarEscuchaCambios() {
    try {
        const p = typeof window !== 'undefined' ? window.__CDA_MODULES__?.persistencia : null;
        if (p && typeof p.iniciarEscuchaCambios === 'function') p.iniciarEscuchaCambios();
    } catch (e) {
        console.warn('[db] No se pudo iniciar la escucha de cambios:', e);
    }
}

function esperarSyncInicial() {
    return Promise.resolve(_promesaSyncInicial).catch(() => {});
}

function _sincronizarCuandoHaySesion(auth, onAuthStateChanged) {
    return new Promise((resolve) => {
        if (!auth || typeof onAuthStateChanged !== 'function') {
            // Sin Auth disponible: no se toca la nube (se sigue solo local).
            console.info('[db] Firebase Auth no disponible; se omite la sincronización inicial.');
            resolve();
            return;
        }
        const unsubscribe = onAuthStateChanged(auth, (user) => {
            // Primera resolución: define si arranca la sincronización.
            if (user) {
                _dispararSincronizacion().finally(() => {
                    _iniciarEscuchaCambios(); // S5C: aviso de cambios entre equipos
                    unsubscribe();
                    resolve();
                });
            } else {
                console.info('[db] Sin sesión activa: la sincronización se hará al iniciar sesión.');
                unsubscribe();
                resolve();
            }
        });
    });
}

/**
 * Lanza la sincronización local <-> Firestore.
 *  - Una sola a la vez (si ya hay una en curso se devuelve esa misma promesa).
 *  - Sync automática: se saltea si la última OK fue hace < 20 min y no hay marca
 *    'cda_sync_pendiente'. Con { forzar: true } ignora el throttle.
 *  - Lease entre pestañas: si otra pestaña sincroniza hace < 90 s, no corre.
 * Devuelve una promesa que nunca rechaza.
 */
function _dispararSincronizacion(opciones) {
    const forzar = !!(opciones && opciones.forzar);
    if (_syncEnCurso) return _syncEnCurso;
    const promesaSync = (async () => {
        let renovador = null;
        let leaseTomado = false;
        try {
            if (!forzar && await _debeSaltearPorThrottle()) {
                console.info('[db] Sync automática omitida: la última sincronización OK fue hace menos de 20 min.');
                return;
            }
            if (!_tomarLeaseSync()) {
                console.info('[db] Sync omitida: otra pestaña la está ejecutando (lease vigente).');
                return;
            }
            leaseTomado = true;
            // El renovador tiene tope de vida (10 min): si la sync quedara colgada (p. ej. sin red),
            // el lease vence solo (90 s) y otra pestaña puede reintentar en vez de bloquearse para siempre.
            const inicioLease = Date.now();
            renovador = setInterval(() => {
                if (Date.now() - inicioLease > 10 * 60 * 1000) { clearInterval(renovador); return; }
                try { localStorage.setItem(CLAVE_SYNC_LEASE, String(Date.now())); } catch (e) { /* noop */ }
            }, 30 * 1000);
            await sincronizarLocalAFirebase();
        } catch (syncErr) {
            console.warn('[db] Sincronización con Firebase no completada:', syncErr);
        } finally {
            if (renovador) clearInterval(renovador);
            if (leaseTomado) _soltarLeaseSync();
        }
    })();
    // La marca "en curso" se limpia FUERA de la IIFE: si la sync retorna antes del
    // primer await (p. ej. lease tomado por otra pestaña), limpiarla adentro corría
    // antes de la asignación y dejaba la promesa vieja pegada para siempre.
    _syncEnCurso = promesaSync;
    promesaSync.finally(() => { if (_syncEnCurso === promesaSync) _syncEnCurso = null; });
    return promesaSync;
}

// ==================== SANEO DE CONFIGURACIÓN FIREBASE ====================
// Al cargar la página, descartar cualquier config de Firebase cacheada que
// tenga un authDomain invalido (p.ej. el hostname de GitHub Pages).
// Antes este bloque REESCRIBIA el authDomain con el hostname en cada carga,
// lo que hacia que Firebase Auth fallara con auth/invalid-api-key de forma
// permanente. Ahora solo sanea: la fuente de verdad es AUTH_DOMAIN_CANONICO.
(function sanearConfigFirebaseAlCargar() {
    try {
        const configStr = localStorage.getItem('firebase_config');
        if (!configStr) return;

        let config = null;
        try {
            config = JSON.parse(configStr);
        } catch (e) {
            console.warn('[firebase] Config cacheada ilegible al cargar; se descarta.');
            localStorage.removeItem('firebase_config');
            return;
        }

        if (config && config.authDomain && config.authDomain !== AUTH_DOMAIN_CANONICO) {
            console.warn('[firebase] authDomain cacheado invalido ("' + config.authDomain +
                '"); se descarta al cargar para usar el canonico.');
            localStorage.removeItem('firebase_config');
        }
    } catch (e) {
        console.warn('Error al sanear la configuracion Firebase:', e);
    }
})();

// Limpiar toda la caché al cargar la página para evitar datos obsoletos
limpiarCacheCompleto();

function invalidarCache(storeName) {
    delete _cache[storeName];
    delete _cloudChecked[storeName];
}

function limpiarCacheCompleto() {
    Object.keys(_cache).forEach(k => delete _cache[k]);
    Object.keys(_cloudChecked).forEach(k => delete _cloudChecked[k]);
}

function openDB() {
    return new Promise((resolve, reject) => {
        if (dbInstance) {
            return resolve(dbInstance);
        }

        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
            const db = event.target.result;

            // Tabla de Categorías
            if (!db.objectStoreNames.contains('categorias')) {
                db.createObjectStore('categorias', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Circuitos
            if (!db.objectStoreNames.contains('circuitos')) {
                db.createObjectStore('circuitos', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Staff
            if (!db.objectStoreNames.contains('staff')) {
                db.createObjectStore('staff', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Competencias (Calendario)
            if (!db.objectStoreNames.contains('competencias')) {
                db.createObjectStore('competencias', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Inscripciones de Karting (clave UUID string, sin autoIncrement)
            if (!db.objectStoreNames.contains('inscripciones')) {
                db.createObjectStore('inscripciones', { keyPath: 'id' });
            }

            // Tabla de Gastos
            if (!db.objectStoreNames.contains('gastos')) {
                db.createObjectStore('gastos', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Conceptos de Gastos
            if (!db.objectStoreNames.contains('conceptos')) {
                db.createObjectStore('conceptos', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Usuarios
            if (!db.objectStoreNames.contains('usuarios')) {
                const usuariosStore = db.createObjectStore('usuarios', { keyPath: 'id', autoIncrement: true });
                usuariosStore.createIndex('username', 'username', { unique: true });
            }

            // Tabla de Rendiciones (Carga Detallada)
            if (!db.objectStoreNames.contains('rendiciones')) {
                db.createObjectStore('rendiciones', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Detalle de Gastos (Carga Detallada)
            if (!db.objectStoreNames.contains('detalleGastos')) {
                db.createObjectStore('detalleGastos', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Adjuntos (Carga Detallada)
            if (!db.objectStoreNames.contains('adjuntos')) {
                db.createObjectStore('adjuntos', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Proveedores (Carga Detallada)
            if (!db.objectStoreNames.contains('proveedores')) {
                db.createObjectStore('proveedores', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Campeonatos (Carga Detallada)
            if (!db.objectStoreNames.contains('campeonatos')) {
                db.createObjectStore('campeonatos', { keyPath: 'id', autoIncrement: true });
            }

            // ==================== NUEVAS TABLAS DE INVENTARIO (DB_VERSION 5) ====================
            
            // Categorías de inventario (Indumentaria, Banderas, etc.)
            if (!db.objectStoreNames.contains('categoriasInventario')) {
                db.createObjectStore('categoriasInventario', { keyPath: 'id', autoIncrement: true });
            }

            // Subcategorías de inventario
            if (!db.objectStoreNames.contains('subcategoriasInventario')) {
                db.createObjectStore('subcategoriasInventario', { keyPath: 'id', autoIncrement: true });
            }

            // Talles (administrables)
            if (!db.objectStoreNames.contains('talles')) {
                db.createObjectStore('talles', { keyPath: 'id', autoIncrement: true });
            }

            // Artículos del inventario
            if (!db.objectStoreNames.contains('articulos')) {
                db.createObjectStore('articulos', { keyPath: 'id', autoIncrement: true });
            }

            // Stock por talle (solo indumentaria)
            if (!db.objectStoreNames.contains('articuloTalles')) {
                db.createObjectStore('articuloTalles', { keyPath: 'id', autoIncrement: true });
            }

            // Movimientos de inventario
            if (!db.objectStoreNames.contains('movimientosInventario')) {
                db.createObjectStore('movimientosInventario', { keyPath: 'id', autoIncrement: true });
            }

            // Entregas de indumentaria
            if (!db.objectStoreNames.contains('entregasInventario')) {
                db.createObjectStore('entregasInventario', { keyPath: 'id', autoIncrement: true });
            }

            // Detalle de entregas
            if (!db.objectStoreNames.contains('detalleEntregas')) {
                db.createObjectStore('detalleEntregas', { keyPath: 'id', autoIncrement: true });
            }

            // Imágenes de artículos
            if (!db.objectStoreNames.contains('imagenesArticulo')) {
                db.createObjectStore('imagenesArticulo', { keyPath: 'id', autoIncrement: true });
            }

            // Personal por competencia (costos laborales)
            if (!db.objectStoreNames.contains('personalCompetencia')) {
                db.createObjectStore('personalCompetencia', { keyPath: 'id', autoIncrement: true });
            }

            // Designaciones del staff por competencia, independientes del módulo de costos.
            if (!db.objectStoreNames.contains('designacionesPersonal')) {
                db.createObjectStore('designacionesPersonal', { keyPath: 'id', autoIncrement: true });
            }

            // Destinatarios persistentes de los resúmenes de designaciones.
            if (!db.objectStoreNames.contains('listaCorreosDesignaciones')) {
                db.createObjectStore('listaCorreosDesignaciones', { keyPath: 'id', autoIncrement: true });
            }

            // Tabla de Alojamientos
            if (!db.objectStoreNames.contains('alojamientos')) {
                db.createObjectStore('alojamientos', { keyPath: 'id', autoIncrement: true });
            }

            // ============ NUEVO EN DB_VERSION 9: CATÁLOGO DE UBICACIONES FÍSICAS ============
            // Ubicaciones canónicas (Depósito Central, Camión, Carrera, etc.). Reemplaza la
            // lista de sectores que históricamente vivía en localStorage ('cda_sectores').
            // Se referencia desde 'articulos.ubicaciones[].ubicacionId'.
            if (!db.objectStoreNames.contains('ubicacionesInventario')) {
                const ubicacionesStore = db.createObjectStore('ubicacionesInventario', { keyPath: 'id', autoIncrement: true });
                ubicacionesStore.createIndex('nombre', 'nombre', { unique: true });
            }

            // ============ NUEVO EN DB_VERSION 10: CATÁLOGO DE TIPOS DE MOVIMIENTO ============
            // Tipos canónicos + personalizados. Cada uno define su 'naturaleza' (semántica
            // canónica de stock) para que ajustarStockV9 nunca reciba tipos desconocidos.
            if (!db.objectStoreNames.contains('tiposMovimiento')) {
                const tiposStore = db.createObjectStore('tiposMovimiento', { keyPath: 'id', autoIncrement: true });
                tiposStore.createIndex('valor', 'valor', { unique: true });
            }

            // ============ NUEVO EN DB_VERSION 12: CONFIGURACIÓN GLOBAL DE LA APP ============
            // Documento único (id fijo 1) de ajustes de la aplicación, p.ej. el enlace CSV de
            // Google Sheets del módulo Calendario. El guard .contains() lo hace idempotente para
            // bases ya abiertas en V11 (el bump de versión dispara la migración).
            if (!db.objectStoreNames.contains('configuracionGlobal')) {
                db.createObjectStore('configuracionGlobal', { keyPath: 'id', autoIncrement: true });
            }

            // ============ NUEVO EN DB_VERSION 13: PENALIDADES A PILOTOS ============
            // Registros de sanciones (nombre, apellido, dni, nroAuto, categoria, sancion,
            // motivo). Los PDFs se persisten en 'adjuntos' con la clave foránea penalidadId.
            // Guard .contains() idempotente, igual que el resto de las creaciones.
            if (!db.objectStoreNames.contains('penalidades')) {
                db.createObjectStore('penalidades', { keyPath: 'id', autoIncrement: true });
            }

            // ============ NUEVO EN DB_VERSION 14: CATÁLOGO DE TIPOS DE SANCIÓN ============
            // Lista editable (ruedita de la planilla de Penalidades) con los tipos de
            // sanción que ofrece el datalist. El índice único en 'valor' evita duplicados
            // (la deduplicación se valida además en agregarTipoSancion()).
            if (!db.objectStoreNames.contains('tiposSancion')) {
                const tiposSancionStore = db.createObjectStore('tiposSancion', { keyPath: 'id', autoIncrement: true });
                tiposSancionStore.createIndex('valor', 'valor', { unique: true });
            }

            // ============ NUEVO EN DB_VERSION 17: AUTORIZACIONES A PILOTOS ============
            // Submódulo del grupo Pilotos (debajo de Penalidades). Campos: nombre,
            // apellido, categoria y enlaceArchivo (URL a Drive/archivo). Mismo
            // patrón de clave que 'penalidades' (keyPath 'id', autoIncrement).
            // Guard .contains() idempotente para no romper bases ya abiertas.
            if (!db.objectStoreNames.contains('autorizaciones')) {
                db.createObjectStore('autorizaciones', { keyPath: 'id', autoIncrement: true });
            }

            // ============ NUEVO EN DB_VERSION 15/16: LISTADO DE PILOTOS ============
            // keyPath 'id' (numérico, autoIncrement): cada licencia de piloto es un
            // registro independiente. NO se usa DNI como clave primaria porque una
            // misma persona puede tener múltiples licencias (diferentes categorías/
            // importes) que deben conservarse como filas separadas sin deduplicar.
            // El doc ID en Firestore es el 'id' numérico del registro.
            // El bloque V20 (más abajo) migra bases previas de keyPath 'dni' a 'id'.
            if (!db.objectStoreNames.contains('pilotos')) {
                db.createObjectStore('pilotos', { keyPath: 'id', autoIncrement: true });
            }

            // ============ DB_VERSION 11: REPARACIÓN DEFINITIVA DE ESQUEMAS INCONSISTENTES ============
            // MOTIVO DEL BUMP: en V10 la base pudo abrirse bajo una build que no materializó
            // 'tiposMovimiento'. Como ya se estaba en la versión objetivo, el evento
            // onupgradeneeded NO volvía a dispararse jamás y el store faltaba físicamente →
            // NotFoundError en db.transaction([...]) que congelaba la UI. Al subir a V11 el
            // navegador ejecuta OBLIGATORIAMENTE esta actualización (oldVersion 10 < 11) y el
            // guard con .contains() garantiza la creación física del store y su índice.
            if (event.oldVersion < 11) {
                if (!db.objectStoreNames.contains('tiposMovimiento')) {
                    try {
                        const tiposStoreV11 = db.createObjectStore('tiposMovimiento', { keyPath: 'id', autoIncrement: true });
                        tiposStoreV11.createIndex('valor', 'valor', { unique: true });
                    } catch (storeErrV11) {
                        // Si la creación fallara, la garantía la da el bloque V10 de arriba y el
                        // control defensivo de transacciones (no congelar la app). Log limpio.
                        console.warn('[db] V11: no se pudo crear el store tiposMovimiento:', storeErrV11?.message || storeErrV11);
                    }
                }
            }

            // ============ DB_VERSION 16: REPARACIÓN DEFINITIVA DE 'pilotos' ============
            // MOTIVO DEL BUMP: un navegador podía quedar en V15 con el store 'pilotos'
            // SIN materializar físicamente (despliegue del gatillo de importación a
            // medio camino). Al subir a V16 se repite la misma técnica que V11:
            // garantizar con .contains() que el store exista (keyPath 'dni', string).
            if (event.oldVersion < 16) {
                if (!db.objectStoreNames.contains('pilotos')) {
                    try {
                        db.createObjectStore('pilotos', { keyPath: 'dni' });
                    } catch (storeErrV16) {
                        console.warn('[db] V16: no se pudo crear el store pilotos:', storeErrV16?.message || storeErrV16);
                    }
                }
            }

            // ============ DB_VERSION 18: REPARACIÓN DEFINITIVA DE 'autorizaciones' ============
            // MOTIVO DEL BUMP: mismo caso que V11 (tiposMovimiento) y V16 (pilotos).
            // Un navegador pudo abrir la base en V17 sin materializar físicamente el
            // store 'autorizaciones', lo que hacía fallar el guardado manual con
            // "Object store 'autorizaciones' no disponible en IndexedDB". Al subir a
            // V18 el navegador ejecuta OBLIGATORIAMENTE esta actualización (oldVersion
            // 17 < 18) y el guard con .contains() garantiza la creación física del
            // store (keyPath 'id', autoIncrement, igual que 'penalidades').
            if (event.oldVersion < 18) {
                if (!db.objectStoreNames.contains('autorizaciones')) {
                    try {
                        db.createObjectStore('autorizaciones', { keyPath: 'id', autoIncrement: true });
                    } catch (storeErrV18) {
                        console.warn('[db] V18: no se pudo crear el store autorizaciones:', storeErrV18?.message || storeErrV18);
                    }
                }
            }

            // ============ DB_VERSION 20: MIGRACIÓN DE 'pilotos' DE keyPath 'dni' A 'id' ============
            // MOTIVO DEL BUMP: el store 'pilotos' se creó en V15/16 con keyPath 'dni',
            // lo que impedía registros duplicados por DNI. Se migra a keyPath 'id'
            // con autoIncrement para permitir múltiples licencias por piloto.
            // Se ELIMINA el store viejo (pierden datos locales previos, reimportables
            // desde el padrón XLS) y se recrea con el nuevo esquema.
            if (event.oldVersion < 20) {
                if (db.objectStoreNames.contains('pilotos')) {
                    // Respaldo sincrónico best-effort: onupgradeneeded no admite await.
                    try {
                        const tx = event.target.transaction;
                        const reqResp = tx.objectStore('pilotos').getAll();
                        reqResp.onsuccess = () => {
                            try {
                                if (reqResp.result && reqResp.result.length) {
                                    guardarRespaldoMigracionLS('V20_pilotos', { pilotos: reqResp.result });
                                    console.warn('[db] V20: respaldo de pilotos guardado en localStorage antes de recrear el store.');
                                }
                            } catch (respErr) {
                                console.warn('[db] V20: no se pudo guardar el respaldo de pilotos:', respErr?.message || respErr);
                            }
                        };
                    } catch (respErrV20) {
                        console.warn('[db] V20: no se pudo leer pilotos para respaldar:', respErrV20?.message || respErrV20);
                    }
                    try {
                        db.deleteObjectStore('pilotos');
                    } catch (delErrV20) {
                        console.warn('[db] V20: no se pudo eliminar el store pilotos viejo:', delErrV20?.message || delErrV20);
                    }
                }
                if (!db.objectStoreNames.contains('pilotos')) {
                    try {
                        db.createObjectStore('pilotos', { keyPath: 'id', autoIncrement: true });
                    } catch (storeErrV20) {
                        console.warn('[db] V20: no se pudo crear el store pilotos con keyPath id:', storeErrV20?.message || storeErrV20);
                    }
                }
            }

            // ============ DB_VERSION 22: COMPARATIVAS AAV ============
            if (!db.objectStoreNames.contains('comparativasAav')) {
                db.createObjectStore('comparativasAav', { keyPath: 'id' });
            }
        };

        // Otra pestaña abierta con una versión vieja bloquea la actualización del esquema:
        // sin este aviso el open() quedaba colgado sin resolver ni rechazar.
        request.onblocked = () => {
            console.warn('[db] Actualización de la base bloqueada por otra pestaña abierta de la app. Cerrá las demás pestañas y recargá.');
            if (typeof window !== 'undefined' && typeof window.mostrarToast === 'function') {
                try { window.mostrarToast('Hay otra pestaña de la app abierta con una versión anterior. Cerrala para terminar de actualizar.', 'warning'); } catch (e) { /* noop */ }
            }
        };

        request.onsuccess = (event) => {
            dbInstance = event.target.result;
            // Si otra pestaña pide subir la versión, cerrar esta conexión para no bloquearla.
            dbInstance.onversionchange = () => {
                try { dbInstance.close(); } catch (e) { /* noop */ }
                dbInstance = null;
            };
            resolve(dbInstance);
        };

        request.onerror = (event) => {
            const error = event?.target?.error;
            const message = error?.message || event?.target?.errorCode || 'Error desconocido';
            reject(`Error al abrir la base de datos: ${message}`);
        };
    });
}

// Inicializar base de datos con datos por defecto si están vacías
async function inicializarDatosPorDefecto() {
    const db = await openDB();

    // Comprobar si hay categorías
    const categorias = await getTodos('categorias');
    if (categorias.length === 0) {
        const categoriasIniciales = [
            { nombre: 'TC2000', descripcion: 'La máxima expresión tecnológica de autos de turismo.', activo: true },
            { nombre: 'Top Race V6', descripcion: 'Autos de alta potencia con carrocerías siluetas.', activo: true },
            { nombre: 'Top Race Series', descripcion: 'Categoría escuela y antesala del TRV6.', activo: true },
            { nombre: 'Fórmula Nacional', descripcion: 'Histórico semillero oficial de monoplazas.', activo: true },
            { nombre: 'Fiat Competizione', descripcion: 'Monomarca nacional', activo: true },
            { nombre: 'Argentino de Karting', descripcion: 'Rotax y Iame series', activo: true }
        ];
        for (const cat of categoriasIniciales) {
            await guardar('categorias', cat);
        }
    }

    // Comprobar si hay circuitos
    const circuitos = await getTodos('circuitos');
    if (circuitos.length === 0) {
        const circuitosIniciales = [
            { nombre: 'Autódromo Oscar y Juan Gálvez', ubicacion: 'Ciudad de Buenos Aires' },
            { nombre: 'Autódromo Oscar Cabalén', ubicacion: 'Alta Gracia, Córdoba' },
            { nombre: 'Autódromo Ciudad de Rosario', ubicacion: 'Rosario, Santa Fe' },
            { nombre: 'Circuito San Juan Villicum', ubicacion: 'San Juan' },
            { nombre: 'Autódromo Ciudad de Paraná', ubicacion: 'Paraná, Entre Ríos' },
            { nombre: 'Autódromo Parque Ciudad de Río Cuarto', ubicacion: 'Río Cuarto, Córdoba' },
            { nombre: 'Autódromo Ezequiel Crisol', ubicacion: 'Bahía Blanca, Buenos Aires' },
            { nombre: 'Autódromo Ciudad de Concordia', ubicacion: 'Concordia, Entre Ríos' },
            { nombre: 'Autódromo San Nicolás Ciudad', ubicacion: 'San Nicolás, Buenos Aires' },
            { nombre: 'Autódromo Provincia de La Pampa', ubicacion: 'Toay, La Pampa' }
        ];
        for (const circ of circuitosIniciales) {
            await guardar('circuitos', circ);
        }
    }


    // Comprobar si hay conceptos - crear por defecto
    const conceptos = await getTodos('conceptos');
    if (conceptos.length === 0) {
        const conceptosIniciales = [
            { nombre: 'Otros' },
            { nombre: 'Ambulancia / Seguro Médico' },
            { nombre: 'Banderilleros / Personal de Pista' },
            { nombre: 'Trofeos y Premiaciones' },
            { nombre: 'Viáticos / Alojamiento / Comida' },
            { nombre: 'Publicidad / Prensa' },
            { nombre: 'Servicio de Limpieza / Seguridad' },
            { nombre: 'Alquiler de Circuito' },
            { nombre: 'Administrativos / Papelería' }
        ];
        for (const conc of conceptosIniciales) {
            await guardar('conceptos', conc);
        }
    }
    // Comprobar si hay usuarios - crear admin por defecto si no existe ninguno.
    // Silencioso y determinista: la contraseña se GENERA en runtime con la CSPRNG
    // (`generarPasswordSeguro`) y se muestra una única vez por consola. Ya NO hay
    // ninguna credencial fija en el código.
    //
    // GARANTÍA DE ACCESO DEL ADMIN REAL: la condición es doble.
    //   1. Solo se crea si el store `usuarios` está completamente vacío.
    //   2. Dentro de ese caso, se vuelve a comprobar que no exista YA un documento
    //      con el username del admin. Es una salvaguarda extra: aunque el store
    //      este vacio nunca se regenera ni se SOBREESCRIBE un hash existente, con
    //      lo que el administrador real nunca pierde su contrasena.
    const usuarios = await getTodos('usuarios');
    if (usuarios.length === 0) {
        // Doble verificación defensiva: si el store fuese populado entre la
        // consulta y este punto, abortamos sin tocar nada.
        const existentes = await getTodos('usuarios');
        const adminYaExiste = existentes.some(
            (u) => String(u && u.username || '').toLowerCase() === ADMIN_POR_DEFECTO.username
        );

        if (!adminYaExiste) {
            const passwordTemporal = generarPasswordSeguro(24);
            const passwordHash = await hashPassword(passwordTemporal);
            await guardar('usuarios', {
                username: ADMIN_POR_DEFECTO.username,
                passwordHash,
                nombre: 'Administrador',
                rol: 'admin', // 'admin' | 'editor' | 'viewer'
                activo: true,
                requiereCambioPassword: true
            });
            console.warn(
                '[db] Admin local inicial creado con contraseña aleatoria de un solo uso.\n' +
                '      Usuario: admin\n' +
                `      Contraseña temporal: ${passwordTemporal}\n` +
                '      Guardala ahora: no se vuelve a mostrar. En producción se autentica\n' +
                '      contra Firebase Auth; cambiala desde Configuración > Usuarios.'
            );
        }
    }

    // ==================== DATOS POR DEFECTO DE INVENTARIO ====================
    
    // Talles por defecto
    const talles = await getTodos('talles');
    if (talles.length === 0) {
        const tallesIniciales = [
            { nombre: 'XXXS', descripcion: 'Extra Extra Extra Small' },
            { nombre: 'XXS', descripcion: 'Extra Extra Small' },
            { nombre: 'XS', descripcion: 'Extra Small' },
            { nombre: 'S', descripcion: 'Small' },
            { nombre: 'M', descripcion: 'Medium' },
            { nombre: 'L', descripcion: 'Large' },
            { nombre: 'XL', descripcion: 'Extra Large' },
            { nombre: 'XXL', descripcion: 'Extra Extra Large' },
            { nombre: 'XXXL', descripcion: 'Extra Extra Extra Large' },
            { nombre: '40', descripcion: 'Talle 40' },
            { nombre: '42', descripcion: 'Talle 42' },
            { nombre: '44', descripcion: 'Talle 44' },
            { nombre: '46', descripcion: 'Talle 46' },
            { nombre: '48', descripcion: 'Talle 48' },
            { nombre: '50', descripcion: 'Talle 50' },
            { nombre: '52', descripcion: 'Talle 52' },
            { nombre: '54', descripcion: 'Talle 54' },
            { nombre: '56', descripcion: 'Talle 56' },
            { nombre: '58', descripcion: 'Talle 58' },
            { nombre: '60', descripcion: 'Talle 60' },
            { nombre: 'Único', descripcion: 'Talle único' },
            { nombre: 'Sin Talle', descripcion: 'Sin talle asignado' }
        ];
        for (const t of tallesIniciales) {
            await guardar('talles', t);
        }
    }

    // Categorías de inventario por defecto
    const catInv = await getTodos('categoriasInventario');
    if (catInv.length === 0) {
        const categoriasInventario = [
            { nombre: 'Indumentaria', descripcion: 'Prendas y uniformes', activo: true, controlaTalles: true, tipoBien: 'bien_uso' },
            { nombre: 'Banderas', descripcion: 'Banderas y banderines', activo: true, controlaTalles: false, tipoBien: 'bien_uso' },
            { nombre: 'Equipamiento', descripcion: 'Equipamiento general', activo: true, controlaTalles: false, tipoBien: 'bien_uso' },
            { nombre: 'Herramientas', descripcion: 'Herramientas manuales y eléctricas', activo: true, controlaTalles: false, tipoBien: 'bien_uso' },
            { nombre: 'Papelería', descripcion: 'Papelería e impresos', activo: true, controlaTalles: false, tipoBien: 'consumible' },
            { nombre: 'Electrónica', descripcion: 'Dispositivos electrónicos', activo: true, controlaTalles: false, tipoBien: 'bien_uso' },
            { nombre: 'Comunicación', descripcion: 'Equipos de comunicación', activo: true, controlaTalles: false, tipoBien: 'bien_uso' },
            { nombre: 'Mobiliario', descripcion: 'Muebles y mobiliario', activo: true, controlaTalles: false, tipoBien: 'bien_uso' },
            { nombre: 'Consumibles', descripcion: 'Materiales consumibles', activo: true, controlaTalles: false, tipoBien: 'consumible' },
            { nombre: 'Repuestos', descripcion: 'Repuestos y recambios', activo: true, controlaTalles: false, tipoBien: 'consumible' },
            { nombre: 'Material Deportivo', descripcion: 'Material deportivo y pista', activo: true, controlaTalles: false, tipoBien: 'bien_uso' },
            { nombre: 'Seguridad', descripcion: 'Elementos de seguridad', activo: true, controlaTalles: false, tipoBien: 'bien_uso' },
            { nombre: 'Otros', descripcion: 'Otros artículos', activo: true, controlaTalles: false, tipoBien: 'consumible' }
        ];
        for (const c of categoriasInventario) {
            await guardar('categoriasInventario', c);
        }
    }
}

// ==================== MIGRACIÓN DEL ESQUEMA A DB_VERSION 9 ====================
// FASE 1 del refactoring de inventario (stock por ubicación):
//  1) Crea y siembra el catálogo 'ubicacionesInventario' (normaliza los sectores
//     que históricamente vivían en localStorage bajo 'cda_sectores').
//  2) Desagrega el stock de 'articulos' en 'articulos.ubicaciones[]' (fuente de
//     verdad por ubicación), manteniendo 'stockUnico' y 'articuloTalles[].stock'
//     como totales derivados para no romper las lecturas existentes.
//  3) Normaliza 'movimientosInventario' hacia los tipos semánticos canónicos
//     (ingreso, consumo, transferencia_interna, devolucion, baja) y registra
//     'ubicacionOrigen' / 'ubicacionDestino' como snapshots históricos.
// Idempotente: protegida con flag en localStorage ('cda_migracion_v9_ok') y con
// marcas por registro ('migradoV9'). Al re-guardar cada documento, la sincronización
// con Firestore (guardar -> setDoc) propaga los cambios automáticamente a la nube.
const DB_MIGRACION_V9_FLAG = 'cda_migracion_v9_ok';

// Nombres históricos con distinta grafía que representan la misma ubicación física.
const ALIASES_UBICACION = {
    'Depósito': 'Depósito Central',
    'Deposito': 'Depósito Central',
    'Oficina': 'Oficinas'
};

// Ubicaciones que se trasladan físicamente (camión, autódromo, stand).
const UBICACIONES_MOVILES = ['Camión', 'Carrera', 'Stand / Box'];

// Categorías canónicas que siempre deben existir en el catálogo (orden de prioridad).
const UBICACIONES_DEFAULT_ORDER = ['Depósito Central', 'Taller', 'Oficinas', 'Carrera', 'Stand / Box', 'Otro', 'Producción', 'Paddock', 'Camión'];

// Normaliza un nombre de ubicación aplicando el mapa de alias y limpieza básica.
function normalizarNombreUbicacionV9(nombre) {
    const limpio = String(nombre || '').trim().replace(/\s+/g, ' ');
    if (!limpio) return null;
    for (const alias of Object.keys(ALIASES_UBICACION)) {
        if (alias.toLowerCase() === limpio.toLowerCase()) {
            return ALIASES_UBICACION[alias];
        }
    }
    return limpio;
}

// Clasifica una ubicación como fija (depósito/taller/oficina) o móvil (camión/carrera/stand).
function inferirTipoUbicacionV9(nombre) {
    return UBICACIONES_MOVILES.includes(nombre) ? 'movil' : 'fija';
}

// Mapeo de tipos de movimiento legacy -> canónicos (Fase 1).
// Idempotente: los tipos que ya son canónicos se conservan tal cual.
function mapearTipoMovimientoV9(tipoLegacy, tipoBien) {
    const tipo = String(tipoLegacy || '').toLowerCase();
    const esBienUso = tipoBien === 'bien_uso';
    switch (tipo) {
        case 'ingreso':
        case 'compra':
        case 'reposicion':
        case 'inventario':
            return { tipoMovimiento: 'ingreso', esIngreso: true };
        case 'devolucion':
            return { tipoMovimiento: 'devolucion', esIngreso: true };
        case 'transferencia':
        case 'egreso':
        case 'entrega':
            return esBienUso
                ? { tipoMovimiento: 'transferencia_interna', esIngreso: false }
                : { tipoMovimiento: 'consumo', esIngreso: false };
        case 'transferencia_interna':
            return { tipoMovimiento: 'transferencia_interna', esIngreso: false };
        case 'consumo':
            return { tipoMovimiento: 'consumo', esIngreso: false };
        case 'baja':
            return { tipoMovimiento: 'baja', esIngreso: false };
        case 'perdida':
        case 'rotura':
            return { tipoMovimiento: 'baja', esIngreso: false };
        case 'ajuste':
            // Sin signo no puede inferirse si suma o resta: se conserva como legacy de transición.
            return { tipoMovimiento: 'ajuste', esIngreso: false };
        default:
            console.warn(`Migración V9: tipo de movimiento '${tipoLegacy}' sin mapeo canónico, se conserva.`);
            return { tipoMovimiento: tipoLegacy || 'consumo', esIngreso: false };
    }
}

// ============ MIGRACIÓN V10: SEED DEL CATÁLOGO DE TIPOS DE MOVIMIENTO ============
// Seed IDEMPOTENTE de los 6 tipos canónicos con su 'naturaleza' (semántica de stock que
// heredan). Los tipos personalizados que cree el Admin se agregan al mismo store y nunca
// llegan crudos a ajustarStockV9: siempre se resuelve su naturaleza canónica primero.
const SEED_TIPOS_MOVIMIENTO_V10 = [
    { valor: 'ingreso', label: 'Ingreso', naturaleza: 'ingreso' },
    { valor: 'consumo', label: 'Consumo / Salida', naturaleza: 'consumo' },
    { valor: 'transferencia_interna', label: 'Transferencia interna', naturaleza: 'transferencia_interna' },
    { valor: 'devolucion', label: 'Devolución', naturaleza: 'devolucion' },
    { valor: 'baja', label: 'Baja', naturaleza: 'baja' },
    { valor: 'ajuste', label: 'Ajuste', naturaleza: 'ajuste' }
];

async function migrarTiposMovimientoV10() {
    try {
        const existentes = await getTodos('tiposMovimiento', { soloLocal: true });
        const valoresExistentes = new Set((existentes || []).map(t => String(t.valor)));
        let agregados = 0;
        for (const seed of SEED_TIPOS_MOVIMIENTO_V10) {
            if (valoresExistentes.has(seed.valor)) continue;
            await guardar('tiposMovimiento', { ...seed, activo: true });
            agregados++;
        }
        invalidarCache('tiposMovimiento');
        if (agregados > 0) {
            console.log(`Migración V10 OK: catálogo de tipos de movimiento sembrado (${agregados} agregados, ${SEED_TIPOS_MOVIMIENTO_V10.length} canónicos garantizados).`);
        }
    } catch (e) {
        console.warn('Migración V10 no pudo completarse (se reintentará en el próximo arranque):', e);
    }
}

// ============ MIGRACIÓN V14: SEED DEL CATÁLOGO DE TIPOS DE SANCIÓN ============
// Seed IDEMPOTENTE de los 5 tipos de sanción por defecto de la planilla de Penalidades.
// El usuario puede agregar/quitar tipos desde la ruedita (#subModalTiposSancion); si el
// catálogo queda vacío, obtenerTiposSancion() en app.js vuelve a ofrecer estos valores.
const SEED_TIPOS_SANCION_V14 = ['Advertencia', 'Amonestación', 'Multa', 'Suspensión', 'Descalificación'];

async function migrarTiposSancionV14() {
    try {
        const existentes = await getTodos('tiposSancion', { soloLocal: true });
        const valoresExistentes = new Set((existentes || []).map(t => String(t.valor).toLowerCase()));
        let agregados = 0;
        for (const label of SEED_TIPOS_SANCION_V14) {
            if (valoresExistentes.has(label.toLowerCase())) continue;
            await guardar('tiposSancion', { valor: label, label, activo: true });
            agregados++;
        }
        invalidarCache('tiposSancion');
        if (agregados > 0) {
            console.log(`Migración V14 OK: catálogo de tipos de sanción sembrado (${agregados} agregados).`);
        }
    } catch (e) {
        console.warn('Migración V14 no pudo completarse (se reintentará en el próximo arranque):', e);
    }
}

// ==================== RESPALDO ANTES DE MIGRACIONES DESTRUCTIVAS ====================
const PREFIJO_RESPALDO_MIGRACION = 'cda_backup_migracion_';
const MAX_RESPALDOS_MIGRACION = 3;
const MAX_BYTES_RESPALDO_MIGRACION = 3 * 1024 * 1024;

// Guarda un respaldo en localStorage y conserva solo los más recientes.
// Nunca lanza: un fallo de respaldo (cuota, localStorage ausente) no debe
// abortar la migración.
function guardarRespaldoMigracionLS(etiqueta, datos) {
    try {
        const json = JSON.stringify(datos);
        if (json.length > MAX_BYTES_RESPALDO_MIGRACION) {
            console.warn(`[db] Respaldo '${etiqueta}' omitido: supera el tamaño máximo (${json.length} caracteres).`);
            return false;
        }
        const clave = `${PREFIJO_RESPALDO_MIGRACION}${etiqueta}_${Date.now()}`;
        // Se recortan los viejos ANTES de escribir para liberar cuota.
        podarRespaldosMigracion(MAX_RESPALDOS_MIGRACION - 1, etiqueta);
        localStorage.setItem(clave, json);
        return true;
    } catch (e) {
        console.warn(`[db] No se pudo guardar el respaldo '${etiqueta}' en localStorage (cuota u otro error). La migración continúa sin respaldo:`, e?.message || e);
        return false;
    }
}

// Deja como máximo `maximo` respaldos (los más recientes por timestamp de la clave).
// La poda es POR ETIQUETA: el respaldo de una migración no debe borrar el de otra.
function podarRespaldosMigracion(maximo, etiqueta) {
    try {
        const prefijo = etiqueta ? `${PREFIJO_RESPALDO_MIGRACION}${etiqueta}_` : PREFIJO_RESPALDO_MIGRACION;
        const claves = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(prefijo)) claves.push(k);
        }
        const ts = (k) => Number(k.slice(k.lastIndexOf('_') + 1)) || 0;
        claves.sort((a, b) => ts(b) - ts(a));
        claves.slice(Math.max(0, maximo)).forEach(k => localStorage.removeItem(k));
    } catch (e) {
        console.warn('[db] No se pudieron podar los respaldos de migración:', e?.message || e);
    }
}

async function respaldarStoresAntesDeMigrar(etiqueta, stores) {
    try {
        const respaldo = {};
        for (const nombre of stores) {
            respaldo[nombre] = await getTodos(nombre, { soloLocal: true });
        }
        guardarRespaldoMigracionLS(etiqueta, respaldo);
    } catch (e) {
        console.warn(`[db] No se pudo generar el respaldo previo a la migración '${etiqueta}'. La migración continúa:`, e?.message || e);
    }
}

// Migración idempotente: se ejecuta una sola vez tras abrir la base de datos.
async function migrarInventarioV9() {
    try {
        if (localStorage.getItem(DB_MIGRACION_V9_FLAG) === '1') return;
    } catch (e) { /* localStorage no disponible: se reintenta en cada arranque */ }

    console.group('Migración V9 (inventario por ubicación)');
    try {
        await openDB();

        // 0) Respaldo previo (best-effort) de los stores que la migración modifica.
        await respaldarStoresAntesDeMigrar('V9', ['movimientosInventario', 'articulos', 'articuloTalles', 'ubicacionesInventario']);

        // 1) Reunir todos los nombres de ubicación existentes para sembrar el catálogo.
        const [articulos, articuloTalles, movimientos] = await Promise.all([
            getTodos('articulos', { soloLocal: true }),
            getTodos('articuloTalles', { soloLocal: true }),
            getTodos('movimientosInventario', { soloLocal: true })
        ]);

        const nombresCandidatos = new Set(UBICACIONES_DEFAULT_ORDER);
        try {
            const rawSectores = localStorage.getItem('cda_sectores');
            if (rawSectores) {
                const arr = JSON.parse(rawSectores);
                if (Array.isArray(arr)) {
                    arr.forEach(n => {
                        const limpio = String(n).trim();
                        if (limpio) nombresCandidatos.add(limpio);
                    });
                }
            }
        } catch (e) { /* se usan solo los valores por defecto */ }

        articulos.forEach(a => { if (a && a.sector) nombresCandidatos.add(String(a.sector).trim()); });
        movimientos.forEach(m => {
            if (m && m.sector) nombresCandidatos.add(String(m.sector).trim());
            if (m && m.sectorDestino) nombresCandidatos.add(String(m.sectorDestino).trim());
        });

        // 2) Sembrar el catálogo 'ubicacionesInventario' (mapa nombre canónico -> id).
        const catalogoExistente = await getTodos('ubicacionesInventario', { soloLocal: true });
        const mapaNombreAI = {};
        catalogoExistente.forEach(u => {
            if (u && u.nombre) mapaNombreAI[String(u.nombre).trim()] = Number(u.id);
        });

        const nombresNormalizados = [...nombresCandidatos]
            .map(normalizarNombreUbicacionV9)
            .filter((n, i, arr) => n && arr.findIndex(x => x.toLowerCase() === n.toLowerCase()) === i)
            .sort((a, b) => {
                const ia = UBICACIONES_DEFAULT_ORDER.indexOf(a) === -1 ? Infinity : UBICACIONES_DEFAULT_ORDER.indexOf(a);
                const ib = UBICACIONES_DEFAULT_ORDER.indexOf(b) === -1 ? Infinity : UBICACIONES_DEFAULT_ORDER.indexOf(b);
                return ia - ib;
            });

        let ubicacionesCreadas = 0;
        for (const nombre of nombresNormalizados) {
            if (!mapaNombreAI[nombre]) {
                const u = { nombre, tipo: inferirTipoUbicacionV9(nombre), activo: true };
                await guardar('ubicacionesInventario', u);
                mapaNombreAI[nombre] = Number(u.id);
                ubicacionesCreadas++;
            }
        }
        // Garantía: 'Depósito Central' siempre existe como ubicación canónica.
        if (!mapaNombreAI['Depósito Central']) {
            const u = { nombre: 'Depósito Central', tipo: 'fija', activo: true };
            await guardar('ubicacionesInventario', u);
            mapaNombreAI['Depósito Central'] = Number(u.id);
            ubicacionesCreadas++;
        }

    // 3) Backfill de 'articulos.ubicaciones[]' + recalculo de totales derivados.
        let articulosMigrados = 0;
        let filasCreadas = 0;
        let tallesRecalculados = 0;
        const baseIdFila = Date.now();

        for (const art of articulos) {
            if (!art || typeof art !== 'object') continue;
            if (Array.isArray(art.ubicaciones) && art.ubicaciones.length > 0) continue; // ya migrado

            const sectorNombre = normalizarNombreUbicacionV9(art.sector) || 'Depósito Central';
            const ubicacionId = mapaNombreAI[sectorNombre];
            if (!ubicacionId) {
                console.warn(`Migración V9: artículo ${art.id} sin ubicación válida; se omite.`);
                continue;
            }

            const filas = [];
            const rowsDeTalle = art.controlaTalles
                ? articuloTalles.filter(t => Number(t.articuloId) === Number(art.id))
                : [];

            if (art.controlaTalles) {
                rowsDeTalle.forEach((row, idx) => {
                    filas.push({
                        id: baseIdFila + idx,
                        ubicacionId,
                        talleId: Number(row.talleId),
                        cantidad: Number(row.stock || 0)
                    });
                });
                if (rowsDeTalle.length === 0) {
                    filas.push({ id: baseIdFila, ubicacionId, talleId: null, cantidad: 0 });
                }
            } else {
                filas.push({ id: baseIdFila, ubicacionId, talleId: null, cantidad: Number(art.stockUnico || 0) });
            }

            art.ubicaciones = filas;
            filasCreadas += filas.length;
            articulosMigrados++;

            // Recalcular totales agregados desde la nueva fuente (retro-compatibilidad exacta).
            if (art.controlaTalles) {
                for (const row of rowsDeTalle) {
                    const nuevoStock = filas
                        .filter(f => Number(f.talleId) === Number(row.talleId))
                        .reduce((s, f) => s + Number(f.cantidad || 0), 0);
                    if (Number(row.stock || 0) !== nuevoStock) {
                        row.stock = nuevoStock;
                        await guardar('articuloTalles', row);
                        tallesRecalculados++;
                    }
                }
            } else {
                art.stockUnico = filas.reduce((s, f) => s + Number(f.cantidad || 0), 0);
            }

            await guardar('articulos', art);
        }

        // 4) Normalización semántica del histórico de movimientos.
        let movimientosMigrados = 0;
        for (const mov of movimientos) {
            if (!mov || typeof mov !== 'object') continue;
            if (mov.migradoV9 === true) continue; // ya migrado

            let art = null;
            if (mov.articuloId) {
                art = await obtenerPorId('articulos', Number(mov.articuloId));
            }
            const tipoBien = mov.tipoBien || (art && art.tipoBien) || 'consumible';

            const mapeo = mapearTipoMovimientoV9(mov.tipoMovimiento, tipoBien);
            mov.tipoMovimiento = mapeo.tipoMovimiento;
            mov.esIngreso = mapeo.esIngreso;
            if (!mov.tipoBien) mov.tipoBien = tipoBien;

            mov.ubicacionOrigen = normalizarNombreUbicacionV9(mov.sector) || normalizarNombreUbicacionV9(art && art.sector) || 'Depósito Central';
            if (mov.sectorDestino) {
                mov.ubicacionDestino = normalizarNombreUbicacionV9(mov.sectorDestino);
            } else if (mov.tipoMovimiento === 'devolucion') {
                // Las devoluciones retornan a la ubicación base del artículo (o al depósito).
                mov.ubicacionDestino = normalizarNombreUbicacionV9(art && art.sector) || 'Depósito Central';
            }

            mov.migradoV9 = true;
            await guardar('movimientosInventario', mov);
            movimientosMigrados++;
        }

        try {
            localStorage.setItem(DB_MIGRACION_V9_FLAG, '1');
        } catch (e) { /* ignorar */ }

        if (ubicacionesCreadas > 0 || articulosMigrados > 0 || movimientosMigrados > 0) {
            ['ubicacionesInventario', 'articulos', 'articuloTalles', 'movimientosInventario'].forEach(invalidarCache);
        }

        console.log(`Migración V9 OK → ${ubicacionesCreadas} ubicaciones, ${articulosMigrados} artículos (${filasCreadas} filas), ${tallesRecalculados} talles recalculados, ${movimientosMigrados} movimientos normalizados.`);
    } catch (err) {
        // No se marca el flag: la migración se reintentará en el próximo arranque.
        console.error('Migración V9 no completada:', err);
    } finally {
        console.groupEnd();
    }
}

// ==================== FASE 2: CAPA DE ESCRITURA DE STOCK (helpers unificados) ====================
// Todo ajuste de existencias debe pasar por 'ajustarStockV9()'. Estos helpers centralizan
// la mutación del array embebido 'articulos.ubicaciones[]' y recalculan los totales
// derivados ('stockUnico' y 'articuloTalles[].stock') en una sola secuencia.

let seqFilaV9 = 0;

// Devuelve el stock de un artículo en una ubicación concreta (lectura, sin mutar).
function obtenerStockUbicacionV9(art, talleId, ubicacionId) {
    if (!art || !Array.isArray(art.ubicaciones)) return 0;
    const talle = talleId ? Number(talleId) : null;
    return art.ubicaciones
        .filter(f => Number(f.ubicacionId) === Number(ubicacionId) && String(f.talleId || '') === String(talle || ''))
        .reduce((s, f) => s + Number(f.cantidad || 0), 0);
}

// Resuelve (o crea si falta) una ubicación del catálogo a partir de un id o un nombre.
// Devuelve siempre el id numérico de la ubicación en 'ubicacionesInventario'.
async function resolverUbicacionV9(nombreOId) {
    const catalogo = await getTodos('ubicacionesInventario', { soloLocal: true });
    const esNumero = (typeof nombreOId === 'number') ||
        (typeof nombreOId === 'string' && /^\d+$/.test(String(nombreOId).trim()));
    if (esNumero) {
        const id = Number(nombreOId);
        const existente = catalogo.find(u => Number(u.id) === id);
        if (existente) return id;
        throw new Error(`Ubicación con id ${id} no existe en el catálogo.`);
    }
    const nombre = normalizarNombreUbicacionV9(nombreOId);
    if (!nombre) throw new Error('Ubicación inválida: ' + nombreOId);
    const existente = catalogo.find(u => String(u.nombre).toLowerCase() === nombre.toLowerCase());
    if (existente) return Number(existente.id);
    const nueva = { nombre, tipo: inferirTipoUbicacionV9(nombre), activo: true };
    const idNuevaUbicacion = await guardar('ubicacionesInventario', nueva);
    if (idNuevaUbicacion === null || idNuevaUbicacion === undefined || !Number.isFinite(Number(idNuevaUbicacion))) {
        throw new Error('No se pudo crear la ubicación requerida.');
    }
    invalidarCache('ubicacionesInventario');
    return Number(idNuevaUbicacion);
}
// FASE 2: AJUSTE ATÓMICO DE STOCK. Firma: ajustarStockV9(articuloId, talleId, opciones).
// ingreso/devolucion: +cant en destino | consumo/baja: -cant en origen | transferencia: -origen +destino | ajuste: signo.
async function ajustarStockV9(articuloId, talleId, opciones) {
    const { tipoMovimiento, cantidad, ubicacionOrigenId, ubicacionDestinoId, permitirNegativo } = opciones || {};
    const tipo = String(tipoMovimiento || '').toLowerCase();
    if (!['ingreso', 'consumo', 'transferencia_interna', 'devolucion', 'baja', 'ajuste'].includes(tipo)) {
        throw new Error(`Tipo de movimiento inválido para ajuste de stock: '${tipoMovimiento}'.`);
    }
    const cant = Number(cantidad);
    if (!Number.isFinite(cant) || cant === 0) throw new Error('Cantidad inválida para el ajuste de stock.');
    const idArt = Number(articuloId);
    if (!Number.isFinite(idArt)) throw new Error('Artículo inválido.');
    const artExistente = await obtenerPorId('articulos', idArt);
    if (!artExistente) throw new Error(`Artículo ${idArt} no encontrado.`);
    const art = {
        ...artExistente,
        ubicaciones: Array.isArray(artExistente.ubicaciones)
            ? artExistente.ubicaciones.map(fila => ({ ...fila }))
            : artExistente.ubicaciones
    };
    const talle = talleId ? Number(talleId) : null;
    if (art.controlaTalles && !talle) throw new Error('Para artículos que controlan talles debe indicarse el talle.');
    const esIngreso = tipo === 'ingreso' || tipo === 'devolucion';
    const esEgreso = tipo === 'consumo' || tipo === 'baja';
    // Resolver ubicaciones (id o nombre; crea el catálogo si faltan)
    let idOrigen = null, idDestino = null;
    if (tipo === 'ajuste') {
        idDestino = ubicacionDestinoId != null ? await resolverUbicacionV9(ubicacionDestinoId)
            : (ubicacionOrigenId != null ? await resolverUbicacionV9(ubicacionOrigenId) : await resolverUbicacionV9('Depósito Central'));
        idOrigen = ubicacionOrigenId != null ? await resolverUbicacionV9(ubicacionOrigenId) : idDestino;
    } else if (esIngreso) {
        idDestino = ubicacionDestinoId != null ? await resolverUbicacionV9(ubicacionDestinoId) : await resolverUbicacionV9('Depósito Central');
    } else if (esEgreso) {
        idOrigen = ubicacionOrigenId != null ? await resolverUbicacionV9(ubicacionOrigenId) : await resolverUbicacionV9('Depósito Central');
    } else {
        idOrigen = await resolverUbicacionV9(ubicacionOrigenId != null ? ubicacionOrigenId : 'Depósito Central');
        idDestino = await resolverUbicacionV9(ubicacionDestinoId != null ? ubicacionDestinoId : 'Depósito Central');
        if (idOrigen === idDestino) throw new Error('La transferencia debe usar ubicaciones de origen y destino distintas.');
    }
    // Backfill de articulos.ubicaciones[] si el documento es legacy (pre-migración)
    if (!Array.isArray(art.ubicaciones) || art.ubicaciones.length === 0) {
        const locBase = await resolverUbicacionV9(art.sector || 'Depósito Central');
        art.ubicaciones = [];
        if (art.controlaTalles) {
            const tallesArt = await getTodos('articuloTalles');
            const filasT = tallesArt.filter(t => Number(t.articuloId) === idArt);
            filasT.forEach((f, i) => art.ubicaciones.push({ id: Date.now() + i, ubicacionId: locBase, talleId: Number(f.talleId), cantidad: Number(f.stock || 0) }));
            if (filasT.length === 0) art.ubicaciones.push({ id: Date.now(), ubicacionId: locBase, talleId: null, cantidad: 0 });
        } else {
            art.ubicaciones.push({ id: Date.now(), ubicacionId: locBase, talleId: null, cantidad: Number(art.stockUnico || 0) });
        }
    }
    // Clave por (ubicacion, talle) → deltas en seco (dry-run)
    const talleFilas = art.controlaTalles ? talle : null;
    const claveUbi = (idUbi) => `${Number(idUbi)}|${talleFilas ? Number(talleFilas) : 'null'}`;
    const deltas = {};
    const addDelta = (idUbi, delta) => { const k = claveUbi(idUbi); deltas[k] = (deltas[k] || 0) + delta; };
    if (tipo === 'ajuste') { if (cant < 0) addDelta(idOrigen, cant); else addDelta(idDestino, cant); }
    else if (esIngreso) addDelta(idDestino, cant);
    else if (esEgreso) addDelta(idOrigen, -cant);
    else { addDelta(idOrigen, -cant); addDelta(idDestino, cant); }
    // Validación anti-negativos ANTES de mutar (se puede saltear con permitirNegativo:
    // excepción reservada al Administrador desde la botonera de Impacto en Stock).
    const catalogo = await getTodos('ubicacionesInventario', { soloLocal: true });
    const nombreDe = (idUbi) => { const u = catalogo.find(x => Number(x.id) === Number(idUbi)); return u ? u.nombre : String(idUbi); };
    if (!permitirNegativo) {
        for (const k of Object.keys(deltas)) {
            const idUbi = Number(k.split('|')[0]);
            const fila = art.ubicaciones.find(f => claveUbi(f.ubicacionId) === k);
            const disponible = fila ? Number(fila.cantidad || 0) : 0;
            if (disponible + deltas[k] < 0) {
                throw new Error(`Stock insuficiente en "${nombreDe(idUbi)}": disponible ${disponible}, solicitado ${Math.abs(deltas[k])}.`);
            }
        }
    }
    // Aplicar mutación (una sola escritura del documento + Firestore)
    for (const k of Object.keys(deltas)) {
        let fila = art.ubicaciones.find(f => claveUbi(f.ubicacionId) === k);
        if (!fila) {
            fila = { id: Date.now() + (++seqFilaV9), ubicacionId: Number(k.split('|')[0]), talleId: talleFilas, cantidad: 0 };
            art.ubicaciones.push(fila);
        }
        fila.cantidad = Number(fila.cantidad || 0) + deltas[k];
    }
    // Recalculos derivados (regla de oro) y persistencia
    let talleArtOriginal = null;
    let talleArtNuevoId = null;
    let talleArtActualizado = false;
    if (art.controlaTalles) {
        const stockTalle = art.ubicaciones.filter(f => Number(f.talleId) === talle).reduce((s, f) => s + Number(f.cantidad || 0), 0);
        const tallesArt = await getTodos('articuloTalles');
        const talleExistente = tallesArt.find(t => Number(t.articuloId) === idArt && Number(t.talleId) === talle);
        talleArtOriginal = talleExistente ? { ...talleExistente } : null;
        const talleArt = talleExistente
            ? { ...talleExistente, stock: stockTalle }
            : { articuloId: idArt, talleId: talle, stock: stockTalle };
        talleArtNuevoId = await guardar('articuloTalles', talleArt);
        if (talleArtNuevoId === null || talleArtNuevoId === undefined || !Number.isFinite(Number(talleArtNuevoId))) {
            throw new Error('No se pudo guardar el stock por talle.');
        }
        talleArtActualizado = true;
    }
    // Invariante: stockUnico = SUMA DE TODAS las ubicaciones, incluidos los Bienes de Uso
    // asignados a Camión/Carrera/etc. Una 'transferencia_interna' NO debe reducirlo: solo
    // mueve unidades (resta en origen y suma en destino, neto cero sobre el total).
    art.stockUnico = art.ubicaciones.reduce((s, f) => s + Number(f.cantidad || 0), 0);
    try {
        const articuloGuardadoId = await guardar('articulos', art);
        if (articuloGuardadoId === null || articuloGuardadoId === undefined || !Number.isFinite(Number(articuloGuardadoId))) {
            throw new Error('No se pudo guardar el artículo actualizado.');
        }
    } catch (error) {
        if (talleArtActualizado) {
            try {
                if (talleArtOriginal) {
                    const talleRestauradoId = await guardar('articuloTalles', talleArtOriginal);
                    if (talleRestauradoId === null || talleRestauradoId === undefined) {
                        throw new Error('No se pudo restaurar el stock anterior por talle.');
                    }
                } else {
                    await eliminar('articuloTalles', Number(talleArtNuevoId));
                }
            } catch (errorRestauracion) {
                invalidarCache('articulos');
                invalidarCache('articuloTalles');
                console.error('Falló la compensación del stock por talle:', errorRestauracion);
                throw new Error(`${error.message} Además, no se pudo restaurar el stock anterior por talle: ${errorRestauracion.message}`);
            }
        }
        invalidarCache('articulos');
        invalidarCache('articuloTalles');
        throw error;
    }
    invalidarCache('articulos');
    invalidarCache('articuloTalles');
    return { ok: true, tipoAplicado: tipo, cantidad: Math.abs(cant), stockNuevo: art.stockUnico };
}

// Helper genérico para limpiar valores no soportados por Firebase como undefined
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
            if (cleaned !== undefined) {
                result[key] = cleaned;
            }
        }
        return result;
    }
    return value;
}

// ============================================================
// CONTROL DEFENSIVO DE TRANSACCIONES (V11)
// ============================================================
// Si un object store falta físicamente en IndexedDB (esquema inconsistente tras una migración
// a medio camino), db.transaction([storeName], ...) lanza "NotFoundError" NO capturado que
// congela el hilo de ejecuciones y bloquea la UI. Este helper verifica que el store exista
// ANTES de abrir la transacción; si no existe, registra un mensaje limpio y devuelve null para
// que el llamador degrade con gracia (resultado vacío / aborto controlado) en vez de explotar.
function abrirTransaccionDefensiva(db, storeName, modo) {
    if (!db || typeof db.objectStoreNames === 'undefined' || typeof db.transaction !== 'function') {
        console.warn(`[db] Sin conexión válida a IndexedDB. No se pudo abrir transacción sobre '${storeName}'.`);
        return null;
    }
    if (!db.objectStoreNames.contains(storeName)) {
        console.warn(`[db] El object store '${storeName}' NO existe en IndexedDB (esquema inconsistente). ` +
            'Se omite la transacción. La migración V11 debería crearlo físicamente al reabrir.');
        return null;
    }
    return db.transaction([storeName], modo);
}

// ==================== SINCRONIZACIÓN: DATOS SENSIBLES, VALIDACIÓN Y VERSIONES (FASE 3) ====================

// Stores PROHIBIDOS de sincronizar con la nube (A-4): operan SOLO en IndexedDB local.
// - 'usuarios': contiene passwordHash; jamás debe viajar a Firestore.
// - 'configuracionGlobal': SÍ se sincroniza a Firestore (documento id=1) para que
//   la API key de Serper y los ajustes globales se lean desde cualquier navegador
//   con sesión Firebase. La defensa de escritura son las reglas de firestore.rules
//   (solo admin escribe).
const STORES_NO_SYNC = Object.freeze(['usuarios']);

function esStoreSincronizable(storeName) {
    return !STORES_NO_SYNC.includes(storeName);
}

// Compara dos versiones de un registro para resolución defensiva de conflictos (A-3).
// Gana el de mayor `version`; ante empate, el de `updatedAt` más reciente.
function esMasReciente(a, b) {
    const va = Number(a && a.version) || 0;
    const vb = Number(b && b.version) || 0;
    if (va !== vb) return va > vb;
    const ta = a && a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tb = b && b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return ta > tb;
}

// Clave primaria por store: casi todos usan 'id' numérico autoincremental,
// pero 'pilotos' usa 'dni' (string) como clave (doc ID `/pilotos/{dni}`).
function clavePrimariaStore(storeName) {
    return storeName === 'pilotos' ? 'dni' : 'id';
}

// Validador interceptor simple (A-5): evita persistir objetos corruptos en IndexedDB/Firestore.
// - Problemas GRAVES (no es objeto / falta clave primaria / funciones / NaN / circular) abortan la escritura.
function validarRegistro(storeName, item) {
    const resultado = { ok: true, motivo: '' };

    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        resultado.ok = false;
        resultado.motivo = `[${storeName}] No se escribió: el registro no es un objeto simple.`;
        return resultado;
    }

    if (typeof item[clavePrimariaStore(storeName)] === 'undefined') {
        resultado.ok = false;
        resultado.motivo = `[${storeName}] No se escribió: falta el campo '${clavePrimariaStore(storeName)}'.`;
        return resultado;
    }

    const prohibidos = Object.values(item).some(
        (v) => typeof v === 'function' || (typeof v === 'number' && Number.isNaN(v))
    );
    if (prohibidos) {
        resultado.ok = false;
        resultado.motivo = `[${storeName}] No se escribió: el registro contiene funciones o NaN.`;
        return resultado;
    }

    // Referencias circulares → romperían JSON/IndexedDB/Firestore.
    try {
        JSON.stringify(item);
    } catch (e) {
        resultado.ok = false;
        resultado.motivo = `[${storeName}] No se escribió: el registro contiene referencias circulares.`;
        return resultado;
    }

    return resultado;
}

// FASE 6: la lógica real de persistencia vive en src/services/persistenceService.js.
async function guardar(storeName, item) {
    const p = typeof window !== 'undefined' ? window.__CDA_MODULES__?.persistencia : null;
    if (p && typeof p.guardar === 'function') return p.guardar(storeName, item);
    return null; // degradación controlada
}

// FASE 6: la lógica real de persistencia vive en src/services/persistenceService.js.
async function getTodos(storeName, opciones = {}) {
    const p = typeof window !== 'undefined' ? window.__CDA_MODULES__?.persistencia : null;
    if (p && typeof p.getTodos === 'function') return p.getTodos(storeName, opciones);
    return [];
}

// FASE 6: la lógica real de persistencia vive en src/services/persistenceService.js.
async function eliminar(storeName, id) {
    const p = typeof window !== 'undefined' ? window.__CDA_MODULES__?.persistencia : null;
    if (p && typeof p.eliminar === 'function') return p.eliminar(storeName, id);
}

// FASE 6: la lógica real de persistencia vive en src/services/persistenceService.js.
async function obtenerPorId(storeName, id) {
    const p = typeof window !== 'undefined' ? window.__CDA_MODULES__?.persistencia : null;
    if (p && typeof p.obtenerPorId === 'function') return p.obtenerPorId(storeName, id);
    return null;
}

// Variable global para que la UI muestre el estado de la sincronización
if (typeof window !== 'undefined') {
    window.firebaseSyncResult = { status: 'pending', message: 'Conectando...', count: 0 };
}

// Obtiene los nombres REALES de las colecciones desde IndexedDB (fuente de verdad local)
// para garantizar que la sincronización apunte exactamente a las mismas colecciones
// que usa la aplicación (evita desajustes de nombres entre local y nube).
async function obtenerNombresColeccionesLocales() {
    const db = await openDB();
    return Array.from(db.objectStoreNames);
}

// FASE 6: la lógica real de sincronización vive en src/services/persistenceService.js.
async function sincronizarFirebaseALocal(stores) {
    const p = typeof window !== 'undefined' ? window.__CDA_MODULES__?.persistencia : null;
    if (p && typeof p.sincronizarFirebaseALocal === 'function') return p.sincronizarFirebaseALocal(stores);
    return 0;
}

// FASE 6: la lógica real de sincronización vive en src/services/persistenceService.js.
async function sincronizarLocalAFirebase() {
    const p = typeof window !== 'undefined' ? window.__CDA_MODULES__?.persistencia : null;
    if (p && typeof p.sincronizarLocalAFirebase === 'function') return p.sincronizarLocalAFirebase();
}

// Función para importar datos desde backup
// Stores que NUNCA se exportan ni se restauran: 'usuarios' (contiene passwordHash) y
// cachés derivadas que se reconstruyen solas.
const STORES_EXCLUIDOS_BACKUP = ['usuarios', 'auditoria_cache'];

// Lee TODOS los object stores exportables SOLO desde IndexedDB local y de forma estricta:
// si algún store no existe o su lectura falla, lanza un Error que nombra el store
// (nunca devuelve un backup parcial).
async function leerStoresParaBackup() {
    const db = await openDB();
    const nombres = Array.from(db.objectStoreNames)
        .filter((n) => !STORES_EXCLUIDOS_BACKUP.includes(n))
        .sort();
    const datos = {};
    const conteos = {};
    for (const nombre of nombres) {
        let lista;
        try {
            if (!db.objectStoreNames.contains(nombre)) throw new Error('el store no existe');
            lista = await new Promise((resolve, reject) => {
                const tx = db.transaction([nombre], 'readonly');
                const req = tx.objectStore(nombre).getAll();
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error || new Error('error de lectura'));
                tx.onabort = () => reject(tx.error || new Error('lectura cancelada'));
            });
        } catch (err) {
            throw new Error(`No se pudo leer el store "${nombre}": ${err && err.message ? err.message : err}`);
        }
        datos[nombre] = lista;
        conteos[nombre] = lista.length;
    }
    return { datos, stores: nombres, conteos };
}

// Función para importar datos desde backup (restauración ATÓMICA: todo o nada)
async function importarTodo(datos) {
    // FASE DE VALIDACIÓN: ocurre ANTES de tocar caché o datos (clear/put).
    // Solo se exige que cada item sea un objeto plano (la clave primaria la valida IndexedDB al put;
    // si falla, la transacción única se aborta y no se modifica nada).
    const esObjetoPlano = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    if (!esObjetoPlano(datos)) {
        throw new Error('Backup inválido: el contenido debe ser un objeto.');
    }
    const db = await openDB();
    const soportados = new Set(Array.from(db.objectStoreNames).filter((n) => !STORES_EXCLUIDOS_BACKUP.includes(n)));
    const aRestaurar = [];
    for (const storeName of Object.keys(datos)) {
        if (storeName === '__meta') continue; // metadatos del export: se ignoran
        if (STORES_EXCLUIDOS_BACKUP.includes(storeName)) {
            console.warn(`[importarTodo] El store "${storeName}" no se restaura (excluido por seguridad); se ignora.`);
            continue;
        }
        if (!soportados.has(storeName)) {
            console.warn(`[importarTodo] Store desconocido "${storeName}" en el backup; se ignora.`);
            continue;
        }
        const valor = datos[storeName];
        if (!Array.isArray(valor)) {
            throw new Error(`Backup inválido: "${storeName}" debe ser una lista.`);
        }
        for (let i = 0; i < valor.length; i++) {
            if (!esObjetoPlano(valor[i])) {
                throw new Error(`Backup inválido: "${storeName}" contiene un elemento no válido (posición ${i + 1}).`);
            }
        }
        aRestaurar.push(storeName);
    }
    if (aRestaurar.length === 0) return;

    // UNA sola transacción sobre todos los stores: cualquier error aborta y nada cambia.
    try {
        await new Promise((resolve, reject) => {
            let tx;
            try {
                tx = db.transaction(aRestaurar, 'readwrite');
            } catch (err) { reject(err); return; }
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error || new Error('transacción abortada'));
            tx.onerror = () => { /* el abort posterior rechaza con el error real */ };
            try {
                for (const storeName of aRestaurar) {
                    const store = tx.objectStore(storeName);
                    store.clear();
                    for (const item of datos[storeName]) store.put(item);
                }
            } catch (err) {
                try { tx.abort(); } catch (e) { /* ya abortada */ }
                reject(err);
            }
        });
    } catch (err) {
        throw new Error(`No se pudo restaurar; no se modificó nada: ${err && err.message ? err.message : err}`);
    }

    limpiarCacheCompleto(); // recién después del commit
}