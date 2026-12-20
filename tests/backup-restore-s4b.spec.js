import { test, expect } from '@playwright/test';

// ============================================================
// ETAPA 4B — Backup completo, restore atómico, padrón seguro
// ============================================================
// Sin red ni credenciales. Cada test corre en un perfil nuevo (IndexedDB limpia).

async function abrirApp(page) {
  await page.goto('/');
  await page.waitForFunction(() =>
    ['importarTodo', 'exportarDatos', 'importarDatos', 'openDB', 'getTodos', 'importarPadronLotes']
      .every((n) => typeof window[n] === 'function'));
  // Esperar el arranque (sync inicial → datos por defecto → migraciones): sin esto el test
  // compite con la siembra de categorías por defecto de la app.
  // (con tope de 4 s: sin sesión ni runtime inerte el sync inicial contra Firestore real puede demorar)
  await page.evaluate(() => Promise.race([window.__CDA_ARRANQUE__, new Promise((r) => setTimeout(r, 4000))]));
  await page.evaluate(() => {
    window.currentUser = { id: 'e2e', nombre: 'E2E', rol: 'admin', permisos: null };
    window.__toasts = [];
    window.mostrarToast = (m, t) => { window.__toasts.push({ m, t }); };
    window.esAdmin = () => true;
    window.puedeEditar = () => true;
    // Helpers de acceso crudo a IndexedDB (evitan validaciones/sync de guardar()).
    window.__putRaw = async (store, item) => {
      const db = await window.openDB();
      await new Promise((res, rej) => {
        const tx = db.transaction([store], 'readwrite');
        tx.objectStore(store).put(item);
        tx.oncomplete = res;
        tx.onerror = () => rej(tx.error);
        tx.onabort = () => rej(tx.error);
      });
    };
    window.__leerRaw = async (store) => {
      const db = await window.openDB();
      return new Promise((res, rej) => {
        const req = db.transaction([store], 'readonly').objectStore(store).getAll();
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
    };
  });
}

test.describe('Etapa 4B — exportarDatos', () => {
  test('incluye pilotos/alojamientos/inscripciones/configuracionGlobal, excluye usuarios y trae __meta', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      await window.__putRaw('pilotos', { id: 'p1', dni: '1', nombre: 'A' });
      await window.__putRaw('alojamientos', { id: 1, nombre: 'Hotel' });
      await window.__putRaw('inscripciones', { id: 'i1', piloto: 'x' });
      await window.__putRaw('configuracionGlobal', { id: 1, clave: 'v' });
      await window.__putRaw('usuarios', { id: 77, nombre: 'zz', passwordHash: 'SECRETO_HASH' });

      let href = null;
      const clickOriginal = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { href = this.getAttribute('href'); };
      try { await window.exportarDatos(); } finally { HTMLAnchorElement.prototype.click = clickOriginal; }
      if (!href) return { href: null, toasts: window.__toasts };
      const texto = decodeURIComponent(href.replace('data:text/json;charset=utf-8,', ''));
      const json = JSON.parse(texto);
      return {
        claves: Object.keys(json),
        pilotos: json.pilotos, alojamientos: json.alojamientos,
        inscripciones: json.inscripciones, config: json.configuracionGlobal,
        meta: json.__meta, contieneHash: texto.includes('SECRETO_HASH'),
      };
    });

    expect(r.claves, 'no se generó el archivo: ' + JSON.stringify(r.toasts)).toBeTruthy();
    expect(r.claves).toContain('pilotos');
    expect(r.claves).toContain('alojamientos');
    expect(r.claves).toContain('inscripciones');
    expect(r.claves).toContain('configuracionGlobal');
    expect(r.claves).toContain('tiposMovimiento');
    expect(r.claves).not.toContain('usuarios');
    expect(r.contieneHash).toBe(false);
    expect(r.pilotos.map((p) => p.id)).toContain('p1');
    expect(r.meta.version).toBe(1);
    expect(r.meta.stores).not.toContain('usuarios');
    expect(r.meta.conteos.pilotos).toBe(r.pilotos.length);
    expect(typeof r.meta.generado).toBe('string');
  });

  test('aborta con toast de error (sin archivo) si falla la lectura de un store', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      const real = await window.openDB();
      window.openDB = async () => ({
        objectStoreNames: real.objectStoreNames,
        transaction: (n, m) => {
          if (n[0] === 'pilotos') throw new Error('fallo simulado');
          return real.transaction(n, m);
        },
      });
      let clicks = 0;
      const clickOriginal = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { clicks++; };
      try { await window.exportarDatos(); } finally { HTMLAnchorElement.prototype.click = clickOriginal; }
      return { clicks, toasts: window.__toasts };
    });
    expect(r.clicks).toBe(0);
    const err = r.toasts.find((t) => t.t === 'error');
    expect(err, 'debe mostrarse un toast de error').toBeTruthy();
    expect(err.m).toContain('pilotos');
  });
});

