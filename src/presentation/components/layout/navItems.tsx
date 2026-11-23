import type { ReactNode } from 'react'
import type { AppData } from '../../../domain/entities'
import { IconBag, IconBox, IconChart, IconContacts, IconCash, IconDoc, IconFactory, IconKey, IconReceipt, IconShield, IconTeam, IconWallet } from '../ui/Icons'

export interface NavItem {
  to: string
  label: string
  short: string
  icon: ReactNode
  /** Permiso necesario para ver el módulo */
  perm: string
  /** false = no aparece en la barra inferior del celular (se llega desde la barra superior) */
  bottom?: boolean
  /** Número que se muestra junto al módulo (0 = nada) */
  badge?: (d: AppData) => number
}

/** Orden del flujo: compras → inventario → ventas → caja (gastos) → cartera → reportes → cierre */
export const NAV: NavItem[] = [
  { to: '/ventas', label: 'Ventas', short: 'Ventas', icon: <IconBag />, perm: 'ventas.ver' },
  { to: '/compras', label: 'Compras', short: 'Compras', icon: <IconReceipt />, perm: 'compras.ver' },
  { to: '/inventario', label: 'Inventario', short: 'Invent.', icon: <IconBox />, perm: 'inventario.ver' },
  { to: '/caja', label: 'Caja y gastos', short: 'Caja', icon: <IconCash />, perm: 'caja.ver' },
  { to: '/cartera', label: 'Cartera', short: 'Cartera', icon: <IconWallet />, perm: 'cartera.ver' },
  { to: '/clientes', label: 'Clientes', short: 'Clientes', icon: <IconContacts />, perm: 'clientes.ver', bottom: false },
  { to: '/proveedores', label: 'Proveedores', short: 'Prov.', icon: <IconFactory />, perm: 'proveedores.ver', bottom: false },
  { to: '/reportes', label: 'Reportes', short: 'Report.', icon: <IconChart />, perm: 'reportes.ver' },
  { to: '/cierre', label: 'Cierre del ejercicio', short: 'Cierre', icon: <IconDoc />, perm: 'reportes.ver', bottom: false },
  { to: '/apertura', label: 'Saldos iniciales', short: 'Inicio', icon: <IconKey />, perm: 'configuracion.ver', bottom: false },
  { to: '/comerciales', label: 'Comerciales', short: 'Equipo', icon: <IconTeam />, perm: 'comerciales.ver', bottom: false },
  { to: '/usuarios', label: 'Usuarios', short: 'Usuarios', icon: <IconShield />, perm: 'usuarios.ver', bottom: false },
]

/** Módulos que puede ver el usuario conectado */
export const navFor = (can: (p: string) => boolean) => NAV.filter(i => can(i.perm))
