# Resumen final de la auditoría (etapas 0-8)

> Para quien herede el proyecto. Detalle cronológico en `activeContext.md`. Plan Firebase: Spark (sin Cloud Functions); ver `CLAUDE.md`.
> Lo marcado "a verificar" no se pudo confirmar al redactar este resumen.

## (a) Qué se hizo por etapa

- **0 Línea base**: suite Playwright inicial como referencia.
- **1 Reglas y secretos**: `firestore.rules` endurecidas (`puedeLeerDatos`); la clave Serper pasó de `configuracionGlobal` a `secretosGlobal/serper` (se migra cuando el admin pulsa "Guardar" en Configuración).
- **2 Auth/permisos**: anti-suplantación (`perfilEsDeEstaCuenta`: el `email` de `usuarios/{id}` debe coincidir con la sesión; perfiles sin `email` pierden acceso). Admin ancla `admin@controlcda.com` (reglas + `authCredentials.js`). Permisos por módulo en reglas (`permiso(modulo, accion)`, grupos `gCompetencias`, `gInventario`, etc.); comodín de escritura cerrado salvo `auditoria_cache`. Cambio de contraseña propio (re-autentica + `updatePassword`); editar usuario no cambia su clave.
- **3 XSS/CSP/SRI**: `urlSegura()`, `escapeHtml` en listados/selects/detalles, Excel anti-fórmulas, `abrirArchivoAdjunto` endurecido, `importarTodo` valida antes de borrar, `firebase_config` solo del proyecto propio, CSP por meta (`object-src 'none'`, `base-uri`, `form-action`), SRI en Chart.js 4.6.3 / Font Awesome / XLSX.
- **4 Integridad de persistencia**: pilotos ya no borran la nube; cola `cda_borrados_pendientes` + lápidas en `borrados`; `guardar/eliminar` resuelven al commit real; backup completo con `__meta` e `importarTodo` atómico; padrón sube a la nube primero; cascadas y bloqueos (competencia con rendiciones, categoría/circuito en uso); respaldo en localStorage antes de migraciones.
- **5 Escalabilidad / cuota Spark**: sin reescribir registros iguales, 1 lectura por colección, throttle 20 min + lease 90 s entre pestañas, arranque no bloqueante (`__CDA_ARRANQUE__`), debounce en buscadores, XLSX bajo demanda, tope de adjuntos 700 KB. **5C sync incremental**: doc `meta/cambios` (debounce 2,5 s), cursor `cda_cursor_<store>`, borrados remotos vía lápidas.
- **Fusión de pilotos (sesión f)**: la sync completa fusiona con la nube en vez de pisarla, escribe solo lotes cambiados (~15 escrituras por edición a ~1), orden numérico de lotes, lápida `borrados/pilotos__<id>`.
- **Control AAV**: nueva vista "Función Control AAV" (compara Base AAV / CDA / WEB por factura), store `comparativasAav` (DB v22), 1 escritura por comparativa, historial de 20, regla con permiso `funcion-control-aav`.
- **6 Correcciones de app.js / funcionalidad**: módulo Inscripciones reconstruido; rendiciones (filas borradas no reaparecen, guard de doble clic); inventario revierte stock si falla; redondeo a 2 decimales, fechas locales, `parsearMoneda`, cascadas hijos-primero, bloqueos por uso, ids escapados. Timeouts de nube (`conLimiteNube`, 10 s), ventana de lápidas de 90 días, lease con tope de 10 min, reglas de borrado acotadas.
- **Fix post-despliegue (sesión i)**: lápiz de artículos con ids UUID (`idParaOnclick` / `idComoClave`).
- **7 Dependencias/despliegue**: no hay registro en `activeContext.md` de lo hecho; a verificar. Estado visible: `firebase-tools` ^15.31.0, Vite ^6.3.5, Playwright ^1.63.0 (`package.json`).
- **8 Consolidación**: este documento y corrección de `techContext.md` / `systemPatterns.md`.

