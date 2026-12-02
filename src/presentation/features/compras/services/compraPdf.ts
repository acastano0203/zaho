import type { AppData } from '../../../../domain/entities'
import type { Compra, CuentaPagar } from '../../../../domain/entities/contable'
import { fl, today, wd } from '../../../../shared/lib/dates'
import { cap, cop, phone } from '../../../../shared/lib/format'
import { NEGOCIO } from '../../ventas/services/invoicePdf'

type RGB = [number, number, number]
const INK: RGB = [43, 40, 38]
const CHAR: RGB = [62, 58, 56]
const TAUPE: RGB = [138, 131, 124]
const MIST: RGB = [247, 244, 240]
const LINE: RGB = [226, 220, 212]
const OK: RGB = [122, 139, 111]
const WARN: RGB = [176, 128, 64]
const BAD: RGB = [166, 90, 74]

const fecha = (s: string) => fl(s) + ' de ' + s.slice(0, 4)

export const compraFileName = (c: Compra) =>
  'compra-' + c.codigo + '-' + (c.supplier + '-' + c.invoice).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() + '.pdf'

/**
 * Factura de compra en PDF: proveedor, productos con su costo, forma de pago y,
 * si es a crédito, el estado de la cuenta por pagar con los pagos hechos al proveedor.
 */
