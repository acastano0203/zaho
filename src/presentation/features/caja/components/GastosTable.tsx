import { useUI } from '../../../store/UIStore'
import { useSession } from '../../../store/SessionStore'
import { DataTable, type Column } from '../../../components/ui/DataTable'
import { Pill, Stat } from '../../../components/ui/Display'
import { RowActions } from '../../../components/ui/RowActions'
import { useSalidaActions } from '../../salidas/hooks/useSalidas'
import { C, TIPOS } from '../../../../shared/lib/constants'
import { fd, today } from '../../../../shared/lib/dates'
import { cop } from '../../../../shared/lib/format'
import type { Salida } from '../../../../domain/entities'

const concepto = (g: Salida) => g.concepto ?? (g.tipo === 'otro' && g.otro ? g.otro : TIPOS[g.tipo])

/** Gastos con su concepto; borrar un gasto devuelve el dinero a su cuenta */
export function GastosTable({ rows }: { rows: Salida[] }) {
  const ui = useUI()
  const { can } = useSession()
  const { remove } = useSalidaActions()
  const T = today().slice(0, 7)
  const porConcepto = Object.entries(rows.filter(g => g.date.slice(0, 7) === T).reduce<Record<string, number>>((m, g) => ((m[concepto(g)] = (m[concepto(g)] ?? 0) + g.val), m), {}))
    .sort((a, b) => b[1] - a[1])

  const columns: Column<Salida>[] = [
    { key: 'date', header: 'Fecha', width: '72px', render: g => <span className="text-taupe">{fd(g.date)}</span>, exportValue: g => g.date },
    { key: 'con', header: 'Concepto', width: '150px', badge: true, render: g => <Pill color={C.bad}>{concepto(g)}</Pill>, exportValue: g => concepto(g) },
    { key: 'desc', header: 'Detalle', width: 'minmax(200px,2fr)', primary: true, render: g => <span title={g.desc}>{g.desc}</span> },
    { key: 'val', header: 'Valor', width: '120px', align: 'right', render: g => <span className="font-semibold text-ink">{cop(g.val)}</span>, exportValue: g => g.val },
    { key: 'met', header: 'Medio de pago', width: '130px', render: g => g.met },
  ]
  return (
    <>
      {porConcepto.length > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {porConcepto.map(([k, v]) => <Stat key={k} label={k + ' · este mes'} value={cop(v)} />)}
        </div>
      )}
      <DataTable exportar={{ title: 'Gastos' }} columns={columns} rows={rows} rowKey={g => g.id} minWidth={820} actionsWidth="48px"
        actions={g => can('caja.eliminar') ? (
          <RowActions name={'gasto ' + g.id}
            onDelete={() => ui.openModal({ type: 'confirm', title: 'Eliminar gasto ' + g.id, cta: 'Eliminar',
              message: 'Se borra el gasto de ' + cop(g.val) + ' (' + concepto(g) + ') y el dinero vuelve a ' + g.met + '.', onConfirm: () => remove(g.id) })} />
        ) : null} />
    </>
  )
}
