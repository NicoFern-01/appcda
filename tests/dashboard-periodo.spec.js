import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { abrirApp, prepararDashboard } from './helpers/dashboardEscenario.js';

// ============================================================
// Dashboard — periodo multi-anio/mes (src/services/dashboardDatosService.js
// + selector #dashboard-periodo). Datos ficticios y fijos (helpers/dashboardEscenario.js).
// Totales del escenario por mes (derivados del sembrado, ver snapshot de caracterizacion):
//  2024-07: 0 | 2025: May 99.000, Jul 6.000, Nov 40.000, Dic 125.000 (total 270.000)
//  2026: Ene 100.000, Feb 50.000,50, Mar 170.000, Jun 235.000, Sep 92.000, Dic 70.000,333 (total 717.000,83)
// ============================================================

const clavesAnio = (a) => Array.from({ length: 12 }, (_, i) => `${a}-${String(i + 1).padStart(2, '0')}`);
const dinero = (txt) => Number(String(txt).replace(/[^0-9,-]/g, '').replace(',', '.'));

/** Aplica el periodo (y opcionalmente el intervalo) y lee lo observable del dashboard. */
async function aplicar(page, periodo, interval) {
  return page.evaluate(async ({ periodo, interval }) => {
    const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    const txt = (id) => {
      const el = document.getElementById(id);
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    };
    const selInt = document.getElementById('dashboard-gastos-interval');
    if (interval) selInt.value = interval;
    await window.establecerPeriodoDashboard(periodo);
    const chart = (id) => {
      const c = window.Chart.getChart(id);
      const ds = c.data.datasets[0];
      return { labels: c.data.labels.map(String), data: ds.data.map(r2), serie: ds.label ?? null };
    };
    return {
      seleccion: window.dashboardPeriodoSeleccionado(),
      intervalo: selInt.value,
      hayOpcionDiaria: !!selInt.querySelector('option[value="daily"]'),
      stats: {
        gastoAcumulado: txt('stat-gasto-acumulado'),
        gastoAcumuladoLabel: txt('stat-gasto-acumulado-label'),
        gastoAcumuladoNota: txt('stat-gasto-acumulado-nota'),
        gastoTotal: txt('stat-gasto-total'),
        gastoTotalLabel: txt('stat-gasto-total-label'),
        gastoVariacion: txt('stat-gasto-variacion'),
      },
      mensual: chart('chart-mensual'),
      categorias: chart('chart-categorias'),
      concepto: chart('chart-concepto'),
      acumulado: {
        titulo: txt('dash-acumulado-anio'),
        total: txt('dash-acumulado-total'),
        filas: [...document.querySelectorAll('#dash-acumulado-body tr')].map((tr) =>
          [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim())),
      },
      periodos: { categorias: txt('dash-cat-periodo'), concepto: txt('dash-conc-periodo') },
      textoBoton: document.querySelector('#dashboard-periodo .periodo-boton-texto')?.textContent ?? null,
    };
  }, { periodo, interval });
}

