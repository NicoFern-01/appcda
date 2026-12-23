// Datos del Dashboard (Resumen Ejecutivo): normalización de movimientos, filtro por
// período y agregaciones. Funciones puras, sin DOM ni acceso a datos.
//
// Un "período" es un array de claves 'YYYY-MM' (ver periodoService). Vacío = todos los años.
// IMPORTANTE: las reglas reproducen EXACTAMENTE las que usaba renderDashboard antes de
// extraerlas (hay un snapshot de caracterización). Los casos borde se conservan a propósito:
//  - el mes/año de una fecha se lee con new Date(fecha) en hora local (no con el string);
//  - detalle sin fecha usa la de su rendición; sin ninguna de las dos queda fuera de todo;
//  - ids de rendición/competencia se comparan con Number(); los de categoría/concepto, estrictos;
//  - categoriaId numérico o string numérico => por id; otro string (salvo 'general') => por nombre;
//  - 'general' => General / Compartido; vacío => se reparte entre las categorías de la competencia;
//  - categoría inexistente dentro de la competencia => General / Compartido;
//  - concepto inexistente de un detalle => 'Sin concepto'.
import { filtrarPorPeriodo, opcionesPeriodo, resumenSeleccion } from './periodoService.js';

export const MESES_COMPLETOS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const MESES_ABREV = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const NOMBRE_GENERAL = 'General / Compartido';

const pad2 = (n) => String(n).padStart(2, '0');
const RE_CLAVE = /^(\d{4})-(0[1-9]|1[0-2])$/;

// ---------- claves de mes ----------

/** Fecha => 'YYYY-MM' leyendo año/mes locales de new Date(fecha) (igual que el dashboard original). */
export function claveDeFecha(fecha) {
  if (!fecha) return null;
  const f = new Date(fecha);
  if (isNaN(f.getTime())) return null;
  return `${String(f.getFullYear()).padStart(4, '0')}-${pad2(f.getMonth() + 1)}`;
}

/** Desplaza una clave 'YYYY-MM' n meses (negativo = hacia atrás). */
export function desplazarClave(clave, n) {
  const m = RE_CLAVE.exec(clave);
  if (!m) return null;
  const idx = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  return `${String(Math.floor(idx / 12)).padStart(4, '0')}-${pad2((idx % 12) + 1)}`;
}

export function clavesDeAnio(anio) {
  return Array.from({ length: 12 }, (_, i) => `${String(anio).padStart(4, '0')}-${pad2(i + 1)}`);
}

/** Selección saneada: solo claves válidas, sin repetir, ordenadas. */
export function normalizarSeleccion(seleccion) {
  const lista = Array.isArray(seleccion) ? seleccion : (seleccion ? Array.from(seleccion) : []);
  return Array.from(new Set(lista.filter((k) => typeof k === 'string' && RE_CLAVE.test(k)))).sort();
}

/**
 * Clasifica la selección:
 *  - 'anio': los 12 meses de un único año (equivale al 'Todo el año' de antes);
 *  - 'mes': exactamente un mes;
 *  - 'multi': cualquier otra cosa (incluida la selección vacía = todos los años, con todos=true).
 */
export function describirPeriodo(seleccion) {
  const claves = normalizarSeleccion(seleccion);
  if (claves.length === 0) return { modo: 'multi', todos: true, anio: null, mes: null, claves };
  if (claves.length === 1) {
    return { modo: 'mes', todos: false, anio: Number(claves[0].slice(0, 4)), mes: Number(claves[0].slice(5, 7)), claves };
  }
  const anios = new Set(claves.map((k) => k.slice(0, 4)));
  if (claves.length === 12 && anios.size === 1) {
    return { modo: 'anio', todos: false, anio: Number(claves[0].slice(0, 4)), mes: null, claves };
  }
  return { modo: 'multi', todos: false, anio: null, mes: null, claves };
}

