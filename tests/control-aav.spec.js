import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// ============================================================
// Funcion control AAV (Pilotos): compara Base AAV, CDA y WEB por número de factura.
//  (a) normalizadores   (b) parsers (CSV ',' ';' tab, HTML, xlsx inyectado)
//  (c) comparación      (d) flujo UI (KPIs, filtros, paginación, export)
//  (e) guardado compacto, Ver Resultado, Eliminar, tope 20
//  (f) permisos         (g) columnas faltantes   (h) recorte > 850 KB
// Sin red ni credenciales: runtime de Firebase inerte desde addInitScript.
// ============================================================

async function abrirApp(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia &&
    window.__CDA_MODULES__?.controlAav &&
    typeof window.openDB === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** App lista con un usuario de prueba y la vista del submódulo abierta. */
async function prepararVista(page, { rol = 'admin', permisos = null } = {}) {
  await abrirApp(page);
  await page.evaluate(({ rol, permisos }) => {
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    window.__confirmaciones = [];
    window.__respuestaConfirmacion = true;
    window.mostrarConfirmacion = async (titulo, mensaje) => {
      window.__confirmaciones.push({ titulo, mensaje });
      return window.__respuestaConfirmacion;
    };
    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-aav', nombre: 'E2E AAV', rol, permisos };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso(rol);
    window.__CDA_MODULES__.vistas.switchView('funcion-control-aav');
  }, { rol, permisos });
  await expect(page.locator('#view-funcion-control-aav')).toHaveClass(/active/);
}

const archivo = (name, texto, mimeType = 'text/csv') => ({ name, mimeType, buffer: Buffer.from(texto, 'utf8') });

async function cargarArchivos(page, { aav, cda, web }) {
  await page.setInputFiles('#aav-file-base', archivo('base.csv', aav));
  await page.setInputFiles('#aav-file-cda', archivo('cda.csv', cda));
  await page.setInputFiles('#aav-file-web', archivo('web.csv', web));
}

const leerComparativas = (page) => page.evaluate(async () => {
  const db = await window.openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction(['comparativasAav'], 'readonly').objectStore('comparativasAav').getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
});

// ---- Fixtures ----
const AAV_OK = [
  'Nro Factura,Piloto,Importe,Fecha de Pago',
  '0001-00001234,PEREZ JUAN,1000,15/01/2026',
  '2,GOMEZ ANA,500,16/01/2026',
  '3,LOPEZ LUIS,700,17/01/2026',
  '4,SOSA PEDRO,800,18/01/2026',
].join('\n');
const CDA_OK = [
  'PTO VTA;NUMERO;FECHA;RAZON SOCIAL;CAB/ITEM;NETO C/DESC;TOTAL S/DESC',
  '1;1234;15/01/2026;JUAN PEREZ;091;1000;1000',
  '1;1234;15/01/2026;JUAN PEREZ;092;5;5',
  '0;4;18/01/2026;SOSA PEDRO;091;0;800',
].join('\n');
const WEB_OK = [
  'NumeroFactura,FechaPago,ValorUnitario,TotalFacturado,Apellido,Nombre',
  '2,16/01/2026,450,450,GOMEZ,ANA',
].join('\n');

test.describe('Funcion control AAV — normalizadores y parsers', () => {
  test('(a) normalizadores: factura, fecha (serial Excel), importe y nombres invertidos', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      return {
        f1: s.normalizarNroFactura('0001-00001234'),
        f2: s.normalizarNroFactura('abc'),
        f3: s.normalizarNroFactura(1234),
        d1: s.normalizarFechaISO('15/01/2026'),
        d2: s.normalizarFechaISO('5-1-26'),
        d3: s.normalizarFechaISO('2026-01-15'),
        d4: s.normalizarFechaISO(45306),
        d5: s.normalizarFechaISO(new Date(2026, 0, 15)),
        d6: s.normalizarFechaISO('31/02/2026'),
        d7: s.normalizarFechaISO('texto'),
        i1: s.normalizarImporte('1.234,56'),
        i2: s.normalizarImporte('1,234.56'),
        i3: s.normalizarImporte('$ 1234'),
        i4: s.normalizarImporte('1234,5'),
        i5: Number.isNaN(s.normalizarImporte('abc')),
        n1: s.normalizarNombreTokens('PEREZ JUAN'),
        n2: s.normalizarNombreTokens('Juan Pérez'),
        n3: s.normalizarNombreTokens('PÉREZ, juan'),
      };
    });
    expect(r.f1).toBe('100001234');
    expect(r.f2).toBe('');
    expect(r.f3).toBe('1234');
    expect(r.d1).toBe('2026-01-15');
    expect(r.d2).toBe('2026-01-05');
    expect(r.d3).toBe('2026-01-15');
    expect(r.d4).toBe('2024-01-15');
    expect(r.d5).toBe('2026-01-15');
    expect(r.d6).toBe('');
    expect(r.d7).toBe('');
    expect(r.i1).toBe(1234.56);
    expect(r.i2).toBe(1234.56);
    expect(r.i3).toBe(1234);
    expect(r.i4).toBe(1234.5);
    expect(r.i5).toBe(true);
    expect(r.n1).toBe('JUAN PEREZ');
    expect(r.n2).toBe('JUAN PEREZ');
    expect(r.n3).toBe('JUAN PEREZ');
  });

  test('(b) parsers AAV/CDA/WEB: CSV con , ; y tab, HTML, filtro 091 y factura PTO VTA+NUMERO', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      const aavComa = s.parsearAav('Nro Factura,Piloto,Importe,Fecha de Pago\n7,"PEREZ, JUAN",1000,15/01/2026\n\n,,,\n');
      const aavPuntoComa = s.parsearAav('nro factura;PILOTO;importe;fecha de pago\n8;GOMEZ ANA;"1.250,50";16/01/2026');
      const aavTab = s.parsearAav('Nro Factura\tPiloto\tImporte\tFecha de Pago\n9\tLOPEZ LUIS\t300\t17/01/2026');
      const aavHtml = s.parsearAav('<html><body><table><tr><th>Nro Factura</th><th>Piloto</th><th>Importe</th><th>Fecha de Pago</th></tr>'
        + '<tr><td>10</td><td>SOSA PEDRO</td><td>$ 1.250,50</td><td>2026-02-01</td></tr>'
        + '<tr><td>sin numero</td><td>X</td><td>1</td><td>2026-02-01</td></tr></table></body></html>');
      const cda = s.parsearCda([
        'PTO VTA;NUMERO;FECHA;RAZON SOCIAL;CAB/ITEM;NETO C/DESC;TOTAL S/DESC',
        '0001;1234;15/01/2026;JUAN PEREZ;091;900;1000',
        '1;1235;15/01/2026;OTRO;092;1;1',
        '2;7;16/01/2026;ANA GOMEZ;091;;750',
      ].join('\n'));
      const web = s.parsearWeb('NumeroFactura;FechaPago;TotalFacturado;Apellido;Nombre\n55;01/03/2026;"2.000,00";GOMEZ;ANA');
      return { aavComa, aavPuntoComa, aavTab, aavHtml, cda, web };
    });
    expect(r.aavComa).toEqual([{ factura: '7', piloto: 'PEREZ, JUAN', importe: 1000, fecha: '2026-01-15' }]);
    expect(r.aavPuntoComa).toEqual([{ factura: '8', piloto: 'GOMEZ ANA', importe: 1250.5, fecha: '2026-01-16' }]);
    expect(r.aavTab).toEqual([{ factura: '9', piloto: 'LOPEZ LUIS', importe: 300, fecha: '2026-01-17' }]);
    expect(r.aavHtml).toEqual([{ factura: '10', piloto: 'SOSA PEDRO', importe: 1250.5, fecha: '2026-02-01' }]);
    // CDA: solo 091; factura = String(Number(PTO VTA)) + NUMERO a 8 dígitos; importe = NETO (o TOTAL si vacío/0)
    expect(r.cda).toEqual([
      { factura: '100001234', piloto: 'JUAN PEREZ', importe: 900, fecha: '2026-01-15' },
      { factura: '200000007', piloto: 'ANA GOMEZ', importe: 750, fecha: '2026-01-16' },
    ]);
    // WEB: sin ValorUnitario usa TotalFacturado; nombre = Apellido + Nombre
    expect(r.web).toEqual([{ factura: '55', piloto: 'GOMEZ ANA', importe: 2000, fecha: '2026-03-01' }]);
  });

  test('(b2) lectura de archivos: windows-1252, xlsx inyectado, tope de 15 MB', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      const s = window.__CDA_MODULES__.controlAav;
      const latin1 = s.decodificarTexto(new Uint8Array([0x50, 0xe9, 0x72, 0x65, 0x7a]));
      const falsoXlsx = new File([new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])], 'base.xlsx');
      const matrices = await s.leerArchivoComoMatrices(falsoXlsx, {
        leerXlsx: async () => [[['Nro Factura', 'Piloto', 'Importe', 'Fecha de Pago'], [5, 'A B', 100.5, 45306]]],
      });
      const aav = s.parsearAav(matrices);
      let errGrande = '';
      try {
        await s.leerArchivoComoMatrices({ size: 16 * 1024 * 1024, arrayBuffer: async () => new ArrayBuffer(0) });
      } catch (e) { errGrande = e.message; }
      let errSinLector = '';
      try { await s.leerArchivoComoMatrices(falsoXlsx, {}); } catch (e) { errSinLector = e.message; }
      return { latin1, aav, errGrande, errSinLector };
    });
    expect(r.latin1).toBe('Pérez');
    expect(r.aav).toEqual([{ factura: '5', piloto: 'A B', importe: 100.5, fecha: '2024-01-15' }]);
    expect(r.errGrande).toContain('15 MB');
    expect(r.errSinLector).toContain('Excel');
  });

  test('(b3) formatos simples: CDA, WEB y AAV por alias; el formato original no cambia', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      const cda = s.parsearCda([
        'FECHA,FACT,IMPORTE,RAZON SOCIAL,,NRO DE FACTURA',
        '15/01/2026,66300015514,1000,JUAN PEREZ,,66300015514',
        '16/01/2026,067000021626,"750,50",ANA GOMEZ,,067000021626',
        '17/01/2026,,5,SIN FACTURA,,',
      ].join('\n'));
      const web = s.parsearWeb('NumeroFactura,FechaPago,ValorUnitario,NombrePiloto\n55,01/03/2026,2000,ana gomez');
      const aav = s.parsearAav('Piloto,Importe,Fecha de Pago,Nro Factura\nPEREZ JUAN,1000,15/01/2026,66300015514');
      // El formato original sigue dando lo mismo (091 filtrado, PTO VTA + NUMERO)
      const cdaOrig = s.parsearCda('PTO VTA;NUMERO;FECHA;RAZON SOCIAL;CAB/ITEM;NETO C/DESC;TOTAL S/DESC\n1;1234;15/01/2026;JUAN PEREZ;091;1000;1000\n1;1234;15/01/2026;JUAN PEREZ;092;5;5');
      const webOrig = s.parsearWeb('NumeroFactura,FechaPago,ValorUnitario,TotalFacturado,Apellido,Nombre\n2,16/01/2026,450,450,GOMEZ,ANA');
      let err = '';
      try { s.parsearCda('PTO VTA;NUMERO\n1;1'); } catch (e) { err = e.message; }
      return { cda, web, aav, cdaOrig, webOrig, err };
    });
    expect(r.cda).toEqual([
      { factura: '66300015514', piloto: 'JUAN PEREZ', importe: 1000, fecha: '2026-01-15' },
      { factura: '67000021626', piloto: 'ANA GOMEZ', importe: 750.5, fecha: '2026-01-16' },
    ]);
    expect(r.web).toEqual([{ factura: '55', piloto: 'ana gomez', importe: 2000, fecha: '2026-03-01' }]);
    expect(r.aav).toEqual([{ factura: '66300015514', piloto: 'PEREZ JUAN', importe: 1000, fecha: '2026-01-15' }]);
    expect(r.cdaOrig).toEqual([{ factura: '100001234', piloto: 'JUAN PEREZ', importe: 1000, fecha: '2026-01-15' }]);
    expect(r.webOrig).toEqual([{ factura: '2', piloto: 'GOMEZ ANA', importe: 450, fecha: '2026-01-16' }]);
    expect(r.err).toContain('CAB/ITEM');
  });

  test('(b4) comparación completa con los 3 formatos simples', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      const aav = s.parsearAav([
        'Piloto,Importe,Fecha de Pago,Nro Factura',
        'PEREZ JUAN,1000,15/01/2026,66300015514',
        'GOMEZ ANA,750.5,16/01/2026,67000021626',
        'LOPEZ LUIS,300,17/01/2026,55',
      ].join('\n'));
      const cda = s.parsearCda([
        'FECHA,FACT,IMPORTE,RAZON SOCIAL,,NRO DE FACTURA',
        '15/01/2026,66300015514,1000,JUAN PEREZ,,66300015514',
        '16/01/2026,067000021626,750.5,ANA GOMEZ,,067000021626',
      ].join('\n'));
      const web = s.parsearWeb('NumeroFactura,FechaPago,ValorUnitario,NombrePiloto\n55,17/01/2026,300,luis lopez');
      return s.compararFuentes(aav, cda, web, { modoInteligente: true });
    });
    expect(r.resultados.map((x) => [x.estado, x.nombre, x.importe, x.fecha, x.origen])).toEqual([
      ['FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL', 'CDA'],
      ['FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL', 'CDA'],
      ['FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL', 'WEB'],
    ]);
  });
});

