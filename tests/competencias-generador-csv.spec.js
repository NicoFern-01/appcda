import { test, expect } from '@playwright/test';

// ============================================================
// Generador de tarjetas: lector CSV correcto, SUSPENDIDA, circuito exacto vs parcial,
// aviso de año, categorías sin resolver. Datos ficticios, Firebase inerte, CSV mockeado.
// Diciembre de 2027: domingos 5, 12, 19, 26. Diciembre de 2026: 6, 13, 20, 27.
// ============================================================

const URL_CSV = 'https://ejemplo.invalid/calendario-csv.csv';

async function abrirApp(page, csvRef) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.route(URL_CSV + '**', (route) => route.fulfill({
    status: 200, contentType: 'text/csv; charset=utf-8', body: csvRef ? csvRef.valor : '',
  }));
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia && typeof window.openDB === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

async function prepararVista(page, csvRef) {
  await abrirApp(page, csvRef);
  await page.evaluate(async (url) => {
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    await window.guardar('categorias', { id: 1, nombre: 'TC2000', descripcion: '', activo: true });
    await window.guardar('categorias', { id: 2, nombre: 'F. Nacional', descripcion: '', activo: true });
    await window.guardar('circuitos', { id: 1, nombre: 'Autódromo Rafaela', ubicacion: 'Rafaela' });
    await window.guardar('circuitos', { id: 2, nombre: 'Autódromo Rosario', ubicacion: 'Rosario' });
    await window.guardar('configuracionGlobal', { id: 1, urlGoogleSheets: url });
    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-gen-csv', nombre: 'E2E Generador CSV', rol: 'admin', permisos: null };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso('admin');
    window.__CDA_MODULES__.vistas.switchView('competencias');
    await window.listarCompetencias();
  }, URL_CSV);
  await expect(page.locator('#view-competencias')).toHaveClass(/active/);
}

async function abrirModalYCargar(page, { anio = 2027, mes = 11 } = {}) {
  await page.evaluate(() => window.abrirGeneradorCompetencias());
  await expect(page.locator('#modal-generar-competencias')).toHaveClass(/active/);
  await page.fill('#gen-comp-anio', String(anio));
  await page.selectOption('#gen-comp-mes', String(mes));
  await page.click('#gen-comp-cargar');
}

const todasLasCompetencias = (page) => page.evaluate(() => window.getTodos('competencias'));

