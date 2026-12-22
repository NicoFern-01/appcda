import { test, expect } from '@playwright/test';

// ============================================================
// Permiso «editar archivadas» (módulo 'competencias', función 'archivadas').
// Editar/eliminar competencias de años archivados: admin siempre; editor por
// defecto; viewer nunca; asignable en el control de usuarios.
// Sin red ni credenciales. Fechas relativas al año actual.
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

/**
 * App lista con un usuario dado, competencias 902 (año pasado, archivada) y 903
 * (año actual) y el listado abierto en el año pasado.
 * `permisosCrudos` se pasa por obtenerPermisosEfectivos (como al iniciar sesión).
 */
async function prepararVista(page, { rol, permisosCrudos = null, ano = 'pasado' }) {
  await abrirApp(page);
  await page.evaluate(async ({ rol, permisosCrudos, ano }) => {
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    window.confirm = () => true;
    window.mostrarConfirmacion = async () => true;
    const Y = new Date().getFullYear();
    const base = (id, nombre, fechaInicio) => ({
      id, nombre, codigo: 'T' + id, fechaInicio, fechaFin: fechaInicio,
      circuitoId: 1, categoriasIds: [],
    });
    await window.guardar('competencias', base(902, 'COMP-PASADA', `${Y - 1}-05-10`));
    await window.guardar('competencias', base(903, 'COMP-ACTUAL', `${Y}-06-10`));

    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-perm', nombre: 'E2E Permiso', rol, permisos: permisosCrudos };
    usuario.permisos = window.obtenerPermisosEfectivos(usuario);
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso(rol);
    window.__CDA_MODULES__.vistas.switchView('competencias');
  }, { rol, permisosCrudos, ano });
  await expect(page.locator('#view-competencias')).toHaveClass(/active/);
  // switchView dispara su propio render asíncrono: se espera a que termine antes de
  // filtrar, para no mezclar dos renders concurrentes sobre la misma lista.
  await expect(page.locator('#calendario-list')).toContainText('COMP-ACTUAL');
  await page.waitForTimeout(400);
  await page.evaluate(async (ano) => {
    const Y = new Date().getFullYear();
    document.getElementById('calendario-filtro-ano').value = ano === 'pasado' ? String(Y - 1) : String(Y);
    await window.listarCompetencias();
  }, ano);
}

const botonesEditar = (page) => page.locator('#calendario-list .action-btn[onclick^="editarCompetencia("]');
const botonesEliminar = (page) => page.locator('#calendario-list .action-btn[onclick^="eliminarCompetencia("]');
const leerComp = (page, id) => page.evaluate((i) => window.obtenerPorId('competencias', i), id);

const PERMISOS_EDITOR = (archivadas) => {
  const c = { ver: true, crear: true, editar: true, eliminar: true };
  if (archivadas !== undefined) c.archivadas = archivadas;
  return { competencias: c };
};