test.describe('Funcion control AAV — comparación', () => {
  test('(c) encontrada/no encontrada, NO APLICA, tolerancia, "igual si coincide con alguna", duplicadas', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      const a = (factura, piloto, importe, fecha) => ({ factura, piloto, importe, fecha });
      const aav = [
        a('1', 'PEREZ JUAN', 100.004, '2026-01-01'),   // CDA igual en todo (tolerancia importe)
        a('2', 'NADIE', 50, '2026-01-02'),              // no está en ninguna fuente
        a('3', 'A B', 1000, '2026-01-03'),              // nombre igual solo con WEB; importe diferente en ambas
        a('4', 'PEREZ JUAN', 100.02, '2026-01-04'),     // importe fuera de tolerancia
        a('5', 'LOPEZ', 10, '2026-01-05'),              // CDA duplicada
      ];
      const cda = [
        a('1', 'JUAN PEREZ', 100, '2026-01-01'),
        a('3', 'X Y', 900, '2026-01-03'),
        a('4', 'JUAN PEREZ', 100, '2026-01-04'),
        a('5', 'LOPEZ', 10, '2026-01-05'),
        a('5', 'LOPEZ', 10, '2026-01-05'),
      ];
      const web = [a('3', 'B A', 950, '2026-01-03')];
      const inteligente = s.compararFuentes(aav, cda, web, { modoInteligente: true });
      const exacto = s.compararFuentes([a('1', 'PEREZ JUAN', 100, '2026-01-01')], [a('1', 'JUAN PEREZ', 100, '2026-01-01')], [], { modoInteligente: false });
      return { inteligente, exacto };
    });
    const [f1, f2, f3, f4, f5] = r.inteligente.resultados;
    expect([f1.estado, f1.nombre, f1.importe, f1.fecha, f1.origen, f1.detalle])
      .toEqual(['FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL', 'CDA', '']);
    expect([f2.estado, f2.nombre, f2.importe, f2.fecha])
      .toEqual(['NO SE ENCONTRO FACTURA', 'NO APLICA', 'NO APLICA', 'NO APLICA']);
    // Igual si coincide con ALGUNA fuente: nombre (WEB), fecha (ambas); importe no coincide con ninguna.
    expect([f3.nombre, f3.importe, f3.fecha, f3.origen]).toEqual(['NOMBRE IGUAL', 'IMPORTE DIFERENTE', 'FECHA IGUAL', 'CDA+WEB']);
    expect(f3.detalle).toBe('Importe AAV 1000 / CDA 900 / WEB 950');
    expect(f4.importe).toBe('IMPORTE DIFERENTE');
    expect(f5.detalle).toContain('CDA duplicada');
    expect(r.inteligente.kpis).toEqual({
      totalAav: 5, encontradas: 4, noEncontradas: 1,
      nombreIgual: 4, nombreDiferente: 0,
      importeCorrecto: 2, importeDiferente: 2,
      fechaIgual: 4, fechaDiferente: 0,
      totalCda: 5, totalWeb: 1,
    });
    // Modo exacto: el orden invertido ya no coincide.
    expect(r.exacto.resultados[0].nombre).toBe('NOMBRE DIFERENTE');
    expect(r.exacto.resultados[0].detalle).toBe('Nombre AAV PEREZ JUAN / CDA JUAN PEREZ');
  });
});

