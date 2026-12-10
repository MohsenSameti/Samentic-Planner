import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { createListGeometry } from '../utils/listGeometry'
import {
  resolveDragDestination, useTaskDragSession,
  type TaskDragSession, type TaskDragTarget,
} from './useTaskDragSession'

const source = { taskId: 'b', date: '2026-12-01' }
const ids = ['a', 'b', 'c']
const geometry = createListGeometry([...ids, 'done', 'skipped'].map(id => ({ id })), 80)

describe('task drag destinations', () => {
  it('resolves same-day slots after source removal and clamps outside the active group', () => {
    expect([-100, 39, 40, 120, 199, 200, 10000].map(offset =>
      resolveDragDestination(source, source.date, ids, geometry, offset).insertionIndex,
    )).toEqual([0, 0, 1, 1, 1, 2, 2])
    const last = resolveDragDestination(source, source.date, ids, geometry, 10000)
    expect(last.visibleTaskIds).toEqual(ids)
    expect(last.offset).toBe(240)
  })

  it('always appends cross-day drops, including above the first card', () => {
    const target = resolveDragDestination(source, '2026-12-02', ids, geometry, -100)
    expect(target.insertionIndex).toBe(3)
    expect(target.offset).toBe(240)
    expect(target.date).toBe('2026-12-02')
  })

  it('resolves empty active groups before completed content and empty lists', () => {
    expect(resolveDragDestination(source, source.date, [], geometry, 900).insertionIndex).toBe(0)
    expect(resolveDragDestination(source, source.date, [], geometry, 900).offset).toBe(0)
    expect(resolveDragDestination(source, '2026-12-02', [], createListGeometry([], 80), 900).offset).toBe(0)
  })

  it('finds offscreen destinations using complete measured/estimated geometry', () => {
    const activeIds = Array.from({ length: 100 }, (_, i) => `t${i}`)
    const all = createListGeometry(activeIds.map(id => ({ id })), 80, new Map([['t0', 120]]))
    const result = resolveDragDestination({ taskId: 't0', date: source.date }, source.date, activeIds, all, 6500)
    expect(result.insertionIndex).toBe(80)
    expect(result.offset).toBe(6520)
    expect(result.visibleTaskIds).toEqual(activeIds)
  })
})

let frames: Map<number, FrameRequestCallback>
let nextId: number
const mounted: Array<{ unmount(): void }> = []

beforeEach(() => {
  frames = new Map()
  nextId = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
    frames.set(++nextId, callback)
    return nextId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => { frames.delete(id) })
})

afterEach(() => { mounted.splice(0).forEach(wrapper => wrapper.unmount()) })

function frame(time = 16): void {
  const queued = [...frames.values()]
  frames.clear()
  queued.forEach(callback => callback(time))
}

function harness() {
  const navigation = ref('week:2026-12-01')
  let session: TaskDragSession | undefined
  const wrapper = mount(defineComponent({
    setup() {
      session = useTaskDragSession(navigation)
      return () => null
    },
  }))
  mounted.push(wrapper)
  if (!session) throw new Error('Session not created')
  const owner = document.createElement('div')
  Object.defineProperties(owner, {
    clientHeight: { value: 200, configurable: true },
    scrollHeight: { value: 8000, configurable: true },
  })
  vi.spyOn(owner, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 300, 200))
  const list = document.createElement('div')
  // A quick-add sibling takes the first 120px in the scroll owner.
  vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 220 - owner.scrollTop, 300, 8000))
  const activeIds = Array.from({ length: 100 }, (_, i) => `t${i}`)
  const target: TaskDragTarget = {
    date: source.date,
    getActiveTaskIds: () => activeIds,
    getGeometry: () => createListGeometry(activeIds.map(id => ({ id })), 80),
    getListElement: () => list,
    getScrollElement: () => owner,
  }
  return { session, owner, list, target, navigation, wrapper }
}

const active = { id: 't0', date: source.date, status: 'active' as const }

