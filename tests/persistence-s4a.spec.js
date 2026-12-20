import { test, expect } from '@playwright/test';

// ============================================================
// Etapa 4A — persistenceService
//  (a) Guardar/eliminar un piloto NO borra pilotos ajenos de la nube.
//  (b) Borrados fallidos quedan en cola y se reintentan.
//  (c) Lápidas: un registro local-only borrado en otro equipo no resucita,
//      pero una lápida nunca borra algo que existe en la nube.
//  (d) guardar() resuelve solo tras el commit de IndexedDB.
// Sin red ni credenciales: Firebase se simula con un runtime falso.
// ============================================================

async function abrirApp(page) {
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia && typeof window.openDB === 'function');
}

/**
 * Instala un runtime falso (getter fijo: db.js lo pisaría al conectar).
 * colecciones: { nombreColeccion: { idDoc: data } }
 */
async function instalarRuntime(page, { colecciones = {}, deleteDocFalla = false } = {}) {
  await page.evaluate(({ cols, falla }) => {
    const datos = JSON.parse(JSON.stringify(cols));
    const log = { sets: [], deletes: [], batches: [] };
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
      getDocs: async (ref) => snapDe(ref.nombre),
      setDoc: async (ref, data) => {
        log.sets.push({ path: ref.path, data });
        (datos[ref.col] = datos[ref.col] || {})[ref.id] = data;
      },
      deleteDoc: async (ref) => {
        if (falla) throw new Error('network-error');
        log.deletes.push(ref.path);
        if (datos[ref.col]) delete datos[ref.col][ref.id];
      },
      writeBatch: () => {
        const ops = [];
        return {
          set: (ref, data) => ops.push({ tipo: 'set', id: ref.id, col: ref.col, data }),
          delete: (ref) => ops.push({ tipo: 'delete', id: ref.id, col: ref.col }),
          commit: async () => { log.batches.push(ops); },
        };
      },
    };
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => stub,
      set: () => {},
      configurable: true,
    });
    window.__LOG__ = log;
    window.__DATOS__ = datos;
  }, { cols: colecciones, falla: deleteDocFalla });
}

