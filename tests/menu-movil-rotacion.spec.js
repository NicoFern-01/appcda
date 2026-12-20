import { test, expect, devices } from '@playwright/test';

// Regresión: al girar el celular (vertical -> horizontal -> vertical) el panel del menú
// quedaba visible a medio camino (transición pisada por el cambio display:contents -> fixed).
const { defaultBrowserType, ...iphone } = devices['iPhone 15 Pro'];
test.use({ browserName: 'chromium', ...iphone, viewport: { width: 402, height: 874 } });

const estadoPanel = (page) => page.evaluate(() => {
  const p = document.getElementById('menu-movil-panel');
  const b = p.getBoundingClientRect();
  const cs = getComputedStyle(p);
  return { x: Math.round(b.x), visibility: cs.visibility, position: cs.position, abierto: document.body.classList.contains('menu-movil-abierto') };
});

test.describe('Menú hamburguesa — rotación del celular', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/*', (r) => (r.request().url().startsWith('http://localhost') ? r.continue() : r.abort()));
    await page.goto('/');
    await page.waitForFunction(() => window.__CDA_MODULES__ && window.__CDA_MODULES__.vistas && window.__CDA_MODULES__.vistas.renderizarMenuLateral);
    await page.evaluate(() => {
      window.currentUser = { rol: 'admin', permisos: null };
      document.getElementById('login-screen')?.style.setProperty('display', 'none');
      document.getElementById('app-main')?.style.setProperty('display', 'flex');
      window.__CDA_MODULES__.vistas.renderizarMenuLateral(window.currentUser);
    });
  });

  test('vertical -> horizontal -> vertical: el panel vuelve cerrado y oculto', async ({ page }) => {
    await page.setViewportSize({ width: 874, height: 402 });
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 402, height: 874 });
    await page.waitForTimeout(500);
    const e = await estadoPanel(page);
    expect(e.abierto).toBe(false);
    expect(e.position).toBe('fixed');
    expect(e.visibility).toBe('hidden');
    expect(e.x).toBeLessThan(0);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(sw).toBe(true);
  });

  test('con el panel abierto, girar a horizontal lo cierra y al volver sigue cerrado', async ({ page }) => {
    await page.click('#btn-menu-movil');
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 874, height: 402 });
    await page.waitForTimeout(400);
    expect((await estadoPanel(page)).abierto).toBe(false);
    await page.setViewportSize({ width: 402, height: 874 });
    await page.waitForTimeout(500);
    const e = await estadoPanel(page);
    expect(e.abierto).toBe(false);
    expect(e.visibility).toBe('hidden');
    expect(e.x).toBeLessThan(0);
  });
});
