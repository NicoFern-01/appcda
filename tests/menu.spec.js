import { test, expect } from '@playwright/test';

// ============================================================
// MENÚ LATERAL — alternancia de submenús (regresión)
// ============================================================
// Bug cubierto: al hacer clic en un menú PADRE, el submenú se cerraba y
// `switchView(vistaPadre)` lo volvía a abrir de inmediato, dejando el grupo
// (p. ej. "Personal") imposible de contraer, a diferencia de los demás.
//
// No requiere credenciales ni red: el menú se renderiza con un usuario admin
// de prueba y las cargas de datos de cada vista se neutralizan con stubs.
const GRUPOS = [
  { padre: 'menu-calendario', submenu: 'submenu-calendario', vista: 'calendario' },
  { padre: 'menu-gastos',     submenu: 'submenu-gastos',     vista: 'gastos' },
  { padre: 'menu-personal',   submenu: 'submenu-personal',   vista: 'staff' },
  { padre: 'menu-pilotos',    submenu: 'submenu-pilotos',    vista: 'pilotos' },
  { padre: 'menu-inventario', submenu: 'submenu-inventario', vista: 'inventario' },
];

// Cargadores que `cargarDatosVista` invoca al navegar (evitan IndexedDB/red).
// EXCEPCIONES que se dejan REALES a propósito:
//   - `listarPilotos`: valida importación real del padrón.
//   - `renderDashboardPilotos`: valida el render real del dashboard
//     (KPIs en 0 + placeholder de categorías con IndexedDB vacía).
const CARGADORES = [
  'renderDashboard', 'cargarYParsearCalendario', 'cargarDesignacionesPersonal', 'listarCompetencias', 'listarGastos',
  'listarRendiciones', 'cargarPersonalCompetencia', 'renderDashboardInventario',
  'listarArticulos', 'listarMovimientosInventario', 'listarCategoriasInventario',
  'listarEntregas', 'listarStaff', 'listarEstadisticasPersonal', 'listarPilotos',
  'listarAlojamientos', 'listarCategoriasCircuitos', 'listarConfiguraciones',
];

/** Carga la app, muestra el shell y pinta el menú con un admin de prueba. */
async function prepararMenu(page) {
  const erroresPagina = [];
  page.on('pageerror', (err) => erroresPagina.push(err.message));

  await page.goto('/');
  await page.waitForFunction(() => typeof window.__CDA_MODULES__?.vistas?.renderizarMenuLateral === 'function');

  await page.evaluate((cargadores) => {
    cargadores.forEach((fn) => { window[fn] = async () => {}; });
    window.mostrarToast = () => {};

    document.getElementById('app-main').style.display = 'flex';
    // La pantalla de login queda encima y intercepta los clics: se oculta
    // (la app real la elimina al autenticarse).
    const login = document.getElementById('login-screen');
    if (login) login.style.display = 'none';
    const usuario = { id: 'e2e-menu', nombre: 'E2E', rol: 'admin', permisos: null };
    window.currentUser = usuario;
    window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
  }, CARGADORES);

  return erroresPagina;
}