test.describe('Lector CSV puro', () => {
  test.beforeEach(async ({ page }) => { await abrirApp(page, { valor: '' }); });

  test('(a) comillas con coma, salto de línea en comillas, "" escapado, CRLF, BOM y última celda sin newline', async ({ page }) => {
    const r = await page.evaluate(() => {
      const { leerCSV } = window.__CDA_MODULES__.csvUtil;
      return {
        coma: leerCSV('a,"Termas, Concordia",c'),
        salto: leerCSV('a,"linea1\nlinea2",c\nx,y,z'),
        saltoCRLF: leerCSV('a,"l1\r\nl2",c\r\nx,y,z\r\n'),
        escapado: leerCSV('"dijo ""hola""",b'),
        crlf: leerCSV('a,b\r\nc,d\r\n'),
        cr: leerCSV('a,b\rc,d'),
        lf: leerCSV('a,b\nc,d\n'),
        bom: leerCSV('\uFEFFa,b\nc,d'),
        sinNewlineFinal: leerCSV('a,b\nc,d'),
        vaciaFinal: leerCSV('a,b\nc,'),
        comillasVacias: leerCSV('a,"",c'),
        lineaVacia: leerCSV('a\n\nb'),
        vacio: leerCSV(''),
      };
    });
    expect(r.coma).toEqual([['a', 'Termas, Concordia', 'c']]);
    expect(r.salto).toEqual([['a', 'linea1\nlinea2', 'c'], ['x', 'y', 'z']]);
    expect(r.saltoCRLF).toEqual([['a', 'l1\r\nl2', 'c'], ['x', 'y', 'z']]);
    expect(r.escapado).toEqual([['dijo "hola"', 'b']]);
    expect(r.crlf).toEqual([['a', 'b'], ['c', 'd']]);
    expect(r.cr).toEqual([['a', 'b'], ['c', 'd']]);
    expect(r.lf).toEqual([['a', 'b'], ['c', 'd']]);
    expect(r.bom).toEqual([['a', 'b'], ['c', 'd']]);
    expect(r.sinNewlineFinal).toEqual([['a', 'b'], ['c', 'd']]);
    expect(r.vaciaFinal).toEqual([['a', 'b'], ['c', '']]);
    expect(r.comillasVacias).toEqual([['a', '', 'c']]);
    expect(r.lineaVacia).toEqual([['a'], [''], ['b']]);
    expect(r.vacio).toEqual([]);
  });

  test('(b) parsearCalendarioCSV: celda con coma entre comillas queda íntegra; sin comillas = comportamiento anterior', async ({ page }) => {
    const r = await page.evaluate(() => {
      const conComillas = window.parsearCalendarioCSV(
        'DICIEMBRE,TC2000,F. NACIONAL,TOP RACE\n5,"Termas, Concordia",Rafaela,"Multi\nlinea"\n');
      const sinComillas = window.parsearCalendarioCSV(
        '\uFEFFCATEGORIAS DE AUTOS Y RUTA O CIRCUITO,,,\r\nDICIEMBRE,TC2000,F. NACIONAL,TOP RACE\r\n\r\n' +
        '5,Rafaela,,3\r\n12,A CONFIRMAR,Rosario,\r\nTexto suelto,x,y,z\r\n');
      return { conComillas, sinComillas };
    });
    expect(r.conComillas).toEqual([
      { mes: 11, domingo: 5, categoria: 'TC2000', lugar: 'Termas, Concordia' },
      { mes: 11, domingo: 5, categoria: 'F. NACIONAL', lugar: 'Rafaela' },
      { mes: 11, domingo: 5, categoria: 'TOP RACE', lugar: 'Multi\nlinea' },
    ]);
    expect(r.sinComillas).toEqual([
      { mes: 11, domingo: 5, categoria: 'TC2000', lugar: 'Rafaela' },
      { mes: 11, domingo: 5, categoria: 'TOP RACE', lugar: 'A confirmar' },
      { mes: 11, domingo: 12, categoria: 'TC2000', lugar: 'A confirmar' },
      { mes: 11, domingo: 12, categoria: 'F. NACIONAL', lugar: 'Rosario' },
    ]);
  });
});

