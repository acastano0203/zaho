import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { useUI } from '../../../store/UIStore'
import { Modal } from '../../../components/ui/Modal'
import { Button, ButtonLink } from '../../../components/ui/Button'
import { Box, Row } from '../../../components/ui/Display'
import { Field, Input, TextArea } from '../../../components/ui/Field'
import { WaIcon } from '../../../components/ui/Icons'
import { PdfCard } from '../../../components/ui/PdfCard'
import { RemisionTag } from './RemisionTag'
import { downloadBlob } from '../../../lib/download'
import { fl } from '../../../../shared/lib/dates'
import { cop, phone, waLink } from '../../../../shared/lib/format'
import { useCarteraActions } from '../hooks/useCartera'
import { buildReciboPdf, estadoCuentaDe, reciboDe, reciboFileName, reciboMessage, ultimaRemisionIdx } from '../services/reciboAbono'

/**
 * Remisión de un abono: el comprobante en PDF y un mensaje con el estado en que queda la cuenta,
 * listos para enviar al cliente por WhatsApp. Se abre solo al registrar un abono
 * y también desde el historial de abonos para reenviar cualquiera.
 */
export function ReciboAbonoModal({ cid, idx }: { cid: string; idx?: number }) {
  const { data, carRows, toast } = useApp()
  const ui = useUI()
  const { log } = useCarteraActions()
  const r = carRows.find(x => x.c.id === cid)
  const rc = r ? (idx === undefined ? estadoCuentaDe(r) : reciboDe(r, idx)) : null
  const cli = r?.c.clientId ? data.clientes.find(c => c.id === r.c.clientId) : undefined
  const [tel, setTel] = useState(() => r?.c.phone || cli?.phone || '')
  const [text, setText] = useState('')
  const [blob, setBlob] = useState<Blob | null>(null)
  const [err, setErr] = useState('')
  const [enviado, setEnviado] = useState(false)

  // Firma de lo que se imprime: si llegan los datos confirmados por la base, se regenera la remisión
  const sig = r && rc ? JSON.stringify([rc, r.total, r.paid, r.saldo, r.st, r.cu.map(q => q.paid), cli]) : ''
  useEffect(() => {
    if (!r || !rc) return
    let vivo = true
    setBlob(null)
    buildReciboPdf(data, r, rc).then(b => vivo && setBlob(b), e => vivo && setErr(String(e?.message || e)))
    setText(reciboMessage(r, rc))
    setTel(t => t || r.c.phone || cli?.phone || '')
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])

  const file = useMemo(() => (blob && r && rc ? new File([blob], reciboFileName(r, rc), { type: 'application/pdf' }) : null), [blob]) // eslint-disable-line react-hooks/exhaustive-deps
  const canShareFile = !!file && typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [file] })

  if (!r || !rc) {
    return (
      <Modal kicker={idx === undefined ? 'Estado de cuenta' : 'Remisión de abono'} title="Preparando la remisión…" onClose={ui.closeModal}>
        <span className="text-sm text-taupe">Guardando el abono. La remisión aparece en un momento.</span>
      </Modal>
    )
  }

  const digits = tel.replace(/\D/g, '')
  const telOk = digits.length >= 10
  const download = () => { if (blob) { downloadBlob(reciboFileName(r, rc), blob); toast((rc.abono ? 'Remisión ' : 'Estado de cuenta ') + rc.numero + ' descargada') } }
  /** Deja constancia en el seguimiento de la cuenta (una vez por apertura del modal) */
  const registrar = () => {
    if (enviado) return
    setEnviado(true)
    log(cid, 'WhatsApp', rc.abono
      ? 'Enviada remisión ' + rc.numero + ' · abono de ' + cop(rc.abono.val) + ' · saldo ' + cop(rc.saldoDespues)
      : 'Enviado estado de cuenta ' + rc.numero + ' · saldo ' + cop(rc.saldoDespues))
  }

  /** PDF adjunto con el menú de compartir del dispositivo (en iPhone, WhatsApp descarta el archivo si va con texto) */
  const share = async () => {
    if (!file) return
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    try { await navigator.clipboard?.writeText(text) } catch { /* sin permiso de portapapeles */ }
    try {
      await navigator.share(ios ? { files: [file] } : { files: [file], text })
      registrar()
      toast(ios ? 'Remisión enviada · el mensaje quedó copiado, pégalo en el chat' : 'Remisión compartida')
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') toast('No se pudo adjuntar: usa "Abrir chat y descargar"')
    }
  }
  /** Abre el chat del cliente con el mensaje y descarga el PDF para adjuntarlo a mano */
  const sendWa = () => {
    download()
    registrar()
    toast('Se descargó la remisión · adjúntala en el chat de WhatsApp')
  }

  return (
    <Modal kicker={(rc.abono ? 'Remisión ' : 'Estado de cuenta ') + rc.numero} title={r.c.client} onClose={ui.closeModal}>
      <Box>
        {rc.abono
          ? <>
              <Row label="Abono" value={cop(rc.abono.val) + (rc.abono.met ? ' · ' + rc.abono.met : '') + ' · ' + fl(rc.abono.date)} />
              <Row label="Saldo anterior" value={cop(rc.saldoAntes)} />
              <Row strong label={rc.esUltimo ? 'Así queda el saldo' : 'Saldo después del abono'} value={cop(rc.saldoDespues)} />
            </>
          : <>
              <Row label="Valor total" value={cop(r.total)} />
              <Row label="Abonos" value={cop(r.c.abonos.filter(a => !a.ajuste).reduce((s, a) => s + a.val, 0)) + ' · ' + r.c.abonos.filter(a => !a.ajuste).length + ' abonos'} />
              {r.hasPlan && r.saldo > 0 && <Row label="Cuotas pendientes" value={r.cu.filter(q => q.paid < q.amount).length + ' de ' + r.cu.length} />}
              <Row strong label="Saldo pendiente" value={cop(r.saldo)} />
            </>}
        {r.next && <Row label="Próxima cuota" value={cop(r.next.amount - r.next.paid) + ' · ' + fl(r.next.due)} />}
        {r.saldo <= 0 && <Row label="Estado" value="Cuenta saldada" />}
      </Box>
      <PdfCard title={(rc.abono ? 'Remisión ' : 'Estado de cuenta ') + rc.numero}
        tag={<RemisionTag ultima={rc.ultima} estado={!rc.abono} />}
        sub={rc.abono ? fl(rc.abono.date) + ' · abono ' + cop(rc.abono.val) + ' · saldo ' + cop(rc.saldoDespues) : 'Al día de hoy · saldo ' + cop(r.saldo)}
        fileName={reciboFileName(r, rc)} blob={blob} error={err} onDownload={download} />
      {rc.abono && !rc.ultima && (
        <Box warn className="!flex-row items-center justify-between gap-3 !py-2.5">
          <span className="text-[13px] text-ink">Esta es una remisión anterior. La más reciente refleja el último estado de la cuenta.</span>
          <Button size="sm" onClick={() => ui.openModal({ type: 'reciboAbono', cid, idx: ultimaRemisionIdx(r) })}>Ver la última</Button>
        </Box>
      )}

      <div className="flex items-center gap-3 text-[11px] uppercase tracking-[0.22em] text-stone"><span className="h-px flex-1 bg-linen" />Enviar al cliente<span className="h-px flex-1 bg-linen" /></div>

      <Field label="WhatsApp del cliente"><Input inputMode="tel" placeholder="300 123 4567" value={tel} onChange={e => setTel(e.target.value)} /></Field>
      {!telOk && <span className="-mt-2 text-xs text-bad">Escribe un número de celular de 10 dígitos para enviarle la remisión.</span>}
      <Field label="Mensaje"><TextArea rows={9} value={text} onChange={e => setText(e.target.value)} /></Field>
      {canShareFile
        ? <Box className="text-[13px]">
            <span className="text-ink"><strong>Enviar por WhatsApp</strong> adjunta el PDF: en el menú elige WhatsApp y el chat de {r.c.client}{telOk ? ' (' + phone(digits) + ')' : ''}.</span>
            <span className="text-xs text-taupe">Si WhatsApp no aparece en el menú, usa “Abrir chat y descargar” y adjunta el archivo descargado.</span>
          </Box>
        : <span className="-mt-2 text-xs text-taupe">
            Este navegador no deja adjuntar archivos a WhatsApp: se abre el chat de {telOk ? phone(digits) : 'el cliente'} con el mensaje y se descarga el PDF para que lo adjuntes con el clip.
          </span>}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 [&>*]:w-full [&>*]:min-w-0">
        {canShareFile
          ? <Button variant="dark" size="lg" className="sm:col-span-2" onClick={share} disabled={!blob}><WaIcon size={16} />Enviar por WhatsApp</Button>
          : telOk && blob
            ? <ButtonLink variant="dark" size="lg" className="sm:col-span-2" href={waLink(digits.slice(-10), text)} onClick={sendWa}><WaIcon size={16} />Enviar por WhatsApp</ButtonLink>
            : <Button variant="dark" size="lg" className="sm:col-span-2" disabled><WaIcon size={16} />Enviar por WhatsApp</Button>}
        {canShareFile && telOk && blob && <ButtonLink href={waLink(digits.slice(-10), text)} onClick={sendWa}>Abrir chat y descargar</ButtonLink>}
        <Button variant="ghost" className={canShareFile && telOk && blob ? '' : 'sm:col-span-2'} onClick={ui.closeModal}>Cerrar</Button>
      </div>
    </Modal>
  )
}
