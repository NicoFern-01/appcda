// src/services/controlAavService.js
// ============================================================
// SUBMODULO "Funcion control AAV" (grupo Pilotos).
// Compara 3 archivos (Base AAV, CDA, WEB) por NUMERO DE FACTURA.
//
// Funciones puras y testeables. No toca el DOM salvo DOMParser (para leer
// tablas HTML). SheetJS NO se importa: la lectura de .xls/.xlsx binarios llega
// por parametro (`leerXlsx`, que app.js arma con `cargarXLSX()`).
//
// CUOTA FIREBASE (Spark): cada comparativa es UN documento compacto
// (sin archivos crudos ni base64) con un tope de 850 KB; ver
// `construirDocumentoComparativa`. Cada fila se guarda como UN string
// (Firestore no admite arrays anidados), separado por SEP.
// ============================================================

export const LIMITE_ARCHIVO_BYTES = 15 * 1024 * 1024;
export const LIMITE_DOC_BYTES = 850 * 1024;
export const TOPE_HISTORIAL = 20;
export const FORMATO_DOC = 'compacto-v1';
// Separador de campos de una fila compacta: TAB (los textos se sanean sin caracteres de control).
export const SEP = '\t';

export const ETIQUETAS_ARCHIVO = Object.freeze({ aav: 'Base AAV', cda: 'CDA', web: 'WEB' });

const TEXTO_ESTADO = Object.freeze(['FACTURA ENCONTRADA', 'NO SE ENCONTRO FACTURA']);
const TEXTO_NOMBRE = Object.freeze(['NOMBRE IGUAL', 'NOMBRE DIFERENTE', 'NO APLICA']);
const TEXTO_IMPORTE = Object.freeze(['IMPORTE CORRECTO', 'IMPORTE DIFERENTE', 'NO APLICA']);
const TEXTO_FECHA = Object.freeze(['FECHA IGUAL', 'FECHA DIFERENTE', 'NO APLICA']);
const TEXTO_ORIGEN = Object.freeze(['', 'CDA', 'WEB', 'CDA+WEB']);

export const CABECERA_DOC = Object.freeze([
  'FACTURA', 'PILOTO', 'IMPORTE AAV', 'FECHA AAV', 'ESTADO', 'NOMBRE', 'IMPORTE', 'FECHA', 'DETALLE', 'ORIGEN'
]);
export const CABECERA_EXPORT = Object.freeze([
  'FACTURA', 'ESTADO DE FACTURA', 'COMPARACION NOMBRE', 'COMPARACION IMPORTE',
  'COMPARACION FECHA DE PAGO', 'DETALLE / ORIGEN'
]);

// ------------------------------------------------------------
// NORMALIZADORES
// ------------------------------------------------------------

function sinTildes(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Encabezado: sin tildes, mayusculas, trim, espacios colapsados (y sin BOM). */
export function normalizarEncabezado(valor) {
  return sinTildes(valor).replace(/^\uFEFF/, '').toUpperCase().replace(/\s+/g, ' ').trim();
}

function claveEncabezado(valor) {
  return normalizarEncabezado(valor).replace(/[\s_]/g, '');
}

/** Solo digitos, sin ceros a la izquierda. '' si no hay digitos. */
export function normalizarNroFactura(valor) {
  if (valor === null || valor === undefined) return '';
  let s;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return '';
    s = Number.isInteger(valor) ? String(valor) : String(Math.trunc(valor));
  } else {
    s = String(valor).trim();
    // Notacion cientifica ('6,5E+10') o decimal con ceros ('65000039787.0'): se lee como entero.
    if (/^\d+([.,]\d+)?e[+-]?\d+$/i.test(s)) {
      const n = Number(s.replace(',', '.'));
      if (Number.isFinite(n) && n >= 0 && n < 1e21) return normalizarNroFactura(Math.trunc(n));
    } else if (/^\d+[.,]0{1,2}$/.test(s)) {
      s = s.replace(/[.,]0+$/, '');
    }
  }
  const digitos = s.replace(/\D/g, '');
  if (!digitos) return '';
  // Una factura formada solo por ceros no es una factura (celdas con fórmulas que dan 0 en
  // hojas con ~1M de filas formateadas): se descarta para no inflar totales ni la memoria.
  return digitos.replace(/^0+/, '');
}

