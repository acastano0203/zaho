import { useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { useUI } from '../../../store/UIStore'
import { Drawer } from '../../../components/ui/Drawer'
import { Button } from '../../../components/ui/Button'
import { Chips } from '../../../components/ui/Chip'
import { Box } from '../../../components/ui/Display'
import { Field, Input, Label } from '../../../components/ui/Field'
import { Segmented } from '../../../components/ui/Segmented'
import { plus, today } from '../../../../shared/lib/dates'
import { cop, num } from '../../../../shared/lib/format'
import { METODOS } from '../../../../shared/lib/constants'
import { saleBase, saleCost, saleTotal } from '../../../../domain/rules/finance'
import type { AppData, PayMode, Product } from '../../../../domain/entities'
import type { SaleDraft } from '../services/salesService'
import { useSaleActions } from '../hooks/useSales'
import { ProductPicker, priceFor } from './ProductPicker'
import { SaleItems } from './SaleItems'
import { ClientDropdown } from './ClientDropdown'
import { CreditOptions } from './CreditOptions'

function initDraft(d: AppData, clientId?: string): SaleDraft {
  const k = clientId ? d.clientes.find(x => x.id === clientId) : null
  return {
    id: null, date: today(), clientId: k?.id || null, client: k?.name || '', phone: k?.phone || '', com: d.comerciales[0]?.id || '',
    items: [], pay: 'contado', met: 'Caja', due: plus(15), abono: '', planMode: 'single', n: 3, freq: 'quincenal', first: plus(15),
  }
}

/** Factura de venta: encabezado (fecha, cliente, forma y medio de pago) y detalle con varios productos */
export function SaleDrawer({ clientId }: { editId?: string; clientId?: string }) {
  const { data, toast } = useApp()
  const ui = useUI()
  const { save } = useSaleActions()
  const [draft, setDraft] = useState<SaleDraft>(() => initDraft(data, clientId))
  // Líneas cuyo valor se cambió a mano: no se recalculan al cambiar la forma de pago
  const [edited, setEdited] = useState<Set<string>>(() => new Set())
  const [q, setQ] = useState('')
  const set = (p: Partial<SaleDraft>) => setDraft(d => ({ ...d, ...p }))
  const prod = (pid: string) => data.products.find(x => x.id === pid)
  const stockOf = (pid: string) => prod(pid)?.stock ?? 0
  const inDraft = (pid: string) => draft.items.find(i => i.pid === pid)?.qty ?? 0
  const availableOf = (pid: string) => stockOf(pid) - inDraft(pid)

  const add = (p: Product) => {
    if (availableOf(p.id) <= 0) { toast(p.name + (p.stock > 0 ? ': ya agregaste todas las unidades que hay' : ' está agotado')); return }
    setDraft(d => {
      const ex = d.items.find(i => i.pid === p.id)
      return { ...d, items: ex ? d.items.map(i => (i.pid === p.id ? { ...i, qty: i.qty + 1 } : i)) : [...d.items, { pid: p.id, qty: 1, price: priceFor(p, d.pay) }] }
    })
  }
  const setQty = (pid: string, qty: number) => setDraft(d => ({ ...d, items: d.items.map(i => (i.pid === pid ? { ...i, qty } : i)) }))
  const setPrice = (pid: string, price: number) => {
    setEdited(s => new Set(s).add(pid))
    setDraft(d => ({ ...d, items: d.items.map(i => (i.pid === pid ? { ...i, price } : i)) }))
  }
  const remove = (pid: string) => setDraft(d => ({ ...d, items: d.items.filter(i => i.pid !== pid) }))

  /** Al cambiar la forma de pago, el valor de cada línea pasa al precio de contado o de crédito (si no se editó) */
  const setPay = (pay: PayMode) => setDraft(d => ({
    ...d, pay,
    items: d.items.map(i => { const p = prod(i.pid); return p && !edited.has(i.pid) ? { ...i, price: priceFor(p, pay) } : i }),
  }))

  const total = saleTotal(draft), base = saleBase(draft), cost = saleCost(draft, data.products)
  const sinStock = draft.items.filter(i => i.qty > stockOf(i.pid))

  const submit = () => {
    if (!draft.items.length) { toast('Agrega al menos un producto'); return }
    if (draft.items.some(i => i.qty <= 0)) { toast('La cantidad de cada producto debe ser mayor a cero'); return }
    if (sinStock.length) {
      const p = prod(sinStock[0].pid)
      toast('No hay stock suficiente de ' + (p?.name ?? 'un producto') + ': hay ' + stockOf(sinStock[0].pid) + ', pides ' + sinStock[0].qty)
      return
    }
    if (!draft.date) { toast('Escribe la fecha de la venta'); return }
    if (save(draft, id => ui.openModal({ type: 'invoice', id }))) ui.closeDrawer()
  }

  return (
    <Drawer wide kicker="Factura de venta" title="Nueva venta" onClose={ui.closeDrawer}
      footer={
        <>
          <div className="min-w-0">
            <span className="text-[11px] uppercase tracking-[0.22em]">Total</span>
            <div className="font-display text-xl text-ink tabular">{cop(total)}</div>
            {draft.items.length > 0 && <div className="truncate text-xs text-util">Costo {cop(cost)} · utilidad {cop(total - cost)} ({total ? Math.round(((total - cost) / total) * 100) : 0}%)</div>}
          </div>
          <Button variant="dark" size="lg" onClick={submit} disabled={sinStock.length > 0}>Registrar venta</Button>
        </>
      }>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[160px_minmax(0,1fr)]">
        <Field label="Fecha"><Input type="date" value={draft.date} max={today()} onChange={e => set({ date: e.target.value })} /></Field>
        <div className="flex flex-col gap-1.5">
          <Label>Forma de pago</Label>
          <Segmented label="Forma de pago" value={draft.pay} onChange={setPay} options={[{ value: 'contado', label: 'Contado' }, { value: 'credito', label: 'Crédito' }]} />
        </div>
      </div>
      <ClientDropdown clientId={draft.clientId} client={draft.client} phone={draft.phone} onPick={set} />

      <ProductPicker q={q} pay={draft.pay} availableOf={availableOf} onQ={setQ} onAdd={add} />
      <SaleItems items={draft.items} stockOf={stockOf} onQty={setQty} onPrice={setPrice} onRemove={remove} />
      {sinStock.length > 0 && <Box warn><span className="text-[13px] text-ink">Hay productos sin stock suficiente. Baja la cantidad para poder registrar la venta.</span></Box>}

      {data.comerciales.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Label>Comercial</Label>
          <Chips value={draft.com} onChange={v => set({ com: v })} options={data.comerciales.map(c => ({ value: c.id, label: c.name }))} />
        </div>
      )}
      {draft.pay === 'credito' && <CreditOptions draft={draft} total={total} base={base} lockPlan={false} set={set} />}
      {(draft.pay === 'contado' || num(draft.abono) > 0) && (
        <div className="flex flex-col gap-1.5">
          <Label>{draft.pay === 'contado' ? 'Medio de pago · el dinero entra a' : 'Medio de pago del abono inicial'}</Label>
          <Chips value={draft.met} onChange={v => set({ met: v })} options={METODOS.map(m => ({ value: m, label: m }))} />
        </div>
      )}
    </Drawer>
  )
}
