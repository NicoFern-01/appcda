import { test, expect } from '@playwright/test';

// ============================================================
// Funcion control AAV: reconocimiento de encabezados por palabras (motor generico).
// Solo datos ficticios, archivos en memoria. Sin red ni credenciales.
//  (a) WEB 18 columnas (una vacia)  (b) otro orden + extras + titulos
//  (c) WEB sin importe -> aviso      (d) sin factura -> error claro
//  (e) variantes CDA/AAV             (f) comparacion completa con avisos
//  (g) normalizadores                (h) UI: recuadro de avisos
//  (i-n) los 6 juegos de encabezados reales (ordenado/crudo de AAV, CDA, WEB)
//  (o-p) comparacion completa "ordenados" y "crudos"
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

const ENC_WEB = [
  'Codigo Pago Electronico', 'Numero de Factura', 'Orden', 'Licencia', 'Fecha de Pago', '', 'Estado',
  'Valor Unitario', 'Total Facturado', 'Medio de Pago', 'Fecha de Transaccion', 'DNI del Cliente',
  'Nombre del Cliente', 'Mail del Cliente', 'DNI del Piloto', 'Nombre del Piloto', 'Descripcion', 'Vehiculo',
];
const fila = (factura, fechaPago, importe, cliente, piloto) => [
  'PE-001', factura, '10', 'L-1', fechaPago, '', 'Pagado', importe, importe, 'Tarjeta', '05/01/2026 - 10:00',
  '11111111', cliente, 'cliente@ejemplo.test', '22222222', piloto, 'Curso', 'Auto',
];
const FILAS_WEB = [
  fila('65000039787', '01/01/2026 - 18:52', '300.000,00', 'Cliente Uno', 'Gorlero Pizarro Joaquin'),
  fila("'65000039788", '31/01/2026 - 09:05', '1.250,50', 'Cliente Dos', 'Lopez Ana'),
  fila('6,5E+10', '46023', '800', 'Cliente Tres', 'Sosa Pedro'),
];
const ESPERADO_WEB = [
  { factura: '65000039787', piloto: 'Gorlero Pizarro Joaquin', importe: 300000, fecha: '2026-01-01' },
  { factura: '65000039788', piloto: 'Lopez Ana', importe: 1250.5, fecha: '2026-01-31' },
  { factura: '65000000000', piloto: 'Sosa Pedro', importe: 800, fecha: '2026-01-01' },
];

