import { test, expect } from '@playwright/test';

// ============================================================
// ETAPA 9 — Sinks de innerHTML: fechas, números sin tipar, ids en onclick,
// src de imágenes. Sin red ni Firebase: getTodos / obtenerPorId se stubean
// dentro de page.evaluate (perfil nuevo por test).
// ============================================================

const IMG = '<img src=x onerror="window.__pwn=1">';
const ID_COMILLA = "1');window.__pwn=1;('";

function vigilar(page) {
  const estado = { errores: [], dialogo: false };
  page.on('pageerror', (err) => estado.errores.push(err.message));
  page.on('dialog', async (d) => { estado.dialogo = true; await d.dismiss(); });
  return estado;
}

async function abrirApp(page, funciones) {
  await page.goto('/');
  await page.waitForFunction((nombres) => nombres.every((n) => typeof window[n] === 'function'), funciones);
  await page.evaluate(() => {
    window.__pwn = undefined;
    window.currentUser = { id: 'e2e', nombre: 'E2E', rol: 'admin', permisos: null };
    window.mostrarToast = () => {};
    window.esAdmin = () => true;
    window.puedeEditar = () => true;
    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
  });
}

/** Instala un "almacén" en memoria para getTodos / obtenerPorId. */
async function instalarDatos(page, datos) {
  await page.evaluate((d) => {
    window.getTodos = async (store) => (d[store] || []).map((x) => ({ ...x }));
    window.obtenerPorId = async (store, id) => (d[store] || []).find((x) => String(x.id) === String(id)) || null;
  }, datos);
}

async function estadoDom(page) {
  return page.evaluate(() => ({
    pwn: window.__pwn,
    imgOnerror: document.querySelectorAll('img[onerror*="__pwn"]').length,
    srcJs: Array.from(document.querySelectorAll('[src]')).filter((e) => /^\s*javascript:/i.test(e.getAttribute('src'))).length,
  }));
}

function limpio(r) {
  expect(r.pwn, 'window.__pwn se ejecutó').toBeUndefined();
  expect(r.imgOnerror, 'Hay un <img onerror> inyectado').toBe(0);
  expect(r.srcJs, 'Hay un src javascript:').toBe(0);
}

function sinExcepciones(estado) {
  expect(estado.dialogo, 'Se disparó un diálogo').toBe(false);
  expect(estado.errores, `Excepciones JS:\n${estado.errores.join('\n')}`).toEqual([]);
}

test.describe('Etapa 9 — competencias y gastos', () => {
  test('a) listarCompetencias y verCompetencia con fecha/categoría maliciosas', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['listarCompetencias', 'verCompetencia']);
    await instalarDatos(page, {
      competencias: [{ id: 1, nombre: 'C', codigo: 'X', circuitoId: 1, categoriasIds: [1], fechaInicio: IMG, fechaFin: IMG, staffIds: [] }],
      circuitos: [{ id: 1, nombre: 'Circ', ubicacion: 'L' }],
      categorias: [{ id: 1, nombre: IMG }],
    });
    for (const modo of ['list', 'cards']) {
      await page.evaluate(async (m) => {
        // eslint-disable-next-line no-undef
        calendarioViewMode = m;
        await window.listarCompetencias();
      }, modo);
      limpio(await estadoDom(page));
    }
    await page.evaluate(async () => { await window.verCompetencia(1); });
    limpio(await estadoDom(page));
    sinExcepciones(estado);
  });

  test('b) listarGastos y listarRendiciones con fecha e id maliciosos', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['listarGastos', 'listarRendiciones']);
    await instalarDatos(page, {
      competencias: [{ id: 1, nombre: 'C', codigo: 'X', categoriasIds: [], fechaInicio: IMG, fechaFin: IMG }],
      rendiciones: [{ id: IMG, competenciaId: 1, fecha: IMG, estado: 'completo' }],
    });
    await page.evaluate(async () => {
      await window.listarGastos();
      await window.listarRendiciones();
    });
    limpio(await estadoDom(page));
    sinExcepciones(estado);
  });
});

