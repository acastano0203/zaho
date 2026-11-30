import type { AppData, CarRow, Sale } from '../../../../domain/entities'
import { cuotaStatus, saleTotal, saleUnits } from '../../../../domain/rules/finance'
import { QST } from '../../../../shared/lib/constants'
import { fl, today, wd } from '../../../../shared/lib/dates'
import { cap, cop, firstName, phone } from '../../../../shared/lib/format'
import { comName } from '../../../lib/selectors'

type RGB = [number, number, number]
const INK: RGB = [43, 40, 38]
const CHAR: RGB = [62, 58, 56]
const TAUPE: RGB = [138, 131, 124]
const MIST: RGB = [247, 244, 240]
const LINE: RGB = [226, 220, 212]
const OK: RGB = [122, 139, 111]
const WARN: RGB = [176, 128, 64]
const BAD: RGB = [166, 90, 74]

export const NEGOCIO = 'ZAHO'

const fecha = (s: string) => fl(s) + ' de ' + s.slice(0, 4)
const ajusteLabel = { descuento: 'Descuento', incobrable: 'Deuda incobrable', nota_credito: 'Nota crédito' } as const

/** Resumen de la venta en texto (mensaje de WhatsApp que acompaña la factura) */
export function invoiceMessage(s: Sale, r: CarRow | undefined, negocio = NEGOCIO) {
  const name = firstName(s.client)
  const lines = [
    'Hola' + (name && s.client !== 'Cliente mostrador' ? ' ' + name : '') + ', gracias por tu compra en ' + negocio + '.',
    'Te enviamos la factura ' + s.id + ' del ' + fecha(s.date) + '.',
    '',
    'Total: ' + cop(r?.total ?? saleTotal(s)) + ' · ' + (s.pay === 'credito' ? 'Crédito' : 'Contado'),
  ]
  if (s.pay === 'credito' && r) {
    lines.push('Abonado: ' + cop(r.paid), 'Saldo pendiente: ' + cop(r.saldo))
    if (r.next) lines.push('Próxima cuota: ' + cop(r.next.amount - r.next.paid) + ' el ' + fecha(r.next.due))
    else if (r.saldo <= 0) lines.push('Tu cuenta quedó al día.')
  }
  lines.push('', 'Adjuntamos la factura en PDF.')
  return lines.join('\n')
}

export const invoiceFileName = (s: Sale) => 'factura-' + s.id + '-' + s.client.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() + '.pdf'