test.describe('Etapa 4A — persistencia', () => {
  test('(a) guardar un piloto conserva los pilotos ajenos de la nube y no borra lotes vigentes', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntime(page, {
      colecciones: {
        pilotos: {
          lote_0: { items: [{ id: 'a1', dni: '1', nombre: 'A' }, { id: 'a2', dni: '2', nombre: 'B' }] },
          lote_1: { items: [{ id: 'a3', dni: '3', nombre: 'C' }] },
        },
      },
    });

    const r = await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      const id = await p.guardar('pilotos', { dni: '999', nombre: 'Nuevo' });
      const ops = window.__LOG__.batches.flat();
      return {
        id,
        sets: ops.filter((o) => o.tipo === 'set').map((o) => ({ id: o.id, items: o.data.items.map((i) => String(i.id)) })),
        deletes: ops.filter((o) => o.tipo === 'delete').map((o) => o.id),
      };
    });

    const idsEscritos = r.sets.flatMap((s) => s.items);
    expect(idsEscritos).toEqual(expect.arrayContaining(['a1', 'a2', 'a3', String(r.id)]));
    expect(idsEscritos).toHaveLength(4);
    // 4 pilotos caben en lote_0; el único borrado admitido es el lote sobrante lote_1.
    expect(r.sets.map((s) => s.id)).toEqual(['lote_0']);
    expect(r.deletes).toEqual(['lote_1']);
  });

  test('(a) eliminar un piloto solo quita ese piloto de la nube', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntime(page, {
      colecciones: {
        pilotos: { lote_0: { items: [{ id: 'a1', dni: '1' }, { id: 'a2', dni: '2' }, { id: 'a3', dni: '3' }] } },
      },
    });

    const r = await page.evaluate(async () => {
      await window.__CDA_MODULES__.persistencia.eliminar('pilotos', 'a2');
      const ops = window.__LOG__.batches.flat();
      return {
        items: ops.filter((o) => o.tipo === 'set').flatMap((o) => o.data.items.map((i) => i.id)),
        deletes: ops.filter((o) => o.tipo === 'delete').length,
      };
    });

    expect(r.items).toEqual(['a1', 'a3']);
    expect(r.deletes).toBe(0);
  });

  test('(b) eliminar con deleteDoc caído encola el borrado y reintentar lo vacía', async ({ page }) => {
    await abrirApp(page);
    await page.evaluate(() => { localStorage.removeItem('cda_borrados_pendientes'); });
    // Alta local sin nube.
    const id = await page.evaluate(async () => {
      Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => ({ useFirebase: false }), set: () => {}, configurable: true });
      return window.__CDA_MODULES__.persistencia.guardar('categoriasInventario', {
        nombre: 'Borrar ' + Date.now(), tipoBien: 'consumible', controlaTalles: false, activo: true,
      });
    });

    await instalarRuntime(page, { deleteDocFalla: true });
    const r1 = await page.evaluate(async (idDoc) => {
      const p = window.__CDA_MODULES__.persistencia;
      await p.eliminar('categoriasInventario', idDoc);
      p.invalidarCache('categoriasInventario');
      return {
        cola: JSON.parse(localStorage.getItem('cda_borrados_pendientes') || '[]'),
        local: await p.obtenerPorId('categoriasInventario', idDoc),
        lapidas: window.__LOG__.sets.filter((s) => s.path.startsWith('borrados/')).length,
      };
    }, id);

    expect(r1.local).toBeNull();
    expect(r1.cola).toHaveLength(1);
    expect(r1.cola[0]).toMatchObject({ store: 'categoriasInventario', id: String(id) });
    expect(r1.lapidas).toBe(0);

    await instalarRuntime(page, { deleteDocFalla: false });
    const r2 = await page.evaluate(async () => {
      const res = await window.__CDA_MODULES__.persistencia.reintentarBorradosPendientes();
      return {
        res,
        cola: JSON.parse(localStorage.getItem('cda_borrados_pendientes') || '[]'),
        deletes: window.__LOG__.deletes,
        lapidas: window.__LOG__.sets.filter((s) => s.path.startsWith('borrados/')).map((s) => s.path),
      };
    });

    expect(r2.cola).toEqual([]);
    expect(r2.deletes).toEqual([`categoriasInventario/${id}`]);
    expect(r2.lapidas).toEqual([`borrados/categoriasInventario__${id}`]);
  });

  test('(c) lápida: elimina el local-only, pero nunca borra lo que existe en la nube', async ({ page }) => {
    await abrirApp(page);
    const ids = await page.evaluate(async () => {
      Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => ({ useFirebase: false }), set: () => {}, configurable: true });
      const p = window.__CDA_MODULES__.persistencia;
      const soloLocal = await p.guardar('categoriasInventario', {
        nombre: 'Solo local', tipoBien: 'consumible', controlaTalles: false, activo: true,
      });
      const enNube = await p.guardar('categoriasInventario', {
        id: 987654, nombre: 'En nube', tipoBien: 'consumible', controlaTalles: false, activo: true,
      });
      return { soloLocal, enNube };
    });

    const futuro = Date.now() + 60000;
    await instalarRuntime(page, {
      colecciones: {
        categoriasInventario: {
          [String(ids.enNube)]: { id: ids.enNube, nombre: 'En nube', version: 99, updatedAt: '2000-01-01T00:00:00.000Z' },
          '111': { id: 111, nombre: 'Otro', version: 1 },
        },
        borrados: {
          [`categoriasInventario__${ids.soloLocal}`]: { store: 'categoriasInventario', id: String(ids.soloLocal), ts: futuro },
          [`categoriasInventario__${ids.enNube}`]: { store: 'categoriasInventario', id: String(ids.enNube), ts: futuro },
        },
      },
    });

    const r = await page.evaluate(async (idsLocales) => {
      const p = window.__CDA_MODULES__.persistencia;
      await p.sincronizarLocalAFirebase();
      p.invalidarCache('categoriasInventario');
      return {
        soloLocal: await p.obtenerPorId('categoriasInventario', idsLocales.soloLocal),
        enNube: await p.obtenerPorId('categoriasInventario', idsLocales.enNube),
        subidos: window.__LOG__.sets.map((s) => s.path),
      };
    }, ids);

    expect(r.soloLocal).toBeNull();
    expect(r.enNube).not.toBeNull();
    expect(r.subidos).not.toContain(`categoriasInventario/${ids.soloLocal}`);
  });

  test('(d) guardar resuelve con el registro ya confirmado en IndexedDB', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => ({ useFirebase: false }), set: () => {}, configurable: true });
      const p = window.__CDA_MODULES__.persistencia;
      const id = await p.guardar('categoriasInventario', {
        nombre: 'Commit ' + Date.now(), tipoBien: 'consumible', controlaTalles: false, activo: true,
      });
      // Sin caché: lectura directa de IndexedDB inmediatamente después.
      p.invalidarCache('categoriasInventario');
      const leido = await p.obtenerPorId('categoriasInventario', id);
      await p.eliminar('categoriasInventario', id);
      return { id, encontrado: Boolean(leido), mismoId: leido && leido.id === id };
    });

    expect(typeof r.id).toBe('number');
    expect(r.encontrado).toBe(true);
    expect(r.mismoId).toBe(true);
  });
});
