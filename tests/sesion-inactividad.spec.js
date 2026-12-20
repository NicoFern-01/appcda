import { test, expect } from '@playwright/test';

// Cierre de sesión por inactividad (30 min). Sin red ni datos reales: runtime de
// Firebase inerte y reloj falso de Playwright (page.clock).
const MIN = 60 * 1000;

async function abrirApp(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', {
      get: () => ({ useFirebase: false }), set: () => {}, configurable: true,
    });
  });
  await page.clock.install();
  await page.goto('/');
  await page.waitForFunction(() => window.__CDA_MODULES__?.inactividad && !!window.__CDA_ARRANQUE__);
  await page.evaluate(() => window.__CDA_ARRANQUE__);
}

/** Inicia una sesión simulada por la vía real (authService.iniciarSesion) y captura los toasts. */
async function iniciarSesionSimulada(page) {
  await page.evaluate(() => {
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    const usuario = { id: 'e2e-inact', username: 'e2e', nombre: 'E2E', rol: 'admin', permisos: null, activo: true };
    sessionStorage.setItem('cda_session', JSON.stringify(usuario));
    window.currentUser = usuario;
    window.__CDA_MODULES__.auth.iniciarSesion(usuario);
  });
  await expect(page.locator('#app-main')).toBeVisible();
}

test.describe('Cierre de sesión por inactividad', () => {
  test('el máximo expuesto es de 30 minutos', async ({ page }) => {
    await abrirApp(page);
    expect(await page.evaluate(() => window.__CDA_MODULES__.inactividad.INACTIVIDAD_MAX_MS)).toBe(30 * MIN);
  });

  test('a los 29 min sigue logueado y a los 31 min vuelve al login con aviso', async ({ page }) => {
    await abrirApp(page);
    await iniciarSesionSimulada(page);

    await page.clock.fastForward(29 * MIN);
    await expect(page.locator('#app-main')).toBeVisible();
    await expect(page.locator('#login-screen')).toBeHidden();

    await page.clock.fastForward(2 * MIN);
    await expect(page.locator('#login-screen')).toBeVisible();
    await expect(page.locator('#app-main')).toBeHidden();
    const toasts = await page.evaluate(() => window.__toasts.map((t) => t.m));
    expect(toasts.some((m) => /cerr\S* por inactividad/.test(m))).toBe(true);
    expect(await page.evaluate(() => sessionStorage.getItem('cda_session'))).toBeNull();
    expect(await page.evaluate(() => sessionStorage.getItem('cda_ultima_actividad'))).toBeNull();
  });

  test('la actividad a los 20 min reinicia el conteo (a los 45 min sigue logueado)', async ({ page }) => {
    await abrirApp(page);
    await iniciarSesionSimulada(page);

    await page.clock.fastForward(20 * MIN);
    await page.mouse.move(50, 50);
    await page.keyboard.press('Shift');
    await page.mouse.click(60, 60);

    await page.clock.fastForward(25 * MIN);
    await expect(page.locator('#app-main')).toBeVisible();
    await expect(page.locator('#login-screen')).toBeHidden();

    // Y sin más actividad, 31 min después sí se cierra.
    await page.clock.fastForward(31 * MIN);
    await expect(page.locator('#login-screen')).toBeVisible();
  });

  test('al recargar con la última actividad de hace 40 min no restaura la sesión', async ({ page }) => {
    await abrirApp(page);
    await page.evaluate(() => {
      sessionStorage.setItem('cda_session', JSON.stringify({
        id: 'e2e-inact', username: 'e2e', nombre: 'E2E', rol: 'admin', permisos: null,
      }));
      sessionStorage.setItem('cda_ultima_actividad', String(Date.now() - 40 * 60 * 1000));
    });

    await page.reload();
    await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
    await page.evaluate(() => Promise.race([window.__CDA_ARRANQUE__, new Promise((r) => setTimeout(r, 6000))]));

    await expect(page.locator('#login-screen')).toBeVisible();
    await expect(page.locator('#app-main')).toBeHidden();
    expect(await page.evaluate(() => sessionStorage.getItem('cda_session'))).toBeNull();
    expect(await page.evaluate(() => sessionStorage.getItem('cda_ultima_actividad'))).toBeNull();
  });
});
