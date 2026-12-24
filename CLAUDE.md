# Reglas del proyecto appcda

## Contexto del proyecto

Al terminar cada cambio o sesión de código, registrar lo hecho en `.context/activeContext.md` (sesión nueva arriba: qué cambió, archivos, pruebas, pendientes).
Antes de explorar el proyecto, leer `.context/` (activeContext, techContext, systemPatterns) para no releerlo todo.

## Firebase: plan gratuito (Spark)

El proyecto usa el plan gratuito de Firebase, sin plan Blaze: **no hay Cloud Functions ni backend propio** (hosting estático en GitHub Pages).

Siempre que se toque algo relacionado con Firebase (Firestore, Auth, Storage, reglas, sincronización) hay que tener en cuenta la cuota diaria y el espacio del plan gratuito:

- 50.000 lecturas, 20.000 escrituras y 20.000 borrados por día.
- 1 GiB de almacenamiento en Firestore y 5 GB en Storage.
- Máximo 1 MiB por documento y 500 operaciones por batch.

Antes de agregar o cambiar lecturas, escrituras, listeners, lápidas, adjuntos o batches:

- Estimar cuántas operaciones y bytes cuesta por sesión y por registro, y mencionarlo al presentar el cambio.
- Escribir solo si el dato cambió; evitar sincronizar en cada pestaña o recarga sin límite de frecuencia.
- Preferir lecturas cacheadas o incrementales a releer colecciones completas.
- No guardar archivos ni base64 grandes dentro de documentos.

## Normas ISO 27001 / ISO 5055

Seguir el "Marco de normas ISO" del CLAUDE.md global antes de programar. Herramientas del proyecto: `npm run lint` (ESLint + eslint-plugin-security; debe dar 0 errores, los avisos son deuda conocida), `npm run audit:prod` (sin vulnerabilidades altas en dependencias de producción) y CI en `.github/workflows/calidad.yml`. Dependabot semanal. Cualquier cambio de funcionamiento exigido por estas normas se consulta primero al usuario.