/** Texto del período para títulos: 'Junio 2026', 'Año 2026' o el resumen de la selección. */
export function tituloPeriodo(info, seleccion) {
  if (info.modo === 'mes') return `${MESES_COMPLETOS[info.mes - 1]} ${info.anio}`;
  if (info.modo === 'anio') return `Año ${info.anio}`;
  return resumenSeleccion(seleccion);
}

export function etiquetaMes(clave, conAnio) {
  const m = RE_CLAVE.exec(clave);
  if (!m) return String(clave);
  const base = MESES_ABREV[Number(m[2]) - 1];
  return conAnio ? `${base} ${m[1]}` : base;
}

export function etiquetaMesLarga(clave) {
  const m = RE_CLAVE.exec(clave);
  if (!m) return String(clave);
  return `${MESES_COMPLETOS[Number(m[2]) - 1]} ${m[1]}`;
}

// ---------- normalización ----------

/** Resuelve la fecha efectiva de un gasto detallado: la propia o, si no tiene, la de su rendición. */
export function crearResolvedorFechaDetalle(rendiciones) {
  const rendPorId = new Map();
  (Array.isArray(rendiciones) ? rendiciones : []).forEach((r) => {
    const k = Number(r && r.id);
    if (!Number.isNaN(k) && !rendPorId.has(k)) rendPorId.set(k, r);
  });
  const buscarRendicion = (d) => rendPorId.get(Number(d && d.rendicionId)) || null;
  const fechaDeDetalle = (d) => {
    if (d && d.fecha) return d.fecha;
    const rend = buscarRendicion(d);
    return rend ? rend.fecha : null;
  };
  return { fechaDeDetalle, buscarRendicion };
}

/**
 * Gastos simples + detalleGastos => movimientos con la misma forma.
 * Orden: primero todos los simples, luego los detallados (el orden de suma importa en coma flotante).
 * Se descartan los movimientos sin fecha válida (nunca entraron en ningún total del dashboard).
 *  - monto: Number(x || 0) (seguro); montoBruto: Number(g.monto) (el original dejaba NaN en algunos totales).
 */
export function normalizarMovimientos({ gastos, detalleGastos, rendiciones }) {
  const { buscarRendicion } = crearResolvedorFechaDetalle(rendiciones);
  const movs = [];
  (Array.isArray(gastos) ? gastos : []).forEach((g) => {
    const clave = claveDeFecha(g && g.fecha);
    if (!clave) return;
    movs.push({
      tipo: 'gasto',
      fecha: g.fecha,
      clave,
      monto: Number(g.monto || 0),
      montoBruto: Number(g.monto),
      categoriaId: g.categoriaId,
      competenciaId: g.competenciaId,
      concepto: typeof g.concepto === 'string' ? g.concepto.trim() : 'Sin concepto',
      descripcion: typeof g.descripcion === 'string' ? g.descripcion : '',
    });
  });
  (Array.isArray(detalleGastos) ? detalleGastos : []).forEach((d) => {
    const rend = buscarRendicion(d);
    const fecha = d && d.fecha ? d.fecha : (rend ? rend.fecha : null);
    const clave = claveDeFecha(fecha);
    if (!clave) return;
    const monto = Number(d.total || 0);
    movs.push({
      tipo: 'detalle',
      fecha,
      clave,
      monto,
      montoBruto: monto,
      rendicion: rend,
      conceptoId: d.conceptoId,
      descripcion: typeof d.descripcion === 'string' ? d.descripcion : '',
    });
  });
  return movs;
}

// ---------- período ----------

const fechaDeClave = (m) => (m.clave ? `${m.clave}-01` : null);

/** Años (desc) con sus 12 meses y la cantidad de movimientos por mes. Formato de opcionesPeriodo. */
export function opcionesPeriodoMovimientos(movs) {
  return opcionesPeriodo(movs, (m) => [fechaDeClave(m)]);
}

