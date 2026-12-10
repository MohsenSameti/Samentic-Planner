import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, apiError } from './api'
import type { EditRecurrence, EnableRecurrence, RecurrenceSourceIntent } from './types'

const config: EnableRecurrence = { rule: { kind: 'monthly', day: 31 }, localEnableDate: '2024-01-01' }
const intent: RecurrenceSourceIntent = { task: { title: 'Routine', description: '', projectId: '', date: '2024-01-01', notes: '' }, recurrence: config }
beforeEach(() => { vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ saved: true })))) })
describe('typed recurrence API commands', () => {
  it('sends configuration, both scopes, delete, stop and owned source replay without history reads', async () => {
    const commands: EditRecurrence[] = [{ scope: 'occurrence', changes: { notes: 'Local' } }, { scope: 'future', changes: { title: 'Future' }, rule: { kind: 'weekly', weekday: 2 } }]
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ saved: true })))
    await api.enableRecurrence('task', config)
    for (const command of commands) await api.editRecurrence('task', command)
    await api.deleteRecurrence('task', { scope: 'future' })
    await api.stopRecurrence('task')
    await api.createRecurrenceSource('operation', intent)
    await api.enableRecurrenceSource('operation', intent)
    expect(vi.mocked(fetch).mock.calls.map(([url, init]) => [url, init?.method, JSON.parse(String(init?.body)) as unknown])).toEqual([
      ['/api/tasks/task/recurrence', 'POST', config],
      ...commands.map(command => ['/api/tasks/task/recurrence', 'PUT', command]),
      ['/api/tasks/task/recurrence', 'DELETE', { scope: 'future' }],
      ['/api/tasks/task/recurrence/stop', 'POST', {}],
      ['/api/recurrence-sources/operation', 'POST', intent],
      ['/api/recurrence-sources/operation/enable', 'POST', intent],
    ])
  })
  it.each([400, 401, 404, 409, 410])('rejects HTTP %s without swallowing conflicts or retrying', async status => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ error: 'Recoverable failure' }), { status }))
    await expect(api.enableRecurrenceSource('operation', intent)).rejects.toMatchObject({ status, message: 'Recoverable failure' })
    expect(fetch).toHaveBeenCalledOnce()
    expect(apiError.value).toBe('Recoverable failure')
  })
})
