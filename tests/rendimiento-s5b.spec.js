import { test, expect } from '@playwright/test';

// Etapa 5b (rendimiento / cuota Firebase): debounce de buscadores, N+1, tope de
// adjuntos, adjuntos fuera del documento de detalleGastos y XLSX bajo demanda.
// Todo con persistencia simulada en memoria: no toca IndexedDB ni Firestore reales.

async function abrir(page) {
  await page.goto('/');
  await page.waitForFunction(() =>
    typeof window.listarMovimientosInventario === 'function' &&
    typeof window.cargarXLSX === 'function' &&
    typeof window.agregarAdjuntoADetalle === 'function');
}

test.describe('Etapa 5b - rendimiento', () => {
  test('(a) escribir rápido en un buscador dispara 1 solo render tras 300 ms', async ({ page }) => {
    await abrir(page);
    const r = await page.evaluate(async () => {
      let llamadas = 0;
      window.listarGastos = () => { llamadas++; };
      const input = document.getElementById('buscar-gastos');
      for (const texto of ['c', 'co', 'com', 'comb', 'combu']) {
        input.value = texto;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(res => setTimeout(res, 40));
      }
      const inmediato = llamadas;
      await new Promise(res => setTimeout(res, 500));
      return { inmediato, final: llamadas };
    });
    expect(r.inmediato).toBe(0);
    expect(r.final).toBe(1);
  });

  test('(a) los 8 buscadores usan wrapper con debounce (ninguno llama directo a listar*)', async ({ page }) => {
    await abrir(page);
    const ids = ['buscar-gastos', 'buscar-rendiciones', 'buscar-articulos', 'buscar-movimientos',
      'buscar-entregas', 'buscar-staff', 'buscar-penalidad', 'buscar-inscripcion'];
    const r = await page.evaluate((ids) => ids.map(id => document.getElementById(id)?.getAttribute('oninput') || ''), ids);
    for (const h of r) expect(h).toMatch(/Debounced\(\)/);
  });

  test('(b) listado de movimientos con 200 movimientos hace UNA lectura de talles', async ({ page }) => {
    await abrir(page);
    const r = await page.evaluate(async () => {
      const lecturas = {};
      const db = {
        movimientosInventario: Array.from({ length: 200 }, (_, i) => ({
          id: i + 1, articuloId: 1, talleId: (i % 3) + 1, personaId: 5, tipoMovimiento: 'ingreso',
          cantidad: 1, fecha: '2026-01-01', motivo: 'm' + i
        })),
        articulos: [{ id: 1, nombre: 'Remera' }],
        staff: [{ id: 5, nombre: 'Ana', apellido: 'Paz' }],
        talles: [{ id: 1, nombre: 'S' }, { id: 2, nombre: 'M' }, { id: 3, nombre: 'L' }]
      };
      window.getTodos = async (store) => { lecturas[store] = (lecturas[store] || 0) + 1; return db[store] || []; };
      window.puedeEditar = () => true;
      await window.listarMovimientosInventario();
      const items = document.querySelectorAll('#movimientos-list .movement-item');
      return { talles: lecturas.talles, items: items.length, primero: items[0] ? items[0].textContent : '' };
    });
    expect(r.talles).toBe(1);
    expect(r.items).toBe(200);
    expect(r.primero).toMatch(/Remera \((S|M|L)\)/);
  });

  test('(b) listado de entregas lee articulos y talles una sola vez', async ({ page }) => {
    await abrir(page);
    const r = await page.evaluate(async () => {
      const lecturas = {};
      const db = {
        entregasInventario: [{ id: 1, personaId: 5, eventoId: 1, fecha: '2026-01-01' }],
        detalleEntregas: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, entregaId: 1, articuloId: 1, talleId: 2, cantidad: 1 })),
        articulos: [{ id: 1, nombre: 'Buzo' }],
        talles: [{ id: 2, nombre: 'M' }],
        staff: [{ id: 5, nombre: 'Ana', apellido: 'Paz' }],
        competencias: [{ id: 1, nombre: 'C1' }]
      };
      window.getTodos = async (store) => { lecturas[store] = (lecturas[store] || 0) + 1; return db[store] || []; };
      window.puedeEditar = () => true;
      await window.listarEntregas();
      return { articulos: lecturas.articulos, talles: lecturas.talles, items: document.querySelectorAll('#entregas-list .delivery-item').length };
    });
    expect(r.articulos).toBe(1);
    expect(r.talles).toBe(1);
    expect(r.items).toBe(30);
  });

  test('(c) adjunto de 800 KB se rechaza con toast y uno de 100 KB se acepta', async ({ page }) => {
    await abrir(page);
    await page.evaluate(() => {
      window.__toasts = [];
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      adjuntosTemporales['modal'] = [];
    });
    const input = page.locator('#detalle-adjunto-file');

    await input.setInputFiles({ name: 'grande.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(800 * 1024, 1) });
    await page.evaluate(() => window.agregarAdjuntoADetalle());
    let r = await page.evaluate(() => ({ n: adjuntosTemporales['modal'].length, toasts: window.__toasts }));
    expect(r.n).toBe(0);
    expect(r.toasts).toHaveLength(1);
    expect(r.toasts[0].t).toBe('error');
    expect(r.toasts[0].m).toContain('grande.pdf');
    expect(r.toasts[0].m).toContain('800 KB');
    expect(r.toasts[0].m).toContain('700 KB');

    await input.setInputFiles({ name: 'chico.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(100 * 1024, 1) });
    await page.evaluate(() => window.agregarAdjuntoADetalle());
    await page.waitForFunction(() => adjuntosTemporales['modal'].length === 1);
    r = await page.evaluate(() => ({ n: adjuntosTemporales['modal'].length, nombre: adjuntosTemporales['modal'][0].nombre, toasts: window.__toasts }));
    expect(r.nombre).toBe('chico.pdf');
    expect(r.toasts).toHaveLength(1); // sin toasts nuevos
  });

  test('(d) cargarXLSX es idempotente: un solo <script> y deja window.XLSX', async ({ page }) => {
    await abrir(page);
    const r = await page.evaluate(async () => {
      const antes = typeof window.XLSX;
      const p1 = window.cargarXLSX();
      const p2 = window.cargarXLSX();
      await Promise.all([p1, p2]);
      await window.cargarXLSX();
      return {
        antes,
        despues: typeof window.XLSX,
        scripts: document.querySelectorAll('script[src*="xlsx.full.min.js"]').length,
        mismaPromesa: p1 === p2
      };
    });
    expect(r.antes).toBe('undefined');
    expect(r.despues).toBe('object');
    expect(r.scripts).toBe(1);
    expect(r.mismaPromesa).toBe(true);
  });

  test('(e) guardar una rendición NO embebe adjuntos en detalleGastos y los guarda en el store adjuntos', async ({ page }) => {
    await abrir(page);
    const r = await page.evaluate(async () => {
      window.__guardados = [];
      window.puedeEditar = () => true;
      window.mostrarToast = () => {};
      window.guardar = async (store, obj) => {
        window.__guardados.push({ store, obj: JSON.parse(JSON.stringify(obj)) });
        return obj.id || (store === 'rendiciones' ? 1 : store === 'detalleGastos' ? 10 : 20);
      };
      window.cancelarEdicionRendicion = () => {};
      document.getElementById('rendicion-competencia').innerHTML = '<option value="1">C</option>';
      document.getElementById('rendicion-competencia').value = '1';
      document.getElementById('rendicion-autodromo').innerHTML = '<option value="1">A</option>';
      document.getElementById('rendicion-autodromo').value = '1';
      document.getElementById('rendicion-responsable').innerHTML = '<option value="1">R</option>';
      document.getElementById('rendicion-responsable').value = '1';
      document.getElementById('rendicion-fecha').value = '2026-01-01';
      document.getElementById('rendicion-id').value = '';
      detallesActuales = [{
        proveedorId: 1, tipoComprobante: 'A', conceptoId: 1, fecha: '2026-01-01', basico: 100, iva: 21,
        adjuntos: [{ nombre: 'f.pdf', archivo: 'data:application/pdf;base64,AAAA', tipoArchivo: 'application/pdf' }]
      }];
      await window.ejecutarGuardadoRendicion('borrador', false);
      return window.__guardados;
    });
    const detalle = r.find(g => g.store === 'detalleGastos');
    const adjunto = r.find(g => g.store === 'adjuntos');
    expect(detalle).toBeTruthy();
    expect(detalle.obj).not.toHaveProperty('adjuntos');
    expect(JSON.stringify(detalle.obj)).not.toContain('base64');
    expect(adjunto).toBeTruthy();
    expect(adjunto.obj.archivo).toContain('base64,AAAA');
    expect(adjunto.obj.detalleGastoId).toBe(10);
  });

  test('(e) editarRendicion no muta los objetos del caché de getTodos', async ({ page }) => {
    await abrir(page);
    const r = await page.evaluate(async () => {
      const detCache = [{ id: 10, rendicionId: 1, orden: 1 }];
      const adjCache = [{ id: 20, detalleGastoId: 10, nombre: 'f.pdf', archivo: 'data:x;base64,AAAA' }];
      const db = { detalleGastos: detCache, adjuntos: adjCache };
      window.puedeEditar = () => true;
      window.getTodos = async (store) => db[store] || [];
      window.obtenerPorId = async (store, id) => (store === 'rendiciones' ? { id, estado: 'borrador' } : null);
      window.cargarSelectoresRendicion = async () => {};
      window.llenarFormularioRendicion = async () => {};
      window.renderizarDetalleGastos = () => {};
      window.recalcularTodosLosTotales = () => {};
      await window.editarRendicion(1);
      return {
        cacheTieneAdjuntos: 'adjuntos' in detCache[0],
        enEdicion: detallesActuales[0].adjuntos.length,
        mismaReferenciaDetalle: detallesActuales[0] === detCache[0],
        mismaReferenciaAdj: detallesActuales[0].adjuntos[0] === adjCache[0]
      };
    });
    expect(r.cacheTieneAdjuntos).toBe(false);
    expect(r.enEdicion).toBe(1);
    expect(r.mismaReferenciaDetalle).toBe(false);
    expect(r.mismaReferenciaAdj).toBe(false);
  });
});
