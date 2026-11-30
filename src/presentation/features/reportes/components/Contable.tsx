import type { ReactNode } from 'react'
import { Box, Card, Empty, SubTitle } from '../../../components/ui/Display'
import { Field, Input } from '../../../components/ui/Field'
import { Segmented } from '../../../components/ui/Segmented'
import { DataTable, type Column } from '../../../components/ui/DataTable'
import { addDays, addMonths, fl, today } from '../../../../shared/lib/dates'
import { cop } from '../../../../shared/lib/format'
import type { Balance, ReporteEjercicio } from '../../../../domain/entities/contable'
import { labelEntrada, labelSalida } from '../services/etiquetas'

/* ------------------------------ Rango de fechas ------------------------------ */

export type Preset = 'mes' | 'anterior' | 'anio' | 'apertura' | 'rango'
export interface Rango { preset: Preset; desde: string; hasta: string }

export function rangoDe(preset: Preset, apertura: string | undefined, actual?: Rango): Rango {
  const T = today()
  const mes = T.slice(0, 7) + '-01'
  switch (preset) {
    case 'mes': return { preset, desde: mes, hasta: T }
    case 'anterior': { const d = addMonths(mes, -1); return { preset, desde: d, hasta: addDays(mes, -1) } }
    case 'anio': return { preset, desde: T.slice(0, 4) + '-01-01', hasta: T }
    case 'apertura': return { preset, desde: apertura ?? T.slice(0, 4) + '-01-01', hasta: T }
    default: return { preset, desde: actual?.desde ?? mes, hasta: actual?.hasta ?? T }
  }
}

export function RangoFechas({ value, onChange, apertura }: { value: Rango; onChange: (r: Rango) => void; apertura?: string }) {
  return (
    <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-end">
      <Segmented full label="Periodo" value={value.preset} onChange={p => onChange(rangoDe(p, apertura, value))} options={[
        { value: 'mes', label: 'Este mes' }, { value: 'anterior', label: 'Mes anterior' }, { value: 'anio', label: 'Este año' },
        { value: 'apertura', label: 'Desde la apertura' }, { value: 'rango', label: 'Rango' },
      ]} />
      <div className="grid grid-cols-2 gap-2.5 sm:w-[340px]">
        <Field label="Desde"><Input type="date" value={value.desde} onChange={e => onChange({ preset: 'rango', desde: e.target.value, hasta: value.hasta })} /></Field>
        <Field label="Hasta"><Input type="date" value={value.hasta} onChange={e => onChange({ preset: 'rango', desde: value.desde, hasta: e.target.value })} /></Field>
      </div>
    </div>
  )
}

/* ------------------------------ Líneas de estado ------------------------------ */

type Tono = 'normal' | 'total' | 'final' | 'sub'
function Linea({ label, value, op, tono = 'normal', extra }: { label: ReactNode; value: number; op?: '+' | '−' | '='; tono?: Tono; extra?: ReactNode }) {
  const cls = tono === 'final' ? 'border-t-2 border-char pt-3 font-bold text-ink text-[15px]'
    : tono === 'total' ? 'border-t border-char font-semibold text-ink'
    : tono === 'sub' ? 'border-t border-line pl-5 text-[13px] text-taupe' : 'border-t border-line text-ink'
  return (
    <div className={'flex items-center justify-between gap-3 py-2.5 first:border-t-0 ' + cls}>
      <span className="flex items-center gap-2"><span className="w-3 text-center text-taupe">{op}</span>{label}{extra && <span className="text-xs font-normal text-taupe">{extra}</span>}</span>
      <span className={'text-right tabular ' + (value < 0 ? 'text-bad' : '')}>{cop(value)}</span>
    </div>
  )
}
const pct = (v: number) => v.toLocaleString('es-CO', { maximumFractionDigits: 1 }) + '%'

