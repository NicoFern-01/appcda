import { test, expect } from '@playwright/test';

// Pendientes de la etapa 6:
//  1) redondeo a 2 decimales en totales monetarios   2) fecha local (no UTC)
//  3) parsearMoneda ("1.234" = miles)                4) personal: rechazo de negativos
//  5) cascada con orden seguro + bloqueos            6) ids sin escapar en atributos onclick
//  7) importar padrón exige 'editar'                 8) inscripción duplicada
//  9) duplicarFilaGasto no comparte adjuntos
// Runtime de Firebase inerte; persistencia simulada con stubs (no toca IndexedDB real salvo (8)).

async function abrirApp(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia &&
    typeof window.openDB === 'function' &&
    typeof window.redondear2 === 'function' &&
    typeof window.ejecutarGuardadoRendicion === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** Stubs comunes: permisos abiertos, toasts y confirmaciones capturados. */
const STUBS_BASE = () => {
  window.__toasts = [];
  window.__llamadas = [];
  window.puedeEditar = () => true;
  window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
  window.confirm = () => true;
  window.mostrarConfirmacion = async () => true;
};

// ------------------------------------------------------------------ (1) redondeo
test.describe('(1) Redondeo a 2 decimales', () => {
  test('redondear2 y calcularTotalFila: 0.1 + 0.2 = 0.3 exacto', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => ({
      suma: window.redondear2(0.1 + 0.2),
      cruda: 0.1 + 0.2,
      mil: window.redondear2(1.005),
      basura: window.redondear2('x'),
      nulo: window.redondear2(null),
      fila: window.calcularTotalFila({ basico: 0.1, iva: 0.2 }),
    }));
    expect(r.cruda).not.toBe(0.3); // sanity: sin redondeo hay error de coma flotante
    expect(r.suma).toBe(0.3);
    expect(r.fila).toBe(0.3);
    expect(r.mil).toBe(1.01);
    expect(r.basura).toBe(0);
    expect(r.nulo).toBe(0);
  });

  test('recalcularTodosLosTotales con 3 filas de decimales muestra 60,60', async ({ page }) => {
    await abrirApp(page);
    const texto = await page.evaluate(() => {
      detallesActuales.length = 0;
      detallesActuales.push({ basico: 10.1 }, { basico: 20.2 }, { basico: 30.3 });
      window.recalcularTodosLosTotales();
      return {
        basico: document.getElementById('total-basico').textContent,
        general: document.getElementById('total-general').textContent,
      };
    });
    expect(texto.basico).toMatch(/60[.,]60/);
    expect(texto.general).toMatch(/60[.,]60/);
  });

  test('calcularValoresPersonal redondea cada componente a 2 decimales (bruto 1000, cant 1)', async ({ page }) => {
    await abrirApp(page);
    const c = await page.evaluate(() => window.calcularValoresPersonal(1000, 1));
    expect(c.participacionACA).toBe(137.5);
    expect(c.sacMensualizado).toBe(83.33);
    expect(c.costoBase).toBe(1220.83);
    // 1220.8333… × 0,273 = 333,2875 → 333,29 ; total 1554,1208… → 1554,12
    expect(c.contPatronales).toBe(333.29);
    expect(c.totalFila).toBe(1554.12);
  });
});