test.describe('Competencias archivadas — permiso «editar archivadas»', () => {
  test('admin ve editar/eliminar y puede editar y eliminar una archivada', async ({ page }) => {
    await prepararVista(page, { rol: 'admin' });
    await expect(botonesEditar(page)).toHaveCount(1);
    await expect(botonesEliminar(page)).toHaveCount(1);

    await page.evaluate(() => window.editarCompetencia(902));
    expect(await page.locator('#competencia-id').inputValue()).toBe('902');

    await page.evaluate(() => window.eliminarCompetencia(902));
    expect(await leerComp(page, 902)).toBeFalsy();
  });

  test('editor con archivadas:true ve los botones y puede editar y eliminar', async ({ page }) => {
    await prepararVista(page, { rol: 'editor', permisosCrudos: PERMISOS_EDITOR(true) });
    await expect(botonesEditar(page)).toHaveCount(1);
    await expect(botonesEliminar(page)).toHaveCount(1);

    await page.evaluate(() => window.editarCompetencia(902));
    expect(await page.locator('#competencia-id').inputValue()).toBe('902');

    await page.evaluate(() => window.eliminarCompetencia(902));
    expect(await leerComp(page, 902)).toBeFalsy();
  });

  test('editor guardado SIN la clave archivadas queda permitido (default del rol)', async ({ page }) => {
    await prepararVista(page, { rol: 'editor', permisosCrudos: PERMISOS_EDITOR(undefined) });
    expect(await page.evaluate(() => window.puedeEditarArchivada())).toBe(true);
    await expect(botonesEditar(page)).toHaveCount(1);
  });

  test('viewer no ve botones de editar ni eliminar', async ({ page }) => {
    await prepararVista(page, { rol: 'viewer', permisosCrudos: { competencias: { ver: true } } });
    expect(await page.evaluate(() => window.puedeEditarArchivada())).toBe(false);
    await expect(botonesEditar(page)).toHaveCount(0);
    await expect(botonesEliminar(page)).toHaveCount(0);
  });

  test('editor con archivadas:false: sin botones y editar/eliminar no escriben ni borran', async ({ page }) => {
    await prepararVista(page, { rol: 'editor', permisosCrudos: PERMISOS_EDITOR(false) });
    expect(await page.evaluate(() => window.puedeEditarArchivada())).toBe(false);
    await expect(botonesEditar(page)).toHaveCount(0);
    await expect(botonesEliminar(page)).toHaveCount(0);

    await page.evaluate(() => window.editarCompetencia(902));
    await page.evaluate(() => window.eliminarCompetencia(902));

    expect(await page.locator('#competencia-id').inputValue()).not.toBe('902');
    const comp = await leerComp(page, 902);
    expect(comp).toBeTruthy();
    expect(comp.nombre).toBe('COMP-PASADA');
    const toasts = await page.evaluate(() => window.__toasts);
    expect(toasts.filter(t => t.t === 'error' && /editar archivadas/.test(t.m)).length).toBe(2);
  });

  test('editor con archivadas:false no puede guardar una competencia con fecha en año archivado', async ({ page }) => {
    await prepararVista(page, { rol: 'editor', permisosCrudos: PERMISOS_EDITOR(false), ano: 'actual' });
    const antes = await page.evaluate(async () => (await window.getTodos('competencias')).length);
    await page.evaluate(async () => {
      const Y = new Date().getFullYear();
      document.getElementById('competencia-id').value = '';
      document.getElementById('competencia-nombre').value = 'NUEVA-ARCHIVADA';
      document.getElementById('competencia-inicio').value = `${Y - 1}-08-01`;
      document.getElementById('competencia-fin').value = `${Y - 1}-08-03`;
      const cb = document.querySelector('#competencia-categorias-checkboxes input');
      if (cb) cb.checked = true;
      else {
        const f = document.createElement('input');
        f.type = 'checkbox'; f.value = '1'; f.checked = true;
        document.getElementById('competencia-categorias-checkboxes').appendChild(f);
      }
      await window.guardarCompetenciaForm({ preventDefault() {} });
    });
    const despues = await page.evaluate(async () => (await window.getTodos('competencias')).length);
    expect(despues).toBe(antes);
  });

  test('editor con archivadas:false sigue editando competencias del año actual', async ({ page }) => {
    await prepararVista(page, { rol: 'editor', permisosCrudos: PERMISOS_EDITOR(false), ano: 'actual' });
    await expect(botonesEditar(page)).toHaveCount(1);
    await expect(botonesEliminar(page)).toHaveCount(1);
    await page.evaluate(() => window.editarCompetencia(903));
    expect(await page.locator('#competencia-id').inputValue()).toBe('903');
  });

  test('la grilla del modal de usuarios muestra «editar archivadas» en Competencias', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => typeof window.__CDA_MODULES__?.vistas?.renderizarMenuLateral === 'function');
    await page.evaluate(() => {
      window.mostrarToast = () => {};
      poblarSelectorRoles('editor');
      renderizarMatrizPermisos(obtenerPermisosEfectivos({ rol: 'editor', permisos: null }));
    });
    const fila = page.locator('#usuario-permisos-container .permisos-modulo[data-modulo="competencias"]');
    await expect(fila).toContainText('editar archivadas');
    const cb = fila.locator('input[data-funcion="archivadas"]');
    await expect(cb).toBeChecked(); // preset de editor

    // Destildar se persiste como false explícito (no se repone por el default del rol).
    const permisos = await page.evaluate(() => {
      const c = document.querySelector('#usuario-permisos-container input[data-modulo="competencias"][data-funcion="archivadas"]');
      c.checked = false;
      c.dispatchEvent(new Event('change', { bubbles: true }));
      return normalizarPermisos('editor', recolectarPermisosDelModal()).competencias;
    });
    expect(permisos.archivadas).toBe(false);
    expect(permisos.ver).toBe(true);
  });
});
