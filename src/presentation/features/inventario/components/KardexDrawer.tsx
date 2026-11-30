import { useApp } from '../../../store/AppStore'
import { useUI } from '../../../store/UIStore'
import { Drawer } from '../../../components/ui/Drawer'
import { Empty, Pill, Stat } from '../../../components/ui/Display'
import { Label } from '../../../components/ui/Field'
import { ExportButtons } from '../../../components/ui/ExportButtons'
import { C } from '../../../../shared/lib/constants'
import { fd } from '../../../../shared/lib/dates'
import { cop } from '../../../../shared/lib/format'
import { useRemote } from '../../contable/hooks/useRemote'

const TIPO: Record<string, [string, string]> = {
  inicial: ['Inventario inicial', C.ink], compra: ['Entrada por compra', C.ok], venta: ['Salida por venta', C.bad],
  anulacion_venta: ['Venta anulada', C.warn], devolucion_venta: ['Devolución (nota crédito)', C.ok], recepcion_pedido: ['Pedido recibido', C.stone], ajuste: ['Ajuste', C.stone],
  traslado_entrada: ['Traslado', C.stone], traslado_salida: ['Traslado', C.stone],
}

/** Producto en solo lectura: cantidades, costo promedio, precios e historial de movimientos (kardex) */
export function KardexDrawer({ id }: { id: string }) {
  const { data } = useApp()
  const ui = useUI()
  const p = data.products.find(x => x.id === id)
  const k = useRemote(r => r.contable.kardex(p?.skuId ?? ''), [p?.skuId])
  if (!p) return null
  const lineas = k.value ?? []
  const entradas = lineas.filter(l => l.qty > 0).reduce((a, l) => a + l.qty, 0)
  const salidas = lineas.filter(l => l.qty < 0).reduce((a, l) => a - l.qty, 0)

  return (
    <Drawer wide kicker={p.code + ' · solo lectura'} title={p.name} onClose={ui.closeDrawer}>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Stat label="Cantidad" value={p.stock + ' u'} sub={entradas + ' entradas · ' + salidas + ' salidas'} />
        <Stat label="Costo promedio" value={cop(p.cost)} sub="ponderado" />
        <Stat label="Valor total" value={cop(p.value ?? p.stock * p.cost)} sub="cantidad × costo" />
        <Stat label="Precio de contado" value={cop(p.price)} />
        <Stat label="Precio a crédito" value={cop(p.priceCredit ?? p.price)} />
        <Stat label="Margen de contado" value={p.price ? Math.round(((p.price - p.cost) / p.price) * 100) + '%' : '—'} />
      </div>

      <div className="flex items-center justify-between gap-3">
        <Label>Historial de movimientos</Label>
        {lineas.length > 0 && (
          <ExportButtons title={'Kardex ' + p.name} data={() => ({
            headers: ['Fecha', 'Movimiento', 'Documento', 'Detalle', 'Cantidad', 'Valor a costo', 'Saldo unidades', 'Saldo valor'],
            rows: lineas.map(l => [l.date, TIPO[l.tipo]?.[0] ?? l.tipo, l.documento, l.tercero || l.motivo, l.qty, l.val, l.saldoQty, l.saldoVal]),
          })} />
        )}
      </div>
      {k.loading && !k.value && <p className="text-[13px] text-taupe">Cargando…</p>}
      {k.error && <Empty>{k.error}</Empty>}
      {!k.loading && !k.error && !lineas.length && <Empty>Este producto todavía no tiene movimientos.</Empty>}
      {lineas.length > 0 && (
        <div className="rounded-md border border-linen bg-white">
          {lineas.slice().reverse().map(l => {
            const [label, color] = TIPO[l.tipo] ?? [l.tipo, C.stone]
            return (
              <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-t border-line px-3 py-2.5 first:border-t-0">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-12 shrink-0 text-xs text-taupe">{fd(l.date)}</span>
                  <Pill color={color}>{label}</Pill>
                  <span className="truncate text-xs text-taupe">{[l.documento, l.tercero || l.motivo].filter(Boolean).join(' · ')}</span>
                </div>
                <span className={'text-right font-semibold tabular ' + (l.qty > 0 ? 'text-ok' : 'text-bad')}>{l.qty > 0 ? '+' : ''}{l.qty} u</span>
                <span className="pl-14 text-xs text-taupe tabular">{l.val >= 0 ? '+' : ''}{cop(l.val)} a costo</span>
                <span className="text-right text-xs text-taupe tabular">Saldo {l.saldoQty} u · {cop(l.saldoVal)}</span>
              </div>
            )
          })}
        </div>
      )}
    </Drawer>
  )
}
