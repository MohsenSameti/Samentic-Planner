import { test, expect, openPlanner, openSidebar, closeSidebar } from '../test/e2e'
import type { Task } from '../types'

const notes = '  Existing progress\nResult so far\n '

test('lifecycle reasons preserve notes, dismiss safely, and keep failed drafts for retry', async ({ page }) => {
  await openPlanner(page)
  const created = await page.request.post('/api/tasks', { data: {
    projectId: '', title: 'Review launch', description: 'Requirements', date: '2026-05-13',
    status: 'active', notes,
  } })
  expect(created.ok()).toBe(true)
  const task = await created.json() as Task
  await page.reload()
  await page.locator('.day-column.today .day-header-text').click()
  const card = page.locator('.task-card').filter({ hasText: task.title })
  const actions = card.getByRole('button', { name: 'Task actions' })
  const dialog = page.getByRole('dialog', { name: 'Skip task', exact: true })
  const reason = dialog.getByRole('textbox', { name: 'Reason (optional)' })
  const openSkip = async (): Promise<void> => {
    await actions.click()
    await expect(page.getByRole('menuitem', { name: 'Add Notes', exact: true })).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'Skip', exact: true }).click()
    await expect(dialog).toContainText(task.title)
    await expect(reason).toBeFocused()
  }
  const savedTask = async (): Promise<Task> => {
    const response = await page.request.get('/api/tasks')
    const tasks = await response.json() as Task[]
    const found = tasks.find(current => current.id === task.id)
    if (!found) throw new Error('Task missing')
    return found
  }
  for (const dismissal of ['Back', 'Escape', 'outside']) {
    await openSkip()
    await dialog.getByRole('button', { name: 'Blocked', exact: true }).click()
    await expect(reason).toHaveValue('Blocked')
    await expect(dialog).toBeVisible()
    if (dismissal === 'Back') await dialog.getByRole('button', { name: 'Back', exact: true }).click()
    else if (dismissal === 'Escape') await page.keyboard.press('Escape')
    else await page.locator('.modal-overlay').click({ position: { x: 5, y: 5 } })
    await expect(dialog).toBeHidden()
    await expect(actions).toBeFocused()
    await expect(page.getByRole('button', { name: 'Back to week', exact: true })).toBeVisible()
    expect(await savedTask()).toMatchObject({ status: 'active', notes })
  }

  await openSkip()
  await dialog.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(reason).toHaveValue('Duplicate')
  await dialog.getByRole('button', { name: 'No longer needed', exact: true }).click()
  await expect(reason).toHaveValue('No longer needed')
  await reason.fill('Waiting for review\nCustom context')
  // A real competing API update makes the first save fail (no network mocking).
  expect((await page.request.put(`/api/tasks/${task.id}`, { data: { status: 'cancelled', notes: `${notes}\nNewer progress` } })).ok()).toBe(true)
  await dialog.getByRole('button', { name: 'Skip task', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Could not save')
  await expect(reason).toHaveValue('Waiting for review\nCustom context')
  await expect(page.getByRole('button', { name: /Show cancelled tasks \(1\)/ })).toBeVisible()
  expect(await savedTask()).toMatchObject({ status: 'cancelled', notes: `${notes}\nNewer progress` })
  // Recovery refreshes the cancelled row into its collapsed tray. Inspect it in
  // another real page so opening that tray cannot dismiss the retry dialog.
  const observer = await page.context().newPage()
  try {
    await observer.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'))
    await observer.goto(page.url())
    await observer.locator('.day-column.today .day-header-text').click()
    await observer.getByRole('button', { name: /Show cancelled tasks \(1\)/ }).click()
    const cancelledCard = observer.locator('.cancelled-tray .task-card').filter({ hasText: task.title })
    await expect(cancelledCard).toBeVisible()
    await expect(cancelledCard).not.toHaveClass(/skipped/)
    await expect(cancelledCard).toHaveClass(/cancelled/)
  } finally {
    await observer.close()
  }
  await expect(dialog).toBeVisible()
  await expect(reason).toHaveValue('Waiting for review\nCustom context')
  expect((await page.request.put(`/api/tasks/${task.id}`, { data: { status: 'active' } })).ok()).toBe(true)
  const [saved] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith(`/api/tasks/${task.id}/status`) && response.request().method() === 'PUT'),
    dialog.getByRole('button', { name: 'Skip task', exact: true }).click(),
  ])
  expect(saved.ok()).toBe(true)
  await expect(dialog).toBeHidden()
  await expect(card).toHaveClass(/skipped/)
  const expectedNotes = `${notes}\nNewer progress\nSkip reason: Waiting for review\nCustom context`
  expect(await savedTask()).toMatchObject({ status: 'skipped', notes: expectedNotes })
  await page.reload()
  await expect(card).toHaveClass(/skipped/)
  await expect(card.locator('textarea')).toHaveCount(0)
  await expect(card).not.toContainText('Waiting for review')
  await card.locator('.task-content').click()
  const editor = page.getByRole('dialog', { name: 'Edit Task', exact: true })
  await expect(editor.getByLabel('Task notes', { exact: true })).toHaveValue(expectedNotes)
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await actions.click()
  await page.getByRole('menuitem', { name: 'Unskip', exact: true }).click()
  await expect(card).not.toHaveClass(/skipped/)
  await actions.click()
  await page.getByRole('menuitem', { name: 'Cancel', exact: true }).click()
  const cancelDialog = page.getByRole('dialog', { name: 'Cancel task', exact: true })
  await expect(cancelDialog.getByLabel('Reason (optional)')).toHaveValue('')
  const [cancelled] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith(`/api/tasks/${task.id}/status`) && response.request().method() === 'PUT'),
    cancelDialog.getByRole('button', { name: 'Cancel task', exact: true }).click(),
  ])
  expect(cancelled.ok()).toBe(true)
  await expect(cancelDialog).toBeHidden()
  expect(await savedTask()).toMatchObject({ status: 'cancelled', notes: expectedNotes })
  await page.reload()
  const trayToggle = page.getByRole('button', { name: /Show cancelled tasks \(1\)/ })
  await expect(trayToggle).toBeVisible()
  await trayToggle.click()
  const trayCard = page.locator('.cancelled-tray .task-card').filter({ hasText: task.title })
  await expect(trayCard).toBeVisible()
  await expect(trayCard).not.toContainText('Waiting for review')
  await expect(trayCard.locator('textarea')).toHaveCount(0)
  await trayCard.getByRole('button', { name: `Edit: ${task.title}` }).focus()
  await page.keyboard.press('Enter')
  const cancelledEditor = page.getByRole('dialog', { name: 'Edit Task', exact: true })
  await expect(cancelledEditor.getByLabel('Task notes', { exact: true })).toHaveValue(expectedNotes)
  await cancelledEditor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await trayCard.getByRole('button', { name: `Restore: ${task.title}` }).click()
  await expect(trayCard).toHaveCount(0)
  const restoredCard = page.locator('.task-card').filter({ hasText: task.title })
  await expect(restoredCard).toBeVisible()
  await expect(restoredCard).not.toHaveClass(/cancelled/)
  await restoredCard.getByRole('checkbox').click()
  await expect(restoredCard.getByRole('checkbox')).toBeChecked()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})


