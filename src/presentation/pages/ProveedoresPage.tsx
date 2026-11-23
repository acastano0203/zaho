import { useUI } from '../store/UIStore'
import { useSession } from '../store/SessionStore'
import { Button } from '../components/ui/Button'
import { IconPlus } from '../components/ui/Icons'
import { PageHeader } from '../components/ui/PageHeader'
import { Empty } from '../components/ui/Display'
import { SuppliersTable } from '../features/proveedores/components/SuppliersTable'
import { useSuppliersView } from '../features/proveedores/hooks/useSuppliers'

/** Datos de los proveedores. Las compras y lo que se les debe están en Compras. */
export default function ProveedoresPage() {
  const v = useSuppliersView()
  const ui = useUI()
  const { can } = useSession()

  return (
    <>
      <PageHeader title="Proveedores" sub={v.summary}
        actions={can('proveedores.crear') && <Button variant="dark" onClick={() => ui.openModal({ type: 'supplier' })}><IconPlus size={16} />Nuevo proveedor</Button>} />
      {v.suppliers.length
        ? <SuppliersTable rows={v.suppliers} />
        : <Empty>Aún no hay proveedores. También se crean solos al registrar una compra o los saldos iniciales.</Empty>}
    </>
  )
}
