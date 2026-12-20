import { test, expect } from '@playwright/test';

// ============================================================
// API key de Serper — secretosGlobal/serper (separada de configuracionGlobal)
// ============================================================
// Cubre el endurecimiento de la etapa 1 de la auditoría:
//  - La key se lee de `secretosGlobal/serper`; el campo heredado de
//    `configuracionGlobal/1` y `localStorage` quedan como respaldo.
//  - Al guardar, el secreto se escribe PRIMERO y con verificación estricta; si
//    falla, NO se toca `configuracionGlobal` (puede conservar la key heredada).
//  - La key ya no viaja en el registro `configuracionGlobal` (IndexedDB se
//    sincroniza a la nube de forma genérica).
// No requiere credenciales ni red: Firebase se simula con un runtime de prueba.

/** Instala un runtime de Firebase falso que app.js no puede sobrescribir. */
async function instalarRuntimeFalso(page, { docs = {}, fallarSecreto = false } = {}) {
  await page.evaluate(({ docsIniciales, fallar }) => {
    const docs = JSON.parse(JSON.stringify(docsIniciales));
    const escrituras = [];
    const stub = {
      dbFirebase: {},
      auth: { currentUser: { uid: 'e2e' } },
      doc: (_db, col, id) => ({ path: `${col}/${id}` }),
      getDoc: async (ref) => ({
        exists: () => ref.path in docs,
        data: () => docs[ref.path],
      }),
      setDoc: async (ref, data, opciones) => {
        escrituras.push({ path: ref.path, data, opciones: opciones || null });
        if (fallar && ref.path.startsWith('secretosGlobal/')) {
          throw new Error('permission-denied');
        }
        docs[ref.path] = data;
      },
    };
    // Getter fijo: db.js asigna este objeto al conectar Firebase y lo pisaría.
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => stub,
      set: () => {},
      configurable: true,
    });
    window.__DOCS__ = docs;
    window.__ESCRITURAS__ = escrituras;
  }, { docsIniciales: docs, fallar: fallarSecreto });
}

async function abrirApp(page) {
  await page.goto('/');
  await page.waitForFunction(() => typeof window.consultarSerperActc === 'function'
    && typeof window.guardarConfiguracion === 'function');
}