test('cancelled tray deletion requires confirmation and can be cancelled', async ({ page }) => {
  await openPlanner(page)
  const created = await page.request.post('/api/tasks', { data: {
    projectId: '', title: 'Remove cancelled task', description: '', date: '2026-05-13', status: 'active', notes: 'Keep this note private',
  } })
  expect(created.ok()).toBe(true)
  const task = await created.json() as Task
  const cancelled = await page.request.put(`/api/tasks/${task.id}/status`, { data: {
    status: 'cancelled', reason: 'No longer needed',
  } })
  expect(cancelled.ok()).toBe(true)
  await page.reload()

  const trayToggle = page.getByRole('button', { name: /Show cancelled tasks \(1\)/ })
  await trayToggle.click()
  const trayCard = page.locator('.cancelled-tray .task-card').filter({ hasText: task.title })
  const viewportWidth = page.viewportSize()?.width ?? 0
  await expect(trayCard).toBeVisible()
  await expect(trayCard).not.toContainText('Keep this note private')
  for (const action of await trayCard.locator('.cancelled-task-action').all()) {
    const bounds = await action.boundingBox()
    expect(bounds).not.toBeNull()
    if (!bounds) throw new Error('Cancelled task action has no bounding box')
    expect(bounds.width).toBeGreaterThanOrEqual(viewportWidth <= 768 ? 44 : 32)
    expect(bounds.height).toBeGreaterThanOrEqual(viewportWidth <= 768 ? 44 : 32)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewportWidth)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1)
  await trayCard.getByRole('button', { name: `Delete: ${task.title}` }).click()

  const confirm = page.getByRole('dialog', { name: 'Confirm Delete', exact: true })
  await expect(confirm).toContainText('This task cannot be recovered.')
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(confirm).toBeHidden()
  await expect(trayCard).toBeVisible()

  await trayCard.getByRole('button', { name: `Delete: ${task.title}` }).click()
  const [deleted] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith(`/api/tasks/${task.id}`) && response.request().method() === 'DELETE'),
    confirm.getByRole('button', { name: 'Delete', exact: true }).click(),
  ])
  expect(deleted.ok()).toBe(true)
  await expect(confirm).toBeHidden()
  await expect(trayCard).toHaveCount(0)
})