// ------------------------------------------------------------------ (2) fecha local
test.describe('(2) fechaLocalISO', () => {
  test.use({ timezoneId: 'America/Argentina/Buenos_Aires' });

  test('a las 23:30 locales no salta al día siguiente (toISOString sí lo haría)', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      const d = new Date(2026, 11, 20, 23, 30, 0);
      return { utc: d.toISOString().slice(0, 10), local: window.fechaLocalISO(d), enero: window.fechaLocalISO(new Date(2026, 0, 5, 1, 0)) };
    });
    expect(r.utc).toBe('2026-12-21');
    expect(r.local).toBe('2026-12-20');
    expect(r.enero).toBe('2026-01-05');
  });

  test('sin argumento devuelve YYYY-MM-DD', async ({ page }) => {
    await abrirApp(page);
    const f = await page.evaluate(() => window.fechaLocalISO());
    expect(f).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

// ------------------------------------------------------------------ (3) parsearMoneda
test('(3) parsearMoneda: tabla de casos', async ({ page }) => {
  await abrirApp(page);
  const casos = [
    ['1.234', 1234], ['1.234.567', 1234567], ['1.234,56', 1234.56], ['1234.5', 1234.5],
    ['12.50', 12.5], ['0.5', 0.5], ['1.5', 1.5], ['1,5', 1.5], ['-5', -5], ['', 0], ['abc', 0],
    ['0.500', 0.5], ['-1.234', -1234], ['$ 1.234,56', 1234.56], ['12.345', 12345], ['1234.567', 1234.567],
  ];
  const res = await page.evaluate((cs) => cs.map(([entrada]) => window.parsearMoneda(entrada)), casos);
  casos.forEach(([entrada, esperado], i) => expect(res[i], `parsearMoneda(${JSON.stringify(entrada)})`).toBe(esperado));
});

// ------------------------------------------------------------------ (4) personal negativos
test.describe('(4) Personal por competencia: negativos', () => {
  test('calcularValoresPersonal marca invalido y devuelve ceros', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => ({ a: window.calcularValoresPersonal(-1, 1), b: window.calcularValoresPersonal(100, -2) }));
    expect(r.a.invalido).toBe(true);
    expect(r.a.totalFila).toBe(0);
    expect(r.b.invalido).toBe(true);
  });

  test('guardarPersonalCompetencia rechaza bruto negativo y cantidad negativa (sin guardar)', async ({ page }) => {
    await abrirApp(page);
    await page.evaluate(STUBS_BASE);
    const r = await page.evaluate(async () => {
      const salida = {};
      for (const [clave, bruto, cant] of [['bruto', '-500', '1'], ['cantidad', '1000', '-2']]) {
        window.__toasts = [];
        window.__guardados = [];
        document.getElementById('personal-comp-select').innerHTML = '<option value="1">Comp</option>';
        document.getElementById('personal-comp-select').value = '1';
        document.getElementById('personal-comp-table-body').innerHTML =
          `<tr><td>Medico</td><td><input class="personal-cantidad-input" value="${cant}"></td>` +
          `<td><input class="personal-bruto-input" value="${bruto}"></td></tr>`;
        window.getTodos = async () => [];
        window.guardar = async (store) => { window.__guardados.push(store); return 1; };
        window.actualizarGastoTotalCompetencia = async () => {};
        await window.guardarPersonalCompetencia();
        salida[clave] = { guardados: [...window.__guardados], toasts: [...window.__toasts] };
      }
      return salida;
    });
    for (const k of ['bruto', 'cantidad']) {
      expect(r[k].guardados, k).toEqual([]);
      expect(r[k].toasts.some(t => t.t === 'error' && /negativ/i.test(t.m)), k).toBe(true);
    }
  });

  test('con valores válidos sí guarda', async ({ page }) => {
    await abrirApp(page);
    await page.evaluate(STUBS_BASE);
    const r = await page.evaluate(async () => {
      window.__guardados = [];
      document.getElementById('personal-comp-select').innerHTML = '<option value="1">Comp</option>';
      document.getElementById('personal-comp-select').value = '1';
      document.getElementById('personal-comp-table-body').innerHTML =
        '<tr><td>Medico</td><td><input class="personal-cantidad-input" value="2"></td>' +
        '<td><input class="personal-bruto-input" value="1.234,50"></td></tr>';
      window.getTodos = async () => [];
      window.guardar = async (store, obj) => { window.__guardados.push({ store, filas: obj.filas }); return 1; };
      window.actualizarGastoTotalCompetencia = async () => {};
      await window.guardarPersonalCompetencia();
      return window.__guardados;
    });
    expect(r).toHaveLength(1);
    expect(r[0].store).toBe('personalCompetencia');
    expect(r[0].filas).toEqual([{ nombre: 'Medico', bruto: 1234.5, cantidad: 2 }]);
  });
});

