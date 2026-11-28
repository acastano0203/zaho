/**
 * Lee la cartera inicial (lo que deben los clientes) desde un CSV.
 *
 * Columnas reconocidas (orden, mayúsculas y tildes no importan):
 *   Cliente · Concepto (mercancía o préstamo) · Saldo inicial · Frecuencia de pago (semanal, quincenal, mensual) · N cuotas
 * Cada fila es una deuda: un cliente puede tener varias (por ejemplo una por mercancía y otra por préstamo).
 * Sin columna Concepto, todas las deudas quedan como mercancía.
 */
import type { Freq } from '../../../../domain/entities'
import { addDays, addMonths } from '../../../../shared/lib/dates'
import { num } from '../../../../shared/lib/format'
import { clave, entero, leerPesos, limpiar, parseCsv } from './csv'
import type { RevisionFila } from './importarInventario'

/** Por qué debe el cliente: mercancía (cuenta por cobrar) o préstamo de dinero (préstamo por recuperar) */
export type ConceptoCartera = 'mercancia' | 'prestamo'

export const CONCEPTOS: { value: ConceptoCartera; label: string }[] = [
  { value: 'mercancia', label: 'Mercancía' },
  { value: 'prestamo', label: 'Préstamo' },
]
export const conceptoLabel = (c: ConceptoCartera) => CONCEPTOS.find(x => x.value === c)!.label

/** "Préstamo", "prestamo", "PRÉSTAMO DINERO" → prestamo · "Mercancía", "ropa", "venta" → mercancia */
export function leerConcepto(v: string): ConceptoCartera | null {
  const t = clave(v)
  if (/prest|plata|dinero/.test(t)) return 'prestamo'
  if (/merc|venta|ropa|producto|prenda/.test(t)) return 'mercancia'
  return null
}

export interface FilaCartera {
  name: string
  concepto: ConceptoCartera
  val: string
  freq: Freq
  /** Número de cuotas (texto, como lo edita el input) */
  n: string
  linea?: number
}

export const FRECUENCIAS: Freq[] = ['semanal', 'quincenal', 'mensual']
export const MAX_CUOTAS = 24

/** La primera cuota vence un periodo después de la fecha de apertura */
export const primeraCuota = (fecha: string, freq: Freq) =>
  freq === 'mensual' ? addMonths(fecha, 1) : addDays(fecha, freq === 'semanal' ? 7 : 15)

const COLUMNAS: Record<'name' | 'concepto' | 'val' | 'freq' | 'n', (h: string) => boolean> = {
  name: h => ['cliente', 'nombre', 'nombre cliente', 'cliente nombre'].includes(h),
  concepto: h => h === 'concepto' || h === 'tipo' || h.includes('concepto'),
  val: h => h.includes('saldo') || h === 'valor' || h === 'debe' || h === 'deuda',
  freq: h => h.includes('frecuencia') || h === 'periodicidad',
  n: h => /cuota|couta/.test(h),
}

export interface ResultadoCartera {
  filas: FilaCartera[]
  leidas: number
  ajustes: string[]
}

export function importarCartera(texto: string): ResultadoCartera {
  const tabla = parseCsv(texto)
  const iEnc = tabla.findIndex(f => f.some(c => COLUMNAS.name(clave(c))))
  if (iEnc < 0) throw new Error('No encontré la columna "Cliente" en el archivo')
  const enc = tabla[iEnc].map(clave)
  const col = {
    name: enc.findIndex(COLUMNAS.name), concepto: enc.findIndex(COLUMNAS.concepto), val: enc.findIndex(COLUMNAS.val),
    freq: enc.findIndex(COLUMNAS.freq), n: enc.findIndex(COLUMNAS.n),
  }
  if (col.val < 0) throw new Error('Falta la columna "Saldo inicial" en el archivo')
  const get = (f: string[], i: number) => (i < 0 ? '' : limpiar(f[i] ?? ''))

  const ajustes: string[] = []
  if (col.concepto < 0) ajustes.push('El archivo no tiene columna "Concepto": todas las deudas quedaron como Mercancía. Cambia a Préstamo las que correspondan.')
  const filas: FilaCartera[] = []
  tabla.slice(iEnc + 1).forEach((f, i) => {
    const name = get(f, col.name)
    if (!name) return
    const linea = iEnc + i + 2
    const fTxt = clave(get(f, col.freq))
    let freq = FRECUENCIAS.find(x => x === fTxt)
    if (!freq) {
      freq = 'mensual'
      ajustes.push('Fila ' + linea + ' (' + name + '): frecuencia "' + (get(f, col.freq) || 'vacía') + '" no reconocida, quedó mensual')
    }
    let concepto: ConceptoCartera = 'mercancia'
    if (col.concepto >= 0) {
      const c = leerConcepto(get(f, col.concepto))
      if (c) concepto = c
      else ajustes.push('Fila ' + linea + ' (' + name + '): concepto "' + (get(f, col.concepto) || 'vacío') + '" no reconocido, quedó Mercancía')
    }
    const n = col.n < 0 ? 1 : entero(get(f, col.n))
    filas.push({ name, concepto, val: String(leerPesos(get(f, col.val)) || ''), freq, n: String(n > 0 ? n : 1), linea })
  })
  return { filas, leidas: filas.length, ajustes }
}

/** Revisa cada deuda con cliente (en vivo, mientras se edita) */
export function revisarCartera(filas: FilaCartera[]): Map<number, RevisionFila> {
  const r = new Map<number, RevisionFila>()
  const vistos = new Map<string, number>()
  filas.forEach((x, i) => {
    if (!x.name.trim()) return
    const errores: string[] = []
    const avisos: string[] = []
    const val = num(x.val)
    const n = Number(x.n) || 0
    if (val <= 0) errores.push('falta el saldo')
    if (n < 1 || n > MAX_CUOTAS) errores.push('las cuotas deben ser de 1 a ' + MAX_CUOTAS)
    else if (val > 0 && val / n < 1000) errores.push('cada cuota quedaría por debajo de $1.000')
    const k = clave(x.name) + '|' + x.concepto
    if (vistos.has(k)) avisos.push('mismo cliente y concepto (' + conceptoLabel(x.concepto) + ') que la #' + (vistos.get(k)! + 1) + ': quedarán dos deudas a su nombre')
    else vistos.set(k, i)
    if (errores.length || avisos.length) r.set(i, { errores, avisos })
  })
  return r
}

export const PLANTILLA_CARTERA =
  'Cliente;Concepto;Saldo inicial;Frecuencia de pago;N cuotas\r\n' +
  'Ana Pérez;Mercancía;240000;QUINCENAL;4\r\n' +
  'Ana Pérez;Préstamo;100000;SEMANAL;2\r\n'
