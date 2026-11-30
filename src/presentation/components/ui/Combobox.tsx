import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { inputCls } from './Field'
import { norm } from '../../../shared/lib/format'

export interface ComboOption { value: string; label?: ReactNode; hint?: ReactNode; search?: string }

interface Props {
  value: string
  onChange: (v: string) => void
  options: ComboOption[]
  placeholder?: string
  'aria-label'?: string
  /** Máximo de opciones visibles en la lista */
  limit?: number
}

/**
 * Campo de texto con lista desplegable filtrable (reemplaza a <datalist>, que no funciona bien en tablet).
 * Al enfocar muestra toda la lista; al escribir filtra sin importar mayúsculas ni tildes.
 * Se puede escribir un valor que no esté en la lista.
 */
export function Combobox({ value, onChange, options, placeholder, limit = 60, ...rest }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [filtrar, setFiltrar] = useState(false)
  const ref = useRef<HTMLInputElement>(null)

  const visibles = useMemo(() => {
    const q = norm(value.trim())
    const words = filtrar && q ? q.split(/\s+/) : []
    const hits = words.length
      ? options.filter(o => { const t = norm(o.search ?? o.value); return words.every(w => t.includes(w)) })
      : options
    return hits.slice(0, limit)
  }, [options, value, filtrar, limit])

  const elegir = (o: ComboOption) => { onChange(o.value); setOpen(false); setFiltrar(false) }

  return (
    <div className="relative min-w-0">
      <input ref={ref} className={inputCls} value={value} placeholder={placeholder} aria-label={rest['aria-label']}
        role="combobox" aria-expanded={open} aria-controls={id} aria-autocomplete="list" autoComplete="off"
        onFocus={() => { setOpen(true); setFiltrar(false); setActive(0) }}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={e => { onChange(e.target.value); setOpen(true); setFiltrar(true); setActive(0) }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => Math.min(a + 1, visibles.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
          else if (e.key === 'Enter' && open && visibles[active]) { e.preventDefault(); elegir(visibles[active]) }
          else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false) }
        }} />
      {open && visibles.length > 0 && (
        <ul id={id} role="listbox"
          className="absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-md border border-sand-dark bg-white py-1 shadow-lg">
          {visibles.map((o, i) => (
            <li key={o.value + i} role="option" aria-selected={i === active}
              onMouseDown={e => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={e => { e.preventDefault(); elegir(o) }}
              className={'flex cursor-pointer items-baseline justify-between gap-3 px-3 py-2.5 text-sm text-ink md:py-2 ' + (i === active ? 'bg-cream' : '')}>
              <span className="min-w-0 truncate">{o.label ?? o.value}</span>
              {o.hint && <span className="shrink-0 text-xs text-taupe tabular">{o.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
