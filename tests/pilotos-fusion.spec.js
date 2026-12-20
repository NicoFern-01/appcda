import { test, expect } from '@playwright/test';

// ============================================================
// Sincronización COMPLETA de pilotos con FUSIÓN (lotes `pilotos/lote_N`).
//  (a) equipo viejo vs nuevo: no se pierde nada de la nube, no se borra ningún lote
//  (b) nube vacía + local con datos => se suben (1 lote)
//  (c) local vacío + nube con datos => 0 escrituras y el local se llena
//  (d) sin cambios => 0 commits de pilotos y 1 sola lectura de 'pilotos'
//  (e) versiones: local mayor sube / nube mayor baja sin pisar a otros / empate igual => 0 escrituras
//  (f) lápida: ts >= updatedAt => se elimina local y no se sube; lápida más vieja => se sube
//  (g) importación de padrón (importadoEn) + sincronizarPilotosConFirestore
//  (h) orden numérico de lotes y escritura diferencial
//  (i) eliminar escribe lápida y solo reescribe los lotes afectados
//  (j) docs legados no-lote se fusionan y se borran
//  (k) getDocs de pilotos falla => 0 escrituras, sync incompleta, local intacto
// Sin red ni credenciales: Firebase se simula con un runtime falso (nunca se toca Firestore real).
// ============================================================

const T0 = Date.UTC(2024, 0, 1);
const T1 = Date.UTC(2025, 0, 1);
const iso = (ms) => new Date(ms).toISOString();
const idP = (n) => 'p' + String(n).padStart(4, '0');
const piloto = (n, extra = {}) => ({
  id: idP(n), dni: String(20000000 + n), nombre: `Piloto ${n}`, version: 1, updatedAt: iso(T0), ...extra,
});
const rango = (desde, hasta, extra = {}) =>
  Array.from({ length: hasta - desde }, (_, i) => piloto(desde + i, extra));

/** Arma los docs `lote_N` (hasta 200 items) tal como los deja la app. */
function lotes(lista, { importadoEn } = {}) {
  const out = {};
  for (let i = 0; i < lista.length; i += 200) {
    out[`lote_${i / 200}`] = {
      items: lista.slice(i, i + 200),
      total: Math.min(200, lista.length - i),
      updatedAt: T0,
      ...(importadoEn ? { importadoEn } : {}),
    };
  }
  return out;
}

