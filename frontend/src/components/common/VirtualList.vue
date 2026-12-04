<script setup lang="ts">
/**
 * Reusable vertical virtual list with variable-height items.
 *
 * Render path is selected per render by `shouldVirtualize`:
 *
 * - Below `threshold` items: render directly with no observers.
 *   This is the typical case for the planner's day columns
 *   (5–20 items per day) and keeps the cost minimal.
 * - Above `threshold`: install a `ResizeObserver` per visible row
 *   plus a container `ResizeObserver` + a `scroll` listener, render
 *   only the items in the viewport plus `overscan` rows on either
 *   side. Item heights are measured per-item and stored in a
 *   `Map<id, height>`; the list's total scrollable height is the
 *   cumulative sum of measured heights.
 *
 * Spec §20: the previous version assumed a fixed `itemHeight` both
 * as the slot's `height` and as its `translateY` offset. Real cards
 * are variable-height (description clamp, expanded notes textarea),
 * so above the threshold items overlapped or clipped — the
 * virtualizer was actively broken for the case it exists to serve.
 * The fix gates measurement to the virtualized path so the
 * ordinary 5–20-item column pays nothing.
 */

import {
  computed,
  onBeforeUnmount,
  onUpdated,
  reactive,
  ref,
  watch,
  type CSSProperties,
} from 'vue'
import { createListGeometry, geometryFromRows, type ListGeometry, type ListGeometryHandle } from '../../utils/listGeometry'

interface Item {
  id: string
}

const props = withDefaults(
  defineProps<{
    items: readonly Item[]
    /**
     * Initial / fallback height (px) used while the per-item
     * `ResizeObserver` hasn't measured a real value yet, and as the
     * starting estimate so the first paint doesn't jump.
     */
    itemHeight: number
    /** Keep the native drag source mounted even when it leaves the viewport. */
    pinnedItemId?: string | null
    overscan?: number
    /** Skip virtualization below this count. */
    threshold?: number
    /** Optional shared scroll owner; the list then occupies its full content height. */
    scrollElement?: HTMLElement | null
  }>(),
  { overscan: 10, threshold: 50 },
)

const shouldVirtualize = computed<boolean>(() => props.items.length > props.threshold)

/* ------------------------------------------------------------------ */
/* Virtualized path                                                     */
/* ------------------------------------------------------------------ */

const containerRef = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const containerHeight = ref(0)

function updateViewport(): void {
  const node = containerRef.value
  const owner = props.scrollElement ?? node
  if (!node || !owner) return
  containerHeight.value = owner.clientHeight
  // Account for quick-add or other content before this list in the owner.
  scrollTop.value = props.scrollElement
    ? owner.getBoundingClientRect().top + owner.clientTop - node.getBoundingClientRect().top
    : owner.scrollTop
}

/**
 * Per-item measured heights keyed by `id`. Falls back to
 * `props.itemHeight` for items that have never been measured (e.g.
 * scrolled off-screen before their `ResizeObserver` fired).
 *
 * Stored in a `reactive` Map so per-item updates don't re-run the
 * whole offset computation — only the affected entries' get() calls
 * recompute.
 */
const measuredHeights = reactive<Map<string, number>>(new Map())

/** Per-row `ResizeObserver`s, keyed by `id`. Disconnected when
 *  the row leaves the rendered set so an unbounded list doesn't
 *  leak observers. */
const rowObservers = new Map<string, ResizeObserver>()

const rowElements = new Map<string, HTMLElement>()

function observeRow(id: string, el: HTMLElement): void {
  if (!shouldVirtualize.value || rowObservers.has(id)) return
  const ro = new ResizeObserver(entries => {
    for (const entry of entries) {
      const h = entry.contentRect.height
      if (h > 0 && measuredHeights.get(id) !== h) {
        measuredHeights.set(id, h)
      }
    }
  })
  ro.observe(el)
  rowObservers.set(id, ro)
}

function unobserveRow(id: string): void {
  const ro = rowObservers.get(id)
  if (!ro) return
  ro.disconnect()
  rowObservers.delete(id)
}

/** Resolve an item's height: measured first, then the prop's
 *  initial-estimate fallback. */
function heightFor(item: Item): number {
  return measuredHeights.get(item.id) ?? props.itemHeight
}

watch(
  [containerRef, () => props.scrollElement, shouldVirtualize],
  ([node, externalOwner, virtualized], _previous, onCleanup) => {
    if (!node || !virtualized) return
    const owner = externalOwner ?? node
    const observer = new ResizeObserver(() => updateViewport())
    observer.observe(owner)
    if (externalOwner) observer.observe(node)
    owner.addEventListener('scroll', updateViewport, { passive: true })
    updateViewport()
    onCleanup(() => {
      observer.disconnect()
      owner.removeEventListener('scroll', updateViewport)
    })
  },
  { flush: 'post' },
)

// Sibling content (such as quick-add) can move the list without resizing it.
onUpdated(updateViewport)

onBeforeUnmount(() => {
  rowElements.clear()
  for (const ro of rowObservers.values()) ro.disconnect()
  rowObservers.clear()
})

