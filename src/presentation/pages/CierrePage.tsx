import { useState } from 'react'
import { useApp } from '../store/AppStore'
import { PageHeader } from '../components/ui/PageHeader'
import { Button } from '../components/ui/Button'
import { Empty, SubTitle } from '../components/ui/Display'
import { IconDownload } from '../components/ui/Icons'
import { fl } from '../../shared/lib/dates'
import { useRemote } from '../features/contable/hooks/useRemote'
import { BalanceCierre, EstadoResultados, MovimientoCuentas, RangoFechas, ResumenOperacion, rangoDe, type Rango } from '../features/reportes/components/Contable'
import { exportarCierrePdf } from '../features/reportes/services/cierrePdf'

/** Reporte final del ejercicio: todo lo que hizo la app en el periodo, exportable a PDF */
export default function CierrePage() {
  const { data, toast } = useApp()
  const [sel, setRango] = useState<Rango>(() => rangoDe('apertura', data.apertura?.fecha))
  // Los periodos predefinidos se recalculan siempre: si la app quedó abierta desde ayer o la fecha
  // de apertura llegó después de abrir la página, el rango sigue siendo el correcto
  const rango = sel.preset === 'rango' ? sel : rangoDe(sel.preset, data.apertura?.fecha, sel)
  const [busy, setBusy] = useState(false)
  const rep = useRemote(r => r.contable.reporte(rango.desde, rango.hasta), [rango.desde, rango.hasta])

  const pdf = async () => {
    if (!rep.value) return
    setBusy(true)
    try { await exportarCierrePdf(rep.value) }
    catch (e) { toast('No se pudo generar el PDF: ' + (e instanceof Error ? e.message : String(e))) }
    finally { setBusy(false) }
  }

  return (
    <>
      <PageHeader title="Cierre del ejercicio" sub={'Del ' + fl(rango.desde) + ' al ' + fl(rango.hasta)}
        actions={<Button variant="dark" disabled={!rep.value || busy} onClick={() => void pdf()}><IconDownload size={16} />{busy ? 'Generando…' : 'Exportar a PDF'}</Button>} />
      <RangoFechas value={rango} onChange={setRango} apertura={data.apertura?.fecha} />
      {data.apertura === null && <Empty className="mb-4">Todavía no se han cargado los saldos iniciales.</Empty>}
      {rep.error && <Empty>{rep.error}</Empty>}
      {rep.loading && !rep.value && <p className="text-[13px] text-taupe">Calculando…</p>}
      {rep.loading && rep.value && <p className="text-[12px] text-taupe" aria-live="polite">Actualizando cifras…</p>}
      {rep.value && (
        <div className={'flex flex-col ' + (rep.loading ? 'opacity-60' : '')}>
          <SubTitle className="mt-0">a) Estado de resultados</SubTitle>
          <EstadoResultados rep={rep.value} completo />
          <SubTitle>b) Balance al {fl(rango.hasta)}</SubTitle>
          <BalanceCierre rep={rep.value} />
          <SubTitle>c) Movimiento de cada cuenta</SubTitle>
          <MovimientoCuentas rep={rep.value} />
          <SubTitle>d) Resumen de la operación</SubTitle>
          <ResumenOperacion rep={rep.value} />
        </div>
      )}
    </>
  )
}
