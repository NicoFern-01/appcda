import { test, expect } from '@playwright/test';

// ============================================================
// Generador de tarjetas (competencias) desde el calendario.
// - Funciones puras: window.__CDA_MODULES__.generadorCompetencias (datos ficticios, años fijos).
// - Modal admin: CSV del calendario mockeado con page.route (sin red ni credenciales),
//   runtime de Firebase inerte. Se usa diciembre de 2027 (domingos 5 y 12; viernes 3 y 10).
// ============================================================

const URL_CSV = 'https://ejemplo.invalid/calendario.csv';

const CSV_INICIAL = [
  'DICIEMBRE,TC2000,F. NACIONAL,TOP RACE,TCR',
  '5,Rafaela,Rafaela,Rosario,A CONFIRMAR',
  '12,Rosario,,,3',
].join('\n');

const CSV_CONFIRMADO = [
  'DICIEMBRE,TC2000,F. NACIONAL,TOP RACE,TCR',
  '5,Rafaela,Rafaela,Rosario,Rafaela',
  '12,Rosario,,,Rosario',
].join('\n');

async function abrirApp(page, csvRef) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.route(URL_CSV + '**', (route) => route.fulfill({
    status: 200, contentType: 'text/csv; charset=utf-8', body: csvRef ? csvRef.valor : CSV_INICIAL,
  }));
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia && typeof window.openDB === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

async function prepararVista(page, { rol = 'admin', csvRef = null, archivar2027 = false } = {}) {
  await abrirApp(page, csvRef);
  await page.evaluate(async ({ rol, archivar2027, url }) => {
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    await window.guardar('categorias', { id: 1, nombre: 'TC2000', descripcion: '', activo: true });
    await window.guardar('categorias', { id: 2, nombre: 'F. Nacional', descripcion: '', activo: true });
    await window.guardar('categorias', { id: 3, nombre: 'Top Race', descripcion: '', activo: true });
    await window.guardar('categorias', { id: 4, nombre: 'TCR', descripcion: '', activo: true });
    await window.guardar('circuitos', { id: 1, nombre: 'Autódromo Rafaela', ubicacion: 'Rafaela' });
    await window.guardar('circuitos', { id: 2, nombre: 'Autódromo Rosario', ubicacion: 'Rosario' });
    await window.guardar('configuracionGlobal', { id: 1, urlGoogleSheets: url });
    if (archivar2027) {
      await window.guardar('configuracionGlobal', { id: 2, anosArchivados: [2027], anosDesarchivados: [] });
      window.puedeEditarArchivada = () => false;
    }
    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const permisos = rol === 'admin' ? null : { competencias: { ver: true, crear: true, editar: true } };
    const usuario = { id: 'e2e-gen', nombre: 'E2E Generador', rol, permisos };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso(rol);
    window.__CDA_MODULES__.vistas.switchView('competencias');
    await window.listarCompetencias();
  }, { rol, archivar2027, url: URL_CSV });
  await expect(page.locator('#view-competencias')).toHaveClass(/active/);
}

async function abrirModalYCargar(page, { anio = 2027, mes = 11, recargar = false } = {}) {
  await page.evaluate(() => window.abrirGeneradorCompetencias());
  await expect(page.locator('#modal-generar-competencias')).toHaveClass(/active/);
  await page.fill('#gen-comp-anio', String(anio));
  await page.selectOption('#gen-comp-mes', String(mes));
  await page.click(recargar ? '#gen-comp-recargar' : '#gen-comp-cargar');
}

const todasLasCompetencias = (page) => page.evaluate(() => window.getTodos('competencias'));

const CATEGORIAS = [
  { id: 1, nombre: 'TC2000' }, { id: 2, nombre: 'F. NACIONAL' }, { id: 3, nombre: 'TCR' },
];
const CIRCUITOS = [
  { id: 10, nombre: 'Autódromo Rafaela', ubicacion: 'Rafaela' },
  { id: 11, nombre: 'Autódromo Rosario', ubicacion: 'Rosario' },
];

