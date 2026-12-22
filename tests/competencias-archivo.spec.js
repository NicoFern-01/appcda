import { test, expect } from '@playwright/test';

// ============================================================
// Archivado de competencias por año (vista #view-competencias).
// Doc fijo id 2 en 'configuracionGlobal': { anosArchivados, anosDesarchivados }.
// Sin red ni credenciales: runtime de Firebase inerte desde addInitScript.
// Las fechas son relativas al año actual para que el test no caduque.
// ============================================================

async function abrirApp(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia && typeof window.openDB === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** App lista con usuario de prueba, competencias sembradas y la vista abierta. */
async function prepararVista(page, { rol = 'admin', extra = [] } = {}) {
  await abrirApp(page);
  await page.evaluate(async ({ rol, extra }) => {
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    window.__confirmaciones = [];
    window.mostrarConfirmacion = async (titulo, mensaje) => {
      window.__confirmaciones.push({ titulo, mensaje });
      return true;
    };
    const Y = new Date().getFullYear();
    const base = (id, nombre, fechaInicio) => ({
      id, nombre, codigo: 'T' + id, fechaInicio, fechaFin: fechaInicio,
      circuitoId: 1, categoriasIds: [],
    });
    await window.guardar('competencias', base(901, 'COMP-VIEJA', `${Y - 2}-04-10`));
    await window.guardar('competencias', base(902, 'COMP-PASADA', `${Y - 1}-05-10`));
    await window.guardar('competencias', base(903, 'COMP-ACTUAL', `${Y}-06-10`));
    for (const c of extra) await window.guardar('competencias', c);
    await window.guardar('configuracionGlobal', { id: 1, urlGoogleSheets: 'https://ejemplo.invalid/hoja' });

    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const permisos = rol === 'admin' ? null
      : rol === 'editor' ? { competencias: { ver: true, crear: true, editar: true } }
      : { competencias: { ver: true } };
    const usuario = { id: 'e2e-arch', nombre: 'E2E Archivo', rol, permisos };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso(rol);
    window.__CDA_MODULES__.vistas.switchView('competencias');
    await window.listarCompetencias();
  }, { rol, extra });
  await expect(page.locator('#view-competencias')).toHaveClass(/active/);
}

const elegirAno = (page, valor) => page.evaluate(async (v) => {
  document.getElementById('calendario-filtro-ano').value = v;
  await window.listarCompetencias();
}, String(valor));

const leerConfig = (page) => page.evaluate(async () => {
  const db = await window.openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction(['configuracionGlobal'], 'readonly').objectStore('configuracionGlobal').getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
});

const lista = (page) => page.locator('#calendario-list');

test.describe('Competencias — archivo por año', () => {
  test('(a) filtro Todos oculta años anteriores y muestra el año actual', async ({ page }) => {
    await prepararVista(page);
    await expect(lista(page)).toContainText('COMP-ACTUAL');
    await expect(lista(page)).not.toContainText('COMP-PASADA');
    await expect(lista(page)).not.toContainText('COMP-VIEJA');
    await expect(page.locator('#calendario-resumen-filtros')).toContainText('2 competencias archivadas ocultas');
  });

  test('(b) elegir un año archivado lo muestra', async ({ page }) => {
    await prepararVista(page);
    const Y = new Date().getFullYear();
    await elegirAno(page, Y - 1);
    await expect(lista(page)).toContainText('COMP-PASADA');
    await expect(lista(page)).not.toContainText('COMP-ACTUAL');
    await expect(page.locator(`#calendario-filtro-ano option[value="${Y - 1}"]`)).toHaveText(`${Y - 1} (archivado)`);
    await expect(page.locator('#btn-archivar-competencias')).toContainText(`Desarchivar ${Y - 1}`);
  });

  test('(c) el botón es solo para admin y el handler no escribe en otros roles', async ({ page }) => {
    await prepararVista(page, { rol: 'admin' });
    await expect(page.locator('#btn-archivar-competencias')).toBeVisible();

  });

  for (const rol of ['viewer', 'editor']) {
    test(`(c2) ${rol}: no ve el botón y el handler no escribe`, async ({ page }) => {
      await prepararVista(page, { rol });
      await expect(page.locator('#btn-archivar-competencias')).toBeHidden();
      const Y = new Date().getFullYear();
      await elegirAno(page, Y);
      await page.evaluate(() => window.archivarAnoCompetencias());
      const cfg = await leerConfig(page);
      expect(cfg.find(d => Number(d.id) === 2)).toBeUndefined();
    });
  }

  test('(d) archivar el año actual lo oculta y desarchivar lo repone; doc 1 intacto', async ({ page }) => {
    await prepararVista(page);
    const Y = new Date().getFullYear();
    await elegirAno(page, Y);
    await expect(page.locator('#btn-archivar-competencias')).toContainText(`Archivar ${Y}`);
    await page.evaluate(() => window.archivarAnoCompetencias());

    let cfg = await leerConfig(page);
    const doc2 = cfg.find(d => Number(d.id) === 2);
    expect(doc2.anosArchivados).toContain(Y);
    expect(cfg.find(d => Number(d.id) === 1).urlGoogleSheets).toBe('https://ejemplo.invalid/hoja');
    expect(cfg.find(d => Number(d.id) === 1).version).toBe(1); // doc 1 no se reescribió

    await elegirAno(page, 'todos');
    await expect(lista(page)).not.toContainText('COMP-ACTUAL');

    await elegirAno(page, Y);
    await expect(page.locator('#btn-archivar-competencias')).toContainText(`Desarchivar ${Y}`);
    await page.evaluate(() => window.archivarAnoCompetencias());
    cfg = await leerConfig(page);
    expect(cfg.find(d => Number(d.id) === 2).anosArchivados).not.toContain(Y);

    await elegirAno(page, 'todos');
    await expect(lista(page)).toContainText('COMP-ACTUAL');
    expect(cfg.find(d => Number(d.id) === 1).urlGoogleSheets).toBe('https://ejemplo.invalid/hoja');
  });

  test('(e) una competencia con fechaInicio inválida no rompe el listado', async ({ page }) => {
    await prepararVista(page, {
      extra: [{ id: 904, nombre: 'COMP-SIN-FECHA', codigo: 'T904', fechaInicio: 'no-es-fecha',
                fechaFin: '', circuitoId: 1, categoriasIds: [] }],
    });
    await expect(lista(page)).toContainText('COMP-SIN-FECHA');
    await expect(lista(page)).toContainText('COMP-ACTUAL');
  });

  test('(f) una acción sin cambios no vuelve a escribir', async ({ page }) => {
    await prepararVista(page);
    const Y = new Date().getFullYear();
    await elegirAno(page, Y);
    await page.evaluate(() => window.archivarAnoCompetencias());

    const escrituras = await page.evaluate(async () => {
      let n = 0;
      const original = window.guardar;
      window.guardar = async (...args) => { n++; return original(...args); };
      // Estado ya aplicado: simula un estado desfasado en el selector (año archivado) y pide archivar de nuevo.
      const Y = new Date().getFullYear();
      document.getElementById('calendario-filtro-ano').value = String(Y - 1);
      await window.archivarAnoCompetencias(); // Y-1 está archivado de forma automática -> desarchivar (1 escritura)
      const tras1 = n;
      await window.archivarAnoCompetencias(); // ahora vuelve a archivarse (1 escritura más)
      window.guardar = original;
      return { tras1, total: n };
    });
    expect(escrituras.tras1).toBe(1);
    expect(escrituras.total).toBe(2);

    // Sin año elegido: toast informativo y ninguna escritura
    const sinCambio = await page.evaluate(async () => {
      let n = 0;
      const original = window.guardar;
      window.guardar = async (...args) => { n++; return original(...args); };
      document.getElementById('calendario-filtro-ano').value = 'todos';
      await window.archivarAnoCompetencias();
      window.guardar = original;
      return { n, toast: window.__toasts[window.__toasts.length - 1] };
    });
    expect(sinCambio.n).toBe(0);
    expect(sinCambio.toast.t).toBe('info');
  });
});
