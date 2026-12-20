# Oraculo de reglas de Firestore

Verifica `firestore.rules` contra el emulador comparando, para cada perfil (admin, editor, supervisor,
viewer y variantes con permisos granulares) y cada coleccion, el resultado esperado calculado con el codigo
REAL del cliente (`src/utils/permisosUtil.js`). Cubre ~1100 casos: crear/actualizar/borrar por modulo,
lapidas (`borrados`), `meta/cambios`, `pilotos` (lotes), `auditoria_cache` y colecciones sin regla.

## Requisitos
- JDK 21 o superior (el emulador de Firestore lo exige). Ajustar `-Jdk` en `run-rules.ps1` si esta en otra ruta.
- Instalar dependencias de esta carpeta: `cd rules-test && npm install`.
- `firebase-tools` del proyecto raiz (`npm install` en la raiz).

## Uso
```
pwsh rules-test/run-rules.ps1
```
Debe terminar con `FALLOS=0`. No toca produccion: usa el proyecto demo `demo-cda-rules` en el emulador local.

## Mantenimiento
Al cambiar `firestore.rules` o la matriz de permisos del cliente hay que actualizar el oraculo
(`GRUPOS` = colecciones y modulos que las escriben, `DEL_FN` = reglas de borrado propias) en `rules.test.mjs`.