test.describe('Funcion control AAV — interfaz', () => {
  test('(d) flujo UI: KPIs, 5 columnas + detalle, filtros y modo exacto', async ({ page }) => {
    await prepararVista(page);
    await cargarArchivos(page, { aav: AAV_OK, cda: CDA_OK, web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');

    await expect(page.locator('#aav-kpi-totalAav')).toHaveText('4');
    const kpis = await page.evaluate(() => Object.fromEntries(
      [...document.querySelectorAll('#aav-kpis .aav-kpi')].map((el) => [el.dataset.kpi, el.querySelector('strong').textContent])));
    expect(kpis).toEqual({
      totalAav: '4', encontradas: '3', noEncontradas: '1', nombreIgual: '3', nombreDiferente: '0',
      importeCorrecto: '2', importeDiferente: '1', fechaIgual: '3', fechaDiferente: '0', totalCda: '2', totalWeb: '1',
    });

    const filas = await page.locator('#aav-resultados-body tr').evaluateAll((trs) =>
      trs.map((tr) => [...tr.children].map((td) => td.textContent)));
    expect(filas).toHaveLength(4);
    expect(filas[0].slice(0, 5)).toEqual(['100001234', 'FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL']);
    expect(filas[0][5]).toBe('CDA');
    expect(filas[1].slice(0, 5)).toEqual(['2', 'FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE DIFERENTE', 'FECHA IGUAL']);
    expect(filas[1][5]).toBe('WEB - Importe AAV 500 / WEB 450');
    expect(filas[2].slice(0, 5)).toEqual(['3', 'NO SE ENCONTRO FACTURA', 'NO APLICA', 'NO APLICA', 'NO APLICA']);
    expect(filas[3].slice(0, 5)).toEqual(['4', 'FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL']);

    // Clases de color
    await expect(page.locator('#aav-resultados-body tr').nth(1).locator('td').nth(3)).toHaveClass(/aav-estado-error/);
    await expect(page.locator('#aav-resultados-body tr').nth(0).locator('td').nth(1)).toHaveClass(/aav-estado-ok/);
    await expect(page.locator('#aav-resultados-body tr').nth(2).locator('td').nth(2)).toHaveClass(/aav-estado-na/);

    // Filtros
    await page.selectOption('#filtro-estado-control-aav', 'no-encontradas');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(1);
    await page.selectOption('#filtro-estado-control-aav', 'diferencias');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(1);
    await page.selectOption('#filtro-estado-control-aav', 'encontradas');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(3);
    await page.selectOption('#filtro-estado-control-aav', 'todos');
    await page.fill('#buscar-control-aav', '100001234');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(1);
    await page.fill('#buscar-control-aav', '');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(4);

    // Modo exacto: PEREZ JUAN != JUAN PEREZ
    await page.uncheck('#aav-modo-inteligente');
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-resultados-body tr').first().locator('td').nth(2)).toHaveText('NOMBRE DIFERENTE');
  });

  test('(d2) paginación de 50 filas, Limpiar y export CSV/XLS', async ({ page }) => {
    await prepararVista(page);
    const filasAav = ['Nro Factura,Piloto,Importe,Fecha de Pago'];
    for (let i = 1; i <= 120; i++) filasAav.push(`${i},PILOTO ${i},100,01/01/2026`);
    await cargarArchivos(page, {
      aav: filasAav.join('\n'),
      cda: 'PTO VTA;NUMERO;FECHA;RAZON SOCIAL;CAB/ITEM;NETO C/DESC\n1;1;01/01/2026;PILOTO 1;091;100',
      web: 'NumeroFactura,FechaPago,ValorUnitario,Apellido,Nombre\n2,01/01/2026,100,2,PILOTO',
    });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-kpi-totalAav')).toHaveText('120');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(50);
    await expect(page.locator('#aav-pagination')).toContainText('Página 1 de 3');
    await page.locator('#aav-pagination .pagination-next').click();
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(50);
    await page.locator('#aav-pagination .pagination-next').click();
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(20);
    await expect(page.locator('#aav-pagination .pagination-next')).toBeDisabled();

    // Export CSV (descarga real) y XLS
    const [dlCsv] = await Promise.all([page.waitForEvent('download'), page.click('#btn-exportar-csv-aav')]);
    const csv = fs.readFileSync(await dlCsv.path(), 'utf8');
    expect(csv.startsWith('\uFEFFFACTURA;ESTADO DE FACTURA;COMPARACION NOMBRE;COMPARACION IMPORTE;COMPARACION FECHA DE PAGO;DETALLE / ORIGEN')).toBe(true);
    expect(csv.trim().split(/\r\n/)).toHaveLength(121);
    const [dlXls] = await Promise.all([page.waitForEvent('download'), page.click('#btn-exportar-xls-aav')]);
    expect(dlXls.suggestedFilename()).toMatch(/\.xls$/);
    expect(fs.readFileSync(await dlXls.path(), 'utf8')).toContain('<table');

    // Limpiar: reinicia inputs y resultados
    await page.click('#btn-limpiar-control-aav');
    await expect(page.locator('#aav-resultados-card')).toBeHidden();
    await expect(page.locator('#aav-kpis .aav-kpi')).toHaveCount(0);
    expect(await page.evaluate(() => document.getElementById('aav-file-base').files.length)).toBe(0);
  });

  test('(d3) export neutraliza fórmulas (=,+,-,@) y escapa HTML en el XLS', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      const base = { estado: 'FACTURA ENCONTRADA', nombre: 'NOMBRE IGUAL', importe: 'IMPORTE CORRECTO', fecha: 'FECHA IGUAL', origen: 'CDA' };
      const filas = [
        { ...base, factura: '=CMD|calc', detalle: '' },
        { ...base, factura: '+1', detalle: '@SUMA(A1)' },
        { ...base, factura: '<script>alert(1)</script>', detalle: 'a;b"c' },
      ];
      return { csv: s.generarCSV(filas), xls: s.generarXLS(filas) };
    });
    const lineas = r.csv.replace(/^\uFEFF/, '').split('\r\n');
    expect(lineas[1].startsWith("'=CMD|calc;")).toBe(true);
    expect(lineas[2].startsWith("'+1;")).toBe(true);
    expect(lineas[2]).toContain('CDA - @SUMA(A1)'); // el detalle empieza con 'CDA -' (no con @)
    expect(lineas[3]).toContain('"CDA - a;b""c"');
    // En el XLS la comilla neutralizadora sale escapada como entidad HTML.
    expect(r.xls).toContain('&#39;=CMD|calc');
    expect(r.xls).not.toContain('<script>');
    expect(r.xls).toContain('&lt;script&gt;');
    expect(r.xls).toContain('aav-estado-ok');
    expect(r.xls).toContain('background-color:#dcfce7');
  });
});