const aCsv = (filas) => filas.map((f) => f.map((c) => (/[",\n;]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\n');

// ---- Los 6 juegos de encabezados reales ----
const ENC = {
  webOrdenado: ['Numero de Factura', 'Fecha de Pago', 'Valor Unitario', 'Nombre del Piloto'],
  webCrudo: ['Codigo Pago Electronico', 'Numero de Factura', 'Orden', 'Licencia', 'Fecha de Pago', 'Estado', 'Valor Unitario',
    'Total Facturado', 'Medio de Pago', 'Fecha de Transaccion', 'DNI del Cliente', 'Nombre del Cliente', 'Mail del Cliente',
    'DNI del Piloto', 'Nombre del Piloto', 'Descripcion', 'Vehiculo'],
  cdaOrdenado: ['FECHA', 'FACT', 'IMPORTE', 'IVA C/DESC', 'DESCUENTO', 'NETO UNIT S/DESC', 'DATO14', 'RAZON SOCIAL', '', 'NRO DE FACTURA'],
  cdaCrudo: ['DEP', 'CAB/ITEM', 'FECHA', 'PTO VTA', 'NUMERO', 'concatenado', 'Estado', 'LETRA', 'RUBRO', 'ITEM', 'NETO C/DESC',
    'IVA C/DESC', 'DESCUENTO', 'NETO UNIT S/DESC', 'DATO14', 'TOTAL S/DESC', 'RAZON SOCIAL', 'CANT', 'Nro. LISTA', 'DATO15',
    'TIPO CLIENTE', 'Inf. Adicional', 'Canc. Anticipo', 'PROMO YPF c/IVA', 'CENTRORECURSO', 'TURIVA', 'SECTOR', 'PERIODO'],
  aavOrdenado: ['Piloto', 'Importe', 'Fecha de Pago', 'Nro Factura'],
  aavCrudo: ['Numero Form', 'Vto', 'Nro Documento', 'Piloto', 'Estado', 'Importe', 'Importe AAV', 'Médico', 'Federación', 'Categoría',
    'Fecha de Pago', 'Banco', 'Sucursal', 'Nro de Operación', 'Nro Factura', 'Nro Factura Electronica', 'Fecha Liq'],
};
/** Fila alineada a los encabezados: los valores faltantes quedan vacios. */
const armar = (enc, valores) => enc.map((h) => (h in valores ? valores[h] : ''));

// Serial Excel: 46023 = 2026-01-01, 46024 = 2026-01-02, 46037 = 2026-01-15.
const F1 = 65000039787;
const F2 = 65000042583;
const F3 = 66300015514;

const filasWebOrdenado = () => [
  armar(ENC.webOrdenado, { 'Numero de Factura': F1, 'Fecha de Pago': '01/01/2026 - 18:52', 'Valor Unitario': 300000, 'Nombre del Piloto': 'Gorlero Pizarro Joaquin' }),
  armar(ENC.webOrdenado, { 'Numero de Factura': String(F2), 'Fecha de Pago': '02/01/2026 - 09:05', 'Valor Unitario': 1250.5, 'Nombre del Piloto': 'Lopez Ana' }),
];
const filasWebCrudo = () => [
  armar(ENC.webCrudo, {
    'Codigo Pago Electronico': 'PE-1', 'Numero de Factura': F1, Orden: 5, Licencia: 'L1', 'Fecha de Pago': '01/01/2026 - 18:52', Estado: 'Pagado',
    'Valor Unitario': 300000, 'Total Facturado': 300000, 'Fecha de Transaccion': '03/01/2026 - 10:00', 'DNI del Cliente': 111,
    'Nombre del Cliente': 'Cliente Uno', 'Mail del Cliente': 'c@x.test', 'DNI del Piloto': 222, 'Nombre del Piloto': 'Gorlero Pizarro Joaquin',
  }),
  armar(ENC.webCrudo, {
    'Codigo Pago Electronico': 'PE-2', 'Numero de Factura': String(F2), Orden: 6, 'Fecha de Pago': '02/01/2026 - 09:05', Estado: 'Pagado',
    'Valor Unitario': 1250.5, 'Total Facturado': 1250.5, 'Fecha de Transaccion': '04/01/2026 - 10:00', 'Nombre del Cliente': 'Cliente Dos',
    'Nombre del Piloto': 'Lopez Ana',
  }),
];
const filasCdaOrdenado = () => [
  armar(ENC.cdaOrdenado, { FECHA: '01/01/2026', FACT: F1, IMPORTE: 300000, 'IVA C/DESC': 63000, DESCUENTO: 0, 'NETO UNIT S/DESC': 1, DATO14: 'x', 'RAZON SOCIAL': 'GORLERO PIZARRO JOAQUIN', 'NRO DE FACTURA': F1 }),
  armar(ENC.cdaOrdenado, { FECHA: '15/01/2026', FACT: F3, IMPORTE: 1000, 'IVA C/DESC': 210, DESCUENTO: 0, 'NETO UNIT S/DESC': 2, DATO14: 'x', 'RAZON SOCIAL': 'PEREZ JUAN', 'NRO DE FACTURA': F3 }),
];
const filasCdaCrudo = () => [
  armar(ENC.cdaCrudo, { 'CAB/ITEM': '091', FECHA: '01/01/2026', 'PTO VTA': '0650', NUMERO: '00039787', 'NETO C/DESC': 300000, 'TOTAL S/DESC': 300000, 'RAZON SOCIAL': 'GORLERO PIZARRO JOAQUIN' }),
  armar(ENC.cdaCrudo, { 'CAB/ITEM': '092', FECHA: '02/01/2026', 'PTO VTA': '0650', NUMERO: '00042583', 'NETO C/DESC': 5, 'TOTAL S/DESC': 5, 'RAZON SOCIAL': 'LOPEZ ANA' }),
  armar(ENC.cdaCrudo, { 'CAB/ITEM': '091', FECHA: '15/01/2026', 'PTO VTA': '663', NUMERO: '00015514', 'NETO C/DESC': 1000, 'TOTAL S/DESC': 1000, 'RAZON SOCIAL': 'PEREZ JUAN' }),
];
const filasAavOrdenado = () => [
  armar(ENC.aavOrdenado, { Piloto: 'GORLERO PIZARRO JOAQUIN', Importe: 300000, 'Fecha de Pago': 46023, 'Nro Factura': F1 }),
  armar(ENC.aavOrdenado, { Piloto: 'LOPEZ ANA', Importe: 1250.5, 'Fecha de Pago': 46024, 'Nro Factura': F2 }),
  armar(ENC.aavOrdenado, { Piloto: 'PEREZ JUAN', Importe: 1000, 'Fecha de Pago': 46037, 'Nro Factura': F3 }),
];
const filasAavCrudo = () => [
  armar(ENC.aavCrudo, { 'Numero Form': 1, 'Nro Documento': 30111222, Piloto: 'GORLERO PIZARRO JOAQUIN', Importe: 300000, 'Importe AAV': 15000, 'Fecha de Pago': 46023, 'Nro de Operación': 777, 'Nro Factura': F1 }),
  // 'Nro Factura' vacia: se usa 'Nro Factura Electronica'
  armar(ENC.aavCrudo, { 'Numero Form': 2, 'Nro Documento': 30111223, Piloto: 'LOPEZ ANA', Importe: 1250.5, 'Importe AAV': 60, 'Fecha de Pago': 46024, 'Nro de Operación': 778, 'Nro Factura Electronica': F2 }),
  armar(ENC.aavCrudo, { 'Numero Form': 3, 'Nro Documento': 30111224, Piloto: 'PEREZ JUAN', Importe: 1000, 'Importe AAV': 50, 'Fecha de Pago': 46037, 'Nro de Operación': 779, 'Nro Factura': F3 }),
];

const R = (factura, piloto, importe, fecha) => ({ factura: String(factura), piloto, importe, fecha });

test.describe('Funcion control AAV — encabezados por palabras', () => {
  test('(a) WEB 18 columnas (una vacia): toma factura, fecha de pago, valor unitario y nombre del piloto', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const csv = [enc, ...filas].map((f) => f.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');
      const w = s.parsearWeb(csv);
      return { regs: Array.from(w), adv: w.advertencias, mapeo: w.mapeo };
    }, { enc: ENC_WEB, filas: FILAS_WEB });
    expect(r.regs).toEqual(ESPERADO_WEB);
    expect(r.adv).toEqual([]);
    expect(r.mapeo).toContain('factura = "Numero de Factura"');
    expect(r.mapeo).toContain('fecha = "Fecha de Pago"');
    expect(r.mapeo).toContain('importe = "Valor Unitario" > "Total Facturado"');
    expect(r.mapeo).toContain('nombre = "Nombre del Piloto"');
  });

  test('(b) otro orden, columnas extra y 2 filas de titulo arriba: mismo resultado', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const reordenar = (f) => ['extra', ...[...f].reverse(), 'obs'];
      const matriz = [
        ['Reporte de pagos web'], ['Generado el 02/01/2026'],
        reordenar(enc), ...filas.map(reordenar),
      ];
      const w = s.parsearWeb(matriz);
      return { regs: Array.from(w), adv: w.advertencias };
    }, { enc: ENC_WEB, filas: FILAS_WEB });
    expect(r.regs).toEqual(ESPERADO_WEB);
    expect(r.adv).toEqual([]);
  });

  test('(c) WEB sin columna de importe: corre, avisa y el importe queda NO APLICA', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const quitar = new Set([enc.indexOf('Valor Unitario'), enc.indexOf('Total Facturado')]);
      const sinImporte = (f) => f.filter((_, i) => !quitar.has(i));
      const w = s.parsearWeb([sinImporte(enc), ...filas.map(sinImporte)]);
      const regs = Array.from(w);
      const aav = [{ factura: '65000039787', piloto: 'GORLERO PIZARRO JOAQUIN', importe: 300000, fecha: '2026-01-01' }];
      // Se pasa "w" (con .columnas) y no la copia plana: la columna de importe esta AUSENTE.
      const cmp = s.compararFuentes(aav, [], w, { modoInteligente: true });
      return {
        importes: regs.map((x) => Number.isNaN(x.importe)), adv: w.advertencias, mapeo: w.mapeo,
        res: cmp.resultados.map((x) => [x.estado, x.nombre, x.importe, x.fecha, x.detalle]), kpis: cmp.kpis,
      };
    }, { enc: ENC_WEB, filas: FILAS_WEB });
    expect(r.importes).toEqual([true, true, true]);
    expect(r.adv).toHaveLength(1);
    expect(r.adv[0]).toContain('WEB');
    expect(r.adv[0]).toContain('importe');
    expect(r.mapeo).toContain('importe = (no encontrado)');
    expect(r.res).toEqual([['FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'NO APLICA', 'FECHA IGUAL', '']]);
    expect(r.kpis.importeCorrecto + r.kpis.importeDiferente).toBe(0);
  });

  test('(d) sin columna de factura: error claro que lista las columnas halladas', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const i = enc.indexOf('Numero de Factura');
      const sinFactura = (f) => f.filter((_, k) => k !== i);
      let errWeb = '';
      try { s.parsearWeb([sinFactura(enc), ...filas.map(sinFactura)]); } catch (e) { errWeb = e.message; }
      let errCda = '';
      try { s.parsearCda('PTO VTA;NUMERO;FECHA\n1;1;01/01/2026'); } catch (e) { errCda = e.message; }
      return { errWeb, errCda };
    }, { enc: ENC_WEB, filas: FILAS_WEB });
    expect(r.errWeb).toContain('Archivo WEB: no se encontró la columna del número de factura');
    expect(r.errWeb).toContain('"Numero de Factura"');
    expect(r.errWeb).toContain('Columnas encontradas:');
    expect(r.errWeb).toContain('Nombre del Piloto');
    expect(r.errWeb).toContain('Fecha de Pago');
    expect(r.errCda).toContain('Archivo CDA');
    expect(r.errCda).toContain('PTO VTA');
  });

  test('(e) variantes de encabezado en CDA y AAV (del, mayusculas, guiones bajos, N°, camelCase)', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      const cda = s.parsearCda('Nro_Factura;Fecha_de_Pago;Importe;Razon_Social\n66300015514;15/01/2026;"1.000,00";JUAN PEREZ');
      const aav1 = s.parsearAav('NUMERO DE FACTURA;NOMBRE DEL PILOTO;IMPORTE;FECHA DE PAGO\n66300015514;PEREZ JUAN;1000;15/01/2026');
      const aav2 = s.parsearAav('N° Factura,Piloto,Monto,Fecha Pago\n7,GOMEZ ANA,"2.500,25",16/01/2026');
      const aav3 = s.parsearAav('numeroFactura,Apellido y Nombre,TotalFacturado,fechaPago\n8,LOPEZ LUIS,300,17/01/2026');
      const aav4 = s.parsearAav('NUMEROFACTURA,NOMBREPILOTO,VALORUNITARIO,FECHAPAGO\n9,SOSA PEDRO,50,18/01/2026');
      const cda2 = s.parsearCda('PTO VTA;NUMERO;FECHA;RAZON SOCIAL;CAB/ITEM;NETO C/DESC\n1;1234;15/01/2026;JUAN PEREZ;091;1000');
      return { cda, aav1, aav2, aav3, aav4, cda2 };
    });
    expect(r.cda).toEqual([{ factura: '66300015514', piloto: 'JUAN PEREZ', importe: 1000, fecha: '2026-01-15' }]);
    expect(r.aav1).toEqual([{ factura: '66300015514', piloto: 'PEREZ JUAN', importe: 1000, fecha: '2026-01-15' }]);
    expect(r.aav2).toEqual([{ factura: '7', piloto: 'GOMEZ ANA', importe: 2500.25, fecha: '2026-01-16' }]);
    expect(r.aav3).toEqual([{ factura: '8', piloto: 'LOPEZ LUIS', importe: 300, fecha: '2026-01-17' }]);
    expect(r.aav4).toEqual([{ factura: '9', piloto: 'SOSA PEDRO', importe: 50, fecha: '2026-01-18' }]);
    expect(r.cda2).toEqual([{ factura: '100001234', piloto: 'JUAN PEREZ', importe: 1000, fecha: '2026-01-15' }]);
  });

  test('(f) comparacion completa de los 3 archivos con avisos en el resultado', async ({ page }) => {
    await abrirApp(page);
    const web = aCsv([ENC_WEB, ...FILAS_WEB]);
    const r = await page.evaluate(async ({ web }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const f = (txt, n) => new File([txt], n, { type: 'text/csv' });
      const aav = f([
        'Nro Factura,Piloto,Importe,Fecha de Pago',
        '65000039787,GORLERO PIZARRO JOAQUIN,300000,01/01/2026',
        '66300015514,PEREZ JUAN,1000,15/01/2026',
        '99,NADIE,1,01/01/2026',
      ].join('\n'), 'aav.csv');
      // CDA simple, SIN columna de importe
      const cda = f('Nro Factura,Fecha de Pago,Razon Social\n66300015514,15/01/2026,JUAN PEREZ', 'cda.csv');
      const out = await s.ejecutarComparacion({ aav, cda, web: f(web, 'web.csv'), modoInteligente: true });
      return {
        res: out.resultados.map((x) => [x.estado, x.nombre, x.importe, x.fecha, x.origen]),
        adv: out.advertencias, mapeos: out.mapeos, kpis: out.kpis,
      };
    }, { web });
    expect(r.res).toEqual([
      ['FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL', 'WEB'],
      ['FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'NO APLICA', 'FECHA IGUAL', 'CDA'],
      ['NO SE ENCONTRO FACTURA', 'NO APLICA', 'NO APLICA', 'NO APLICA', ''],
    ]);
    expect(r.adv).toHaveLength(1);
    expect(r.adv[0]).toContain('CDA');
    expect(r.adv[0]).toContain('importe');
    expect(r.mapeos).toHaveLength(3);
    expect(r.mapeos[2]).toContain('nombre = "Nombre del Piloto"');
    expect(r.kpis.importeCorrecto).toBe(1);
    expect(r.kpis.importeDiferente).toBe(0);
  });

  test('(g) tokens y normalizadores: factura cientifica/decimal, fecha con hora', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      return {
        t1: s.tokensEncabezado('NumeroFactura'),
        t2: s.tokensEncabezado('Numero de Factura'),
        t3: s.tokensEncabezado('NRO_DE_FACTURA'),
        t4: s.tokensEncabezado('N°Factura'),
        t5: s.tokensEncabezado('NUMEROFACTURA'),
        t6: s.tokensEncabezado('Nombre del Piloto'),
        t7: s.tokensEncabezado('N/C Desc'),
        f1: s.normalizarNroFactura(65000039787),
        f2: s.normalizarNroFactura('65000039787'),
        f3: s.normalizarNroFactura('6,5E+10'),
        f4: s.normalizarNroFactura('65000039787.0'),
        f5: s.normalizarNroFactura("'0065000039787"),
        f6: s.normalizarNroFactura('0001-00001234'),
        d1: s.normalizarFechaISO('01/01/2026 - 18:52'),
        d2: s.normalizarFechaISO('01/01/2026 18:52:10'),
        d3: s.normalizarFechaISO('2026-01-01T18:52:00'),
        i1: s.normalizarImporte('300.000,00'),
      };
    });
    expect(r.t1).toEqual(['NRO', 'FACTURA']);
    expect(r.t2).toEqual(['NRO', 'FACTURA']);
    expect(r.t3).toEqual(['NRO', 'FACTURA']);
    expect(r.t4).toEqual(['NRO', 'FACTURA']);
    expect(r.t5).toEqual(['NRO', 'FACTURA']);
    expect(r.t6).toEqual(['NOMBRE', 'PILOTO']);
    expect(r.t7).toEqual(['NRO', 'C', 'DESC']);
    expect([r.f1, r.f2, r.f4, r.f5]).toEqual(['65000039787', '65000039787', '65000039787', '65000039787']);
    expect(r.f3).toBe('65000000000');
    expect(r.f6).toBe('100001234');
    expect([r.d1, r.d2, r.d3]).toEqual(['2026-01-01', '2026-01-01', '2026-01-01']);
    expect(r.i1).toBe(300000);
  });

  test('(h) UI: recuadro de aviso con columnas usadas y datos faltantes (no es error)', async ({ page }) => {
    await abrirApp(page);
    await page.evaluate(() => {
      window.mostrarToast = () => {};
      document.getElementById('app-main').style.display = 'flex';
      const login = document.getElementById('login-screen');
      if (login) login.style.display = 'none';
      const usuario = { id: 'e2e-aav', nombre: 'E2E AAV', rol: 'admin', permisos: null };
      window.currentUser = usuario;
      window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
      window.__CDA_MODULES__.vistas.aplicarControlDeAcceso('admin');
      window.__CDA_MODULES__.vistas.switchView('funcion-control-aav');
    });
    await expect(page.locator('#view-funcion-control-aav')).toHaveClass(/active/);
    const archivo = (name, texto) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(texto, 'utf8') });
    const quitar = new Set([ENC_WEB.indexOf('Valor Unitario'), ENC_WEB.indexOf('Total Facturado')]);
    const sinImporte = (f) => f.filter((_, i) => !quitar.has(i));
    await page.setInputFiles('#aav-file-base', archivo('base.csv',
      'Nro Factura,Piloto,Importe,Fecha de Pago\n65000039787,GORLERO PIZARRO JOAQUIN,300000,01/01/2026'));
    await page.setInputFiles('#aav-file-cda', archivo('cda.csv',
      'PTO VTA;NUMERO;FECHA;RAZON SOCIAL;CAB/ITEM;NETO C/DESC\n1;1;01/01/2026;X;091;1'));
    await page.setInputFiles('#aav-file-web', archivo('web.csv', aCsv([sinImporte(ENC_WEB), ...FILAS_WEB.map(sinImporte)])));
    await page.click('#btn-ejecutar-control-aav');
    await expect(page.locator('#aav-kpi-totalAav')).toHaveText('1');
    const aviso = page.locator('#aav-avisos');
    await expect(aviso).toBeVisible();
    await expect(aviso).toContainText('WEB: no se encontró la columna de importe');
    await expect(aviso).toContainText('Columnas usadas');
    // El recuadro ahora es una tabla: la fila de WEB debe mostrar la columna "Nombre del Piloto" como nombre.
    await expect(aviso.locator('tbody tr', { hasText: 'WEB' })).toContainText('Nombre del Piloto');
    await expect(page.locator('#aav-mensaje')).toContainText('Control finalizado');
  });
});

