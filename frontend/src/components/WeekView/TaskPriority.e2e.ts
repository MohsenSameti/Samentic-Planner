import { test, expect, openPlanner, openSidebar, closeSidebar } from '../../test/e2e'
import type { Locator, Page } from '@playwright/test'
import type { Task } from '../../types'

const TODAY = '2026-05-13'
const TOMORROW = '2026-05-14'

type TaskStatus = Task['status']

function taskCard(page: Page, title: string): Locator {
  return page.locator('.task-card').filter({ has: page.getByText(title, { exact: true }) }).first()
}

async function expectDropAlignment(indicator: Locator, neighbour: Locator, edge: 'start' | 'end' = 'start'): Promise<void> {
  await expect.poll(async () => {
    const [line, card] = await Promise.all([indicator.boundingBox(), neighbour.boundingBox()])
    if (!line || !card) return Number.POSITIVE_INFINITY
    return Math.abs(line.y - card.y - (edge === 'end' ? card.height : 0))
  }).toBeLessThanOrEqual(2)
}

async function createTask(
  page: Page,
  title: string,
  status: TaskStatus = 'active',
  date: string = TODAY,
  projectId = '',
): Promise<Task> {
  const response = await page.request.post('/api/tasks', {
    data: { projectId, title, description: '', date, status, notes: '' },
  })
  expect(response.status()).toBe(201)
  const task: Task = await response.json()
  return task
}

async function getTasks(page: Page): Promise<Task[]> {
  const response = await page.request.get('/api/tasks')
  expect(response.ok()).toBe(true)
  const tasks: Task[] = await response.json()
  return tasks
}

async function createProject(page: Page, name: string): Promise<string> {
  const response = await page.request.post('/api/projects', {
    data: { name, color: '#3c8d9e' },
  })
  expect(response.status()).toBe(201)
  const project: { id: string } = await response.json()
  return project.id
}

