import { test, expect } from '@playwright/test';

// Endurecimiento etapa 3b: firebase_config, CSP/SRI y escape en vistas de detalle.
// No requiere credenciales ni red hacia Firebase.

async function abrir(page) {
  await page.goto('/');
  await page.waitForFunction(() => typeof window.obtenerConfigFirebase === 'function');
}

test.describe('Etapa 3b — hardening', () => {
  test('una firebase_config de OTRO proyecto se descarta y no se persiste', async ({ page }) => {
    await abrir(page);
    const r = await page.evaluate(() => {
      window.__CDA_FIREBASE_CONFIG__ = { apiKey: 'AIzaPropia', projectId: 'proyecto-propio', authDomain: 'proyecto-propio.firebaseapp.com' };
      localStorage.setItem('firebase_config', JSON.stringify({ apiKey: 'AIzaAjena', projectId: 'proyecto-ajeno', authDomain: 'proyecto-ajeno.firebaseapp.com' }));
      const cfg = window.obtenerConfigFirebase();
      return { projectId: cfg.projectId, guardada: JSON.parse(localStorage.getItem('firebase_config') || '{}').projectId };
    });
    expect(r.projectId).toBe('proyecto-propio');
    expect(r.guardada).not.toBe('proyecto-ajeno');
  });

  test('guardarYConectarFirebase rechaza un projectId distinto al de la app', async ({ page }) => {
    await abrir(page);
    await page.waitForFunction(() => typeof window.guardarYConectarFirebase === 'function');
    const r = await page.evaluate(() => {
      window.__CDA_FIREBASE_CONFIG__ = { apiKey: 'AIzaPropia', projectId: 'proyecto-propio' };
      localStorage.removeItem('firebase_config');
      document.body.insertAdjacentHTML('beforeend',
        '<textarea id="firebase-config-text"></textarea><div id="firebase-status-message"></div>' +
        '<button id="btn-conectar-firebase"></button><button id="btn-migrar-firebase"></button><button id="btn-desconectar-firebase"></button>');
      document.getElementById('firebase-config-text').value = JSON.stringify({ apiKey: 'x', projectId: 'proyecto-ajeno' });
      window.guardarYConectarFirebase();
      return { guardada: localStorage.getItem('firebase_config'), msg: document.getElementById('firebase-status-message').textContent };
    });
    expect(r.guardada).toBeNull();
    expect(r.msg).toContain('projectId');
  });

  test('index.html trae CSP y SRI en los scripts/estilos de CDN', async ({ page }) => {
    await abrir(page);
    const r = await page.evaluate(() => ({
      csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '',
      externos: [...document.querySelectorAll('script[src^="https://"], link[rel="stylesheet"][href*="cdnjs"]')]
        .map(e => ({ url: e.src || e.href, integrity: e.integrity })),
    }));
    expect(r.csp).toContain("object-src 'none'");
    expect(r.csp).toContain("base-uri 'self'");
    // XLSX ya no es estático: se inyecta bajo demanda (ver el test de abajo). Quedan Chart.js y Font Awesome.
    expect(r.externos.length).toBeGreaterThanOrEqual(2);
    for (const e of r.externos) expect(e.integrity, `Sin SRI: ${e.url}`).toMatch(/^sha384-/);
    // Chart.js ya no flota a "latest".
    expect(r.externos.some(e => /chart\.js@\d+\.\d+\.\d+/.test(e.url))).toBe(true);
  });

  test('Chart.js y XLSX cargan con el SRI (no quedan bloqueados)', async ({ page }) => {
    await abrir(page);
    await page.waitForFunction(() => typeof window.Chart !== 'undefined', null, { timeout: 15000 });
    // XLSX se carga bajo demanda: no está al inicio y, tras cargarXLSX(), el script inyectado lleva SRI.
    expect(await page.evaluate(() => typeof window.XLSX)).toBe('undefined');
    await page.waitForFunction(() => typeof window.cargarXLSX === 'function');
    const r = await page.evaluate(async () => {
      await window.cargarXLSX();
      const s = document.querySelector('script[src*="xlsx"]');
      return { xlsx: typeof window.XLSX, integrity: s ? s.integrity : '', crossOrigin: s ? s.crossOrigin : '' };
    });
    expect(r.xlsx).toBe('object');
    expect(r.integrity).toMatch(/^sha384-/);
    expect(r.crossOrigin).toBe('anonymous');
  });
});
