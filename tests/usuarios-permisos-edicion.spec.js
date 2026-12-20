import { test, expect } from '@playwright/test';

// Regresión: al editar un usuario ya creado, destildar por completo un módulo
// (p. ej. 'designaciones-personal') no se persistía: recolectarPermisosDelModal()
// omitía el módulo y normalizarPermisos() lo reponía desde el preset del rol.

async function abrirMatrizEditor(page) {
  await page.goto('/');
  await page.waitForFunction(() => typeof window.__CDA_MODULES__?.vistas?.renderizarMenuLateral === 'function');
  await page.evaluate(() => {
    window.mostrarToast = () => {};
    // Matriz del modal de usuario con rol 'editor', sin red ni datos reales.
    poblarSelectorRoles('editor');
    renderizarMatrizPermisos({});
  });
}

/** Cambia un checkbox de la matriz y dispara 'change' como lo haría el usuario. */
async function fijarCheck(page, modulo, funcion, valor) {
  await page.evaluate(({ modulo, funcion, valor }) => {
    const cb = document.querySelector(
      `#usuario-permisos-container input[data-modulo="${modulo}"][data-funcion="${funcion}"]`
    );
    cb.checked = valor;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  }, { modulo, funcion, valor });
}

const permisosNormalizados = (page) =>
  page.evaluate(() => normalizarPermisos('editor', recolectarPermisosDelModal()));

test.describe('Edición de permisos de usuarios existentes', () => {
  test('destildar un módulo por completo lo deja en false aunque el preset del rol lo active', async ({ page }) => {
    await abrirMatrizEditor(page);

    await fijarCheck(page, 'designaciones-personal', 'ver', true);
    await fijarCheck(page, 'dashboard', 'ver', true);
    await fijarCheck(page, 'competencias', 'ver', true);

    // Destildar designaciones-personal y competencias; dashboard queda tildado.
    await fijarCheck(page, 'designaciones-personal', 'ver', false);
    await fijarCheck(page, 'competencias', 'ver', false);

    const permisos = await permisosNormalizados(page);

    const designaciones = permisos['designaciones-personal'];
    expect(Object.keys(designaciones).length).toBeGreaterThan(0);
    for (const valor of Object.values(designaciones)) expect(valor).toBe(false);

    expect(permisos.dashboard.ver).toBe(true);

    for (const valor of Object.values(permisos.competencias)) expect(valor).toBe(false);
  });

  test('designaciones-personal tildado conserva ver:true', async ({ page }) => {
    await abrirMatrizEditor(page);

    await fijarCheck(page, 'designaciones-personal', 'ver', true);
    await fijarCheck(page, 'dashboard', 'ver', true);

    const permisos = await permisosNormalizados(page);
    expect(permisos['designaciones-personal'].ver).toBe(true);
    expect(permisos.dashboard.ver).toBe(true);
  });
});
