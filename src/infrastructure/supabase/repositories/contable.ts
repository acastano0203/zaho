import type { AperturaCommand, CompraCommand, ContableRepository, GastoCommand } from '../../../application/ports/contable'
import type { Compra, ConceptoGasto, CuentaPagar, KardexLinea, ReporteEjercicio } from '../../../domain/entities/contable'
import { supabase, unwrap } from '../client'
import { cuotasToJson } from '../mappers'

const n = (v: unknown) => Number(v ?? 0)

/** Deudas de cartera inicial en el formato de cargar_saldos_iniciales / agregar_cartera_inicial */
const carteraJson = (cartera: AperturaCommand['cartera']) => cartera.map(x => ({
  cliente_id: x.clientId, cliente_nombre: x.client.trim(), telefono: x.phone, valor: x.val, concepto: x.concepto ?? 'mercancia',
  plan: x.plan ? { frecuencia: x.plan.freq, cuotas: cuotasToJson(x.plan.cuotas) } : null,
}))

interface CompraRow {
  id: string; codigo: string; fecha: string; proveedor_id: string; numero_factura: string; forma_pago: 'contado' | 'credito'
  total: number | string; nota: string | null
  proveedores: { nombre: string } | null
  cuentas_dinero: { nombre: string } | null
  compra_items: { producto_id: string; cantidad: number; costo_unitario: number | string; precio_contado: number | string; precio_credito: number | string; subtotal: number | string; productos: { nombre: string } | null }[]
}
interface CuentaPagarRow {
  id: string; proveedor_id: string; proveedor: string; compra_codigo: string | null; numero_factura: string | null; inicial: boolean
  fecha: string; fecha_vencimiento: string | null; valor: number | string; pagado: number | string; saldo: number | string
  estado: CuentaPagar['estado']; concepto: string
}
interface PagoRow { id: string; cuenta_pagar_id: string; fecha: string; valor: number | string; nota: string | null; cuentas_dinero: { nombre: string } | null }
interface KardexRow {
  id: number; fecha: string; tipo: string; cantidad: number; valor: number | string; documento: string | null; tercero: string | null
  motivo: string | null; saldo_cantidad: number | string; saldo_valor: number | string
}

/** Saldos iniciales, compras, cuentas por pagar, gastos, historial de productos y reportes */
export class SupabaseContable implements ContableRepository {
  private cuentas: Promise<{ id: string; nombre: string }[]> | null = null

  /** Id de una cuenta de dinero por su nombre (Caja, Nequi, Bancolombia) */
  private async cuentaId(nombre: string) {
    const lista = (this.cuentas ??= Promise.resolve(supabase().from('cuentas_dinero').select('id, nombre').eq('activa', true))
      .then(r => unwrap(r) as { id: string; nombre: string }[]))
    const c = (await lista).find(x => x.nombre === nombre)
    if (!c) { this.cuentas = null; throw new Error('Elige el medio de pago (Caja, Nequi o Bancolombia)') }
    return c.id
  }

  async cargarApertura(c: AperturaCommand) {
    const cuentas = await Promise.all(c.cuentas.map(async x => ({ cuenta_id: await this.cuentaId(x.cuenta), valor: x.val })))
    return unwrap(await supabase().rpc('cargar_saldos_iniciales', {
      p: {
        fecha: c.date, cuentas,
        inventario: c.inventario.map(i => ({
          nombre: i.name.trim(), cantidad: i.qty, costo: i.cost, precio_contado: i.price, precio_credito: i.priceCredit,
          codigo: i.code?.trim() || null, categoria: i.cat?.trim() || null, talla: i.size?.trim() || null, stock_minimo: i.min ?? null,
        })),
        cartera: carteraJson(c.cartera),
        pagar: c.pagar.map(x => ({ proveedor_id: x.supplierId, proveedor_nombre: x.supplier.trim(), valor: x.val })),
      },
    })) as { patrimonio: number }
  }

  async ajustarSaldosIniciales(cuentas: { cuenta: string; val: number }[], motivo: string) {
    const lista = await Promise.all(cuentas.map(async x => ({ cuenta_id: await this.cuentaId(x.cuenta), valor: x.val })))
    return unwrap(await supabase().rpc('ajustar_saldos_iniciales', { p: { motivo: motivo.trim(), cuentas: lista } })) as { patrimonio: number; cambios: number }
  }

  async agregarCarteraInicial(cartera: AperturaCommand['cartera'], motivo: string) {
    return unwrap(await supabase().rpc('agregar_cartera_inicial', { p: { motivo: motivo.trim(), cartera: carteraJson(cartera) } })) as
      { patrimonio: number; agregadas: number; valor: number }
  }

  async compras(): Promise<Compra[]> {
    const rows = unwrap(await supabase().from('compras')
      .select('id, codigo, fecha, proveedor_id, numero_factura, forma_pago, total, nota, proveedores(nombre), cuentas_dinero(nombre), compra_items(producto_id, cantidad, costo_unitario, precio_contado, precio_credito, subtotal, productos(nombre))')
      .order('fecha', { ascending: false }).order('numero', { ascending: false })) as unknown as CompraRow[]
    return rows.map(r => ({
      id: r.id, codigo: r.codigo, date: r.fecha, supplierId: r.proveedor_id, supplier: r.proveedores?.nombre ?? '', invoice: r.numero_factura,
      pay: r.forma_pago, cuenta: r.cuentas_dinero?.nombre, total: n(r.total), note: r.nota ?? '',
      lines: r.compra_items.map(i => ({
        productId: i.producto_id, producto: i.productos?.nombre ?? '', qty: i.cantidad, cost: n(i.costo_unitario),
        price: n(i.precio_contado), priceCredit: n(i.precio_credito), subtotal: n(i.subtotal),
      })),
    }))
  }

