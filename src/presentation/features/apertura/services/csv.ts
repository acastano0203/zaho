/**
 * Lectura de archivos CSV para las cargas por lote de Saldos iniciales
 * (inventario y cartera): codificación, separador, comillas y montos en pesos.
 */
import { norm } from '../../../../shared/lib/format'

/** Separa un CSV respetando comillas. Detecta "," o ";" según el encabezado. */
export function parseCsv(texto: string): string[][] {
  const t = texto.replace(/^﻿/, '')
  const primera = t.slice(0, t.search(/\r?\n|$/))
  const sep = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ';' : ','
  const filas: string[][] = []
  let fila: string[] = []
  let celda = ''
  let comillas = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (comillas) {
      if (c === '"' && t[i + 1] === '"') { celda += '"'; i++ }
      else if (c === '"') comillas = false
      else celda += c
    } else if (c === '"') comillas = true
    else if (c === sep) { fila.push(celda); celda = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      fila.push(celda); filas.push(fila); fila = []; celda = ''
    } else celda += c
  }
  if (celda || fila.length) { fila.push(celda); filas.push(fila) }
  return filas
}

/**
 * Pesos colombianos escritos de cualquier forma: "21.000.00", "$21.000", "21000", "21,000.00", "9.200,5".
 * Si termina en separador + 1 o 2 dígitos, eso son decimales (se redondea); los demás puntos y comas son miles.
 */
export function leerPesos(v: string): number {
  const s = String(v ?? '').replace(/[^\d.,]/g, '')
  if (!s) return 0
  const dec = s.match(/^(.*\d)[.,](\d{1,2})$/)
  const entero = Number((dec ? dec[1] : s).replace(/[.,]/g, '')) || 0
  return dec ? Math.round(entero + Number('0.' + dec[2])) : entero
}

export const entero = (v: string) => {
  const n = Math.round(Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')))
  return Number.isFinite(n) ? n : 0
}

export const limpiar = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim()
export const capitalizar = (s: string) => { const x = limpiar(s).toLowerCase(); return x.charAt(0).toUpperCase() + x.slice(1) }
export const clave = (s: string) => norm(limpiar(s))


/** Texto del archivo: UTF-8 o, si no lo es, Windows-1252 (el "CSV delimitado por comas" de Excel en Windows) */
export async function leerTexto(file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}
