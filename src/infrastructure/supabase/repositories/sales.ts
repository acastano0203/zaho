import type { CreditNoteCommand, RegisterSaleCommand, SaleRepository } from '../../../application/ports/repositories'
import { supabase, unwrap } from '../client'
import { cuotasToJson, splitProductKey, toSale, type VentaRow } from '../mappers'
import type { SupabaseCatalog } from './catalog'

export class SupabaseSales implements SaleRepository {
  constructor(private catalog: SupabaseCatalog) {}

  async list() {
    const rows = unwrap(await supabase().from('ventas')
      .select('id, codigo, fecha, cliente_id, cliente_nombre, telefono, comercial_id, forma_pago, metodo_pago_id, venta_items(id, producto_id, bodega_id, cantidad, precio_unitario, costo_unitario, costo_total), notas_credito(codigo, fecha, motivo, total, costo, rebaja_cartera, reembolso, created_at, cuentas_dinero(nombre), nota_credito_items(venta_item_id, producto_id, cantidad, valor, costo))')
      .order('fecha', { ascending: false })
      .order('numero', { ascending: false })) as unknown as VentaRow[]
    const metodo = await this.catalog.namer('metodos_pago')
    return rows.map(r => ({ ...toSale(r), met: metodo(r.metodo_pago_id) }))
  }

  /** Una sola llamada RPC: venta + items + inventario + dinero + cartera + plan, todo o nada. */
  async register(c: RegisterSaleCommand) {
    // Contado: a qué cuenta entra el dinero · Crédito: cuenta del abono inicial
    const metodo = await this.catalog.idOf('metodos_pago', c.paymentMethod || 'Caja')
    const id = unwrap(await supabase().rpc('registrar_venta', {
      p_venta: {
        fecha: c.date || null,
        cliente_id: c.clientId, cliente_nombre: c.client, telefono: c.phone, comercial_id: c.comercialId || null,
        forma_pago: c.pay,
        items: c.items.map(i => ({ producto_id: splitProductKey(i.pid).skuId, cantidad: i.qty, precio_unitario: i.price })),
        fecha_vencimiento: c.due || null,
        abono_inicial: c.initialPayment ?? 0,
        metodo_pago_id: metodo,
        plan: c.plan ? { frecuencia: c.plan.freq, cuotas: cuotasToJson(c.plan.cuotas) } : null,
      },
    })) as string
    const v = unwrap(await supabase().from('ventas').select('codigo').eq('id', id).single()) as { codigo: string }
    return v.codigo
  }

  async creditNote(c: CreditNoteCommand) {
    const db = supabase()
    const [v, cuentas] = await Promise.all([
      db.from('ventas').select('id').eq('codigo', c.saleId).single().then(r => unwrap(r) as { id: string }),
      db.from('cuentas_dinero').select('id, nombre').eq('activa', true).then(r => unwrap(r) as { id: string; nombre: string }[]),
    ])
    const r = unwrap(await db.rpc('registrar_nota_credito', {
      p: {
        venta_id: v.id, fecha: c.date, motivo: c.motivo.trim(), cuenta_dinero_id: cuentas.find(x => x.nombre === c.cuenta)?.id ?? null,
        items: c.lines.filter(l => l.qty > 0 || l.val > 0).map(l => ({ venta_item_id: l.lineId, cantidad: l.qty, valor: l.val })),
      },
    })) as { codigo: string; total: number; reembolso: number; rebaja_cartera: number }
    return { codigo: r.codigo, total: Number(r.total), reembolso: Number(r.reembolso), rebaja: Number(r.rebaja_cartera) }
  }

  async cancel(codigo: string) {
    const v = unwrap(await supabase().from('ventas').select('id').eq('codigo', codigo).single()) as { id: string }
    unwrap(await supabase().rpc('anular_venta', { p_venta: v.id }))
  }
}
