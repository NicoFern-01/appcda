// src/services/generadorCompetenciasService.js
// ============================================================
// GENERADOR DE TARJETAS (competencias) DESDE EL CALENDARIO.
//
// Funciones PURAS (sin DOM, sin IndexedDB, sin red): reciben los eventos ya
// parseados del CSV del calendario ([{ mes(0-11), domingo(1-31), categoria,
// lugar }]) y los catálogos locales, y devuelven propuestas para mostrar en una
// vista previa. La escritura la hace app.js (1 escritura por tarjeta).
//
// Los datos del calendario NO son confiables: acá solo se normalizan y comparan;
// la UI los inserta con textContent.
// ============================================================

export const MESES_NOMBRE = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const A_CONFIRMAR = 'A confirmar';

/** Mayúsculas, sin tildes, signos -> espacio y espacios colapsados. */
export function normalizarLugar(s) {
  return String(s ?? '')
    .toUpperCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Como normalizarLugar pero sin ningún separador ('F. NACIONAL' => 'FNACIONAL'). */
export function normalizarCategoria(s) {
  return normalizarLugar(s).replace(/ /g, '');
}

function esLugarAConfirmar(lugar) {
  const n = normalizarLugar(lugar);
  return n === '' || n === 'A CONFIRMAR';
}

const pad2 = (n) => String(n).padStart(2, '0');

function isoDesdeUTC(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/**
 * Viernes (domingo - 2) y domingo del fin de semana de carrera, sin corrimientos de zona
 * horaria (todo en UTC) y con cruce de mes. Si el día no existe en ese mes => valida:false.
 * Si el día existe pero no cae en domingo ese año => advertencia (igual se propone).
 */
export function fechasDeFinDeSemana(anio, mes0, domingo) {
  const a = Number(anio), m = Number(mes0), d = Number(domingo);
  const sinFechas = (advertencia) => ({ fechaInicio: null, fechaFin: null, valida: false, advertencia });
  if (!Number.isInteger(a) || !Number.isInteger(m) || !Number.isInteger(d) || m < 0 || m > 11 || d < 1) {
    return sinFechas('Fecha inválida en el calendario.');
  }
  const msDomingo = Date.UTC(a, m, d);
  const dom = new Date(msDomingo);
  if (dom.getUTCFullYear() !== a || dom.getUTCMonth() !== m || dom.getUTCDate() !== d) {
    return sinFechas(`El día ${d} no existe en ${MESES_NOMBRE[m] || 'ese mes'} de ${a}.`);
  }
  const fechaFin = isoDesdeUTC(msDomingo);
  const fechaInicio = isoDesdeUTC(Date.UTC(a, m, d - 2));
  let advertencia = null;
  if (dom.getUTCDay() !== 0) {
    advertencia = `El ${pad2(d)}/${pad2(m + 1)}/${a} no es domingo: el calendario parece ser de otro año.`;
  }
  return { fechaInicio, fechaFin, valida: true, advertencia };
}

/**
 * Resuelve el circuito por coincidencia del lugar con circuito.nombre / circuito.ubicacion.
 * Exacta o uno contiene al otro (mínimo 4 caracteres). Si hay coincidencias exactas se usan
 * solo esas. Devuelve { circuitoId: id | null, candidatos: [ids] }; id solo si hay 1 candidato.
 * NUNCA crea circuitos.
 */
export function resolverCircuito(lugar, circuitos) {
  const l = normalizarLugar(lugar);
  if (!l || l === 'A CONFIRMAR') return { circuitoId: null, candidatos: [] };
  const exactos = [];
  const parciales = [];
  for (const c of Array.isArray(circuitos) ? circuitos : []) {
    if (!c || c.id === undefined || c.id === null) continue;
    const campos = [normalizarLugar(c.nombre), normalizarLugar(c.ubicacion)].filter(Boolean);
    let exacto = false, parcial = false;
    for (const f of campos) {
      if (f === l) exacto = true;
      else if (Math.min(f.length, l.length) >= 4 && (f.includes(l) || l.includes(f))) parcial = true;
    }
    if (exacto) exactos.push(c.id);
    else if (parcial) parciales.push(c.id);
  }
  const candidatos = exactos.length ? exactos : parciales;
  return { circuitoId: candidatos.length === 1 ? candidatos[0] : null, candidatos };
}

/** Id de la categoría cuyo nombre (o sigla/código) coincide con el del calendario; null si ninguna. */
export function resolverCategoria(nombre, categorias) {
  const n = normalizarCategoria(nombre);
  if (!n) return null;
  for (const c of Array.isArray(categorias) ? categorias : []) {
    if (!c || c.id === undefined || c.id === null || c.activo === false) continue;
    const claves = [c.nombre, c.sigla, c.codigo].map(normalizarCategoria).filter(Boolean);
    if (claves.includes(n)) return c.id;
  }
  return null;
}

/** Nombre sugerido (editable): "Lugar Mes Año - CAT1, CAT2". */
export function nombreSugerido({ lugar, aConfirmar, mes0, anio, categorias }) {
  const cats = (categorias || []).map((c) => String(c).trim()).filter(Boolean);
  const abreviadas = cats.length > 3 ? `${cats.slice(0, 3).join(', ')} +${cats.length - 3}` : cats.join(', ');
  const base = `${aConfirmar ? A_CONFIRMAR : String(lugar || '').trim()} ${MESES_NOMBRE[mes0] || ''} ${anio}`
    .replace(/\s+/g, ' ').trim();
  return (abreviadas ? `${base} - ${abreviadas}` : base).slice(0, 120);
}

/**
 * Agrupa los eventos del mes en propuestas de tarjeta.
 *  - Misma (domingo, lugar normalizado) => UNA tarjeta con todas esas categorías.
 *  - 'A confirmar' no se agrupa: una propuesta por (domingo, categoría).
 */
export function agruparEventos(eventos, mes0, circuitos, categorias, anio = new Date().getFullYear()) {
  const grupos = new Map();
  for (const ev of Array.isArray(eventos) ? eventos : []) {
    if (!ev || Number(ev.mes) !== Number(mes0)) continue;
    const catCal = String(ev.categoria ?? '').trim();
    if (!catCal) continue;
    const fechas = fechasDeFinDeSemana(anio, mes0, ev.domingo);
    if (!fechas.valida) continue; // el día no existe en ese mes: no hay tarjeta posible
    const aConfirmar = esLugarAConfirmar(ev.lugar);
    const catNorm = normalizarCategoria(catCal);
    const clave = aConfirmar
      ? `${fechas.fechaFin}|A_CONFIRMAR|${catNorm}`
      : `${fechas.fechaFin}|${normalizarLugar(ev.lugar)}`;
    let g = grupos.get(clave);
    if (!g) {
      g = { clave, fechas, domingo: Number(ev.domingo), lugar: aConfirmar ? A_CONFIRMAR : String(ev.lugar).trim(), aConfirmar, cats: [], vistas: new Set() };
      grupos.set(clave, g);
    }
    if (!g.vistas.has(catNorm)) { g.vistas.add(catNorm); g.cats.push(catCal); }
  }

  const propuestas = [];
  for (const g of grupos.values()) {
    const ids = [];
    const sinResolver = [];
    for (const nombre of g.cats) {
      const id = resolverCategoria(nombre, categorias);
      if (id === null) sinResolver.push(nombre);
      else if (!ids.includes(id)) ids.push(id);
    }
    const res = g.aConfirmar ? { circuitoId: null, candidatos: [] } : resolverCircuito(g.lugar, circuitos);
    const advertencias = [];
    if (g.fechas.advertencia) advertencias.push(g.fechas.advertencia);
    if (!g.aConfirmar && res.circuitoId === null) {
      advertencias.push(res.candidatos.length > 1
        ? 'Varios autódromos coinciden con el lugar: elegí uno.'
        : 'El lugar no coincide con ningún autódromo cargado: elegilo a mano.');
    }
    if (sinResolver.length) advertencias.push(`Categoría sin equivalente cargado: ${sinResolver.join(', ')}.`);
    propuestas.push({
      tipo: 'crear',
      clave: g.clave,
      anio: Number(anio),
      mes: Number(mes0),
      domingo: g.domingo,
      fechaInicio: g.fechas.fechaInicio,
      fechaFin: g.fechas.fechaFin,
      lugar: g.lugar,
      aConfirmar: g.aConfirmar,
      circuitoId: res.circuitoId,
      circuitoSugerido: res.circuitoId,
      circuitoCandidatos: res.candidatos,
      categoriasCalendario: g.cats.slice(),
      categoriasIds: ids,
      categoriasSinResolver: sinResolver,
      nombre: nombreSugerido({ lugar: g.lugar, aConfirmar: g.aConfirmar, mes0, anio, categorias: g.cats }),
      advertencias,
      existente: false,
    });
  }
  propuestas.sort((a, b) => (a.domingo - b.domingo) || a.lugar.localeCompare(b.lugar, 'es'));
  return propuestas;
}

/**
 * Marca `existente` (y `motivoExistente`) cuando ya hay una competencia local con la misma
 * origenCalendario.clave, o con la misma fechaInicio y el mismo circuitoId (no nulo).
 * Se compara en LOCAL: 0 lecturas de nube. Idempotente; devuelve el mismo array.
 */
export function detectarExistentes(propuestas, competencias) {
  const lista = Array.isArray(competencias) ? competencias : [];
  for (const p of propuestas) {
    p.existente = false;
    p.motivoExistente = '';
    for (const c of lista) {
      if (!c) continue;
      if (c.origenCalendario && c.origenCalendario.clave === p.clave) {
        p.existente = true; p.motivoExistente = 'Ya generada desde el calendario'; break;
      }
      if (p.circuitoId !== null && p.circuitoId !== undefined && p.circuitoId !== '' &&
          c.fechaInicio === p.fechaInicio && c.circuitoId !== null && c.circuitoId !== undefined &&
          Number(c.circuitoId) === Number(p.circuitoId)) {
        p.existente = true; p.motivoExistente = 'Ya hay una competencia en ese autódromo y fecha'; break;
      }
    }
  }
  return propuestas;
}

/**
 * Tarjetas pendientes ("A confirmar") del mes/año cuyo lugar el calendario ya trae concreto.
 * Devuelve propuestas { tipo:'completar', competenciaId, nuevoLugar, circuitoId, ... }.
 */
export function proponerCompletados(eventos, mes0, anio, competencias, circuitos) {
  const out = [];
  for (const comp of Array.isArray(competencias) ? competencias : []) {
    const o = comp && comp.origenCalendario;
    if (!o || o.pendiente !== true) continue;
    if (Number(o.anio) !== Number(anio) || Number(o.mes) !== Number(mes0)) continue;
    const partes = String(o.clave || '').split('|');
    const catNorm = partes[2] || '';
    if (!catNorm) continue;
    const ev = (Array.isArray(eventos) ? eventos : []).find((e) =>
      e && Number(e.mes) === Number(mes0) && Number(e.domingo) === Number(o.domingo) &&
      normalizarCategoria(e.categoria) === catNorm && !esLugarAConfirmar(e.lugar));
    if (!ev) continue;
    const fechas = fechasDeFinDeSemana(anio, mes0, o.domingo);
    if (!fechas.valida) continue;
    const res = resolverCircuito(ev.lugar, circuitos);
    const nuevoLugar = String(ev.lugar).trim();
    out.push({
      tipo: 'completar',
      competenciaId: comp.id,
      nombreActual: comp.nombre,
      anio: Number(anio),
      mes: Number(mes0),
      domingo: Number(o.domingo),
      categoriaCalendario: String(ev.categoria).trim(),
      categoriaNorm: catNorm,
      nuevoLugar,
      claveNueva: `${fechas.fechaFin}|${normalizarLugar(nuevoLugar)}`,
      circuitoId: res.circuitoId,
      circuitoSugerido: res.circuitoId,
      circuitoCandidatos: res.candidatos,
      advertencias: res.circuitoId === null
        ? [res.candidatos.length > 1
          ? 'Varios autódromos coinciden con el lugar: elegí uno.'
          : 'El lugar no coincide con ningún autódromo cargado: elegilo a mano.']
        : [],
    });
  }
  return out;
}

/**
 * Plan completo para un mes: tarjetas a completar + tarjetas nuevas (sin las categorías ya
 * cubiertas por un completado) con las existentes marcadas.
 */
export function planificar({ eventos, mes0, anio, circuitos, categorias, competencias }) {
  const completar = proponerCompletados(eventos, mes0, anio, competencias, circuitos);
  const cubiertos = new Set(completar.map((c) => `${c.domingo}|${c.categoriaNorm}`));
  const restantes = (eventos || []).filter((e) =>
    !(e && Number(e.mes) === Number(mes0) && cubiertos.has(`${Number(e.domingo)}|${normalizarCategoria(e.categoria)}`)
      && !esLugarAConfirmar(e.lugar)));
  const nuevas = detectarExistentes(agruparEventos(restantes, mes0, circuitos, categorias, anio), competencias);
  return { nuevas, completar };
}

/** Errores que impiden crear/aplicar una propuesta (lista vacía = válida). */
export function validarPropuesta(p) {
  const errores = [];
  if (!p) return ['Propuesta inválida.'];
  if (p.tipo === 'completar') {
    if (p.circuitoId === null || p.circuitoId === undefined || p.circuitoId === '') errores.push('Elegí el autódromo.');
    return errores;
  }
  if (!String(p.nombre || '').trim()) errores.push('Falta el nombre.');
  if (!Array.isArray(p.categoriasIds) || p.categoriasIds.length === 0) errores.push('Elegí al menos una categoría.');
  if (!p.fechaInicio || !p.fechaFin) errores.push('Faltan las fechas.');
  else if (p.fechaFin < p.fechaInicio) errores.push('La fecha fin es anterior al inicio.');
  const sinCircuito = p.circuitoId === null || p.circuitoId === undefined || p.circuitoId === '';
  if (sinCircuito && !p.aConfirmar) errores.push('Elegí el autódromo.');
  return errores;
}

/** Objeto competencia listo para guardar (alta). `codigo` lo genera app.js como el formulario. */
export function construirCompetencia(p, { codigo, ahora }) {
  const sinCircuito = p.circuitoId === null || p.circuitoId === undefined || p.circuitoId === '';
  return {
    nombre: String(p.nombre).trim(),
    circuitoId: sinCircuito ? null : Number(p.circuitoId),
    fechaInicio: p.fechaInicio,
    fechaFin: p.fechaFin,
    categoriasIds: p.categoriasIds.map(Number),
    staffIds: [],
    documentosUrl: '',
    codigo,
    origenCalendario: {
      clave: p.clave,
      anio: p.anio,
      mes: p.mes,
      domingo: p.domingo,
      lugar: p.lugar,
      pendiente: sinCircuito,
      generadaEn: ahora,
    },
  };
}

/**
 * Competencia actualizada al completar un pendiente. Solo toca circuitoId y origenCalendario
 * (y el nombre únicamente si seguía siendo el sugerido automático).
 */
export function aplicarCompletado(comp, p) {
  const o = comp.origenCalendario || {};
  const nombreAuto = nombreSugerido({
    lugar: A_CONFIRMAR, aConfirmar: true, mes0: p.mes, anio: p.anio, categorias: [p.categoriaCalendario],
  });
  const nombreNuevo = nombreSugerido({
    lugar: p.nuevoLugar, aConfirmar: false, mes0: p.mes, anio: p.anio, categorias: [p.categoriaCalendario],
  });
  return {
    ...comp,
    nombre: comp.nombre === nombreAuto ? nombreNuevo : comp.nombre,
    circuitoId: Number(p.circuitoId),
    origenCalendario: { ...o, pendiente: false, lugar: p.nuevoLugar, clave: p.claveNueva },
  };
}

export default {
  MESES_NOMBRE,
  normalizarLugar,
  normalizarCategoria,
  fechasDeFinDeSemana,
  resolverCircuito,
  resolverCategoria,
  nombreSugerido,
  agruparEventos,
  detectarExistentes,
  proponerCompletados,
  planificar,
  validarPropuesta,
  construirCompetencia,
  aplicarCompletado,
};
