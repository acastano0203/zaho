/**
 * Lee el inventario inicial desde un CSV (exportado de Excel o Google Sheets).
 *
 * Columnas reconocidas (el orden no importa, mayúsculas y tildes tampoco):
 *   Código · Nombre · Categoría · Talla · Stock · Stock mínimo · Costo unitario · Precio contado · Precio crédito
 * Las demás (Estado, Costo total, venta total…) se ignoran: se calculan en la app.
 *
 * Correcciones automáticas para que el archivo cumpla las reglas de la base de datos:
 *   · mismo nombre y misma talla en varias filas → se unen en un producto (se suman las cantidades)
 *   · mismo nombre con tallas distintas          → un producto por talla: "Bermuda · Talla 32"
 *   · código repetido en tallas del mismo producto → "BERM1-32"
 *   · código repetido en productos distintos       → "PANT2-2", "PANT2-3"…
 */
import { num } from '../../../../shared/lib/format'
import { clave, capitalizar, entero, leerPesos, limpiar, parseCsv } from './csv'

export { leerTexto } from './csv'

export interface FilaInventario {
  code: string
  name: string
  cat: string
  size: string
  min: string
  qty: string
  cost: string
  price: string
  priceCredit: string
  /** Fila del archivo de donde salió (para ubicarla en la vista previa) */
  linea?: number
}

export interface ResultadoImportacion {
  filas: FilaInventario[]
  /** Filas con datos leídas del archivo (sin encabezado ni filas vacías) */
  leidas: number
  /** Cambios que se hicieron automáticamente */
  ajustes: string[]
}

/** Nombre normalizado de cada columna reconocida → nombres posibles en el encabezado */
type Columna = Exclude<keyof FilaInventario, 'linea'>
const COLUMNAS: Record<Columna, string[]> = {
  code: ['codigo', 'cod', 'referencia', 'ref', 'sku'],
  name: ['nombre', 'producto', 'descripcion'],
  cat: ['categoria'],
  size: ['talla'],
  qty: ['stock', 'cantidad', 'existencias'],
  min: ['stock minimo', 'minimo'],
  cost: ['costo unitario', 'costo'],
  price: ['precio contado', 'precio de contado', 'precio'],
  priceCredit: ['precio credito', 'precio a credito', 'precio de credito'],
}

/* ------------------------------ Importación ------------------------------ */

