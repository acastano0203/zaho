import { useId } from 'react'

/** Filas por página que se pueden elegir */
export const PAGE_SIZES = [10, 25, 50, 100]

interface Props {
  /** Página actual, desde 0 */
  page: number
  pages: number
  size: number
  total: number
  onPage: (p: number) => void
  onSize: (n: number) => void
  /** Pie pegado a la tabla (escritorio) o barra independiente (móvil) */
  variant: 'footer' | 'bar'
}

type P = { size?: number }
const Chev = ({ d, size = 14 }: P & { d: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
)
const First = (p: P) => <Chev {...p} d="M17 6l-6 6 6 6M7 6v12" />
const Prev = (p: P) => <Chev {...p} d="M15 6l-6 6 6 6" />
const Next = (p: P) => <Chev {...p} d="M9 6l6 6-6 6" />
const Last = (p: P) => <Chev {...p} d="M7 6l6 6-6 6M17 6v12" />

/** Páginas visibles: primera, última y dos alrededor de la actual; `null` = salto (…) */
function pageList(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i)
  const start = Math.max(1, Math.min(page - 1, pages - 5))
  const end = Math.min(pages - 2, Math.max(page + 1, 4))
  const out: (number | null)[] = [0]
  if (start > 1) out.push(null)
  for (let i = start; i <= end; i++) out.push(i)
  if (end < pages - 2) out.push(null)
  out.push(pages - 1)
  return out
}

const fmt = (n: number) => n.toLocaleString('es-CO')

const nav = 'inline-flex items-center justify-center text-ink transition-colors hover:bg-cream disabled:pointer-events-none disabled:text-fog'

/** Paginación de tablas: rango de registros, filas por página y navegación entre páginas */
export function Pagination({ page, pages, size, total, onPage, onSize, variant }: Props) {
  const selId = useId()
  const from = total ? page * size + 1 : 0
  const to = Math.min(total, (page + 1) * size)
  const first = page === 0, last = page >= pages - 1

  const sizeSelect = (
    <span className="flex items-center gap-2">
      <label htmlFor={selId} className="whitespace-nowrap text-[11px] uppercase tracking-[0.18em] text-stone">Filas</label>
      <span className="relative">
        <select id={selId} value={size} onChange={e => onSize(Number(e.target.value))}
          className={'appearance-none rounded-md border border-sand bg-white pr-7 pl-2.5 text-[13px] text-ink tabular transition-colors hover:border-char focus-visible:border-char ' + (variant === 'bar' ? 'h-11' : 'h-8')}>
          {Array.from(new Set([...PAGE_SIZES, size])).sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <svg className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-taupe" width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      </span>
    </span>
  )

  const range = (
    <span className="text-[13px] text-taupe tabular" aria-live="polite">
      <span className="font-semibold text-ink">{fmt(from)}–{fmt(to)}</span> de {fmt(total)} {total === 1 ? 'registro' : 'registros'}
    </span>
  )

  // Móvil: barra compacta con botones grandes para el dedo
  if (variant === 'bar') {
    return (
      <nav aria-label="Paginación" className="mt-3 flex flex-col gap-2.5 rounded-md border border-linen bg-paper p-2.5">
        <div className="flex items-center justify-between gap-2 px-1">{range}{sizeSelect}</div>
        <div className="flex items-stretch overflow-hidden rounded-md border border-char bg-white">
          <button type="button" className={nav + ' h-11 w-11 border-r border-linen'} disabled={first} onClick={() => onPage(0)} aria-label="Primera página"><First size={16} /></button>
          <button type="button" className={nav + ' h-11 flex-1 gap-1 border-r border-linen text-[13px]'} disabled={first} onClick={() => onPage(page - 1)}><Prev size={16} />Anterior</button>
          <span className="flex min-w-[76px] items-center justify-center border-r border-linen px-2 text-[13px] text-ink tabular" aria-current="page">{page + 1} / {pages}</span>
          <button type="button" className={nav + ' h-11 flex-1 gap-1 border-r border-linen text-[13px]'} disabled={last} onClick={() => onPage(page + 1)}>Siguiente<Next size={16} /></button>
          <button type="button" className={nav + ' h-11 w-11'} disabled={last} onClick={() => onPage(pages - 1)} aria-label="Última página"><Last size={16} /></button>
        </div>
      </nav>
    )
  }

  // Escritorio: pie de la tabla, con el mismo lenguaje del control segmentado
  return (
    <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-linen bg-paper px-3.5 py-2.5">
      <div className="flex items-center gap-5">
        {range}
        <span className="h-4 w-px bg-linen" aria-hidden />
        {sizeSelect}
      </div>
      <div className="flex items-center overflow-hidden rounded-md border border-char bg-white">
        <button type="button" className={nav + ' size-8 border-r border-linen'} disabled={first} onClick={() => onPage(0)} aria-label="Primera página" title="Primera página"><First /></button>
        <button type="button" className={nav + ' size-8 border-r border-linen'} disabled={first} onClick={() => onPage(page - 1)} aria-label="Página anterior" title="Anterior"><Prev /></button>
        {pageList(page, pages).map((n, i) => n === null
          ? <span key={'gap' + i} className="flex h-8 min-w-8 items-center justify-center border-r border-linen text-[13px] text-stone" aria-hidden>…</span>
          : <button key={n} type="button" onClick={() => onPage(n)} aria-label={'Página ' + (n + 1)} aria-current={n === page ? 'page' : undefined}
              className={'h-8 min-w-8 border-r border-linen px-2 text-[13px] tabular transition-colors ' + (n === page ? 'bg-char font-semibold text-cream' : 'text-ink hover:bg-cream')}>
              {n + 1}
            </button>)}
        <button type="button" className={nav + ' size-8 border-r border-linen'} disabled={last} onClick={() => onPage(page + 1)} aria-label="Página siguiente" title="Siguiente"><Next /></button>
        <button type="button" className={nav + ' size-8'} disabled={last} onClick={() => onPage(pages - 1)} aria-label="Última página" title="Última página"><Last /></button>
      </div>
    </nav>
  )
}
