/* ------------------------------------------------------------------
 * Flujo contable: saldos iniciales → compras → inventario → ventas →
 * gastos → reportes → cierre del ejercicio
 * ------------------------------------------------------------------ */
import type { PayMode } from './index'

/** Línea de una factura de compra */
export interface CompraLinea {
  productId: string
  producto: string
  qty: number
  cost: number
  price: number
  priceCredit: number
  subtotal: number
}

export interface Compra {
  id: string
  codigo: string
  date: string
  supplierId: string
  supplier: string
  invoice: string
  pay: PayMode
  /** Cuenta de dinero de la que salió el pago (solo contado) */
  cuenta?: string
  total: number
  note: string
  lines: CompraLinea[]
}

export interface PagoProveedor { id: string; date: string; val: number; cuenta: string; note: string }

export interface CuentaPagar {
  id: string
  supplierId: string
  supplier: string
  /** Código de la compra (C-001) y número de factura del proveedor */
  compra?: string
  invoice?: string
  inicial: boolean
  date: string
  due?: string
  total: number
  paid: number
  saldo: number
  estado: 'pendiente' | 'vencida' | 'pagada'
  concepto: string
  pagos: PagoProveedor[]
}

export interface ConceptoGasto { id: string; nombre: string }

/** Movimiento del historial de un producto (kardex) */
export interface KardexLinea {
  id: string
  date: string
  tipo: string
  qty: number
  val: number
  documento: string
  tercero: string
  motivo: string
  saldoQty: number
  saldoVal: number
}

/* --------------------------- Reporte del ejercicio --------------------------- */

export interface BalanceCuenta { id: string; nombre: string; saldo: number }
export interface SaldoTercero { nombre: string; saldo: number }

export interface Balance {
  cuentas: BalanceCuenta[]
  caja: number
  inventario: number
  cartera: number
  pasivos: number
  activos: number
  patrimonio: number
  clientes: SaldoTercero[]
  proveedores: SaldoTercero[]
}

export interface MovimientoCuenta {
  id: string
  nombre: string
  saldo_inicial: number
  /** Por origen: venta, abono, recuperado, traslado… */
  entradas: Record<string, number>
  /** Por origen: compra, pago_proveedor, gasto, prestamo, traslado… */
  salidas: Record<string, number>
  total_entradas: number
  total_salidas: number
  saldo_final: number
}

export interface ReporteEjercicio {
  desde: string
  hasta: string
  apertura: { fecha: string; patrimonio: number } | null
  resultados: {
    ventas_contado: number
    ventas_credito: number
    /** Notas crédito del periodo (devoluciones y rebajas): restan ventas */
    notas_credito?: number
    /** Ventas netas: contado + crédito − notas crédito */
    ventas: number
    costo_ventas: number
    utilidad_bruta: number
    margen_bruto: number
    gastos: number
    gastos_detalle: { concepto: string; valor: number }[]
    /** Recargos por mora cobrados en cartera */
    otros_ingresos: number
    utilidad_neta: number
    margen_neto: number
  }
  balance_inicial: Balance
  balance: Balance
  cuentas: MovimientoCuenta[]
  resumen: {
    total_comprado: number
    compras_contado: number
    compras_credito: number
    total_vendido: number
    total_gastos: number
    num_compras: number
    num_ventas: number
    top_productos: { nombre: string; unidades: number; valor: number }[]
  }
  cuadre: {
    patrimonio_inicial: number; utilidad_neta: number; esperado: number; patrimonio_final: number; diferencia: number
    /** Valor del inventario contra la suma de su kardex (debe ser 0) */
    inventario_diferencia?: number
    /** Productos cuya cantidad no coincide con sus movimientos (debe ser 0) */
    productos_descuadrados?: number
  }
}
