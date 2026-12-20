import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, getDocs, collection, deleteDoc } from 'firebase/firestore';

const RULES = process.env.RULES_FILE || fileURLToPath(new URL('../firestore.rules', import.meta.url));
const ETIQUETA = process.env.ETIQUETA || RULES;
const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');

const env = await initializeTestEnvironment({
  projectId: 'demo-cda-rules',
  firestore: { rules: readFileSync(RULES, 'utf8'), host: HOST, port: Number(PORT) },
});

// ---- Datos sembrados (sin reglas) ----
const perfil = (username, rol, activo = true) => ({ username, email: `${username}@controlcda.com`, rol, activo, nombre: username });
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'usuarios/admin'), perfil('admin', 'admin'));   // perfil del admin ancla
  await setDoc(doc(db, 'usuarios/adm'), perfil('adm', 'admin'));
  await setDoc(doc(db, 'usuarios/edi'), perfil('edi', 'editor'));
  await setDoc(doc(db, 'usuarios/sup'), perfil('sup', 'supervisor'));
  await setDoc(doc(db, 'usuarios/vie'), perfil('vie', 'viewer'));
  await setDoc(doc(db, 'usuarios/baja'), perfil('baja', 'editor', false));
  // ---- perfiles para la matriz de permisos por modulo (H8) ----
  const flags = (...acc) => Object.fromEntries(acc.map((a) => [a, true]));
  await setDoc(doc(db, 'usuarios/edi'), perfil('edi', 'editor'));   // sin campo `permisos` (perfil heredado)
  await setDoc(doc(db, 'usuarios/supv'), { ...perfil('supv', 'supervisor'), permisos: null });
  await setDoc(doc(db, 'usuarios/edgr'), { ...perfil('edgr', 'editor'), permisos: { gastos: flags('ver', 'crear', 'editar', 'eliminar') } });
  await setDoc(doc(db, 'usuarios/edinv'), { ...perfil('edinv', 'editor'), permisos: { 'entregas-inventario': flags('ver', 'crear', 'editar', 'eliminar') } });
  await setDoc(doc(db, 'usuarios/edlee'), { ...perfil('edlee', 'editor'), permisos: { gastos: flags('ver') } });
  await setDoc(doc(db, 'usuarios/edactc'), { ...perfil('edactc', 'editor'), permisos: { pilotos: flags('ver') } });
  await setDoc(doc(db, 'usuarios/edver'), { ...perfil('edver', 'editor'), permisos: { gastos: { crear: true } } });   // sin 'ver' => nada
  await setDoc(doc(db, 'usuarios/vcr'), { ...perfil('vcr', 'viewer'), permisos: { gastos: flags('ver', 'crear', 'editar', 'eliminar') } });
  await setDoc(doc(db, 'usuarios/real'), { username: 'real', email: 'Real@Gmail.com', rol: 'editor', activo: true, nombre: 'real' });   // dominio propio, mayusculas
  await setDoc(doc(db, 'usuarios/sinmail'), { username: 'sinmail', rol: 'editor', activo: true, nombre: 'sinmail' });                 // perfil heredado sin email
  await setDoc(doc(db, 'configuracionGlobal/1'), { id: 1, urlGoogleSheets: 'u', serperApiKey: 'SECRETA-HEREDADA' });
  await setDoc(doc(db, 'secretosGlobal/serper'), { apiKey: 'SECRETA' });
  await setDoc(doc(db, 'pilotos/lote_1'), { items: [] });
  await setDoc(doc(db, 'autorizaciones/a1'), { x: 1 });
  await setDoc(doc(db, 'auditoria_cache/c1'), { x: 1 });
  await setDoc(doc(db, 'gastos/g1'), { x: 1 });
});