test.describe('Menú lateral — submenús desplegables', () => {
  test('Los grupos desplegables se expanden y vuelven a contraer con el clic en el padre', async ({ page }) => {
    const erroresPagina = await prepararMenu(page);

    for (const grupo of GRUPOS) {
      const padre = page.locator(`#${grupo.padre}`);
      const submenu = page.locator(`#${grupo.submenu}`);

      await expect(padre, `Falta el padre #${grupo.padre}`).toHaveCount(1);
      await expect(submenu, `Falta el submenú #${grupo.submenu}`).toHaveCount(1);

      // Estado inicial: contraído.
      await expect(submenu, `#${grupo.submenu} debería iniciar contraído`).toHaveClass(/collapsed/);

      // 1) Clic => expande y navega a la vista padre.
      await padre.click();
      await expect(submenu, `#${grupo.submenu} no se expandió`).not.toHaveClass(/collapsed/);
      await expect(padre).toHaveClass(/expanded/);
      await expect(page.locator(`#view-${grupo.vista}`)).toHaveClass(/active/);

      // 2) Segundo clic => CONTRAE (aquí fallaba "Personal").
      await padre.click();
      await expect(submenu, `#${grupo.submenu} no se pudo contraer`).toHaveClass(/collapsed/);
      await expect(padre).not.toHaveClass(/expanded/);

      // 3) Y vuelve a expandirse.
      await padre.click();
      await expect(submenu, `#${grupo.submenu} no volvió a expandirse`).not.toHaveClass(/collapsed/);
    }

    expect(erroresPagina, `Excepciones JS:\n${erroresPagina.join('\n')}`).toEqual([]);
  });

  test('Designación de Personal se abre desde el submenú de Calendario', async ({ page }) => {
    await prepararMenu(page);

    await page.locator('#menu-calendario').click();
    await page.locator('.submenu-item[data-view="designaciones-personal"]').click();

    await expect(page.locator('#submenu-calendario')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#menu-calendario')).toHaveClass(/expanded/);
    await expect(page.locator('#view-designaciones-personal')).toHaveClass(/active/);
    await expect(page.locator('.submenu-item[data-view="designaciones-personal"]')).toHaveClass(/active/);
  });

  test('Navegar a una vista HIJA sí abre su submenú y la marca activa', async ({ page }) => {
    await prepararMenu(page);

    // La vista hija de "Personal" debe abrir su submenú al activarse.
    await page.evaluate(() => window.__CDA_MODULES__.vistas.switchView('estadisticas-personal'));

    await expect(page.locator('#submenu-personal')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#menu-personal')).toHaveClass(/expanded/);
    await expect(page.locator('#view-estadisticas-personal')).toHaveClass(/active/);
    await expect(page.locator('.submenu-item[data-view="estadisticas-personal"]')).toHaveClass(/active/);

    // Contraer el padre desde el submenú abierto también debe funcionar.
    await page.locator('#menu-personal').click();
    await expect(page.locator('#submenu-personal')).toHaveClass(/collapsed/);
  });

  test('El grupo "Pilotos" queda debajo de "Personal" y abre el dashboard del módulo', async ({ page }) => {
    await prepararMenu(page);

    // 1) Orden físico exacto del menú (según `orden` de CATALOGO_MODULOS).
    //    Los grupos son un <li> sin id: el id (menu-*) vive en su <div> hijo.
    const secuencia = await page.locator('#menu-list').evaluate((el) =>
      [...el.children].map((c) => {
        const item = c.matches('.menu-item') ? c : c.querySelector('.menu-item');
        return item?.id || `view:${item?.dataset?.view}`;
      })
    );
    expect(secuencia).toEqual([
      'view:dashboard', 'menu-calendario', 'view:competencias',
      'menu-gastos', 'menu-inventario', 'menu-personal',
      'menu-pilotos',                      // ← nuevo, justo debajo de Personal
      'view:alojamiento', 'view:categorias-circuitos', 'view:configuracion',
    ]);

    // 2) Icono y chevron: mismo markup que los demás grupos desplegables.
    const icono = page.locator('#menu-pilotos > i').first();
    await expect(icono).toHaveClass(/fa-id-card/);
    await expect(page.locator('#menu-pilotos .submenu-chevron')).toHaveCount(1);

    // 3) Clic en el padre: expande el submenú y activa la vista padre.
    await page.locator('#menu-pilotos').click();
    await expect(page.locator('#submenu-pilotos')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#view-pilotos')).toHaveClass(/active/);

    // 3b) La vista padre ya NO es un placeholder: es el dashboard del módulo.
    //     Grilla = .stats-grid (fila 1) + .charts-grid (fila 2), las mismas
    //     clases del Dashboard General.
    await expect(page.locator('#view-pilotos .page-title')).toHaveText('Control de Pilotos');
    await expect(page.locator('#view-pilotos')).not.toContainText('Módulo en construcción');
    // Dos .charts-grid: (1) distribución + sancionados, (2) pie de atajos.
    await expect(page.locator('#view-pilotos .stats-grid')).toHaveCount(1);
    await expect(page.locator('#view-pilotos .charts-grid')).toHaveCount(2);
    await expect(page.locator('#pilotos-categorias-card')).toHaveCount(1);

    // Ítem 1 (total de pilotos) e Ítem 4 (consulta ACTC).
    await expect(page.locator('#pilotos-kpi-total')).toHaveText(/^[\d.]+$/);
    await expect(page.locator('#pilotos-kpi-actc')).toHaveCount(0);
    await expect(page.locator('#view-pilotos .stat-card-auditoria')).toHaveCount(1);

    // Ítem 2 (distribución por categoría): sin datos muestra el placeholder
    // elegante, nunca un cuadro vacío.
    const cats = page.locator('#pilotos-categorias-body');
    await expect(cats).toHaveCount(1);
    await expect(cats).toHaveText(/Sin pilotos cargados|Cargando/);

    // Ítem 3 (pilotos sancionados): mini-tabla de 4 columnas.
    const colsSanc = await page.locator('#pilotos-sancionados-card thead th').allTextContents();
    expect(colsSanc.map((t) => t.trim())).toEqual(['Nombre y Apellido', 'Categoría', 'Sanción / Motivo', 'Vencimiento']);
    await expect(page.locator('#pilotos-sancionados-body')).toHaveCount(1);

    // 4) El hijo "Listado de Pilotos" navega a la vista con su formulario y tabla.
    await page.locator('.submenu-item[data-view="listado-pilotos"]').click();
    await expect(page.locator('#view-listado-pilotos')).toHaveClass(/active/);
    await expect(page.locator('#view-listado-pilotos .page-title')).toHaveText('Listado de Pilotos');
    await expect(page.locator('.submenu-item[data-view="listado-pilotos"]')).toHaveClass(/active/);
    // Formulario de alta manual: 4 inputs + botón "Agregar Piloto".
    for (const id of ['piloto-nombre', 'piloto-apellido', 'piloto-dni', 'piloto-categoria']) {
      await expect(page.locator(`#${id}`), `Falta el campo #${id}`).toHaveCount(1);
    }
    const licenciaGrupo = page.locator('#piloto-licencia-grupo');
    await expect(licenciaGrupo).toHaveCount(1);
    await expect(page.locator('#piloto-licencia')).toHaveCount(0);
    await expect(licenciaGrupo.locator('input[type="checkbox"]')).toHaveCount(3);
    await expect(licenciaGrupo.locator('input[type="checkbox"]').nth(0)).toHaveAttribute('value', 'Piloto');
    await expect(licenciaGrupo.locator('input[type="checkbox"]').nth(1)).toHaveAttribute('value', 'Navegante');
    await expect(licenciaGrupo.locator('input[type="checkbox"]').nth(2)).toHaveAttribute('value', 'Concurrente');
    await expect(licenciaGrupo.locator('xpath=..').locator(':scope > label')).toHaveText('Licencia');
    await expect(page.locator('#piloto-btn-guardar')).toContainText('Agregar Piloto');
    // Tabla inferior: columnas Nombre y Apellido / DNI / Categoría / Tipo de Licencia / Licencia / Importe / Acciones.
    const columnas = await page.locator('#view-listado-pilotos thead th').allTextContents();
    expect(columnas.map((t) => t.trim())).toEqual(['Nombre y Apellido', 'DNI', 'Categoría', 'Tipo de Licencia', 'Licencia', 'Importe', 'Acciones']);
    await expect(page.locator('#pilotos-table-body')).toHaveCount(1);

    // 5) El grupo también se puede contraer (misma regla que los demás).
    await page.locator('#menu-pilotos').click();
    await expect(page.locator('#submenu-pilotos')).toHaveClass(/collapsed/);
  });

  test('El menú principal dibuja cada ítem en una sola fila y no queda cortado', async ({ page }) => {
    await prepararMenu(page);

    // 1) Cada ítem de NIVEL 1 se renderiza en un único renglón (1 line box):
    //    antes, etiquetas largas ("Categorías y Circuitos") se partían en dos.
    const renglones = await page.locator('#menu-list .menu-item:not(.submenu-item) > span').evaluateAll(
      (spans) => spans.map((s) => s.getClientRects().length)
    );
    expect(renglones.length).toBeGreaterThan(0);
    expect(Math.max(...renglones), 'Algún ítem del menú principal ocupa más de un renglón').toBe(1);

    // 2) Con el menú COLAPSADO (estado inicial) ningún ítem de nivel 1 queda cortado.
    const colapsado = await page.evaluate(() => {
      const items = [...document.querySelectorAll('#menu-list > li > .menu-item, #menu-list > .menu-item')]
        .filter((el) => el.offsetHeight > 0);
      const ultimo = items[items.length - 1];
      return {
        items: items.length,
        fondo: Math.round(ultimo.getBoundingClientRect().bottom),
        ventana: window.innerHeight,
      };
    });
    expect(colapsado.fondo, `El último ítem del menú (${colapsado.fondo}px) supera la ventana (${colapsado.ventana}px)`).toBeLessThanOrEqual(colapsado.ventana);

    // 3) Al desplegar TODOS los grupos el contenido puede pasar de la ventana,
    //    pero el sidebar debe hacer SCROLL en lugar de recortar los ítems.
    for (const grupo of GRUPOS) {
      await page.locator(`#${grupo.padre}`).click();
      await expect(page.locator(`#${grupo.submenu}`)).not.toHaveClass(/collapsed/);
    }

    const listado = await page.locator('#menu-list').evaluate((el) => ({
      overflowY: getComputedStyle(el).overflowY,
      scrollable: el.scrollHeight > el.clientHeight,
      puedoBajar: el.scrollHeight - el.clientHeight,
    }));
    if (listado.scrollable) {
      expect(['auto', 'scroll'], 'El menú recorta su contenido en vez de hacer scroll').toContain(listado.overflowY);
    }

    // Los ítems de nivel 1 siguen en una sola fila aun con todo desplegado.
    const renglonesAbiertos = await page.locator('#menu-list .menu-item:not(.submenu-item) > span').evaluateAll(
      (spans) => spans.map((s) => s.getClientRects().length)
    );
    expect(Math.max(...renglonesAbiertos)).toBe(1);
  });

  test('Pilotos > Penalidades: submenú, planilla y alta de registro con enlace externo', async ({ page }) => {
    const erroresPagina = [];
    page.on('pageerror', (err) => erroresPagina.push(err.message));
    await prepararMenu(page);

    // 1) El submenú de Pilotos tiene CINCO hijos (Funcion control AAV es el último).
    const items = await page.locator('#submenu-pilotos .submenu-item').allTextContents();
    expect(items).toEqual(['Listado de Pilotos', 'Penalidades', 'Autorizaciones', 'Inscripciones', 'Funcion control AAV']);

    // 2) Navegación a la vista y campos esperados de la planilla.
    await page.locator('#menu-pilotos').click();
    await page.locator('.submenu-item[data-view="penalidades"]').click();
    await expect(page.locator('#view-penalidades')).toHaveClass(/active/);
    await expect(page.locator('#view-penalidades .page-title')).toHaveText('Penalidades');

    const campos = [
      'penalidad-nombre', 'penalidad-apellido', 'penalidad-dni', 'penalidad-auto',
      'penalidad-categoria', 'penalidad-sancion', 'penalidad-motivo',
      'penalidad-fecha-inicio', 'penalidad-fecha-fin', 'penalidad-enlace',
    ];
    for (const id of campos) {
      await expect(page.locator(`#${id}`), `Falta el campo #${id}`).toHaveCount(1);
    }
    // Sanción: input de TEXTO LIBRE con datalist (ya no es un <select> cerrado).
    await expect(page.locator('#penalidad-sancion')).toHaveAttribute('list', 'tipos-sancion');
    await expect(page.locator('#tipos-sancion option')).not.toHaveCount(0);
    // El adjuntar de PDFs fue reemplazado por un enlace externo (patrón Autorizaciones).
    await expect(page.locator('#penalidad-enlace')).toHaveAttribute('inputmode', 'url');

    // Layout: los 8 campos básicos deben caber en UN solo renglón.
    const tops = await page.evaluate(() => {
      const ids = [
        'penalidad-nombre', 'penalidad-apellido', 'penalidad-dni', 'penalidad-auto',
        'penalidad-categoria', 'penalidad-sancion', 'penalidad-fecha-inicio', 'penalidad-fecha-fin',
      ];
      return ids.map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top));
    });
    expect(new Set(tops).size, `Los campos no quedaron en un solo renglón (tops: ${tops.join(', ')})`).toBe(1);

    // 3) Ruedita: gestión del catálogo de tipos de sanción (alta).
    await page.locator('#form-penalidad .gear-btn').click();
    await expect(page.locator('#subModalTiposSancion')).toHaveClass(/active/);
    await page.fill('#nuevo-tipo-sancion', 'Prueba de tipo X');
    await page.locator('#form-nuevo-tipo-sancion button[type="submit"]').click();
    await expect(page.locator('#lista-tipos-sancion')).toContainText('Prueba de tipo X');
    await expect(page.locator('#tipos-sancion option[value="Prueba de tipo X"]')).toHaveCount(1);

    // 3b) Edición (mismo camino que siguen los tipos por defecto del catálogo).
    await page.locator('#lista-tipos-sancion > div', { hasText: 'Prueba de tipo X' })
      .locator('button[title="Editar tipo"]').click();
    await expect(page.locator('#nuevo-tipo-sancion')).toHaveValue('Prueba de tipo X');
    await expect(page.locator('#nuevo-tipo-sancion-cancel')).toBeVisible();
    await page.fill('#nuevo-tipo-sancion', 'Prueba de tipo X renombrado');
    await page.locator('#form-nuevo-tipo-sancion button[type="submit"]').click();
    await expect(page.locator('#lista-tipos-sancion')).toContainText('Prueba de tipo X renombrado');
    await expect(page.locator('#tipos-sancion option[value="Prueba de tipo X renombrado"]')).toHaveCount(1);

    // 3c) Los tipos POR DEFECTO (seed V14) también vienen con Editar y Eliminar.
    const opciones = await page.locator('#tipos-sancion option').allTextContents();
    if (opciones.includes('Advertencia')) {
      const filaPorDefecto = page.locator('#lista-tipos-sancion > div', { hasText: 'Advertencia' });
      await expect(filaPorDefecto.locator('button[title="Editar tipo"]')).toHaveCount(1);
      await expect(filaPorDefecto.locator('button[title="Eliminar tipo"]')).toHaveCount(1);
    }

    // 3d) Eliminación con el modal de confirmación propio de la app.
    await page.locator('#lista-tipos-sancion > div', { hasText: 'Prueba de tipo X renombrado' })
      .locator('button[title="Eliminar tipo"]').click();
    await expect(page.locator('#modal-alerta')).toHaveClass(/active/);
    await page.locator('#alerta-btn-confirmar').click();
    await expect(page.locator('#lista-tipos-sancion')).not.toContainText('Prueba de tipo X renombrado');
    await expect(page.locator('#tipos-sancion option[value="Prueba de tipo X renombrado"]')).toHaveCount(0);

    await page.locator('#subModalTiposSancion .modal-close').click();
    await expect(page.locator('#subModalTiposSancion')).not.toHaveClass(/active/);

    // 4) Completar la planilla (Sanción con TEXTO LIBRE, fuera del catálogo).
    await page.fill('#penalidad-nombre', 'Juan');
    await page.fill('#penalidad-apellido', 'Pérez');
    await page.fill('#penalidad-dni', '30123456');
    await page.fill('#penalidad-auto', '12');
    await page.fill('#penalidad-categoria', 'TC2000');
    await page.fill('#penalidad-sancion', 'Suspensión de 2 fechas');
    await page.fill('#penalidad-motivo', 'Causó un contacto en la salida y dañó a un tercero.');
    await page.fill('#penalidad-fecha-inicio', '2026-04-10');
    await page.fill('#penalidad-fecha-fin', '2026-04-20');

    // 5) Adjuntar la documentación vía ENLACE EXTERNO (mismo patrón que Autorizaciones).
    await page.fill('#penalidad-enlace', 'https://drive.google.com/drive/folders/ejemplo-penalidad');

    // 6) Guardar: el registro debe aparecer en el listado con su enlace y fechas.
    await page.locator('#penalidad-btn-guardar').click();
    await expect(page.locator('#penalidades-table-body tr')).toHaveCount(1);
    await expect(page.locator('#penalidades-table-body')).toContainText('Juan Pérez');
    await expect(page.locator('#penalidades-table-body')).toContainText('Suspensión de 2 fechas');
    await expect(page.locator('#penalidades-table-body')).toContainText('10/04/2026');
    await expect(page.locator('#penalidades-table-body')).toContainText('20/04/2026');
    const verArchivos = page.locator('#penalidades-table-body a:has-text("Ver Archivos")');
    await expect(verArchivos).toHaveCount(1);
    await expect(verArchivos).toHaveAttribute('href', 'https://drive.google.com/drive/folders/ejemplo-penalidad');
    await expect(verArchivos).toHaveAttribute('target', '_blank');

    // 7) El formulario se limpia para la próxima carga.
    await expect(page.locator('#penalidad-nombre')).toHaveValue('');
    await expect(page.locator('#penalidad-enlace')).toHaveValue('');

    // 8) Edición: el botón Editar precarga el registro y permite cambiar/quitar el enlace.
    await page.locator('#penalidades-table-body button[title^="Editar penalidad"]').click();
    await expect(page.locator('#modal-editar-penalidad')).toHaveClass(/active/);
    await expect(page.locator('#editar-penalidad-nombre')).toHaveValue('Juan');
    await expect(page.locator('#editar-penalidad-enlace')).toHaveValue('https://drive.google.com/drive/folders/ejemplo-penalidad');
    await page.fill('#editar-penalidad-enlace', 'https://drive.google.com/drive/folders/penalidad-v2');
    await page.locator('#editar-penalidad-btn-guardar').click();
    await expect(page.locator('#modal-editar-penalidad')).not.toHaveClass(/active/);
    // Un solo registro (el id se reutiliza: no se duplica).
    await expect(page.locator('#penalidades-table-body tr')).toHaveCount(1);
    await expect(page.locator('#penalidades-table-body a:has-text("Ver Archivos")'))
      .toHaveAttribute('href', 'https://drive.google.com/drive/folders/penalidad-v2');

    expect(erroresPagina, `Excepciones JS:\n${erroresPagina.join('\n')}`).toEqual([]);
  });

  test('Penalidades: edita IDs numéricos antiguos y UUID sin duplicar registros', async ({ page }) => {
    const erroresPagina = [];
    page.on('pageerror', (err) => erroresPagina.push(err.message));
    await prepararMenu(page);

    await page.locator('#menu-pilotos').click();
    await page.locator('.submenu-item[data-view="penalidades"]').click();

    await page.evaluate(async (registros) => {
      const db = await window.openDB();
      const tx = db.transaction(['penalidades'], 'readwrite');
      const store = tx.objectStore('penalidades');
      registros.forEach((registro) => store.put(registro));
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      await window.listarPenalidades();
    }, [
      {
        id: 73,
        nombre: 'Legado',
        apellido: 'Numérico',
        dni: '30123456',
        nroAuto: 12,
        categoria: 'TC2000',
        sancion: 'Prueba',
        motivo: 'Registro de prueba',
        fechaInicio: '2026-03-10',
        fechaFin: '',
        enlaceArchivo: '',
      },
      {
        id: 'e2e-penalty-uuid-1',
        nombre: 'Nuevo',
        apellido: 'UUID',
        dni: '30123457',
        nroAuto: 13,
        categoria: 'TC2000',
        sancion: 'Prueba',
        motivo: 'Registro de prueba',
        fechaInicio: '2026-03-11',
        fechaFin: '',
        enlaceArchivo: '',
      },
    ]);

    const editar = async (id, apellido, enlace) => {
      await page.locator(`#penalidades-table-body button[data-id="${id}"][title^="Editar penalidad"]`).click();
      await expect(page.locator('#modal-editar-penalidad')).toHaveClass(/active/);
      await expect(page.locator('#editar-penalidad-apellido')).toHaveValue(apellido);
      await page.fill('#editar-penalidad-enlace', enlace);
      await page.locator('#editar-penalidad-btn-guardar').click();
      await expect(page.locator('#modal-editar-penalidad')).not.toHaveClass(/active/);
      await expect(page.locator('#penalidades-table-body tr')).toHaveCount(2);
      await expect(page.locator('#penalidades-table-body tr').filter({ hasText: apellido })
        .locator('a[title="Ver archivos"]')).toHaveAttribute('href', enlace);
    };

    await editar(
      '73',
      'Numérico',
      'https://drive.google.com/drive/folders/penalidad-legada'
    );
    await editar(
      'e2e-penalty-uuid-1',
      'UUID',
      'https://drive.google.com/drive/folders/penalidad-uuid'
    );

    const resultado = await page.evaluate(async () => {
      const persistencia = window.__CDA_MODULES__.persistencia;
      const legado = await persistencia.obtenerPorId('penalidades', 73);
      const uuid = await persistencia.obtenerPorId('penalidades', 'e2e-penalty-uuid-1');
      const otroModulo = await persistencia.guardar('competencias', { id: 73 });
      return { legadoId: legado.id, uuidId: uuid.id, otroModulo };
    });
    // Esquema de ids actual: los ids numericos son validos en todos los stores (los datos reales mezclan numericos y UUID); guardar() los conserva.
    expect(resultado).toEqual({ legadoId: 73, uuidId: 'e2e-penalty-uuid-1', otroModulo: 73 });
    expect(erroresPagina, `Excepciones JS:\n${erroresPagina.join('\n')}`).toEqual([]);
  });

  test('Pilotos > Autorizaciones: submenú, alta manual, "Ver Archivos" y baja', async ({ page }) => {
    const erroresPagina = [];
    page.on('pageerror', (err) => erroresPagina.push(err.message));
    await prepararMenu(page);

    // 1) Navegación a la vista hija y campos esperados de la planilla.
    await page.locator('#menu-pilotos').click();
    await page.locator('.submenu-item[data-view="autorizaciones"]').click();
    await expect(page.locator('#view-autorizaciones')).toHaveClass(/active/);
    await expect(page.locator('#view-autorizaciones .page-title')).toHaveText('Autorizaciones');
    await expect(page.locator('.submenu-item[data-view="autorizaciones"]')).toHaveClass(/active/);

    for (const id of ['autorizacion-nombre', 'autorizacion-apellido', 'autorizacion-categoria', 'autorizacion-enlace']) {
      await expect(page.locator(`#${id}`), `Falta el campo #${id}`).toHaveCount(1);
    }
    // Botón de importación + input oculto (acepta .xls).
    await expect(page.locator('#autorizacion-btn-importar')).toContainText('Importar');
    await expect(page.locator('#autorizacion-import-file')).toBeHidden();
    await expect(page.locator('#autorizacion-import-file')).toHaveAttribute('accept', /xls/);

    // 2) Ruedita de categorías: agregar una categoría en caliente (se refleja en el datalist).
    await page.locator('#form-autorizacion .gear-btn').click();
    await expect(page.locator('#subModalCategoriasAuth')).toHaveClass(/active/);
    const CAT = 'Zzz Cat Test A';
    await page.fill('#nueva-categoria-auth', CAT);
    await page.locator('#form-nueva-categoria-auth button[type="submit"]').click();
    await expect(page.locator('#lista-categorias-auth')).toContainText(CAT);
    // Alta duplicada rechazada.
    await page.fill('#nueva-categoria-auth', CAT);
    await page.locator('#form-nueva-categoria-auth button[type="submit"]').click();
    await expect(page.locator('#lista-categorias-auth > div', { hasText: CAT })).toHaveCount(1);
    // Editar la categoría recién creada.
    await page.locator('#lista-categorias-auth > div', { hasText: CAT }).locator('button[title="Editar categoría"]').click();
    await expect(page.locator('#nueva-categoria-auth')).toHaveValue(CAT);
    await expect(page.locator('#nueva-categoria-auth-cancel')).toBeVisible();
    const CAT2 = 'Zzz Cat Test B';
    await page.fill('#nueva-categoria-auth', CAT2);
    await page.locator('#form-nueva-categoria-auth button[type="submit"]').click();
    await expect(page.locator('#lista-categorias-auth')).toContainText(CAT2);
    await expect(page.locator('#lista-categorias-auth')).not.toContainText(CAT);
    // Cerrar el sub-modal: el datalist del form debe repoblarse con la categoría editada.
    await page.locator('#subModalCategoriasAuth .modal-close').click();
    await expect(page.locator('#subModalCategoriasAuth')).not.toHaveClass(/active/);
    await expect(page.locator(`#categorias-autorizacion option[value="${CAT2}"]`)).toHaveCount(1);

    // 3) Alta manual con enlace SIN esquema (pegado típico de Drive/OneDrive): debe guardar igual.
    await page.fill('#autorizacion-nombre', 'Juan');
    await page.fill('#autorizacion-apellido', 'Pérez');
    await page.fill('#autorizacion-categoria', CAT2);
    await page.fill('#autorizacion-enlace', 'drive.google.com/drive/folders/ejemplo');
    await page.locator('#autorizacion-btn-guardar').click();

    // 4) El registro aparece en el listado con el botón "Ver Archivos".
    await expect(page.locator('#autorizaciones-table-body tr')).toHaveCount(1);
    await expect(page.locator('#autorizaciones-table-body')).toContainText('Juan Pérez');
    await expect(page.locator('#autorizaciones-table-body')).toContainText(CAT2);
    const verArchivos = page.locator('#autorizaciones-table-body a:has-text("Ver Archivos")');
    await expect(verArchivos).toHaveCount(1);
    await expect(verArchivos).toHaveAttribute('href', 'https://drive.google.com/drive/folders/ejemplo');
    await expect(verArchivos).toHaveAttribute('target', '_blank');

    // 5) El formulario se limpia para la próxima carga.
    await expect(page.locator('#autorizacion-nombre')).toHaveValue('');

    // 6) Baja de la autorización con el modal de confirmación de la app.
    await page.locator('#autorizaciones-table-body button[title="Eliminar autorización"]').click();
    await expect(page.locator('#modal-alerta')).toHaveClass(/active/);
    await page.locator('#alerta-btn-confirmar').click();
    await expect(page.locator('#autorizaciones-table-body')).toContainText('No hay autorizaciones registradas.');

    // 7) Baja de la categoría creada por el test (limpia el store compartido).
    await page.locator('#form-autorizacion .gear-btn').click();
    await page.locator('#lista-categorias-auth > div', { hasText: CAT2 }).locator('button[title="Eliminar categoría"]').click();
    await expect(page.locator('#modal-alerta')).toHaveClass(/active/);
    await page.locator('#alerta-btn-confirmar').click();
    await expect(page.locator('#lista-categorias-auth')).not.toContainText(CAT2);

    expect(erroresPagina, `Excepciones JS:\n${erroresPagina.join('\n')}`).toEqual([]);
  });

  test('Autorizaciones: edita IDs numéricos antiguos y UUID sin duplicar registros', async ({ page }) => {
    const erroresPagina = [];
    page.on('pageerror', (err) => erroresPagina.push(err.message));
    await prepararMenu(page);

    await page.locator('#menu-pilotos').click();
    await page.locator('.submenu-item[data-view="autorizaciones"]').click();

    await page.evaluate(async (registros) => {
      const db = await window.openDB();
      const tx = db.transaction(['autorizaciones'], 'readwrite');
      const store = tx.objectStore('autorizaciones');
      registros.forEach((registro) => store.put(registro));
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      await window.listarAutorizaciones();
    }, [
      { id: 73, nombre: 'Legado', apellido: 'Numérico', categoria: 'TC2000', enlaceArchivo: '' },
      { id: 'e2e-auth-uuid-1', nombre: 'Nuevo', apellido: 'UUID', categoria: 'TC2000', enlaceArchivo: '' },
    ]);

    const editar = async (id, apellido, enlace) => {
      await page.locator(`#autorizaciones-table-body button[data-id="${id}"][title^="Editar autorización"]`).click();
      await expect(page.locator('#modal-editar-autorizacion')).toHaveClass(/active/);
      await expect(page.locator('#editar-autorizacion-apellido')).toHaveValue(apellido);
      await page.fill('#editar-autorizacion-enlace', enlace);
      await page.locator('#editar-autorizacion-btn-guardar').click();
      await expect(page.locator('#modal-editar-autorizacion')).not.toHaveClass(/active/);
      await expect(page.locator('#autorizaciones-table-body tr')).toHaveCount(2);
      await expect(page.locator('#autorizaciones-table-body tr').filter({ hasText: apellido })
        .locator('a[title="Ver archivos"]')).toHaveAttribute('href', enlace);
    };

    await editar(
      '73',
      'Numérico',
      'https://acacloud-my.sharepoint.com/:b:/g/personal/legacy-document'
    );
    await editar(
      'e2e-auth-uuid-1',
      'UUID',
      'https://acacloud-my.sharepoint.com/:b:/g/personal/new-document'
    );

    const resultado = await page.evaluate(async () => {
      const persistencia = window.__CDA_MODULES__.persistencia;
      const legado = await persistencia.obtenerPorId('autorizaciones', 73);
      const uuid = await persistencia.obtenerPorId('autorizaciones', 'e2e-auth-uuid-1');
      const otroModulo = await persistencia.guardar('competencias', { id: 73 });
      return { legadoId: legado.id, uuidId: uuid.id, otroModulo };
    });
    // Esquema de ids actual: los ids numericos son validos en todos los stores (los datos reales mezclan numericos y UUID); guardar() los conserva.
    expect(resultado).toEqual({ legadoId: 73, uuidId: 'e2e-auth-uuid-1', otroModulo: 73 });
    expect(erroresPagina, `Excepciones JS:\n${erroresPagina.join('\n')}`).toEqual([]);
  });

  test("Migración V18: repara el store 'autorizaciones' faltante y permite guardar", async ({ page }) => {
    const erroresPagina = [];
    page.on('pageerror', (err) => erroresPagina.push(err.message));

    // Reproduce el estado del usuario: la base ya estaba en V17 pero el store
    // 'autorizaciones' quedó SIN materializar físicamente (el onupgradeneeded de
    // V17 no volvió a correr). Abrimos la misma DB en V17 creando otros stores
    // básicos pero deliberadamente SIN 'autorizaciones'.
    await page.addInitScript(() => {
      return new Promise((done) => {
        const req = indexedDB.open('ControlAutomovilismoDB', 17);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('categorias')) {
            db.createObjectStore('categorias', { keyPath: 'id', autoIncrement: true });
          }
          // A propósito NO se crea 'autorizaciones' acá: simula el bug.
        };
        req.onsuccess = () => { req.result.close(); done(); };
        req.onerror = () => done();
      });
    });

    await page.goto('/');
    await page.waitForFunction(() => typeof window.__CDA_MODULES__?.vistas?.renderizarMenuLateral === 'function');

    // La app (ahora en V18) debe haber creado físicamente el store 'autorizaciones'.
    const existeStore = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open('ControlAutomovilismoDB');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const existe = db.objectStoreNames.contains('autorizaciones');
      db.close();
      return existe;
    });
    expect(existeStore, "El store 'autorizaciones' debió crearse en la migración V18").toBe(true);

    // Y ahora el alta manual debe funcionar (sin el error "no disponible en IndexedDB").
    await page.evaluate((cargadores) => {
      cargadores.forEach((fn) => { window[fn] = async () => {}; });
      window.mostrarToast = () => {};
      document.getElementById('app-main').style.display = 'flex';
      const login = document.getElementById('login-screen');
      if (login) login.style.display = 'none';
      window.currentUser = { id: 'e2e-menu', nombre: 'E2E', rol: 'admin', permisos: null };
      window.__CDA_MODULES__.vistas.renderizarMenuLateral(window.currentUser);
    }, ['renderDashboard', 'cargarYParsearCalendario', 'listarCompetencias', 'listarGastos',
        'listarRendiciones', 'cargarPersonalCompetencia', 'renderDashboardInventario',
        'listarArticulos', 'listarMovimientosInventario', 'listarCategoriasInventario',
        'listarEntregas', 'listarStaff', 'listarEstadisticasPersonal', 'listarPilotos',
        'listarAlojamientos', 'listarCategoriasCircuitos', 'listarConfiguraciones']);

    await page.locator('#menu-pilotos').click();
    await page.locator('.submenu-item[data-view="autorizaciones"]').click();
    await expect(page.locator('#view-autorizaciones')).toHaveClass(/active/);

    await page.fill('#autorizacion-nombre', 'Juan');
    await page.fill('#autorizacion-apellido', 'Pérez');
    await page.fill('#autorizacion-categoria', 'TC2000');
    await page.locator('#autorizacion-btn-guardar').click();
    await expect(page.locator('#autorizaciones-table-body tr')).toHaveCount(1);
    await expect(page.locator('#autorizaciones-table-body')).toContainText('Juan Pérez');

    expect(erroresPagina, `Excepciones JS:\n${erroresPagina.join('\n')}`).toEqual([]);
  });

  test('Pilotos > Listado: importar padrón HTML parsea filas y guarda en local', async ({ page }) => {
    const erroresPagina = [];
    page.on('pageerror', (err) => erroresPagina.push(err.message));
    await page.goto('/');
    await page.waitForFunction(() => typeof window.__CDA_MODULES__?.vistas?.renderizarMenuLateral === 'function');

    // Stubs: todo real salvo persistencia local (IndexedDB fake) y toast capturado.
    // Se mantiene el `listarPilotos` REAL (no se incluye en los stubs).
    await page.evaluate((cargadores) => {
      cargadores.forEach((fn) => { window[fn] = async () => {}; });
      window.__CDA_TOASTS__ = [];
      window.mostrarToast = (msg, tipo) => { window.__CDA_TOASTS__.push(String(msg || '')); };
      window.puedeEditar = () => true;
      window.invalidarCache = () => {};
      window.__CDA_PUTS__ = [];
      // OJO: el stub es global (todas las stores pasan por acá, incluidos los
      // seeds de arranque como circuitos). Se registra el store para filtrar.
      window.abrirTransaccionDefensiva = (_db, storeName, _modo) => {
        const store = {
          get: (id) => {
            const request = {};
            setTimeout(() => {
              const registro = window.__CDA_PUTS__.find((p) => p.store === storeName && String(p.item.id) === String(id));
              request.result = registro && registro.item;
              if (typeof request.onsuccess === 'function') request.onsuccess();
            }, 0);
            return request;
          },
          // Como el IndexedDB real: el reemplazo del padrón hace clear() + put() en una transacción.
          clear: () => {
            window.__CDA_PUTS__ = window.__CDA_PUTS__.filter((p) => p.store !== storeName);
            const request = {};
            setTimeout(() => { if (typeof request.onsuccess === 'function') request.onsuccess({ target: { result: undefined } }); }, 0);
            return request;
          },
          put: (item) => {
            window.__CDA_PUTS__.push({ store: storeName, item: Object.assign({}, item) });
            const request = { result: item.id };
            setTimeout(() => {
              if (typeof request.onsuccess === 'function') request.onsuccess({ target: { result: item.id } });
            }, 0);
            return request;
          },
        };
        const tx = {
          objectStore: () => store,
          oncomplete: null, onerror: null, onabort: null,
        };
        // Semántica real: `oncomplete` llega DESPUÉS de que respondieron las solicitudes
        // de la transacción (guardar() ahora resuelve recién al commit).
        setTimeout(() => { if (typeof tx.oncomplete === 'function') tx.oncomplete(); }, 20);
        return tx;
      };
      window.openDB = async () => ({});
      window.getTodos = async (store) => {
        if (store === 'categorias') return [{ nombre: 'TC2000' }];
        if (store === 'pilotos') return window.__CDA_PUTS__.filter((p) => p.store === 'pilotos').map((p) => p.item);
        return [];
      };

      document.getElementById('app-main').style.display = 'flex';
      const login = document.getElementById('login-screen');
      if (login) login.style.display = 'none';
      const usuario = { id: 'e2e-menu', nombre: 'E2E', rol: 'admin', permisos: null };
      window.currentUser = usuario;
      window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    }, CARGADORES.filter((fn) => fn !== 'listarPilotos'));

    // Navegar al Listado de Pilotos: botón de importar + input oculto.
    await page.locator('#menu-pilotos').click();
    await page.locator('.submenu-item[data-view="listado-pilotos"]').click();
    await expect(page.locator('#view-listado-pilotos')).toHaveClass(/active/);
    await expect(page.locator('#piloto-btn-importar')).toBeVisible();
    await expect(page.locator('#piloto-btn-importar')).toContainText('Importar Padrón');
    await expect(page.locator('#piloto-import-file')).toBeHidden();

    // Parser puro: cabecera se salta, fila sin DNI se salta, DNI se sanitiza.
    const parseo = await page.evaluate(() => {
      const ok = window.parsearFilaPadron([
        '1', 'Pérez', 'Juan', '30.123.456', 'x', 'x', 'x', 'x', 'x', 'x',
        'x', 'x', 'x', 'x', 'x', 'x', 'TC2000',
      ]);
      const cabecera = window.parsearFilaPadron([
        'Tipo', 'Apellido', 'Nombre', 'Auditoría', 'x', 'x', 'x', 'x', 'x', 'x',
        'x', 'x', 'x', 'x', 'x', 'x', 'x',
      ]);
      const sinDni = window.parsearFilaPadron([
        '2', 'Gómez', 'Ana', '', 'x', 'x', 'x', 'x', 'x', 'x',
        'x', 'x', 'x', 'x', 'x', 'x', 'TC2000',
      ]);
      return { ok, cabecera, sinDni };
    });
    expect(parseo.cabecera).toBeNull();
    expect(parseo.sinDni).toBeNull();
    expect(parseo.ok.dni).toBe('30123456');
    expect(parseo.ok.documento).toBe(parseo.ok.dni);
    expect(parseo.ok.nombre).toBe('JUAN');
    expect(parseo.ok.apellido).toBe('PÉREZ');
    expect(parseo.ok.categoria).toBe('TC2000');

    // Archivo sintético del padrón: 1 cabecera + 2 filas válidas.
    const celdas = (vals) => `<tr>${vals.map((v) => `<td>${v}</td>`).join('')}</tr>`;
    const htmlPadron = `<html><body><table>` +
      `<tr><th>Tipo</th><th>Apellido</th><th>Nombre</th><th>Auditoría</th></tr>` +
      celdas(['1', 'Pérez', 'Juan', '30.123.456', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'TC2000']) +
      celdas(['2', 'Gómez', 'Ana', '27-654-321', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'TN']) +
      `</table></body></html>`;

    await page.setInputFiles('#piloto-import-file', {
      name: 'padron.html',
      mimeType: 'text/html',
      buffer: Buffer.from(htmlPadron, 'utf-8'),
    });

    // Aceptar la confirmación de reemplazo de padrón (modal mostrado por importarPadronPilotos).
    await page.waitForSelector('#modal-alerta.active', { state: 'visible', timeout: 5000 });
    await page.click('#alerta-btn-confirmar');

    // Toast final con la cantidad + 2 puts en el store 'pilotos' + filas en la tabla.
    // (El stub de puts es global: se filtra por store, que también recibe seeds.)
    await expect.poll(async () => page.evaluate(() => window.__CDA_TOASTS__.join(' | '))).toContain('2 pilotos');
    await expect.poll(async () => page.evaluate(() => window.__CDA_PUTS__.filter((p) => p.store === 'pilotos').length)).toBe(2);
    const dnis = await page.evaluate(() => window.__CDA_PUTS__.filter((p) => p.store === 'pilotos').map((p) => p.item.dni).sort());
    expect(dnis).toEqual(['27654321', '30123456']);
    const documentos = await page.evaluate(() => window.__CDA_PUTS__.filter((p) => p.store === 'pilotos').map((p) => p.item.documento).sort());
    expect(documentos).toEqual(dnis);
    await expect(page.locator('#pilotos-table-body')).toContainText('JUAN PÉREZ');
    await expect(page.locator('#pilotos-table-body')).toContainText('ANA GÓMEZ');
    await expect(page.locator('#pilotos-table-body tr').first().locator('td')).toHaveCount(7);

    await page.fill('#piloto-nombre', 'Prueba');
    await page.fill('#piloto-apellido', 'Compatibilidad');
    await page.fill('#piloto-dni', '12.345.678');
    await page.fill('#piloto-categoria', 'TC2000');
    await page.locator('#piloto-btn-guardar').click();
    await expect.poll(async () => page.evaluate(() => window.__CDA_PUTS__.filter((p) => p.store === 'pilotos').length)).toBe(3);
    const pilotoManual = await page.evaluate(() => window.__CDA_PUTS__.find((p) => p.store === 'pilotos' && p.item.dni === '12345678').item);
    expect(pilotoManual.documento).toBe(pilotoManual.dni);

    expect(erroresPagina, `Excepciones JS:\n${erroresPagina.join('\n')}`).toEqual([]);
  });

  test('Pilotos > Auditoría ACTC: panel de evidencias para revisión humana y confirmación manual', async ({ page }) => {
    const erroresPagina = [];
    page.on('pageerror', (err) => erroresPagina.push(err.message));
    await page.goto('/');
    await page.waitForFunction(() => typeof window.__CDA_MODULES__?.vistas?.renderizarMenuLateral === 'function');

    // Stubs puntuales: padrón con 2 pilotos, configuración con la API key,
    // fetch de Serper (positivo solo para JUAN) y guardar() idempotente por id
    // (replica el put por clave del IndexedDB real: re-auditar NO duplica).
    await page.evaluate((cargadores) => {
      window.__CDA_SANCIONES__ = [];
      window.__CDA_FETCHES__ = [];
      window.getTodos = async (store) => {
        if (store === 'pilotos') return [
          { dni: '30123456', nombre: 'JUAN', apellido: 'PÉREZ', categoria: 'Sport Histórico' },
          { dni: '27654321', nombre: 'ANA', apellido: 'GÓMEZ', categoria: 'Sport Histórico' },
        ];
        if (store === 'penalidades') return window.__CDA_SANCIONES__;
        if (store === 'configuracionGlobal') return [{ id: 1, serperApiKey: 'test-key-123' }];
        return [];
      };
      window.guardar = async (store, item) => {
        if (store === 'penalidades') {
          const lista = window.__CDA_SANCIONES__;
          const idx = lista.findIndex((x) => String(x.id) === String(item.id));
          if (idx >= 0) lista[idx] = Object.assign({}, item);
          else lista.push(Object.assign({}, item));
        }
        return item.id;
      };
      window.fetch = async (url, opts) => {
        const q = JSON.parse(opts.body).q;
        window.__CDA_FETCHES__.push({ url: String(url), clave: opts.headers['X-API-KEY'], q });
        // Demora SOLO la consulta del externo negativo: mantiene a la vista el
        // aviso "Postulante Externo" mientras el fetch corre (UI en caliente).
        if (q.includes('NADIE')) await new Promise((r) => setTimeout(r, 700));
        const positivo = q.includes('JUAN') || q.includes('EXTERNO');
        return {
          ok: true,
          json: async () => (positivo
            ? { organic: [
                { title: 'Fecha vieja', snippet: 'Noticia sin relevancia de 2019.' },
                { title: 'Juan Perez - Turismo Carretera', snippet: 'Confirma su participation en la temporada 2026 de Turismo Carretera.', link: 'https://solotc.com.ar/juan' },
              ] }
            : { organic: [
                { title: 'Ana Gomez en karting', snippet: 'No menciona categorias de la ACTC ni el anio corriente.' },
              ] }),
        };
      };
      window.mostrarToast = () => {};
      window.puedeEditar = () => true;
      document.getElementById('app-main').style.display = 'flex';
      const login = document.getElementById('login-screen');
      if (login) login.style.display = 'none';
      const usuario = { id: 'e2e-menu', nombre: 'E2E', rol: 'admin', permisos: null };
      window.currentUser = usuario;
      window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
    }, CARGADORES);

    // Navegar al dashboard de Pilotos (renderDashboardPilotos queda REAL).
    await page.locator('#menu-pilotos').click();
    await expect(page.locator('#view-pilotos')).toHaveClass(/active/);

    // El formulario vive DENTRO de la tarjeta ACTC y NO hay spinner.
    await expect(page.locator('#pilotos-kpi-actc-card #input-auditar-piloto')).toHaveCount(1);
    await expect(page.locator('#pilotos-kpi-actc-card #btn-auditar-piloto')).toContainText('Auditar');
    await expect(page.locator('#pilotos-kpi-actc-loader')).toHaveCount(0);
    // Encabezado depurado: sin número gigante ni nota de categorías.
    await expect(page.locator('#pilotos-kpi-actc')).toHaveCount(0);
    await expect(page.locator('#pilotos-kpi-actc-nota')).toHaveCount(0);

    // 1) Sin disparo automático: tipear NO llama a la API.
    await page.fill('#input-auditar-piloto', 'Juan Perez');
    await page.waitForTimeout(900);
    expect(await page.evaluate(() => window.__CDA_FETCHES__.length)).toBe(0);
    await expect(page.locator('#auditoria-estado')).toHaveText('');

    // 2) Clic en "Auditar" → Serper responde positivo → aparece el panel de evidencias.
    //    La sanción NO se escribe todavía (espera confirmación humana).
    await page.click('#btn-auditar-piloto');

    // El panel muestra el botón de confirmación y el de cancelar.
    await expect(page.locator('#btn-confirmar-sancion-actc')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#auditoria-estado .auditoria-btn-cancelar')).toBeVisible();

    // El panel incluye al menos un snippet con link a la fuente.
    expect(await page.locator('#auditoria-estado .auditoria-snippet-link').count()).toBeGreaterThanOrEqual(1);

    // La consulta salió UNA sola vez, con X-API-KEY y el query del alcance.
    const consultas = await page.evaluate(() => window.__CDA_FETCHES__);
    expect(consultas).toHaveLength(1);
    expect(consultas[0].url).toContain('serper.dev');
    expect(consultas[0].clave).toBe('test-key-123');
    expect(consultas[0].q).toContain('"JUAN PÉREZ"');
    expect(consultas[0].q).toContain('"Turismo Carretera"');
    expect(consultas[0].q).toContain('2026');
    expect(consultas[0].q).toContain('site:actc.org.ar');

    // 3) Aún no hay sanción: el admin NO pulsó confirmar todavía.
    expect(await page.evaluate(() => window.__CDA_SANCIONES__.length)).toBe(0);
    await expect(page.locator('#auditoria-banner')).toBeHidden();

    // 4) El admin confirma manualmente → sanción registrada con los campos exactos.
    await page.click('#btn-confirmar-sancion-actc');
    await expect(page.locator('#auditoria-estado')).toHaveText('');
    await expect(page.locator('#input-auditar-piloto')).toHaveValue('');

    const sanciones = await page.evaluate(() => window.__CDA_SANCIONES__);
    expect(sanciones).toHaveLength(1);
    expect(sanciones[0].id).toBe(30123456);
    expect(sanciones[0].dni).toBe('30123456');
    expect(sanciones[0].nombre).toBe('JUAN PÉREZ');
    expect(sanciones[0].motivo).toBe('Participación en categoría no fiscalizada por la ACTC durante el año corriente 2026');
    expect(sanciones[0].sancion).toContain('Suspensión automática');
    expect(sanciones[0].sancion).toContain('Turismo Carretera');
    expect(sanciones[0].vencimiento).toBe('31/12/2026');
    expect(sanciones[0].estado).toBe('VIGENTE');
    expect(sanciones[0].fechaFin).toBe('2026-12-31');

    // 5) No hay banner ni señalización de peligro en la tarjeta después de registrar la sanción.
    await expect(page.locator('#auditoria-banner')).toBeHidden();
    await expect(page.locator('#view-pilotos .stat-card-auditoria')).not.toContainText('PELIGRO');
    await expect(page.locator('#view-pilotos .stat-card-auditoria')).not.toHaveClass(/is-peligro/);

    // 6) La mini-tabla de sancionados refleja la inyección.
    await expect(page.locator('#pilotos-sancionados-body')).toContainText('JUAN PÉREZ');
    await expect(page.locator('#pilotos-sancionados-body')).toContainText('31/12/2026');
    await expect(page.locator('#pilotos-sancionados-body')).toContainText(
      'Participación en categoría no fiscalizada por la ACTC');

    // 7) Re-auditar con caché vigente: reutiliza el resultado anterior, NO llama a Serper
    //    y muestra el panel de evidencias nuevamente. Cancelar → sin duplicar sanción.
    await page.fill('#input-auditar-piloto', 'Juan Perez');
    await page.click('#btn-auditar-piloto');
    await expect(page.locator('#btn-confirmar-sancion-actc')).toBeVisible({ timeout: 5000 });
    expect(await page.evaluate(() => window.__CDA_FETCHES__.length)).toBe(1); // caché vigente, sin nueva consulta
    await page.click('#auditoria-estado .auditoria-btn-cancelar');
    await expect(page.locator('#auditoria-estado')).toHaveText('');
    expect(await page.evaluate(() => window.__CDA_SANCIONES__.length)).toBe(1); // sin duplicado

    // 8) Postulante EXTERNO (auditoría universal): aviso informativo SIN return
    //    y el fetch a Serper se ejecuta de todas formas (aquí: 1 → 2).
    await page.fill('#input-auditar-piloto', 'Nadie Existe');
    await page.click('#btn-auditar-piloto');
    await expect(page.locator('#auditoria-estado')).toContainText(
      'Piloto no registrado en el padrón CDA (Postulante Externo)', { timeout: 5000 });
    // El stub demora 700 ms esta consulta; al retornar, el veredicto reemplaza al aviso.
    await expect(page.locator('#auditoria-estado')).toContainText(
      'Piloto Verificado: Sin anomalías en ACTC', { timeout: 5000 });
    expect(await page.evaluate(() => window.__CDA_FETCHES__.length)).toBe(2);

    // 9) Piloto sin novedades: indicador verde y banner apagado.
    await page.fill('#input-auditar-piloto', 'Ana Gomez');
    await page.click('#btn-auditar-piloto');
    await expect(page.locator('#auditoria-estado')).toContainText('Piloto Verificado: Sin anomalías en ACTC', { timeout: 5000 });
    await expect(page.locator('#auditoria-banner')).toBeHidden();
    expect(await page.evaluate(() => window.__CDA_FETCHES__.length)).toBe(3);
    expect(await page.evaluate(() => window.__CDA_SANCIONES__.length)).toBe(1);

    // 10) Externo POSITIVO: "Confirmar Infracción y Sancionar" genera el documento
    //     con id sintético de 11 dígitos (hash estable, fuera de rango DNI real) y
    //     el Nombre/Apellido tipeados en el input.
    await page.fill('#input-auditar-piloto', 'Pablo Externo');
    await page.click('#btn-auditar-piloto');
    await expect(page.locator('#btn-confirmar-sancion-actc')).toBeVisible({ timeout: 5000 });
    expect(await page.evaluate(() => window.__CDA_FETCHES__.length)).toBe(4);
    await page.click('#btn-confirmar-sancion-actc');
    await expect(page.locator('#auditoria-estado')).toHaveText('');
    await expect(page.locator('#input-auditar-piloto')).toHaveValue('');
    const sancionesExt = await page.evaluate(() => window.__CDA_SANCIONES__);
    expect(sancionesExt).toHaveLength(2);
    expect(sancionesExt[1].nombre).toBe('PABLO EXTERNO');
    expect(String(sancionesExt[1].id)).toHaveLength(11);
    expect(String(sancionesExt[1].id).charAt(0)).toBe('9');
    expect(sancionesExt[1].motivo).toBe(
      'Participación en categoría no fiscalizada por la ACTC durante el año corriente 2026');
    expect(sancionesExt[1].estado).toBe('VIGENTE');
    expect(sancionesExt[1].fechaFin).toBe('2026-12-31');

    expect(erroresPagina, `Excepciones JS:\n${erroresPagina.join('\n')}`).toEqual([]);
  });
});

