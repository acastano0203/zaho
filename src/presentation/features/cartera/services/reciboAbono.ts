import type { Abono, AppData, CarRow } from '../../../../domain/entities'
import { cuotaStatus, stInfo } from '../../../../domain/rules/finance'
import { QST } from '../../../../shared/lib/constants'
import { fl, today, wd } from '../../../../shared/lib/dates'
import { cap, cop, firstName, phone } from '../../../../shared/lib/format'
import { comName } from '../../../lib/selectors'
import { NEGOCIO } from '../../ventas/services/invoicePdf'

/**
 * Remisión (comprobante) de un abono de cartera: lo que se abonó, cómo quedó el saldo
 * y el estado de la cuenta, para enviárselo al cliente por WhatsApp.
 */
export interface ReciboAbono {
  /** Consecutivo de la remisión dentro de la cuenta, p. ej. RA-V-0012-03 */
  numero: string
  abono: Abono
  /** Posición del abono en el historial de la cuenta */
  idx: number
  saldoAntes: number
  saldoDespues: number
  /** Es el abono más reciente: el estado de la cuenta es justo el que dejó este abono */
  esUltimo: boolean
}

const pad = (n: number) => String(n).padStart(2, '0')
const fecha = (s: string) => fl(s) + ' de ' + s.slice(0, 4)

/** Abonos que generan remisión (los descuentos, incobrables y notas crédito no son pagos del cliente) */
export const tieneRemision = (a: Abono) => !a.ajuste

/** Base del consecutivo: el número de la venta, o un código corto de la cuenta */
const baseCuenta = (r: CarRow) =>
  r.c.saleId || (r.c.kind === 'prestamo' ? 'PR' : 'CM') + '-' + r.c.id.replace(/[^A-Za-z0-9]/g, '').slice(-5).toUpperCase()

export function reciboDe(r: CarRow, idx: number): ReciboAbono | null {
  const abono = r.c.abonos[idx]
  if (!abono || !tieneRemision(abono)) return null
  const n = r.c.abonos.slice(0, idx + 1).filter(tieneRemision).length
  const acum = r.c.abonos.slice(0, idx + 1).reduce((a, x) => a + x.val, 0)
  const esUltimo = idx === r.c.abonos.length - 1
  // El último abono usa el saldo calculado de la cuenta (incluye recargos y ajustes al día de hoy)
  const saldoDespues = esUltimo ? r.saldo : Math.max(r.total - acum, 0)
  return { numero: 'RA-' + baseCuenta(r) + '-' + pad(n), abono, idx, saldoAntes: saldoDespues + abono.val, saldoDespues, esUltimo }
}

const aplicadoA = (r: CarRow, a: Abono) =>
  r.hasPlan && a.alloc?.length ? a.alloc.map(x => 'cuota ' + x.n + ' de ' + r.cu.length).join(', ') : r.hasPlan ? '' : 'saldo de la cuenta'

/** Texto del WhatsApp que acompaña la remisión: el abono y en qué estado queda la cuenta */
export function reciboMessage(r: CarRow, rc: ReciboAbono, negocio = NEGOCIO) {
  const name = firstName(r.c.client)
  const a = rc.abono
  const cuotasPag = r.cu.filter(q => q.paid >= q.amount).length
  const apl = aplicadoA(r, a)
  const lines = [
    'Hola' + (name ? ' ' + name : '') + ', confirmamos tu abono en ' + negocio + '.',
    '',
    'Remisión ' + rc.numero + ' · ' + fecha(a.date),
    'Valor abonado: ' + cop(a.val) + (a.met ? ' (' + a.met + ')' : ''),
  ]
  if (apl) lines.push('Aplicado a: ' + apl)
  lines.push('Saldo anterior: ' + cop(rc.saldoAntes), 'Nuevo saldo: ' + cop(rc.saldoDespues))

  lines.push('', rc.esUltimo ? 'Así queda tu cuenta:' : 'Estado de tu cuenta hoy:')
  if (r.saldo <= 0) {
    lines.push('Tu cuenta quedó saldada. ¡Gracias por cumplir con tus pagos!')
  } else {
    lines.push('Total: ' + cop(r.total) + ' · abonado ' + cop(r.paid) + ' (' + r.pct + '%)')
    if (!rc.esUltimo) lines.push('Saldo pendiente: ' + cop(r.saldo))
    if (r.hasPlan) lines.push('Cuotas pagadas: ' + cuotasPag + ' de ' + r.cu.length)
    if (r.next) lines.push('Próxima cuota: ' + cop(r.next.amount - r.next.paid) + ' el ' + fecha(r.next.due))
    const vencidas = r.cu.filter(q => q.paid < q.amount && cuotaStatus(q) === 'ven')
    if (vencidas.length) lines.push('Pendiente vencido: ' + cop(vencidas.reduce((s, q) => s + q.amount - q.paid, 0)))
    else lines.push('Vas al día con tus pagos.')
  }
  lines.push('', 'Adjuntamos la remisión en PDF.')
  return lines.join('\n')
}

