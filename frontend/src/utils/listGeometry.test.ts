import { describe, expect, it } from 'vitest'
import { createListGeometry } from './listGeometry'

const items = Array.from({ length: 60 }, (_, index) => ({ id: `r${index}` }))

describe('listGeometry', () => {
  it('combines measured heights and estimates across the complete list', () => {
    const geometry = createListGeometry(items, 80, new Map([['r0', 120], ['r30', 40]]))
    expect(geometry.rows).toHaveLength(60)
    expect(geometry.rows[1]).toEqual({ id: 'r1', index: 1, offset: 120, height: 80, measured: false })
    expect(geometry.rows[30]).toEqual({ id: 'r30', index: 30, offset: 2440, height: 40, measured: true })
    expect(geometry.totalHeight).toBe(4800)
    expect(geometry.findInsertionIndex(2461)).toBe(31)
  })

  it('uses row midpoints and clamps insertion slots to list edges', () => {
    const geometry = createListGeometry(items.slice(0, 2), 80)
    expect([-100, 39, 40, 119, 120, 10000].map(y => geometry.findInsertionIndex(y)))
      .toEqual([0, 0, 1, 1, 2, 2])
    expect(createListGeometry([], 80).findInsertionIndex(100)).toBe(0)
  })
})
