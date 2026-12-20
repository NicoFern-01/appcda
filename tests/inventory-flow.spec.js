import { test, expect } from '@playwright/test';

test.describe('Flujos de inventario', () => {
  test('rechaza cantidades repetidas que superan el stock agregado antes de guardar', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => typeof window.guardarEntregaForm === 'function');

    const resultado = await page.evaluate(async () => {
      window.puedeEditar = () => true;
      window.getTodos = async (store) => {
        if (store === 'articuloTalles') return [];
        return [];
      };
      window.obtenerPorId = async (store, id) => {
        if (store === 'articulos' && Number(id) === 1) {
          return {
            id: 1,
            nombre: 'Artículo de prueba',
            tipoBien: 'consumible',
            controlaTalles: false,
            stockUnico: 6,
            ubicaciones: [{ ubicacionId: 10, talleId: null, cantidad: 6 }]
          };
        }
        return null;
      };
      window.resolverUbicacionV9 = async () => 10;
      window.ajustarStockV9 = async () => { window.__ajustes = (window.__ajustes || 0) + 1; };
      window.guardar = async () => { window.__guardados = (window.__guardados || 0) + 1; return 1; };
      window.mostrarToast = (mensaje) => { window.__toastInventario = mensaje; };

      const persona = document.getElementById('entrega-persona');
      persona.innerHTML = '<option value="7">Persona</option>';
      persona.value = '7';
      const contenedor = document.getElementById('entrega-detalles-container');
      const fila = contenedor.querySelector('.entrega-detalle-row');
      const segundaFila = fila.cloneNode(true);
      contenedor.appendChild(segundaFila);
      for (const [indice, r] of Array.from(contenedor.querySelectorAll('.entrega-detalle-row')).entries()) {
        const articulo = r.querySelector('.entrega-articulo-select');
        articulo.innerHTML = '<option value="1">Artículo</option>';
        articulo.value = '1';
        r.querySelector('.entrega-talle-select').value = '';
        r.querySelector('.entrega-cantidad-input').value = '4';
      }

      await window.guardarEntregaForm({ preventDefault() {} });
      return {
        guardados: window.__guardados || 0,
        ajustes: window.__ajustes || 0,
        mensaje: window.__toastInventario || ''
      };
    });

    expect(resultado.guardados).toBe(0);
    expect(resultado.ajustes).toBe(0);
    expect(resultado.mensaje).toContain('Stock insuficiente');
  });

  test('revierte stock y elimina el encabezado si falla el guardado de un detalle', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => typeof window.guardarEntregaForm === 'function');

    const resultado = await page.evaluate(async () => {
      window.puedeEditar = () => true;
      window.currentUser = { id: 'e2e' };
      window.getTodos = async () => [];
      window.obtenerPorId = async (store, id) => store === 'articulos' && Number(id) === 1
        ? {
            id: 1,
            nombre: 'Artículo de prueba',
            tipoBien: 'consumible',
            controlaTalles: false,
            stockUnico: 6,
            ubicaciones: [{ ubicacionId: 10, talleId: null, cantidad: 6 }]
          }
        : null;
      window.resolverUbicacionV9 = async () => 10;
      window.__ajustesEntrega = [];
      window.ajustarStockV9 = async (articuloId, talleId, opciones) => {
        window.__ajustesEntrega.push(opciones);
      };
      window.__eliminacionesEntrega = [];
      window.eliminar = async (store, id) => { window.__eliminacionesEntrega.push({ store, id }); };
      window.guardar = async (store) => store === 'entregasInventario' ? 50 : null;
      window.mostrarToast = (mensaje) => { window.__toastInventario = mensaje; };

      document.getElementById('entrega-persona').innerHTML = '<option value="7">Persona</option>';
      document.getElementById('entrega-persona').value = '7';
      const fila = document.querySelector('#entrega-detalles-container .entrega-detalle-row');
      const articulo = fila.querySelector('.entrega-articulo-select');
      articulo.innerHTML = '<option value="1">Artículo</option>';
      articulo.value = '1';
      fila.querySelector('.entrega-talle-select').value = '';
      fila.querySelector('.entrega-cantidad-input').value = '2';

      await window.guardarEntregaForm({ preventDefault() {} });
      return {
        ajustes: window.__ajustesEntrega,
        eliminaciones: window.__eliminacionesEntrega,
        mensaje: window.__toastInventario || ''
      };
    });

    expect(resultado.ajustes.map((ajuste) => ajuste.tipoMovimiento)).toEqual(['consumo', 'ingreso']);
    expect(resultado.eliminaciones).toContainEqual({ store: 'entregasInventario', id: 50 });
    expect(resultado.mensaje).toContain('se restauró el stock');
  });

  test('solo administradores pueden editar o eliminar movimientos', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() =>
      typeof window.editarMovimientoInventario === 'function'
      && typeof window.eliminarMovimientoInventario === 'function');

    const resultado = await page.evaluate(async () => {
      let lecturas = 0;
      const mensajes = [];
      window.esAdmin = () => false;
      window.puedeEditar = () => true;
      window.obtenerPorId = async () => { lecturas++; return { id: 1 }; };
      window.mostrarToast = (mensaje) => mensajes.push(mensaje);
      await window.editarMovimientoInventario(1);
      await window.eliminarMovimientoInventario(1);
      return { lecturas, mensajes };
    });

    expect(resultado.lecturas).toBe(0);
    expect(resultado.mensajes).toHaveLength(2);
    expect(resultado.mensajes.join(' ')).toContain('Solo un Administrador');
  });

  test('bloquea la baja de artículos con stock físico asociado', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => typeof window.eliminarArticulo === 'function');

    const resultado = await page.evaluate(async () => {
      let eliminaciones = 0;
      let mensaje = '';
      window.puedeEditar = () => true;
      window.getTodos = async () => [];
      window.obtenerPorId = async () => ({
        id: 1,
        controlaTalles: false,
        stockUnico: 0,
        ubicaciones: [
          { ubicacionId: 10, talleId: null, cantidad: 3 },
          { ubicacionId: 11, talleId: null, cantidad: -3 }
        ]
      });
      window.eliminar = async () => { eliminaciones++; };
      window.mostrarToast = (texto) => { mensaje = texto; };
      await window.eliminarArticulo(1);
      return { eliminaciones, mensaje };
    });

    expect(resultado.eliminaciones).toBe(0);
    expect(resultado.mensaje).toContain('stock asociado');
  });

  test('el filtro de stock disponible coincide con el stock en Bodega que muestra la tabla', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => typeof window.listarArticulos === 'function');

    const resultado = await page.evaluate(async () => {
      window.getTodos = async (store) => {
        if (store === 'articulos') {
          return [{
            id: 1,
            codigo: 'E2E-1',
            nombre: 'Consumible transferido',
            categoriaId: 1,
            tipoBien: 'consumible',
            controlaTalles: false,
            stockUnico: 5,
            stockMinimo: 1,
            activo: true,
            ubicaciones: [
              { ubicacionId: 10, talleId: null, cantidad: 0 },
              { ubicacionId: 11, talleId: null, cantidad: 5 }
            ]
          }];
        }
        if (store === 'categoriasInventario') {
          return [{ id: 1, nombre: 'Consumibles', tipoBien: 'consumible' }];
        }
        if (store === 'ubicacionesInventario') {
          return [
            { id: 10, nombre: 'Depósito Central' },
            { id: 11, nombre: 'Taller' }
          ];
        }
        return [];
      };
      document.getElementById('filtro-articulo-stock').value = 'sin';
      await window.listarArticulos();
      const tabla = document.getElementById('articulos-table-body');
      return { filas: tabla.querySelectorAll('tr').length, texto: tabla.textContent };
    });

    expect(resultado.filas).toBe(1);
    expect(resultado.texto).toContain('Consumible transferido');
    expect(resultado.texto).toContain('0');
  });

  test('restaura stock y movimientos si falla la eliminación de una entrega', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => typeof window.eliminarEntrega === 'function');

    const resultado = await page.evaluate(async () => {
      const ajustes = [];
      const registrosRestaurados = [];
      window.puedeEditar = () => true;
      window.mostrarConfirmacion = async () => true;
      window.mostrarToast = (mensaje) => { window.__mensajeEntrega = mensaje; };
      window.obtenerPorId = async () => ({ id: 5, personaId: 7 });
      window.getTodos = async (store) => {
        if (store === 'detalleEntregas') {
          return [{ id: 11, entregaId: 5, articuloId: 1, talleId: null, cantidad: 2 }];
        }
        if (store === 'movimientosInventario') {
          return [{
            id: 15,
            entregaId: 5,
            articuloId: 1,
            talleId: null,
            cantidad: 2,
            tipoMovimiento: 'consumo',
            ubicacionOrigen: 'Depósito Central',
            observaciones: 'Entrega #5 a persona: E2E'
          }];
        }
        if (store === 'articulos') {
          return [{
            id: 1,
            controlaTalles: false,
            stockUnico: 3,
            ubicaciones: [{ ubicacionId: 10, talleId: null, cantidad: 3 }]
          }];
        }
        if (store === 'ubicacionesInventario') return [{ id: 10, nombre: 'Depósito Central' }];
        return [];
      };
      window.resolverUbicacionV9 = async () => 10;
      window.ajustarStockV9 = async (articuloId, talleId, opciones) => { ajustes.push(opciones); };
      window.eliminar = async (store) => {
        if (store === 'detalleEntregas') throw new Error('fallo simulado al borrar detalle');
      };
      window.guardar = async (store, item) => {
        registrosRestaurados.push({ store, id: item.id });
        return item.id;
      };

      await window.eliminarEntrega(5);
      return {
        ajustes,
        registrosRestaurados,
        mensaje: window.__mensajeEntrega || ''
      };
    });

    expect(resultado.ajustes.map((ajuste) => ajuste.tipoMovimiento)).toEqual(['ingreso', 'consumo']);
    expect(resultado.registrosRestaurados).toContainEqual({ store: 'movimientosInventario', id: 15 });
    expect(resultado.mensaje).toContain('se restauraron el stock y los registros');
  });

  test('una escritura fallida de stock no muta el objeto cacheado', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => typeof window.ajustarStockV9 === 'function');

    const resultado = await page.evaluate(async () => {
      const articulo = {
        id: 1,
        controlaTalles: false,
        stockUnico: 5,
        ubicaciones: [{ id: 1, ubicacionId: 10, talleId: null, cantidad: 5 }]
      };
      window.obtenerPorId = async () => articulo;
      window.getTodos = async (store) => store === 'ubicacionesInventario'
        ? [{ id: 10, nombre: 'Depósito Central' }]
        : [];
      window.guardar = async (store) => store === 'articulos' ? null : 1;
      let error = '';
      try {
        await window.ajustarStockV9(1, null, {
          tipoMovimiento: 'ingreso',
          cantidad: 2,
          ubicacionDestinoId: 10
        });
      } catch (e) {
        error = e.message;
      }
      return { stock: articulo.stockUnico, cantidad: articulo.ubicaciones[0].cantidad, error };
    });

    expect(resultado.stock).toBe(5);
    expect(resultado.cantidad).toBe(5);
    expect(resultado.error).toContain('No se pudo guardar');
  });

  test('IndexedDB asigna IDs numéricos y resuelve eliminar/obtener por ID numérico', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() =>
      window.__CDA_MODULES__?.persistencia && typeof window.openDB === 'function');

    const resultado = await page.evaluate(async () => {
      window.__CDA_FIREBASE_RUNTIME__ = { useFirebase: false };
      const persistencia = window.__CDA_MODULES__.persistencia;
      const id = await persistencia.guardar('categoriasInventario', {
        nombre: 'Prueba inventario ' + Date.now(),
        tipoBien: 'consumible',
        controlaTalles: false,
        activo: true
      });
      const segundoId = await persistencia.guardar('categoriasInventario', {
        nombre: 'Prueba inventario secundaria ' + Date.now(),
        tipoBien: 'consumible',
        controlaTalles: false,
        activo: true
      });
      const leido = await persistencia.obtenerPorId('categoriasInventario', String(id));
      await persistencia.eliminar('categoriasInventario', String(id));
      await persistencia.eliminar('categoriasInventario', String(segundoId));
      const eliminado = await persistencia.obtenerPorId('categoriasInventario', id);
      return { id, segundoId, leido: Boolean(leido), eliminado: eliminado === null };
    });

    expect(typeof resultado.id).toBe('number');
    expect(Number.isSafeInteger(resultado.id)).toBe(true);
    expect(resultado.segundoId).not.toBe(resultado.id);
    expect(resultado.leido).toBe(true);
    expect(resultado.eliminado).toBe(true);
  });
});