function fechaValida(a, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && a >= 1900 && a <= 2200)) return false;
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function aISO(a, m, d) {
  return `${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** dd/mm/yyyy, d-m-yy, yyyy-mm-dd, serial Excel (30000-70000) o Date -> 'YYYY-MM-DD'. '' si invalida. */
export function normalizarFechaISO(valor) {
  if (valor === null || valor === undefined || valor === '') return '';
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return '';
    return aISO(valor.getFullYear(), valor.getMonth() + 1, valor.getDate());
  }
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor) || valor < 30000 || valor > 70000) return '';
    const ms = Date.UTC(1899, 11, 30) + Math.floor(valor) * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = String(valor).trim();
  if (!s) return '';
  if (/^\d{5}(\.\d+)?$/.test(s)) return normalizarFechaISO(Number(s));
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\D.*)?$/);
  if (m) {
    const [a, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return fechaValida(a, mes, dia) ? aISO(a, mes, dia) : '';
  }
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:\D.*)?$/);
  if (m) {
    const dia = Number(m[1]);
    const mes = Number(m[2]);
    let a = Number(m[3]);
    if (m[3].length === 2) a += a <= 69 ? 2000 : 1900;
    return fechaValida(a, mes, dia) ? aISO(a, mes, dia) : '';
  }
  return '';
}

/** Acepta '1.234,56', '1,234.56', '$ 1234' o number. Devuelve number o NaN. */
export function normalizarImporte(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : NaN;
  if (valor === null || valor === undefined) return NaN;
  let s = String(valor).replace(/[^\d.,-]/g, '');
  if (!s) return NaN;
  const negativo = s.startsWith('-');
  s = s.replace(/-/g, '');
  if (!/\d/.test(s)) return NaN;
  const ultimaComa = s.lastIndexOf(',');
  const ultimoPunto = s.lastIndexOf('.');
  const cuenta = (c) => s.split(c).length - 1;
  if (ultimaComa >= 0 && ultimoPunto >= 0) {
    if (ultimaComa > ultimoPunto) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (ultimaComa >= 0) {
    const tras = s.length - ultimaComa - 1;
    const miles = cuenta(',') > 1 || (tras === 3 && /^\d{1,3},\d{3}$/.test(s) && !s.startsWith('0'));
    s = miles ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (ultimoPunto >= 0) {
    const tras = s.length - ultimoPunto - 1;
    const miles = cuenta('.') > 1 || (tras === 3 && /^\d{1,3}\.\d{3}$/.test(s) && !s.startsWith('0'));
    s = miles ? s.replace(/\./g, '') : s;
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return NaN;
  return negativo ? -n : n;
}

/** Mayusculas, sin tildes ni signos, tokens ordenados: 'PEREZ JUAN' == 'JUAN PEREZ'. */
export function normalizarNombreTokens(valor) {
  const limpio = sinTildes(valor).toUpperCase().replace(/[^A-Z0-9\s]/g, ' ');
  return limpio.split(/\s+/).filter(Boolean).sort().join(' ');
}

function nombreExacto(valor) {
  return String(valor ?? '').trim().toUpperCase();
}

// ------------------------------------------------------------
// LECTURA DE ARCHIVOS -> MATRICES (array de filas, cada fila array de celdas)
// ------------------------------------------------------------

/** UTF-8 con fallback a windows-1252 si aparece U+FFFD. Quita BOM. */
export function decodificarTexto(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let texto = new TextDecoder('utf-8').decode(u8);
  if (texto.includes('\uFFFD')) {
    try { texto = new TextDecoder('windows-1252').decode(u8); } catch (e) { /* queda UTF-8 */ }
  }
  return texto.replace(/^\uFEFF/, '');
}

export function esContenidoHtml(texto) {
  const cabeza = String(texto).slice(0, 4000);
  return /^\s*<(!doctype|html|table|\?xml|meta|head|body)/i.test(cabeza) || /<table[\s>]/i.test(cabeza);
}

function esExcelBinario(u8) {
  if (u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b) return true; // xlsx (zip)
  if (u8.length >= 4 && u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0) return true; // xls (OLE)
  return false;
}

function detectarSeparador(texto) {
  const lineas = texto.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '').slice(0, 5);
  const candidatos = ['\t', ';', ','];
  let mejor = ',';
  let mejorCuenta = -1;
  for (const sep of candidatos) {
    let total = 0;
    for (const linea of lineas) {
      let enComillas = false;
      for (const ch of linea) {
        if (ch === '"') enComillas = !enComillas;
        else if (ch === sep && !enComillas) total++;
      }
    }
    if (total > mejorCuenta) { mejorCuenta = total; mejor = sep; }
  }
  return mejor;
}

/** CSV con separador autodetectado (',' ';' tab) y comillas. */
export function parsearCSV(texto) {
  const sep = detectarSeparador(texto);
  const filas = [];
  let fila = [];
  let celda = '';
  let enComillas = false;
  const n = texto.length;
  for (let i = 0; i < n; i++) {
    const ch = texto[i];
    if (enComillas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') { celda += '"'; i++; } else enComillas = false;
      } else celda += ch;
    } else if (ch === '"') {
      enComillas = true;
    } else if (ch === sep) {
      fila.push(celda); celda = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      fila.push(celda); celda = '';
      filas.push(fila); fila = [];
    } else celda += ch;
  }
  if (celda !== '' || fila.length > 0) { fila.push(celda); filas.push(fila); }
  return filas;
}

/** Todas las tablas de un HTML como matrices (textContent, espacios colapsados). */
export function parsearTablasHTML(texto) {
  if (typeof DOMParser === 'undefined') throw new Error('Este entorno no puede leer tablas HTML.');
  const doc = new DOMParser().parseFromString(texto, 'text/html');
  const matrices = [];
  doc.querySelectorAll('table').forEach((tabla) => {
    const matriz = [];
    Array.from(tabla.rows).forEach((tr) => {
      matriz.push(Array.from(tr.cells).map((td) => String(td.textContent || '').replace(/\s+/g, ' ').trim()));
    });
    if (matriz.length) matrices.push(matriz);
  });
  return matrices;
}

/**
 * Lee un archivo (File/Blob) y devuelve una lista de matrices.
 * @param {File} archivo
 * @param {{ leerXlsx?: (buf: ArrayBuffer) => Promise<any[][][]> }} opciones
 */
export async function leerArchivoComoMatrices(archivo, opciones = {}) {
  if (!archivo) throw new Error('no se seleccionó el archivo');
  if (archivo.size > LIMITE_ARCHIVO_BYTES) {
    throw new Error(`supera el máximo de ${Math.round(LIMITE_ARCHIVO_BYTES / 1024 / 1024)} MB`);
  }
  const buffer = await archivo.arrayBuffer();
  const u8 = new Uint8Array(buffer);
  if (esExcelBinario(u8)) {
    if (typeof opciones.leerXlsx !== 'function') throw new Error('no hay lector de Excel disponible');
    const matrices = await opciones.leerXlsx(buffer);
    return Array.isArray(matrices) ? matrices : [];
  }
  const texto = decodificarTexto(u8);
  if (esContenidoHtml(texto)) return parsearTablasHTML(texto);
  return [parsearCSV(texto)];
}

/** Acepta texto (CSV/HTML), una matriz o una lista de matrices. */
function aMatrices(entrada) {
  if (typeof entrada === 'string') {
    const texto = entrada.replace(/^\uFEFF/, '');
    return esContenidoHtml(texto) ? parsearTablasHTML(texto) : [parsearCSV(texto)];
  }
  if (Array.isArray(entrada)) {
    if (entrada.length && Array.isArray(entrada[0]) && Array.isArray(entrada[0][0])) return entrada;
    return [entrada];
  }
  return [];
}

function celdaVacia(v) {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

/**
 * Busca la fila de encabezados y devuelve las filas como objetos { CLAVE: valor }.
 * @param {Array} matrices
 * @param {string[]} obligatorias columnas exigidas
 * @param {string[][]} grupos grupos "al menos una de"
 * @param {string} etiqueta nombre del archivo para el mensaje de error
 */
function filasPorEncabezado(matrices, obligatorias, grupos, etiqueta) {
  let mejor = null;
  for (const matriz of matrices) {
    const limite = Math.min(matriz.length, 30);
    for (let i = 0; i < limite; i++) {
      const claves = (matriz[i] || []).map(claveEncabezado);
      const faltan = [];
      obligatorias.forEach((col) => { if (!claves.includes(claveEncabezado(col))) faltan.push(col); });
      grupos.forEach((g) => {
        if (!g.some((col) => claves.includes(claveEncabezado(col)))) faltan.push(g.join(' o '));
      });
      const puntaje = obligatorias.length + grupos.length - faltan.length;
      if (!mejor || puntaje > mejor.puntaje) mejor = { puntaje, faltan, matriz, indice: i, claves };
      if (faltan.length === 0) break;
    }
    if (mejor && mejor.faltan.length === 0) break;
  }
  if (!mejor) throw new Error(`Archivo ${etiqueta}: está vacío o no contiene una tabla legible.`);
  if (mejor.faltan.length > 0) {
    throw new Error(`Archivo ${etiqueta}: faltan las columnas obligatorias: ${mejor.faltan.join(', ')}.`);
  }
  const filas = [];
  for (let r = mejor.indice + 1; r < mejor.matriz.length; r++) {
    const cruda = mejor.matriz[r] || [];
    if (cruda.every(celdaVacia)) continue;
    const obj = {};
    mejor.claves.forEach((clave, c) => { if (clave && !(clave in obj)) obj[clave] = cruda[c]; });
    filas.push(obj);
  }
  return filas;
}

function col(fila, nombre) {
  return fila[claveEncabezado(nombre)];
}

// ------------------------------------------------------------
// MOTOR GENERICO DE ENCABEZADOS (por palabras, no por clave exacta)
// Se usa cuando el esquema original de cada archivo no aplica. Reconoce columnas
// en cualquier orden, con palabras de relleno ('de', 'del'), camelCase, guiones, etc.
// Solo la columna de factura es obligatoria: lo demas se avisa y sigue.
// ------------------------------------------------------------

const PALABRAS_VACIAS = new Set(['DE', 'DEL', 'LA', 'EL', 'LOS', 'LAS', 'Y']);
const SINONIMOS_NRO = new Set(['NUMERO', 'NRO', 'NUM', 'N']);
// Vocabulario para separar palabras pegadas en mayusculas ('NUMEROFACTURA' -> NUMERO FACTURA).
const VOCABULARIO = Object.freeze([
  'FACTURADO', 'COMPROBANTE', 'TRANSACCION', 'VENCIMIENTO', 'ELECTRONICO', 'UNITARIO', 'APELLIDO', 'LICENCIA',
  'EMISION', 'IMPORTE', 'CLIENTE', 'FACTURA', 'NOMBRE', 'PILOTO', 'CODIGO', 'ESTADO', 'NUMERO', 'SOCIAL',
  'FECHA', 'VALOR', 'TOTAL', 'MONTO', 'ORDEN', 'RAZON', 'NETO', 'PAGO', 'DESC', 'MAIL', 'NRO', 'DNI', 'DEL', 'DE'
]);

function segmentarPalabra(p) {
  if (p === '') return [];
  for (const w of VOCABULARIO) {
    if (p.startsWith(w)) {
      const resto = segmentarPalabra(p.slice(w.length));
      if (resto) return [w, ...resto];
    }
  }
  return null;
}

/** 'Numero de Factura' / 'NumeroFactura' / 'NUMERO_FACTURA' -> ['NRO', 'FACTURA']. */
export function tokensEncabezado(valor) {
  const base = sinTildes(valor).replace(/^\uFEFF/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toUpperCase()
    .replace(/N[°º]/g, 'NRO ');
  const out = [];
  for (const crudo of base.split(/[^A-Z0-9]+/).filter(Boolean)) {
    let partes = [crudo];
    if (crudo.length >= 8 && !VOCABULARIO.includes(crudo)) {
      const seg = segmentarPalabra(crudo);
      if (seg) partes = seg;
    }
    for (const p of partes) {
      if (PALABRAS_VACIAS.has(p)) continue;
      out.push(SINONIMOS_NRO.has(p) ? 'NRO' : p);
    }
  }
  return out;
}

const tieneAlguna = (toks, lista) => lista.some((w) => toks.includes(w));

function puntajeFactura(toks) {
  if (tieneAlguna(toks, ['ESTADO', 'ORDEN', 'LICENCIA', 'CODIGO', 'ELECTRONICO', 'FECHA', 'IMPORTE', 'TOTAL', 'VALOR', 'MONTO', 'DESC', 'DNI', 'CLIENTE', 'MAIL'])) return 0;
  if (!tieneAlguna(toks, ['FACTURA', 'FACT', 'COMPROBANTE'])) return 0;
  return 10 + (toks.includes('NRO') ? 2 : 0);
}

function puntajeFecha(toks) {
  if (!toks.includes('FECHA')) return 0;
  if (tieneAlguna(toks, ['TRANSACCION', 'EMISION', 'VENCIMIENTO', 'VTO', 'ALTA', 'NACIMIENTO', 'CREACION'])) return 1;
  return toks.includes('PAGO') ? 10 : 5;
}

/** Prioridad de una columna como importe (1 = la mejor, 0 = no sirve). */
function prioridadImporte(toks) {
  // 'IMPORTE AAV' (comision), 'NETO UNIT S/DESC' (unitario) e 'IVA ...' no son el importe cobrado.
  if (tieneAlguna(toks, ['ESTADO', 'FECHA', 'DNI', 'CODIGO', 'IVA', 'CLIENTE', 'PILOTO', 'NOMBRE', 'MAIL', 'AAV', 'UNIT'])) return 0;
  const t = (w) => toks.includes(w);
  if (t('IMPORTE')) return 1;
  if (t('VALOR') && t('UNITARIO')) return 2;
  if (t('NETO') && t('DESC')) return 3;
  if (t('TOTAL') && t('DESC')) return 4;
  if (t('TOTAL') && t('FACTURADO')) return 5;
  if (t('MONTO')) return 6;
  if (t('TOTAL')) return 7;
  return 0;
}

const NO_ES_NOMBRE = ['DNI', 'CODIGO', 'NRO', 'LICENCIA', 'MAIL', 'VEHICULO', 'ESTADO', 'FECHA', 'DESCRIPCION', 'ID'];

function celdasEncabezado(fila) {
  return (fila || []).map((c) => (c === null || c === undefined ? '' : String(c).replace(/\s+/g, ' ').trim()));
}

function digitosFactura(v) {
  return normalizarNroFactura(v).length;
}

/** Entre varias columnas candidatas a factura, ordena: mas valores de >=8 digitos, luego mas valores, luego puntaje. */
function ordenarCandidatasFactura(matriz, indice, cands) {
  const stats = cands.map((c) => {
    let largos = 0;
    let validos = 0;
    const tope = Math.min(matriz.length, indice + 1 + 5000);
    for (let r = indice + 1; r < tope; r++) {
      const n = digitosFactura((matriz[r] || [])[c.col]);
      if (n > 0) validos++;
      if (n >= 8) largos++;
    }
    return { ...c, largos, validos };
  });
  return stats.sort((a, b) => (b.largos - a.largos) || (b.validos - a.validos) || (b.puntaje - a.puntaje) || (a.col - b.col));
}

/** Asigna columnas a campos para UNA fila de encabezado. null si no hay columna de factura. */
function mapearEncabezado(matriz, indice) {
  const enc = celdasEncabezado(matriz[indice]);
  const toks = enc.map(tokensEncabezado);

  const candFactura = [];
  toks.forEach((t, col) => { const puntaje = puntajeFactura(t); if (puntaje > 0) candFactura.push({ col, puntaje }); });
  if (candFactura.length === 0) return null;
  const facturas = ordenarCandidatasFactura(matriz, indice, candFactura).map((c) => c.col);

  // Fecha: la de pago gana; las de transaccion/emision solo como ultimo recurso.
  let fecha = null;
  let fechaPuntaje = 0;
  toks.forEach((t, col) => {
    const p = puntajeFecha(t);
    if (p > fechaPuntaje) { fecha = col; fechaPuntaje = p; }
  });

  const importes = toks
    .map((t, col) => ({ col, p: prioridadImporte(t) }))
    .filter((x) => x.p > 0)
    .sort((a, b) => (a.p - b.p) || (a.col - b.col))
    .map((x) => x.col);

  // Nombre: piloto > razon social > apellido+nombre > nombre suelto > cliente (con aviso).
  const idx = (pred) => toks.map((t, col) => (pred(t) ? col : -1)).filter((c) => c >= 0);
  let nombre = null; // { columnas: number[], combinar: boolean, cliente: boolean }
  const piloto = idx((t) => t.includes('PILOTO') && !tieneAlguna(t, NO_ES_NOMBRE));
  const razon = idx((t) => t.includes('RAZON') && !tieneAlguna(t, ['CLIENTE', ...NO_ES_NOMBRE]));
  const mixta = idx((t) => t.includes('APELLIDO') && t.includes('NOMBRE') && !tieneAlguna(t, ['CLIENTE', 'PILOTO', ...NO_ES_NOMBRE]));
  const apellido = idx((t) => t.includes('APELLIDO') && !t.includes('NOMBRE') && !tieneAlguna(t, ['CLIENTE', 'PILOTO', ...NO_ES_NOMBRE]));
  const nombreSuelto = idx((t) => t.includes('NOMBRE') && !t.includes('APELLIDO') && !tieneAlguna(t, ['CLIENTE', 'PILOTO', ...NO_ES_NOMBRE]));
  const cliente = idx((t) => t.includes('CLIENTE') && (t.includes('NOMBRE') || t.includes('RAZON')) && !tieneAlguna(t, NO_ES_NOMBRE));
  if (piloto.length) {
    // 'Nombre del Piloto' antes que 'Piloto' a secas
    piloto.sort((a, b) => (toks[b].includes('NOMBRE') - toks[a].includes('NOMBRE')) || (a - b));
    nombre = { columnas: piloto, combinar: false, cliente: false };
  } else if (razon.length) {
    nombre = { columnas: razon, combinar: false, cliente: false };
  } else if (mixta.length) {
    nombre = { columnas: mixta, combinar: false, cliente: false };
  } else if (apellido.length && nombreSuelto.length) {
    nombre = { columnas: [apellido[0], nombreSuelto[0]], combinar: true, cliente: false };
  } else if (nombreSuelto.length) {
    nombre = { columnas: nombreSuelto, combinar: false, cliente: false };
  } else if (cliente.length) {
    nombre = { columnas: cliente, combinar: false, cliente: true };
  }

  const puntaje = 1 + (fecha !== null ? 1 : 0) + (importes.length ? 1 : 0) + (nombre ? 1 : 0);
  return { indice, enc, facturas, fecha, fechaPuntaje, importes, nombre, puntaje };
}

/** Mejor fila de encabezado (primeras 30 filas de todas las hojas/tablas) con factura obligatoria. null si ninguna. */
function analizarGenerico(matrices) {
  let mejor = null;
  for (const matriz of matrices) {
    const limite = Math.min(matriz.length, 30);
    for (let i = 0; i < limite; i++) {
      const m = mapearEncabezado(matriz, i);
      if (m && (!mejor || m.puntaje > mejor.puntaje)) mejor = { ...m, matriz };
    }
  }
  return mejor;
}

/** Encabezados "probables" (fila con mas celdas de texto en las primeras 30) para el mensaje de error. */
function columnasEncontradas(matrices) {
  let mejor = [];
  for (const matriz of matrices) {
    const limite = Math.min(matriz.length, 30);
    for (let i = 0; i < limite; i++) {
      const textos = celdasEncabezado(matriz[i]).filter((c) => c !== '' && !/^[\d.,\s$-]+$/.test(c));
      if (textos.length > mejor.length) mejor = textos;
    }
  }
  return mejor.slice(0, 40);
}

function nombreColumna(enc, col) {
  return enc[col] || `columna ${col + 1}`;
}

/** Lee con el esquema original; si no aplica, usa el motor generico; si tampoco hay factura, error claro. */
function leerFilasConRespaldo(entrada, etiqueta, obligatorias, grupos, ejemploFactura) {
  const matrices = aMatrices(entrada);
  try {
    return { original: true, filas: filasPorEncabezado(matrices, obligatorias, grupos, etiqueta) };
  } catch (e) {
    const gen = analizarGenerico(matrices);
    if (gen) return { original: false, gen };
    const columnas = columnasEncontradas(matrices);
    if (columnas.length === 0) throw e;
    throw new Error(`Archivo ${etiqueta}: no se encontró la columna del número de factura (se esperaba algo como ${ejemploFactura}). `
      + `Columnas encontradas: ${columnas.join(', ')}.`);
  }
}

/** Registros { factura, piloto, importe, fecha } con el motor generico (sin filtro 091), mas avisos y mapeo. */
function registrosGenericos(gen, etiqueta) {
  const { matriz, indice, enc, facturas, fecha, fechaPuntaje, importes, nombre } = gen;
  const out = [];
  let conFecha = 0;
  let conImporte = 0;
  let conNombre = 0;
  for (let r = indice + 1; r < matriz.length; r++) {
    const cruda = matriz[r] || [];
    if (cruda.every(celdaVacia)) continue;
    let factura = '';
    for (const c of facturas) {
      factura = normalizarNroFactura(cruda[c]);
      if (factura) break;
    }
    if (!factura) continue;

    let piloto = '';
    if (nombre) {
      if (nombre.combinar) {
        piloto = `${textoCelda(cruda[nombre.columnas[0]])} ${textoCelda(cruda[nombre.columnas[1]])}`.trim();
      } else {
        for (const c of nombre.columnas) {
          piloto = textoCelda(cruda[c]);
          if (piloto) break;
        }
      }
    }
    let importe = NaN;
    for (const c of importes) {
      importe = normalizarImporte(cruda[c]);
      if (Number.isFinite(importe)) break;
    }
    const fechaISO = fecha === null ? '' : normalizarFechaISO(cruda[fecha]);
    if (piloto) conNombre++;
    if (Number.isFinite(importe)) conImporte++;
    if (fechaISO) conFecha++;
    out.push({ factura, piloto, importe, fecha: fechaISO });
  }

  const avisos = [];
  const sinDatos = (campo, nombres) => avisos.push(
    `${etiqueta}: la columna de ${campo} (${nombres}) no tiene valores válidos en ninguna fila; esas filas se comparan como "DIFERENTE" en ${campo}.`);
  const noExiste = (campo, ayuda) => avisos.push(
    `${etiqueta}: no se encontró la columna de ${campo} (se esperaba algo como ${ayuda}); la comparación de ${campo} queda en "NO APLICA".`);

  if (fecha === null) noExiste('fecha de pago', '"Fecha de Pago"');
  else {
    if (fechaPuntaje < 5) avisos.push(`${etiqueta}: no hay columna de fecha de pago; se usó "${nombreColumna(enc, fecha)}", que puede no ser la fecha de pago.`);
    if (out.length && conFecha === 0) sinDatos('fecha', `"${nombreColumna(enc, fecha)}"`);
  }
  if (importes.length === 0) noExiste('importe', '"Importe"');
  else if (out.length && conImporte === 0) sinDatos('importe', importes.map((c) => `"${nombreColumna(enc, c)}"`).join(', '));
  if (!nombre) noExiste('nombre del piloto', '"Nombre del Piloto"');
  else {
    if (nombre.cliente) {
      avisos.push(`${etiqueta}: no hay columna del nombre del piloto; se usó "${nombreColumna(enc, nombre.columnas[0])}" (nombre del cliente), la comparación de nombre puede no ser confiable.`);
    }
    if (out.length && conNombre === 0) sinDatos('nombre', nombre.columnas.map((c) => `"${nombreColumna(enc, c)}"`).join(', '));
  }

  const q = (c) => `"${nombreColumna(enc, c)}"`;
  const partes = [
    `factura = ${q(facturas[0])}`,
    `fecha = ${fecha === null ? '(no encontrada)' : q(fecha)}`,
    `importe = ${importes.length ? importes.map(q).join(' > ') : '(no encontrado)'}`,
    `nombre = ${nombre ? nombre.columnas.map(q).join(nombre.combinar ? ' + ' : ' > ') : '(no encontrado)'}`
  ];
  out.advertencias = avisos;
  out.mapeo = `${etiqueta}: ${partes.join(', ')}`;
  out.columnas = { nombre: !!nombre, importe: importes.length > 0, fecha: fecha !== null };
  return out;
}

/** Marca un resultado del esquema original con la descripcion de columnas usadas (sin avisos). */
function conInfo(out, etiqueta, descripcion) {
  out.advertencias = [];
  out.mapeo = `${etiqueta}: ${descripcion}`;
  out.columnas = { nombre: true, importe: true, fecha: true }; // esquema original: todas las columnas existen
  return out;
}

function textoCelda(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return normalizarFechaISO(v);
  return String(v).replace(/[\u0000-\u001f]/g, ' ').trim();
}

// ------------------------------------------------------------
// PARSERS POR ARCHIVO
// ------------------------------------------------------------

/** Base AAV: Nro Factura, Piloto, Importe, Fecha de Pago. */
export function parsearAav(entrada) {
  const lectura = leerFilasConRespaldo(
    entrada, ETIQUETAS_ARCHIVO.aav, ['Nro Factura', 'Piloto', 'Importe', 'Fecha de Pago'], [], '"Nro Factura"');
  if (!lectura.original) return registrosGenericos(lectura.gen, ETIQUETAS_ARCHIVO.aav);
  const filas = lectura.filas;
  const out = [];
  for (const f of filas) {
    let factura = normalizarNroFactura(col(f, 'Nro Factura'));
    if (!factura) factura = normalizarNroFactura(col(f, 'Nro Factura Electronica'));
    if (!factura) continue;
    out.push({
      factura,
      piloto: textoCelda(col(f, 'Piloto')),
      importe: normalizarImporte(col(f, 'Importe')),
      fecha: normalizarFechaISO(col(f, 'Fecha de Pago'))
    });
  }
  return conInfo(out, ETIQUETAS_ARCHIVO.aav, 'factura = "Nro Factura", fecha = "Fecha de Pago", importe = "Importe", nombre = "Piloto"');
}

function esItem091(v) {
  const s = textoCelda(v);
  return s === '091' || (/^\d+$/.test(s) && Number(s) === 91);
}

/** CDA: solo filas con CAB/ITEM = 091; factura = PTO VTA + NUMERO (8 digitos). */
export function parsearCda(entrada) {
  const lectura = leerFilasConRespaldo(
    entrada,
    ETIQUETAS_ARCHIVO.cda,
    ['PTO VTA', 'NUMERO', 'FECHA', 'RAZON SOCIAL', 'CAB/ITEM'],
    [['NETO C/DESC', 'TOTAL S/DESC']],
    '"Nro Factura" o las columnas "PTO VTA" + "NUMERO" + "CAB/ITEM"'
  );
  if (!lectura.original) return registrosGenericos(lectura.gen, ETIQUETAS_ARCHIVO.cda); // formato simple: todas las filas valen
  const filas = lectura.filas;
  const out = [];
  for (const f of filas) {
    if (!esItem091(col(f, 'CAB/ITEM'))) continue;
    const digitosNumero = textoCelda(col(f, 'NUMERO')).replace(/\D/g, '');
    if (!digitosNumero) continue;
    const pto = Number(textoCelda(col(f, 'PTO VTA')).replace(/\D/g, ''));
    const crudo = (Number.isFinite(pto) ? String(pto) : '') + digitosNumero.padStart(8, '0');
    const factura = normalizarNroFactura(crudo);
    if (!factura) continue;
    let importe = normalizarImporte(col(f, 'NETO C/DESC'));
    if (!Number.isFinite(importe) || importe === 0) {
      const alt = normalizarImporte(col(f, 'TOTAL S/DESC'));
      if (Number.isFinite(alt)) importe = alt;
    }
    out.push({
      factura,
      piloto: textoCelda(col(f, 'RAZON SOCIAL')),
      importe,
      fecha: normalizarFechaISO(col(f, 'FECHA'))
    });
  }
  return conInfo(out, ETIQUETAS_ARCHIVO.cda,
    'factura = "PTO VTA" + "NUMERO" (CAB/ITEM = 091), fecha = "FECHA", importe = "NETO C/DESC" > "TOTAL S/DESC", nombre = "RAZON SOCIAL"');
}

/** WEB: NumeroFactura, FechaPago, ValorUnitario (o TotalFacturado), Apellido, Nombre. */
export function parsearWeb(entrada) {
  const lectura = leerFilasConRespaldo(
    entrada,
    ETIQUETAS_ARCHIVO.web,
    ['NumeroFactura', 'FechaPago', 'Apellido', 'Nombre'],
    [['ValorUnitario', 'TotalFacturado']],
    '"Numero de Factura"'
  );
  if (!lectura.original) return registrosGenericos(lectura.gen, ETIQUETAS_ARCHIVO.web);
  const filas = lectura.filas;
  const out = [];
  for (const f of filas) {
    const factura = normalizarNroFactura(col(f, 'NumeroFactura'));
    if (!factura) continue;
    let importe = normalizarImporte(col(f, 'ValorUnitario'));
    if (!Number.isFinite(importe)) importe = normalizarImporte(col(f, 'TotalFacturado'));
    out.push({
      factura,
      piloto: `${textoCelda(col(f, 'Apellido'))} ${textoCelda(col(f, 'Nombre'))}`.trim(),
      importe,
      fecha: normalizarFechaISO(col(f, 'FechaPago'))
    });
  }
  return conInfo(out, ETIQUETAS_ARCHIVO.web,
    'factura = "NumeroFactura", fecha = "FechaPago", importe = "ValorUnitario" > "TotalFacturado", nombre = "Apellido" + "Nombre"');
}

// ------------------------------------------------------------
// COMPARACION
// ------------------------------------------------------------

function indexarPorFactura(registros) {
  const mapa = new Map();
  for (const r of registros) {
    const previo = mapa.get(r.factura);
    if (previo) previo.duplicada = true;
    else mapa.set(r.factura, { reg: r, duplicada: false });
  }
  return mapa;
}

function fmtImporte(n) {
  return Number.isFinite(n) ? String(Number(n.toFixed(2))) : '?';
}

function limpiarTexto(s) {
  return String(s ?? '').replace(/[\u0000-\u001f]/g, ' ');
}

/**
 * Compara AAV (base) contra CDA y WEB.
 * Es IGUAL si coincide con ALGUNA de las fuentes donde se encontro la factura.
 * @returns {{ resultados: object[], kpis: object }}
 */
export function compararFuentes(aav, cda, web, { modoInteligente = true } = {}) {
  const mapaCda = indexarPorFactura(cda || []);
  const mapaWeb = indexarPorFactura(web || []);
  // Columnas existentes por archivo (un array plano sin .columnas se trata como si todas existieran)
  const leerCols = (regs) => {
    const c = (regs && regs.columnas) || {};
    return { nombre: c.nombre !== false, importe: c.importe !== false, fecha: c.fecha !== false };
  };
  const colsAav = leerCols(aav);
  const colsCda = leerCols(cda);
  const colsWeb = leerCols(web);
  const normNombre = modoInteligente ? normalizarNombreTokens : nombreExacto;
  const kpis = {
    totalAav: 0, encontradas: 0, noEncontradas: 0,
    nombreIgual: 0, nombreDiferente: 0,
    importeCorrecto: 0, importeDiferente: 0,
    fechaIgual: 0, fechaDiferente: 0,
    totalCda: (cda || []).length, totalWeb: (web || []).length
  };
  const resultados = [];

  for (const a of aav || []) {
    kpis.totalAav++;
    const eC = mapaCda.get(a.factura);
    const eW = mapaWeb.get(a.factura);
    const fuentes = [];
    if (eC) fuentes.push({ etq: 'CDA', cols: colsCda, ...eC });
    if (eW) fuentes.push({ etq: 'WEB', cols: colsWeb, ...eW });

    const base = {
      factura: a.factura,
      piloto: limpiarTexto(a.piloto),
      importeAav: Number.isFinite(a.importe) ? a.importe : null,
      fechaAav: a.fecha || ''
    };

    if (fuentes.length === 0) {
      kpis.noEncontradas++;
      resultados.push({
        ...base, codEstado: 1, codNombre: 2, codImporte: 2, codFecha: 2, codOrigen: 0,
        estado: TEXTO_ESTADO[1], nombre: TEXTO_NOMBRE[2], importe: TEXTO_IMPORTE[2], fecha: TEXTO_FECHA[2],
        origen: '', detalle: ''
      });
      continue;
    }
    kpis.encontradas++;

    const nombreAav = normNombre(a.piloto);
    // Columna AUSENTE: la fuente no participa en esa dimension; si falta en AAV o en todas las fuentes
    // donde se encontro la factura, la dimension es NO APLICA. Celda VACIA con columna presente: DIFERENTE
    // (un valor vacio nunca cuenta como igual).
    const srcNombre = fuentes.filter((s) => s.cols.nombre);
    const srcImporte = fuentes.filter((s) => s.cols.importe);
    const srcFecha = fuentes.filter((s) => s.cols.fecha);
    const aplicaNombre = colsAav.nombre && srcNombre.length > 0;
    const aplicaImporte = colsAav.importe && srcImporte.length > 0;
    const aplicaFecha = colsAav.fecha && srcFecha.length > 0;
    const okNombre = aplicaNombre && nombreAav !== '' && srcNombre.some((s) => normNombre(s.reg.piloto) === nombreAav);
    const okImporte = aplicaImporte && Number.isFinite(a.importe)
      && srcImporte.some((s) => Number.isFinite(s.reg.importe) && Math.abs(a.importe - s.reg.importe) < 0.01);
    const okFecha = aplicaFecha && !!a.fecha && srcFecha.some((s) => !!s.reg.fecha && s.reg.fecha === a.fecha);
    const cod = (aplica, ok) => (aplica ? (ok ? 0 : 1) : 2);

    const detalle = [];
    const lista = (titulo, valorAav, srcs, f) => `${titulo} AAV ${valorAav} / ${srcs.map((s) => `${s.etq} ${f(s.reg)}`).join(' / ')}`;
    if (aplicaNombre && !okNombre) detalle.push(lista('Nombre', a.piloto || '?', srcNombre, (r) => r.piloto || '?'));
    if (aplicaImporte && !okImporte) detalle.push(lista('Importe', fmtImporte(a.importe), srcImporte, (r) => fmtImporte(r.importe)));
    if (aplicaFecha && !okFecha) detalle.push(lista('Fecha', a.fecha || '?', srcFecha, (r) => r.fecha || '?'));
    fuentes.forEach((s) => { if (s.duplicada) detalle.push(`${s.etq} duplicada`); });

    const codOrigen = (eC ? 1 : 0) + (eW ? 2 : 0);
    const codNombre = cod(aplicaNombre, okNombre);
    const codImporte = cod(aplicaImporte, okImporte);
    const codFecha = cod(aplicaFecha, okFecha);
    const r = {
      ...base,
      codEstado: 0,
      codNombre,
      codImporte,
      codFecha,
      codOrigen,
      estado: TEXTO_ESTADO[0],
      nombre: TEXTO_NOMBRE[codNombre],
      importe: TEXTO_IMPORTE[codImporte],
      fecha: TEXTO_FECHA[codFecha],
      origen: TEXTO_ORIGEN[codOrigen],
      detalle: limpiarTexto(detalle.join(' | '))
    };
    if (aplicaNombre) { if (okNombre) kpis.nombreIgual++; else kpis.nombreDiferente++; }
    if (aplicaImporte) { if (okImporte) kpis.importeCorrecto++; else kpis.importeDiferente++; }
    if (aplicaFecha) { if (okFecha) kpis.fechaIgual++; else kpis.fechaDiferente++; }
    resultados.push(r);
  }
  return { resultados, kpis };
}

/**
 * Lee los 3 archivos, los parsea y compara. Falla con un Error claro (indicando
 * el archivo) si algo no se puede leer; en ese caso no se devuelve nada.
 */
export async function ejecutarComparacion({ aav, cda, web, leerXlsx, modoInteligente = true }) {
  const leer = async (archivo, clave) => {
    const etiqueta = ETIQUETAS_ARCHIVO[clave];
    try {
      return await leerArchivoComoMatrices(archivo, { leerXlsx });
    } catch (e) {
      throw new Error(`Archivo ${etiqueta}: ${e && e.message ? e.message : e}`);
    }
  };
  const mAav = await leer(aav, 'aav');
  const mCda = await leer(cda, 'cda');
  const mWeb = await leer(web, 'web');
  const regsAav = parsearAav(mAav);
  const regsCda = parsearCda(mCda);
  const regsWeb = parsearWeb(mWeb);
  if (regsAav.length === 0) throw new Error('Archivo Base AAV: no contiene filas con número de factura.');
  const advertencias = [];
  const mapeos = [];
  [['aav', regsAav], ['cda', regsCda], ['web', regsWeb]].forEach(([clave, regs]) => {
    if (regs.mapeo) mapeos.push(regs.mapeo);
    (regs.advertencias || []).forEach((a) => advertencias.push(a));
    if (clave !== 'aav' && regs.length === 0) {
      advertencias.push(`${ETIQUETAS_ARCHIVO[clave]}: no se encontraron filas con número de factura; ninguna factura de la Base AAV puede encontrarse ahí.`);
    }
  });
  return { ...compararFuentes(regsAav, regsCda, regsWeb, { modoInteligente }), advertencias, mapeos };
}

// ------------------------------------------------------------
// DOCUMENTO COMPACTO (cuota Firebase)
// ------------------------------------------------------------

export function esFilaConProblema(r) {
  return r.codEstado === 1 || r.codNombre === 1 || r.codImporte === 1 || r.codFecha === 1;
}

/** Resultado -> fila compacta (UN string, separado por SEP; Firestore no admite arrays anidados). */
export function resultadoAFila(r) {
  return [
    limpiarTexto(r.factura),
    limpiarTexto(r.piloto),
    r.importeAav === null || r.importeAav === undefined ? '' : String(r.importeAav),
    r.fechaAav || '',
    r.codEstado, r.codNombre, r.codImporte, r.codFecha,
    limpiarTexto(r.detalle || ''),
    r.codOrigen || 0
  ].join(SEP);
}

/** Fila compacta (string o array) -> objeto con los textos completos. */
export function expandirFila(fila) {
  const p = Array.isArray(fila) ? fila.map((x) => (x === null || x === undefined ? '' : String(x))) : String(fila).split(SEP);
  const cod = (i, max) => {
    const n = Number(p[i]);
    return Number.isInteger(n) && n >= 0 && n <= max ? n : 0;
  };
  const importeAav = p[2] === '' || p[2] === undefined ? null : Number(p[2]);
  const codEstado = cod(4, 1);
  const codNombre = cod(5, 2);
  const codImporte = cod(6, 2);
  const codFecha = cod(7, 2);
  const codOrigen = cod(9, 3);
  return {
    factura: p[0] || '',
    piloto: p[1] || '',
    importeAav: Number.isFinite(importeAav) ? importeAav : null,
    fechaAav: p[3] || '',
    codEstado, codNombre, codImporte, codFecha, codOrigen,
    estado: TEXTO_ESTADO[codEstado],
    nombre: TEXTO_NOMBRE[codNombre],
    importe: TEXTO_IMPORTE[codImporte],
    fecha: TEXTO_FECHA[codFecha],
    origen: TEXTO_ORIGEN[codOrigen],
    detalle: p[8] || ''
  };
}

function bytesDe(texto) {
  return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(texto).length : texto.length;
}

function idComparativa() {
  return 'aav_' + Date.now() + '_' + (Math.random().toString(36) + '0000').slice(2, 6);
}

/**
 * Documento a guardar (local y nube: EL MISMO, para que la sync no entre en bucle).
 * Si supera LIMITE_DOC_BYTES se queda solo con las filas con diferencia/no encontradas
 * (y, si aun asi no entran, con las primeras que quepan): recortadoNube = true.
 */
export function construirDocumentoComparativa(resultados, kpis, { usuario = '', modoInteligente = true } = {}) {
  const filas = (resultados || []).map(resultadoAFila);
  const doc = {
    id: idComparativa(),
    fechaEjecucion: new Date().toISOString(),
    usuario: String(usuario || ''),
    modoInteligente: !!modoInteligente,
    formato: FORMATO_DOC,
    kpis: { ...kpis },
    cabecera: [...CABECERA_DOC],
    filas,
    recortadoNube: false
  };
  if (bytesDe(JSON.stringify(doc)) <= LIMITE_DOC_BYTES) return doc;

  const conProblema = (resultados || []).filter(esFilaConProblema).map(resultadoAFila);
  const base = { ...doc, filas: [], recortadoNube: true, filasOmitidas: 0 };
  const presupuesto = LIMITE_DOC_BYTES - bytesDe(JSON.stringify(base)) - 64;
  const elegidas = [];
  let usado = 0;
  for (const f of conProblema) {
    const costo = bytesDe(JSON.stringify(f)) + 1;
    if (usado + costo > presupuesto) break;
    usado += costo;
    elegidas.push(f);
  }
  doc.filas = elegidas;
  doc.recortadoNube = true;
  doc.filasOmitidas = filas.length - elegidas.length;
  return doc;
}

// ------------------------------------------------------------
// EXPORTACION (CSV / XLS HTML)
// ------------------------------------------------------------

/** Neutraliza fórmulas (=,+,-,@, tab, CR): misma regla que escaparCeldaExcel de app.js (sin escape HTML). */
export function neutralizarFormula(valor) {
  const s = String(valor === null || valor === undefined ? '' : valor);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

export function escaparHtml(valor) {
  return String(valor === null || valor === undefined ? '' : valor)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function detalleOrigen(r) {
  const o = r.origen || '';
  const d = r.detalle || '';
  if (o && d) return `${o} - ${d}`;
  return o || d;
}

export function filaExportable(r) {
  return [r.factura, r.estado, r.nombre, r.importe, r.fecha, detalleOrigen(r)];
}

/** Clase visual de una celda de comparacion: ok / error / na. */
export function claseCelda(texto) {
  const t = String(texto || '');
  if (t === 'NO APLICA') return 'aav-estado-na';
  if (t.includes('DIFERENTE') || t.startsWith('NO SE ENCONTRO')) return 'aav-estado-error';
  return 'aav-estado-ok';
}

/** CSV con ';' y BOM UTF-8; toda celda pasa por neutralizarFormula. */
export function generarCSV(resultados) {
  const celda = (v) => {
    const s = neutralizarFormula(v);
    return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lineas = [CABECERA_EXPORT.map(celda).join(';')];
  for (const r of resultados || []) lineas.push(filaExportable(r).map(celda).join(';'));
  return '\uFEFF' + lineas.join('\r\n') + '\r\n';
}

const ESTILO_CELDA = Object.freeze({
  'aav-estado-ok': 'background-color:#dcfce7;color:#166534;',
  'aav-estado-error': 'background-color:#fee2e2;color:#991b1b;',
  'aav-estado-na': 'background-color:#e5e7eb;color:#4b5563;'
});

/** Tabla HTML coloreada (estilos inline) que Excel abre como .xls. */
export function generarXLS(resultados) {
  const th = CABECERA_EXPORT.map((c) => `<th style="background-color:#1f2937;color:#ffffff;">${escaparHtml(neutralizarFormula(c))}</th>`).join('');
  let cuerpo = '';
  for (const r of resultados || []) {
    const celdas = filaExportable(r).map((v, i) => {
      const texto = escaparHtml(neutralizarFormula(v));
      if (i >= 1 && i <= 4) {
        const clase = claseCelda(v);
        return `<td class="${clase}" style="${ESTILO_CELDA[clase]}">${texto}</td>`;
      }
      return `<td>${texto}</td>`;
    }).join('');
    cuerpo += `<tr>${celdas}</tr>`;
  }
  return '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="UTF-8"></head><body>'
    + `<table border="1"><thead><tr>${th}</tr></thead><tbody>${cuerpo}</tbody></table></body></html>`;
}

// ------------------------------------------------------------
// IMPORTACION DE UN INFORME EXPORTADO (CSV / XLS)
// ------------------------------------------------------------
// El export (CABECERA_EXPORT) NO conserva piloto, importe AAV ni fecha AAV, ni los
// totales de CDA/WEB: esos campos quedan vacios/0 al importar. Los KPIs se recalculan
// desde las filas (calcularKpisDesdeResultados), que son la unica fuente disponible.

export const MAX_FILAS_IMPORTACION = 20000;

function indiceTexto(lista, valor) {
  const t = normalizarEncabezado(valor);
  return lista.findIndex((x) => normalizarEncabezado(x) === t);
}

/** KPIs equivalentes a los de compararFuentes, a partir de las filas ya expandidas. */
export function calcularKpisDesdeResultados(resultados) {
  const kpis = {
    totalAav: 0, encontradas: 0, noEncontradas: 0,
    nombreIgual: 0, nombreDiferente: 0,
    importeCorrecto: 0, importeDiferente: 0,
    fechaIgual: 0, fechaDiferente: 0,
    totalCda: 0, totalWeb: 0
  };
  for (const r of resultados || []) {
    kpis.totalAav++;
    if (r.codEstado === 1) { kpis.noEncontradas++; continue; }
    kpis.encontradas++;
    if (r.codNombre === 0) kpis.nombreIgual++; else if (r.codNombre === 1) kpis.nombreDiferente++;
    if (r.codImporte === 0) kpis.importeCorrecto++; else if (r.codImporte === 1) kpis.importeDiferente++;
    if (r.codFecha === 0) kpis.fechaIgual++; else if (r.codFecha === 1) kpis.fechaDiferente++;
  }
  return kpis;
}

/**
 * Matrices leidas de un CSV/XLS exportado por generarCSV/generarXLS -> resultados
 * (mismo formato que compararFuentes). Lanza Error claro si no corresponde al formato.
 */
export function parsearInformeExportado(entrada) {
  const matrices = aMatrices(entrada);
  const filas = filasPorEncabezado(matrices, CABECERA_EXPORT, [], 'del informe');
  if (filas.length === 0) throw new Error('El informe no contiene filas de datos.');
  if (filas.length > MAX_FILAS_IMPORTACION) {
    throw new Error(`El informe tiene ${filas.length} filas; el máximo es ${MAX_FILAS_IMPORTACION}.`);
  }
  const quitarApostrofe = (v) => textoCelda(v).replace(/^'(?=[=+\-@])/, '');
  const vistas = new Set();
  return filas.map((f, i) => {
    const n = i + 1;
    const factura = normalizarNroFactura(quitarApostrofe(col(f, 'FACTURA')));
    if (!factura) throw new Error(`Fila ${n}: falta el número de factura.`);
    if (vistas.has(factura)) throw new Error(`Fila ${n}: la factura ${factura} está repetida.`);
    vistas.add(factura);
    const codEstado = indiceTexto(TEXTO_ESTADO, quitarApostrofe(col(f, 'ESTADO DE FACTURA')));
    const codNombre = indiceTexto(TEXTO_NOMBRE, quitarApostrofe(col(f, 'COMPARACION NOMBRE')));
    const codImporte = indiceTexto(TEXTO_IMPORTE, quitarApostrofe(col(f, 'COMPARACION IMPORTE')));
    const codFecha = indiceTexto(TEXTO_FECHA, quitarApostrofe(col(f, 'COMPARACION FECHA DE PAGO')));
    if (codEstado < 0 || codNombre < 0 || codImporte < 0 || codFecha < 0) {
      throw new Error(`Fila ${n}: los valores de estado/comparación no corresponden a un informe exportado por la app.`);
    }
    if (codEstado === 1 && (codNombre !== 2 || codImporte !== 2 || codFecha !== 2)) {
      throw new Error(`Fila ${n}: una factura no encontrada no puede tener comparaciones.`);
    }
    // Una factura encontrada puede tener NO APLICA en una comparacion (dato ausente en los archivos).
    // DETALLE / ORIGEN = "ORIGEN - detalle" | "ORIGEN" | "detalle" (ver detalleOrigen).
    let origenDetalle = limpiarTexto(quitarApostrofe(col(f, 'DETALLE / ORIGEN')));
    let codOrigen = 0;
    if (codEstado === 0) {
      for (let o = 3; o >= 1; o--) {
        const etq = TEXTO_ORIGEN[o];
        if (origenDetalle === etq) { codOrigen = o; origenDetalle = ''; break; }
        if (origenDetalle.startsWith(etq + ' - ')) { codOrigen = o; origenDetalle = origenDetalle.slice(etq.length + 3); break; }
      }
    }
    return {
      factura, piloto: '', importeAav: null, fechaAav: '',
      codEstado, codNombre, codImporte, codFecha, codOrigen,
      estado: TEXTO_ESTADO[codEstado], nombre: TEXTO_NOMBRE[codNombre],
      importe: TEXTO_IMPORTE[codImporte], fecha: TEXTO_FECHA[codFecha],
      origen: TEXTO_ORIGEN[codOrigen], detalle: origenDetalle
    };
  });
}

/**
 * Firma para detectar duplicados: totales + cantidad + primera/ultima factura.
 * (El nombre y la fecha del informe cambian entre el original y el importado, por eso
 * la comparacion se hace sobre el contenido.)
 */
export function firmaDeComparativa(kpis, filas) {
  const k = kpis || {};
  const lista = Array.isArray(filas) ? filas : [];
  const fac = (f) => (f === undefined ? '' : String(Array.isArray(f) ? f[0] : f).split(SEP)[0]);
  return [k.totalAav, k.encontradas, k.noEncontradas, k.nombreDiferente, k.importeDiferente, k.fechaDiferente,
    lista.length, fac(lista[0]), fac(lista[lista.length - 1])].join('|');
}

/**
 * Documento a guardar para un informe importado: mismo esquema que una comparativa
 * normal (id nuevo, formato compacto, mismo recorte por tamano) + importado/fechaImportacion.
 */
export function construirDocumentoImportado(resultados, { usuario = '', nombre = '', fechaEjecucion = '' } = {}) {
  const kpis = calcularKpisDesdeResultados(resultados);
  const doc = construirDocumentoComparativa(resultados, kpis, { usuario, modoInteligente: true });
  doc.importado = true;
  doc.fechaImportacion = doc.fechaEjecucion;
  if (fechaEjecucion) doc.fechaEjecucion = String(fechaEjecucion);
  if (nombre) doc.nombre = String(nombre).slice(0, 120);
  doc.firma = firmaDeComparativa(kpis, resultados.map(resultadoAFila));
  return doc;
}

export default {
  parsearInformeExportado, calcularKpisDesdeResultados, firmaDeComparativa, construirDocumentoImportado,
  MAX_FILAS_IMPORTACION,
  normalizarEncabezado, normalizarNroFactura, normalizarFechaISO, normalizarImporte, normalizarNombreTokens,
  decodificarTexto, parsearCSV, parsearTablasHTML, leerArchivoComoMatrices,
  tokensEncabezado, parsearAav, parsearCda, parsearWeb, compararFuentes, ejecutarComparacion,
  esFilaConProblema, resultadoAFila, expandirFila, construirDocumentoComparativa,
  neutralizarFormula, escaparHtml, detalleOrigen, filaExportable, claseCelda, generarCSV, generarXLS,
  LIMITE_ARCHIVO_BYTES, LIMITE_DOC_BYTES, TOPE_HISTORIAL, FORMATO_DOC, SEP
};
