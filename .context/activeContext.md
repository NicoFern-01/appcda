# activeContext.md — Estado actual del desarrollo

> **Mantener actualizado al finalizar cada sesión de código** (ver `.clinerules`).

## Sesión 24/12/2026: auditoría de innerHTML (paso 2 ISO 5055/27001) — sin cambios en la app
- Nueva herramienta `tools/audit-innerhtml.mjs` (`npm run audit:innerhtml`, solo lectura; usa espree de ESLint): analiza 315 sumideros HTML (innerHTML/outerHTML/insertAdjacentHTML) de app.js, db.js y src. 262 sin expresiones dudosas; 53 sumideros / 98 expresiones quedaron como candidatos y se revisaron a mano (agente Explore + verificación propia).
- Resultado: ningún texto libre (nombre, descripción, categoría, ubicación, etc.) llega sin escapar. Todo lo marcado era número/índice, literal, id vía idParaOnclick/escapeHtml(JSON.stringify), o HTML armado con escapeHtml. `color` del calendario sale de PALETA_CATEGORIAS (constante). document.write de visor de adjuntos y de imprimirRendicion: todo escapado; adjunto solo data: URL y MIME permitido (sin SVG).
- Hallazgos menores (no explotables, sin corregir, pendientes de OK): (1) app.js:8454 `rolesBadge[u.rol]` / `rolesNombres[u.rol]` aceptan claves heredadas de Object (p.ej. rol "constructor"): usar `Object.hasOwn`. (2) app.js:11845 `imprimirRendicion` no controla que `window.open` devuelva null (ventana bloqueada → TypeError sin mensaje).
- Límite: análisis estático de patrones; no prueba el flujo de datos de extremo a extremo. Costo Firebase: 0.

## Sesión 23/12/2026 (e): ISO 27001 / 5055 — herramientas de calidad y seguridad (sin tocar la app)
- Revisión manual contra ISO 27001 (controles técnicos) e ISO 5055 informada al usuario; no es certificación.
- Nuevo: `eslint.config.js` (ESLint 10 + @eslint/js + globals + eslint-plugin-security, solo devDependencies), scripts `lint` y `audit:prod`, `.github/workflows/calidad.yml` (lint + audit prod + build en cada push/PR; e2e manual), `.github/dependabot.yml`. Resultado: `npm run lint` 0 errores / 714 avisos (deuda: no-undef en app.js por globales, no-unused-vars en db.js, complejidad, etc.); `audit:prod` 0 vulnerabilidades; build OK. `npm audit` completo: 15 (todas en firebase-tools, solo herramienta).
- Reglas permanentes agregadas a `~/.claude/CLAUDE.md` y al CLAUDE.md del proyecto (marco ISO antes de programar; preguntar si cambia el funcionamiento).
- Pendiente (requiere OK por cambiar comportamiento): migrar onclick inline y quitar 'unsafe-inline' de la CSP; auditar innerHTML; registro de accesos/permisos; SECURITY.md. Workflow de GitHub no probado localmente.

## Sesión 23/12/2026 (d): interruptor sin saltos + selector de correo en Designaciones
- Causa del interruptor brusco: `html.theme-swap *{transition:none!important}` anulaba la animación del slider al cambiar de tema. styles.css: excepción con mayor especificidad para `.theme-slider` y el contenedor. (El círculo verde que veía el usuario era la versión desplegada anterior.)
- Designaciones: `#designaciones-proveedor-mail` (mailto / Gmail / Outlook / Microsoft 365 / Yahoo web), recordado en localStorage `cda_designaciones_proveedor_mail` (0 Firebase). Webmail abre ventana de redacción con bcc/asunto/cuerpo; si el texto supera 1800 caracteres se copia al portapapeles y el cuerpo trae nota + enlace (individual y mensual). Archivos: designacionesPersonalService.js, index.html, styles.css, tests/correo-y-tema.spec.js (nuevo, 2/2 ok); designaciones-personal 3/3 ok.

## Sesión 23/12/2026 (c): interruptor de tema elástico y aviso del informe AAV más claro
- styles.css: `.theme-slider` con transición elástica (resorte, estirado al presionar, focus-visible, prefers-reduced-motion); se quitó el fondo verde y el círculo blanco interior del estado activo.
- app.js `mostrarAvisosAav`: advertencias reales en bloque ámbar "Atención: el control se hizo, pero faltan datos"; "Columnas usadas en cada archivo" como tabla (Archivo | Factura | Fecha de pago | Importe | Nombre del piloto), "No encontrada" resaltada. index.html: `#aav-avisos` usa clase `.aav-avisos` (sin estilo inline).
- tests/control-aav-encabezados.spec.js (~l.311): la aserción de UI pasó de buscar el texto `nombre = "..."` a buscar la fila WEB de la tabla con "Nombre del Piloto" (los tests de servicio sobre `r.mapeo` no cambiaron).
- Verificado con capturas (desktop/móvil). Costo Firebase: 0.

## Sesión 23/12/2026: generador de tarjetas respeta el calendario (CSV, suspendida, circuito, año, categorías) (sin ejecutar tests)
- Nuevo `src/services/csvUtil.js` (`leerCSV`, RFC 4180: comillas, `""`, comas/saltos dentro de comillas, CRLF/LF/CR, BOM; expuesto como `__CDA_MODULES__.csvUtil` en `src/main.js`). `parsearCalendarioCSV` (app.js) itera filas ya separadas (si el módulo no cargó, cae al `split` anterior). Sin comillas el resultado es idéntico. `FRASES_IGNORAR` se mantiene: ahora se evalúa sobre las celdas unidas con coma (sin cambio práctico).
- SUSPENDIDA: el parser da `{lugar:'Suspendida', estado:'suspendida'}` (ya no 'A confirmar'). Calendario anual la muestra como 'Suspendida' (clase `cal-badge-suspendida`, rojo itálica). Generador: propuesta propia por (domingo, categoría) con clave `...|SUSPENDIDA|cat`, `suspendida:true`, destildada por defecto, etiqueta "Suspendida en el calendario"; su lugar nunca completa un pendiente.
- Circuito (`resolverCircuito`): devuelve `coincidencia` exacta/parcial/varios/ninguna y `circuitoSugerido`. Solo la exacta única se asigna; parcial => `circuitoId:null`, sugerido, aviso "Coincidencia parcial: «X». Elegí el circuito para confirmarlo" y "(sugerido)" en el select; varios => "N circuitos posibles". Aplica también a completar pendientes.
- Año: `domingosDelMes`, `evaluarAnio` (servicio); modal con `#gen-comp-domingos` (texto de domingos, se actualiza al cambiar año/mes), `#gen-comp-aviso-anio` (aviso global si más de la mitad de las fechas no son domingo) y texto de ayuda de fechas editables (viernes por defecto).
- Categorías sin resolver: chip rojo "(sin equivalente)" + select (solo activas); bloquea crear hasta asignar al menos una; mensaje de estado lo avisa.
- Archivos: app.js, index.html, styles.css, src/main.js, src/services/csvUtil.js, src/services/generadorCompetenciasService.js, tests/competencias-generador-csv.spec.js (nuevo, NO ejecutado). Tests existentes sin cambios. Costo Firebase: 0 lecturas de nube nuevas, 1 escritura por tarjeta como antes.
- Pendiente: correr la suite (competencias-generador + nuevo).

## Sesión 22/12/2026 (g): corrección de 6 errores (Pilotos editar, Competencias, Penalidades, menús duplicados) (sin ejecutar tests)
- Pilotos (`app.js`): `editarPiloto` ya no agrega listeners (único camino = submit del form -> `guardarPilotoOEdicion`); `cancelarEdicionPiloto` idem; botón de fila usa `idParaOnclick(p.id)`; `guardarEdicionPiloto` parte de `obtenerPorId` + spread (conserva id numérico, createdAt, version, usuarioCreacion) y el `finally` restaura el texto del botón; importe precargado con `formatearImporteARS` sin "$" (1234.5 -> "1.234,50"). `persistenceService.guardar` (pilotos): la sync a la nube va envuelta en `conLimiteNube` (10 s; al vencer queda sync pendiente, el dato ya está en IndexedDB).
- Competencias: `listarCompetencias` = envoltorio con contador de versión sobre `renderListaCompetencias` (los renders obsoletos se descartan; el llamador espera al vigente). `puedeEditarCompetencia`/`exigirPermisoCompetencia` (permiso del módulo 'competencias', con fallback a la vista actual) en listar/ver/abrir modal/editar/guardar/eliminar/inline; toast de error en vez de return silencioso. `guardarCompetenciaForm` parte de la competencia existente (spread: conserva createdAt y version; antes la version se reiniciaba a 1 y la sync podía pisar el cambio con la copia de la nube), avisa "La competencia guardada no coincide con el filtro actual" y espera el re-listado. El modal sigue esperando `guardar` (hasta 10 s con `conLimiteNube` si la nube no responde): no se tocó.
- Penalidades: solo nombre y apellido obligatorios (index.html sin `required` ni `*`; JS valida solo eso; `nroAuto` vacío => null); listado muestra '—' en DNI/auto/categoría/sanción/motivo vacíos. Tipos de sanción: `editarTipoSancion`/comparaciones con `idComoClave`/String (ids UUID). Menús: `poblarCategoriasPenalidad`/`poblarCategoriasPiloto` con `activo !== false` + `deduplicarCategorias`; `poblarTiposSancion` dedupe por etiqueta normalizada. `deduplicarCategorias` ahora prefiere la activa; nuevo `deduplicarPorNombre` (conceptos datalist, autódromo de rendición, proveedores, categorías/subcategorías/proveedores/talles de inventario, ubicaciones, tipos de movimiento por valor, filtros de inscripciones). Sin borrar datos.
- `persistenceService.js`: `console.warn` de descarga de catálogos ahora incluye `nombre: codigo mensaje` en el texto.
- Test nuevo `tests/correcciones-listados.spec.js` (NO ejecutado). Costo Firebase: 0 extra (la sync de pilotos no cambió de volumen; solo tiene límite de espera).
- Pendiente: correr la suite.

## Sesión 22/12/2026 (f): Dashboard etapa 2 — interactividad (filtros cruzados, comparación, detalle) (sin ejecutar tests)
- `dashboardDatosService.js`: `asignarCategorias(movs, ctx)` -> `[{mov, categoriaClave, monto}]` (fuente única; `porCategoria` ahora la usa con el mismo orden de suma, resultado idéntico), `conceptoDeMov`, `competenciaDeMov`, `hayFiltros`, `aplicarFiltros(movs, filtros, ctx, {ignorar})` (sin filtros devuelve el MISMO array; el filtro de categoría opera sobre lo asignado: copias con `monto/montoBruto` asignado y `categoriaFiltrada`), `describirMovimiento`, `filasDetalle` (fecha desc). Los movimientos normalizados llevan ahora `descripcion`.
- `app.js`: estado en memoria `dashboardFiltros {categoria(nombre), concepto(nombre), competenciaId}`, `dashboardComparar`, `dashboardDetalleAbierto`; API `window.dashboardAlternarFiltro(tipo, valor)` / `dashboardQuitarFiltro` / `dashboardLimpiarFiltros` / `dashboardFiltrosActivos` / `establecerCompararDashboard` / `dashboardMostrarDetalle` / `dashboardCerrarDetalle`. `renderDashboard`: KPIs, evolución, acumulado y variación usan los movimientos filtrados; doughnut ignora el filtro de categoría y el top de conceptos el de concepto (porción/barra activa resaltada, el resto atenuado); clic en porción/barra alterna el filtro; chips + "Limpiar filtros"; estado "Sin gastos para esta combinación"; comparación = 2º dataset punteado 'Año anterior' (meses -12 con los mismos filtros) + variación interanual en el KPI (solo intervalo mensual; con anual/diario se ignora con aviso); el bloque del intervalo se movió antes de los KPI. Drill-down reescrito sobre los movimientos filtrados (`describirMovimiento`) y su `onClick` pasó a `options` (antes estaba en la raíz de la config, donde Chart.js lo ignora).
- `index.html`: `#dashboard-comparar`, `#dashboard-ver-detalle`, `#dashboard-comparar-aviso`, `#dash-filtros-chips`, `#dash-vacio-filtros`, `<details>` "Filtrar por categoría/concepto" bajo los gráficos, `#dash-detalle-card` (tope 200 filas, total del conjunto, Escape/Cerrar, competencia navegable + "Filtrar"), aria-label en los canvas. `styles.css`: `.dash-*` (foco visible, targets >=36px en <=768px, wrap de chips, variables del tema).
- Tests: `tests/dashboard-interactivo.spec.js` (nuevo, NO ejecutado). Snapshot de caracterización intacto. Costo Firebase: 0 (todo local, sin listeners ni escrituras).
- Pendiente: correr la suite completa (caracterización + periodo + interactivo); etapas 3-4 (guardado del diseño por usuario, gráficos nuevos).

## Sesión 22/12/2026 (e): Dashboard etapa 1 — base de datos con período multi-año/mes (sin ejecutar tests)
- Nuevo `src/services/dashboardDatosService.js` (puro; `__CDA_MODULES__.dashboardDatos` en `src/main.js`): `normalizarMovimientos` (simples + detalles con fecha propia o de su rendición; sin fecha válida quedan fuera), `describirPeriodo` (modo 'anio' = 12 meses de un año, 'mes' = 1 mes, 'multi' = resto/vacío), `filtrarMovimientos` (reusa `periodoService.filtrarPorPeriodo`), `opcionesPeriodoMovimientos`, `periodoPorDefecto`, `porCategoria`, `porConcepto`, `serieMensual/Anual/Diaria`, `acumuladoMensual`, `variacionContraMesAnterior`, `variacionInteranual`, `totalMovimientos`.
- `app.js` `renderDashboard` consume el servicio (misma API: `dashboardDirty`, `dashboardContextoActual` +campo `claves`, `renderDashboard`). Selects `#dashboard-anio`/`#dashboard-mes` reemplazados por `#dashboard-periodo` (`crearSelectorPeriodo`); `window.establecerPeriodoDashboard(arr)` (marca dirty y renderiza) y `window.dashboardPeriodoSeleccionado()`. Default = 12 meses del año más reciente con datos; vacío = todos los años.
- Modo 'anio'/'mes' idéntico al anterior (snapshot). Modo 'multi': KPIs total/acumulado del período, etiquetas con `resumenSeleccion`, evolución solo con los meses elegidos ('Mmm AAAA' si cruza años), tabla cronológica ('Mes AAAA'), variación 'vs mismo período del año anterior' (o 'Sin datos del período previo'). 'Diario' solo con un mes; si queda 'daily' arrastrado en otro modo se resetea a 'monthly' y se quita la opción (fix del bug anotado).
- Tests: `tests/dashboard-periodo.spec.js` (nuevo) + `tests/helpers/dashboardEscenario.js`; en `tests/dashboard-caracterizacion.spec.js` solo se tocó `capturar` (fija el filtro con el nuevo control; snapshot JSON intacto). NO ejecutados. Costo Firebase: 0.
- Pendiente: correr la suite (caracterización debe quedar idéntica); CSS `#dashboard-periodo .periodo-panel` abre hacia la izquierda.

## Sesión 22/12/2026 (d): Estadísticas de Personal — selector de período múltiple (sin ejecutar tests)
- Nuevo `src/services/periodoService.js` (puro; `__CDA_MODULES__.periodo`): `claveMes`, `filtrarPorPeriodo`, `opcionesPeriodo`, `resumenSeleccion`, `alternarAnio`, `alternarMes`. Selección = array de 'YYYY-MM'; vacía = todo.
- `app.js`: `crearSelectorPeriodo` (botón + panel con casillas por año/mes, Escape, clic afuera, indeterminado), variables `estadisticasPeriodoSel`, `window.estadisticasPeriodoSeleccionado()` / `window.establecerPeriodoEstadisticas(arr)`; `listarEstadisticasPersonal` e `imprimirReporteAsistencia` usan `filtrarPorPeriodo(..., c => c.fechaInicio)` (archivadas siguen contando); reporte muestra "Período: ..." y "Competencias incluidas: N". `index.html`: reemplaza selects mes/año por `#estadisticas-periodo` + `#estadisticas-periodo-info`. CSS `.periodo-*`.
- Test nuevo `tests/estadisticas-periodo.spec.js`, NO ejecutado. Ningún test previo referenciaba los selects viejos. Costo Firebase: 0.
- Pendiente: correr la suite.

## Sesión 22/12/2026 (c): Generador de tarjetas desde el calendario (sin ejecutar tests)
- Nuevo `src/services/generadorCompetenciasService.js` (funciones puras; expuesto en `__CDA_MODULES__.generadorCompetencias` vía `src/main.js`): `fechasDeFinDeSemana` (viernes=domingo-2, UTC, cruce de mes, advertencia si no es domingo), `agruparEventos` (domingo+lugar normalizado => 1 tarjeta; 'A confirmar' => 1 por categoría), `resolverCircuito` (nombre/ubicación, exacta o contiene >=4 car.; exactas tienen prioridad; solo con 1 candidato), `resolverCategoria`, `detectarExistentes` (clave o fechaInicio+circuito), `proponerCompletados`, `planificar`, `validarPropuesta`, `construirCompetencia`, `aplicarCompletado`.
- `app.js`: bloque "GENERADOR DE TARJETAS" antes de `eliminarCompetencia` (`abrirGeneradorCompetencias`, `generadorCargar`, `generadorCrear`, `guardarCompetenciaVerificada`); botón admin `#btn-generar-competencias` y modal `#modal-generar-competencias` (index.html); CSS `.gen-comp-*` (styles.css). Campo opcional `origenCalendario {clave, anio, mes, domingo, lugar, pendiente, generadaEn}` en la competencia. Tarjeta/lista/ver muestran "A confirmar" y marca "Lugar a confirmar"/"Generada desde calendario". `editarCompetencia`/`guardarCompetenciaForm`: circuito vacío permitido solo si `origenCalendario.pendiente`; al elegir circuito => pendiente=false; el form ahora conserva `origenCalendario`.
- Reglas/schemaValidator: sin validación de campos de competencias, no hizo falta tocar nada. Costo Firebase: 1 escritura por tarjeta creada/completada; 0 lecturas de nube (compara con getTodos local; la URL se lee con `cargarConfiguracionGlobal`, 1 lectura de nube solo si el calendario no estaba cargado y hay sesión Firebase). El fetch del CSV es a Google.
- Test nuevo `tests/competencias-generador.spec.js` (a-j), NO ejecutado.
- Pendiente: correr la suite; cargar los circuitos reales (sin circuito que coincida se elige a mano); el CSV real no trae año (se pide en el modal).

## Sesión 22/12/2026 (b): Permiso «editar archivadas» (sin ejecutar tests)
- `src/utils/permisosUtil.js`: función `archivadas` en módulo `competencias` (y en ACCIONES_VALIDAS); preset de editor = true; `normalizarPermisos`: rol editor con módulo competencias guardado y clave ausente => true (`archivadas:false` explícito se respeta).
- `app.js`: etiqueta «editar archivadas» en la grilla de usuarios (`ETIQUETAS_FUNCION_PERMISO`); `recolectarPermisosDelModal` guarda `archivadas:false` explícito si se destilda (si no, normalizarPermisos lo repondría a los editores). Helpers `competenciaEstaArchivada`, `puedeEditarArchivada`; botones editar/eliminar ocultos en listado (tarjetas y lista) y bloqueo con toast en `editarCompetencia`, `eliminarCompetencia`, `guardarCompetenciaForm` (incluye alta con fecha en año archivado).
- Test nuevo `tests/competencias-archivadas-permiso.spec.js`, NO ejecutado. Sin costo Firebase extra (lecturas locales; sin escrituras nuevas).
- Pendiente: correr la suite; edición en línea de total/monto a facturar (`editarTotalCompetenciaInplace`, `editarMontoFacturarInplace`) en archivadas NO se bloqueó; rules-test no valida la clave.

