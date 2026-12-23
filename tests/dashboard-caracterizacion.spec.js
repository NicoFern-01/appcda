import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// ============================================================
// Test de CARACTERIZACION del Dashboard (renderDashboard en app.js).
// Congela los numeros que muestra HOY para comprobar que un refactor los deja
// identicos. Datos 100% ficticios y con fechas FIJAS (sin relativas a "hoy").
//
// Mecanismo de snapshot: tests/__snapshots__/dashboard-caracterizacion.json
//  - si no existe: se escribe y el test pasa ("snapshot creado").
//  - si existe: se compara caso por caso con toEqual.
// Para regenerar a proposito, borrar el JSON y volver a correr.
//
// Fechas: se evitan los dias 1 y 31 porque el dashboard parsea 'YYYY-MM-DD'
// con new Date() (UTC) y lee getMonth() local: en husos negativos un dia 1
// caeria en el mes anterior. Asi el resultado no depende del huso del runner.
// ============================================================

const SNAPSHOT_REL = ['__snapshots__', 'dashboard-caracterizacion.json'];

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
  await page.waitForFunction(() => typeof window.Chart !== 'undefined', null, { timeout: 15000 });
}

/** Siembra el escenario ficticio, abre el dashboard y deja la app lista. */
async function prepararDashboard(page) {
  await abrirApp(page);
  await page.evaluate(async () => {
    window.mostrarToast = () => {};
    const g = (store, obj) => window.guardar(store, obj);

    // Categorias deportivas
    for (const [id, nombre] of [[1, 'TC2000'], [2, 'F. Nacional'], [3, 'Top Race'], [4, 'TCR']]) {
      await g('categorias', { id, nombre, descripcion: '', activo: true });
    }
    // Conceptos (el 99 NO existe a proposito -> 'Sin concepto')
    for (const [id, nombre] of [[1, 'Hospedaje'], [2, 'Combustible'], [3, 'Catering'],
                                [4, 'Transporte'], [5, 'Seguridad'], [6, 'Insumos']]) {
      await g('conceptos', { id, nombre });
    }
    // Competencias: 4 con categoriasIds distintas (13 referencia la categoria inexistente 99)
    const comp = (id, nombre, fechaInicio, categoriasIds) =>
      ({ id, nombre, codigo: 'C' + id, fechaInicio, fechaFin: fechaInicio, circuitoId: 1, categoriasIds });
    await g('competencias', comp(11, 'COMP-A', '2026-03-15', [1, 2]));
    await g('competencias', comp(12, 'COMP-B', '2026-06-20', [3]));
    await g('competencias', comp(13, 'COMP-C', '2025-12-18', [4, 99]));
    await g('competencias', comp(14, 'COMP-D', '2025-05-12', []));
    // Staff
    for (const [id, nombre] of [[21, 'Staff Uno'], [22, 'Staff Dos'], [23, 'Staff Tres']]) {
      await g('staff', { id, nombre, apellido: 'Ficticio', rol: 'Comisario', activo: true });
    }
    // Rendiciones
    const rend = (id, competenciaId, fecha) => ({ id, competenciaId, fecha, estado: 'borrador' });
    await g('rendiciones', rend(201, 11, '2026-03-15'));
    await g('rendiciones', rend(202, 12, '2026-06-20'));
    await g('rendiciones', rend(203, 13, '2025-12-18'));
    await g('rendiciones', rend(204, 14, '2025-05-12'));

    // Gastos simples
    const gs = (id, fecha, monto, concepto, categoriaId, competenciaId) =>
      ({ id, fecha, monto, concepto, descripcion: 'gasto ' + id, categoriaId, competenciaId });
    const gastos = [
      // 2026
      gs(1, '2026-01-10', 100000, 'Hospedaje', 1, ''),
      gs(2, '2026-02-12', 50000.5, 'Combustible', '2', ''),
      gs(3, '2026-03-08', 75000, 'Catering', 'general', 11),
      gs(4, '2026-03-20', 30000, 'Hospedaje', '', 11),          // reparte entre cat 1 y 2
      gs(5, '2026-06-10', 120000, 'Transporte', '', 13),        // cat 4 + cat 99 inexistente -> General
      gs(6, '2026-06-22', 45000, 'Seguridad', 'TCR', ''),       // categoria por nombre
      gs(7, '2026-06-25', 20000, 'Peajes', '', 14),             // competencia sin categorias -> General
      gs(8, '2026-09-14', 80000, 'Combustible', 3, ''),
      gs(9, '2026-12-05', 60000, 'Insumos', '', 12),            // todo a cat 3
      gs(10, '2026-12-20', 10000.333, 'Peajes', 1, ''),
      // 2025
      gs(11, '2025-05-15', 90000, 'Hospedaje', 1, ''),
      gs(12, '2025-11-10', 40000, 'Catering', '', ''),          // sin comp ni cat -> General
      gs(13, '2025-12-12', 70000, 'Combustible', 4, ''),
      gs(14, '2025-12-22', 15000, 'Peajes', 'general', ''),
      // 2024: ano presente en el select pero con monto 0
      gs(15, '2024-07-10', 0, 'Peajes', 1, ''),
    ];
    for (const x of gastos) await g('gastos', x);

    // Gastos detallados
    const dg = (id, rendicionId, fecha, total, conceptoId) =>
      ({ id, rendicionId, fecha, total, conceptoId, descripcion: 'detalle ' + id });
    const detalles = [
      dg(1, 201, '2026-03-16', 40000, 1),
      dg(2, 201, '', 25000, 3),            // sin fecha -> usa la de la rendicion (2026-03-15)
      dg(3, 202, '2026-06-21', 35000, 2),
      dg(4, 202, '', 15000, 99),           // concepto inexistente; fecha de rendicion
      dg(5, 999, '2026-09-10', 12000, 5),  // rendicion inexistente -> General
      dg(6, 203, '2025-12-19', 22000, 4),
      dg(7, 203, '', 18000, 1),            // fecha de rendicion 2025-12-18
      dg(8, 204, '2025-05-13', 9000, 6),   // comp sin categorias -> General
      dg(9, 204, '2025-07-08', 6000, 2),
      dg(10, 998, '', 7777, 1),            // sin fecha y sin rendicion: queda fuera
    ];
    for (const x of detalles) await g('detalleGastos', x);

    // Sesion admin mock y vista abierta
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

/**
 * Fija los filtros (como el HTML: dashboardDirty=true; renderDashboard()) y
 * devuelve todo lo observable, con numeros redondeados a 2 decimales.
 */
async function capturar(page, { anio, mes, interval }) {
  return page.evaluate(async ({ anio, mes, interval }) => {
    const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    const txt = (id) => {
      const el = document.getElementById(id);
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    };

    // El par Año/Mes se reemplazo por el selector de periodo: 'all' = los 12 meses del
    // año, un mes = esa unica clave 'YYYY-MM'. establecerPeriodoDashboard marca
    // dashboardDirty y renderiza.
    const selInt = document.getElementById('dashboard-gastos-interval');
    const pad2 = (n) => String(n).padStart(2, '0');
    const periodo = mes === 'all'
      ? Array.from({ length: 12 }, (_, i) => `${anio}-${pad2(i + 1)}`)
      : [`${anio}-${pad2(Number(mes))}`];
    // Con un mes elegido el render fuerza 'daily'; con 'all' hay que fijar el intervalo
    // a mano (la opcion 'daily' queda en el select de renders anteriores).
    if (mes === 'all') selInt.value = interval;
    await window.establecerPeriodoDashboard(periodo);
    const selPeriodo = window.dashboardPeriodoSeleccionado();

    const leerChart = (canvasId) => {
      const c = window.Chart.getChart(canvasId);
      if (!c) return null;
      const ds = c.data.datasets[0];
      return {
        tipo: c.config.type,
        serie: ds.label ?? null,
        labels: c.data.labels.map(String),
        data: ds.data.map(r2),
      };
    };

    return {
      filtrosAplicados: {
        anio: selPeriodo[0].slice(0, 4),
        mes: selPeriodo.length === 12 ? 'all' : String(Number(selPeriodo[0].slice(5, 7))),
        interval: document.getElementById('dashboard-gastos-interval').value,
        aniosDisponibles: [...document.querySelectorAll('#dashboard-periodo input[data-anio]')].map(i => i.dataset.anio),
      },
      stats: {
        gastoAcumulado: txt('stat-gasto-acumulado'),
        gastoAcumuladoLabel: txt('stat-gasto-acumulado-label'),
        gastoAcumuladoNota: txt('stat-gasto-acumulado-nota'),
        gastoTotal: txt('stat-gasto-total'),
        gastoTotalLabel: txt('stat-gasto-total-label'),
        gastoVariacion: txt('stat-gasto-variacion'),
        competenciasCount: txt('stat-competencias-count'),
        staffCount: txt('stat-staff-count'),
      },
      graficos: {
        categorias: leerChart('chart-categorias'),
        mensual: leerChart('chart-mensual'),
        concepto: leerChart('chart-concepto'),
      },
      acumulado: {
        anio: txt('dash-acumulado-anio'),
        total: txt('dash-acumulado-total'),
        filas: [...document.querySelectorAll('#dash-acumulado-body tr')].map(tr =>
          [...tr.querySelectorAll('td')].map(td => td.textContent.replace(/\s+/g, ' ').trim())),
      },
      periodos: {
        categorias: txt('dash-cat-periodo'),
        concepto: txt('dash-conc-periodo'),
      },
    };
  }, { anio, mes, interval });
}

const CASOS = {
  '1_2026_todo_mensual': { anio: 2026, mes: 'all', interval: 'monthly' },
  '2_2026_todo_anual': { anio: 2026, mes: 'all', interval: 'yearly' },
  '3_2026_junio': { anio: 2026, mes: '6', interval: 'monthly' },
  '4_2025_todo_mensual': { anio: 2025, mes: 'all', interval: 'monthly' },
  '5_2025_diciembre': { anio: 2025, mes: '12', interval: 'monthly' },
  '6_2024_sin_montos': { anio: 2024, mes: 'all', interval: 'monthly' },
};

test.describe('Dashboard - caracterizacion', () => {
  test('numeros del dashboard coinciden con el snapshot congelado', async ({ page }, testInfo) => {
    await prepararDashboard(page);

    // Orden: los casos 'all' van antes de los de mes para que el select de intervalo
    // no arrastre estado, y ademas cada captura fija todos los filtros explicitamente.
    const resultado = {};
    for (const [nombre, filtros] of Object.entries(CASOS)) {
      resultado[nombre] = await capturar(page, filtros);
    }

    const archivo = path.join(path.dirname(testInfo.file), ...SNAPSHOT_REL);
    if (!fs.existsSync(archivo)) {
      fs.mkdirSync(path.dirname(archivo), { recursive: true });
      fs.writeFileSync(archivo, JSON.stringify(resultado, null, 2) + '\n', 'utf8');
      console.log('snapshot creado: ' + archivo);
      return;
    }
    const esperado = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    expect(Object.keys(resultado)).toEqual(Object.keys(esperado));
    for (const nombre of Object.keys(esperado)) {
      expect(resultado[nombre], `caso ${nombre}`).toEqual(esperado[nombre]);
    }
  });

  test('el escenario sembrado no produce un dashboard vacio', async ({ page }) => {
    await prepararDashboard(page);
    for (const nombre of ['1_2026_todo_mensual', '2_2026_todo_anual', '3_2026_junio',
                          '4_2025_todo_mensual', '5_2025_diciembre']) {
      const r = await capturar(page, CASOS[nombre]);
      const g = r.graficos;
      const suma = (a) => a.reduce((s, v) => s + v, 0);
      expect(suma(g.categorias.data), `${nombre}: categorias`).toBeGreaterThan(0);
      expect(g.categorias.labels).not.toContain('Sin Gastos');
      expect(suma(g.mensual.data), `${nombre}: mensual`).toBeGreaterThan(0);
      expect(suma(g.concepto.data), `${nombre}: concepto`).toBeGreaterThan(0);
      expect(g.concepto.labels).not.toContain('Sin Gastos');
      expect(r.acumulado.filas.length, `${nombre}: acumulado`).toBeGreaterThan(0);
      expect(r.stats.competenciasCount).toBe('4');
      expect(r.stats.staffCount).toBe('3');
    }
    // El ano 2024 (monto 0) si debe verse "sin gastos": confirma que el test distingue vacio.
    const vacio = await capturar(page, CASOS['6_2024_sin_montos']);
    expect(vacio.graficos.categorias.labels).toEqual(['Sin Gastos']);
  });
});
