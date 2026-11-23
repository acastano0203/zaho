import { useMemo, useState } from 'react'
import { useApp } from '../store/AppStore'
import { useUI } from '../store/UIStore'
import { PageHeader } from '../components/ui/PageHeader'
import { Button } from '../components/ui/Button'
import { Box, Empty, Pill, Stat } from '../components/ui/Display'
import { Input } from '../components/ui/Field'
import { DataTable, type Column } from '../components/ui/DataTable'
import { PROD_ST } from '../../shared/lib/constants'
import { cop, norm } from '../../shared/lib/format'
import { productStatus } from '../../domain/rules/finance'
import type { Product } from '../../domain/entities'

/** Inventario en solo lectura: se mueve únicamente con compras y ventas */
export default function InventarioPage() {
  const { data } = useApp()
  const ui = useUI()
  const [q, setQ] = useState('')
  const valor = (p: Product) => p.value ?? p.stock * p.cost

  const { list, units, total } = useMemo(() => {
    const nq = norm(q)
    const list = data.products.filter(p => !nq || norm(p.name + ' ' + p.code).includes(nq)).sort((a, b) => a.name.localeCompare(b.name, 'es'))
    return {
      list,
      units: data.products.reduce((a, p) => a + p.stock, 0),
      total: data.products.reduce((a, p) => a + (p.value ?? p.stock * p.cost), 0),
    }
  }, [data.products, q])

  const open = (p: Product) => ui.openDrawer({ type: 'product', id: p.id })
  const columns: Column<Product>[] = [
    { key: 'name', header: 'Producto', width: 'minmax(200px,2fr)', primary: true,
      render: p => <button type="button" onClick={() => open(p)} className="max-w-full truncate text-left font-semibold text-ink underline decoration-sand-dark underline-offset-[3px] hover:decoration-char">{p.name}</button>,
      exportValue: p => p.name },
    { key: 'code', header: 'Código', width: '90px', hideMobile: true, render: p => <span className="text-taupe">{p.code}</span> },
    { key: 'qty', header: 'Cantidad', width: '90px', align: 'right', render: p => <span className="font-semibold">{p.stock}</span>, exportValue: p => p.stock },
    { key: 'cost', header: 'Costo', width: '110px', align: 'right', render: p => cop(p.cost), exportValue: p => Math.round(p.cost) },
    { key: 'price', header: 'Precio contado', width: '120px', align: 'right', render: p => cop(p.price), exportValue: p => p.price },
    { key: 'credit', header: 'Precio crédito', width: '120px', align: 'right', render: p => cop(p.priceCredit ?? p.price), exportValue: p => p.priceCredit ?? p.price },
    { key: 'value', header: 'Valor total', width: '130px', align: 'right', render: p => <span className="font-semibold text-ink">{cop(valor(p))}</span>, exportValue: p => valor(p) },
    { key: 'st', header: 'Estado', width: '120px', badge: true, render: p => { const s = PROD_ST[productStatus(p)]; return <Pill color={s.color}>{s.label}</Pill> } },
  ]

  return (
    <>
      <PageHeader title="Inventario" sub="Solo lectura · se mueve con compras (entradas) y ventas (salidas)" />
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Stat label="Productos" value={data.products.length} />
        <Stat label="Unidades" value={units} />
        <Stat label="Valor del inventario" value={cop(total)} sub="cantidad × costo promedio" />
      </div>
      <div className="mb-3 max-w-md">
        <Input placeholder="Buscar por nombre o código" value={q} onChange={e => setQ(e.target.value)} aria-label="Buscar producto" />
      </div>
      {list.length ? (
        <DataTable exportar={{ title: 'Inventario' }} columns={columns} rows={list} rowKey={p => p.id} minWidth={980} actionsWidth="80px"
          onRowOpen={open} actions={p => <Button size="sm" onClick={() => open(p)}>Historial</Button>} />
      ) : data.products.length ? <Empty>Ningún producto coincide con la búsqueda.</Empty> : (
        <Box>
          <span className="font-semibold text-ink">El inventario está vacío</span>
          <span className="text-[13px] text-taupe">Los productos entran con los <b>saldos iniciales</b> (una sola vez) y luego con cada <b>compra</b>. Nadie edita el inventario a mano.</span>
        </Box>
      )}
    </>
  )
}
