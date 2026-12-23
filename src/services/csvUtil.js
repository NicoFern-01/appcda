// src/services/csvUtil.js
// ============================================================
// Lector CSV puro (RFC 4180). Sin DOM ni red.
//  - Comillas dobles, `""` escapado dentro de un campo entrecomillado.
//  - Comas y saltos de línea dentro de comillas son parte de la celda.
//  - Fin de fila: CRLF, LF o CR sueltos (fuera de comillas).
//  - Quita el BOM inicial; la última fila no necesita salto final.
// Devuelve un array de filas (cada una, array de strings SIN recortar espacios).
// Un salto final no genera una fila vacía extra. Una línea vacía da [''].
// ============================================================

export function leerCSV(texto, separador = ',') {
  let s = String(texto ?? '');
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);

  const filas = [];
  let fila = [];
  let celda = '';
  let enComillas = false;
  let hayContenido = false; // la fila en curso ya tiene algo (para no crear fila fantasma al final)

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (enComillas) {
      if (ch === '"') {
        if (s[i + 1] === '"') { celda += '"'; i++; } else { enComillas = false; }
      } else {
        celda += ch;
      }
      continue;
    }
    if (ch === '"' && celda === '') {
      enComillas = true;
      hayContenido = true;
    } else if (ch === separador) {
      fila.push(celda); celda = ''; hayContenido = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      fila.push(celda); filas.push(fila);
      fila = []; celda = ''; hayContenido = false;
    } else {
      celda += ch; hayContenido = true;
    }
  }
  if (hayContenido || celda !== '' || fila.length) {
    fila.push(celda); filas.push(fila);
  }
  return filas;
}

export default { leerCSV };
