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
  await expect(card).not.toHaveClass(/skipped/)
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
  await actions.click()
  await expect(page.getByRole('menuitem', { name: 'Skip', exact: true })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Restore', exact: true }).click()
  await expect(card).not.toHaveClass(/cancelled/)
  await card.getByRole('checkbox').click()
  await expect(card.getByRole('checkbox')).toBeChecked()
  await expect(page.getByRole('dialog')).toHaveCount(0)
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