test.describe('SUSPENDIDA', () => {
  const CSV_SUSP = [
    'DICIEMBRE,TC2000,F. NACIONAL',
    '5,Rafaela,SUSPENDIDA',
  ].join('\n');

  test('(c) el parser la marca, el calendario anual la muestra y el generador la propone destildada', async ({ page }) => {
    const csvRef = { valor: CSV_SUSP };
    await prepararVista(page, csvRef);

    const eventos = await page.evaluate((csv) => window.parsearCalendarioCSV(csv), CSV_SUSP);
    expect(eventos).toEqual([
      { mes: 11, domingo: 5, categoria: 'TC2000', lugar: 'Rafaela' },
      { mes: 11, domingo: 5, categoria: 'F. NACIONAL', lugar: 'Suspendida', estado: 'suspendida' },
    ]);

    // Calendario anual: sigue mostrándola, como 'Suspendida' (no 'A confirmar').
    await page.evaluate(() => window.cargarYParsearCalendario());
    const grid = await page.evaluate(() => document.getElementById('calendario-anual-grid').textContent);
    expect(grid).toContain('Suspendida');
    expect(grid).not.toContain('A confirmar');
    expect(await page.locator('#calendario-anual-grid .cal-badge-suspendida').count()).toBe(1);

    // Generador: dos filas; la suspendida marcada y destildada.
    await abrirModalYCargar(page);
    await expect(page.locator('.gen-comp-fila')).toHaveCount(2);
    const fila = page.locator('.gen-comp-fila', { hasText: 'Suspendida en el calendario' });
    await expect(fila).toHaveCount(1);
    await expect(fila.locator('input[type=checkbox]')).not.toBeChecked();
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 1 tarjeta');

    // Se puede tildar a mano.
    await fila.locator('input[type=checkbox]').check();
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 2 tarjetas');
    await fila.locator('input[type=checkbox]').uncheck();

    // Crear solo la normal: la suspendida no se crea ni se mezcla con otra.
    await page.click('#gen-comp-crear');
    await expect.poll(() => page.evaluate(() => window.__toasts.length)).toBeGreaterThan(0);
    const comps = await todasLasCompetencias(page);
    expect(comps.length).toBe(1);
    expect(comps[0].origenCalendario.clave).toBe('2027-12-05|RAFAELA');
    expect(comps[0].categoriasIds).toEqual([1]);
  });

  test('(c2) lógica pura: la suspendida no se agrupa y su lugar no completa un pendiente', async ({ page }) => {
    await abrirApp(page, { valor: '' });
    const r = await page.evaluate(() => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      const cats = [{ id: 1, nombre: 'TC2000' }, { id: 2, nombre: 'F. NACIONAL' }];
      const circ = [{ id: 10, nombre: 'Autódromo Rafaela', ubicacion: 'Rafaela' }];
      const eventos = [
        { mes: 11, domingo: 5, categoria: 'TC2000', lugar: 'Suspendida', estado: 'suspendida' },
        { mes: 11, domingo: 5, categoria: 'F. NACIONAL', lugar: 'Suspendida', estado: 'suspendida' },
      ];
      const props = g.agruparEventos(eventos, 11, circ, cats, 2027);
      const pendiente = [{ id: 7, nombre: 'x', origenCalendario: { pendiente: true, anio: 2027, mes: 11, domingo: 5, clave: '2027-12-05|A_CONFIRMAR|TC2000' } }];
      return {
        props: props.map(p => ({ clave: p.clave, suspendida: p.suspendida, circuitoId: p.circuitoId, lugar: p.lugar, errores: g.validarPropuesta(p) })),
        completar: g.proponerCompletados(eventos, 11, 2027, pendiente, circ).length,
      };
    });
    expect(r.props.length).toBe(2);
    for (const p of r.props) {
      expect(p.suspendida).toBe(true);
      expect(p.lugar).toBe('Suspendida');
      expect(p.circuitoId).toBeNull();
      expect(p.clave).toContain('|SUSPENDIDA|');
    }
    expect(r.completar).toBe(0);
  });
});