export function importarInventario(texto: string): ResultadoImportacion {
  const tabla = parseCsv(texto)
  const iEnc = tabla.findIndex(f => f.some(c => COLUMNAS.name.includes(clave(c))))
  if (iEnc < 0) throw new Error('No encontré la columna "Nombre" en el archivo')
  const enc = tabla[iEnc].map(clave)
  const col = {} as Record<Columna, number>
  for (const k of Object.keys(COLUMNAS) as Columna[]) col[k] = enc.findIndex(h => COLUMNAS[k].includes(h))
  const faltan = (['name', 'qty', 'cost', 'price', 'priceCredit'] as const).filter(k => col[k] < 0)
  if (faltan.length) {
    const nombres = { name: 'Nombre', qty: 'Stock', cost: 'Costo unitario', price: 'Precio contado', priceCredit: 'Precio crédito' }
    throw new Error('Faltan columnas en el archivo: ' + faltan.map(k => nombres[k]).join(', '))
  }
  const get = (f: string[], k: Columna) => (col[k] < 0 ? '' : limpiar(f[col[k]] ?? ''))

  const ajustes: string[] = []

  interface Item { code: string; name: string; cat: string; size: string; min: number; qty: number; cost: number; price: number; priceCredit: number; linea: number }
  let items: Item[] = []
  tabla.slice(iEnc + 1).forEach((f, i) => {
    const name = get(f, 'name')
    if (!name) return
    const linea = iEnc + i + 2
    const it: Item = {
      code: get(f, 'code').toUpperCase(), name, cat: capitalizar(get(f, 'cat')), size: get(f, 'size').toUpperCase() || 'U',
      min: Math.max(0, entero(get(f, 'min'))), qty: entero(get(f, 'qty')),
      cost: leerPesos(get(f, 'cost')), price: leerPesos(get(f, 'price')), priceCredit: leerPesos(get(f, 'priceCredit')),
      linea,
    }
    items.push(it)
  })
  const leidas = items.length

  // 1. Mismo nombre + misma talla → un solo producto
  const unidos = new Map<string, Item>()
  for (const it of items) {
    const k = clave(it.name) + '|' + clave(it.size)
    const prev = unidos.get(k)
    if (!prev) { unidos.set(k, it); continue }
    const qty = prev.qty + it.qty
    const costo = qty > 0 ? Math.round((prev.qty * prev.cost + it.qty * it.cost) / qty) : prev.cost
    ajustes.push('"' + it.name + '" talla ' + it.size + ' estaba en las filas ' + prev.linea + ' y ' + it.linea + ': se unieron en un producto con ' + qty + ' unidades'
      + (prev.cost !== it.cost ? ' (costo promedio ' + costo + ')' : ''))
    prev.qty = qty
    prev.cost = costo
    prev.min = Math.max(prev.min, it.min)
  }
  items = [...unidos.values()]

  // 2. Mismo nombre con tallas distintas → un producto por talla
  const porNombre = agrupar(items, it => clave(it.name))
  for (const grupo of porNombre.values()) {
    if (grupo.length < 2) continue
    const base = limpiar(grupo[0].name)
    for (const it of grupo) it.name = base + ' · Talla ' + it.size
    ajustes.push('"' + base + '" tiene ' + grupo.length + ' tallas: quedó un producto por talla (' + grupo.map(x => x.name).join(', ') + ')')
  }

  // 3. Códigos repetidos
  const porCodigo = agrupar(items.filter(it => it.code), it => it.code)
  const usados = new Set(items.map(it => it.code).filter(Boolean))
  const libre = (c: string) => { let x = c, n = 2; while (usados.has(x)) x = c + '-' + n++; usados.add(x); return x }
  for (const [codigo, grupo] of porCodigo) {
    if (grupo.length < 2) continue
    const mismoProducto = new Set(grupo.map(it => clave(it.name.replace(/ · Talla [^·]*$/, '')))).size === 1
    const cambios: string[] = []
    grupo.forEach((it, i) => {
      if (mismoProducto) it.code = libre(codigo + '-' + it.size)
      else if (i > 0) it.code = libre(codigo)
      else return
      cambios.push(it.name + ' → ' + it.code)
    })
    if (mismoProducto) usados.delete(codigo)
    ajustes.push('El código ' + codigo + ' estaba repetido: ' + cambios.join(', '))
  }

  const filas = items.map(it => ({
    code: it.code, name: it.name, cat: it.cat, size: it.size, min: String(it.min), qty: String(it.qty),
    cost: String(it.cost), price: String(it.price), priceCredit: String(it.priceCredit), linea: it.linea,
  }))
  return { filas, leidas, ajustes }
}

function agrupar<T>(xs: T[], k: (x: T) => string) {
  const m = new Map<string, T[]>()
  for (const x of xs) { const c = k(x); m.set(c, [...(m.get(c) ?? []), x]) }
  return m
}

/** Plantilla vacía con las columnas que entiende la importación */
export const PLANTILLA_INVENTARIO =
  'Código;Nombre;Categoría;Talla;Stock;Stock mínimo;Costo unitario;Precio contado;Precio crédito\r\n' +
  'BLCS;Blusa corta Pico sofia;Blusa;U;4;2;21000;60000;95000\r\n'

export interface RevisionFila {
  /** Impiden cargar los saldos */
  errores: string[]
  /** Conviene revisarlos, pero no impiden cargar */
  avisos: string[]
}

/** Revisa cada fila con nombre (en vivo, mientras se edita). Devuelve solo las que tienen algo. */
export function revisarInventario(filas: FilaInventario[]): Map<number, RevisionFila> {
  const r = new Map<number, RevisionFila>()
  const nombres = new Map<string, number>()
  const codigos = new Map<string, number>()
  filas.forEach((p, i) => {
    if (!p.name.trim()) return
    const errores: string[] = []
    const avisos: string[] = []
    const n = clave(p.name)
    if (nombres.has(n)) errores.push('nombre repetido con la #' + (nombres.get(n)! + 1))
    else nombres.set(n, i)
    const c = p.code.trim().toUpperCase()
    if (c && codigos.has(c)) errores.push('código ' + c + ' repetido con la #' + (codigos.get(c)! + 1))
    else if (c) codigos.set(c, i)
    if (num(p.qty) <= 0) errores.push('cantidad en cero')
    if (!p.cost) errores.push('falta el costo')
    if (num(p.price) <= 0) errores.push('falta el precio de contado')
    if (num(p.priceCredit) <= 0) errores.push('falta el precio a crédito')
    if (num(p.price) > 0 && num(p.price) <= num(p.cost)) avisos.push('el precio de contado no deja ganancia sobre el costo')
    if (num(p.priceCredit) > 0 && num(p.priceCredit) < num(p.price)) avisos.push('el precio a crédito es menor que el de contado')
    if (errores.length || avisos.length) r.set(i, { errores, avisos })
  })
  return r
}
