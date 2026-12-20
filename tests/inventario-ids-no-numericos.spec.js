import { test, expect } from '@playwright/test';

// Regresión: los botones de la tabla usaban Number(id) y los ids no numéricos
// (UUID) daban NaN → "DataError: not a valid key" y el lápiz no hacía nada.
test.describe('Inventario con ids no numéricos (UUID)', () => {
  test('el lápiz abre el artículo y la categoría UUID se resuelve', async ({ page }) => {
    const errores = [];
    page.on('pageerror', (e) => errores.push(e.message));
    await page.goto('/');
    await page.waitForFunction(() => typeof window.editarArticulo === 'function' && typeof window.listarArticulos === 'function');
    await page.evaluate(() => Promise.race([window.__CDA_ARRANQUE__, new Promise((r) => setTimeout(r, 6000))]));

    const idArt = '40350371-5642-401f-8981-52196e01e458';
    const idCat = '8a1b2c3d-1111-4222-8333-444455556666';
    await page.evaluate(async ({ idArt, idCat }) => {
      window.puedeEditar = () => true;
      window.esAdmin = () => true;
      await window.guardar('categoriasInventario', { id: idCat, nombre: 'Banderas UUID', tipoBien: 'consumible', controlaTalles: false });
      await window.guardar('articulos', { id: idArt, codigo: 'uuid01', nombre: 'Artículo UUID', categoriaId: idCat, activo: true, controlaTalles: false, stockUnico: 3 });
      await window.listarArticulos();
    }, { idArt, idCat });

    const fila = page.locator('#articulos-table-body tr', { hasText: 'Artículo UUID' });
    await expect(fila).toHaveCount(1);
    await expect(fila).toContainText('Banderas UUID');

    // La vista de artículos no está activa en este arnés: se dispara el onclick real del botón.
    await fila.locator('button[title="Editar"]').evaluate((b) => b.click());
    await expect(page.locator('#modal-articulo')).toHaveClass(/active/);
    await expect(page.locator('#articulo-nombre')).toHaveValue('Artículo UUID');
    await expect(page.locator('#articulo-categoria')).toHaveValue(idCat);
    expect(errores.filter((m) => /not a valid key/i.test(m))).toEqual([]);
  });
});