test.describe('Generador de competencias — lógica pura', () => {
  test.beforeEach(async ({ page }) => { await abrirApp(page); });

  test('(a) viernes/domingo correctos, cruce de mes y advertencias', async ({ page }) => {
    const r = await page.evaluate(() => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      return {
        dic: g.fechasDeFinDeSemana(2026, 11, 20),
        nov1: g.fechasDeFinDeSemana(2026, 10, 1),
        mar1: g.fechasDeFinDeSemana(2026, 2, 1),
        ene2028: g.fechasDeFinDeSemana(2028, 0, 2),
        noDomingo: g.fechasDeFinDeSemana(2026, 11, 7),
        noExiste: g.fechasDeFinDeSemana(2026, 10, 31),
        cero: g.fechasDeFinDeSemana(2026, 11, 0),
      };
    });
    expect(r.dic).toMatchObject({ fechaInicio: '2026-12-18', fechaFin: '2026-12-20', valida: true, advertencia: null });
    expect(r.nov1).toMatchObject({ fechaInicio: '2026-10-30', fechaFin: '2026-11-01', advertencia: null });
    expect(r.mar1).toMatchObject({ fechaInicio: '2026-02-27', fechaFin: '2026-03-01', advertencia: null });
    expect(r.ene2028).toMatchObject({ fechaInicio: '2027-12-31', fechaFin: '2028-01-02', advertencia: null });
    expect(r.noDomingo).toMatchObject({ fechaInicio: '2026-12-05', fechaFin: '2026-12-07', valida: true });
    expect(r.noDomingo.advertencia).toContain('no es domingo');
    expect(r.noExiste.valida).toBe(false);
    expect(r.cero.valida).toBe(false);
  });

  test('(b) agrupa por domingo+lugar: mismas categorías juntas, lugares distintos separados', async ({ page }) => {
    const r = await page.evaluate(({ CATEGORIAS, CIRCUITOS }) => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      const eventos = [
        { mes: 11, domingo: 20, categoria: 'TC2000', lugar: 'Rafaela' },
        { mes: 11, domingo: 20, categoria: 'F. NACIONAL', lugar: 'RAFAELA ' },
        { mes: 11, domingo: 20, categoria: 'TCR', lugar: 'Rosario' },
        { mes: 11, domingo: 27, categoria: 'TCR', lugar: 'Rafaela' },
        { mes: 10, domingo: 15, categoria: 'TCR', lugar: 'Rafaela' }, // otro mes: se ignora
      ];
      const props = g.agruparEventos(eventos, 11, CIRCUITOS, CATEGORIAS, 2026);
      const existentes = g.detectarExistentes(
        g.agruparEventos(eventos, 11, CIRCUITOS, CATEGORIAS, 2026),
        [{ id: 1, fechaInicio: '2026-12-18', circuitoId: 11 }]);
      return {
        props: props.map(p => ({ clave: p.clave, cats: p.categoriasCalendario, ids: p.categoriasIds, circ: p.circuitoId })),
        existentes: existentes.map(p => ({ clave: p.clave, existente: p.existente })),
      };
    }, { CATEGORIAS, CIRCUITOS });
    expect(r.props.length).toBe(3);
    const rafaela = r.props.find(p => p.clave === '2026-12-20|RAFAELA');
    expect(rafaela.cats).toEqual(['TC2000', 'F. NACIONAL']);
    expect(rafaela.ids).toEqual([1, 2]);
    expect(rafaela.circ).toBe(10);
    expect(r.props.find(p => p.clave === '2026-12-20|ROSARIO').circ).toBe(11);
    expect(r.props.find(p => p.clave === '2026-12-27|RAFAELA')).toBeTruthy();
    // misma fechaInicio (viernes 2026-12-18) y mismo circuito => ya existe
    expect(r.existentes.find(p => p.clave === '2026-12-20|ROSARIO').existente).toBe(true);
    expect(r.existentes.find(p => p.clave === '2026-12-20|RAFAELA').existente).toBe(false);
  });

  test('(c) "A confirmar" no se agrupa: una propuesta por categoría y sin circuito', async ({ page }) => {
    const props = await page.evaluate(({ CATEGORIAS, CIRCUITOS }) => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      return g.agruparEventos([
        { mes: 11, domingo: 20, categoria: 'TC2000', lugar: 'A confirmar' },
        { mes: 11, domingo: 20, categoria: 'TCR', lugar: 'A confirmar' },
      ], 11, CIRCUITOS, CATEGORIAS, 2026);
    }, { CATEGORIAS, CIRCUITOS });
    expect(props.length).toBe(2);
    expect(props.map(p => p.clave).sort()).toEqual(['2026-12-20|A_CONFIRMAR|TC2000', '2026-12-20|A_CONFIRMAR|TCR']);
    for (const p of props) {
      expect(p.aConfirmar).toBe(true);
      expect(p.circuitoId).toBeNull();
      expect(p.categoriasIds.length).toBe(1);
    }
  });

  test('(d) circuito: 1 coincidencia, 0 y 2 candidatos', async ({ page }) => {
    const r = await page.evaluate(() => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      const circuitos = [
        { id: 10, nombre: 'Autódromo Rafaela', ubicacion: 'Rafaela' },
        { id: 20, nombre: 'Autódromo Buenos Aires Oscar Galvez', ubicacion: 'CABA' },
        { id: 21, nombre: 'Autódromo Buenos Aires Gran Premio', ubicacion: 'CABA2' },
      ];
      return {
        uno: g.resolverCircuito('Rafaela', circuitos),
        cero: g.resolverCircuito('Zonda', circuitos),
        dos: g.resolverCircuito('Buenos Aires', circuitos),
        aConfirmar: g.resolverCircuito('A confirmar', circuitos),
      };
    });
    expect(r.uno.circuitoId).toBe(10);
    expect(r.cero.circuitoId).toBeNull();
    expect(r.dos.circuitoId).toBeNull();
    expect(r.dos.candidatos.length).toBe(2);
    expect(r.aConfirmar.circuitoId).toBeNull();
  });

  test('(e) categoría sin resolver: se informa y la propuesta no es válida', async ({ page }) => {
    const r = await page.evaluate(({ CATEGORIAS, CIRCUITOS }) => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      const [p] = g.agruparEventos([{ mes: 11, domingo: 20, categoria: 'ROTAX', lugar: 'Rafaela' }], 11, CIRCUITOS, CATEGORIAS, 2026);
      return { p, errores: g.validarPropuesta(p) };
    }, { CATEGORIAS, CIRCUITOS });
    expect(r.p.categoriasSinResolver).toEqual(['ROTAX']);
    expect(r.p.categoriasIds).toEqual([]);
    expect(r.errores).toContain('Elegí al menos una categoría.');
  });
});

