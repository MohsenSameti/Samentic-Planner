import { test, expect, openPlanner } from '../../test/e2e'
import type { Task } from '../../types'

test('large day lists and expanded cancelled trays share one scroll owner', async ({ page }) => {
  await openPlanner(page)
  const statuses: Task['status'][] = [
    ...Array.from({ length: 49 }, (): Task['status'] => 'active'),
    'completed', 'skipped',
    ...Array.from({ length: 8 }, (): Task['status'] => 'cancelled'),
  ]
  for (const [index, status] of statuses.entries()) {
    const response = await page.request.post('/api/tasks', { data: {
      projectId: '', title: `Scroll task ${index}`, date: '2026-05-13', status,
      description: index % 2 === 0 ? 'A longer description that wraps across multiple lines in a narrow day column.' : '',
      notes: '',
    } })
    expect(response.ok()).toBe(true)
  }
  await page.reload()

  const column = page.locator('.day-column.today')
  const owner = column.locator('.task-list')
  const virtualList = owner.locator('.virtual-list-container')
  const firstTask = owner.locator('.task-card').filter({ hasText: 'Scroll task 0' })
  const lastPrimary = owner.locator('.task-card.skipped').filter({ hasText: 'Scroll task 50' })
  const toggle = owner.getByRole('button', { name: 'Show cancelled tasks (8)', exact: true })
  await toggle.click()
  await expect(owner.getByRole('button', { name: 'Hide cancelled tasks (8)', exact: true })).toHaveAttribute('aria-expanded', 'true')

  // The virtualized rows must occupy their content height in the shared flow.
  await expect.poll(() => virtualList.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(500)
  expect(await owner.evaluate(element => Array.from(element.querySelectorAll('*')).filter(child => {
    const style = getComputedStyle(child)
    return /^(auto|scroll)$/.test(style.overflowY) && child.scrollHeight > child.clientHeight
  }).length)).toBe(0)

  await owner.evaluate(element => { element.scrollTop = 0 })
  await expect(firstTask).toBeInViewport()
  await column.getByRole('button', { name: 'Add task', exact: true }).click()
  await expect(owner.locator('.quick-add-input')).toBeInViewport()

  // Reach the end of the primary list using only the outer owner's scrollTop.
  await owner.evaluate(element => {
    const list = element.querySelector('.virtual-list-container')
    if (!(list instanceof HTMLElement)) throw new Error('Missing virtual list')
    element.scrollTop += list.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom
  })
  await expect(lastPrimary).toBeInViewport()

  await owner.evaluate(element => { element.scrollTop = element.scrollHeight })
  const lastCancelled = owner.locator('.cancelled-tray .task-card').filter({ hasText: 'Scroll task 58' })
  await expect(lastCancelled).toBeInViewport()
  await owner.getByRole('button', { name: 'Hide cancelled tasks (8)', exact: true }).click()
  await expect(owner.locator('.cancelled-tray-items')).toHaveCount(0)
  await owner.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect(lastPrimary).toBeInViewport()
  await owner.evaluate(element => { element.scrollTop = 0 })
  await expect(firstTask).toBeInViewport()
  await expect(owner.locator('.quick-add-input')).toBeInViewport()
})