test.describe('Circuito', () => {
  test('(d) exacta se asigna; parcial NO y queda sugerida; varios => aviso (lógica pura)', async ({ page }) => {
    await abrirApp(page, { valor: '' });
    const r = await page.evaluate(() => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      const circ = [
        { id: 10, nombre: 'Autódromo Rafaela', ubicacion: 'Rafaela' },
        { id: 20, nombre: 'Autódromo Buenos Aires Oscar Galvez', ubicacion: 'CABA' },
        { id: 21, nombre: 'Autódromo Buenos Aires Gran Premio', ubicacion: 'CABA2' },
      ];
      const cats = [{ id: 1, nombre: 'TC2000' }];
      const ev = (lugar) => [{ mes: 11, domingo: 5, categoria: 'TC2000', lugar }];
      const prop = (lugar) => g.agruparEventos(ev(lugar), 11, circ, cats, 2027)[0];
      return {
        exactaUbic: g.resolverCircuito('rafaela', circ),
        exactaNombre: g.resolverCircuito('AUTODROMO RAFAELA', circ),
        parcial: g.resolverCircuito('Autódromo Rafaela Sur', circ),
        varios: g.resolverCircuito('Buenos Aires', circ),
        ninguna: g.resolverCircuito('Zonda', circ),
        pExacta: prop('Rafaela'),
        pParcial: prop('Autódromo Rafaela Sur'),
        pVarios: prop('Buenos Aires'),
      };
    });
    expect(r.exactaUbic).toMatchObject({ circuitoId: 10, coincidencia: 'exacta' });
    expect(r.exactaNombre).toMatchObject({ circuitoId: 10, coincidencia: 'exacta' });
    expect(r.parcial).toMatchObject({ circuitoId: null, circuitoSugerido: 10, coincidencia: 'parcial' });
    expect(r.varios).toMatchObject({ circuitoId: null, circuitoSugerido: null, coincidencia: 'varios' });
    expect(r.varios.candidatos.length).toBe(2);
    expect(r.ninguna).toMatchObject({ circuitoId: null, circuitoSugerido: null, coincidencia: 'ninguna' });

    expect(r.pExacta.circuitoId).toBe(10);
    expect(r.pParcial.circuitoId).toBeNull();
    expect(r.pParcial.circuitoSugerido).toBe(10);
    expect(r.pParcial.advertencias).toContain('Coincidencia parcial: «Autódromo Rafaela». Elegí el circuito para confirmarlo');
    expect(r.pVarios.circuitoId).toBeNull();
    expect(r.pVarios.circuitoSugerido).toBeNull();
    expect(r.pVarios.advertencias).toContain('2 circuitos posibles: elegí uno.');
  });

  test('(d2) vista previa: parcial no se asigna, muestra aviso y "(sugerido)"; al elegirlo se puede crear', async ({ page }) => {
    const csvRef = { valor: ['DICIEMBRE,TC2000', '5,Autódromo Rafaela Sur'].join('\n') };
    await prepararVista(page, csvRef);
    await abrirModalYCargar(page);
    await expect(page.locator('.gen-comp-fila')).toHaveCount(1);
    await expect(page.locator('#gen-comp-circuito-0')).toHaveValue('');
    await expect(page.locator('.gen-comp-avisos')).toContainText('Coincidencia parcial: «Autódromo Rafaela». Elegí el circuito para confirmarlo');
    await expect(page.locator('#gen-comp-circuito-0 option', { hasText: '(sugerido)' })).toHaveCount(1);
    await expect(page.locator('#gen-comp-circuito-0 option', { hasText: '(sugerido)' })).toContainText('Autódromo Rafaela');
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 0 tarjetas');
    await expect(page.locator('#gen-comp-crear')).toBeDisabled();

    await page.selectOption('#gen-comp-circuito-0', '1');
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 1 tarjeta');
  });
});

test.describe('Año', () => {
  const CSV_DIC = ['DICIEMBRE,TC2000', '5,Rafaela', '12,Rosario'].join('\n');

  test('(e) lógica pura: más de la mitad sin domingo => sospechoso; domingos del mes', async ({ page }) => {
    await abrirApp(page, { valor: '' });
    const r = await page.evaluate(() => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      const ev = (...dias) => dias.map(d => ({ mes: 11, domingo: d, categoria: 'TC2000', lugar: 'X' }));
      return {
        dom2027: g.domingosDelMes(2027, 11),
        dom2026: g.domingosDelMes(2026, 11),
        bien: g.evaluarAnio(ev(5, 12), 11, 2027),
        mal: g.evaluarAnio(ev(5, 12), 11, 2026),
        mitad: g.evaluarAnio(ev(5, 6), 11, 2027),
        dosDeTres: g.evaluarAnio(ev(5, 6, 7), 11, 2027),
        sinEventos: g.evaluarAnio([], 11, 2027),
      };
    });
    expect(r.dom2027).toEqual([5, 12, 19, 26]);
    expect(r.dom2026).toEqual([6, 13, 20, 27]);
    expect(r.bien).toMatchObject({ total: 2, noDomingo: 0, sospechoso: false });
    expect(r.mal).toMatchObject({ total: 2, noDomingo: 2, sospechoso: true });
    expect(r.mitad).toMatchObject({ total: 2, noDomingo: 1, sospechoso: false });
    expect(r.dosDeTres).toMatchObject({ total: 3, noDomingo: 2, sospechoso: true });
    expect(r.sinEventos.sospechoso).toBe(false);
  });

  test('(e2) vista previa: año equivocado => aviso global; año correcto => sin aviso; texto de domingos siempre', async ({ page }) => {
    await prepararVista(page, { valor: CSV_DIC });
    await page.evaluate(() => window.abrirGeneradorCompetencias());
    await page.fill('#gen-comp-anio', '2027');
    await page.selectOption('#gen-comp-mes', '11');
    await expect(page.locator('#gen-comp-domingos')).toHaveText('Los domingos del calendario para Diciembre 2027: 5, 12, 19, 26');

    await page.click('#gen-comp-cargar');
    await expect(page.locator('.gen-comp-fila')).toHaveCount(2);
    await expect(page.locator('#gen-comp-aviso-anio')).toBeHidden();

    await page.fill('#gen-comp-anio', '2026');
    await expect(page.locator('#gen-comp-domingos')).toHaveText('Los domingos del calendario para Diciembre 2026: 6, 13, 20, 27');
    await page.click('#gen-comp-cargar');
    await expect(page.locator('#gen-comp-aviso-anio')).toBeVisible();
    await expect(page.locator('#gen-comp-aviso-anio')).toHaveText('El año 2026 no parece coincidir con este calendario: 2 de 2 fechas no son domingo.');
  });
});

