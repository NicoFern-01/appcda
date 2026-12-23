import { test, expect } from '@playwright/test';

// ============================================================
// Estadísticas de Personal — selector de período múltiple (años y meses).
// Servicio puro (__CDA_MODULES__.periodo) + UI (#estadisticas-periodo).
// Datos ficticios, sin red: runtime de Firebase inerte.
// ============================================================

async function abrirApp(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.periodo && window.__CDA_MODULES__?.persistencia && typeof window.openDB === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

async function prepararVista(page) {
  await abrirApp(page);
  await page.evaluate(async () => {
    const comp = (id, nombre, fechaInicio) => ({
      id, nombre, codigo: 'P' + id, fechaInicio, fechaFin: fechaInicio,
      circuitoId: 1, categoriasIds: [], staffIds: [7001],
    });
    await window.guardar('competencias', comp(8001, 'PER-NOV-2025', '2025-11-15'));
    await window.guardar('competencias', comp(8002, 'PER-FEB-2026', '2026-02-14'));
    await window.guardar('competencias', comp(8003, 'PER-MAY-2026', '2026-05-10'));
    await window.guardar('staff', { id: 7001, nombre: 'Ana', apellido: 'Prueba', funcion: 'Comisario' });

    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-per', nombre: 'E2E Periodo', rol: 'admin', permisos: null };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso('admin');
    window.__CDA_MODULES__.vistas.switchView('estadisticas-personal');
    await window.listarEstadisticasPersonal();
  });
  await expect(page.locator('#view-estadisticas-personal')).toHaveClass(/active/);
}

const denominador = (page) => page.locator('#estadisticas-personal-body tr td').nth(3);
const abrirPanel = async (page) => {
  await page.locator('#estadisticas-periodo .periodo-boton').click();
  await expect(page.locator('#estadisticas-periodo .periodo-panel')).toBeVisible();
};

test.describe('periodoService (puro)', () => {
  test('claveMes, filtro vacío = todo, sin fecha excluida con selección', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const p = window.__CDA_MODULES__.periodo;
      const items = [
        { f: '2025-11-30' }, { f: '2026-02-01T23:59:00.000Z' }, { f: '' }, { f: 'basura' }, { f: '2026-05-10' },
      ];
      return {
        k1: p.claveMes('2025-11-30'),
        k2: p.claveMes('2026-01-01T00:00:00.000Z'),
        k3: p.claveMes('2026-02-28'),
        kVacia: p.claveMes(''),
        kInvalida: p.claveMes('2026-13-01'),
        kNula: p.claveMes(null),
        todoVacio: p.filtrarPorPeriodo(items, [], (i) => i.f).length,
        todoSet: p.filtrarPorPeriodo(items, new Set(), (i) => i.f).length,
        conSel: p.filtrarPorPeriodo(items, ['2025-11', '2026-02'], (i) => i.f).map((i) => i.f),
      };
    });
    expect(r.k1).toBe('2025-11');
    expect(r.k2).toBe('2026-01'); // sin corrimiento de zona horaria
    expect(r.k3).toBe('2026-02');
    expect(r.kVacia).toBeNull();
    expect(r.kInvalida).toBeNull();
    expect(r.kNula).toBeNull();
    expect(r.todoVacio).toBe(5);
    expect(r.todoSet).toBe(5);
    expect(r.conSel).toEqual(['2025-11-30', '2026-02-01T23:59:00.000Z']);
  });

  test('opcionesPeriodo, resumenSeleccion y alternarAnio/alternarMes', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const p = window.__CDA_MODULES__.periodo;
      const items = [{ f: '2025-11-10' }, { f: '2026-02-14' }, { f: '2026-02-20' }];
      const ops = p.opcionesPeriodo(items, (i) => i.f);
      const anio2026 = p.alternarAnio([], 2026, true);
      return {
        anios: ops.map((o) => o.anio),
        meses: ops[0].meses.length,
        feb2026: ops[0].meses[1].cantidad,
        nov2025: ops[1].meses[10].cantidad,
        ene2026: ops[0].meses[0].cantidad,
        resVacio: p.resumenSeleccion([]),
        resAnio: p.resumenSeleccion(anio2026),
        resMeses: p.resumenSeleccion(['2026-02', '2025-11']),
        resMuchos: p.resumenSeleccion(['2025-01', '2025-02', '2025-03', '2025-04', '2026-05']),
        largoAnio: anio2026.length,
        destildar: p.alternarAnio(anio2026, 2026, false).length,
        mes: p.alternarMes(['2026-02'], '2025-11'),
        mesQuita: p.alternarMes(['2026-02', '2025-11'], '2026-02'),
      };
    });
    expect(r.anios).toEqual([2026, 2025]);
    expect(r.meses).toBe(12);
    expect(r.feb2026).toBe(2);
    expect(r.nov2025).toBe(1);
    expect(r.ene2026).toBe(0);
    expect(r.resVacio).toBe('Todo el período');
    expect(r.resAnio).toBe('2026');
    expect(r.resMeses).toBe('Nov 2025, Feb 2026');
    expect(r.resMuchos).toBe('5 meses seleccionados');
    expect(r.largoAnio).toBe(12);
    expect(r.destildar).toBe(0);
    expect(r.mes).toEqual(['2025-11', '2026-02']);
    expect(r.mesQuita).toEqual(['2025-11']);
  });
});