## (b) Decisiones del usuario

- **Sin montos negativos** en borradores de rendición (y personal rechaza negativos).
- **Reglas de borrado de inventario por módulo**: se achica el grupo amplio `gInventario` para eliminar (hoy `gElimArticulo`, `gElimCatInv`, `gElimUbicaciones`, etc. en `firestore.rules`).
- **`secretosGlobal` legible por admin/editor/supervisor**: la auditoría ACTC lee la clave desde el navegador; se deja como está.
- **Ids mixtos (numéricos y UUID)**: en `app.js` usar `idParaOnclick(id)` / `idComoClave(v)`; nunca `Number(id)` en `onclick` (da NaN con UUID y rompe el lápiz).
- **No apagar el registro abierto de Firebase Auth** (sign-up): la app crea usuarios desde el cliente.

## (c) Pendientes abiertos

- Restaurar un backup no marca sync pendiente.
- ~311 usos de `innerHTML` sin auditar (riesgo XSS si algún dato no pasa por `escapeHtml`).
- CSP aún con `'unsafe-inline'` en `script-src` por los `onclick=""` inline (quitarlo exige migrar a `addEventListener`).
- `firebase-tools` 16 para cerrar vulnerabilidades transitivas del CLI (solo herramienta de despliegue; no llega al navegador).
- `public/padron_inicial.html` (datos reales de personas) se quitó de `public/` y del sitio; sigue en el historial de git: si el repo es público, evaluar limpiar historial.
- `apis.google.com` está en la CSP sin uso aparente: evaluar quitarlo.
- Error sin diagnosticar al descargar `tiposMovimiento`, `tiposSancion`, `ubicacionesInventario` (mensaje "No se pudo descargar ..." con objeto sin expandir).
- Otros ya anotados: `esAdminAncla` sin `email_verified`; confirmar que `admin@controlcda.com` existe en Auth; cuentas huérfanas en Auth al borrar perfiles (desactivar en vez de borrar); que el admin cambie claves ajenas sin Blaze (diferido); purga de lápidas, adjuntos a Storage y migrar adjuntos embebidos requieren autorización.
- Reglas: si no se desplegaron tras la última sesión, falta `firebase login` + `npm run deploy:rules` (a verificar en consola Firebase).

## (d) Cómo desplegar

- **Reglas**: `firebase login` (interactivo) y luego `npm run deploy:rules`. Antes: cada doc de `usuarios` debe tener `email` igual al de login. Rollback: `git show HEAD:firestore.rules > firestore.rules` y redesplegar.
- **App**: `npm run build` (genera `dist/`, `base './'`) y `npm run deploy` (`gh-pages -d dist`; `predeploy` hace el build).
- **Git en esta máquina**: falla por error SSL; anteponer `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.sslBackend GIT_CONFIG_VALUE_0=schannel` a los comandos git.
- Orden recomendado: publicar app (funciona con reglas viejas), luego reglas, luego admin: Configuración, Guardar (migra Serper), probar con viewer/editor/admin.

## (e) Cómo correr tests

- **Playwright**: `npx playwright test --workers=1` (suite completa ~12 min; última conocida: 168 passed, 0 failed tras la sesión h). Un spec: `npx playwright test tests/menu.spec.js`.
- **No definir `CDA_E2E_*`**: el test de login antiguo mutaba producción (está omitido).
- Los tests usan stubs/runtime inerte de Firebase; no tocar producción desde tests.
- **Batería de reglas (emulador)**: vive fuera del repo (`rules-test` en el scratchpad de sesión, `rules.test.mjs`, último resultado 1124/1124); requiere JDK 21+ (se usó JDK 25) y firebase-tools. Puede no existir ya: a verificar.
- Entorno Windows: si Bash falla, usar PowerShell; Vite/Playwright lanzados dentro de un comando mueren al terminar (lanzar un `.ps1` con `Start-Process pwsh -File` y sondear).
