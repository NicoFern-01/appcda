import { test, expect } from '@playwright/test';

// Estas pruebas reemplazan las funciones globales de persistencia (getTodos,
// eliminar, guardar) por un almacén en memoria para observar QUÉ se borra, sin
// tocar IndexedDB real. Los diálogos se simulan: confirm() nativo para
// competencia/categoría/circuito y mostrarConfirmacion() para el staff.

async function prepararPagina(page) {
  await page.goto('/');
  await page.waitForFunction(() =>
    typeof window.eliminarCompetencia === 'function' &&
    typeof window.respaldarStoresAntesDeMigrar === 'function');
}

// Instala el almacén en memoria dentro de la página con los datos dados.
async function instalarAlmacen(page, datos, opciones = {}) {
  await page.evaluate(({ datos, opciones }) => {
    window.__db = JSON.parse(JSON.stringify(datos));
    window.__borrados = [];
    window.__toasts = [];
    window.__confirmMsgs = [];
    window.puedeEditar = () => true;
    window.getTodos = async (store) => (window.__db[store] || []).map(x => ({ ...x }));
    window.obtenerPorId = async (store, id) =>
      (window.__db[store] || []).find(x => String(x.id) === String(id)) || null;
    window.eliminar = async (store, id) => {
      window.__borrados.push(`${store}:${id}`);
      window.__db[store] = (window.__db[store] || []).filter(x => String(x.id) !== String(id));
    };
    window.guardar = async (store, obj) => {
      const lista = window.__db[store] || (window.__db[store] = []);
      const i = lista.findIndex(x => String(x.id) === String(obj.id));
      if (i >= 0) lista[i] = { ...obj }; else lista.push({ ...obj });
      return obj.id;
    };
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    window.confirm = (m) => { window.__confirmMsgs.push(m); return opciones.confirmar !== false; };
    window.mostrarConfirmacion = async (_t, m) => { window.__confirmMsgs.push(m); return opciones.confirmar !== false; };
    window.listarCompetencias = () => {};
    window.listarStaff = () => {};
    window.listarCategoriasCircuitos = () => {};
  }, { datos, opciones });
}

const datosBase = () => ({
  competencias: [{ id: 1, nombre: 'C1', staffIds: [5], categoriasIds: [10], circuitoId: 20 }],
  gastos: [{ id: 1, competenciaId: 1 }, { id: 2, competenciaId: 1 }, { id: 3, competenciaId: 99 }],
  personalCompetencia: [{ id: 1, competenciaId: 1 }, { id: 2, competenciaId: 99 }],
  // Las designaciones guardan competenciaId y staffId como TEXTO
  designacionesPersonal: [
    { id: 'd1', competenciaId: '1', staffId: '5' },
    { id: 'd2', competenciaId: '1', staffId: '6' },
    { id: 'd3', competenciaId: '99', staffId: '5' }
  ],
  rendiciones: [],
  staff: [{ id: 5, nombre: 'Ana', apellido: 'Paz', competenciasIds: [1] }, { id: 6, nombre: 'Luis', apellido: 'Gil', competenciasIds: [] }],
  categorias: [{ id: 10, nombre: 'Cat usada' }, { id: 11, nombre: 'Cat libre' }],
  circuitos: [{ id: 20, nombre: 'Circ usado' }, { id: 21, nombre: 'Circ libre' }]
});

