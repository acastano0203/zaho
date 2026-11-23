import { useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { Modal, ModalActions } from '../../../components/ui/Modal'
import { Button } from '../../../components/ui/Button'
import { Chips } from '../../../components/ui/Chip'
import { Card, Row } from '../../../components/ui/Display'
import { Field, Input, Label } from '../../../components/ui/Field'
import { MoneyInput } from '../../../components/ui/MoneyInput'
import { METODOS } from '../../../../shared/lib/constants'
import { fd, today } from '../../../../shared/lib/dates'
import { cop, num } from '../../../../shared/lib/format'
import type { CuentaPagar } from '../../../../domain/entities/contable'

/** Abono o pago total a una cuenta por pagar: baja la deuda y sale el dinero del medio de pago */
export function PagoProveedorModal({ cuenta: c, onClose }: { cuenta: CuentaPagar; onClose: () => void }) {
  const { run, toast, sync } = useApp()
  const [val, setVal] = useState(String(c.saldo))
  const [cuenta, setCuenta] = useState('Bancolombia')
  const [date, setDate] = useState(today())
  const [note, setNote] = useState('')

  const submit = async () => {
    const v = num(val)
    if (v <= 0) return toast('Escribe el valor del pago')
    if (v > c.saldo) return toast('El pago supera el saldo de la deuda (' + cop(c.saldo) + ')')
    const ok = await run(r => r.contable.pagarProveedor(c.id, v, cuenta, date, note),
      'Pago de ' + cop(v) + ' a ' + c.supplier + (v === c.saldo ? ' · deuda saldada' : ' · queda ' + cop(c.saldo - v)))
    if (ok) onClose()
  }

  return (
    <Modal kicker={c.supplier} title={'Pagar ' + (c.invoice ? 'factura ' + c.invoice : c.concepto)} onClose={onClose}>
      <Card className="px-4 py-1">
        <Row label="Valor de la deuda" value={cop(c.total)} />
        <Row label="Pagado" value={cop(c.paid)} />
        <Row strong label="Saldo pendiente" value={cop(c.saldo)} />
      </Card>
      {c.pagos.length > 0 && (
        <div className="flex flex-col gap-1">
          <Label>Pagos anteriores</Label>
          {c.pagos.map(p => <span key={p.id} className="text-[13px] text-taupe tabular">{fd(p.date)} · {cop(p.val)} · {p.cuenta}{p.note ? ' · ' + p.note : ''}</span>)}
        </div>
      )}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label="Valor a pagar"><MoneyInput value={val} onChange={setVal} /></Field>
        <Field label="Fecha"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>Medio de pago · el dinero sale de</Label>
        <Chips value={cuenta} onChange={setCuenta} options={METODOS.map(m => ({ value: m, label: m }))} />
      </div>
      <Field label="Nota (opcional)"><Input value={note} onChange={e => setNote(e.target.value)} /></Field>
      <ModalActions>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="dark" onClick={() => void submit()} disabled={sync.saving}>{num(val) >= c.saldo ? 'Pagar todo' : 'Registrar abono'}</Button>
      </ModalActions>
    </Modal>
  )
}
