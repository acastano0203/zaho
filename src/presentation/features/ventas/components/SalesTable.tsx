import { useApp } from '../../../store/AppStore'
import { useUI } from '../../../store/UIStore'
import { DataTable, type Column } from '../../../components/ui/DataTable'
import { Button } from '../../../components/ui/Button'
import { Pill } from '../../../components/ui/Display'
import { RowActions } from '../../../components/ui/RowActions'
import { IconDownload, WaIcon } from '../../../components/ui/Icons'
import { Spinner } from '../../../components/ui/PdfCard'
import { usePdfDownload } from '../../../lib/usePdfDownload'
import { buildInvoicePdf, invoiceFileName } from '../services/invoicePdf'
import { useSaleActions } from '../hooks/useSales'
import { fd } from '../../../../shared/lib/dates'
import { cop, plural } from '../../../../shared/lib/format'
import { comName, itemsLabel, payColor, payLabel } from '../../../lib/selectors'
import type { useSalesList } from '../hooks/useSales'

type Row = ReturnType<typeof useSalesList>['rows'][number]

export function SalesTable({ rows }: { rows: Row[] }) {
  const { data, carRows } = useApp()
  const pdf = usePdfDownload()
  const ui = useUI()
  const { remove } = useSaleActions()
  const view = (r: Row) => ui.openDrawer({ type: 'saleDetail', id: r.sale.id })

  const columns: Column<Row>[] = [
    { key: 'date', header: 'Fecha', width: '72px', render: r => <span className="text-taupe">{fd(r.sale.date)}</span> },
    { key: 'client', header: 'Cliente', width: 'minmax(150px,1.2fr)', primary: true,
      render: r => <button type="button" onClick={() => view(r)} className="max-w-full truncate text-left font-semibold text-ink underline decoration-sand-dark underline-offset-[3px] hover:decoration-char">{r.sale.client}</button> },
    { key: 'com', header: 'Comercial', width: '130px', render: r => comName(data, r.sale.com) },
    { key: 'prods', header: 'Productos', width: 'minmax(200px,2fr)', render: r => <span className="text-taupe" title={itemsLabel(data, r.sale)}>{itemsLabel(data, r.sale)}</span> },
    { key: 'total', header: 'Total', width: '110px', align: 'right', render: r => <span className="font-semibold text-ink">{cop(r.total)}{r.sale.notas?.length ? <span className="ml-1 text-xs font-normal text-bad" title="Tiene notas crédito: total neto">NC</span> : null}</span> },
    { key: 'cost', header: 'Costo', width: '100px', align: 'right', hideMobile: true, render: r => <span className="text-taupe">{cop(r.cost)}</span> },
    { key: 'util', header: 'Utilidad', width: '110px', align: 'right', render: r => <span className="font-semibold text-util">{cop(r.util)} <span className="font-normal md:hidden">· {r.utilPct}%</span></span> },
    { key: 'pct', header: '%', width: '56px', align: 'right', hideMobile: true, render: r => <span className="text-util">{r.utilPct}%</span> },
    { key: 'pay', header: 'Pago', width: '120px', render: r => <Pill color={payColor(r.sale)}>{payLabel(r.sale)}</Pill> },
    { key: 'st', header: 'Estado', width: '170px', badge: true, render: r => <Pill color={r.status.color}>{r.status.label}</Pill> },
  ]

  return (
    <DataTable exportar={{ title: 'Ventas' }} columns={columns} rows={rows} rowKey={r => r.sale.id} minWidth={1440} actionsWidth="210px"
      actions={r => (
        <RowActions name={'venta ' + r.sale.id}
          onDelete={() => ui.openModal({ type: 'confirm', title: '¿Seguro que quieres anular la venta ' + r.sale.id + '?', cta: 'Sí, anular venta', cancel: 'No, volver',
            message: 'Venta a ' + (r.sale.client || 'Cliente mostrador') + ' por ' + cop(r.total) + '. Se devuelven ' + plural(r.sale.items.reduce((a, i) => a + i.qty, 0), 'unidad', 'unidades') + ' al inventario' + (r.sale.pay === 'contado' ? ', sale el dinero que había entrado' : '') + (r.car ? ' y se borra su cuenta en Cartera con todos sus abonos' : '') + '. Esta acción no se puede deshacer.',
            onConfirm: () => remove(r.sale.id) })}>
          <Button size="sm" onClick={() => view(r)} aria-label={'Ver detalle de la venta ' + r.sale.id}>Ver</Button>
          <Button size="sm" disabled={!!pdf.busy} title={'Descargar factura ' + r.sale.id + ' (PDF)'} aria-label={'Descargar factura ' + r.sale.id}
            onClick={() => pdf.download(r.sale.id, () => buildInvoicePdf(data, r.sale, carRows.find(x => x.c.saleId === r.sale.id)), invoiceFileName(r.sale), 'Factura ' + r.sale.id)}>
            {pdf.busy === r.sale.id ? <Spinner /> : <IconDownload size={15} />}Factura
          </Button>
          <Button size="sm" variant="ghost" className="md:w-8 md:px-0" title="Enviar factura por WhatsApp" aria-label={'Enviar factura ' + r.sale.id + ' por WhatsApp'}
            onClick={() => ui.openModal({ type: 'invoice', id: r.sale.id })}>
            <WaIcon size={14} /><span className="md:hidden">Enviar</span>
          </Button>
        </RowActions>
      )} />
  )
}
