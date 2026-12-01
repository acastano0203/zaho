import { useRef, useState } from 'react'
import { useApp } from '../store/AppStore'
import { useSession } from '../store/SessionStore'
import { useUI } from '../store/UIStore'
import { PageHeader } from '../components/ui/PageHeader'
import { Button } from '../components/ui/Button'
import { Box, Card, Empty, Row, Stat, SubTitle } from '../components/ui/Display'
import { Field, Input, Select } from '../components/ui/Field'
import { MoneyInput } from '../components/ui/MoneyInput'
import { IconDownload, IconPlus, IconX } from '../components/ui/Icons'
import { METODOS } from '../../shared/lib/constants'
import { fd, fl, today } from '../../shared/lib/dates'
import { cop, norm, num, plural } from '../../shared/lib/format'
import { downloadFile } from '../lib/download'
import { importarInventario, leerTexto, PLANTILLA_INVENTARIO, revisarInventario, type FilaInventario, type ResultadoImportacion } from '../features/apertura/services/importarInventario'
import { CONCEPTOS, FRECUENCIAS, importarCartera, MAX_CUOTAS, PLANTILLA_CARTERA, primeraCuota, revisarCartera, type ConceptoCartera, type FilaCartera, type ResultadoCartera } from '../features/apertura/services/importarCartera'
import { EncabezadoFila, estiloFila, RevisionLista } from '../features/apertura/components/RevisionLista'
import { DineroInicial } from '../features/apertura/components/DineroInicial'
import { CarteraInicialExtra } from '../features/apertura/components/CarteraInicialExtra'
import { planPreview } from '../../domain/rules/finance'
import type { Freq } from '../../domain/entities'
import type { AperturaCommand } from '../../application/ports/contable'

interface Prod extends FilaInventario { key: number }
interface Tercero { key: number; name: string; val: string }
interface Deuda extends FilaCartera { key: number }
let k = 0
const prod = (f?: FilaInventario): Prod => ({ key: ++k, code: '', name: '', cat: '', size: '', min: '', qty: '', cost: '', price: '', priceCredit: '', ...f })
const ter = (): Tercero => ({ key: ++k, name: '', val: '' })
const deuda = (f?: FilaCartera): Deuda => ({ key: ++k, name: '', concepto: 'mercancia', val: '', freq: 'quincenal', n: '1', ...f })
const FREQ_OPC = FRECUENCIAS.map(f => ({ value: f, label: f.charAt(0).toUpperCase() + f.slice(1) }))
const FREQ_PLURAL: Record<Freq, string> = { semanal: 'semanales', quincenal: 'quincenales', mensual: 'mensuales' }

