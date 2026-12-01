import { useEffect, useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { getRepositories, isRemote } from '../../../../infrastructure/container'
import type { Repositories } from '../../../../application/ports/repositories'

export interface Remote<T> { value: T | null; loading: boolean; error: string }

/**
 * Consulta directa a la base para las pantallas del flujo contable (reportes, compras, kárdex…).
 *
 * Se vuelve a pedir cuando la base confirma datos nuevos (`rev` sube tras cada recarga) o cambian `deps`.
 * No se dispara con el cambio optimista de pantalla: antes eso consultaba la base cuando el guardado
 * todavía no había terminado y la cifra salía desactualizada hasta refrescar.
 * Mientras hay un guardado en curso se marca `loading` para que la pantalla muestre que se está actualizando.
 */
export function useRemote<T>(fn: (r: Repositories) => Promise<T>, deps: unknown[] = []): Remote<T> {
  const { rev, sync } = useApp()
  const [state, setState] = useState<Remote<T>>({ value: null, loading: true, error: '' })
  useEffect(() => {
    if (!isRemote()) { setState({ value: null, loading: false, error: 'Esta pantalla necesita la base de datos (Supabase).' }); return }
    // Primera carga de la app todavía en curso: se espera a que lleguen los datos
    if (rev === 0) return
    let alive = true
    setState(s => ({ ...s, loading: true }))
    fn(getRepositories())
      .then(value => { if (alive) setState({ value, loading: false, error: '' }) })
      .catch(e => { if (alive) setState({ value: null, loading: false, error: e instanceof Error ? e.message : String(e) }) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, ...deps])
  return sync.saving && !state.loading ? { ...state, loading: true } : state
}