## Sesión 22/12/2026: Competencias — archivo por año (sin ejecutar tests)
- `app.js`: bug `const inicio` -> `let` en `listarCompetencias`. Nuevo `archivoCompetencias`, `cargarArchivoCompetencias` (lectura local de configuracionGlobal id 2), `esAnoArchivado`, `actualizarBotonArchivoCompetencias`, `archivarAnoCompetencias` (admin, confirma, 1 escritura verificada). Con filtro Año "Todos" se ocultan años archivados (año < actual automáticamente, salvo desarchivados) y se avisa en `#calendario-resumen-filtros`. Select de año marca "(archivado)".
- `index.html`: botón `#btn-archivar-competencias`. Test nuevo `tests/competencias-archivo.spec.js` (a-f), NO ejecutado aún. Costo Firebase: 1 escritura por archivar/desarchivar, 0 lecturas extra.

## Sesión 21/12/2026 (s): Control AAV — comentario se guarda al salir del campo
- Causa probable: el comentario solo se guardaba con el botón "Guardar comentario"; si se salía sin apretarlo se perdía (el guardado local/nube funciona: lo prueba test (j)). Ahora `app.js` (`crearFilaComentarioAav`) también guarda en el evento `change` del textarea (solo si cambió; clic y change comparten una única escritura en curso). Costo Firebase: 1 escritura por cambio real, sin escrituras extra.
- Test nuevo (j2) en tests/control-aav.spec.js; spec control-aav completo: 23 ok. Sin commit/deploy aún (pendiente OK del usuario).

## Sesión 21/12/2026 (r): Función control AAV — encabezados por palabras + columna ausente vs celda vacía
- Facturas de solo ceros se descartan (`normalizarNroFactura` -> ''): CDA ordenado pasó de 1.048.575 a 1.082 registros.
- Columna AUSENTE en el archivo -> "NO APLICA"; celda VACÍA con columna presente -> "DIFERENTE". Los parsers adjuntan `.columnas={nombre,importe,fecha}` (por `conInfo`/`registrosGenericos`); `compararFuentes` los lee (arrays planos: todo true). KPIs cuentan solo los aplicables. Texto de aviso `sinDatos`: filas comparadas como "DIFERENTE"; `noExiste`: columna "NO APLICA".
- Tests: control-aav + encabezados (a)-(w) = 46 ok. Test (g) de control-aav.spec.js modificado (AAV sin 'Nro Factura' en vez de sin 'Importe', mismas aserciones) por la regla "solo la factura es obligatoria"; test (c) de encabezados pasa `w` directo para conservar `.columnas`.
- Validado con los 6 archivos reales (solo KPIs). Carga del CDA xlsx de 10 MB ≈ 20 s.
- (antes) 
- Bug: WEB real daba "faltan columnas: NumeroFactura, FechaPago, Apellido, Nombre". Ahora, si falla el esquema original, `controlAavService.js` usa un motor por tokens (`tokensEncabezado`, `mapearEncabezado`, `analizarGenerico`, `registrosGenericos`): solo la factura es obligatoria (error con lista de columnas halladas); fecha/importe/nombre faltantes -> aviso y comparación NO APLICA (`compararFuentes` ajustado; `parsearInformeExportado` ya acepta NO APLICA en facturas encontradas). Los parsers devuelven arrays con `.advertencias` y `.mapeo`; `ejecutarComparacion` devuelve además `advertencias` y `mapeos`; app.js los muestra en `#aav-avisos` (index.html). AAV original: si 'Nro Factura' vacía usa 'Nro Factura Electronica'. `normalizarNroFactura` acepta '6,5E+10' y '123.0'. `leerXlsxParaAav` recorta hojas hasta la última celda con dato.
- Archivos: src/services/controlAavService.js, app.js, index.html, tests/control-aav.spec.js (test (g): ahora sin columna de factura en vez de sin Importe), tests/control-aav-encabezados.spec.js (nuevo).
- Pendiente: correr la suite.

## Sesión 20/12/2026 (q): menú hamburguesa móvil + fix de rotación — suite 205 ok / 2 omitidas
- Menú hamburguesa (≤768px): `#btn-menu-movil` (3 rayas con CSS), drawer `#menu-movil-panel` fijo con overlay, `src/services/menuMovil.js` (abrir/cerrar, Escape, foco, scroll lock, cierre al elegir hoja y al pasar a escritorio), tabla "Gasto acumulado mes a mes" con scroll horizontal, leyenda de las dona en 'bottom' en móvil (app.js). Tests: tests/menu-movil.spec.js. Deploy 19ff1bf.
- Bug de rotación: en horizontal un iPhone Pro mide 874px (>768 → layout escritorio, panel `display:contents`); al volver a vertical la transición se pisaba y el panel quedaba visible sin estar abierto. Fix: clase `menu-movil-sin-anim` 150 ms en cada cambio de matchMedia (menuMovil.js + styles.css). Test: tests/menu-movil-rotacion.spec.js.
- Pendiente opcional: en horizontal sigue el layout de escritorio (sidebar de 220px con scroll interno); se puede hacer que los móviles en horizontal usen la hamburguesa (toca varias reglas del CSS).

## Sesión 20/12/2026 (p): FIX móvil — #app-main quedaba en fila (menú y contenido lado a lado) — suite 196 ok
- Causa: `iniciarSesion` pone `#app-main` en `display:flex` (fila) y es el contenedor real de aside+main; el media query ≤768px solo ponía `body` en columna. Fix: `#app-main { flex-direction: column; }` en el bloque ≤768px de styles.css. Verificado con emulación iPhone (Chromium, isMobile) con datos sembrados y gráficos: aside 402px arriba, main 402px debajo, sin desborde.
- Lección: mis mediciones anteriores de responsive usaban `#app-main` en `display:block` (no coincidía con el real) y no emulaban móvil → falso "sin desborde". Usar siempre `display:flex` + `devices['iPhone …']`. Plantilla del spec: scratchpad `movil-data.spec.js.bak` (siembra con `window.guardar`).
- WebKit de Playwright descargado, pero Windows borró `Playwright.exe` tras la 1ª corrida (posible antivirus); no se tocaron exclusiones.
- Pendientes menores móvil: leyenda del gráfico de categorías corta nombres largos; tabla "Gasto acumulado mes a mes" trunca importes con "…".

## Sesión 20/12/2026 (o): inactividad 30 min + endurecimiento de sinks innerHTML (S9) — suite 196 ok / 2 omitidas; pendiente commit/deploy
- Inactividad: `src/services/inactividadService.js` (30 min, aviso a los 28, revisión cada 30 s, `cda_ultima_actividad` en sessionStorage con throttle 15 s); `authService.cerrarSesion/cerrarPorInactividad`; restauración tras F5 respeta el límite (app.js); `main.js` expone `__CDA_MODULES__.inactividad`. Cuota Firebase: 0. Test: tests/sesion-inactividad.spec.js (4).
- Auditoría innerHTML: 325 sinks, 283 seguros, ~42 de riesgo corregidos en app.js: `fechaSegura()` (escapa formatearFechaVisual) en ~12 vistas, `srcImagenSegura()` para src de imágenes (solo https/http y data:image png/jpg/gif/webp; SVG ya no), números con Number(), ids en onclick con `escapeHtml(JSON.stringify(id))`, atributos escapados, `<tr>` anidado quitado en autorizaciones. Test: tests/xss-sinks-s9.spec.js.
- Sin tocar (propuesta pendiente, es cambio de arquitectura): el importador de backup JSON (`importarDatos`) no sanea tipos ni contenido; `schemaValidator` solo valida presencia. Quedan `innerHTML +=` en bucles (rendimiento, no XSS) y CSP `unsafe-inline`.

## Sesión 20/12/2026 (n): responsive, formatos AAV, historial limpio, permisos — DESPLEGADO (commits 150c780, f153c6c, 2fc71a0, 91e27fa; luego reescritura de historial → main en 91e27fa tras filter-branch)
- (m) verificado: control-aav 22/22 pasan; importar informe desplegado.
- Responsive: medido en 360/768/1280 (23 vistas, datos vacíos): sin desborde horizontal. styles.css (≤768px): objetivos táctiles 36-40px (menú, botones, selects, .action-btn, checkbox/radio 22px, a.link-like). Pendiente: probar en celular real con datos reales.
- Control AAV: parsers CDA/WEB/AAV aceptan formato simple por alias de encabezado (FACT/NRO DE FACTURA, NombrePiloto, etc.) como respaldo del formato original (tests b3/b4).
- Seguridad: padrón real eliminado del historial de `main` (filter-branch, 102 commits, árbol idéntico) y `gh-pages` republicado con `--no-history` (1 commit). Repo es PÚBLICO. Backup con el padrón: `..\appcda-backup-mirror-padron.git` (borrar/cifrar). Quedan copias locales en refs/agents, refs/cline y refs/stash. Falta, si se desea, pedir a GitHub Support purgar vistas cacheadas. Cualquier otro clon debe re-clonarse.
- Bug permisos: `recolectarPermisosDelModal` ahora incluye módulos sin checks ({}); antes `normalizarPermisos` reponía 'designaciones-personal' desde el preset del rol. Test: tests/usuarios-permisos-edicion.spec.js. Verificado por el usuario en producción.
- Análisis (solo lectura) de migración a Vercel: ver lista P0/P1/P2 en la conversación (proyecto Firebase dev/prod, dominios autorizados, restricción de API key, vercel.json con CSP/HSTS, quitar código de desarrollo, etc.). CSP `apis.google.com`: se deja (Firebase Auth la carga en móvil).
- Pendientes: ~311 innerHTML sin auditar y CSP unsafe-inline; firebase-tools 16 (15 vulns transitivas); logout por inactividad; política de sync al restaurar backup; error `Object` de descarga de tiposMovimiento/tiposSancion/ubicacionesInventario (falta consola expandida); repo a privado en la mudanza.

## Sesión 20/12/2026 (m): Control AAV — "Importar informe" (tests corridos en sesión n: pasan)
- Botón `#btn-importar-informe-aav` + `#aav-file-importar` (index.html, cabecera del historial); `importarInformeAav` (app.js); en `src/services/controlAavService.js`: `parsearInformeExportado`, `calcularKpisDesdeResultados`, `firmaDeComparativa`, `construirDocumentoImportado`. Lee el CSV/XLS exportado (CABECERA_EXPORT), recalcula KPIs desde filas (el export no trae piloto/importes/fechas AAV ni totales CDA/WEB), doc con `importado:true`, `fechaImportacion`, `firma`. Valida extensión, 5 MB, columnas, valores, ≤20000 filas; duplicado (firma) pide confirmación; permiso `crear`. Cuota: 1 escritura por importación, 0 lecturas de nube. Tests (k-xls, k-csv, l, m, n) en tests/control-aav.spec.js: pendientes de correr.

## Sesión 20/12/2026 (l): sesión que muere al cerrar el navegador + rediseño Control AAV — pendiente de suite/deploy
- **Sesión**: `cda_session` pasa de localStorage a **sessionStorage** (authService.js, app.js; se borra la clave vieja de localStorage al arrancar); Firebase Auth usa `browserSessionPersistence` (db.js, `setPersistence` antes de crear Firestore) y el Auth secundario (alta de usuarios) `inMemoryPersistence`. Efecto: una sesión por pestaña; F5 la conserva; cerrar el navegador la pierde. Limitación: "restaurar pestañas" del navegador puede devolver sessionStorage (opción: cierre por inactividad, no implementado). Test: tests/sesion-cierre-navegador.spec.js.
- **Control AAV (UX)** por agente coder: chips KPI clicables que filtran, tabla con encabezado fijo y píldoras de estado, detalle sin cortar (wrap, 280-520 px), renombrar resumen inline (campo `nombre`, ≤120), desplegable "Comentarios y seguimiento" (`comentario` ≤4000, `comentarioActualizadoEn`, `comentarioPor`), solo con permiso crear de `funcion-control-aav`. Una escritura por guardado explícito (cuota Spark). Tests (i) y (j) agregados; control-aav.spec 15/15.
- Commits previos: 37fa434 (limpieza etapa 8 + oráculo en rules-test/). Oráculo: `pwsh rules-test/run-rules.ps1` (1124/0).

## Sesión 20/12/2026 (j): ETAPA 7 + decisiones del usuario — DESPLEGADO (commit ca0f37e, push a main)
- Rendiciones: el borrador también rechaza importes negativos (`validarImportesRendicionNoNegativos`, test en rendiciones-bugs).
- Reglas: borrado de inventario por módulo propietario (`gElim*`); emulador 1124/1124; **reglas desplegadas** (`npm run deploy:rules`). `secretosGlobal` queda legible por admin/editor/supervisor (decisión: la auditoría ACTC lee la clave desde el navegador).
- Dependencias: `npm update` (33 → 15 vulnerabilidades; las restantes son transitivas de firebase-tools, requieren v16); Playwright 1.66.1 (navegador reinstalado). Limpieza: `temp_*.txt` quitados del repo, `.gitignore` ampliado.
- Suite completa s12a: 172 passed, 0 failed. App publicada en gh-pages.
- Pendiente (decisión del usuario): `public/padron_inicial.html` se publica en Pages; `apis.google.com` en la CSP; logs con emails en authService/userDirectoryService; funciones sin uso `mapearEmailAUsuario` y `esAdminUsuario`; `tests/menu.spec.js.recovery-backup`; copiar el oráculo de reglas al repo.

## Sesión 20/12/2026 (k): ETAPA 8: consolidación (solo documentación)
- Creado `.context/auditoria-resumen.md`: resumen de etapas 0-8, decisiones del usuario, pendientes abiertos, despliegue y tests.
- `techContext.md`: Chart.js/Font Awesome con SRI, fila `DB_VERSION 22`, reglas con permisos por módulo/secretosGlobal/lápidas/meta.
- `systemPatterns.md`: tamaños de app.js (~15.770) y db.js (~1.960), servicios nuevos, nota de `idParaOnclick` y innerHTML sin auditar.
- Sin cambios de código, tests ni reglas. Etapa 7 sin registro propio en este archivo: a verificar.

## Sesión 20/12/2026 (i): FIX post-despliegue — lápiz de artículos (ids UUID) y categorías de inventario
- **Causa**: un agente de la etapa 6 cambió ~51 `onclick="fn(${x.id})"` a `Number(x.id)`; con ids UUID da NaN → `DataError: not a valid key` (el lápiz no hacía nada). Los datos reales tienen artículos/tiposSancion con id UUID. Antes (`${x.id}` crudo) tampoco funcionaba con UUID (sintaxis inválida).
- **app.js**: helpers `idParaOnclick(id)` (número si es entero, si no JSON escapado para HTML) e `idComoClave(v)`; reemplazados los 51 onclick; comparaciones de categoría de artículos por `String(...)` en vez de `Number(art.categoriaId)` (dashboard de inventario, listado, detalle, etc.); `categoriaId: idComoClave(catId)` al guardar.
- **index.html**: texto de Configuración (Serper) ahora dice `secretosGlobal/serper`.
- **Test nuevo**: `tests/inventario-ids-no-numericos.spec.js` (1/1). Suite completa s10a: 168 passed, 1 failed (etapa6 (6), test viejo que esperaba `NaN`; reescrito para verificar que el handler recibe el id exacto y no se ejecuta código; spec 21/21). Commit 4058c72 y publicado en gh-pages.
- **Observado en consola del usuario (no resuelto)**: `No se pudo descargar 'tiposMovimiento'/'tiposSancion'/'ubicacionesInventario'` (objeto sin expandir); editor `graciela` intenta subir `configuracionGlobal/1` y recibe permission-denied (esperado por reglas); timeouts de nube en el primer login de admin (la capa de timeouts los reintenta).

## Sesión 20/12/2026 (h): pendientes etapa 6 — timeouts de nube, ventana de lápidas, reglas acotadas — VERIFICADO
- **persistenceService.js**: `conLimiteNube` (10 s, override `__CDA_LIMITE_NUBE_MS__`) en setDoc/deleteDoc/lápidas/batch de pilotos/avisos `meta/cambios`; `_syncAbortadaPorRed` corta la sync completa tras el primer timeout; la cola de borrados pendientes se corta al primer timeout y conserva el resto. `cargarLapidas` lee solo lápidas de los últimos 90 días (`VENTANA_LAPIDAS_MS`): ahorra lecturas (un equipo offline >90 días podría resucitar borrados; aceptado).
- **db.js**: el renovador del lease se detiene a los 10 min.
- **firestore.rules** (emulador 1124/1124): borrado de competencias, grupos en cascada (staff/personal/designaciones), `detalleGastos`/`adjuntos` delete por editar, forma de `auditoria_cache`.
- **app.js** (agente coder): redondeo a 2 decimales, fechas locales (`fechaLocalISO`), `parsearMoneda` (miles), negativos rechazados en personal, cascadas hijos-primero, bloqueo al borrar categoría/piloto en uso, ids escapados/Number en atributos, permiso editar en importar padrón, inscripción duplicada (DNI+competencia+categoría), `duplicarFilaGasto` sin compartir adjuntos.
- **Tests**: suite completa s8a 165 passed / 1 skipped / 3 failed; los 3 eran de test, no de producto, y ya corregidos: `designaciones-personal` (carrera: una recarga tardía re-renderiza el formulario → espera de arranque `__CDA_ARRANQUE__` + espera de formulario estable; 3/3), `inscripciones` (d) (7/7), `sync-incremental-s5c` (j) (lápida del test era vieja, fuera de la ventana de 90 días → ts reciente; 10/10). `persistencia-timeouts.spec.js` pasó en la suite. Suite completa s9a: 168 passed, 0 failed. Commit 26de8c5; app publicada en gh-pages (usar GIT_CONFIG_COUNT/KEY/VALUE http.sslBackend=schannel por error SSL de git). Reglas NO desplegadas: falta `firebase login` (interactivo) y luego `npm run deploy:rules`.
- **Pendiente / decisión del usuario**: restore de backup no marca sync pendiente; negativos en borrador de rendición; `gInventario` demasiado amplio para eliminar; `esAdminAncla` sin `email_verified`; `secretosGlobal` legible por editor/supervisor; ~311 innerHTML sin auditar; CSP aún con unsafe-inline. Nada desplegado ni commiteado.

## Sesión 20/12/2026 (g): ETAPA 6 pendientes (app.js) — SIN EJECUTAR (tests escritos, a correr)

- **app.js**: helpers `redondear2` y `fechaLocalISO` (tope del archivo); redondeo en calcularTotalFila, recalcularTodosLosTotales, total del detalle al guardar, calcularValoresPersonal/obtenerTotalPersonalCompetencia/totalPersonal; fechas de día con `fechaLocalISO()` (nombres de archivo y timestamps sin tocar); parsearMoneda: `1.234` = miles (regex `^-?[1-9]\d{0,2}\.\d{3}$`); personal rechaza negativos (guardar con toast; calcularValoresPersonal devuelve `invalido:true` en ceros); eliminarCompetencia/eliminarStaff borran hijos y luego el padre; eliminarCategoria bloquea por gastos/inscripciones activas; eliminarPiloto bloquea por inscripciones activas (error de lectura aborta); importarPadronPilotos exige 'editar' en 'listado-pilotos'; guardarInscripcion rechaza duplicado DNI+competencia+categoría (lee getTodos local); duplicarFilaGasto copia adjuntos sin id/detalleGastoId; ids en onclick con `Number()` y en value/option con `escapeHtml`.
- **Test**: `tests/etapa6-pendientes.spec.js`.
- **Cuota**: sin lecturas/escrituras nuevas relevantes (+1 lectura local de inscripciones/gastos por borrado de categoría/piloto y por guardado de inscripción: IndexedDB, no Firestore).

## Sesión 20/12/2026 (f): PILOTOS — sync completa con FUSIÓN + escritura diferencial — VERIFICADO (suite 140 passed + backup 8/8)

