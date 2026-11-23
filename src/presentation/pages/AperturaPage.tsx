import { useState } from 'react'
import { useApp } from '../store/AppStore'
import { useSession } from '../store/SessionStore'
import { useUI } from '../store/UIStore'
import { PageHeader } from '../components/ui/PageHeader'
import { Button } from '../components/ui/Button'
import { Box, Card, Empty, Row, Stat, SubTitle } from '../components/ui/Display'
import { Field, Input } from '../components/ui/Field'
import { MoneyInput } from '../components/ui/MoneyInput'
import { IconPlus, IconX } from '../components/ui/Icons'
import { METODOS } from '../../shared/lib/constants'
import { fl, today } from '../../shared/lib/dates'
import { cop, norm, num } from '../../shared/lib/format'
import type { AperturaCommand } from '../../application/ports/contable'

interface Prod { key: number; name: string; qty: string; cost: string; price: string; priceCredit: string }
interface Tercero { key: number; name: string; val: string }
let k = 0
const prod = (): Prod => ({ key: ++k, name: '', qty: '', cost: '', price: '', priceCredit: '' })
const ter = (): Tercero => ({ key: ++k, name: '', val: '' })

/** Saldos iniciales: dinero, inventario, cartera y cuentas por pagar. Se cargan una sola vez. */
export default function AperturaPage() {
  const { data, run, toast, sync } = useApp()
  const { can } = useSession()
  const ui = useUI()
  const [date, setDate] = useState(today())
  const [dinero, setDinero] = useState<Record<string, string>>({})
  const [inv, setInv] = useState<Prod[]>(() => [prod()])
  const [car, setCar] = useState<Tercero[]>(() => [ter()])
  const [cxp, setCxp] = useState<Tercero[]>(() => [ter()])

  if (data.apertura) {
    return (
      <>
        <PageHeader title="Saldos iniciales" sub={'Cargados el ' + fl(data.apertura.fecha) + ' · no se pueden volver a cargar'} />
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Stat label="Fecha de apertura" value={fl(data.apertura.fecha)} />
          <Stat label="Patrimonio inicial" value={cop(data.apertura.patrimonio)} sub="activos − pasivos al abrir" />
        </div>
        <Box className="mt-4">
          <span className="text-[13px] text-taupe">
            Desde aquí la app se mueve sola: las <b>compras</b> suben el inventario y sacan dinero (o crean una cuenta por pagar),
            las <b>ventas</b> bajan el inventario y entran dinero (o suman a la cartera), y los <b>gastos</b>, abonos y pagos a
            proveedores mueven las cuentas. Mira los resultados en Reportes y en el Cierre del ejercicio.
          </span>
        </Box>
      </>
    )
  }

  const editar = can('configuracion.editar')
  const llenos = <T extends { name: string }>(xs: T[]) => xs.filter(x => x.name.trim())
  const tCaja = METODOS.reduce((a, m) => a + num(dinero[m]), 0)
  const tInv = llenos(inv).reduce((a, p) => a + num(p.qty) * num(p.cost), 0)
  const tCar = llenos(car).reduce((a, x) => a + num(x.val), 0)
  const tCxp = llenos(cxp).reduce((a, x) => a + num(x.val), 0)
  const patrimonio = tCaja + tInv + tCar - tCxp

  const validar = (): string | null => {
    const nombres = new Set<string>()
    for (const p of llenos(inv)) {
      const n = norm(p.name.trim())
      if (nombres.has(n)) return 'El producto ' + p.name + ' está repetido'
      nombres.add(n)
      if (num(p.qty) <= 0) return 'La cantidad de ' + p.name + ' debe ser mayor a cero'
      if (!p.cost) return 'Escribe el costo de ' + p.name
      if (num(p.price) <= 0 || num(p.priceCredit) <= 0) return 'Escribe los precios de contado y crédito de ' + p.name
    }
    for (const x of llenos(car)) if (num(x.val) <= 0) return 'Escribe cuánto debe ' + x.name
    for (const x of llenos(cxp)) if (num(x.val) <= 0) return 'Escribe cuánto se le debe a ' + x.name
    if (!tCaja && !tInv && !tCar && !tCxp) return 'No hay ningún saldo para cargar'
    return null
  }

  const cargar = () => {
    const err = validar()
    if (err) { toast(err); return }
    const cmd: AperturaCommand = {
      date,
      cuentas: METODOS.map(m => ({ cuenta: m, val: num(dinero[m]) })),
      inventario: llenos(inv).map(p => ({ name: p.name, qty: num(p.qty), cost: num(p.cost), price: num(p.price), priceCredit: num(p.priceCredit) })),
      cartera: llenos(car).map(x => {
        const c = data.clientes.find(y => norm(y.name.trim()) === norm(x.name.trim()))
        return { clientId: c?.id ?? null, client: x.name, phone: c?.phone ?? '', val: num(x.val) }
      }),
      pagar: llenos(cxp).map(x => {
        const s = data.suppliers.find(y => norm(y.name.trim()) === norm(x.name.trim()))
        return { supplierId: s?.id ?? null, supplier: x.name, val: num(x.val) }
      }),
    }
    ui.openModal({
      type: 'confirm', title: 'Cargar saldos iniciales', cta: 'Cargar saldos',
      message: 'Patrimonio inicial: ' + cop(patrimonio) + '. Los saldos iniciales se cargan UNA sola vez y después no se pueden cambiar. ¿Están completos?',
      onConfirm: () => { void run(r => r.contable.cargarApertura(cmd), v => 'Saldos iniciales cargados · patrimonio ' + cop(v.patrimonio)) },
    })
  }

  const terceros = (title: string, lista: Tercero[], set: (f: (x: Tercero[]) => Tercero[]) => void, dl: string, ph: string) => (
    <div className="flex flex-col gap-2">
      {lista.map(x => (
        <div key={x.key} className="grid grid-cols-[minmax(0,1fr)_150px_44px] items-end gap-2">
          <Field label={title}><Input list={dl} value={x.name} placeholder={ph} onChange={e => set(l => l.map(y => (y.key === x.key ? { ...y, name: e.target.value } : y)))} /></Field>
          <Field label="Valor"><MoneyInput value={x.val} onChange={v => set(l => l.map(y => (y.key === x.key ? { ...y, val: v } : y)))} /></Field>
          <Button size="icon" variant="ghost" aria-label="Quitar" onClick={() => set(l => (l.length > 1 ? l.filter(y => y.key !== x.key) : [ter()]))}><IconX size={15} /></Button>
        </div>
      ))}
      <Button size="sm" className="self-start" onClick={() => set(l => [...l, ter()])}><IconPlus size={14} />Agregar</Button>
    </div>
  )

  return (
    <>
      <PageHeader title="Saldos iniciales" sub="Se cargan una sola vez, antes de registrar compras, ventas o gastos" />
      {!editar && <Empty className="mb-4">Solo un usuario con permiso de Configuración puede cargar los saldos iniciales.</Empty>}
      <Field label="Fecha de apertura" className="max-w-[220px]"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>

      <SubTitle>1 · Dinero en cada cuenta</SubTitle>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {METODOS.map(m => <Field key={m} label={m}><MoneyInput value={dinero[m] ?? ''} onChange={v => setDinero(d => ({ ...d, [m]: v }))} /></Field>)}
      </div>

      <SubTitle>2 · Inventario inicial</SubTitle>
      <div className="flex flex-col gap-2">
        {inv.map((p, i) => (
          <div key={p.key} className="grid grid-cols-2 items-end gap-2 rounded-md border border-linen bg-white p-3 sm:grid-cols-[minmax(0,2fr)_80px_repeat(3,minmax(0,1fr))_44px]">
            <Field className="col-span-2 sm:col-span-1" label={'Producto ' + (i + 1)}><Input value={p.name} placeholder="Nombre" onChange={e => setInv(l => l.map(y => (y.key === p.key ? { ...y, name: e.target.value } : y)))} /></Field>
            <Field label="Cantidad"><Input type="number" min={1} inputMode="numeric" value={p.qty} onChange={e => setInv(l => l.map(y => (y.key === p.key ? { ...y, qty: e.target.value } : y)))} /></Field>
            <Field label="Costo"><MoneyInput value={p.cost} onChange={v => setInv(l => l.map(y => (y.key === p.key ? { ...y, cost: v } : y)))} /></Field>
            <Field label="Precio contado"><MoneyInput value={p.price} onChange={v => setInv(l => l.map(y => (y.key === p.key ? { ...y, price: v } : y)))} /></Field>
            <Field label="Precio crédito"><MoneyInput value={p.priceCredit} onChange={v => setInv(l => l.map(y => (y.key === p.key ? { ...y, priceCredit: v } : y)))} /></Field>
            <Button size="icon" variant="ghost" aria-label={'Quitar producto ' + (i + 1)} onClick={() => setInv(l => (l.length > 1 ? l.filter(y => y.key !== p.key) : [prod()]))}><IconX size={15} /></Button>
          </div>
        ))}
        <Button size="sm" className="self-start" onClick={() => setInv(l => [...l, prod()])}><IconPlus size={14} />Agregar producto</Button>
      </div>

      <datalist id="dl-ap-clientes">{data.clientes.map(c => <option key={c.id} value={c.name} />)}</datalist>
      <datalist id="dl-ap-proveedores">{data.suppliers.map(s => <option key={s.id} value={s.name} />)}</datalist>
      <SubTitle>3 · Cartera inicial (lo que deben los clientes)</SubTitle>
      {terceros('Cliente', car, setCar, 'dl-ap-clientes', 'Nombre del cliente')}
      <SubTitle>4 · Cuentas por pagar iniciales (lo que se les debe a proveedores)</SubTitle>
      {terceros('Proveedor', cxp, setCxp, 'dl-ap-proveedores', 'Nombre del proveedor')}

      <SubTitle>Resumen</SubTitle>
      <Card className="max-w-xl px-4 py-1">
        <Row label="Caja + Nequi + Bancolombia" value={cop(tCaja)} />
        <Row label="Inventario (cantidad × costo)" value={cop(tInv)} />
        <Row label="Cartera de clientes" value={cop(tCar)} />
        <Row label="Total activos" value={cop(tCaja + tInv + tCar)} />
        <Row label="Cuentas por pagar (pasivos)" value={'− ' + cop(tCxp)} />
        <Row strong label="Patrimonio inicial" value={cop(patrimonio)} />
      </Card>
      <div className="mt-4">
        <Button variant="dark" size="lg" disabled={!editar || sync.saving} onClick={cargar}>Cargar saldos iniciales</Button>
      </div>
    </>
  )
}
