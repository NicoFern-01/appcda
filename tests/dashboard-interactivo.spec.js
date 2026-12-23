import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { prepararDashboard } from './helpers/dashboardEscenario.js';

// ============================================================
// Dashboard — etapa 2 (interactividad): filtros cruzados por clic, chips, comparacion con el anio
// anterior, tabla de detalle y alternativa accesible. Datos ficticios y fijos (helpers/dashboardEscenario.js),
// periodo por defecto = los 12 meses de 2026 (el anio mas reciente con datos).
//
// Totales 2026 por categoria (los gastos sin categoria se REPARTEN entre las categorias de su competencia):
//  TC2000 157.500,333 | F. Nacional 97.500,50 | Top Race 190.000 | TCR 105.000 | General 167.000 (total 717.000,833)
// Por concepto con filtro TC2000: Hospedaje 135.000 | Catering 12.500 | Peajes 10.000,333
// 2025 (previo): May 99.000, Jul 6.000, Nov 40.000, Dic 125.000 = 270.000; solo TC2000 = 90.000 (mayo).
// ============================================================

const dinero = (txt) => Number(String(txt).replace(/[^0-9,-]/g, '').replace(',', '.'));
const MENSUAL_2026_TC2000 = [100000, 0, 47500, 0, 0, 0, 0, 0, 0, 0, 0, 10000.33];

async function refrescar(page) {
  await page.evaluate(async () => { dashboardDirty = true; await window.renderDashboard(); });
}

async function preparar(page) {
  await prepararDashboard(page);
  await refrescar(page);
}

const alternar = (page, tipo, valor) => page.evaluate(([t, v]) => window.dashboardAlternarFiltro(t, v), [tipo, valor]);
const limpiar = (page) => page.evaluate(() => window.dashboardLimpiarFiltros());
const comparar = (page, valor) => page.evaluate((v) => window.establecerCompararDashboard(v), valor);

/** Lee lo observable del dashboard (KPIs y datasets de los tres graficos). */
async function leer(page) {
  return page.evaluate(() => {
    const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    const txt = (id) => {
      const el = document.getElementById(id);
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    };
    const chart = (id) => {
      const c = window.Chart.getChart(id);
      return {
        labels: c.data.labels.map(String),
        datasets: c.data.datasets.map((ds) => ({ label: ds.label ?? null, data: ds.data.map(r2), dash: ds.borderDash || null })),
      };
    };
    return {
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
      acumuladoFilas: [...document.querySelectorAll('#dash-acumulado-body tr')].map((tr) =>
        [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim())),
    };
  });
}

const suma = (a) => a.reduce((s, v) => s + v, 0);