test.describe('Categorías', () => {
  test('(f) variantes de mayúsculas/puntos/espacios matchean (lógica pura)', async ({ page }) => {
    await abrirApp(page, { valor: '' });
    const r = await page.evaluate(() => {
      const g = window.__CDA_MODULES__.generadorCompetencias;
      const cats = [{ id: 2, nombre: 'F. Nacional' }, { id: 3, nombre: 'Top Race' }];
      return ['F. NACIONAL', 'f nacional', 'F.NACIONAL', 'FNACIONAL', ' f. Nacional ', 'TOP  RACE', 'Rotax']
        .map(n => g.resolverCategoria(n, cats));
    });
    expect(r).toEqual([2, 2, 2, 2, 2, 3, null]);
  });

  test('(f2) categoría sin resolver: chip rojo visible y no se puede crear hasta asignar una', async ({ page }) => {
    await prepararVista(page, { valor: ['DICIEMBRE,ROTAX', '5,Rafaela'].join('\n') });
    await abrirModalYCargar(page);
    await expect(page.locator('.gen-comp-fila')).toHaveCount(1);
    await expect(page.locator('.gen-comp-chip-rojo')).toHaveCount(1);
    await expect(page.locator('.gen-comp-chip-rojo')).toContainText('ROTAX');
    await expect(page.locator('#gen-comp-estado')).toContainText('sin equivalente');
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 0 tarjetas');
    await expect(page.locator('#gen-comp-crear')).toBeDisabled();
    await expect(page.locator('.gen-comp-errores')).toContainText('Elegí al menos una categoría.');

    await page.selectOption('#gen-comp-cat-0-0', '1');
    await expect(page.locator('#gen-comp-crear')).toHaveText('Crear 1 tarjeta');
    await expect(page.locator('.gen-comp-chip-rojo.gen-comp-chip-resuelto')).toHaveCount(1);
    await page.click('#gen-comp-crear');
    await expect.poll(() => page.evaluate(() => window.__toasts.length)).toBeGreaterThan(0);
    const comps = await todasLasCompetencias(page);
    expect(comps.length).toBe(1);
    expect(comps[0].categoriasIds).toEqual([1]);
    expect(comps[0].circuitoId).toBe(1);
  });
});

test('(g) el texto de ayuda dice que las fechas de inicio y fin son editables', async ({ page }) => {
  await prepararVista(page, { valor: ['DICIEMBRE,TC2000', '5,Rafaela'].join('\n') });
  await abrirModalYCargar(page);
  await expect(page.locator('.gen-comp-ayuda')).toContainText('viernes');
  await expect(page.locator('#gen-comp-inicio-0')).toHaveValue('2027-12-03');
  await page.fill('#gen-comp-inicio-0', '2027-12-02');
  await page.click('#gen-comp-crear');
  await expect.poll(() => page.evaluate(() => window.__toasts.length)).toBeGreaterThan(0);
  expect((await todasLasCompetencias(page))[0].fechaInicio).toBe('2027-12-02');
});
