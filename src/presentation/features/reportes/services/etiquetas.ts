/** Nombre de cada origen de dinero en los reportes */
const ENTRADA: Record<string, string> = { venta: 'Ventas de contado', abono: 'Abonos de clientes', recuperado: 'Préstamos recuperados', traslado: 'Traslados recibidos', manual: 'Otros ingresos', ajuste: 'Ajustes' }
const SALIDA: Record<string, string> = { compra: 'Compras de contado', pago_proveedor: 'Pagos a proveedores', gasto: 'Gastos', prestamo: 'Préstamos entregados', traslado: 'Traslados enviados', ajuste: 'Ajustes', devolucion: 'Devoluciones a clientes' }
export const labelEntrada = (k: string) => ENTRADA[k] ?? k
export const labelSalida = (k: string) => SALIDA[k] ?? k