export const reciboFileName = (r: CarRow, rc: ReciboAbono) =>
  'remision-' + rc.numero + '-' + r.c.client.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() + '.pdf'

type RGB = [number, number, number]
const INK: RGB = [43, 40, 38]
const CHAR: RGB = [62, 58, 56]
const TAUPE: RGB = [138, 131, 124]
const MIST: RGB = [247, 244, 240]
const LINE: RGB = [226, 220, 212]
const OK: RGB = [122, 139, 111]
const WARN: RGB = [176, 128, 64]
const BAD: RGB = [166, 90, 74]

/** Remisión del abono en PDF (tamaño media carta, cómodo de leer en el celular) */
export async function buildReciboPdf(d: AppData, r: CarRow, rc: ReciboAbono, negocio = NEGOCIO): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ unit: 'pt', format: 'a5' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 30
  let y = 40
  const a = rc.abono

  const last = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
  const room = (h: number) => { if (y + h > H - 50) { doc.addPage(); y = 40 } }
  const titulo = (t: string) => {
    room(70)
    doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(...INK).text(t.toUpperCase(), M, y)
    y += 6
  }
  const resumen = (rows: [string, string][], fuertes: number[] = []) => {
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, theme: 'plain', body: rows,
      styles: { fontSize: 8.5, cellPadding: { top: 3, bottom: 3, left: 5, right: 5 }, textColor: CHAR },
      columnStyles: { 1: { halign: 'right', cellWidth: 150 } },
      didParseCell: h => {
        if (fuertes.includes(h.row.index)) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.textColor = INK; h.cell.styles.fontSize = 10; h.cell.styles.lineWidth = { top: 0.8 }; h.cell.styles.lineColor = CHAR }
      },
    })
    y = last() + 16
  }

  // ------------------------------- Encabezado -------------------------------
  doc.setFont('helvetica', 'bold').setFontSize(20).setTextColor(...INK).text(negocio, M, y + 4)
  doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...TAUPE).text('Remisión de abono', M, y + 18)
  doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(...INK).text('No. ' + rc.numero, W - M, y + 2, { align: 'right' })
  doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...TAUPE).text(cap(wd(a.date)) + ' ' + fecha(a.date), W - M, y + 16, { align: 'right' })

  const est = r.saldo <= 0 ? { t: 'CUENTA SALDADA', c: OK } : r.st === 'ven' ? { t: 'CUENTA VENCIDA', c: BAD } : { t: 'CUENTA AL DÍA', c: r.st === 'pv' ? WARN : OK }
  doc.setFont('helvetica', 'bold').setFontSize(7.5)
  const ew = doc.getTextWidth(est.t) + 14
  doc.setDrawColor(...est.c).setTextColor(...est.c).roundedRect(W - M - ew, y + 24, ew, 16, 3, 3, 'S').text(est.t, W - M - ew / 2, y + 35, { align: 'center' })
  y += 52
  doc.setDrawColor(...LINE).setLineWidth(0.8).line(M, y, W - M, y)
  y += 14

  // ------------------------------- Cliente y cuenta -------------------------------
  const cli = r.c.clientId ? d.clientes.find(c => c.id === r.c.clientId) : undefined
  const cuenta = r.sale ? 'Venta ' + r.sale.id + ' · ' + fecha(r.sale.date) : r.c.kind === 'prestamo' ? 'Préstamo · ' + fecha(r.c.created) : (r.c.concepto || r.c.ref || 'Cuenta por cobrar')
  const filas: [string, string][] = [
    ['Cliente', r.c.client],
    ['Documento', cli?.doc || '-'],
    ['Teléfono', r.c.phone ? phone(r.c.phone) : cli?.phone ? phone(cli.phone) : '-'],
    ['Cuenta', cuenta],
  ]
  if (r.c.kind !== 'prestamo' && r.c.com) filas.push(['Atendió', comName(d, r.c.com)])
  const bh = 14 + filas.length * 13 + 6
  doc.setFillColor(...MIST).setDrawColor(...LINE).roundedRect(M, y, W - 2 * M, bh, 4, 4, 'FD')
  filas.forEach(([k, v], i) => {
    const yy = y + 18 + i * 13
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...TAUPE).text(k, M + 10, yy)
    doc.setFont('helvetica', 'bold').setTextColor(...INK).text(doc.splitTextToSize(v || '-', W - 2 * M - 90)[0], M + 80, yy)
  })
  y += bh + 20

  // ------------------------------- Detalle del abono -------------------------------
  titulo('Detalle del abono')
  const apl = aplicadoA(r, a)
  const det: [string, string][] = [['Fecha', fecha(a.date)], ['Medio de pago', a.met || '-']]
  if (apl) det.push(['Aplicado a', apl])
  det.push(['Saldo anterior', cop(rc.saldoAntes)], ['Valor abonado', '- ' + cop(a.val)], ['NUEVO SALDO', cop(rc.saldoDespues)])
  resumen(det, [det.length - 1])

  // ------------------------------- Estado de la cuenta -------------------------------
  titulo(rc.esUltimo ? 'Así queda la cuenta' : 'Estado de la cuenta hoy')
  const ajustes = r.c.abonos.filter(x => x.ajuste).reduce((s, x) => s + x.val, 0)
  const ec: [string, string][] = [['Valor total', cop(r.total)]]
  if (r.mora > 0) ec.push(['Incluye recargos por mora', cop(r.mora)])
  ec.push(['Total abonado (' + r.pct + '%)', cop(r.paid - ajustes)])
  if (ajustes > 0) ec.push(['Descuentos / ajustes', cop(ajustes)])
  ec.push(['Estado', stInfo(r.st, r.c.kind).label])
  ec.push(['Próxima cuota', r.next ? cop(r.next.amount - r.next.paid) + ' · ' + fecha(r.next.due) : 'Ninguna, cuenta saldada'])
  ec.push(['SALDO PENDIENTE', cop(r.saldo)])
  resumen(ec, [ec.length - 1])

  // Barra de avance
  room(24)
  const bw = W - 2 * M
  doc.setFillColor(...LINE).roundedRect(M, y - 8, bw, 5, 2.5, 2.5, 'F')
  if (r.pct > 0) doc.setFillColor(...OK).roundedRect(M, y - 8, Math.max(5, (bw * Math.min(r.pct, 100)) / 100), 5, 2.5, 2.5, 'F')
  y += 12

  // ------------------------------- Plan de pagos -------------------------------
  if (r.hasPlan) {
    titulo('Plan de pagos')
    const qs = r.cu.map(q => cuotaStatus(q))
    const col: Record<string, RGB> = { pag: OK, ven: BAD, par: WARN, pv: WARN, pen: TAUPE }
    autoTable(doc, {
      startY: y, margin: { left: M, right: M },
      head: [['Cuota', 'Fecha', 'Valor', 'Pagado', 'Pendiente', 'Estado']],
      body: r.cu.map((q, i) => [q.n + '/' + r.cu.length, fecha(q.due), cop(q.amount), cop(Math.min(q.paid, q.amount)), cop(Math.max(q.amount - q.paid, 0)), QST[qs[i]][0]]),
      styles: { fontSize: 7.5, cellPadding: 4, textColor: CHAR, lineColor: LINE },
      headStyles: { fillColor: CHAR, textColor: [251, 249, 246], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: MIST },
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
      didParseCell: h => {
        if (h.section === 'head' && [2, 3, 4].includes(h.column.index)) h.cell.styles.halign = 'right'
        if (h.section === 'body' && h.column.index === 5) { h.cell.styles.textColor = col[qs[h.row.index]]; h.cell.styles.fontStyle = 'bold' }
        if (h.section === 'body' && a.alloc?.some(x => x.n === r.cu[h.row.index].n) && h.column.index === 0) h.cell.styles.fontStyle = 'bold'
      },
    })
    y = last() + 16
  }

  // ------------------------------- Pie -------------------------------
  if (y + 10 > H - 34) y -= 10
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...CHAR)
    .text(r.saldo <= 0 ? '¡Gracias por cumplir con tus pagos, ' + firstName(r.c.client) + '!' : 'Gracias por tu abono, ' + firstName(r.c.client) + '.', W / 2, y + 4, { align: 'center' })
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(...TAUPE)
      .text(negocio + ' · Remisión ' + rc.numero + ' · generada el ' + fecha(today()), M, H - 16)
      .text('Página ' + i + ' de ' + n, W - M, H - 16, { align: 'right' })
  }
  return doc.output('blob')
}
