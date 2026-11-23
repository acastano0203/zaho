import { useState } from 'react'
import { useApp } from '../store/AppStore'
import { useUI } from '../store/UIStore'
import { useSession } from '../store/SessionStore'
import { PageHeader } from '../components/ui/PageHeader'
import { Button } from '../components/ui/Button'
import { Empty } from '../components/ui/Display'
import { Segmented } from '../components/ui/Segmented'
import { IconMinus, IconTransfer } from '../components/ui/Icons'
import { cop } from '../../shared/lib/format'
import { CuentasCards } from '../features/caja/components/CuentasCards'
import { LibroCaja } from '../features/caja/components/LibroCaja'
import { ArqueosTable } from '../features/caja/components/ArqueosTable'
import { GastoModal } from '../features/caja/components/GastoModal'
import { GastosTable } from '../features/caja/components/GastosTable'
import { useCaja } from '../features/caja/hooks/useCaja'

type View = 'libro' | 'gastos' | 'arqueos'

/** Caja, Nequi y Bancolombia: saldos calculados desde los movimientos de dinero, gastos, traslados y arqueos */
export default function CajaPage() {
  const { data } = useApp()
  const ui = useUI()
  const { can } = useSession()
  const [view, setView] = useState<View>('libro')
  const [gasto, setGasto] = useState(false)
  const caja = useCaja()
  const gastos = data.salidas.filter(g => g.tipo !== 'prestamo')
  const sinApertura = data.apertura === null

  return (
    <>
      <PageHeader title="Caja" sub={'Disponible ' + cop(caja.total) + ' · hoy entró ' + cop(caja.entradasHoy) + ' y salió ' + cop(caja.salidasHoy)}
        actions={can('caja.crear') && (
          <>
            <Button disabled={sinApertura} onClick={() => ui.openModal({ type: 'cajaTraslado' })}><IconTransfer size={16} />Traslado entre cuentas</Button>
            <Button variant="dark" disabled={sinApertura} onClick={() => setGasto(true)}><IconMinus size={16} />Registrar gasto</Button>
          </>
        )} />
      {sinApertura && <Empty className="mb-4">Primero carga los <b>saldos iniciales</b> (menú Saldos iniciales): ahí va el dinero con el que arranca cada cuenta.</Empty>}

      <CuentasCards />

      <div className="mb-4">
        <Segmented full label="Vista de caja" value={view} onChange={setView} options={[
          { value: 'libro', label: 'Movimientos' },
          { value: 'gastos', label: 'Gastos · ' + gastos.length },
          { value: 'arqueos', label: 'Arqueos' },
        ]} />
      </div>

      {view === 'libro' && <LibroCaja />}
      {view === 'gastos' && (gastos.length ? <GastosTable rows={gastos} /> : <Empty>Sin gastos registrados. Usa “Registrar gasto”.</Empty>)}
      {view === 'arqueos' && <ArqueosTable />}

      {gasto && <GastoModal onClose={() => setGasto(false)} />}
    </>
  )
}