test.describe('dashboardDatosService (puro)', () => {
  test('(a) filtro por meses de anios distintos, acumulado cronologico y variacion interanual', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const DD = window.__CDA_MODULES__.dashboardDatos;
      const gastos = [
        { id: 1, fecha: '2025-11-10', monto: 100, concepto: ' Hosp ', categoriaId: '', competenciaId: '' },
        { id: 2, fecha: '2026-02-12', monto: 50, concepto: 'Comb', categoriaId: '', competenciaId: '' },
        { id: 3, fecha: '2026-03-05', monto: 30, concepto: 'Comb', categoriaId: '', competenciaId: '' },
        { id: 4, fecha: '2025-02-10', monto: 20, concepto: 'Comb', categoriaId: '', competenciaId: '' },
        { id: 5, fecha: '', monto: 999, concepto: 'Sin fecha' },
      ];
      const rendiciones = [{ id: 7, competenciaId: 1, fecha: '2026-02-14' }];
      const detalleGastos = [
        { id: 1, rendicionId: 7, fecha: '', total: 10, conceptoId: 1 },     // fecha de la rendicion (feb-2026)
        { id: 2, rendicionId: 999, fecha: '', total: 500, conceptoId: 1 },  // sin fecha ni rendicion: fuera
      ];
      const movs = DD.normalizarMovimientos({ gastos, detalleGastos, rendiciones });
      const sel = ['2025-11', '2026-02'];
      const filtrados = DD.filtrarMovimientos(movs, sel);
      return {
        cantidadMovs: movs.length,
        filtradosMontos: filtrados.map((m) => m.monto),
        filtradosClaves: filtrados.map((m) => m.clave),
        vacioEsTodo: DD.filtrarMovimientos(movs, []).length,
        acum: DD.acumuladoMensual(movs, sel, {}).map((f) => [f.clave, f.gastoMes, f.acumulado, f.gastoPrevio]),
        acumLegacy: DD.acumuladoMensual(movs, ['2026-02', '2026-03'], { primeraFilaSinPrevio: true }).map((f) => f.gastoPrevio),
        yoy: DD.variacionInteranual(movs, ['2026-02']),
        yoySinPrevios: DD.variacionInteranual(movs, ['2025-11']),
        desplaza: [DD.desplazarClave('2026-01', -12), DD.desplazarClave('2026-01', -1), DD.desplazarClave('2025-12', 1)],
        modos: [
          DD.describirPeriodo([]).modo, DD.describirPeriodo(['2026-06']).modo,
          DD.describirPeriodo(['2026-06', '2025-11']).modo,
          DD.describirPeriodo(Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)).modo,
        ],
        mesesDelPeriodoVacio: DD.mesesDelPeriodo([], movs),
        opciones: DD.opcionesPeriodoMovimientos(movs).map((o) => [o.anio, o.meses.filter((m) => m.cantidad > 0).map((m) => m.clave)]),
        defecto: DD.periodoPorDefecto(movs, 2030).slice(0, 2),
      };
    });
    expect(r.cantidadMovs).toBe(5); // 4 gastos con fecha + 1 detalle resuelto por rendicion (descartados: sin fecha y sin rendicion)
    expect(r.filtradosMontos).toEqual([100, 50, 10]);
    expect(r.filtradosClaves).toEqual(['2025-11', '2026-02', '2026-02']);
    expect(r.vacioEsTodo).toBe(5);
    // nov-2025: 100 (previo oct-2025 = 0); feb-2026: 50 + 10 (previo ene-2026 = 0); acumulado cronologico
    expect(r.acum).toEqual([['2025-11', 100, 100, 0], ['2026-02', 60, 160, 0]]);
    expect(r.acumLegacy).toEqual([null, 60]);
    // feb-2026 = 60 contra feb-2025 = 20 => +200%
    expect(r.yoy.actual).toBe(60);
    expect(r.yoy.previo).toBe(20);
    expect(r.yoy.hayDatosPrevios).toBe(true);
    expect(r.yoy.porcentaje).toBeCloseTo(200, 5);
    expect(r.yoySinPrevios.hayDatosPrevios).toBe(false);
    expect(r.yoySinPrevios.porcentaje).toBeNull();
    expect(r.desplaza).toEqual(['2025-01', '2025-12', '2026-01']);
    expect(r.modos).toEqual(['multi', 'mes', 'multi', 'anio']);
    expect(r.mesesDelPeriodoVacio).toEqual(['2025-02', '2025-11', '2026-02', '2026-03']);
    expect(r.opciones).toEqual([[2026, ['2026-02', '2026-03']], [2025, ['2025-02', '2025-11']]]);
    expect(r.defecto).toEqual(['2026-01', '2026-02']);
  });

  test('(a) sin datos: totales en cero, default = anio actual, sin meses', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const DD = window.__CDA_MODULES__.dashboardDatos;
      const movs = DD.normalizarMovimientos({ gastos: [], detalleGastos: [], rendiciones: [] });
      return {
        n: movs.length,
        total: DD.totalMovimientos(movs),
        defecto: DD.periodoPorDefecto(movs, 2031),
        meses: DD.mesesDelPeriodo([], movs),
        acum: DD.acumuladoMensual(movs, [], {}),
        cat: DD.porCategoria(movs, { categorias: [{ id: 1, nombre: 'X' }], competencias: [] }),
        conc: DD.porConcepto(movs, [], 5),
        yoy: DD.variacionInteranual(movs, ['2026-05']),
        anual: DD.serieAnual(movs),
        opciones: DD.opcionesPeriodoMovimientos(movs),
      };
    });
    expect(r.n).toBe(0);
    expect(r.total).toBe(0);
    expect(r.defecto).toEqual(Array.from({ length: 12 }, (_, i) => `2031-${String(i + 1).padStart(2, '0')}`));
    expect(r.meses).toEqual([]);
    expect(r.acum).toEqual([]);
    expect(r.cat).toEqual([]);
    expect(r.conc).toEqual([]);
    expect(r.yoy.hayDatosPrevios).toBe(false);
    expect(r.anual).toEqual([]);
    expect(r.opciones).toEqual([]);
  });
});

