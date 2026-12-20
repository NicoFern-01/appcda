import { test, expect } from '@playwright/test';

// ============================================================
// Tiempo límite de escrituras a la nube (conLimiteNube / escrituraNubeEnSync)
// y ventana de 90 días de lápidas (cargarLapidas).
//  (a) setDoc que nunca resuelve: guardar() resuelve igual, queda en IndexedDB,
//      queda cda_sync_pendiente y NO se escribe el aviso meta/cambios.
//  (b) deleteDoc que nunca resuelve: eliminar() resuelve y el borrado queda en cola.
//  (c) setDoc de la lápida que nunca resuelve: queda en cola con lapida:true.
//  (d) sync completa con nube colgada: termina rápido, un solo setDoc, sin sync OK.
//  (e) una segunda sync con red sana sube los 5 (la bandera de aborto se reinicia).
//  (f) lápidas: consulta where('ts','>', ahora-90d); la de 100 días no se aplica, la de 10 sí.
//  (g) sin query/where se lee la colección 'borrados' completa (compatibilidad).
// Sin red ni credenciales: Firebase se simula con un runtime falso (nunca se toca Firestore real).
// ============================================================

const DIA = 24 * 60 * 60 * 1000;

async function abrirApp(page) {
  // Runtime inerte y límite de nube corto desde ANTES de que cargue la página.
  await page.addInitScript(() => {
    window.__CDA_LIMITE_NUBE_MS__ = 300;
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia && typeof window.openDB === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => Promise.race([window.__CDA_ARRANQUE__, new Promise((r) => setTimeout(r, 4000))]));
}

/**
 * Runtime falso con estado.
 *  opciones.setDocCuelga   : null | 'todo' | 'borrados'  (setDoc que nunca resuelve; se registra igual)
 *  opciones.deleteDocCuelga: boolean
 *  opciones.conQuery       : true => implementa rt.query / rt.where
 * window.__LOG__ = { sets:[{path,data}], deletes:[path], queries:[{col,campo,op,valor}], lecturasCompletas:[col] }
 * window.__MODO__ permite cambiar el comportamiento a mitad de test.
 */
async function instalarRuntime(page, colecciones = {}, opciones = {}) {
  await page.evaluate(({ cols, op }) => {
    const clonar = (x) => JSON.parse(JSON.stringify(x));
    const datos = clonar(cols);
    const log = { sets: [], deletes: [], queries: [], lecturasCompletas: [] };
    const modo = { setDocCuelga: op.setDocCuelga || null, deleteDocCuelga: !!op.deleteDocCuelga };
    const nunca = () => new Promise(() => {});
    const snapDe = (nombre, filtro) => {
      const docs = datos[nombre] || {};
      let lista = Object.keys(docs).sort().map((id) => { const copia = clonar(docs[id]); return { id, data: () => clonar(copia) }; });
      if (filtro) {
        lista = lista.filter((d) => {
          const v = d.data()[filtro.campo];
          return filtro.op === '>' ? v > filtro.valor : true;
        });
      }
      return { empty: lista.length === 0, size: lista.length, forEach: (cb) => lista.forEach(cb) };
    };
    const stub = {
      useFirebase: true,
      dbFirebase: {},
      auth: { currentUser: { uid: 'e2e' } },
      collection: (_db, nombre) => ({ nombre }),
      doc: (_db, col, id) => ({ col, id: String(id), path: `${col}/${id}` }),
      getDocs: async (ref) => {
        if (ref.filtro) log.queries.push({ col: ref.nombre, ...ref.filtro });
        else log.lecturasCompletas.push(ref.nombre);
        return snapDe(ref.nombre, ref.filtro);
      },
      setDoc: (ref, data) => {
        log.sets.push({ path: ref.path, data });
        if (modo.setDocCuelga === 'todo' || (modo.setDocCuelga === 'borrados' && ref.col === 'borrados')) return nunca();
        (datos[ref.col] = datos[ref.col] || {})[ref.id] = clonar(data);
        return Promise.resolve();
      },
      deleteDoc: (ref) => {
        log.deletes.push(ref.path);
        if (modo.deleteDocCuelga) return nunca();
        if (datos[ref.col]) delete datos[ref.col][ref.id];
        return Promise.resolve();
      },
      writeBatch: () => {
        const ops = [];
        return {
          set: (ref, data) => ops.push({ tipo: 'set', ref, data }),
          delete: (ref) => ops.push({ tipo: 'delete', ref }),
          commit: async () => {
            ops.forEach((o) => {
              if (o.tipo === 'set') (datos[o.ref.col] = datos[o.ref.col] || {})[o.ref.id] = clonar(o.data);
              else if (datos[o.ref.col]) delete datos[o.ref.col][o.ref.id];
            });
          },
        };
      },
    };
    if (op.conQuery) {
      stub.where = (campo, opr, valor) => ({ campo, op: opr, valor });
      stub.query = (col, cond) => ({ nombre: col.nombre, filtro: cond });
    }
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => stub, set: () => {}, configurable: true,
    });
    window.__LOG__ = log;
    window.__DATOS__ = datos;
    window.__MODO__ = modo;
  }, { cols: colecciones, op: opciones });
}

