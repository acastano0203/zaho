import { NavLink } from 'react-router-dom'
import { navFor } from './navItems'
import { useSession } from '../../store/SessionStore'
import { useApp } from '../../store/AppStore'

/**
 * Menú lateral.
 * Tablet (md): ícono con el nombre del módulo debajo · Escritorio (lg): ícono + nombre en línea.
 */
export function Sidebar() {
  const { can } = useSession()
  const { data } = useApp()
  return (
    <nav aria-label="Módulos" className="hidden w-[92px] shrink-0 flex-col gap-0.5 border-r border-linen bg-mist px-1.5 py-3 md:flex lg:w-56 lg:px-3 lg:py-5">
      <span className="hidden px-3 pb-3 text-[10px] uppercase tracking-[0.24em] text-taupe lg:block">Módulos</span>
      {navFor(can).map(n => {
        const count = n.badge?.(data) ?? 0
        return (
        <NavLink key={n.to} to={n.to} title={n.label}
          className={({ isActive }) =>
            'flex min-h-14 flex-col items-center justify-center gap-1 rounded-md px-1 py-1.5 text-center text-[10px] leading-tight transition-colors ' +
            'lg:h-11 lg:min-h-0 lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:py-0 lg:text-left lg:text-[11px] lg:uppercase lg:tracking-[0.18em] ' +
            (isActive ? 'bg-white font-semibold text-ink shadow-[inset_3px_0_0_#3E3A38,0_0_0_1px_#E8E2D9]' : 'text-char hover:bg-[#EFEAE3] hover:text-ink')}>
          <span className="relative shrink-0">
            {n.icon}
            {count > 0 && <span className="absolute -top-1.5 -right-2 h-2 w-2 rounded-full bg-warn lg:hidden" aria-hidden />}
          </span>
          <span className="break-words hyphens-auto lg:truncate">
            {n.label}{count > 0 && <span className="sr-only">, {count} por pedir</span>}
          </span>
          {count > 0 && <span className="ml-auto hidden h-5 min-w-5 items-center justify-center rounded-full bg-warn px-1.5 text-[10px] font-semibold tracking-normal text-white tabular lg:inline-flex" aria-hidden>{count}</span>}
        </NavLink>
        )
      })}
    </nav>
  )
}
