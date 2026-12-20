import { test, expect } from '@playwright/test';

// ============================================================
// Inscripciones de Karting (Pilotos > Inscripciones)
//  (a) funciones globales      (b) alta por formulario con nombres reales
//  (c) DNI inexistente         (d) kart duplicado con confirm cancelado/aceptado
//  (e) eliminar = cancelada    (f) paginación 20 + 5
//  (g) XSS en pilotoNombre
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
    typeof window.openDB === 'function' &&
    typeof window.listarInscripciones === 'function');
  await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** App lista con sesión admin de prueba y la vista 'inscripciones' abierta. */
async function prepararVista(page) {
  await abrirApp(page);
  await page.evaluate(() => {
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-insc', nombre: 'E2E Inscripciones', rol: 'admin', permisos: null };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    window.__CDA_MODULES__.vistas.aplicarControlDeAcceso('admin');
    window.__CDA_MODULES__.vistas.switchView('inscripciones');
  });
  await expect(page.locator('#view-inscripciones')).toHaveClass(/active/);
}

/** Siembra una competencia, una categoría y un piloto. Devuelve sus ids y nombres. */
async function sembrarBase(page) {
  return page.evaluate(async () => {
    const p = window.__CDA_MODULES__.persistencia;
    const competenciaId = await p.guardar('competencias', { nombre: 'Fecha 1 Sprint' });
    const categoriaId = await p.guardar('categorias', { nombre: 'Cadetes 2026' });
    await p.guardar('pilotos', { dni: '30111222', nombre: 'Juan', apellido: 'Perez' });
    p.invalidarCache('competencias');
    p.invalidarCache('categorias');
    p.invalidarCache('pilotos');
    return { competenciaId: String(competenciaId), categoriaId: String(categoriaId) };
  });
}

const leerInscripciones = (page) => page.evaluate(async () => {
  const db = await window.openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction(['inscripciones'], 'readonly').objectStore('inscripciones').getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
});

/** Abre el modal (registra el selector de categorías) y lo cierra para dejar libre el formulario. */
async function prepararFormulario(page, base) {
  await page.evaluate(() => { window.openModalInscripcion(); window.cerrarModalInscripcion(); });
  await expect(page.locator(`#inscripcion-competencia option[value="${base.competenciaId}"]`)).toHaveCount(1);
  await page.selectOption('#inscripcion-competencia', base.competenciaId);
  await expect(page.locator(`#inscripcion-categoria option[value="${base.categoriaId}"]`)).toHaveCount(1);
}

async function completarYGuardar(page, base, { dni, kart }) {
  await page.selectOption('#inscripcion-competencia', base.competenciaId);
  await page.selectOption('#inscripcion-categoria', base.categoriaId);
  await page.fill('#inscripcion-dni', dni);
  await page.fill('#inscripcion-numero-kart', kart || '');
  await page.click('#inscripcion-btn-guardar');
}

const toastsDe = (page) => page.evaluate(() => window.__toasts.map((t) => t.m));

