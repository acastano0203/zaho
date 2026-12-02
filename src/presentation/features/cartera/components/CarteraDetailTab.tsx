import { useApp } from '../../../store/AppStore'
import { useUI } from '../../../store/UIStore'
import { Button } from '../../../components/ui/Button'
import { Card, Pill, Row } from '../../../components/ui/Display'
import { fd, fl, today } from '../../../../shared/lib/dates'
import { C } from '../../../../shared/lib/constants'
import { daysLabel, stInfo } from '../../../../domain/rules/finance'
import { cop, phone } from '../../../../shared/lib/format'
import { comName } from '../../../lib/selectors'
import { useSession } from '../../../store/SessionStore'
import { IconDoc, IconDownload, IconReceipt, IconTrash, WaIcon } from '../../../components/ui/Icons'
import { Spinner } from '../../../components/ui/PdfCard'
import { usePdfDownload } from '../../../lib/usePdfDownload'
import { RemisionTag } from './RemisionTag'
import { buildReciboPdf, reciboDe, reciboFileName, tieneRemision, ultimaRemisionIdx } from '../services/reciboAbono'
import { useCarteraActions } from '../hooks/useCartera'
import type { CarRow, CuotaCalc } from '../../../../domain/entities'

/** Estado de una cuota según lo abonado y su fecha */
function cuotaSt(q: CuotaCalc, T: string) {
  if (q.paid >= q.amount) return { label: 'Pagada', color: C.ok }
  if (q.due < T) return { label: q.paid > 0 ? 'Vencida · parcial' : 'Vencida', color: C.bad }
  if (q.paid > 0) return { label: 'Abono parcial', color: C.warn }
  return { label: 'Pendiente', color: C.stone }
}