/** Movimientos del período. Selección vacía = todos. */
export function filtrarMovimientos(movs, seleccion) {
  return filtrarPorPeriodo(movs, seleccion, fechaDeClave);
}

/** Por defecto: los 12 meses del año más reciente con datos (o el año actual si no hay datos). */
export function periodoPorDefecto(movs, anioActual) {
  let max = null;
  movs.forEach((m) => {
    const a = Number(m.clave.slice(0, 4));
    if (max === null || a > max) max = a;
  });
  return clavesDeAnio(max !== null ? max : anioActual);
}

/**
 * Meses sobre los que se arman la evolución mensual y el acumulado del período:
 * los de la selección o, con selección vacía, los meses que tienen movimientos.
 */
export function mesesDelPeriodo(seleccion, movs) {
  const claves = normalizarSeleccion(seleccion);
  if (claves.length > 0) return claves;
  return Array.from(new Set(movs.map((m) => m.clave))).sort();
}

export function cruzaAnios(claves) {
  return new Set(claves.map((k) => k.slice(0, 4))).size > 1;
}

// ---------- totales ----------

/** Total del conjunto: suma de simples + suma de detallados (como el original). Usa montoBruto. */
export function totalMovimientos(movs) {
  let simple = 0;
  let detallado = 0;
  movs.forEach((m) => {
    if (m.tipo === 'gasto') simple += m.montoBruto;
    else detallado += m.montoBruto;
  });
  return simple + detallado;
}

/** Map clave => { g, d, n } (suma de simples, suma de detallados, cantidad). */
export function totalesPorClave(movs) {
  const mapa = new Map();
  movs.forEach((m) => {
    let e = mapa.get(m.clave);
    if (!e) { e = { g: 0, d: 0, n: 0 }; mapa.set(m.clave, e); }
    if (m.tipo === 'gasto') e.g += m.monto; else e.d += m.monto;
    e.n += 1;
  });
  return mapa;
}

const totalDe = (mapa, clave) => {
  const e = mapa.get(clave);
  return e ? e.g + e.d : 0;
};

/**
 * Acumulado mes a mes sobre `claves` (en el orden dado), calculado con TODOS los movimientos.
 * gastoPrevio = total del mes calendario anterior; con primeraFilaSinPrevio, la primera fila va en null
 * (comportamiento original: la tabla arrancaba en enero y no miraba diciembre del año anterior).
 */
export function acumuladoMensual(movs, claves, { primeraFilaSinPrevio = false } = {}) {
  const mapa = totalesPorClave(movs);
  let corrida = 0;
  return claves.map((clave, i) => {
    const gastoMes = totalDe(mapa, clave);
    corrida += gastoMes;
    const gastoPrevio = (i === 0 && primeraFilaSinPrevio) ? null : totalDe(mapa, desplazarClave(clave, -1));
    return { clave, anio: Number(clave.slice(0, 4)), mes: Number(clave.slice(5, 7)), gastoMes, acumulado: corrida, gastoPrevio };
  });
}

/** Variación de un mes contra el mes calendario anterior (null si no hay mes previo en el mismo año). */
export function variacionContraMesAnterior(movs, anio, mes) {
  const mapa = totalesPorClave(movs);
  const actual = totalDe(mapa, clavesDeAnio(anio)[mes - 1]);
  const previo = mes > 1 ? totalDe(mapa, clavesDeAnio(anio)[mes - 2]) : null;
  const porcentaje = previo !== null && previo !== 0 ? ((actual - previo) / previo) * 100 : null;
  return { actual, previo, porcentaje };
}

/**
 * Variación del período contra el mismo período del año anterior (cada mes desplazado -12).
 * hayDatosPrevios = existe al menos un movimiento en los meses desplazados.
 */