test.describe('Dashboard — periodo (UI)', () => {
  test('default: todos los meses del anio mas reciente con datos', async ({ page }) => {
    await prepararDashboard(page);
    await expect(page.locator('#dashboard-periodo .periodo-boton')).toContainText('2026');
    const sel = await page.evaluate(() => window.dashboardPeriodoSeleccionado());
    expect(sel).toEqual(clavesAnio(2026));
    // los viejos selects ya no existen
    expect(await page.locator('#dashboard-anio, #dashboard-mes').count()).toBe(0);
  });

  test('(b) nov-2025 + feb-2026: suma, evolucion de 2 puntos y acumulado de 2 filas', async ({ page }) => {
    await prepararDashboard(page);
    const r = await aplicar(page, ['2026-02', '2025-11'], 'monthly');
    expect(r.seleccion).toEqual(['2025-11', '2026-02']);
    // Gasto total = nov-2025 (40.000) + feb-2026 (50.000,50)
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(90000.5, 2);
    expect(dinero(r.stats.gastoAcumulado)).toBeCloseTo(90000.5, 2);
    expect(r.stats.gastoTotalLabel).toBe('Gasto Total — Nov 2025, Feb 2026');
    expect(r.stats.gastoAcumuladoLabel).toBe('Gasto Acumulado — Nov 2025, Feb 2026');
    expect(r.periodos.categorias).toBe('· Nov 2025, Feb 2026');
    expect(r.periodos.concepto).toBe('· Nov 2025, Feb 2026');
    // Evolucion: 2 puntos, con el anio porque cruza anios
    expect(r.mensual.serie).toBe('Gastos Mensuales');
    expect(r.mensual.labels).toEqual(['Nov 2025', 'Feb 2026']);
    expect(r.mensual.data).toEqual([40000, 50000.5]);
    // Tabla de acumulado: cronologica, 2 filas, acumulado correcto
    expect(r.acumulado.titulo).toBe('Nov 2025, Feb 2026');
    expect(r.acumulado.filas).toHaveLength(2);
    expect(r.acumulado.filas[0][0]).toBe('Noviembre 2025');
    expect(r.acumulado.filas[1][0]).toBe('Febrero 2026');
    expect(dinero(r.acumulado.filas[0][1])).toBeCloseTo(40000, 2);
    expect(dinero(r.acumulado.filas[0][2])).toBeCloseTo(40000, 2);
    expect(dinero(r.acumulado.filas[1][1])).toBeCloseTo(50000.5, 2);
    expect(dinero(r.acumulado.filas[1][2])).toBeCloseTo(90000.5, 2);
    expect(r.acumulado.filas[0][3]).toBe('Sin base');      // oct-2025 = 0
    expect(r.acumulado.filas[1][3]).toBe('▼ -50.0%');       // vs ene-2026 (100.000)
    expect(dinero(r.acumulado.total)).toBeCloseTo(90000.5, 2);
    // 'Diario' solo con un mes
    expect(r.hayOpcionDiaria).toBe(false);
    // No hay datos de nov-2024 / feb-2025
    expect(r.stats.gastoVariacion).toBe('Sin datos del período previo');
    // Gastos por categoria y por concepto coherentes con el total
    expect(r.categorias.data.reduce((s, v) => s + v, 0)).toBeCloseTo(90000.5, 2);
    expect(r.concepto.data.reduce((s, v) => s + v, 0)).toBeCloseTo(90000.5, 2);
  });

  test('variacion vs mismo periodo del anio anterior (may+dic 2026 contra may+dic 2025)', async ({ page }) => {
    await prepararDashboard(page);
    const r = await aplicar(page, ['2026-05', '2026-12'], 'monthly');
    // actual = 0 + 70.000,333; previo = 99.000 + 125.000 = 224.000
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(70000.33, 2);
    expect(r.stats.gastoVariacion).toBe('▼ -68.7% vs mismo período del año anterior');
    // un solo anio con meses sueltos: etiquetas sin anio, solo los meses elegidos
    expect(r.mensual.labels).toEqual(['May', 'Dic']);
    expect(r.mensual.data).toEqual([0, 70000.33]);
    expect(r.acumulado.filas.map((f) => f[0])).toEqual(['Mayo 2026', 'Diciembre 2026']);
  });

  test('(c) un anio completo da lo mismo que el snapshot de caracterizacion', async ({ page }, testInfo) => {
    const archivo = path.join(path.dirname(testInfo.file), '__snapshots__', 'dashboard-caracterizacion.json');
    const snap = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    await prepararDashboard(page);

    for (const [caso, anio] of [['1_2026_todo_mensual', 2026], ['4_2025_todo_mensual', 2025], ['6_2024_sin_montos', 2024]]) {
      const esp = snap[caso];
      const r = await aplicar(page, clavesAnio(anio), 'monthly');
      expect(r.stats.gastoTotal, caso).toBe(esp.stats.gastoTotal);
      expect(r.stats.gastoTotalLabel, caso).toBe(esp.stats.gastoTotalLabel);
      expect(r.stats.gastoAcumulado, caso).toBe(esp.stats.gastoAcumulado);
      expect(r.stats.gastoAcumuladoLabel, caso).toBe(esp.stats.gastoAcumuladoLabel);
      expect(r.stats.gastoAcumuladoNota, caso).toBe(esp.stats.gastoAcumuladoNota);
      expect(r.stats.gastoVariacion, caso).toBe(esp.stats.gastoVariacion);
      expect(r.mensual.labels, caso).toEqual(esp.graficos.mensual.labels);
      expect(r.mensual.data, caso).toEqual(esp.graficos.mensual.data);
      expect(r.categorias.labels, caso).toEqual(esp.graficos.categorias.labels);
      expect(r.categorias.data, caso).toEqual(esp.graficos.categorias.data);
      expect(r.concepto.labels, caso).toEqual(esp.graficos.concepto.labels);
      expect(r.concepto.data, caso).toEqual(esp.graficos.concepto.data);
      expect(r.acumulado.titulo, caso).toBe(esp.acumulado.anio);
      expect(r.acumulado.total, caso).toBe(esp.acumulado.total);
      expect(r.acumulado.filas, caso).toEqual(esp.acumulado.filas);
      expect(r.periodos, caso).toEqual(esp.periodos);
    }

    // un solo mes (junio 2026) = caso 3 (evolucion diaria forzada)
    const esp3 = snap['3_2026_junio'];
    const r3 = await aplicar(page, ['2026-06']);
    expect(r3.intervalo).toBe('daily');
    expect(r3.stats).toEqual({
      gastoAcumulado: esp3.stats.gastoAcumulado,
      gastoAcumuladoLabel: esp3.stats.gastoAcumuladoLabel,
      gastoAcumuladoNota: esp3.stats.gastoAcumuladoNota,
      gastoTotal: esp3.stats.gastoTotal,
      gastoTotalLabel: esp3.stats.gastoTotalLabel,
      gastoVariacion: esp3.stats.gastoVariacion,
    });
    expect(r3.mensual.labels).toEqual(esp3.graficos.mensual.labels);
    expect(r3.mensual.data).toEqual(esp3.graficos.mensual.data);
    expect(r3.acumulado.filas).toEqual(esp3.acumulado.filas);
  });

  test('(d) seleccion vacia = todos los anios', async ({ page }) => {
    await prepararDashboard(page);
    const r = await aplicar(page, [], 'monthly');
    expect(r.seleccion).toEqual([]);
    expect(r.textoBoton).toBe('Período: Todo el período');
    // 2024 (0) + 2025 (270.000) + 2026 (717.000,83)
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(987000.83, 2);
    expect(dinero(r.stats.gastoAcumulado)).toBeCloseTo(987000.83, 2);
    expect(r.stats.gastoTotalLabel).toBe('Gasto Total — Todo el período');
    expect(r.stats.gastoVariacion).toBe('Elegí un período para comparar con el año anterior');
    // un punto por cada mes con movimientos (11), con anio en la etiqueta
    expect(r.mensual.labels).toHaveLength(11);
    expect(r.mensual.labels[0]).toBe('Jul 2024');
    expect(r.mensual.labels[10]).toBe('Dic 2026');
    expect(r.mensual.data.reduce((s, v) => s + v, 0)).toBeCloseTo(987000.83, 2);
    expect(r.acumulado.filas).toHaveLength(11);
    expect(dinero(r.acumulado.total)).toBeCloseTo(987000.83, 2);
    // evolucion anual: 3 anios
    const anual = await aplicar(page, [], 'yearly');
    expect(anual.mensual.labels).toEqual(['2024', '2025', '2026']);
    expect(anual.mensual.data[0]).toBe(0);
    expect(anual.mensual.data[1]).toBe(270000);
    expect(anual.mensual.data[2]).toBeCloseTo(717000.83, 2);
  });

  test('el intervalo diario se resetea a mensual al volver a varios meses', async ({ page }) => {
    await prepararDashboard(page);
    const uno = await aplicar(page, ['2026-06']);
    expect(uno.intervalo).toBe('daily');
    expect(uno.hayOpcionDiaria).toBe(true);
    // varios meses con 'daily' arrastrado: vuelve a 'monthly' y se quita la opcion
    const varios = await aplicar(page, ['2026-03', '2026-06']);
    expect(varios.intervalo).toBe('monthly');
    expect(varios.hayOpcionDiaria).toBe(false);
    expect(varios.mensual.serie).toBe('Gastos Mensuales');
    expect(varios.mensual.labels).toEqual(['Mar', 'Jun']);
    expect(varios.mensual.data).toEqual([170000, 235000]);
    // y un año completo tampoco queda en diario
    const uno2 = await aplicar(page, ['2026-06']);
    expect(uno2.intervalo).toBe('daily');
    const anio = await aplicar(page, clavesAnio(2026));
    expect(anio.intervalo).toBe('monthly');
    expect(anio.mensual.labels).toHaveLength(12);
  });

  test('el selector de periodo re-renderiza al tildar meses y al limpiar', async ({ page }) => {
    await prepararDashboard(page);
    // El render del Dashboard está condicionado a `dashboardDirty`: se fuerza uno con los datos ya sembrados.
    await page.evaluate(async () => { dashboardDirty = true; await window.renderDashboard(); });
    await page.locator('#dashboard-periodo .periodo-boton').click();
    await expect(page.locator('#dashboard-periodo .periodo-panel')).toBeVisible();
    // anios disponibles en el panel (desc); se espera al primer render, que es el que carga las opciones
    await expect(page.locator('#dashboard-periodo input[data-anio]')).toHaveCount(3);
    const anios = await page.locator('#dashboard-periodo input[data-anio]').evaluateAll((els) => els.map((e) => e.dataset.anio));
    expect(anios).toEqual(['2026', '2025', '2024']);
    // destildar 2026 completo y tildar nov-2025 + feb-2026
    await page.locator('#dashboard-periodo input[data-anio="2026"]').uncheck();
    await page.locator('#dashboard-periodo input[data-clave="2025-11"]').check();
    await page.locator('#dashboard-periodo input[data-clave="2026-02"]').check();
    await expect(page.locator('#stat-gasto-total-label')).toHaveText('Gasto Total — Nov 2025, Feb 2026');
    expect(await page.evaluate(() => window.dashboardPeriodoSeleccionado())).toEqual(['2025-11', '2026-02']);
    await expect(page.locator('#dash-acumulado-body tr')).toHaveCount(2);
    // Limpiar = todos los anios
    await page.locator('#dashboard-periodo .periodo-limpiar').click();
    await expect(page.locator('#stat-gasto-total-label')).toHaveText('Gasto Total — Todo el período');
    expect(await page.evaluate(() => window.dashboardPeriodoSeleccionado())).toEqual([]);
  });
});
