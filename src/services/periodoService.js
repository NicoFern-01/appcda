// Selección de período múltiple (años y meses sueltos). Funciones puras, sin DOM.
// La selección es un array de claves 'YYYY-MM'. Vacía = todo el período.

const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const MAX_MESES_EN_RESUMEN = 4;

const pad2 = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' o ISO => 'YYYY-MM' leyendo el string (sin zona horaria). Inválida => null. */
export function claveMes(fechaStr) {
  if (typeof fechaStr !== 'string') return null;
  const m = /^(\d{4})-(\d{2})(?:$|[-T\s])/.exec(fechaStr.trim());
  if (!m) return null;
  const mes = Number(m[2]);
  if (mes < 1 || mes > 12) return null;
  return `${m[1]}-${m[2]}`;
}

const aSet = (seleccion) => new Set(Array.isArray(seleccion) ? seleccion : (seleccion ? Array.from(seleccion) : []));

/** Selección vacía => todo. Con selección => solo ítems cuya claveMes esté incluida. */
export function filtrarPorPeriodo(items, seleccion, getFecha) {
  const lista = Array.isArray(items) ? items : [];
  const sel = aSet(seleccion);
  if (sel.size === 0) return lista.slice();
  return lista.filter((it) => {
    const k = claveMes(getFecha(it));
    return k !== null && sel.has(k);
  });
}

/** Años presentes (desc), cada uno con sus 12 meses y la cantidad de ítems por mes. */
export function opcionesPeriodo(items, getFechas) {
  const conteo = new Map(); // 'YYYY-MM' => n
  const anos = new Set();
  (Array.isArray(items) ? items : []).forEach((it) => {
    const fechas = [].concat(getFechas(it) || []);
    const claves = new Set(fechas.map(claveMes).filter(Boolean));
    claves.forEach((k) => {
      anos.add(Number(k.slice(0, 4)));
      conteo.set(k, (conteo.get(k) || 0) + 1);
    });
  });
  return Array.from(anos).sort((a, b) => b - a).map((anio) => ({
    anio,
    meses: Array.from({ length: 12 }, (_, i) => {
      const clave = `${anio}-${pad2(i + 1)}`;
      return { clave, mes: i + 1, etiqueta: MESES_CORTOS[i], cantidad: conteo.get(clave) || 0 };
    }),
  }));
}

/** Texto corto de la selección. */
export function resumenSeleccion(seleccion) {
  const claves = Array.from(aSet(seleccion)).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort();
  if (claves.length === 0) return 'Todo el período';
  const porAnio = new Map();
  claves.forEach((k) => {
    const a = k.slice(0, 4);
    porAnio.set(a, (porAnio.get(a) || 0) + 1);
  });
  const completos = Array.from(porAnio.entries()).filter(([, n]) => n === 12).map(([a]) => a);
  if (completos.length === porAnio.size) return completos.join(', ');
  if (claves.length > MAX_MESES_EN_RESUMEN) return `${claves.length} meses seleccionados`;
  return claves.map((k) => `${MESES_CORTOS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`).join(', ');
}

/** Tilda/destilda los 12 meses de un año. Devuelve la nueva selección (ordenada). */
export function alternarAnio(seleccion, anio, tildar) {
  const sel = aSet(seleccion);
  for (let m = 1; m <= 12; m++) {
    const k = `${anio}-${pad2(m)}`;
    if (tildar) sel.add(k); else sel.delete(k);
  }
  return Array.from(sel).sort();
}

/** Alterna un mes puntual. Devuelve la nueva selección (ordenada). */
export function alternarMes(seleccion, clave) {
  const sel = aSet(seleccion);
  if (sel.has(clave)) sel.delete(clave); else sel.add(clave);
  return Array.from(sel).sort();
}

export default { claveMes, filtrarPorPeriodo, opcionesPeriodo, resumenSeleccion, alternarAnio, alternarMes };
