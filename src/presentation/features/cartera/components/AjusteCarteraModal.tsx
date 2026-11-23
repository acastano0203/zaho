import { useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { useUI } from '../../../store/UIStore'
import { Modal, ModalActions } from '../../../components/ui/Modal'
import { Button } from '../../../components/ui/Button'
import { Box, Card, Row } from '../../../components/ui/Display'
import { Field, Input, Label } from '../../../components/ui/Field'
import { MoneyInput } from '../../../components/ui/MoneyInput'
import { Segmented } from '../../../components/ui/Segmented'
import { today } from '../../../../shared/lib/dates'
import { cop, num } from '../../../../shared/lib/format'
import { useCarteraActions } from '../hooks/useCartera'

type Motivo = 'descuento' | 'incobrable'

/**
 * Bajar la deuda de un cliente sin que entre dinero: descuento o deuda incobrable.
 * Queda como gasto en el estado de resultados, así el patrimonio sigue cuadrando.
 */
export function AjusteCarteraModal({ cid }: { cid: string }) {
  const { carRows, toast, sync } = useApp()
  const ui = useUI()
  const { ajuste } = useCarteraActions()
  const r = carRows.find(x => x.c.id === cid)
  const [motivo, setMotivo] = useState<Motivo>('descuento')
  const [val, setVal] = useState('')
  const [date, setDate] = useState(today())
  const [note, setNote] = useState('')
  if (!r) return null
  const v = num(val)

  const submit = async () => {
    if (v <= 0) return toast('Escribe el valor')
    if (v > r.saldo) return toast('El valor supera el saldo de la cuenta (' + cop(r.saldo) + ')')
    if (await ajuste(cid, v, motivo, date, note.trim())) ui.closeModal()
  }

  return (
    <Modal kicker={r.c.client} title="Descuento o deuda incobrable" onClose={ui.closeModal}>
      <Segmented full label="Motivo" value={motivo} onChange={setMotivo}
        options={[{ value: 'descuento', label: 'Descuento al cliente' }, { value: 'incobrable', label: 'Deuda incobrable' }]} />
      <span className="text-[13px] text-taupe">
        {motivo === 'descuento'
          ? 'Le rebajas parte de la deuda al cliente (por ejemplo, por pronto pago o por un reclamo).'
          : 'La deuda (o una parte) no se va a poder cobrar y se da por perdida.'}
      </span>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label="Valor"><MoneyInput value={val} onChange={setVal} /></Field>
        <Field label="Fecha"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
      </div>
      <Field label="Motivo o nota (opcional)"><Input value={note} onChange={e => setNote(e.target.value)} /></Field>
      <Card className="px-4 py-1">
        <Row label="Saldo actual" value={cop(r.saldo)} />
        <Row label={motivo === 'descuento' ? 'Descuento' : 'Incobrable'} value={'− ' + cop(Math.min(v, r.saldo))} />
        <Row strong label="Saldo después" value={cop(Math.max(r.saldo - v, 0))} />
      </Card>
      <Box>
        <Label>Cómo queda en las cuentas</Label>
        <span className="text-[13px] text-ink">
          No entra ni sale dinero. La cartera baja {cop(v)} y el mismo valor aparece como gasto
          (<b>{motivo === 'descuento' ? 'Descuentos a clientes' : 'Cartera incobrable'}</b>) en el estado de resultados.
        </span>
      </Box>
      <ModalActions>
        <Button onClick={ui.closeModal}>Cancelar</Button>
        <Button variant="dark" onClick={() => void submit()} disabled={sync.saving}>Registrar</Button>
      </ModalActions>
    </Modal>
  )
}