// Cuentas: el username de perfil = local-part del email.
const ctx = {
  anonimo: env.unauthenticatedContext(),
  sinPerfil: env.authenticatedContext('u-nuevo', { email: 'intruso@gmail.com' }),   // alta abierta de Auth
  anclaSinPerfil: env.authenticatedContext('u-ancla', { email: 'admin@controlcda.com' }),
  admin: env.authenticatedContext('u-adm', { email: 'adm@controlcda.com' }),
  editor: env.authenticatedContext('u-edi', { email: 'edi@controlcda.com' }),
  supervisor: env.authenticatedContext('u-sup', { email: 'sup@controlcda.com' }),
  viewer: env.authenticatedContext('u-vie', { email: 'vie@controlcda.com' }),
  baja: env.authenticatedContext('u-baja', { email: 'baja@controlcda.com' }),
  // SUPLANTACION: registro abierto con la MISMA parte local pero OTRO dominio.
  falsoAdmin: env.authenticatedContext('u-evil1', { email: 'adm@evil.com' }),
  falsoAncla: env.authenticatedContext('u-evil2', { email: 'admin@evil.com' }),
  falsoEditor: env.authenticatedContext('u-evil3', { email: 'edi@evil.com' }),
  supv: env.authenticatedContext('u-supv', { email: 'supv@controlcda.com' }),
  edgr: env.authenticatedContext('u-edgr', { email: 'edgr@controlcda.com' }),
  edinv: env.authenticatedContext('u-edinv', { email: 'edinv@controlcda.com' }),
  edlee: env.authenticatedContext('u-edlee', { email: 'edlee@controlcda.com' }),
  edactc: env.authenticatedContext('u-edactc', { email: 'edactc@controlcda.com' }),
  edver: env.authenticatedContext('u-edver', { email: 'edver@controlcda.com' }),
  vcr: env.authenticatedContext('u-vcr', { email: 'vcr@controlcda.com' }),
  realGmail: env.authenticatedContext('u-real', { email: 'real@gmail.com' }),
  sinMail: env.authenticatedContext('u-sm', { email: 'sinmail@controlcda.com' }),
};

let ok = 0, fallos = [];
async function esperar(nombre, esperado, accion) {
  try {
    await (esperado === 'permitido' ? assertSucceeds(accion()) : assertFails(accion()));
    ok += 1;
  } catch (e) {
    fallos.push(`${nombre}: se esperaba ${esperado}`);
  }
}
const leer = (c, ruta) => () => getDoc(doc(c.firestore(), ruta));
const escribir = (c, ruta, datos = { z: 1 }) => () => setDoc(doc(c.firestore(), ruta), datos);

// ---------- 1) Cierre del agujero: cuenta recién creada SIN perfil ----------
for (const ruta of ['configuracionGlobal/1', 'secretosGlobal/serper', 'pilotos/lote_1', 'autorizaciones/a1', 'auditoria_cache/c1', 'gastos/g1']) {
  await esperar(`sinPerfil NO lee ${ruta}`, 'denegado', leer(ctx.sinPerfil, ruta));
  await esperar(`anonimo NO lee ${ruta}`, 'denegado', leer(ctx.anonimo, ruta));
}
await esperar('sinPerfil NO escribe pilotos', 'denegado', escribir(ctx.sinPerfil, 'pilotos/lote_9', { items: [] }));

// ---------- 1b) Suplantacion por parte local del email (registro abierto) ----------
for (const quien of ['falsoAdmin', 'falsoAncla', 'falsoEditor']) {
  for (const ruta of ['pilotos/lote_1', 'autorizaciones/a1', 'configuracionGlobal/1', 'secretosGlobal/serper', 'gastos/g1', 'usuarios/adm', 'usuarios/admin']) {
    await esperar(`${quien} NO lee ${ruta}`, 'denegado', leer(ctx[quien], ruta));
  }
  await esperar(`${quien} NO lista usuarios`, 'denegado', () => getDocs(collection(ctx[quien].firestore(), 'usuarios')));
  await esperar(`${quien} NO escribe usuarios`, 'denegado', escribir(ctx[quien], 'usuarios/otro', { ...perfil('otro', 'admin') }));
  await esperar(`${quien} NO escribe configuracionGlobal`, 'denegado', escribir(ctx[quien], 'configuracionGlobal/1', { id: 1 }));
  await esperar(`${quien} NO escribe secretosGlobal`, 'denegado', escribir(ctx[quien], 'secretosGlobal/serper', { apiKey: 'X' }));
  await esperar(`${quien} NO escribe pilotos`, 'denegado', escribir(ctx[quien], 'pilotos/lote_7', { items: [] }));
}