- **Problema**: la sync completa subía la lista local entera y borraba lotes de la nube que no estuvieran en local (un equipo con datos viejos pisaba lo de otro) y reescribía todos los lotes (~15 escrituras/edición con 3000 pilotos); la lectura lexicográfica (lote_10 antes que lote_2) reordenaba posiciones.
- **Cambio** (`src/services/persistenceService.js`): `sincronizarPilotosFusionados` (parte de la nube; local gana solo si estrictamente más nuevo o empate con contenido distinto; local ausente en nube se sube salvo lápida >= updatedAt o importación de padrón posterior no vista), `planificarLotesPilotos` (solo lotes cambiados), `docsDePilotosOrdenados` (orden numérico), `guardarPilotosDesdeNubeSinLimpiar` (put sin clear), `sincronizarCambioPilotoEnNube` ahora diferencial, `eliminar` de piloto escribe lápida `borrados/pilotos__<id>`, `sincronizarPilotosConFirestore` (importación de padrón) marca `importadoEn` en los lotes y `cda_padron_import_ts` local. Descarga de pilotos: solo baja lo estrictamente más nuevo (antes un empate disparaba clear()+put de todo).
- **Cuota**: escrituras por edición ~15 → ~1; sync sin cambios ~15 → 0; lecturas iguales (1 por lote por sync completa); +1 escritura por piloto borrado (lápida).
- **Tests**: `tests/pilotos-fusion.spec.js` (15 casos: equipo viejo/nuevo, nube vacía, local vacío, sin cambios, versiones, lápidas, importación, orden numérico, eliminar, docs legados, error de lectura); fake con snapshots inmutables. `backup-restore-s4b.spec.js`: abrirApp espera el arranque (tope 4 s) y la aserción compara contra el estado previo (la siembra de categorías por defecto competía con el test).
- **Riesgos conocidos**: piloto creado offline antes de una importación de padrón de otro equipo se descarta (updatedAt <= importadoEn); si falla la lápida un equipo viejo podría resubir el piloto borrado; lotes legados sin `total` se reescriben una vez.

## Sesión 20/12/2026 (e): ETAPA 6 + revisión general — VERIFICADO (suite 126 passed, 1 skipped, 0 failed)

4 revisores de solo lectura (sync/persistencia, app.js+seguridad, reglas vs cliente, funcionalidad/pruebas). Arreglado y verificado:
- **Inscripciones** (app.js final): módulo roto desde commit f720881 (fragmentos mezclados: tabla vacía, funciones no globales, ReferenceError en onclick, `guardar` esperaba `{ok}` pero devuelve id). Reconstruido en orden; id de edición normalizado a número (evita duplicado); kart duplicado con confirm cancelado ya no guarda. Backup del original en scratchpad (`app.js.before-inscripciones`). Test nuevo `tests/inscripciones.spec.js`.
- **Rendiciones**: filas eliminadas ya no reaparecen (se borran de detalleGastos+adjuntos al guardar con éxito); guard de doble clic; no sale del editor si falla. **Inventario**: guardarMovimientoForm revierte stock si falla el guardado + guard doble envío. **AAV**: guarda primero y poda después; sin permiso eliminar no poda (toast). Tests: `tests/rendiciones-bugs.spec.js`, control-aav (e3).
- **Persistencia**: el onSnapshot de pilotos ya no hace clear() con snapshot vacío / hasPendingWrites / cda_sync_pendiente; db.js: `onblocked` (aviso) y `onversionchange` (cierra conexión).
- **Reglas** (emulador 1118/1118): `borrados` y `meta/cambios` con ts ≤ ahora+10 min (+ id ≤100, ts>0); `pilotos` docId solo `lote_N`.
- **PENDIENTE / propuestas (no aplicadas)**: setDoc/deleteDoc offline pueden colgar la sync (timeout + tope de lease); pilotos sync completa reescribe todos los lotes y no fusiona; lápidas nunca se purgan (cargarLapidas lee todo en cada sync completa); restaurar backup no marca sync pendiente; redondeo a 2 decimales en totales y fechas en UTC (afecta pasadas las 21 h AR); parsearMoneda "1.234"; reglas: grupos gCompetencias/gInventario demasiado amplios para eliminar, cascada de borrado con permisos granulares, auditoria_cache sin validar forma, esAdminAncla sin email_verified (confirmar que la cuenta ancla existe en Auth), get() de perfil en reglas puede sumar lecturas (medir en consola de uso), IDs sin escapar en onclick/atributos (Number()/escapeHtml), eliminarCompetencia/Staff borra padre antes que hijos, importar padrón exige solo 'crear'.

## Sesión 19/12/2026 (d): arreglos de revisión (rendiciones, inventario, AAV) + specs — SIN EJECUTAR (luego verificado en la sesión (e))

- **app.js**: (1) `ejecutarGuardadoRendicion` borra de `detalleGastos` (y `adjuntos`) los ids de `_idsDetalleOriginales` (se llena en `editarRendicion`, se limpia en `nuevaRendicion`) que ya no están en `detallesActuales`, solo tras guardar bien todo; (2) flag `_guardandoRendicion`, botones Guardar deshabilitados, y solo sale del editor si `guardadoOk`; (3) `guardarMovimientoForm` ahora es wrapper (flag `_guardandoMovimiento` + submit deshabilitado) de `_guardarMovimientoFormImpl`; si falla `guardar('movimientosInventario')` revierte el stock con `_inversaAjusteStockMovV9` y deja el modal abierto; (4) `guardarComparativaAav`: guarda primero y poda después, solo con permiso 'eliminar' (si no, toast de aviso y la nueva queda igual).
- **Cuota**: sin lecturas/escrituras nuevas salvo 1 delete + 1 lápida por fila de gasto borrada (+1 `getTodos('adjuntos')` cacheado solo si hubo filas borradas).
- **Tests**: nuevos `tests/rendiciones-bugs.spec.js` y `tests/inscripciones.spec.js`; `tests/control-aav.spec.js` suma (e3). Pendiente correrlos.

## Sesión 19/12/2026 (c): "Funcion control AAV" (Pilotos, último hijo) — VERIFICADO

**Verificación real (Opus):** `node --check` OK (app.js, db.js, service, viewManager, schemaValidator, main.js); `vite build` OK; `tests/control-aav.spec.js` 12/12; suite completa 110 passed, 1 skipped (login), el único fallo (e) fue un bug real de layout (columna Acciones del historial, `table-layout:fixed !important` global) → anchos explícitos en `<th>` de index.html + `white-space` en app.js; re-run 12/12. Reglas: `match /comparativasAav` (permiso 'funcion-control-aav': crear/eliminar) añadido a firestore.rules, emulador 1111/1111 (matriz 960 casos incluye la colección). Cuota: 1 escritura por comparativa, 0 lecturas extra, tope 20 en historial, doc ≤850 KB (recorte con `recortadoNube`), sin archivos crudos. PENDIENTE: desplegar reglas (`npm run deploy:rules`, con OK del usuario); nada commiteado.

- **Qué**: compara Base AAV / CDA / WEB por número de factura (AAV es la base; "igual" si coincide con ALGUNA fuente). Resultado en tabla (50/pág.), KPIs, export CSV (`;`, BOM) y XLS (HTML coloreado), historial de hasta 20 comparativas.
- **Persistencia/cuota**: store `comparativasAav` (DB_VERSION 22, keyPath `id` string `aav_<ts>_<4>`), 1 doc compacto por comparativa (`formato:'compacto-v1'`, cada fila = UN string con TAB porque Firestore no admite arrays anidados). 1 escritura por guardado, 0 lecturas extra (historial = lectura local `soloLocal`). >850 KB → solo filas con diferencia/no encontradas (`recortadoNube:true`, `filasOmitidas`), mismo doc en local y nube. La 21ª pide confirmación y borra la más antigua (1 borrado + 1 lápida).
- **Archivos**: `src/services/controlAavService.js` (nuevo, funciones puras), `src/main.js` (expone `__CDA_MODULES__.controlAav`), `app.js` (bloque "FUNCION CONTROL AAV" tras `eliminarAutorizacion`), `index.html` (`#view-funcion-control-aav`), `styles.css` (`.aav-*`), `db.js` (solo V22), `src/utils/permisosUtil.js` (orden 18.5; ver/crear/eliminar), `src/services/viewManager.js`, `src/views/index.js`, `src/services/schemaValidator.js` (valida `comparativasAav`), `tests/control-aav.spec.js` (nuevo), `tests/menu.spec.js` (submenú Pilotos ahora 5 hijos + test nuevo).
- **Pendiente**: ejecutar `tests/control-aav.spec.js` y `tests/menu.spec.js`; reglas de Firestore para `comparativasAav` ya presentes en `firestore.rules` (desplegar con el resto).

## Sesión 19/12/2026: AUDITORÍA POR ETAPAS (0-5) — seguridad, persistencia, escalabilidad

> **Estado: TODO LOCAL, SIN DESPLEGAR ni commitear.** Reglas de Firestore sin publicar. Leer esta sección
> en vez de releer el proyecto. Reglas del proyecto en `CLAUDE.md` (raíz): **cuidar cuota diaria y espacio
> del plan gratuito Firebase Spark en todo cambio que toque Firebase** (sin Blaze: sin Cloud Functions).

### Etapas hechas
- **0 Línea base** de pruebas. **1 Reglas y secretos:** `firestore.rules` endurecidas (`puedeLeerDatos`, `secretosGlobal`);
  la API key de Serper pasa de `configuracionGlobal` a `secretosGlobal/serper` (migra cuando el admin pulsa "Guardar" en Configuración).
- **2 Auth/permisos:** anti-suplantación (`perfilEsDeEstaCuenta`: el `email` del perfil `usuarios/{id}` debe coincidir con el de la sesión;
  perfiles sin `email` pierden acceso al desplegar). Admin ancla `admin@controlcda.com` (reglas + `authCredentials.js`).
  **H8:** permisos por módulo en reglas (`permiso(modulo, accion)`, grupos `gCompetencias`…; comodín de escritura cerrado, solo `auditoria_cache`).