test.describe('Dashboard interactivo — filtros cruzados', () => {
  test('(a) sin filtros ni comparacion es identico al snapshot de caracterizacion', async ({ page }, testInfo) => {
    const snap = JSON.parse(fs.readFileSync(path.join(path.dirname(testInfo.file), '__snapshots__', 'dashboard-caracterizacion.json'), 'utf8'));
    const esp = snap['1_2026_todo_mensual'];
    await preparar(page);

    const verificar = async (etiqueta) => {
      const r = await leer(page);
      expect(r.stats.gastoTotal, etiqueta).toBe(esp.stats.gastoTotal);
      expect(r.stats.gastoAcumulado, etiqueta).toBe(esp.stats.gastoAcumulado);
      expect(r.stats.gastoAcumuladoLabel, etiqueta).toBe(esp.stats.gastoAcumuladoLabel);
      expect(r.stats.gastoAcumuladoNota, etiqueta).toBe(esp.stats.gastoAcumuladoNota);
      expect(r.stats.gastoVariacion, etiqueta).toBe(esp.stats.gastoVariacion);
      expect(r.mensual.datasets).toHaveLength(1);
      expect(r.mensual.labels, etiqueta).toEqual(esp.graficos.mensual.labels);
      expect(r.mensual.datasets[0].data, etiqueta).toEqual(esp.graficos.mensual.data);
      expect(r.categorias.labels, etiqueta).toEqual(esp.graficos.categorias.labels);
      expect(r.categorias.datasets[0].data, etiqueta).toEqual(esp.graficos.categorias.data);
      expect(r.concepto.labels, etiqueta).toEqual(esp.graficos.concepto.labels);
      expect(r.concepto.datasets[0].data, etiqueta).toEqual(esp.graficos.concepto.data);
      expect(r.acumuladoFilas, etiqueta).toEqual(esp.acumulado.filas);
    };
    await verificar('inicial');
    await expect(page.locator('#dash-filtros-chips')).toBeHidden();
    await expect(page.locator('#dash-vacio-filtros')).toBeHidden();

    // Aplicar y quitar un filtro (y activar/desactivar la comparacion) vuelve exactamente al mismo estado.
    await alternar(page, 'categoria', 'TC2000');
    await limpiar(page);
    await verificar('tras limpiar filtros');
    await comparar(page, 'yoy');
    await comparar(page, 'none');
    await verificar('tras apagar la comparacion');
  });

  test('(b) filtrar por categoria: KPIs, evolucion y conceptos cambian; el doughnut ignora su propio filtro', async ({ page }) => {
    await preparar(page);
    const base = await leer(page);
    expect(base.categorias.labels).toEqual(['TC2000', 'F. Nacional', 'Top Race', 'TCR', 'General / Compartido']);
    expect(base.categorias.datasets[0].data).toEqual([157500.33, 97500.5, 190000, 105000, 167000]);

    await alternar(page, 'categoria', 'TC2000');
    let r = await leer(page);
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(157500.33, 2);
    expect(dinero(r.stats.gastoAcumulado)).toBeCloseTo(157500.33, 2);
    expect(r.mensual.datasets[0].data).toEqual(MENSUAL_2026_TC2000);
    // Conceptos con el filtro aplicado (orden invertido: el mayor queda ultimo)
    expect(r.concepto.labels).toEqual(['Peajes', 'Catering', 'Hospedaje']);
    expect(r.concepto.datasets[0].data).toEqual([10000.33, 12500, 135000]);
    // El doughnut sigue mostrando TODAS las categorias, con los mismos montos
    expect(r.categorias.labels).toEqual(base.categorias.labels);
    expect(r.categorias.datasets[0].data).toEqual(base.categorias.datasets[0].data);
    expect(suma(r.categorias.datasets[0].data)).toBeCloseTo(717000.83, 2);
    // La porcion activa se destaca (las demas se atenuan con alfa)
    const colores = await page.evaluate(() => window.Chart.getChart('chart-categorias').data.datasets[0].backgroundColor);
    expect(colores[0]).toMatch(/^#[0-9a-f]{6}$/i);
    colores.slice(1).forEach((c) => expect(c).toMatch(/^#[0-9a-f]{8}$/i));
    // La acumulada mes a mes tambien respeta el filtro
    expect(dinero(await page.locator('#dash-acumulado-total').textContent())).toBeCloseTo(157500.33, 2);
    expect(await page.evaluate(() => window.dashboardFiltrosActivos())).toEqual({ categoria: 'TC2000', concepto: null, competenciaId: null });

    // Gasto sin categoria repartido entre las de su competencia: TCR = 60.000 (mitad de COMP-C) + 45.000 directos
    await limpiar(page);
    await alternar(page, 'categoria', 'TCR');
    r = await leer(page);
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(105000, 2);
    expect(r.mensual.datasets[0].data[5]).toBe(105000);
    expect(suma(r.mensual.datasets[0].data)).toBe(105000);
    expect(r.concepto.labels).toEqual(['Seguridad', 'Transporte']);
    expect(r.concepto.datasets[0].data).toEqual([45000, 60000]);
    // General / Compartido: 75.000 + mitad de COMP-C 60.000 + 20.000 (competencia sin categorias) + 12.000
    await limpiar(page);
    await alternar(page, 'categoria', 'General / Compartido');
    r = await leer(page);
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(167000, 2);
    // un filtro por categoria pedido dos veces se quita
    await alternar(page, 'categoria', 'General / Compartido');
    expect(await page.evaluate(() => window.dashboardFiltrosActivos().categoria)).toBeNull();
    expect(dinero((await leer(page)).stats.gastoTotal)).toBeCloseTo(717000.83, 2);
  });

  test('(b) el drill-down de la evolucion respeta los filtros activos (clic real sobre un punto)', async ({ page }) => {
    await preparar(page);
    await alternar(page, 'categoria', 'TC2000');
    await page.locator('#chart-mensual').scrollIntoViewIfNeeded();
    // marzo (indice 2): 15.000 + 20.000 + 12.500 asignados a TC2000 (sin el filtro serian 170.000)
    const punto = await page.evaluate(() => {
      const chart = window.Chart.getChart('chart-mensual');
      const p = chart.getDatasetMeta(0).data[2].getCenterPoint();
      const r = chart.canvas.getBoundingClientRect();
      return { x: r.left + p.x, y: r.top + p.y };
    });
    await page.mouse.click(punto.x, punto.y);
    await expect(page.locator('#dash-drilldown-card')).toBeVisible();
    await expect(page.locator('#dash-drilldown-fecha')).toHaveText('Marzo 2026');
    await expect(page.locator('#dash-drilldown-body tr')).toHaveCount(3);
    expect(dinero(await page.locator('#dash-drilldown-total').textContent())).toBeCloseTo(47500, 2);
    // sin filtros, el mismo mes suma los 4 movimientos completos
    await limpiar(page);
    await page.evaluate(() => _renderDrillDownDashboard(2));
    await expect(page.locator('#dash-drilldown-body tr')).toHaveCount(4);
    expect(dinero(await page.locator('#dash-drilldown-total').textContent())).toBeCloseTo(170000, 2);
  });

  test('(c) filtrar por concepto y combinar con categoria', async ({ page }) => {
    await preparar(page);
    await alternar(page, 'concepto', 'Hospedaje');
    let r = await leer(page);
    // 100.000 (ene) + 30.000 y 40.000 (mar)
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(170000, 2);
    expect(r.mensual.datasets[0].data).toEqual([100000, 0, 70000, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // el grafico de conceptos ignora su propio filtro: sigue el top 5 completo
    expect(r.concepto.labels).toHaveLength(5);
    expect(suma(r.concepto.datasets[0].data)).toBeGreaterThan(170000);
    // las categorias si reflejan el filtro de concepto
    expect(r.categorias.labels).toEqual(['TC2000', 'F. Nacional']);
    expect(r.categorias.datasets[0].data).toEqual([135000, 35000]);

    // combinado: F. Nacional + Hospedaje = mitad de los 30.000 + mitad de los 40.000
    await alternar(page, 'categoria', 'F. Nacional');
    r = await leer(page);
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(35000, 2);
    expect(r.mensual.datasets[0].data[2]).toBe(35000);
    // el grafico de conceptos ignora el filtro de concepto pero aplica el de categoria (F. Nacional)
    expect(r.concepto.labels).toEqual(['Catering', 'Hospedaje', 'Combustible']);
    expect(r.concepto.datasets[0].data).toEqual([12500, 35000, 50000.5]);
    expect(r.categorias.labels).toEqual(['TC2000', 'F. Nacional']);
    expect(await page.evaluate(() => window.dashboardFiltrosActivos())).toEqual({ categoria: 'F. Nacional', concepto: 'Hospedaje', competenciaId: null });
    // quitar solo el concepto deja el filtro de categoria
    await page.evaluate(() => window.dashboardQuitarFiltro('concepto'));
    r = await leer(page);
    expect(dinero(r.stats.gastoTotal)).toBeCloseTo(97500.5, 2);
  });

  test('(d) chips: aparecen, la x quita uno, Limpiar quita todo; los nombres se escapan', async ({ page }) => {
    await preparar(page);
    await page.evaluate(async () => {
      await window.guardar('competencias', { id: 15, nombre: '<b>X</b>', codigo: 'C15', fechaInicio: '2026-04-10', fechaFin: '2026-04-10', circuitoId: 1, categoriasIds: [1] });
      await window.guardar('gastos', { id: 900, fecha: '2026-04-10', monto: 1000, concepto: 'Prueba', descripcion: 'x', categoriaId: 1, competenciaId: 15 });
    });
    await refrescar(page);
    await expect(page.locator('#dash-filtros-chips')).toBeHidden();

    await alternar(page, 'categoria', 'TC2000');
    await alternar(page, 'concepto', 'Hospedaje');
    await alternar(page, 'competenciaId', 11);
    const chips = page.locator('#dash-filtros-chips .dash-chip-texto');
    await expect(chips).toHaveText(['Categoría: TC2000', 'Concepto: Hospedaje', 'Competencia: COMP-A']);
    await expect(page.locator('#dash-filtros-chips')).toHaveAttribute('aria-live', 'polite');

    // x por teclado
    await page.getByRole('button', { name: 'Quitar filtro Concepto: Hospedaje' }).focus();
    await page.keyboard.press('Enter');
    await expect(chips).toHaveText(['Categoría: TC2000', 'Competencia: COMP-A']);
    expect((await page.evaluate(() => window.dashboardFiltrosActivos())).concepto).toBeNull();
    // Limpiar filtros
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    await expect(page.locator('#dash-filtros-chips')).toBeHidden();
    expect(await page.evaluate(() => window.dashboardFiltrosActivos())).toEqual({ categoria: null, concepto: null, competenciaId: null });

    // nombre con HTML: se muestra como texto, no se interpreta
    await alternar(page, 'competenciaId', 15);
    await expect(chips).toHaveText(['Competencia: <b>X</b>']);
    expect(await page.locator('#dash-filtros-chips b').count()).toBe(0);
    expect(dinero(await page.locator('#stat-gasto-total').textContent())).toBeCloseTo(1000, 2);
  });

  test('(e) clic real sobre una porcion del doughnut y sobre una barra aplica y quita el filtro', async ({ page }) => {
    await preparar(page);
    await page.locator('#chart-categorias').scrollIntoViewIfNeeded();

    const clicEnPorcion = async (etiqueta) => {
      const pos = await page.evaluate((et) => {
        const chart = window.Chart.getChart('chart-categorias');
        const i = chart.data.labels.indexOf(et);
        const p = chart.getDatasetMeta(0).data[i].tooltipPosition();
        const r = chart.canvas.getBoundingClientRect();
        return { x: r.left + p.x, y: r.top + p.y };
      }, etiqueta);
      await page.mouse.click(pos.x, pos.y);
    };

    await clicEnPorcion('Top Race');
    await expect.poll(() => page.evaluate(() => window.dashboardFiltrosActivos().categoria)).toBe('Top Race');
    await expect(page.locator('#dash-filtros-chips .dash-chip-texto')).toHaveText(['Categoría: Top Race']);
    expect(dinero(await page.locator('#stat-gasto-total').textContent())).toBeCloseTo(190000, 2);
    // otro clic sobre la misma porcion la quita (se espera a que termine la animacion del redibujado)
    await page.waitForTimeout(1200);
    await clicEnPorcion('Top Race');
    await expect.poll(() => page.evaluate(() => window.dashboardFiltrosActivos().categoria)).toBeNull();
    await expect(page.locator('#dash-filtros-chips')).toBeHidden();

    // barra de conceptos
    await page.locator('#chart-concepto').scrollIntoViewIfNeeded();
    const pos = await page.evaluate(() => {
      const chart = window.Chart.getChart('chart-concepto');
      const i = chart.data.labels.length - 1; // la ultima etiqueta es el concepto de mayor gasto
      const p = chart.getDatasetMeta(0).data[i].getCenterPoint();
      const r = chart.canvas.getBoundingClientRect();
      return { x: r.left + p.x, y: r.top + p.y, nombre: chart.data.labels[i] };
    });
    await page.mouse.click(pos.x, pos.y);
    await expect.poll(() => page.evaluate(() => window.dashboardFiltrosActivos().concepto)).toBe(pos.nombre);
  });

  test('(f) comparacion: segundo dataset con los meses -12 y KPI de variacion; apagada vuelve igual', async ({ page }) => {
    await preparar(page);
    const sinComparar = await leer(page);

    // cambio real del select (dispara el re-render); se espera a que aparezca el segundo dataset
    await page.selectOption('#dashboard-comparar', 'yoy');
    await expect.poll(async () => (await leer(page)).mensual.datasets.length).toBe(2);
    let r = await leer(page);
    expect(r.mensual.datasets).toHaveLength(2);
    expect(r.mensual.datasets[0].data).toEqual(sinComparar.mensual.datasets[0].data);
    expect(r.mensual.datasets[1].label).toBe('Año anterior');
    expect(r.mensual.datasets[1].dash).toEqual([6, 4]);
    // 2025: mayo 99.000, julio 6.000, noviembre 40.000, diciembre 125.000
    expect(r.mensual.datasets[1].data).toEqual([0, 0, 0, 0, 99000, 0, 6000, 0, 0, 0, 40000, 125000]);
    // 717.000,83 contra 270.000 => +165,6 %
    expect(r.stats.gastoVariacion).toBe('▲ +165.6% vs mismo período del año anterior');
    // el total y el resto de los graficos no cambian
    expect(r.stats.gastoTotal).toBe(sinComparar.stats.gastoTotal);
    expect(r.categorias).toEqual(sinComparar.categorias);

    // la comparacion aplica tambien los filtros cruzados al periodo previo (TC2000 2025 = 90.000)
    await alternar(page, 'categoria', 'TC2000');
    r = await leer(page);
    expect(r.mensual.datasets[1].data).toEqual([0, 0, 0, 0, 90000, 0, 0, 0, 0, 0, 0, 0]);
    expect(r.stats.gastoVariacion).toBe('▲ +75.0% vs mismo período del año anterior');
    await limpiar(page);

    // intervalo anual: se ignora con un aviso
    await page.evaluate(async () => {
      document.getElementById('dashboard-gastos-interval').value = 'yearly';
      dashboardDirty = true;
      await window.renderDashboard();
    });
    r = await leer(page);
    expect(r.mensual.datasets).toHaveLength(1);
    await expect(page.locator('#dashboard-comparar-aviso')).toBeVisible();
    await page.evaluate(async () => {
      document.getElementById('dashboard-gastos-interval').value = 'monthly';
      dashboardDirty = true;
      await window.renderDashboard();
    });
    await expect(page.locator('#dashboard-comparar-aviso')).toBeHidden();

    // apagada: idéntico a antes
    await page.selectOption('#dashboard-comparar', 'none');
    await expect.poll(async () => (await leer(page)).mensual.datasets.length).toBe(1);
    r = await leer(page);
    expect(r).toEqual(sinComparar);
  });

  test('(g) detalle: tope de 200 filas con aviso, total del conjunto, Escape cierra', async ({ page }) => {
    await prepararDashboard(page);
    await page.evaluate(async () => {
      for (let i = 0; i < 230; i++) {
        await window.guardar('gastos', { id: 1000 + i, fecha: '2026-08-15', monto: 1, concepto: 'Masivo', descripcion: 'm' + i, categoriaId: 1, competenciaId: '' });
      }
    });
    await refrescar(page);
    await expect(page.locator('#dash-detalle-card')).toBeHidden();
    await page.locator('#dashboard-ver-detalle').click();
    await expect(page.locator('#dash-detalle-card')).toBeVisible();
    await expect(page.locator('#dash-detalle-body tr')).toHaveCount(200);
    // 10 gastos + 5 detalles del escenario + 230 masivos
    await expect(page.locator('#dash-detalle-aviso')).toContainText('Mostrando 200 de 245 movimientos');
    // el total es el del conjunto completo (717.000,83 + 230), no el de las 200 filas
    expect(dinero(await page.locator('#dash-detalle-total').textContent())).toBeCloseTo(717230.83, 2);
    // ordenado por fecha descendente: el primero es el gasto del 20/12/2026 (Peajes)
    const primera = await page.locator('#dash-detalle-body tr').first().locator('td').allTextContents();
    expect(primera).toHaveLength(7);
    expect(primera[2]).toBe('Peajes');
    expect(primera[0]).toBe('Gasto');
    // Escape cierra
    await page.keyboard.press('Escape');
    await expect(page.locator('#dash-detalle-card')).toBeHidden();
    // y el boton Cerrar tambien
    await page.locator('#dashboard-ver-detalle').click();
    await expect(page.locator('#dash-detalle-card')).toBeVisible();
    await page.locator('#dash-detalle-cerrar').click();
    await expect(page.locator('#dash-detalle-card')).toBeHidden();
  });

  test('(g) detalle: columnas, filas navegables y filtro por competencia desde la tabla', async ({ page }) => {
    await preparar(page);
    await page.evaluate(() => { window.__ver = null; window.verCompetencia = (id) => { window.__ver = id; }; });
    await page.locator('#dashboard-ver-detalle').click();
    await expect(page.locator('#dash-detalle-card')).toBeVisible();
    await expect(page.locator('#dash-detalle-card thead th')).toHaveText(['Tipo', 'Fecha', 'Concepto', 'Categoría', 'Competencia', 'Descripción', 'Monto']);
    await expect(page.locator('#dash-detalle-body tr')).toHaveCount(15);
    await expect(page.locator('#dash-detalle-aviso')).toHaveText('15 movimientos.');
    // categoria repartida: el gasto sin categoria de COMP-A figura con sus dos categorias
    const filaCompA = page.locator('#dash-detalle-body tr', { hasText: 'gasto 4' });
    await expect(filaCompA.locator('td').nth(3)).toHaveText('TC2000, F. Nacional');

    // fila con competencia: boton accesible que abre la competencia
    await page.getByRole('button', { name: 'Ver competencia COMP-A' }).first().click();
    expect(await page.evaluate(() => window.__ver)).toBe(11);

    // "Filtrar por esta competencia"
    await page.getByRole('button', { name: 'Filtrar por esta competencia: COMP-A' }).first().click();
    await expect(page.locator('#dash-filtros-chips .dash-chip-texto')).toHaveText(['Competencia: COMP-A']);
    await expect(page.locator('#dash-detalle-body tr')).toHaveCount(4);
    await expect(page.locator('#dash-detalle-aviso')).toHaveText('4 movimientos.');
    expect(dinero(await page.locator('#dash-detalle-total').textContent())).toBeCloseTo(170000, 2);
    expect(dinero(await page.locator('#stat-gasto-total').textContent())).toBeCloseTo(170000, 2);
    // el detalle con filtro de categoria muestra lo asignado a esa categoria
    await alternar(page, 'categoria', 'TC2000');
    await expect(page.locator('#dash-detalle-body tr')).toHaveCount(3);
    expect(dinero(await page.locator('#dash-detalle-total').textContent())).toBeCloseTo(47500, 2);
  });

  test('(h) alternativa por teclado: <details> con botones aplica los filtros', async ({ page }) => {
    await preparar(page);
    await expect(page.locator('#chart-categorias')).toHaveAttribute('aria-label', /categor/i);
    await expect(page.locator('#chart-concepto')).toHaveAttribute('aria-label', /concepto/i);

    await page.locator('#dash-cat-filtro > summary').click();
    const botonesCat = page.locator('#dash-cat-filtro-botones button');
    await expect(botonesCat).toHaveCount(5);
    await botonesCat.filter({ hasText: 'TC2000' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#dash-filtros-chips .dash-chip-texto')).toHaveText(['Categoría: TC2000']);
    await expect(botonesCat.filter({ hasText: 'TC2000' })).toHaveAttribute('aria-pressed', 'true');
    await expect(botonesCat.filter({ hasText: 'TCR' })).toHaveAttribute('aria-pressed', 'false');
    // el foco vuelve al mismo item tras repintar
    await expect(botonesCat.filter({ hasText: 'TC2000' })).toBeFocused();

    await page.locator('#dash-conc-filtro > summary').click();
    await page.locator('#dash-conc-filtro-botones button', { hasText: 'Hospedaje' }).click();
    await expect(page.locator('#dash-filtros-chips .dash-chip-texto')).toHaveText(['Categoría: TC2000', 'Concepto: Hospedaje']);
    expect(dinero(await page.locator('#stat-gasto-total').textContent())).toBeCloseTo(135000, 2);
    // un segundo clic quita el filtro
    await page.locator('#dash-conc-filtro-botones button', { hasText: 'Hospedaje' }).click();
    await expect(page.locator('#dash-filtros-chips .dash-chip-texto')).toHaveText(['Categoría: TC2000']);
  });

  test('(i) un filtro que deja todo vacio muestra el aviso y no rompe los graficos', async ({ page }) => {
    const errores = [];
    page.on('pageerror', (e) => errores.push(String(e)));
    await preparar(page);
    // TCR solo tiene Transporte y Seguridad: con Hospedaje no queda nada
    await alternar(page, 'categoria', 'TCR');
    await alternar(page, 'concepto', 'Hospedaje');
    await expect(page.locator('#dash-vacio-filtros')).toBeVisible();
    await expect(page.locator('#dash-vacio-filtros')).toHaveText('Sin gastos para esta combinación');
    const r = await leer(page);
    expect(dinero(r.stats.gastoTotal)).toBe(0);
    expect(suma(r.mensual.datasets[0].data)).toBe(0);
    // el grafico de conceptos ignora su filtro: sigue mostrando los conceptos de TCR
    expect(r.concepto.labels).toEqual(['Seguridad', 'Transporte']);
    expect(await page.evaluate(() => !!window.Chart.getChart('chart-categorias') && !!window.Chart.getChart('chart-mensual') && !!window.Chart.getChart('chart-concepto'))).toBe(true);
    // el detalle tambien queda vacio sin romperse
    await page.locator('#dashboard-ver-detalle').click();
    await expect(page.locator('#dash-detalle-body tr')).toHaveCount(1);
    await expect(page.locator('#dash-detalle-body')).toContainText('Sin gastos para esta combinación');
    await page.keyboard.press('Escape');
    await expect(page.locator('#dash-detalle-card')).toBeHidden();
    // se recupera al limpiar
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    await expect(page.locator('#dash-vacio-filtros')).toBeHidden();
    expect(dinero((await leer(page)).stats.gastoTotal)).toBeCloseTo(717000.83, 2);
    expect(errores).toEqual([]);
  });
});