// ---------- 1c) Compatibilidad del chequeo de email completo ----------
await esperar('usuario con email de otro dominio (mayusculas en el perfil) lee pilotos', 'permitido', leer(ctx.realGmail, 'pilotos/lote_1'));
await esperar('...y escribe autorizaciones (rol editor)', 'permitido', escribir(ctx.realGmail, 'autorizaciones/a9'));
await esperar('...y lee su propio perfil', 'permitido', leer(ctx.realGmail, 'usuarios/real'));
await esperar('perfil heredado SIN email: acceso denegado (fallo seguro)', 'denegado', leer(ctx.sinMail, 'pilotos/lote_1'));

// ---------- 2) Perfil desactivado pierde el acceso ----------
for (const ruta of ['pilotos/lote_1', 'autorizaciones/a1', 'configuracionGlobal/1', 'secretosGlobal/serper']) {
  await esperar(`baja NO lee ${ruta}`, 'denegado', leer(ctx.baja, ruta));
}

// ---------- 3) Secreto de Serper: solo admin/editor/supervisor ----------
await esperar('viewer NO lee secretosGlobal', 'denegado', leer(ctx.viewer, 'secretosGlobal/serper'));
for (const rol of ['admin', 'editor', 'supervisor', 'anclaSinPerfil']) {
  await esperar(`${rol} lee secretosGlobal`, 'permitido', leer(ctx[rol], 'secretosGlobal/serper'));
}
for (const rol of ['editor', 'supervisor', 'viewer', 'sinPerfil']) {
  await esperar(`${rol} NO escribe secretosGlobal`, 'denegado', escribir(ctx[rol], 'secretosGlobal/serper', { apiKey: 'X' }));
}
for (const rol of ['admin', 'anclaSinPerfil']) {
  await esperar(`${rol} escribe secretosGlobal`, 'permitido', escribir(ctx[rol], 'secretosGlobal/serper', { apiKey: 'NUEVA' }));
}

// ---------- 3b) Lápidas 'borrados' (etapa 4) ----------
const lap = (store, id, extra = {}) => ({ store, id, ts: 1700000000000, ...extra });
for (const rol of ['admin', 'editor', 'supervisor']) {
  await esperar(`${rol} crea lápida válida`, 'permitido', escribir(ctx[rol], `borrados/${rol}__x1`.replace(`${rol}__x1`, 'gastos__x1'), lap('gastos', 'x1')));
}
await esperar('viewer NO crea lápida', 'denegado', escribir(ctx.viewer, 'borrados/gastos__v1', lap('gastos', 'v1')));
await esperar('sinPerfil NO crea lápida', 'denegado', escribir(ctx.sinPerfil, 'borrados/gastos__s1', lap('gastos', 's1')));
await esperar('lápida con docId incoherente se rechaza', 'denegado', escribir(ctx.editor, 'borrados/otra', lap('gastos', 'x2')));
await esperar('lápida con campo extra se rechaza', 'denegado', escribir(ctx.editor, 'borrados/gastos__x3', lap('gastos', 'x3', { malo: 1 })));
await esperar('lápida con ts no numérico se rechaza', 'denegado', escribir(ctx.editor, 'borrados/gastos__x4', { store: 'gastos', id: 'x4', ts: 'hoy' }));
await esperar('editor refresca una lápida (update válido)', 'permitido', escribir(ctx.editor, 'borrados/gastos__x1', lap('gastos', 'x1', { ts: Date.now() })));
await esperar('editor NO borra lápida', 'denegado', () => deleteDoc(doc(ctx.editor.firestore(), 'borrados/gastos__x1')));
await esperar('admin borra lápida', 'permitido', () => deleteDoc(doc(ctx.admin.firestore(), 'borrados/gastos__x1')));
await esperar('editor lee lápidas', 'permitido', leer(ctx.editor, 'borrados/gastos__x1'));
await esperar('viewer lee lápidas', 'permitido', leer(ctx.viewer, 'borrados/gastos__x1'));
await esperar('sinPerfil NO lee lápidas', 'denegado', leer(ctx.sinPerfil, 'borrados/gastos__x1'));