test.describe('Etapa 4B — importarTodo atómico', () => {
  test('un store inválido en el medio NO modifica ningún store', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      await window.__putRaw('staff', { id: 1, nombre: 'Original' });
      await window.__putRaw('categorias', { id: 1, nombre: 'CatOriginal' });
      const antes = {
        staff: await window.__leerRaw('staff'),
        categorias: await window.__leerRaw('categorias'),
        inscripciones: await window.__leerRaw('inscripciones'),
      };
      let mensaje = null;
      try {
        await window.importarTodo({
          staff: [{ id: 5, nombre: 'Nuevo' }],
          // 'inscripciones' usa keyPath sin autoIncrement: un registro sin id falla en put()
          inscripciones: [{ sinId: true }],
          categorias: [{ id: 9, nombre: 'CatNueva' }],
        });
      } catch (e) { mensaje = e.message; }
      return {
        mensaje,
        antes,
        staff: await window.__leerRaw('staff'),
        categorias: await window.__leerRaw('categorias'),
        inscripciones: await window.__leerRaw('inscripciones'),
      };
    });
    expect(r.mensaje).not.toBeNull();
    expect(r.mensaje.startsWith('No se pudo restaurar; no se modificó nada')).toBe(true);
    // Lo sembrado por el test sigue ahí y NADA cambió respecto del estado previo al import
    // (puede haber categorías por defecto sembradas por la app al arrancar).
    expect(r.staff.map((s) => s.nombre)).toEqual(['Original']);
    expect(r.categorias.map((s) => s.nombre)).toContain('CatOriginal');
    expect(r.categorias.map((s) => s.nombre)).not.toContain('CatNueva');
    expect(r.staff).toEqual(r.antes.staff);
    expect(r.categorias).toEqual(r.antes.categorias);
    expect(r.inscripciones).toEqual(r.antes.inscripciones);
    expect(r.inscripciones).toEqual([]);
  });

  test('restore válido reemplaza todos los stores presentes, ignora __meta, usuarios y desconocidos', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async () => {
      await window.__putRaw('staff', { id: 1, nombre: 'Viejo' });
      await window.__putRaw('pilotos', { id: 'viejo', dni: '0' });
      await window.__putRaw('usuarios', { id: 55, nombre: 'real', passwordHash: 'h' });
      await window.importarTodo({
        __meta: { version: 1, stores: ['staff'] },
        staff: [{ id: 2, nombre: 'Nuevo' }],
        pilotos: [{ id: 'n1', dni: '1' }, { id: 'n2', dni: '2' }],
        inscripciones: [{ id: 'i1', x: 1 }],
        configuracionGlobal: [{ id: 1, clave: 'v' }],
        usuarios: [{ id: 99, nombre: 'intruso', passwordHash: 'x' }],
        storeInventado: [{ id: 1 }],
      });
      const usuarios = await window.__leerRaw('usuarios');
      return {
        staff: (await window.__leerRaw('staff')).map((s) => s.nombre),
        pilotos: (await window.__leerRaw('pilotos')).map((p) => p.id).sort(),
        inscripciones: (await window.__leerRaw('inscripciones')).length,
        config: (await window.__leerRaw('configuracionGlobal')).length,
        usuarios: usuarios.map((u) => u.nombre),
      };
    });
    expect(r.staff).toEqual(['Nuevo']);
    expect(r.pilotos).toEqual(['n1', 'n2']);
    expect(r.inscripciones).toBe(1);
    expect(r.config).toBe(1);
    expect(r.usuarios).toContain('real');
    expect(r.usuarios).not.toContain('intruso');
  });
});

