import { test, expect } from '@playwright/test';

// ============================================================
// ETAPA 3 — XSS / URLs / adjuntos / importación de backups
// ============================================================
// Cubre: urlSegura, listado de competencias (lista y tarjetas), selects de
// rendición y alojamientos, abrirArchivoAdjunto e importarTodo (validación
// previa al borrado). No usa Firebase ni credenciales. Los stubs se instalan
// dentro de page.evaluate y mueren al cerrar la página (perfil nuevo por test).
//
// No se prueban escaparHTML / escaparCeldaExcel de la exportación Excel: están
// anidadas dentro de una función de exportación y no son accesibles.

const PAYLOAD_IMG = '<img src=x onerror="window.__XSS_EJECUTADO__=true">';
const PAYLOAD_SCRIPT = '"><script>window.__XSS_EJECUTADO__=true</script>';

/** Registra errores de página y diálogos; devuelve el acumulador. */
function vigilar(page) {
  const estado = { errores: [], dialogo: false };
  page.on('pageerror', (err) => estado.errores.push(err.message));
  page.on('dialog', async (d) => { estado.dialogo = true; await d.dismiss(); });
  return estado;
}

async function abrirApp(page, funciones) {
  await page.goto('/');
  await page.waitForFunction((nombres) => nombres.every((n) => typeof window[n] === 'function'), funciones);
  await page.evaluate(() => {
    window.__XSS_EJECUTADO__ = false;
    window.currentUser = { id: 'e2e', nombre: 'E2E', rol: 'admin', permisos: null };
    window.mostrarToast = () => {};
    window.esAdmin = () => true;
    window.puedeEditar = () => true;
    document.getElementById('app-main').style.display = 'flex';
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
  });
}

function sinExcepciones(estado) {
  expect(estado.dialogo, 'Se disparó un diálogo (XSS ejecutado)').toBe(false);
  expect(estado.errores, `Excepciones JS:\n${estado.errores.join('\n')}`).toEqual([]);
}

test.describe('Etapa 3 — urlSegura', () => {
  test('a) solo admite http:, https: y mailto: absolutos', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['urlSegura']);

    const r = await page.evaluate(() => ({
      js: window.urlSegura('javascript:alert(1)'),
      data: window.urlSegura('data:text/html,x'),
      jsMixto: window.urlSegura('  JaVaScRiPt:alert(1)'),
      relativa: window.urlSegura('/ruta/relativa'),
      https: window.urlSegura('https://ejemplo.com/a?b=1'),
      mailto: window.urlSegura('mailto:a@b.com'),
      nulo: window.urlSegura(null),
      xss: window.__XSS_EJECUTADO__,
    }));

    expect(r.js).toBe('');
    expect(r.data).toBe('');
    expect(r.jsMixto).toBe('');
    expect(r.relativa).toBe('');
    expect(r.https.startsWith('https://ejemplo.com/')).toBe(true);
    expect(r.mailto.startsWith('mailto:')).toBe(true);
    expect(r.nulo).toBe('');
    expect(r.xss).toBe(false);
    sinExcepciones(estado);
  });
});

test.describe('Etapa 3 — competencias (lista y tarjetas)', () => {
  for (const modo of ['list', 'cards']) {
    test(`b) listarCompetencias en modo ${modo} escapa nombre/código y descarta javascript:`, async ({ page }) => {
      const estado = vigilar(page);
      await abrirApp(page, ['listarCompetencias']);

      await page.evaluate(async (modoVista) => {
        window.getTodos = async (store) => {
          if (store === 'competencias') {
            return [
              {
                id: 1,
                nombre: '<img src=x onerror="window.__XSS_EJECUTADO__=true">',
                codigo: '"><script>window.__XSS_EJECUTADO__=true</script>',
                documentosUrl: 'javascript:window.__XSS_EJECUTADO__=true',
                circuitoId: 1,
                categoriasIds: [1],
                fechaInicio: '2026-03-01',
                fechaFin: '2026-03-02',
              },
              {
                id: 2,
                nombre: 'Competencia legitima',
                codigo: 'COD-2',
                documentosUrl: 'https://ejemplo.com/docs',
                circuitoId: 1,
                categoriasIds: [],
                fechaInicio: '2026-04-01',
                fechaFin: '2026-04-02',
              },
            ];
          }
          if (store === 'circuitos') return [{ id: 1, nombre: '<img src=x onerror="window.__XSS_EJECUTADO__=true">', ubicacion: 'Loc' }];
          if (store === 'categorias') return [{ id: 1, nombre: '<img src=x onerror="window.__XSS_EJECUTADO__=true">' }];
          return [];
        };
        // calendarioViewMode es un `let` global de app.js (script clásico): se asigna por nombre.
        // eslint-disable-next-line no-undef
        calendarioViewMode = modoVista;
        await window.listarCompetencias();
      }, modo);

      const r = await page.evaluate(() => {
        const c = document.getElementById('calendario-list');
        const hrefs = Array.from(c.querySelectorAll('a[href]')).map((a) => a.getAttribute('href'));
        return {
          ejecutables: c.querySelectorAll('img, script').length,
          texto: c.textContent,
          hrefs,
          xss: window.__XSS_EJECUTADO__,
        };
      });

      expect(r.ejecutables, 'Se creó un nodo ejecutable').toBe(0);
      expect(r.texto).toContain('<img src=x onerror="window.__XSS_EJECUTADO__=true">');
      expect(r.texto).toContain('<script>window.__XSS_EJECUTADO__=true</script>');
      expect(r.texto).toContain('Competencia legitima');
      expect(r.hrefs.some((h) => /^\s*javascript:/i.test(h)), 'Hay un href javascript:').toBe(false);
      expect(r.hrefs.filter((h) => h.startsWith('https://ejemplo.com/docs')).length, 'Falta el enlace legítimo').toBe(1);
      expect(r.xss).toBe(false);
      sinExcepciones(estado);
    });
  }
});