// ---------- 3c) meta/cambios (aviso de cambios, etapa 5 incremental) ----------
const aviso = (extra = {}) => ({ ts: Date.now(), origen: 'dev-abc123', stores: { gastos: Date.now() }, ...extra });
for (const rol of ['admin', 'editor', 'supervisor']) {
  await esperar(`${rol} escribe meta/cambios`, 'permitido', escribir(ctx[rol], 'meta/cambios', aviso()));
}
await esperar('viewer NO escribe meta/cambios', 'denegado', escribir(ctx.viewer, 'meta/cambios', aviso()));
await esperar('sinPerfil NO escribe meta/cambios', 'denegado', escribir(ctx.sinPerfil, 'meta/cambios', aviso()));
await esperar('meta con otro id se rechaza', 'denegado', escribir(ctx.editor, 'meta/otro', aviso()));
await esperar('meta con campo extra se rechaza', 'denegado', escribir(ctx.editor, 'meta/cambios', aviso({ dato: 'x' })));
await esperar('meta con ts no numérico se rechaza', 'denegado', escribir(ctx.editor, 'meta/cambios', aviso({ ts: 'ahora' })));
await esperar('meta con stores no-map se rechaza', 'denegado', escribir(ctx.editor, 'meta/cambios', aviso({ stores: 'gastos' })));
await esperar('meta con origen largo se rechaza', 'denegado', escribir(ctx.editor, 'meta/cambios', aviso({ origen: 'x'.repeat(41) })));
await esperar('editor lee meta/cambios', 'permitido', leer(ctx.editor, 'meta/cambios'));
await esperar('viewer lee meta/cambios', 'permitido', leer(ctx.viewer, 'meta/cambios'));
await esperar('sinPerfil NO lee meta/cambios', 'denegado', leer(ctx.sinPerfil, 'meta/cambios'));
await esperar('editor NO borra meta/cambios', 'denegado', () => deleteDoc(doc(ctx.editor.firestore(), 'meta/cambios')));
await esperar('admin borra meta/cambios', 'permitido', () => deleteDoc(doc(ctx.admin.firestore(), 'meta/cambios')));

// ---------- 4) Lo que YA funcionaba debe seguir funcionando ----------
for (const rol of ['admin', 'editor', 'supervisor', 'viewer', 'anclaSinPerfil']) {
  for (const ruta of ['pilotos/lote_1', 'autorizaciones/a1', 'auditoria_cache/c1', 'configuracionGlobal/1']) {
    await esperar(`${rol} lee ${ruta}`, 'permitido', leer(ctx[rol], ruta));
  }
}
for (const rol of ['admin', 'editor']) {
  await esperar(`${rol} escribe autorizaciones`, 'permitido', escribir(ctx[rol], 'autorizaciones/a2'));
  await esperar(`${rol} escribe pilotos`, 'permitido', escribir(ctx[rol], 'pilotos/lote_2', { items: [] }));
}
for (const rol of ['admin', 'editor', 'supervisor']) {
  await esperar(`${rol} lee gastos`, 'permitido', leer(ctx[rol], 'gastos/g1'));
}
// H8: el supervisor (preset: solo designaciones) ya NO escribe estos modulos.
await esperar('supervisor NO escribe autorizaciones (H8)', 'denegado', escribir(ctx.supervisor, 'autorizaciones/a2'));
await esperar('supervisor NO escribe pilotos (H8)', 'denegado', escribir(ctx.supervisor, 'pilotos/lote_2', { items: [] }));
await esperar('viewer NO escribe autorizaciones', 'denegado', escribir(ctx.viewer, 'autorizaciones/a3'));
await esperar('viewer NO escribe pilotos', 'denegado', escribir(ctx.viewer, 'pilotos/lote_3', { items: [] }));
await esperar('viewer NO escribe gastos', 'denegado', escribir(ctx.viewer, 'gastos/g9'));
await esperar('pilotos: lote de 201 items se rechaza', 'denegado', escribir(ctx.editor, 'pilotos/lote_4', { items: Array.from({ length: 201 }, (_, i) => i) }));
await esperar('solo admin escribe configuracionGlobal', 'permitido', escribir(ctx.admin, 'configuracionGlobal/1', { id: 1, urlGoogleSheets: 'n' }));
await esperar('editor NO escribe configuracionGlobal', 'denegado', escribir(ctx.editor, 'configuracionGlobal/1', { id: 1 }));