test.describe('Inscripciones de Karting', () => {
  test('(a) las funciones globales existen', async ({ page }) => {
    await abrirApp(page);
    const tipos = await page.evaluate(() =>
      ['listarInscripciones', 'openModalInscripcion', 'guardarInscripcion', 'editarInscripcion',
        'eliminarInscripcion', 'cambiarPaginaInscripciones'].map((n) => [n, typeof window[n]]));
    for (const [nombre, tipo] of tipos) expect(tipo, nombre).toBe('function');
  });

  test('(b) alta por formulario: aparece en la tabla con nombres reales y toast de éxito', async ({ page }) => {
    await prepararVista(page);
    const base = await sembrarBase(page);
    await page.evaluate(() => window.listarInscripciones());
    await prepararFormulario(page, base);
    await completarYGuardar(page, base, { dni: '30111222', kart: '7' });

    await expect(page.locator('#inscripciones-tbody tr')).toHaveCount(1);
    const fila = page.locator('#inscripciones-tbody tr').first();
    await expect(fila).toContainText('Fecha 1 Sprint');
    await expect(fila).toContainText('Cadetes 2026');
    await expect(fila).toContainText('Juan Perez');
    await expect(fila).toContainText('30111222');
    await expect(fila).not.toContainText('no encontrada');
    expect(await toastsDe(page)).toContain('Inscripción guardada correctamente.');
    const guardadas = await leerInscripciones(page);
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0].estadoInscripcion).toBe('pendiente');
  });

  test('(c) un DNI que no está en el padrón se rechaza y no guarda', async ({ page }) => {
    await prepararVista(page);
    const base = await sembrarBase(page);
    await page.evaluate(() => window.listarInscripciones());
    await prepararFormulario(page, base);
    await completarYGuardar(page, base, { dni: '99999999', kart: '3' });

    await expect.poll(() => toastsDe(page)).toContainEqual(expect.stringContaining('no pertenece a ningún piloto'));
    expect(await leerInscripciones(page)).toHaveLength(0);
  });

  test('(d) kart duplicado: con confirm cancelado NO guarda; con confirm aceptado guarda', async ({ page }) => {
    await prepararVista(page);
    const base = await sembrarBase(page);
    await page.evaluate(() => window.listarInscripciones());
    await prepararFormulario(page, base);

    let aceptar = false;
    const dialogos = [];
    page.on('dialog', (d) => { dialogos.push(d.message()); return aceptar ? d.accept() : d.dismiss(); });

    // Primera inscripción con el kart 7 (sin duplicado: no hay diálogo).
    await completarYGuardar(page, base, { dni: '30111222', kart: '7' });
    await expect.poll(async () => (await leerInscripciones(page)).length).toBe(1);
    expect(dialogos).toHaveLength(0);

    // Segunda con el mismo kart/competencia/categoría (OTRO piloto: el mismo piloto en la misma
    // categoría ya se rechaza por duplicado DNI+competencia+categoría): confirm cancelado -> no guarda.
    await page.evaluate(() => window.__CDA_MODULES__.persistencia.guardar('pilotos', { dni: '30111333', nombre: 'Pedro', apellido: 'Gomez' }));
    await completarYGuardar(page, base, { dni: '30111333', kart: '7' });
    await expect.poll(() => dialogos.length).toBe(1);
    expect(dialogos[0]).toContain('número de kart');
    expect(await leerInscripciones(page)).toHaveLength(1);

    // Confirm aceptado -> guarda.
    aceptar = true;
    await page.click('#inscripcion-btn-guardar');
    await expect.poll(async () => (await leerInscripciones(page)).length).toBe(2);
    expect(dialogos).toHaveLength(2);
    await expect(page.locator('#inscripciones-tbody tr')).toHaveCount(2);
  });

  test('(e) eliminar (confirm aceptado) la marca cancelada y desaparece de la lista', async ({ page }) => {
    await prepararVista(page);
    const base = await sembrarBase(page);
    await page.evaluate(() => window.listarInscripciones());
    await prepararFormulario(page, base);
    page.on('dialog', (d) => d.accept());
    await completarYGuardar(page, base, { dni: '30111222', kart: '5' });
    await expect(page.locator('#inscripciones-tbody tr')).toHaveCount(1);
    await expect(page.locator('#inscripciones-tbody tr').first()).toContainText('Juan Perez');

    await page.locator('#inscripciones-tbody button[title="Cancelar inscripción"]').click();
    await expect(page.locator('#inscripciones-tbody')).toContainText('No hay inscripciones coincidentes');
    const guardadas = await leerInscripciones(page);
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0].estadoInscripcion).toBe('cancelada');
    expect(await toastsDe(page)).toContain('Inscripción cancelada.');
  });

  test('(f) paginación: 25 inscripciones => 20 en la primera página y 5 en la segunda', async ({ page }) => {
    await prepararVista(page);
    const base = await sembrarBase(page);
    await page.evaluate(async ({ competenciaId, categoriaId }) => {
      const p = window.__CDA_MODULES__.persistencia;
      for (let i = 1; i <= 25; i++) {
        await p.guardar('inscripciones', {
          id: 880000 + i, competenciaId, categoriaId, pilotoDni: '30111222',
          pilotoNombre: 'Piloto ' + i, pilotoApellido: '', numeroKart: String(i),
          concurrente: '', observaciones: '', estadoInscripcion: 'pendiente',
        });
      }
      p.invalidarCache('inscripciones');
      await window.listarInscripciones();
    }, base);

    await expect(page.locator('#inscripciones-tbody tr')).toHaveCount(20);
    await expect(page.locator('#inscripciones-pagination')).toContainText('de 25 inscripciones');
    await expect(page.locator('#inscripciones-anterior')).toBeDisabled();
    await page.click('#inscripciones-siguiente');
    await expect(page.locator('#inscripciones-tbody tr')).toHaveCount(5);
    await expect(page.locator('#inscripciones-siguiente')).toBeDisabled();
    await page.click('#inscripciones-anterior');
    await expect(page.locator('#inscripciones-tbody tr')).toHaveCount(20);
  });

  test('(g) XSS: un pilotoNombre con HTML se muestra escapado', async ({ page }) => {
    await prepararVista(page);
    const base = await sembrarBase(page);
    const payload = '<img src=x onerror="window.__xss=1">';
    await page.evaluate(async ({ competenciaId, categoriaId, payload }) => {
      const p = window.__CDA_MODULES__.persistencia;
      await p.guardar('inscripciones', {
        id: 770001, competenciaId, categoriaId, pilotoDni: '30111222',
        pilotoNombre: payload, pilotoApellido: '', numeroKart: '9',
        concurrente: '', observaciones: '', estadoInscripcion: 'pendiente',
      });
      p.invalidarCache('inscripciones');
      await window.listarInscripciones();
    }, { ...base, payload });

    const tbody = page.locator('#inscripciones-tbody');
    await expect(tbody.locator('tr')).toHaveCount(1);
    await expect(tbody.locator('img')).toHaveCount(0);
    await expect(tbody.locator('tr td').first()).toHaveText(payload);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  });
});
