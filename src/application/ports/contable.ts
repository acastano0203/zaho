import type { PayMode } from '../../domain/entities'
import type { Compra, ConceptoGasto, CuentaPagar, KardexLinea, ReporteEjercicio } from '../../domain/entities/contable'

/* ------------------------------ Comandos ------------------------------ */

export interface AperturaCommand {
  date: string
  /** Saldo de cada cuenta (por nombre: Caja, Nequi, Bancolombia) */
  cuentas: { cuenta: string; val: number }[]
  inventario: { name: string; qty: number; cost: number; price: number; priceCredit: number }[]
  cartera: { clientId: string | null; client: string; phone: string; val: number }[]
  pagar: { supplierId: string | null; supplier: string; val: number }[]
}

export interface CompraCommand {
  supplierId: string | null
  supplier: string
  invoice: string
  date: string
  pay: PayMode
  /** Cuenta de la que sale el pago (solo contado) */
  cuenta: string
  due?: string
  note?: string
  /** productId null = producto nuevo (se crea con el nombre) */
  lines: { productId: string | null; name: string; qty: number; cost: number; price: number; priceCredit: number }[]
}

export interface GastoCommand { conceptoId: string; val: number; cuenta: string; date: string; desc: string }

/* ---------------------------- Repositorio ---------------------------- */

export interface ContableRepository {
  /** Saldos iniciales (una sola vez) */
  cargarApertura(c: AperturaCommand): Promise<{ patrimonio: number }>
  compras(): Promise<Compra[]>
  cuentasPagar(): Promise<CuentaPagar[]>
  /** Devuelve el código de la compra (C-001) */
  registrarCompra(c: CompraCommand): Promise<string>
  pagarProveedor(cuentaPagarId: string, val: number, cuenta: string, date: string, note: string): Promise<void>
  conceptosGasto(): Promise<ConceptoGasto[]>
  crearConcepto(nombre: string): Promise<void>
  registrarGasto(c: GastoCommand): Promise<void>
  /** Historial de movimientos de un producto */
  kardex(productId: string): Promise<KardexLinea[]>
  reporte(desde: string, hasta: string): Promise<ReporteEjercicio>
}