test.describe('API key de Serper — secretosGlobal', () => {
  test('consultarSerperActc prioriza secretosGlobal, luego el campo heredado y por último localStorage', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntimeFalso(page, {
      docs: {
        'secretosGlobal/serper': { apiKey: 'NUEVA' },
        'configuracionGlobal/1': { id: 1, serperApiKey: 'HEREDADA' },
      },
    });

    const usadas = await page.evaluate(async () => {
      const claves = [];
      window.fetch = async (_url, opts) => {
        claves.push(opts.headers['X-API-KEY']);
        return { ok: true, json: async () => ({}) };
      };
      window.getTodos = async () => [];

      await window.consultarSerperActc('JUAN');                 // 1) secreto nuevo
      delete window.__DOCS__['secretosGlobal/serper'];
      await window.consultarSerperActc('JUAN');                 // 2) heredada
      delete window.__DOCS__['configuracionGlobal/1'];
      localStorage.setItem('serper_api_key', 'LOCAL');
      await window.consultarSerperActc('JUAN');                 // 3) espejo local
      return claves;
    });

    expect(usadas).toEqual(['NUEVA', 'HEREDADA', 'LOCAL']);
  });

  test('sin ninguna key falla con SIN_API_KEY y no llama a la red', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntimeFalso(page, { docs: {} });

    const resultado = await page.evaluate(async () => {
      let llamadas = 0;
      window.fetch = async () => { llamadas += 1; return { ok: true, json: async () => ({}) }; };
      window.getTodos = async () => [];
      try {
        await window.consultarSerperActc('JUAN');
        return { codigo: null, llamadas };
      } catch (e) {
        return { codigo: e.codigo, llamadas };
      }
    });

    expect(resultado).toEqual({ codigo: 'SIN_API_KEY', llamadas: 0 });
  });

  test('guardar escribe el secreto primero y deja la key fuera de configuracionGlobal', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntimeFalso(page, {
      docs: { 'configuracionGlobal/1': { id: 1, urlGoogleSheets: 'viejo', serperApiKey: 'HEREDADA' } },
    });

    const r = await page.evaluate(async () => {
      const orden = [];
      const toasts = [];
      window.getTodos = async () => [];
      window.guardar = async (store, item) => { orden.push({ via: 'guardar', store, item }); return 1; };
      window.mostrarToast = (m, t) => { toasts.push([m, t || 'success']); };
      document.getElementById('config-url-sheets').value = 'https://ejemplo.test/hoja.csv';
      document.getElementById('config-serper-key').value = 'K-123';

      await window.guardarConfiguracion();
      return {
        orden,
        toasts,
        escrituras: window.__ESCRITURAS__,
        docConfig: window.__DOCS__['configuracionGlobal/1'],
        local: localStorage.getItem('serper_api_key'),
      };
    });

    // Una sola escritura al secreto, antes que la general.
    expect(r.escrituras.map((e) => e.path)).toEqual(['secretosGlobal/serper', 'configuracionGlobal/1']);
    expect(r.escrituras[0].data.apiKey).toBe('K-123');
    // El registro general no lleva la key, ni en IndexedDB ni en la nube.
    expect(r.orden).toEqual([{ via: 'guardar', store: 'configuracionGlobal', item: { id: 1, urlGoogleSheets: 'https://ejemplo.test/hoja.csv' } }]);
    expect(r.escrituras[1].data).toEqual({ id: 1, urlGoogleSheets: 'https://ejemplo.test/hoja.csv' });
    expect(r.escrituras[1].opciones).toBeNull();            // reemplazo: elimina el campo heredado
    expect(r.docConfig).not.toHaveProperty('serperApiKey');
    expect(r.local).toBe('K-123');
    expect(r.toasts).toEqual([['Configuración guardada correctamente.', 'success']]);
  });

  test('si falla la escritura del secreto NO se toca configuracionGlobal ni se informa éxito', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntimeFalso(page, {
      docs: { 'configuracionGlobal/1': { id: 1, urlGoogleSheets: 'viejo', serperApiKey: 'HEREDADA' } },
      fallarSecreto: true,
    });

    const r = await page.evaluate(async () => {
      const guardados = [];
      const toasts = [];
      window.getTodos = async () => [];
      window.guardar = async (store, item) => { guardados.push({ store, item }); return 1; };
      window.mostrarToast = (m, t) => { toasts.push([m, t || 'success']); };
      document.getElementById('config-url-sheets').value = 'https://ejemplo.test/hoja.csv';
      document.getElementById('config-serper-key').value = 'K-123';

      await window.guardarConfiguracion();
      return {
        guardados,
        toasts,
        escrituras: window.__ESCRITURAS__.map((e) => e.path),
        docConfig: window.__DOCS__['configuracionGlobal/1'],
        local: localStorage.getItem('serper_api_key'),
      };
    });

    expect(r.escrituras).toEqual(['secretosGlobal/serper']);   // intentó solo el secreto
    expect(r.guardados).toEqual([]);                           // IndexedDB intacto
    expect(r.docConfig.serperApiKey).toBe('HEREDADA');         // la key heredada NO se perdió
    expect(r.local).toBeNull();
    expect(r.toasts).toEqual([['No se pudo guardar la configuración.', 'error']]);
  });

  test('sin el campo de la key en pantalla se usa merge y no se toca el secreto', async ({ page }) => {
    await abrirApp(page);
    await instalarRuntimeFalso(page, {
      docs: { 'configuracionGlobal/1': { id: 1, urlGoogleSheets: 'viejo', serperApiKey: 'HEREDADA' } },
    });

    const r = await page.evaluate(async () => {
      window.getTodos = async () => [];
      window.guardar = async () => 1;
      window.mostrarToast = () => {};
      document.getElementById('config-serper-key').remove();
      document.getElementById('config-url-sheets').value = 'https://ejemplo.test/otra.csv';

      await window.guardarConfiguracion();
      return window.__ESCRITURAS__;
    });

    expect(r).toHaveLength(1);
    expect(r[0].path).toBe('configuracionGlobal/1');
    expect(r[0].opciones).toEqual({ merge: true });
  });
});