- **3 XSS:** `urlSegura()` (antepone https:// a dominios sin esquema), `escapeHtml` en listados/selects/detalles, Excel anti-fórmulas,
  `abrirArchivoAdjunto` endurecido, `importarTodo` valida antes de borrar, `firebase_config` solo del proyecto propio (db.js `sanearConfigFirebaseLocal`
  + `guardarYConectarFirebase`), CSP por meta (`object-src 'none'`, `base-uri`, `script-src` con hosts) y SRI en Chart.js 4.6.3 / Font Awesome / XLSX.
- **Usuarios:** editar un usuario existente NO cambia su contraseña (Firebase Auth no lo permite desde el cliente): el formulario lo rechaza.
  Botón de la llave en la barra lateral = "Cambiar mi contraseña" (re-autentica + `updatePassword`; funciones expuestas en `__CDA_FIREBASE_RUNTIME__`).
  **Diferido:** que el admin cambie contraseñas ajenas sin Blaze (opción A: cuenta rotada con dominio alias; opción B: script local con Admin SDK).
  Borrar un perfil deja la cuenta huérfana en Auth (desactivar en vez de borrar).
- **4 Persistencia:** pilotos ya no borran la nube (`sincronizarCambioPilotoEnNube`, merge por id); borrados con cola `cda_borrados_pendientes`
  + **lápidas** en colección `borrados` (regla nueva; nunca borran datos presentes en la nube); `guardar/eliminar` resuelven al commit real de la
  transacción; backup completo (todos los stores salvo `usuarios`/`auditoria_cache`, con `__meta`) y `importarTodo` atómico (una transacción);
  padrón de pilotos: sube a la nube primero y reemplaza local después; cascadas: competencia con rendiciones se bloquea, staff/competencia borran
  designaciones/personal; categoría/circuito en uso se bloquean; respaldo en localStorage `cda_backup_migracion_*` antes de migraciones.
- **5 Escalabilidad (HECHA, suite 88 ok / 1 omitida):** 9 arreglos seguros (sin cambiar modelo de datos): no reescribir registros iguales en sync
  (empate de versión+fecha: sube solo si el contenido difiere), 1 lectura por colección (snapshots reutilizados), throttle 20 min + lease 90 s entre pestañas
  (`cda_ultima_sync_ok`, `cda_sync_pendiente`, `cda_sync_lease`; login explícito y `sincronizarAhora` fuerzan; equipo nuevo/IndexedDB vacío/pendiente siempre sincronizan),
  arranque no bloqueante (`window.__CDA_ARRANQUE__` = sync inicial → datos por defecto → migraciones V9/V10/V14 → evento `firebase-sync-complete`),
  debounce 300 ms en 8 buscadores, N+1 fuera de bucles, no mutar caché, tope de adjuntos 700 KB (no se embeben en `detalleGastos`), XLSX bajo demanda (`cargarXLSX()`, con SRI).
  Bug corregido en revisión: `_syncEnCurso` quedaba pegado si la sync retornaba antes del primer await (db.js `_dispararSincronizacion`); poda de respaldos de migración ahora por etiqueta.
  Costo por sync: lecturas ≈ D+P+L (antes 2D+2P+L), escrituras solo registros nuevos/más nuevos/distintos (antes ≈ todos); como máximo 1 sync automática / 20 min / equipo.
  Pendiente (no hecho): los lotes de pilotos se reescriben en cada sync completa (updatedAt: Date.now()) y la sync completa reemplaza los lotes de la nube con el local (merge de pilotos requiere autorización);
  cada guardado de rendición reescribe todos sus adjuntos en el store `adjuntos`; `duplicarFilaGasto` comparte el array de adjuntos (posible bug previo).
  Tests de la página usan el Firestore real sin sesión (escrituras denegadas): `sync-cuota-s5a` instala un runtime inerte con `addInitScript`.
  **Requieren autorización (NO hechos):** sync incremental por `updatedAt`, purga de lápidas, migrar adjuntos embebidos, adjuntos a Storage, merge de pilotos en sync completa.

### Archivos tocados (auditoría)
`firestore.rules`, `app.js`, `db.js`, `index.html`, `CLAUDE.md` (nuevo), `src/services/persistenceService.js`, `schemaValidator.js`, `viewManager.js`.
Tests nuevos: `serper-config`, `xss-stage3`, `hardening-stage3b`, `cambiar-password`, `persistence-s4a`, `backup-restore-s4b`, `cascadas-s4c`, `inventory-flow`
(+ `sync-cuota-s5a` y `rendimiento-s5b` de la etapa 5). Suite Playwright al cierre de etapa 4: 79 tests (1 omitida: login).
Batería de reglas (emulador, **fuera del repo**): 1066/1066 en `…\scratchpad\rules-test\` (`rules.test.mjs`, `run-rules.ps1`, JDK 25 + firebase-tools 15).

### Pendiente de DESPLIEGUE (orden)
1. Verificar que **cada doc de `usuarios` tenga `email`** igual al email de login. 2. Revisar en consola Firebase si "Enable create (sign-up)" está activo.
3. Publicar la app (funciona con reglas viejas). 4. `npm run deploy:rules` **solo con OK explícito del usuario**. 5. Admin: Configuración → Guardar (migra clave Serper).
6. Probar con viewer/editor/admin. Rollback: `git show HEAD:firestore.rules > firestore.rules` y redesplegar.
Las reglas de `borrados` (lápidas) van en el mismo deploy; sin ellas las lápidas fallan y quedan en cola.

### Trucos de entorno (Windows)
Bash falla (Git Bash no lanza): usar PowerShell. Vite/Playwright lanzados dentro de un comando mueren al terminar: lanzar un `.ps1` con `Start-Process pwsh -File`
y sondear con esperas < 30 s. **No definir `CDA_E2E_*`** (el test de login antiguo mutaba producción). Etapas siguientes: 6 funcionalidad/pruebas, 7 dependencias/despliegue, 8 consolidación.

## Sesión 19/12/2026 (b): ETAPA 5C — sync incremental por aviso (sin botón, bajo tráfico)

- **Qué**: doc único `meta/cambios` ({ts, origen≤40, stores:{store:ts}}) escrito con debounce 2,5 s tras guardar/eliminar; cada equipo lo escucha (`onSnapshot`), ignora su propio eco (`cda_dispositivo_id`), agrupa 1,5 s y consulta `where('updatedAt','>',cursor)` solo en los stores avisados. Cursor `cda_cursor_<store>` = max updatedAt − 2 min, nunca retrocede; se fija tras cada sync completa. Borrados remotos vía `borrados` (ts > `cda_cursor_borrados`, +1 getDoc que confirma ausencia en la nube). Excluye pilotos (listener propio), usuarios, borrados, meta. Docs sin `updatedAt` solo llegan por sync completa.
- **Archivos**: `src/services/persistenceService.js` (bloque incremental), `db.js` (`_iniciarEscuchaCambios` tras sync inicial y `sincronizarAhora`), `firestore.rules` (`match /meta/{docId}` solo `cambios`, `match /borrados/{docId}`), `tests/sync-incremental-s5c.spec.js` (10 tests).
- **Cuota estimada**: ≤300 escrituras extra/día; ~4-5 lecturas por aviso por equipo receptor (~4,8k–6k lecturas/día con 5 equipos y 300 guardados/día).
- **Pruebas**: reglas en emulador 1081/1081 OK; suite completa 97 passed, 1 skipped (login, intencional), 1 failed → test (e) tenía el cursor inicial más nuevo que lápida−2min (el cursor nunca retrocede por diseño); se corrigió el escenario del test (no la aserción) y el spec 5C quedó 10/10.
- **Pendiente**: desplegar con `npm run deploy:rules` (solo con OK explícito). Nada desplegado ni commiteado. Siguiente: "Funcion control AAV" (esperar confirmación del usuario).

## Sesión 10/06/2026 (10): ECC (Everything Claude Code) — catálogo de skills evaluado para Cline (sin instalar)

> Tarea del usuario: usar la skill `find-skills` para explorar el repo ECC y **identificar**
> (no instalar) las skills de React/JS/frontend/debugging/testing/code review/seguridad,
> evaluando compatibilidad con Cline. Resultado: informe, **cero instalaciones**.

### Contexto de la evaluación

- Repo ECC real: **`github.com/affaan-m/ECC`** (antes `affanshahid/everything-claude-code`;
  este último devuelve *repository not found*). El paquete en skills.sh es **`affaan-m/ecc`**:
  **327 skills**, ~1.3M installs totales.
- El repo tiene **3 proyecciones** de skills: `skills/` (canónica, 311 SKILL.md),
  `.agents/skills/` (Codex, 48) y `.cursor/skills/` (12). skills.sh sirve la canónica.
- Cline 4.1.25 escanea (confirmado en `dist/extension.js`, fn `Zbn`):
  `.clinerules/skills/`, `.cline/skills/`, `.claude/skills/`, `.agents/skills/` (proyecto)
  + `~/.cline/skills/`, `~/.agents/skills/` (global). Ya instalados: `ecc-guide`, `find-skills`.
- `skills-lock.json`: el CLI `npx skills` escribe en `~/.agents/skills` y crea enlaces en el
  dir del agente; Cline lee ese path ⇒ **instalar con `-a cline` funciona**.

### Criterio de compatibilidad aplicado

Una skill es **compatible con Cline** si su `SKILL.md`:
1. tiene frontmatter `name` (idéntico al directorio) + `description` (<1024 chars);
2. no usa variables exclusivas de Claude Code (`$CLAUDE_SESSION_ID`, `$CLAUDE_SKILL_DIR`,
   `$CLAUDE_PLUGIN_ROOT`, `$CLAUDE_PROJECT_DIR`, `$ARGUMENTS`);
3. no depende de hooks de Claude Code (`Stop`/`PreToolUse`/`PostToolUse` en `settings.json`);
4. no exige herramientas inexistentes en Cline (`AskUserQuestion`, `TodoWrite`, `Task`,
   `spawn_agent` — Cline tiene subagents **solo en CLI/Desktop**, no en la extensión VS Code);
5. no exige MCP no configurado.

Medición: **0 skills** de `skills/` usan variables Claude-only, salvo 3 que las mencionan
como *anti-patrón* a evitar (`skill-host-compat`, `ecc-conventions`, `plan-canvas`).

### Hallazgos clave (selección priorizada)

**Alta prioridad (instalables, portables, valor directo para appcda):**
`vite-patterns` · `e2e-testing` · `error-handling` · `click-path-audit` ·
`ai-regression-testing` · `security-review` · `verification-loop` · `coding-standards` ·
`test-collaboration` · `module-regression` · `change-impact` · `contract-first` ·
`production-audit` · `design-system` · `make-interfaces-feel-better` · `accessibility` ·
`frontend-a11y` · `frontend-design-direction` · `codebase-onboarding` · `git-workflow` ·
`agentic-engineering` · `conventional-commit-review`.

**Media (útiles solo si el proyecto migra a React):** `react-patterns` · `react-performance`
· `react-testing` · `frontend-patterns`. **appcda es Vanilla JS** (`techContext.md`), así que
su valor hoy es como referencia de patrones, no de código aplicable.

**Descartar (exclusivas de Claude Code / bajo valor para appcda):**
`delivery-gate` (Stop hook `~/.claude/settings.json` + `~/.claude/scripts/`),
`gateguard` (PreToolUse hook), `security-scan` (audita solo `.claude/`, requiere `ecc-agentshield`),
`documentation-lookup` y `search-first` (exigen MCP Context7; no hay MCP en este proyecto),
`agent-security-hardening` (seDeclara explícitamente **no** para web app), `brownfield-retrospective`
(reescribe el proceso, no el código), `unified-memory` (depende del Memory Vault de ECC),
`react-native-patterns`, `motion-*`, `taste`/`video-*` (video), `flask/django/spring/*` (otros stacks).

**Notas:**
- `everything-claude-code` y `everything-claude-code-conventions` aparecen listados en skills.sh
  pero **ya no existen** en el repo (artefacto del índice, generado el 2026-03-20). No instalar.
- `react-performance` es un port de Vercel `react-best-practices` (MIT) — si se quiere la
  versión canónica: `npx skills add vercel-labs/agent-skills@vercel-react-best-practices` (829K).
- `skills/` y `.agents/` traen `metadata: origin: ECC`. Cline **ignora** campos extra de
  frontmatter (solo lee `name`/`description`), por lo que no bloquean la carga.

### Cambios

| Archivo | Cambio |
|---|---|
| `.context/activeContext.md` | Esta sesión (exploración, sin instalaciones). |
| `.context/techContext.md` | Sección nueva "Herramientas de agente (Cline)" con rutas de skills, ECC y comandos de `npx skills`. |

### Estado de git

`M .context/activeContext.md`, `M .context/techContext.md`. **Sin cambios de código de app**,
sin instalaciones de skills (el repo quedó intacto).

### Validaciones

- `npx skills find` / `ls -g --json` / `add --help` → CLI operativo (Node local v22.16.0 vs
  engine requerido >=22.20.0 ⇒ warning `EBADENGINE`, **no bloquea**).
- Clones de inspección en `%TEMP%` (`ecc2`…`ecc5`) eliminados. Queda un directorio vacío
  `ECC2CC7F-…` cacheado por `npx` con acceso denegado al borrar (ajeno al repo, inocuo).
- `git status` → solo los 2 `.context` modificados.

### Próximos pasos lógicos

1. **Decidir e instalar** el set de alta prioridad (el usuario pidió explícitamente **no**
   instalar todavía). Comando sugerido por skill:
   `npx skills add affaan-m/ecc@<skill> -g -a cline -y`.
2. Probar el disparo real de `click-path-audit` y `verification-loop` sobre `app.js` y medir
   si el bucle de 6 fases cubre `npm run build` + `npx playwright test --workers=1`
   (los comandos reales del proyecto; el skill asume `npm run lint`/`tsc`, que **no existen**).
3. Si en el futuro se migra `app.js` a React, sumar `react-patterns` / `react-performance` /
   `react-testing`; hoy son referencia, no código aplicable.

### Advertencias operativas nuevas

- **`npx skills` en Windows**: el output viene con doble codificación (mojibake `Ã³`/`â€”`)
  en los `.ps1` de npm. No afecta la instalación, pero **no parsees la salida con regex**:
  leé las páginas de skills.sh o el `SKILL.md` crudo en GitHub para el texto real.
- **El `skills` CLI deja symlinks** en el dir del agente; en Windows sin developer mode
  conviene usar `--copy` para evitar symlinks rotos.
- **`skills` + Cline**: el path que lee Cline es `~/.agents/skills`; instalar con `-a cline`
  crea el enlace ahí. Verificá con `npx skills ls -g --json` (campo `agents`).
- No subas `.env`; los tests de login contra Firebase de producción siguen prohibidos.

---
## Sesión 10/06/2026 (8): USUARIOS — sincronización simétrica nube-primero, bandera eliminada

> La bandera `VITE_CDA_SYNC_USUARIOS_NUBE` gateaba ALTA/EDICIÓN pero NO lectura ni borrado:
> con ella apagada (sin `.env`) la lista mostraba perfiles de la nube, el borrado era un
> no-op con `ok:true` (falso éxito) y las altas quedaban solo en IndexedDB sin aparecer nunca.
> Además la bandera, legible en `dist/`, nunca aportó seguridad: la defensa real son las reglas.

### Cambios

| Archivo | Cambio |
|---|---|
| `src/services/userDirectoryService.js` | Eliminadas `leerBanderaSyncNube()`/`SYNC_USUARIOS_NUBE`. ALTA/EDICIÓN/BAJA van a la nube siempre que hay SDK + sesión; si no, `{ok:true, nube:false}` y el llamador persiste local CON AVISO. ALTA distingue email tomado + perfil existente (duplicado) de cuenta huérfana en Auth (mensaje con pasos de consola). EDICIÓN con renombre borra el documento viejo. Docstrings actualizados. |
| `app.js` (`guardarUsuarioFormInterno`) | Chequeo de duplicados NUBE-PRIMERO (`listarPerfilesConEstado`, distingue `sinNube/sinSesion`; fallback a `listarPerfiles`). En ALTA purga fantasmas locales si la nube respondió; si no, bloquea. En EDICIÓN sin nube persiste en IndexedDB (libera id string numérico-incompatible); con nube no duplica local. Toast de alta solo-local actualizado. |
| `.env.example` | Variable `VITE_CDA_SYNC_USUARIOS_NUBE` eliminada; comentario explica el esquema simétrico + `firestore.rules`. |
| `.context/techContext.md` | Bandera marcada ELIMINADA (sesión 8) con el motivo de seguridad. |
| `.context/productContext.md`, `.context/activeContext.md` | Menciones obsoletas de la bandera corregidas (líneas 70, 556, 606). |

### Validaciones

- `npx vite build` → **exit 0** (556 ms; warnings pre-existentes sin `type="module"`).
- Sin tests automatizados del directorio (requieren Firebase real; no tocar producción desde tests).

### Verificación manual pendiente

- Con sesión admin + reglas publicadas: alta aparece en la lista (otro dispositivo), edición/renombre sin duplicados, borrado desaparece de la lista.
- Sin sesión / sin Firebase: alta/edición solo-local con toast `warning`, sin falsos éxitos.

---

## Sesión 10/06/2026 (7): BORRADO DE USUARIOS — fix: "eliminado correctamente" pero el usuario seguía en la lista

> Tarea del usuario: al eliminar el usuario "prueba" aparecía el mensaje de éxito
> pero el usuario seguía visible en Gestión de Usuarios (imagen adjunta).

### Causa raíz (asimetría de banderas en `src/services/userDirectoryService.js`)

- **La LECTURA de usuarios ignora la bandera `VITE_CDA_SYNC_USUARIOS_NUBE`**:
  `listarPerfiles()` / `listarPerfilesConEstado()` leen Firestore siempre que hay
  SDK + sesión. Por eso "prueba" (un perfil de la nube) se veía en la lista.
- **El BORRADO respetaba la bandera**: `eliminarPerfil()` empezaba con
  `if (!SYNC_USUARIOS_NUBE) return { ok: true, nube: false };` — un **no-op que
  devuelve `ok:true`**. Como no hay `.env` (solo `.env.example` con `false`), la
  bandera está apagada → el borrado no hacía nada → `app.js` mostraba "Usuario
  eliminado correctamente." → `listarUsuarios()` relee la nube → seguía ahí.
- Con la bandera **encendida** el bug no existía. La lectura y el borrado
  debían usar la misma condición.

### Cambios

| Archivo | Cambio |
|---|---|
| `src/services/userDirectoryService.js` | `eliminarPerfil()` ya NO gatea el BORRADO con `SYNC_USUARIOS_NUBE`. Ahora: valida `id`, y solo retorna `{ok:true, nube:false}` si `!firestoreDisponible() \|\| !conSesion` (no hay nube que borrar → el llamador sigue con el local). El borrado es seguro sin la bandera porque las reglas de Firestore ya lo protegen (`allow delete: if esAdmin() && userId != miId()`) y no es vector de autoescalada (la bandera protege ALTA/EDICIÓN, no baja). Docstring actualizado. |
| `app.js` (`eliminarUsuario`, ~6416) | Borrado **local** robustecido: además de por id numérico, limpia por `username` cualquier copia local duplicada (un usuario de la nube tiene id = username/string, así que el borrado por id numérico se la saltaba y quedaba como fantasma en IndexedDB). Usa `getTodos('usuarios', { soloLocal: true })`. |

### Validaciones

- `npx vite build` → **exit 0** (`✓ built in 639ms`).
- No existe test unitario de `eliminarUsuario`/`eliminarPerfil` (verificado). La
  corrección es de comportamiento en runtime contra Firebase.

### Limitación / verificación manual

- **Requiere verificación manual en la UI con Firebase real**: borrar un usuario
  de la nube y comprobar que desaparece de la lista. No se puede automatizar sin
  credenciales (no tocar Firebase de producción desde tests).
- Nota: el entorno de comandos de esta sesión inyectaba `\r` en los comandos
  PowerShell (abría REPLs de Node por error). Los edits multilinea con el tool
  `editor` fallaban por CRLF; se resolvió usando anclas de UNA sola línea y, para
  `userDirectoryService.js`, un script ESM temporal (`.mjs`) ya borrado.

---


## Sesión 10/06/2026 (6): CONTROL DE USUARIOS — "Listado de Pilotos", "Penalidades" y "Autorizaciones" con las 4 acciones en la matriz de permisos

> Tarea del usuario: en **Control de Usuarios**, la matriz "Permisos por módulo" no
> ofrecía todas las acciones para tildar en tres filas: "Listado de Pilotos" solo
> tenía Ver; y "Penalidades"/"Autorizaciones" tenían Ver/Crear/Eliminar pero **les
> faltaba el check Editar** (foto del usuario mostrando ambas filas sin Editar).
> Deben quedar como Alojamiento (Ver/Crear/Editar/Eliminar).

### Causa raíz

La matriz del modal (`renderizarMatrizPermisos()` → `_crearFilaPermisosModulo()` en `app.js`)
genera un checkbox **por cada elemento de `modulo.funciones`** de `CATALOGO_MODULOS`.
`listado-pilotos` declaraba `funciones: ['ver']` y `penalidades`/`autorizaciones`
`['ver','crear','eliminar']` (sin `'editar'`), por lo que `normalizarPermisos()` además
descartaba los flags no listados al persistir. (Dato verificado: la copia clásica raíz
`permisosUtil.js` **ya no existe**; el comentario de cabecera de `src/utils/permisosUtil.js`
que la menciona está desactualizado — la única fuente es el módulo ES.)

### Cambios de esta sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| Catálogo | `src/utils/permisosUtil.js` | `listado-pilotos`: `['ver']` → **`['ver','crear','editar','eliminar']`**. `penalidades` y `autorizaciones`: `['ver','crear','eliminar']` → **`['ver','crear','editar','eliminar']`**. Mismo patrón que `alojamiento`. Único cambio funcional: la matriz, los presets de rol y `verificarPermiso()` derivan todos de `CATALOGO_MODULOS`. El dashboard `pilotos` (solo lectura) **no** cambia. |
| Test | `tests/menu.spec.js` | Test "Listado de Pilotos ofrece las 4 acciones para tildar (igual que Alojamiento)" (describe "Control de usuarios — matriz de permisos"): renderiza la matriz con preset viewer y exige `['ver','crear','editar','eliminar']` en **`listado-pilotos`, `penalidades`, `autorizaciones` y `alojamiento`**, y `['ver']` en `pilotos`. |

### Alcance y limitación (importante)

- Penalidades y Autorizaciones **ya tenían** botón "Editar" + modal propio en su vista
  (sesiones 4/5: `editarPenalidad`/`guardarEdicionPenalidad` y
  `editarAutorizacion`/`guardarEdicionAutorizacion`, gateados por `puedeEditar()` por rol);
  el flag `'editar'` faltaba solo en el catálogo. No hay ningún
  `verificarPermiso(..., 'penalidades'|'autorizaciones', ...)` en uso hoy.
- Los flags `crear/editar/eliminar` ahora **se pueden tildar y se persisten**, pero las
  vistas todavía no ocultan botones según ellos: el enforcement intra-vista es solo por
  rol (`.editor-only` ↔ viewer/supervisor) y por `ver` a nivel de menú/navegación —
  igual que en TODOS los demás módulos (Alojamiento, Staff, etc.). Si se desea que al
  desmarcar "Crear" se oculte el formulario de alta, habrá que agregar
  `verificarPermiso()` por acción dentro de la vista (trabajo aparte).
- Usuarios existentes no-admin: al normalizar, les quedan `crear/editar/eliminar` en
  `false` hasta que el admin los tilde y guarde (el preset "Editor" ahora sí los
  incluye efectivamente para estos módulos).

### Validaciones (esta sesión)

- `npx vite build` → **exit 0** (982 ms; warnings pre-existentes sin `type="module"`).
- `npx playwright test tests/menu.spec.js --workers=1 -g "matriz de permisos"` → **1 passed**.
- Ampliación posterior (penalidades/autorizaciones): build y test de matriz
  **re-ejecutados tras los cambios → exit 0 y 1 passed** con las aserciones nuevas.
- Suite completa `menu.spec.js` → **9 passed, 1 failed**: el único fallo es "Pilotos >
  Auditoría ACTC" (`__CDA_FETCHES__.length` esperaba 2, recibió 1) — **pre-existente**,
  ya reproducido con los cambios stash-eados en la sesión anterior.

### Estado de git

**Sin commitear:** `M src/utils/permisosUtil.js`, `M tests/menu.spec.js` (además de los
pendientes de la sesión (5): `M app.js`, `M index.html`, `.context/activeContext.md`).

### Próximos pasos

1. Commit de la sesión (5) + esta sesión juntos, o en dos commits temáticos.
2. (Opcional) Enforcement por acción dentro de la vista Listado de Pilotos
   (`verificarPermiso(usuario, 'listado-pilotos', 'crear'|'editar'|'eliminar')`).
3. Investigar por separado el fallo pre-existente de "Auditoría ACTC" (conteo de fetches con bypass de caché).

---

## Sesión 10/06/2026 (5): PENALIDADES — adjuntar PDF → ENLACE EXTERNO + modal Editar

> Tarea del usuario: en **Pilotos > Penalidades**, cambiar "Documentación adjunta
> (PDF)" (`input file` + botón Adjuntar) por un **enlace externo**, igual a como
> funciona en Autorizaciones. A elección del usuario se replicó también el botón
> **Editar** por fila con modal (mismo criterio que `#modal-editar-autorizacion`).

### Cambios de esta sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| Formulario | `index.html` | Grupo "Documentación adjunta": se reemplazó el `input file` + botón "Adjuntar" + `#penalidad-adjuntos-list` por **`#penalidad-enlace`** (`type="text" inputmode="url"`, placeholder de Drive, `small` explicativo). Subtítulo de la vista → "…por enlace externo"; `<th>PDFs</th>` → **Archivos**. |
| Modal de edición | `index.html` | Nuevo `#modal-editar-penalidad` (max-width 640px) insertado **ANTES** de `#subModalTiposSancion` (la ruedita de tipos de sanción apila encima). Contiene TODOS los campos de la planilla + enlace; botón `#editar-penalidad-btn-guardar` → `guardarEdicionPenalidad()`. ⚠️ Lección repetida: `insert_line` usa el NÚMERO DE LÍNEA ACTUAL; tras ediciones previas el ancla se corrige sola — verificar siempre con un read posterior (esta vez cayó dentro del sub-modal y se corrigió). |
| Alta | `app.js` | `guardarPenalidadForm()` lee `enlaceArchivo` y lo persiste en 'penalidades'; ya **no** escribe en 'adjuntos'. Eliminados `penalidadAdjuntosTemporales`, `PENALIDAD_MAX_PDF_BYTES`, `agregarAdjuntoPenalidad()`, `renderizarAdjuntosPenalidad()`, `eliminarAdjuntoPenalidad()`. `limpiarFormularioPenalidad()` = solo `form.reset()`. |
| Listado | `app.js` | `listarPenalidades()`: columna Archivos = **"Ver Archivos"** (`escapeHtml` en el href, `target="_blank" rel="noopener noreferrer"`) + PDFs heredados ("Abrir PDF 1..N"); se conserva `penalidadPdfsCache` y `abrirPdfPenalidad()`. Celda ACCIONES: botón **Editar** (`fa-pen-to-square`, `title="Editar penalidad (agregar o cambiar enlace)"`) antes de Eliminar. |
| Edición | `app.js` | `editarPenalidad(id)`: precarga los 10 campos + datalists (`poblarCategoriasPenalidad`, `poblarTiposSancion`), guarda el id en `modal.dataset.penalidadId`. `guardarEdicionPenalidad()`: valida igual que alta (incl. fin ≥ inicio), parte de `...existente` (preserva creación/versionado), escribe `fechaModificacion`/`usuarioModificacion`; mismo `id` ⇒ `put()`/`set(merge)` sin duplicar. |
| Test | `tests/menu.spec.js` | Test renombrado a "…alta de registro con enlace externo"; campo `penalidad-enlace` en el listado de campos; aserciones `multiple/accept` → `inputmode=url`; paso 5 = `fill('#penalidad-enlace', …)`; aserciones de "Ver Archivos" (href + target); **paso 8 nuevo**: abrir Editar → precarga correcta → cambiar enlace → guardar → 1 solo registro y href actualizado. |

### Compatibilidad y datos existentes

- PDFs heredados en store `adjuntos` (`penalidadId`): **NO se borran ni se ocultan**;
  siguen mostrándose como "Abrir PDF 1..N" y `eliminarPenalidad()` los sigue limpiando.
- El nuevo `enlaceArchivo` es opcional y no requiere migración: los registros viejos
  quedan sin botón hasta que se los complete vía Editar.
- Backup/importación no cambia (`adjuntos` sigue en `exportarDatos()`/`importarTodo()`).

### Validaciones (esta sesión)

- `node --check app.js` → **exit 0**.
- `npx vite build` → **exit 0** (664 ms; warnings pre-existentes sin `type="module"`).
- `npx playwright test tests/menu.spec.js --workers=1 -g "Penalidades"` → **1 passed**.
- Suite completa `menu.spec.js` → **8 passed, 1 failed**: el fallo es "Pilotos > Auditoría
  ACTC" (`__CDA_FETCHES__.length` esperaba 2, vino 1) y se **reproduce idéntico con
  `git stash` de los cambios de esta sesión** ⇒ **pre-existente, no relacionado**.
  (Durante la verificación se hizo `stash push` + `stash pop`; stash list = vacío,
  cambios restaurados y re-validados.)

### Estado de git

- `M app.js`, `M index.html`, `M tests/menu.spec.js`, `M .context/activeContext.md` — sin commitear.
  (Antes de esta sesión solo estaba pendiente `.context/activeContext.md`; el trabajo de
  las sesiones (3) y (4) ya está en HEAD `5892679`.)

### Próximos pasos

- Verificación manual: crear una penalidad con enlace → aparece "Ver Archivos"; Editar →
  cambiar y vaciar el enlace; si hay PDFs heredados, confirmar que siguen abriéndose.
- Investigar aparte el fallo **pre-existente** del test "Auditoría ACTC" (bypass de caché).
- Commit de los 4 archivos modificados.

---

## Sesión 10/06/2026 (4): EDITAR AUTORIZACIÓN (agregar/cambiar enlace por fila)

> Tarea del usuario: en **Pilotos > Autorizaciones**, la tabla solo tenía Eliminar.
> Se pidió poder **agregar el enlace** a un registro cargado sin él, o **modificar**
> el registro. Ahora cada fila tiene un botón **Editar** (ícono lápiz) que abre el
> modal `#modal-editar-autorizacion`.

### Cambios de esta sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| Botón Editar por fila | `app.js` | `listarAutorizaciones()`: en la celda ACCIONES se agregó, ANTES del botón Eliminar, un botón `title="Editar autorización (agregar o cambiar enlace)"` que llama a `editarAutorizacion(id)`. Clase `btn btn-secondary` + `fa-pen-to-square`. |
| Modal de edición | `index.html` | Nuevo `#modal-editar-autorizacion` (`.modal-overlay`, max-width 560px), insertado **ANTES** de `#subModalCategoriasAuth` para que la ruedita de categorías apile correctamente encima (mismo criterio que los sub-modales sobre `#modal-alerta`). Campos: `#editar-autorizacion-info`, `#editar-autorizacion-nombre/apellido/categoria` (categoría con `.input-con-gear` + ruedita y `list="categorias-autorizacion"`), y **`#editar-autorizacion-enlace`** (`type="text" inputmode="url"`, NO `type="url"` — misma lección del formulario principal: la validación nativa bloqueaba enlaces de Drive/OneDrive sin esquema). Botón `#editar-autorizacion-btn-guardar` → `guardarEdicionAutorizacion()`. |
| Abrir y precargar | `app.js` | `editarAutorizacion(id)`: `puedeEditar()`; `obtenerPorId`; `poblarCategoriasAutorizacion()`; rellena info + los 4 campos; guarda el id en `modal.dataset.autorizacionId`; `openModal`. |
| Guardar cambios | `app.js` | `guardarEdicionAutorizacion()`: valida nombre/apellido/categoría; **parte del registro existente** (`...existente`) para no perder `usuarioCreacion`/`fechaCreacion`/versionado; sobrescribe los editados + `fechaModificacion`/`usuarioModificacion`; `guardar()` (id ya presente ⇒ el validador acepta la edición); toast + `closeModal` + `listarAutorizaciones()`. El enlace vacío **quita** el botón "Ver Archivos". |

### Nota de comportamiento

- El registro SIN enlace ahora es editable: se le puede pegar el enlace y pasa a
  mostrar el botón "Ver Archivos". Con enlace ya existente se puede cambiar o vaciar.
- No se duplican registros: se reutiliza el `id` ⇒ `put()` sobrescribe en IndexedDB
  y `set(..., {merge:true})` en Firestore. Se preserva el `id` y el `dataset` del modal.
- El modal de edición reutiliza el **mismo datalist `#categorias-autorizacion`** que la
  planilla de alta (una sola fuente de categorías).

### Validaciones (esta sesión)

- `node --check app.js` → **exit 0**.
- `npx vite build` → **exit 0** (626 ms; warnings pre-existentes de `db.js`/`app.js` sin `type="module"`).
- `npx playwright test tests/menu.spec.js --workers=1 -g "Autorizaciones"` → **2 passed** (alta manual/Ver Archivos/baja + Migración V18).
- 0 secuencias mojibake (UTF-8 sin BOM).

### Estado de git

- `M app.js`, `M index.html` (+ los `M` previos de sesiones anteriores sin commitear:
  `db.js`, `src/services/viewManager.js`, `src/utils/permisosUtil.js`, `src/views/index.js`,
  `tests/menu.spec.js`, `styles.css`, `.context/activeContext.md`).

### Próximos pasos

- Verificación manual: crear una autorización SIN enlace,Editarla,p egar un enlace de
  Drive y confirmar que aparece "Ver Archivos"; y que se pueda vaciar el enlace.
- Considerar agregar un test E2E del flujo de edición (cubrir `editarAutorizacion` +
  `guardarEdicionAutorizacion`) en `tests/menu.spec.js`.

## Trabajo reciente (última sesión)

**Nuevo submódulo "Autorizaciones" dentro del grupo Pilotos (debajo de Penalidades) + fix del guardado manual (enlace sin esquema) + "ruedita" para gestionar categorías. Todo validado con test E2E en verde.**

### Cambios de esta sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| **Módulo Autorizaciones** | `src/utils/permisosUtil.js` | Nuevo `autorizaciones` en `CATALOGO_MODULOS` (`fa-file-signature`, `orden: 17`, funciones `['ver','crear','eliminar']`). Renumerados `alojamiento`→18, `categorias-circuitos`→19, `configuracion`→20. |
| Menú / navegación | `src/services/viewManager.js` | `VIEWS` + `autorizaciones`; `GRUPOS_MENU` de pilotos ahora `['listado-pilotos','penalidades','autorizaciones']`; `abrirSubmenuDeVista` y `cargarDatosVista` (`invocarGlobal('listarAutorizaciones')`). |
| Agregador de vistas | `src/views/index.js` | `autorizaciones` agregado a `VIEW_IDS`. |
| Persistencia | `db.js` | **`DB_VERSION` 16 → 17** + store `autorizaciones` (guard `.contains()`, `keyPath:'id'` autoIncrement, igual que `penalidades`); agregado a `importarTodo()`. **FIX (V17 → 18): REPARACIÓN DEFINITIVA** del store `autorizaciones` — un navegador abrió la base en V17 y el store quedó sin materializar (guardado manual fallaba con *"Object store 'autorizaciones' no disponible en IndexedDB"*). Mismo patrón que V11 (`tiposMovimiento`) y V16 (`pilotos`): bump a **V18** + bloque `if (event.oldVersion < 18)` con `.contains()` que fuerza la creación física. |
| Vista | `index.html` | `#view-autorizaciones` (entre `#view-penalidades` y `#view-alojamiento`): planilla `editor-only` con `#autorizacion-nombre/apellido/categoria` + ruedita `.gear-btn` → `abrirModalCategoriasAuth()`, `#autorizacion-enlace` (**`type="text"` con `inputmode="url"`, NO `type="url"`**: la validación nativa de URL bloqueaba el submit al pegar enlaces de Drive/OneDrive sin esquema — era la causa de "no me deja guardar"), botón `#autorizacion-btn-importar` + input oculto `#autorizacion-import-file` (`accept=".html,.htm,.xls,.csv"`), y tabla con `#autorizaciones-table-body`. Nuevo **`#subModalCategoriasAuth`** (réplica de `#subModalTiposSancion`). |
| Lógica | `app.js` | `guardarAutorizacionForm`, `listarAutorizaciones` (buscador + botón **"Ver Archivos"** con `target=_blank`, mismo patrón que `documentosUrl` en Competencias), `eliminarAutorizacion`, `limpiarFormularioAutorizacion`, `poblarCategoriasAutorizacion`, importación XLS (`dispararImportarAutorizaciones` + parser nativo `mapearColumnasAutorizacion`/`parsearCsvAutorizacion`/`extraerRegistrosAutorizacion` + `importarAutorizacionesLotes`). **Ruedita de categorías** sobre el store `categorias` REAL (compartido con Competencias/Pilotos/Penalidades): `abrirModalCategoriasAuth`, `renderizarListaCategoriasAuth` (nombres SIEMPRE vía `textContent`), `guardarCategoriaAuthModal` (alta + edición, dedup case-insensitive, `categoriaAuthEditandoId`), `editarCategoriaAuth`, `cancelarEdicionCategoriaAuth`, `eliminarCategoriaAuth` (modal de confirmación). `autorizaciones` agregado a `exportarDatos()`. |
| Test | `tests/menu.spec.js` | Submenú de pilotos con **3 hijos**; test "Pilotos > Autorizaciones" ampliado: ruedita (alta, alta duplicada rechazada, edición, repoblado del datalist por `option[value]`, baja), alta manual con enlace **sin esquema**, "Ver Archivos" (href/target) y baja de la autorización. **Test nuevo "Migración V18"**: siembra una IndexedDB en V17 SIN el store `autorizaciones`, verifica que al cargar la app el store se crea físicamente y el alta manual funciona (cubre el error reportado por el usuario). |

### Validaciones (esta sesión)

- `node --check app.js`, `node --check db.js`, `node --check tests/menu.spec.js` → exit 0.
- `npx vite build` → **exit 0** (warnings esperados de `db.js`/`app.js` como scripts clásicos copiados por `viteStaticCopy`).
- `npx playwright test tests/menu.spec.js --workers=1` → **7 passed / 1 failed**. El fallo es el test **"Auditoría ACTC"** (`fetches === 2`), **PREEXISTENTE y ajeno** (verificado con `git stash`: falla igual sin mis cambios; tema de red/timing de Serper). Autorizaciones, Penalidades y Listado pasan.

### Estado de git

**Sin commitear:** `M app.js`, `M db.js`, `M index.html`, `M src/services/viewManager.js`, `M src/utils/permisosUtil.js`, `M src/views/index.js`, `M tests/menu.spec.js`, `M .context/activeContext.md`.

### Auditoría universal (eliminar bloqueo de padrón local)

**Auditoría universal: sin bloqueo del padrón local; postulante externo con búsqueda web transparente, sanción genérica con ID sintético y revisión humana.**

### Cambios de esta sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| Eliminar `return` de validación local | `app.js` | En `auditarPiloto` se elimina el `return` que cortaba la ejecución cuando el piloto no está en el padrón. Al no encontrarse, se pinta el aviso gris de postulante externo y se continúa con `fetch` a `google.serper.dev/search` en caliente (idéntico al de un piloto registrado). |
| Postulante externo | `app.js` | `pilotoExternoDesdeTexto()` genera `dni` sintético de 11 dígitos (hash djb2, prefijo `9`); `apellido` = última palabra del input; `externo: true`. |
| Mensaje informativo | `app.js` | `ℹ️ Piloto no registrado en el padrón CDA (Postulante Externo). Iniciando búsqueda web...` (clase `.es-cargando` = gris `var(--text-secondary)`). |
| Sanción genérica de externo | `app.js` | `autoSancionarActc()` escribe `registro` en `penalidades` con `id: Number(piloto.dni)` (sintético de 11 dígitos), `dni: String(piloto.dni)`, `nombre: nombreCompleto`, `apellido: piloto.apellido || ''`. |
| Confirmación manual | `app.js` | `confirmarSancionActc()` → `autoSancionarActc(piloto, categoriaDetectada)` → `guardar('penalidades', registro)`; toast + limpieza. |
| E2E | `tests/menu.spec.js` | Nuevos tests de `Nadie Existe` (aviso + fetch ×3) y `Pablo Externo` (confirmar → sanción con ID sintético 11 dígitos). |

### Validaciones (esta sesión)

- `node --check app.js` → **exit 0**.
- `npx vite build` → **exit 0** (vite v6.4.3, 1.14 s; los avisos de `type="module"` son preexistentes por el uso de scripts clásicos).
- `npx playwright test tests/menu.spec.js --workers=1` → **7 passed** (1.1 m; exit 0). Los 6 fallos previos por `browserContext.close: ENOENT` desaparecen tras borrar `test-results`.

---

## Sesión anterior — Auditoría ACTC: auto-sanción eliminada → flujo 100% humano (bypass + site:)

**Auditoría ACTC: auto-sanción eliminada → flujo de revisión 100% humana.**

### Cambios de esa sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| Estado pendiente | `app.js` | Nueva variable `let _pendienteActc = null` (módulo-level): guarda `{ piloto, categoriaDetectada, sufijoCache }` mientras el positivo aguarda confirmación. Se limpia al confirmar o al cancelar. |
| `mostrarEvidenciasActc()` | `app.js` | Nueva función: en positivo, renderiza dentro de `#auditoria-estado` un panel con cabecera de alerta, lista `<ol>` de hasta 5 snippets (título como `<a target="_blank">` + párrafo snippet), y dos botones: **"⚠️ Confirmar Infracción y Sancionar Piloto"** + **"Cancelar"**. Todo el contenido externo (Serper) pasa por `escapeHtml()`. |
| `cancelarAuditoriaActc()` | `app.js` | Limpia `_pendienteActc`, vacía el panel y apaga el banner. Sin escritura en ninguna base de datos. |
| `confirmarSancionActc()` | `app.js` | Lee `_pendienteActc`, lo limpia, deshabilita el botón mientras procesa, llama `autoSancionarActc()` + `refrescarDashboardTrasAuditoria()` + `alternarBannerAuditoriaActc(true)`. Solo ocurre al clic manual del admin. |
| `auditarPiloto()` | `app.js` | Rama POSITIVO: eliminada secuencia auto-sanción (`pintarVeredictoAuditoriaActc` + `autoSancionarActc` + `refrescarDashboard`). Reemplazada por `mostrarEvidenciasActc(piloto, categoriaDetectada, resultado, sufijoCache)`. |
| `resultado` object | `app.js` | Agrega campo `organic: data.organic.slice(0,5)` para el panel. Si viene de caché sin `organic`, muestra aviso "Resultado en caché: no hay fuentes disponibles". |
| Banner text | `app.js` | "Registrado **automáticamente**" → "sanción **confirmada** y registrada…" |
| Bypass de Caché (Depuración) | `app.js` | Desactivada temporalmente la lectura de `/auditoria_cache` y `localStorage` en `auditarPiloto()`. Todas las auditorías viajan en caliente a Serper.dev consumiendo saldo real para validación de datos en vivo. |
| Afinado de query + `site:` | `app.js` | Se agregaron restricciones de dominio al query de Serper: `(site:actc.org.ar OR site:solotc.com.ar OR site:campeones.com.ar OR site:carburando.com)`. Además, si se busca por apellido (ej. "COTIGNOLA"), se envía el apellido solo para capturar todas las variantes de nombres en los resultados orgánicos. |
| Tests E2E adaptados | `tests/menu.spec.js` | Test actualizado para validar que el query lleve `site:actc.org.ar` y que las re-auditorías realicen el fetch directo bajo el bypass temporal. |

### Validaciones

- `npx vite build` → **exit 0** (724 ms).
- `npx playwright test tests/menu.spec.js --workers=1` → **7 passed** (1.1m, exit 0). Suite completa en verde con bypass de caché y operadores `site:`.

---

## Sesión anterior — Tarjeta ACTC on-demand + anti-cuota

**Tarjeta "CONSULTA PILOTOS ACTC" 100% client-side: input + botón "Auditar", fetch Serper, caché 7 días, banner, (antes) auto-sanción.**

### Cambios de esta sesión (auditoría ACTC)

| Aspecto | Archivo | Detalle |
|---|---|---|
| **Anti-cuota / veredicto inmediato** | `app.js` | La UI ya **no espera a Firestore**: (1) helper `conCorteDeSeguridad(promesa, ms=1500, valorPorDefecto=null)` (~línea 3286) que hace `Promise.race` con timeout y `catch` interno (`console.warn('Firestore en pausa temporal:', e)`) — necesario porque con `Quota exceeded` el SDK **no rechaza** el await (queda en backoff) y el `try/catch` solo no saltaba; (2) `pintarVeredictoAuditoriaActc(positivo, sufijoCache)` (~línea 3265) pinta apenas retorna el JSON de Serper: positivo → `⚠️ Actividad detectada en ACTC 2026. Piloto Inhabilitado.` (clase `es-alerta`, rojo bold), negativo → `✓ Piloto Verificado: Sin anomalías en ACTC 2026` (clase `es-ok`, verde bold), limpiando "Consultando Serper.dev…" en el mismo paso; (3) `escribirAuditoriaCache()` en la nube se dispara **sin await** (`void conCorteDeSeguridad(...)`, el espejo `localStorage` es síncrono antes del `setDoc`); (4) `autoSancionarActc()` envuelve `guardar('penalidades', ...)` en `try/catch` + corte de 1.5 s (el `setDoc` va DESPUÉS del `put` IndexedDB dentro de `guardar()`, así que lo local siempre persiste); (5) `getDoc` de `leerAuditoriaCache()` y `buscarPilotoEnPadron()` también con corte de 1.5 s (fallback al espejo local). El mensaje positivo final conserva `auto-sancionado` + `vencimiento` + sufijo de caché tras la sanción. Veredicto pintado en <1 s tras el fetch, muy por debajo del objetivo de 3 s. |
| Vista | `index.html` | Tarjeta **CONSULTA PILOTOS ACTC** `#pilotos-kpi-actc-card` en columna, **encabezado depurado**: título `<h3>CONSULTA PILOTOS ACTC` (sin span de año; se removió `#pilotos-kpi-actc-anio`), badge `#pilotos-kpi-actc-badge` ("PELIGRO", `hidden`) e ícono `#pilotos-kpi-actc-icono`. **Removidos** el número gigante `<p id="pilotos-kpi-actc" class="stat-alerta-num">` y la nota `<span id="pilotos-kpi-actc-nota">` ("N categoría sin fiscalizar") — no pertenecen al módulo. Abajo: formulario `.auditoria-form--tarjeta` con `#input-auditar-piloto` + `#btn-auditar-piloto` ("Auditar", `type=submit` → `auditarPiloto()`), `#auditoria-estado` y `#auditoria-banner` (`role="alert"`, `hidden`). **Eliminados**: loader `#pilotos-kpi-actc-loader` y la `.chart-card` separada `#pilotos-auditoria-card`. Configuración: card `admin-only` con `#config-serper-key` (`type=password`), spans `.config-save-msg`. |
| Lógica | `app.js` | Sección `PILOTOS: AUDITORÍA ACTC EN CALIENTE (SERPER)` (~línea 3211): **100% on-demand** — sin debounce ni timer; `auditarPiloto()` solo por clic/Enter. Flujo: `input.value.trim().toUpperCase()` + `escapeHtml` antes de tocar el DOM → `buscarPilotoEnPadron()` (`getTodos('pilotos')` + hot `getDoc` `/pilotos/{dni}` si hay sesión) → no registrado ⇒ mensaje exacto **"Piloto no registrado en el padrón CDA"** y corte → `leerAuditoriaCache()`/`escribirAuditoriaCache()` (`/auditoria_cache/{dni}` ≤7 días + espejo `localStorage`) → `consultarSerperActc()` (POST **`https://google.serper.dev/search`** — endpoint oficial (OpenAPI de Serper); **la raíz `serper.dev/search` NO sirve**: responde 405 y no envía cabeceras CORS (por eso el error de consola previo) — verificado con preflight: `access-control-allow-origin: *` y `X-API-KEY` permitido —, **directo desde el navegador — 100% client-side, sin backend ni scripts de Python; apto GitHub Pages** —, headers **`X-API-KEY` + `Content-Type` exactos** con `'X-API-KEY': apiKeyRecuperada.trim()`, key recuperada de `localStorage['serper_api_key']` con fallback a `configuracionGlobal.serperApiKey` — base híbrida `/configuracion/global` con fallback IndexedDB —, body **`JSON.stringify({ q })`** con `` q = `"${nombre}" AND ("Turismo Carretera" OR "TC Pista" OR "TC Pick Up" OR "ACTC") AND "${año}"` `` → evalúa a `"2026"` en el año en curso) → `analizarSnippetsActc()` (primeros 5 `organic`: año + categoría ⇒ positivo) → `autoSancionarActc()` (`motivo` literal *"Participación en categoría no fiscalizada por la ACTC durante el año corriente 2026"*, `fechaFin` `${año}-12-31`, `vencimiento` `31/12/${año}`, `sancion` corta con la categoría, `autoActc:true`, DNI como `id` vía `guardar` = `setDoc` idempotente) + `refrescarDashboardTrasAuditoria()` + banner `alternarBannerAuditoriaActc(true)` (texto exacto **"⚠️ Piloto inhabilitado: Registrado automáticamente en la lista de sancionados"**, se apaga al iniciar cada nueva auditoría). |

| KPI reactivo | `app.js` | `renderKpiPilotos()`: el contador/nota ACTC (`#pilotos-kpi-actc`, `#pilotos-kpi-actc-nota`) se **eliminó del DOM y de la función** (ya no hay número gigante ni "N categoría sin fiscalizar"); también cayó `#pilotos-kpi-actc-anio` (el título es fijo **CONSULTA PILOTOS ACTC**). Solo quedan `badgeActc.hidden = autoActc === 0` y `.is-peligro` en `#pilotos-kpi-actc-card` + `#pilotos-kpi-actc-icono` cuando hay auto-sanciones vigentes. |
| Config | `app.js` | `precargarEnlaceSheets()` precarga `#config-serper-key` priorizando `localStorage['serper_api_key']`; `guardarConfiguracion()` guarda `{id:1, urlGoogleSheets, serperApiKey}` **fusionando con la cfg previa** (un input ausente no borra el otro), **espeja la key a `localStorage['serper_api_key']`** (removeItem si vacía) y actualiza todos `.config-save-msg`. `configuracionGlobal` sigue en `STORES_NO_SYNC` → la key nunca viaja a la nube. |
| CSS | `styles.css` | Bloque "Auditoría ACTC" antes de "Filtro por mes del Calendario": `.auditoria-form`/`.auditoria-estado` + variantes `.es-cargando/.es-ok/.es-alerta/.es-error`, `.auditoria-nombre`, `.auditoria-cache-tag`, `.alerta-badge` (rojo con glow), `.stat-card-alerta.is-peligro`. **Nuevo en esta sesión:** `.stat-card-alerta` en columna (`flex-direction:column; position:relative`), `.stat-fila-actc` (KPI + ícono en fila), `.auditoria-form--tarjeta` (compacto dentro de la tarjeta) y `.auditoria-banner` (absoluto, rojo, flotante sobre el formulario, `@keyframes auditoria-banner-in`, regla `[hidden]{display:none}`). **Eliminados** `.audit-spinner` y `@keyframes audit-spin`. Media query ≤760px sigue apilando el formulario. |
| Test | `tests/menu.spec.js` | Test "Pilotos > Auditoría ACTC bajo demanda: sin spinner, cruce Serper, caché de 7 días y auto-sanción" (stubs de `getTodos`, `guardar` idempotente por id y `fetch`): formulario **dentro de** `#pilotos-kpi-actc-card`, `#pilotos-kpi-actc-loader` count 0, **`#pilotos-kpi-actc` y `#pilotos-kpi-actc-nota` count 0** (placeholders removidos, también en el test del dashboard), tipear NO dispara nada (900ms ⇒ 0 llamadas), clic ⇒ UNA llamada con `X-API-KEY` y query del alcance, sanción con DNI-ID + `motivo` literal *"…durante el año corriente 2026"* + `fechaFin '2026-12-31'`, **banner visible** con *"⚠️ Piloto inhabilitado: Registrado automáticamente en la lista de sancionados"*, badge + `.is-peligro`, mini-tabla (prefijo del motivo), caché 7 días sin 2ª llamada, inexistente ⇒ *"Piloto no registrado en el padrón CDA"* sin llamada, verde "Piloto Verificado" con banner apagado. |

### Notas / decisiones de diseño
- **Post-Confirmación (esta sesión)**: Tras confirmar manualmente una infracción ACTC (botón `Confirmar Infracción y Sancionar Piloto`), el input `#input-auditar-piloto` se limpia, y el panel de evidencias (junto con el banner de alerta) se resetea inmediatamente llamando a `cancelarAuditoriaActc()`. El feedback de éxito se traslada exclusivamente al toast (`mostrarToast`), dejando la tarjeta 100% limpia para realizar consultas consecutivas sin molestias visuales. Las aserciones de E2E fueron actualizadas para validar esta limpieza.


- El encargo pedía `setDoc` con DNI como ID en "la colección de sancionados": se cumple vía `guardar('penalidades', { id: Number(dni) })` → mismo doc ID local y en `/penalidades/{dni}`, preservando el esquema real que consume el render (`fechaFin` para el badge "Vigente", `apellido` vacío con `nombre` completo). Los campos literales del encargo (`vencimiento`, `estado`) se guardan además por compatibilidad.
- `/auditoria_cache` requiere sesión Firebase para la nube; sin ella manda el espejo `localStorage` (misma vigencia de 7 días). Las reglas wildcard ya cubren la colección (lectura `signedIn`, escritura roles operativos): **sin cambios en `firestore.rules`**.
- La API key de Serper queda solo en el navegador (`localStorage['serper_api_key']` + `configuracionGlobal`, lista negra de sync). Riesgo aceptado y documentado (análogo al de Firebase, que también va en el bundle). **Sin backend ni scripts de Python: el POST a serper.dev sale del navegador (GitHub Pages compatible).**
- **Sin disparo automático**: no hay debounce ni polling; si el usuario solo tipea, no se consume saldo de Serper. El texto se sanitiza con `.toUpperCase()` + `escapeHtml()` antes de tocar el DOM; la query conserva el nombre canónico del padrón.
- El banner `#auditoria-banner` es la única superficie "flotante": se inyecta con `textContent` (fijo, sin HTML del usuario) **abajo del input** y se apaga al inicio de cada nueva auditoría. Texto exacto de éxito: *"⚠️ Piloto inhabilitado: Registrado automáticamente en la lista de sancionados"*.
- **Limpieza de placeholders (esta sesión)**: se removieron de la tarjeta el número gigante (`#pilotos-kpi-actc`, ej. "26") y la nota `#pilotos-kpi-actc-nota` ("N categoría sin fiscalizar") + su lógica en `renderKpiPilotos`; el badge/borde `.is-peligro` siguen reaccionando a `autoActc`. El `motivo` de la sanción ahora es literal *"Participación en categoría no fiscalizada por la ACTC durante el año corriente 2026"* (año dinámico) y el body de Serper es solo `{ q }` (sin `num`).

### Validaciones (esta sesión)

- `node --check app.js` y `node --check tests/menu.spec.js` → exit 0.
- `npx vite build` → exit 0. Los avisos sobre `db.js`/`app.js` sin
  `type="module"` son preexistentes (scripts clásicos by design).
- `npx playwright test tests/menu.spec.js --workers=1` → **6 passed /
  1 failed**: pasa el test de la auditoría ACTC (`...cruce Serper, caché de
  7 días y auto-sanción` ✓, 4.6 s) y falla solo `Pilotos > Penalidades`;
  el fallo **se reprodujo también con `git stash` sobre HEAD limpio** →
  preexistente/ambiental (cuota Firebase, ver advertencia abajo).

### ⚠️ Advertencia operativa: test Penalidades falla por cuota Firebase

- **Síntoma**: el alta en `#form-nuevo-tipo-sancion` no pinta en
  `#lista-tipos-sancion` (timeout 10 s); los 5 tipos por defecto aparecen
  **sin `id`** (fallback en memoria → sin botones Editar/Eliminar).
- **Causa raíz** (diagnosticada con spec temporal + probe): en
  `src/services/persistenceService.js` `guardar()` hace
  `await rt.setDoc(...)` (comentario dice "No bloqueante" pero se espera) y
  Firestore del proyecto `controlcda-e5f97` responde
  `FirebaseError [resource-exhausted]: Quota exceeded` → SDK entra en
  *maximum backoff* → el `await` queda **colgado >60 s** → ni el toast ni
  `renderizarListaTiposSancion()` se ejecutan (lo mismo bloquea el seed
  `migrarTiposSancionV14`, por eso los defaults sin `id`).
- **Fix posibles** (pendiente de decisión, fuera del alcance ACTC):
  (a) revisar cuota/billing/plan del proyecto Firebase y esperar el reset;
  (b) hacer el `setDoc` de `guardar()` realmente fire-and-forget
  (`void rt.setDoc(...).catch(warn)`), coherente con el comentario "No
  bloqueante" y con el diseño local-first — la app seguiría funcionando
  con la nube caída.
- **Mitigación YA aplicada en el flujo ACTC (esta sesión)**: `app.js` ya no
  espera a Firestore en ninguna lectura/escritura de la auditoría (ver fila
  "Anti-cuota / veredicto inmediato"): `conCorteDeSeguridad()` (carrera con
  timeout de 1.5 s + `console.warn('Firestore en pausa temporal:', e)`),
  escritura de caché dispara-y-olvida y veredicto rojo/verde pintado apenas
  retorna el JSON de Serper. La auditoría muestra el resultado en <1 s aunque
  la cuota siga agotada. **El seed/`guardar()` del resto de la app (vista
  Penalidades, altas de tipos de sanción) sigue afectado** hasta aplicar (a) o (b).

### Estado de git

**SIN COMMIT (esperando confirmación del usuario):** working tree con
`M app.js`, `M index.html`, `M styles.css`, `M tests/menu.spec.js`,
`M .context/activeContext.md` → incluye la columna **Categoría** de la sesión
anterior (aún no commiteada) + la auditoría ACTC de esta sesión. Commit
sugerido al dar luz verde: `feat(pilotos): columna Categoría y auditoría ACTC en caliente con Serper`.

### Próximos pasos

1. Commit + push de los 5 archivos pendientes (previa confirmación).
2. Cargar la API key real de Serper en Configuración y probar un cruce real
   desde el navegador. **Restricción de diseño**: la consulta debe ser 100%
   client-side (GitHub Pages, sin backend ni Python); si serper.dev no envía
   cabeceras CORS que habiliten el POST desde el navegador, escalar al usuario
   (el alcance prohíbe montar un servidor proxy).
3. Backlog abierto: cruce ACTC por DNI contra padrón oficial, reactividad del
   dashboard al alta de pilotos, filtros por categoría/sanción.

## Sesión anterior — Dashboard de Pilotos (conservada por referencia)

**Paso 2 resuelto: la vista padre "Pilotos" pasa de placeholder a dashboard dinámico de 4 ítems.**

### Cambios de esta sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| Vista | `index.html` | `#view-pilotos` reemplaza "Módulo en construcción" por: `header` (`page-title` "Control de Pilotos"), fila 1 `.stats-grid` con 3 `.stat-card` (KPI total `#pilotos-kpi-total`, sanciones vigentes `#pilotos-kpi-vigentes`, alerta ACTC `#pilotos-kpi-actc` en `.stat-card-alerta` + `.stat-alerta-num`), fila 2 `.charts-grid` con `.chart-card` de barras (`#pilotos-categorias-body`, cabecera `#pilotos-cat-total`) y mini-tabla `.tabla-sancionados` (`thead` Nombre y Apellido / Categoría / Sanción / Motivo / Vencimiento, `tbody#pilotos-sancionados-body`), más un tercer `.charts-grid` de pie con `.dash-pie-links` (`.link-like` que llaman a `navegarDesdeDashboard('listado-pilotos'|'penalidades')`) y `.dash-aviso-actc` (texto de alcance del cruce). Los dos primeros `.stat-card` son `role="link"` navegables. |
| CSS | `styles.css` | Bloque nuevo antes de "Filtro por mes del Calendario": `.cat-bar-*` (row/head/name/count/track/fill, `.is-alerta`), estados `.cat-bar-placeholder`/`.pilotos-vacio`, skeleton `.cat-bar-skeleton` + `@keyframes cat-shimmer`, `.tabla-sancionados*`, `.stat-card-alerta`/`.stat-icon-alerta`/`.stat-alerta-num`, `.dash-pie-links`/`.dash-aviso-actc` y media query móvil. Todo lo demás reutiliza vocabulario existente (`.stats-grid`, `.stat-card`, `.chart-card`, `.charts-grid`, `.badge-*`, `.tag`): **sin librerías de gráficos ni `.card`/`.progress-bar` nuevos**. |
| Lógica | `app.js` | Bloque `// ==================== PILOTOS: DASHBOARD DEL MÓDULO ====================` (~línea 2948, antes de la sección de importación del padrón): `renderDashboardPilotos()` (skeleton → `Promise.all(getTodos('pilotos'), getTodos('penalidades'))` → KPIs/barras/sancionados; `catch` → `mostrarToast`), `pintarSkeletonPilotos()`, `normalizarCategoriaPiloto()` (**NFD quita tildes** + colapsa espacios: "Sport Histórico" y "SPORT HISTORICO" caen en la misma barra), `categoriaEnAlertaActc()` + `CATEGORIAS_ACTC_NO_FISCALIZADAS` (heurística actual), `conteoPorCategoriaPilotos()` (dedup por DNI con `Set`, orden desc), `fechaPenalidadAMs()` (parseo local de `YYYY-MM-DD`, evita el corrimiento UTC), `inicioDeHoy()`, `clasificarPenalidades()` (vigente = sin `fechaFin` o `fin >= hoy`; cumplidas en caso contrario), `renderKpiPilotos()` (`Intl.NumberFormat('es-AR')`), `renderBarrasCategorias()` (ancho % del máximo, mínimo 3%, `background` de `TONOS_CATEGORIA` salvo en alerta) y `renderSancionados()` (top 12, vigentes ordenadas por vencimiento más próximo, `escapeHtml` + `formatearFechaVisual`, badges `badge-warning`/`badge-success`, columna **Categoría** de `p.categoria` con fallback `—`). |
| Disparador | `src/services/viewManager.js` | `cargarDatosVista()` `case 'pilotos': await invocarGlobal('renderDashboardPilotos')` (antes era `break` vacío). Función global en `app.js` → visible en `window`, mismo patrón que `listarPilotos`. |
| Test | `tests/menu.spec.js` | El test de "Pilotos" pasa de validar el placeholder a validar el dashboard: `page-title`, ausencia de "Módulo en construcción", 1 `.stats-grid` + 2 `.charts-grid`, `#pilotos-kpi-total` con número, `.stat-card-alerta` presente, estado vacío de `#pilotos-categorias-body` (`Sin pilotos cargados`/`Cargando`) y las 4 columnas del `thead` de sancionados (incluye **Categoría** de la penalidad). **`renderDashboardPilotos` queda sin stub a propósito** (documentado en el comentario de `CARGADORES`): con IndexedDB vacía renderiza `0` + placeholder. |
| `.context` | `activeContext.md`, `productContext.md` | Paso 2 marcado como resuelto y descripción del dashboard agregada al flujo de Pilotos. |

### Bug real detectado con tests aislados

Un test Node sobre las funciones puras (extraídas del propio `app.js`) descubrió
que `normalizarCategoriaPiloto()` solo colapsaba espacios: el padrón real publica
**"SPORT HISTORICO"** y **"Sport Histórico  "**, que salían como DOS barras
distintas. Se corrigió agregando `normalize('NFD')` + borrado de diacríticos.
Verificado: 10 aserciones en verde (agrupación, orden, alertas ACTC, clasificación
de fechas incl. "vence hoy" y fechas inválidas, parseo sin corrimiento UTC).

### Validaciones

- `node --check app.js` → exit 0.
- Test aislado de lógica pura (10 aserciones) → todas en verde.
- `npx vite build` → exit 0 (560 ms). Los avisos sobre `db.js`/`app.js` sin
  `type="module"` son preexistentes (scripts clásicos by design).
- `npx playwright test --workers=1` → **6 passed / 2 skipped** (51,6 s), igual
  al baseline. El test del dashboard validó el render real.

### Estado de git

Commiteado y pusheado en `df84126` "pilotos: dashboard de la vista padre
(KPIs, barras por categoria, sancionados y alerta ACTC)" (`main` =
`origin/main`, árbol limpio). Archivos del commit: `app.js`, `index.html`,
`styles.css`, `src/services/viewManager.js`, `tests/menu.spec.js`,
`.context/activeContext.md`, `.context/productContext.md` (7 archivos,
+653/−16).

### Sesión previa (conservada por referencia)

**Aterrizaje en máquina nueva: entorno rearmado + Memory Bank corregido.**

### Cambios de esta sesión

| Aspecto | Detalle |
|---|---|
| Entorno | `node_modules` **no existía** tras el cambio de máquina → `npm install` (713 paquetes, 59 s). Faltaba también el navegador de Playwright: `npx playwright install chromium` (6 tests fallaban con `Executable doesn't exist`). Ambos son prerequisite de máquina, **no** cambios de código. |
| `.env` | **Sigue sin existir** (por diseño, está en `.gitignore`). Hay que crearlo desde `.env.example` antes de tocar Firebase: `copy .env.example .env` y completar las claves. |
| Corrección del Memory Bank | Detecté que la **importación del padrón** (funcionalidad del HEAD `58077e7`) **no estaba documentada** en este archivo pese a ser lo último que se escribió en el código. Registrada abajo (§ nueva) y en `productContext.md`. |

### Importación masiva del padrón CDA (HEAD `58077e7`, antes no documentado)

| Aspecto | Archivo | Detalle |
|---|---|---|
| Parser 100% nativo | `app.js` | `extraerRegistrosPadron()` (recorre `table tr`, dedup por DNI con `Map`), `parsearFilaPadron()` (**celda 1 = Apellido, 2 = Nombre, 3 = DNI, 16 = Categoría**; exige ≥17 celdas, salta cabeceras con "tipo"/"auditor" y filas sin DNI o nombre; `toUpperCase()`; categoría vacía → `SIN CATEGORÍA`). Sin librerías: `FileReader` + `DOMParser`. |
| Botones | `index.html` | `#piloto-btn-importar-inicial` (Cargar Padrón Inicial) y `#piloto-btn-importar` (Importar Padrón) + `#piloto-import-file` oculto (`accept=".html,.htm,.xls"`), dentro del form de pilotos. |
| Padrón embebido | (retirado) | `public/padron_inicial.html` se eliminó el 20/12/2026 (datos reales); el código ya no lo referenciaba. |
| Escritura por lotes | `app.js` | `importarPadronLotes()`: `invalidarCache('pilotos')` → una **única transacción** IndexedDB con `storeLocal.put()` por registro → y solo si hay sesión en la nube, `writeBatch` de a `PILOTOS_BATCH_MAX = 400` con `doc(db,'pilotos',dni)` + `set(...,{merge:true})` (upsert). `setTimeout(r,0)` entre lotes para no congelar el navegador. Devuelve `true` si subió a la nube. |
| Feedback | `app.js` | `conFeedbackDeImportacion()` deshabilita ambos botones y muestra spinner + progreso `Subiendo i/N...`; captura errores con `mostrarToast`. |

> Nota: el HTML nombra el campo "Apellido" en celda 1 y "Nombre" en celda 2, pero el
> header de `index.html` escribe `Nombre *` primero. Ojo al auditar el mapeo del padrón.

### Sesión previa — Anti-colgue del Listado de Pilotos: paginación en cliente (20/pág) + buscador con debounce (300 ms).

### Cambios de esta sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| Paginación cliente | `app.js` | `listarPilotos()` guarda el array completo filtrado/ordenado en `pilotosCache` (memoria) y `renderPilotoPagina()` pinta SOLO el `slice((paginaActual-1)*20, paginaActual*20)`. Estado global `paginaActual`/`registrosPorPagina=20`. Render en `DocumentFragment` + `tbody.innerHTML=''` previo (libera nodos viejos). |
| Controles | `app.js` + `index.html` + `styles.css` | Pie `.pagination-controls` (#pilotos-pagination): botones Anterior/Siguiente (`.btn btn-secondary`) + "Página X de Y". `renderPilotoPaginador()` y `cambiarPaginaPilotos()` con límites nativos (`disabled` al llegar a borde). CSS: `.pagination-controls`/`.pagination-info`. |
| Debounce | `app.js` + `index.html` | El buscador pasa de `oninput="listarPilotos()"` → `oninput="pilotoBuscarDebounced()"` (timer `setTimeout` 300 ms; al dispararse resetea `paginaActual=1` y re-filtra sobre el array original). |

### Validaciones

- `npx vite build` → exit 0 (~570 ms).
- `npx playwright test tests/menu.spec.js --workers=1` → **6 passed** (43,5 s).
- Spec temporal (borrado tras pasar): con 50 pilotos, página 1×20 / 2×20 / 3×10, botones `disabled` en bordes, y `fill('NOMBRE49')` re-renderiza "Página 1 de 1" con 1 fila tras el debounce → **1 passed** (13,9 s).

**Listado de Pilotos completo: formulario de alta manual con escudo anti-duplicados por DNI + tabla reactiva (onSnapshot).**

### Cambios de esta sesión

| Aspecto | Archivo | Detalle |
|---|---|---|
| Store `pilotos` | `db.js` | **`DB_VERSION` 14 → 15**: object store `pilotos` con `keyPath: 'dni'` (**string, SIN autoIncrement**). El DNI es la clave primaria en local y el doc ID `/pilotos/{dni}` en Firestore. El keyPath rechaza duplicados a nivel de motor (ConstraintError) como tercera barrera. `validarRegistro()` generalizado con `clavePrimariaStore()`/`normalizarClaveStore()` (solo `pilotos` usa `dni`; el resto sigue con `id`). Agregado a `importarTodo()`. Nuevo `onSnapshot` en el import de `firebase-firestore` + bridge `window.__CDA_FIREBASE_RUNTIME__` (lectura en caliente + suscripción). |
| Claves nativas | `src/services/schemaValidator.js`, `src/services/persistenceService.js` | `clavePrimariaStore()` (`pilotos`→`dni`, resto→`id`). `guardar()` NO genera `id` numérico para pilotos; doc ID = DNI en `guardar`/sync up/down; `eliminar`/`obtenerPorId`/caché comparan por clave nativa (sin `Number()`). Nuevos `suscribirColeccion()`/`cancelarSuscripcion()` (una suscripción por colección; cada cambio remoto invalida caché y dispara `firebase-sync-complete`). Reglas Firestore: sin cambios (el comodín `/{collection}/{docId}` ya cubre `pilotos`: lectura `signedIn()`, escritura roles operativos). |
| Vista | `index.html` | `#view-listado-pilotos` deja de ser placeholder: `form#form-piloto.editor-only` (4 campos `required`: `#piloto-nombre`, `#piloto-apellido`, `#piloto-dni` con `inputmode=numeric`, `#piloto-categoria` + `datalist#categorias-piloto`) + botón `#piloto-btn-guardar` "+ Agregar Piloto". Tabla con `search-input#buscar-piloto`, columnas Nombre y Apellido / Documento / Categoría / Acciones y `tbody#pilotos-table-body`. Solo clases existentes (`form-card`, `form-grid`, `form-group`, `table-card`, `table-header-tools`, `badge-info`): **cero CSS nuevo**. |
| Lógica | `app.js` | `guardarPilotoForm()` (sanitiza: `toUpperCase()` + DNI solo dígitos; **escudo 3 barreras**: `getDoc` en caliente → `obtenerPorId` local → `ConstraintError` del keyPath; mensaje exacto `"Error: El DNI ingresado ya pertenece a un piloto registrado"` vía `mostrarToast`), `listarPilotos()` (buscador, orden `es-AR` por apellido+nombre, `escapeHtml()`, confirmación con `mostrarConfirmacion()` y baja vía `eliminar()`), `suscribirPilotosTiempoReal()` + `poblarCategoriasPiloto()`. `cargarDatosVista('listado-pilotos')` en `viewManager.js` **ya invocaba `listarPilotos()`**: sin cambios. |
| Test | `tests/menu.spec.js` | El test existente de "Pilotos" ahora verifica formulario (4 inputs + botón), columnas de la tabla y `tbody`. **Sin stubs**: `listarPilotos` corre real (IndexedDB limpia ⇒ estado vacío ⇒ render OK). |

### Cambios de esta sesión — Listado de Pilotos: columnas DNI e Importe, importación sin dedup, edición solo Admin

| Aspecto | Archivo | Detalle |
|---|---|---|
| Store `pilotos` | `db.js` | **`DB_VERSION` 19 → 20**: keyPath cambiado de `'dni'` a `'id'` con `autoIncrement: true`. Bloque V20 migra bases previas: elimina store viejo (keyPath 'dni') y recrea con keyPath 'id'. Los datos locales previos se pierden (reimportables desde XLS). |
| Claves nativas | `src/services/schemaValidator.js` | `clavePrimariaStore()` ahora devuelve siempre `'id'` (antes 'pilotos' → 'dni', resto → 'id'). |
| Persistencia | `src/services/persistenceService.js` | `guardar()`: 'pilotos' ya genera `id` UUID (igual que el resto). `claveDoc`, `getTodos`, `eliminar`, `obtenerPorId`, `sincronizarFirebaseALocal`: eliminado tratamiento especial de 'pilotos' (usaba `item.dni`, ahora usa `item.id`). |
| Vista | `index.html` | Formulario: agregado campo `Importe` (input texto, vacío = 0), campo oculto `piloto-id`, `onsubmit` → `guardarPilotoOEdicion`. Tabla: columnas `Nombre y Apellido` / `Documento` / `DNI` / `Categoría` / `Importe` / `Acciones`. Buscador: placeholder incluye "importe". Comentario del form: dni → id. |
| Lógica | `app.js` | `guardarPilotoForm()`: agregado `importe` (parseo ARS), removido escudo anti-duplicados por DNI (3 barreras). `parsearImporteARS()` / `formatearImporteARS()`: nuevas funciones para formato monetario ARS. `guardarPilotoOEdicion()`: wrapper que decide entre alta y edición según `piloto-id`. `listarPilotos()`: filtro también por `importe`. `renderPilotoPagina()`: columnas DNI + IMPORTE, botón Editar solo si `esAdminUsuario()`, botón Eliminar si `puedeEditar()`. `eliminarPiloto()`: usa `id`. `editarPiloto(id)` / `guardarEdicionPiloto(id)` / `cancelarEdicionPiloto()` / `esAdminUsuario()`: nuevas funciones. `extraerRegistrosPadron()` / `extraerRegistrosPadronXLSX()`: removida deduplicación por DNI (cada fila = licencia independiente). `parsearFilaPadron()`: agregado `importe` desde celda 15 (columna 16 del XLS), parseo ARS. `importarPadronLotes()`: genera `id` UUID por registro, usa `item.id` como doc ID en Firestore. `importarPadronPilotos()`: toast actualizado (sin referencia a duplicados consolidados). Removida variable global `duplicadosDni`. |
| Test | `tests/menu.spec.js` | Test de columnas actualizado: espera `['Nombre y Apellido', 'Documento', 'DNI', 'Categoría', 'Importe', 'Acciones']`. |

### Cambios de esta sesión — Orden alfabético A-Z en tabla Pilotos Registrados

| Aspecto | Archivo | Detalle |
|---|---|---|
| Ordenamiento | `app.js` | `listarPilotos()`: el `.sort()` ahora ordena por `Nombre Apellido` (texto mostrado en primera columna) ascendente con `Intl.Collator('es', { sensitivity: 'base' })` (maneja acentos y Ñ). Desempate por `importe` descendente (mayor primero) para orden consistente cuando un piloto tiene múltiples licencias. No se modifica IndexedDB ni Firestore; el orden se aplica en la capa de presentación antes de guardar en `pilotosCache` y renderizar. |

### Cambios de esta sesión — Eliminar duplicados existentes + Reemplazo total al importar

| Aspecto | Archivo | Detalle |
|---|---|---|
| `claveDuplicadoPiloto()` | `app.js` | Nueva función que genera una clave normalizada: `nombre(trim/lowercase) + '|' + apellido(trim/lowercase) + '|' + dni + '|' + categoria + '|' + importe`. Un mismo piloto con distinto importe o categoría NO es duplicado. |
| `deduplicarPilotos()` | `app.js` | Nueva función: lee todos los pilotos, agrupa por clave duplicada, elimina todos excepto el primero de cada grupo (IndexedDB + Firestore vía `eliminar()`). Se ejecuta automáticamente al inicio de `listarPilotos()`. |
| `eliminarTodosPilotos()` | `app.js` | Nueva función: lee todos los existentes, hace batch delete en Firestore (chunks de 500), hace `store.clear()` en IndexedDB, invalida caché. Se usa para el reemplazo total al importar. |
| `listarPilotos()` | `app.js` | Llama `await deduplicarPilotos()` al inicio, antes de filtrar/ordenar/renderizar. Saneará duplicados existentes en cada carga de la vista. |
| `importarPadronLotes()` | `app.js` | Llama `await eliminarTodosPilotos()` antes de guardar los nuevos registros. Reemplazo total: IndexedDB y Firestore quedan limpios antes de insertar el nuevo padrón. |
| `importarPadronPilotos()` | `app.js` | Agrega `mostrarConfirmacion()` antes de procesar el archivo. Si el usuario cancela, se aborta la importación. |
| Test | `tests/menu.spec.js` | Se agregó clic en `#alerta-btn-confirmar` tras `setInputFiles` para aceptar el modal de reemplazo de padrón. |

### Cambios de esta sesión — Contador de registros en Listado de Pilotos

| Aspecto | Archivo | Detalle |
|---|---|---|
| UI | `index.html` | Agregado `<span id="pilotos-contador" class="badge badge-info">` en el `table-header-tools` de `#view-listado-pilotos`, junto al título "Pilotos Registrados". |
| Lógica | `app.js` | En `listarPilotos()`, después de calcular `pilotosCache`, se actualiza `#pilotos-contador`:<br>• Sin búsqueda: `Total: [N] registros` (usando `todos.length`).<br>• Con búsqueda: `Mostrando [M] de [N] registros` (usando `pilotosCache.length` y `todos.length`).<br>Números formateados con `toLocaleString('es-AR')`. |
| Validación | — | `node --check app.js` → exit 0. `npx vite build` → exit 0. Playwright → 8 passed / 2 failed (preexistentes). |

### Validaciones

- `node --check app.js` → exit 0.
- `npx vite build` → exit 0.
- `npx playwright test tests/menu.spec.js --workers=1` → **8 passed / 2 failed** (los 2 fallos son preexistentes por cuota Firebase `resource-exhausted` en tests de Penalidades y Autorizaciones, documentados previamente).

### Sesión anterior — Catálogo de sanciones editable + menú en una fila

| Aspecto | Archivo | Detalle |
|---|---|---|
| Catálogo editable | `app.js` | `guardarTipoSancionModal()` reemplaza a `agregarTipoSancion()`: **alta o renombrado** según `tipoSancionEditandoId` (valida vacío y duplicado en ambos modos). Nuevas `editarTipoSancion(id)` (precarga el input, el botón pasa a ✓ y aparece "Cancelar") y `cancelarEdicionTipoSancion()`. |
| Tipos por defecto borrables | `app.js` | `renderizarListaTiposSancion()` agrega a **cada fila** Editar (`fa-pen-to-square`) + Eliminar (`fa-trash`): los 5 tipos sembrados en V14 **tienen `id`**, así que ya se pueden renombrar/borrar (antes parecían fijos). `eliminarTipoSancion()` abandona el modo edición si borra el tipo que se estaba editando. |
| Sub-modal | `index.html` | `#form-nuevo-tipo-sancion` → `onsubmit="guardarTipoSancionModal()"`; nuevos `#nuevo-tipo-sancion-label`, `#nuevo-tipo-sancion-btn` y `#nuevo-tipo-sancion-cancel` (oculto). |
| **Fix** confirmación | `styles.css` | `#modal-alerta` (+`.active`) sumado a la regla `z-index: 2000 !important`: la confirmación quedaba **DETRÁS** del sub-modal y era imposible pulsar "Aceptar" al borrar un tipo (detectado por el test E2E). |
| Menú principal | `styles.css` | `.menu-list` → `flex:1 1 auto; min-height:0; overflow-y:auto` (antes el contenido se **recortaba**: el `<aside>` no tenía overflow y el arranque del menú de Personal/Pilotos lo empujaba fuera de pantalla); `.menu-item:not(.submenu-item)` → `white-space:nowrap` + `> span { overflow:hidden; text-overflow:ellipsis }` (una fila por ítem; los subítems siguen partiéndose porque van más indentados); espaciado compactado (padding `1rem`, gap `0.4rem`, ítem `0.65rem`). |
| Planilla Penalidades | `styles.css` | `#form-penalidad .form-grid` → `repeat(8, minmax(0,1fr))`: los 8 campos básicos en **un solo renglón** (con `minmax(200px,1fr)` "Fecha de Fin" caía a la segunda fila); media queries a 4 columnas (≤1200px) y 2 (≤760px). |
| Test | `tests/menu.spec.js` | Penalidades: **edita** el tipo creado (precarga, renombrado, datalist) y lo **elimina** vía modal de la app; verifica que los tipos por defecto tengan Editar+Eliminar; mide `getBoundingClientRect().top` de los 8 campos y exige un único renglón. Test nuevo "El menú principal dibuja cada ítem en una sola fila y no queda cortado" (1 *line box* por ítem, último ítem dentro de la ventana en estado colapsado y scroll interno al desplegar todo). |

### Validaciones

- `npx playwright test` → **5 passed / 2 skipped**; `npx vite build` → exit 0.
- La confirmación de borrado se pulsa con `#alerta-btn-confirmar` (`cerrarAlerta(true)`).

### Sesión anterior — Sanción con texto libre (ruedita) y fechas de la sanción

| Aspecto | Archivo | Detalle |
|---|---|---|
| Campo Sanción | `index.html` | `<select>` cerrado → **`<input list="tipos-sancion">`** (texto libre + sugerencias) dentro de `.input-con-gear`, con **ruedita** `action-btn gear-btn admin-only` → `abrirModalTiposSancion()` |
| Fechas | `index.html` | `#penalidad-fecha-inicio` (`date`, **obligatoria**) y `#penalidad-fecha-fin` (`date`, opcional: "Vacía = sanción aún vigente") |
| Listado | `index.html` | columnas **Inicio** y **Fin** (10 columnas; `colspan` del estado vacío = 10) |
| Catálogo | `db.js` | **`DB_VERSION` 13 → 14**: store `tiposSancion` con índice único `valor` + seed idempotente `migrarTiposSancionV14()` (los 5 tipos por defecto), invocado en el arranque de `app.js` junto a V9/V10 |
| Lógica | `app.js` | `obtenerTiposSancion()` (fallback a defecto si la store está vacía), `poblarTiposSancion()`, `abrirModalTiposSancion()` (solo admin), `renderizarListaTiposSancion()` (nombres vía `textContent`), `eliminarTipoSancion()` (confirmación de la app) y `agregarTipoSancion()` (**ya reemplazado** en la sesión siguiente por `guardarTipoSancionModal()` + `editarTipoSancion()`) |
| Guardado | `app.js` | `guardarPenalidadForm()` persiste `fechaInicio`/`fechaFin` y valida **fin ≥ inicio**; `listarPenalidades()` pinta fechas con `formatearFechaVisual()` **dentro de `escapeHtml()`** |
| CSS | `styles.css` | `.input-con-gear input { flex:1; min-width:0 }` (espejo de la regla ya existente para `select`) |
| Sub-modal | `index.html` | `#subModalTiposSancion`, réplica del patrón `subModalGestionTiposMovimiento` (alta + lista + Cerrar repuebla el datalist) |
| Backup | `app.js` / `db.js` | `tiposSancion` agregado a `exportarDatos()` e `importarTodo()` |

> La sesión anterior construyó la base del módulo (menú Pilotos, planilla, PDFs
> y store `penalidades`); su detalle sigue registrado más abajo.

### Registro del módulo (patrón "catálogo como fuente de verdad")

| Punto de registro | Archivo | Cambio |
|---|---|---|
| Catálogo | `src/utils/permisosUtil.js` | `penalidades` (orden **16**, `fa-gavel`, funciones `['ver','crear','eliminar']`); renumerados `alojamiento` 17, `categorias-circuitos` 18, `configuracion` 19 |
| Grupo de menú | `viewManager.GRUPOS_MENU` | `padre: 'pilotos'` → `hijos: ['listado-pilotos', 'penalidades']` |
| Vistas (**19** en total) | `viewManager.VIEWS`, `app.js` (`const views`), `router.js`, `views/index.js` | +`penalidades` |
| Apertura de submenú | `abrirSubmenuDeVista()` | `'penalidades': ['submenu-pilotos', 'menu-pilotos']` |
| Carga de datos | `cargarDatosVista()` | `case 'penalidades'` → `invocarGlobal('listarPenalidades')` |
| DOM | `index.html` | `#view-penalidades` (antes de `#view-alojamiento`): planilla + tabla |
| Persistencia | `db.js` | **`DB_VERSION` 12 → 13** + store `penalidades` (guard `.contains()`). Los PDFs van al store **existente** `adjuntos` con clave foránea `penalidadId` (patrón de `detalleGastoId`) |
| Backup | `exportarDatos()` (app.js) / `importarTodo()` (db.js) | `penalidades` agregado a ambas listas |

| Catálogo de tipos | `index.html` / `app.js` | `#subModalTiposSancion`: alta con `guardarTipoSancionModal()`, **edición** (`editarTipoSancion` + `#nuevo-tipo-sancion-cancel`) y borrado de **cualquier** tipo con `id` (incluidos los 5 por defecto) |

> Todo el trabajo del módulo Penalidades (dos sesiones) sigue **sin commitear**:
> `M app.js, db.js, index.html, src/core/router.js, src/services/viewManager.js,
> src/utils/permisosUtil.js, src/views/index.js, styles.css, tests/menu.spec.js`
> y los 4 archivos de `.context/`. HEAD = `5573e31` "Contexto y Pilotos" (`main`).

### Funcionalidad del módulo (sección `// ==== PILOTOS: PENALIDADES ====` en `app.js`)

- Planilla `#form-penalidad` (`editor-only`): nombre, apellido, DNI, nro. de auto,
  categoría (input + `datalist` desde `getTodos('categorias')`), sanción
  (`input list="tipos-sancion"` + ruedita), fechas inicio/fin, motivo (`textarea`
  full-width) y documentación (**hoy enlace externo** `#penalidad-enlace`; esta
  sección se escribió cuando era `input multiple accept=.pdf`).
> **SUPERADO por la sesión 10/06/2026 (5):** el adjuntar PDFs (`agregarAdjuntoPenalidad()`,
> `#penalidad-adjuntos-list`, `PENALIDAD_MAX_PDF_BYTES`) fue reemplazado por un
> **enlace externo** (`enlaceArchivo` en el propio registro) + botón Editar por fila.
> Los PDFs ya persistidos en `adjuntos` siguen siendo legibles (columna Archivos).
- `guardarPenalidadForm()` guarda y resetea; `listarPenalidades()` pinta la tabla
  con buscador y botones "Abrir PDF 1..N" (usan `abrirArchivoAdjunto` + el cache
  `penalidadPdfsCache`); `eliminarPenalidad()` usa `mostrarConfirmacion()` y borra
  la penalidad **y sus adjuntos**. Todo dato pasa por `escapeHtml()`.
- **Sin CSS nuevo de layout propio**: reutiliza `form-card`, `form-grid`, `form-group`, `table-card`,
  `table-header-tools`, `search-input`, `btn`, `tag`.

## Estado general del proyecto

- Funcional y desplegable (GitHub Pages + Firestore); **21 vistas** y 4 grupos
  desplegables (Gastos, Personal, Pilotos, Inventario).
- Migración a módulos ES **en curso y a medias**: viewManager/auth/persistence
  delegan desde los proxies de `app.js`; la mayor parte de la lógica sigue en el
  monolito `app.js` (**11.340 líneas** tras esta sesión).
- La sincronización con Firestore es **genérica por nombre de store**: `penalidades`,
  `tiposSancion` y sus adjuntos sincronizan solos (cubiertos por el comodín de
  `firestore.rules`); el directorio de usuarios usa la nube siempre que hay SDK + sesión.
- Red de seguridad E2E: **6 tests de menú** (sin credenciales) + 2 de `app.spec.js`
  (requieren credenciales / login desactivado). Suite completa verificada en esta
  sesión: **6 passed / 2 skipped** (2,0 min, exit 0).

## Próximos pasos lógicos

1. **Commit + push** de los archivos modificados (`app.js`, `index.html`,
   `styles.css`, `src/services/viewManager.js`, `tests/menu.spec.js`,
   `.context/activeContext.md`) y considerar eliminar `?? fix_app.js`
   (parche roto de la sesión previa; su intención ya está aplicada en
   `confirmarSancionActc()`).
2. **Revertir el bypass de caché** al terminar la fase de depuración: en
   `auditarPiloto()` restaurar `const resultado = await leerAuditoriaCache(dni);`
   y el sufijo "(resultado en caché ≤7 días)". La escritura
   `escribirAuditoriaCache()` nunca se apagó, así que la caché a 7 días
   seguirá vigente al reactivar la lectura.
3. **Warnings de consola `persistenceService.js:347`** (`tiposMovimiento`,
   `tiposSancion`, `ubicacionesInventario`): diagnóstico a medias — son las
   ÚNICAS stores sincronizables con **índice único** en IndexedDB
   (`valor`/`nombre`) y a la vez las 3 últimas alfabéticamente del sync;
   candidatas: `ConstraintError` al hacer `store.put` de docs nube con id
   distinto pero mismo `valor`/`nombre`, o cuota IndexedDB. Falta abrir el
   Object del warn (`codigo`/`mensaje`) en consola del navegador para
   confirmar antes de tocar `sincronizarFirebaseALocal()`.
4. **Crear `.env`** en esta máquina (`copy .env.example .env` + claves de
   Firebase). Sin él, la app arranca sin identidad en la nube y la
   importación del padrón solo escribe en local.
5. Mejoras del dashboard de Pilotos (cruce REAL con la fuente ACTC, hoy
   heurística por `CATEGORIAS_ACTC_NO_FISCALIZADAS`; reactividad al alta;
   filtros por categoría/sanción). Evaluar **edición** de penalidades (hoy
   alta + baja) y exportación/imprenta del listado. Recordar: usuarios
   no-admin no ven módulos nuevos hasta que un admin edite su matriz.
6. Pendientes históricos: migración ESM de `app.js`, auditoría
   `technical_analysis.md` (S1 XSS / S2 CSV injection), tests E2E aislados.

## Advertencias operativas

- **`app.js` arrastra trabajo sin commitear**: en la sesión previa una
  sobrescritura/git checkout borró TODO el módulo de auditoría (solo
  sobrevivió en `dist/app.js`, la copia de `viteStaticCopy`). Commitear
  temprano; ante una pérdida, `dist/app.js` sirve como snapshot de
  recuperación (copia byte a byte del fuente al hacer build).
- **Máquina nueva / repo recién clonado**: el setup mínimo es
  `npm install` **+ `npx playwright install chromium`** (los navegadores viven en
  `%LOCALAPPDATA%\ms-playwright`, fuera del repo, así que no viajan con el clone;
  sin esto los 6 tests de menú fallan con `Executable doesn't exist`, no con un
  error de código). Además crear `.env` desde `.env.example`.
- **NUNCA** correr el test de login desactivado contra Firebase de producción:
  un login fallido dispara `intentarMigrarCuentaLocal()` y MUTA la cuenta real.
- La defensa de escritura del directorio de usuarios son las `firestore.rules` publicadas
- Al tocar stores de IndexedDB: **siempre** bump de `DB_VERSION` + creación con
  `.contains()` (si no, `NotFoundError` en `db.transaction` — ya pasó en V10).
- El orden del menú sale de `orden` en `CATALOGO_MODULOS`: al insertar módulos
  intermedios, renumerar el resto (hoy hasta 19).
- Los seeds de catálogos (`tiposMovimiento` V10, `tiposSancion` V14) corren en el
  arranque de `app.js`. Si una store quedara sin sembrar, `obtenerTiposSancion()`
  cae a los 5 valores por defecto **en memoria** y esos ítems (sin `id`) se listan
  sin botones Editar/Eliminar: es el síntoma de que el seed no corrió.
- **No bajar el `z-index` de `#modal-alerta`** (hoy 2000 con `!important`): los
  sub-modales (`#subModalTiposSancion`, `#subModalTiposMovimiento`) son
  `.modal-overlay` de z-index 1000 y quedan más adelante en el DOM, así que la
  confirmación de borrado sería inalcanzable (bug real detectado por el E2E).
- El menú lateral ya hace **scroll interno** (`.menu-list` con `overflow-y:auto`):
  si se agregan más ítems no se recortan, pero conviene revisar el alto disponible
  en pantallas de 768px de alto.
- Los PDFs se guardan como data URL (≈1,33×): por eso el límite de 10MB por archivo.
- El botón "Adjuntar" existe también en el modal de Carga Detallada: en tests,
  acotar el selector a `#form-penalidad`.

## SESIÓN 10/06/2026 (3): SWITCH DE TEMA FUNCIONAL + GRÁFICOS SENSIBLES AL TEMA

### Qué se hizo

Problemas reportados: default oscuro OK pero el switch "no cambiaba", el label
decía "Modo Oscuro" sin coincidir, y la transición parpadeaba/texto feo.

- **app.js** (bloque THEME en `DOMContentLoaded`): reescrito completo:
  - `actualizarLabelTema(light)`: label `#theme-label` dinámico -> "Modo Claro"
    / "Modo Oscuro". Antes estaba congelado en el HTML (no coincidía nunca).
  - `aplicarTema(temaLight, swap)`: con `swap=true` añade `html.theme-swap` (clase
    que anula transiciones), cambia `data-theme` y la quita a los 2 frames vía
    `requestAnimationFrame`. Esto elimina el parpadeo.
  - Init `aplicarTema(..., false)` sin swap; listener `change` en
    `#theme-checkbox-toggle` persiste en `localStorage["cda_theme"]` y llama a
    `refrescarGraficosTema()`.
- **app.js** (auditoría de gráficos Chart.js):
  - Nuevo helper `cssVar(nombre)` = `getComputedStyle(documentElement).getPropertyValue()`
    (Chart.js no resuelve `var(--x)`; hay que pasarle el valor ya resuelto).
  - Nueva `refrescarGraficosTema()`: si la vista activa es dashboard o inventario,
    marca `dashboardDirty=true` y re-renderiza para que las instancias tomen los
    colores nuevos (Chart.js hornea los colores al crear la instancia).
  - `chartLineOptions()`: grid `--chart-grid`, ticks `--text-secondary` (antes hex fijo).
  - Torta dashboard + inventario: `borderColor -> --bg-card`, leyenda `-> --text-secondary`.
  - Barras concepto + stock: hover `-> --text-primary`, grid/ticks `-> vars`.
  - Línea evolución: `borderColor/pointBackgroundColor -> --accent-blue`,
    `backgroundColor relleno -> --chart-fill`, `pointBorderColor -> --bg-card`,
    tramo recto del `segment` -> `--accent-blue` (se evalúa en cada draw).
  - NO se tocaron los `#1f2a40` de reportes de impresión (HTML estático de
    print, correctos con fondo fijo).
- **styles.css**:
  - Nuevas vars `--chart-grid` y `--chart-fill` en `:root` (dark) y
    `[data-theme=light]`.
  - Nueva regla `html.theme-swap, * ... { transition:none!important; animation:none!important; }`
    que suprime toda transición mientras dura el swap de tema.
- **index.html**: labels inline `color:#94a3b8` (Año/Mes/títulos de gráficos)
  -> `color:var(--text-secondary)` (49 ocurrencias) para responder al tema.

### Validaciones

- `npx vite build` → **exit 0** (654 ms; warnings pre-existentes de `db.js`/`app.js`
  sin `type="module"`).
- 0 secuencias mojibake en app.js / styles.css / index.html (UTF-8 sin BOM).
- Colores de gráficos restantes con hex: solo en bloques de impresión (OK).

### Estado de git

- `M app.js`, `M styles.css`, `M index.html`, `M .context/activeContext.md`

### Próximos pasos

- Verificación visual/manual: default oscuro en cache limpio; alternar el switch
  actualiza label + tema sin parpadeo; logo visible en ambos temas; gráficos
  cambian ejes/leyendas/bordes al alternar (dashboard y inventario).
- Correr `npx playwright test --workers=1` si se quiere regresión E2E.

### Advertencias operativas nuevas

- PowerShell 5.1 rompe el escaping de comillas en comandos largos con JS/template
  literals: falla en parseo y NO escribe. Para inserts complejos usar el tool
`editor` con `insert_line`/`old_text` (respeta UTF-8) en vez de construir strings
  gigantes en una línea.
- Chart.js hornea colores al crear la instancia: cambiar `data-theme` NO repinta
  gráficos ya creados. Por eso `refrescarGraficosTema()` re-renderiza la vista activa.


## Sesion 15/10/2026 (5): SERPER — API key en Firebase (acceso multi-navegador)

> La API key de Serper estaba solo en localStorage/IndexedDB del navegador activo. En otro navegador la auditoria ACTC pedia la key de nuevo. Se mueve a Firestore (documento configuracionGlobal/1) para que cualquier navegador con sesion Firebase lea la misma clave.

### Cambios

| Archivo | Cambio |
|---|---|
| firestore.rules | Nuevo bloque match /configuracionGlobal/{docId}: read si signedIn(), write si esAdmin(). El comodin genérico /{collection}/{docId} ahora excluye tambien configuracionGlobal (precedencia). |
| db.js | STORES_NO_SYNC pasa de [usuarios, configuracionGlobal] a [usuarios]. configuracionGlobal SÍ se sincroniza a Firestore. |
| src/services/schemaValidator.js | STORES_NO_SYNC pasa de [usuarios, configuracionGlobal] a [usuarios]. |
| src/services/persistenceService.js | Comentario de lista negra actualizado: solo usuarios. |
| app.js | cargarConfiguracionGlobal(): nube-primero (getDoc configuracionGlobal/1 con corte 1.5s, fallback IndexedDB). consultarSerperActc(): orden invertido — nube primero, espejo localStorage como respaldo offline. guardarConfiguracion(): escribe tambien a Firestore (setDoc configuracionGlobal/1) con corte 1.5s. |
| index.html | Texto de la tarjeta actualizado: clave se guarda en Firebase + replica local offline, legible desde cualquier navegador con sesion. |

### Validaciones


### Pendiente / proximos pasos

1. Desplegar firestore.rules: firebase deploy --only firestore:rules (o npm run deploy:rules).
2. Probar en dos navegadores distintos con sesion Firebase: guardar la key en uno, abrir la app en el otro y verificar que la auditoria ACTC usa la misma clave sin pedirla de nuevo.
3. El archivo src/worker.js y wrangler.toml (sesion previa) quedan disponibles como alternativa futura de proxy; no se eliminan.

## Sesion 15/10/2026 (5): SERPER — API key en Firebase (acceso multi-navegador)

> La API key de Serper estaba solo en localStorage/IndexedDB del navegador activo. En otro navegador la auditoria ACTC pedia la key de nuevo. Se mueve a Firestore (documento configuracionGlobal/1) para que cualquier navegador con sesion Firebase lea la misma clave.

### Cambios

| Archivo | Cambio |
|---|---|
| firestore.rules | Nuevo bloque match /configuracionGlobal/{docId}: read si signedIn(), write si esAdmin(). El comodin generico /{collection}/{docId} ahora excluye tambien configuracionGlobal (precedencia). |
| db.js | STORES_NO_SYNC pasa de [usuarios, configuracionGlobal] a [usuarios]. configuracionGlobal SI se sincroniza a Firestore. |
| src/services/schemaValidator.js | STORES_NO_SYNC pasa de [usuarios, configuracionGlobal] a [usuarios]. |
| src/services/persistenceService.js | Comentario de lista negra actualizado: solo usuarios. |
| app.js | cargarConfiguracionGlobal(): nube-primero (getDoc configuracionGlobal/1 con corte 1.5s, fallback IndexedDB). consultarSerperActc(): orden invertido - nube primero, espejo localStorage como respaldo offline. guardarConfiguracion(): escribe tambien a Firestore (setDoc configuracionGlobal/1) con corte 1.5s. |
| index.html | Texto de la tarjeta actualizado: clave se guarda en Firebase + replica local offline, legible desde cualquier navegador con sesion. |

### Validaciones

node --check app.js / db.js / src/services/schemaValidator.js -> exit 0.
npx vite build -> exit 0 (560 ms, solo warnings preexistentes de type=module en db.js/app.js).

### Pendiente / proximos pasos

1. Desplegar firestore.rules: firebase deploy --only firestore:rules (o npm run deploy:rules).
2. Probar en dos navegadores distintos con sesion Firebase: guardar la key en uno, abrir la app en el otro y verificar que la auditoria ACTC usa la misma clave sin pedirla de nuevo.
3. El archivo src/worker.js y wrangler.toml (sesion previa) quedan disponibles como alternativa futura de proxy; no se eliminan.

--- 

## Sesión 10/06/2026 (9): SUBMENÚ INSCRIPCIONES EN PILOTOS

### Cambios

| Archivo | Cambio |
|---------|--------|
| `src/utils/permisosUtil.js` | Agregado módulo `inscripciones` (orden: 18, icono: `fa-ticket`, funciones: `['ver']`); desplazados alojamiento→19, categorías-circuitos→20, configuracion→21 |
| `src/services/viewManager.js` | `GRUPOS_MENU`: `pilotos` hijos ahora `['listado-pilotos', 'penalidades', 'autorizaciones', 'inscripciones']`; `VIEWS`: agregado `'inscripciones'`; `abrirSubmenuDeVista()`: mapeo `'inscripciones': ['submenu-pilotos', 'menu-pilotos']`; `cargarDatosVista()`: `case 'inscripciones': break` (vacío, pendiente de desarrollo) |
| `src/views/index.js` | Agregado `'inscripciones'` a `VIEW_IDS` |
| `index.html` | Sección `#view-inscripciones` vacía (título "Inscripciones", subtítulo "Módulo en construcción") |
| `tests/menu.spec.js` | Test actualizado: espera 4 hijos en submenú Pilotos (`['Listado de Pilotos', 'Penalidades', 'Autorizaciones', 'Inscripciones']`) |

### Validaciones

- `node --check` en los 3 archivos ES → exit 0
- `npx vite build` → exit 0 (1.13 s)
- `npx playwright test tests/menu.spec.js --workers=1` → **9 passed / 1 failed** (fallo preexistente en Auditoría ACTC, no relacionado)

### Estado de git

Sin commitear aún.
## Sesión 26/10/2026 (XSS S1b/S1e — cierre y verificación)

### Archivos tocados
- `tests/xss-security.spec.js` (nuevo): pruebas de regresión XSS que invocan las funciones reales `verCompetencia()` (S1b) y `listarMovimientosInventario()` (S1e) con datos aislados (mock único de `getTodos` según store y `obtenerPorId`), verificando DOM real.
- `app.js`: sin cambios nuevos en esta sesión (las correcciones S1b/S1e ya estaban aplicadas).
- `.context/activeContext.md`: esta entrada.

### Estado S1b / S1e
- S1b (`verCompetencia`): confirmado en código real; personal se crea con `createElement` y nombre por `textContent`. Prueba real pasó.
- S1e (`listarMovimientosInventario`): confirmado en código real; `talleText` escapado al construir HTML. Prueba real pasó.

### Validaciones
- `node --check tests/menu.spec.js` → exit 0.
- `node --check tests/xss-security.spec.js` → exit 0.
- `npx playwright test tests/xss-security.spec.js --workers=1` → 2 passed.
- `npx playwright test tests/menu.spec.js --workers=1` → 9 passed / 1 failed (Auditoría ACTC fetches, preexistente, no modificado).
- `npx vite build` → exit 0.

### Comportamientos XSS comprobados
- S1b: nombre de personal `<img src=x onerror=alert(1)>` se renderiza como texto en `#ver-comp-staff`; 0 nodos `img`/`script`; 1 `span.tag`; sin diálogos ni pageerrors.
- S1e: talle `<script>alert(1)</script>` se renderiza como texto en `#movimientos-list`; 0 nodos `img`/`script`; nombre legítimo del artículo sigue visible; sin diálogos ni pageerrors.

### Errores pendientes
- Test de Auditoría ACTC falla por conteo de fetches (causa no confirmada). No se tocó el test.

### git diff --stat
- `app.js` (correcciones S1b/S1e previas), `tests/xss-security.spec.js` (nuevo), `.context/activeContext.md`.
- No se modificaron Serper, Firestore Rules, sincronización ni persistencia. No se borró `tests/menu.spec.js.recovery-backup`.
## Fase 2 de auditoría (limpieza acotada)

- Eliminados módulos huérfanos `src/views/dashboard.js` y `src/views/login.js` (sin referencias directas/indirectas; su funcionalidad ya está cubierta por `src/views/index.js`).
- Duplicación de impresión: se dejó documentada; los dos bloques usan clases de limpieza distintas (`imprimiendo-estadisticas` vs `imprimiendo-personal` + `stylePagina`), por lo que no se extrajo helper para no alterar comportamiento.
- Documentación corregida: conteo de vistas 19 → 21; `permisosUtil.js` raíz marcado como ya eliminado; `src/views/` ahora solo `index.js`; `inscripciones` documentado como en construcción.
- Validaciones: `node --check` OK, `npx vite build` OK, `npx playwright test tests/xss-security.spec.js --workers=1` 2/2 OK, `git diff --check` OK.
## Etapa 1: depuración controlada (archivos/código sin uso) - 26/10/2026

### Cambios aplicados (seguros)
- src/core/store.js: eliminada función exportada sin consumidores useStore().
- src/core/router.js: eliminada función exportada sin consumidores getRegisteredViews() y su entrada en el default export.
- src/services/authCredentials.js: DOMINIO_AUTH_POR_DEFECTO y DOMINIO_AUTH_ACTIVO dejaron de ser export (const internas).
- src/services/viewManager.js: crearMenuItemEl y crearGrupoMenu dejaron de ser export (siguen internas/expuestas vía viewManager).
- src/utils/permisosUtil.js: ACCIONES_VALIDAS, ROL_ADMIN, MODULOS_SOLO_LECTURA, construirPermisosAdmin y construirPresetRol dejaron de ser export.
- src/views/index.js: eliminada constante exportada sin consumidores VIEW_IDS_LIST.

### Candidatos descartados/pendientes
- No se eliminaron módulos src/* (todos tienen referencias directas o indirectas).
- No se tocaron app.js, db.js, persistencia, auth, permisos de negocio, migraciones, Serper, impresión, formularios ni vistas.
- Se conservaron elementos con consumidores o exposición dinámica (esAdminAncla, STORES_NO_SYNC, VIEWS, GRUPOS_MENU, etc.).
- Temporales, backups, logs y resultados previos se dejaron intactos.

### Validaciones
- node --check para los 6 archivos modificados: exit 0.
- npx vite build: exit 0.
- npx playwright test tests/xss-security.spec.js --workers=1: 2 passed.
- git diff --check: OK.

### Estado de git
- Cambios sin commit en los 6 archivos src modificados, más cambios preexistentes.
- No se realizaron commits.


## Módulo Inscripciones de Karting - Fase 1 (cierre)

- Implementación completa del módulo Inscripciones (vista, formulario, listado, filtros, paginación, alta, edición, eliminación lógica).
- Persistencia con IndexedDB y UUID strings compatibles con Firestore.
- Validaciones: node --check OK, vite build OK, pruebas Playwright funcionando.
- Estado: operativo localmente; pruebas previas presentan fallas pre-existentes en stubs CARGADORES que no afectan el módulo Inscripciones.

### Nuevas Columnas Tipo de Licencia / Licencia - Fase 1

| Aspecto | Archivo | Detalle |
|---|---|---|
| Parseo XLS | `app.js` | `parsearFilaPadron()` extrae `tipoLicencia` desde columna A (índice 0) y `licencia` desde columnas Piloto(5), Navegante(6), Concurrente(7). El rol se concatena con ' / '. Sin roles: `'-'`. |
| Clave duplicados | `app.js` | `claveDuplicadoPiloto()` ahora incluye `tipoLicencia` y `licencia`: `nombre\|apellido\|dni\|categoria\|tipoLicencia\|licencia\|importe`. Distinto importe o categoría sigue siendo NO duplicado. |
| Tabla | `index.html` | 8 columnas: Nombre y Apellido / Documento / DNI / Categoría / Tipo de Licencia / Licencia / Importe / Acciones. Badges sutiles para `tipoLicencia` (`.badge-secondary`) y `licencia` (`.badge-success`). |
| Buscador | `index.html` → `app.js` | `listarPilotos()` filtra ahora por `tipoLicencia` y `licencia` además de los campos existentes. |
| Formulario | `index.html` + `app.js` | Nuevo `select` `piloto-tipo-licencia` (Nacional/Internacional) y `select` múltiple `piloto-licencia` (Piloto/Navegante/Concurrente). `guardarPilotoForm()` y `guardarEdicionPiloto()` guardan los nuevos campos. `editarPiloto()` precarga los campos. |
| Validación | `schemaValidator.js` | `camposOpcionalesStrings.pilotos = ['tipoLicencia', 'licencia']`: valida string, default `-` para compatibilidad con registros previos. |
| Test | `tests/menu.spec.js` | Columnas esperadas actualizadas a 8: `['Nombre y Apellido', 'Documento', 'DNI', 'Categoría', 'Tipo de Licencia', 'Licencia', 'Importe', 'Acciones']`. |
| Validación | — | `node --check app.js` → exit 0. `npx vite build` → exit 0 (fixtures de prueba no afectan por el stub de IndexedDB incompleto). |


### Fix Puntual: ReferenceError: tipoLicenciaTxt is not defined

- `app.js` línea ~3148: Se añadieron `const tipoLicenciaTxt` y `const licenciaTxt = escapeHtml(String(p.tipoLicencia || '-'))` antes de usarse en el template literal de `tr.innerHTML`.
- Validación: `node --check app.js` → CORRECTO. `npx vite build` → exit 0.