test.describe('Funcion control AAV — persistencia compacta, historial y permisos', () => {
  test('(e) guarda doc compacto sin filas crudas; Ver Resultado reabre igual; Eliminar pide confirmación', async ({ page }) => {
    await prepararVista(page);
    await cargarArchivos(page, { aav: AAV_OK, cda: CDA_OK, web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-historial-body tr[data-comparativa-id]')).toHaveCount(1);

    const docs = await leerComparativas(page);
    expect(docs).toHaveLength(1);
    const doc = docs[0];
    expect(doc.id).toMatch(/^aav_\d+_[a-z0-9]{4}$/);
    expect(doc.formato).toBe('compacto-v1');
    expect(doc.recortadoNube).toBe(false);
    expect(doc.modoInteligente).toBe(true);
    expect(doc.usuario).toBe('E2E AAV');
    expect(doc.kpis.totalAav).toBe(4);
    expect(doc.filas).toHaveLength(4);
    // Cada fila es UN string (Firestore no admite arrays anidados) y no hay archivos crudos.
    expect(doc.filas.every((f) => typeof f === 'string')).toBe(true);
    const json = JSON.stringify(doc);
    expect(json.length).toBeLessThan(5000);
    expect(json).not.toMatch(/base64|data:|Nro Factura|NETO C\/DESC/);
    expect(Object.keys(doc).sort()).toEqual(
      ['cabecera', 'createdAt', 'fechaEjecucion', 'filas', 'formato', 'id', 'kpis', 'modoInteligente', 'recortadoNube', 'updatedAt', 'usuario', 'version'].sort());

    const antes = await page.locator('#aav-resultados-body tr').evaluateAll((trs) => trs.map((tr) => tr.textContent));
    await page.click('#btn-limpiar-control-aav');
    await expect(page.locator('#aav-resultados-card')).toBeHidden();
    await page.locator('#aav-historial-body .aav-btn-ver').click();
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(4);
    const despues = await page.locator('#aav-resultados-body tr').evaluateAll((trs) => trs.map((tr) => tr.textContent));
    expect(despues).toEqual(antes);
    await expect(page.locator('#aav-kpi-importeDiferente')).toHaveText('1');

    // Eliminar: pide confirmación; si se cancela no borra.
    await page.evaluate(() => { window.__respuestaConfirmacion = false; });
    await page.locator('#aav-historial-body .aav-btn-eliminar').click();
    await expect.poll(() => page.evaluate(() => window.__confirmaciones.length)).toBe(1);
    expect(await leerComparativas(page)).toHaveLength(1);
    await page.evaluate(() => { window.__respuestaConfirmacion = true; });
    await page.locator('#aav-historial-body .aav-btn-eliminar').click();
    await expect.poll(async () => (await leerComparativas(page)).length).toBe(0);
    expect(await page.evaluate(() => window.__confirmaciones.length)).toBe(2);
  });

  test('(e2) tope de 20 comparativas: la 21ª pide confirmación y elimina la más antigua; si se cancela no se guarda', async ({ page }) => {
    await prepararVista(page);
    await page.evaluate(async () => {
      const s = window.__CDA_MODULES__.controlAav;
      const p = window.__CDA_MODULES__.persistencia;
      for (let i = 0; i < 20; i++) {
        const doc = s.construirDocumentoComparativa([], { totalAav: 0 }, { usuario: 'seed', modoInteligente: true });
        doc.id = 'aav_seed_' + String(i).padStart(2, '0');
        doc.fechaEjecucion = new Date(2026, 0, i + 1).toISOString();
        await p.guardar('comparativasAav', doc);
      }
    });
    expect(await leerComparativas(page)).toHaveLength(20);

    // Cancelar: el resultado se ve y se exporta, pero el historial no cambia.
    await page.evaluate(() => { window.__respuestaConfirmacion = false; });
    await cargarArchivos(page, { aav: AAV_OK, cda: CDA_OK, web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(4);
    await expect.poll(() => page.evaluate(() => window.__confirmaciones.length)).toBe(1);
    expect(await page.evaluate(() => window.__confirmaciones[0].mensaje)).toContain('más antigua');
    const trasCancelar = await leerComparativas(page);
    expect(trasCancelar).toHaveLength(20);
    expect(trasCancelar.map((d) => d.id)).toContain('aav_seed_00');

    // Aceptar: se elimina la más antigua y entra la nueva (siguen siendo 20).
    await page.evaluate(() => { window.__respuestaConfirmacion = true; });
    await page.click('#btn-ejecutar-control-aav');
    await expect.poll(async () => (await leerComparativas(page)).map((d) => d.id).includes('aav_seed_00')).toBe(false);
    const finales = await leerComparativas(page);
    expect(finales).toHaveLength(20);
    expect(finales.some((d) => d.usuario === 'E2E AAV')).toBe(true);
  });

  test('(e3) con 20 guardadas y sin permiso de eliminar: guarda la nueva, no poda y avisa', async ({ page }) => {
    await prepararVista(page, { rol: 'editor', permisos: { 'funcion-control-aav': { ver: true, crear: true } } });
    await page.evaluate(async () => {
      const s = window.__CDA_MODULES__.controlAav;
      const p = window.__CDA_MODULES__.persistencia;
      for (let i = 0; i < 20; i++) {
        const doc = s.construirDocumentoComparativa([], { totalAav: 0 }, { usuario: 'seed', modoInteligente: true });
        doc.id = 'aav_seed_' + String(i).padStart(2, '0');
        doc.fechaEjecucion = new Date(2026, 0, i + 1).toISOString();
        await p.guardar('comparativasAav', doc);
      }
    });
    await cargarArchivos(page, { aav: AAV_OK, cda: CDA_OK, web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');
    await expect.poll(async () => (await leerComparativas(page)).length).toBe(21);
    const finales = await leerComparativas(page);
    expect(finales.map((d) => d.id)).toContain('aav_seed_00');
    expect(finales.some((d) => d.usuario === 'E2E AAV')).toBe(true);
    expect(await page.evaluate(() => window.__confirmaciones.length)).toBe(0);
    const toasts = await page.evaluate(() => window.__toasts.map((t) => t.m));
    expect(toasts.some((m) => m.includes('No se pudo podar el historial'))).toBe(true);
  });

  test('(f) permisos: un viewer no ve ejecutar ni eliminar, pero sí el historial', async ({ page }) => {
    await prepararVista(page);
    await page.evaluate(async () => {
      const s = window.__CDA_MODULES__.controlAav;
      const doc = s.construirDocumentoComparativa([], { totalAav: 0 }, { usuario: 'seed', modoInteligente: true });
      await window.__CDA_MODULES__.persistencia.guardar('comparativasAav', doc);
    });
    // Admin: ve el formulario y el botón Eliminar.
    await expect(page.locator('#btn-ejecutar-control-aav')).toBeVisible();
    await page.evaluate(() => window.renderHistorialAav());
    await expect(page.locator('#aav-historial-body .aav-btn-eliminar')).toHaveCount(1);

    // Viewer: solo 'ver'.
    await page.evaluate(async () => {
      const usuario = { id: 'e2e-viewer', nombre: 'Viewer', rol: 'viewer', permisos: { 'funcion-control-aav': { ver: true } } };
      window.currentUser = usuario;
      window.__CDA_MODULES__.vistas.aplicarControlDeAcceso('viewer');
      await window.renderHistorialAav();
    });
    await expect(page.locator('#aav-form-card')).toBeHidden();
    await expect(page.locator('#btn-ejecutar-control-aav')).toBeHidden();
    await expect(page.locator('#btn-limpiar-control-aav')).toBeHidden();
    await expect(page.locator('#aav-historial-body .aav-btn-ver')).toHaveCount(1);
    await expect(page.locator('#aav-historial-body .aav-btn-eliminar')).toHaveCount(0);

    // Aunque llame a la función directamente, el permiso se verifica de nuevo.
    await page.evaluate(async () => {
      await window.ejecutarControlAav();
      await window.eliminarComparativaAav('inexistente');
    });
    const toasts = await page.evaluate(() => window.__toasts.map((t) => t.m));
    expect(toasts.some((m) => m.includes('permiso para ejecutar'))).toBe(true);
    expect(toasts.some((m) => m.includes('permiso para eliminar'))).toBe(true);
    expect(await page.evaluate(() => window.__confirmaciones.length)).toBe(0);
    expect(await leerComparativas(page)).toHaveLength(1);
  });

  test('(g) columnas faltantes: mensaje claro con el archivo y nada guardado', async ({ page }) => {
    await prepararVista(page);
    await cargarArchivos(page, {
      // Sin columna de factura (la unica obligatoria): el error lista las columnas halladas.
      aav: 'Piloto,Importe,Fecha de Pago\nA B,10,01/01/2026',
      cda: CDA_OK,
      web: WEB_OK,
    });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-mensaje')).toContainText('Base AAV');
    await expect(page.locator('#aav-mensaje')).toContainText('Importe');
    const toasts = await page.evaluate(() => window.__toasts);
    expect(toasts.some((t) => t.t === 'error' && t.m.includes('Base AAV') && t.m.includes('Importe'))).toBe(true);
    expect(await leerComparativas(page)).toHaveLength(0);
    await expect(page.locator('#aav-resultados-card')).toBeHidden();

    // CDA sin columnas -> nombra al archivo CDA
    await cargarArchivos(page, { aav: AAV_OK, cda: 'PTO VTA;NUMERO\n1;1', web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-mensaje')).toContainText('CDA');
    await expect(page.locator('#aav-mensaje')).toContainText('CAB/ITEM');
    expect(await leerComparativas(page)).toHaveLength(0);
  });

  test('(h) recorte > 850 KB: queda solo lo problemático, recortadoNube y aviso al usuario', async ({ page }) => {
    await prepararVista(page);
    const r = await page.evaluate(async () => {
      const s = window.__CDA_MODULES__.controlAav;
      const fila = (i, mal) => ({
        factura: String(100000 + i), piloto: 'PILOTO CON NOMBRE LARGO NUMERO ' + i,
        importeAav: 1000 + i, fechaAav: '2026-01-01',
        codEstado: 0, codNombre: mal ? 1 : 0, codImporte: mal ? 1 : 0, codFecha: 0, codOrigen: 3,
        detalle: mal ? `Nombre AAV X${i} / CDA Y${i} / WEB Z${i} | Importe AAV 1 / CDA 2 / WEB 3` : '',
      });
      const kpis = { totalAav: 0 };
      const peso = (d) => new TextEncoder().encode(JSON.stringify(d)).length;

      const chico = s.construirDocumentoComparativa([fila(1, true), fila(2, false)], kpis, { usuario: 'u', modoInteligente: true });

      // 15.000 filas OK + 50 con diferencias: >850 KB -> solo quedan las 50 problemáticas.
      const mezcla = Array.from({ length: 15000 }, (_, i) => fila(i, false)).concat(Array.from({ length: 50 }, (_, i) => fila(20000 + i, true)));
      const docMezcla = s.construirDocumentoComparativa(mezcla, kpis, { usuario: 'u', modoInteligente: true });

      // 20.000 filas, todas con diferencias: ni siquiera entran todas -> se corta al tope.
      const todasMal = Array.from({ length: 20000 }, (_, i) => fila(i, true));
      const docTodas = s.construirDocumentoComparativa(todasMal, kpis, { usuario: 'u', modoInteligente: true });

      // Guardado real (UI): aviso + documento único guardado recortado.
      await window.guardarComparativaAav(s, todasMal, kpis, true);
      const guardados = await new Promise(async (resolve) => {
        const db = await window.openDB();
        const q = db.transaction(['comparativasAav'], 'readonly').objectStore('comparativasAav').getAll();
        q.onsuccess = () => resolve(q.result);
      });
      return {
        chico: { recortado: chico.recortadoNube, filas: chico.filas.length },
        mezcla: { recortado: docMezcla.recortadoNube, filas: docMezcla.filas.length, omitidas: docMezcla.filasOmitidas, bytes: peso(docMezcla) },
        todas: { recortado: docTodas.recortadoNube, filas: docTodas.filas.length, omitidas: docTodas.filasOmitidas, bytes: peso(docTodas) },
        guardados: guardados.map((d) => ({ recortado: d.recortadoNube, filas: d.filas.length, bytes: peso(d) })),
        toasts: window.__toasts.map((t) => ({ m: t.m, t: t.t })),
      };
    });
    expect(r.chico).toEqual({ recortado: false, filas: 2 });
    expect(r.mezcla.recortado).toBe(true);
    expect(r.mezcla.filas).toBe(50);
    expect(r.mezcla.omitidas).toBe(15000);
    expect(r.mezcla.bytes).toBeLessThanOrEqual(850 * 1024);
    expect(r.todas.recortado).toBe(true);
    expect(r.todas.filas).toBeGreaterThan(0);
    expect(r.todas.filas + r.todas.omitidas).toBe(20000);
    expect(r.todas.bytes).toBeLessThanOrEqual(850 * 1024);
    // Un ÚNICO documento (mismo en local y nube), por debajo de 1 MiB.
    expect(r.guardados).toHaveLength(1);
    expect(r.guardados[0].recortado).toBe(true);
    expect(r.guardados[0].bytes).toBeLessThan(1024 * 1024);
    expect(r.toasts.some((t) => t.t === 'warning' && /recortada/.test(t.m) && /CSV/.test(t.m))).toBe(true);
  });
});

test.describe('Funcion control AAV — UX informe, nombre y comentarios del resumen', () => {
  test('(i) chip filtra por "No encontradas" y el detalle no se corta', async ({ page }) => {
    await prepararVista(page);
    await cargarArchivos(page, { aav: AAV_OK, cda: CDA_OK, web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(4);
    await page.locator('#aav-kpis .aav-kpi[data-kpi="noEncontradas"]').click();
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(1);
    await page.locator('#aav-kpis .aav-kpi[data-kpi="noEncontradas"]').click();
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(4);
    const ws = await page.locator('#aav-resultados-body td.aav-detalle').first().evaluate((el) => getComputedStyle(el).whiteSpace);
    expect(ws).not.toBe('nowrap');
  });

  test('(j2) el comentario se guarda al salir del campo, sin apretar el botón (una sola escritura)', async ({ page }) => {
    await prepararVista(page);
    await cargarArchivos(page, { aav: AAV_OK, cda: CDA_OK, web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-historial-body tr[data-comparativa-id]')).toHaveCount(1);
    await page.locator('#aav-historial-body .aav-comentarios > summary').click();
    const ta = page.locator('#aav-historial-body .aav-comentario-texto');
    await ta.fill('Seguimiento: llamar al piloto');
    expect((await leerComparativas(page))[0].comentario).toBeUndefined();
    await ta.blur();
    await expect.poll(async () => (await leerComparativas(page))[0].comentario).toBe('Seguimiento: llamar al piloto');
    const v1 = (await leerComparativas(page))[0].version;
    // Sin cambios, salir del campo de nuevo no vuelve a escribir.
    await ta.focus();
    await ta.blur();
    await page.waitForTimeout(400);
    expect((await leerComparativas(page))[0].version).toBe(v1);
    // Re-render del historial (como salir y volver a entrar): el texto sigue ahí.
    await page.evaluate(() => window.renderHistorialAav());
    await page.locator('#aav-historial-body .aav-comentarios > summary').click();
    await expect(page.locator('#aav-historial-body .aav-comentario-texto')).toHaveValue('Seguimiento: llamar al piloto');
  });

  test('(j) renombrar y comentar un resumen: solo guarda si cambió; registros viejos siguen funcionando', async ({ page }) => {
    await prepararVista(page);
    await cargarArchivos(page, { aav: AAV_OK, cda: CDA_OK, web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-historial-body tr[data-comparativa-id]')).toHaveCount(1);

    // Renombrar: Enter guarda
    await page.locator('#aav-historial-body .aav-btn-renombrar').click();
    await page.locator('#aav-historial-body .aav-nombre-input').fill('Control enero');
    await page.locator('#aav-historial-body .aav-nombre-input').press('Enter');
    await expect(page.locator('#aav-historial-body .aav-nombre-texto')).toHaveText('Control enero');
    expect((await leerComparativas(page))[0].nombre).toBe('Control enero');

    // Esc cancela
    await page.locator('#aav-historial-body .aav-btn-renombrar').click();
    await page.locator('#aav-historial-body .aav-nombre-input').fill('Otro');
    await page.locator('#aav-historial-body .aav-nombre-input').press('Escape');
    await expect(page.locator('#aav-historial-body .aav-nombre-texto')).toHaveText('Control enero');
    expect((await leerComparativas(page))[0].nombre).toBe('Control enero');

    // Comentario: se guarda solo al apretar el botón
    await page.locator('#aav-historial-body .aav-comentarios > summary').click();
    await page.locator('#aav-historial-body .aav-comentario-texto').fill('Pendiente revisar factura 3');
    expect((await leerComparativas(page))[0].comentario).toBeUndefined();
    await page.locator('#aav-historial-body .aav-btn-guardar-comentario').click();
    await expect.poll(async () => (await leerComparativas(page))[0].comentario).toBe('Pendiente revisar factura 3');
    const doc = (await leerComparativas(page))[0];
    expect(doc.comentarioPor).toBe('E2E AAV');
    expect(typeof doc.comentarioActualizadoEn).toBe('string');
    await expect(page.locator('#aav-historial-body .aav-comentario-info')).toContainText('Última actualización');

    // Viewer: textarea de solo lectura y sin botones de edición
    await page.evaluate(async () => {
      window.currentUser = { id: 'v', nombre: 'Viewer', rol: 'viewer', permisos: { 'funcion-control-aav': { ver: true } } };
      await window.renderHistorialAav();
    });
    await expect(page.locator('#aav-historial-body .aav-comentario-texto')).toHaveAttribute('readonly', '');
    await expect(page.locator('#aav-historial-body .aav-btn-guardar-comentario')).toHaveCount(0);
    await expect(page.locator('#aav-historial-body .aav-btn-renombrar')).toHaveCount(0);
  });
});

test.describe('Funcion control AAV — importar informe exportado', () => {
  /** Ejecuta el control y devuelve el export (CSV o XLS) del resultado y sus KPIs. */
  const ejecutarYExportar = async (page, formato) => {
    await cargarArchivos(page, { aav: AAV_OK, cda: CDA_OK, web: WEB_OK });
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-resultados-body tr')).toHaveCount(4);
    await expect(page.locator('#aav-historial-body tr[data-comparativa-id]')).toHaveCount(1);
    return page.evaluate(async (f) => {
      const s = window.__CDA_MODULES__.controlAav;
      const db = await window.openDB();
      const doc = await new Promise((res) => {
        const r = db.transaction(['comparativasAav'], 'readonly').objectStore('comparativasAav').getAll();
        r.onsuccess = () => res(r.result[0]);
      });
      const resultados = doc.filas.map(s.expandirFila);
      return { texto: f === 'csv' ? s.generarCSV(resultados) : s.generarXLS(resultados), kpis: doc.kpis };
    }, formato);
  };

  for (const formato of ['xls', 'csv']) {
    test(`(k-${formato}) export -> borrar -> importar restaura el informe con el mismo esquema`, async ({ page }) => {
      await prepararVista(page);
      const { texto, kpis } = await ejecutarYExportar(page, formato);
      await page.locator('#aav-historial-body .aav-btn-eliminar').click();
      await expect.poll(async () => (await leerComparativas(page)).length).toBe(0);

      await page.setInputFiles('#aav-file-importar', archivo(`control-aav-20260115-0930.${formato}`, texto, formato === 'csv' ? 'text/csv' : 'application/vnd.ms-excel'));
      await expect.poll(async () => (await leerComparativas(page)).length).toBe(1);
      const doc = (await leerComparativas(page))[0];
      expect(doc.importado).toBe(true);
      expect(typeof doc.fechaImportacion).toBe('string');
      expect(doc.nombre).toBe('control-aav-20260115-0930');
      expect(doc.filas).toHaveLength(4);
      expect(doc.filas.every((f) => typeof f === 'string')).toBe(true);
      for (const k of ['totalAav', 'encontradas', 'noEncontradas', 'nombreIgual', 'nombreDiferente', 'importeCorrecto', 'importeDiferente', 'fechaIgual', 'fechaDiferente']) {
        expect(doc.kpis[k]).toBe(kpis[k]);
      }
      await expect(page.locator('#aav-historial-body tr[data-comparativa-id]')).toHaveCount(1);
      await page.locator('#aav-historial-body .aav-btn-ver').click();
      await expect(page.locator('#aav-resultados-body tr')).toHaveCount(4);
    });
  }

  test('(l) archivo inválido (extensión, columnas, contenido) no guarda nada', async ({ page }) => {
    await prepararVista(page);
    await page.setInputFiles('#aav-file-importar', { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') });
    await page.setInputFiles('#aav-file-importar', archivo('otro.csv', 'A;B;C\r\n1;2;3\r\n'));
    await page.setInputFiles('#aav-file-importar', archivo('mal.csv',
      'FACTURA;ESTADO DE FACTURA;COMPARACION NOMBRE;COMPARACION IMPORTE;COMPARACION FECHA DE PAGO;DETALLE / ORIGEN\r\n12;INVENTADO;NOMBRE IGUAL;IMPORTE CORRECTO;FECHA IGUAL;\r\n'));
    await expect.poll(() => page.evaluate(() => window.__toasts.filter((t) => t.t === 'error').length)).toBe(3);
    expect(await leerComparativas(page)).toHaveLength(0);
    expect(await page.evaluate(() => window.__confirmaciones.length)).toBe(0);
  });

  test('(m) importar un informe duplicado pide confirmación y respeta la cancelación', async ({ page }) => {
    await prepararVista(page);
    const { texto } = await ejecutarYExportar(page, 'csv');
    await page.evaluate(() => { window.__respuestaConfirmacion = false; });
    await page.setInputFiles('#aav-file-importar', archivo('copia.csv', texto));
    await expect.poll(() => page.evaluate(() => window.__confirmaciones.length)).toBe(1);
    expect(await page.evaluate(() => window.__confirmaciones[0].titulo)).toBe('Informe ya existente');
    expect(await leerComparativas(page)).toHaveLength(1);
    await page.evaluate(() => { window.__respuestaConfirmacion = true; });
    await page.setInputFiles('#aav-file-importar', archivo('copia.csv', texto));
    await expect.poll(async () => (await leerComparativas(page)).length).toBe(2);
  });

  test('(n) sin permiso de crear no importa ni muestra el botón', async ({ page }) => {
    await prepararVista(page);
    await page.evaluate(async () => {
      window.currentUser = { id: 'v', nombre: 'Viewer', rol: 'viewer', permisos: { 'funcion-control-aav': { ver: true } } };
      await window.inicializarControlAav();
    });
    await expect(page.locator('#btn-importar-informe-aav')).toBeHidden();
    await page.evaluate(async () => {
      const t = window.__CDA_MODULES__.controlAav.generarCSV([]);
      await window.importarInformeAav(new File([t], 'x.csv', { type: 'text/csv' }));
    });
    expect(await leerComparativas(page)).toHaveLength(0);
    expect(await page.evaluate(() => window.__toasts.some((t) => /permiso/.test(t.m)))).toBe(true);
  });
});