// ------------------------------------------------------------------ (5) cascadas y bloqueos
test.describe('(5) Cascada con orden seguro y bloqueos', () => {
  test('eliminarCompetencia: hijos primero y la competencia al final', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      (function () { window.__toasts = []; window.__orden = []; window.puedeEditar = () => true; window.confirm = () => true; })();
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      const db = {
        rendiciones: [],
        gastos: [{ id: 1, competenciaId: 5 }],
        personalCompetencia: [{ id: 2, competenciaId: 5 }],
        designacionesPersonal: [{ id: 3, competenciaId: 5 }],
        staff: [],
      };
      window.getTodos = async (s) => db[s] || [];
      window.eliminar = async (s, id) => { window.__orden.push(`${s}:${id}`); };
      window.guardar = async () => 1;
      window.listarCompetencias = () => {};
      await window.eliminarCompetencia(5);
      return { orden: window.__orden, toasts: window.__toasts };
    });
    expect(r.orden).toEqual(['gastos:1', 'personalCompetencia:2', 'designacionesPersonal:3', 'competencias:5']);
  });

  test('eliminarCompetencia: si falla un hijo NO se borra la competencia y hay toast de error', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      window.__toasts = []; window.__orden = [];
      window.puedeEditar = () => true; window.confirm = () => true;
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      const db = {
        rendiciones: [],
        gastos: [{ id: 1, competenciaId: 5 }],
        personalCompetencia: [{ id: 2, competenciaId: 5 }],
        designacionesPersonal: [{ id: 3, competenciaId: 5 }],
        staff: [],
      };
      window.getTodos = async (s) => db[s] || [];
      window.eliminar = async (s, id) => {
        window.__orden.push(`${s}:${id}`);
        if (s === 'personalCompetencia') throw new Error('falla de escritura');
      };
      window.guardar = async () => 1;
      window.listarCompetencias = () => {};
      await window.eliminarCompetencia(5);
      return { orden: window.__orden, toasts: window.__toasts };
    });
    expect(r.orden).not.toContain('competencias:5');
    expect(r.orden).toEqual(['gastos:1', 'personalCompetencia:2']);
    expect(r.toasts.some(t => t.t === 'error' && /falla de escritura/.test(t.m))).toBe(true);
  });

  test('eliminarStaff: designaciones primero y el staff al final; si falla una, el staff queda', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      window.__toasts = []; window.__orden = [];
      window.puedeEditar = () => true;
      window.mostrarConfirmacion = async () => true;
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      const db = { designacionesPersonal: [{ id: 3, staffId: 9 }, { id: 4, staffId: 9 }], competencias: [] };
      window.getTodos = async (s) => db[s] || [];
      window.obtenerPorId = async () => ({ id: 9, nombre: 'Ana', apellido: 'Gomez' });
      window.guardar = async () => 1;
      window.listarStaff = () => {};
      let falla = false;
      window.eliminar = async (s, id) => {
        window.__orden.push(`${s}:${id}`);
        if (falla && s === 'designacionesPersonal' && id === 4) throw new Error('boom');
      };
      await window.eliminarStaff(9);
      const exito = [...window.__orden];
      window.__orden = []; window.__toasts = [];
      falla = true;
      await window.eliminarStaff(9);
      return { exito, fallo: [...window.__orden], toasts: window.__toasts };
    });
    expect(r.exito).toEqual(['designacionesPersonal:3', 'designacionesPersonal:4', 'staff:9']);
    expect(r.fallo).toEqual(['designacionesPersonal:3', 'designacionesPersonal:4']);
    expect(r.toasts.some(t => t.t === 'error')).toBe(true);
  });

  test('eliminarCategoria: bloquea con gastos o inscripciones activas; las canceladas no bloquean', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      window.__toasts = []; window.__orden = [];
      window.puedeEditar = () => true; window.confirm = () => true;
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      window.listarCategoriasCircuitos = () => {};
      window.eliminar = async (s, id) => { window.__orden.push(`${s}:${id}`); };
      const db = { competencias: [], gastos: [], inscripciones: [] };
      window.getTodos = async (s) => db[s] || [];
      const salida = {};

      db.gastos = [{ id: 1, categoriaId: 7 }];
      await window.eliminarCategoria(7);
      salida.conGastos = { orden: [...window.__orden], toast: window.__toasts.map(t => t.m).join('|') };

      window.__orden = []; window.__toasts = []; db.gastos = [];
      db.inscripciones = [{ id: 1, categoriaId: '7', estadoInscripcion: 'pendiente' }];
      await window.eliminarCategoria(7);
      salida.conInscripcion = { orden: [...window.__orden], toast: window.__toasts.map(t => t.m).join('|') };

      window.__orden = []; window.__toasts = [];
      db.inscripciones = [{ id: 1, categoriaId: '7', estadoInscripcion: 'cancelada' }];
      await window.eliminarCategoria(7);
      salida.soloCancelada = { orden: [...window.__orden] };
      return salida;
    });
    expect(r.conGastos.orden).toEqual([]);
    expect(r.conGastos.toast).toMatch(/gasto/);
    expect(r.conInscripcion.orden).toEqual([]);
    expect(r.conInscripcion.toast).toMatch(/inscripci/);
    expect(r.soloCancelada.orden).toEqual(['categorias:7']);
  });

  test('eliminarPiloto: bloquea con inscripción activa por DNI; cancelada no bloquea', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      window.__toasts = []; window.__orden = [];
      window.puedeEditar = () => true;
      window.mostrarConfirmacion = async () => true;
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      window.listarPilotos = async () => {};
      window.obtenerPorId = async () => ({ id: 'lote_1_0', dni: '30111222', nombre: 'Juan', apellido: 'Perez' });
      window.eliminar = async (s, id) => { window.__orden.push(`${s}:${id}`); };
      const db = { inscripciones: [{ id: 1, pilotoDni: '30111222', estadoInscripcion: 'pendiente' }] };
      window.getTodos = async (s) => db[s] || [];
      const salida = {};
      await window.eliminarPiloto('p1');
      salida.bloqueado = { orden: [...window.__orden], toast: window.__toasts.map(t => t.m).join('|') };
      window.__orden = [];
      db.inscripciones = [{ id: 1, pilotoDni: '30111222', estadoInscripcion: 'cancelada' }, { id: 2, pilotoDni: '999', estadoInscripcion: 'pendiente' }];
      await window.eliminarPiloto('p1');
      salida.libre = [...window.__orden];
      return salida;
    });
    expect(r.bloqueado.orden).toEqual([]);
    expect(r.bloqueado.toast).toMatch(/inscripci/);
    expect(r.libre).toEqual(['pilotos:p1']);
  });
});

