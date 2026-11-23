import { useApp } from '../../../store/AppStore'
import { Dot } from '../../../components/ui/Display'
import { Input, Label } from '../../../components/ui/Field'
import { PROD_ST } from '../../../../shared/lib/constants'
import { cop, norm } from '../../../../shared/lib/format'
import { productStatus } from '../../../../domain/rules/finance'
import type { PayMode, Product } from '../../../../domain/entities'

interface Props {
  q: string
  pay: PayMode
  availableOf: (pid: string) => number
  onQ: (v: string) => void
  onAdd: (p: Product) => void
}

/** Precio sugerido según la forma de pago */
export const priceFor = (p: Product, pay: PayMode) => (pay === 'credito' && p.priceCredit ? p.priceCredit : p.price)

/** Buscador de productos del inventario (los productos nuevos se crean desde Compras) */
export function ProductPicker({ q, pay, availableOf, onQ, onAdd }: Props) {
  const { data } = useApp()
  const nq = norm(q)
  const results = data.products
    .filter(p => !nq || norm(p.name + ' ' + p.code).includes(nq))
    .sort((a, b) => Number(availableOf(b.id) > 0) - Number(availableOf(a.id) > 0) || a.name.localeCompare(b.name))
    .slice(0, 12)

  return (
    <div className="flex flex-col gap-2">
      <Label>1 · Productos</Label>
      <Input placeholder="Buscar por nombre o código" value={q} onChange={e => onQ(e.target.value)} aria-label="Buscar producto" />
      <div className="max-h-64 overflow-y-auto rounded-md border border-linen bg-white" aria-label="Resultados">
        {results.map(p => {
          const av = availableOf(p.id)
          const up = priceFor(p, pay)
          return (
            <button key={p.id} type="button" onClick={() => onAdd(p)} aria-label={'Agregar ' + p.name}
              className="grid min-h-[52px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t border-line px-3 py-2.5 text-left first:border-t-0 hover:bg-mist">
              <span className="truncate font-semibold text-ink">{p.name}</span>
              <span className="font-semibold text-ink tabular">{cop(up)}</span>
              <span className="truncate text-xs text-taupe">{p.code} · contado {cop(p.price)} · crédito {cop(p.priceCredit ?? p.price)}</span>
              <span className="flex items-center justify-end gap-1.5 text-xs text-taupe">
                <Dot color={PROD_ST[productStatus({ ...p, stock: av })].color} />
                {av > 0 ? 'quedan ' + av : 'Agotado'}
              </span>
            </button>
          )
        })}
        {results.length === 0 && (
          <p className="p-4 text-center text-[13px] text-taupe">
            {data.products.length ? 'Ningún producto coincide.' : 'El inventario está vacío. Los productos entran con los saldos iniciales o con una compra.'}
          </p>
        )}
      </div>
    </div>
  )
}
