import { useMemo, useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { Drawer } from '../../../components/ui/Drawer'
import { Button } from '../../../components/ui/Button'
import { Chips } from '../../../components/ui/Chip'
import { Box, Card, Pill, Row } from '../../../components/ui/Display'
import { Field, Input, Label } from '../../../components/ui/Field'
import { Combobox, type ComboOption } from '../../../components/ui/Combobox'
import { MoneyInput } from '../../../components/ui/MoneyInput'
import { Segmented } from '../../../components/ui/Segmented'
import { IconPlus, IconX } from '../../../components/ui/Icons'
import { C, METODOS } from '../../../../shared/lib/constants'
import { plus, today } from '../../../../shared/lib/dates'
import { cop, norm, num } from '../../../../shared/lib/format'
import type { PayMode, Product } from '../../../../domain/entities'
import type { CompraCommand } from '../../../../application/ports/contable'
import type { Compra } from '../../../../domain/entities/contable'

interface Linea { key: number; productId: string | null; name: string; qty: string; cost: string; price: string; priceCredit: string }

let seq = 0
const nueva = (): Linea => ({ key: ++seq, productId: null, name: '', qty: '1', cost: '', price: '', priceCredit: '' })

/**
 * Factura de compra: da de alta los productos en el inventario.
 * Cada línea busca un producto existente por nombre o crea uno nuevo.
 * Con `compra` se edita una factura ya registrada (`due`: vencimiento de su cuenta por pagar).
 */
export function CompraDrawer({ compra, due: dueInicial, onClose }: { compra?: Compra; due?: string; onClose: () => void }) {
  const { data, run, toast, sync } = useApp()
  const editando = !!compra
  const [supplier, setSupplier] = useState(compra?.supplier ?? '')
  const [invoice, setInvoice] = useState(compra?.invoice ?? '')
  const [date, setDate] = useState(compra?.date ?? today())
  const [pay, setPay] = useState<PayMode>(compra?.pay ?? 'contado')
  const [cuenta, setCuenta] = useState(compra?.cuenta || 'Caja')
  const [due, setDue] = useState(dueInicial ?? plus(30))
  const [note, setNote] = useState(compra?.note ?? '')
  const [lineas, setLineas] = useState<Linea[]>(() => compra?.lines.length
    ? compra.lines.map(l => ({ ...nueva(), productId: l.productId, name: l.producto, qty: String(l.qty), cost: String(l.cost), price: String(l.price), priceCredit: String(l.priceCredit) }))
    : [nueva()])

  const byName = useMemo(() => new Map(data.products.map(p => [norm(p.name.trim()), p])), [data.products])
  const optProveedores = useMemo<ComboOption[]>(() => data.suppliers
    .map(s => ({ value: s.name, hint: s.brands.join(', '), search: s.name + ' ' + s.brands.join(' ') + ' ' + (s.doc ?? '') }))
    .sort((a, b) => a.value.localeCompare(b.value, 'es')), [data.suppliers])
  /** Un producto por nombre (en Supabase hay una fila por bodega) */
  const optProductos = useMemo<ComboOption[]>(() => [...byName.values()]
    .map(p => ({ value: p.name, hint: [p.brand, p.code].filter(Boolean).join(' · '), search: [p.name, p.brand, p.code, p.cat, p.size, p.color].join(' ') }))
    .sort((a, b) => a.value.localeCompare(b.value, 'es')), [byName])
  const sup = data.suppliers.find(s => norm(s.name.trim()) === norm(supplier.trim()))

  const setLinea = (key: number, patch: Partial<Linea>) => setLineas(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)))
  /** Al escribir el nombre: si existe el producto, se enlaza y se sugieren su costo y precios */
  const setName = (l: Linea, name: string) => {
    const p: Product | undefined = byName.get(norm(name.trim()))
    if (p) setLinea(l.key, {
      name, productId: p.skuId ?? null,
      cost: l.cost || String(Math.round(p.cost) || ''), price: l.price || String(p.price || ''), priceCredit: l.priceCredit || String(p.priceCredit || p.price || ''),
    })
    else setLinea(l.key, { name, productId: null })
  }

  const total = lineas.reduce((a, l) => a + num(l.qty) * num(l.cost), 0)
  const repetidos = (() => {
    const vistos = new Set<string>()
    return lineas.some(l => { const k = norm(l.name.trim()); if (!k) return false; if (vistos.has(k)) return true; vistos.add(k); return false })
  })()

  const submit = async () => {
    if (!supplier.trim()) return toast('Escribe el proveedor')
    if (!invoice.trim()) return toast('Escribe el número de factura')
    const llenas = lineas.filter(l => l.name.trim())
    if (!llenas.length) return toast('Agrega al menos un producto')
    for (const l of llenas) {
      if (num(l.qty) <= 0) return toast('La cantidad de ' + l.name + ' debe ser mayor a cero')
      if (!l.cost) return toast('Escribe el costo unitario de ' + l.name)
      if (num(l.price) <= 0 || num(l.priceCredit) <= 0) return toast('Escribe los precios de contado y crédito de ' + l.name)
    }
    if (repetidos) return toast('Hay un producto repetido: súmalo en una sola línea')
    const cmd: CompraCommand = {
      supplierId: sup?.id ?? null, supplier: supplier.trim(), invoice: invoice.trim(), date, pay, cuenta,
      due: pay === 'credito' ? due : undefined, note: note.trim(),
      lines: llenas.map(l => ({ productId: l.productId, name: l.name.trim(), qty: num(l.qty), cost: num(l.cost), price: num(l.price), priceCredit: num(l.priceCredit) })),
    }
    const ok = compra
      ? await run(r => r.contable.editarCompra(compra.id, cmd), codigo => 'Compra ' + codigo + ' actualizada · ' + cop(total))
      : await run(r => r.contable.registrarCompra(cmd),
          codigo => 'Compra ' + codigo + ' registrada · ' + cop(total) + (pay === 'credito' ? ' · quedó en cuentas por pagar' : ' · salió de ' + cuenta))
    if (ok) onClose()
  }

  return (
    <Drawer wide kicker={editando ? 'Editar factura de compra · ' + compra.codigo : 'Factura de compra'} title={editando ? 'Editar compra' : 'Nueva compra'} onClose={onClose}
      footer={
        <>
          <div className="min-w-0">
            <span className="text-[11px] uppercase tracking-[0.22em]">Total de la factura</span>
            <div className="font-display text-xl text-ink tabular">{cop(total)}</div>
          </div>
          <Button variant="dark" size="lg" onClick={() => void submit()} disabled={sync.saving}>{sync.saving ? 'Guardando…' : editando ? 'Guardar cambios' : 'Guardar compra'}</Button>
        </>
      }>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label={<>Proveedor {supplier.trim() && !sup && <span className="normal-case tracking-normal text-warn">· nuevo</span>}</>}>
          <Combobox options={optProveedores} value={supplier} onChange={setSupplier} placeholder="Buscar o escribir uno nuevo" />
        </Field>
        <Field label="Número de factura"><Input value={invoice} onChange={e => setInvoice(e.target.value)} placeholder="Ej. FV-1024" /></Field>
        <Field label="Fecha"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        <div className="flex flex-col gap-1.5">
          <Label>Forma de pago</Label>
          <Segmented label="Forma de pago" value={pay} onChange={setPay} options={[{ value: 'contado', label: 'Contado' }, { value: 'credito', label: 'Crédito' }]} />
        </div>
      </div>
      {pay === 'contado' ? (
        <div className="flex flex-col gap-1.5">
          <Label>Medio de pago · el dinero sale de</Label>
          <Chips value={cuenta} onChange={setCuenta} options={METODOS.map(m => ({ value: m, label: m }))} />
        </div>
      ) : (
        <Box warn>
          <span className="text-[13px] text-ink">A crédito: no sale dinero ahora. Se crea una <b>cuenta por pagar</b> a {supplier.trim() || 'el proveedor'} por {cop(total)}.</span>
          <Field label="Fecha de vencimiento (opcional)" className="sm:max-w-[220px]"><Input type="date" value={due} onChange={e => setDue(e.target.value)} /></Field>
        </Box>
      )}

      <div className="flex flex-col gap-2">
        <Label>Productos de la factura</Label>
        {lineas.map((l, i) => (
          <div key={l.key} className="flex flex-col gap-2.5 rounded-md border border-linen bg-white p-3">
            <div className="flex items-end gap-2">
              <Field className="flex-1" label={<>Producto {i + 1} {l.name.trim() && <Pill color={l.productId ? C.ok : C.warn}>{l.productId ? 'existente' : 'nuevo'}</Pill>}</>}>
                <Combobox options={optProductos} value={l.name} onChange={v => setName(l, v)} placeholder="Buscar o escribir el nombre" aria-label={'Producto ' + (i + 1)} />
              </Field>
              <Button size="icon" variant="ghost" aria-label={'Quitar producto ' + (i + 1)} disabled={lineas.length === 1}
                onClick={() => setLineas(ls => ls.filter(x => x.key !== l.key))}><IconX size={15} /></Button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <Field label="Cantidad"><Input type="number" min={1} inputMode="numeric" value={l.qty} onChange={e => setLinea(l.key, { qty: e.target.value })} /></Field>
              <Field label="Costo unitario"><MoneyInput value={l.cost} onChange={v => setLinea(l.key, { cost: v })} /></Field>
              <Field label="Precio contado"><MoneyInput value={l.price} onChange={v => setLinea(l.key, { price: v })} /></Field>
              <Field label="Precio crédito"><MoneyInput value={l.priceCredit} onChange={v => setLinea(l.key, { priceCredit: v })} /></Field>
            </div>
            <span className="text-right text-xs text-taupe tabular">Subtotal {cop(num(l.qty) * num(l.cost))}</span>
          </div>
        ))}
        <Button size="sm" className="self-start" onClick={() => setLineas(ls => [...ls, nueva()])}><IconPlus size={14} />Agregar producto</Button>
      </div>

      <Field label="Nota (opcional)"><Input value={note} onChange={e => setNote(e.target.value)} /></Field>
      <Card className="px-4 py-1">
        <Row label="Unidades" value={lineas.reduce((a, l) => a + num(l.qty), 0)} />
        <Row strong label="Total de la factura" value={cop(total)} />
      </Card>
      {editando
        ? <span className="text-xs text-taupe">Al guardar: se reemplazan las entradas de esta compra en el inventario (cantidad, valor y costo promedio), se rehace el pago o la cuenta por pagar y se actualizan los precios de venta. Las ventas ya hechas conservan su costo. No se puede quitar mercancía que ya se vendió ni bajar el total por debajo de lo ya pagado al proveedor.</span>
        : <span className="text-xs text-taupe">Al guardar: se suma la cantidad al inventario, el costo del producto pasa a ser el promedio ponderado y se actualizan sus precios de venta.</span>}
    </Drawer>
  )
}