// ---------- 5) usuarios: sin cambios ----------
await esperar('usuario lee su propio perfil', 'permitido', leer(ctx.viewer, 'usuarios/vie'));
await esperar('viewer NO lee perfil ajeno', 'denegado', leer(ctx.viewer, 'usuarios/adm'));
await esperar('editor NO lista usuarios', 'denegado', () => getDocs(collection(ctx.editor.firestore(), 'usuarios')));
await esperar('admin lista usuarios', 'permitido', () => getDocs(collection(ctx.admin.firestore(), 'usuarios')));
await esperar('editor NO se autoescala', 'denegado', escribir(ctx.editor, 'usuarios/edi', { ...perfil('edi', 'admin') }));

// ======================================================================
// H8: MATRIZ DE PERMISOS POR MODULO — las reglas contra un ORACULO que usa
// el codigo REAL del cliente (src/utils/permisosUtil.js) para cada perfil.
// ======================================================================
const { verificarPermiso, normalizarPermisos, DICCIONARIO_ROLES } =
  await import(new URL('../src/utils/permisosUtil.js', import.meta.url).href);

const clon = (o) => JSON.parse(JSON.stringify(o));
function efectivos(u) {            // espejo de obtenerPermisosEfectivos (app.js)
  const def = DICCIONARIO_ROLES[u.rol];
  if (def?.accesoTotal) return normalizarPermisos(u.rol);
  const gran = u.permisos && typeof u.permisos === 'object' && Object.keys(u.permisos).length > 0;
  return gran ? normalizarPermisos(u.rol, clon(u.permisos)) : normalizarPermisos(u.rol, def?.preset || {});
}
const clientePuede = (u, modulo, accion) => verificarPermiso({ rol: u.rol, permisos: efectivos(u) }, modulo, accion);

const fl = (...acc) => Object.fromEntries(acc.map((a) => [a, true]));
// Perfiles EXACTAMENTE como estan sembrados arriba ('edi' no trae el campo `permisos`).
const PERFILES = {
  admin:      { rol: 'admin' },
  editor:     { rol: 'editor' },
  supv:       { rol: 'supervisor', permisos: null },
  edgr:       { rol: 'editor', permisos: { gastos: fl('ver', 'crear', 'editar', 'eliminar') } },
  edinv:      { rol: 'editor', permisos: { 'entregas-inventario': fl('ver', 'crear', 'editar', 'eliminar') } },
  edlee:      { rol: 'editor', permisos: { gastos: fl('ver') } },
  edactc:     { rol: 'editor', permisos: { pilotos: fl('ver') } },
  edver:      { rol: 'editor', permisos: { gastos: { crear: true } } },
  vcr:        { rol: 'viewer', permisos: { gastos: fl('ver', 'crear', 'editar', 'eliminar') } },
  viewer:     { rol: 'viewer' },
};
const CTX = { admin: ctx.admin, editor: ctx.editor, supv: ctx.supv, edgr: ctx.edgr, edinv: ctx.edinv, edlee: ctx.edlee, edactc: ctx.edactc, edver: ctx.edver, vcr: ctx.vcr, viewer: ctx.viewer };