test('Persian cancelled tray remains usable in RTL on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await openPlanner(page)
  const created = await page.request.post('/api/tasks', { data: {
    projectId: '', title: 'RTL cancelled task', description: '', date: '2026-05-13', status: 'active', notes: 'Private cancellation detail',
  } })
  expect(created.ok()).toBe(true)
  const task = await created.json() as Task
  const cancelled = await page.request.put(`/api/tasks/${task.id}/status`, { data: {
    status: 'cancelled', reason: 'No longer needed',
  } })
  expect(cancelled.ok()).toBe(true)
  await page.evaluate(() => localStorage.setItem('planner.language', 'fa'))
  await page.reload()

  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const toggle = page.getByRole('button', { name: /نمایش کارهای لغوشده \(1\)/ })
  await toggle.click()
  const card = page.locator('.cancelled-tray .task-card').filter({ hasText: task.title })
  await expect(card).toBeVisible()
  await expect(card).not.toContainText('Private cancellation detail')
  const restore = card.getByRole('button', { name: `بازیابی: ${task.title}` })
  await expect(restore).toBeVisible()
  await expect(restore.locator('svg')).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)')
  for (const action of await card.locator('.cancelled-task-action').all()) {
    const bounds = await action.boundingBox()
    expect(bounds).not.toBeNull()
    if (!bounds) throw new Error('Persian cancelled task action has no bounding box')
    expect(bounds.width).toBeGreaterThanOrEqual(44)
    expect(bounds.height).toBeGreaterThanOrEqual(44)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(360)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1)
  await card.getByRole('button', { name: `حذف: ${task.title}` }).click()
  const confirm = page.getByRole('dialog', { name: 'تأیید حذف', exact: true })
  await expect(confirm).toContainText('این کار قابل بازیابی نیست.')
  await confirm.getByRole('button', { name: 'انصراف', exact: true }).click()
  await expect(card).toBeVisible()
})

test('Persian task notes and reason chips fit at 360px and the configured viewport', async ({ page }, testInfo) => {
  await openPlanner(page)
  await openSidebar(page)
  await page.getByRole('complementary').getByRole('combobox', { name: 'Language', exact: true }).selectOption('fa')
  await closeSidebar(page)
  const response = await page.request.post('/api/tasks', { data: {
    projectId: '', title: 'بررسی نتیجه و پیشرفت کار', description: '', date: '2026-05-13', status: 'active', notes: 'یادداشت قبلی',
  } })
  expect(response.ok()).toBe(true)
  const task = await response.json() as Task
  await page.reload()
  const configured = page.viewportSize()
  if (!configured) throw new Error('No viewport configured')
  for (const viewport of [configured, { width: 360, height: 740 }]) {
    await page.setViewportSize(viewport)
    if (await page.locator('.sidebar-backdrop').isVisible()) await closeSidebar(page)
    const card = page.locator('.task-card').filter({ hasText: task.title })
    await card.locator('.task-content').click()
    const editor = page.getByRole('dialog', { name: 'ویرایش کار', exact: true })
    await expect(editor.getByLabel('یادداشت‌های کار', { exact: true })).toHaveValue('یادداشت قبلی')
    await expect(editor.getByLabel('یادداشت‌های کار', { exact: true })).toBeInViewport()
    await editor.getByRole('button', { name: 'انصراف', exact: true }).click()
    await card.getByRole('button', { name: 'عملیات کار' }).click()
    await page.getByRole('menuitem', { name: 'انصراف', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'لغو کار', exact: true })
    const reason = dialog.getByLabel('دلیل (اختیاری)')
    await expect(reason).toBeFocused()
    await dialog.getByRole('button', { name: 'دیگر لازم نیست', exact: true }).click()
    await expect(reason).toHaveValue('دیگر لازم نیست')
    for (const button of await dialog.getByRole('button').all()) await expect(button).toBeInViewport()
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
    if (viewport.width === 360) await page.screenshot({ path: testInfo.outputPath('persian-reason-360.png') })
    const confirm = dialog.getByRole('button', { name: 'لغو کار', exact: true })
    await confirm.focus()
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'بستن', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
})
