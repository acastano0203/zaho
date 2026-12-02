import { useState } from 'react'
import { useApp } from '../store/AppStore'
import { useSession } from '../store/SessionStore'
import { PageHeader } from '../components/ui/PageHeader'
import { Button } from '../components/ui/Button'
import { Card, Empty, Pill, Row, Stat } from '../components/ui/Display'
import { Drawer } from '../components/ui/Drawer'
import { Segmented } from '../components/ui/Segmented'
import { DataTable, type Column } from '../components/ui/DataTable'
import { IconDownload, IconPlus } from '../components/ui/Icons'
import { C } from '../../shared/lib/constants'
import { fd, fl } from '../../shared/lib/dates'
import { cop } from '../../shared/lib/format'
import type { Compra, CuentaPagar } from '../../domain/entities/contable'
import { useRemote } from '../features/contable/hooks/useRemote'
import { CompraDrawer } from '../features/compras/components/CompraDrawer'
import { PagoProveedorModal } from '../features/compras/components/PagoProveedorModal'
import { buildCompraPdf, compraFileName } from '../features/compras/services/compraPdf'
import { downloadBlob } from '../lib/download'

const ESTADO: Record<CuentaPagar['estado'], [string, string]> = { pendiente: ['Pendiente', C.warn], vencida: ['Vencida', C.bad], pagada: ['Pagada', C.ok] }

