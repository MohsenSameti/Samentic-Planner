import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { Task } from '../types'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const task: Task = {
  id: 'shared', title: 'Old session task', description: '', projectId: 'p1',
  date: '2024-01-03', status: 'active', notes: '', sortOrder: 0, createdAt: 1, updatedAt: 1,
}
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
})

beforeEach(() => { vi.resetModules() })

describe('useTasks with the real API session boundary', () => {
  it.each([400, 401, 503] as const)('ignores a stale mutation HTTP %s after reset and relogin', async status => {
    const pending = deferred<Response>()
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      if (String(input).endsWith('/auth/status')) return json({ setupRequired: false, authenticated: true })
      if (String(input).endsWith('/tasks/shared') && init?.method === 'PUT') return pending.promise
      return json({ success: true })
    })
    vi.stubGlobal('fetch', fetchSpy)
    const { apiError, isLoading } = await import('../api')
    const { useAuth } = await import('./useAuth')
    const { useTasks } = await import('./useTasks')
    const auth = useAuth()
    await flushPromises()
    expect(auth.isAuthenticated).toBe(true)
    const store = useTasks()
    store.tasks.value = [{ ...task }]
    const result = store.updateTask(task.id, { title: 'Old edit' }).catch((error: unknown) => error)
    await flushPromises()
    expect(fetchSpy.mock.calls.some(([input, init]) => String(input).endsWith('/tasks/shared') && init?.method === 'PUT')).toBe(true)
    store.reset()
    await auth.logout()
    await auth.login('password')
    store.tasks.value = [{ ...task, title: 'New session task' }]
    apiError.value = 'New session feedback'
    isLoading.value = true
    pending.resolve(json({ error: 'Old mutation failure' }, status))
    expect(await result).toMatchObject({ name: 'AbortError' })
    expect(apiError.value).toBe('New session feedback')
    expect(auth.isAuthenticated).toBe(true)
    expect(isLoading.value).toBe(true)
    expect(store.tasks.value[0]?.title).toBe('New session task')
    expect(store.mutationError.value).toBeNull()
    expect(fetchSpy.mock.calls.filter(([input]) => String(input).endsWith('/tasks/shared'))).toHaveLength(1)
  })

  it('keeps current-session 400 feedback and 401 authentication expiry', async () => {
    let status = 400
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async input => {
      if (String(input).endsWith('/auth/status')) return json({ setupRequired: false, authenticated: true })
      return json({ error: 'Current mutation failure' }, status)
    }))
    const { apiError } = await import('../api')
    const { useAuth } = await import('./useAuth')
    const { useTasks } = await import('./useTasks')
    const auth = useAuth()
    await flushPromises()
    const store = useTasks()
    store.tasks.value = [{ ...task }]
    await expect(store.updateTask(task.id, { title: 'Edit' })).rejects.toThrow('Current mutation failure')
    expect(apiError.value).toBe('Current mutation failure')
    expect(auth.isAuthenticated).toBe(true)
    status = 401
    await expect(store.updateTask(task.id, { title: 'Edit again' })).rejects.toThrow('Current mutation failure')
    expect(auth.isAuthenticated).toBe(false)
    expect(apiError.value).toBe('Current mutation failure')
  })

  it('does not retry a stale network failure after reset', async () => {
    const pending = deferred<Response>()
    const fetchSpy = vi.fn<typeof fetch>().mockReturnValue(pending.promise)
    vi.stubGlobal('fetch', fetchSpy)
    const { apiError } = await import('../api')
    const { useTasks } = await import('./useTasks')
    const store = useTasks()
    store.tasks.value = [{ ...task }]
    const result = store.updateTask(task.id, { title: 'Old edit' }).catch((error: unknown) => error)
    store.reset()
    apiError.value = 'New session feedback'
    pending.reject(new TypeError('Failed to fetch'))
    expect(await result).toMatchObject({ name: 'AbortError' })
    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(apiError.value).toBe('New session feedback')
  })
})
