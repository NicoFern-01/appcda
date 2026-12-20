import { test, expect } from '@playwright/test';

// ============================================================
// Etapa 5C — sync incremental por aviso (meta/cambios).
//  (a) 3 guardados seguidos => 1 solo aviso con forma exacta {ts, origen, stores}
//  (b) aviso ajeno de 'gastos' => 1 query updatedAt > cursor SOLO sobre 'gastos';
//      el registro queda en IndexedDB y el cursor avanza
//  (c) eco propio => 0 lecturas
//  (d) primer snapshot sin cambios respecto de lo visto => 0 lecturas (e idempotencia)
//  (e) lápida remota: doc ausente => se borra local; doc presente => NO se borra
//  (f) sin cursor para el store => no consulta
//  (g) pilotos y usuarios jamás se consultan por el incremental
//  (h) si la query falla: no lanza y no marca 'cda_sync_pendiente'
//  (i) el cursor nunca retrocede
//  (j) la sync completa fija los cursores sin lecturas extra
// Sin red ni credenciales: Firebase se simula con un runtime falso con contadores
// y un onSnapshot controlable desde el test.
// ============================================================

const T0 = 1750000000000;

async function abrirApp(page) {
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
  // Estado limpio de marcas de sync / incremental.
  await page.evaluate(() => {
    ['cda_sync_pendiente', 'cda_ultima_sync_ok', 'cda_sync_lease', 'cda_meta_vistos', 'cda_cursor_borrados']
      .forEach((k) => localStorage.removeItem(k));
    Object.keys(localStorage).filter((k) => k.startsWith('cda_cursor_')).forEach((k) => localStorage.removeItem(k));
    localStorage.setItem('cda_dispositivo_id', 'dispositivo-test');
  });
}

/** Runtime falso: contadores de lecturas/escrituras, queries con filtro y onSnapshot controlable. */
async function instalarRuntime(page, { colecciones = {}, fallaQuery = false } = {}) {
  await page.evaluate(({ cols, fallaQuery }) => {
    const datos = JSON.parse(JSON.stringify(cols));
    const log = { reads: {}, queries: [], docReads: [], sets: [], deletes: [], batches: [], listeners: 0, unsub: 0 };
    const docsDe = (nombre) => datos[nombre] || {};
    const snapDeLista = (lista) => ({ empty: lista.length === 0, size: lista.length, forEach: (cb) => lista.forEach(cb) });
    const stub = {
      useFirebase: true,
      dbFirebase: {},
      auth: { currentUser: { uid: 'e2e' } },
      collection: (_db, nombre) => ({ nombre }),
      doc: (_db, col, id) => ({ col, id: String(id), path: `${col}/${id}` }),
      where: (campo, op, valor) => ({ campo, op, valor }),
      query: (colRef, filtro) => ({ nombre: colRef.nombre, filtro }),
      getDocs: async (ref) => {
        log.reads[ref.nombre] = (log.reads[ref.nombre] || 0) + 1;
        const docs = docsDe(ref.nombre);
        let ids = Object.keys(docs);
        if (ref.filtro) {
          log.queries.push({ col: ref.nombre, campo: ref.filtro.campo, op: ref.filtro.op, valor: ref.filtro.valor });
          if (fallaQuery) throw Object.assign(new Error('permission-denied simulado'), { code: 'permission-denied' });
          ids = ids.filter((id) => {
            const v = docs[id][ref.filtro.campo];
            return v !== undefined && v > ref.filtro.valor;
          });
        }
        return snapDeLista(ids.map((id) => ({ id, data: () => JSON.parse(JSON.stringify(docs[id])) })));
      },
      getDoc: async (ref) => {
        log.docReads.push(ref.path);
        const d = docsDe(ref.col)[ref.id];
        return { exists: () => !!d, data: () => (d ? JSON.parse(JSON.stringify(d)) : undefined) };
      },
      setDoc: async (ref, data, opts) => {
        log.sets.push({ path: ref.path, data, opts });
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
      onSnapshot: (ref, cb, errCb) => {
        log.listeners++;
        window.__SNAP__ = { path: ref.path, cb, errCb };
        return () => { log.unsub++; };
      },
    };
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => stub, set: () => {}, configurable: true });
    window.__LOG__ = log;
    window.__DATOS__ = datos;

    // Se captura 'firebase-sync-complete' (y no se propaga) para que el refresco de la
    // vista activa de app.js no dispare lecturas ajenas al incremental.
    window.__EVENTOS__ = [];
    const original = window.dispatchEvent.bind(window);
    window.dispatchEvent = (ev) => {
      if (ev && ev.type === 'firebase-sync-complete') { window.__EVENTOS__.push(ev.detail || null); return true; }
      return original(ev);
    };
  }, { cols: colecciones, fallaQuery });
}

