import type { ReporteEjercicio } from '../../../../domain/entities/contable'
import { fl, today } from '../../../../shared/lib/dates'
import { cop } from '../../../../shared/lib/format'
import { labelEntrada, labelSalida } from './etiquetas'

const INK: [number, number, number] = [43, 40, 38]
const CHAR: [number, number, number] = [62, 58, 56]
const TAUPE: [number, number, number] = [138, 131, 124]
const pct = (v: number) => v.toLocaleString('es-CO', { maximumFractionDigits: 1 }) + '%'
const anio = (s: string) => s.slice(0, 4)
const fecha = (s: string) => fl(s) + ' de ' + anio(s)

/** Reporte final del ejercicio en PDF (jsPDF se carga solo cuando se usa) */
export async function exportarCierrePdf(rep: ReporteEjercicio, negocio = 'ZAHO') {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const M = 40
  let y = 48

  const last = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
  const titulo = (t: string) => {
    if (y > doc.internal.pageSize.getHeight() - 120) { doc.addPage(); y = 48 }
    doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(...INK).text(t, M, y)
    y += 8
  }
  /** Tabla de dos columnas (concepto, valor). `fuertes`: filas en negrita */
  const estado = (rows: [string, number | string][], fuertes: number[] = [], subs: number[] = []) => {
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, theme: 'plain',
      body: rows.map(([a, b]) => [a, typeof b === 'number' ? cop(b) : b]),
      styles: { fontSize: 9.5, cellPadding: { top: 4, bottom: 4, left: 4, right: 4 }, textColor: CHAR },
      columnStyles: { 1: { halign: 'right', cellWidth: 140 } },
      didParseCell: h => {
        if (fuertes.includes(h.row.index)) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.textColor = INK; h.cell.styles.lineWidth = { top: 0.8 }; h.cell.styles.lineColor = CHAR }
        if (subs.includes(h.row.index)) { h.cell.styles.textColor = TAUPE; h.cell.styles.fontSize = 8.5; if (h.column.index === 0) h.cell.styles.cellPadding = { left: 18, top: 3, bottom: 3, right: 4 } }
      },
    })
    y = last() + 22
  }
  const tabla = (head: string[], body: string[][], right: number[] = []) => {
    autoTable(doc, {
      startY: y, margin: { left: M, right: M }, head: [head], body,
      styles: { fontSize: 8.5, cellPadding: 4, textColor: CHAR },
      headStyles: { fillColor: CHAR, textColor: [251, 249, 246], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [247, 244, 240] },
      columnStyles: Object.fromEntries(right.map(i => [i, { halign: 'right' as const }])),
      didParseCell: h => { if (h.section === 'head' && right.includes(h.column.index)) h.cell.styles.halign = 'right' },
    })
    y = last() + 22
  }

  // Encabezado
  doc.setFont('helvetica', 'bold').setFontSize(16).setTextColor(...INK).text(negocio + ' · Reporte final del ejercicio', M, y)
  y += 16
  doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(...TAUPE)
    .text('Del ' + fecha(rep.desde) + ' al ' + fecha(rep.hasta) + ' · generado el ' + fecha(today()), M, y)
  y += 26

  // a) Estado de resultados
  const r = rep.resultados
  titulo('a) Estado de resultados')
  const er: [string, number | string][] = [
    ['Ventas de contado', r.ventas_contado], ['+ Ventas a crédito', r.ventas_credito],
    ...((r.notas_credito ?? 0) > 0 ? [['- Notas crédito (devoluciones y rebajas)', r.notas_credito ?? 0] as [string, number]] : []),
    ['= Total ventas', r.ventas],
    ['- Costo de lo vendido', r.costo_ventas], ['= Utilidad bruta (margen ' + pct(r.margen_bruto) + ')', r.utilidad_bruta],
    ['- Gastos', r.gastos], ...r.gastos_detalle.map(g => [g.concepto, g.valor] as [string, number]),
  ]
  const subs = r.gastos_detalle.map((_, i) => ((r.notas_credito ?? 0) > 0 ? 7 : 6) + i)
  if (r.otros_ingresos > 0) er.push(['+ Otros ingresos (recargos por mora)', r.otros_ingresos])
  er.push(['= Utilidad neta (margen ' + pct(r.margen_neto) + ')', r.utilidad_neta])
  estado(er, [2, 4, er.length - 1], subs)

  // b) Balance al cierre
  const b = rep.balance
  titulo('b) Balance al ' + fecha(rep.hasta))
  estado([
    ['ACTIVOS', ''], ...b.cuentas.map(c => [c.nombre, c.saldo] as [string, number]), ['Inventario', b.inventario], ['Cartera clientes', b.cartera],
    ['Total activos', b.activos],
  ], [0, b.cuentas.length + 3])
  estado([['PASIVOS', ''], ['Cuentas por pagar a proveedores', b.pasivos], ['Total pasivos', b.pasivos]], [0, 2])
  estado([['PATRIMONIO = Activos - Pasivos', b.patrimonio]], [0])
  const q = rep.cuadre
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...(q.diferencia === 0 ? [122, 139, 111] as [number, number, number] : [166, 90, 74] as [number, number, number]))
    .text('Cuadre: patrimonio al inicio ' + cop(q.patrimonio_inicial) + ' + utilidad neta ' + cop(q.utilidad_neta) + ' = ' + cop(q.esperado)
      + (q.diferencia === 0 ? '  · cuadra' : '  · diferencia ' + cop(q.diferencia)), M, y - 10)
  const invOk = !q.inventario_diferencia && !q.productos_descuadrados
  doc.setTextColor(...(invOk ? [122, 139, 111] as [number, number, number] : [166, 90, 74] as [number, number, number]))
    .text(invOk ? 'Inventario: cuadra con su historial de compras y ventas' : 'Inventario descuadrado: ' + cop(q.inventario_diferencia ?? 0), M, y + 2)
  y += 24

  // c) Movimiento de cada cuenta
  titulo('c) Movimiento de cada cuenta')
  for (const c of rep.cuentas) {
    const filas: [string, number][] = [['Saldo inicial', c.saldo_inicial], ['+ Entradas', c.total_entradas]]
    const sub: number[] = []
    for (const [k, v] of Object.entries(c.entradas)) { sub.push(filas.length); filas.push([labelEntrada(k), v]) }
    filas.push(['- Salidas', c.total_salidas])
    for (const [k, v] of Object.entries(c.salidas)) { sub.push(filas.length); filas.push([labelSalida(k), v]) }
    filas.push(['= Saldo final', c.saldo_final])
    doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...CHAR).text(c.nombre, M, y + 4)
    y += 10
    estado(filas, [0, filas.length - 1], sub)
  }

  // d) Resumen de la operación
  const s = rep.resumen
  titulo('d) Resumen de la operación')
  estado([['Total comprado (' + s.num_compras + ' facturas)', s.total_comprado], ['Total vendido (' + s.num_ventas + ' ventas)', s.total_vendido], ['Total de gastos', s.total_gastos]])
  titulo('Top 10 productos más vendidos')
  if (s.top_productos.length) tabla(['#', 'Producto', 'Unidades', 'Valor vendido'], s.top_productos.map((t, i) => [String(i + 1), t.nombre, String(t.unidades), cop(t.valor)]), [2, 3])
  else { doc.setFontSize(9).setTextColor(...TAUPE).text('No hubo ventas en el periodo.', M, y + 6); y += 26 }
  titulo('Clientes con saldo pendiente · ' + cop(b.cartera))
  if (b.clientes.length) tabla(['Cliente', 'Debe'], b.clientes.map(c => [c.nombre, cop(c.saldo)]), [1])
  else { doc.setFontSize(9).setTextColor(...TAUPE).text('Ningún cliente debe.', M, y + 6); y += 26 }
  titulo('Proveedores con saldo pendiente · ' + cop(b.pasivos))
  if (b.proveedores.length) tabla(['Proveedor', 'Se le debe'], b.proveedores.map(c => [c.nombre, cop(c.saldo)]), [1])
  else { doc.setFontSize(9).setTextColor(...TAUPE).text('No se le debe a ningún proveedor.', M, y + 6); y += 26 }

  // Pie de página
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...TAUPE)
      .text(negocio + ' · Cierre ' + rep.desde + ' a ' + rep.hasta, M, doc.internal.pageSize.getHeight() - 20)
      .text('Página ' + i + ' de ' + n, W - M, doc.internal.pageSize.getHeight() - 20, { align: 'right' })
  }
  doc.save('cierre-ejercicio-' + rep.desde + '-a-' + rep.hasta + '.pdf')
}
