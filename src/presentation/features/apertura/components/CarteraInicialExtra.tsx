import { useMemo, useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { useSession } from '../../../store/SessionStore'
import { useUI } from '../../../store/UIStore'
import { Button } from '../../../components/ui/Button'
import { Card, SubTitle } from '../../../components/ui/Display'
import { Field, Input, Select } from '../../../components/ui/Field'
import { MoneyInput } from '../../../components/ui/MoneyInput'
import { Combobox, type ComboOption } from '../../../components/ui/Combobox'
import { IconPlus, IconX } from '../../../components/ui/Icons'
import { fd } from '../../../../shared/lib/dates'
import { cop, norm, num, plural } from '../../../../shared/lib/format'
import { planPreview } from '../../../../domain/rules/finance'
import type { Freq } from '../../../../domain/entities'
import { CONCEPTOS, FRECUENCIAS, MAX_CUOTAS, primeraCuota, revisarCartera, type ConceptoCartera, type FilaCartera } from '../services/importarCartera'

interface Deuda extends FilaCartera { key: number }
let k = 0
const deuda = (): Deuda => ({ key: ++k, name: '', concepto: 'mercancia', val: '', freq: 'mensual', n: '1' })
const FREQ_OPC = FRECUENCIAS.map(f => ({ value: f, label: f.charAt(0).toUpperCase() + f.slice(1) }))

/**
 * Después de la apertura: el administrador agrega deudas de clientes que faltaron en la cartera inicial.
 * Quedan con la fecha de apertura y el patrimonio inicial sube en el mismo valor.
 */
export function CarteraInicialExtra() {
  const { data, run, toast, sync } = useApp()
  const { sesion } = useSession()
  const ui = useUI()
  const esAdmin = !!sesion?.rol.esAdmin
  const fecha = data.apertura?.fecha ?? ''
  const [abierto, setAbierto] = useState(false)
  const [car, setCar] = useState<Deuda[]>(() => [deuda()])
  const [motivo, setMotivo] = useState('')

  const optClientes = useMemo<ComboOption[]>(() => data.clientes
    .map(c => ({ value: c.name, hint: c.phone, search: c.name + ' ' + (c.phone ?? '') }))
    .sort((a, b) => a.value.localeCompare(b.value, 'es')), [data.clientes])

  const llenas = car.filter(x => x.name.trim())
  const rev = revisarCartera(car)
  const total = llenas.reduce((a, x) => a + num(x.val), 0)
  const planDe = (x: Deuda) => planPreview(num(x.val), Number(x.n) || 1, x.freq, primeraCuota(fecha, x.freq))

  const guardar = () => {
    if (!llenas.length) return toast('Escribe al menos un cliente')
    const conError = [...rev.entries()].find(([, r]) => r.errores.length)
    if (conError) return toast('Deuda #' + (conError[0] + 1) + ' (' + car[conError[0]].name + '): ' + conError[1].errores.join(', '))
    if (!motivo.trim()) return toast('Escribe el motivo')
    const cartera = llenas.map(x => {
      const c = data.clientes.find(y => norm(y.name.trim()) === norm(x.name.trim()))
      return { clientId: c?.id ?? null, client: x.name, phone: c?.phone ?? '', val: num(x.val), concepto: x.concepto, plan: { freq: x.freq, cuotas: planDe(x) } }
    })
    const patrimonio = (data.apertura?.patrimonio ?? 0) + total
    ui.openModal({
      type: 'confirm', title: 'Agregar cartera inicial', cta: 'Agregar',
      message: llenas.map(x => x.name.trim() + ': ' + cop(num(x.val))).join(' · ')
        + '. Quedan como saldo inicial del ' + fd(fecha) + ' y el patrimonio inicial sube a ' + cop(patrimonio) + ' (+' + cop(total) + '). El cambio queda registrado con tu usuario.',
      onConfirm: () => {
        void run(r => r.contable.agregarCarteraInicial(cartera, motivo),
          v => plural(v.agregadas, 'deuda agregada', 'deudas agregadas') + ' a la cartera inicial · patrimonio inicial ' + cop(v.patrimonio))
          .then(ok => { if (ok) { setAbierto(false); setCar([deuda()]); setMotivo('') } })
      },
    })
  }

  return (
    <>
      <SubTitle>Cartera inicial que faltó</SubTitle>
      {!abierto ? (
        esAdmin
          ? <Button size="sm" className="self-start" onClick={() => setAbierto(true)}><IconPlus size={14} />Agregar deudas de clientes</Button>
          : <span className="text-[12px] text-taupe">Solo el administrador puede agregar cartera inicial que faltó.</span>
      ) : (
        <Card className="flex flex-col gap-3 p-4">
          {car.map((x, i) => {
            const set = (c: Partial<FilaCartera>) => setCar(l => l.map(y => (y.key === x.key ? { ...y, ...c } : y)))
            const r = rev.get(i)
            const plan = x.name.trim() && !r?.errores.length && num(x.val) > 0 ? planDe(x) : []
            const ult = plan[plan.length - 1]
            return (
              <div key={x.key} className="flex flex-col gap-1.5 border-b border-line pb-3 last:border-b-0 last:pb-0">
                <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,2fr)_130px_150px_140px_90px_44px]">
                  <Field className="col-span-2 sm:col-span-1" label="Cliente">
                    <Combobox options={optClientes} value={x.name} placeholder="Buscar o escribir uno nuevo" onChange={v => set({ name: v })} />
                  </Field>
                  <Field className="col-span-2 sm:col-span-1" label="Concepto"><Select value={x.concepto} options={CONCEPTOS} onChange={e => set({ concepto: e.target.value as ConceptoCartera })} /></Field>
                  <Field label="Saldo inicial"><MoneyInput value={x.val} onChange={v => set({ val: v })} /></Field>
                  <Field label="Frecuencia de pago"><Select value={x.freq} options={FREQ_OPC} onChange={e => set({ freq: e.target.value as Freq })} /></Field>
                  <Field label="N° cuotas"><Input type="number" min={1} max={MAX_CUOTAS} inputMode="numeric" value={x.n} onChange={e => set({ n: e.target.value })} /></Field>
                  <Button size="icon" variant="ghost" aria-label={'Quitar deuda ' + (i + 1)} onClick={() => setCar(l => (l.length > 1 ? l.filter(y => y.key !== x.key) : [deuda()]))}><IconX size={15} /></Button>
                </div>
                {r?.errores.length ? <span className="text-[12px] text-bad">{r.errores.join(' · ')}</span> : null}
                {r?.avisos.length ? <span className="text-[12px] text-warn">{r.avisos.join(' · ')}</span> : null}
                {plan.length > 0 && (
                  <span className="text-[12px] text-taupe">
                    {plan.length === 1
                      ? 'Una cuota de ' + cop(plan[0].amount) + ' que vence el ' + fd(plan[0].due)
                      : plan.length + ' cuotas de ' + cop(plan[0].amount) + (ult.amount !== plan[0].amount ? ' (la última de ' + cop(ult.amount) + ')' : '')
                        + ' · del ' + fd(plan[0].due) + ' al ' + fd(ult.due)}
                  </span>
                )}
              </div>
            )
          })}
          <Button size="sm" className="self-start" onClick={() => setCar(l => [...l, deuda()])}><IconPlus size={14} />Otra deuda</Button>
          <Field label="Motivo">
            <Input value={motivo} placeholder="Ej.: faltaron en la carga de saldos iniciales" onChange={e => setMotivo(e.target.value)} />
          </Field>
          <span className="text-[12px] text-taupe">
            Las deudas quedan con la fecha de apertura ({fd(fecha)}) y la primera cuota vence un periodo después.
            El patrimonio inicial sube en {cop(total)}. Si una cuota ya pasó, aparecerá como vencida en Cartera.
          </span>
          <div className="flex gap-2">
            <Button variant="dark" disabled={sync.saving} onClick={guardar}>{sync.saving ? 'Guardando…' : 'Agregar a la cartera inicial'}</Button>
            <Button variant="ghost" onClick={() => setAbierto(false)}>Cancelar</Button>
          </div>
        </Card>
      )}
    </>
  )
}