/** Deja IndexedDB solo con `items` en 'categorias' (todos los demás stores vacíos) y limpia marcas. */
async function sembrarCategorias(page, items) {
  await page.evaluate(async (lista) => {
    const db = await window.openDB();
    const nombres = Array.from(db.objectStoreNames);
    await new Promise((resolve, reject) => {
      const tx = db.transaction(nombres, 'readwrite');
      nombres.forEach((n) => tx.objectStore(n).clear());
      lista.forEach((it) => tx.objectStore('categorias').put(it));
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    nombres.forEach((n) => window.__CDA_MODULES__.persistencia.invalidarCache(n));
    ['cda_sync_pendiente', 'cda_ultima_sync_ok', 'cda_sync_lease', 'cda_borrados_pendientes']
      .forEach((k) => localStorage.removeItem(k));
  }, items);
}

const cat = (n, extra = {}) => ({ id: 9000 + n, nombre: `Cat ${n}`, version: 1, updatedAt: '2020-01-01T00:00:00.000Z', ...extra });

test.describe('Tiempo límite de nube y ventana de lápidas', () => {
  test('(a) setDoc colgado: guardar resuelve, queda local y pendiente, sin aviso meta/cambios', async ({ page }) => {
    await abrirApp(page);
    await sembrarCategorias(page, []);
    await instalarRuntime(page, {}, { setDocCuelga: 'todo' });

    const r = await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      const t0 = Date.now();
      const id = await p.guardar('categorias', { nombre: 'X' });
      const ms = Date.now() - t0;
      p.invalidarCache('categorias');
      const local = await p.obtenerPorId('categorias', id);
      return {
        ms,
        nombre: local && local.nombre,
        pendiente: localStorage.getItem('cda_sync_pendiente'),
        setsDoc: window.__LOG__.sets.map((s) => s.path),
        id,
      };
    });

    expect(r.ms).toBeLessThan(3000);
    expect(r.nombre).toBe('X');
    expect(r.pendiente).not.toBeNull();
    expect(r.setsDoc).toEqual([`categorias/${r.id}`]);

    // El aviso se debounce 2,5 s: si anotarCambioParaAviso se hubiera llamado, aparecería antes de 4 s.
    await page.evaluate(() => new Promise((res) => setTimeout(res, 4000)));
    const sets = await page.evaluate(() => window.__LOG__.sets.map((s) => s.path));
    expect(sets.filter((p) => p === 'meta/cambios')).toEqual([]);
  });

  test('(b) deleteDoc colgado: eliminar resuelve, borra local y deja el borrado en cola', async ({ page }) => {
    await abrirApp(page);
    await sembrarCategorias(page, [cat(1)]);
    await instalarRuntime(page, {}, { deleteDocCuelga: true });

    const r = await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      const t0 = Date.now();
      await p.eliminar('categorias', 9001);
      const ms = Date.now() - t0;
      p.invalidarCache('categorias');
      return {
        ms,
        local: await p.obtenerPorId('categorias', 9001),
        cola: JSON.parse(localStorage.getItem('cda_borrados_pendientes') || '[]'),
        lapidas: window.__LOG__.sets.filter((s) => s.path.startsWith('borrados/')).length,
        pendiente: localStorage.getItem('cda_sync_pendiente'),
      };
    });

    expect(r.ms).toBeLessThan(3000);
    expect(r.local).toBeNull();
    expect(r.cola).toHaveLength(1);
    expect(r.cola[0]).toMatchObject({ store: 'categorias', id: '9001' });
    expect(r.cola[0].lapida).toBeUndefined();
    expect(r.lapidas).toBe(0); // sin borrado en nube no se intenta la lápida
    expect(r.pendiente).not.toBeNull();
  });

  test('(c) lápida colgada tras deleteDoc OK: queda en cola con lapida:true', async ({ page }) => {
    await abrirApp(page);
    await sembrarCategorias(page, [cat(2)]);
    await instalarRuntime(page, { categorias: { 9002: cat(2) } }, { setDocCuelga: 'borrados' });

    const r = await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      const t0 = Date.now();
      await p.eliminar('categorias', 9002);
      const ms = Date.now() - t0;
      p.invalidarCache('categorias');
      return {
        ms,
        local: await p.obtenerPorId('categorias', 9002),
        cola: JSON.parse(localStorage.getItem('cda_borrados_pendientes') || '[]'),
        deletes: window.__LOG__.deletes,
        sets: window.__LOG__.sets.map((s) => s.path),
      };
    });

    expect(r.ms).toBeLessThan(3000);
    expect(r.local).toBeNull();
    expect(r.deletes).toEqual(['categorias/9002']);
    expect(r.sets).toContain('borrados/categorias__9002');
    expect(r.cola).toHaveLength(1);
    expect(r.cola[0]).toMatchObject({ store: 'categorias', id: '9002', lapida: true });
  });

  test('(d)+(e) sync completa con nube colgada se corta tras el 1er timeout; la siguiente con red sana sube los 5', async ({ page }) => {
    await abrirApp(page);
    await sembrarCategorias(page, [1, 2, 3, 4, 5].map((n) => cat(n)));
    await instalarRuntime(page, {}, { setDocCuelga: 'todo' });

    const r1 = await page.evaluate(async () => {
      const t0 = Date.now();
      await window.__CDA_MODULES__.persistencia.sincronizarLocalAFirebase();
      return {
        ms: Date.now() - t0,
        setsCategorias: window.__LOG__.sets.filter((s) => s.path.startsWith('categorias/')).length,
        sync: localStorage.getItem('cda_ultima_sync_ok'),
        pendiente: localStorage.getItem('cda_sync_pendiente'),
        estado: window.firebaseSyncResult && window.firebaseSyncResult.status,
      };
    });

    expect(r1.ms).toBeLessThan(5000); // no 5 x límite + resto
    expect(r1.setsCategorias).toBe(1); // tras el primer timeout se cortan las demás
    expect(r1.sync).toBeNull();
    expect(r1.pendiente).not.toBeNull();
    expect(r1.estado).toBe('error');

    // (e) red sana: la bandera se reinicia al empezar la nueva sync.
    await page.evaluate(() => {
      window.__MODO__.setDocCuelga = null;
      window.__LOG__.sets.length = 0;
    });
    const r2 = await page.evaluate(async () => {
      await window.__CDA_MODULES__.persistencia.sincronizarLocalAFirebase();
      return {
        subidos: window.__LOG__.sets.map((s) => s.path).filter((p) => p.startsWith('categorias/')).sort(),
        enNube: Object.keys(window.__DATOS__.categorias || {}).sort(),
        sync: localStorage.getItem('cda_ultima_sync_ok'),
      };
    });
    const esperados = [9001, 9002, 9003, 9004, 9005].map(String);
    expect(r2.subidos).toEqual(esperados.map((i) => `categorias/${i}`));
    expect(r2.enNube).toEqual(esperados);
    expect(r2.sync).not.toBeNull();
  });

  test('(f) ventana de 90 días: consulta con where, lápida vieja no aplica, la reciente sí', async ({ page }) => {
    await abrirApp(page);
    await sembrarCategorias(page, [cat(10), cat(11)]); // 9010 (lápida de 100 d), 9011 (lápida de 10 d)
    const ahora = await page.evaluate(() => Date.now());
    await instalarRuntime(page, {
      borrados: {
        categorias__9010: { store: 'categorias', id: '9010', ts: ahora - 100 * DIA },
        categorias__9011: { store: 'categorias', id: '9011', ts: ahora - 10 * DIA },
      },
    }, { conQuery: true });

    const r = await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      await p.sincronizarLocalAFirebase();
      p.invalidarCache('categorias');
      return {
        queries: window.__LOG__.queries.filter((q) => q.col === 'borrados'),
        completas: window.__LOG__.lecturasCompletas,
        viejo: await p.obtenerPorId('categorias', 9010),
        reciente: await p.obtenerPorId('categorias', 9011),
        subidos: window.__LOG__.sets.map((s) => s.path),
      };
    });

    expect(r.queries.length).toBeGreaterThan(0);
    for (const q of r.queries) {
      expect(q.campo).toBe('ts');
      expect(q.op).toBe('>');
      expect(Math.abs(q.valor - (ahora - 90 * DIA))).toBeLessThan(60 * 1000);
    }
    expect(r.completas).not.toContain('borrados');
    // Lápida de 100 días fuera de la consulta: el local ausente en la nube se sube.
    expect(r.viejo).not.toBeNull();
    expect(r.subidos).toContain('categorias/9010');
    // Lápida de 10 días: se elimina el local y no se sube.
    expect(r.reciente).toBeNull();
    expect(r.subidos).not.toContain('categorias/9011');
  });

  test('(g) sin query/where se lee toda la colección borrados (compatibilidad)', async ({ page }) => {
    await abrirApp(page);
    await sembrarCategorias(page, [cat(20), cat(21)]);
    const ahora = await page.evaluate(() => Date.now());
    await instalarRuntime(page, {
      borrados: {
        categorias__9020: { store: 'categorias', id: '9020', ts: ahora - 100 * DIA },
        categorias__9021: { store: 'categorias', id: '9021', ts: ahora - 10 * DIA },
      },
    }, { conQuery: false });

    const r = await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      await p.sincronizarLocalAFirebase();
      p.invalidarCache('categorias');
      return {
        queries: window.__LOG__.queries,
        completas: window.__LOG__.lecturasCompletas,
        viejo: await p.obtenerPorId('categorias', 9020),
        reciente: await p.obtenerPorId('categorias', 9021),
      };
    });

    expect(r.queries).toEqual([]);
    expect(r.completas).toContain('borrados');
    // Al leer todo, la lápida de 100 días SÍ se aplica (comportamiento anterior).
    expect(r.viejo).toBeNull();
    expect(r.reciente).toBeNull();
  });
});