const emitir = (page, data) => page.evaluate((d) => window.__SNAP__.cb({ exists: () => true, data: () => d }), data);
const iniciarEscucha = (page) => page.evaluate(() => window.__CDA_MODULES__.persistencia.iniciarEscuchaCambios());
const leerLog = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__LOG__)));
const setLS = (page, clave, valor) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [clave, valor]);
const getLS = (page, clave) => page.evaluate((k) => localStorage.getItem(k), clave);

test.describe('Etapa 5C — sync incremental por aviso', () => {
  test('(a) 3 guardados seguidos => 1 solo aviso meta/cambios con forma exacta', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntime(page);

    await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      await p.guardar('gastos', { descripcion: 'Aviso 1' });
      await p.guardar('gastos', { descripcion: 'Aviso 2' });
      await p.guardar('categoriasInventario', { nombre: 'Aviso cat', tipoBien: 'consumible', controlaTalles: false, activo: true });
    });
    await page.waitForTimeout(3600); // debounce de 2,5 s

    const log = await leerLog(page);
    const avisos = log.sets.filter((s) => s.path === 'meta/cambios');
    expect(avisos).toHaveLength(1);
    const aviso = avisos[0];
    expect(Object.keys(aviso.data).sort()).toEqual(['origen', 'stores', 'ts']);
    expect(typeof aviso.data.ts).toBe('number');
    expect(typeof aviso.data.origen).toBe('string');
    expect(aviso.data.origen.length).toBeLessThanOrEqual(40);
    expect(aviso.data.origen).toBe('dispositivo-test');
    expect(Object.keys(aviso.data.stores).sort()).toEqual(['categoriasInventario', 'gastos']);
    for (const ts of Object.values(aviso.data.stores)) expect(typeof ts).toBe('number');
    expect(aviso.opts).toEqual({ merge: true });
    // Los 3 registros sí se escribieron como documentos propios.
    expect(log.sets.filter((s) => s.path.startsWith('gastos/'))).toHaveLength(2);
  });

  test('(b) aviso ajeno de gastos => 1 query sobre gastos, registro local y cursor avanza', async ({ page }) => {
    await abrirApp(page);
    const cursorInicial = '2020-01-01T00:00:00.000Z';
    await setLS(page, 'cda_cursor_gastos', cursorInicial);
    const idRemoto = 777001;
    await instalarRuntime(page, {
      colecciones: {
        gastos: { [idRemoto]: { id: idRemoto, descripcion: 'Remoto', version: 1, createdAt: '2026-06-01T10:00:00.000Z', updatedAt: '2026-06-01T10:00:00.000Z' } },
        categoriasInventario: { 1: { id: 1, nombre: 'No debe leerse', version: 1, updatedAt: '2026-06-01T10:00:00.000Z' } },
        staff: { 1: { id: 1, nombre: 'No debe leerse', version: 1, updatedAt: '2026-06-01T10:00:00.000Z' } },
      },
    });
    expect(await iniciarEscucha(page)).toBe(true);
    await emitir(page, { ts: T0, origen: 'otro-equipo', stores: { gastos: T0 } });

    await expect.poll(async () => (await leerLog(page)).queries.length, { timeout: 8000 }).toBe(1);
    await expect.poll(() => page.evaluate(async (id) => {
      const p = window.__CDA_MODULES__.persistencia;
      return (await p.obtenerPorId('gastos', id))?.descripcion ?? null;
    }, idRemoto), { timeout: 8000 }).toBe('Remoto');

    const log = await leerLog(page);
    expect(log.queries).toEqual([{ col: 'gastos', campo: 'updatedAt', op: '>', valor: cursorInicial }]);
    expect(Object.keys(log.reads)).toEqual(['gastos']); // 0 lecturas de otras colecciones
    expect(log.reads.gastos).toBe(1);
    // Cursor = max updatedAt visto - 2 min.
    expect(await getLS(page, 'cda_cursor_gastos')).toBe('2026-06-01T09:58:00.000Z');
    // Sin cursor de borrados no se consulta 'borrados'.
    expect(log.reads.borrados).toBeUndefined();
    // La vista se refresca con el evento existente y el formato esperado.
    const eventos = await page.evaluate(() => window.__EVENTOS__);
    expect(eventos).toContainEqual({ origen: 'cambios', stores: ['gastos'] });
    expect(await getLS(page, 'cda_sync_pendiente')).toBeNull();
  });

  test('(c) eco propio (mismo origen) no descarga nada', async ({ page }) => {
    await abrirApp(page);
    await setLS(page, 'cda_cursor_gastos', '2020-01-01T00:00:00.000Z');
    await setLS(page, 'cda_meta_vistos', JSON.stringify({ gastos: T0 }));
    await instalarRuntime(page, { colecciones: { gastos: { 5: { id: 5, version: 1, updatedAt: '2026-06-01T10:00:00.000Z' } } } });
    await iniciarEscucha(page);
    await emitir(page, { ts: T0, origen: 'otro-equipo', stores: { gastos: T0 } }); // primer snapshot: ya visto
    await emitir(page, { ts: T0 + 1000, origen: 'dispositivo-test', stores: { gastos: T0 + 1000 } }); // eco
    await page.waitForTimeout(2600);

    const log = await leerLog(page);
    expect(log.queries).toHaveLength(0);
    expect(log.reads).toEqual({});
    expect(log.docReads).toEqual([]);
  });

  test('(d) primer snapshot sin cambios respecto de lo visto => 0 lecturas; escucha idempotente', async ({ page }) => {
    await abrirApp(page);
    await setLS(page, 'cda_cursor_gastos', '2020-01-01T00:00:00.000Z');
    await setLS(page, 'cda_cursor_categoriasInventario', '2020-01-01T00:00:00.000Z');
    await setLS(page, 'cda_meta_vistos', JSON.stringify({ gastos: T0, categoriasInventario: T0 }));
    await instalarRuntime(page);
    expect(await iniciarEscucha(page)).toBe(true);
    expect(await iniciarEscucha(page)).toBe(true); // idempotente
    await emitir(page, { ts: T0, origen: 'otro-equipo', stores: { gastos: T0, categoriasInventario: T0 } });
    await page.waitForTimeout(2600);

    const log = await leerLog(page);
    expect(log.listeners).toBe(1);
    expect(log.reads).toEqual({});
    expect(log.docReads).toEqual([]);
  });

  test('(e) lápida remota: doc ausente en la nube => se borra local; doc presente => NO', async ({ page }) => {
    await abrirApp(page);
    // Dos registros locales (runtime inerte: solo IndexedDB).
    const { idA, idB } = await page.evaluate(async () => {
      const p = window.__CDA_MODULES__.persistencia;
      const idA = await p.guardar('gastos', { descripcion: 'Lapida ausente' });
      const idB = await p.guardar('gastos', { descripcion: 'Lapida presente' });
      return { idA, idB };
    });
    await setLS(page, 'cda_cursor_gastos', '2020-01-01T00:00:00.000Z');
    // Cursor inicial claramente anterior a (lápida − 2 min): el cursor nunca retrocede, así que debe avanzar.
    await setLS(page, 'cda_cursor_borrados', String(Date.now() - 10 * 60 * 1000));
    const tsLapida = Date.now() + 5000; // >= updatedAt local
    await instalarRuntime(page, {
      colecciones: {
        // B sigue en la nube (updatedAt viejo: no entra en la query incremental).
        gastos: { [idB]: { id: idB, descripcion: 'Lapida presente', version: 1, updatedAt: '2000-01-01T00:00:00.000Z' } },
        borrados: {
          [`gastos__${idA}`]: { store: 'gastos', id: String(idA), ts: tsLapida },
          [`gastos__${idB}`]: { store: 'gastos', id: String(idB), ts: tsLapida },
        },
      },
    });
    await iniciarEscucha(page);
    await emitir(page, { ts: T0, origen: 'otro-equipo', stores: { gastos: T0 } });

    await expect.poll(() => page.evaluate(async (id) => {
      const p = window.__CDA_MODULES__.persistencia;
      p.invalidarCache('gastos');
      return await p.obtenerPorId('gastos', id);
    }, idA), { timeout: 8000 }).toBeNull();

    const b = await page.evaluate(async (id) => {
      const p = window.__CDA_MODULES__.persistencia;
      p.invalidarCache('gastos');
      return (await p.obtenerPorId('gastos', id))?.descripcion ?? null;
    }, idB);
    expect(b).toBe('Lapida presente');

    const log = await leerLog(page);
    expect(log.docReads).toEqual(expect.arrayContaining([`gastos/${idA}`, `gastos/${idB}`]));
    expect(log.deletes).toEqual([]); // jamás toca la nube
    expect(log.sets.filter((s) => s.path.startsWith('borrados/'))).toHaveLength(0); // ni crea otra lápida
    expect(Number(await getLS(page, 'cda_cursor_borrados'))).toBe(tsLapida - 2 * 60 * 1000);
  });

  test('(f) sin cursor para el store => no consulta (espera a la sync completa)', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntime(page, { colecciones: { gastos: { 9: { id: 9, version: 1, updatedAt: '2026-06-01T10:00:00.000Z' } } } });
    await iniciarEscucha(page);
    await emitir(page, { ts: T0, origen: 'otro-equipo', stores: { gastos: T0 } });
    await page.waitForTimeout(2600);

    const log = await leerLog(page);
    expect(log.queries).toHaveLength(0);
    expect(log.reads).toEqual({});
    expect(await getLS(page, 'cda_cursor_gastos')).toBeNull();
  });

  test('(g) pilotos y usuarios jamás se consultan por el incremental', async ({ page }) => {
    await abrirApp(page);
    for (const s of ['pilotos', 'usuarios', 'gastos']) await setLS(page, `cda_cursor_${s}`, '2020-01-01T00:00:00.000Z');
    await instalarRuntime(page, {
      colecciones: {
        pilotos: { lote_0: { items: [], total: 0, updatedAt: '2026-06-01T10:00:00.000Z' } },
        usuarios: { u1: { id: 'u1', updatedAt: '2026-06-01T10:00:00.000Z' } },
        meta: { cambios: { ts: 1 } },
      },
    });
    await iniciarEscucha(page);
    await emitir(page, { ts: T0, origen: 'otro-equipo', stores: { pilotos: T0, usuarios: T0, borrados: T0, meta: T0, gastos: T0 } });
    await page.waitForTimeout(2600);

    const log = await leerLog(page);
    expect(log.queries.map((q) => q.col)).toEqual(['gastos']);
    for (const prohibido of ['pilotos', 'usuarios', 'meta']) expect(log.reads[prohibido]).toBeUndefined();
    // 'borrados' solo se consulta con cursorBorrados (no seteado acá).
    expect(log.reads.borrados).toBeUndefined();
  });

  test('(h) si la query falla: no lanza, no marca pendiente y no reintenta en bucle', async ({ page }) => {
    const errores = [];
    page.on('pageerror', (e) => errores.push(e.message));
    await abrirApp(page);
    await setLS(page, 'cda_cursor_gastos', '2020-01-01T00:00:00.000Z');
    await instalarRuntime(page, { fallaQuery: true });
    await iniciarEscucha(page);
    await emitir(page, { ts: T0, origen: 'otro-equipo', stores: { gastos: T0 } });
    await page.waitForTimeout(4500);

    const log = await leerLog(page);
    expect(log.queries).toHaveLength(1); // 1 intento, sin bucle
    expect(await getLS(page, 'cda_sync_pendiente')).toBeNull();
    expect(errores).toEqual([]);
    // No se marcó como visto: un aviso posterior lo reintenta.
    expect(JSON.parse((await getLS(page, 'cda_meta_vistos')) || '{}').gastos).toBeUndefined();
  });

  test('(i) el cursor nunca retrocede', async ({ page }) => {
    await abrirApp(page);
    const cursorInicial = '2026-06-01T12:00:00.000Z';
    await setLS(page, 'cda_cursor_gastos', cursorInicial);
    await instalarRuntime(page, {
      colecciones: {
        // max - 2 min = 11:58:30 < cursor actual: no debe retroceder.
        gastos: { 11: { id: 11, descripcion: 'cercano', version: 1, updatedAt: '2026-06-01T12:00:30.000Z' } },
      },
    });
    await iniciarEscucha(page);
    await emitir(page, { ts: T0, origen: 'otro-equipo', stores: { gastos: T0 } });
    await expect.poll(async () => (await leerLog(page)).queries.length, { timeout: 8000 }).toBe(1);
    await expect.poll(() => page.evaluate(() => window.__EVENTOS__.length), { timeout: 8000 }).toBeGreaterThan(0);
    expect(await getLS(page, 'cda_cursor_gastos')).toBe(cursorInicial);

    // Un doc más nuevo sí lo hace avanzar.
    await page.evaluate(() => {
      window.__DATOS__.gastos[12] = { id: 12, descripcion: 'nuevo', version: 1, updatedAt: '2026-06-01T13:00:00.000Z' };
    });
    await emitir(page, { ts: T0 + 5000, origen: 'otro-equipo', stores: { gastos: T0 + 5000 } });
    await expect.poll(async () => (await leerLog(page)).queries.length, { timeout: 8000 }).toBe(2);
    await expect.poll(() => getLS(page, 'cda_cursor_gastos'), { timeout: 8000 }).toBe('2026-06-01T12:58:00.000Z');
  });

  test('(j) la sync completa fija los cursores sin lecturas extra', async ({ page }) => {
    await abrirApp(page);
    // La sync completa solo lee lápidas de los últimos 90 días: usar una reciente.
    const tsLapida = Date.now() - 10 * 60 * 1000;
    await instalarRuntime(page, {
      colecciones: {
        categoriasInventario: {
          1: { id: 1, nombre: 'A', tipoBien: 'consumible', version: 1, updatedAt: '2026-06-01T10:00:00.000Z' },
          2: { id: 2, nombre: 'B', tipoBien: 'consumible', version: 1, updatedAt: '2026-06-01T11:00:00.000Z' },
        },
        borrados: { x: { store: 'gastos', id: '1', ts: tsLapida } },
      },
    });
    const reads = await page.evaluate(async () => {
      await window.__CDA_MODULES__.persistencia.sincronizarLocalAFirebase();
      return window.__LOG__.reads;
    });
    for (const [col, n] of Object.entries(reads)) expect(n, `lecturas de '${col}'`).toBe(1);

    expect(await getLS(page, 'cda_cursor_categoriasInventario')).toBe('2026-06-01T10:58:00.000Z');
    // Colección vacía en la nube: ahora - 2 min.
    const vacio = Date.parse(await getLS(page, 'cda_cursor_gastos'));
    expect(Math.abs(Date.now() - 2 * 60 * 1000 - vacio)).toBeLessThan(60 * 1000);
    expect(Number(await getLS(page, 'cda_cursor_borrados'))).toBe(tsLapida - 2 * 60 * 1000);
    expect(await getLS(page, 'cda_cursor_pilotos')).toBeNull();
    expect(await getLS(page, 'cda_cursor_usuarios')).toBeNull();
  });
});