  async cuentasPagar(): Promise<CuentaPagar[]> {
    const db = supabase()
    const [rows, pagos] = await Promise.all([
      db.from('v_cuentas_pagar').select('id, proveedor_id, proveedor, compra_codigo, numero_factura, inicial, fecha, fecha_vencimiento, valor, pagado, saldo, estado, concepto')
        .order('fecha', { ascending: false }).then(r => unwrap(r) as CuentaPagarRow[]),
      db.from('pagos_proveedor').select('id, cuenta_pagar_id, fecha, valor, nota, cuentas_dinero(nombre)').order('fecha')
        .then(r => unwrap(r) as unknown as PagoRow[]),
    ])
    return rows.map(r => ({
      id: r.id, supplierId: r.proveedor_id, supplier: r.proveedor, compra: r.compra_codigo ?? undefined, invoice: r.numero_factura ?? undefined,
      inicial: r.inicial, date: r.fecha, due: r.fecha_vencimiento ?? undefined, total: n(r.valor), paid: n(r.pagado), saldo: n(r.saldo),
      estado: r.estado, concepto: r.concepto,
      pagos: pagos.filter(p => p.cuenta_pagar_id === r.id).map(p => ({ id: p.id, date: p.fecha, val: n(p.valor), cuenta: p.cuentas_dinero?.nombre ?? '', note: p.nota ?? '' })),
    }))
  }

  /** Cuerpo de registrar_compra / editar_compra */
  private async compraPayload(c: CompraCommand) {
    return {
      proveedor_id: c.supplierId, proveedor_nombre: c.supplier.trim(), numero_factura: c.invoice?.trim() || null, fecha: c.date,
      forma_pago: c.pay, cuenta_dinero_id: c.pay === 'contado' ? await this.cuentaId(c.cuenta) : null,
      fecha_vencimiento: c.pay === 'credito' ? c.due || null : null, nota: c.note || null,
      items: c.lines.map(l => ({
        producto_id: l.productId, nombre: l.name.trim(), cantidad: l.qty, costo_unitario: l.cost,
        precio_contado: l.price, precio_credito: l.priceCredit,
      })),
    }
  }

  async registrarCompra(c: CompraCommand) {
    const id = unwrap(await supabase().rpc('registrar_compra', { p: await this.compraPayload(c) })) as string
    const r = unwrap(await supabase().from('compras').select('codigo, numero_factura').eq('id', id).single()) as { codigo: string; numero_factura: string }
    return r.codigo + ' · factura ' + r.numero_factura
  }

  async editarCompra(id: string, c: CompraCommand) {
    return unwrap(await supabase().rpc('editar_compra', { p_compra: id, p: await this.compraPayload(c) })) as string
  }

  async pagarProveedor(cuentaPagarId: string, val: number, cuenta: string, date: string, note: string) {
    unwrap(await supabase().rpc('registrar_pago_proveedor', {
      p_cuenta_pagar: cuentaPagarId, p_valor: val, p_cuenta_dinero: await this.cuentaId(cuenta), p_fecha: date, p_nota: note || null,
    }))
  }

  async conceptosGasto(): Promise<ConceptoGasto[]> {
    return unwrap(await supabase().from('conceptos_gasto').select('id, nombre').eq('activo', true).order('orden').order('nombre')) as ConceptoGasto[]
  }

  async crearConcepto(nombre: string) {
    unwrap(await supabase().from('conceptos_gasto').insert({ nombre: nombre.trim(), orden: 50 }))
  }

  async registrarGasto(c: GastoCommand) {
    unwrap(await supabase().rpc('registrar_gasto', {
      p_concepto: c.conceptoId, p_valor: c.val, p_cuenta_dinero: await this.cuentaId(c.cuenta), p_fecha: c.date, p_descripcion: c.desc || null,
    }))
  }

  async kardex(productId: string): Promise<KardexLinea[]> {
    const rows = unwrap(await supabase().from('v_kardex')
      .select('id, fecha, tipo, cantidad, valor, documento, tercero, motivo, saldo_cantidad, saldo_valor')
      .eq('producto_id', productId).order('fecha').order('id')) as KardexRow[]
    return rows.map(r => ({
      id: String(r.id), date: r.fecha, tipo: r.tipo, qty: r.cantidad, val: n(r.valor), documento: r.documento ?? '',
      tercero: r.tercero ?? '', motivo: r.motivo ?? '', saldoQty: n(r.saldo_cantidad), saldoVal: n(r.saldo_valor),
    }))
  }

  async reporte(desde: string, hasta: string) {
    return unwrap(await supabase().rpc('reporte_ejercicio', { p_desde: desde, p_hasta: hasta })) as ReporteEjercicio
  }
}