test.describe('Etapa 4B — mensajes de importarDatos', () => {
  test('distingue JSON inválido, backup inválido y fallo de restore; el confirm aclara el alcance', async ({ page }) => {
    const dialogos = [];
    page.on('dialog', async (d) => { dialogos.push({ tipo: d.type(), msg: d.message() }); await d.accept(); });
    await abrirApp(page);

    const importar = (contenido) => page.evaluate(async (texto) => {
      const file = new File([texto], 'b.json', { type: 'application/json' });
      await window.importarDatos({ target: { files: [file], value: 'x' } });
    }, contenido);

    await importar('{esto no es json');
    await expect.poll(() => dialogos.filter((d) => d.tipo === 'alert').length).toBe(1);
    expect(dialogos[0].msg).toContain('JSON válido');

    await importar(JSON.stringify({ staff: 'no-es-lista' }));
    await expect.poll(() => dialogos.filter((d) => d.tipo === 'alert').length).toBe(2);
    const alerta2 = dialogos.filter((d) => d.tipo === 'alert')[1];
    expect(alerta2.msg.startsWith('Backup inválido')).toBe(true);

    await importar(JSON.stringify({ staff: [{ id: 1, nombre: 'x' }], inscripciones: [{ sinId: true }] }));
    await expect.poll(() => dialogos.filter((d) => d.tipo === 'alert').length).toBe(3);
    const alerta3 = dialogos.filter((d) => d.tipo === 'alert')[2];
    expect(alerta3.msg).toContain('No se pudo restaurar; no se modificó nada');

    const confirms = dialogos.filter((d) => d.tipo === 'confirm');
    expect(confirms.length).toBeGreaterThan(0);
    for (const c of confirms) expect(c.msg).toContain('reemplaza los datos de ESTE equipo');
  });
});

test.describe('Etapa 4B — importarPadronLotes (orden seguro)', () => {
  const registros = [
    { dni: '1', documento: '1', nombre: 'ANA', apellido: 'UNO', categoria: 'A' },
    { dni: '2', documento: '2', nombre: 'BETO', apellido: 'DOS', categoria: 'B' },
  ];

  test('sin Firebase: reemplazo solo local', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async (regs) => {
      window.__CDA_FIREBASE_RUNTIME__ = null;
      await window.__putRaw('pilotos', { id: 'viejo', dni: '9', nombre: 'VIEJO' });
      const enNube = await window.importarPadronLotes(regs, null);
      return { enNube, pilotos: (await window.__leerRaw('pilotos')).map((p) => p.dni).sort() };
    }, registros);
    expect(r.enNube).toBe(false);
    expect(r.pilotos).toEqual(['1', '2']);
  });

  test('con Firebase simulado que falla la subida: no se toca el IDB local', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async (regs) => {
      await window.__putRaw('pilotos', { id: 'viejo', dni: '9', nombre: 'VIEJO' });
      window.__CDA_FIREBASE_RUNTIME__ = { useFirebase: true, dbFirebase: {}, auth: { currentUser: { uid: 'u' } } };
      window.__CDA_MODULES__.persistencia.sincronizarPilotosConFirestore = async () => { throw new Error('sin red'); };
      let mensaje = null;
      try { await window.importarPadronLotes(regs, null); } catch (e) { mensaje = e.message; }
      return { mensaje, pilotos: (await window.__leerRaw('pilotos')).map((p) => p.dni) };
    }, registros);
    expect(r.mensaje).toContain('no se modificó nada');
    expect(r.pilotos).toEqual(['9']);
  });

  test('con Firebase simulado que sube bien: reemplaza local y devuelve true', async ({ page }) => {
    await abrirApp(page);
    const r = await page.evaluate(async (regs) => {
      await window.__putRaw('pilotos', { id: 'viejo', dni: '9', nombre: 'VIEJO' });
      window.__CDA_FIREBASE_RUNTIME__ = { useFirebase: true, dbFirebase: {}, auth: { currentUser: { uid: 'u' } } };
      let subidos = 0;
      window.__CDA_MODULES__.persistencia.sincronizarPilotosConFirestore = async (lista) => { subidos = lista.length; return true; };
      const enNube = await window.importarPadronLotes(regs, null);
      return { enNube, subidos, pilotos: (await window.__leerRaw('pilotos')).map((p) => p.dni).sort() };
    }, registros);
    expect(r.enNube).toBe(true);
    expect(r.subidos).toBe(2);
    expect(r.pilotos).toEqual(['1', '2']);
  });
});