// ------------------------------------------------------------------ (6) ids en atributos
test('(6) un id con comillas no rompe el atributo onclick de la tabla de categorías', async ({ page }) => {
  await abrirApp(page);
  const r = await page.evaluate(async () => {
    window.__pwn = 0;
    window.puedeEditar = () => true;
    const db = { categorias: [{ id: "1');window.__pwn=1;('", nombre: 'Cat X', descripcion: '' }], circuitos: [] };
    window.getTodos = async (s) => db[s] || [];
    window.__recibidos = [];
    window.editarCategoria = (id) => window.__recibidos.push(id);
    window.eliminarCategoria = (id) => window.__recibidos.push(id);
    await window.listarCategoriasCircuitos();
    const botones = [...document.querySelectorAll('#config-categorias-body button')];
    botones.forEach(b => b.click());
    return { n: botones.length, recibidos: window.__recibidos, pwn: window.__pwn };
  });
  // El id (no numérico) viaja como cadena: el handler lo recibe tal cual y nada se ejecuta.
  expect(r.n).toBe(2);
  expect(r.recibidos).toEqual(["1');window.__pwn=1;('", "1');window.__pwn=1;('"]);
  expect(r.pwn).toBe(0);
});

// ------------------------------------------------------------------ (7) importar padrón
test.describe('(7) Importar padrón exige permiso editar', () => {
  test('con solo "crear" se rechaza con mensaje claro y no pide confirmación', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      window.__toasts = []; window.__confirmaciones = 0;
      window.puedeEditar = (accion) => accion === 'crear';
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      window.mostrarConfirmacion = async () => { window.__confirmaciones++; return false; };
      await window.importarPadronPilotos({ target: { files: [{ name: 'padron.html' }] } });
      return { toasts: window.__toasts, confirmaciones: window.__confirmaciones };
    });
    expect(r.confirmaciones).toBe(0);
    expect(r.toasts.some(t => t.t === 'error' && /permiso/i.test(t.m))).toBe(true);
  });

  test('con crear + editar llega a la confirmación de reemplazo', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      window.__toasts = []; window.__confirmaciones = 0;
      window.puedeEditar = () => true;
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      window.mostrarConfirmacion = async () => { window.__confirmaciones++; return false; };
      await window.importarPadronPilotos({ target: { files: [{ name: 'padron.html' }] } });
      return { confirmaciones: window.__confirmaciones, toasts: window.__toasts };
    });
    expect(r.confirmaciones).toBe(1);
    expect(r.toasts).toEqual([]);
  });
});

