import { useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { useSession } from '../../../store/SessionStore'
import { useUI } from '../../../store/UIStore'
import { Button } from '../../../components/ui/Button'
import { Card, Row, SubTitle } from '../../../components/ui/Display'
import { Field, Input } from '../../../components/ui/Field'
import { MoneyInput } from '../../../components/ui/MoneyInput'
import { IconEdit } from '../../../components/ui/Icons'
import { cop, num } from '../../../../shared/lib/format'

/**
 * Dinero inicial de cada cuenta, después de cargar los saldos iniciales.
 * Solo el administrador puede corregirlo (con motivo); el patrimonio inicial se ajusta en la misma diferencia.
 */
export function DineroInicial() {
  const { data, run, toast, sync } = useApp()
  const { sesion } = useSession()
  const ui = useUI()
  const esAdmin = !!sesion?.rol.esAdmin
  const [editando, setEditando] = useState(false)
  const [vals, setVals] = useState<Record<string, string>>({})
  const [motivo, setMotivo] = useState('')

  const cuentas = data.cuentas
  const total = cuentas.reduce((a, c) => a + c.saldoInicial, 0)

  const abrir = () => {
    setVals(Object.fromEntries(cuentas.map(c => [c.nombre, String(c.saldoInicial || '')])))
    setMotivo('')
    setEditando(true)
  }

  const guardar = () => {
    const cambios = cuentas
      .map(c => ({ cuenta: c.nombre, antes: c.saldoInicial, val: num(vals[c.nombre]) }))
      .filter(c => c.val !== c.antes)
    if (!cambios.length) { toast('No cambiaste ningún saldo'); return }
    if (!motivo.trim()) { toast('Escribe el motivo del cambio'); return }
    const delta = cambios.reduce((a, c) => a + c.val - c.antes, 0)
    const patrimonio = (data.apertura?.patrimonio ?? 0) + delta
    ui.openModal({
      type: 'confirm', title: 'Cambiar saldos iniciales', cta: 'Guardar cambios',
      message: cambios.map(c => c.cuenta + ': ' + cop(c.antes) + ' → ' + cop(c.val)).join(' · ')
        + '. El patrimonio inicial queda en ' + cop(patrimonio) + ' (' + (delta >= 0 ? '+' : '−') + cop(Math.abs(delta)) + '). El cambio queda registrado con tu usuario.',
      onConfirm: () => {
        void run(r => r.contable.ajustarSaldosIniciales(cambios.map(({ cuenta, val }) => ({ cuenta, val })), motivo),
          v => 'Saldos iniciales corregidos · patrimonio inicial ' + cop(v.patrimonio))
          .then(ok => { if (ok) setEditando(false) })
      },
    })
  }

  return (
    <>
      <SubTitle>Dinero inicial en cada cuenta</SubTitle>
      {!editando ? (
        <div className="flex flex-col gap-3">
          <Card className="max-w-xl px-4 py-1">
            {cuentas.map(c => <Row key={c.id} label={c.nombre} value={cop(c.saldoInicial)} />)}
            <Row strong label="Total" value={cop(total)} />
          </Card>
          {esAdmin
            ? <Button size="sm" className="self-start" onClick={abrir}><IconEdit size={14} />Cambiar saldos iniciales</Button>
            : <span className="text-[12px] text-taupe">Solo el administrador puede cambiar estos saldos.</span>}
        </div>
      ) : (
        <Card className="flex max-w-xl flex-col gap-3 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {cuentas.map(c => (
              <Field key={c.id} label={c.nombre}>
                <MoneyInput value={vals[c.nombre] ?? ''} onChange={v => setVals(x => ({ ...x, [c.nombre]: v }))} />
              </Field>
            ))}
          </div>
          <Field label="Motivo del cambio">
            <Input value={motivo} placeholder="Ej.: la caja se contó mal el día de apertura" onChange={e => setMotivo(e.target.value)} />
          </Field>
          <span className="text-[12px] text-taupe">
            Se corrige el saldo inicial en el libro de caja y el patrimonio inicial cambia en la misma diferencia.
            No se permite si la cuenta quedaría en negativo por los movimientos que ya tiene.
          </span>
          <div className="flex gap-2">
            <Button variant="dark" disabled={sync.saving} onClick={guardar}>Guardar cambios</Button>
            <Button variant="ghost" onClick={() => setEditando(false)}>Cancelar</Button>
          </div>
        </Card>
      )}
    </>
  )
}
