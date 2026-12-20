import { test, expect } from '@playwright/test';

// "Cambiar mi contraseña": validaciones del modal y flujo con Firebase Auth simulado.
// No requiere credenciales ni red.

async function abrir(page) {
  await page.goto('/');
  await page.waitForFunction(() => typeof window.abrirModalCambiarPassword === 'function'
    && typeof window.guardarCambioPassword === 'function');
}

async function instalarAuthFalso(page, { falloReauth = null } = {}) {
  await page.evaluate((falla) => {
    const llamadas = [];
    const stub = {
      auth: { currentUser: { email: 'graciela@controlcda.com' } },
      EmailAuthProvider: { credential: (email, pass) => ({ email, pass }) },
      reauthenticateWithCredential: async (_u, cred) => {
        llamadas.push(['reauth', cred.pass]);
        if (falla) { const e = new Error('x'); e.code = falla; throw e; }
      },
      updatePassword: async (_u, nueva) => { llamadas.push(['update', nueva]); },
    };
    Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => stub, set: () => {}, configurable: true });
    window.__llamadasPwd = llamadas;
  }, falloReauth);
}

async function completar(page, actual, nueva, repetir) {
  await page.evaluate(() => window.abrirModalCambiarPassword());
  await page.fill('#cp-actual', actual);
  await page.fill('#cp-nueva', nueva);
  await page.fill('#cp-repetir', repetir);
  await page.evaluate(() => window.guardarCambioPassword());
}

test.describe('Cambiar mi contraseña', () => {
  test('rechaza repetición distinta sin llamar a Auth', async ({ page }) => {
    await abrir(page);
    await instalarAuthFalso(page);
    await completar(page, 'vieja123', 'nueva123', 'otra1234');
    await expect(page.locator('#cp-error')).toContainText('no coinciden');
    expect(await page.evaluate(() => window.__llamadasPwd.length)).toBe(0);
  });

  test('rechaza contraseña corta o igual a la actual', async ({ page }) => {
    await abrir(page);
    await instalarAuthFalso(page);
    await completar(page, 'vieja123', '123', '123');
    await expect(page.locator('#cp-error')).toContainText('6 caracteres');
    await completar(page, 'vieja123', 'vieja123', 'vieja123');
    await expect(page.locator('#cp-error')).toContainText('distinta');
    expect(await page.evaluate(() => window.__llamadasPwd.length)).toBe(0);
  });

  test('contraseña actual incorrecta: error y NO se actualiza', async ({ page }) => {
    await abrir(page);
    await instalarAuthFalso(page, { falloReauth: 'auth/invalid-credential' });
    await completar(page, 'mala', 'nueva123', 'nueva123');
    await expect(page.locator('#cp-error')).toContainText('actual no es correcta');
    const llamadas = await page.evaluate(() => window.__llamadasPwd.map(l => l[0]));
    expect(llamadas).toEqual(['reauth']);
    await expect(page.locator('#modal-cambiar-password')).toHaveClass(/active/);
  });

  test('flujo correcto: re-autentica, actualiza y cierra el modal', async ({ page }) => {
    await abrir(page);
    await instalarAuthFalso(page);
    await completar(page, 'vieja123', 'nueva123', 'nueva123');
    await expect(page.locator('#modal-cambiar-password')).not.toHaveClass(/active/);
    const llamadas = await page.evaluate(() => window.__llamadasPwd);
    expect(llamadas).toEqual([['reauth', 'vieja123'], ['update', 'nueva123']]);
  });

  test('sin sesión de Firebase: mensaje claro y sin cambios', async ({ page }) => {
    await abrir(page);
    await page.evaluate(() => {
      Object.defineProperty(window, '__CDA_FIREBASE_RUNTIME__', { get: () => ({ auth: { currentUser: null } }), set: () => {}, configurable: true });
    });
    await completar(page, 'vieja123', 'nueva123', 'nueva123');
    await expect(page.locator('#cp-error')).toContainText('iniciado sesión');
  });
});
