import { test, expect } from '@playwright/test';

async function preparar(page) {
  await page.goto('/');
  await page.waitForFunction(() => !!window.__CDA_MODULES__?.designacionesPersonal);
  await page.evaluate(() => Promise.race([window.__CDA_ARRANQUE__, new Promise((r) => setTimeout(r, 6000))]));
  await page.evaluate(() => {
    const datos = {
      competencias: [{ id: 'comp-1', nombre: 'Competencia E2E', fechaInicio: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-15`, circuitoId: 'c1', categoriasIds: [] }],
      staff: [], designacionesPersonal: [], circuitos: [{ id: 'c1', nombre: 'Aut' }], categorias: [],
      listaCorreosDesignaciones: [{ id: 'm1', email: 'a@example.com', etiqueta: 'A' }]
    };
    const p = window.__CDA_MODULES__.persistencia;
    p.getTodos = async (s) => datos[s] || [];
    p.guardar = async (s, i) => i.id || 'x';
    window.mostrarToast = () => {};
    window.currentUser = { id: 'e2e', nombre: 'E2E', rol: 'admin', permisos: null };
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(window.currentUser);
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app-main').style.display = 'flex';
    window.__CDA_MODULES__.vistas.switchView('designaciones-personal');
  });
}

test.describe('Correo de designaciones y interruptor de tema', () => {
  test('la cuenta elegida se recuerda y Gmail web recibe asunto, bcc y cuerpo', async ({ page }) => {
    await preparar(page);
    await expect(page.locator('#designaciones-proveedor-mail')).toBeVisible();
    await page.selectOption('#designaciones-proveedor-mail', 'gmail');
    expect(await page.evaluate(() => localStorage.getItem('cda_designaciones_proveedor_mail'))).toBe('gmail');
    await page.evaluate(() => { window.__abiertas = []; window.open = (u) => { window.__abiertas.push(u); return {}; }; });
    await expect(page.locator('[data-action="mail-month"]')).toBeVisible();
    await page.locator('[data-action="mail-month"]').click();
    await expect.poll(() => page.evaluate(() => window.__abiertas.length)).toBe(1);
    const url = await page.evaluate(() => window.__abiertas[0]);
    expect(url).toContain('https://mail.google.com/mail/?view=cm');
    expect(url).toContain('bcc=a%40example.com');
    expect(url).toContain('su=');
    // Cambiar de nuevo a otra cuenta funciona y se vuelve a recordar.
    await page.selectOption('#designaciones-proveedor-mail', 'outlook');
    await page.locator('[data-action="mail-month"]').click();
    await expect.poll(() => page.evaluate(() => window.__abiertas.length)).toBe(2);
    expect(await page.evaluate(() => window.__abiertas[1])).toContain('outlook.live.com');
    await page.reload();
    await page.waitForFunction(() => !!window.__CDA_MODULES__?.designacionesPersonal);
    expect(await page.evaluate(() => localStorage.getItem('cda_designaciones_proveedor_mail'))).toBe('outlook');
  });

  test('el interruptor de tema mantiene su animacion elastica al cambiar', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('#theme-checkbox-toggle', { state: 'attached' });
    const dur = await page.evaluate(() => {
      const sl = document.querySelector('.theme-slider');
      document.documentElement.classList.add('theme-swap');
      const t = getComputedStyle(sl).transitionDuration + '|' + getComputedStyle(sl).transitionTimingFunction;
      document.documentElement.classList.remove('theme-swap');
      return t;
    });
    expect(dur).toContain('0.55s');
    expect(dur).toContain('1.56');
    const fondo = await page.evaluate(() => getComputedStyle(document.querySelector('.theme-slider'), '::after').content);
    expect(['none', 'normal']).toContain(fondo);
  });
});