// ------------------------------------------------------------------ (8) inscripción duplicada
test.describe('(8) Inscripción duplicada DNI + competencia + categoría', () => {
  async function prepararVista(page) {
    await abrirApp(page);
    await page.evaluate(() => {
      window.__toasts = [];
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      document.getElementById('app-main').style.display = 'flex';
      const login = document.getElementById('login-screen');
      if (login) login.style.display = 'none';
      const usuario = { id: 'e2e-e6', nombre: 'E2E Etapa6', rol: 'admin', permisos: null };
      window.currentUser = usuario;
      window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
      window.__CDA_MODULES__.vistas.aplicarControlDeAcceso('admin');
      window.__CDA_MODULES__.vistas.switchView('inscripciones');
    });
    await expect(page.locator('#view-inscripciones')).toHaveClass(/active/);
  }

  async function sembrar(page, estado) {
    return page.evaluate(async (estadoPrevio) => {
      const p = window.__CDA_MODULES__.persistencia;
      const competenciaId = String(await p.guardar('competencias', { nombre: 'Fecha 1' }));
      const categoriaId = String(await p.guardar('categorias', { nombre: 'Cadetes' }));
      await p.guardar('pilotos', { dni: '30111222', nombre: 'Juan', apellido: 'Perez' });
      await p.guardar('inscripciones', {
        id: 990001, competenciaId, categoriaId, pilotoDni: '30111222', pilotoNombre: 'Juan', pilotoApellido: 'Perez',
        numeroKart: null, concurrente: '', observaciones: '', estadoInscripcion: estadoPrevio,
      });
      ['competencias', 'categorias', 'pilotos', 'inscripciones'].forEach(s => p.invalidarCache(s));
      return { competenciaId, categoriaId };
    }, estado);
  }

  async function intentarGuardar(page, base) {
    await page.evaluate(() => { window.openModalInscripcion(); window.cerrarModalInscripcion(); });
    await expect(page.locator(`#inscripcion-competencia option[value="${base.competenciaId}"]`)).toHaveCount(1);
    await page.evaluate(() => { inscripcionesCache = []; }); // la cache solo tiene las filtradas
    // Las categorías se cargan al ELEGIR la competencia (listener 'change').
    await page.selectOption('#inscripcion-competencia', base.competenciaId);
    await expect(page.locator(`#inscripcion-categoria option[value="${base.categoriaId}"]`)).toHaveCount(1);
    await page.selectOption('#inscripcion-categoria', base.categoriaId);
    await page.fill('#inscripcion-dni', '30111222');
    await page.click('#inscripcion-btn-guardar');
  }

  const leer = (page) => page.evaluate(async () => {
    const db = await window.openDB();
    return new Promise((resolve, reject) => {
      const r = db.transaction(['inscripciones'], 'readonly').objectStore('inscripciones').getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  });

  test('con una inscripción activa previa (aunque la cache esté vacía) se rechaza y no guarda', async ({ page }) => {
    await prepararVista(page);
    const base = await sembrar(page, 'pendiente');
    await intentarGuardar(page, base);
    await expect.poll(() => page.evaluate(() => window.__toasts.map(t => t.m)))
      .toContainEqual(expect.stringContaining('ya está inscripto'));
    expect(await leer(page)).toHaveLength(1);
  });

  test('si la previa está cancelada se permite la nueva inscripción', async ({ page }) => {
    await prepararVista(page);
    const base = await sembrar(page, 'cancelada');
    await intentarGuardar(page, base);
    await expect.poll(async () => (await leer(page)).length).toBe(2);
    expect(await page.evaluate(() => window.__toasts.map(t => t.m))).toContain('Inscripción guardada correctamente.');
  });
});

// ------------------------------------------------------------------ (9) duplicarFilaGasto
test.describe('(9) duplicarFilaGasto no comparte adjuntos', () => {
  test('la copia tiene adjuntos propios, sin id ni detalleGastoId; el original queda intacto', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(() => {
      window.marcarDetallesModificados = () => {};
      detallesActuales.length = 0;
      const original = { id: 5, proveedorId: 1, adjuntos: [{ id: 9, detalleGastoId: 5, nombre: 'a.pdf' }] };
      detallesActuales.push(original);
      window.duplicarFilaGasto(0);
      const copia = detallesActuales[1];
      const compartido = copia.adjuntos === original.adjuntos || copia.adjuntos[0] === original.adjuntos[0];
      copia.adjuntos[0].nombre = 'cambiado.pdf';
      return {
        total: detallesActuales.length,
        compartido,
        copiaId: copia.id,
        copiaAdj: { ...copia.adjuntos[0] },
        origAdj: { ...original.adjuntos[0] },
      };
    });
    expect(r.total).toBe(2);
    expect(r.compartido).toBe(false);
    expect(r.copiaId).toBeUndefined();
    expect(r.copiaAdj.id).toBeUndefined();
    expect(r.copiaAdj.detalleGastoId).toBeUndefined();
    expect(r.origAdj).toEqual({ id: 9, detalleGastoId: 5, nombre: 'a.pdf' });
  });

  test('al guardar, el adjunto original conserva su id y la copia se crea nueva con el detalle nuevo', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      window.__toasts = []; window.__adj = [];
      window.puedeEditar = () => true;
      window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
      window.invalidarCache = () => {};
      window.marcarDetallesModificados = () => {};
      window.cancelarEdicionRendicion = () => {};
      window.obtenerDatosFormularioRendicion = () => ({
        id: null, competenciaId: 1, autodromoId: 1, responsableId: 1, responsableNombre: '', fecha: '2026-01-01', observaciones: '',
      });
      document.getElementById('rendicion-id').value = '';
      window.getTodos = async () => [];
      window.obtenerPorId = async () => null;
      let siguiente = 100;
      window.guardar = async (store, obj) => {
        if (store === 'adjuntos') { window.__adj.push({ ...obj }); return obj.id || 900 + window.__adj.length; }
        if (store === 'detalleGastos') return obj.id || siguiente++;
        return 1;
      };
      window.eliminar = async () => {};
      _idsDetalleOriginales = [];
      detallesActuales.length = 0;
      detallesActuales.push({ id: 5, proveedorId: 1, basico: 10, adjuntos: [{ id: 9, detalleGastoId: 5, nombre: 'a.pdf' }] });
      window.duplicarFilaGasto(0);
      await window.ejecutarGuardadoRendicion('borrador', false);
      return { adj: window.__adj, ids: detallesActuales.map(d => d.id), toasts: window.__toasts };
    });
    expect(r.adj).toHaveLength(2);
    const original = r.adj.find(a => a.id === 9);
    const copia = r.adj.find(a => a.id === undefined);
    expect(original.detalleGastoId).toBe(5);
    expect(copia).toBeTruthy();
    expect(copia.detalleGastoId).toBe(r.ids[1]);
    expect(copia.detalleGastoId).not.toBe(5);
  });
});
