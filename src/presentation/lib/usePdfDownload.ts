import { useState } from 'react'
import { useApp } from '../store/AppStore'
import { downloadBlob } from './download'

/**
 * Descarga directa de un PDF desde una tabla o botón, sin abrir modales:
 * marca qué documento se está generando (`busy`) y avisa cuando termina o si falla.
 */
export function usePdfDownload() {
  const { toast } = useApp()
  const [busy, setBusy] = useState<string | null>(null)
  const download = async (key: string, build: () => Promise<Blob>, fileName: string, label: string) => {
    if (busy) return
    setBusy(key)
    try {
      downloadBlob(fileName, await build())
      toast(label + ' descargada')
    } catch (e) {
      toast('No se pudo generar el PDF: ' + String((e as Error)?.message || e))
    } finally {
      setBusy(null)
    }
  }
  return { busy, download }
}
