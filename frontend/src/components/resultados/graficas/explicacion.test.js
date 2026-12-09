import { describe, it, expect } from 'vitest'
import { tiempoEnPalabras, reloj, valorEnUnidad, textoMediaDeEnUnidad, marcasDelEje } from './explicacion'

describe('tiempo en palabras y en reloj', () => {
  it('dice minutos y segundos, y calla lo que vale cero', () => {
    expect(tiempoEnPalabras(45)).toBe('45 s')
    expect(tiempoEnPalabras(142.6)).toBe('2 min 23 s')
    expect(tiempoEnPalabras(120)).toBe('2 min')
    expect(tiempoEnPalabras(300)).toBe('5 min')
  })

  it('el reloj lleva los segundos con dos cifras', () => {
    expect(reloj(142.6)).toBe('2:23')
    expect(reloj(65)).toBe('1:05')
    expect(reloj(0)).toBe('0:00')
  })
})

describe('valores en la unidad elegida', () => {
  it('segundos, reloj y porcentaje del tiempo', () => {
    expect(valorEnUnidad(120, 's')).toBe('120,0 s')
    expect(valorEnUnidad(120, 'min')).toBe('2:00')
    expect(valorEnUnidad(120, 'pct')).toBe('40 %')
    expect(valorEnUnidad(null, 's')).toBeNull()
  })

  it('el porcentaje usa la duración que se le da como el 100 %', () => {
    expect(valorEnUnidad(150, 'pct', 150)).toBe('100 %')
  })

  it('media ± DE en cada unidad; sin DE dice «no aplica»; sin media, «sin datos»', () => {
    expect(textoMediaDeEnUnidad(120, 10, 's')).toBe('120,0 ± 10,0 s')
    expect(textoMediaDeEnUnidad(120, 10, 'min')).toBe('2:00 ± 0:10')
    expect(textoMediaDeEnUnidad(120, 15, 'pct')).toBe('40 ± 5 %')
    expect(textoMediaDeEnUnidad(42, null, 's')).toBe('42,0 s ± no aplica')
    expect(textoMediaDeEnUnidad(60, null, 'pct')).toBe('20 % ± no aplica')
    expect(textoMediaDeEnUnidad(null, null, 's')).toBe('sin datos')
  })

  it('las marcas del eje siguen la unidad', () => {
    expect(marcasDelEje(300, 's').map((m) => m.texto)).toEqual(['0', '60', '120', '180', '240', '300'])
    expect(marcasDelEje(300, 'min').map((m) => m.texto)).toEqual(['0:00', '1:00', '2:00', '3:00', '4:00', '5:00'])
    expect(marcasDelEje(300, 'pct').map((m) => m.texto)).toEqual(['0 %', '20 %', '40 %', '60 %', '80 %', '100 %'])
  })
})
