/**
 * Tests for the `VirtualList` component (spec §20).
 *
 * §20 changed `VirtualList` from a fixed-height assumption (broken
 * for variable-height task cards) to a measured-height system: each
 * rendered row reports its real height via a `ResizeObserver`, and
 * the list's scrollable height is the cumulative sum of measured
 * heights.
 *
 * happy-dom doesn't fire `ResizeObserver` callbacks spontaneously,
 * so these tests stub the observer and trigger entries manually. The
 * plain (non-virtualized) path stays unchanged; a few sanity tests
 * pin that to avoid regressing the ordinary 5–20-item day column.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, type PropType } from 'vue'
import VirtualList from './VirtualList.vue'

interface RowItem {
  id: string
  /** Simulated measured height in pixels. */
  height: number
}

interface ObserverEntry {
  target: Element
  contentRect: { height: number; width: number }
}

/**
 * Capture every `ResizeObserver` instance the component creates so
 * tests can fire entries synchronously and inspect the observed
 * elements. Replaces `globalThis.ResizeObserver` so the component
 * picks up the stub on `new ResizeObserver(...)`.
 */
const observers: Array<{
  observe: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
  fire: (entries: ObserverEntry[]) => void
}> = []

class ResizeObserverStub {
  public observe = vi.fn()
  public disconnect = vi.fn()
  public unobserve = vi.fn()
  constructor(cb: ResizeObserverCallback) {
    observers.push({
      observe: this.observe,
      disconnect: this.disconnect,
      fire: (entries) => cb(entries as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver),
    })
  }
}

beforeEach(() => {
  observers.length = 0
  // happy-dom's ResizeObserver is a no-op; install our stub.
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub
})

afterEach(() => {
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
})

/** Harness component that renders an item whose height we control. */
const Harness = defineComponent({
  props: {
    itemHeight: { type: Number, default: 80 },
    threshold: { type: Number, default: 50 },
    items: { type: Array as () => RowItem[], required: true },
    scrollElement: { type: Object as PropType<HTMLElement>, default: undefined },
  },
  components: { VirtualList },
  setup(props) {
    return () =>
      h(VirtualList, {
        items: props.items,
        itemHeight: props.itemHeight,
        threshold: props.threshold,
        overscan: 0,
        scrollElement: props.scrollElement,
      }, {
        default: (slot: { item: RowItem }) =>
          h('div', {
            class: 'row',
            'data-id': slot.item.id,
            'data-height': slot.item.height,
            style: { height: `${slot.item.height}px` },
          }, slot.item.id),
      })
  },
})

function itemsWithHeights(n: number, baseHeight = 80): RowItem[] {
  // Vary heights so the cumulative-offset math is non-trivial.
  return Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    height: baseHeight + (i % 3) * 12,
  }))
}

/** Give the observed viewport a layout height, then fire its resize callback. */
async function setContainerHeight(height: number): Promise<void> {
  await nextTick()
  for (const observer of observers) {
    for (const [target] of observer.observe.mock.calls) {
      if (target instanceof HTMLElement && target.classList.contains('virtual-list-container')) {
        Object.defineProperty(target, 'clientHeight', { value: height, configurable: true })
        observer.fire([{ target, contentRect: { height, width: 100 } }])
        return
      }
    }
  }
  throw new Error('No viewport ResizeObserver captured')
}

/** Deliver a resize only to the observer registered for this row. */
function measureRow(el: Element, height: number): void {
  const observer = observers.find(candidate => candidate.observe.mock.calls.some(([target]) => target === el))
  if (!observer) throw new Error('Missing row observer')
  observer.fire([{ target: el, contentRect: { height, width: 100 } }])
}

describe('VirtualList — plain path (below threshold)', () => {
  it('renders every item when the count is below threshold', () => {
    const items = itemsWithHeights(5)
    const wrapper = mount(Harness, { props: { items } })
    expect(wrapper.findAll('.row')).toHaveLength(5)
  })

  it('does not install a ResizeObserver for the plain path', () => {
    const items = itemsWithHeights(5)
    mount(Harness, { props: { items } })
    // No observer because shouldVirtualize is false at this count.
    expect(observers.length).toBe(0)
  })
})

