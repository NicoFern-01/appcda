import { test, expect } from '@playwright/test';

// ============================================================
// Etapa 5A — sync que cuida la cuota gratuita de Firestore.
//  (a) registros iguales en local y nube => 0 setDoc
//  (b) local más nuevo => sube solo ese
//  (c) empate con contenido distinto => sube
//  (d) 1 getDocs por colección en una sync completa (no 2)
//  (e) throttle de 20 min (con forzar:true y con 'cda_sync_pendiente' corre)
//  (f) lease tomado por otra pestaña => no corre
//  (g) equipo nuevo (sin 'cda_ultima_sync_ok') => corre
// Sin red ni credenciales: Firebase se simula con un runtime falso con contadores.
// ============================================================

async function abrirApp(page) {
  // Runtime de Firebase inerte desde ANTES de que cargue la página: el arranque en
  // segundo plano (datos por defecto, migraciones) no toca la nube real ni se
  // mezcla con los contadores de cada test.
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia &&
    typeof window.openDB === 'function' &&
    typeof window._dispararSincronizacion === 'function');
  // Esperar el fin de la cadena de arranque en segundo plano (sync inicial, datos por
  // defecto y migraciones): si no, sus lecturas/escrituras se mezclan con las del test.
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** Crea 2 registros locales (sin nube) y devuelve sus copias tal como quedaron en IndexedDB. */
async function sembrarLocal(page) {
  return page.evaluate(async () => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => ({ useFirebase: false }), set: () => {}, configurable: true });
    const p = window.__CDA_MODULES__.persistencia;
    const sufijo = Date.now();
    const idA = await p.guardar('categoriasInventario', { nombre: 'Cuota A ' + sufijo, tipoBien: 'consumible', controlaTalles: false, activo: true });
    const idB = await p.guardar('categoriasInventario', { nombre: 'Cuota B ' + sufijo, tipoBien: 'consumible', controlaTalles: false, activo: true });
    p.invalidarCache('categoriasInventario');
    const A = await p.obtenerPorId('categoriasInventario', idA);
    const B = await p.obtenerPorId('categoriasInventario', idB);
    // guardar() sin nube marca 'cda_sync_pendiente': se limpia para controlar cada caso.
    localStorage.removeItem('cda_sync_pendiente');
    localStorage.removeItem('cda_ultima_sync_ok');
    localStorage.removeItem('cda_sync_lease');
    return { A, B };
  });
}

/** Runtime falso que cuenta lecturas (por colección) y escrituras. */
async function instalarRuntime(page, colecciones = {}) {
  await page.evaluate((cols) => {
    const datos = JSON.parse(JSON.stringify(cols));
    const log = { reads: {}, sets: [], deletes: [], batches: [] };
    const snapDe = (nombre) => {
      const docs = datos[nombre] || {};
      const lista = Object.keys(docs).map((id) => ({ id, data: () => JSON.parse(JSON.stringify(docs[id])) }));
      return { empty: lista.length === 0, size: lista.length, forEach: (cb) => lista.forEach(cb) };
    };
    const stub = {
      useFirebase: true,
      dbFirebase: {},
      auth: { currentUser: { uid: 'e2e' } },
      collection: (_db, nombre) => ({ nombre }),
      doc: (_db, col, id) => ({ col, id: String(id), path: `${col}/${id}` }),
      getDocs: async (ref) => {
        log.reads[ref.nombre] = (log.reads[ref.nombre] || 0) + 1;
        return snapDe(ref.nombre);
      },
      setDoc: async (ref, data) => {
        log.sets.push({ path: ref.path, data });
        (datos[ref.col] = datos[ref.col] || {})[ref.id] = JSON.parse(JSON.stringify(data));
      },
      deleteDoc: async (ref) => { log.deletes.push(ref.path); },
      writeBatch: () => {
        const ops = [];
        return {
          set: (ref, data) => ops.push({ tipo: 'set', id: ref.id, data }),
          delete: (ref) => ops.push({ tipo: 'delete', id: ref.id }),
          commit: async () => { log.batches.push(ops); },
        };
      },
    };
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => stub, set: () => {}, configurable: true });
    window.__LOG__ = log;
    window.__DATOS__ = datos;
  }, colecciones);
}

const docDe = (item) => ({ [String(item.id)]: item });