test.describe('Funcion control AAV — columna ausente vs celda vacia', () => {
  const ENC_W = ['Numero de Factura', 'Fecha de Pago', 'Valor Unitario', 'Nombre del Piloto'];
  const ENC_A = ['Nro Factura', 'Piloto', 'Importe', 'Fecha de Pago'];

  test('(r) WEB con columna de importe presente pero celda vacia: IMPORTE DIFERENTE con "?" en el detalle', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ ENC_W, ENC_A }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const a = s.parsearAav([ENC_A, [7, 'PEREZ JUAN', 100, '01/01/2026'], [8, 'LOPEZ ANA', 200, '02/01/2026']]);
      const w = s.parsearWeb([ENC_W, [7, '01/01/2026', 100, 'PEREZ JUAN'], [8, '02/01/2026', '', 'LOPEZ ANA']]);
      const out = s.compararFuentes(a, [], w, { modoInteligente: true });
      return {
        cols: w.columnas, adv: w.advertencias,
        res: out.resultados.map((x) => [x.codImporte, x.importe, x.detalle]), kpis: out.kpis,
      };
    }, { ENC_W, ENC_A });
    expect(r.cols).toEqual({ nombre: true, importe: true, fecha: true });
    expect(r.adv).toEqual([]);
    expect(r.res[0]).toEqual([0, 'IMPORTE CORRECTO', '']);
    expect(r.res[1][0]).toBe(1);
    expect(r.res[1][1]).toBe('IMPORTE DIFERENTE');
    expect(r.res[1][2]).toContain('Importe AAV 200 / WEB ?');
    expect(r.kpis).toMatchObject({ importeCorrecto: 1, importeDiferente: 1, nombreIgual: 2, fechaIgual: 2 });
  });

  test('(s) WEB sin columna de importe: NO APLICA, aviso y KPIs sin esa dimension', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ ENC_A }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const a = s.parsearAav([ENC_A, [7, 'PEREZ JUAN', 100, '01/01/2026']]);
      const w = s.parsearWeb([['Numero de Factura', 'Fecha de Pago', 'Nombre del Piloto'], [7, '01/01/2026', 'PEREZ JUAN']]);
      const out = s.compararFuentes(a, [], w, { modoInteligente: true });
      return { cols: w.columnas, adv: w.advertencias, res: out.resultados.map((x) => [x.codImporte, x.importe, x.detalle]), kpis: out.kpis };
    }, { ENC_A });
    expect(r.cols).toEqual({ nombre: true, importe: false, fecha: true });
    expect(r.adv).toHaveLength(1);
    expect(r.adv[0]).toContain('importe');
    expect(r.res).toEqual([[2, 'NO APLICA', '']]);
    expect(r.kpis.importeCorrecto + r.kpis.importeDiferente).toBe(0);
  });

  test('(t) AAV: Fecha de Pago presente con celda vacia -> FECHA DIFERENTE; sin la columna -> NO APLICA', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ ENC_W }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const w = s.parsearWeb([ENC_W, [7, '01/01/2026', 100, 'PEREZ JUAN'], [8, '02/01/2026', 50, 'LOPEZ ANA']]);
      // Con la columna presente (esquema original) y una celda vacia
      const aConCol = s.parsearAav([['Nro Factura', 'Piloto', 'Importe', 'Fecha de Pago'],
        [7, 'PEREZ JUAN', 100, ''], [8, 'LOPEZ ANA', 50, '02/01/2026']]);
      // Sin la columna de fecha
      const aSinCol = s.parsearAav([['Nro Factura', 'Piloto', 'Importe'], [7, 'PEREZ JUAN', 100], [8, 'LOPEZ ANA', 50]]);
      const con = s.compararFuentes(aConCol, [], w, { modoInteligente: true });
      const sin = s.compararFuentes(aSinCol, [], w, { modoInteligente: true });
      return {
        colsCon: aConCol.columnas, colsSin: aSinCol.columnas, advSin: aSinCol.advertencias,
        con: con.resultados.map((x) => [x.codFecha, x.fecha, x.detalle]), kpisCon: con.kpis,
        sin: sin.resultados.map((x) => [x.codFecha, x.fecha]), kpisSin: sin.kpis,
      };
    }, { ENC_W });
    expect(r.colsCon.fecha).toBe(true);
    expect(r.con[0][0]).toBe(1);
    expect(r.con[0][1]).toBe('FECHA DIFERENTE');
    expect(r.con[0][2]).toContain('Fecha AAV ? / WEB 2026-01-01');
    expect(r.con[1]).toEqual([0, 'FECHA IGUAL', '']);
    expect(r.kpisCon).toMatchObject({ fechaIgual: 1, fechaDiferente: 1 });
    expect(r.colsSin.fecha).toBe(false);
    expect(r.advSin.join(' ')).toContain('fecha');
    expect(r.sin).toEqual([[2, 'NO APLICA'], [2, 'NO APLICA']]);
    expect(r.kpisSin.fechaIgual + r.kpisSin.fechaDiferente).toBe(0);
  });

  test('(u) CDA con celda de nombre vacia (columna presente): NOMBRE DIFERENTE', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ ENC_A }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const a = s.parsearAav([ENC_A, [7, 'PEREZ JUAN', 100, '01/01/2026'], [8, 'LOPEZ ANA', 50, '02/01/2026']]);
      const c = s.parsearCda([['Nro Factura', 'Fecha de Pago', 'Importe', 'Razon Social'],
        [7, '01/01/2026', 100, ''], [8, '02/01/2026', 50, 'ANA LOPEZ']]);
      const out = s.compararFuentes(a, c, [], { modoInteligente: true });
      return { cols: c.columnas, adv: c.advertencias, res: out.resultados.map((x) => [x.codNombre, x.nombre, x.detalle]), kpis: out.kpis };
    }, { ENC_A });
    expect(r.cols.nombre).toBe(true);
    expect(r.adv).toEqual([]);
    expect(r.res[0][0]).toBe(1);
    expect(r.res[0][1]).toBe('NOMBRE DIFERENTE');
    expect(r.res[0][2]).toContain('Nombre AAV PEREZ JUAN / CDA ?');
    expect(r.res[1]).toEqual([0, 'NOMBRE IGUAL', '']);
    expect(r.kpis).toMatchObject({ nombreIgual: 1, nombreDiferente: 1 });
  });

  test('(v) una fuente sin la columna y otra con ella: la que la tiene decide', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ ENC_W, ENC_A }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const a = s.parsearAav([ENC_A, [7, 'PEREZ JUAN', 100, '01/01/2026'], [8, 'LOPEZ ANA', 50, '02/01/2026']]);
      // CDA sin columna de importe; WEB con importe (igual en 7, distinto en 8)
      const c = s.parsearCda([['Nro Factura', 'Fecha de Pago', 'Razon Social'],
        [7, '01/01/2026', 'JUAN PEREZ'], [8, '02/01/2026', 'ANA LOPEZ']]);
      const w = s.parsearWeb([ENC_W, [7, '01/01/2026', 100, 'PEREZ JUAN'], [8, '02/01/2026', 999, 'LOPEZ ANA']]);
      const out = s.compararFuentes(a, c, w, { modoInteligente: true });
      return {
        colsC: c.columnas, colsW: w.columnas,
        res: out.resultados.map((x) => [x.codImporte, x.importe, x.detalle]), kpis: out.kpis,
      };
    }, { ENC_W, ENC_A });
    expect(r.colsC.importe).toBe(false);
    expect(r.colsW.importe).toBe(true);
    expect(r.res[0]).toEqual([0, 'IMPORTE CORRECTO', '']);
    expect(r.res[1][0]).toBe(1);
    expect(r.res[1][1]).toBe('IMPORTE DIFERENTE');
    expect(r.res[1][2]).toContain('Importe AAV 50 / WEB 999');
    expect(r.res[1][2]).not.toContain('CDA');
    expect(r.kpis).toMatchObject({ importeCorrecto: 1, importeDiferente: 1, nombreIgual: 2, fechaIgual: 2 });
  });

  test('(w) un array plano sin .columnas se comporta como si todas las columnas existieran', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      const aav = [{ factura: '1', piloto: 'PEREZ JUAN', importe: 100, fecha: '2026-01-01' }];
      const web = [{ factura: '1', piloto: '', importe: NaN, fecha: '' }];
      const out = s.compararFuentes(aav, [], web, { modoInteligente: true });
      const x = out.resultados[0];
      return { r: [x.nombre, x.importe, x.fecha], kpis: out.kpis };
    });
    expect(r.r).toEqual(['NOMBRE DIFERENTE', 'IMPORTE DIFERENTE', 'FECHA DIFERENTE']);
    expect(r.kpis).toMatchObject({ nombreDiferente: 1, importeDiferente: 1, fechaDiferente: 1, nombreIgual: 0 });
  });
});

