import { test, expect } from '@playwright/test';

// La sesión no debe sobrevivir al cierre del navegador: la app guarda `cda_session`
// en sessionStorage (se borra al cerrar) y descarta cualquier sesión vieja en localStorage.
test.describe('Sesión y cierre del navegador', () => {
  test('una sesión vieja en localStorage se descarta y no inicia sesión', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
    await page.evaluate(() => {
      localStorage.setItem('cda_session', JSON.stringify({
        id: 1, username: 'admin', nombre: 'Admin', rol: 'admin', permisos: null, ts: Date.now(),
      }));
    });

    await page.reload();
    await page.waitForFunction(() => !!window.__CDA_ARRANQUE__);
    await page.evaluate(() => Promise.race([window.__CDA_ARRANQUE__, new Promise((r) => setTimeout(r, 6000))]));

    expect(await page.evaluate(() => localStorage.getItem('cda_session'))).toBeNull();
    expect(await page.evaluate(() => sessionStorage.getItem('cda_session'))).toBeNull();
    await expect(page.locator('#login-screen')).toBeVisible();
    await expect(page.locator('#app-main')).toBeHidden();
  });

  test('guardarSesion escribe en sessionStorage y no en localStorage', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => !!window.__CDA_MODULES__?.auth);
    const r = await page.evaluate(() => {
      const auth = window.__CDA_MODULES__.auth;
      const origen = auth.guardarSesion || null;
      return { tieneGuardar: typeof origen === 'function' };
    });
    test.skip(!r.tieneGuardar, 'guardarSesion no está expuesta: cubierto por el test de sesión vieja');
    await page.evaluate(() => window.__CDA_MODULES__.auth.guardarSesion({ id: 1, username: 'x', nombre: 'X', rol: 'viewer', permisos: null }));
    expect(await page.evaluate(() => sessionStorage.getItem('cda_session'))).not.toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('cda_session'))).toBeNull();
  });
});