test.describe('Etapa 5A — sync y cuota', () => {
  test('(a) registros iguales en local y nube => 0 setDoc sobre ellos', async ({ page }) => {
    await abrirApp(page);
    const { A, B } = await sembrarLocal(page);
    await instalarRuntime(page, { categoriasInventario: { ...docDe(A), ...docDe(B) } });

    const sets = await page.evaluate(async () => {
      await window.__CDA_MODULES__.persistencia.sincronizarLocalAFirebase();
      return window.__LOG__.sets.map((s) => s.path);
    });

    expect(sets).not.toContain(`categoriasInventario/${A.id}`);
    expect(sets).not.toContain(`categoriasInventario/${B.id}`);
  });

  test('(b) local más nuevo => sube solo ese', async ({ page }) => {
    await abrirApp(page);
    const { A, B } = await sembrarLocal(page);
    const viejoA = { ...A, version: 0, updatedAt: '2000-01-01T00:00:00.000Z' };
    await instalarRuntime(page, { categoriasInventario: { ...docDe(viejoA), ...docDe(B) } });

    const sets = await page.evaluate(async () => {
      await window.__CDA_MODULES__.persistencia.sincronizarLocalAFirebase();
      return window.__LOG__.sets.map((s) => s.path);
    });

    expect(sets).toContain(`categoriasInventario/${A.id}`);
    expect(sets).not.toContain(`categoriasInventario/${B.id}`);
  });

  test('(c) empate con contenido distinto => sube y el local no se pisa', async ({ page }) => {
    await abrirApp(page);
    const { A, B } = await sembrarLocal(page);
    const distintoA = { ...A, nombre: 'Distinto en la nube' };
    await instalarRuntime(page, { categoriasInventario: { ...docDe(distintoA), ...docDe(B) } });

    const r = await page.evaluate(async (idA) => {
      const p = window.__CDA_MODULES__.persistencia;
      await p.sincronizarLocalAFirebase();
      p.invalidarCache('categoriasInventario');
      const local = await p.obtenerPorId('categoriasInventario', idA);
      return {
        sets: window.__LOG__.sets.map((s) => s.path),
        nombreLocal: local.nombre,
        nombreNube: window.__DATOS__.categoriasInventario[String(idA)].nombre,
      };
    }, A.id);

    expect(r.sets).toContain(`categoriasInventario/${A.id}`);
    expect(r.sets).not.toContain(`categoriasInventario/${B.id}`);
    expect(r.nombreLocal).toBe(A.nombre);
    expect(r.nombreNube).toBe(A.nombre);
  });

  test('(d) una sola lectura por colección en una sync completa', async ({ page }) => {
    await abrirApp(page);
    const { A } = await sembrarLocal(page);
    // Un doc solo en la nube fuerza la rama de bajada (antes releía la colección).
    const soloNube = { id: 424242, nombre: 'Solo nube', tipoBien: 'consumible', controlaTalles: false, activo: true, version: 1 };
    await instalarRuntime(page, { categoriasInventario: { ...docDe(A), ...docDe(soloNube) } });

    const reads = await page.evaluate(async () => {
      await window.__CDA_MODULES__.persistencia.sincronizarLocalAFirebase();
      return window.__LOG__.reads;
    });

    expect(reads.categoriasInventario).toBe(1);
    expect(reads.borrados).toBe(1);
    for (const [coleccion, n] of Object.entries(reads)) {
      expect(n, `lecturas de '${coleccion}'`).toBe(1);
    }
    // La bajada sigue funcionando con el snapshot reutilizado.
    const bajado = await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      p.invalidarCache('categoriasInventario');
      return p.obtenerPorId('categoriasInventario', 424242);
    });
    expect(bajado).not.toBeNull();
  });

  test('(e) throttle: la 2da sync automática se saltea; forzar:true y "pendiente" corren', async ({ page }) => {
    await abrirApp(page);
    const { A } = await sembrarLocal(page);
    await instalarRuntime(page, { categoriasInventario: docDe(A) });

    // 1ra sync automática (equipo sin marca): corre y deja 'cda_ultima_sync_ok'.
    const primera = await page.evaluate(async () => {
      await window._dispararSincronizacion();
      return { lecturas: Object.keys(window.__LOG__.reads).length, ok: localStorage.getItem('cda_ultima_sync_ok') };
    });
    expect(primera.lecturas).toBeGreaterThan(0);
    expect(primera.ok).not.toBeNull();

    // 2da automática dentro de 20 min y sin pendiente: se saltea.
    const segunda = await page.evaluate(async () => {
      window.__LOG__.reads = {};
      await window._dispararSincronizacion();
      return Object.keys(window.__LOG__.reads).length;
    });
    expect(segunda).toBe(0);

    // forzar:true ignora el throttle.
    const forzada = await page.evaluate(async () => {
      window.__LOG__.reads = {};
      await window._dispararSincronizacion({ forzar: true });
      return Object.keys(window.__LOG__.reads).length;
    });
    expect(forzada).toBeGreaterThan(0);

    // Con marca de pendiente corre aunque no haya pasado el throttle, y la limpia al terminar bien.
    const conPendiente = await page.evaluate(async () => {
      localStorage.setItem('cda_sync_pendiente', String(Date.now()));
      window.__LOG__.reads = {};
      await window._dispararSincronizacion();
      return { lecturas: Object.keys(window.__LOG__.reads).length, marca: localStorage.getItem('cda_sync_pendiente') };
    });
    expect(conPendiente.lecturas).toBeGreaterThan(0);
    expect(conPendiente.marca).toBeNull();
  });

  test('(f) lease tomado por otra pestaña => no sincroniza; lease vencido => sí', async ({ page }) => {
    await abrirApp(page);
    const { A } = await sembrarLocal(page);
    await instalarRuntime(page, { categoriasInventario: docDe(A) });

    const bloqueada = await page.evaluate(async () => {
      localStorage.setItem('cda_sync_lease', String(Date.now() - 10 * 1000));
      await window._dispararSincronizacion({ forzar: true });
      return Object.keys(window.__LOG__.reads).length;
    });
    expect(bloqueada).toBe(0);

    const vencido = await page.evaluate(async () => {
      localStorage.setItem('cda_sync_lease', String(Date.now() - 200 * 1000));
      await window._dispararSincronizacion({ forzar: true });
      return { lecturas: Object.keys(window.__LOG__.reads).length, lease: localStorage.getItem('cda_sync_lease') };
    });
    expect(vencido.lecturas).toBeGreaterThan(0);
    expect(vencido.lease).toBeNull(); // se suelta al terminar
  });

  test('(g) equipo nuevo (sin cda_ultima_sync_ok) sincroniza siempre', async ({ page }) => {
    await abrirApp(page);
    const { A } = await sembrarLocal(page);
    await instalarRuntime(page, { categoriasInventario: docDe(A) });

    const n = await page.evaluate(async () => {
      localStorage.removeItem('cda_ultima_sync_ok');
      localStorage.removeItem('cda_sync_pendiente');
      await window._dispararSincronizacion();
      return Object.keys(window.__LOG__.reads).length;
    });
    expect(n).toBeGreaterThan(0);
  });
});
