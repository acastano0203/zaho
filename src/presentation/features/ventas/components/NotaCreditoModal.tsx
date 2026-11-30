import { useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { useUI } from '../../../store/UIStore'
import { Modal, ModalActions } from '../../../components/ui/Modal'
import { Button } from '../../../components/ui/Button'
import { Chips } from '../../../components/ui/Chip'
import { Box, Card, Row } from '../../../components/ui/Display'
import { Field, Input, Label } from '../../../components/ui/Field'
import { MoneyInput } from '../../../components/ui/MoneyInput'
import { METODOS } from '../../../../shared/lib/constants'
import { today } from '../../../../shared/lib/dates'
import { cop, num } from '../../../../shared/lib/format'
import { lineCredited, saleNet } from '../../../../domain/rules/finance'
import type { CreditNoteResult } from '../../../../application/ports/repositories'

interface Linea { qty: string; val: string; manual: boolean }

/**
 * Nota crédito: corrige una venta ya registrada sin modificarla.
 * Por cada producto: unidades que devuelve el cliente y/o valor que se le rebaja.
 * Contado: se le devuelve el dinero. Crédito: baja la deuda (y si ya pagó de más, se le devuelve el excedente).
 */
export function NotaCreditoModal({ id }: { id: string }) {
  const { data, carRows, run, toast, sync } = useApp()
  const ui = useUI()
  const s = data.sales.find(x => x.id === id)
  const [date, setDate] = useState(today())
  const [motivo, setMotivo] = useState('')
  const [cuenta, setCuenta] = useState(s?.met && METODOS.includes(s.met) ? s.met : 'Caja')
  const [lineas, setLineas] = useState<Record<string, Linea>>({})
  const [hecha, setHecha] = useState<CreditNoteResult | null>(null)
  if (!s) return null

  const r = carRows.find(x => x.c.saleId === s.id)
  const credito = s.pay === 'credito'
  const filas = s.items.map(i => {
    const prev = lineCredited(s, i.lineId)
    const l = lineas[i.lineId ?? i.pid] ?? { qty: '', val: '', manual: false }
    return {
      i, l, key: i.lineId ?? i.pid, name: data.products.find(p => p.id === i.pid)?.name ?? '—',
      quedanQty: i.qty - prev.qty, quedanVal: i.qty * i.price - prev.val,
    }
  })
  const setLinea = (key: string, patch: Partial<Linea>) => setLineas(ls => ({ ...ls, [key]: { ...(ls[key] ?? { qty: '', val: '', manual: false }), ...patch } }))
  /** Al cambiar las unidades, el valor se calcula solo (precio de la venta) mientras no se haya escrito a mano */
  const setQty = (f: (typeof filas)[number], qty: string) => {
    const q = Math.max(0, Math.min(num(qty), f.quedanQty))
    setLinea(f.key, f.l.manual ? { qty } : { qty, val: q ? String(Math.min(q * f.i.price, f.quedanVal)) : '' })
  }

  const total = filas.reduce((a, f) => a + num(f.l.val), 0)
  const devueltas = filas.reduce((a, f) => a + num(f.l.qty), 0)
  const saldo = credito ? Math.max(r?.saldo ?? 0, 0) : 0
  const rebaja = Math.min(total, saldo)
  const reembolso = total - rebaja

  const submit = async () => {
    if (!motivo.trim()) return toast('Escribe el motivo de la nota crédito')
    if (date < s.date) return toast('La fecha no puede ser anterior a la venta')
    for (const f of filas) {
      if (num(f.l.qty) > f.quedanQty) return toast('De ' + f.name + ' solo quedan ' + f.quedanQty + ' unidades por devolver')
      if (num(f.l.val) > f.quedanVal) return toast('El valor de ' + f.name + ' supera lo que queda por acreditar (' + cop(f.quedanVal) + ')')
    }
    if (total <= 0 && devueltas <= 0) return toast('Escribe las unidades devueltas o el valor a rebajar')
    let res: CreditNoteResult | null = null
    const ok = await run(rp => rp.sales.creditNote({
      saleId: s.id, date, motivo, cuenta,
      lines: filas.map(f => ({ lineId: f.i.lineId ?? '', qty: num(f.l.qty), val: num(f.l.val) })),
    }), v => { res = v; return 'Nota crédito ' + v.codigo + ' registrada · ' + cop(v.total) })
    if (ok) setHecha(res)
  }

  if (hecha) return (
    <Modal kicker={'Venta ' + s.id + ' · ' + (s.client || 'Cliente mostrador')} title={'Nota crédito ' + hecha.codigo} onClose={ui.closeModal}>
      <Card className="px-4 py-1">
        <Row strong label="Valor de la nota" value={cop(hecha.total)} />
        {hecha.rebaja > 0 && <Row label="Bajó la deuda en Cartera" value={cop(hecha.rebaja)} />}
        {hecha.reembolso > 0 && <Row label={'Dinero devuelto al cliente (' + cuenta + ')'} value={cop(hecha.reembolso)} />}
      </Card>
      <span className="text-[13px] text-taupe">¿El cliente se lleva otro producto a cambio? Registra una venta nueva.</span>
      <ModalActions>
        <Button onClick={ui.closeModal}>Cerrar</Button>
        <Button variant="dark" onClick={() => { ui.closeModal(); ui.openDrawer({ type: 'sale', clientId: s.clientId ?? undefined }) }}>Registrar venta nueva</Button>
      </ModalActions>
    </Modal>
  )

  return (
    <Modal kicker={'Venta ' + s.id + ' · ' + (s.client || 'Cliente mostrador')} title="Nota crédito" onClose={ui.closeModal}>
      <span className="text-[13px] text-taupe">
        La venta no se modifica: queda una nota crédito con su propia fecha. Escribe las unidades que devuelve el cliente
        y/o cambia el valor a acreditar para hacer una rebaja sin devolución.
      </span>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label="Fecha"><Input type="date" value={date} min={s.date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Motivo"><Input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej. talla equivocada, descuento" /></Field>
      </div>

      <div className="flex flex-col gap-2">
        <Label>Productos de la venta</Label>
        {filas.map(f => (
          <div key={f.key} className="flex flex-col gap-2 rounded-md border border-linen bg-white p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-semibold text-ink">{f.name}</span>
              <span className="text-xs text-taupe tabular">{f.i.qty} × {cop(f.i.price)} · quedan {f.quedanQty} und · {cop(f.quedanVal)}</span>
            </div>
            {f.quedanQty > 0 || f.quedanVal > 0 ? (
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Unidades devueltas">
                  <Input type="number" min={0} max={f.quedanQty} inputMode="numeric" value={f.l.qty} disabled={f.quedanQty <= 0}
                    onChange={e => setQty(f, e.target.value)} aria-label={'Unidades devueltas de ' + f.name} />
                </Field>
                <Field label="Valor a acreditar"><MoneyInput value={f.l.val} onChange={v => setLinea(f.key, { val: v, manual: true })} /></Field>
              </div>
            ) : <span className="text-xs text-taupe">Ya se acreditó completa en notas anteriores.</span>}
          </div>
        ))}
      </div>

      <Card className="px-4 py-1">
        <Row label="Total neto de la venta" value={cop(saleNet(s))} />
        <Row strong label="Valor de la nota crédito" value={'− ' + cop(total)} />
        {credito && <Row label={'Baja la deuda (saldo actual ' + cop(saldo) + ')'} value={cop(rebaja)} />}
        {reembolso > 0 && <Row strong label="Dinero que se le devuelve al cliente" value={cop(reembolso)} />}
      </Card>
      {reembolso > 0 && (
        <div className="flex flex-col gap-1.5">
          <Label>El dinero sale de</Label>
          <Chips value={cuenta} onChange={setCuenta} options={METODOS.map(m => ({ value: m, label: m }))} />
        </div>
      )}
      <Box>
        <span className="text-[13px] text-ink">
          Lo devuelto vuelve al inventario con el costo de la venta. En los reportes, la nota resta ventas y costo en su fecha.
        </span>
      </Box>
      <ModalActions>
        <Button onClick={ui.closeModal}>Cancelar</Button>
        <Button variant="dark" onClick={() => void submit()} disabled={sync.saving || (total <= 0 && devueltas <= 0)}>{sync.saving ? 'Guardando…' : 'Registrar nota crédito'}</Button>
      </ModalActions>
    </Modal>
  )
}