/** Compras (facturas de proveedores), cuentas por pagar y pagos a proveedores */
export default function ComprasPage() {
  const { data, toast } = useApp()
  const { can } = useSession()
  const [view, setView] = useState<'facturas' | 'pagar'>('facturas')
  const [nueva, setNueva] = useState(false)
  // Se guarda solo el id: así el detalle abierto se actualiza cuando la base trae la compra editada
  const [detalleId, setDetalleId] = useState<string | null>(null)
  const [editar, setEditar] = useState<Compra | null>(null)
  const [pagar, setPagar] = useState<CuentaPagar | null>(null)
  const compras = useRemote(r => r.contable.compras())
  const cuentas = useRemote(r => r.contable.cuentasPagar())
  const lista = compras.value ?? []
  const detalle = detalleId ? lista.find(c => c.id === detalleId) ?? null : null
  const setDetalle = (c: Compra | null) => setDetalleId(c?.id ?? null)
  const deudas = cuentas.value ?? []
  const pendientes = deudas.filter(d => d.saldo > 0)
  const sinApertura = data.apertura === null
  const [generando, setGenerando] = useState<string | null>(null)
  /** Descarga la factura de compra en PDF, con el estado de su cuenta por pagar si es a crédito */
  const descargar = async (c: Compra) => {
    setGenerando(c.id)
    try {
      downloadBlob(compraFileName(c), await buildCompraPdf(data, c, deudas.find(d => d.compra === c.codigo)))
    } catch (e) {
      toast('No se pudo generar el PDF: ' + String((e as Error)?.message || e))
    } finally {
      setGenerando(null)
    }
  }
  const pdfBtn = (c: Compra, label = false) => (
    <Button size="sm" variant={label ? undefined : 'ghost'} className={label ? '' : 'md:w-8 md:px-0'} disabled={generando === c.id}
      title="Descargar factura de compra (PDF)" aria-label={'Descargar factura de compra ' + c.codigo} onClick={() => descargar(c)}>
      <IconDownload size={15} /><span className={label ? '' : 'md:hidden'}>{generando === c.id ? 'Generando…' : 'Factura PDF'}</span>
    </Button>
  )

  const cCols: Column<Compra>[] = [
    { key: 'date', header: 'Fecha', width: '72px', render: c => <span className="text-taupe">{fd(c.date)}</span>, exportValue: c => c.date },
    { key: 'cod', header: 'Compra', width: '80px', render: c => c.codigo },
    { key: 'sup', header: 'Proveedor', width: 'minmax(150px,1.3fr)', primary: true,
      render: c => <button type="button" onClick={() => setDetalle(c)} className="max-w-full truncate text-left font-semibold text-ink underline decoration-sand-dark underline-offset-[3px]">{c.supplier}</button>,
      exportValue: c => c.supplier },
    { key: 'inv', header: 'Factura', width: '110px', render: c => c.invoice },
    { key: 'prods', header: 'Productos', width: 'minmax(180px,2fr)', render: c => <span className="text-taupe">{c.lines.map(l => l.producto + ' ×' + l.qty).join(', ')}</span> },
    { key: 'total', header: 'Total', width: '120px', align: 'right', render: c => <span className="font-semibold">{cop(c.total)}</span>, exportValue: c => c.total },
    { key: 'pay', header: 'Pago', width: '150px', badge: true,
      render: c => <Pill color={c.pay === 'contado' ? C.ok : C.warn}>{c.pay === 'contado' ? 'Contado · ' + (c.cuenta ?? '') : 'Crédito'}</Pill> },
  ]
  const pCols: Column<CuentaPagar>[] = [
    { key: 'sup', header: 'Proveedor', width: 'minmax(150px,1.3fr)', primary: true, render: d => <span className="font-semibold">{d.supplier}</span>, exportValue: d => d.supplier },
    { key: 'ref', header: 'Origen', width: 'minmax(140px,1fr)', render: d => <span className="text-taupe">{d.inicial ? 'Saldo inicial' : (d.compra ?? '') + ' · factura ' + (d.invoice ?? '')}</span> },
    { key: 'date', header: 'Fecha', width: '72px', hideMobile: true, render: d => <span className="text-taupe">{fd(d.date)}</span>, exportValue: d => d.date },
    { key: 'due', header: 'Vence', width: '72px', render: d => <span className="text-taupe">{d.due ? fd(d.due) : '—'}</span>, exportValue: d => d.due ?? '' },
    { key: 'total', header: 'Valor', width: '110px', align: 'right', render: d => cop(d.total), exportValue: d => d.total },
    { key: 'paid', header: 'Pagado', width: '110px', align: 'right', render: d => cop(d.paid), exportValue: d => d.paid },
    { key: 'saldo', header: 'Saldo', width: '110px', align: 'right', render: d => <span className="font-semibold">{cop(d.saldo)}</span>, exportValue: d => d.saldo },
    { key: 'st', header: 'Estado', width: '100px', badge: true, render: d => <Pill color={ESTADO[d.estado][1]}>{ESTADO[d.estado][0]}</Pill> },
  ]

  return (
    <>
      <PageHeader title="Compras"
        sub={lista.length + ' facturas · por pagar ' + cop(pendientes.reduce((a, d) => a + d.saldo, 0)) + ' a ' + new Set(pendientes.map(d => d.supplierId)).size + ' proveedores'}
        actions={
          <>
            <Segmented full label="Vista" value={view} onChange={setView} options={[{ value: 'facturas', label: 'Facturas' }, { value: 'pagar', label: 'Cuentas por pagar' }]} />
            {can('compras.crear') && <Button variant="dark" disabled={sinApertura} title={sinApertura ? 'Primero carga los saldos iniciales' : undefined} onClick={() => setNueva(true)}><IconPlus size={16} />Nueva compra</Button>}
          </>
        } />
      {sinApertura && <Empty className="mb-4">Primero carga los <b>saldos iniciales</b> (menú Saldos iniciales). Después podrás registrar compras.</Empty>}
      {(compras.error || cuentas.error) && <Empty className="mb-4">{compras.error || cuentas.error}</Empty>}
      {(compras.loading || cuentas.loading) && (compras.value || cuentas.value) && <p className="mb-2 text-[12px] text-taupe" aria-live="polite">Actualizando…</p>}

      {view === 'facturas' && (lista.length
        ? <DataTable exportar={{ title: 'Compras' }} columns={cCols} rows={lista} rowKey={c => c.id} minWidth={1000} actionsWidth={can('compras.editar') ? '180px' : '110px'} onRowOpen={setDetalle}
            actions={c => (
              <div className="flex gap-1.5">
                <Button size="sm" onClick={() => setDetalle(c)}>Ver</Button>
                {can('compras.editar') && <Button size="sm" onClick={() => setEditar(c)}>Editar</Button>}
                {pdfBtn(c)}
              </div>
            )} />
        : !compras.loading && <Empty>Todavía no hay compras. Usa “+ Nueva compra” para registrar la primera factura.</Empty>)}

      {view === 'pagar' && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <Stat label="Saldo por pagar" value={cop(pendientes.reduce((a, d) => a + d.saldo, 0))} />
            <Stat label="Cuentas pendientes" value={pendientes.length} />
            <Stat label="Vencidas" value={deudas.filter(d => d.estado === 'vencida').length} />
          </div>
          {deudas.length
            ? <DataTable exportar={{ title: 'Cuentas por pagar' }} columns={pCols} rows={deudas} rowKey={d => d.id} minWidth={1000} actionsWidth="130px"
                actions={d => {
                  const c = d.compra ? lista.find(x => x.codigo === d.compra) : undefined
                  return (
                    <div className="flex gap-1.5">
                      {d.saldo > 0 && can('compras.crear') && <Button size="sm" variant="dark" onClick={() => setPagar(d)}>Pagar</Button>}
                      {c && pdfBtn(c)}
                    </div>
                  )
                }} />
            : !cuentas.loading && <Empty>No hay cuentas por pagar. Se crean con las compras a crédito y con los saldos iniciales.</Empty>}
        </>
      )}

      {nueva && <CompraDrawer onClose={() => setNueva(false)} />}
      {editar && <CompraDrawer compra={editar} due={deudas.find(d => d.compra === editar.codigo)?.due} onClose={() => setEditar(null)} />}
      {pagar && <PagoProveedorModal cuenta={pagar} onClose={() => setPagar(null)} />}
      {detalle && (
        <Drawer wide kicker={fl(detalle.date) + ' · ' + detalle.codigo} title={detalle.supplier + ' · factura ' + detalle.invoice} onClose={() => setDetalle(null)}>
          <div className="flex flex-wrap items-center gap-2">
            <Pill big color={detalle.pay === 'contado' ? C.ok : C.warn}>{detalle.pay === 'contado' ? 'Contado · pagado con ' + detalle.cuenta : 'Crédito · cuenta por pagar'}</Pill>
            <span className="ml-auto flex gap-2">
              {pdfBtn(detalle, true)}
              {can('compras.editar') && <Button size="sm" onClick={() => { setEditar(detalle); setDetalle(null) }}>Editar compra</Button>}
            </span>
          </div>
          <div className="rounded-md border border-linen bg-white">
            {detalle.lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t border-line px-3 py-2.5 first:border-t-0">
                <span className="font-semibold text-ink">{l.producto}</span>
                <span className="text-right font-semibold tabular">{cop(l.subtotal)}</span>
                <span className="text-xs text-taupe tabular">{l.qty} × {cop(l.cost)} · contado {cop(l.price)} · crédito {cop(l.priceCredit)}</span>
              </div>
            ))}
          </div>
          <Card className="px-4 py-1"><Row strong label="Total de la factura" value={cop(detalle.total)} /></Card>
          {detalle.note && <span className="text-[13px] text-taupe">{detalle.note}</span>}
        </Drawer>
      )}
    </>
  )
}