async function moveThroughMenu(page: Page, title: string, date: string): Promise<void> {
  await taskCard(page, title).getByRole('button', { name: `Task actions: ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Move to...', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Move Task', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Move to', { exact: true }).fill(date)
  const saved = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
  expect((await saved).ok()).toBe(true)
  await expect(dialog).toBeHidden()
}

for (const language of ['en', 'fa'] as const) {
  test(`priority menus persist, announce, and fit in ${language}`, async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
    await openPlanner(page)
    const titles = ['First', 'Middle', 'Last']
    for (const title of titles) await createTask(page, title)
    await page.evaluate(value => localStorage.setItem('planner.language', value), language)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: language === 'fa' ? 'برنامه‌ریز' : 'Planner', exact: true })).toBeVisible()

    const labels = language === 'en'
      ? {
        actions: 'Task actions: Middle', up: 'Move up: Middle', down: 'Move down: Middle',
        saved: 'Moved up: Middle', back: 'Back to week',
      }
      : {
        actions: 'عملیات کار: Middle', up: 'انتقال به بالا: Middle', down: 'انتقال به پایین: Middle',
        saved: 'به بالا منتقل شد: Middle', back: 'بازگشت به هفته',
      }
    const trigger = page.getByRole('button', { name: labels.actions, exact: true })
    await trigger.click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const bounds = await menu.boundingBox()
    const viewport = page.viewportSize()
    expect(bounds).not.toBeNull()
    expect(viewport).not.toBeNull()
    if (!bounds || !viewport) throw new Error('Priority menu has no measurable viewport bounds')
    expect(bounds.x).toBeGreaterThanOrEqual(7)
    expect(bounds.y).toBeGreaterThanOrEqual(7)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width - 7)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height - 7)

    const up = page.getByRole('menuitem', { name: labels.up, exact: true })
    await expect(up).toBeFocused()
    const saved = page.getByRole('status')
    const savedRequest = page.waitForResponse(response =>
      response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
    )
    await up.press('Enter')
    expect((await savedRequest).ok()).toBe(true)
    await expect(saved).toContainText(labels.saved)
    await expect(trigger).toBeFocused()
    await expect(page.locator('.day-column.today .task-title')).toHaveText(['Middle', 'First', 'Last'])

    await page.reload()
    await expect(page.locator('.day-column.today .task-title')).toHaveText(['Middle', 'First', 'Last'])
    await page.locator('.day-column.today .open-day-btn').click()
    await expect(page.getByRole('button', { name: labels.back, exact: true })).toBeVisible()
    const dayTasks = page.locator('.day-view-tasks .task-title')
    await expect(dayTasks).toHaveText(['Middle', 'First', 'Last'])

    await page.getByRole('button', { name: labels.actions, exact: true }).click()
    await expect(page.getByRole('menuitem', { name: labels.up, exact: true })).toHaveCount(0)
    const down = page.getByRole('menuitem', { name: labels.down, exact: true })
    const savedDown = page.waitForResponse(response =>
      response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
    )
    if (testInfo.project.name === 'mobile' || testInfo.project.name === 'tablet') {
      await down.tap()
    } else {
      await down.click()
    }
    expect((await savedDown).ok()).toBe(true)
    await expect(page.getByRole('status')).toContainText(
      language === 'en' ? 'Moved down: Middle' : 'به پایین منتقل شد: Middle',
    )
    await expect(page.locator('.day-view-tasks .task-title')).toHaveText(['First', 'Middle', 'Last'])
    await expect(page.getByRole('button', { name: labels.actions, exact: true })).toBeFocused()

    await page.setViewportSize({ width: 360, height: 740 })
    await page.getByRole('button', { name: labels.actions, exact: true }).click()
    const narrowMenu = page.getByRole('menu')
    const narrowBounds = await narrowMenu.boundingBox()
    expect(narrowBounds).not.toBeNull()
    if (!narrowBounds) throw new Error('Priority menu has no bounds at 360px')
    expect(narrowBounds.x).toBeGreaterThanOrEqual(0)
    expect(narrowBounds.x + narrowBounds.width).toBeLessThanOrEqual(360)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
    await expect(narrowMenu.getByRole('menuitem', { name: labels.down, exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(page.locator('.day-column.today .task-title')).toHaveText(['First', 'Middle', 'Last'])
    await page.locator('.day-column.today .open-day-btn').click()
    await expect(page.locator('.day-view-tasks .task-title')).toHaveText(['First', 'Middle', 'Last'])
  })
}

test('filtered priority moves keep hidden tasks ordered and reload consistently', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
  await openPlanner(page)
  const focusProject = await createProject(page, 'Focus')
  const hiddenProject = await createProject(page, 'Hidden')
  await createTask(page, 'Focus first', 'active', TODAY, focusProject)
  await createTask(page, 'Hidden middle', 'active', TODAY, hiddenProject)
  await createTask(page, 'Focus second', 'active', TODAY, focusProject)
  await createTask(page, 'Focus third', 'active', TODAY, focusProject)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Planner', exact: true })).toBeVisible()

  const sidebar = page.getByRole('complementary')
  await openSidebar(page)
  await sidebar.locator('.project-item').filter({ hasText: 'Focus' }).click()
  await closeSidebar(page)
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['Focus first', 'Focus second', 'Focus third'])
  const trigger = page.getByRole('button', { name: 'Task actions: Focus third', exact: true })
  await trigger.click()
  const saved = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await page.getByRole('menuitem', { name: 'Move up: Focus third', exact: true }).click()
  expect((await saved).ok()).toBe(true)
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['Focus first', 'Focus third', 'Focus second'])

  await openSidebar(page)
  await sidebar.locator('.project-item').filter({ hasText: 'All Tasks' }).click()
  await closeSidebar(page)
  await expect(page.locator('.day-column.today .task-title')).toHaveText([
    'Focus first', 'Hidden middle', 'Focus third', 'Focus second',
  ])
  await page.reload()
  await expect(page.locator('.day-column.today .task-title')).toHaveText([
    'Focus first', 'Hidden middle', 'Focus third', 'Focus second',
  ])
})

test('active moves append and lifecycle reactivation preserves status rules', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
  await openPlanner(page)
  await createTask(page, 'Target existing', 'active', TOMORROW)
  await createTask(page, 'Today existing')
  await createTask(page, 'Move active')
  await createTask(page, 'Move completed', 'completed')
  await createTask(page, 'Move skipped', 'skipped')
  await createTask(page, 'Complete me', 'completed')
  await createTask(page, 'Unskip me', 'skipped')
  await createTask(page, 'Restore me', 'cancelled')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Planner', exact: true })).toBeVisible()

  await moveThroughMenu(page, 'Move active', TOMORROW)
  await moveThroughMenu(page, 'Move completed', TOMORROW)
  await moveThroughMenu(page, 'Move skipped', TOMORROW)
  let tasks = await getTasks(page)
  const movedActive = tasks.find(task => task.title === 'Move active')
  const targetActive = tasks.filter(task => task.date === TOMORROW && task.status === 'active')
  expect(movedActive?.status).toBe('active')
  expect(movedActive?.date).toBe(TOMORROW)
  expect(movedActive?.sortOrder).toBeGreaterThan(Math.max(...targetActive.filter(task => task.title !== 'Move active').map(task => task.sortOrder)))
  expect(tasks.find(task => task.title === 'Move completed')?.status).toBe('completed')
  expect(tasks.find(task => task.title === 'Move completed')?.date).toBe(TOMORROW)
  expect(tasks.find(task => task.title === 'Move skipped')?.status).toBe('skipped')
  expect(tasks.find(task => task.title === 'Move skipped')?.date).toBe(TOMORROW)

  const editorMax = Math.max(...tasks
    .filter(task => task.date === TODAY && task.status === 'active')
    .map(task => task.sortOrder))
  await taskCard(page, 'Move active').locator('.task-content').click()
  const editor = page.getByRole('dialog', { name: 'Edit Task', exact: true })
  await expect(editor).toBeVisible()
  await editor.getByLabel('Date', { exact: true }).fill(TODAY)
  const editorSave = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  expect((await editorSave).ok()).toBe(true)
  await expect(editor).toBeHidden()
  tasks = await getTasks(page)
  const editedActive = tasks.find(task => task.title === 'Move active')
  expect(editedActive?.date).toBe(TODAY)
  expect(editedActive?.status).toBe('active')
  expect(editedActive?.sortOrder).toBeGreaterThan(editorMax)

  const completeBefore = await getTasks(page)
  const completeMax = Math.max(...completeBefore.filter(task => task.date === TODAY && task.status === 'active').map(task => task.sortOrder))
  const completeResponse = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await taskCard(page, 'Complete me').getByRole('checkbox').click()
  expect((await completeResponse).ok()).toBe(true)
  await expect(taskCard(page, 'Complete me')).toHaveClass(/task-card/)
  tasks = await getTasks(page)
  expect(tasks.find(task => task.title === 'Complete me')?.status).toBe('active')
  expect(tasks.find(task => task.title === 'Complete me')?.sortOrder).toBeGreaterThan(completeMax)

  const unskipBefore = await getTasks(page)
  const unskipMax = Math.max(...unskipBefore.filter(task => task.date === TODAY && task.status === 'active').map(task => task.sortOrder))
  await taskCard(page, 'Unskip me').getByRole('button', { name: 'Task actions: Unskip me' }).click()
  const unskipResponse = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await page.getByRole('menuitem', { name: 'Unskip', exact: true }).click()
  expect((await unskipResponse).ok()).toBe(true)
  tasks = await getTasks(page)
  expect(tasks.find(task => task.title === 'Unskip me')?.status).toBe('active')
  expect(tasks.find(task => task.title === 'Unskip me')?.sortOrder).toBeGreaterThan(unskipMax)

  await page.getByRole('button', { name: 'Show cancelled tasks (1)', exact: true }).click()
  const restoreBefore = await getTasks(page)
  const restoreMax = Math.max(...restoreBefore.filter(task => task.date === TODAY && task.status === 'active').map(task => task.sortOrder))
  const restoreResponse = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await page.getByRole('button', { name: 'Restore: Restore me', exact: true }).click()
  expect((await restoreResponse).ok()).toBe(true)
  tasks = await getTasks(page)
  expect(tasks.find(task => task.title === 'Restore me')?.status).toBe('active')
  expect(tasks.find(task => task.title === 'Restore me')?.sortOrder).toBeGreaterThan(restoreMax)

  await page.reload()
  await expect(page.locator('.day-column.today')).toContainText('Move active')
  const targetDay = page.locator('.day-column').filter({ has: page.getByText('Target existing', { exact: true }) })
  await expect(targetDay).toContainText('Move completed')
  await expect(targetDay).toContainText('Move skipped')
})

test('failed priority saves restore order and expose localized feedback', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
  await openPlanner(page)
  for (const title of ['First', 'Middle', 'Last']) await createTask(page, title)
  await page.evaluate(() => localStorage.setItem('planner.language', 'fa'))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['First', 'Middle', 'Last'])

  await page.route('**/api/tasks/*', async route => {
    if (route.request().method() === 'PUT') await route.abort()
    else await route.continue()
  })
  await taskCard(page, 'Middle').getByRole('button', { name: 'عملیات کار: Middle' }).click()
  const request = page.waitForRequest(requestValue =>
    requestValue.url().includes('/api/tasks/') && requestValue.method() === 'PUT',
  )
  await page.getByRole('menuitem', { name: 'انتقال به بالا: Middle', exact: true }).press('Enter')
  await request
  await expect(page.getByRole('status')).toContainText('تغییر اولویت انجام نشد. دوباره تلاش کنید.: Middle')
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['First', 'Middle', 'Last'])
  await expect(taskCard(page, 'Middle')).not.toHaveAttribute('aria-busy', 'true')
  await page.evaluate(() => localStorage.setItem('planner.language', 'en'))
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['First', 'Middle', 'Last'])

  await taskCard(page, 'Middle').getByRole('button', { name: 'Task actions: Middle' }).click()
  await page.getByRole('menuitem', { name: 'Move to...', exact: true }).click()
  const moveDialog = page.getByRole('dialog', { name: 'Move Task', exact: true })
  await expect(moveDialog).toBeVisible()
  await moveDialog.getByLabel('Move to', { exact: true }).fill(TOMORROW)
  const dateRequest = page.waitForRequest(requestValue =>
    requestValue.url().includes('/api/tasks/') && requestValue.method() === 'PUT',
  )
  await moveDialog.getByRole('button', { name: 'Move', exact: true }).click()
  await dateRequest
  await expect(moveDialog).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong' })).toHaveCount(0)
  await expect(page.getByRole('alert').filter({ hasText: 'Save failed' })).toBeVisible()
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['First', 'Middle', 'Last'])
  await page.unroute('**/api/tasks/*')
  await page.reload()
  await expect(page.locator('.day-column.today .task-title')).toHaveText(['First', 'Middle', 'Last'])
})

test('dragging is active-only, clamps to active boundaries, crosses days, and cancels cleanly', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
  await openPlanner(page)
  await createTask(page, 'First')
  await createTask(page, 'Middle')
  await createTask(page, 'Last')
  await createTask(page, 'Done', 'completed')
  await createTask(page, 'Skipped', 'skipped')
  await createTask(page, 'Cancelled', 'cancelled')
  await createTask(page, 'Target', 'active', TOMORROW)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Planner', exact: true })).toBeVisible()
  const column = page.locator('.day-column.today')
  const completed = taskCard(page, 'Done')
  const skipped = taskCard(page, 'Skipped')
  expect(await taskCard(page, 'First').getAttribute('draggable')).toBe('true')
  expect(await completed.getAttribute('draggable')).toBe('false')
  expect(await skipped.getAttribute('draggable')).toBe('false')
  await column.getByRole('button', { name: 'Show cancelled tasks (1)', exact: true }).click()
  const cancelledCard = taskCard(page, 'Cancelled')
  expect(await cancelledCard.getAttribute('draggable')).toBe('false')
  await expect(cancelledCard.locator('.task-menu-btn')).toHaveCount(0)
  for (const card of [completed, skipped]) {
    const title = (await card.locator('.task-title').innerText()).trim()
    await card.getByRole('button', { name: `Task actions: ${title}`, exact: true }).click()
    await expect(page.getByRole('menuitem', { name: /^Move up:/ })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: /^Move down:/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }

  const forgedTransfer = await page.evaluateHandle(() => new DataTransfer())
  await completed.dispatchEvent('dragstart', { dataTransfer: forgedTransfer })
  await column.dispatchEvent('drop', { dataTransfer: forgedTransfer })
  let tasks = await getTasks(page)
  expect(tasks.find(task => task.title === 'Done')?.date).toBe(TODAY)

  const transfer = await page.evaluateHandle(() => new DataTransfer())
  const source = taskCard(page, 'Last')
  await source.dispatchEvent('dragstart', { dataTransfer: transfer })
  const firstBox = await taskCard(page, 'First').boundingBox()
  if (!firstBox) throw new Error('First task has no bounds')
  await column.dispatchEvent('dragover', { clientY: firstBox.y + 1, dataTransfer: transfer })
  const indicator = column.locator('.task-drop-indicator')
  await expect(indicator).toBeVisible()
  const lineBox = await indicator.boundingBox()
  expect(lineBox).not.toBeNull()
  if (!lineBox) throw new Error('Drop indicator has no bounds')
  await expectDropAlignment(indicator, taskCard(page, 'First'))
  expect(lineBox.height).toBe(2)
  await expect(page.getByRole('status')).toContainText('Drop before: First')
  const saved = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await column.dispatchEvent('drop', { clientY: firstBox.y + 1, dataTransfer: transfer })
  expect((await saved).ok()).toBe(true)
  await expect(indicator).toHaveCount(0)
  const primaryTitles = column.locator('.task-priority-list .task-title')
  await expect(primaryTitles).toHaveText(['Last', 'First', 'Middle', 'Done', 'Skipped'])

  const boundaryTransfer = await page.evaluateHandle(() => new DataTransfer())
  await taskCard(page, 'First').dispatchEvent('dragstart', { dataTransfer: boundaryTransfer })
  const completedBox = await taskCard(page, 'Done').boundingBox()
  const activeEndBox = await taskCard(page, 'Middle').boundingBox()
  if (!completedBox || !activeEndBox) throw new Error('Boundary cards have no bounds')
  await column.dispatchEvent('dragover', { clientY: completedBox.y + completedBox.height, dataTransfer: boundaryTransfer })
  await expect(indicator).toBeVisible()
  const boundaryLine = await indicator.boundingBox()
  expect(boundaryLine).not.toBeNull()
  if (!boundaryLine) throw new Error('Boundary indicator has no bounds')
  await expectDropAlignment(indicator, taskCard(page, 'Middle'), 'end')
  const boundarySave = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await column.dispatchEvent('drop', { clientY: completedBox.y + completedBox.height, dataTransfer: boundaryTransfer })
  expect((await boundarySave).ok()).toBe(true)
  await expect(indicator).toHaveCount(0)
  await expect(primaryTitles).toHaveText(['Last', 'Middle', 'First', 'Done', 'Skipped'])

  const crossDayTransfer = await page.evaluateHandle(() => new DataTransfer())
  await taskCard(page, 'Middle').dispatchEvent('dragstart', { dataTransfer: crossDayTransfer })
  const targetColumn = page.locator('.day-column').filter({ has: page.getByText('Target', { exact: true }) })
  const targetBox = await taskCard(page, 'Target').boundingBox()
  if (!targetBox) throw new Error('Cross-day target has no bounds')
  await targetColumn.dispatchEvent('dragover', { clientY: targetBox.y + targetBox.height, dataTransfer: crossDayTransfer })
  await expect(targetColumn.locator('.task-drop-indicator')).toBeVisible()
  const crossDaySave = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await targetColumn.dispatchEvent('drop', { clientY: targetBox.y + targetBox.height, dataTransfer: crossDayTransfer })
  expect((await crossDaySave).ok()).toBe(true)
  tasks = await getTasks(page)
  const moved = tasks.find(task => task.title === 'Middle')
  const target = tasks.find(task => task.title === 'Target')
  expect(moved?.date).toBe(TOMORROW)
  expect(moved?.status).toBe('active')
  expect(moved?.sortOrder).toBeGreaterThan(target?.sortOrder ?? Number.POSITIVE_INFINITY)
  await expect(targetColumn.locator('.task-drop-indicator')).toHaveCount(0)

  await column.locator('.open-day-btn').click()
  const dayView = page.locator('.day-view-tasks')
  const dayTitles = dayView.locator('.task-priority-list .task-title')
  await expect(dayTitles).toHaveText(['Last', 'First', 'Done', 'Skipped'])
  const dayTransfer = await page.evaluateHandle(() => new DataTransfer())
  await taskCard(page, 'First').dispatchEvent('dragstart', { dataTransfer: dayTransfer })
  const dayFirstBox = await taskCard(page, 'Last').boundingBox()
  if (!dayFirstBox) throw new Error('Day-view destination has no bounds')
  await dayView.dispatchEvent('dragover', { clientY: dayFirstBox.y + 1, dataTransfer: dayTransfer })
  const dayIndicator = dayView.locator('.task-drop-indicator')
  await expect(dayIndicator).toBeVisible()
  const dayLine = await dayIndicator.boundingBox()
  expect(dayLine).not.toBeNull()
  if (!dayLine) throw new Error('Day-view drop indicator has no bounds')
  await expectDropAlignment(dayIndicator, taskCard(page, 'Last'))
  const daySave = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await dayView.dispatchEvent('drop', { clientY: dayFirstBox.y + 1, dataTransfer: dayTransfer })
  expect((await daySave).ok()).toBe(true)
  await expect(dayTitles).toHaveText(['First', 'Last', 'Done', 'Skipped'])
  await page.getByRole('button', { name: 'Back to week', exact: true }).click()
  await expect(column.locator('.task-priority-list .task-title')).toHaveText(['First', 'Last', 'Done', 'Skipped'])

  const cancelledTransfer = await page.evaluateHandle(() => new DataTransfer())
  await taskCard(page, 'Last').dispatchEvent('dragstart', { dataTransfer: cancelledTransfer })
  const cancelTarget = await taskCard(page, 'First').boundingBox()
  if (!cancelTarget) throw new Error('Cancellation destination has no bounds')
  await column.dispatchEvent('dragover', { clientY: cancelTarget.y + 1, dataTransfer: cancelledTransfer })
  await expect(indicator).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(indicator).toHaveCount(0)
  await column.dispatchEvent('drop', { clientY: cancelTarget.y + 1, dataTransfer: cancelledTransfer })
  await expect(column.locator('.task-priority-list .task-title')).toHaveText(['First', 'Last', 'Done', 'Skipped'])
  await page.reload()
  await expect(column.locator('.task-priority-list .task-title')).toHaveText(['First', 'Last', 'Done', 'Skipped'])
  await expect(targetColumn.locator('.task-priority-list .task-title')).toHaveText(['Target', 'Middle'])
})

test('Persian drag feedback fits 360px and persists in both views', async ({ page }) => {
  await openPlanner(page)
  for (const title of ['First', 'Middle', 'Last']) await createTask(page, title)
  await createTask(page, 'Archived', 'cancelled')
  await page.evaluate(() => localStorage.setItem('planner.language', 'fa'))
  await page.setViewportSize({ width: 360, height: 740 })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const column = page.locator('.day-column.today')
  await column.scrollIntoViewIfNeeded()
  const transfer = await page.evaluateHandle(() => new DataTransfer())
  await taskCard(page, 'Last').dispatchEvent('dragstart', { dataTransfer: transfer })
  const firstBox = await taskCard(page, 'First').boundingBox()
  if (!firstBox) throw new Error('Persian drag destination has no bounds')
  await column.dispatchEvent('dragover', { clientY: firstBox.y + 1, dataTransfer: transfer })
  const indicator = column.locator('.task-drop-indicator')
  await expect(indicator).toBeVisible()
  const lineBox = await indicator.boundingBox()
  if (!lineBox) throw new Error('Persian indicator has no bounds')
  await expectDropAlignment(indicator, taskCard(page, 'First'))
  expect(lineBox.x).toBeGreaterThanOrEqual(0)
  expect(lineBox.x + lineBox.width).toBeLessThanOrEqual(360)
  await expect(page.getByRole('status')).toContainText('رها کردن پیش از: First')
  const saved = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await column.dispatchEvent('drop', { clientY: firstBox.y + 1, dataTransfer: transfer })
  expect((await saved).ok()).toBe(true)
  await expect(column.locator('.task-title')).toHaveText(['Last', 'First', 'Middle'])
  await page.reload()
  await expect(column.locator('.task-title')).toHaveText(['Last', 'First', 'Middle'])
  await column.locator('.open-day-btn').click()
  const day = page.locator('.day-view-tasks')
  const dayTransfer = await page.evaluateHandle(() => new DataTransfer())
  await taskCard(page, 'Middle').dispatchEvent('dragstart', { dataTransfer: dayTransfer })
  const dayFirstBox = await taskCard(page, 'Last').boundingBox()
  if (!dayFirstBox) throw new Error('Persian day destination has no bounds')
  await day.dispatchEvent('dragover', { clientY: dayFirstBox.y + 1, dataTransfer: dayTransfer })
  await expect(day.locator('.task-drop-indicator')).toBeVisible()
  const daySaved = page.waitForResponse(response =>
    response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
  )
  await day.dispatchEvent('drop', { clientY: dayFirstBox.y + 1, dataTransfer: dayTransfer })
  expect((await daySaved).ok()).toBe(true)
  await expect(day.locator('.task-title')).toHaveText(['Middle', 'Last', 'First'])
  await day.locator('.day-add-task-btn').click()
  await expect(day.locator('.inline-quick-add')).toBeVisible()
  await day.locator('.cancelled-tray-toggle').click()
  await expect(day.getByText('Archived', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await page.reload()
  await expect(column.locator('.task-priority-list .task-title')).toHaveText(['Middle', 'Last', 'First'])
})

test('large virtualized lists keep the source mounted and one owning scrollbar', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
  await openPlanner(page)
  for (let index = 0; index < 65; index++) {
    await createTask(page, `Large ${index}`, 'active', TODAY, '')
  }
  for (let index = 0; index < 8; index++) {
    await createTask(page, `Cancelled ${index}`, 'cancelled', TODAY, '')
  }
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Planner', exact: true })).toBeVisible()
  const column = page.locator('.day-column.today')
  await column.scrollIntoViewIfNeeded()
  const owner = column.locator('.task-list')
  const virtualList = owner.locator('.virtual-list-container')
  await expect.poll(() => virtualList.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(4000)
  expect(await owner.evaluate(element => Array.from(element.querySelectorAll('*')).filter(child => {
    const style = getComputedStyle(child)
    return /^(auto|scroll)$/.test(style.overflowY) && child.scrollHeight > child.clientHeight
  }).length)).toBe(0)
  const source = taskCard(page, 'Large 0')
  expect(await source.count()).toBe(1)

  if (testInfo.project.name === 'desktop') {
    const sourceBox = await source.boundingBox()
    if (!sourceBox) throw new Error('Large-list source has no bounds')
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + 12)
    await page.mouse.down()
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + 25, { steps: 6 })
    await expect(column.locator('.task-drop-indicator')).toBeVisible()
    await owner.evaluate(element => { element.scrollTop = 2200 })
    await expect(source).toHaveCount(1)
    expect(await column.locator('.task-card').count()).toBeLessThan(40)
    const ownerBox = await owner.boundingBox()
    if (!ownerBox) throw new Error('Large-list owner has no bounds')
    const oldScroll = await owner.evaluate(element => element.scrollTop)
    await page.mouse.move(ownerBox.x + 2, ownerBox.y + ownerBox.height - 5, { steps: 8 })
    await page.mouse.move(ownerBox.x + 2, ownerBox.y + ownerBox.height - 5)
    await expect.poll(() => owner.evaluate(element => element.scrollTop)).toBeGreaterThan(oldScroll + 80)
    const saved = page.waitForResponse(response =>
      response.url().includes('/api/tasks/') && response.request().method() === 'PUT',
    )
    await page.mouse.up()
    expect((await saved).ok()).toBe(true)
    const positions = await owner.evaluate(async element => {
      const values = [element.scrollTop]
      for (let frame = 0; frame < 6; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        values.push(element.scrollTop)
      }
      return values
    })
    expect(new Set(positions).size).toBe(1)
    const tasks = await getTasks(page)
    const ordered = tasks.filter(task => task.date === TODAY && task.status === 'active').sort((a, b) => a.sortOrder - b.sortOrder)
    expect(ordered.findIndex(task => task.title === 'Large 0')).toBeGreaterThan(20)
    await page.reload()
    await expect(column.locator('.task-drop-indicator')).toHaveCount(0)
    await expect(column.locator('.task-title').first()).toHaveText('Large 1')
    const reloadedTasks = await getTasks(page)
    const reloadedOrder = reloadedTasks.filter(task => task.date === TODAY && task.status === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    expect(reloadedOrder.map(task => task.id)).toEqual(ordered.map(task => task.id))
  } else {
    const transfer = await page.evaluateHandle(() => new DataTransfer())
    await source.dispatchEvent('dragstart', { dataTransfer: transfer })
    await owner.evaluate(element => { element.scrollTop = 2200 })
    await expect(source).toHaveCount(1)
    await source.dispatchEvent('dragend', { dataTransfer: transfer })
  }

  await owner.evaluate(element => { element.scrollTop = 0 })
  await column.getByRole('button', { name: 'Add task', exact: true }).click()
  await expect(column.getByRole('textbox', { name: 'Quick-add task', exact: true })).toBeVisible()
  await column.getByRole('textbox', { name: 'Quick-add task', exact: true }).press('Escape')
  await column.getByRole('button', { name: 'Show cancelled tasks (8)', exact: true }).click()
  await expect(column.getByText('Cancelled 7', { exact: true })).toBeVisible()
})
