import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { navFor } from './navItems'
import { useSession } from '../../store/SessionStore'
import { useApp } from '../../store/AppStore'
import { IconGrid, IconX } from '../ui/Icons'

/**
 * Navegación inferior para celular: los módulos principales con su nombre
 * y "Más", que abre el resto de módulos (Clientes, Proveedores, Cierre, Saldos iniciales…) con su nombre completo.
 */
export function BottomNav() {
  const { can } = useSession()
  const { data } = useApp()
  const { pathname } = useLocation()
  const [abierto, setAbierto] = useState(false)

  const items = navFor(can)
  const principales = items.filter(n => n.bottom !== false)
  const otros = items.filter(n => n.bottom === false)
  const enOtro = otros.some(n => pathname.startsWith(n.to))

  useEffect(() => { setAbierto(false) }, [pathname])
  useEffect(() => {
    if (!abierto) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierto(false) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [abierto])

  const tab = (activo: boolean) =>
    'flex h-[62px] min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 text-[9px] tracking-wide ' +
    (activo ? 'font-semibold text-ink shadow-[inset_0_2px_0_#3E3A38]' : 'text-taupe')

  return (
    <>
      {abierto && (
        <div className="fixed inset-0 z-30 bg-ink/30 md:hidden" onClick={() => setAbierto(false)} aria-hidden />
      )}
      {abierto && (
        <div id="mas-modulos" role="dialog" aria-label="Más módulos"
          className="fixed inset-x-0 bottom-[calc(62px+env(safe-area-inset-bottom))] z-30 rounded-t-xl border-t border-linen bg-white px-4 pt-3 pb-4 shadow-[0_-8px_24px_rgba(62,58,56,0.12)] md:hidden">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-[0.24em] text-taupe">Más módulos</span>
            <button type="button" aria-label="Cerrar" onClick={() => setAbierto(false)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md text-char hover:bg-cream"><IconX size={18} /></button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {otros.map(n => (
              <NavLink key={n.to} to={n.to}
                className={({ isActive }) =>
                  'flex h-12 items-center gap-2.5 rounded-md border px-3 text-[13px] ' +
                  (isActive ? 'border-ink bg-mist font-semibold text-ink' : 'border-linen text-char')}>
                <span className="shrink-0">{n.icon}</span>
                <span className="min-w-0 leading-tight">{n.label}</span>
              </NavLink>
            ))}
          </div>
        </div>
      )}
      <nav aria-label="Módulos" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-linen bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {principales.map(n => (
          <NavLink key={n.to} to={n.to} className={({ isActive }) => tab(isActive)}>
            <span className="relative">
              {n.icon}
              {(n.badge?.(data) ?? 0) > 0 && <span className="absolute -top-1 -right-1.5 h-2 w-2 rounded-full bg-warn" aria-hidden />}
              {(n.badge?.(data) ?? 0) > 0 && <span className="sr-only">Hay por pedir</span>}
            </span>
            <span className="max-w-full truncate">{n.short}</span>
          </NavLink>
        ))}
        {otros.length > 0 && (
          <button type="button" className={tab(abierto || enOtro)} aria-expanded={abierto} aria-controls="mas-modulos"
            onClick={() => setAbierto(v => !v)}>
            <IconGrid />
            <span className="max-w-full truncate">Más</span>
          </button>
        )}
      </nav>
    </>
  )
}