export function CarteraDetailTab({ r, goPlan, goAbono }: { r: CarRow; goPlan: () => void; goAbono: () => void }) {
  const { data } = useApp()
  const ui = useUI()
  const { can } = useSession()
  const { quitarRecargo } = useCarteraActions()
  const pdf = usePdfDownload()
  const ult = ultimaRemisionIdx(r)
  const ultRc = ult >= 0 ? reciboDe(r, ult) : null
  /** Descarga directa de la remisión de un abono, sin abrir el modal */
  const bajar = (i: number) => {
    const rc = reciboDe(r, i)
    if (rc) pdf.download('rem' + i, () => buildReciboPdf(data, r, rc), reciboFileName(r, rc), 'Remisión ' + rc.numero)
  }
  const enviar = (i: number) => ui.openModal({ type: 'reciboAbono', cid: r.c.id, idx: i })
  const ab0 = r.c.abonos.find(a => a.label === 'Abono inicial')
  const planTxt = r.hasPlan ? r.cu.length + ' cuotas · ' + fd(r.cu[0].due) + ' a ' + fd(r.cu[r.cu.length - 1].due) : 'Pago único · ' + fl(r.c.due)

  let rows: [string, string][]
  if (r.sale) {
    rows = [['Venta', r.sale.id + ' · ' + fl(r.sale.date)], ['Comercial', comName(data, r.c.com)], ['Valor de la venta', cop(r.total - r.mora)],
      ['Abono inicial', ab0 ? cop(ab0.val) : 'Sin abono'], ['Plan de pagos', planTxt], ['Teléfono', phone(r.c.phone)]]
  } else if (r.c.kind === 'prestamo') {
    rows = [['Valor prestado', cop(r.total - r.mora)], ['Entregado el', fl(r.c.created)], ['Cómo se entregó', r.c.met || '—'],
      ['Salida registrada', r.c.salidaId || r.c.ref || '—'], ['Plan de devolución', planTxt], ['Nota', r.c.nota || '—'], ['WhatsApp', phone(r.c.phone)]]
  } else {
    rows = [['Concepto', r.c.concepto || r.c.ref || '—'], ['Registrada el', fl(r.c.created)], ['Valor total', cop(r.total - r.mora)],
      ['Abono inicial', ab0 ? cop(ab0.val) : 'Sin abono'], ['Comercial', comName(data, r.c.com)], ['Plan de pagos', planTxt], ['Nota', r.c.nota || '—'], ['WhatsApp', phone(r.c.phone)]]
  }

  if (r.mora > 0) rows.splice(1, 0, ['Recargos por mora', '+' + cop(r.mora)], ['Total a cobrar', cop(r.total)])
  const recargos = (r.c.recargos ?? []).slice().reverse()
  const T = today()
  // Más reciente primero, conservando la posición real (la remisión se identifica por ella)
  const abonos = r.c.abonos.map((a, i) => ({ a, i })).reverse()
  const ultimo = r.c.abonos[r.c.abonos.length - 1]
  const st = stInfo(r.st, r.c.kind)
  const estado: [string, string][] = [
    ['Estado', st.label], ['Creada el', fl(r.c.created)],
    [r.saldo > 0 ? 'Próximo vencimiento' : 'Vencimiento', fl(r.refDue)], ['Días', daysLabel(r)],
    ['Total', cop(r.total)], ['Pagado', cop(r.paid) + ' · ' + r.pct + '%'], ['Saldo', cop(r.saldo)],
    ['Último abono', ultimo ? cop(ultimo.val) + ' · ' + fd(ultimo.date) : 'Sin abonos'],
  ]

  return (
    <>
      {r.sale && (
        <div className="rounded-md border border-linen bg-white">
          {r.sale.items.map(it => {
            const p = data.products.find(x => x.id === it.pid)
            const up = it.price
            return (
              <div key={it.pid} className="grid min-h-[52px] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-3 py-2 first:border-t-0">
                <div className="min-w-0">
                  <div className="font-semibold text-ink">{p?.name || '—'}</div>
                  <div className="text-xs text-taupe">{p ? p.brand + ' · Talla ' + p.size + ' · ' + p.color + ' · ' + it.qty + ' × ' + cop(up) : ''}</div>
                </div>
                <span className="font-semibold text-ink tabular">{cop(it.qty * up)}</span>
              </div>
            )
          })}
        </div>
      )}
      {ultRc?.abono && (
        <div className="flex flex-col gap-3 rounded-md border border-ok/60 bg-[#F3F5F0] p-3.5 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-ok text-white"><IconReceipt size={18} /></span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] uppercase tracking-[0.2em] text-char">Última remisión</span>
                <span className="font-semibold text-ink tabular">{ultRc.numero}</span>
              </div>
              <div className="truncate text-xs text-taupe">{fl(ultRc.abono.date)} · abono {cop(ultRc.abono.val)} · saldo {cop(r.saldo)}</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
            <Button size="sm" onClick={() => bajar(ult)} disabled={!!pdf.busy}>{pdf.busy === 'rem' + ult ? <Spinner /> : <IconDownload size={15} />}Descargar</Button>
            <Button size="sm" variant="dark" onClick={() => enviar(ult)}><WaIcon size={14} />Enviar</Button>
          </div>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card className="px-4 py-1">
          <div className="flex items-center justify-between pt-2.5 pb-1"><span className="text-[11px] uppercase tracking-[0.22em] text-char">Estado de la cuenta</span><Pill color={st.color}>{st.label}</Pill></div>
          {estado.slice(1).map(([l, v]) => <Row key={l} label={l} value={v} />)}
        </Card>
        <Card className="bg-cream px-4 py-1">
          {rows.map(([l, v]) => <Row key={l} label={l} value={v} />)}
        </Card>
      </div>
      {r.cu.length > 0 && (
        <div className="rounded-md border border-linen bg-white text-[13px]">
          <div className="grid grid-cols-[44px_minmax(0,1fr)_90px_90px_auto] gap-2 border-b border-linen bg-paper px-3 py-2 text-[10px] uppercase tracking-[0.16em] text-char">
            <span>Cuota</span><span>Vence</span><span className="text-right">Valor</span><span className="text-right">Abonado</span><span className="text-right">Estado</span>
          </div>
          {r.cu.map(q => {
            const i = cuotaSt(q, T)
            return (
              <div key={q.n} className="grid grid-cols-[44px_minmax(0,1fr)_90px_90px_auto] items-center gap-2 border-t border-line px-3 py-1.5 first:border-t-0 tabular">
                <span className="text-taupe">{r.hasPlan ? q.n + '/' + r.cu.length : 'Única'}</span>
                <span>{fd(q.due)}</span>
                <span className="text-right text-ink">{cop(q.amount)}</span>
                <span className="text-right">{cop(Math.min(q.paid, q.amount))}</span>
                <span className="flex justify-end"><Pill color={i.color}>{i.label}</Pill></span>
              </div>
            )
          })}
        </div>
      )}
      <div className="rounded-md border border-linen bg-white text-[13px]">
        <div className="px-3 pt-2.5 pb-1 text-[11px] uppercase tracking-[0.22em] text-char">Historial de abonos</div>
        {abonos.length ? abonos.map(({ a, i }) => {
          const rem = tieneRemision(a) ? reciboDe(r, i) : null
          const esUlt = i === ult
          return (
          <div key={a.id ?? i} className={'grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-t border-line py-1.5 pr-3 ' + (esUlt ? 'border-l-[3px] border-l-ok bg-[#F3F5F0] pl-[9px]' : 'pl-3')}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ink">
                <span>{fd(a.date)} · {a.label}</span>
                {rem && <span className="text-[11px] text-stone tabular">{rem.numero}</span>}
                {rem && <RemisionTag ultima={esUlt} />}
              </div>
              <div className="truncate text-xs text-taupe">{(a.ajuste === 'nota_credito' ? 'No entra dinero · rebaja de la venta' : a.ajuste ? 'No entra dinero · gasto' : a.met || 'Sin medio de pago') + (a.alloc?.length ? ' · ' + a.alloc.map(x => 'cuota ' + x.n).join(', ') : '')}</div>
            </div>
            <span className="font-semibold text-ink tabular">{cop(a.val)}</span>
            {rem
              ? <span className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" className="md:w-8 md:px-0" disabled={!!pdf.busy} title={'Descargar remisión ' + rem.numero} aria-label={'Descargar remisión ' + rem.numero}
                    onClick={() => bajar(i)}>
                    {pdf.busy === 'rem' + i ? <Spinner /> : <IconDownload size={15} />}
                  </Button>
                  <Button size="sm" variant={esUlt ? 'dark' : 'ghost'} title="Ver y enviar la remisión por WhatsApp" aria-label={'Remisión ' + rem.numero + ' del abono de ' + cop(a.val)}
                    onClick={() => enviar(i)}>
                    <IconReceipt size={15} /><span className="hidden sm:inline">Remisión</span>
                  </Button>
                </span>
              : <span />}
          </div>
          )
        }) : <p className="border-t border-line px-3 py-2 text-taupe">Todavía no hay abonos.</p>}
      </div>
      {recargos.length > 0 && (
        <div className="rounded-md border border-warn/50 bg-[#FBF5EA]">
          <div className="px-3 pt-2.5 text-[11px] uppercase tracking-[0.22em] text-char">Recargos por mora</div>
          {recargos.map(x => (
            <div key={x.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-t border-line px-3 py-2 first:border-t-0">
              <div className="min-w-0 text-[13px]">
                <div className="text-ink">{fd(x.date)} · {x.tipo === 'pct' ? String(x.pct).replace('.', ',') + '% sobre ' + cop(x.base) : 'Valor fijo'}</div>
                {x.nota && <div className="truncate text-xs text-taupe">{x.nota}</div>}
              </div>
              <span className="font-semibold text-ink tabular">{cop(x.val)}</span>
              {can('cartera.editar') ? (
                <Button size="sm" variant="ghost" className="text-bad md:w-8 md:px-0" aria-label="Quitar recargo" title="Quitar recargo"
                  onClick={() => ui.openModal({ type: 'confirm', title: 'Quitar recargo de ' + cop(x.val), message: 'El saldo de la cuenta baja en ' + cop(x.val) + '.', cta: 'Quitar', onConfirm: () => quitarRecargo(r.c.id, x.id) })}>
                  <IconTrash size={15} />
                </Button>
              ) : <span />}
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {r.sale && <Button onClick={() => ui.openDrawer({ type: 'saleDetail', id: r.sale!.id })}>Ver venta</Button>}
        {r.sale && <Button onClick={() => ui.openModal({ type: 'invoice', id: r.sale!.id })}><IconDoc size={15} />Factura</Button>}
        <Button title="Remisión con el último estado de la cuenta: saldo, abonos y cuotas pendientes" onClick={() => ui.openModal({ type: 'reciboAbono', cid: r.c.id })}><IconReceipt size={15} />Estado de cuenta</Button>
        <Button onClick={goPlan}>Ver plan de pagos</Button>
        {r.st === 'ven' && r.saldo > 0 && can('cartera.editar') && (
          <Button onClick={() => ui.openModal({ type: 'recargo', cids: [r.c.id] })}>Recargo por mora</Button>
        )}
        {r.saldo > 0 && can('cartera.editar') && <Button onClick={() => ui.openModal({ type: 'carteraAjuste', cid: r.c.id })}>Descuento o incobrable</Button>}
        {r.saldo > 0 && <Button variant="dark" onClick={goAbono}>Registrar abono</Button>}
      </div>
    </>
  )
}
