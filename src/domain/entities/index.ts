export type PayMode = 'contado' | 'credito'
export type Freq = 'semanal' | 'quincenal' | 'mensual'

export interface Product {
  /** Modo local: id propio. Modo Supabase: "skuId:whId" (producto + bodega) */
  id: string
  /** Id del producto (SKU) en la base de datos */
  skuId?: string
  /** Id de la bodega en la base de datos */
  whId?: string
  code: string
  brand: string
  name: string
  cat: string
  size: string
  color: string
  wh: string
  stock: number
  min: number
  /** Costo promedio ponderado */
  cost: number
  /** Precio de venta de contado */
  price: number
  /** Precio de venta a crédito */
  priceCredit?: number
  /** Valor del inventario a costo (cantidad × costo promedio) */
  value?: number
}

/** `cost`: costo total de la línea guardado al vender (costo promedio del momento × cantidad) */
/** `lineId`: id de la línea en la base (para las notas crédito) */
export interface SaleItem { pid: string; qty: number; price: number; cost?: number; lineId?: string }
/** Nota crédito: corrige una venta ya registrada (devolución de productos y/o rebaja de valor) */
export interface NotaCredito {
  codigo: string
  date: string
  motivo: string
  total: number
  /** Costo de lo devuelto (vuelve al inventario) */
  costo: number
  /** Parte que bajó la deuda en Cartera */
  rebaja: number
  /** Dinero devuelto al cliente y cuenta de la que salió */
  reembolso: number
  cuenta?: string
  items: { lineId: string; pid: string; qty: number; val: number; cost: number }[]
}

export interface Sale {
  id: string
  date: string
  client: string
  clientId: string | null
  phone: string
  com: string
  pay: PayMode
  /** Medio de pago de la venta de contado (a qué cuenta de caja entra el dinero) */
  met?: string
  items: SaleItem[]
  /** Notas crédito de la venta (la venta original no cambia) */
  notas?: NotaCredito[]
}

export interface Alloc { n: number; val: number }
/** `ajuste`: descuento al cliente o deuda incobrable (baja la deuda sin entrar dinero; es gasto) */
export interface Abono { id?: string; date: string; val: number; label: string; met?: string; alloc?: Alloc[]; ajuste?: 'descuento' | 'incobrable' | 'nota_credito' }
export interface Gestion { date: string; tipo: string; nota: string; promesa?: string | null }
/** Recargo por mora: porcentaje sobre lo vencido o valor fijo */
export interface RecargoMora {
  id: string
  date: string
  tipo: 'pct' | 'valor'
  /** Porcentaje aplicado (solo tipo pct) */
  pct?: number
  /** Monto vencido sobre el que se calculó */
  base: number
  val: number
  /** Cuota vencida a la que se suma */
  cuota: number
  nota: string
}

export interface Cuota { id?: string; n: number; due: string; amount: number }

export type CarteraKind = 'venta' | 'prestamo' | 'manual'

export interface CarteraEntry {
  id: string
  kind: CarteraKind
  saleId?: string
  client: string
  clientId?: string | null
  phone: string
  com: string | null
  created: string
  due: string
  total?: number
  ref?: string
  concepto?: string
  nota?: string
  met?: string
  salidaId?: string
  abonos: Abono[]
  plan: Cuota[] | null
  /** Id del plan vigente en la base de datos */
  planId?: string | null
  planStart: number
  gestiones: Gestion[]
  /** Recargos por mora cobrados al vencerse la cuenta */
  recargos?: RecargoMora[]
  /** Recargos anteriores al plan vigente (ya quedaron incluidos en sus cuotas) */
  recStart?: number
}

export type SalidaTipo = 'compra' | 'transporte' | 'operativo' | 'prestamo' | 'comerciales' | 'otro'

export interface Salida {
  id: string
  date: string
  tipo: SalidaTipo
  otro: string
  desc: string
  val: number
  met: string
  file: string
  to: string
  /** Concepto del gasto (Arriendo, Servicios, Transporte, Nómina, Otros…) */
  concepto?: string
}

export type OrderStatus = 'Enviado' | 'Confirmado' | 'Recibido'
export interface OrderLine { pid: string; qty: number }
export interface Order {
  id: string; date: string; sup: string; lines: OrderLine[]; status: OrderStatus; auto: boolean
  /** Bodega a la que llega (y donde se suma el stock al recibir) */
  wh?: string
}