test.describe('Etapa 9 — inventario', () => {
  test('c) verArticulo: stockMinimo/stock maliciosos e imagen javascript: no se renderizan', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['verArticulo']);
    await instalarDatos(page, {
      articulos: [{ id: 5, codigo: 'A', nombre: 'Art', categoriaId: 1, controlaTalles: true, stockMinimo: IMG, imagenPrincipal: 'javascript:window.__pwn=1' }],
      categoriasInventario: [{ id: 1, nombre: 'Cat' }],
      articuloTalles: [{ articuloId: 5, talleId: 1, stock: IMG }],
      talles: [{ id: 1, nombre: 'M' }],
      imagenesArticulo: [{ articuloId: 5, url: 'javascript:window.__pwn=1' }],
    });
    await page.evaluate(async () => { await window.verArticulo(5); });
    limpio(await estadoDom(page));
    sinExcepciones(estado);
  });

  test('d) verArticulo conserva imágenes data:image y https', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['verArticulo', 'srcImagenSegura']);
    const r = await page.evaluate(() => ({
      data: window.srcImagenSegura('data:image/png;base64,iVBORw0KGgo='),
      jpg: window.srcImagenSegura('data:image/jpeg;base64,/9j/4AAQ'),
      https: window.srcImagenSegura('https://ejemplo.com/a.png'),
      svg: window.srcImagenSegura('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='),
      js: window.srcImagenSegura('javascript:alert(1)'),
      mailto: window.srcImagenSegura('mailto:a@b.com'),
      nulo: window.srcImagenSegura(null),
    }));
    expect(r.data).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(r.jpg).toBe('data:image/jpeg;base64,/9j/4AAQ');
    expect(r.https.startsWith('https://ejemplo.com/')).toBe(true);
    expect(r.svg).toBe('');
    expect(r.js).toBe('');
    expect(r.mailto).toBe('');
    expect(r.nulo).toBe('');
    sinExcepciones(estado);
  });

  test('e) listarCategoriasInventario: ids con comilla no ejecutan y llegan intactos a la función', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['listarCategoriasInventario']);
    await instalarDatos(page, {
      categoriasInventario: [{ id: ID_COMILLA, nombre: 'Cat' }],
      subcategoriasInventario: [{ id: ID_COMILLA, nombre: 'Sub', categoriaId: ID_COMILLA }],
      talles: [{ id: ID_COMILLA, nombre: 'T' }],
    });
    const r = await page.evaluate(async () => {
      const recibido = [];
      for (const fn of ['editarCategoriaInventario', 'eliminarCategoriaInventario', 'editarTalle', 'eliminarTalle', 'editarSubcategoria', 'eliminarSubcategoria']) {
        window[fn] = (id) => { recibido.push([fn, id]); };
      }
      await window.listarCategoriasInventario();
      document.querySelectorAll('#categorias-inventario-body button, #talles-body button, #subcategorias-body button').forEach((b) => b.click());
      return recibido;
    });
    expect(r.length).toBeGreaterThanOrEqual(4);
    for (const [, id] of r) expect(id).toBe("1');window.__pwn=1;('");
    limpio(await estadoDom(page));
    sinExcepciones(estado);
  });

  test('f) listarEntregas: fecha, cantidad e id maliciosos', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['listarEntregas']);
    await instalarDatos(page, {
      entregasInventario: [{ id: ID_COMILLA, personaId: 1, eventoId: 1, fecha: IMG }],
      staff: [{ id: 1, nombre: 'N', apellido: 'A' }],
      competencias: [{ id: 1, nombre: 'C' }],
      detalleEntregas: [{ entregaId: ID_COMILLA, articuloId: 1, cantidad: IMG }],
      articulos: [{ id: 1, nombre: 'Art' }],
      talles: [],
    });
    await page.evaluate(async () => {
      window.eliminarEntrega = () => {};
      await window.listarEntregas();
      document.querySelectorAll('#entregas-list button').forEach((b) => b.click());
    });
    limpio(await estadoDom(page));
    sinExcepciones(estado);
  });
});

test.describe('Etapa 9 — alojamientos', () => {
  test('g) renderizarAlojamientos y verAlojamiento: capacidad y foto maliciosas', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['renderizarAlojamientos', 'verAlojamiento']);
    await instalarDatos(page, {});
    await page.evaluate(async () => {
      const a = { id: 7, nombre: 'Hotel', capacidad: IMG_PAYLOAD(), fotoUrl: 'javascript:window.__pwn=1' };
      function IMG_PAYLOAD() { return '<img src=x onerror="window.__pwn=1">'; }
      // eslint-disable-next-line no-undef
      alojamientosCache = [a];
      window.renderizarAlojamientos([a]);
      await window.verAlojamiento(7);
    });
    limpio(await estadoDom(page));
    sinExcepciones(estado);
  });

  test('h) alojamiento con foto data:image válida se sigue mostrando', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['renderizarAlojamientos']);
    const src = await page.evaluate(() => {
      window.renderizarAlojamientos([{ id: 8, nombre: 'H', fotoUrl: 'data:image/jpeg;base64,/9j/4AAQ' }]);
      const img = document.querySelector('#alojamientos-list img');
      return img ? img.getAttribute('src') : null;
    });
    expect(src).toBe('data:image/jpeg;base64,/9j/4AAQ');
    sinExcepciones(estado);
  });
});