export function variacionInteranual(movs, claves) {
  const mapa = totalesPorClave(movs);
  let actual = 0;
  let previo = 0;
  let hayDatosPrevios = false;
  claves.forEach((k) => {
    actual += totalDe(mapa, k);
    const kp = desplazarClave(k, -12);
    previo += totalDe(mapa, kp);
    if (mapa.has(kp)) hayDatosPrevios = true;
  });
  const porcentaje = previo > 0 ? ((actual - previo) / previo) * 100 : null;
  return { actual, previo, hayDatosPrevios, porcentaje };
}

// ---------- agregaciones ----------

/**
 * Gasto por categoría deportiva. Devuelve [[nombre, monto], ...] con monto > 0, en el orden de
 * las categorías y 'General / Compartido' al final (igual que el gráfico original).
 */
export function porCategoria(movs, { categorias, competencias }) {
  const cats = Array.isArray(categorias) ? categorias : [];
  const acum = {};
  cats.forEach((c) => { acum[c.nombre] = 0; });
  acum[NOMBRE_GENERAL] = 0;
  // Mismo orden de suma que antes de extraer asignarCategorias (el resultado es idéntico bit a bit).
  asignarCategorias(movs, { categorias: cats, competencias }).forEach((a) => {
    acum[a.categoriaClave] = (acum[a.categoriaClave] || 0) + a.monto;
  });
  return Object.keys(acum).filter((k) => acum[k] > 0).map((k) => [k, acum[k]]);
}

/**
 * Asignación de cada movimiento a categorías deportivas: [{ mov, categoriaClave, monto }].
 * La clave de categoría es su nombre (o 'General / Compartido'). Un movimiento puede generar varias
 * filas: los repartidos entre las categorías de su competencia (monto / cantidad de categorías).
 * Es la única fuente de verdad del gráfico de categorías y del filtro por categoría.
 */
export function asignarCategorias(movs, { categorias, competencias }) {
  const cats = Array.isArray(categorias) ? categorias : [];
  const compPorId = new Map();
  (Array.isArray(competencias) ? competencias : []).forEach((c) => {
    const k = Number(c && c.id);
    if (!Number.isNaN(k) && !compPorId.has(k)) compPorId.set(k, c);
  });
  const out = [];
  const repartir = (mov, comp) => {
    const parte = mov.monto / comp.categoriasIds.length;
    comp.categoriasIds.forEach((catId) => {
      const cat = cats.find((c) => c.id === Number(catId));
      out.push({ mov, categoriaClave: cat ? cat.nombre : NOMBRE_GENERAL, monto: parte });
    });
  };
  const general = (mov) => out.push({ mov, categoriaClave: NOMBRE_GENERAL, monto: mov.monto });

  movs.forEach((m) => {
    if (m.tipo === 'gasto') {
      let catDirecta;
      const cid = m.categoriaId;
      if (typeof cid === 'number' || (typeof cid === 'string' && cid !== 'general' && !isNaN(Number(cid)))) {
        catDirecta = cats.find((c) => c.id === Number(cid));
      } else if (typeof cid === 'string' && cid !== 'general') {
        catDirecta = cats.find((c) => c.nombre === cid);
      }
      if (catDirecta) {
        out.push({ mov: m, categoriaClave: catDirecta.nombre, monto: m.monto });
        return;
      }
      if (cid === 'general') return general(m);
      const comp = compPorId.get(Number(m.competenciaId));
      if (comp && comp.categoriasIds && comp.categoriasIds.length > 0) return repartir(m, comp);
      return general(m);
    }
    // detalle: rendición => competencia => categorías
    if (!m.rendicion) return general(m);
    const comp = compPorId.get(Number(m.rendicion.competenciaId));
    if (!comp || !comp.categoriasIds || comp.categoriasIds.length === 0) return general(m);
    return repartir(m, comp);
  });
  return out;
}