/** Estado de resultados. `completo`: separa contado/crédito, detalla gastos por concepto y muestra márgenes. */
export function EstadoResultados({ rep, completo }: { rep: ReporteEjercicio; completo?: boolean }) {
  const r = rep.resultados
  return (
    <Card className="max-w-2xl px-4 py-2">
      {completo ? (
        <>
          <Linea label="Ventas de contado" value={r.ventas_contado} />
          <Linea op="+" label="Ventas a crédito" value={r.ventas_credito} />
          {(r.notas_credito ?? 0) > 0 && <Linea op="−" label="Notas crédito (devoluciones y rebajas)" value={r.notas_credito ?? 0} />}
          <Linea op="=" tono="total" label="Total ventas" value={r.ventas} />
        </>
      ) : <Linea label="Ventas" value={r.ventas} />}
      <Linea op="−" label="Costo de lo vendido" value={r.costo_ventas} />
      <Linea op="=" tono="total" label="Utilidad bruta" value={r.utilidad_bruta} extra={completo ? 'margen ' + pct(r.margen_bruto) : undefined} />
      <Linea op="−" label="Gastos" value={r.gastos} />
      {completo && r.gastos_detalle.map(g => <Linea key={g.concepto} tono="sub" label={g.concepto} value={g.valor} />)}
      {r.otros_ingresos > 0 && <Linea op="+" label="Otros ingresos (recargos por mora)" value={r.otros_ingresos} />}
      <Linea op="=" tono="final" label="Utilidad neta" value={r.utilidad_neta} extra={completo ? 'margen ' + pct(r.margen_neto) : undefined} />
    </Card>
  )
}

const banco = (b: Balance, nombre: string) => b.cuentas.find(c => c.nombre === nombre)?.saldo ?? 0

/** Resumen de activos: Caja + Bancos + Inventario + Cartera = Total activo */
export function ResumenActivos({ b, fecha }: { b: Balance; fecha: string }) {
  const caja = banco(b, 'Caja')
  return (
    <Card className="max-w-2xl px-4 py-2">
      <span className="py-1 text-xs text-taupe">Al {fl(fecha)}</span>
      <Linea label="Caja (efectivo)" value={caja} />
      <Linea op="+" label="Bancos (Nequi + Bancolombia)" value={b.caja - caja} extra={'Nequi ' + cop(banco(b, 'Nequi')) + ' · Bancolombia ' + cop(banco(b, 'Bancolombia'))} />
      <Linea op="+" label="Inventario (cantidad × costo)" value={b.inventario} />
      <Linea op="+" label="Cartera de clientes" value={b.cartera} />
      <Linea op="=" tono="final" label="Total activo" value={b.activos} />
    </Card>
  )
}

/** Balance al cierre: activos, pasivos y patrimonio, con el cuadre contra la utilidad */
export function BalanceCierre({ rep }: { rep: ReporteEjercicio }) {
  const b = rep.balance, q = rep.cuadre
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card className="px-4 py-2">
        <span className="py-1 text-[11px] uppercase tracking-[0.22em] text-char">Activos</span>
        {b.cuentas.map(c => <Linea key={c.id} label={c.nombre} value={c.saldo} />)}
        <Linea label="Inventario" value={b.inventario} />
        <Linea label="Cartera clientes" value={b.cartera} />
        <Linea tono="total" op="=" label="Total activos" value={b.activos} />
      </Card>
      <div className="flex flex-col gap-4">
        <Card className="px-4 py-2">
          <span className="py-1 text-[11px] uppercase tracking-[0.22em] text-char">Pasivos</span>
          <Linea label="Cuentas por pagar a proveedores" value={b.pasivos} />
          <Linea tono="total" op="=" label="Total pasivos" value={b.pasivos} />
        </Card>
        <Card dark className="px-4 py-3">
          <div className="flex items-center justify-between gap-3 font-display text-base text-cream">
            <span>Patrimonio = Activos − Pasivos</span><span className="tabular">{cop(b.patrimonio)}</span>
          </div>
        </Card>
        <Box warn={q.diferencia !== 0 || !!q.inventario_diferencia || !!q.productos_descuadrados}>
          <span className="text-[11px] uppercase tracking-[0.22em] text-char">Cuadre</span>
          <span className="text-[13px] text-ink tabular">
            Patrimonio al inicio del periodo {cop(q.patrimonio_inicial)} + utilidad neta {cop(q.utilidad_neta)} = <b>{cop(q.esperado)}</b>
          </span>
          <span className={'text-[13px] font-semibold ' + (q.diferencia === 0 ? 'text-ok' : 'text-bad')}>
            {q.diferencia === 0 ? '✓ Cuadra con el patrimonio al cierre' : 'Diferencia de ' + cop(q.diferencia) + ': avisa al administrador'}
          </span>
          <span className={'text-[13px] font-semibold ' + (!q.inventario_diferencia && !q.productos_descuadrados ? 'text-ok' : 'text-bad')}>
            {!q.inventario_diferencia && !q.productos_descuadrados
              ? '✓ Inventario cuadra con su historial (compras − ventas)'
              : 'Inventario descuadrado: ' + cop(q.inventario_diferencia ?? 0) + ' · ' + (q.productos_descuadrados ?? 0) + ' productos'}
          </span>
        </Box>
      </div>
    </div>
  )
}


