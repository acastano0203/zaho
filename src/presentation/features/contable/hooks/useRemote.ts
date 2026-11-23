import { useEffect, useState } from 'react'
import { useApp } from '../../../store/AppStore'
import { getRepositories, isRemote } from '../../../../infrastructure/container'
import type { Repositories } from '../../../../application/ports/repositories'

export interface Remote<T> { value: T | null; loading: boolean; error: string }

/**
 * Consulta directa a la base para las pantallas del flujo contable.
 * Se vuelve a pedir cuando cambian los datos de la app (después de guardar algo) o `deps`.
 */
export function useRemote<T>(fn: (r: Repositories) => Promise<T>, deps: unknown[] = []): Remote<T> {
  const { data } = useApp()
  const [state, setState] = useState<Remote<T>>({ value: null, loading: true, error: '' })
  useEffect(() => {
    if (!isRemote()) { setState({ value: null, loading: false, error: 'Esta pantalla necesita la base de datos (Supabase).' }); return }
    let alive = true
    setState(s => ({ ...s, loading: true }))
    fn(getRepositories())
      .then(value => { if (alive) setState({ value, loading: false, error: '' }) })
      .catch(e => { if (alive) setState({ value: null, loading: false, error: e instanceof Error ? e.message : String(e) }) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, ...deps])
  return state
}
