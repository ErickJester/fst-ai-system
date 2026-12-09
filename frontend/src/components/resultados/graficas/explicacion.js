// Los textos de la gráfica de grupos (G1): el tiempo en minutos y segundos y en porcentaje. Funciones puras, sin React,
// para probarlas aparte.
import { ESCALA_SEGUNDOS, numero } from './estilos'

export const UNIDADES = [
  { clave: 's', etiqueta: 'Segundos' },
  { clave: 'min', etiqueta: 'Minutos y segundos' },
  { clave: 'pct', etiqueta: 'Porcentaje del tiempo' },
]

const entero = (v) => String(Math.round(v))

// «2 min 23 s», «45 s», «5 min». Para frases; los segundos se redondean al entero.
export function tiempoEnPalabras(segundos) {
  const total = Math.round(segundos)
  const m = Math.floor(total / 60)
  const s = total % 60
  if (m === 0) return `${s} s`
  return s === 0 ? `${m} min` : `${m} min ${s} s`
}

// «2:23», el formato de reloj de los reportes. Para los ejes y los valores de la gráfica.
export function reloj(segundos) {
  const total = Math.round(segundos)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

// Un valor en segundos, en la unidad elegida. `base` es la duración que se toma como el 100 %.
export function valorEnUnidad(segundos, unidad, base = ESCALA_SEGUNDOS) {
  if (segundos == null) return null
  if (unidad === 'min') return reloj(segundos)
  if (unidad === 'pct') return `${entero((segundos / base) * 100)} %`
  return `${numero(segundos)} s`
}

// «120,0 ± 10,0 s» en segundos; «2:00 ± 0:10» en reloj; «40 ± 3 %» en porcentaje. Lo que no existe no se escribe como cero.
export function textoMediaDeEnUnidad(media, de, unidad, base = ESCALA_SEGUNDOS) {
  if (media == null) return 'sin datos'
  if (unidad === 'min') return de == null ? `${reloj(media)} ± no aplica` : `${reloj(media)} ± ${reloj(de)}`
  if (unidad === 'pct') {
    const m = entero((media / base) * 100)
    return de == null ? `${m} % ± no aplica` : `${m} ± ${entero((de / base) * 100)} %`
  }
  return de == null ? `${numero(media)} s ± no aplica` : `${numero(media)} ± ${numero(de)} s`
}

// Las marcas del eje, en la unidad elegida: [{ segundos, texto }].
export function marcasDelEje(escala, unidad, base = ESCALA_SEGUNDOS) {
  return Array.from({ length: 6 }, (_, k) => {
    const segundos = (escala / 5) * k
    return { segundos, texto: unidad === 'min' ? reloj(segundos) : unidad === 'pct' ? `${entero((segundos / base) * 100)} %` : entero(segundos) }
  })
}