describe('useTaskDragSession', () => {
  it('rejects non-active starts and shares source identity without reading dataTransfer', () => {
    const { session, target } = harness()
    expect(session.start({ ...active, status: 'completed' })).toBe(false)
    session.over(target, 200)
    expect(session.source.value).toBeNull()
    expect(session.destination.value).toBeNull()
    expect(session.start(active)).toBe(true)
    session.over({ ...target, date: '2026-12-02' }, 100)
    expect(session.source.value).toEqual({ taskId: 't0', date: source.date })
    expect(session.destination.value?.insertionIndex).toBe(100)
  })

  it('uses the list origin after quick-add and recomputes on owner scroll', () => {
    const { session, target, owner } = harness()
    session.start(active)
    session.over(target, 260)
    expect(session.destination.value?.insertionIndex).toBe(0)
    owner.scrollTop = 6400
    owner.dispatchEvent(new Event('scroll'))
    expect(session.destination.value?.insertionIndex).toBe(80)
    expect(session.destination.value?.offset).toBe(6480)
  })

  it('accounts for content scroll and borders when the list is its own scroll owner', () => {
    const { session, target, owner } = harness()
    Object.defineProperty(owner, 'clientTop', { value: 2 })
    owner.scrollTop = 6400
    session.start(active)
    session.over({ ...target, getListElement: () => owner }, 142)
    expect(session.destination.value?.insertionIndex).toBe(80)
    expect(session.destination.value?.offset).toBe(6480)
  })

  it('auto-scrolls the owning element at a bounded speed and recalculates without further dragover', () => {
    const { session, target, owner } = harness()
    session.start(active)
    session.over(target, 299)
    expect(frames.size).toBe(1)
    session.over(target, 299)
    expect(frames.size).toBe(1)
    const initialSlot = session.destination.value?.insertionIndex
    for (let i = 1; i <= 20; i++) frame(i * 16)
    expect(owner.scrollTop).toBeGreaterThan(100)
    expect(owner.scrollTop).toBeLessThanOrEqual(20 * 16 * 0.72)
    expect(session.destination.value?.insertionIndex).toBeGreaterThan(initialSlot ?? 0)
    session.over(target, 200)
    expect(frames.size).toBe(0)
    owner.scrollTop = 100
    session.over(target, 101)
    frame(400)
    expect(owner.scrollTop).toBeLessThan(100)
  })

  it('bounds delayed frames and follows fresh active-list geometry', () => {
    const { session, target, owner } = harness()
    session.start(active)
    session.over(target, 300)
    frame(16)
    const beforeStall = owner.scrollTop
    frame(10000)
    expect(owner.scrollTop - beforeStall).toBeCloseTo(32 * 0.72)
    const nextIds = ['t0', 't1']
    session.over({ ...target, getActiveTaskIds: () => nextIds }, 300)
    expect(session.destination.value?.insertionIndex).toBeLessThanOrEqual(1)
    expect(session.destination.value?.visibleTaskIds).toEqual(nextIds)
  })

  it('clamps at scroll bounds and stops scheduling idle animation frames', () => {
    const { session, target, owner } = harness()
    session.start(active)
    session.over(target, 100)
    expect(frames.size).toBe(0)
    owner.scrollTop = 7799
    session.over(target, 300)
    frame()
    expect(owner.scrollTop).toBe(7800)
    expect(frames.size).toBe(0)
  })

  it('clears only the departed target and removes its scroll listener and frame', () => {
    const { session, target, owner } = harness()
    const remove = vi.spyOn(owner, 'removeEventListener')
    session.start(active)
    session.over(target, 299)
    session.leave('2026-12-02')
    expect(session.destination.value).not.toBeNull()
    session.leave(source.date)
    expect(session.destination.value).toBeNull()
    expect(session.source.value).not.toBeNull()
    expect(frames.size).toBe(0)
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function))
    session.over({ ...target, date: '2026-12-02' }, 299)
    expect(session.destination.value?.date).toBe('2026-12-02')
  })

  it('switches scroll owners without leaving a competing frame or listener behind', () => {
    const { session, target, owner } = harness()
    const second = harness()
    const remove = vi.spyOn(owner, 'removeEventListener')
    session.start(active)
    session.over(target, 299)
    session.over({ ...second.target, date: '2026-12-02' }, 299)
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function))
    expect(frames.size).toBe(1)
    frame()
    expect(owner.scrollTop).toBe(0)
    expect(second.owner.scrollTop).toBeGreaterThan(0)
    expect(session.destination.value?.date).toBe('2026-12-02')
  })

  it('returns the source and destination on drop, then releases all transient state', () => {
    const { session, target, owner } = harness()
    session.start(active)
    session.over(target, 299)
    const request = session.takeDrop()
    expect(request?.source).toEqual({ taskId: 't0', date: source.date })
    expect(request?.destination.date).toBe(source.date)
    expect(session.source.value).toBeNull()
    expect(session.destination.value).toBeNull()
    expect(frames.size).toBe(0)
    owner.dispatchEvent(new Event('scroll'))
    expect(session.destination.value).toBeNull()
    expect(session.takeDrop()).toBeNull()
  })

  it.each(['dragend', 'drop', 'Escape', 'cancel', 'navigation', 'unmount'])(
    'cleans up on %s', async reason => {
      const { session, target, owner, navigation, wrapper } = harness()
      const remove = vi.spyOn(owner, 'removeEventListener')
      session.start(active)
      session.over(target, 299)
      if (reason === 'cancel') session.cancel()
      else if (reason === 'navigation') { navigation.value = 'day:2026-12-02'; await nextTick() }
      else if (reason === 'unmount') wrapper.unmount()
      else if (reason === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      else window.dispatchEvent(new Event(reason))
      expect(session.source.value).toBeNull()
      expect(session.destination.value).toBeNull()
      expect(frames.size).toBe(0)
      expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function))
    },
  )
})

it('rejects recurring cross-day destinations but retains same-day active ordering', () => {
  const { session, target } = harness()
  const recurring = { ...active, recurrence: { seriesId: 's', scheduledDate: active.date, rule: { kind: 'daily' as const } } }
  session.start(recurring)
  session.over(target, 270)
  expect(session.destination.value?.date).toBe(active.date)
  session.over({ ...target, date: '2026-12-02' }, 270)
  expect(session.destination.value).toBeNull()
  expect(session.takeDrop()).toBeNull()
})