test.describe('Generador de competencias — modal', () => {
  test('(f) crea las tarjetas con viernes/domingo y origenCalendario; la segunda corrida no duplica', async ({ page }) => {
    await prepararVista(page);
    await expect(page.locator('#btn-generar-competencias')).toBeVisible();
    await abrirModalYCargar(page);
    await expect(page.locator('.gen-comp-fila')).toHaveCount(5);
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 5 tarjetas');

    await page.click('#gen-comp-crear');
    await expect.poll(() => page.evaluate(() => window.__toasts.length)).toBeGreaterThan(0);

    const comps = await todasLasCompetencias(page);
    expect(comps.length).toBe(5);
    const rafaela = comps.find(c => c.origenCalendario.clave === '2027-12-05|RAFAELA');
    expect(rafaela.fechaInicio).toBe('2027-12-03');
    expect(rafaela.fechaFin).toBe('2027-12-05');
    expect(rafaela.circuitoId).toBe(1);
    expect(rafaela.categoriasIds.sort()).toEqual([1, 2]);
    expect(rafaela.origenCalendario).toMatchObject({ anio: 2027, mes: 11, domingo: 5, lugar: 'Rafaela', pendiente: false });
    expect(typeof rafaela.origenCalendario.generadaEn).toBe('string');
    expect(rafaela.codigo).toBeTruthy();
    const pendientes = comps.filter(c => c.origenCalendario.pendiente);
    expect(pendientes.length).toBe(2);
    for (const p of pendientes) expect(p.circuitoId).toBeNull();
    expect(comps.find(c => c.origenCalendario.clave === '2027-12-12|ROSARIO').fechaInicio).toBe('2027-12-10');

    // Segunda corrida: todo "Ya existe" y cero escrituras.
    await page.evaluate(() => {
      window.__escrituras = 0;
      const original = window.guardar;
      window.guardar = async (...a) => { window.__escrituras++; return original(...a); };
    });
    await page.click('#gen-comp-cargar');
    await expect(page.locator('.gen-comp-fila.gen-comp-existente')).toHaveCount(5);
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 0 tarjetas');
    await expect(page.locator('#gen-comp-crear')).toBeDisabled();
    await page.evaluate(() => window.generadorCrear());
    expect(await page.evaluate(() => window.__escrituras)).toBe(0);
    expect((await todasLasCompetencias(page)).length).toBe(5);
  });

  test('(g) completar un pendiente: lugar concreto y pendiente=false sin pisar el nombre editado', async ({ page }) => {
    const csvRef = { valor: CSV_INICIAL };
    await prepararVista(page, { csvRef });
    await abrirModalYCargar(page);
    await expect(page.locator('.gen-comp-fila')).toHaveCount(5);
    await page.click('#gen-comp-crear');
    await expect.poll(() => page.evaluate(() => window.__toasts.length)).toBeGreaterThan(0);

    // El usuario renombra la tarjeta pendiente del 5/12; la del 12/12 conserva el nombre automático.
    await page.evaluate(async () => {
      const comps = await window.getTodos('competencias');
      const c5 = comps.find(c => c.origenCalendario.clave === '2027-12-05|A_CONFIRMAR|TCR');
      c5.nombre = 'Nombre editado a mano';
      await window.guardar('competencias', c5);
    });

    csvRef.valor = CSV_CONFIRMADO;
    await page.click('#gen-comp-recargar');
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 2 tarjetas');
    await page.click('#gen-comp-crear');
    await expect.poll(() => page.evaluate(() => window.__toasts.length)).toBeGreaterThan(1);

    const comps = await todasLasCompetencias(page);
    expect(comps.length).toBe(5);
    const c5 = comps.find(c => c.fechaFin === '2027-12-05' && c.categoriasIds.length === 1 && c.categoriasIds[0] === 4);
    expect(c5.nombre).toBe('Nombre editado a mano');
    expect(c5.circuitoId).toBe(1);
    expect(c5.origenCalendario).toMatchObject({ pendiente: false, lugar: 'Rafaela', clave: '2027-12-05|RAFAELA' });
    const c12 = comps.find(c => c.fechaFin === '2027-12-12' && c.categoriasIds.length === 1 && c.categoriasIds[0] === 4);
    expect(c12.circuitoId).toBe(2);
    expect(c12.origenCalendario.pendiente).toBe(false);
    expect(c12.nombre).toBe('Rosario Diciembre 2027 - TCR');
  });

  test('(h) un no-admin no ve el botón y no puede abrir ni crear', async ({ page }) => {
    await prepararVista(page, { rol: 'editor' });
    await expect(page.locator('#btn-generar-competencias')).toBeHidden();
    await page.evaluate(() => window.abrirGeneradorCompetencias());
    await expect(page.locator('#modal-generar-competencias')).not.toHaveClass(/active/);
    await page.evaluate(() => window.generadorCrear());
    expect((await todasLasCompetencias(page)).length).toBe(0);
  });

  test('(i) tarjeta pendiente: se abre sin circuito y guarda al elegirlo; las demás siguen exigiéndolo', async ({ page }) => {
    await prepararVista(page);
    await abrirModalYCargar(page);
    await expect(page.locator('.gen-comp-fila')).toHaveCount(5);
    await page.click('#gen-comp-crear');
    await expect.poll(() => page.evaluate(() => window.__toasts.length)).toBeGreaterThan(0);
    await page.evaluate(() => window.closeModal('modal-generar-competencias'));

    const comps = await todasLasCompetencias(page);
    const pend = comps.find(c => c.origenCalendario.clave === '2027-12-05|A_CONFIRMAR|TCR');
    const normal = comps.find(c => c.origenCalendario.clave === '2027-12-05|RAFAELA');

    // La tarjeta pendiente se muestra como "A confirmar" en el listado.
    await page.evaluate(async () => {
      await window.listarCompetencias(); // repuebla el selector de años
      document.getElementById('calendario-filtro-ano').value = '2027';
      await window.listarCompetencias();
    });
    await expect(page.locator('#calendario-list')).toContainText('Lugar a confirmar');

    await page.evaluate((id) => window.editarCompetencia(id), pend.id);
    await expect(page.locator('#competencia-circuito')).toHaveValue('');
    expect(await page.evaluate(() => document.getElementById('competencia-circuito').required)).toBe(false);
    await page.selectOption('#competencia-circuito', '1');
    await page.click('#modal-competencia button[type=submit]');
    await expect.poll(async () => {
      const c = (await todasLasCompetencias(page)).find(x => x.id === pend.id);
      return c && c.circuitoId;
    }).toBe(1);
    const guardada = (await todasLasCompetencias(page)).find(x => x.id === pend.id);
    expect(guardada.origenCalendario.pendiente).toBe(false);
    expect(guardada.origenCalendario.clave).toBe('2027-12-05|A_CONFIRMAR|TCR');

    // Una tarjeta normal con circuito vacío no se guarda.
    await page.evaluate((id) => window.editarCompetencia(id), normal.id);
    expect(await page.evaluate(() => document.getElementById('competencia-circuito').required)).toBe(true);
    await page.evaluate(() => {
      document.getElementById('competencia-circuito').value = '';
      return window.guardarCompetenciaForm({ preventDefault() {} });
    });
    const igual = (await todasLasCompetencias(page)).find(x => x.id === normal.id);
    expect(igual.circuitoId).toBe(1);
  });

  test('(j) año archivado sin permiso «archivadas»: se bloquea la creación', async ({ page }) => {
    await prepararVista(page, { archivar2027: true });
    await abrirModalYCargar(page);
    await expect(page.locator('.gen-comp-fila')).toHaveCount(5);
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 0 tarjetas');
    await expect(page.locator('#gen-comp-crear')).toBeDisabled();
    await expect(page.locator('.gen-comp-fila input[type=checkbox]:disabled')).toHaveCount(5);
    await page.evaluate(() => window.generadorCrear());
    expect((await todasLasCompetencias(page)).length).toBe(0);
  });
});