// Coleccion -> modulos que la escriben (espejo de g*() en firestore.rules).
const INV = ['articulos', 'movimientos-inventario', 'entregas-inventario', 'categorias-inventario', 'inventario'];
const GRUPOS = {
  categorias: ['categorias-circuitos', 'gastos', 'autorizaciones'],
  circuitos: ['categorias-circuitos'],
  staff: ['staff', 'competencias'],
  competencias: ['competencias', 'staff', 'gastos', 'personal-competencia'],
  campeonatos: ['competencias', 'staff', 'gastos', 'personal-competencia'].slice(0, 0).concat(['competencias', 'staff', 'gastos', 'personal-competencia']),
  gastos: ['gastos', 'competencias'],
  conceptos: ['gastos', 'carga-detallada'],
  rendiciones: ['carga-detallada'],
  detalleGastos: ['carga-detallada'],
  proveedores: ['carga-detallada'],
  adjuntos: ['carga-detallada', 'penalidades'],
  categoriasInventario: INV, subcategoriasInventario: INV, talles: INV, articulos: INV,
  articuloTalles: INV, imagenesArticulo: INV, ubicacionesInventario: INV, inventario: INV,
  movimientosInventario: ['movimientos-inventario', 'entregas-inventario'],
  tiposMovimiento: ['movimientos-inventario'],
  entregasInventario: ['entregas-inventario'],
  detalleEntregas: ['entregas-inventario'],
  personalCompetencia: ['personal-competencia'],
  designacionesPersonal: ['designaciones-personal'],
  listaCorreosDesignaciones: ['designaciones-personal'],
  alojamientos: ['alojamiento'],
  inscripciones: ['inscripciones'],
  tiposSancion: ['penalidades'],
  autorizaciones: ['autorizaciones'],
  comparativasAav: ['funcion-control-aav'],
  penalidades: ['penalidades'],           // el alta tiene una via extra (ACTC), se prueba aparte
};
// Reglas de BORRADO propias (espejo de gCompetencias/gPersonalComp/gDesignaciones/detalleGastos/adjuntos).
const DEL_FN = {
  competencias: (u) => clientePuede(u, 'competencias', 'eliminar'),
  campeonatos: (u) => clientePuede(u, 'competencias', 'eliminar'),
  personalCompetencia: (u) => clientePuede(u, 'personal-competencia', 'eliminar') || clientePuede(u, 'competencias', 'eliminar'),
  designacionesPersonal: (u) => clientePuede(u, 'designaciones-personal', 'eliminar') || clientePuede(u, 'competencias', 'eliminar') || clientePuede(u, 'staff', 'eliminar'),
  listaCorreosDesignaciones: (u) => clientePuede(u, 'designaciones-personal', 'eliminar') || clientePuede(u, 'competencias', 'eliminar') || clientePuede(u, 'staff', 'eliminar'),
  detalleGastos: (u) => clientePuede(u, 'carga-detallada', 'eliminar') || clientePuede(u, 'carga-detallada', 'editar'),
  // Inventario: borrado por modulo propietario (revision etapa 6, decision del usuario).
  inventario: (u) => clientePuede(u, 'inventario', 'eliminar'),
  articulos: (u) => clientePuede(u, 'articulos', 'eliminar') || clientePuede(u, 'inventario', 'eliminar'),
  articuloTalles: (u) => clientePuede(u, 'articulos', 'eliminar') || clientePuede(u, 'articulos', 'editar') || clientePuede(u, 'categorias-inventario', 'eliminar') || clientePuede(u, 'inventario', 'eliminar'),
  imagenesArticulo: (u) => clientePuede(u, 'articulos', 'eliminar') || clientePuede(u, 'articulos', 'editar') || clientePuede(u, 'categorias-inventario', 'eliminar') || clientePuede(u, 'inventario', 'eliminar'),
  categoriasInventario: (u) => clientePuede(u, 'categorias-inventario', 'eliminar') || clientePuede(u, 'inventario', 'eliminar'),
  subcategoriasInventario: (u) => clientePuede(u, 'categorias-inventario', 'eliminar') || clientePuede(u, 'inventario', 'eliminar'),
  talles: (u) => clientePuede(u, 'categorias-inventario', 'eliminar') || clientePuede(u, 'inventario', 'eliminar'),
  ubicacionesInventario: (u) => clientePuede(u, 'articulos', 'eliminar') || clientePuede(u, 'movimientos-inventario', 'eliminar') || clientePuede(u, 'inventario', 'eliminar'),  adjuntos: (u) => clientePuede(u, 'carga-detallada', 'eliminar') || clientePuede(u, 'penalidades', 'eliminar') || clientePuede(u, 'carga-detallada', 'editar'),
};
const ESCRIBE_ROL = (u) => ['admin', 'editor', 'supervisor'].includes(u.rol);
const algun = (u, mods, acciones) => mods.some((m) => acciones.some((a) => clientePuede(u, m, a)));