export async function buildCompraPdf(d: AppData, c: Compra, cuenta?: CuentaPagar, negocio = NEGOCIO): Promise<Blob> {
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
  const tabla = (head: string[], body: string[][], right: number[] = [], widths: Record<number, number> = {}) => {
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, head: [head], body,
      styles: { fontSize: 8.5, cellPadding: 5, textColor: CHAR, lineColor: LINE },
      headStyles: { fillColor: CHAR, textColor: [251, 249, 246], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: MIST },
      columnStyles: Object.fromEntries(head.map((_, i) => [i, { ...(right.includes(i) ? { halign: 'right' as const } : {}), ...(widths[i] ? { cellWidth: widths[i] } : {}) }])),
      didParseCell: h => { if (h.section === 'head' && right.includes(h.column.index)) h.cell.styles.halign = 'right' },
    })
    y = last() + 20
  }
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

  const credito = c.pay !== 'contado'
  const sup = d.suppliers.find(s => s.id === c.supplierId)

  // ------------------------------- Encabezado -------------------------------
  doc.setFont('helvetica', 'bold').setFontSize(24).setTextColor(...INK).text(negocio, M, y + 6)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...TAUPE).text('Factura de compra', M, y + 22)
  doc.setFont('helvetica', 'bold').setFontSize(16).setTextColor(...INK).text('No. ' + c.codigo, W - M, y + 4, { align: 'right' })
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...TAUPE).text(cap(wd(c.date)) + ' ' + fecha(c.date), W - M, y + 20, { align: 'right' })

  let est: { t: string; c: RGB }
  if (!credito) est = { t: 'PAGADA DE CONTADO', c: OK }
  else if (!cuenta) est = { t: 'CRÉDITO', c: WARN }
  else if (cuenta.saldo <= 0) est = { t: 'CRÉDITO PAGADO', c: OK }
  else if (cuenta.estado === 'vencida') est = { t: 'CRÉDITO VENCIDO', c: BAD }
  else est = { t: 'CRÉDITO PENDIENTE', c: WARN }
  doc.setFont('helvetica', 'bold').setFontSize(8.5)
  const ew = doc.getTextWidth(est.t) + 16
  doc.setDrawColor(...est.c).setTextColor(...est.c).roundedRect(W - M - ew, y + 28, ew, 18, 3, 3, 'S').text(est.t, W - M - ew / 2, y + 40, { align: 'center' })
  y += 64
  doc.setDrawColor(...LINE).setLineWidth(0.8).line(M, y, W - M, y)
  y += 18

  // ------------------------- Proveedor y datos de la compra -------------------------
  const colW = (W - 2 * M - 16) / 2
  const bloque = (bx: number, tit: string, filas: [string, string][]) => {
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
  const datosProv: [string, string][] = [
    ['Proveedor', c.supplier],
    [sup?.docType === 'cc' ? 'Cédula' : 'NIT', sup?.doc || '-'],
    ['Contacto', sup?.contact || '-'],
    ['Teléfono', sup?.wa ? phone(sup.wa) : '-'],
  ]
  if (sup?.address) datosProv.push(['Dirección', sup.address])
  const datosCompra: [string, string][] = [
    ['Factura prov.', c.invoice || '-'],
    ['Fecha', fecha(c.date)],
    ['Forma de pago', credito ? 'Crédito' : 'Contado'],
    [credito ? 'Vence' : 'Pagado con', credito ? (cuenta?.due ? fecha(cuenta.due) : '-') : c.cuenta || '-'],
  ]
  const h1 = bloque(M, 'Proveedor', datosProv)
  const h2 = bloque(M + colW + 16, 'Datos de la compra', datosCompra)
  y += Math.max(h1, h2) + 24

  // --------------------------------- Productos ---------------------------------
  titulo('Detalle de productos')
  tabla(
    ['#', 'Código', 'Producto', 'Talla', 'Color', 'Cant.', 'Costo unit.', 'Subtotal'],
    c.lines.map((l, n) => {
      const p = d.products.find(x => x.id === l.productId)
      return [String(n + 1), p?.code || '-', l.producto + (p?.brand ? '\n' + p.brand : ''), p?.size || '-', p?.color || '-', String(l.qty), cop(l.cost), cop(l.subtotal)]
    }),
    [5, 6, 7],
    { 0: 22, 1: 58, 3: 36, 5: 36, 6: 70, 7: 76 },
  )

  room(90)
  const unidades = c.lines.reduce((a, l) => a + l.qty, 0)
  resumen([['Unidades', String(unidades)], ['TOTAL', cop(c.total)]], [1], W / 2, W / 2 - M)

  // --------------------------------- Pago ---------------------------------
  if (!credito) {
    room(60)
    doc.setFillColor(...MIST).setDrawColor(...OK).roundedRect(M, y - 6, W - 2 * M, 34, 4, 4, 'FD')
    doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...OK)
      .text('Pagada de contado el ' + fecha(c.date) + (c.cuenta ? ' · pagado con: ' + c.cuenta : ''), M + 12, y + 15)
    y += 50
  } else if (cuenta) {
    titulo('Estado de la cuenta por pagar')
    const pct = cuenta.total > 0 ? Math.round((cuenta.paid / cuenta.total) * 100) : 0
    resumen([
      ['Valor de la factura', cop(cuenta.total)],
      ['Pagado al proveedor (' + pct + '%)', cop(cuenta.paid)],
      ['Vence', cuenta.due ? fecha(cuenta.due) : '-'],
      ['SALDO POR PAGAR', cop(cuenta.saldo)],
    ], [3])
    titulo('Pagos al proveedor')
    if (cuenta.pagos.length) {
      let acum = 0
      tabla(['Fecha', 'Pagado con', 'Nota', 'Valor', 'Saldo después'],
        cuenta.pagos.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map(p => {
          acum += p.val
          return [fecha(p.date), p.cuenta || '-', p.note || '-', cop(p.val), cop(Math.max(cuenta.total - acum, 0))]
        }), [3, 4])
    } else {
      doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...TAUPE).text('Todavía no hay pagos registrados.', M, y + 6)
      y += 26
    }
  }

  if (c.note) {
    room(40)
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...CHAR).text(doc.splitTextToSize('Nota: ' + c.note, W - 2 * M), M, y + 4)
    y += 24
  }

  // --------------------------------- Pie ---------------------------------
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...TAUPE)
      .text(negocio + ' · Compra ' + c.codigo + ' · generada el ' + fecha(today()), M, H - 20)
      .text('Página ' + i + ' de ' + n, W - M, H - 20, { align: 'right' })
  }
  return doc.output('blob')
}
