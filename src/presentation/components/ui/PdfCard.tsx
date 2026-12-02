import type { ReactNode } from 'react'
import { Button } from './Button'
import { IconDownload } from './Icons'

const kb = (b: number) => (b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB')

export const Spinner = ({ size = 14 }: { size?: number }) => (
  <svg className="animate-spin" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
)

const IconEye = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
  </svg>
)

interface Props {
  /** Nombre del documento, p. ej. "Factura V-0012" */
  title: ReactNode
  /** Línea secundaria: fecha, valor, saldo… */
  sub?: ReactNode
  fileName: string
  blob: Blob | null
  error?: string
  /** Etiqueta destacada (p. ej. "Última remisión") */
  tag?: ReactNode
  onDownload: () => void
}

/**
 * Tarjeta de un documento PDF: muestra que se está generando o que ya está listo (con su peso)
 * y deja verlo en otra pestaña o descargarlo con un clic.
 */
export function PdfCard({ title, sub, fileName, blob, error, tag, onDownload }: Props) {
  const ver = () => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    window.open(url, '_blank', 'noopener')
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  return (
    <div className="flex flex-col gap-3 rounded-md border border-linen bg-paper p-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {/* Miniatura de documento */}
        <div className="relative flex h-14 w-11 shrink-0 flex-col justify-end overflow-hidden rounded-[3px] border border-sand bg-white shadow-[0_1px_0_rgba(43,40,38,.06)]" aria-hidden>
          <span className="absolute top-0 right-0 size-3 border-b border-l border-sand bg-cream" />
          <span className="mx-1.5 mb-auto mt-3.5 flex flex-col gap-[3px]">
            <span className="h-px w-5 bg-sand" /><span className="h-px w-6 bg-sand" /><span className="h-px w-4 bg-sand" />
          </span>
          <span className="bg-char py-[2px] text-center text-[8px] font-bold tracking-[0.12em] text-cream">PDF</span>
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-semibold text-ink">{title}</span>
            {tag}
          </div>
          {sub && <div className="truncate text-xs text-taupe">{sub}</div>}
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-stone" aria-live="polite">
            {error
              ? <span className="text-bad">No se pudo generar: {error}</span>
              : blob
                ? <><span className="size-1.5 rounded-full bg-ok" />Listo · {kb(blob.size)} · <span className="truncate">{fileName}</span></>
                : <><Spinner size={11} />Generando el PDF…</>}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
        <Button size="sm" onClick={ver} disabled={!blob} title="Abrir el PDF en otra pestaña"><IconEye size={15} />Ver</Button>
        <Button size="sm" variant="dark" onClick={onDownload} disabled={!blob}>{blob ? <IconDownload size={15} /> : <Spinner />}Descargar</Button>
      </div>
    </div>
  )
}
