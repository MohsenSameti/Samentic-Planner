import { computed, inject, onBeforeUnmount, watch, type Ref } from 'vue'
import type { Task } from '../types'
import type { ListGeometryHandle } from '../utils/listGeometry'
import { createListGeometry } from '../utils/listGeometry'
import { TASK_DRAG_SESSION_KEY, type TaskDragTarget } from './useTaskDragSession'

/** Both views use the same active slots and their existing owning scrollbar. */
export function useTaskDropTarget(
  date: () => string,
  activeTasks: Readonly<Ref<readonly Task[]>>,
  list: Readonly<Ref<ListGeometryHandle | null>>,
  scrollElement: () => HTMLElement | null,
) {
  const session = inject(TASK_DRAG_SESSION_KEY, null)
  const target: TaskDragTarget = {
    get date() { return date() },
    getActiveTaskIds: () => activeTasks.value.map(task => task.id),
    getGeometry: () => list.value?.getGeometry() ?? createListGeometry([], 80),
    getListElement: () => list.value?.getElement() ?? null,
    getScrollElement: scrollElement,
  }
  const destination = computed(() => session?.destination.value?.date === date() ? session.destination.value : null)
  const pinnedItemId = computed(() => session?.source.value?.date === date() ? session.source.value.taskId : null)

  function over(event: DragEvent): void {
    if (!session?.source.value) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    session.over(target, event.clientY)
  }

  function leave(event: DragEvent): void {
    const root = event.currentTarget
    if (root instanceof Node && event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return
    session?.leave(date())
  }

  watch(date, (_next, previous) => session?.leave(previous), { flush: 'sync' })
  onBeforeUnmount(() => session?.leave(date()))
  return { destination, pinnedItemId, over, leave }
}
