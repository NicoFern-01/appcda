import { test, expect } from '@playwright/test';

// ============================================================
// Correcciones: Listado de Pilotos (editar), Competencias (render/permiso/
// filtro), Penalidades (solo nombre y apellido, menús sin repetidos, tipos
// de sanción con id UUID). Datos ficticios, sin Firebase (useFirebase:false).
// ============================================================

async function abrirApp(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.goto('/');
  await page.waitForFunction(() =>
    window.__CDA_MODULES__?.persistencia && typeof window.openDB === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** App lista con usuario de prueba y la vista indicada abierta. */
async function prepararVista(page, { rol = 'admin', permisos = null, vista, sembrar } = {}) {
  await abrirApp(page);
  await page.evaluate(async ({ rol, permisos, vista, sembrar }) => {
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    window.mostrarConfirmacion = async () => true;
    if (sembrar) await (new Function('return (' + sembrar + ')'))()();
    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-corr', nombre: 'E2E Correcciones', rol, permisos };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso(rol);
    window.__CDA_MODULES__.vistas.switchView(vista);
  }, { rol, permisos, vista, sembrar: sembrar ? sembrar.toString() : null });
  await expect(page.locator(`#view-${vista}`)).toHaveClass(/active/);
}

const leerStore = (page, store) => page.evaluate(async (s) => {
  const db = await window.openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction([s], 'readonly').objectStore(s).getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}, store);

test.describe('Listado de Pilotos: editar', () => {
  test('editar no crea registros nuevos, conserva id/createdAt y no toca a otros pilotos', async ({ page }) => {
    await prepararVista(page, { vista: 'listado-pilotos' });

    const alta = async (nombre, apellido, dni, importe) => {
      await page.fill('#piloto-nombre', nombre);
      await page.fill('#piloto-apellido', apellido);
      await page.fill('#piloto-dni', dni);
      await page.fill('#piloto-categoria', 'TC2000');
      await page.fill('#piloto-importe', importe);
      await page.locator('#piloto-btn-guardar').click();
      await expect.poll(async () => (await leerStore(page, 'pilotos')).length).toBeGreaterThan(0);
    };
    await alta('Ana', 'Alfa', '11111111', '1.234,50');
    await expect.poll(async () => (await leerStore(page, 'pilotos')).length).toBe(1);
    await alta('Beto', 'Bravo', '22222222', '500,00');
    await expect.poll(async () => (await leerStore(page, 'pilotos')).length).toBe(2);
    await page.evaluate(() => window.listarPilotos());

    const porApellido = async (ap) => (await leerStore(page, 'pilotos')).find(p => p.apellido === ap);
    const A0 = await porApellido('ALFA');
    const B0 = await porApellido('BRAVO');
    expect(A0.importe).toBe(1234.5);

    const filaA = () => page.locator('#pilotos-table-body tr', { hasText: 'ALFA' });
    const filaB = () => page.locator('#pilotos-table-body tr', { hasText: 'BRAVO' });

    // Editar A: el importe decimal se precarga en formato es-AR y se conserva al guardar.
    await filaA().locator('button[title="Editar piloto"]').click();
    await expect(page.locator('#piloto-importe')).toHaveValue('1.234,50');
    await page.fill('#piloto-nombre', 'Anita');
    await page.locator('#piloto-btn-guardar').click();
    await expect.poll(async () => (await porApellido('ALFA')).nombre).toBe('ANITA');

    let pilotos = await leerStore(page, 'pilotos');
    expect(pilotos).toHaveLength(2);
    const A1 = await porApellido('ALFA');
    expect(A1.id).toBe(A0.id);
    expect(A1.importe).toBe(1234.5);
    expect(A1.createdAt).toBe(A0.createdAt);
    expect(A1.usuarioCreacion).toBe(A0.usuarioCreacion);
    await expect(page.locator('#piloto-id')).toHaveValue('');
    await expect(page.locator('#piloto-btn-guardar')).toHaveText('Agregar Piloto');
    await expect(page.locator('#piloto-btn-guardar')).toBeEnabled();

    // Editar B después de A: A queda intacto.
    await page.evaluate(() => window.listarPilotos());
    await filaB().locator('button[title="Editar piloto"]').click();
    await page.fill('#piloto-nombre', 'Betito');
    await page.locator('#piloto-btn-guardar').click();
    await expect.poll(async () => (await porApellido('BRAVO')).nombre).toBe('BETITO');
    pilotos = await leerStore(page, 'pilotos');
    expect(pilotos).toHaveLength(2);
    const A2 = await porApellido('ALFA');
    const B1 = await porApellido('BRAVO');
    expect(A2.nombre).toBe('ANITA');
    expect(A2.version).toBe(A1.version);
    expect(B1.id).toBe(B0.id);

    // Editar A otra vez (los listeners no se acumulan): sigue habiendo 2 registros.
    await page.evaluate(() => window.listarPilotos());
    await filaA().locator('button[title="Editar piloto"]').click();
    await page.fill('#piloto-categoria', 'TC2000 PISTA');
    await page.locator('#piloto-btn-guardar').click();
    await expect.poll(async () => (await porApellido('ALFA')).categoria).toBe('TC2000 PISTA');
    pilotos = await leerStore(page, 'pilotos');
    expect(pilotos).toHaveLength(2);
    expect((await porApellido('BRAVO')).nombre).toBe('BETITO');
  });
});

test.describe('Competencias: render, permisos y filtro', () => {
  const sembrarComp = async () => {
    const Y = new Date().getFullYear();
    await window.guardar('circuitos', { id: 1, nombre: 'AUTO TEST', ubicacion: 'LUGAR', activo: true });
    await window.guardar('categorias', { id: 1, nombre: 'CAT1', activo: true });
    const base = (id, nombre, f) => ({ id, nombre, codigo: 'K' + id, fechaInicio: f, fechaFin: f, circuitoId: 1, categoriasIds: [1], staffIds: [] });
    await window.guardar('competencias', base(951, 'CARRERA UNO', `${Y}-06-10`));
    await window.guardar('competencias', base(952, 'CARRERA DOS', `${Y}-06-12`));
    await window.guardar('competencias', base(953, 'CARRERA TRES', `${Y}-06-14`));
  };

  test('dos renders solapados no duplican ni dejan tarjetas viejas', async ({ page }) => {
    await prepararVista(page, { vista: 'competencias', sembrar: sembrarComp });
    await page.evaluate(async () => { await Promise.all([window.listarCompetencias(), window.listarCompetencias(), window.listarCompetencias()]); });
    await expect(page.locator('#calendario-list .data-card')).toHaveCount(3);
    await expect(page.locator('#calendario-list')).toContainText('CARRERA UNO');
  });

  test('editar nombre con la lista abierta: la tarjeta muestra el cambio y se conserva createdAt/version', async ({ page }) => {
    await prepararVista(page, { vista: 'competencias', sembrar: sembrarComp });
    await page.evaluate(() => window.listarCompetencias());
    const antes = (await leerStore(page, 'competencias')).find(c => c.id === 952);

    await page.evaluate(() => window.editarCompetencia(952));
    await expect(page.locator('#modal-competencia')).toHaveClass(/active/);
    await page.fill('#competencia-nombre', 'CARRERA DOS EDITADA');
    await page.locator('#form-competencia').evaluate(f => f.requestSubmit());
    await expect(page.locator('#modal-competencia')).not.toHaveClass(/active/);

    const lista = page.locator('#calendario-list');
    await expect(lista).toContainText('CARRERA DOS EDITADA');
    await expect(lista.locator('.data-card')).toHaveCount(3);
    expect(await lista.locator('.data-card', { hasText: 'CARRERA DOS' }).count()).toBe(1);

    const despues = (await leerStore(page, 'competencias')).find(c => c.id === 952);
    expect(despues.nombre).toBe('CARRERA DOS EDITADA');
    expect(despues.createdAt).toBe(antes.createdAt);
    expect(despues.version).toBe(antes.version + 1);
  });

  test('fecha editada fuera del filtro de mes => aviso breve', async ({ page }) => {
    await prepararVista(page, { vista: 'competencias', sembrar: sembrarComp });
    await page.evaluate(async () => {
      await window.listarCompetencias();
      document.getElementById('calendario-filtro-mes').value = '6';
      await window.listarCompetencias();
    });
    await page.evaluate(() => window.editarCompetencia(951));
    const Y = new Date().getFullYear();
    await page.fill('#competencia-inicio', `${Y}-08-10`);
    await page.fill('#competencia-fin', `${Y}-08-10`);
    await page.locator('#form-competencia').evaluate(f => f.requestSubmit());
    await expect(page.locator('#modal-competencia')).not.toHaveClass(/active/);
    await expect.poll(() => page.evaluate(() => window.__toasts.map(t => t.m).join(' | '))).toContain('no coincide con el filtro actual');
    await expect(page.locator('#calendario-list')).not.toContainText('CARRERA UNO');
  });

  test('editor con permisos de competencias ve y usa editar aunque la vista activa sea calendario', async ({ page }) => {
    await prepararVista(page, {
      rol: 'editor',
      permisos: { calendario: { ver: true }, competencias: { ver: true, crear: true, editar: true } },
      vista: 'calendario',
      sembrar: sembrarComp,
    });
    await page.evaluate(() => window.listarCompetencias());
    await expect(page.locator('#calendario-list button[title="Editar"]')).toHaveCount(3);
    await page.evaluate(() => window.editarCompetencia(953));
    await expect(page.locator('#modal-competencia')).toHaveClass(/active/);
    await expect(page.locator('#competencia-nombre')).toHaveValue('CARRERA TRES');
  });

  test('sin permiso: toast de error en vez de retorno silencioso', async ({ page }) => {
    await prepararVista(page, {
      rol: 'viewer',
      permisos: { competencias: { ver: true } },
      vista: 'competencias',
      sembrar: sembrarComp,
    });
    await page.evaluate(() => window.editarCompetencia(951));
    await expect(page.locator('#modal-competencia')).not.toHaveClass(/active/);
    const toasts = await page.evaluate(() => window.__toasts);
    expect(toasts.some(t => t.t === 'error' && /permiso/i.test(t.m))).toBe(true);
  });
});

test.describe('Penalidades', () => {
  test('alta y edición con solo nombre y apellido; listado sin NaN/Invalid Date', async ({ page }) => {
    await prepararVista(page, { vista: 'penalidades' });
    await page.fill('#penalidad-nombre', 'Solo');
    await page.fill('#penalidad-apellido', 'Nombre');
    await page.locator('#penalidad-btn-guardar').click();

    await expect(page.locator('#penalidades-table-body tr')).toHaveCount(1);
    const cuerpo = page.locator('#penalidades-table-body');
    await expect(cuerpo).toContainText('Solo Nombre');
    for (const malo of ['NaN', 'Invalid Date', 'undefined', 'null']) {
      await expect(cuerpo).not.toContainText(malo);
    }
    const regs = await leerStore(page, 'penalidades');
    expect(regs).toHaveLength(1);
    expect(regs[0].nroAuto).toBeNull();

    // Edición: tampoco exige los demás campos.
    await page.locator('#penalidades-table-body button[title^="Editar penalidad"]').click();
    await expect(page.locator('#modal-editar-penalidad')).toHaveClass(/active/);
    await page.fill('#editar-penalidad-enlace', 'https://drive.google.com/drive/folders/solo-nombre');
    await page.locator('#editar-penalidad-btn-guardar').click();
    await expect(page.locator('#modal-editar-penalidad')).not.toHaveClass(/active/);
    await expect(page.locator('#penalidades-table-body a:has-text("Ver Archivos")'))
      .toHaveAttribute('href', 'https://drive.google.com/drive/folders/solo-nombre');
    expect(await leerStore(page, 'penalidades')).toHaveLength(1);

    // Sin nombre/apellido sigue sin guardarse.
    await page.fill('#penalidad-nombre', '');
    await page.fill('#penalidad-apellido', '');
    await page.evaluate(() => window.guardarPenalidadForm({ preventDefault() {} }));
    expect(await leerStore(page, 'penalidades')).toHaveLength(1);
  });

  test('menús de categorías y tipos de sanción sin repetidos (datos duplicados sembrados)', async ({ page }) => {
    await prepararVista(page, {
      vista: 'penalidades',
      sembrar: async () => {
        await window.guardar('categorias', { id: 11, nombre: 'TC2000', activo: true });
        await window.guardar('categorias', { id: 12, nombre: 'tc2000 ', activo: true });
        await window.guardar('categorias', { id: 13, nombre: 'TC2000', activo: true });
        await window.guardar('categorias', { id: 14, nombre: 'Inactiva', activo: false });
        await window.guardar('tiposSancion', { valor: 'MULTA', label: 'MULTA', activo: true });
        await window.guardar('tiposSancion', { valor: 'multa ', label: 'multa ', activo: true });
      },
    });
    await page.evaluate(async () => { await window.listarPenalidades(); await window.poblarCategoriasPiloto(); });

    const valores = (sel) => page.evaluate((s) => [...document.querySelectorAll(s + ' option')].map(o => o.value), sel);
    const catPen = await valores('#categorias-penalidad');
    expect(catPen.filter(v => v.trim().toLowerCase() === 'tc2000')).toHaveLength(1);
    expect(catPen).not.toContain('Inactiva');
    const catPil = await valores('#categorias-piloto');
    expect(catPil.filter(v => v.trim().toLowerCase() === 'tc2000')).toHaveLength(1);

    const tipos = (await valores('#tipos-sancion')).map(v => v.trim().toLowerCase());
    expect(tipos.length).toBeGreaterThan(0);
    expect(new Set(tipos).size).toBe(tipos.length);
    expect(tipos.filter(v => v === 'multa')).toHaveLength(1);
  });

  test('editar tipo de sanción con id UUID y con id numérico', async ({ page }) => {
    await prepararVista(page, {
      vista: 'penalidades',
      sembrar: async () => {
        await window.guardar('tiposSancion', { id: 'uuid-abc-123', valor: 'ZZ Uuid', label: 'ZZ Uuid', activo: true });
        await window.guardar('tiposSancion', { id: 7654321, valor: 'ZZ Num', label: 'ZZ Num', activo: true });
      },
    });
    await page.evaluate(() => window.abrirModalTiposSancion());
    await expect(page.locator('#subModalTiposSancion')).toHaveClass(/active/);

    for (const [viejo, nuevo, id] of [['ZZ Uuid', 'ZZ Uuid editado', 'uuid-abc-123'], ['ZZ Num', 'ZZ Num editado', 7654321]]) {
      await page.locator('#lista-tipos-sancion > div', { hasText: viejo }).locator('button[title="Editar tipo"]').click();
      await expect(page.locator('#nuevo-tipo-sancion')).toHaveValue(viejo);
      await page.fill('#nuevo-tipo-sancion', nuevo);
      await page.locator('#form-nuevo-tipo-sancion button[type="submit"]').click();
      await expect(page.locator('#lista-tipos-sancion')).toContainText(nuevo);
      await expect(page.locator(`#tipos-sancion option[value="${nuevo}"]`)).toHaveCount(1);
      const reg = (await leerStore(page, 'tiposSancion')).filter(t => t.id === id);
      expect(reg).toHaveLength(1);
      expect(reg[0].label).toBe(nuevo);
    }
  });
});
