import { useMemo } from 'react'
import { must, useApp } from '../../../store/AppStore'
import { isRemote } from '../../../../infrastructure/container'
import { cancelSale, registerSale, type RegisterSaleInput } from '../../../../application/use-cases/ventas'
import { today, monthName } from '../../../../shared/lib/dates'
import { cap, cop, num } from '../../../../shared/lib/format'
import { saleNetCost, saleNet } from '../../../../domain/rules/finance'
import { bySaleId, saleStatus } from '../../../lib/selectors'
import { deleteSale, quickClient, saveSale, type SaleDraft } from '../services/salesService'

export function useSalesList() {
  const { data, carRows } = useApp()
  return useMemo(() => {
    const T = today()
    const car = bySaleId(carRows)
    const rows = data.sales.slice()
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1))
      .map(s => {
        const total = saleNet(s), cost = saleNetCost(s, data.products)
        return { sale: s, total, cost, util: total - cost, utilPct: total ? Math.round(((total - cost) / total) * 100) : 0, status: saleStatus(s, car[s.id]), car: car[s.id] }
      })
    const month = rows.filter(r => r.sale.date.slice(0, 7) === T.slice(0, 7))
    const summary = cap(monthName()) + ': ' + month.length + ' ventas · ' + cop(month.reduce((a, r) => a + r.total, 0)) + ' · utilidad ' + cop(month.reduce((a, r) => a + r.util, 0))
    return { rows, summary }
  }, [data, carRows])
}

/** Datos de la venta para el caso de uso (RPC registrar_venta) */
const toInput = (d: SaleDraft): RegisterSaleInput => ({
  date: d.date, clientId: d.clientId, client: d.client, phone: d.phone, comercialId: d.com || null, items: d.items, pay: d.pay,
  due: d.due, initialPayment: num(d.abono), method: d.met, planMode: d.planMode, n: d.n, freq: d.freq, first: d.first,
})

export function useSaleActions() {
  const { commit } = useApp()
  return {
    /** Las ventas guardadas no se editan (ya movieron inventario y dinero): se anulan y se registran de nuevo */
    /** `onSaved` recibe el número de la venta (en Supabase, el que asigna la base) para mostrar su factura */
    save: (draft: SaleDraft, onSaved?: (id: string) => void) => {
      let localId: string | undefined
      const ok = commit(d => { const res = saveSale(d, { ...draft, id: null }); if (!res.error) localId = res.data.sales[0]?.id; return res },
        async r => { const id = must(await registerSale(r, toInput(draft))); onSaved?.(id) })
      if (ok && !isRemote() && localId) onSaved?.(localId)
      return ok
    },
    remove: (id: string) => commit(d => deleteSale(d, id), async r => must(await cancelSale(r, id))),
    /** Crea (o reutiliza) el cliente y devuelve su id */
    quickClient: (name: string, phone: string) => {
      let id: string | undefined
      let nuevo = false
      commit(d => { const r = quickClient(d, name, phone); id = r.client?.id; nuevo = !!r.msg; return r },
        async r => { if (nuevo && id) await r.clients.save({ newId: id, name, phone, doc: '', city: '', note: '' }) })
      return id
    },
  }
}
