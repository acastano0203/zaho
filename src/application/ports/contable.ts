import type { Cuota, Freq, PayMode } from '../../domain/entities'
import type { Compra, ConceptoGasto, CuentaPagar, KardexLinea, ReporteEjercicio } from '../../domain/entities/contable'

/* ------------------------------ Comandos ------------------------------ */

export interface AperturaCommand {
  date: string
  /** Saldo de cada cuenta (por nombre: Caja, Nequi, Bancolombia) */
  cuentas: { cuenta: string; val: number }[]
  /** code, cat, size y min son opcionales (vienen del archivo importado) */
  inventario: { name: string; qty: number; cost: number; price: number; priceCredit: number; code?: string; cat?: string; size?: string; min?: number }[]
  /** concepto: mercancía (cuenta por cobrar) o préstamo · plan: cuotas de la deuda (sin plan = una sola cuota a 30 días) */
  cartera: { clientId: string | null; client: string; phone: string; val: number; concepto?: 'mercancia' | 'prestamo'; plan?: { freq: Freq; cuotas: Cuota[] } }[]
  pagar: { supplierId: string | null; supplier: string; val: number }[]
}

export interface CompraCommand {
  supplierId: string | null
  supplier: string
  /** Número de factura: lo asigna el consecutivo (FV-000001…) al registrar; al editar se conserva */
  invoice?: string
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
  /** Solo administrador: corrige el dinero inicial de las cuentas (por nombre) ya cargado. Devuelve el patrimonio corregido */
  ajustarSaldosIniciales(cuentas: { cuenta: string; val: number }[], motivo: string): Promise<{ patrimonio: number; cambios: number }>
  /** Solo administrador: agrega deudas de clientes que faltaron en la cartera inicial (sube el patrimonio inicial) */
  agregarCarteraInicial(cartera: AperturaCommand['cartera'], motivo: string): Promise<{ patrimonio: number; agregadas: number; valor: number }>
  compras(): Promise<Compra[]>
  cuentasPagar(): Promise<CuentaPagar[]>
  /** Devuelve el código de la compra (C-001) */
  registrarCompra(c: CompraCommand): Promise<string>
  /** Corrige una compra ya registrada (rehace inventario, dinero y cuenta por pagar). Devuelve su código */
  editarCompra(id: string, c: CompraCommand): Promise<string>
  pagarProveedor(cuentaPagarId: string, val: number, cuenta: string, date: string, note: string): Promise<void>
  conceptosGasto(): Promise<ConceptoGasto[]>
  crearConcepto(nombre: string): Promise<void>
  registrarGasto(c: GastoCommand): Promise<void>
  /** Historial de movimientos de un producto */
  kardex(productId: string): Promise<KardexLinea[]>
  reporte(desde: string, hasta: string): Promise<ReporteEjercicio>
}
