export interface ListRowGeometry {
  readonly id: string
  readonly index: number
  readonly offset: number
  readonly height: number
  readonly measured: boolean
}

/** Coordinates are relative to the list, independent of its scroll owner. */
export interface ListGeometry {
  readonly rows: readonly ListRowGeometry[]
  readonly totalHeight: number
  findInsertionIndex(offset: number): number
}

export interface ListGeometryHandle {
  getGeometry(): ListGeometry
  getElement(): HTMLElement | null
}

export function geometryFromRows(rows: readonly ListRowGeometry[]): ListGeometry {
  const last = rows[rows.length - 1]
  return {
    rows,
    totalHeight: last ? last.offset + last.height : 0,
    findInsertionIndex(offset) {
      let start = 0
      let end = rows.length
      while (start < end) {
        const middle = Math.floor((start + end) / 2)
        const row = rows[middle]
        if (row && offset >= row.offset + row.height / 2) start = middle + 1
        else end = middle
      }
      return start
    },
  }
}

/** Unmounted rows retain their last measured height or use the initial estimate. */
export function createListGeometry(
  items: readonly { id: string }[],
  itemHeight: number,
  measuredHeights: ReadonlyMap<string, number> = new Map(),
): ListGeometry {
  let offset = 0
  return geometryFromRows(items.map((item, index) => {
    const measured = measuredHeights.get(item.id)
    const height = measured ?? itemHeight
    const row = { id: item.id, index, offset, height, measured: measured !== undefined }
    offset += height
    return row
  }))
}