export interface Cliente { id: string; name: string; phone: string; doc: string; city: string; note: string; created: string }
export interface Comercial { id: string; name: string; phone: string; pct: number }
/** Categoría de producto (Jeans, Zapatos…) */
export interface Category { id: string; name: string }
/** Marca que vende la tienda. `color` es el acento de su tarjeta. */
export interface Brand { id: string; name: string; color: string }
export type DocTipo = 'nit' | 'cc'
export interface Supplier {
  id: string; name: string; brands: string[]; contact: string; wa: string
  /** Identificación tributaria: NIT (sin dígito de verificación) o cédula */
  docType?: DocTipo; doc?: string; email?: string; address?: string
}

export type TemplateKey = 'recordatorio' | 'vencida' | 'gracias' | 'prestamo'
export type Templates = Record<TemplateKey, string>

export interface Seq { sale: number; out: number; order: number; prod: number }

export interface AppData {
  products: Product[]
  sales: Sale[]
  cartera: CarteraEntry[]
  salidas: Salida[]
  orders: Order[]
  clientes: Cliente[]
  comerciales: Comercial[]
  suppliers: Supplier[]
  brands: Brand[]
  categories: Category[]
  tpls: Templates
  seq: Seq
  daily: boolean
  /** Caja: cuentas de dinero, movimientos propios y arqueos */
  cuentas: CuentaDinero[]
  movCaja: MovCaja[]
  cierres: CierreCaja[]
  /** Modo Supabase: libro de dinero (tabla movimientos_dinero), fuente única de los saldos */
  libro?: MovDinero[]
  /** Saldos iniciales cargados (null = pendientes) */
  apertura?: Apertura | null
}

/** Saldos iniciales: fecha de apertura y patrimonio con el que arrancó la tienda */
export interface Apertura { fecha: string; patrimonio: number }

/** Una línea de movimientos_dinero */
export interface MovDinero {
  id: string
  date: string
  cuentaId: string
  tipo: TipoMov
  origen: string
  concepto: string
  val: number
  refId?: string
  referencia?: string
}

/** Fila calculada de cartera */
export interface CuotaCalc extends Cuota { paid: number }
export type CarSt = 'ven' | 'pv' | 'ok' | 'pag'
export type PromSt = 'incumplida' | 'hoy' | 'pendiente' | null

export interface CarRow {
  c: CarteraEntry
  sale: Sale | null
  total: number
  paid: number
  saldo: number
  days: number
  st: CarSt
  cu: CuotaCalc[]
  hasPlan: boolean
  next: CuotaCalc | null
  refDue: string
  prom: Gestion | null
  promSt: PromSt
  pct: number
  /** Total de recargos por mora incluidos en total */
  mora: number
}

export type * from './usuarios'

/* ------------------------------------ Caja ------------------------------------ */

export type TipoCuenta = 'efectivo' | 'billetera' | 'banco'

/** Dónde está el dinero: caja física, Nequi, cuenta bancaria… */
export interface CuentaDinero {
  id: string
  nombre: string
  tipo: TipoCuenta
  /** Saldo con el que se abrió la cuenta en la app */
  saldoInicial: number
  /** Desde esta fecha cuentan los movimientos (los anteriores ya están en el saldo inicial) */
  fechaInicial: string
  /** Medios de pago cuyo dinero entra a esta cuenta (Efectivo, Nequi, Transferencia…) */
  metodos: string[]
}

export type TipoMov = 'ingreso' | 'egreso'

/** Movimientos que nacen en Caja (los de ventas, abonos y gastos salen de sus módulos) */
export interface MovCaja {
  id: string
  date: string
  cuentaId: string
  tipo: TipoMov
  origen: 'manual' | 'traslado' | 'ajuste'
  categoria: string
  concepto: string
  val: number
  /** Las dos patas de un traslado comparten este id */
  trasladoId?: string
  /** Ajuste generado por un arqueo */
  cierreId?: string
}

/** Arqueo: conteo real del dinero contra lo que dice el sistema */
export interface CierreCaja {
  id: string
  date: string
  cuentaId: string
  saldoSistema: number
  saldoContado: number
  nota: string
  /** Detalle del conteo de billetes y monedas (solo efectivo) */
  conteo?: Record<string, number>
}