test.describe('Etapa 3 — selects con valores maliciosos', () => {
  test('c1) cargarSelectoresRendicion: proveedor y competencia no crean nodos ni atributos extra', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['cargarSelectoresRendicion']);

    await page.evaluate(async () => {
      const mal = '1"><img src=x onerror="window.__XSS_EJECUTADO__=true"></option><option value="9';
      window.getTodos = async (store) => {
        if (store === 'proveedores') return [{ id: mal, nombre: '</option><img src=x onerror="window.__XSS_EJECUTADO__=true">' }];
        if (store === 'competencias') return [{ id: mal, nombre: 'Comp"><img src=x onerror="window.__XSS_EJECUTADO__=true">', staffIds: [] }];
        if (store === 'circuitos') return [{ id: mal, nombre: '</option><img src=x onerror="window.__XSS_EJECUTADO__=true">' }];
        if (store === 'conceptos') return [{ id: mal, nombre: '</option><img src=x onerror="window.__XSS_EJECUTADO__=true">' }];
        return [];
      };
      await window.cargarSelectoresRendicion();
    });

    const r = await page.evaluate(() => {
      const out = {};
      for (const id of ['detalle-proveedor', 'rendicion-competencia', 'rendicion-autodromo', 'detalle-concepto']) {
        const sel = document.getElementById(id);
        out[id] = {
          opciones: sel.options.length,
          ejecutables: sel.querySelectorAll('img, script').length,
          atributosExtra: Array.from(sel.options).some((o) => o.getAttributeNames().some((n) => n !== 'value')),
          valorMalicioso: sel.options[1] ? sel.options[1].value : null,
        };
      }
      return { out, xss: window.__XSS_EJECUTADO__ };
    });

    for (const [id, s] of Object.entries(r.out)) {
      expect(s.opciones, `${id}: debe haber solo placeholder + 1 opción`).toBe(2);
      expect(s.ejecutables, `${id}: nodos ejecutables`).toBe(0);
      expect(s.atributosExtra, `${id}: atributos extra en opciones`).toBe(false);
      expect(s.valorMalicioso, `${id}: value alterado`).toContain('<img');
    }
    expect(r.xss).toBe(false);
    sinExcepciones(estado);
  });

  test('c2) actualizarFiltrosAlojamientos: provincia/ciudad con comillas no inyectan nodos', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['actualizarFiltrosAlojamientos']);

    await page.evaluate(() => {
      // alojamientosCache es un `let` global de app.js (script clásico).
      // eslint-disable-next-line no-undef
      alojamientosCache = [{
        id: 1,
        nombre: 'Hotel',
        provincia: 'Prov" onmouseover="alert(1)</option><img src=x onerror="window.__XSS_EJECUTADO__=true">',
        ciudad: 'Ciu"></option><img src=x onerror="window.__XSS_EJECUTADO__=true">',
      }];
      window.actualizarFiltrosAlojamientos();
    });

    const r = await page.evaluate(() => {
      const prov = document.getElementById('alojamiento-filtro-provincia');
      const ciu = document.getElementById('alojamiento-filtro-ciudad');
      const info = (sel) => ({
        opciones: sel.options.length,
        ejecutables: sel.querySelectorAll('img, script').length,
        atributosExtra: Array.from(sel.options).some((o) => o.getAttributeNames().some((n) => n !== 'value')),
        valor: sel.options[1] ? sel.options[1].value : null,
        texto: sel.options[1] ? sel.options[1].textContent : null,
      });
      return { prov: info(prov), ciu: info(ciu), xss: window.__XSS_EJECUTADO__ };
    });

    for (const s of [r.prov, r.ciu]) {
      expect(s.opciones).toBe(2);
      expect(s.ejecutables).toBe(0);
      expect(s.atributosExtra).toBe(false);
      expect(s.valor).toBe(s.texto);
      expect(s.valor).toContain('<img');
    }
    expect(r.xss).toBe(false);
    sinExcepciones(estado);
  });
});

