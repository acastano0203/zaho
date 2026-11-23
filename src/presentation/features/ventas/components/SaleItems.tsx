import { useApp } from '../../../store/AppStore'
import { Card, Empty, Row } from '../../../components/ui/Display'
import { Input, Label } from '../../../components/ui/Field'
import { MoneyInput } from '../../../components/ui/MoneyInput'
import { IconX } from '../../../components/ui/Icons'
import { cop, num } from '../../../../shared/lib/format'
import { saleCost, saleTotal } from '../../../../domain/rules/finance'
import type { SaleItem } from '../../../../domain/entities'

interface Props {
  items: SaleItem[]
  /** Unidades en inventario de cada producto */
  stockOf: (pid: string) => number
  onQty: (pid: string, qty: number) => void
  onPrice: (pid: string, price: number) => void
  onRemove: (pid: string) => void
}

/** Detalle de la venta: cantidad y valor unitario editables por línea */
export function SaleItems({ items, stockOf, onQty, onPrice, onRemove }: Props) {
  const { data } = useApp()
  if (!items.length) {
    return (
      <div className="flex flex-col gap-2">
        <Label>2 · Detalle de la venta</Label>
        <Empty>Toca un producto de la lista para agregarlo. Puedes agregar varios.</Empty>
      </div>
    )
  }
  const total = saleTotal({ items }), cost = saleCost({ items }, data.products)
  const util = total - cost

  return (
    <div className="flex flex-col gap-2">
      <Label>2 · Detalle de la venta</Label>
      <div className="rounded-md border border-linen bg-white">
        <div className="hidden grid-cols-[minmax(0,1fr)_76px_120px_100px_32px] gap-2.5 border-b border-linen bg-paper px-3 py-2 text-[10px] uppercase tracking-[0.18em] text-char sm:grid">
          <span>Producto</span><span>Cantidad</span><span>Valor unitario</span><span className="text-right">Subtotal</span><span />
        </div>
        {items.map(i => {
          const p = data.products.find(x => x.id === i.pid)
          const stock = stockOf(i.pid)
          const falta = i.qty > stock
          return (
            <div key={i.pid} className="grid grid-cols-[minmax(0,1fr)_32px] items-center gap-2.5 border-t border-line px-3 py-2.5 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_76px_120px_100px_32px]">
              <div className="min-w-0">
                <div className="truncate font-semibold text-ink">{p?.name ?? '—'}</div>
                <div className={'text-xs ' + (falta ? 'font-semibold text-bad' : 'text-taupe')}>
                  {falta ? 'Solo hay ' + stock + ' en inventario' : 'Hay ' + stock + ' en inventario'}
                </div>
              </div>
              <button type="button" onClick={() => onRemove(i.pid)} aria-label={'Quitar ' + (p?.name ?? '')}
                className="inline-flex h-10 w-8 items-center justify-center rounded-md hover:bg-cream sm:order-last"><IconX size={15} /></button>
              <div className="col-span-2 grid grid-cols-[76px_minmax(0,1fr)_auto] items-center gap-2.5 sm:col-span-1 sm:contents">
                <Input type="number" min={1} inputMode="numeric" aria-label={'Cantidad de ' + (p?.name ?? '')}
                  className={falta ? 'border-bad' : ''} value={String(i.qty)} onChange={e => onQty(i.pid, Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
                <MoneyInput ariaLabel={'Valor unitario de ' + (p?.name ?? '')} value={String(i.price || '')} onChange={v => onPrice(i.pid, num(v))} />
                <span className="text-right font-semibold text-ink tabular">{cop(i.qty * i.price)}</span>
              </div>
            </div>
          )
        })}
      </div>
      <Card className="px-4 py-1">
        <Row label="Total a cobrar" value={cop(total)} />
        <Row label="Costo de la mercancía (costo promedio)" value={cop(cost)} />
        <Row label="Utilidad" value={cop(util) + ' · ' + (total ? Math.round((util / total) * 100) : 0) + '%'} />
      </Card>
    </div>
  )
}