const itemCount = computed<number>(() => props.items.length)

const geometry = computed(() => createListGeometry(props.items, props.itemHeight, measuredHeights))
const itemOffsets = computed(() => geometry.value.rows.map(row => row.offset))
const totalHeight = computed(() => geometry.value.totalHeight)

/** Plain lists read layout only on demand and keep their observer-free fast path. */
function getGeometry(): ListGeometry {
  if (shouldVirtualize.value) return geometry.value
  const origin = containerRef.value?.getBoundingClientRect().top ?? 0
  return geometryFromRows(geometry.value.rows.map(row => {
    const rect = rowElements.get(row.id)?.getBoundingClientRect()
    return rect && rect.height > 0
      ? { ...row, offset: rect.top - origin, height: rect.height, measured: true }
      : row
  }))
}

function getElement(): HTMLElement | null {
  return containerRef.value
}

defineExpose<ListGeometryHandle>({ getGeometry, getElement })

/** Find visible rows from measured offsets so short or tall cards leave no gaps. */
const visibleRange = computed<{ start: number; end: number }>(() => {
  const offsets = itemOffsets.value
  const top = scrollTop.value
  const bottom = top + containerHeight.value
  let first = 0
  while (first < itemCount.value) {
    const item = props.items[first]
    if (item && (offsets[first] ?? 0) + heightFor(item) > top) break
    first++
  }
  let end = first
  while (end < itemCount.value && (offsets[end] ?? 0) < bottom) end++
  return {
    start: Math.max(0, first - props.overscan),
    end: Math.min(itemCount.value, end + props.overscan),
  }
})

const renderedRows = computed(() => {
  if (!shouldVirtualize.value) return props.items.map((item, index) => ({ item, index }))
  const { start, end } = visibleRange.value
  const indices = new Set(Array.from({ length: end - start }, (_, index) => start + index))
  const pinnedIndex = props.items.findIndex(item => item.id === props.pinnedItemId)
  if (pinnedIndex >= 0) indices.add(pinnedIndex)
  return [...indices].sort((a, b) => a - b).flatMap(index => {
    const item = props.items[index]
    return item ? [{ item, index }] : []
  })
})

function itemOffsetStyle(index: number): CSSProperties | undefined {
  if (!shouldVirtualize.value) return undefined
  return {
    position: 'absolute',
    top: 0,
    insetInlineStart: 0,
    width: '100%',
    transform: `translateY(${itemOffsets.value[index] ?? 0}px)`,
  }
}

/**
 * Re-bind row observers whenever the rendered set changes (because
 * the user scrolled, or the items prop changed). Old observers are
 * disconnected so the active set never grows unbounded.
 */
watch(
  renderedRows,
  (next, prev) => {
    const nextIds = new Set(next.map(row => row.item.id))
    const prevIds = new Set(prev?.map(row => row.item.id) ?? [])
    for (const id of prevIds) {
      if (!nextIds.has(id)) unobserveRow(id)
    }
    // New rows attach their observers via the `ref` callback on the
    // rendered element (see template).
  },
)

/**
 * `ref` callback for each rendered virtual row. Attaches (or
 * detaches) the per-row `ResizeObserver` as the element mounts /
 * unmounts.
 */
function setRowRef(id: string, el: Element | null): void {
  if (el instanceof HTMLElement) {
    rowElements.set(id, el)
    observeRow(id, el)
  } else {
    rowElements.delete(id)
    unobserveRow(id)
  }
}

watch(shouldVirtualize, virtualized => {
  if (virtualized) {
    for (const [id, el] of rowElements) observeRow(id, el)
  } else {
    for (const id of rowObservers.keys()) unobserveRow(id)
  }
})

const containerStyle = computed<CSSProperties | undefined>(() => shouldVirtualize.value ? ({
  position: 'relative',
  overflowY: props.scrollElement ? 'visible' : 'auto',
  height: props.scrollElement ? 'auto' : '100%',
  flexShrink: props.scrollElement ? 0 : undefined,
}) : undefined)

const wrapperStyle = computed<CSSProperties | undefined>(() => shouldVirtualize.value ? ({
  position: 'relative',
  height: `${totalHeight.value}px`,
}) : undefined)

</script>

<template>
  <div
    ref="containerRef"
    :class="shouldVirtualize ? 'virtual-list-container' : 'virtual-list-plain'"
    :style="containerStyle"
  >
    <div class="virtual-list-wrapper" :style="wrapperStyle">
      <div
        v-for="row in renderedRows"
        :key="row.item.id"
        :ref="(el) => setRowRef(row.item.id, el as Element | null)"
        class="virtual-list-item"
        :class="{ 'virtual-list-item--plain': !shouldVirtualize }"
        :style="itemOffsetStyle(row.index)"
      >
        <slot :item="row.item" :index="row.index" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.virtual-list-container,
.virtual-list-plain {
  width: 100%;
}

.virtual-list-wrapper {
  width: 100%;
}

.virtual-list-plain,
.virtual-list-plain > .virtual-list-wrapper {
  display: flex;
  flex-direction: column;
  gap: inherit;
}

.virtual-list-item--plain {
  position: static;
}
</style>