async function abrirApp(page) {
  // Runtime inerte desde ANTES de que cargue la página: el arranque no toca la nube.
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
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** Reemplaza el store local 'pilotos' por `lista` (escritura directa a IndexedDB) y limpia marcas. */
async function sembrarLocal(page, lista, { ultimaSyncOk } = {}) {
  await page.evaluate(async ({ lista: items, ok }) => {
    const db = await window.openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('pilotos', 'readwrite');
      const st = tx.objectStore('pilotos');
      st.clear();
      items.forEach((p) => st.put(p));
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    window.__CDA_MODULES__.persistencia.invalidarCache('pilotos');
    ['cda_sync_pendiente', 'cda_ultima_sync_ok', 'cda_sync_lease', 'cda_padron_import_ts', 'cda_borrados_pendientes']
      .forEach((k) => localStorage.removeItem(k));
    if (ok) localStorage.setItem('cda_ultima_sync_ok', ok);
  }, { lista, ok: ultimaSyncOk || null });
}

/**
 * Runtime falso con estado: los commits de writeBatch y los setDoc/deleteDoc SE APLICAN a `datos`,
 * así se puede verificar el estado final de la nube. getDocs devuelve los docs en orden LEXICOGRÁFICO
 * (lote_0, lote_1, lote_10, lote_11, lote_2…), como Firestore ordena por ID.
 *  - window.__LOG__   : { reads:{col:n}, sets:[{path,data}], deletes:[path], batches:[[{tipo,col,id,data}]] }
 *  - window.__DATOS__ : estado de la nube
 *  - window.__FALLA_PILOTOS__ : si es true, getDocs('pilotos') lanza
 *  - window.__HOOK_PILOTOS__  : función async que corre UNA vez justo después de leer 'pilotos'
 *  - window.__CLEARS__ : cantidad de clear() sobre el object store 'pilotos' de IndexedDB
 *  - window.__nubePilotos() / window.__leerLocal() : items de la nube (orden numérico) / pilotos locales
 */
async function instalarRuntime(page, colecciones = {}) {
  await page.evaluate((cols) => {
    const clonar = (x) => JSON.parse(JSON.stringify(x));
    const datos = clonar(cols);
    const log = { reads: {}, sets: [], deletes: [], batches: [] };
    const snapDe = (nombre) => {
      const docs = datos[nombre] || {};
      // Snapshot INMUTABLE (como el de Firestore real): copia los datos al leer, no al llamar data().
      const lista = Object.keys(docs).sort().map((id) => { const copia = clonar(docs[id]); return { id, data: () => clonar(copia) }; });
      return { empty: lista.length === 0, size: lista.length, forEach: (cb) => lista.forEach(cb) };
    };
    const aplicar = (tipo, col, id, data) => {
      if (tipo === 'set') (datos[col] = datos[col] || {})[id] = clonar(data);
      else if (datos[col]) delete datos[col][id];
    };
    const stub = {
      useFirebase: true,
      dbFirebase: {},
      auth: { currentUser: { uid: 'e2e' } },
      collection: (_db, nombre) => ({ nombre }),
      doc: (_db, col, id) => ({ col, id: String(id), path: `${col}/${id}` }),
      getDocs: async (ref) => {
        log.reads[ref.nombre] = (log.reads[ref.nombre] || 0) + 1;
        if (ref.nombre === 'pilotos' && window.__FALLA_PILOTOS__) throw new Error('network-error');
        const snap = snapDe(ref.nombre);
        if (ref.nombre === 'pilotos' && window.__HOOK_PILOTOS__) {
          const h = window.__HOOK_PILOTOS__;
          window.__HOOK_PILOTOS__ = null;
          await h();
        }
        return snap;
      },
      setDoc: async (ref, data) => {
        log.sets.push({ path: ref.path, data: clonar(data) });
        aplicar('set', ref.col, ref.id, data);
      },
      deleteDoc: async (ref) => {
        log.deletes.push(ref.path);
        aplicar('delete', ref.col, ref.id);
      },
      writeBatch: () => {
        const ops = [];
        return {
          set: (ref, data) => ops.push({ tipo: 'set', col: ref.col, id: ref.id, data: clonar(data) }),
          delete: (ref) => ops.push({ tipo: 'delete', col: ref.col, id: ref.id }),
          commit: async () => {
            log.batches.push(ops);
            ops.forEach((o) => aplicar(o.tipo, o.col, o.id, o.data));
          },
        };
      },
    };
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => stub, set: () => {}, configurable: true });
    window.__LOG__ = log;
    window.__DATOS__ = datos;
    window.__FALLA_PILOTOS__ = false;
    window.__HOOK_PILOTOS__ = null;
    window.__CLEARS__ = 0;
    if (!IDBObjectStore.prototype.__clearEnvuelto) {
      const original = IDBObjectStore.prototype.clear;
      IDBObjectStore.prototype.clear = function () {
        if (this.name === 'pilotos') window.__CLEARS__++;
        return original.apply(this, arguments);
      };
      IDBObjectStore.prototype.__clearEnvuelto = true;
    }
    window.__nubePilotos = () => {
      const docs = datos.pilotos || {};
      return Object.keys(docs)
        .filter((i) => /^lote_\d+$/.test(i))
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .flatMap((i) => docs[i].items || []);
    };
    window.__leerLocal = async () => {
      const db = await window.openDB();
      return new Promise((resolve, reject) => {
        const req = db.transaction('pilotos', 'readonly').objectStore('pilotos').getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    };
  }, colecciones);
}

const sincronizar = (page) => page.evaluate(() => window.__CDA_MODULES__.persistencia.sincronizarLocalAFirebase());

/** Resumen de TODO lo que se escribió/borró en la colección 'pilotos'. */
const resumenPilotos = (page) => page.evaluate(() => {
  const ops = window.__LOG__.batches.flat().filter((o) => o.col === 'pilotos');
  return {
    sets: ops.filter((o) => o.tipo === 'set').map((o) => ({
      id: o.id, n: o.data.items.length, total: o.data.total, importadoEn: o.data.importadoEn, ids: o.data.items.map((i) => String(i.id)),
    })),
    deletes: ops.filter((o) => o.tipo === 'delete').map((o) => o.id),
    commits: window.__LOG__.batches.filter((b) => b.some((o) => o.col === 'pilotos')).length,
    setDocs: window.__LOG__.sets.filter((s) => s.path.startsWith('pilotos/')).length,
    deleteDocs: window.__LOG__.deletes.filter((p) => p.startsWith('pilotos/')).length,
    lecturas: window.__LOG__.reads.pilotos || 0,
  };
});

const idsNube = (page) => page.evaluate(() => window.__nubePilotos().map((p) => String(p.id)));
const itemsNube = (page) => page.evaluate(() => window.__nubePilotos());
const idsLocal = (page) => page.evaluate(async () => (await window.__leerLocal()).map((p) => String(p.id)).sort());
const lsGet = (page, k) => page.evaluate((c) => localStorage.getItem(c), k);

test.describe('Pilotos — sync completa con fusión', () => {
  test('(a) equipo viejo vs nuevo: la nube conserva los 450, el local recibe los 50 ajenos y no se borra ningún lote', async ({ page }) => {
    const nube = Array.from({ length: 450 }, (_, i) => piloto(i, { version: 2, updatedAt: iso(T1), nombre: `Nube ${i}` }));
    const local = rango(0, 400); // v1, más viejos; faltan p0400..p0449
    await abrirApp(page);
    await sembrarLocal(page, local);
    await instalarRuntime(page, { pilotos: lotes(nube) });

    await sincronizar(page);

    const esperados = Array.from({ length: 450 }, (_, i) => idP(i));
    expect([...(await idsNube(page))].sort()).toEqual(esperados);
    expect((await itemsNube(page)).every((p) => p.version === 2)).toBe(true); // la nube no fue pisada por lo viejo
    const r = await resumenPilotos(page);
    expect(r.deletes).toEqual([]);
    expect(r.sets).toEqual([]);
    expect(r.commits).toBe(0);
    expect(r.setDocs + r.deleteDocs).toBe(0);
    expect(await page.evaluate(() => Object.keys(window.__DATOS__.pilotos).sort())).toEqual(['lote_0', 'lote_1', 'lote_2']);

    await expect.poll(async () => (await idsLocal(page)).length).toBe(450);
    expect(await idsLocal(page)).toEqual(esperados);
    const locales = await page.evaluate(() => window.__leerLocal());
    expect(locales.find((p) => p.id === 'p0000')).toMatchObject({ version: 2, nombre: 'Nube 0' });
    expect(locales.find((p) => p.id === 'p0420')).toMatchObject({ version: 2, nombre: 'Nube 420' });
  });

  test('(b) nube vacía + local con 10 pilotos => se suben en 1 lote', async ({ page }) => {
    await abrirApp(page);
    await sembrarLocal(page, rango(0, 10));
    await instalarRuntime(page, {});

    await sincronizar(page);

    const r = await resumenPilotos(page);
    expect(r.sets).toHaveLength(1);
    expect(r.sets[0]).toMatchObject({ id: 'lote_0', n: 10, total: 10 });
    expect(r.sets[0].importadoEn).toBeUndefined();
    expect(r.deletes).toEqual([]);
    expect(r.lecturas).toBe(1);
    expect((await idsNube(page)).sort()).toEqual(rango(0, 10).map((p) => p.id));
    expect(await idsLocal(page)).toHaveLength(10);
  });

  test('(c) local vacío + nube con datos => 0 escrituras a pilotos y el local se llena desde la nube', async ({ page }) => {
    const nube = rango(0, 300);
    await abrirApp(page);
    await sembrarLocal(page, []);
    await instalarRuntime(page, { pilotos: lotes(nube) });

    await sincronizar(page);

    const r = await resumenPilotos(page);
    expect(r.sets).toEqual([]);
    expect(r.deletes).toEqual([]);
    expect(r.commits).toBe(0);
    expect(r.setDocs + r.deleteDocs).toBe(0);
    expect(r.lecturas).toBe(1);
    await expect.poll(async () => (await idsLocal(page)).length).toBe(300);
    expect(await idsLocal(page)).toEqual(nube.map((p) => p.id));
    expect(await idsNube(page)).toHaveLength(300);
  });

  test('(d) sin cambios (600 pilotos iguales, 3 lotes) => 0 commits de pilotos y 1 sola lectura de la colección', async ({ page }) => {
    const lista = rango(0, 600);
    await abrirApp(page);
    await sembrarLocal(page, lista);
    await instalarRuntime(page, { pilotos: lotes(lista) });

    await sincronizar(page);

    const r = await resumenPilotos(page);
    expect(r.commits).toBe(0);
    expect(r.sets).toEqual([]);
    expect(r.deletes).toEqual([]);
    expect(r.setDocs + r.deleteDocs).toBe(0);
    expect(r.lecturas).toBe(1);
    expect(await lsGet(page, 'cda_ultima_sync_ok')).not.toBeNull();
    expect(await page.evaluate(() => window.__CLEARS__)).toBe(0);
  });

  test('(e1) versión local mayor gana y se sube: solo se reescribe el lote afectado', async ({ page }) => {
    const nube = rango(0, 450);
    const local = rango(0, 450);
    local[250] = piloto(250, { version: 3, updatedAt: iso(T1), nombre: 'Local nuevo' });
    await abrirApp(page);
    await sembrarLocal(page, local);
    await instalarRuntime(page, { pilotos: lotes(nube) });

    await sincronizar(page);

    const r = await resumenPilotos(page);
    expect(r.sets.map((s) => s.id)).toEqual(['lote_1']);
    expect(r.deletes).toEqual([]);
    const items = await itemsNube(page);
    expect(items).toHaveLength(450);
    expect(items.find((p) => p.id === 'p0250')).toMatchObject({ version: 3, nombre: 'Local nuevo' });
    expect(items.filter((p) => p.version === 1)).toHaveLength(449);
  });

  test('(e2) versión de la nube mayor baja a local sin pisar otros pilotos ni vaciar el store', async ({ page }) => {
    const nube = rango(0, 250);
    nube[10] = piloto(10, { version: 3, updatedAt: iso(T1), nombre: 'Nube nueva' });
    const local = [...rango(0, 250), piloto(900, { updatedAt: iso(T1), nombre: 'Solo local' })];
    await abrirApp(page);
    await sembrarLocal(page, local);
    await instalarRuntime(page, { pilotos: lotes(nube) });
    // Un piloto local agregado "durante" la sync (después de leer la nube): no debe perderse.
    await page.evaluate(() => {
      window.__HOOK_PILOTOS__ = async () => {
        const db = await window.openDB();
        await new Promise((resolve, reject) => {
          const tx = db.transaction('pilotos', 'readwrite');
          tx.objectStore('pilotos').put({ id: 'pDurante', dni: '777', nombre: 'Durante', version: 1 });
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        });
      };
    });

    await sincronizar(page);

    const r = await resumenPilotos(page);
    // Solo lote_1 (donde cae el piloto local-only #251). lote_0 NO se toca: p0010 v3 de la nube no se pisa.
    expect(r.sets.map((s) => s.id)).toEqual(['lote_1']);
    expect(r.deletes).toEqual([]);
    const items = await itemsNube(page);
    expect(items.find((p) => p.id === 'p0010')).toMatchObject({ version: 3, nombre: 'Nube nueva' });
    expect(items.find((p) => p.id === 'p0900')).toBeTruthy();
    await expect.poll(async () => (await idsLocal(page)).length).toBe(252);
    const locales = await page.evaluate(() => window.__leerLocal());
    expect(locales.find((p) => p.id === 'p0010')).toMatchObject({ version: 3, nombre: 'Nube nueva' });
    expect(locales.find((p) => p.id === 'pDurante')).toBeTruthy();
    expect(locales.find((p) => p.id === 'p0200')).toBeTruthy(); // un no tocado sigue
    expect(await page.evaluate(() => window.__CLEARS__)).toBe(0);
  });

  test('(e3) empate con contenido igual => 0 escrituras y no se hace clear() del store local', async ({ page }) => {
    const lista = rango(0, 300);
    await abrirApp(page);
    await sembrarLocal(page, lista);
    await instalarRuntime(page, { pilotos: lotes(lista) });

    await sincronizar(page);

    const r = await resumenPilotos(page);
    expect(r.commits).toBe(0);
    expect(r.setDocs + r.deleteDocs).toBe(0);
    expect(await page.evaluate(() => window.__CLEARS__)).toBe(0);
    expect(await idsLocal(page)).toEqual(lista.map((p) => p.id));
  });

  test('(f) lápida: ts >= updatedAt elimina el local y no lo sube; lápida más vieja => se sube; nunca borra lo que está en la nube', async ({ page }) => {
    const base = rango(0, 3);
    const tsLapida = Date.UTC(2024, 5, 1);
    const local = [
      ...base,
      piloto(100, { updatedAt: iso(Date.UTC(2024, 4, 1)) }),  // pA: lápida (jun) >= updatedAt (may) => se elimina
      piloto(101, { updatedAt: iso(Date.UTC(2024, 8, 1)) }),  // pB: lápida más vieja que su updatedAt => se sube
      piloto(102, { updatedAt: undefined }),                  // pC: sin updatedAt (ts 0) con lápida => se elimina
    ];
    delete local[5].updatedAt;
    const lap = (id, ts) => ({ store: 'pilotos', id, ts });
    await abrirApp(page);
    await sembrarLocal(page, local);
    await instalarRuntime(page, {
      pilotos: lotes(base),
      borrados: {
        pilotos__p0100: lap('p0100', tsLapida),
        pilotos__p0101: lap('p0101', tsLapida),
        pilotos__p0102: lap('p0102', tsLapida),
        pilotos__p0001: lap('p0001', Date.now() + 60000), // existe en la nube: la lápida no lo borra
      },
    });

    await sincronizar(page);

    const nubeIds = await idsNube(page);
    expect(nubeIds).toContain('p0101');
    expect(nubeIds).not.toContain('p0100');
    expect(nubeIds).not.toContain('p0102');
    expect(nubeIds).toContain('p0001');
    await expect.poll(() => idsLocal(page)).toEqual(['p0000', 'p0001', 'p0002', 'p0101']);
  });

  test('(g1) importación de padrón en la nube: se descartan locales viejos ausentes; el posterior se sube; 2da sync no descarta nada', async ({ page }) => {
    const E = Date.UTC(2025, 5, 1);
    const base = rango(0, 3);
    const local = [
      ...base,
      piloto(100, { updatedAt: iso(E - 1000) }),    // anterior a la importación => descartado
      piloto(101),                                  // sin updatedAt => descartado
      piloto(102, { updatedAt: iso(E) }),           // igual a E (<= E) => descartado
      piloto(103, { updatedAt: iso(E + 60000) }),   // posterior => se sube
    ];
    delete local[4].updatedAt; // p0101
    delete local[4].version;
    await abrirApp(page);
    await sembrarLocal(page, local); // sin 'cda_padron_import_ts'
    await instalarRuntime(page, { pilotos: lotes(base, { importadoEn: E }) });

    await sincronizar(page);

    expect((await idsNube(page)).sort()).toEqual(['p0000', 'p0001', 'p0002', 'p0103']);
    const r = await resumenPilotos(page);
    expect(r.sets.map((s) => s.id)).toEqual(['lote_0']);
    expect(r.sets[0].importadoEn).toBe(E); // el lote reescrito conserva la época
    expect(await lsGet(page, 'cda_padron_import_ts')).toBe(String(E));
    await expect.poll(() => idsLocal(page)).toEqual(['p0000', 'p0001', 'p0002', 'p0103']);

    // Segunda sync: un piloto local viejo y ausente en la nube YA NO se descarta (época local == E).
    await page.evaluate(async (p) => {
      const db = await window.openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('pilotos', 'readwrite');
        tx.objectStore('pilotos').put(p);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      window.__CDA_MODULES__.persistencia.invalidarCache('pilotos');
    }, piloto(104, { updatedAt: iso(E - 5000) }));
    await sincronizar(page);
    expect(await idsNube(page)).toContain('p0104');
    expect(await idsLocal(page)).toContain('p0104');
    expect(await lsGet(page, 'cda_padron_import_ts')).toBe(String(E));
    const items = await itemsNube(page);
    expect(items.map((p) => p.id).sort()).toEqual(['p0000', 'p0001', 'p0002', 'p0103', 'p0104']);
    const lote = await page.evaluate(() => window.__DATOS__.pilotos.lote_0);
    expect(lote.importadoEn).toBe(E);
  });

  test('(g2) sincronizarPilotosConFirestore(lista) escribe importadoEn en todos los lotes, borra los sobrantes y fija la época local', async ({ page }) => {
    const previos = rango(0, 1000); // 5 lotes en la nube
    const lista = rango(0, 450, { nombre: 'Importado' });
    await abrirApp(page);
    await sembrarLocal(page, []);
    await instalarRuntime(page, { pilotos: lotes(previos) });

    const antes = Date.now();
    const ok = await page.evaluate((l) => window.__CDA_MODULES__.persistencia.sincronizarPilotosConFirestore(l), lista);
    const despues = Date.now();

    expect(ok).toBe(true);
    const r = await resumenPilotos(page);
    expect(r.sets.map((s) => s.id)).toEqual(['lote_0', 'lote_1', 'lote_2']);
    const epocas = new Set(r.sets.map((s) => s.importadoEn));
    expect(epocas.size).toBe(1);
    const E = r.sets[0].importadoEn;
    expect(typeof E).toBe('number');
    expect(E).toBeGreaterThanOrEqual(antes);
    expect(E).toBeLessThanOrEqual(despues);
    expect(r.deletes.sort()).toEqual(['lote_3', 'lote_4']);
    expect(await lsGet(page, 'cda_padron_import_ts')).toBe(String(E));
    expect(await idsNube(page)).toHaveLength(450);
  });

  test('(h1) orden numérico: con 12 lotes devueltos en orden lexicográfico, guardar un piloto nuevo escribe 1 solo lote', async ({ page }) => {
    const lista = rango(0, 2300); // lote_0..lote_10 de 200, lote_11 de 100
    await abrirApp(page);
    await sembrarLocal(page, []);
    await instalarRuntime(page, { pilotos: lotes(lista) });
    expect(await page.evaluate(() => Object.keys(window.__DATOS__.pilotos).length)).toBe(12);

    const id = await page.evaluate(() =>
      window.__CDA_MODULES__.persistencia.guardar('pilotos', { dni: '99999999', nombre: 'Nuevo' }));

    const r = await resumenPilotos(page);
    expect(r.sets).toHaveLength(1);
    expect(r.sets[0]).toMatchObject({ id: 'lote_11', n: 101 });
    expect(r.deletes).toEqual([]);
    expect(r.lecturas).toBe(1);
    const ids = await idsNube(page);
    expect(ids).toHaveLength(2301);
    expect(ids.slice(0, 2300)).toEqual(lista.map((p) => p.id)); // el orden de los existentes no cambió
    expect(ids[2300]).toBe(String(id));
  });

  test('(h2) editar un piloto del lote_3 reescribe solo lote_3', async ({ page }) => {
    const lista = rango(0, 2300);
    await abrirApp(page);
    await sembrarLocal(page, []);
    await instalarRuntime(page, { pilotos: lotes(lista) });

    await page.evaluate((p) => window.__CDA_MODULES__.persistencia.guardar('pilotos', p), { ...piloto(650), nombre: 'Editado' });

    const r = await resumenPilotos(page);
    expect(r.sets.map((s) => s.id)).toEqual(['lote_3']);
    expect(r.deletes).toEqual([]);
    expect(r.sets[0].n).toBe(200);
    const items = await itemsNube(page);
    expect(items).toHaveLength(2300);
    expect(items.map((p) => p.id)).toEqual(lista.map((p) => p.id));
    expect(items.find((p) => p.id === 'p0650')).toMatchObject({ nombre: 'Editado', version: 2 });
  });

  test('(i) eliminar escribe la lápida y solo reescribe los lotes posteriores afectados', async ({ page }) => {
    await abrirApp(page);
    await sembrarLocal(page, []);
    await instalarRuntime(page, { pilotos: lotes(rango(0, 450)) });

    // 1) Eliminar el ÚLTIMO piloto: solo cambia lote_2.
    await page.evaluate(() => window.__CDA_MODULES__.persistencia.eliminar('pilotos', 'p0449'));
    let r = await resumenPilotos(page);
    expect(r.sets.map((s) => s.id)).toEqual(['lote_2']);
    expect(r.deletes).toEqual([]);
    const lapida1 = await page.evaluate(() => window.__LOG__.sets.find((s) => s.path === 'borrados/pilotos__p0449'));
    expect(lapida1.data).toMatchObject({ store: 'pilotos', id: 'p0449' });
    expect(typeof lapida1.data.ts).toBe('number');

    // 2) Eliminar uno del lote_1: lote_1 y lote_2 cambian (desplazamiento), lote_0 NO.
    await page.evaluate(() => { window.__LOG__.batches.length = 0; window.__LOG__.sets.length = 0; });
    await page.evaluate(() => window.__CDA_MODULES__.persistencia.eliminar('pilotos', 'p0250'));
    r = await resumenPilotos(page);
    expect(r.sets.map((s) => s.id)).toEqual(['lote_1', 'lote_2']);
    expect(r.sets[0].n).toBe(200);
    expect(r.sets[0].ids).not.toContain('p0250');
    expect(r.sets[0].ids).toContain('p0400');
    expect(r.deletes).toEqual([]);
    const lapida2 = await page.evaluate(() => window.__LOG__.sets.find((s) => s.path === 'borrados/pilotos__p0250'));
    expect(lapida2.data).toMatchObject({ store: 'pilotos', id: 'p0250' });
    const ids = await idsNube(page);
    expect(ids).toHaveLength(448);
    expect(ids).not.toContain('p0250');
    expect(ids).not.toContain('p0449');
  });

  test('(j) doc legado no-lote (pilotos/abc) se fusiona dentro de un lote y el doc legado se borra', async ({ page }) => {
    const base = rango(0, 2);
    await abrirApp(page);
    await sembrarLocal(page, base);
    await instalarRuntime(page, {
      pilotos: { ...lotes(base), abc: { dni: '555', nombre: 'Legado' } },
    });

    await sincronizar(page);

    const r = await resumenPilotos(page);
    expect(r.sets.map((s) => s.id)).toEqual(['lote_0']);
    expect(r.sets[0].ids).toEqual(['p0000', 'p0001', 'abc']);
    expect(r.deletes).toEqual(['abc']);
    expect(await page.evaluate(() => Object.keys(window.__DATOS__.pilotos).sort())).toEqual(['lote_0']);
    const items = await itemsNube(page);
    expect(items.find((p) => p.id === 'abc')).toMatchObject({ dni: '555', nombre: 'Legado' });
    await expect.poll(() => idsLocal(page)).toEqual(['abc', 'p0000', 'p0001']);
  });

  test('(k) getDocs de pilotos falla => 0 escrituras, sync incompleta (sin cda_ultima_sync_ok nuevo) y el local queda intacto', async ({ page }) => {
    const local = rango(0, 10);
    await abrirApp(page);
    await sembrarLocal(page, local, { ultimaSyncOk: '111' });
    await instalarRuntime(page, { pilotos: lotes(rango(0, 300)) });
    await page.evaluate(() => { window.__FALLA_PILOTOS__ = true; });

    await sincronizar(page);

    const r = await resumenPilotos(page);
    expect(r.sets).toEqual([]);
    expect(r.deletes).toEqual([]);
    expect(r.commits).toBe(0);
    expect(r.setDocs + r.deleteDocs).toBe(0);
    expect(await lsGet(page, 'cda_ultima_sync_ok')).toBe('111'); // no se renovó
    expect(await lsGet(page, 'cda_sync_pendiente')).not.toBeNull(); // se reintentará
    expect(await idsLocal(page)).toEqual(local.map((p) => p.id));
    expect(await idsNube(page)).toHaveLength(300);
  });
});
