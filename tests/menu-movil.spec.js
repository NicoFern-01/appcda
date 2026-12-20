import { test, expect, devices } from '@playwright/test';

// ============================================================
// MENÚ HAMBURGUESA (drawer) en móvil <=768px
// ============================================================
// Sin credenciales ni red: el shell se muestra con un admin de prueba y las
// cargas de datos de cada vista se neutralizan con stubs (igual que menu.spec.js).
const { defaultBrowserType, ...iphone } = devices['iPhone 15 Pro'];

const CARGADORES = [
  'renderDashboard', 'cargarYParsearCalendario', 'cargarDesignacionesPersonal', 'listarCompetencias', 'listarGastos',
  'listarRendiciones', 'cargarPersonalCompetencia', 'renderDashboardInventario',
  'listarArticulos', 'listarMovimientosInventario', 'listarCategoriasInventario',
  'listarEntregas', 'listarStaff', 'listarEstadisticasPersonal', 'listarPilotos',
  'listarAlojamientos', 'listarCategoriasCircuitos', 'listarConfiguraciones',
];

async function prepararShell(page) {
  const erroresPagina = [];
  page.on('pageerror', (err) => erroresPagina.push(err.message));

  await page.goto('/');
  await page.waitForFunction(() => typeof window.__CDA_MODULES__?.vistas?.renderizarMenuLateral === 'function');

  await page.evaluate((cargadores) => {
    cargadores.forEach((fn) => { window[fn] = async () => {}; });
    window.mostrarToast = () => {};
    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-menu-movil', nombre: 'E2E', rol: 'admin', permisos: null };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
  }, CARGADORES);

  return erroresPagina;
}

// Emulación iPhone 15 Pro sobre Chromium para todo el archivo (el bloque de
// escritorio la desactiva más abajo).
test.use({ browserName: 'chromium', ...iphone });

test.describe('Menú hamburguesa — móvil', () => {
  test('Cerrado por defecto: hamburguesa visible, ítems fuera de pantalla y sin overflow horizontal', async ({ page }) => {
    const errores = await prepararShell(page);
    const boton = page.locator('#btn-menu-movil');

    await expect(boton).toBeVisible();
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(boton).toHaveAttribute('aria-label', 'Abrir menú');
    await expect(boton).toHaveAttribute('aria-controls', 'menu-movil-panel');
    await expect(page.locator('#menu-calendario')).toBeHidden();
    await expect(page.locator('#menu-movil-overlay')).toBeHidden();

    const caja = await boton.boundingBox();
    expect(caja.width).toBeGreaterThanOrEqual(44);
    expect(caja.height).toBeGreaterThanOrEqual(44);

    const desborde = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(desborde.scroll, 'Hay scroll horizontal en móvil').toBeLessThanOrEqual(desborde.client);
    expect(errores).toEqual([]);
  });

  test('Tocar la hamburguesa abre el drawer, muestra overlay y bloquea el scroll', async ({ page }) => {
    await prepararShell(page);
    const boton = page.locator('#btn-menu-movil');

    await boton.click();
    await expect(boton).toHaveAttribute('aria-expanded', 'true');
    await expect(boton).toHaveAttribute('aria-label', 'Cerrar menú');
    await expect(page.locator('#menu-movil-overlay')).toBeVisible();
    await expect(page.locator('#menu-calendario')).toBeVisible();

    const altos = await page.locator('#menu-list > li > .menu-item, #menu-list > .menu-item')
      .evaluateAll((els) => els.filter((e) => e.offsetHeight > 0).map((e) => e.getBoundingClientRect().height));
    expect(altos.length).toBeGreaterThan(0);
    expect(Math.min(...altos)).toBeGreaterThanOrEqual(40);

    const overflowBody = await page.evaluate(() => getComputedStyle(document.body).overflow);
    expect(overflowBody).toBe('hidden');
  });

  test('Tocar un padre (Calendario) despliega su submenú sin cerrar el drawer', async ({ page }) => {
    await prepararShell(page);
    await page.locator('#btn-menu-movil').click();

    await page.locator('#menu-calendario').click();
    await expect(page.locator('#submenu-calendario')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#btn-menu-movil')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#menu-calendario')).toBeVisible();
  });

  test('Tocar un ítem hoja navega y cierra el drawer', async ({ page }) => {
    await prepararShell(page);
    const boton = page.locator('#btn-menu-movil');
    await boton.click();

    await page.locator('#menu-list .menu-item[data-view="competencias"]').click();
    await expect(page.locator('#view-competencias')).toHaveClass(/active/);
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#menu-calendario')).toBeHidden();
    const overflowBody = await page.evaluate(() => getComputedStyle(document.body).overflow);
    expect(overflowBody).not.toBe('hidden');
  });

  test('Overlay y Escape cierran el drawer y devuelven el foco al botón', async ({ page }) => {
    await prepararShell(page);
    const boton = page.locator('#btn-menu-movil');

    await boton.click();
    await expect(boton).toHaveAttribute('aria-expanded', 'true');
    // Fuera del drawer (ancho máx. 320px de 393px).
    await page.locator('#menu-movil-overlay').click({ position: { x: 370, y: 400 } });
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(boton).toBeFocused();

    await boton.click();
    await expect(boton).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(boton).toBeFocused();
    await expect(page.locator('#menu-calendario')).toBeHidden();
  });

  test('Pasar a escritorio con el drawer abierto lo cierra', async ({ page }) => {
    await prepararShell(page);
    const boton = page.locator('#btn-menu-movil');

    await boton.click();
    await expect(boton).toHaveAttribute('aria-expanded', 'true');

    await page.setViewportSize({ width: 1366, height: 768 });
    await expect(boton).toBeHidden();
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    const overflowBody = await page.evaluate(() => getComputedStyle(document.body).overflow);
    expect(overflowBody).not.toBe('hidden');
    await expect(page.locator('#menu-calendario')).toBeVisible();
  });
});

test.describe('Menú lateral — escritorio sin cambios', () => {
  test.use({
    viewport: { width: 1366, height: 768 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  });

  test('Sin hamburguesa y con el aside visible a la izquierda', async ({ page }) => {
    await prepararShell(page);

    await expect(page.locator('#btn-menu-movil')).toBeHidden();
    await expect(page.locator('#menu-movil-overlay')).toBeHidden();
    await expect(page.locator('#menu-calendario')).toBeVisible();

    const aside = await page.locator('aside').boundingBox();
    expect(aside.x).toBe(0);
    expect(aside.width).toBeGreaterThan(150);
    expect(aside.width).toBeLessThan(400);
    expect(aside.height).toBeGreaterThanOrEqual(700);

    const brand = await page.locator('.brand').boundingBox();
    const user = await page.locator('.sidebar-user').boundingBox();
    expect(brand.x).toBeLessThan(aside.width);
    expect(user.x).toBeLessThan(aside.width);
    expect(user.y).toBeGreaterThan(brand.y);
  });
});