test.describe('Funcion control AAV — los 6 juegos de encabezados reales', () => {
  test('(i) WEB ordenado (4 columnas)', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const w = window.__CDA_MODULES__.controlAav.parsearWeb([enc, ...filas]);
      return { regs: Array.from(w), adv: w.advertencias };
    }, { enc: ENC.webOrdenado, filas: filasWebOrdenado() });
    expect(r.regs).toEqual([
      R(F1, 'Gorlero Pizarro Joaquin', 300000, '2026-01-01'),
      R(F2, 'Lopez Ana', 1250.5, '2026-01-02'),
    ]);
    expect(r.adv).toEqual([]);
  });

  test('(j) WEB crudo (17 columnas): piloto y fecha de pago, no cliente ni transaccion', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const w = window.__CDA_MODULES__.controlAav.parsearWeb([enc, ...filas]);
      return { regs: Array.from(w), adv: w.advertencias, mapeo: w.mapeo };
    }, { enc: ENC.webCrudo, filas: filasWebCrudo() });
    expect(r.regs).toEqual([
      R(F1, 'Gorlero Pizarro Joaquin', 300000, '2026-01-01'),
      R(F2, 'Lopez Ana', 1250.5, '2026-01-02'),
    ]);
    expect(r.adv).toEqual([]);
    expect(r.mapeo).toContain('factura = "Numero de Factura"');
    expect(r.mapeo).toContain('nombre = "Nombre del Piloto"');
  });

  test('(k) CDA ordenado: IMPORTE (no IVA ni NETO UNIT) y sin duplicar por FACT/NRO DE FACTURA', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const w = window.__CDA_MODULES__.controlAav.parsearCda([enc, ...filas]);
      return { regs: Array.from(w), adv: w.advertencias, mapeo: w.mapeo };
    }, { enc: ENC.cdaOrdenado, filas: filasCdaOrdenado() });
    expect(r.regs).toEqual([
      R(F1, 'GORLERO PIZARRO JOAQUIN', 300000, '2026-01-01'),
      R(F3, 'PEREZ JUAN', 1000, '2026-01-15'),
    ]);
    expect(r.adv).toEqual([]);
    expect(r.mapeo).toContain('importe = "IMPORTE"');
    expect(r.mapeo).not.toContain('IVA');
    expect(r.mapeo).not.toContain('NETO UNIT');
  });

  test('(l) CDA crudo (28 columnas): esquema original, solo 091 y PTO VTA + NUMERO', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const w = window.__CDA_MODULES__.controlAav.parsearCda([enc, ...filas]);
      return { regs: Array.from(w), adv: w.advertencias };
    }, { enc: ENC.cdaCrudo, filas: filasCdaCrudo() });
    expect(r.regs).toEqual([
      R(F1, 'GORLERO PIZARRO JOAQUIN', 300000, '2026-01-01'),
      R(F3, 'PEREZ JUAN', 1000, '2026-01-15'),
    ]);
    expect(r.adv).toEqual([]);
  });

  test('(m) AAV ordenado: fecha serial Excel y factura numerica', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const w = window.__CDA_MODULES__.controlAav.parsearAav([enc, ...filas]);
      return { regs: Array.from(w), adv: w.advertencias };
    }, { enc: ENC.aavOrdenado, filas: filasAavOrdenado() });
    expect(r.regs).toEqual([
      R(F1, 'GORLERO PIZARRO JOAQUIN', 300000, '2026-01-01'),
      R(F2, 'LOPEZ ANA', 1250.5, '2026-01-02'),
      R(F3, 'PEREZ JUAN', 1000, '2026-01-15'),
    ]);
    expect(r.adv).toEqual([]);
  });

  test('(n) AAV crudo (17 columnas): Importe (no Importe AAV) y Nro Factura Electronica si falta Nro Factura', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(({ enc, filas }) => {
      const w = window.__CDA_MODULES__.controlAav.parsearAav([enc, ...filas]);
      return { regs: Array.from(w), adv: w.advertencias };
    }, { enc: ENC.aavCrudo, filas: filasAavCrudo() });
    expect(r.regs).toEqual([
      R(F1, 'GORLERO PIZARRO JOAQUIN', 300000, '2026-01-01'),
      R(F2, 'LOPEZ ANA', 1250.5, '2026-01-02'),
      R(F3, 'PEREZ JUAN', 1000, '2026-01-15'),
    ]);
    expect(r.adv).toEqual([]);
  });

  test('(n2) AAV con encabezados reordenados y variantes: Importe exacto gana sobre Importe AAV', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const s = window.__CDA_MODULES__.controlAav;
      // Sin 'Nro Factura' exacto (-> motor generico): 'Numero de Factura' + 'Nro Factura Electronica' de respaldo
      const w = s.parsearAav([
        ['Importe AAV', 'Nombre del Piloto', 'Importe', 'Fecha de Pago', 'Numero de Factura', 'Nro Factura Electronica', 'Nro Documento'],
        [15000, 'GORLERO PIZARRO JOAQUIN', 300000, 46023, 65000039787, '', 30111222],
        [60, 'LOPEZ ANA', 1250.5, 46024, '', 65000042583, 30111223],
      ]);
      return { regs: Array.from(w), mapeo: w.mapeo };
    });
    expect(r.regs).toEqual([
      R(F1, 'GORLERO PIZARRO JOAQUIN', 300000, '2026-01-01'),
      R(F2, 'LOPEZ ANA', 1250.5, '2026-01-02'),
    ]);
    expect(r.mapeo).toContain('importe = "Importe"');
    expect(r.mapeo).not.toContain('Importe AAV');
  });

  async function compararJuego(page, { aav, cda, web }) {
    return page.evaluate(({ aav, cda, web }) => {
      const s = window.__CDA_MODULES__.controlAav;
      const a = s.parsearAav([aav.enc, ...aav.filas]);
      const c = s.parsearCda([cda.enc, ...cda.filas]);
      const w = s.parsearWeb([web.enc, ...web.filas]);
      const out = s.compararFuentes(Array.from(a), Array.from(c), Array.from(w), { modoInteligente: true });
      return {
        res: out.resultados.map((x) => [x.factura, x.estado, x.nombre, x.importe, x.fecha, x.origen]),
        adv: [...a.advertencias, ...c.advertencias, ...w.advertencias],
        kpis: out.kpis,
      };
    }, { aav, cda, web });
  }

  const ESPERADO_CRUCE = [
    [String(F1), 'FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL', 'CDA+WEB'],
    [String(F2), 'FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL', 'WEB'],
    [String(F3), 'FACTURA ENCONTRADA', 'NOMBRE IGUAL', 'IMPORTE CORRECTO', 'FECHA IGUAL', 'CDA'],
  ];

  test('(o) comparacion completa con los 3 archivos "ordenados"', async ({ page }) => {
    await abrirApp(page);
    const r = await compararJuego(page, {
      aav: { enc: ENC.aavOrdenado, filas: filasAavOrdenado() },
      cda: { enc: ENC.cdaOrdenado, filas: filasCdaOrdenado() },
      web: { enc: ENC.webOrdenado, filas: filasWebOrdenado() },
    });
    expect(r.res).toEqual(ESPERADO_CRUCE);
    expect(r.adv).toEqual([]);
    expect(r.kpis).toMatchObject({ totalAav: 3, encontradas: 3, importeCorrecto: 3, importeDiferente: 0, fechaIgual: 3, nombreIgual: 3 });
  });

  test('(p) comparacion completa con los 3 archivos "crudos"', async ({ page }) => {
    await abrirApp(page);
    const r = await compararJuego(page, {
      aav: { enc: ENC.aavCrudo, filas: filasAavCrudo() },
      cda: { enc: ENC.cdaCrudo, filas: filasCdaCrudo() },
      web: { enc: ENC.webCrudo, filas: filasWebCrudo() },
    });
    expect(r.res).toEqual(ESPERADO_CRUCE);
    expect(r.adv).toEqual([]);
    expect(r.kpis).toMatchObject({ totalAav: 3, encontradas: 3, importeCorrecto: 3, importeDiferente: 0, fechaIgual: 3, nombreIgual: 3 });
  });

  test('(q) mezcla ordenado/crudo en cualquier combinacion: el resultado es el mismo', async ({ page }) => {
    await abrirApp(page);
    const r = await compararJuego(page, {
      aav: { enc: ENC.aavCrudo, filas: filasAavCrudo() },
      cda: { enc: ENC.cdaOrdenado, filas: filasCdaOrdenado() },
      web: { enc: ENC.webOrdenado, filas: filasWebOrdenado() },
    });
    expect(r.res).toEqual(ESPERADO_CRUCE);
  });
});
