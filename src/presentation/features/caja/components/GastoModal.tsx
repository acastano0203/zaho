import { useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { useSession } from '../../../store/SessionStore'
import { Modal, ModalActions } from '../../../components/ui/Modal'
import { Button } from '../../../components/ui/Button'
import { Chips } from '../../../components/ui/Chip'
import { Field, Input, Label } from '../../../components/ui/Field'
import { MoneyInput } from '../../../components/ui/MoneyInput'
import { IconPlus } from '../../../components/ui/Icons'
import { METODOS } from '../../../../shared/lib/constants'
import { today } from '../../../../shared/lib/dates'
import { cop, norm, num } from '../../../../shared/lib/format'
import { useRemote } from '../../contable/hooks/useRemote'

/** Gasto: concepto (lista editable), valor, fecha y medio de pago. Sale el dinero de la cuenta. */
export function GastoModal({ onClose }: { onClose: () => void }) {
  const { run, toast, sync } = useApp()
  const { can } = useSession()
  const [ver, setVer] = useState(0)
  const conceptos = useRemote(r => r.contable.conceptosGasto(), [ver])
  const [concepto, setConcepto] = useState('')
  const [nuevo, setNuevo] = useState('')
  const [val, setVal] = useState('')
  const [date, setDate] = useState(today())
  const [cuenta, setCuenta] = useState('Caja')
  const [desc, setDesc] = useState('')
  const lista = conceptos.value ?? []
  const elegido = lista.find(c => c.id === concepto)

  const agregar = async () => {
    const n = nuevo.trim()
    if (!n) return
    if (lista.some(c => norm(c.nombre) === norm(n))) { toast('Ese concepto ya existe'); return }
    if (await run(r => r.contable.crearConcepto(n), 'Concepto ' + n + ' agregado')) { setNuevo(''); setVer(v => v + 1) }
  }

  const submit = async () => {
    if (!elegido) return toast('Elige el concepto del gasto')
    if (num(val) <= 0) return toast('Escribe el valor del gasto')
    const ok = await run(r => r.contable.registrarGasto({ conceptoId: elegido.id, val: num(val), cuenta, date, desc: desc.trim() }),
      'Gasto de ' + cop(num(val)) + ' · ' + elegido.nombre + ' · salió de ' + cuenta)
    if (ok) onClose()
  }

  return (
    <Modal kicker="Caja" title="Registrar gasto" onClose={onClose}>
      <div className="flex flex-col gap-1.5">
        <Label>Concepto</Label>
        {conceptos.loading && !lista.length ? <span className="text-[13px] text-taupe">Cargando…</span>
          : <Chips value={concepto} onChange={setConcepto} options={lista.map(c => ({ value: c.id, label: c.nombre }))} />}
        {can('caja.crear') && (
          <div className="mt-1 flex gap-2">
            <Input value={nuevo} placeholder="Nuevo concepto (ej. Publicidad)" onChange={e => setNuevo(e.target.value)} aria-label="Nuevo concepto"
              onKeyDown={e => { if (e.key === 'Enter') void agregar() }} />
            <Button size="sm" onClick={() => void agregar()} disabled={!nuevo.trim()}><IconPlus size={14} />Agregar</Button>
          </div>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label="Valor"><MoneyInput value={val} onChange={setVal} /></Field>
        <Field label="Fecha"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>Medio de pago · el dinero sale de</Label>
        <Chips value={cuenta} onChange={setCuenta} options={METODOS.map(m => ({ value: m, label: m }))} />
      </div>
      <Field label="Detalle (opcional)"><Input value={desc} onChange={e => setDesc(e.target.value)} placeholder={elegido ? elegido.nombre + ' de…' : ''} /></Field>
      <ModalActions>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="dark" onClick={() => void submit()} disabled={sync.saving}>Registrar gasto</Button>
      </ModalActions>
    </Modal>
  )
}
