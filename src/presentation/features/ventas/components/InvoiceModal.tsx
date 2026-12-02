import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { useUI } from '../../../store/UIStore'
import { Modal } from '../../../components/ui/Modal'
import { Button, ButtonLink } from '../../../components/ui/Button'
import { Box, Row } from '../../../components/ui/Display'
import { Field, Input, TextArea } from '../../../components/ui/Field'
import { WaIcon } from '../../../components/ui/Icons'
import { PdfCard } from '../../../components/ui/PdfCard'
import { downloadBlob } from '../../../lib/download'
import { cop, phone, waLink } from '../../../../shared/lib/format'
import { fd } from '../../../../shared/lib/dates'
import { saleTotal } from '../../../../domain/rules/finance'
import { buildInvoicePdf, invoiceFileName, invoiceMessage } from '../services/invoicePdf'

/** Factura de la venta en PDF: descargar, compartir o enviar por WhatsApp al teléfono del cliente */
export function InvoiceModal({ id }: { id: string }) {
  const { data, carRows, toast } = useApp()
  const ui = useUI()
  const s = data.sales.find(x => x.id === id)
  const r = carRows.find(x => x.c.saleId === id)
  const cli = s?.clientId ? data.clientes.find(c => c.id === s.clientId) : undefined
  const [tel, setTel] = useState(() => s?.phone || cli?.phone || '')
  const [text, setText] = useState('')
  const [blob, setBlob] = useState<Blob | null>(null)
  const [err, setErr] = useState('')

  // Firma de lo que se imprime: si cambia (llegan los datos de la base, un abono…) se regenera el PDF
  const sig = s ? JSON.stringify([s, r?.paid, r?.saldo, r?.total, r?.cu.map(q => q.paid), cli]) : ''
  useEffect(() => {
    if (!s) return
    let vivo = true
    setBlob(null)
    buildInvoicePdf(data, s, r).then(b => vivo && setBlob(b), e => vivo && setErr(String(e?.message || e)))
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  useEffect(() => {
    if (!s) return
    setText(invoiceMessage(s, r))
    setTel(t => t || s.phone || cli?.phone || '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])

  const file = useMemo(() => (blob && s ? new File([blob], invoiceFileName(s), { type: 'application/pdf' }) : null), [blob, s])
  const canShareFile = !!file && typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [file] })

  if (!s) {
    return (
      <Modal kicker="Factura de venta" title="Preparando la factura…" onClose={ui.closeModal}>
        <span className="text-sm text-taupe">Guardando la venta. La factura aparece en un momento.</span>
      </Modal>
    )
  }

  const digits = tel.replace(/\D/g, '')
  const telOk = digits.length >= 10
  const download = () => { if (blob) { downloadBlob(invoiceFileName(s), blob); toast('Factura ' + s.id + ' descargada') } }

  /**
   * Envía el PDF adjunto con el menú de compartir del dispositivo (se elige WhatsApp y el chat del cliente).
   * En iPhone, WhatsApp descarta el archivo si llega junto con texto: ahí se envía solo el PDF y el mensaje queda copiado.
   */
  const share = async () => {
    if (!file) return
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    try { await navigator.clipboard?.writeText(text) } catch { /* sin permiso de portapapeles */ }
    try {
      await navigator.share(ios ? { files: [file] } : { files: [file], text })
      toast(ios ? 'Factura enviada · el mensaje quedó copiado, pégalo en el chat si quieres' : 'Factura compartida')
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') toast('No se pudo adjuntar: usa "Abrir chat y descargar"')
    }
  }
  /** Abre el chat del cliente con el mensaje y descarga el PDF para adjuntarlo a mano */
  const sendWa = () => {
    download()
    toast('Se descargó la factura · adjúntala en el chat de WhatsApp')
  }

  return (
    <Modal kicker={'Factura ' + s.id} title={s.client || 'Cliente mostrador'} onClose={ui.closeModal}>
      <Box>
        <Row label="Total" value={cop(r?.total ?? saleTotal(s))} />
        <Row label="Tipo de venta" value={s.pay === 'credito' ? 'Crédito' : 'Contado · ' + (s.met || 'Caja')} />
        {s.pay === 'credito' && r && <><Row label="Abonado" value={cop(r.paid)} /><Row label="Saldo pendiente" value={cop(r.saldo)} /></>}
      </Box>
      <PdfCard title={'Factura ' + s.id} sub={fd(s.date) + ' · ' + cop(r?.total ?? saleTotal(s)) + (s.pay === 'credito' && r ? ' · saldo ' + cop(r.saldo) : '')}
        fileName={invoiceFileName(s)} blob={blob} error={err} onDownload={download} />

      <div className="flex items-center gap-3 text-[11px] uppercase tracking-[0.22em] text-stone"><span className="h-px flex-1 bg-linen" />Enviar al cliente<span className="h-px flex-1 bg-linen" /></div>

      <Field label="WhatsApp del cliente"><Input inputMode="tel" placeholder="300 123 4567" value={tel} onChange={e => setTel(e.target.value)} /></Field>
      {!telOk && <span className="-mt-2 text-xs text-bad">Escribe un número de celular de 10 dígitos para enviarle la factura.</span>}
      <Field label="Mensaje"><TextArea rows={7} value={text} onChange={e => setText(e.target.value)} /></Field>
      {canShareFile
        ? <Box className="text-[13px]">
            <span className="text-ink"><strong>Enviar por WhatsApp</strong> adjunta el PDF: en el menú elige WhatsApp y el chat de {s.client || 'el cliente'}{telOk ? ' (' + phone(digits) + ')' : ''}.</span>
            <span className="text-xs text-taupe">Si WhatsApp no aparece en el menú, usa “Abrir chat y descargar” y adjunta el archivo descargado.</span>
          </Box>
        : <span className="-mt-2 text-xs text-taupe">
            Este navegador no deja adjuntar archivos a WhatsApp: se abre el chat de {telOk ? phone(digits) : 'el cliente'} con el mensaje y se descarga el PDF para que lo adjuntes con el clip.
          </span>}

      {/* Principal arriba a todo el ancho; las demás debajo (tres botones no caben en una fila) */}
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