test.describe('Estadísticas — selector de período (UI)', () => {
  test('sin selección cuenta todo, incluso años archivados', async ({ page }) => {
    await prepararVista(page);
    await expect(page.locator('#estadisticas-periodo .periodo-boton')).toContainText('Todo el período');
    await expect(denominador(page)).toHaveText('3');
    await expect(page.locator('#estadisticas-periodo-info')).toContainText('3 competencias incluidas');
  });

  test('meses de años distintos: nov-2025 y feb-2026 => 2 en el denominador', async ({ page }) => {
    await prepararVista(page);
    await abrirPanel(page);
    await page.locator('#estadisticas-periodo input[data-clave="2025-11"]').check();
    await page.locator('#estadisticas-periodo input[data-clave="2026-02"]').check();
    await expect(denominador(page)).toHaveText('2');
    await expect(page.locator('#estadisticas-periodo .periodo-boton')).toContainText('Nov 2025, Feb 2026');
    expect(await page.evaluate(() => window.estadisticasPeriodoSeleccionado())).toEqual(['2025-11', '2026-02']);
    await expect(page.locator('#estadisticas-periodo input[data-anio="2026"]')).toHaveJSProperty('indeterminate', true);
  });

  test('tildar el año 2026 completo => 2; Limpiar => 3', async ({ page }) => {
    await prepararVista(page);
    await abrirPanel(page);
    await page.locator('#estadisticas-periodo input[data-anio="2026"]').check();
    await expect(denominador(page)).toHaveText('2');
    await expect(page.locator('#estadisticas-periodo .periodo-boton')).toContainText('2026');
    await page.locator('#estadisticas-periodo .periodo-limpiar').click();
    await expect(denominador(page)).toHaveText('3');
    await expect(page.locator('#estadisticas-periodo .periodo-boton')).toContainText('Todo el período');
  });

  test('el panel se abre y cierra con teclado (Escape) y actualiza aria-expanded', async ({ page }) => {
    await prepararVista(page);
    const boton = page.locator('#estadisticas-periodo .periodo-boton');
    await boton.focus();
    await page.keyboard.press('Enter');
    await expect(boton).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#estadisticas-periodo .periodo-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#estadisticas-periodo .periodo-panel')).toBeHidden();
  });

  test('establecerPeriodoEstadisticas aplica el filtro', async ({ page }) => {
    await prepararVista(page);
    await page.evaluate(() => window.establecerPeriodoEstadisticas(['2026-05']));
    await expect(denominador(page)).toHaveText('1');
    await expect(page.locator('#estadisticas-periodo .periodo-boton')).toContainText('May 2026');
  });
});
