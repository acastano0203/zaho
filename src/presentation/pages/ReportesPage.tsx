import { useState } from 'react'
import { useApp } from '../store/AppStore'
import { PageHeader } from '../components/ui/PageHeader'
import { Empty, SubTitle } from '../components/ui/Display'
import { Segmented } from '../components/ui/Segmented'
import { fl } from '../../shared/lib/dates'
import { ReportCartera } from '../features/reportes/components/ReportCartera'
import { useReports } from '../features/reportes/hooks/useReports'
import { EstadoResultados, RangoFechas, ResumenActivos, rangoDe, type Rango } from '../features/reportes/components/Contable'
import { useRemote } from '../features/contable/hooks/useRemote'

/** Reportes por rango de fechas: estado de resultados y resumen de activos (y seguimiento de cartera) */
export default function ReportesPage() {
  const { data } = useApp()
  const [rv, setRv] = useState<'resultados' | 'cartera'>('resultados')
  const [sel, setRango] = useState<Rango>(() => rangoDe('mes', data.apertura?.fecha))
  // Los periodos predefinidos se recalculan siempre: si la app quedó abierta desde ayer o la fecha
  // de apertura llegó después de abrir la página, el rango sigue siendo el correcto
  const rango = sel.preset === 'rango' ? sel : rangoDe(sel.preset, data.apertura?.fecha, sel)
  const rep = useRemote(r => r.contable.reporte(rango.desde, rango.hasta), [rango.desde, rango.hasta])
  const r = useReports('todo', 'unidades')

  return (
    <>
      <PageHeader title="Reportes" sub={'Del ' + fl(rango.desde) + ' al ' + fl(rango.hasta)}
        actions={<Segmented full label="Reporte" value={rv} onChange={setRv} options={[{ value: 'resultados', label: 'Resultados y activos' }, { value: 'cartera', label: 'Cartera' }]} />} />
      {rv === 'resultados' && (
        <>
          <RangoFechas value={rango} onChange={setRango} apertura={data.apertura?.fecha} />
          {rep.error && <Empty>{rep.error}</Empty>}
          {rep.loading && !rep.value && <p className="text-[13px] text-taupe">Calculando…</p>}
          {rep.loading && rep.value && <p className="text-[12px] text-taupe" aria-live="polite">Actualizando cifras…</p>}
          {rep.value && (
            <div className={rep.loading ? 'opacity-60' : ''}>
              <SubTitle className="mt-0">Estado de resultados</SubTitle>
              <EstadoResultados rep={rep.value} />
              <SubTitle>Resumen de activos</SubTitle>
              <ResumenActivos b={rep.value.balance} fecha={rango.hasta} />
            </div>
          )}
        </>
      )}
      {rv === 'cartera' && <ReportCartera r={r.cartera} />}
    </>
  )
}