/** Movimiento de cada cuenta: saldo inicial + entradas − salidas = saldo final */
export function MovimientoCuentas({ rep }: { rep: ReporteEjercicio }) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {rep.cuentas.map(c => (
        <Card key={c.id} className="px-4 py-2">
          <span className="py-1 text-[11px] uppercase tracking-[0.22em] text-char">{c.nombre}</span>
          <Linea label="Saldo inicial" value={c.saldo_inicial} />
          <Linea op="+" tono="total" label="Entradas" value={c.total_entradas} />
          {Object.entries(c.entradas).map(([k, v]) => <Linea key={k} tono="sub" label={labelEntrada(k)} value={v} />)}
          <Linea op="−" tono="total" label="Salidas" value={c.total_salidas} />
          {Object.entries(c.salidas).map(([k, v]) => <Linea key={k} tono="sub" label={labelSalida(k)} value={v} />)}
          <Linea op="=" tono="final" label="Saldo final" value={c.saldo_final} />
        </Card>
      ))}
    </div>
  )
}

type Top = ReporteEjercicio['resumen']['top_productos'][number]
type Ter = { nombre: string; saldo: number }

/** Resumen de la operación: totales, top 10, clientes y proveedores con saldo */
export function ResumenOperacion({ rep }: { rep: ReporteEjercicio }) {
  const s = rep.resumen
  const topCols: Column<Top>[] = [
    { key: 'n', header: 'Producto', width: 'minmax(180px,2fr)', primary: true, render: t => <span className="font-semibold">{t.nombre}</span> },
    { key: 'u', header: 'Unidades', width: '90px', align: 'right', render: t => t.unidades, exportValue: t => t.unidades },
    { key: 'v', header: 'Valor vendido', width: '130px', align: 'right', render: t => cop(t.valor), exportValue: t => t.valor },
  ]
  const terCols = (titulo: string): Column<Ter>[] => [
    { key: 'n', header: titulo, width: 'minmax(180px,2fr)', primary: true, render: t => <span className="font-semibold">{t.nombre}</span> },
    { key: 's', header: 'Saldo', width: '130px', align: 'right', render: t => cop(t.saldo), exportValue: t => t.saldo },
  ]
  return (
    <>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <Card><span className="text-[11px] uppercase tracking-[0.22em] text-char">Total comprado</span><span className="font-display text-lg tabular">{cop(s.total_comprado)}</span><span className="text-[13px] text-taupe">{s.num_compras} facturas · contado {cop(s.compras_contado)} · crédito {cop(s.compras_credito)}</span></Card>
        <Card><span className="text-[11px] uppercase tracking-[0.22em] text-char">Total vendido</span><span className="font-display text-lg tabular">{cop(s.total_vendido)}</span><span className="text-[13px] text-taupe">{s.num_ventas} ventas</span></Card>
        <Card><span className="text-[11px] uppercase tracking-[0.22em] text-char">Total de gastos</span><span className="font-display text-lg tabular">{cop(s.total_gastos)}</span></Card>
      </div>
      <SubTitle>Top 10 productos más vendidos</SubTitle>
      {s.top_productos.length ? <DataTable columns={topCols} rows={s.top_productos} rowKey={t => t.nombre} minWidth={420} /> : <Empty>No hubo ventas en el periodo.</Empty>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div>
          <SubTitle>Clientes con saldo pendiente · {cop(rep.balance.cartera)}</SubTitle>
          {rep.balance.clientes.length ? <DataTable columns={terCols('Cliente')} rows={rep.balance.clientes} rowKey={t => t.nombre} minWidth={320} /> : <Empty>Ningún cliente debe.</Empty>}
        </div>
        <div>
          <SubTitle>Proveedores con saldo pendiente · {cop(rep.balance.pasivos)}</SubTitle>
          {rep.balance.proveedores.length ? <DataTable columns={terCols('Proveedor')} rows={rep.balance.proveedores} rowKey={t => t.nombre} minWidth={320} /> : <Empty>No se le debe a ningún proveedor.</Empty>}
        </div>
      </div>
    </>
  )
}