// ============================================================
// CONTROL DE USUARIOS — MATRIZ DE PERMISOS
// ============================================================
// Regresión: "Listado de Pilotos" solo ofrecía el checkbox 'ver' en el modal
// de usuario, a diferencia de módulos con CRUD completo (p. ej. Alojamiento).
// El catálogo (CATALOGO_MODULOS) es la ÚNICA fuente de la matriz: si 'funciones'
// no incluye una acción, el checkbox no se renderiza y además
// normalizarPermisos() la descarta al persistir.
test.describe('Control de usuarios — matriz de permisos', () => {
  test('La navegación del dashboard respeta el permiso ver del módulo destino', async ({ page }) => {
    await prepararMenu(page);

    await page.evaluate(() => {
      const usuario = {
        id: 'e2e-permisos',
        nombre: 'E2E',
        rol: 'editor',
        permisos: {
          dashboard: { ver: true },
          competencias: { ver: true, crear: true, editar: false, eliminar: false },
          gastos: { ver: false, crear: false, editar: false, eliminar: false },
        },
      };
      window.currentUser = usuario;
      window.__CDA_MODULES__.vistas.renderizarMenuLateral(usuario);
      window.__CDA_MODULES__.vistas.aplicarControlDeAcceso(usuario.rol);
    });

    await expect(page.locator('.dashboard-link-card[data-target-view="gastos"]')).toBeHidden();
    await expect(page.locator('.dashboard-link-card[data-target-view="competencias"]')).toBeVisible();
    await expect(page.locator('.menu-item[data-view="gastos"]')).toHaveCount(0);
    await expect(page.locator('.menu-item[data-view="competencias"]')).toHaveCount(1);
  });

  test('Las acciones CRUD se consultan por separado según los permisos del módulo activo', async ({ page }) => {
    await prepararMenu(page);

    const permisos = await page.evaluate(() => {
      const usuario = {
        id: 'e2e-permisos',
        nombre: 'E2E',
        rol: 'editor',
        permisos: {
          dashboard: { ver: true },
          competencias: { ver: true, crear: true, editar: false, eliminar: false },
        },
      };
      window.currentUser = usuario;
      window.__CDA_MODULES__.vistas.switchView('competencias');
      window.__CDA_MODULES__.vistas.aplicarControlDeAcceso(usuario.rol);
      return ['crear', 'editar', 'eliminar'].map((accion) =>
        window.__CDA_MODULES__.vistas.puedeEditar(accion)
      );
    });

    expect(permisos).toEqual([true, false, false]);
    await expect(page.locator('#btn-toggle-calendario')).toBeVisible();
    await expect(page.locator('#view-competencias button[data-permission-actions="crear"]')).toBeVisible();

    await page.evaluate(() => {
      window.currentUser.permisos.competencias = {
        ver: true,
        crear: false,
        editar: true,
        eliminar: false,
      };
      window.__CDA_MODULES__.vistas.aplicarControlDeAcceso(window.currentUser.rol);
    });

    await expect(page.locator('#btn-toggle-calendario')).toBeVisible();
    await expect(page.locator('#view-competencias button[data-permission-actions="crear"]')).toBeHidden();
  });

  test('Listado de Pilotos ofrece las 4 acciones para tildar (igual que Alojamiento)', async ({ page }) => {
    await prepararMenu(page);

    // Renderiza la matriz igual que el modal de usuario con un rol no-admin
    // (preset viewer: solo 'ver' tildado, pero el resto de acciones EDITABLES).
    await page.evaluate(() => renderizarMatrizPermisos(DICCIONARIO_ROLES.viewer.preset));

    const accionesDe = (modulo) =>
      page.locator(`#usuario-permisos-container .permisos-modulo[data-modulo="${modulo}"] input`)
        .evaluateAll((cbs) => cbs.map((cb) => cb.dataset.funcion));

    // Listado de Pilotos: Ver + Crear + Editar + Eliminar (antes: solo 'ver').
    expect(await accionesDe('listado-pilotos')).toEqual(['ver', 'crear', 'editar', 'eliminar']);
    // Penalidades y Autorizaciones: ahora incluyen Editar (antes: solo ver/crear/eliminar);
    // ambos módulos ya exponen botón "Editar" + modal propio en su vista.
    expect(await accionesDe('penalidades')).toEqual(['ver', 'crear', 'editar', 'eliminar']);
    expect(await accionesDe('autorizaciones')).toEqual(['ver', 'crear', 'editar', 'eliminar']);
    // Alojamiento conserva exactamente las mismas acciones (referencia del usuario).
    expect(await accionesDe('alojamiento')).toEqual(['ver', 'crear', 'editar', 'eliminar']);
    // El dashboard "Pilotos" (solo lectura) NO cambia.
    expect(await accionesDe('pilotos')).toEqual(['ver']);
    // Funcion control AAV: solo Ver, Crear (ejecutar/guardar) y Eliminar (sin Editar).
    expect(await accionesDe('funcion-control-aav')).toEqual(['ver', 'crear', 'eliminar']);
  });

  test('Pilotos > Funcion control AAV es el último hijo del submenú y abre su vista', async ({ page }) => {
    const erroresPagina = await prepararMenu(page);

    const items = await page.locator('#submenu-pilotos .submenu-item').allTextContents();
    expect(items[items.length - 1]).toBe('Funcion control AAV');

    await page.locator('#menu-pilotos').click();
    await page.locator('.submenu-item[data-view="funcion-control-aav"]').click();
    await expect(page.locator('#view-funcion-control-aav')).toHaveClass(/active/);
    await expect(page.locator('#view-funcion-control-aav .page-title')).toHaveText('Funcion control AAV');
    await expect(page.locator('.submenu-item[data-view="funcion-control-aav"]')).toHaveClass(/active/);
    expect(erroresPagina).toEqual([]);
  });
});