test.describe('Integridad referencial al borrar (etapa 4c)', () => {
  test('competencia con rendiciones se bloquea sin borrar nada', async ({ page }) => {
    await prepararPagina(page);
    const datos = datosBase();
    datos.rendiciones = [{ id: 1, competenciaId: 1 }, { id: 2, competenciaId: '1' }];
    await instalarAlmacen(page, datos);
    const r = await page.evaluate(async () => {
      await window.eliminarCompetencia(1);
      return { borrados: window.__borrados, toasts: window.__toasts, confirms: window.__confirmMsgs };
    });
    expect(r.borrados).toEqual([]);
    expect(r.confirms).toEqual([]);
    expect(r.toasts[0].m).toContain('2 rendición(es)');
    expect(r.toasts[0].t).toBe('error');
  });

  test('competencia sin rendiciones borra gastos, personal y designaciones propios', async ({ page }) => {
    await prepararPagina(page);
    await instalarAlmacen(page, datosBase());
    const r = await page.evaluate(async () => {
      await window.eliminarCompetencia(1);
      return { borrados: window.__borrados, confirms: window.__confirmMsgs };
    });
    expect(r.confirms[0]).toContain('2 gasto(s)');
    expect(r.confirms[0]).toContain('1 registro(s) de personal');
    expect(r.confirms[0]).toContain('2 designación(es)');
    expect(r.borrados).toContain('competencias:1');
    expect(r.borrados.filter(b => b.startsWith('gastos:')).sort()).toEqual(['gastos:1', 'gastos:2']);
    expect(r.borrados).toContain('personalCompetencia:1');
    expect(r.borrados.filter(b => b.startsWith('designacionesPersonal:')).sort())
      .toEqual(['designacionesPersonal:d1', 'designacionesPersonal:d2']);
    expect(r.borrados).not.toContain('gastos:3');
    expect(r.borrados).not.toContain('designacionesPersonal:d3');
    expect(r.borrados).not.toContain('personalCompetencia:2');
  });

  test('cancelar el confirm de competencia no borra nada', async ({ page }) => {
    await prepararPagina(page);
    await instalarAlmacen(page, datosBase(), { confirmar: false });
    const borrados = await page.evaluate(async () => {
      await window.eliminarCompetencia(1);
      return window.__borrados;
    });
    expect(borrados).toEqual([]);
  });

  test('eliminarStaff borra sus designaciones y no las de otro staff', async ({ page }) => {
    await prepararPagina(page);
    await instalarAlmacen(page, datosBase());
    const r = await page.evaluate(async () => {
      await window.eliminarStaff(5);
      return { borrados: window.__borrados, confirms: window.__confirmMsgs };
    });
    expect(r.confirms[0]).toContain('Tiene 2 designación(es) que también se eliminarán');
    expect(r.borrados).toContain('staff:5');
    expect(r.borrados).toContain('designacionesPersonal:d1');
    expect(r.borrados).toContain('designacionesPersonal:d3');
    expect(r.borrados).not.toContain('designacionesPersonal:d2');
  });

  test('cancelar eliminarStaff no toca nada', async ({ page }) => {
    await prepararPagina(page);
    await instalarAlmacen(page, datosBase(), { confirmar: false });
    const borrados = await page.evaluate(async () => {
      await window.eliminarStaff(5);
      return window.__borrados;
    });
    expect(borrados).toEqual([]);
  });

  test('categoría y circuito en uso se bloquean; los libres se borran', async ({ page }) => {
    await prepararPagina(page);
    await instalarAlmacen(page, datosBase());
    const r = await page.evaluate(async () => {
      await window.eliminarCategoria(10);
      await window.eliminarCircuito(20);
      const trasBloqueo = [...window.__borrados];
      const toasts = [...window.__toasts];
      await window.eliminarCategoria(11);
      await window.eliminarCircuito(21);
      return { trasBloqueo, toasts, final: window.__borrados };
    });
    expect(r.trasBloqueo).toEqual([]);
    expect(r.toasts[0].m).toContain('1 competencia(s)');
    expect(r.toasts[1].m).toContain('1 competencia(s)');
    expect(r.final).toEqual(['categorias:11', 'circuitos:21']);
  });

  test('respaldarStoresAntesDeMigrar guarda JSON legible y conserva solo 3', async ({ page }) => {
    await prepararPagina(page);
    await instalarAlmacen(page, { articulos: [{ id: 1, nombre: 'A' }], movimientosInventario: [{ id: 9 }] });
    const r = await page.evaluate(async () => {
      Object.keys(localStorage).filter(k => k.startsWith('cda_backup_migracion_')).forEach(k => localStorage.removeItem(k));
      for (let i = 0; i < 5; i++) {
        await window.respaldarStoresAntesDeMigrar('TEST', ['articulos', 'movimientosInventario']);
        await new Promise(res => setTimeout(res, 5)); // timestamps distintos
      }
      const claves = Object.keys(localStorage).filter(k => k.startsWith('cda_backup_migracion_TEST_'));
      const contenido = JSON.parse(localStorage.getItem(claves[0]));
      claves.forEach(k => localStorage.removeItem(k));
      return { cantidad: claves.length, contenido };
    });
    expect(r.cantidad).toBe(3);
    // La migración V9 real corre al cargar la página y puede agregar campos a los
    // objetos sembrados; se verifica lo sembrado, no la igualdad exacta del objeto.
    expect(r.contenido.articulos).toHaveLength(1);
    expect(r.contenido.articulos[0]).toMatchObject({ id: 1, nombre: 'A' });
    expect(r.contenido.movimientosInventario).toHaveLength(1);
    expect(r.contenido.movimientosInventario[0]).toMatchObject({ id: 9 });
  });
});
