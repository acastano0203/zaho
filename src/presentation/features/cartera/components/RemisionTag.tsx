/** Etiqueta que distingue la remisión más reciente de las anteriores */
export function RemisionTag({ ultima, estado }: { ultima: boolean; estado?: boolean }) {
  if (estado) return <span className="inline-flex h-5 items-center rounded-full bg-char px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-cream">Actualizado hoy</span>
  return ultima
    ? <span className="inline-flex h-5 items-center gap-1 rounded-full bg-ok px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-white">
        <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg>
        Última
      </span>
    : <span className="inline-flex h-5 items-center rounded-full border border-sand px-2 text-[10px] uppercase tracking-[0.12em] text-stone">Anterior</span>
}