describe('VirtualList — external scroll owner', () => {
  it('follows the owner scroll with content before the list and cleans up its listener', async () => {
    const owner = document.createElement('div')
    Object.defineProperty(owner, 'clientHeight', { value: 320 })
    vi.spyOn(owner, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 320))
    const wrapper = mount(Harness, { props: { items: itemsWithHeights(60), scrollElement: owner } })
    const list = wrapper.get('.virtual-list-container').element
    vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 120 - owner.scrollTop, 200, 4800))

    owner.scrollTop = 280
    owner.dispatchEvent(new Event('scroll'))
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.row').map(row => row.attributes('data-id'))).toEqual(['r2', 'r3', 'r4', 'r5'])

    const removeListener = vi.spyOn(owner, 'removeEventListener')
    wrapper.unmount()
    expect(removeListener).toHaveBeenCalledWith('scroll', expect.any(Function))
  })
})

describe('VirtualList — virtualized path (above threshold, spec §20)', () => {
  const ITEMS = itemsWithHeights(60)
  const THRESHOLD = 50

  it('starts observing when a plain list grows past the threshold', async () => {
    const wrapper = mount(Harness, { props: { items: itemsWithHeights(5) } })
    await wrapper.setProps({ items: itemsWithHeights(60) })
    await setContainerHeight(320)
    await wrapper.vm.$nextTick()
    const container = wrapper.get('.virtual-list-container')
    ;(container.element as HTMLElement).scrollTop = 800
    await container.trigger('scroll')
    expect(wrapper.find('.row[data-id="r10"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders only the visible window plus overscan', async () => {
    const wrapper = mount(Harness, { props: { items: ITEMS, threshold: THRESHOLD } })
    // Trigger the container's ResizeObserver so the visible-range
    // computation has a height to work with.
    await setContainerHeight(500)
    await wrapper.vm.$nextTick()
    const rendered = wrapper.findAll('.row').length
    expect(rendered).toBeGreaterThan(0)
    expect(rendered).toBeLessThan(ITEMS.length)
  })

  it('uses measured heights to compute cumulative offsets', async () => {
    const wrapper = mount(Harness, { props: { items: ITEMS, threshold: THRESHOLD } })
    // Measure the viewport before reporting each visible row's real height.
    await setContainerHeight(500)
    await wrapper.vm.$nextTick()

    // Find each row's DOM element and feed its measured height
    // back through the observer chain. The component stores them
    // and re-derives offsets.
    const items = wrapper.findAll('.virtual-list-item')
    items.forEach((item) => {
      const rowEl = item.find('.row').element as HTMLElement
      const id = rowEl.dataset['id']
      const height = Number(rowEl.dataset['height'])
      if (id) measureRow(item.element, height)
    })
    await wrapper.vm.$nextTick()

    // Spec §20 acceptance: "no rendered card overlaps its
    // neighbour". The second row's `top` is the first row's
    // measured height, not the estimate.
    const first = items[0]?.element as HTMLElement | undefined
    const second = items[1]?.element as HTMLElement | undefined
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(first?.style.transform).toMatch(/translateY\(0(px)?\)/)
    const firstRowEl = first?.querySelector('.row') as HTMLElement | undefined
    const firstHeight = Number(firstRowEl?.dataset['height'])
    const secondTransform = second?.style.transform ?? ''
    const match = secondTransform.match(/translateY\(([\d.]+)px\)/)
    const secondTop = match ? Number(match[1]) : NaN
    expect(secondTop).toBeCloseTo(firstHeight, 0)
  })

  it('keeps filling the viewport when measured rows are shorter than the estimate', async () => {
    const wrapper = mount(Harness, { props: { items: ITEMS } })
    await setContainerHeight(500)
    await wrapper.vm.$nextTick()

    for (const row of wrapper.findAll('.virtual-list-item')) {
      measureRow(row.element, 20)
    }
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.row[data-id="r7"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('falls back to props.itemHeight for rows that have not been measured', async () => {
    const wrapper = mount(Harness, {
      props: { items: ITEMS, threshold: THRESHOLD, itemHeight: 80 },
    })
    await setContainerHeight(500)
    await wrapper.vm.$nextTick()
    // Do NOT measure any row. Every offset must still be a valid
    // (cumulative-fallback) position so the user sees no
    // catastrophic layout collapse on first paint.
    const items = wrapper.findAll('.virtual-list-item')
    expect(items.length).toBeGreaterThan(0)
    items.forEach((item, i) => {
      const transform = (item.element as HTMLElement).style.transform
      const match = transform.match(/translateY\(([\d.]+)px\)/)
      const top = match ? Number(match[1]) : NaN
      expect(top).toBeCloseTo(i * 80, 0)
    })
  })
})
