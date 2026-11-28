import { Box } from '../../../components/ui/Display'
import { plural } from '../../../../shared/lib/format'
import type { RevisionFila } from '../services/importarInventario'

interface Props {
  revision: Map<number, RevisionFila>
  filas: { key: number; name: string; linea?: number }[]
  /** Lleva a la fila (por su key) */
  onIr: (key: number) => void
}

/** Recuadro "N filas para revisar": cada línea lleva a su fila de la vista previa */
export function RevisionLista({ revision, filas, onIr }: Props) {
  if (!revision.size) return null
  const errores = [...revision.values()].filter(r => r.errores.length).length
  return (
    <Box warn={!errores} className={'mb-3 ' + (errores ? 'border-bad! bg-[#FAF0EE]!' : '')}>
      <details open className="text-[13px]">
        <summary className={'cursor-pointer font-medium ' + (errores ? 'text-bad' : 'text-ink')}>
          {plural(revision.size, 'fila para revisar', 'filas para revisar')}
          {errores > 0 && ' · ' + plural(errores, 'con error (en rojo), no deja cargar', 'con error (en rojo), no dejan cargar')}
          <span className="font-normal text-taupe"> · haz clic para ir a la fila</span>
        </summary>
        <ul className="mt-2 flex max-h-60 flex-col gap-1 overflow-y-auto">
          {[...revision.entries()].map(([i, r]) => (
            <li key={filas[i].key}>
              <button type="button" onClick={() => onIr(filas[i].key)}
                className="flex w-full items-baseline gap-2 rounded px-2 py-1 text-left hover:bg-white">
                <span className={'min-w-9 shrink-0 font-semibold tabular-nums ' + (r.errores.length ? 'text-bad' : 'text-warn')}>#{i + 1}</span>
                <span className="min-w-0">
                  <b className="font-medium">{filas[i].name}</b>
                  {filas[i].linea && <span className="text-stone"> · fila {filas[i].linea} del archivo</span>}
                  <span className="text-taupe"> — {[...r.errores, ...r.avisos].join(', ')}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </details>
    </Box>
  )
}

/** Estilo de la tarjeta de una fila según su revisión (rojo = error, ámbar = aviso) y si está resaltada */
export function estiloFila(r: RevisionFila | undefined, marcada: boolean) {
  const borde = r?.errores.length ? 'border-bad bg-[#FAF0EE]' : r?.avisos.length ? 'border-warn bg-[#FBF5EA]' : 'border-linen bg-white'
  const chip = r?.errores.length ? 'bg-bad text-cream' : r?.avisos.length ? 'bg-warn text-cream' : 'bg-cream text-ink'
  return {
    tarjeta: 'scroll-mt-24 rounded-md border p-3 transition-shadow duration-500 ' + borde + (marcada ? ' shadow-[0_0_0_3px_var(--color-gold)]' : ''),
    chip: 'rounded px-1.5 py-0.5 font-semibold tabular-nums ' + chip,
  }
}

/** Encabezado de la fila: número, fila del archivo y lo que hay que revisar */
export function EncabezadoFila({ i, linea, r, chip }: { i: number; linea?: number; r?: RevisionFila; chip: string }) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[12px]">
      <span className={chip}>#{i + 1}</span>
      {linea && <span className="text-stone">fila {linea} del archivo</span>}
      {r && <span className={r.errores.length ? 'text-bad' : 'text-taupe'}>{[...r.errores, ...r.avisos].join(' · ')}</span>}
    </div>
  )
}