/** Nombre de concepto de un movimiento (clave del gráfico de conceptos y del filtro por concepto). */
export function conceptoDeMov(m, conceptos) {
  if (m.tipo === 'gasto') return m.concepto;
  const lista = Array.isArray(conceptos) ? conceptos : [];
  const conc = lista.find((c) => c.id === Number(m.conceptoId));
  return conc ? conc.nombre.trim() : 'Sin concepto';
}

/** Id numérico de la competencia de un movimiento (gasto: la suya; detalle: la de su rendición) o null. */
export function competenciaDeMov(m) {
  const v = m.tipo === 'gasto' ? m.competenciaId : (m.rendicion ? m.rendicion.competenciaId : null);
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

/** Top N conceptos por monto: [[concepto, monto], ...] de mayor a menor (solo monto > 0). */
export function porConcepto(movs, conceptos, n = 5) {
  const acum = {};
  movs.forEach((m) => {
    const k = conceptoDeMov(m, conceptos);
    if (m.tipo === 'gasto') {
      acum[k] = (acum[k] || 0) + m.montoBruto;
    } else {
      acum[k] = (acum[k] || 0) + m.monto;
    }
  });
  return Object.entries(acum)
    .filter(([, v]) => Number(v) > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}

/** Un valor por clave de `claves` (montoBruto; mismo orden de suma que el original). */
export function serieMensual(movs, claves) {
  const idx = new Map(claves.map((k, i) => [k, i]));
  const datos = Array(claves.length).fill(0);
  movs.forEach((m) => {
    const i = idx.get(m.clave);
    if (i !== undefined) datos[i] += m.montoBruto;
  });
  return datos;
}

/** [{ anio, total }] ordenado por año, con los años presentes en los movimientos. */
export function serieAnual(movs) {
  const mapa = {};
  movs.forEach((m) => {
    const y = Number(m.clave.slice(0, 4));
    mapa[y] = (mapa[y] || 0) + m.monto;
  });
  return Object.keys(mapa).map(Number).sort((a, b) => a - b).map((y) => ({ anio: y, total: mapa[y] || 0 }));
}

/** Un valor por día del mes (anio, mes 1-12). Solo suma movimientos de ese mes. */
export function serieDiaria(movs, anio, mes) {
  const dias = new Date(anio, mes, 0).getDate();
  const porDia = Array(dias).fill(0);
  movs.forEach((m) => {
    const f = new Date(m.fecha);
    if (isNaN(f.getTime())) return;
    if (f.getFullYear() !== anio || (f.getMonth() + 1) !== mes) return;
    porDia[f.getDate() - 1] += m.monto;
  });
  return porDia;
}

// ---------- filtros cruzados (clic en los gráficos) ----------
// filtros = { categoria: nombre|null, concepto: nombre|null, competenciaId: number|null }

const hayValor = (v) => v !== null && v !== undefined;

export function hayFiltros(filtros) {
  const f = filtros || {};
  return hayValor(f.categoria) || hayValor(f.concepto) || hayValor(f.competenciaId);
}

/**
 * Aplica los filtros cruzados. Sin filtros activos devuelve el MISMO array (resultado idéntico al de hoy).
 * `ignorar`: nombres de filtros a saltear (cada gráfico origen ignora su propio filtro).
 * Filtro por categoría: opera sobre las asignaciones (asignarCategorias), no sobre el movimiento entero:
 * devuelve copias del movimiento cuyo monto/montoBruto es lo asignado a esa categoría (`categoriaFiltrada`).
 * ctx = { categorias, competencias, conceptos }.
 */
export function aplicarFiltros(movs, filtros, ctx, { ignorar = [] } = {}) {
  const f = filtros || {};
  const usa = (k) => hayValor(f[k]) && !ignorar.includes(k);
  if (!usa('categoria') && !usa('concepto') && !usa('competenciaId')) return movs;
  let r = movs;
  if (usa('concepto')) r = r.filter((m) => conceptoDeMov(m, ctx && ctx.conceptos) === f.concepto);
  if (usa('competenciaId')) r = r.filter((m) => competenciaDeMov(m) === Number(f.competenciaId));
  if (usa('categoria')) {
    const sumas = new Map();
    asignarCategorias(r, { categorias: ctx && ctx.categorias, competencias: ctx && ctx.competencias }).forEach((a) => {
      if (a.categoriaClave === f.categoria) sumas.set(a.mov, (sumas.get(a.mov) || 0) + a.monto);
    });
    r = r.filter((m) => sumas.has(m)).map((m) => {
      const monto = sumas.get(m);
      return { ...m, monto, montoBruto: monto, categoriaFiltrada: f.categoria };
    });
  }
  return r;
}

/** Datos de presentación de un movimiento (drill-down y tabla de detalle). */
export function describirMovimiento(m, ctx) {
  const comps = (ctx && Array.isArray(ctx.competencias)) ? ctx.competencias : [];
  let concepto;
  if (m.tipo === 'gasto') {
    concepto = (m.concepto || '').trim() || 'Sin concepto';
  } else {
    const lista = (ctx && Array.isArray(ctx.conceptos)) ? ctx.conceptos : [];
    const conc = lista.find((c) => c.id === Number(m.conceptoId));
    concepto = conc ? conc.nombre : 'Sin concepto';
  }
  const competenciaId = competenciaDeMov(m);
  const comp = competenciaId === null ? null : comps.find((c) => Number(c.id) === competenciaId) || null;
  return {
    tipo: m.tipo === 'gasto' ? 'Gasto' : 'Detalle',
    fecha: m.fecha,
    concepto,
    descripcion: (m.descripcion || '').trim() || '—',
    monto: m.monto,
    competenciaId,
    competenciaExiste: !!comp,
    competenciaNombre: competenciaId === null ? '' : (comp ? (comp.nombre || comp.codigo || `Competencia ${competenciaId}`) : `Competencia ${competenciaId}`),
  };
}

/** Filas del detalle (ya filtradas), ordenadas por fecha descendente, con la(s) categoría(s) de cada una. */
export function filasDetalle(movs, ctx) {
  const catsDe = new Map();
  const sinClon = movs.filter((m) => !m.categoriaFiltrada);
  asignarCategorias(sinClon, { categorias: ctx && ctx.categorias, competencias: ctx && ctx.competencias }).forEach((a) => {
    const l = catsDe.get(a.mov) || [];
    if (!l.includes(a.categoriaClave)) l.push(a.categoriaClave);
    catsDe.set(a.mov, l);
  });
  const filas = movs.map((m) => ({
    ...describirMovimiento(m, ctx),
    categoria: m.categoriaFiltrada ? m.categoriaFiltrada : (catsDe.get(m) || [NOMBRE_GENERAL]).join(', '),
    _t: new Date(m.fecha).getTime(),
  }));
  filas.sort((a, b) => (b._t - a._t) || (b.monto - a.monto));
  return filas.map(({ _t, ...resto }) => resto);
}

export default {
  hayFiltros, aplicarFiltros, describirMovimiento, filasDetalle, asignarCategorias, conceptoDeMov, competenciaDeMov,
  MESES_COMPLETOS, MESES_ABREV, NOMBRE_GENERAL,
  claveDeFecha, desplazarClave, clavesDeAnio, normalizarSeleccion, describirPeriodo, tituloPeriodo,
  etiquetaMes, etiquetaMesLarga, crearResolvedorFechaDetalle, normalizarMovimientos,
  opcionesPeriodoMovimientos, filtrarMovimientos, periodoPorDefecto, mesesDelPeriodo, cruzaAnios,
  totalMovimientos, totalesPorClave, acumuladoMensual, variacionContraMesAnterior, variacionInteranual,
  porCategoria, porConcepto, serieMensual, serieAnual, serieDiaria,
};
