import { test, expect } from '@playwright/test';

// Arreglos de revisión:
//  1) rendiciones: las filas de gasto quitadas en el editor se borran (con sus adjuntos) al guardar
//  2) rendiciones: doble clic en Guardar no duplica; con error NO se sale del editor
//  3) inventario: si falla el guardado del movimiento se revierte el stock; guard de doble envío
// Persistencia simulada en memoria: no toca IndexedDB ni Firestore reales.

async function abrir(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    typeof window.ejecutarGuardadoRendicion === 'function' &&
    typeof window.guardarMovimientoForm === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** Stubs comunes del editor de rendiciones; devuelve nada (estado en window.__*). */
const PREPARAR_RENDICION = () => {
  window.__orden = [];
  window.__toasts = [];
  window.__cancelaciones = 0;
  window.puedeEditar = () => true;
  window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
  window.cancelarEdicionRendicion = () => { window.__cancelaciones++; };
  window.invalidarCache = () => {};
  window.obtenerDatosFormularioRendicion = () => ({
    id: Number(document.getElementById('rendicion-id').value) || null,
    competenciaId: 1, autodromoId: 1, responsableId: 1, responsableNombre: '', fecha: '2026-01-01', observaciones: '',
  });
  document.getElementById('rendicion-id').value = '1';
};

test.describe('Rendiciones — filas eliminadas y doble guardado', () => {
  test('(1) al guardar se borran las filas quitadas (y sus adjuntos) y solo después de guardar las demás', async ({ page }) => {
    await abrir(page);
    await page.evaluate(PREPARAR_RENDICION);
    const r = await page.evaluate(async () => {
      const db = {
        detalleGastos: [{ id: 10, rendicionId: 1, orden: 1 }, { id: 11, rendicionId: 1, orden: 2 }],
        adjuntos: [{ id: 20, detalleGastoId: 10 }, { id: 21, detalleGastoId: 11 }, { id: 22, detalleGastoId: 11 }],
      };
      window.getTodos = async (store) => db[store] || [];
      window.obtenerPorId = async (store, id) => (store === 'rendiciones' ? { id, estado: 'borrador', fechaCreacion: 'x', usuarioCreacion: 'u' } : null);
      window.cargarSelectoresRendicion = async () => {};
      window.llenarFormularioRendicion = async () => {};
      window.renderizarDetalleGastos = () => {};
      window.recalcularTodosLosTotales = () => {};
      window.guardar = async (store, obj) => { window.__orden.push('guardar:' + store); return obj.id || 1; };
      window.eliminar = async (store, id) => { window.__orden.push(`eliminar:${store}:${id}`); };

      await window.editarRendicion(1);
      detallesActuales.splice(1, 1); // el usuario quita el gasto #2 (id 11)
      await window.ejecutarGuardadoRendicion('borrador', false);
      const primera = [...window.__orden];

      // Segundo guardado sin cambios: no vuelve a borrar nada.
      window.__orden = [];
      await window.ejecutarGuardadoRendicion('borrador', false);
      return { primera, segunda: [...window.__orden] };
    });

    const elim = r.primera.filter(o => o.startsWith('eliminar:'));
    expect(elim).toEqual(['eliminar:adjuntos:21', 'eliminar:adjuntos:22', 'eliminar:detalleGastos:11']);
    // Todas las escrituras de guardado van antes que cualquier borrado.
    const ultimoGuardar = r.primera.map(o => o.startsWith('guardar:')).lastIndexOf(true);
    const primerEliminar = r.primera.findIndex(o => o.startsWith('eliminar:'));
    expect(ultimoGuardar).toBeLessThan(primerEliminar);
    expect(r.segunda.filter(o => o.startsWith('eliminar:'))).toEqual([]);
  });

  test('(1b) si falla el guardado de un detalle NO se borra ninguna fila', async ({ page }) => {
    await abrir(page);
    await page.evaluate(PREPARAR_RENDICION);
    const r = await page.evaluate(async () => {
      const db = { detalleGastos: [{ id: 10, rendicionId: 1, orden: 1 }, { id: 11, rendicionId: 1, orden: 2 }], adjuntos: [] };
      window.getTodos = async (store) => db[store] || [];
      window.obtenerPorId = async (store, id) => (store === 'rendiciones' ? { id, estado: 'borrador' } : null);
      window.cargarSelectoresRendicion = async () => {};
      window.llenarFormularioRendicion = async () => {};
      window.renderizarDetalleGastos = () => {};
      window.recalcularTodosLosTotales = () => {};
      window.guardar = async (store, obj) => {
        if (store === 'detalleGastos') throw new Error('falla de escritura');
        return obj.id || 1;
      };
      window.eliminar = async (store, id) => { window.__orden.push(`eliminar:${store}:${id}`); };
      await window.editarRendicion(1);
      detallesActuales.splice(1, 1);
      await window.ejecutarGuardadoRendicion('borrador', false);
      return { orden: window.__orden, toasts: window.__toasts };
    });
    expect(r.orden).toEqual([]);
    expect(r.toasts.some(t => t.t === 'error')).toBe(true);
  });

  test('(2) doble clic en Guardar: un solo guardado y botones deshabilitados mientras corre', async ({ page }) => {
    await abrir(page);
    await page.evaluate(PREPARAR_RENDICION);
    const r = await page.evaluate(async () => {
      window.getTodos = async () => [];
      window.obtenerPorId = async () => null;
      let liberar; const gate = new Promise(res => { liberar = res; });
      let iniciado; const inicio = new Promise(res => { iniciado = res; });
      let guardadosRendicion = 0;
      window.guardar = async (store, obj) => {
        if (store === 'rendiciones') { guardadosRendicion++; iniciado(); await gate; }
        return obj.id || 1;
      };
      window.eliminar = async () => {};
      detallesActuales = [];
      const botones = () => [...document.querySelectorAll('#rendicion-editor button[onclick^="guardarRendicion"]')];

      const p1 = window.ejecutarGuardadoRendicion('borrador', false);
      await inicio;
      const deshabilitadosDurante = botones().length > 0 && botones().every(b => b.disabled);
      await window.ejecutarGuardadoRendicion('borrador', false); // segundo clic: debe volver enseguida
      liberar();
      await p1;
      return { guardadosRendicion, deshabilitadosDurante, habilitadosDespues: botones().every(b => !b.disabled) };
    });
    expect(r.guardadosRendicion).toBe(1);
    expect(r.deshabilitadosDurante).toBe(true);
    expect(r.habilitadosDespues).toBe(true);
  });

  test('(2b) con error no se sale del editor; con éxito sí (y el flag queda liberado)', async ({ page }) => {
    await abrir(page);
    await page.evaluate(PREPARAR_RENDICION);
    const r = await page.evaluate(async () => {
      window.getTodos = async () => [];
      window.obtenerPorId = async () => null;
      window.eliminar = async () => {};
      detallesActuales = [];
      let fallar = true;
      window.guardar = async (store, obj) => {
        if (fallar) throw new Error('sin conexión');
        return obj.id || 1;
      };
      await window.ejecutarGuardadoRendicion('borrador', true);
      const trasError = window.__cancelaciones;
      fallar = false;
      await window.ejecutarGuardadoRendicion('borrador', true); // el flag se liberó en finally
      return { trasError, trasExito: window.__cancelaciones };
    });
    expect(r.trasError).toBe(0);
    expect(r.trasExito).toBe(1);
  });
});

test.describe('Rendiciones — borrador sin importes negativos', () => {
  test('(4) guardarRendicionBorrador rechaza importes negativos y guarda con 0 o positivos', async ({ page }) => {
    await abrir(page);
    await page.evaluate(PREPARAR_RENDICION);
    const r = await page.evaluate(async () => {
      let llamadas = 0;
      window.ejecutarGuardadoRendicion = async () => { llamadas++; };

      detallesActuales = [{ basico: -100, iva: 0 }];
      await window.guardarRendicionBorrador();
      const negativo = { llamadas, toasts: [...window.__toasts] };

      window.__toasts = [];
      llamadas = 0;
      detallesActuales = [{ basico: 0, iva: 0 }, { basico: 100, iva: 21 }];
      await window.guardarRendicionBorrador();
      return { negativo, positivo: { llamadas, toasts: [...window.__toasts] } };
    });
    expect(r.negativo.llamadas).toBe(0);
    expect(r.negativo.toasts.some(t => t.t === 'error' && t.m.includes('no pueden ser negativos'))).toBe(true);
    expect(r.positivo.llamadas).toBe(1);
    expect(r.positivo.toasts.length).toBe(0);
  });
});

test.describe('Inventario — guardarMovimientoForm', () => {
  /** Stubs: consumo de 2 unidades de un artículo consumible; el guardado del movimiento es configurable. */
  const PREPARAR_MOVIMIENTO = () => {
    window.__ajustes = [];
    window.__toasts = [];
    window.__modalesCerrados = [];
    window.puedeEditar = () => true;
    window.esAdmin = () => false;
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    window.closeModal = (id) => { window.__modalesCerrados.push(id); };
    window.invalidarCache = () => {};
    window.listarMovimientosInventario = () => {};
    window.listarArticulos = () => {};
    window.obtenerPorId = async (store, id) => (store === 'articulos'
      ? { id: Number(id), nombre: 'Art', tipoBien: 'consumible', ubicaciones: [{ ubicacionId: 10, talleId: null, cantidad: 6 }] }
      : null);
    window.resolverUbicacionV9 = async () => 10;
    window.ajustarStockV9 = async (articuloId, talleId, opciones) => { window.__ajustes.push({ articuloId, talleId, ...opciones }); };
    const sel = document.getElementById('movimiento-articulo');
    sel.innerHTML = '<option value="1">Art</option>';
    sel.value = '1';
    document.getElementById('movimiento-tipo').value = 'consumo';
    document.getElementById('movimiento-cantidad').value = '2';
    document.getElementById('movimiento-motivo').value = 'Prueba';
    document.getElementById('movimiento-observaciones').value = '';
    document.getElementById('movimiento-tipo-bien').value = 'consumible';
  };

  test('(3) si falla el guardado del movimiento se revierte el stock, se avisa y el modal queda abierto', async ({ page }) => {
    await abrir(page);
    await page.evaluate(PREPARAR_MOVIMIENTO);
    const r = await page.evaluate(async () => {
      window.guardar = async () => { throw new Error('sin conexión'); };
      await window.guardarMovimientoForm({ preventDefault() {} });
      const boton = document.querySelector('#form-movimiento button[type="submit"]');
      return {
        ajustes: window.__ajustes, toasts: window.__toasts, cerrados: window.__modalesCerrados,
        botonHabilitado: !boton.disabled,
      };
    });
    expect(r.ajustes.map(a => a.tipoMovimiento)).toEqual(['consumo', 'ingreso']);
    expect(r.ajustes[1].cantidad).toBe(2);
    expect(r.ajustes[1].ubicacionDestinoId).toBe(r.ajustes[0].ubicacionOrigenId);
    expect(r.toasts.some(t => t.t === 'error' && t.m.includes('stock fue restaurado'))).toBe(true);
    expect(r.cerrados).not.toContain('modal-movimiento');
    expect(r.botonHabilitado).toBe(true);
  });

  test('(3b) guardado correcto: un solo ajuste, sin reversión, modal cerrado', async ({ page }) => {
    await abrir(page);
    await page.evaluate(PREPARAR_MOVIMIENTO);
    const r = await page.evaluate(async () => {
      window.guardar = async () => 77;
      await window.guardarMovimientoForm({ preventDefault() {} });
      return { ajustes: window.__ajustes, cerrados: window.__modalesCerrados };
    });
    expect(r.ajustes.map(a => a.tipoMovimiento)).toEqual(['consumo']);
    expect(r.cerrados).toContain('modal-movimiento');
  });

  test('(3c) doble envío: un solo ajuste y un solo movimiento; submit deshabilitado mientras corre', async ({ page }) => {
    await abrir(page);
    await page.evaluate(PREPARAR_MOVIMIENTO);
    const r = await page.evaluate(async () => {
      let liberar; const gate = new Promise(res => { liberar = res; });
      let iniciado; const inicio = new Promise(res => { iniciado = res; });
      let guardados = 0;
      window.guardar = async () => { guardados++; iniciado(); await gate; return 77; };
      const boton = document.querySelector('#form-movimiento button[type="submit"]');
      const p1 = window.guardarMovimientoForm({ preventDefault() {} });
      await inicio;
      const deshabilitadoDurante = boton.disabled;
      await window.guardarMovimientoForm({ preventDefault() {} });
      liberar();
      await p1;
      return { guardados, ajustes: window.__ajustes.length, deshabilitadoDurante, habilitadoDespues: !boton.disabled };
    });
    expect(r.guardados).toBe(1);
    expect(r.ajustes).toBe(1);
    expect(r.deshabilitadoDurante).toBe(true);
    expect(r.habilitadoDespues).toBe(true);
  });
});