let n = 0;
const nuevaRuta = (col) => `${col}/h8_${++n}`;
const sembrar = (ruta) => env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), ruta), { z: 0 }));
let casos = 0;
for (const [quien, u] of Object.entries(PERFILES)) {
  for (const [col, mods] of Object.entries(GRUPOS)) {
    const esperadoCrear = ESCRIBE_ROL(u) && algun(u, mods, ['crear']);
    // Borrado: algunas colecciones tienen una regla propia (revision etapa 6).
    const delRaw = DEL_FN[col] ? DEL_FN[col](u) : algun(u, mods, ['eliminar']);
    const esperadoUpd = ESCRIBE_ROL(u) && (algun(u, mods, ['crear', 'editar']) || delRaw);
    const esperadoDel = ESCRIBE_ROL(u) && delRaw;
    const e = (b) => (b ? 'permitido' : 'denegado');
    const c = CTX[quien];
    // penalidades: el alta tambien se acepta con 'ver' en 'pilotos' (ACTC), se excluye del oraculo base
    const crearEsp = col === 'penalidades' ? (ESCRIBE_ROL(u) && (algun(u, mods, ['crear']) || clientePuede(u, 'pilotos', 'ver'))) : esperadoCrear;
    await esperar(`[${quien}] crear ${col}`, e(crearEsp), () => setDoc(doc(c.firestore(), nuevaRuta(col)), { z: 1 }));
    await esperar(`[${quien}] actualizar ${col}`, e(esperadoUpd), async () => { const r = nuevaRuta(col); await sembrar(r); return setDoc(doc(c.firestore(), r), { z: 2 }); });
    await esperar(`[${quien}] borrar ${col}`, e(esperadoDel), async () => { const r = nuevaRuta(col); await sembrar(r); return deleteDoc(doc(c.firestore(), r)); });
    casos += 3;
  }
}
console.log(`  (matriz H8: ${casos} casos contra el oraculo del cliente)`);

// ---- Casos puntuales de la matriz ----
await esperar('supervisor escribe designacionesPersonal (su unico modulo)', 'permitido', () => setDoc(doc(ctx.supv.firestore(), 'designacionesPersonal/hx1'), { z: 1 }));
await esperar('supervisor audita ACTC: escribe auditoria_cache', 'permitido', escribir(ctx.supv, 'auditoria_cache/ac1', { dni: 'ac1', auditadoEn: new Date().toISOString() }));
await esperar('viewer NO escribe auditoria_cache', 'denegado', escribir(ctx.viewer, 'auditoria_cache/ac2', { dni: 'ac2', auditadoEn: new Date().toISOString() }));
await esperar('coleccion inexistente: DENEGADA incluso a admin', 'denegado', escribir(ctx.admin, 'coleccionNueva/x1'));
await esperar('coleccion inexistente: DENEGADA a editor', 'denegado', escribir(ctx.editor, 'otraCosa/x1'));
await esperar('editor con permisos personalizados lee todo (lectura no se afecta)', 'permitido', leer(ctx.edlee, 'pilotos/lote_1'));
// pilotos: modulo listado-pilotos (crear o editar)
await esperar('editor preset escribe pilotos', 'permitido', escribir(ctx.editor, 'pilotos/lote_81', { items: [] }));
await esperar('edgr (solo gastos) NO escribe pilotos', 'denegado', escribir(ctx.edgr, 'pilotos/lote_82', { items: [] }));
await esperar('supv NO escribe pilotos', 'denegado', escribir(ctx.supv, 'pilotos/lote_83', { items: [] }));
await esperar('edgr NO borra pilotos', 'denegado', () => deleteDoc(doc(ctx.edgr.firestore(), 'pilotos/lote_1')));
// penalidades via ACTC: alta si, edicion no
await esperar('edactc (solo pilotos:ver) crea penalidad por ACTC', 'permitido', escribir(ctx.edactc, 'penalidades/pn_actc', { z: 1 }));
await esperar('edactc NO edita una penalidad existente', 'denegado', async () => { await sembrar('penalidades/pn_x'); return setDoc(doc(ctx.edactc.firestore(), 'penalidades/pn_x'), { z: 9 }); });
await esperar('supv NO crea penalidades', 'denegado', escribir(ctx.supv, 'penalidades/pn_s', { z: 1 }));
// secretosGlobal y configuracion siguen siendo solo-admin para escribir
await esperar('edgr NO escribe configuracionGlobal', 'denegado', escribir(ctx.edgr, 'configuracionGlobal/1', { id: 1 }));

