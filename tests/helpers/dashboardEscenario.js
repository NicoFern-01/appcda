// Escenario ficticio compartido para los tests del Dashboard (copia del sembrado de
// dashboard-caracterizacion.spec.js; ese spec conserva el suyo propio a proposito).
// Fechas FIJAS, sin dias 1 ni 31 (el dashboard lee 'YYYY-MM-DD' con new Date()).
import { expect } from '@playwright/test';

export async function abrirApp(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia && window.__CDA_MODULES__?.dashboardDatos && typeof window.openDB === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
  await page.waitForFunction(() => typeof window.Chart !== 'undefined', null, { timeout: 15000 });
}

/** Siembra el escenario, abre el dashboard y deja la app lista (periodo = default). */
export async function prepararDashboard(page) {
  await abrirApp(page);
  await page.evaluate(async () => {
    window.mostrarToast = () => {};
    const g = (store, obj) => window.guardar(store, obj);

    for (const [id, nombre] of [[1, 'TC2000'], [2, 'F. Nacional'], [3, 'Top Race'], [4, 'TCR']]) {
      await g('categorias', { id, nombre, descripcion: '', activo: true });
    }
    for (const [id, nombre] of [[1, 'Hospedaje'], [2, 'Combustible'], [3, 'Catering'],
                                [4, 'Transporte'], [5, 'Seguridad'], [6, 'Insumos']]) {
      await g('conceptos', { id, nombre });
    }
    const comp = (id, nombre, fechaInicio, categoriasIds) =>
      ({ id, nombre, codigo: 'C' + id, fechaInicio, fechaFin: fechaInicio, circuitoId: 1, categoriasIds });
    await g('competencias', comp(11, 'COMP-A', '2026-03-15', [1, 2]));
    await g('competencias', comp(12, 'COMP-B', '2026-06-20', [3]));
    await g('competencias', comp(13, 'COMP-C', '2025-12-18', [4, 99]));
    await g('competencias', comp(14, 'COMP-D', '2025-05-12', []));
    for (const [id, nombre] of [[21, 'Staff Uno'], [22, 'Staff Dos'], [23, 'Staff Tres']]) {
      await g('staff', { id, nombre, apellido: 'Ficticio', rol: 'Comisario', activo: true });
    }
    const rend = (id, competenciaId, fecha) => ({ id, competenciaId, fecha, estado: 'borrador' });
    await g('rendiciones', rend(201, 11, '2026-03-15'));
    await g('rendiciones', rend(202, 12, '2026-06-20'));
    await g('rendiciones', rend(203, 13, '2025-12-18'));
    await g('rendiciones', rend(204, 14, '2025-05-12'));

    const gs = (id, fecha, monto, concepto, categoriaId, competenciaId) =>
      ({ id, fecha, monto, concepto, descripcion: 'gasto ' + id, categoriaId, competenciaId });
    const gastos = [
      gs(1, '2026-01-10', 100000, 'Hospedaje', 1, ''),
      gs(2, '2026-02-12', 50000.5, 'Combustible', '2', ''),
      gs(3, '2026-03-08', 75000, 'Catering', 'general', 11),
      gs(4, '2026-03-20', 30000, 'Hospedaje', '', 11),
      gs(5, '2026-06-10', 120000, 'Transporte', '', 13),
      gs(6, '2026-06-22', 45000, 'Seguridad', 'TCR', ''),
      gs(7, '2026-06-25', 20000, 'Peajes', '', 14),
      gs(8, '2026-09-14', 80000, 'Combustible', 3, ''),
      gs(9, '2026-12-05', 60000, 'Insumos', '', 12),
      gs(10, '2026-12-20', 10000.333, 'Peajes', 1, ''),
      gs(11, '2025-05-15', 90000, 'Hospedaje', 1, ''),
      gs(12, '2025-11-10', 40000, 'Catering', '', ''),
      gs(13, '2025-12-12', 70000, 'Combustible', 4, ''),
      gs(14, '2025-12-22', 15000, 'Peajes', 'general', ''),
      gs(15, '2024-07-10', 0, 'Peajes', 1, ''),
    ];
    for (const x of gastos) await g('gastos', x);

    const dg = (id, rendicionId, fecha, total, conceptoId) =>
      ({ id, rendicionId, fecha, total, conceptoId, descripcion: 'detalle ' + id });
    const detalles = [
      dg(1, 201, '2026-03-16', 40000, 1),
      dg(2, 201, '', 25000, 3),
      dg(3, 202, '2026-06-21', 35000, 2),
      dg(4, 202, '', 15000, 99),
      dg(5, 999, '2026-09-10', 12000, 5),
      dg(6, 203, '2025-12-19', 22000, 4),
      dg(7, 203, '', 18000, 1),
      dg(8, 204, '2025-05-13', 9000, 6),
      dg(9, 204, '2025-07-08', 6000, 2),
      dg(10, 998, '', 7777, 1),
    ];
    for (const x of detalles) await g('detalleGastos', x);

    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-dash', nombre: 'E2E Dashboard', rol: 'admin', permisos: null };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso('admin');
    window.__CDA_MODULES__.vistas.switchView('dashboard');
  });
  await expect(page.locator('#view-dashboard')).toHaveClass(/active/);
}