test.describe('Etapa 3 — abrirArchivoAdjunto', () => {
  async function ejecutar(page, datos) {
    return page.evaluate((archivo) => {
      const llamadas = [];
      const escrito = [];
      const toasts = [];
      window.open = (...args) => {
        llamadas.push(args);
        return { document: { write: (h) => escrito.push(h), title: '' } };
      };
      window.mostrarToast = (m, t) => toasts.push([m, t || 'success']);
      window.abrirArchivoAdjunto('doc.bin', archivo);
      return { aperturas: llamadas.length, escrito, toasts, xss: window.__XSS_EJECUTADO__ };
    }, datos);
  }

  test('d) rechaza SVG, comillas y javascript:; abre PNG válido con HTML bien formado', async ({ page }) => {
    const estado = vigilar(page);
    await abrirApp(page, ['abrirArchivoAdjunto']);

    const svg = await ejecutar(page, 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
    expect(svg.aperturas, 'SVG no debe abrir ventana').toBe(0);
    expect(svg.toasts.length).toBe(1);

    const comilla = await ejecutar(page, 'data:image/png;base64,AAAA"onload="x');
    expect(comilla.aperturas, 'Comilla en base64 no debe abrir ventana').toBe(0);

    const js = await ejecutar(page, 'javascript:alert(1)');
    expect(js.aperturas, 'javascript: no debe abrir ventana').toBe(0);

    const valido = await ejecutar(page, 'data:image/png;base64,iVBORw0KGgo=');
    expect(valido.aperturas, 'PNG válido debe abrir ventana').toBe(1);
    expect(valido.escrito.length).toBe(1);
    const html = valido.escrito[0];
    expect(html).toContain('<embed src="data:image/png;base64,iVBORw0KGgo=" ');
    expect(html).toMatch(/src="[^"]*base64,[A-Za-z0-9+/=]+"/);
    expect(html).not.toContain('onload');

    expect(valido.xss).toBe(false);
    sinExcepciones(estado);
  });
});

test.describe('Etapa 3 — importarTodo (validación previa al borrado)', () => {
  async function prepararStaff(page) {
    await abrirApp(page, ['importarTodo', 'guardar', 'getTodos', 'openDB']);
    await page.waitForFunction(() => typeof window.__CDA_MODULES__?.persistencia?.guardar === 'function');
    // Parte de un store limpio (perfil nuevo) y guarda un registro de referencia.
    const id = await page.evaluate(async () => {
      await window.guardar('staff', { nombre: 'Persona prueba', apellido: 'Test', funcion: 'Mecanico' });
      window.invalidarCache('staff');
      const lista = await window.getTodos('staff');
      return lista.length === 1 ? lista[0].id : null;
    });
    expect(id, 'No se pudo preparar el registro de staff (IndexedDB real)').not.toBeNull();
    return id;
  }

  test('e1) datos inválidos rechazan con "Backup inválido" y no borran nada', async ({ page }) => {
    const estado = vigilar(page);
    const idOriginal = await prepararStaff(page);

    const r = await page.evaluate(async () => {
      const casos = [
        { nombre: 'staff no-lista', datos: { staff: 'no-es-lista' } },
        { nombre: 'staff [1,2,3]', datos: { staff: [1, 2, 3] } },
        { nombre: 'null', datos: null },
        { nombre: 'array vacío', datos: [] },
      ];
      const resultados = [];
      for (const caso of casos) {
        let mensaje = null;
        try {
          await window.importarTodo(caso.datos);
        } catch (e) {
          mensaje = e && e.message ? e.message : String(e);
        }
        window.invalidarCache('staff');
        const staff = await window.getTodos('staff');
        resultados.push({ nombre: caso.nombre, mensaje, ids: staff.map((s) => s.id), nombres: staff.map((s) => s.nombre) });
      }
      return resultados;
    });

    for (const c of r) {
      expect(c.mensaje, `${c.nombre}: debe rechazar`).not.toBeNull();
      expect(c.mensaje.startsWith('Backup inválido'), `${c.nombre}: mensaje "${c.mensaje}"`).toBe(true);
      expect(c.ids, `${c.nombre}: el registro de staff debe seguir existiendo`).toEqual([idOriginal]);
      expect(c.nombres).toEqual(['Persona prueba']);
    }
    sinExcepciones(estado);
  });

  test('e2) backup válido reemplaza el contenido del store', async ({ page }) => {
    const estado = vigilar(page);
    await prepararStaff(page);

    const r = await page.evaluate(async () => {
      await window.importarTodo({ staff: [{ id: 999, nombre: 'Importada' }] });
      window.invalidarCache('staff');
      const staff = await window.getTodos('staff');
      return staff.map((s) => ({ id: s.id, nombre: s.nombre }));
    });

    expect(r).toEqual([{ id: 999, nombre: 'Importada' }]);
    sinExcepciones(estado);
  });
});