/** Factura de venta en PDF: cliente, productos, forma de pago y, si es a crédito, abonos y plan de pagos */
export async function buildInvoicePdf(d: AppData, s: Sale, r: CarRow | undefined, negocio = NEGOCIO): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 40
  let y = 48

  const last = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
  const room = (h: number) => { if (y + h > H - 60) { doc.addPage(); y = 48 } }
  const titulo = (t: string) => {
    room(80)
    doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(...INK).text(t.toUpperCase(), M, y)
    y += 8
  }
  const tabla = (head: string[], body: string[][], right: number[] = [], opts: { colors?: (RGB | null)[]; widths?: Record<number, number> } = {}) => {
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, head: [head], body,
      styles: { fontSize: 8.5, cellPadding: 5, textColor: CHAR, lineColor: LINE },
      headStyles: { fillColor: CHAR, textColor: [251, 249, 246], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: MIST },
      columnStyles: Object.fromEntries([
        ...right.map(i => [i, { halign: 'right' as const }]),
        ...Object.entries(opts.widths ?? {}).map(([i, w]) => [i, { cellWidth: w, ...(right.includes(Number(i)) ? { halign: 'right' as const } : {}) }]),
      ]),
      didParseCell: h => {
        if (h.section === 'head' && right.includes(h.column.index)) h.cell.styles.halign = 'right'
        const c = opts.colors?.[h.row.index]
        if (h.section === 'body' && c && h.column.index === head.length - 1) { h.cell.styles.textColor = c; h.cell.styles.fontStyle = 'bold' }
      },
    })
    y = last() + 20
  }
  /** Tabla concepto / valor. `fuertes`: filas en negrita con línea arriba */
  const resumen = (rows: [string, string][], fuertes: number[] = [], x = M, width = W - 2 * M) => {
    autoTable(doc, {
      startY: y, margin: { left: x, right: W - x - width }, theme: 'plain', body: rows,
      styles: { fontSize: 9.5, cellPadding: { top: 4, bottom: 4, left: 6, right: 6 }, textColor: CHAR },
      columnStyles: { 1: { halign: 'right', cellWidth: 190 } },
      didParseCell: h => {
        if (fuertes.includes(h.row.index)) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.textColor = INK; h.cell.styles.fontSize = 11; h.cell.styles.lineWidth = { top: 0.8 }; h.cell.styles.lineColor = CHAR }
      },
    })
    y = last() + 20
  }

  const credit = s.pay === 'credito'
  const total = saleTotal(s)
  const cli = s.clientId ? d.clientes.find(c => c.id === s.clientId) : undefined

  // ------------------------------- Encabezado -------------------------------
  doc.setFont('helvetica', 'bold').setFontSize(24).setTextColor(...INK).text(negocio, M, y + 6)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...TAUPE).text('Factura de venta', M, y + 22)
  doc.setFont('helvetica', 'bold').setFontSize(16).setTextColor(...INK).text('No. ' + s.id, W - M, y + 4, { align: 'right' })
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...TAUPE)
    .text(cap(wd(s.date)) + ' ' + fecha(s.date), W - M, y + 20, { align: 'right' })

  // Estado de la factura
  let est: { t: string; c: RGB }
  if (!credit) est = { t: 'PAGADA', c: OK }
  else if (!r) est = { t: 'CRÉDITO', c: WARN }
  else if (r.saldo <= 0) est = { t: 'CRÉDITO PAGADO', c: OK }
  else if (r.st === 'ven') est = { t: 'CRÉDITO VENCIDO', c: BAD }
  else est = { t: 'CRÉDITO PENDIENTE', c: WARN }
  doc.setFont('helvetica', 'bold').setFontSize(8.5)
  const ew = doc.getTextWidth(est.t) + 16
  doc.setDrawColor(...est.c).setTextColor(...est.c).roundedRect(W - M - ew, y + 28, ew, 18, 3, 3, 'S').text(est.t, W - M - ew / 2, y + 40, { align: 'center' })
  y += 64
  doc.setDrawColor(...LINE).setLineWidth(0.8).line(M, y, W - M, y)
  y += 18

  // ------------------------- Cliente y datos de la venta -------------------------
  const colW = (W - 2 * M - 16) / 2
  const bloque = (x: string | number, tit: string, filas: [string, string][]) => {
    const bx = Number(x)
    const h = 22 + filas.length * 15 + 8
    doc.setFillColor(...MIST).setDrawColor(...LINE).roundedRect(bx, y, colW, h, 4, 4, 'FD')
    doc.setFont('helvetica', 'bold').setFontSize(8).setTextColor(...TAUPE).text(tit.toUpperCase(), bx + 12, y + 16)
    filas.forEach(([k, v], i) => {
      const yy = y + 34 + i * 15
      doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...TAUPE).text(k, bx + 12, yy)
      doc.setFont('helvetica', 'bold').setTextColor(...INK).text(doc.splitTextToSize(v || '-', colW - 100)[0], bx + 90, yy)
    })
    return h
  }
  const datosCliente: [string, string][] = [
    ['Nombre', s.client || 'Cliente mostrador'],
    ['Documento', cli?.doc || '-'],
    ['Teléfono', s.phone ? phone(s.phone) : cli?.phone ? phone(cli.phone) : '-'],
    ['Ciudad', cli?.city || '-'],
  ]
  const datosVenta: [string, string][] = [
    ['Tipo de venta', credit ? 'Crédito' : 'Contado'],
    [credit ? 'Plan' : 'Medio de pago', credit ? (r ? (r.hasPlan ? r.cu.length + ' cuotas' : 'Pago único') : '-') : s.met || 'Caja'],
    ['Vendedor', comName(d, s.com)],
    [credit ? 'Vence' : 'Estado', credit ? (r ? fecha(r.hasPlan ? r.cu[r.cu.length - 1].due : r.c.due) : '-') : 'Pagada completa'],
  ]
  const h1 = bloque(M, 'Cliente', datosCliente)
  const h2 = bloque(M + colW + 16, 'Datos de la venta', datosVenta)
  y += Math.max(h1, h2) + 24

  // --------------------------------- Productos ---------------------------------
  titulo('Detalle de productos')
  tabla(
    ['#', 'Código', 'Producto', 'Talla', 'Color', 'Cant.', 'Valor unit.', 'Subtotal'],
    s.items.map((i, n) => {
      const p = d.products.find(x => x.id === i.pid)
      return [String(n + 1), p?.code || '-', p ? p.name + (p.brand ? '\n' + p.brand + (p.cat ? ' · ' + p.cat : '') : '') : 'Producto', p?.size || '-', p?.color || '-', String(i.qty), cop(i.price), cop(i.qty * i.price)]
    }),
    [5, 6, 7],
    { widths: { 0: 22, 1: 58, 3: 36, 5: 36, 6: 70, 7: 76 } },
  )

  // Totales
  room(110)
  const totRows: [string, string][] = [['Unidades', String(saleUnits(s))], ['Subtotal', cop(total)]]
  if (r && r.mora > 0) totRows.push(['Recargos por mora', cop(r.mora)])
  totRows.push(['TOTAL', cop(r?.total ?? total)])
  resumen(totRows, [totRows.length - 1], W / 2, W / 2 - M)

  // --------------------------------- Pago ---------------------------------
  if (!credit) {
    room(60)
    doc.setFillColor(...MIST).setDrawColor(...OK).roundedRect(M, y - 6, W - 2 * M, 34, 4, 4, 'FD')
    doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...OK)
      .text('Pagada completa de contado el ' + fecha(s.date) + ' · medio de pago: ' + (s.met || 'Caja'), M + 12, y + 15)
    y += 50
  } else if (r) {
    titulo('Estado del crédito')
    const ab0 = r.c.abonos.find(a => a.label === 'Abono inicial')
    const ajustes = r.c.abonos.filter(a => a.ajuste).reduce((a, x) => a + x.val, 0)
    const est: [string, string][] = [
      ['Valor total del crédito', cop(r.total)],
      ['Abono inicial', ab0 ? cop(ab0.val) + (ab0.met ? ' (' + ab0.met + ')' : '') : 'Sin abono'],
      ['Total abonado (' + r.pct + '%)', cop(r.paid - ajustes)],
    ]
    if (ajustes > 0) est.push(['Descuentos / ajustes', cop(ajustes)])
    est.push(
      ['Próxima cuota', r.next ? cop(r.next.amount - r.next.paid) + ' · ' + fecha(r.next.due) : 'Ninguna, cuenta saldada'],
      ['SALDO PENDIENTE', cop(r.saldo)],
    )
    resumen(est, [est.length - 1])

    // Barra de avance
    room(30)
    const bw = W - 2 * M
    doc.setFillColor(...LINE).roundedRect(M, y - 10, bw, 6, 3, 3, 'F')
    if (r.pct > 0) doc.setFillColor(...OK).roundedRect(M, y - 10, Math.max(6, (bw * Math.min(r.pct, 100)) / 100), 6, 3, 3, 'F')
    y += 14

    // Abonos
    titulo('Abonos realizados')
    if (r.c.abonos.length) {
      const abonos = r.c.abonos.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      let acum = 0
      tabla(['Fecha', 'Concepto', 'Medio de pago', 'Valor', 'Saldo después'],
        abonos.map(a => {
          acum += a.val
          return [fecha(a.date), a.ajuste ? ajusteLabel[a.ajuste] : a.label || 'Abono', a.ajuste ? '-' : a.met || '-', cop(a.val), cop(Math.max(r.total - acum, 0))]
        }), [3, 4])
    } else {
      doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...TAUPE).text('Todavía no hay abonos registrados.', M, y + 6)
      y += 26
    }

    // Plan de pagos
    titulo('Plan de pagos')
    if (r.hasPlan) {
      const qs = r.cu.map(q => cuotaStatus(q))
      const col: Record<string, RGB> = { pag: OK, ven: BAD, par: WARN, pv: WARN, pen: TAUPE }
      tabla(['Cuota', 'Fecha de pago', 'Valor', 'Pagado', 'Pendiente', 'Estado'],
        r.cu.map((q, i) => [String(q.n) + ' de ' + r.cu.length, fecha(q.due), cop(q.amount), cop(q.paid), cop(Math.max(q.amount - q.paid, 0)), QST[qs[i]][0]]),
        [2, 3, 4], { colors: qs.map(x => col[x]) })
    } else {
      resumen([['Pago único', r.saldo > 0 ? cop(r.saldo) + ' · ' + fecha(r.c.due) : 'Pagado']])
    }

    // Recargos por mora
    if (r.c.recargos?.length) {
      titulo('Recargos por mora')
      tabla(['Fecha', 'Detalle', 'Valor'],
        r.c.recargos.map(x => [fecha(x.date), (x.tipo === 'pct' ? x.pct + '% sobre ' + cop(x.base) : 'Valor fijo') + (x.nota ? ' · ' + x.nota : ''), cop(x.val)]), [2])
    }
  }

  // --------------------------------- Pie ---------------------------------
  // Sin página extra solo para el agradecimiento
  if (y + 10 > H - 40) y -= 12
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...CHAR)
    .text('Gracias por tu compra' + (s.client && s.client !== 'Cliente mostrador' ? ', ' + firstName(s.client) : '') + '.', W / 2, y + 6, { align: 'center' })
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...TAUPE)
      .text(negocio + ' · Factura ' + s.id + ' · generada el ' + fecha(today()), M, H - 20)
      .text('Página ' + i + ' de ' + n, W - M, H - 20, { align: 'right' })
  }
  return doc.output('blob')
}