/** Saldos iniciales: dinero, inventario, cartera y cuentas por pagar. Se cargan una sola vez. */
export default function AperturaPage() {
  const { data, run, toast, sync } = useApp()
  const { can } = useSession()
  const ui = useUI()
  const [date, setDate] = useState(today())
  const [dinero, setDinero] = useState<Record<string, string>>({})
  const [inv, setInv] = useState<Prod[]>(() => [prod()])
  const [car, setCar] = useState<Deuda[]>(() => [deuda()])
  const [cxp, setCxp] = useState<Tercero[]>(() => [ter()])
  const [imp, setImp] = useState<(ResultadoImportacion & { archivo: string }) | null>(null)
  const archivo = useRef<HTMLInputElement>(null)
  const [impCar, setImpCar] = useState<(ResultadoCartera & { archivo: string }) | null>(null)
  const archivoCar = useRef<HTMLInputElement>(null)
  /** Fila resaltada después de hacer clic en "para revisar" */
  const [marcada, setMarcada] = useState<number | null>(null)
  const timerMarca = useRef<ReturnType<typeof setTimeout>>(undefined)

  if (data.apertura) {
    return (
      <>
        <PageHeader title="Saldos iniciales" sub={'Cargados el ' + fl(data.apertura.fecha) + ' · no se pueden volver a cargar (el administrador puede corregir el dinero inicial y agregar cartera que faltó)'} />
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Stat label="Fecha de apertura" value={fl(data.apertura.fecha)} />
          <Stat label="Patrimonio inicial" value={cop(data.apertura.patrimonio)} sub="activos − pasivos al abrir" />
        </div>
        <DineroInicial />
        <CarteraInicialExtra />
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
  const tPrest = llenos(car).filter(x => x.concepto === 'prestamo').reduce((a, x) => a + num(x.val), 0)
  const patrimonio = tCaja + tInv + tCar - tCxp

  const tUds = llenos(inv).reduce((a, p) => a + num(p.qty), 0)
  const revision = revisarInventario(inv)
  const revCar = revisarCartera(car)
  /** Filas con error de cada sección (para llevar a la primera al intentar cargar) */
  const errores = [
    ...[...revision.entries()].filter(([, r]) => r.errores.length).map(([i, r]) => ({ fila: inv[i], txt: 'Producto #' + (i + 1), r })),
    ...[...revCar.entries()].filter(([, r]) => r.errores.length).map(([i, r]) => ({ fila: car[i], txt: 'Cartera #' + (i + 1), r })),
  ]
  /** Plan de cuotas de una deuda: la primera vence un periodo después de la apertura */
  const planDe = (x: Deuda) => planPreview(num(x.val), Number(x.n) || 1, x.freq, primeraCuota(date, x.freq))

  /** Lleva a la fila, la resalta unos segundos y pone el cursor en el primer dato */
  const irAFila = (key: number) => {
    const el = document.getElementById('fila-' + key)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.querySelector('input')?.focus({ preventScroll: true })
    setMarcada(key)
    clearTimeout(timerMarca.current)
    timerMarca.current = setTimeout(() => setMarcada(null), 2600)
  }

  /** Lee el CSV y llena la tabla de inventario inicial (vista previa editable) */
  const subirArchivo = async (file: File | undefined) => {
    if (archivo.current) archivo.current.value = ''
    if (!file) return
    try {
      const r = importarInventario(await leerTexto(file))
      if (!r.filas.length) { toast('El archivo no tiene productos'); return }
      const aplicar = () => {
        setInv(r.filas.map(f => prod(f)))
        setImp({ ...r, archivo: file.name })
        toast(plural(r.filas.length, 'producto cargado', 'productos cargados') + ' en la vista previa · revísalos y carga los saldos')
      }
      if (llenos(inv).length) {
        ui.openModal({
          type: 'confirm', title: 'Reemplazar inventario inicial', cta: 'Reemplazar',
          message: 'Ya escribiste ' + plural(llenos(inv).length, 'producto', 'productos') + '. ¿Reemplazarlos por los ' + r.filas.length + ' del archivo?',
          onConfirm: aplicar,
        })
      } else aplicar()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo leer el archivo')
    }
  }

  /** Lee el CSV de cartera y llena la tabla de cartera inicial (vista previa editable) */
  const subirCartera = async (file: File | undefined) => {
    if (archivoCar.current) archivoCar.current.value = ''
    if (!file) return
    try {
      const r = importarCartera(await leerTexto(file))
      if (!r.filas.length) { toast('El archivo no tiene deudas de clientes'); return }
      const aplicar = () => {
        setCar(r.filas.map(f => deuda(f)))
        setImpCar({ ...r, archivo: file.name })
        toast(plural(r.filas.length, 'deuda cargada', 'deudas cargadas') + ' en la vista previa · revísalas y carga los saldos')
      }
      if (llenos(car).length) {
        ui.openModal({
          type: 'confirm', title: 'Reemplazar cartera inicial', cta: 'Reemplazar',
          message: 'Ya escribiste ' + plural(llenos(car).length, 'deuda', 'deudas') + '. ¿Reemplazarlas por las ' + r.filas.length + ' del archivo?',
          onConfirm: aplicar,
        })
      } else aplicar()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo leer el archivo')
    }
  }

  const validar = (): string | null => {
    if (errores.length) {
      const e = errores[0]
      irAFila(e.fila.key)
      return e.txt + ' (' + e.fila.name + '): ' + e.r.errores.join(', ')
        + (errores.length > 1 ? ' · y ' + plural(errores.length - 1, 'fila más', 'filas más') + ' en rojo' : '')
    }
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
      inventario: llenos(inv).map(p => ({
        name: p.name, qty: num(p.qty), cost: num(p.cost), price: num(p.price), priceCredit: num(p.priceCredit),
        code: p.code.trim().toUpperCase(), cat: p.cat.trim(), size: p.size.trim(), min: p.min.trim() ? num(p.min) : undefined,
      })),
      cartera: llenos(car).map(x => {
        const c = data.clientes.find(y => norm(y.name.trim()) === norm(x.name.trim()))
        return { clientId: c?.id ?? null, client: x.name, phone: c?.phone ?? '', val: num(x.val), concepto: x.concepto, plan: { freq: x.freq, cuotas: planDe(x) } }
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
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input ref={archivo} type="file" accept=".csv,text/csv" className="hidden" onChange={e => void subirArchivo(e.target.files?.[0])} />
        <Button size="sm" variant="dark" disabled={!editar} onClick={() => archivo.current?.click()}><IconDownload size={14} className="rotate-180" />Subir archivo CSV</Button>
        <Button size="sm" variant="ghost" onClick={() => downloadFile('plantilla-inventario-inicial.csv', PLANTILLA_INVENTARIO)}><IconDownload size={14} />Plantilla</Button>
        <span className="text-[12px] text-taupe">
          Columnas: Código, Nombre, Categoría, Talla, Stock, Stock mínimo, Costo unitario, Precio contado, Precio crédito. En Excel: Archivo → Guardar como → CSV.
        </span>
      </div>
      {imp && (
        <Box className="mb-3">
          <div className="flex flex-col gap-1.5 text-[13px]">
            <span><b>{imp.archivo}</b>: {plural(imp.leidas, 'fila leída', 'filas leídas')} → {plural(imp.filas.length, 'producto', 'productos')}. Revisa la tabla, puedes editar cualquier dato antes de cargar.</span>
            {imp.ajustes.length > 0 && (
              <details>
                <summary className="cursor-pointer font-medium">{plural(imp.ajustes.length, 'ajuste automático', 'ajustes automáticos')} (nombres y códigos repetidos)</summary>
                <ul className="mt-1 list-disc pl-5 text-taupe">{imp.ajustes.map(a => <li key={a}>{a}</li>)}</ul>
              </details>
            )}
          </div>
        </Box>
      )}
      <RevisionLista revision={revision} filas={inv} onIr={irAFila} />
      <div className="flex flex-col gap-2">
        {inv.map((p, i) => {
          const set = (c: Partial<FilaInventario>) => setInv(l => l.map(y => (y.key === p.key ? { ...y, ...c } : y)))
          const rv = revision.get(i)
          const st = estiloFila(rv, marcada === p.key)
          return (
            <div key={p.key} id={'fila-' + p.key} className={st.tarjeta}>
              <EncabezadoFila i={i} linea={p.linea} r={rv} chip={st.chip} />
            <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-4 xl:grid-cols-[90px_minmax(0,2fr)_minmax(0,1fr)_64px_64px_64px_repeat(3,minmax(0,1fr))_44px]">
              <Field label="Código"><Input value={p.code} placeholder="Auto" onChange={e => set({ code: e.target.value })} /></Field>
              <Field className="sm:col-span-3 xl:col-span-1" label="Producto"><Input value={p.name} placeholder="Nombre" onChange={e => set({ name: e.target.value })} /></Field>
              <Field label="Categoría"><Input value={p.cat} onChange={e => set({ cat: e.target.value })} /></Field>
              <Field label="Talla"><Input value={p.size} onChange={e => set({ size: e.target.value })} /></Field>
              <Field label="Cantidad"><Input type="number" min={1} inputMode="numeric" value={p.qty} onChange={e => set({ qty: e.target.value })} /></Field>
              <Field label="Mínimo"><Input type="number" min={0} inputMode="numeric" value={p.min} onChange={e => set({ min: e.target.value })} /></Field>
              <Field label="Costo"><MoneyInput value={p.cost} onChange={v => set({ cost: v })} /></Field>
              <Field label="Precio contado"><MoneyInput value={p.price} onChange={v => set({ price: v })} /></Field>
              <Field label="Precio crédito"><MoneyInput value={p.priceCredit} onChange={v => set({ priceCredit: v })} /></Field>
              <Button size="icon" variant="ghost" aria-label={'Quitar producto ' + (i + 1)} onClick={() => setInv(l => (l.length > 1 ? l.filter(y => y.key !== p.key) : [prod()]))}><IconX size={15} /></Button>
            </div>
            </div>
          )
        })}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={() => setInv(l => [...l, prod()])}><IconPlus size={14} />Agregar producto</Button>
          {llenos(inv).length > 0 && (
            <span className="text-[13px] text-taupe">{plural(llenos(inv).length, 'producto', 'productos')} · {plural(tUds, 'unidad', 'unidades')} · {cop(tInv)} a costo</span>
          )}
        </div>
      </div>

      <datalist id="dl-ap-clientes">{data.clientes.map(c => <option key={c.id} value={c.name} />)}</datalist>
      <datalist id="dl-ap-proveedores">{data.suppliers.map(s => <option key={s.id} value={s.name} />)}</datalist>
      <SubTitle>3 · Cartera inicial (lo que deben los clientes por mercancía o préstamos)</SubTitle>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input ref={archivoCar} type="file" accept=".csv,text/csv" className="hidden" onChange={e => void subirCartera(e.target.files?.[0])} />
        <Button size="sm" variant="dark" disabled={!editar} onClick={() => archivoCar.current?.click()}><IconDownload size={14} className="rotate-180" />Subir archivo CSV</Button>
        <Button size="sm" variant="ghost" onClick={() => downloadFile('plantilla-cartera-inicial.csv', PLANTILLA_CARTERA)}><IconDownload size={14} />Plantilla</Button>
        <span className="text-[12px] text-taupe">
          Columnas: Cliente, Concepto (mercancía o préstamo), Saldo inicial, Frecuencia de pago (semanal, quincenal o mensual), N cuotas. La primera cuota vence un periodo después de la fecha de apertura.
        </span>
      </div>
      {impCar && (
        <Box className="mb-3">
          <div className="flex flex-col gap-1.5 text-[13px]">
            <span><b>{impCar.archivo}</b>: {plural(impCar.leidas, 'deuda leída', 'deudas leídas')}. Revisa la tabla, puedes editar cualquier dato antes de cargar.</span>
            {impCar.ajustes.length > 0 && (
              <details open>
                <summary className="cursor-pointer font-medium">{plural(impCar.ajustes.length, 'ajuste automático', 'ajustes automáticos')}</summary>
                <ul className="mt-1 list-disc pl-5 text-taupe">{impCar.ajustes.map(a => <li key={a}>{a}</li>)}</ul>
              </details>
            )}
          </div>
        </Box>
      )}
      <RevisionLista revision={revCar} filas={car} onIr={irAFila} />
      <div className="flex flex-col gap-2">
        {car.map((x, i) => {
          const set = (c: Partial<FilaCartera>) => setCar(l => l.map(y => (y.key === x.key ? { ...y, ...c } : y)))
          const rv = revCar.get(i)
          const st = estiloFila(rv, marcada === x.key)
          const plan = x.name.trim() && !rv?.errores.length && num(x.val) > 0 ? planDe(x) : []
          const ult = plan[plan.length - 1]
          return (
            <div key={x.key} id={'fila-' + x.key} className={st.tarjeta}>
              <EncabezadoFila i={i} linea={x.linea} r={rv} chip={st.chip} />
              <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,2fr)_130px_150px_140px_90px_44px]">
                <Field className="col-span-2 sm:col-span-1" label="Cliente"><Input list="dl-ap-clientes" value={x.name} placeholder="Nombre del cliente" onChange={e => set({ name: e.target.value })} /></Field>
                <Field className="col-span-2 sm:col-span-1" label="Concepto"><Select value={x.concepto} options={CONCEPTOS} onChange={e => set({ concepto: e.target.value as ConceptoCartera })} /></Field>
                <Field label="Saldo inicial"><MoneyInput value={x.val} onChange={v => set({ val: v })} /></Field>
                <Field label="Frecuencia de pago"><Select value={x.freq} options={FREQ_OPC} onChange={e => set({ freq: e.target.value as Freq })} /></Field>
                <Field label="N° cuotas"><Input type="number" min={1} max={MAX_CUOTAS} inputMode="numeric" value={x.n} onChange={e => set({ n: e.target.value })} /></Field>
                <Button size="icon" variant="ghost" aria-label={'Quitar deuda ' + (i + 1)} onClick={() => setCar(l => (l.length > 1 ? l.filter(y => y.key !== x.key) : [deuda()]))}><IconX size={15} /></Button>
              </div>
              {plan.length > 0 && (
                <div className="mt-2 text-[12px] text-taupe">
                  {plan.length === 1
                    ? 'Una cuota de ' + cop(plan[0].amount) + ' que vence el ' + fd(plan[0].due)
                    : plan.length + ' cuotas ' + FREQ_PLURAL[x.freq] + ' de ' + cop(plan[0].amount)
                      + (ult.amount !== plan[0].amount ? ' (la última de ' + cop(ult.amount) + ')' : '')
                      + ' · del ' + fd(plan[0].due) + ' al ' + fd(ult.due)}
                </div>
              )}
            </div>
          )
        })}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={() => setCar(l => [...l, deuda()])}><IconPlus size={14} />Agregar deuda</Button>
          {llenos(car).length > 0 && (
            <span className="text-[13px] text-taupe">{plural(llenos(car).length, 'deuda', 'deudas')} · {cop(tCar)} · mercancía {cop(tCar - tPrest)} · préstamos {cop(tPrest)}</span>
          )}
        </div>
      </div>
      <SubTitle>4 · Cuentas por pagar iniciales (lo que se les debe a proveedores)</SubTitle>
      {terceros('Proveedor', cxp, setCxp, 'dl-ap-proveedores', 'Nombre del proveedor')}

      <SubTitle>Resumen</SubTitle>
      <Card className="max-w-xl px-4 py-1">
        <Row label="Caja + Nequi + Bancolombia" value={cop(tCaja)} />
        <Row label="Inventario (cantidad × costo)" value={cop(tInv)} />
        <Row label="Cartera de clientes · mercancía" value={cop(tCar - tPrest)} />
        <Row label="Préstamos por recuperar" value={cop(tPrest)} />
        <Row label="Total activos" value={cop(tCaja + tInv + tCar)} />
        <Row label="Cuentas por pagar (pasivos)" value={'− ' + cop(tCxp)} />
        <Row strong label="Patrimonio inicial" value={cop(patrimonio)} />
      </Card>
      {/* Barra fija: el botón de carga siempre visible, aunque la lista de productos sea larga */}
      <div className="sticky bottom-[62px] z-20 -mx-4 mt-4 border-t border-linen bg-paper/95 px-4 py-3 pr-28 backdrop-blur md:bottom-0 md:-mx-6 md:px-6 md:pr-28 lg:-mx-8 lg:px-8 xl:pr-8">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button variant="dark" size="lg" disabled={!editar || sync.saving} onClick={cargar}>
            {sync.saving ? 'Guardando en la base de datos…' : 'Cargar saldos iniciales a la base de datos'}
          </Button>
          <span className="text-[13px] text-taupe">
            {!editar
              ? <span className="text-bad">Tu usuario no tiene permiso de Configuración para cargarlos.</span>
              : errores.length
                ? <span className="text-bad">Corrige {plural(errores.length, 'fila en rojo', 'filas en rojo')} antes de cargar.</span>
                : <>{plural(llenos(inv).length, 'producto', 'productos')} · patrimonio inicial <b className="text-ink">{cop(patrimonio)}</b></>}
          </span>
        </div>
      </div>
    </>
  )
}