// ---------- 3d) Revision etapa 6: topes de ts a futuro y docId de pilotos ----------
await esperar('lapida con ts a futuro (+1 dia) se rechaza', 'denegado', escribir(ctx.editor, 'borrados/gastos__f1', lap('gastos', 'f1', { ts: Date.now() + 86400000 })));
await esperar('lapida con id de 101 caracteres se rechaza', 'denegado', escribir(ctx.editor, 'borrados/gastos__' + 'y'.repeat(101), lap('gastos', 'y'.repeat(101))));
await esperar('lapida con ts <= 0 se rechaza', 'denegado', escribir(ctx.editor, 'borrados/gastos__f2', lap('gastos', 'f2', { ts: 0 })));
await esperar('meta/cambios con ts a futuro (+1 dia) se rechaza', 'denegado', escribir(ctx.editor, 'meta/cambios', aviso({ ts: Date.now() + 86400000 })));
await esperar('pilotos: docId fuera de lote_N se rechaza (editor)', 'denegado', escribir(ctx.editor, 'pilotos/basura_1', { items: [] }));
await esperar('pilotos: docId lote_12 permitido (editor)', 'permitido', escribir(ctx.editor, 'pilotos/lote_12', { items: [] }));
await esperar('pilotos: docId lote_12345 (5 digitos) se rechaza', 'denegado', escribir(ctx.editor, 'pilotos/lote_12345', { items: [] }));

// ---------- 3e) Revision etapa 6 (pendientes): auditoria_cache y cascadas ----------
const acOk = (dni, extra = {}) => ({ dni, auditadoEn: new Date().toISOString(), positivo: false, ...extra });
await esperar('editor escribe auditoria_cache con forma valida', 'permitido', escribir(ctx.editor, 'auditoria_cache/30111222', acOk('30111222')));
await esperar('auditoria_cache con dni distinto al docId se rechaza', 'denegado', escribir(ctx.editor, 'auditoria_cache/30111223', acOk('999')));
await esperar('auditoria_cache sin auditadoEn se rechaza', 'denegado', escribir(ctx.editor, 'auditoria_cache/30111224', { dni: '30111224' }));
await esperar('auditoria_cache con auditadoEn no-string se rechaza', 'denegado', escribir(ctx.editor, 'auditoria_cache/30111225', { dni: '30111225', auditadoEn: 123 }));
await esperar('editor NO borra auditoria_cache', 'denegado', () => deleteDoc(doc(ctx.editor.firestore(), 'auditoria_cache/30111222')));
await esperar('admin borra auditoria_cache', 'permitido', () => deleteDoc(doc(ctx.admin.firestore(), 'auditoria_cache/30111222')));

await env.cleanup();

console.log(`[${ETIQUETA}] OK=${ok} FALLOS=${fallos.length}`);
for (const f of fallos) console.log('  ✗ ' + f);
process.exit(fallos.length ? 1 : 0);
